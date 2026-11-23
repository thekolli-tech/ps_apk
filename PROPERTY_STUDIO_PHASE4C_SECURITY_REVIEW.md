# Property Studio — Phase 4C Security & Threat Model Review
## Complete Large-File Resumable Upload Architecture

**Date:** November 20, 2026<br/>
**Auditor:** Platform Security Architecture Agent<br/>
**Target Repository:** `thekolli-tech/psbysrj01`<br/>
**Classification:** **CONFIDENTIAL / PRODUCTION SECURITY AUDIT**

---

## 1. Threat Model & Trust Boundaries

The Phase 4C architecture shifts large-file transfer from a serverless proxy model to a client-to-cloud direct resumable model. This introduces distinct trust boundaries that must be explicitly analyzed:

```
+-----------------------------------------------------------------------------------------+
|                               TRUST BOUNDARY ARCHITECTURE                               |
+-----------------------------------------------------------------------------------------+

 [UNTRUSTED ZONE]                  [AUTHENTICATED GATEWAY]           [CLOUD STORAGE]
  Web Browser (Client) ---------->  Vercel Serverless Function ------> Google Drive API
    - Arbitrary binary payload        - Express API                    (Resumable Session)
    - Spoofed headers                 - Neon PostgreSQL
    - Replay attempts                 - Upstash Redis
          |                                                                   ^
          |                                                                   |
          +================= Direct Upload Binary Stream =====================+
                             (Bypasses Serverless Gateway)
```

### Trust Boundary Rules:
1. **The browser client is strictly UNTRUSTED:**
   - Any client-declared metadata (`file.size`, `file.type`, `checksum`) is treated as advisory until verified authoritatively by backend storage inspection.
   - File extensions (.mp4, .mov, .jpg) cannot be trusted to infer actual media file formats.
2. **The Resumable Session URI is a SENSITIVE CAPABILITY TOKEN:**
   - Google Drive resumable session URIs allow any bearer with HTTP PUT access to append bytes to that specific Google Drive file entity without re-authenticating with Google OAuth.
   - If leaked, an attacker could overwrite or corrupt uploaded files, or consume Google Drive storage quota.
3. **The Serverless Function is the POLICY ENFORCER:**
   - Initiates Google Drive sessions using protected server OAuth credentials.
   - Enforces Role-Based Access Control (RBAC), quota boundaries, and session encryption.
   - Authoritatively validates file size, container magic bytes, and checksums before publishing.
4. **Authoritative Media Storage is ISOLATED:**
   - Direct client uploads are restricted to the quarantine folder (`pending/`).
   - Files are moved to `published/` ONLY after complete cryptographic, size, and magic-byte verification.

---

## 2. Insecure Direct Object Reference (IDOR) & RBAC Analysis

| Endpoint | Method | Permitted Actors | Access Control Enforcement | IDOR Resistance |
|---|---|---|---|---|
| `/api/media/upload-intent` | `POST` | Authenticated users for `TESTIMONIAL`; Super Admin for `BROADCAST`, `PROGRAM` | Verifies `req.user`; strictly rejects regular users attempting broadcast/program uploads with HTTP 403. | N/A (Creates new intent bound to `req.user.id`). |
| `/api/media/upload-session/:uploadId` | `GET` | Intent Owner or Super Admin | Reads intent from DB; strictly asserts `intent.user_id === req.user.id \|\| req.user.role === 'SUPER_ADMIN'`. | Verified: Non-owners receive HTTP 403 Forbidden. |
| `/api/media/upload-abort/:uploadId` | `POST` | Intent Owner or Super Admin | Reads intent from DB; strictly asserts `intent.user_id === req.user.id \|\| req.user.role === 'SUPER_ADMIN'`. | Verified: Non-owners receive HTTP 403 Forbidden. |
| `/api/media/upload-complete` | `POST` | Intent Owner or Super Admin | Reads intent from DB; strictly asserts `intent.user_id === req.user.id \|\| req.user.role === 'SUPER_ADMIN'`. | Verified: Non-owners receive HTTP 403 Forbidden. |
| `/api/cron/cleanup-stale-uploads` | `GET` | Vercel Cron (`CRON_SECRET` only) | Constant-time `crypto.timingSafeEqual` Bearer check. Super Admin cookies/sessions without secret are strictly rejected with HTTP 401. | Verified: Unauthorized callers receive HTTP 401 Unauthorized. |
| `/api/cron/cleanup-stale-uploads` | `POST` | Super Admin (`SUPER_ADMIN` role only) | Session authentication + Super Admin role + strict project Origin validation (`psbysrj01.vercel.app`, legitimate `psbysrj01-*.vercel.app` previews, localhost). Custom headers alone cannot bypass origin validation. | Verified: Ordinary users and developers receive HTTP 403; hostile or missing Origin/Referer receives HTTP 403. |

