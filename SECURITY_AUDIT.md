# PulseWorks Security Audit

## Finding

`npm audit` reports a **moderate** vulnerability in `glob` (installed version `7.2.3`), a transitive development dependency of Jest 29.7.0.

- Advisory: GHSA-c6wh-w8c3-cv3g
- Impact: An absolute `ignore` pattern may be bypassed when the configured root or current working directory contains braces. This affects test tooling; `npm audit --omit=dev` reports zero vulnerabilities.

## Remediation attempt

Ran `npm audit fix`. It made no dependency changes because the available suggested resolution requires `npm audit fix --force`, which would downgrade Jest to 25. Kept Jest 29 to avoid that breaking change; the `glob` advisory remains unresolved.

## Verification

- `npm audit`: 18 moderate findings in the Jest-related dependency tree, including `glob`.
- `npm audit --omit=dev`: zero vulnerabilities.
- `npm run test:jest`: 1 suite passed, 9 tests passed.
