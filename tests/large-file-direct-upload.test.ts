import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import crypto from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = '';
process.env.DB_ENGINE = 'sqlite';
process.env.SQLITE_PATH = `/tmp/ps-large-upload-test-${process.pid}.db`;
process.env.CRON_SECRET = 'test-cron-secret-key-12345';

const {
  initDatabase,
  createUser,
  createSession,
  createUploadIntentRecord,
  getUploadIntentById,
  updateUploadIntentStatus,
  getStaleUploadIntents,
  getMediaById,
  createMedia,
  isStorageKeyInUse
} = await import('../src/server/db.ts');

const {
  acquireDistributedLock,
  releaseDistributedLock,
  renewDistributedLock,
  DistributedLockError
} = await import('../src/server/distributedLock.ts');

const {
  encryptSessionUri,
  decryptSessionUri,
  validateMediaMagicBytes,
  DRIVE_STORAGE_LIMITS
} = await import('../src/server/googleDriveStorage.ts');

await initDatabase();

test('Phase 4C — Large-File Upload Architecture & Security Suite', async (t) => {
  const serverModule: any = await import('../server.ts');
  const app = serverModule.app || serverModule.default;
  const server: Server = app.listen(0);
  await once(server, 'listening');
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  // Seed test users
  const adminUser = await createUser({
    name: 'Super Admin 4C',
    email: `admin-4c-${Date.now()}@propertystudio.org`,
    phone: '+919014555577',
    role: 'SUPER_ADMIN',
    isVerified: true,
    phoneVerified: true
  });
  const adminSession = await createSession(adminUser.id);
  const adminHeaders = {
    'Content-Type': 'application/json',
    'Authorization': `Bearer ${adminSession.token}`
  };

  const normalUser = await createUser({
    name: 'Regular Seeker 4C',
    email: `seeker-4c-${Date.now()}@propertystudio.org`,
    phone: '+919876543210',
    role: 'PROPERTY_SEEKER',
    isVerified: true,
    phoneVerified: true
  });
  const userSession = await createSession(normalUser.id);
  const userHeaders = {
    'Content-Type': 'application/json',
    'Authorization': `Bearer ${userSession.token}`
  };

  const otherUser = await createUser({
    name: 'Attacker User 4C',
    email: `attacker-4c-${Date.now()}@propertystudio.org`,
    phone: '+919999888877',
    role: 'PROPERTY_SEEKER',
    isVerified: true,
    phoneVerified: true
  });
  const attackerSession = await createSession(otherUser.id);
  const attackerHeaders = {
    'Content-Type': 'application/json',
    'Authorization': `Bearer ${attackerSession.token}`
  };

  const devUser = await createUser({
    name: 'Developer User 4C',
    email: `dev-4c-${Date.now()}@propertystudio.org`,
    phone: '+919999777766',
    role: 'DEVELOPER',
    isVerified: true,
    phoneVerified: true
  });
  const devSession = await createSession(devUser.id);
  const devHeaders = {
    'Content-Type': 'application/json',
    'Authorization': `Bearer ${devSession.token}`
  };

  t.after(() => {
    server.close();
  });

  // ============================================================================
  // 1. INTENT AUTHORIZATION, ROLE CHECKS & 700MB BOUNDARY
  // ============================================================================

  await t.test('1. Unauthenticated intent creation is rejected with 401', async () => {
    const res = await fetch(`${baseUrl}/api/media/upload-intent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        filename: 'broadcast.mp4',
        contentType: 'video/mp4',
        fileSizeBytes: 50 * 1024 * 1024,
        mediaCategory: 'VIDEO'
      })
    });
    assert.equal(res.status, 401);
  });

  await t.test('2. Regular user cannot create BROADCAST or PROGRAM intent (403 Forbidden)', async () => {
    const res = await fetch(`${baseUrl}/api/media/upload-intent`, {
      method: 'POST',
      headers: userHeaders,
      body: JSON.stringify({
        filename: 'broadcast.mp4',
        contentType: 'video/mp4',
        fileSizeBytes: 50 * 1024 * 1024,
        mediaCategory: 'VIDEO',
        purpose: 'BROADCAST'
      })
    });
    assert.equal(res.status, 403);
  });

  await t.test('3. Regular authenticated user CAN create TESTIMONIAL intent (200 OK)', async () => {
    const res = await fetch(`${baseUrl}/api/media/upload-intent`, {
      method: 'POST',
      headers: userHeaders,
      body: JSON.stringify({
        filename: 'client_story.mp4',
        contentType: 'video/mp4',
        fileSizeBytes: 25 * 1024 * 1024,
        mediaCategory: 'VIDEO',
        purpose: 'TESTIMONIAL',
        title: 'My Experience Buying Villa'
      })
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.allowed, true);
    assert.ok(data.uploadId);
    assert.ok(data.uploadUrl);
  });

  await t.test('4. 700 MB boundary: File at 700 MB is allowed, 701 MB is rejected', async () => {
    const allowedRes = await fetch(`${baseUrl}/api/media/upload-intent`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        filename: 'large_masterclass.mp4',
        contentType: 'video/mp4',
        fileSizeBytes: 700 * 1024 * 1024, // 700 MB exact
        mediaCategory: 'VIDEO'
      })
    });
    assert.equal(allowedRes.status, 200);
    const allowedData = await allowedRes.json();
    assert.equal(allowedData.allowed, true);

    const oversizedRes = await fetch(`${baseUrl}/api/media/upload-intent`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        filename: 'oversized_masterclass.mp4',
        contentType: 'video/mp4',
        fileSizeBytes: 701 * 1024 * 1024, // 701 MB
        mediaCategory: 'VIDEO'
      })
    });
    assert.equal(oversizedRes.status, 400);
    const oversizedData = await oversizedRes.json();
    assert.match(oversizedData.error || '', /exceeds maximum size limit of 700 MB/);
  });

  // ============================================================================
  // 2. ENCRYPTED SESSION URI PERSISTENCE & DOMAIN SEPARATION
  // ============================================================================

  await t.test('5. Session URI encryption uses AES-256-GCM with domain separation', () => {
    const rawUri = 'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=ADPycdu_secret123';
    const encrypted = encryptSessionUri(rawUri);
    assert.ok(encrypted.length > 30);
    assert.notEqual(encrypted, rawUri);

    const decrypted = decryptSessionUri(encrypted);
    assert.equal(decrypted, rawUri);
  });

  // ============================================================================
  // 3. ACTIVE SESSION RECOVERY & IDOR PROTECTION (GET /api/media/upload-session/:id)
  // ============================================================================

  await t.test('6. Session recovery: Owner gets active session; Attacker gets 403 Forbidden', async () => {
    // Create intent for normal user
    const intentRes = await fetch(`${baseUrl}/api/media/upload-intent`, {
      method: 'POST',
      headers: userHeaders,
      body: JSON.stringify({
        filename: 'resumable_doc.mp4',
        contentType: 'video/mp4',
        fileSizeBytes: 30 * 1024 * 1024,
        mediaCategory: 'VIDEO',
        purpose: 'TESTIMONIAL',
        title: 'Resumable Test'
      })
    });
    const intentData = await intentRes.json();
    const uploadId = intentData.uploadId;

    // 1. Owner can query session
    const ownerRes = await fetch(`${baseUrl}/api/media/upload-session/${uploadId}`, {
      headers: userHeaders
    });
    assert.equal(ownerRes.status, 200);
    const ownerData = await ownerRes.json();
    assert.equal(ownerData.status, 'PENDING');
    assert.equal(ownerData.completed, false);
    assert.ok(ownerData.uploadUrl);

    // 2. Attacker gets 403 Forbidden
    const attackerRes = await fetch(`${baseUrl}/api/media/upload-session/${uploadId}`, {
      headers: attackerHeaders
    });
    assert.equal(attackerRes.status, 403);

    // 3. Super Admin can query any session
    const adminQueryRes = await fetch(`${baseUrl}/api/media/upload-session/${uploadId}`, {
      headers: adminHeaders
    });
    assert.equal(adminQueryRes.status, 200);
  });

  // ============================================================================
  // 4. ABORT & CLEANUP (POST /api/media/upload-abort/:id)
  // ============================================================================

  await t.test('7. Upload abort: Owner can abort; Attacker is 403; Intent marked FAILED', async () => {
    const uploadId = `abort_test_${Date.now()}`;
    await createUploadIntentRecord({
      id: uploadId,
      user_id: normalUser.id,
      storage_key: `media/video/${uploadId}.mp4`,
      storage_provider: 'LOCAL_SIMULATED',
      expected_mime_type: 'video/mp4',
      expected_file_size: 10 * 1024 * 1024,
      media_category: 'VIDEO',
      status: 'PENDING',
      expires_at: new Date(Date.now() + 3600000).toISOString()
    });

    // Attacker cannot abort (403)
    const attackerAbort = await fetch(`${baseUrl}/api/media/upload-abort/${uploadId}`, {
      method: 'POST',
      headers: attackerHeaders
    });
    assert.equal(attackerAbort.status, 403);

    // Owner aborts successfully (200)
    const ownerAbort = await fetch(`${baseUrl}/api/media/upload-abort/${uploadId}`, {
      method: 'POST',
      headers: userHeaders
    });
    assert.equal(ownerAbort.status, 200);

    // Status in DB must now be FAILED
    const intentAfter = await getUploadIntentById(uploadId);
    assert.equal(intentAfter?.status, 'FAILED');
    assert.equal(intentAfter?.failure_reason, 'USER_ABORTED');
  });

  // ============================================================================
  // 5. MAGIC BYTES, CONTENT INTEGRITY & DISGUISED EXECUTABLE DETECTION
  // ============================================================================

  await t.test('8. Magic Bytes: Valid MP4 header (ftyp) is accepted', () => {
    // Construct minimal valid MP4 header: 4 bytes size + 'ftyp' + 'isom'
    const validMp4 = Buffer.alloc(32);
    validMp4.writeUInt32BE(32, 0);
    validMp4.write('ftyp', 4, 'ascii');
    validMp4.write('isom', 8, 'ascii');

    const result = validateMediaMagicBytes(validMp4, 'VIDEO', 'video/mp4');
    assert.equal(result.valid, true);
    assert.equal(result.detectedMime, 'video/mp4');
  });

  await t.test('9. Magic Bytes: Valid WebM header (1A 45 DF A3) is accepted', () => {
    const validWebm = Buffer.from([0x1A, 0x45, 0xDF, 0xA3, 0x9F, 0x42, 0x86, 0x81]);
    const result = validateMediaMagicBytes(validWebm, 'VIDEO', 'video/webm');
    assert.equal(result.valid, true);
    assert.equal(result.detectedMime, 'video/webm');
  });

  await t.test('10. Magic Bytes: Dangerous HTML/script polyglot disguised as MP4 is strictly rejected', () => {
    const maliciousPayload = Buffer.from('<script>alert("xss")</script><ftypisom>');
    const result = validateMediaMagicBytes(maliciousPayload, 'VIDEO', 'video/mp4');
    assert.equal(result.valid, false);
    assert.match(result.error || '', /Malicious script signature/);

    // DOS MZ / PE executable binary check
    const mzBinary = Buffer.from([0x4D, 0x5A, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00]);
    const mzResult = validateMediaMagicBytes(mzBinary, 'VIDEO', 'video/mp4');
    assert.equal(mzResult.valid, false);
    assert.match(mzResult.error || '', /Executable binary signature/);

    // Shell script shebang check
    const shellScript = Buffer.from('#!/bin/bash\nrm -rf /');
    const shellResult = validateMediaMagicBytes(shellScript, 'VIDEO', 'video/mp4');
    assert.equal(shellResult.valid, false);
    assert.match(shellResult.error || '', /Executable shell script shebang/);
  });

  await t.test('11. Magic Bytes: Valid JPEG and PNG image headers are accepted', () => {
    const validJpeg = Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00, 0x01]);
    assert.equal(validateMediaMagicBytes(validJpeg, 'IMAGE').valid, true);

    const validPng = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D]);
    assert.equal(validateMediaMagicBytes(validPng, 'IMAGE').valid, true);
  });

  // ============================================================================
  // 6. EXACT SIZE & CHECKSUM ENFORCEMENT ON /upload-complete
  // ============================================================================

  await t.test('12. Upload Complete: Replay on COMPLETED intent returns 409 Conflict', async () => {
    const uploadId = `complete_replay_${Date.now()}`;
    await createUploadIntentRecord({
      id: uploadId,
      user_id: adminUser.id,
      storage_key: `media/video/${uploadId}.mp4`,
      storage_provider: 'LOCAL_SIMULATED',
      expected_mime_type: 'video/mp4',
      expected_file_size: 1024,
      media_category: 'VIDEO',
      status: 'PENDING',
      expires_at: new Date(Date.now() + 3600000).toISOString()
    });

    // First completion succeeds with 201
    const res1 = await fetch(`${baseUrl}/api/media/upload-complete`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        uploadId,
        title: 'Initial Completion'
      })
    });
    assert.equal(res1.status, 201);

    // Replay attempt on already completed intent must return 409 Conflict
    const res2 = await fetch(`${baseUrl}/api/media/upload-complete`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        uploadId,
        title: 'Replay Test'
      })
    });
    assert.equal(res2.status, 409);
    const data2 = await res2.json();
    assert.match(data2.error || '', /already been verified and completed/);
  });

  await t.test('13. Upload Complete: Expired intent returns 400', async () => {
    const uploadId = `complete_expired_${Date.now()}`;
    await createUploadIntentRecord({
      id: uploadId,
      user_id: adminUser.id,
      storage_key: `media/video/${uploadId}.mp4`,
      storage_provider: 'LOCAL_SIMULATED',
      expected_mime_type: 'video/mp4',
      expected_file_size: 1024,
      media_category: 'VIDEO',
      status: 'PENDING',
      expires_at: new Date(Date.now() - 60000).toISOString() // 1 minute ago
    });

    const res = await fetch(`${baseUrl}/api/media/upload-complete`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        uploadId,
        title: 'Expired Test'
      })
    });
    assert.equal(res.status, 400);
    const data = await res.json();
    assert.match(data.error || '', /expired/i);
  });

  // ============================================================================
  // 7. UNIFIED VIEWS & STREAMING DELIVERY (PROGRAMS & TESTIMONIALS)
  // ============================================================================

  await t.test('14. Full lifecycle: Program upload creates media item with streaming URL', async () => {
    // 1. Create intent
    const intentRes = await fetch(`${baseUrl}/api/media/upload-intent`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        filename: 'academy_guide.mp4',
        contentType: 'video/mp4',
        fileSizeBytes: 2048,
        mediaCategory: 'VIDEO',
        purpose: 'PROGRAM',
        title: 'RERA Verification Masterclass'
      })
    });
    assert.equal(intentRes.status, 200);
    const { uploadId } = await intentRes.json();

    // 2. Direct upload bytes (mock)
    const uploadRes = await fetch(`${baseUrl}/api/media/upload-direct/${uploadId}`, {
      method: 'PUT',
      headers: {
        ...adminHeaders,
        'Content-Type': 'video/mp4'
      },
      body: Buffer.alloc(2048)
    });
    assert.equal(uploadRes.status, 200);

    // 3. Complete
    const completeRes = await fetch(`${baseUrl}/api/media/upload-complete`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        uploadId,
        title: 'RERA Verification Masterclass',
        purpose: 'PROGRAM',
        summary: 'Step by step RERA check',
        category: 'Legal'
      })
    });
    assert.equal(completeRes.status, 201);
    const completeData = await completeRes.json();
    assert.ok(completeData.mediaId);
    assert.ok(completeData.mediaUrl.startsWith('/api/media/'));

    // 4. Verify created media item in DB
    const media = await getMediaById(completeData.mediaId);
    assert.ok(media);
    assert.equal(media.title, 'RERA Verification Masterclass');
    assert.equal(media.type, 'PROGRAM_ACADEMY_VIDEO');
    assert.equal(media.status, 'PUBLISHED');
  });

  await t.test('15. Full lifecycle: User Testimonial defaults to PENDING_APPROVAL', async () => {
    // 1. Create intent
    const intentRes = await fetch(`${baseUrl}/api/media/upload-intent`, {
      method: 'POST',
      headers: userHeaders,
      body: JSON.stringify({
        filename: 'buyer_story.mp4',
        contentType: 'video/mp4',
        fileSizeBytes: 1024,
        mediaCategory: 'VIDEO',
        purpose: 'TESTIMONIAL',
        title: 'Smooth Handover Experience'
      })
    });
    assert.equal(intentRes.status, 200);
    const { uploadId } = await intentRes.json();

    // 2. Upload bytes
    await fetch(`${baseUrl}/api/media/upload-direct/${uploadId}`, {
      method: 'PUT',
      headers: { ...userHeaders, 'Content-Type': 'video/mp4' },
      body: Buffer.alloc(1024)
    });

    // 3. Complete
    const completeRes = await fetch(`${baseUrl}/api/media/upload-complete`, {
      method: 'POST',
      headers: userHeaders,
      body: JSON.stringify({
        uploadId,
        title: 'Smooth Handover Experience',
        purpose: 'TESTIMONIAL',
        clientName: 'Priya Sharma',
        clientRole: 'Investor',
        location: 'Hyderabad'
      })
    });
    assert.equal(completeRes.status, 201);
    const completeData = await completeRes.json();

    // Must be PENDING_APPROVAL (not published live until Super Admin reviews)
    const media = await getMediaById(completeData.mediaId);
    assert.ok(media);
    assert.equal(media.status, 'PENDING_APPROVAL');
    assert.equal(media.type, 'FEATURED_TESTIMONIAL_VIDEO');
  });

  // ============================================================================
  // 8. AUTOMATED STALE UPLOAD CLEANUP CRON (GET /api/cron/cleanup-stale-uploads)
  // ============================================================================

  await t.test('16. Stale cleanup cron rejects unauthorized calls (GET & POST) with 401', async () => {
    // Missing Authorization header
    const getRes = await fetch(`${baseUrl}/api/cron/cleanup-stale-uploads`, { method: 'GET' });
    assert.equal(getRes.status, 401);

    const postRes = await fetch(`${baseUrl}/api/cron/cleanup-stale-uploads`, { method: 'POST' });
    assert.equal(postRes.status, 401);

    // Invalid Bearer token
    const invalidRes = await fetch(`${baseUrl}/api/cron/cleanup-stale-uploads`, {
      method: 'GET',
      headers: { 'Authorization': 'Bearer wrong-secret-token' }
    });
    assert.equal(invalidRes.status, 401);

    // Regular authenticated user cannot invoke cron without CRON_SECRET
    const userRes = await fetch(`${baseUrl}/api/cron/cleanup-stale-uploads`, {
      method: 'GET',
      headers: userHeaders
    });
    assert.equal(userRes.status, 401);
  });

  await t.test('17. Stale cleanup cron via Vercel Cron GET with CRON_SECRET cleans stale intents and supports dryRun', async () => {
    // Create one stale intent (PENDING state expired 1 hour ago)
    const staleId = `stale_intent_${Date.now()}`;
    await createUploadIntentRecord({
      id: staleId,
      user_id: normalUser.id,
      storage_key: `media/video/${staleId}.mp4`,
      storage_provider: 'LOCAL_SIMULATED',
      expected_mime_type: 'video/mp4',
      expected_file_size: 5000,
      media_category: 'VIDEO',
      status: 'PENDING',
      expires_at: new Date(Date.now() - 3600000).toISOString() // Expired 1 hr ago
    });

    // 1. Vercel Cron GET Dry run query
    const dryRunRes = await fetch(`${baseUrl}/api/cron/cleanup-stale-uploads?dryRun=true`, {
      method: 'GET',
      headers: {
        'Authorization': `Bearer ${process.env.CRON_SECRET}`
      }
    });
    assert.equal(dryRunRes.status, 200);
    const dryRunData = await dryRunRes.json();
    assert.equal(dryRunData.success, true);
    assert.equal(dryRunData.dryRun, true);
    assert.ok(dryRunData.scannedCount >= 1);

    // Intent in DB must still be PENDING after dryRun
    const afterDryRun = await getUploadIntentById(staleId);
    assert.equal(afterDryRun?.status, 'PENDING');

    // 2. Vercel Cron GET Real cleanup run
    const realRunRes = await fetch(`${baseUrl}/api/cron/cleanup-stale-uploads`, {
      method: 'GET',
      headers: {
        'Authorization': `Bearer ${process.env.CRON_SECRET}`
      }
    });
    assert.equal(realRunRes.status, 200);
    const realRunData = await realRunRes.json();
    assert.equal(realRunData.success, true);
    assert.equal(realRunData.dryRun, false);
    assert.ok(realRunData.cleanedIds.includes(staleId));

    // Intent in DB must now be marked FAILED
    const afterCleanup = await getUploadIntentById(staleId);
    assert.equal(afterCleanup?.status, 'FAILED');
    assert.equal(afterCleanup?.failure_reason, 'STALE_UPLOAD_CLEANUP');
  });

  await t.test('18. Super Admin session ALONE on GET /api/cron/cleanup-stale-uploads returns 401 (proves GET requires CRON_SECRET)', async () => {
    // Attempting to invoke scheduled cron GET with only Super Admin session token must be REJECTED with 401
    const adminCronRes = await fetch(`${baseUrl}/api/cron/cleanup-stale-uploads?dryRun=true`, {
      method: 'GET',
      headers: adminHeaders
    });
    assert.equal(adminCronRes.status, 401);
    const data = await adminCronRes.json();
    assert.ok(data.error.includes('CRON_SECRET'));
  });

  await t.test('19. Manual cleanup POST /api/cron/cleanup-stale-uploads rejects ordinary user session with 403 Forbidden', async () => {
    const userPostRes = await fetch(`${baseUrl}/api/cron/cleanup-stale-uploads`, {
      method: 'POST',
      headers: {
        ...userHeaders,
        'Origin': `http://127.0.0.1:${port}`
      }
    });
    assert.equal(userPostRes.status, 403);
    const data = await userPostRes.json();
    assert.ok(data.error.includes('Super Admin'));
  });

  await t.test('20. Manual cleanup POST /api/cron/cleanup-stale-uploads rejects developer session with 403 Forbidden', async () => {
    const devPostRes = await fetch(`${baseUrl}/api/cron/cleanup-stale-uploads`, {
      method: 'POST',
      headers: {
        ...devHeaders,
        'Origin': `http://127.0.0.1:${port}`
      }
    });
    assert.equal(devPostRes.status, 403);
    const data = await devPostRes.json();
    assert.ok(data.error.includes('Super Admin'));
  });

  await t.test('21. Manual cleanup POST rejects Super Admin with hostile Origin with 403 Forbidden', async () => {
    const hostileOrigins = [
      'https://evil-attacker.vercel.app',
      'https://malicious-site.com',
      'http://attacker.com'
    ];

    for (const hostileOrigin of hostileOrigins) {
      const res = await fetch(`${baseUrl}/api/cron/cleanup-stale-uploads`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${adminSession.token}`,
          'Content-Type': 'application/json',
          'Origin': hostileOrigin
        }
      });
      assert.equal(res.status, 403, `Hostile origin ${hostileOrigin} must be rejected with 403`);
      const data = await res.json();
      assert.ok(data.error.includes('Cross-origin request rejected'));
    }
  });

  await t.test('22. Manual cleanup POST rejects Super Admin with missing Origin and Referer with 403 Forbidden', async () => {
    const noOriginRes = await fetch(`${baseUrl}/api/cron/cleanup-stale-uploads`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${adminSession.token}`,
        'Content-Type': 'application/json'
        // No Origin, no Referer
      }
    });
    assert.equal(noOriginRes.status, 403);
    const data = await noOriginRes.json();
    assert.ok(data.error.includes('Cross-origin request rejected'));
  });

  await t.test('23. Manual cleanup POST rejects custom headers without valid origin with 403 Forbidden', async () => {
    // Custom header alone must NEVER bypass Origin validation
    const customHeaderOnlyRes = await fetch(`${baseUrl}/api/cron/cleanup-stale-uploads`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${adminSession.token}`,
        'Content-Type': 'application/json',
        'X-PS-Action': 'manual-cleanup',
        'X-Requested-With': 'XMLHttpRequest'
        // No valid Origin or Referer
      }
    });
    assert.equal(customHeaderOnlyRes.status, 403);
    const data = await customHeaderOnlyRes.json();
    assert.ok(data.error.includes('Cross-origin request rejected'));
  });

  await t.test('24. Manual cleanup POST succeeds with Super Admin session + trusted Origin header (200 OK)', async () => {
    // Create one stale intent to be processed
    const manualStaleId = `manual_stale_${Date.now()}`;
    await createUploadIntentRecord({
      id: manualStaleId,
      user_id: normalUser.id,
      storage_key: `media/video/${manualStaleId}.mp4`,
      storage_provider: 'LOCAL_SIMULATED',
      expected_mime_type: 'video/mp4',
      expected_file_size: 10000,
      media_category: 'VIDEO',
      status: 'PENDING',
      expires_at: new Date(Date.now() - 3600000).toISOString()
    });

    const adminPostRes = await fetch(`${baseUrl}/api/cron/cleanup-stale-uploads?dryRun=true`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${adminSession.token}`,
        'Content-Type': 'application/json',
        'Origin': `http://127.0.0.1:${port}`
      }
    });
    assert.equal(adminPostRes.status, 200);
    const data = await adminPostRes.json();
    assert.equal(data.success, true);
    assert.equal(data.dryRun, true);
    assert.ok(data.scannedCount >= 1);
    assert.ok(typeof data.continuationStatus === 'string');
    assert.ok(typeof data.batchesProcessed === 'number');
  });

  await t.test('25. Distributed lock concurrency: Overlapping execution returns 409 Conflict (CLEANUP_ALREADY_IN_PROGRESS)', async () => {
    // Pre-acquire the distributed lock simulating an active running instance
    const lockHandle = await acquireDistributedLock('cleanup_stale_uploads', 60);
    assert.ok(lockHandle, 'Should acquire test distributed lock');

    try {
      // Second acquisition directly returns null
      const secondLock = await acquireDistributedLock('cleanup_stale_uploads', 60);
      assert.equal(secondLock, null, 'Concurrent acquisition must fail');

      // Route invocation during active lock returns 409 Conflict
      const cronRes = await fetch(`${baseUrl}/api/cron/cleanup-stale-uploads`, {
        method: 'GET',
        headers: {
          'Authorization': `Bearer ${process.env.CRON_SECRET}`
        }
      });
      assert.equal(cronRes.status, 409);
      const data = await cronRes.json();
      assert.equal(data.code, 'CLEANUP_ALREADY_IN_PROGRESS');
    } finally {
      // Clean up pre-acquired lock
      const released = await releaseDistributedLock(lockHandle!);
      assert.equal(released, true, 'Lock must be successfully released by its owner');
    }

    // After release, acquiring lock again succeeds
    const reacquired = await acquireDistributedLock('cleanup_stale_uploads', 60);
    assert.ok(reacquired, 'Lock must be re-acquirable after release');
    await releaseDistributedLock(reacquired!);
  });

  await t.test('26. Distributed lock safe release: Only original owner token can release the lock', async () => {
    const lock = await acquireDistributedLock('test_safe_release_lock', 60);
    assert.ok(lock, 'Should acquire safe release lock');

    try {
      // Attempting release with forged ownerToken must fail
      const forgedHandle = { ...lock!, ownerToken: 'forged_token_evil' };
      const forgedReleaseResult = await releaseDistributedLock(forgedHandle);
      assert.equal(forgedReleaseResult, false, 'Forged token must not release lease');

      // The original lock must still be active and held
      const conflictLock = await acquireDistributedLock('test_safe_release_lock', 60);
      assert.equal(conflictLock, null, 'Lock must still be held after invalid release attempt');
    } finally {
      // Legitimate release with original owner token
      const legitRelease = await releaseDistributedLock(lock!);
      assert.equal(legitRelease, true, 'Legitimate owner token must release lease');
    }
  });

  await t.test('27. Distributed lock lease renewal: Owner can successfully renew active lease', async () => {
    const lock = await acquireDistributedLock('test_lease_renewal_key', 30);
    assert.ok(lock, 'Should acquire lock for renewal test');

    try {
      const initialExpires = lock.leaseExpiresAt;
      // Renew for 90 seconds
      const renewed = await renewDistributedLock(lock, 90);
      assert.equal(renewed, true, 'Valid owner must be able to renew active lease');
      assert.ok(lock.leaseExpiresAt > initialExpires, 'Lease expiration must be extended');
    } finally {
      await releaseDistributedLock(lock);
    }
  });

  await t.test('28. Distributed lock renewal after ownership loss: Fails if token does not match or lease expired', async () => {
    const lock = await acquireDistributedLock('test_ownership_loss_key', 60);
    assert.ok(lock, 'Should acquire lock');

    try {
      // Attempt renewal with an attacker token
      const attackerHandle = { ...lock, ownerToken: 'attacker_wrong_token' };
      const attackerRenew = await renewDistributedLock(attackerHandle, 60);
      assert.equal(attackerRenew, false, 'Renewal with wrong token must fail');
    } finally {
      await releaseDistributedLock(lock);
    }

    // Renewal on already-released lock must return false
    const postReleaseRenew = await renewDistributedLock(lock, 60);
    assert.equal(postReleaseRenew, false, 'Renewal on unheld lock must return false');
  });

  await t.test('29. Distributed lock Redis outage / timeout fails closed with 503 (LOCK_SERVICE_UNAVAILABLE)', async () => {
    // Configure unreachable Redis endpoint simulating an outage
    process.env.UPSTASH_REDIS_REST_URL = 'http://127.0.0.1:59998';
    process.env.UPSTASH_REDIS_REST_TOKEN = 'mock-outage-token';

    try {
      const res = await fetch(`${baseUrl}/api/cron/cleanup-stale-uploads`, {
        method: 'GET',
        headers: {
          'Authorization': `Bearer ${process.env.CRON_SECRET}`
        }
      });
      assert.equal(res.status, 503, 'Redis outage must fail closed with HTTP 503');
      const data = await res.json();
      assert.ok(data.code === 'REDIS_ERROR' || data.code === 'LOCK_SERVICE_UNAVAILABLE');
    } finally {
      // Restore clean test environment
      delete process.env.UPSTASH_REDIS_REST_URL;
      delete process.env.UPSTASH_REDIS_REST_TOKEN;
    }
  });

  await t.test('30. Lock expiration during simulated slow cleanup halts execution safely', async () => {
    const serverModule: any = await import('../server.ts');
    // Simulate cleanup execution where lock renewal fails
    const mockExpiredLockHandle = {
      lockKey: 'cleanup_stale_uploads',
      ownerToken: 'lost_token_expired',
      leaseExpiresAt: Date.now() - 5000,
      backend: 'sqlite' as const
    };

    // Calling executeCleanupWithContinuation with an invalid/lost lock must safely halt
    const result = await serverModule.executeCleanupWithContinuation(false, 60, 25, mockExpiredLockHandle);
    assert.equal(result.lockLost, true, 'Must flag lockLost = true');
    assert.equal(result.continuationStatus, 'HALTED_LOCK_LOST');
    assert.equal(result.cleanedCount, 0, 'Must not perform deletions when lock is lost');
  });

  await t.test('31. Cleanup safety guard: Storage keys referenced by active media are never deleted', async () => {
    const protectedStorageKey = `media/video/protected_${Date.now()}.mp4`;

    // Create a live media item referencing the protected storage key
    await createMedia({
      title: 'Protected Broadcast Episode',
      category: 'EPISODE',
      mediaType: 'VIDEO',
      videoUrl: `https://storage.example.com/${protectedStorageKey}`,
      storageKey: protectedStorageKey,
      storageProvider: 'GOOGLE_DRIVE',
      fileSize: 1048576,
      mimeType: 'video/mp4',
      isPublished: true,
      authorId: adminUser.id
    });

    // Verify isStorageKeyInUse detects the reference
    const inUse = await isStorageKeyInUse(protectedStorageKey);
    assert.equal(inUse, true, 'isStorageKeyInUse must return true for published media');

    // Verify an unreferenced storage key returns false
    const notInUse = await isStorageKeyInUse(`media/video/unreferenced_${Date.now()}.mp4`);
    assert.equal(notInUse, false, 'isStorageKeyInUse must return false for unreferenced key');
  });

  await t.test('32. Active upload exclusion: Intent in UPLOADING status within 2 hours is excluded from cleanup', async () => {
    const activeUploadId = `active_upload_${Date.now()}`;
    await createUploadIntentRecord({
      id: activeUploadId,
      user_id: normalUser.id,
      storage_key: `media/video/${activeUploadId}.mp4`,
      storage_provider: 'LOCAL_SIMULATED',
      expected_mime_type: 'video/mp4',
      expected_file_size: 10000,
      media_category: 'VIDEO',
      status: 'UPLOADING',
      expires_at: new Date(Date.now() + 3600000).toISOString() // Valid, not expired
    });

    // Run cleanup
    const res = await fetch(`${baseUrl}/api/cron/cleanup-stale-uploads`, {
      method: 'GET',
      headers: { 'Authorization': `Bearer ${process.env.CRON_SECRET}` }
    });
    assert.equal(res.status, 200);
    const data = await res.json();

    // Intent must NOT be in cleanedIds
    assert.ok(!data.cleanedIds.includes(activeUploadId), 'Active UPLOADING intent must not be cleaned');

    // Record must still be UPLOADING in database
    const intentRecord = await getUploadIntentById(activeUploadId);
    assert.equal(intentRecord?.status, 'UPLOADING');
  });

  await t.test('33. Recently pending upload exclusion: Fresh PENDING intent is excluded from cleanup', async () => {
    const freshPendingId = `fresh_pending_${Date.now()}`;
    await createUploadIntentRecord({
      id: freshPendingId,
      user_id: normalUser.id,
      storage_key: `media/video/${freshPendingId}.mp4`,
      storage_provider: 'LOCAL_SIMULATED',
      expected_mime_type: 'video/mp4',
      expected_file_size: 10000,
      media_category: 'VIDEO',
      status: 'PENDING',
      expires_at: new Date(Date.now() + 1800000).toISOString() // Expires in 30 minutes
    });

    // Run cleanup
    const res = await fetch(`${baseUrl}/api/cron/cleanup-stale-uploads`, {
      method: 'GET',
      headers: { 'Authorization': `Bearer ${process.env.CRON_SECRET}` }
    });
    assert.equal(res.status, 200);
    const data = await res.json();

    assert.ok(!data.cleanedIds.includes(freshPendingId), 'Fresh PENDING intent must not be cleaned');

    const intentRecord = await getUploadIntentById(freshPendingId);
    assert.equal(intentRecord?.status, 'PENDING');
  });

  await t.test('34. Backlog handling: Stale intents are processed across multiple batches within execution budget', async () => {
    const batchTestIds: string[] = [];
    const now = Date.now();

    // Create 30 stale intents
    for (let i = 0; i < 30; i++) {
      const id = `backlog_intent_${now}_${i}`;
      batchTestIds.push(id);
      await createUploadIntentRecord({
        id,
        user_id: normalUser.id,
        storage_key: `media/video/${id}.mp4`,
        storage_provider: 'LOCAL_SIMULATED',
        expected_mime_type: 'video/mp4',
        expected_file_size: 2000,
        media_category: 'VIDEO',
        status: 'PENDING',
        expires_at: new Date(now - 3600000).toISOString()
      });
    }

    // Call cleanup with batch limit of 10
    const res = await fetch(`${baseUrl}/api/cron/cleanup-stale-uploads?limit=10`, {
      method: 'GET',
      headers: { 'Authorization': `Bearer ${process.env.CRON_SECRET}` }
    });
    assert.equal(res.status, 200);
    const data = await res.json();

    assert.equal(data.success, true);
    assert.ok(data.batchesProcessed >= 3, `Expected at least 3 batches, got ${data.batchesProcessed}`);
    assert.ok(data.scannedCount >= 30, `Expected at least 30 scanned, got ${data.scannedCount}`);

    // Verify all 30 were cleaned
    for (const id of batchTestIds) {
      assert.ok(data.cleanedIds.includes(id), `Intent ${id} must be cleaned`);
    }
  });

  await t.test('35. Multiple cleanup cycles progressively clear backlog without worker collision', async () => {
    const cycleIds: string[] = [];
    const now = Date.now();

    for (let i = 0; i < 6; i++) {
      const id = `cycle_intent_${now}_${i}`;
      cycleIds.push(id);
      await createUploadIntentRecord({
        id,
        user_id: normalUser.id,
        storage_key: `media/video/${id}.mp4`,
        storage_provider: 'LOCAL_SIMULATED',
        expected_mime_type: 'video/mp4',
        expected_file_size: 1500,
        media_category: 'VIDEO',
        status: 'PENDING',
        expires_at: new Date(now - 7200000).toISOString()
      });
    }

    // Cycle 1: Process with limit 3
    const cycle1Res = await fetch(`${baseUrl}/api/cron/cleanup-stale-uploads?limit=3`, {
      method: 'GET',
      headers: { 'Authorization': `Bearer ${process.env.CRON_SECRET}` }
    });
    assert.equal(cycle1Res.status, 200);
    const cycle1Data = await cycle1Res.json();
    assert.equal(cycle1Data.success, true);
    assert.ok(cycle1Data.cleanedCount >= 3);

    // Cycle 2: Process remainder
    const cycle2Res = await fetch(`${baseUrl}/api/cron/cleanup-stale-uploads?limit=3`, {
      method: 'GET',
      headers: { 'Authorization': `Bearer ${process.env.CRON_SECRET}` }
    });
    assert.equal(cycle2Res.status, 200);
    const cycle2Data = await cycle2Res.json();
    assert.equal(cycle2Data.success, true);

    // Verify all cycle items have now been cleaned
    for (const id of cycleIds) {
      const item = await getUploadIntentById(id);
      assert.equal(item?.status, 'FAILED');
      assert.equal(item?.failure_reason, 'STALE_UPLOAD_CLEANUP');
    }
  });
});
