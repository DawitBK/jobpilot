/** Response shapes the web app reads. The API's OpenAPI document is the source of truth. */
export type RoleName = 'OWNER' | 'ADMIN' | 'RECRUITER' | 'CANDIDATE' | 'VIEWER' | string;

export interface Page<T> {
  items: T[];
  page: { limit: number; offset: number; total: number };
}

export interface Me {
  user: { id: string; email: string; fullName: string };
  organization: { id: string; name: string; slug: string; plan: string };
  role: RoleName;
  permissions: string[];
}

export interface Member {
  id: string;
  userId: string;
  email: string;
  fullName: string;
  role: RoleName;
  status: 'ACTIVE' | 'REMOVED';
  joinedAt: string;
}

export interface Skill {
  id: string;
  skillName: string;
  category: string;
  proficiency: string;
  yearsExperience: number | null;
}
export interface Experience {
  id: string;
  companyName: string;
  title: string;
  startDate: string;
  endDate: string | null;
  description: string | null;
  technologies: string[];
}
export interface Education {
  id: string;
  institution: string;
  degree: string;
  field: string | null;
  startDate: string | null;
  endDate: string | null;
}
export interface Project {
  id: string;
  name: string;
  description: string | null;
  technologies: string[];
  url: string | null;
}
export interface Profile {
  id: string;
  userId: string;
  fullName: string;
  headline: string | null;
  summary: string | null;
  targetRoles: string[];
  targetLocations: string[];
  salaryMin: number | null;
  salaryMax: number | null;
  workAuthStatus: string;
  remotePref: string;
  relocationOk: boolean;
  version: number;
  yearsExperience: number;
  skills: Skill[];
  experience: Experience[];
  education: Education[];
  projects: Project[];
}

export interface Job {
  id: string;
  companyId: string;
  companyName: string;
  sourceId: string | null;
  sourceName: string | null;
  title: string;
  description: string;
  location: string | null;
  remoteType: 'REMOTE' | 'HYBRID' | 'ONSITE';
  salaryMin: number | null;
  salaryMax: number | null;
  salaryCurrency: string | null;
  seniority: string | null;
  employmentType: string;
  requiredSkills: string[];
  preferredSkills: string[];
  visaSponsorship: boolean | null;
  applicationUrl: string | null;
  postedAt: string;
  status: 'ACTIVE' | 'EXPIRED' | 'CLOSED';
  version: number;
}

export interface SourceFilters {
  include: string[];
  exclude: string[];
  locations: string[];
  remoteOnly: boolean;
  maxAgeDays?: number;
}

export interface Source {
  id: string;
  type: string;
  name: string;
  config: Record<string, string>;
  enabled: boolean;
  pollIntervalMinutes: number;
  lastRunAt: string | null;
  lastRunStatus: 'OK' | 'ERROR' | null;
  lastRunMessage: string | null;
  filters: SourceFilters;
  presetId: string | null;
  nextRunAt: string | null;
  consecutiveFailures: number;
  version: number;
}

export interface RunResult {
  fetched: number;
  created: number;
  duplicates: number;
  filtered: number;
  discarded: number;
  matched: number;
}

export interface SourceRun {
  id: string;
  startedAt: string;
  finishedAt: string | null;
  status: 'OK' | 'ERROR';
  trigger: 'MANUAL' | 'SCHEDULE';
  fetched: number;
  created: number;
  duplicates: number;
  filtered: number;
  discarded: number;
  message: string | null;
}

export interface CatalogField {
  key: string;
  label: string;
  kind: 'text' | 'url' | 'select' | 'number';
  required?: boolean;
  placeholder?: string;
  help?: string;
  options?: { value: string; label: string }[];
}

export interface CatalogEntry {
  id: string;
  name: string;
  group: string;
  summary: string;
  homepage: string | null;
  access: 'OPEN' | 'CONFIGURE' | 'LINK_ONLY';
  type: string | null;
  fields: CatalogField[];
  note: string | null;
  tested: string | null;
  tags: string[];
  minPollMinutes: number;
  /** What to fill in when adding the recommended set; null when the entry is not part of it. */
  starter: Record<string, string> | null;
}

export interface PreviewResult {
  fetched: number;
  kept: number;
  filtered: number;
  type: string;
  config: Record<string, string>;
  sample: {
    title: string;
    company: string;
    location: string | null;
    url: string | null;
    postedAt: string | null;
  }[];
}

export interface ImportResult {
  results: {
    url: string;
    outcome: 'ADDED' | 'ALREADY_KNOWN' | 'FAILED';
    jobId: string | null;
    title: string | null;
    company: string | null;
    message: string | null;
  }[];
}

export interface Match {
  id: string;
  jobId: string;
  jobTitle: string;
  companyName: string;
  location: string | null;
  remoteType: 'REMOTE' | 'HYBRID' | 'ONSITE';
  postedAt: string;
  applicationUrl: string | null;
  sourceName: string | null;
  candidateProfileId: string;
  overallScore: number;
  technicalScore: number;
  roleScore: number | null;
  locationScore: number;
  salaryScore: number;
  seniorityScore: number;
  missingSkills: string[];
  strongEvidence: string[];
  hardFilters: string[];
  reasons: string[];
  recommendation: 'APPLY' | 'MAYBE' | 'SKIP';
  scoringVersion: string;
}

