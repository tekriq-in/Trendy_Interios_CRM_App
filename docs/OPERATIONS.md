# Operations runbook

How the production system is run, how to deploy and roll back, and what to do when something breaks.
For the pipeline itself see [CI_CD.md](CI_CD.md); for security controls see [SECURITY.md](SECURITY.md).

---

## 1. Architecture

| Part | Where | Notes |
|---|---|---|
| Web admin | Vercel (Root Directory `apps/web`) | Next.js. `NEXT_PUBLIC_*` values are baked in at build time. |
| API | Render, Docker (`apps/api/Dockerfile`, context = repo root) | NestJS. Health: `/health/live`, `/health/ready`. |
| Database | MongoDB Atlas | Network Access must allow Render (see troubleshooting). |
| Files | Cloudinary (`DRIVE_PROVIDER=cloudinary`) | The `mock` provider writes to the container disk and loses files on restart; production refuses to start with it. |

Branch flow: feature branch → PR into `dev-env` → (developer promotes) → `dev` → merge deploys to production through `.github/workflows/deploy.yml`.
`dev-env` has **no CI** (by repo rule), so run type-check and tests locally before merging into it.

---

## 2. Configuration

Names only; never commit values. Generate secrets with
`node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`.

**Render (API)**: `NODE_ENV=production`, `MONGODB_URI`, `JWT_SECRET`, `JWT_REFRESH_SECRET`, `SEED_MD_EMAIL`, `SEED_MD_PASSWORD`, `CORS_ORIGIN` (exact Vercel origin, no trailing slash), `DRIVE_PROVIDER=cloudinary`, `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`. Optional: `WHATSAPP_*`, `META_APP_SECRET`, `WA_VERIFY_TOKEN`, `GEMINI_API_KEY`, `GROQ_API_KEY`, `FCM_*`.

**Vercel (web)**: `NEXT_PUBLIC_API_URL` (`https://<api>/api/v1`), `NEXT_PUBLIC_WS_URL` (`https://<api>`). Redeploy after changing them.

**GitHub Actions**: secrets `RENDER_DEPLOY_HOOK_URL` (or `RENDER_API_KEY` + `RENDER_SERVICE_ID`), `VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID`; variable `API_HEALTH_URL`.

The API **refuses to start in production** (and lists every problem at once) if: a JWT secret is under 32 characters or a placeholder, the two secrets are equal, `SEED_MD_PASSWORD` is unset or the default, `DRIVE_PROVIDER=mock`, `CORS_ORIGIN` contains `localhost` or `*`, or `WHATSAPP_PROVIDER=meta` without `META_APP_SECRET`.

In production, `POST /webhooks/whatsapp` returns 403 unless `META_APP_SECRET` is set (it is a public endpoint, so unsigned payloads are never accepted).

---

## 3. Deploy and verify

A merge into `dev` runs CI, then deploys the API, waits until `/health/ready` reports the **commit that was just deployed**, then deploys the web app.

Manual check after any deploy:

```
curl https://<api>/health/ready      # {"status":"ok","db":"connected","commit":"<sha>"}  (sha == the merged commit)
curl -I https://<web>/login          # 200
```

Then sign in as the admin and open the dashboard. A browser console CORS error means `CORS_ORIGIN` is wrong; the API log line is `Blocked request from origin not in CORS_ORIGIN: ...`.

## 4. Roll back

- **Fastest:** Render → service → Events → *Rollback* to the previous deploy; Vercel → Deployments → *Promote to Production* on the previous one. Do the API first if both changed.
- **Permanent:** revert the bad merge commit on `dev` through a PR; the merge redeploys the previous code.
- Database changes are not rolled back by either route. The one schema change to watch is unique indexes (`clientRequestId`); they are built on the first start of the new version.

---

## 5. Health endpoints

| Path | Meaning |
|---|---|
| `/health/live` | Process is up. Does not touch the database (so a Mongo outage never restarts a healthy API). |
| `/health/ready` | Pings Mongo; 503 when unavailable. Returns the running `commit`. Render uses it to gate traffic. |
| `/health` | Legacy combined status; never errors. |

Every response carries `x-request-id`; error bodies include `requestId`. Ask a user for it and search the Render logs for that id.

---

## 6. Backups and restore

