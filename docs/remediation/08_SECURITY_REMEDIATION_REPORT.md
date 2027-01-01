# 08 Security Remediation Report

**Repository**: `aaradhyawabale/newurjasetu` (Public GitHub repo: `"private": false`)  
**Branch**: `fix/remediation` (from `pre-remediation` @ `70c0d17`)  
**Date**: 2027-01-01

---

## 1. Executive Security Summary

All actionable **code and configuration** P0/High vulnerabilities (`AUD-001`, `AUD-002`, `AUD-003`, `AUD-005`, `AUD-006`) have been remediated and verified via security tests (`tests/security/p0-security.test.ts`, `tests/security/p0-batch2.test.ts`), integration suites (`tests/integration/copilot-api.test.ts`, `tests/integration/copilot-nugen-contract.test.ts`, `tests/integration/dataset-registry-api.test.ts`), and production Playwright checks.

**One P0 item (`AUD-004`) remains explicitly `OPEN`:** credential rotation for previously exposed secrets on this **public** repository (`DEPLOYMENT.md`, `prisma/seed.ts`, and historical commits) was intentionally deferred per user instruction so local `.env` and hosting deployments continue operating until the repository owner rotates them following `docs/remediation/ROTATE_LATER.md`.

---

## 2. Vulnerability Register & Verification

| ID | Issue | Fix Applied | Verification Evidence | Status |
|---|---|---|---|---|
| **AUD-001** | Hardcoded `"urjasetu_fallback_secret_key_32chars_long!"` in `src/server/auth/session.ts`; `DEPLOYMENT.md` misnamed variable `JWT_SECRET` | Removed fallback secret completely; `session.ts` now fails fast if `SESSION_SECRET` is absent or `< 32` characters. Updated `DEPLOYMENT.md` to document `SESSION_SECRET`. | `tests/security/p0-security.test.ts` (forged-token rejection + missing/short secret fail-fast) | **FIXED** *(Deploy precondition: set `SESSION_SECRET` ≥ 32 chars on host before deploying)* |
| **AUD-002** | `/api/plans`, `/api/plans/[id]`, `/api/plans/[id]/version`, `/api/plans/[id]/forward` lacked auth/ownership checks; `Plan` model lacked `userId` | Added nullable `Plan.userId` + foreign relation in Prisma schema; enforced authenticated ownership (`401` unauthenticated, `403/404` cross-user & orphan protection); kept civic anonymous workflows functional via `localStorage` + `/api/auth/me?optional=1` sync without login wall. | `tests/security/p0-batch2.test.ts` (`AUD-002a/b/c` incl. disposable SQLite up/down migration); Playwright verified zero `/api/` `401`s during anonymous browsing | **FIXED** *(Production Supabase PostgreSQL additive migration requires owner approval prior to deploy)* |
| **AUD-003** | Unauthenticated `POST /api/copilot/configure` mutated `process.env` and wrote `.env.local`; `src/server/ai/diagnostic.ts` leaked key substrings & resolved DNS IPs | Disabled runtime `.env.local` writes and `process.env` mutation (`401` unauthenticated, `403 RUNTIME_ENV_MUTATION_DISABLED` even when authenticated); stripped DNS IPs and key substrings from `diagnostic.ts`; gated `GET /api/copilot?diagnostic=true` behind `requireAuthUser`. | `tests/security/p0-security.test.ts`, `tests/integration/copilot-nugen-contract.test.ts`, `tests/unit/diagnostic.test.ts`, Playwright `copilotConfigureStatus: 401` | **FIXED** |
| **AUD-004** | Plaintext Supabase PostgreSQL URI & DB password in `DEPLOYMENT.md`, demo password in `DEPLOYMENT.md` & `prisma/seed.ts`, plus `NUGEN_API_KEY` / `GEMINI_API_KEY` in Git history (`4e8d5c1`..`8826a73`, `8a673f4`) of public repo | Scrubbed secrets from tracked files (`DEPLOYMENT.md` placeholders `<DATABASE_PASSWORD>`, env-driven `prisma/seed.ts`). All DB access reads strictly from `DATABASE_URL` env var. Full procedure recorded in `docs/remediation/ROTATE_LATER.md`. | `tests/security/p0-security.test.ts` tracked-file scan passed; GitHub API verified repo is public (`private: false`) | **OPEN (Rotation Deferred)** |
| **AUD-005** | Wildcard CORS `Access-Control-Allow-Origin: "*"` with `Access-Control-Allow-Credentials: "true"` in `next.config.mjs`; unauthenticated global candidate cache mutation (`POST /api/interventions/candidates`); no auth rate limits or plan payload caps | Removed wildcard CORS + credentials; added bounded IP/route rate limiter on `/api/auth/login` & `/register`; required auth on `POST /api/interventions/candidates`, `POST /api/copilot`, and mutation routes; enforced `256 KB` payload limits on `/api/plans*`. | `tests/security/p0-security.test.ts` (CORS), `tests/security/p0-batch2.test.ts` (`AUD-005b` rate limit & cache mutation), `tests/integration/dataset-registry-api.test.ts`, Playwright `copilotUnauthStatus: 401` | **FIXED** |
| **AUD-006** | Unsanitized `Content-Disposition` filenames in PDF download routes; raw `error.message` / internal stack & DB connection string leakage in 500 responses | Added `sanitizeHeaderFilename` across `analyses/[id]/pdf`, `zone/[id]/dossier-pdf`, and `scenarios/[id]/compare/pdf`; sanitized error responses to suppress DB URIs and stack details on 500s. | `tests/security/p0-batch2.test.ts` (`AUD-006`), Playwright dummy-DB `POST /api/auth/login` check (`loginOfflineStatus: 500`, `loginLeaksDbUrl: false`) | **FIXED** |

---

## 3. Mandatory Pre-Deployment Security Checklist for Host Owner
1. **Set `SESSION_SECRET`** (≥ 32 random chars) in Render / Vercel / local `.env` **before** deploying `fix/remediation`; without it, auth/session routes fail fast.
2. **Apply additive PostgreSQL schema migration** (`Plan.userId` nullable column) against production Supabase **before** deploying updated `/api/plans*` queries.
3. **Rotate all exposed credentials** in `docs/remediation/ROTATE_LATER.md` (`DATABASE_URL` password, `NUGEN_API_KEY`, legacy `GEMINI_API_KEY`, `SESSION_SECRET`, and `demo@urjasetu.gov.in` account password / removal), and consider making the GitHub repository private before or alongside history scrubbing.
