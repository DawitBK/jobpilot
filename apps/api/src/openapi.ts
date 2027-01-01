import { Controller, Get } from '@nestjs/common';
import {
  OpenApiRegistry,
  paginationQuerySchema,
  type HttpMethod,
  type RouteDef,
} from '@jobpilot/kit';
import { z } from 'zod';
import * as app from './applications/applications.contract.js';
import * as auth from './auth/auth.contract.js';
import * as cand from './candidates/candidates.contract.js';
import { billingSchema, changePlanSchema } from './billing/billing.controller.js';
import { checkoutSchema } from './billing/payments/payments.controller.js';
import { PLAN_NAMES } from './billing/plans.js';
import { Public } from './common/auth.js';
import * as mfa from './auth/mfa.contract.js';
import { emailSchema, logEmailSchema } from './emails/emails.service.js';
import {
  listNotificationsQuerySchema,
  notificationPageSchema,
} from './outbox/notifications.controller.js';
import { policySettingsSchema } from './policy/policy.js';
import { aiConnectionInputSchema, aiConnectionViewSchema } from './ai/connection.service.js';
import * as job from './jobs/jobs.contract.js';

const paymentOrderSchema = z.object({
  id: z.uuid(),
  plan: z.enum(PLAN_NAMES),
  provider: z.string(),
  amountMinor: z.number().int(),
  currency: z.string(),
  status: z.enum(['PENDING', 'PAID', 'FAILED', 'CANCELLED']),
  failure: z.string().nullable(),
  createdAt: z.string(),
  paidAt: z.string().nullable(),
});

type Access = 'public' | 'signed-in' | string;

const idParams = z.object({ id: z.uuid() });
const childParams = z.object({ id: z.uuid(), childId: z.uuid() });
const accessByOperation = new Map<string, Access>();
const o = (schema: unknown) => schema as z.ZodObject;

interface Spec {
  /** `public`, `signed-in`, or the permission(s) the route needs. */
  access: Access;
  method: HttpMethod;
  path: string;
  id: string;
  summary: string;
  tag: string;
  params?: z.ZodObject;
  query?: z.ZodObject;
  body?: z.ZodType;
  ok?: [number, z.ZodType | null];
}

const route = (s: Spec): RouteDef => {
  accessByOperation.set(s.id, s.access);
  const note =
    s.access === 'public'
      ? 'No sign-in needed.'
      : s.access === 'signed-in'
        ? 'Any signed-in user.'
        : `Needs the \`${s.access}\` permission.`;
  const [status, schema] = s.ok ?? [200, null];
  return {
    method: s.method,
    path: `/api/v1${s.path}`,
    operationId: s.id,
    summary: `${s.summary}. ${note}`,
    tags: [s.tag],
    request: {
      ...(s.params ? { params: s.params } : {}),
      ...(s.query ? { query: s.query } : {}),
      ...(s.body ? { body: s.body } : {}),
    },
    responses: { [status]: { description: 'Success', ...(schema ? { schema } : {}) } },
  };
};

const created = (schema: z.ZodType): [number, z.ZodType] => [201, schema];
const ok = (schema: z.ZodType): [number, z.ZodType] => [200, schema];
const none: [number, null] = [204, null];

let cached: Record<string, unknown> | undefined;

