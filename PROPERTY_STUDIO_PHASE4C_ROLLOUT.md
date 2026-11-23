# Property Studio — Phase 4C Production Rollout Guide
## Complete Large-File Resumable Upload Architecture

**Document Version:** 1.1.0<br/>
**Target Commit Baseline:** [`60651f33ae52b233f04d57b81a564f1f373b2a05`](https://github.com/thekolli-tech/psbysrj01/commit/60651f33ae52b233f04d57b81a564f1f373b2a05)<br/>
**Authoritative Production URL:** `https://psbysrj01.vercel.app`<br/>
**Target Repository:** `thekolli-tech/psbysrj01`<br/>
**Branch:** `main`

---

## 1. Release Readiness Classification

| Area | Status | Verification Detail |
|---|---|---|
| **Backend API Endpoints** | READY | All routes verified locally with automated tests |
| **Database Migrations** | READY | Additive non-destructive schema migrations verified |
| **Vercel Cron Cleanup** | READY | GET (CRON_SECRET) and POST (Super Admin + strict project origin CSRF) with atomic distributed lease renewal |
| **Security & IDOR Rules** | READY | RBAC, session AES-256-GCM encryption, replay protection verified |
| **Content Validation** | READY | Magic-byte checks for MP4, WebM, AVI, JPEG, PNG, MZ, and shebangs |
| **Browser CORS & Live Resume** | **PENDING STAGING VALIDATION** | **Release Blocker:** Requires pre-deployment test with live Google Drive credentials |

---

## 2. Pre-Deployment Configuration Checklist

Confirm the following environment variables in Vercel:

| Environment Variable | Required For | Exposure Rules |
|---|---|---|
| `SESSION_SECRET` | AES-256-GCM domain-separated encryption of capability URIs | Never expose or log |
| `GOOGLE_DRIVE_CLIENT_ID` | Google Drive OAuth2 integration | Secret |
| `GOOGLE_DRIVE_CLIENT_SECRET` | Google Drive OAuth2 integration | Secret |
| `GOOGLE_DRIVE_REFRESH_TOKEN` | Authoritative Google Drive access token generation | Secret |
| `GOOGLE_DRIVE_ROOT_FOLDER_ID` | Storage root directory in Google Drive | Secret |
| `CRON_SECRET` | Authorization for Vercel Cron (`GET /api/cron/cleanup-stale-uploads`) | Secret |
| `UPSTASH_REDIS_REST_URL` | Distributed rate limiting and webhook deduplication | Secret |
| `UPSTASH_REDIS_REST_TOKEN` | Distributed rate limiting authentication | Secret |
| `DATABASE_URL` | Neon PostgreSQL authoritative database | Secret |

---

## 3. Mandatory Pre-Production Staging Validation Protocol

Before directing production user traffic to the direct-to-Drive pipeline, the following two live integration tests must be executed in a staging environment or using a designated non-production Google Drive test folder:

### Test A: Real Browser CORS Preflight & PUT Validation
1. Open the staging web application in Google Chrome or Mozilla Firefox.
2. Open Browser DevTools -> **Network** tab.
3. Authenticate as a test user or Super Admin.
4. Navigate to **Community Testimonials** or **Programs** and select a 5 MB test MP4 video.
5. Click **Upload & Submit**.
6. In DevTools Network tab, inspect the request to `https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=...`:
   - Confirm an `OPTIONS` preflight request is issued.
   - Confirm Google's server responds with HTTP 200/204 and headers:
     - `Access-Control-Allow-Origin: <staging-origin>`
     - `Access-Control-Allow-Methods: PUT, OPTIONS`
     - `Access-Control-Allow-Headers: Content-Length, Content-Range, Content-Type`
     - `Access-Control-Expose-Headers: Range, Location`
   - Confirm the subsequent `PUT` request sends `Content-Range: bytes 0-5242879/5242880`.
   - Confirm Google's server responds with HTTP 200/201 containing `{ "id": "...", "name": "..." }`.
   - Confirm `POST /api/media/upload-complete` succeeds with HTTP 201 Created.
   - Confirm the video is playable from `/api/media/<mediaId>/stream`.

### Test B: Real Upload Interruption & Resumability Validation
1. Select a larger test video (e.g., 25 MB).
2. Throttle network in DevTools to "Slow 3G" or disconnect network midway through the upload (around 40% progress).
3. Observe upload progress halting.
4. Reconnect network after 5 seconds.
5. In DevTools Network tab, observe the recovery query:
   - `PUT <resumableSessionUri>` with `Content-Range: bytes */26214400` and `Content-Length: 0`.
   - Google responds with `HTTP 308 Resume Incomplete` and `Range: bytes=0-<uploadedOffset>`.
   - Client resumes uploading chunks from `bytes <uploadedOffset + 1>-...`.
   - Upload successfully completes without restarting from byte 0.

### Test C: Manual Administrative Cleanup CSRF & Origin Validation
1. In Postman or curl, trigger manual cleanup with a hostile Origin header:
   ```bash
   curl -s -i -X POST "https://<preview-domain>/api/cron/cleanup-stale-uploads" \
     -H "Authorization: Bearer <SUPER_ADMIN_TOKEN>" \
     -H "Origin: https://malicious-attacker.vercel.app"
   ```
   - Confirm server returns **HTTP 403 Forbidden** (`Cross-origin request rejected (CSRF defense)`).
2. Trigger manual cleanup with the legitimate preview origin:
   ```bash
   curl -s -i -X POST "https://<preview-domain>/api/cron/cleanup-stale-uploads?dryRun=true" \
     -H "Authorization: Bearer <SUPER_ADMIN_TOKEN>" \
     -H "Origin: https://<preview-domain>"
   ```
   - Confirm server returns **HTTP 200 OK** with `{ "success": true, "dryRun": true, ... }`.

### Test D: Distributed Lock Concurrency & Multi-Instance Contention
1. Trigger two simultaneous GET requests with `CRON_SECRET` to `/api/cron/cleanup-stale-uploads`.
2. Confirm the first request acquires the lease and returns HTTP 200.
3. Confirm the second concurrent request returns **HTTP 409 Conflict** (`CLEANUP_ALREADY_IN_PROGRESS`).

---

## 4. Post-Deployment Smoke Verification (Read-Only)

After deployment, perform these non-destructive checks against production:

### 1. Health & Database Engine Verification
```bash
curl -s -i https://psbysrj01.vercel.app/api/health
```
- Verify HTTP 200 OK.
- Verify `database.connected === true` and `database.provider === "postgresql"`.
- Verify `X-RateLimit-Engine: upstash_redis`.

### 2. Vercel Cron GET Authentication Check
```bash
# Missing token: must return HTTP 401
curl -s -i https://psbysrj01.vercel.app/api/cron/cleanup-stale-uploads

# Valid token with dryRun: must return HTTP 200
curl -s -i "https://psbysrj01.vercel.app/api/cron/cleanup-stale-uploads?dryRun=true" \
  -H "Authorization: Bearer <CRON_SECRET>"
```

### 3. Google Drive Storage Reporting Check
```bash
curl -s -i https://psbysrj01.vercel.app/api/media/storage/config
```
- Verify `storageProvider === "GOOGLE_DRIVE"` and `configured === true`.
- Verify `limits.maxVideoSizeBytes === 734003200` (700 MB).

---

## 5. Rollback Procedures

If any unexpected regression occurs:
1. **Instant Vercel Rollback:** Navigate to Vercel Dashboard -> Deployments -> locate prior stable commit (`60651f33ae52b233f04d57b81a564f1f373b2a05`) -> click **Instant Rollback**.
2. **Database Compatibility:** All schema changes in Phase 4C are strictly additive (`ADD COLUMN IF NOT EXISTS`). The prior deployment ignores these columns without syntax errors.
