# Security policy

## Reporting a vulnerability

Please report security issues privately through GitHub:
**Security tab > Report a vulnerability** on this repository.

Do not open a public issue for a vulnerability. Include what you found, how to reproduce it and
the affected version or commit. You can expect an acknowledgement within a few days.

## Scope and status

Controls in the API today: tenant isolation by row-level security under a role that cannot bypass
it, default-deny authorization with permissions carried in the token, argon2id password hashing,
rotating refresh tokens with reuse detection, sessions ended when a member is removed, strict input
validation, outside calls to public https addresses only (every address of a name checked, the
connection pinned to what was checked, every redirect checked again), two-step sign-in, sign-in rate
limiting and lockout, organization secrets encrypted at rest, a tamper-evident audit trail, and a rule
that only a person can approve an application (enforced in code and in the database).

Known gaps, listed honestly in the [enterprise bar](docs/enterprise-bar.md): the AI has not been run
against a real provider, no payment has been taken from a real or sandbox account, email addresses are
not verified at registration, and there is no OpenTelemetry, load budget or ASVS review.

## Practices

- No secrets in the repository; CI runs gitleaks on every push.
- Workflow permissions are read-only by default, and third-party actions are pinned by commit SHA.
- Dependencies are locked (`pnpm-lock.yaml`) and installed with `--frozen-lockfile`.