Atlas free (M0) clusters have **no automatic backups**. Until the cluster is upgraded, take a dump regularly (daily is reasonable) and store it off-machine:

```
mongodump --uri "$MONGODB_URI" --gzip --archive=ti-$(date +%F).gz
```

Restore into an **empty/new database first** and check it before touching production:

```
mongorestore --uri "<target uri>" --gzip --archive=ti-YYYY-MM-DD.gz --nsFrom "trendy-interiors.*" --nsTo "trendy-restore-test.*"
```

Paid Atlas tiers have Cloud Backup; enable it and test one restore. `activityLog` is append-only: never restore over it selectively.

---

## 7. Rotating secrets

Rotate when a secret has been shared in chat/email, when someone with access leaves, and routinely.

1. **Atlas user password:** Atlas → Database Access → edit user → new password → update `MONGODB_URI` on Render.
2. **JWT secrets:** change both on Render. All users are signed out (expected).
3. **Cloudinary:** regenerate the API secret, update `CLOUDINARY_API_SECRET` on Render.
4. **Admin password:** change it in the app after first login; `SEED_MD_PASSWORD` only matters when the admin user is first created.
5. **GitHub/Vercel/Render tokens:** revoke and recreate, then update the Actions secrets.

---

## 8. Troubleshooting (all seen in practice)

| Symptom | Cause / fix |
|---|---|
| API log: `Unsafe production configuration: - ...` | Startup check, see section 2. Fix the listed variables. |
| Atlas connection fails with `tlsv1 alert internal error` or "IP not whitelisted" | Atlas → Network Access has no active entry for the caller. Render has no fixed IP on the free/starter plan, so it needs `0.0.0.0/0` (the password and TLS protect the database). Check the entry is **Active** and in the right Atlas *project*. |
| Browser: CORS error; API returns 403 `Origin not allowed by CORS` | `CORS_ORIGIN` on Render does not equal the web origin exactly. |
| Login returns 429 | Login is limited to 10 requests/min per IP. Wait a minute. |
| First request after idle takes 30-60 s | Render free instances sleep. Chat, the SLA cron and WhatsApp webhooks do not run while asleep; use a paid plan if they matter. |
| 500 with a `requestId` | Search the API log for that id; the stack trace is logged server-side only. |
| Web built but calls `localhost` | `NEXT_PUBLIC_API_URL` was missing at build time; set it and redeploy. |

---

## 9. Running locally

1. `pnpm install` (Node 20+, pnpm 9). **Never** run `pnpm install` inside a git worktree: worktrees share `node_modules` through junctions and pnpm will prune the main checkout.
2. A local MongoDB, or an Atlas database **other than production**. Use a dedicated database name.
3. `cp apps/api/.env.example apps/api/.env` and set at least `MONGODB_URI`, `JWT_SECRET`, `JWT_REFRESH_SECRET`, `DRIVE_PROVIDER=mock`, `SEED_MD_EMAIL`, `SEED_MD_PASSWORD`. Raise `THROTTLE_LIMIT_GLOBAL` if you script many requests.
4. `cp apps/web/.env.example apps/web/.env` (points at `http://localhost:3001`).
5. `pnpm dev`: API on 3001, web on 3000. In development the seed also creates demo users `gm@`, `head@`, `emp@trendyinterios.in` (passwords in `seed.service.ts`); this never runs in production unless `SEED_DEMO_USERS=true`, so do not set that.

---

## 10. Known open items

- **Next.js 14 has critical/high advisories** (image optimizer RCE, fixed only in 15.5.28+). Production is on Vercel (Linux, platform-managed image optimization), which limits exposure, but plan the 15.x upgrade (needs React 19).
- **MongoDB driver 6** has an SRV-validation advisory fixed in driver 7 (Mongoose 9). Needs DNS control of the cluster hostname to exploit.
- `tar` 6 (install-time, via `bcrypt`) and `websocket-driver` (via Firebase, unused) are flagged; low exposure.
- No ESLint configuration: `lint` scripts are not run in CI.
- GitHub Actions run on Node 20 internally and are being forced to Node 24; bump `checkout`, `setup-node`, `pnpm/action-setup` and the Docker actions in a PR that gets a CI run.
- `dev-env` has no CI. Consider adding it to `pull_request.branches` in `ci.yml`.
