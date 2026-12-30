# Deferred Credential Rotation Checklist (`ROTATE_LATER`)

> **STATUS: OPEN — ACTION REQUIRED BY REPOSITORY OWNER**
> Password and key rotation was intentionally deferred during remediation so local `.env` and hosting environments keep working uninterrupted. Replacing plaintext credentials in tracked files does **not** remove exposed credentials from Git history or external caches.

---

## 1. Repository Visibility Finding

- **Remote URL**: `https://github.com/aaradhyawabale/newurjasetu.git`
- **GitHub API Check (`https://api.github.com/repos/aaradhyawabale/newurjasetu`)**:
  - `"private": false`
  - `"visibility": "public"`
- **Impact**: Any credentials ever committed to `main` or remote branches (`origin/feat/migrate-gemini`) are publicly readable in Git history and must be treated as compromised.

---

## 2. Tracked Files & Git History Findings (Secret Values Redacted)

| Credential / Secret Type | Tracked File(s) on `main` | Git History Commits Containing Pattern | Associated Env Variable(s) |
|---|---|---|---|
| **Supabase PostgreSQL URI & DB Password** | `DEPLOYMENT.md` (lines 48, 59) | `4e8d5c1`, `9f9dee3`, `8b38695`, `823c894`, `40b032f`, `d642516`, `70c0d17`, `8826a73` | `DATABASE_URL` |
| **Seeded Demo Account Password** | `DEPLOYMENT.md` (line 67), `prisma/seed.ts` (lines 157, 178) | `70c0d17` (plus earlier seed commits) | Seeded user `demo@urjasetu.gov.in` (no env var; rotate/disable demo user in DB or disable demo login in production) |
| **NuGen AI API Key (`nugen-` prefix)** | Scrubbed from tracked files on `main`; present in git history / `.env.local` pattern | Historical commits on `main` (`4e8d5c1`..`8826a73`) | `NUGEN_API_KEY` |
| **Gemini API Key (`AIzaSy` prefix)** | Present in local `.env` (gitignored) and commit `8a673f4` on `origin/feat/migrate-gemini` | `8a673f4` (`origin/feat/migrate-gemini`) | `GEMINI_API_KEY` (legacy/leftover if still active in Google Cloud) |
| **Session Signing Secret** | Previously fell back to `"urjasetu_fallback_secret_key_32chars_long!"` in `src/server/auth/session.ts` | Present in `70c0d17` and earlier commits | `SESSION_SECRET` |

---

## 3. Environment Variables to Update (Local `.env` + Render / Vercel / Hosting)

Update **all** of the following in both local `.env` / `.env.local` and your cloud hosting dashboards (Vercel / Render):

1. **`DATABASE_URL`**
   - Where to set: Local `.env`, Render Web Service env vars, Vercel Project env vars (if used).
   - Required change: Reset the Supabase PostgreSQL database password and update the connection string everywhere.
2. **`SESSION_SECRET`**
   - Where to set: Local `.env`, Render Web Service env vars, Vercel Project env vars.
   - Required change: Generate a new high-entropy random secret (at least 32 characters; e.g., `openssl rand -base64 48`). Note: `DEPLOYMENT.md` previously misnamed this as `JWT_SECRET` — the application reads **`SESSION_SECRET`** and will fail fast at runtime if missing or < 32 characters.
3. **`NUGEN_API_KEY`**
   - Where to set: Local `.env` / `.env.local`, Render/Vercel env vars.
   - Required change: Revoke the previously committed NuGen key in your NuGen dashboard, issue a new key, and set `NUGEN_API_KEY`.
4. **`GEMINI_API_KEY`** (if still active in Google AI Studio / Google Cloud)
   - Where to set: Google Cloud / AI Studio console (revoke & remove if unused by `main`, or rotate if used by other branches).
   - Note: `main` uses `NuGenProvider` (`NUGEN_API_KEY`), not Gemini. Remove unused `GEMINI_API_KEY` / `GEMINI_MODEL` from local `.env` once no longer needed.
5. **Demo User Account (`demo@urjasetu.gov.in`)**
   - Where to update: Production Supabase `User` table (delete, disable, or change password hash if not intentionally public).

---

## 4. Exact Step-by-Step Rotation Procedure

1. **Rotate Supabase Database Password**:
   - Open Supabase Dashboard -> **Project Settings -> Database -> Database password -> Reset database password**.
   - Generate a strong new password and save it temporarily.
   - Update `DATABASE_URL` in Render/Vercel environment settings and local `.env` with the new password.
   - Restart / redeploy the service and verify `/api/plans` and `/api/auth/login` work.
2. **Rotate `SESSION_SECRET`**:
   - Run `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"` locally.
   - Set `SESSION_SECRET` to that value on Render/Vercel **before** deploying the remediated code (otherwise authenticated routes fail fast on missing/short `SESSION_SECRET`).
   - Update `SESSION_SECRET` in local `.env`. (All existing user cookies will safely invalidate and require re-login.)
3. **Revoke & Rotate `NUGEN_API_KEY` and `GEMINI_API_KEY`**:
   - In NuGen console: revoke old API key(s), generate a fresh `NUGEN_API_KEY`, and update Render/Vercel + local `.env`.
   - In Google Cloud / AI Studio: revoke/delete the exposed `GEMINI_API_KEY` seen on `feat/migrate-gemini` commit `8a673f4`.
4. **Optional (Requires Explicit Approval): Rewrite Git History or Make Repo Private**:
   - Immediately toggle GitHub repo visibility to Private if public exposure is unintended, **or** after rotating all credentials above, rewrite git history across all branches (`git filter-repo` or BFG Repo-Cleaner) and force-push if you want old commits scrubbed.
   - Note: History rewrite does **not** replace credential rotation because GitHub / third-party crawlers already indexed public commits.