/** How many applications there are in each stage, over all of them. */
export interface ApplicationSummary {
  total: number;
  byState: Record<string, number>;
}

export interface Application {
  id: string;
  candidateProfileId: string;
  jobId: string;
  jobTitle: string;
  companyName: string;
  state: string;
  stateEnteredAt: string;
  approvedBy: string | null;
  approvedAt: string | null;
  appliedAt: string | null;
  version: number;
}
export interface ApplicationEvent {
  fromState: string | null;
  toState: string;
  actorType: 'SYSTEM' | 'USER' | 'AI_AGENT' | 'BROWSER_WORKER';
  actorId: string | null;
  eventType: string;
  payload: Record<string, unknown>;
  createdAt: string;
}
export interface ApplicationDetail extends Application {
  allowedNext: string[];
  match: {
    overallScore: number;
    recommendation: 'APPLY' | 'MAYBE' | 'SKIP';
    missingSkills: string[];
  } | null;
  events: ApplicationEvent[];
}

export interface AuditEntry {
  id: number;
  actorUserId: string | null;
  actorType: string;
  action: string;
  resourceType: string;
  resourceId: string | null;
  createdAt: string;
}

export interface OrganizationChoice {
  organizationSelectionRequired: true;
  selectionToken: string;
  organizations: { id: string; name: string; role: RoleName }[];
}

export interface NotificationItem {
  id: string;
  kind: string;
  title: string;
  body: string;
  link: string | null;
  read: boolean;
  emailStatus: 'NOT_SENT' | 'SENT' | 'FAILED' | 'SKIPPED';
  createdAt: string;
}

export interface QuotaLine {
  resource: 'members' | 'sources' | 'applications' | 'aiGenerations';
  label: string;
  used: number;
  limit: number | null;
}
export interface PlanSpec {
  name: 'FREE' | 'PRO' | 'TEAM' | 'ENTERPRISE';
  label: string;
  priceUsdPerMonth: number | null;
  priceEtbPerMonth: number | null;
  limits: Record<QuotaLine['resource'], number | null>;
}
export interface Billing {
  plan: PlanSpec['name'];
  quotas: QuotaLine[];
  plans: PlanSpec[];
  payment: { connected: boolean; note: string };
}
export interface PaymentProviders {
  connected: boolean;
  providers: {
    id: string;
    label: string;
    currency: 'USD' | 'ETB';
    available: boolean;
    reason?: string;
  }[];
}
export interface PaymentOrder {
  id: string;
  plan: PlanSpec['name'];
  provider: string;
  amountMinor: number;
  currency: string;
  status: 'PENDING' | 'PAID' | 'FAILED' | 'CANCELLED';
  failure: string | null;
  createdAt: string;
  paidAt: string | null;
}

export interface MfaStatus {
  available: boolean;
  enabled: boolean;
  recoveryCodesLeft: number;
}

export interface Review {
  tier: 'LOW' | 'MEDIUM' | 'HIGH';
  reasons: { tier: 'LOW' | 'MEDIUM' | 'HIGH'; text: string }[];
  requiresAcknowledgement: boolean;
  autoSubmitAllowed: false;
  autoSubmitNote: string;
}

export interface CheckedClaim {
  text: string;
  verdict: 'SUPPORTED' | 'UNSUPPORTED' | 'CONFLICTING' | 'UNKNOWN';
  detail: string;
  evidenceFactIds: string[];
}
export interface DocumentItem {
  id: string;
  kind: 'RESUME' | 'COVER_LETTER';
  version: number;
  content: string;
  claims: CheckedClaim[];
  verdicts: Record<string, number>;
  provider: string;
  model: string;
  redactions: number;
  needsReview: boolean;
  createdAt: string;
}
export interface DocumentsResponse {
  latest: DocumentItem[];
  history: { id: string; kind: string; version: number; provider: string; createdAt: string }[];
  ai: {
    available: boolean;
    source: 'organization' | 'server' | null;
    vendor: string | null;
    model: string | null;
  };
}

export interface EmailItem {
  id: string;
  fromAddress: string;
  subject: string;
  body: string;
  receivedAt: string;
  classification: string;
  confidence: number;
  signals: string[];
  suggestedState: string | null;
  status: 'NEW' | 'ACTED' | 'DISMISSED';
  decidedAt: string | null;
}

export interface PolicySettings {
  minScoreForApproval: number;
  salaryGapPercent: number;
  maxMissingSkills: number;
}
export interface AiConnectionView {
  configured: boolean;
  source: 'organization' | 'server' | null;
  vendor: 'groq' | 'openai' | 'anthropic' | 'custom' | null;
  model: string | null;
  baseUrl: string | null;
  hint: string | null;
}