---

## 3. Capability Token Protection (Resumable Session Encryption)

### Vulnerability Addressed:
If Google Drive resumable session URLs are stored in plaintext in database records, any accidental log leak, read-only replica compromise, or unauthorized DB access exposes active upload capability tokens.

### Cryptographic Implementation:
- **Cipher:** AES-256-GCM (Authenticated Encryption with Associated Data).
- **Key Derivation:** HKDF-SHA256 derived from `SESSION_SECRET` with cryptographic domain separation context:
  `PropertyStudio:ResumableSessionURI:v1`
- **Payload Structure:** `iv (12 bytes) || authTag (16 bytes) || ciphertext` encoded as base64.
- **Client Storage Policy:** Plaintext session URIs are NEVER stored in `localStorage`, `sessionStorage`, or IndexedDB. They are held in memory during the active upload transfer and reclaimed.
- **Verification:** Verified by Test 5 in `tests/large-file-direct-upload.test.ts`.

---

## 4. Storage Validation & Anti-Polyglot Defense

### Attack Vector:
An attacker uploads a malicious PHP script, HTML/JavaScript exploit, or executable binary disguised as a video file (`exploit.mp4`) hoping that:
1. The server stores it and serves it with permissive MIME types leading to Cross-Site Scripting (XSS).
2. The file is executed by underlying system workers or media transcoders (e.g., ImageMagick/FFmpeg vulnerabilities).

### Defense-in-Depth Implementation:
1. **Container Magic-Byte Verification:**
   Before publishing, `verifyDriveFile` reads the first 512 bytes of the uploaded file directly from Google Drive using HTTP Range request (`Range: bytes=0-511`) and validates binary container headers:
   - **MP4 / MOV:** Requires `ftyp` signature at offset 4 (`ftypisom`, `ftypmp42`, `ftypqt`, etc.).
   - **WebM / MKV:** Requires EBML identifier `0x1A 0x45 0xDF 0xA3`.
   - **AVI / WAV:** Requires `RIFF....AVI ` or `RIFF....WAVE`.
   - **JPEG:** Requires SOI marker `0xFF 0xD8 0xFF`.
   - **PNG:** Requires 8-byte PNG signature `89 50 4E 47 0D 0A 1A 0A`.
   - **WebP:** Requires `RIFF....WEBP`.
   - **GIF:** Requires `GIF87a` or `GIF89a`.
2. **Dangerous Script, Binary & Executable Signature Rejection:**
   Scans the file header for dangerous signatures:
   - DOS MZ / Windows PE binary signature (`0x4D 0x5A`)
   - Shell script shebang signature (`#!`)
   - `<script` (HTML/SVG XSS polyglots)
   - `<?php` (PHP webshells)
   - `<%` (ASP/JSP webshells)
   - `<!doctype html`, `<html` (HTML injection)
   - `<!entity` (XML External Entity injection)
3. **Exact File Size Matching:**
   Replaces loose approximations with exact size verification: `actualSizeBytes === expectedSizeBytes`. If Google Drive reports even a single byte mismatch, verification fails.
4. **Strict Verification Fail-Closed Behavior:**
   If reading the initial bytes from Google Drive fails or times out, verification strictly returns `verified: false`. It never falls through to approve an unverified file.
5. **Automatic Quarantine & Failed Object Purge:**
   If magic bytes or size checks fail, `deleteDriveFile` is immediately executed. If deletion fails, the failure is recorded in `failure_reason` (`CLEANUP_FAILED`) to enable scheduled retry.

---

## 5. Replay Protection & Concurrency Controls

### Attack Vector:
A malicious or buggy client submits multiple concurrent or sequential `/api/media/upload-complete` requests for the same intent, attempting to create duplicate media records, duplicate reward balances, or override existing published media.

### Implementation:
- `POST /api/media/upload-complete` inspects `intent.status`:
  ```typescript
  if (intent.status === 'COMPLETED' && intent.verified_checksum) {
    res.status(409).json({ error: 'This upload has already been verified and completed.' });
    return;
  }
  ```
