# Property Studio — Phase 4C.1 Architecture Verification & Decision Audit

**Repository Root:** `C:\Users\ADMIN\Downloads\psbysrj01`<br/>
**Live Production Commit:** [`60651f33ae52b233f04d57b81a564f1f373b2a05`](https://github.com/thekolli-tech/psbysrj01/commit/60651f33ae52b233f04d57b81a564f1f373b2a05)<br/>
**Production URL:** `https://psbysrj01.vercel.app`<br/>
**Investigation Mode:** Strict READ-ONLY Architecture Audit<br/>
**Date:** November 20, 2026

---

## 1. Executive Summary

This audit investigates the production readiness, feasibility, and security of large-file media uploads (up to 700 MB) for Property Studio.

### Core Discoveries:
1. **The Vercel Serverless Bottleneck:** The current architecture routes media uploads through Express endpoints on Vercel (`/api/media/drive-upload` and `/api/media/upload-direct/:uploadId`). In production on Vercel, Serverless Functions enforce a **hard 4.5 MB uncompressed request body limit** (`FUNCTION_PAYLOAD_TOO_LARGE`) and a **30-second execution timeout** (`maxDuration: 30` in `vercel.json`). Passing 500 MB or 700 MB uploads through Vercel is physically impossible. Uploads must bypass the Vercel serverless request body entirely.
2. **Google Drive Direct Resumable Upload is Highly Feasible:** Google Drive API v3 supports direct browser-to-storage uploads via its Resumable Upload protocol. The server initiates the session using its OAuth refresh token and passes the session URI to the browser. The session URI is cryptographically scoped to that specific file, does **not** expose the Google OAuth token or refresh token, and supports CORS (when initiated with the client's `Origin` header), chunked uploading, progress tracking, and interruption recovery.
3. **MinIO / S3 is NOT Implemented:** A comprehensive audit of `package.json`, codebase, and environment configurations revealed that MinIO and AWS S3 have **zero integration** in the repository. They appear only as type annotations (`'s3' | 'r2'`) and mock test strings. Adopting MinIO would require setting up new external server infrastructure, whereas Google Drive credentials already exist and are active in Vercel Production.
4. **Correction of Previous Authorization Analysis:** The Phase 4C initial report claimed that the direct upload endpoint allowed any authenticated user to upload if an intent ID was known. **This claim was incorrect.** Database-level ownership verification in `pgClaimUploadIntent` (`AND ($2 = TRUE OR user_id = $3)`) strictly prevents unauthorized users from claiming or uploading to another user's intent, returning `HTTP 403 Forbidden`.
5. **Critical Finding in Programs & Testimonials:** Direct video uploads in `ProgramsView.tsx` and `PSTestimonialsView.tsx` store video blobs strictly in the client browser's local **`IndexedDB`** (`ps_programs_media` / `ps_testimonial_videos`). The backend receives only metadata and a placeholder URL (`/api/programs/:id/video`), which has no server-side handler. Consequently, direct video uploads are visible only on the device that uploaded them; other users receive a broken player (404).

---

## 2. Exact Source Code References

| Capability / Flow | File Path | Line Range | Description |
| :--- | :--- | :--- | :--- |
| **Drive Resumable Session Initiation** | [`src/server/googleDriveStorage.ts`](file:///c:/Users/ADMIN/Downloads/psbysrj01/src/server/googleDriveStorage.ts#L375-L412) | L375–412 | Initiates resumable session with Google Drive API v3; extracts `location` session URI. |
| **Drive Stream Pipe (Current Bottleneck)**| [`src/server/googleDriveStorage.ts`](file:///c:/Users/ADMIN/Downloads/psbysrj01/src/server/googleDriveStorage.ts#L418-L461) | L418–461 | Pipes Express `req` stream to Google Drive `uploadUri` with `duplex: 'half'`. |
| **File Verification Logic** | [`src/server/googleDriveStorage.ts`](file:///c:/Users/ADMIN/Downloads/psbysrj01/src/server/googleDriveStorage.ts#L467-L528) | L467–528 | Inspects Google Drive file metadata (`fields=id,name,size,mimeType,trashed`). |
| **Secret Vault & Encryption** | [`src/server/googleDriveStorage.ts`](file:///c:/Users/ADMIN/Downloads/psbysrj01/src/server/googleDriveStorage.ts#L42-L122) | L42–122 | AES-256-GCM encryption for stored refresh tokens in `.credentials/google-drive.enc`. |
| **Upload Intent API** | [`server.ts`](file:///c:/Users/ADMIN/Downloads/psbysrj01/server.ts#L3983-L4030) | L3983–4030 | `POST /api/media/upload-intent`: Super Admin only; validates limits; inserts `PENDING` intent. |
| **Drive Upload Proxy Route** | [`server.ts`](file:///c:/Users/ADMIN/Downloads/psbysrj01/server.ts#L4033-L4128) | L4033–4128 | `POST/PUT /api/media/drive-upload`: Claims intent, starts Drive session, proxies byte stream. |
| **Upload Finalization API** | [`server.ts`](file:///c:/Users/ADMIN/Downloads/psbysrj01/server.ts#L4131-L4262) | L4131–4262 | `POST /api/media/upload-complete`: Verifies in Drive, moves folder, writes `media_items`. |
| **Direct Upload Handler** | [`server.ts`](file:///c:/Users/ADMIN/Downloads/psbysrj01/server.ts#L4265-L4366) | L4265–4366 | `POST/PUT /api/media/upload-direct/:uploadId`: Direct stream listener, counts bytes, finalizes. |
| **Media Stream Delivery** | [`server.ts`](file:///c:/Users/ADMIN/Downloads/psbysrj01/server.ts#L4369-L4448) | L4369–4448 | `GET /api/media/:id/stream`: Role-gated streaming from Drive with HTTP 206 Range support. |
| **Atomic Claim State Machine** | [`src/server/postgresRepo.ts`](file:///c:/Users/ADMIN/Downloads/psbysrj01/src/server/postgresRepo.ts#L3622-L3697) | L3622–3697 | Atomic SQL `UPDATE ... RETURNING` locking intent, enforcing ownership & 15m recovery. |
| **Media Engine Frontend Flow** | [`src/components/media/MediaEngine.tsx`](file:///c:/Users/ADMIN/Downloads/psbysrj01/src/components/media/MediaEngine.tsx#L305-L396) | L305–396 | XHR binary upload to backend proxy; triggers `/api/media/upload-complete`. |
| **Programs IndexedDB Storage** | [`src/components/programs/ProgramsView.tsx`](file:///c:/Users/ADMIN/Downloads/psbysrj01/src/components/programs/ProgramsView.tsx#L63-L100) | L63–100 | Saves 700 MB video blob to local IndexedDB store `ps_programs_media`. |
| **Testimonials IndexedDB Storage** | [`src/components/testimonials/PSTestimonialsView.tsx`](file:///c:/Users/ADMIN/Downloads/psbysrj01/src/components/testimonials/PSTestimonialsView.tsx#L79-L115) | L79–115 | Saves 700 MB video blob to local IndexedDB store `ps_testimonial_videos`. |

---

## 3. Google Drive Direct Resumable Upload Feasibility Audit

### A. Technical Protocol Analysis
Google Drive API v3 provides a standard **Resumable Upload Protocol** designed specifically for large files:

1. **Session Creation (Server-Side):**
   - The server calls `POST https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable` authenticated with its OAuth access token (`Authorization: Bearer <token>`).
   - The request contains metadata (file name, parent folder, MIME type, declared size).
   - **Crucial CORS Header:** When the server includes `Origin: https://psbysrj01.vercel.app` in the initiation request, Google Drive API records the authorized origin and enables browser-level CORS.
   - Google Drive returns `HTTP 200/201` with a `Location` header containing the unique session URI:
     `https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=<UNIQUE_SESSION_HASH>`

2. **Authorization Model of the Session URI:**
   - Once generated, **the session URI acts as a self-contained capability token**.
   - Subsequent `PUT` requests to the session URI **DO NOT require the `Authorization` header**.
   - The session URI is strictly restricted to uploading data into that specific, pre-allocated file target.

3. **Browser Direct Upload Execution:**
   - The browser dispatches chunked or monolithic `PUT` requests directly to `https://www.googleapis.com/...`:
     ```http
     PUT /upload/drive/v3/files?uploadType=resumable&upload_id=... HTTP/1.1
     Content-Length: 10485760
     Content-Range: bytes 0-10485759/524288000
     ```
   - Google responds with `HTTP 308 Resume Incomplete` and `Range: bytes=0-10485759`.
   - On the final byte, Google responds with `HTTP 200 OK` or `201 Created` with the final file metadata JSON (`{ id, name, size, mimeType }`).

4. **Interruption Recovery & Progress Reporting:**
   - **Progress:** Standard browser `xhr.upload.onprogress` tracks uploaded bytes in real time.
   - **Network Drop / Browser Refresh:** If the connection drops at 450 MB of a 500 MB upload, the browser queries Google Drive:
     ```http
     PUT <sessionUri> HTTP/1.1
     Content-Length: 0
     Content-Range: bytes */524288000
     ```
     Google returns `HTTP 308 Resume Incomplete` with `Range: bytes=0-471859199`. The browser resumes uploading starting from byte `471859200`.

5. **Session Expiry & Lifecycle:**
   - Google Drive resumable session URIs expire after **7 days** (168 hours).
   - If expired, `PUT` requests return `HTTP 404 Not Found`.

### B. Security Implications of Exposing the Session URI

| Security Concern | Risk Level | Evaluation & Built-in Protection | Required Hardening |
| :--- | :---: | :--- | :--- |
| **OAuth Token Exposure** | **Zero Risk** | The session URI contains only an opaque `upload_id`. The server's OAuth access token and refresh token are **never** included or exposed to the client. | None needed. |
| **Lateral Drive Access** | **Zero Risk** | The URI cannot be used to list, read, modify, or delete any other files or folders in Google Drive. It is write-only for that single target. | None needed. |
| **Log Leakage** | **Medium** | If the session URI is passed in URL query strings, proxies and CDN logs could record it. | Return the session URI strictly in the **JSON response body** of `POST /api/media/upload-intent`. |
| **Cross-User Session Theft** | **Low** | The session URI is returned only to the authenticated Super Admin who initiated the intent. | Enforce that only the intent owner can fetch the URI. |
| **Replay Attacks** | **Zero Risk** | Once the upload completes, Google Drive closes the session. Subsequent `PUT` attempts return `HTTP 400/404`. | Enforce single-use database finalization in `upload-complete`. |

---

## 4. MinIO and AWS S3 Integration Status

A complete search of the repository, dependencies, and configuration yielded the following findings:

1. **`package.json` Audit:**
   - `@aws-sdk/client-s3`: **NOT INSTALLED**
   - `@aws-sdk/s3-request-presigner`: **NOT INSTALLED**
   - `minio`: **NOT INSTALLED**
2. **Codebase Inspection:**
   - Zero S3 client instances (`S3Client`, `new Minio.Client`) exist in any file.
   - Zero S3 commands (`PutObjectCommand`, `CreateMultipartUploadCommand`) exist.
   - `s3` and `r2` appear only as static TypeScript union types in [`src/server/mediaStorage.ts#L11`](file:///c:/Users/ADMIN/Downloads/psbysrj01/src/server/mediaStorage.ts#L11):
     ```typescript
     provider: 'google_drive' | 's3' | 'r2' | 'cloudflare_stream' | null;
     ```
   - `CLOUDFLARE_R2` appears only as a legacy fallback default string in `db.ts` and mock tests.
3. **Configuration & Credentials Audit:**
   - In Vercel Production environment variables: `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `S3_BUCKET`, and `MINIO_ENDPOINT` are **completely absent**.
   - In contrast, Google Drive credentials (`GOOGLE_DRIVE_CLIENT_ID`, `GOOGLE_DRIVE_CLIENT_SECRET`, `GOOGLE_DRIVE_REFRESH_TOKEN`, `GOOGLE_DRIVE_ROOT_FOLDER_ID`) are **already deployed and configured in Vercel Production**.

**Conclusion:** MinIO and S3 are **NOT IMPLEMENTED**. Any transition to MinIO requires full greenfield integration and provisioning of external storage infrastructure.

---

## 5. File Integrity and Verification Audit

Inspection of `verifyDriveFile()` in [`src/server/googleDriveStorage.ts#L467-L528`](file:///c:/Users/ADMIN/Downloads/psbysrj01/src/server/googleDriveStorage.ts#L467-L528) and `server.ts#L4187-L4197`:

```typescript
// src/server/googleDriveStorage.ts lines 509-518
const actualSizeBytes = Number(data.size || 0);
const actualMimeType = data.mimeType || '';

if (actualSizeBytes <= 0) {
  return { verified: false, error: 'File in Google Drive is empty (0 bytes).' };
}

if (expectedSize && actualSizeBytes > expectedSize * 1.5) {
  return { verified: false, error: `Uploaded size (${actualSizeBytes}) exceeds expected limit (${expectedSize}).` };
}
```

### Specific Integrity Findings:
1. **Exact Size Match:** **NOT ENFORCED.** The code does not check `actualSizeBytes === expectedSize`.
2. **Partial / Truncated Uploads:** **CAN PASS VERIFICATION.** If a user declared a 500 MB video, but only 20 MB was uploaded before connection was lost, `actualSizeBytes = 20 MB > 0` and `20 MB <= 500 MB * 1.5` is `true`. The truncated file **passes verification** and will be published.
3. **Oversized Uploads:** Files up to **150%** of the declared size pass verification. If a user declared 100 MB, an uploaded file of 149 MB is accepted.
4. **MIME Type Inspection:** **NO MAGIC BYTE VALIDATION.** Google Drive returns the MIME type supplied during metadata initialization (`params.contentType`). No binary magic-byte inspection (e.g. checking `ftyp` box for MP4) is performed. An attacker could upload an executable or HTML payload with `Content-Type: video/mp4`.
5. **Checksums (MD5/SHA-256):** **NOT COMPUTED OR CHECKED.** Google Drive API v3 provides an `md5Checksum` field in the file resource, but the query in line 489 requests only `fields=id,name,size,mimeType,trashed`. The hash is neither fetched nor compared.
6. **Failed Verification Quarantine:** If verification fails (`!verification.verified`), `server.ts` returns `HTTP 400`, but **does NOT delete the file from Google Drive** and does not mark the intent as `FAILED`. The unverified object remains in the `pending/` folder indefinitely.
7. **Media Record Insertion:** A `media_items` row is created only after `verification.verified` succeeds; however, because the verification logic allows truncated files, corrupted media records can still be inserted.

---

## 6. Abandoned Upload Cleanup Audit

An exhaustive search across `server.ts`, `src/server/`, and `scripts/` revealed:

1. **Scheduled Jobs / Cron Tasks:** **ZERO.** No Vercel Crons (`crons` array in `vercel.json`), node-cron, or queue workers exist.
2. **Expired Intent Cleanup:** Rows in `media_upload_intents` that expire or fail are **never deleted or purged** from PostgreSQL.
3. **Pending Google Drive Object Cleanup:** When an upload starts, Google Drive creates a file in `pending/`. If the user closes the browser or never calls `/api/media/upload-complete`, that file sits in Google Drive `pending/` permanently.
4. **Inline Cleanup Only:** The only cleanup that exists is an inline `try/catch` in `handleGoogleDriveUploadStream` ([server.ts#L4114](file:///c:/Users/ADMIN/Downloads/psbysrj01/server.ts#L4114)), which calls `deleteDriveFile()` only if the streaming request throws during active execution. It does not handle network disconnects, tab closures, or abandoned intents.

---

## 7. Rechecked Authorization Matrix

Detailed trace of authentication, role verification, and ownership enforcement:

| Endpoint | HTTP Method | Middleware | Ownership Check in Handler | Effective Security Policy |
| :--- | :--- | :--- | :--- | :--- |
| `/api/media/upload-intent` | `POST` | `requireSuperAdminOnly` | Sets `user_id = req.user.id` | **Super Admin only.** Rejects normal users (403) and unauthenticated (401). |
| `/api/media/drive-upload` | `POST`, `PUT` | `requireSuperAdminOnly` | `claimUploadIntent(id, user.id, isSuperAdmin)` | **Super Admin only.** Rejects normal users (403) and unauthenticated (401). |
| `/api/media/upload-direct/:uploadId` | `POST`, `PUT` | `requireAuth` | `claimUploadIntent(id, user.id, isSuperAdmin)` | **Authenticated & Owner bound.** Rejects unauthenticated (401); rejects non-owners (403). |
| `/api/media/upload-complete` | `POST` | `requireSuperAdminOnly` | `intent.user_id !== req.user.id && !isSuperAdmin` | **Super Admin only & Owner bound.** |
| `/api/media/:id/stream` | `GET` | *(Public)* | Published status or Super Admin | **Public for published media; Super Admin only for drafts.** |
| `/api/media/:id` | `DELETE` | `requireSuperAdminOnly` | Validated in handler | **Super Admin only.** |

### Resolution of Earlier Claim Regarding `/api/media/upload-direct/:uploadId`
The previous report suggested that the direct upload endpoint allowed any authenticated user to upload if an intent ID was known. **This is refuted by the source code.**

In [`src/server/postgresRepo.ts#L3628-L3640`](file:///c:/Users/ADMIN/Downloads/psbysrj01/src/server/postgresRepo.ts#L3628-L3640):
```sql
UPDATE media_upload_intents
SET status = 'UPLOADING', updated_at = NOW()
WHERE id = $1
  AND ($2 = TRUE OR user_id = $3)
  AND (status = 'PENDING' OR (status = 'UPLOADING' AND updated_at < NOW() - make_interval(mins => $4)))
  AND expires_at > NOW()
RETURNING *
```
Where `$2 = isSuperAdmin` and `$3 = req.user.id`.
If User B (non-admin) discovers an upload ID created by User A:
1. The `UPDATE` query matches 0 rows because `user_id = $3` is false and `$2` is false.
2. Lines 3674–3677 immediately execute:
   ```typescript
   if (row.user_id !== userId && !isSuperAdmin) {
     return { success: false, status: 403, error: 'Access denied: You do not own this upload session.' };
   }
   ```
3. The server rejects the attempt with **HTTP 403 Forbidden**.
4. Automated test `tests/security-phase3.test.ts#L440` confirms this: non-owners are strictly rejected with code 403.

---

## 8. Programs and Testimonials: IndexedDB Investigation

Detailed inspection of `ProgramsView.tsx` and `PSTestimonialsView.tsx`:

### What is actually saved:
1. **Client Browser Storage:** When an admin or user selects a direct video file (up to 700 MB) in Programs or Testimonials, the browser executes:
   ```typescript
   await saveVideoBlob(programId, selectedFile); // IndexedDB: ps_programs_media / videos
   ```
   The binary video file is stored **exclusively in the browser's local IndexedDB**.
2. **Backend Submission:** The frontend dispatches a JSON `POST` request to `/api/programs` or `/api/testimonials/video` containing:
   ```json
   {
     "title": "...",
     "videoUrl": "/api/programs/prog_12345/video",
     "fileName": "walkthrough.mp4",
     "fileSizeBytes": 450000000
   }
   ```
3. **The 404 Playback Defect:**
   - The route `/api/programs/:id/video` **does not exist** on the Express backend.
   - When any other visitor or device opens that program, `loadVideoBlob(id)` in their browser returns `null`. The player falls back to `activeModalArticle.videoUrl` (`/api/programs/.../video`), which immediately fails with **HTTP 404**.
4. **Data Loss Risk:**
   - If the uploading user clears browser history, browses in incognito mode, or switches computers, the video file is permanently lost.
5. **Migration Impact:**
   - Existing database records for Programs and Testimonials that have `videoUrl` pointing to `/api/programs/.../video` contain **dead local references**.
   - Moving to cloud storage requires migrating the upload mechanism in `ProgramsView.tsx` and `PSTestimonialsView.tsx` to the unified direct storage upload flow.

---

## 9. Comprehensive Comparison of Viable Target Architectures

| Comparison Dimension | Option A: Direct Browser-to-Google-Drive Resumable Upload | Option B: Direct Browser-to-S3-Compatible Multipart Storage (MinIO / Cloudflare R2) |
| :--- | :--- | :--- |
| **1. Implementation Effort** | **Low (1–2 days).** 90% of the backend logic already exists in `googleDriveStorage.ts`. Only session initiation adjustments and frontend XHR target switch are needed. | **High (1–2 weeks).** Greenfield implementation. Requires S3 SDK, bucket provisioning, CORS policies, multipart orchestration, and test suites. |
| **2. Infrastructure Readiness** | **Ready.** Google Drive credentials and folder hierarchies are already deployed and authenticated in Vercel Production. | **Not Ready.** Requires purchasing/provisioning external MinIO server or Cloudflare R2 / AWS S3 account. |
| **3. Dependencies Footprint** | **0 new dependencies.** Uses existing native `fetch`. | **Adds 2 dependencies** (`@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner`). |
| **4. Upload Size & Resumability** | Supports up to 500 MB (expandable to 5 TB). True resumability via Google Drive's byte-range protocol. | Supports up to 5 TB. True resumability via S3 Multipart Upload (5 MB – 50 MB parts). |
| **5. Storage Costs** | **Zero additional cost.** Uses existing Google Workspace / Google One Drive storage attached to the organization. | MinIO: server hosting costs ($20–$80/mo). Cloudflare R2: $0.015/GB/mo storage. |
| **6. Bandwidth / Egress Costs** | **Free.** Google Drive does not bill for egress. | Cloudflare R2: **Free egress**. AWS S3: $0.09/GB egress. MinIO: VPS bandwidth limits. |
| **7. Playback & Seeking** | Currently proxied via `/api/media/:id/stream` with HTTP 206 Range support. Subject to Google Drive download quota if traffic spikes. | Superior for video streaming. Pre-signed `GET` URLs or Cloudflare CDN caching with native Range seeking. Zero proxying. |
| **8. Security & Scope** | Session URI is write-only for a single file. OAuth credentials stay on server. | Pre-signed URLs are tightly scoped to specific object keys and HTTP verbs. |
| **9. Programs/Testimonials Compatibility** | Unifies Media Studio, Programs, and Testimonials under one Google Drive storage root. | Unifies all three under S3 object storage. |

---

## 10. Final Architecture Recommendation

### Recommendation: **Option A (Direct Browser-to-Google-Drive Resumable Upload)** for immediate Phase 4C implementation, with an architectural abstraction layer for future S3/R2 migration.

### Justification:
1. **Solves the Vercel 4.5 MB Blocker Immediately:** Direct browser-to-Drive uploading eliminates Vercel from the byte stream path. Uploads of 500 MB to 700 MB will succeed without hitting Vercel's 4.5 MB payload limit or 30-second execution timeout.
2. **Zero Infrastructure Overhead:** Google Drive credentials are already active in production. It requires no new third-party accounts, no server provisioning, and zero new npm dependencies.
3. **Preserves Existing Investments:** Fully utilizes the existing AES-256-GCM secret vault, OAuth refresh token rotation, and Google Drive folder hierarchy (`pending/`, `published/`, `videos/`, `thumbnails/`).
4. **Fixes the Programs/Testimonials Defect:** Eliminates the broken IndexedDB pattern by routing Programs and Testimonials uploads to the same direct cloud upload pipeline.

---

## 11. Implementation Sequence for Next Phase

1. **Backend Session Initiation Refactor:**
   - Update `initiateResumableDriveUpload()` in `src/server/googleDriveStorage.ts` to include the client's `Origin` header (`https://psbysrj01.vercel.app`), enabling Google Drive CORS.
   - Update `POST /api/media/upload-intent` to return the Google Drive session URI directly:
     ```json
     {
       "allowed": true,
       "uploadId": "upl_123...",
       "uploadUrl": "https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=...",
       "storageKey": "pending_drive_file_id"
     }
     ```
2. **Frontend Direct-Upload Adapter (`MediaEngine.tsx`):**
   - Update the upload handler to send chunks/stream directly to `uploadUrl` (Google Drive) instead of `/api/media/drive-upload`.
   - Implement byte-range resumption query (`Content-Range: bytes */total`) on network reconnect.
3. **Harden Verification Logic:**
   - In `verifyDriveFile()`, enforce **exact file size match** (`actualSizeBytes === expectedSize`).
   - Add `fields=id,name,size,mimeType,trashed,md5Checksum` to the Google Drive query and compare MD5 if provided.
   - If verification fails, immediately call `deleteDriveFile()` to prevent storage leakage.
4. **Unified Upload in Programs and Testimonials:**
   - Remove IndexedDB storage from `ProgramsView.tsx` and `PSTestimonialsView.tsx`.
   - Wire both views to `POST /api/media/upload-intent` and direct cloud upload so videos are globally accessible.
5. **Automated Abandoned Upload Reaper:**
   - Create a maintenance endpoint / cron (`/api/cron/cleanup-stale-uploads`) that queries `media_upload_intents` where `status = 'UPLOADING' AND updated_at < NOW() - INTERVAL '2 hours'`, deletes the unfinalized file from Google Drive, and marks the intent as `FAILED`.

---

## 12. Remaining Uncertainties & Operational Decisions

1. **Google Drive API CORS in Production:** While Google Drive Resumable Upload protocol formally supports CORS via the `Origin` header, production verification of browser-to-Drive direct `PUT` with Property Studio's production domain (`psbysrj01.vercel.app`) must be validated in an isolated staging test before broad rollout.
2. **Long-Term Video Streaming Scale:** Google Drive handles moderate video playback traffic well, but applies undocumented rate limits if hundreds of concurrent users stream simultaneously. If Property Studio scales to thousands of concurrent viewers, Phase 5 should migrate delivery to Cloudflare Stream or Cloudflare R2 with CDN caching.

---

## 13. Audit Verdict

$$\mathbf{VERDICT: READY\ FOR\ ARCHITECTURE\ APPROVAL}$$

The architectural path is clear, verified by source evidence, and eliminates the fatal Vercel 4.5 MB barrier while building on the existing, validated Google Drive infrastructure.