/** The OpenAPI document, built from the same schemas the controllers validate with. */
export function openApiDocument(): Record<string, unknown> {
  if (cached) return cached;
  const registry = new OpenApiRegistry({
    title: 'JobPilot API',
    version: '0.1.0',
    description:
      'Multi-tenant job-search platform: every tenant table is protected by row-level security.',
  });
  const page = o(paginationQuerySchema);

  const specs: Spec[] = [
    {
      access: 'public',
      method: 'post',
      path: '/auth/register',
      id: 'register',
      summary: 'Create an account and a personal workspace',
      tag: 'auth',
      body: auth.registerSchema,
      ok: created(auth.userSchema),
    },
    {
      access: 'public',
      method: 'post',
      path: '/auth/login',
      id: 'login',
      summary: 'Sign in: tokens for one organization, or a selection token to choose among several',
      tag: 'auth',
      body: auth.loginSchema,
      ok: ok(z.union([auth.tokenPairSchema, auth.organizationChoiceSchema])),
    },
    {
      access: 'public',
      method: 'post',
      path: '/auth/select-organization',
      id: 'selectOrganization',
      summary: 'Choose an organization with the selection token',
      tag: 'auth',
      body: auth.selectOrganizationSchema,
      ok: ok(auth.tokenPairSchema),
    },
    {
      access: 'public',
      method: 'post',
      path: '/auth/refresh',
      id: 'refresh',
      summary: 'Rotate a refresh token (a reused token revokes the whole session)',
      tag: 'auth',
      body: auth.refreshSchema,
      ok: ok(auth.tokenPairSchema),
    },
    {
      access: 'public',
      method: 'post',
      path: '/auth/logout',
      id: 'logout',
      summary: 'Revoke the session of a refresh token',
      tag: 'auth',
      body: auth.refreshSchema,
      ok: none,
    },
    {
      access: 'signed-in',
      method: 'get',
      path: '/me',
      id: 'getMe',
      summary: 'Who you are, in which organization, with which permissions',
      tag: 'auth',
      ok: ok(auth.meSchema),
    },
    {
      access: 'organizations:manage',
      method: 'patch',
      path: '/organization',
      id: 'renameOrganization',
      summary: 'Rename the organization',
      tag: 'organization',
      body: auth.updateOrganizationSchema,
    },
    {
      access: 'members:read',
      method: 'get',
      path: '/organization/members',
      id: 'listMembers',
      summary: 'Members and their roles',
      tag: 'organization',
      ok: ok(z.array(auth.memberSchema)),
    },
    {
      access: 'members:invite',
      method: 'post',
      path: '/organization/members',
      id: 'addMember',
      summary: 'Add a registered person to the organization with a role',
      tag: 'organization',
      body: auth.addMemberSchema,
      ok: created(auth.memberSchema),
    },
    {
      access: 'members:invite',
      method: 'patch',
      path: '/organization/members/{id}',
      id: 'updateMember',
      summary: 'Change a role or remove a member (ends their sessions here)',
      tag: 'organization',
      params: idParams,
      body: auth.updateMemberSchema,
      ok: ok(auth.memberSchema),
    },

    {
      access: 'candidates:read',
      method: 'get',
      path: '/candidates/me',
      id: 'getMyProfile',
      summary: 'Your own candidate profile (created on first use)',
      tag: 'candidates',
      ok: ok(cand.profileSchema),
    },
    {
      access: 'candidates:read',
      method: 'get',
      path: '/candidates',
      id: 'listCandidates',
      summary: 'Candidate profiles (a candidate sees only their own)',
      tag: 'candidates',
      query: cand.listProfilesQuerySchema,
      ok: ok(cand.profilePageSchema),
    },
    {
      access: 'candidates:read',
      method: 'get',
      path: '/candidates/{id}',
      id: 'getCandidate',
      summary: 'A profile with its whole career graph',
      tag: 'candidates',
      params: idParams,
      ok: ok(cand.profileSchema),
    },
    {
      access: 'candidates:write',
      method: 'patch',
      path: '/candidates/{id}',
      id: 'updateCandidate',
      summary: 'Update a profile (optimistic concurrency via version)',
      tag: 'candidates',
      params: idParams,
      body: cand.updateProfileSchema,
      ok: ok(cand.profileSchema),
    },
    {
      access: 'candidates:write',
      method: 'post',
      path: '/candidates/{id}/skills',
      id: 'addSkill',
      summary: 'Add a skill',
      tag: 'candidates',
      params: idParams,
      body: cand.addSkillSchema,
      ok: created(cand.profileSchema),
    },
    {
      access: 'candidates:write',
      method: 'post',
      path: '/candidates/{id}/experience',
      id: 'addExperience',
      summary: 'Add a job held',
      tag: 'candidates',
      params: idParams,
      body: cand.addExperienceSchema,
      ok: created(cand.profileSchema),
    },
    {
      access: 'candidates:write',
      method: 'post',
      path: '/candidates/{id}/education',
      id: 'addEducation',
      summary: 'Add a qualification',
      tag: 'candidates',
      params: idParams,
      body: cand.addEducationSchema,
      ok: created(cand.profileSchema),
    },
    {
      access: 'candidates:write',
      method: 'post',
      path: '/candidates/{id}/projects',
      id: 'addProject',
      summary: 'Add a project',
      tag: 'candidates',
      params: idParams,
      body: cand.addProjectSchema,
      ok: created(cand.profileSchema),
    },
    {
      access: 'candidates:write',
      method: 'delete',
      path: '/candidates/{id}/{kind}/{childId}',
      id: 'removeCareerEntry',
      summary:
        'Remove a skill, job, qualification or project (kind: skills, experience, education, projects)',
      tag: 'candidates',
      params: childParams.extend({
        kind: z.enum(['skills', 'experience', 'education', 'projects']),
      }),
      ok: ok(cand.profileSchema),
    },

    {
      access: 'jobs:write',
      method: 'post',
      path: '/jobs',
      id: 'createJob',
      summary: 'Add a job by hand; it is scored against every candidate',
      tag: 'jobs',
      body: job.createJobSchema,
      ok: created(job.jobSchema),
    },
    {
      access: 'jobs:read',
      method: 'get',
      path: '/jobs',
      id: 'listJobs',
      summary: 'Search jobs',
      tag: 'jobs',
      query: o(job.listJobsQuerySchema),
      ok: ok(job.jobPageSchema),
    },
    {
      access: 'jobs:read',
      method: 'get',
      path: '/jobs/{id}',
      id: 'getJob',
      summary: 'A job',
      tag: 'jobs',
      params: idParams,
      ok: ok(job.jobSchema),
    },
    {
      access: 'jobs:write',
      method: 'patch',
      path: '/jobs/{id}',
      id: 'updateJob',
      summary: 'Update a job; its matches are recomputed',
      tag: 'jobs',
      params: idParams,
      body: job.updateJobSchema,
      ok: ok(job.jobSchema),
    },
    {
      access: 'sources:manage',
      method: 'get',
      path: '/sources/catalog',
      id: 'sourceCatalog',
      summary:
        'Every kind of source JobPilot can read, what each needs, and how each can honestly be used',
      tag: 'sources',
      ok: ok(z.array(job.catalogEntrySchema)),
    },
    {
      access: 'sources:manage',
      method: 'post',
      path: '/sources/preview',
      id: 'previewSource',
      summary: 'Read a source without saving it: what it would bring',
      tag: 'sources',
      body: job.previewSourceSchema,
      ok: ok(job.previewResultSchema),
    },
    {
      access: 'sources:manage',
      method: 'post',
      path: '/sources/from-catalog',
      id: 'createSourceFromCatalog',
      summary: 'Register a source from a catalog entry and what the person typed for it',
      tag: 'sources',
      body: job.createFromCatalogSchema,
      ok: created(job.sourceSchema),
    },
    {
      access: 'sources:manage',
      method: 'get',
      path: '/sources/{id}/runs',
      id: 'listSourceRuns',
      summary: 'The last reads of a source and how each went',
      tag: 'sources',
      params: idParams,
      ok: ok(z.array(job.sourceRunSchema)),
    },
    {
      access: 'jobs:write',
      method: 'post',
      path: '/jobs/import',
      id: 'importJobLinks',
      summary: 'Add jobs from their own links, or from pasted text that contains links',
      tag: 'jobs',
      body: job.importLinksSchema,
      ok: ok(job.importResultSchema),
    },
    {
      access: 'sources:manage',
      method: 'post',
      path: '/sources',
      id: 'createSource',
      summary: 'Register a job source of any kind, with its filters',
      tag: 'sources',
      body: job.createSourceSchema,
      ok: created(job.sourceSchema),
    },
    {
      access: 'sources:manage',
      method: 'get',
      path: '/sources',
      id: 'listSources',
      summary: 'List sources',
      tag: 'sources',
      ok: ok(z.array(job.sourceSchema)),
    },
    {
      access: 'sources:manage',
      method: 'patch',
      path: '/sources/{id}',
      id: 'updateSource',
      summary: 'Update or disable a source',
      tag: 'sources',
      params: idParams,
      body: job.updateSourceSchema,
      ok: ok(job.sourceSchema),
    },
    {
      access: 'sources:manage',
      method: 'delete',
      path: '/sources/{id}',
      id: 'deleteSource',
      summary: 'Delete a source that no job came from',
      tag: 'sources',
      params: idParams,
      ok: none,
    },
    {
      access: 'sources:manage',
      method: 'post',
      path: '/sources/{id}/run',
      id: 'runSource',
      summary: 'Poll a source now: fetch, normalize, de-duplicate, add jobs and score them',
      tag: 'sources',
      params: idParams,
      ok: ok(job.runResultSchema),
    },
    {
      access: 'jobs:read',
      method: 'get',
      path: '/matches',
      id: 'listMatches',
      summary: 'Matches, best first, with what is missing and what is strong',
      tag: 'matches',
      query: o(job.listMatchesQuerySchema),
      ok: ok(job.matchPageSchema),
    },
    {
      access: 'candidates:write',
      method: 'post',
      path: '/matches/rescore',
      id: 'rescoreMatches',
      summary: 'Score every open job again for a candidate',
      tag: 'matches',
      body: z.object({ candidateProfileId: z.uuid().optional() }),
      ok: ok(z.object({ matches: z.number().int() })),
    },

    {
      access: 'applications:write',
      method: 'post',
      path: '/applications',
      id: 'createApplication',
      summary: 'Start an application by hand',
      tag: 'applications',
      body: app.createApplicationSchema,
      ok: created(app.applicationDetailSchema),
    },
    {
      access: 'applications:read',
      method: 'get',
      path: '/applications',
      id: 'listApplications',
      summary: 'Applications',
      tag: 'applications',
      query: o(app.listApplicationsQuerySchema),
      ok: ok(app.applicationPageSchema),
    },
    {
      access: 'applications:read',
      method: 'get',
      path: '/applications/summary',
      id: 'summarizeApplications',
      summary: 'How many applications there are in each state',
      tag: 'applications',
      ok: ok(app.applicationSummarySchema),
    },
    {
      access: 'applications:read',
      method: 'get',
      path: '/applications/{id}',
      id: 'getApplication',
      summary: 'An application with its history and the moves open to it',
      tag: 'applications',
      params: idParams,
      ok: ok(app.applicationDetailSchema),
    },
    {
      access: 'applications:write',
      method: 'post',
      path: '/applications/{id}/transition',
      id: 'transitionApplication',
      summary: 'Move an application along the state machine (approval has its own call)',
      tag: 'applications',
      params: idParams,
      body: app.transitionSchema,
      ok: ok(app.applicationDetailSchema),
    },
    {
      access: 'applications:approve',
      method: 'post',
      path: '/applications/{id}/approve',
      id: 'approveApplication',
      summary: 'Approve an application that is ready (only a person can; it records who and when)',
      tag: 'applications',
      params: idParams,
      ok: ok(app.applicationDetailSchema),
    },

    {
      access: 'audit:read',
      method: 'get',
      path: '/audit',
      id: 'listAudit',
      summary: 'The audit trail, newest first',
      tag: 'audit',
      query: page,
    },
    {
      access: 'audit:read',
      method: 'get',
      path: '/audit/verify',
      id: 'verifyAudit',
      summary: 'Recompute the audit hash chain',
      tag: 'audit',
      ok: ok(
        z.object({
          valid: z.boolean(),
          checked: z.number().int(),
          brokenAt: z.number().int().nullable(),
        }),
      ),
    },

    // ---- notifications (your own)
    {
      access: 'signed-in',
      method: 'get',
      path: '/notifications',
      id: 'listNotifications',
      summary: 'Your notifications, newest first',
      tag: 'notifications',
      query: o(listNotificationsQuerySchema),
      ok: ok(notificationPageSchema),
    },
    {
      access: 'signed-in',
      method: 'get',
      path: '/notifications/unread-count',
      id: 'unreadCount',
      summary: 'How many notifications you have not read',
      tag: 'notifications',
      ok: ok(z.object({ count: z.number().int() })),
    },
    {
      access: 'signed-in',
      method: 'post',
      path: '/notifications/read-all',
      id: 'readAllNotifications',
      summary: 'Mark all your notifications as read',
      tag: 'notifications',
      ok: ok(z.object({ updated: z.number().int() })),
    },
    {
      access: 'signed-in',
      method: 'post',
      path: '/notifications/{id}/read',
      id: 'readNotification',
      summary: 'Mark one notification as read',
      tag: 'notifications',
      params: idParams,
      ok: none,
    },

    // ---- plan and usage
    {
      access: 'analytics:read',
      method: 'get',
      path: '/billing',
      id: 'getBilling',
      summary: 'The plan, its limits and what is used',
      tag: 'billing',
      ok: ok(billingSchema),
    },
    {
      access: 'billing:manage',
      method: 'put',
      path: '/billing/plan',
      id: 'changePlan',
      summary:
        'Change the plan. Moving down is free; moving up is free only while no payment provider is connected (otherwise 402: use a checkout)',
      tag: 'billing',
      body: changePlanSchema,
      ok: ok(billingSchema),
    },
    {
      access: 'billing:manage',
      method: 'get',
      path: '/billing/providers',
      id: 'paymentProviders',
      summary:
        'Every way of paying the application knows, and whether it works on this server (with the reason when it does not)',
      tag: 'billing',
      ok: ok(
        z.object({
          connected: z.boolean(),
          providers: z.array(
            z.object({
              id: z.enum(['stripe', 'chapa', 'telebirr']),
              label: z.string(),
              currency: z.enum(['USD', 'ETB']),
              available: z.boolean(),
              reason: z.string().optional(),
            }),
          ),
        }),
      ),
    },
    {
      access: 'billing:manage',
      method: 'post',
      path: '/billing/checkout',
      id: 'startCheckout',
      summary:
        'Buy a bigger plan: returns the provider page to pay on. The plan changes only when the provider confirms the payment',
      tag: 'billing',
      body: checkoutSchema,
      ok: created(z.object({ orderId: z.uuid(), checkoutUrl: z.url() })),
    },
    {
      access: 'billing:manage',
      method: 'get',
      path: '/billing/orders',
      id: 'paymentOrders',
      summary: 'The latest payment attempts of this workspace',
      tag: 'billing',
      ok: ok(z.array(paymentOrderSchema)),
    },
    {
      access: 'billing:manage',
      method: 'post',
      path: '/billing/orders/{id}/check',
      id: 'checkPayment',
      summary:
        'Ask the payment provider now whether a pending payment went through (its webhook may be late); the plan changes only if it did',
      tag: 'billing',
      params: idParams,
      ok: ok(paymentOrderSchema),
    },
    {
      access: 'public',
      method: 'post',
      path: '/billing/webhooks/{provider}',
      id: 'paymentWebhook',
      summary:
        'Where a payment provider reports a payment (signature checked; the provider is then asked whether the order was paid)',
      tag: 'billing',
      ok: ok(z.object({ received: z.boolean() })),
    },

    // ---- two-step sign-in
    {
      access: 'public',
      method: 'post',
      path: '/auth/mfa',
      id: 'loginMfa',
      summary: 'Second step of sign-in: a code or a recovery code',
      tag: 'auth',
      body: mfa.mfaLoginSchema,
      ok: ok(auth.tokenPairSchema),
    },
    {
      access: 'signed-in',
      method: 'get',
      path: '/me/mfa',
      id: 'mfaStatus',
      summary: 'Whether two-step sign-in is on',
      tag: 'security',
      ok: ok(mfa.mfaStatusSchema),
    },
    {
      access: 'signed-in',
      method: 'post',
      path: '/me/mfa/setup',
      id: 'mfaSetup',
      summary: 'Start two-step sign-in: a new secret',
      tag: 'security',
      ok: ok(mfa.mfaSetupSchema),
    },
    {
      access: 'signed-in',
      method: 'post',
      path: '/me/mfa/enable',
      id: 'mfaEnable',
      summary: 'Prove the app works and turn it on; returns recovery codes once',
      tag: 'security',
      body: mfa.mfaEnableSchema,
      ok: ok(mfa.mfaCodesSchema),
    },
    {
      access: 'signed-in',
      method: 'post',
      path: '/me/mfa/recovery-codes',
      id: 'mfaRecoveryCodes',
      summary: 'Replace the recovery codes',
      tag: 'security',
      body: mfa.mfaEnableSchema,
      ok: ok(mfa.mfaCodesSchema),
    },
    {
      access: 'signed-in',
      method: 'post',
      path: '/me/mfa/disable',
      id: 'mfaDisable',
      summary: 'Turn it off: needs the password and a code',
      tag: 'security',
      body: mfa.mfaDisableSchema,
      ok: none,
    },

    // ---- password recovery and change
    {
      access: 'public',
      method: 'post',
      path: '/auth/forgot-password',
      id: 'forgotPassword',
      summary:
        'Ask for a one-time recovery link by email (the answer is the same for every address)',
      tag: 'auth',
      body: auth.forgotPasswordSchema,
      ok: [202, z.object({ accepted: z.boolean() })],
    },
    {
      access: 'public',
      method: 'post',
      path: '/auth/reset-password',
      id: 'resetPassword',
      summary: 'Set a new password with the link from the email; every session ends',
      tag: 'auth',
      body: auth.resetPasswordSchema,
      ok: none,
    },
    {
      access: 'signed-in',
      method: 'post',
      path: '/me/password',
      id: 'changePassword',
      summary: 'Change your own password: needs the current one; every session ends',
      tag: 'security',
      body: auth.changePasswordSchema,
      ok: none,
    },

    // ---- the AI connection
    {
      access: 'ai_config:manage',
      method: 'get',
      path: '/ai/connection',
      id: 'getAiConnection',
      summary: 'Which AI connection is in effect and where it comes from (never the key)',
      tag: 'settings',
      ok: ok(aiConnectionViewSchema),
    },
    {
      access: 'ai_config:manage',
      method: 'put',
      path: '/ai/connection',
      id: 'setAiConnection',
      summary: 'Save this organization AI connection (any vendor), encrypted',
      tag: 'settings',
      body: aiConnectionInputSchema,
      ok: ok(aiConnectionViewSchema),
    },
    {
      access: 'ai_config:manage',
      method: 'delete',
      path: '/ai/connection',
      id: 'removeAiConnection',
      summary: 'Remove the stored AI connection',
      tag: 'settings',
      ok: none,
    },
    {
      access: 'ai_config:manage',
      method: 'post',
      path: '/ai/connection/test',
      id: 'testAiConnection',
      summary: 'Make a tiny real request to prove the connection works',
      tag: 'settings',
      ok: ok(
        z.object({
          ok: z.literal(true),
          vendor: z.string(),
          model: z.string(),
          milliseconds: z.number(),
        }),
      ),
    },

    // ---- review policy, documents and employer emails
    {
      access: 'analytics:read',
      method: 'get',
      path: '/organization/policy',
      id: 'getPolicy',
      summary: 'The organization review rules',
      tag: 'policy',
      ok: ok(policySettingsSchema),
    },
    {
      access: 'organizations:manage',
      method: 'put',
      path: '/organization/policy',
      id: 'setPolicy',
      summary: 'Change the review rules',
      tag: 'policy',
      body: policySettingsSchema,
      ok: ok(policySettingsSchema),
    },
    {
      access: 'applications:read',
      method: 'get',
      path: '/applications/{id}/review',
      id: 'reviewApplication',
      summary: 'The risk review before approving, with reasons',
      tag: 'applications',
      params: idParams,
      ok: ok(
        z.object({
          tier: z.enum(['LOW', 'MEDIUM', 'HIGH']),
          reasons: z.array(z.object({ tier: z.string(), text: z.string() })),
          requiresAcknowledgement: z.boolean(),
          autoSubmitAllowed: z.literal(false),
          autoSubmitNote: z.string(),
        }),
      ),
    },
    {
      access: 'applications:read',
      method: 'get',
      path: '/applications/{id}/documents',
      id: 'listDocuments',
      summary: 'Resume and cover letter versions, with how each statement was checked',
      tag: 'documents',
      params: idParams,
      ok: ok(
        z.object({
          latest: z.array(z.record(z.string(), z.unknown())),
          history: z.array(z.record(z.string(), z.unknown())),
          ai: z.object({
            available: z.boolean(),
            source: z.string().nullable(),
            model: z.string(),
          }),
        }),
      ),
    },
    {
      access: 'applications:write',
      method: 'post',
      path: '/applications/{id}/documents/generate',
      id: 'generateDocument',
      summary:
        'Ask the AI to write a document; every sentence is checked against the candidate record',
      tag: 'documents',
      params: idParams,
      body: z.object({ kind: z.enum(['RESUME', 'COVER_LETTER']) }),
      ok: created(z.record(z.string(), z.unknown())),
    },
    {
      access: 'applications:write',
      method: 'post',
      path: '/applications/{id}/documents/manual',
      id: 'writeDocument',
      summary: 'Save a document a person wrote',
      tag: 'documents',
      params: idParams,
      body: z.object({ kind: z.enum(['RESUME', 'COVER_LETTER']), content: z.string() }),
      ok: created(z.record(z.string(), z.unknown())),
    },
    {
      access: 'applications:read',
      method: 'get',
      path: '/applications/{id}/emails',
      id: 'listEmails',
      summary: 'Employer emails logged for the application',
      tag: 'emails',
      params: idParams,
      ok: ok(z.array(emailSchema)),
    },
    {
      access: 'applications:write',
      method: 'post',
      path: '/applications/{id}/emails',
      id: 'logEmail',
      summary: 'Log an employer email; it is classified and a move is suggested',
      tag: 'emails',
      params: idParams,
      body: logEmailSchema,
      ok: created(emailSchema),
    },
    {
      access: 'applications:write',
      method: 'post',
      path: '/applications/{id}/emails/{emailId}/apply',
      id: 'applyEmail',
      summary: 'Accept the suggested move: the application moves, as you',
      tag: 'emails',
      params: z.object({ id: z.uuid(), emailId: z.uuid() }),
      ok: ok(emailSchema),
    },
    {
      access: 'applications:write',
      method: 'post',
      path: '/applications/{id}/emails/{emailId}/dismiss',
      id: 'dismissEmail',
      summary: 'Ignore the suggestion',
      tag: 'emails',
      params: z.object({ id: z.uuid(), emailId: z.uuid() }),
      ok: ok(emailSchema),
    },
  ];
  for (const s of specs) registry.add(route(s));

  const doc = registry.document() as {
    paths: Record<string, Record<string, Record<string, unknown>>>;
  };
  for (const methods of Object.values(doc.paths)) {
    for (const op of Object.values(methods)) {
      const access = accessByOperation.get(op['operationId'] as string);
      if (access && access !== 'public') op['security'] = [{ bearerAuth: [] }];
    }
  }
  cached = {
    ...doc,
    components: {
      securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } },
    },
  };
  return cached;
}

@Controller()
export class OpenApiController {
  @Public()
  @Get('openapi.json')
  document() {
    return openApiDocument();
  }
}