- Database finalization uses atomic optimistic locking:
  ```sql
  UPDATE media_upload_intents
  SET status = 'COMPLETED',
      completed_at = NOW(),
      updated_at = NOW(),
      verified_checksum = COALESCE($2, verified_checksum),
      magic_bytes_verified = COALESCE($3, magic_bytes_verified)
  WHERE id = $1 AND (status = 'UPLOADING' OR status = 'PENDING')
  RETURNING id
  ```
- Any subsequent attempt updates 0 rows and returns HTTP 409 Conflict.

---

## 6. Stale-Upload Cleanup & Idempotence Audit

- **Method-Specific Access Control & Origin Defense:**
  - Scheduled Vercel Cron runs exclusively via `GET` and requires a timing-safe `CRON_SECRET` Bearer token. Super Admin credentials alone on `GET` return HTTP 401.
  - Manual triggers run exclusively via `POST` and require an active `SUPER_ADMIN` session plus strict project Origin validation (`isTrustedOrigin`). Allows `psbysrj01.vercel.app`, legitimate preview domains `psbysrj01-*.vercel.app`, and localhost. Rejects foreign `*.vercel.app` origins, attacker sites, or missing Origin/Referer even if custom headers (`X-PS-Action`, `X-Requested-With`) are attached. Ordinary users and developers receive HTTP 403; hostile or missing CSRF receives HTTP 403.
- **Distributed Concurrency Lock & Lease Renewal (`src/server/distributedLock.ts`):**
  - Replaces fragile in-memory locks with an atomic distributed lock.
  - Primary Engine: Upstash Redis REST API (`SET lock:<key> <token> EX <ttl> NX` and atomic Lua `EVAL` script check-and-delete release).
  - Secondary Engine: Atomic SQL lease table (`system_distributed_locks`) in PostgreSQL (`INSERT ... ON CONFLICT ... WHERE expires_at < NOW()`) and SQLite.
  - Lease Renewal: Implements `renewDistributedLock` (via Lua check-and-expire in Redis and conditional timestamp update in SQL). Verified before each batch during execution.
  - Fail-Closed Fault Tolerance: If Redis is configured but unreachable or times out (2000 ms limit), throws `DistributedLockError` and returns HTTP 503 rather than unsafely proceeding or falling back to in-memory locks.
  - Safe Halting on Ownership Loss: If the lock expires during slow external Drive operations or is reclaimed by another worker, renewal returns `false`, causing cleanup to immediately break out of the loop (`lockLost: true`, `HALTED_LOCK_LOST`) without performing further deletions or status mutations.
  - Re-entrancy & Ownership: Lock handles contain a cryptographic invocation token; only the original owner can release or renew the lease. Concurrent invocations receive HTTP 409 Conflict (`CLEANUP_ALREADY_IN_PROGRESS`).
- **Bounded Continuation Strategy:**
  - Enforces a strict 20-second execution ceiling loop processing batches of 25 items, guaranteeing the serverless function finishes well within Vercel's 30-second execution ceiling.
  - Returns `hasMore` and `continuationStatus: 'CONTINUATION_SCHEDULED_NEXT_CYCLE'` when work remains.
- **Live Media Safety Guard:**
  - Prior to issuing any Google Drive deletion command, `isStorageKeyInUse(storageKey)` queries `media_items` in PostgreSQL/SQLite.
  - If a storage key is referenced by any published or active media item (via `storage_key`, `video_url`, or `media_url`), the file is preserved and never deleted from Google Drive.
- **Retry Mechanism:** Orphaned files that could not be deleted on previous runs are tracked via `CLEANUP_FAILED` in `failure_reason` and retried after a 15-minute backoff.

---

## 7. Residual Risks & Staging Verification Requirements

| Residual Risk | Severity | Mitigation Implemented | Pre-Production Validation Required |
|---|---|---|---|
| **Google Drive CORS Preflight Rejection** | **HIGH** | Server passes `Origin` header during resumable session initiation. | **REQUIRED IN STAGING:** Execute a small test upload from a live browser domain and verify that Google's server returns `Access-Control-Allow-Origin`. |
| **Interrupted Upload Offset Discrepancy** | **MEDIUM** | Client queries authoritative offset using Google's `Content-Range: bytes */size` protocol. | **REQUIRED IN STAGING:** Disconnect network midway through a 20 MB upload, reconnect, and confirm that upload resumes from the reported byte offset. |
| **Stale Cleanup Batch Backlog** | **LOW** | Bounded batching of 100 with `hasMore` pagination indicator. | Monitor cron logs to ensure batch execution duration stays under 10 seconds. |
