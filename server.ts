import crypto from 'node:crypto';
import {
  broadcastSseEvent,
  recordActivity,
  getActivityTimestamps,
  addSseClient,
  removeSseClient
} from './src/server/events.ts';
import type { SseClient } from './src/server/events.ts';
import 'dotenv/config';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import cookieParser from 'cookie-parser';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  type UserRole,
  initDatabase,
  isPostgresAuthoritative,
  findUserByEmail,
  findUserById,
  getAllUsers,
  createUser,
  updateUser,
  updateUserProfileFields,
  completeUserProfile,
  updateUserRole,
  deleteUser,
  suspendUser,
  createAuditLog,
  changePassword,
  resetPassword,
  verifyPassword,
  recoverDeveloperAccount,
  createSession,
  getSession,
  revokeSession,
  getAuditLogs,
  getActivityGrowthData,
  getAllPosts,
  getPostById,
  castCommunityVote,
  toggleCommunityFollow,
  createPost,
  updatePost,
  deletePost,
  requestPostDeletion,
  approvePostDeletion,
  rejectPostDeletion,
  getPostDeletionRequests,
  getSuperAdminUserIds,
  pinPost,
  upvotePost,
  togglePostLike,
  toggleBookmarkPost,
  getUserBookmarkedPostIds,
  toggleFollowUser,
  getUserFollowStats,
  getUserFollowedUserIds,
  voteCommunityPoll,
  checkDuplicateQuestion,
  getUserPublicProfile,
  getCommentsForPost,
  getCommentById,
  createComment,
  updateComment,
  deleteComment,
  restoreComment,
  getActiveCommunityMemberIds,
  toggleCommentLike,
  createModerationReport,
  getAllModerationReports,
  resolveModerationReport,
  createNotification,
  getUserNotifications,
  getUnreadNotificationCount,
  markNotificationRead,
  markAllNotificationsRead,
  getCommunityEventsSince,
  getAllMedia,
  getMediaById,
  createMedia,
  updateMedia,
  deleteMedia,
  toggleMediaLike,
  setMediaReaction,
  addMediaComment,
  getMediaComments,
  recordMediaShare,
  toggleMediaRepost,
  getMediaEngagement,
  getUserReposts,
  getAllLeads,
  createLead,
  deleteLead,
  getConferenceDetails,
  updateConferenceDetails,
  generateOtp,
  verifyOtp,
  markPhoneOtpVerifiedByProvider,
  registerVerifiedUser,
  discardUnconsumedOtp,
  getAllCommunities,
  getCommunityById,
  createCommunity,
  updateCommunity,
  updateCommunityStatus,
  deleteCommunity,
  joinCommunity,
  leaveCommunity,
  getCommunityMembership,
  listCommunityMembers,
  updateCommunityMemberStatus,
  updateCommunityMemberRole,
  removeCommunityMember,
  getUserJoinedCommunities,
  canUserViewCommunityPosts,
  canUserPostInCommunity,
  toggleDiscussionRepost,
  getUserDiscussionReposts,
  updateLastLogin,
  restrictUser,
  publishMedia,
  archiveMedia,
  createStudioBroadcast,
  getStudioBroadcastById,
  getAllStudioBroadcasts,
  updateStudioBroadcast,
  startStudioBroadcast,
  endStudioBroadcast,
  publishBroadcastReplay,
  deleteStudioBroadcast,
  createUploadIntentRecord,
  getUploadIntentById,
  updateUploadIntentStatus,
  updateUploadIntentStorageKey,
  claimUploadIntent,
  finalizeUploadIntent,
  failUploadIntent,
  getStaleUploadIntents,
  isStorageKeyInUse,
  getUserNotificationPreferences,
  updateUserNotificationPreferences,
  getPreferencesByUnsubscribeToken,
  isPhoneTaken,
  findUserByPhone,
  associateVerifiedPhone
} from './src/server/db.ts';
import { resolveAuthoritativeOtpDestination, maskEmailForDisplay, validatePasswordPolicy } from './src/server/otpPolicy.ts';
import {
  parseYouTubeUrl,
  validateMediaUrl,
  detectMediaConfig
} from './src/shared/mediaParser.ts';
import {
  getMediaStorageConfig,
  createUploadIntent,
  verifyObjectInStorage,
  generateSignedPlaybackUrl,
  getPublicPlaybackUrl
} from './src/server/mediaStorage.ts';
import {
  getGoogleDriveConfig,
  resolveDestinationFolderId,
  initiateResumableDriveUpload,
  uploadStreamToDrive,
  getDriveFileStream,
  moveDriveFile,
  deleteDriveFile,
  getGoogleOAuthAuthorizeUrl,
  exchangeOAuthCodeForTokens,
  createOAuthState,
  validateOAuthState,
  saveStoredRefreshToken,
  decryptSessionUri,
  queryDriveUploadOffset,
  validateMediaMagicBytes,
  DRIVE_STORAGE_LIMITS
} from './src/server/googleDriveStorage.ts';
import { acquireDistributedLock, releaseDistributedLock, renewDistributedLock, DistributedLockHandle } from './src/server/distributedLock.ts';
import { getLiveStreamingConfig, initializeBroadcastStream, sanitizeBroadcastForViewer } from './src/server/liveStreamService.ts';
import { validateAvatarUpload } from './src/shared/avatar.ts';
import { checkPostgresHealth, checkSchemaReadiness, redactDatabaseError } from './src/server/postgres.ts';
import { sendWhatsAppOtp, getNotificationGatewayStatus, configuredWhatsAppProviders, notifySuperAdminsOnSubmission,
  sendSupportTicketNotification, sendPasswordChangeConfirmation } from './src/server/notifications.ts';
import {
  sendTwoFactorOtp,
  verifyTwoFactorOtp,
  isTwoFactorConfigured,
  twoFactorSettings,
  checkTwoFactorBalance
} from './src/server/twoFactorOtp.ts';
import {
  sendWelcomeNotification,
  sendQuestionReplyNotification,
  sendPostCommentNotification,
  sendCommentReplyNotification,
  sendMentionNotifications,
  sendReactionNotification,
  sendFollowedDiscussionNotifications,
  sendSupportTicketUserConfirmation,
  sendSecurityAlertNotification,
  sendModerationDecisionEmailNotification
} from './src/server/emailNotificationService.ts';
import { InvalidPhoneError } from './src/server/otpTarget.ts';
import { normalizeIndianMobile, indianNationalDigits } from './src/shared/indianMobile.ts';
import { getOtpDeliveryStatus, getAsyncOtpDeliveryStatus, processGupshupWebhookEvent } from './src/server/otpDeliveryTracker.ts';
import {
  verifyWebhookSecret,
  isWebhookEventDuplicate,
  isValidWebhookTimestamp
} from './src/server/webhookSecurity.ts';
import { createHostedApiHandler, expressPathForHostedRequest } from './src/server/hostedApi.ts';
import { issueEmailOtp, publicEmailOtpFailure } from './src/server/emailOtp.ts';
import { RegistrationRejected } from './src/server/registrationError.ts';
import { OtpCooldownError } from './src/server/otpCrypto.ts';
import { registerPlatformRoutes } from './src/server/platformRoutes.ts';
import { readProfilePatch, readProfileField, readInterestsField } from './src/shared/profileFields.ts';
import { isCommunityPostId, readCommunitySearch, readCommunityVote } from './src/shared/communityEngagement.ts';
import { upsertProfessionalProfile } from './src/server/commerce.ts';
import { buildHealthReport } from './src/server/health.ts';
import { canViewModeratedContent, communityReplayVisible, selfServeStorageRole } from './src/shared/policy.ts';
import {
  allowRequest,
  allowMemoryRequest,
  checkRateLimit,
  clientKey,
  resolveRateKey,
  rejectIfRateLimitedAsync,
  RATE_LIMIT_TIERS
} from './src/server/rateLimit.ts';
import { isPhoneOtpRequired } from './src/shared/authConfig.ts';
import {
  verifyGoogleIdToken,
  exchangeGoogleCodeForIdentity,
  authenticateGoogleIdentity,
  createGoogleOAuthState,
  validateGoogleOAuthState,
  isGoogleOAuthConfigured,
  getGoogleOAuthAuthorizeUrl as getGoogleAuthUrl
} from './src/server/googleAuth.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.set('trust proxy', 1);

// Global Defense-in-Depth HTTP Security Headers & Capacitor Mobile CORS
const MOBILE_ALLOWED_ORIGINS = new Set([
  'capacitor://localhost',
  'https://localhost',
  'http://localhost',
]);

app.use((req: Request, res: Response, next: NextFunction) => {
  const origin = req.headers.origin;
  if (origin && MOBILE_ALLOWED_ORIGINS.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With');
    res.setHeader('Vary', 'Origin');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
  }

  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains; preload');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self' 'unsafe-inline' https://accounts.google.com https://apis.google.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob: https:; media-src 'self' data: blob: https:; connect-src 'self' https://accounts.google.com https://apis.google.com https://*.googleapis.com; frame-src 'self' https://accounts.google.com https://www.youtube.com https://www.youtube-nocookie.com https://player.vimeo.com; frame-ancestors 'none'; base-uri 'self'; form-action 'self';"
  );
  next();
});
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ limit: '10mb', extended: true }));
app.use((err: any, _req: Request, res: Response, next: NextFunction) => {
  if (err?.type === 'entity.too.large' || err?.status === 413) {
    res.status(413).json({ error: 'Image file must be 2MB or smaller.', code: 'ENTITY_TOO_LARGE' });
    return;
  }
  if (err instanceof SyntaxError && 'body' in err) {
    res.status(400).json({ error: 'Invalid JSON payload.', code: 'INVALID_JSON' });
    return;
  }
  next(err);
});
app.use(cookieParser());

function sessionCookieOptions(req?: Request) {
  const origin = req?.headers.origin;
  const isCapacitorOrigin = Boolean(origin && MOBILE_ALLOWED_ORIGINS.has(origin));
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production' || isCapacitorOrigin,
    sameSite: (isCapacitorOrigin ? 'none' : 'lax') as 'none' | 'lax',
    path: '/',
    maxAge: 30 * 24 * 60 * 60 * 1000
  };
}

// Extend Express Request type for authenticated session
interface AuthenticatedRequest extends Request {
  user?: any;
  sessionToken?: string;
}

// Global Authentication Middleware (Asynchronous session verification)
const authenticateUser = async (req: AuthenticatedRequest, _res: Response, next: NextFunction): Promise<void> => {
  try {
    const token = req.cookies?.ps_session || req.headers.authorization?.replace(/^Bearer\s+/i, '');
    if (token) {
      const sessionData = await getSession(token);
      if (sessionData) {
        req.user = sessionData.user;
        req.sessionToken = token;
      }
    }
  } catch (err: any) {
    console.warn('[Property Studio] Session lookup failed, continuing as guest:', redactDatabaseError(err?.message || 'session lookup failed'));
  }
  next();
};

app.use(authenticateUser);

function sanitizeSessionUser(u: any) {
  if (!u) return null;
  const { password_hash, salt, ...safe } = u;
  const isSeeker = safe.role === 'PROPERTY_SEEKER';
  const hasVerifiedPhone = safe.role === 'SUPER_ADMIN' || isSeeker || Boolean(
    safe.phone &&
    String(safe.phone).trim() &&
    Number(safe.phone_verified) === 1
  );
  return {
    ...safe,
    isVerified: Boolean(safe.is_verified),
    phone_verified: Number(safe.phone_verified || 0),
    phoneVerified: hasVerifiedPhone,
    requiresPhoneVerification: !hasVerifiedPhone
  };
}

// Authorization Guards

// Base authenticated session guard: checks that a valid user session exists
const requireSession = (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
  if (!req.user) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }
  next();
};

// Mandatory Mobile Phone Verification Guard:
// Blocks unverified sessions from accessing protected application APIs.
// Property Seekers require email verification instead of mobile phone verification.
const requirePhoneVerified = (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
  if (!req.user) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }
  if (req.user.role === 'PROPERTY_SEEKER') {
    if (!req.user.is_verified && !req.user.email_verified) {
      res.status(403).json({
        error: 'Email verification is mandatory. Please verify your email via OTP to access this resource.',
        code: 'EMAIL_VERIFICATION_REQUIRED',
        emailVerified: false
      });
      return;
    }
  } else if (req.user.role !== 'SUPER_ADMIN') {
    const isPhoneVerified = Boolean(
      req.user.phone &&
      String(req.user.phone).trim() &&
      Number(req.user.phone_verified) === 1
    );
    if (!isPhoneVerified) {
      res.status(403).json({
        error: 'Mobile phone verification is mandatory. Please verify your phone number via 2Factor OTP to access this resource.',
        code: 'PHONE_VERIFICATION_REQUIRED',
        phoneVerified: false
      });
      return;
    }
  }
  next();
};

// Protected Application API Guard: enforces active session AND mandatory mobile phone verification (or email verification for Property Seeker)
const requireAuth = (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
  if (!req.user) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }
  if (req.user.role === 'PROPERTY_SEEKER') {
    if (!req.user.is_verified && !req.user.email_verified) {
      res.status(403).json({
        error: 'Email verification is mandatory. Please verify your email via OTP to access this resource.',
        code: 'EMAIL_VERIFICATION_REQUIRED',
        emailVerified: false
      });
      return;
    }
  } else if (req.user.role !== 'SUPER_ADMIN') {
    const isPhoneVerified = Boolean(
      req.user.phone &&
      String(req.user.phone).trim() &&
      Number(req.user.phone_verified) === 1
    );
    if (!isPhoneVerified) {
      res.status(403).json({
        error: 'Mobile phone verification is mandatory. Please verify your phone number via 2Factor OTP to access this resource.',
        code: 'PHONE_VERIFICATION_REQUIRED',
        phoneVerified: false
      });
      return;
    }
  }
  next();
};

const requireAdmin = (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
  if (!req.user || (req.user.role !== 'SUPER_ADMIN' && (req.user.role !== 'DEVELOPER' || !req.user.is_verified))) {
    res.status(403).json({ error: 'Access denied: Super Administrator or Developer privileges required.' });
    return;
  }
  next();
};

const requireSuperAdmin = (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
  if (!req.user || req.user.role !== 'SUPER_ADMIN') {
    res.status(403).json({ error: 'Only a Super Admin can approve or reject this content.' });
    return;
  }
  next();
};

const requireSuperAdminOnly = (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
  if (!req.user) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }
  if (req.user.role !== 'SUPER_ADMIN') {
    res.status(403).json({ error: 'Access denied: Only Super Admin can upload, create, edit, delete, and publish videos or podcasts.' });
    return;
  }
  next();
};

const requireUnrestricted = (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
  if (!req.user) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }
  if (req.user.is_restricted || req.user.account_status === 'RESTRICTED') {
    res.status(403).json({
      error: 'Account Restricted: Your account has been restricted by an administrator from performing this protected action. Please contact support at support@propertystudio.org for assistance.'
    });
    return;
  }
  next();
};

/**
 * Asynchronous Upstash Redis rate-limiter with bounded local memory fallback.
 * Evaluates distributed Upstash Redis if configured; preserves strict 429 Retry-After semantics.
 */
async function rejectIfRateLimited(req: Request, res: Response, action: string, identity = ''): Promise<boolean> {
  return rejectIfRateLimitedAsync(req, res, action, identity);
}

const requireDeveloper = (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
  if (!req.user || req.user.role !== 'DEVELOPER' || !req.user.is_verified) {
    res.status(403).json({ error: 'Access denied: Platform Developer (Owner) privileges required.' });
    return;
  }
  next();
};

// ==============================================================================
// REAL-TIME SSE (SERVER-SENT EVENTS) INFRASTRUCTURE
// ==============================================================================

export { broadcastSseEvent, recordActivity, getActivityTimestamps };

// SSE Connection Endpoint with persistent replay from database
app.get('/api/community/events', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  const clientId = `sse_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
  const client: SseClient = {
    id: clientId,
    userId: req.user?.id,
    userRole: req.user?.role,
    res
  };
  addSseClient(client);

  // Send initial handshake
  res.write(`event: CONNECTED\ndata: ${JSON.stringify({ clientId, timestamp: new Date().toISOString() })}\n\n`);

  // Replay missed events from authoritative database if client provides Last-Event-ID / Last-Timestamp
  const lastTime = req.headers['last-event-id'] as string;
  if (lastTime) {
    try {
      const missedEvents = await getCommunityEventsSince(lastTime, req.user?.id);
      for (const ev of missedEvents) {
        let payload: any = {};
        try {
          payload = JSON.parse(ev.payload);
        } catch {
          payload = {};
        }
        if (!communityReplayVisible(payload, req.user)) {
          continue;
        }
        res.write(`event: ${ev.event_type}\ndata: ${ev.payload}\n\n`);
      }
    } catch (_e) {}
  }

  // Heartbeat ping every 15s to keep connection active
  const heartbeatTimer = setInterval(() => {
    try {
      res.write(': ping\n\n');
    } catch (_e) {
      clearInterval(heartbeatTimer);
      removeSseClient(client);
    }
  }, 15000);

  // Auto-close after 25s for serverless host resilience (EventSource client auto-reconnects)
  const serverlessTimer = setTimeout(() => {
    try {
      clearInterval(heartbeatTimer);
      removeSseClient(client);
      res.end();
    } catch {}
  }, 25000);

  req.on('close', () => {
    clearTimeout(serverlessTimer);
    clearInterval(heartbeatTimer);
    removeSseClient(client);
  });
});

// Helper to get allowed audience for private community SSE events
async function getPrivateCommunityAllowedViewers(communityId?: string | null, extraUserId?: string | null): Promise<string[] | null> {
  if (!communityId) return null;
  const comm = await getCommunityById(communityId);
  if (!comm || comm.visibility !== 'PRIVATE') return null;
  const memberIds = await getActiveCommunityMemberIds(communityId);
  if (extraUserId && !memberIds.includes(extraUserId)) memberIds.push(extraUserId);
  return memberIds;
}


// Authoritative Live Sync Status endpoint
app.get('/api/live/sync-status', (_req: Request, res: Response): void => {
  const since = Number(_req.query.since || 0);
  const timestamps = getActivityTimestamps();
  res.json({
    hasUpdates: since < timestamps.lastUpdated,
    postsUpdated: since < timestamps.posts,
    communitiesUpdated: since < timestamps.communities,
    notificationsUpdated: since < timestamps.notifications,
    mediaUpdated: since < timestamps.media,
    timestamps
  });
});

// ==============================================================================
// AUTHENTICATION & SESSION ROUTES
// ==============================================================================

// Login endpoint
app.post('/api/auth/login', async (req: Request, res: Response): Promise<void> => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      res.status(400).json({ error: 'Email and password are required' });
      return;
    }
    if (await rejectIfRateLimitedAsync(req, res, 'login', String(email))) return;

    const user = await findUserByEmail(email);
    const passwordMatches = Boolean(user) && verifyPassword(password, user!.password_hash, user!.salt);
    if (!user || !passwordMatches) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    if (user.account_status === 'DISABLED' || user.account_status === 'SUSPENDED') {
      res.status(403).json({ error: 'This account has been suspended. Please contact administrator.' });
      return;
    }

    // Create session in authoritative database
    const { token } = await createSession(user.id, req.headers['user-agent'], req.ip);
    await updateLastLogin(user.id);

    // Set secure HttpOnly cookie
    res.cookie('ps_session', token, sessionCookieOptions(req));

    const { password_hash, salt, ...safeUser } = user;
    let assignedPropertyIds: string[] = [];
    if (Array.isArray(safeUser.assigned_properties)) {
      assignedPropertyIds = safeUser.assigned_properties;
    } else if (typeof safeUser.assigned_properties === 'string' && safeUser.assigned_properties.trim()) {
      try {
        const parsed = JSON.parse(safeUser.assigned_properties.trim());
        assignedPropertyIds = Array.isArray(parsed) ? parsed : [];
      } catch {
        assignedPropertyIds = [];
      }
    }

    res.json({
      success: true,
      user: {
        ...safeUser,
        isVerified: Boolean(safeUser.is_verified),
        preferredLanguage: safeUser.preferred_language || 'en',
        assignedPropertyIds
      }
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Server error during login' });
  }
});

// Logout endpoint
app.post('/api/auth/logout', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  if (req.sessionToken) {
    await revokeSession(req.sessionToken);
  }
  res.clearCookie('ps_session');
  res.json({ success: true, message: 'Logged out successfully' });
});

// ----------------------------------------------------
// Google OAuth 2.0 & OpenID Connect Endpoints
// ----------------------------------------------------

// 1. POST /api/auth/google: Handles Google Identity Services ID Token credential OR auth code
app.post('/api/auth/google', async (req: Request, res: Response): Promise<void> => {
  if (await rejectIfRateLimitedAsync(req, res, 'google-auth')) return;

  try {
    const { credential, code, redirectUri } = req.body || {};

    if (!credential && !code) {
      res.status(400).json({ error: 'Google credential (ID token) or authorization code is required.' });
      return;
    }

    let identityResult: { valid: boolean; identity?: any; error?: string };

    if (credential) {
      identityResult = await verifyGoogleIdToken(credential);
    } else {
      const effectiveRedirectUri = redirectUri || 'postmessage';
      identityResult = await exchangeGoogleCodeForIdentity(code, effectiveRedirectUri);
    }

    if (!identityResult.valid || !identityResult.identity) {
      res.status(401).json({ error: identityResult.error || 'Google authentication verification failed.' });
      return;
    }

    const authResult = await authenticateGoogleIdentity(
      identityResult.identity,
      req.headers['user-agent'],
      req.ip
    );

    if (!authResult.success) {
      res.status(authResult.statusCode || 400).json({ error: authResult.error || 'Authentication failed.' });
      return;
    }

    if (authResult.sessionToken) {
      res.cookie('ps_session', authResult.sessionToken, sessionCookieOptions(req));
    }

    const hasVerifiedPhone = authResult.user.role === 'SUPER_ADMIN' || authResult.user.role === 'PROPERTY_SEEKER' || Boolean(
      authResult.user.phone &&
      String(authResult.user.phone).trim() &&
      Number(authResult.user.phone_verified) === 1
    );
    const requiresPhoneVerification = !hasVerifiedPhone;

    res.json({
      success: true,
      user: {
        ...authResult.user,
        phoneVerified: hasVerifiedPhone,
        requiresPhoneVerification
      },
      isNewUser: authResult.isNewUser,
      isProfileComplete: Boolean(authResult.isProfileComplete),
      requiresPhoneVerification,
      phoneVerified: hasVerifiedPhone,
      googlePicture: authResult.googlePicture
    });
  } catch (err: any) {
    console.error('[Google Auth] Error during authentication:', err);
    res.status(500).json({ error: err.message || 'Internal server error during Google sign-in.' });
  }
});

// 2. GET /api/auth/google/authorize: Starts server-side OAuth 2.0 flow
app.get('/api/auth/google/authorize', (req: Request, res: Response): void => {
  if (!isGoogleOAuthConfigured()) {
    if (req.query.mode === 'redirect') {
      res.status(400).send(`<!DOCTYPE html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>Property Studio — Google OAuth Configuration</title>
  </head>
  <body style="font-family:system-ui,-apple-system,sans-serif;text-align:center;padding:40px;background:#f8fafc;color:#1e293b;">
    <div style="max-width:480px;margin:40px auto;padding:32px;background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;box-shadow:0 10px 25px rgba(0,0,0,0.06);">
      <div style="width:48px;height:48px;margin:0 auto 16px;background:#fef3c7;border-radius:50%;display:flex;align-items:center;justify-content:center;">
        <span style="font-size:24px;">⚠️</span>
      </div>
      <h3 style="color:#b45309;margin:0 0 12px;font-size:18px;">Google Sign-In Configuration Required</h3>
      <p style="font-size:13px;color:#475569;line-height:1.6;margin:0 0 16px;">
        Google Sign-In is not yet activated on this server because <code>GOOGLE_CLIENT_ID</code> is missing from environment variables.
      </p>
      <p style="font-size:12px;color:#64748b;margin:0 0 24px;line-height:1.5;">
        Please configure <code>GOOGLE_CLIENT_ID</code> and <code>GOOGLE_CLIENT_SECRET</code> in your Vercel or server environment variables, or sign in using your account email and password.
      </p>
      <button onclick="window.close()" style="padding:10px 24px;background:#182a3e;color:#fff;border:none;border-radius:8px;font-size:13px;font-weight:600;cursor:pointer;">Close Window</button>
    </div>
    <script>
      (function() {
        if (window.opener && !window.opener.closed) {
          window.opener.postMessage({
            type: 'GOOGLE_AUTH_ERROR',
            error: 'Google Sign-In is not configured yet (missing GOOGLE_CLIENT_ID). Please configure GOOGLE_CLIENT_ID in your environment, or sign in using your email and password.'
          }, window.location.origin);
          setTimeout(function() { window.close(); }, 3500);
        }
      })();
    </script>
  </body>
</html>`);
      return;
    }
    res.status(400).json({
      error: 'Google OAuth Client ID is not configured on the server. Please set GOOGLE_CLIENT_ID or VITE_GOOGLE_CLIENT_ID.'
    });
    return;
  }

  const protocol = req.headers['x-forwarded-proto'] || req.protocol || 'http';
  const host = req.get('host') || 'localhost:3000';
  const defaultRedirectUri = `${protocol}://${host}/api/auth/google/callback`;
  const redirectUri = (req.query.redirect_uri as string) || process.env.GOOGLE_REDIRECT_URI || defaultRedirectUri;

  const state = createGoogleOAuthState();
  const authorizeUrl = getGoogleAuthUrl(redirectUri, state);

  if (req.query.mode === 'redirect') {
    res.redirect(authorizeUrl);
  } else {
    res.json({
      authUrl: authorizeUrl,
      state,
      redirectUri
    });
  }
});

// 3. GET /api/auth/google/callback: Handles OAuth 2.0 callback from Google
app.get('/api/auth/google/callback', async (req: Request, res: Response): Promise<void> => {
  const { code, state, error } = req.query as { code?: string; state?: string; error?: string };

  const sendPostMessageResponse = (success: boolean, payload: any) => {
    const serialized = JSON.stringify(payload);
    res.status(success ? 200 : 400).send(`<!DOCTYPE html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>Property Studio — Google Authentication</title>
  </head>
  <body style="font-family:sans-serif;text-align:center;padding:40px;background:#f8fafc;color:#1e293b;">
    <h3>${success ? '✓ Google Authentication Successful' : '⚠ Google Authentication Failed'}</h3>
    <p>${success ? 'Completing sign-in, please wait...' : (payload.error || 'An error occurred.')}</p>
    <script>
      (function() {
        const data = ${serialized};
        if (window.opener && !window.opener.closed) {
          window.opener.postMessage({
            type: ${JSON.stringify(success ? 'GOOGLE_AUTH_SUCCESS' : 'GOOGLE_AUTH_ERROR')},
            ...data
          }, window.location.origin);
          setTimeout(function() { window.close(); }, 800);
        } else {
          if (${success}) {
            window.location.href = '/';
          } else {
            window.location.href = '/?auth_error=' + encodeURIComponent(data.error || 'Authentication failed');
          }
        }
      })();
    </script>
  </body>
</html>`);
  };

  if (error) {
    sendPostMessageResponse(false, { error: error === 'access_denied' ? 'Google sign-in was cancelled.' : `Google error: ${error}` });
    return;
  }

  if (!code) {
    sendPostMessageResponse(false, { error: 'No authorization code received from Google.' });
    return;
  }

  if (!state || !validateGoogleOAuthState(state)) {
    sendPostMessageResponse(false, { error: 'Invalid or expired OAuth state token (CSRF defense).' });
    return;
  }

  try {
    const protocol = req.headers['x-forwarded-proto'] || req.protocol || 'http';
    const host = req.get('host') || 'localhost:3000';
    const redirectUri = `${protocol}://${host}/api/auth/google/callback`;

    const identityResult = await exchangeGoogleCodeForIdentity(code, redirectUri);
    if (!identityResult.valid || !identityResult.identity) {
      sendPostMessageResponse(false, { error: identityResult.error || 'Failed to verify Google identity.' });
      return;
    }

    const authResult = await authenticateGoogleIdentity(
      identityResult.identity,
      req.headers['user-agent'],
      req.ip
    );

    if (!authResult.success) {
      sendPostMessageResponse(false, { error: authResult.error || 'Failed to authenticate user.' });
      return;
    }

    if (authResult.sessionToken) {
      res.cookie('ps_session', authResult.sessionToken, sessionCookieOptions(req));
    }

    const hasVerifiedPhone = authResult.user.role === 'SUPER_ADMIN' || authResult.user.role === 'PROPERTY_SEEKER' || Boolean(
      authResult.user.phone &&
      String(authResult.user.phone).trim() &&
      Number(authResult.user.phone_verified) === 1
    );
    const requiresPhoneVerification = !hasVerifiedPhone;

    sendPostMessageResponse(true, {
      user: {
        ...authResult.user,
        phoneVerified: hasVerifiedPhone,
        requiresPhoneVerification
      },
      isNewUser: authResult.isNewUser,
      isProfileComplete: Boolean(authResult.isProfileComplete),
      requiresPhoneVerification,
      phoneVerified: hasVerifiedPhone,
      googlePicture: authResult.googlePicture
    });
  } catch (err: any) {
    sendPostMessageResponse(false, { error: err.message || 'Error completing Google sign-in.' });
  }
});

// 4. POST /api/auth/google/complete-profile: Complete profile after Google authentication
app.post('/api/auth/google/complete-profile', requireSession, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const { name, role, phone, organization, profession, company, interests, avatar } = req.body || {};

    // 1. Validate full name (prefilled from Google, editable)
    const trimmedName = typeof name === 'string' ? name.trim() : '';
    if (!trimmedName || trimmedName.length < 2) {
      res.status(400).json({ error: 'Please enter your full name (minimum 2 characters).' });
      return;
    }
    if (trimmedName.length > 80) {
      res.status(400).json({ error: 'Name must not exceed 80 characters.' });
      return;
    }

    // 2. Validate role: NEVER allow SUPER_ADMIN
    const requestedRole = String(role || '').trim();
    if (requestedRole === 'SUPER_ADMIN') {
      res.status(403).json({ error: 'Super Administrator privileges cannot be assigned through public registration.' });
      return;
    }

    const ALLOWED_ROLES = [
      'PROPERTY_SEEKER',
      'DEVELOPER',
      'LANDOWNER',
      'CHANNEL_PARTNER',
      'RESELLER',
      'RERA_AGENT',
      'REAL_ESTATE_MEDIA'
    ];

    if (!ALLOWED_ROLES.includes(requestedRole)) {
      res.status(400).json({ error: 'Please select a valid account type.' });
      return;
    }

    const safeRole = requestedRole as UserRole;
    const isSeeker = safeRole === 'PROPERTY_SEEKER';

    // 3. Optional mobile phone
    let resolvedPhone: string | undefined = undefined;
    if (phone && typeof phone === 'string' && phone.trim()) {
      const normalized = normalizeIndianMobile(phone.trim());
      resolvedPhone = normalized || phone.trim();
    }

    // 4. Profession: Required for professional roles
    let validatedProfession: string | undefined = undefined;
    if (!isSeeker) {
      if (!profession || typeof profession !== 'string' || !profession.trim()) {
        res.status(400).json({ error: 'Please enter your profession.' });
        return;
      }
      const fieldRes = readProfileField(profession, true, 'Profession');
      if ('error' in fieldRes) {
        res.status(400).json({ error: fieldRes.error });
        return;
      }
      validatedProfession = !fieldRes.omit && fieldRes.value ? fieldRes.value.trim() : profession.trim();
    } else if (profession && typeof profession === 'string' && profession.trim()) {
      const fieldRes = readProfileField(profession, true, 'Profession');
      if (!('error' in fieldRes) && !fieldRes.omit && fieldRes.value) {
        validatedProfession = fieldRes.value.trim();
      }
    }

    // 5. Company / Practice (optional)
    let validatedCompany: string | undefined = undefined;
    if (company && typeof company === 'string' && company.trim()) {
      const fieldRes = readProfileField(company, true, 'Company');
      if (!('error' in fieldRes) && !fieldRes.omit && fieldRes.value) {
        validatedCompany = fieldRes.value.trim();
      }
    }

    // 6. Organization (optional)
    const validatedOrg = typeof organization === 'string' ? organization.trim().slice(0, 120) : '';

    // 7. Interests & Topics (required: select at least 1)
    if (!interests || !Array.isArray(interests) || interests.length === 0) {
      res.status(400).json({ error: 'Please select at least one topic of interest.' });
      return;
    }
    const validatedInterests = interests.map((s: any) => String(s).trim()).filter(Boolean);
    if (validatedInterests.length === 0) {
      res.status(400).json({ error: 'Please select at least one topic of interest.' });
      return;
    }

    // 8. Avatar selection (required)
    if (!avatar || typeof avatar !== 'string' || !avatar.trim()) {
      res.status(400).json({ error: 'Please select or upload a profile avatar.' });
      return;
    }
    const avatarValidation = validateAvatarUpload(avatar.trim());
    if (!avatarValidation.valid || !avatarValidation.avatar) {
      res.status(400).json({ error: avatarValidation.error || 'Invalid avatar image.' });
      return;
    }

    // 9. Fixed Territory
    const fixedTerritory = 'Hyderabad, Telangana, India';

    // 10. Update user in authoritative database
    const updated = await completeUserProfile(req.user.id, {
      name: trimmedName,
      role: safeRole,
      phone: resolvedPhone,
      organization: validatedOrg,
      profession: validatedProfession || '',
      company: validatedCompany || '',
      interests: validatedInterests,
      avatar: avatarValidation.avatar,
      townCity: fixedTerritory,
      isVerified: isSeeker ? 1 : 0
    });

    if (!updated) {
      res.status(404).json({ error: 'User account not found.' });
      return;
    }

    // 11. Upsert professional profile if professional role (pending verification)
    if (safeRole !== 'PROPERTY_SEEKER') {
      try {
        await upsertProfessionalProfile({
          userId: req.user.id,
          role: safeRole,
          organization: validatedOrg
        });
      } catch (profErr) {
        console.error('[Google Profile Complete] Professional profile upsert failed:', profErr);
      }
    }

    const { password_hash, salt, ...safeUser } = updated;
    const finalUser = {
      ...safeUser,
      townCity: updated.town_city || fixedTerritory,
      profession: updated.profession || '',
      company: updated.company || '',
      organization: updated.organization || '',
      avatar: updated.avatar || avatarValidation.avatar,
      interests: typeof updated.interests === 'string' ? JSON.parse(updated.interests) : (updated.interests || []),
      isVerified: Boolean(updated.is_verified),
      preferredLanguage: updated.preferred_language || 'en',
      assignedPropertyIds: JSON.parse(updated.assigned_properties || '[]'),
      isProfileComplete: true
    };

    res.json({
      success: true,
      user: finalUser,
      message: 'Profile completed successfully.'
    });
  } catch (err: any) {
    console.error('[Google Profile Complete] Error:', err);
    res.status(500).json({ error: err.message || 'Failed to complete profile.' });
  }
});

app.patch('/api/me/profile', requireAuth, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const patch = readProfilePatch(req.body);
    if ('error' in patch.townCity) {
      res.status(400).json({ error: patch.townCity.error });
      return;
    }
    if ('error' in patch.profession) {
      res.status(400).json({ error: patch.profession.error });
      return;
    }
    if (patch.company && 'error' in patch.company) {
      res.status(400).json({ error: patch.company.error });
      return;
    }
    if (patch.avatar && 'error' in patch.avatar) {
      res.status(400).json({ error: patch.avatar.error });
      return;
    }
    if (patch.interests && 'error' in patch.interests) {
      res.status(400).json({ error: patch.interests.error });
      return;
    }
    if (patch.townCity.omit && patch.profession.omit && (!patch.company || patch.company.omit) && (!patch.avatar || patch.avatar.omit) && (!patch.interests || patch.interests.omit)) {
      res.status(400).json({ error: 'No profile fields were provided.' });
      return;
    }
    const updated = await updateUserProfileFields(req.user!.id, {
      ...(patch.townCity.omit ? {} : { townCity: patch.townCity.value }),
      ...(patch.profession.omit ? {} : { profession: patch.profession.value }),
      ...(!patch.company || patch.company.omit ? {} : { company: patch.company.value }),
      ...(!patch.avatar || patch.avatar.omit ? {} : { avatar: patch.avatar.value }),
      ...(!patch.interests || patch.interests.omit ? {} : { interests: patch.interests.value })
    });
    if (!updated) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    const { password_hash, salt, ...safeUser } = updated;
    res.json({
      success: true,
      user: {
        ...safeUser,
        townCity: updated.town_city || '',
        profession: updated.profession || '',
        company: updated.company || '',
        avatar: updated.avatar || '',
        interests: typeof updated.interests === 'string' ? JSON.parse(updated.interests) : (updated.interests || []),
        isVerified: Boolean(updated.is_verified),
        preferredLanguage: updated.preferred_language || 'en',
        assignedPropertyIds: JSON.parse(updated.assigned_properties || '[]')
      }
    });
  } catch (err: any) {
    res.status(500).json({ error: 'Profile was not saved.' });
  }
});

// Update preferred language preference
app.put('/api/me/language', requireAuth, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const language = String(req.body?.language || '').trim().toLowerCase();
    const allowed = ['en', 'te', 'hi', 'kn', 'ta', 'ml', 'bn', 'mr', 'gu', 'pa', 'ur'];
    if (!allowed.includes(language)) {
      res.status(400).json({ error: `Invalid language code. Supported locales: ${allowed.join(', ')}` });
      return;
    }
    const updated = await updateUserProfileFields(req.user!.id, { preferredLanguage: language });
    if (!updated) {
      res.status(404).json({ error: 'User account not found.' });
      return;
    }
    res.json({ success: true, preferredLanguage: language });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to update preferred language.' });
  }
});

// Upload or change profile photo
app.post('/api/me/avatar', requireAuth, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const avatarInput = req.body?.avatar;
    if (!avatarInput) {
      res.status(400).json({ error: 'Avatar image data or URL is required.' });
      return;
    }
    const validation = validateAvatarUpload(avatarInput);
    if (!validation.valid || !validation.avatar) {
      res.status(400).json({ error: validation.error || 'Invalid avatar format or size.' });
      return;
    }
    const updated = await updateUserProfileFields(req.user!.id, { avatar: validation.avatar });
    if (!updated) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    const { password_hash, salt, ...safeUser } = updated;
    res.json({
      success: true,
      avatar: validation.avatar,
      user: {
        ...safeUser,
        avatar: updated.avatar || ''
      }
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Avatar was not saved.' });
  }
});

// Remove profile photo
app.delete('/api/me/avatar', requireAuth, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const updated = await updateUserProfileFields(req.user!.id, { avatar: '' });
    if (!updated) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    const { password_hash, salt, ...safeUser } = updated;
    res.json({
      success: true,
      avatar: '',
      user: {
        ...safeUser,
        avatar: ''
      },
      message: 'Profile photo removed'
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Avatar was not removed.' });
  }
});

// Bookmarks for current user
app.get('/api/me/bookmarks', requireAuth, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const bookmarkedIds = await getUserBookmarkedPostIds(req.user.id);
    const allPosts = await getAllPosts({ currentUserId: req.user.id });
    const bookmarkedSet = new Set(bookmarkedIds);
    const posts = allPosts.filter(p => bookmarkedSet.has(p.id));
    res.json({ posts });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Public auth configuration flags
app.get('/api/auth/config', (_req: Request, res: Response): void => {
  res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=300, stale-while-revalidate=600');
  const googleClientId = process.env.GOOGLE_CLIENT_ID || process.env.VITE_GOOGLE_CLIENT_ID || '';
  res.json({
    phoneOtpRequired: isPhoneOtpRequired(),
    phoneProvider: isTwoFactorConfigured() ? '2factor' : (configuredWhatsAppProviders().length > 0 ? 'whatsapp' : 'none'),
    voiceFallbackAvailable: isTwoFactorConfigured() && (twoFactorSettings()?.voiceEnabled ?? true),
    googleClientId,
    googleAuthEnabled: Boolean(googleClientId)
  });
});

// Get currently authenticated user
app.get('/api/auth/me', (req: AuthenticatedRequest, res: Response): void => {
  if (!req.user) {
    res.json({ user: null });
    return;
  }
  const { password_hash, salt, ...safeUser } = req.user;
  const hasVerifiedPhone = req.user.role === 'SUPER_ADMIN' || req.user.role === 'PROPERTY_SEEKER' || Boolean(
    req.user.phone &&
    String(req.user.phone).trim() &&
    Number(req.user.phone_verified) === 1
  );
  const requiresPhoneVerification = !hasVerifiedPhone;

  res.json({
    user: {
      ...safeUser,
      townCity: safeUser.town_city || '',
      profession: (safeUser as any).profession || '',
      company: (safeUser as any).company || '',
      interests: typeof (safeUser as any).interests === 'string' ? JSON.parse((safeUser as any).interests) : ((safeUser as any).interests || []),
      isVerified: Boolean(safeUser.is_verified),
      phone_verified: Number(safeUser.phone_verified || 0),
      phoneVerified: hasVerifiedPhone,
      requiresPhoneVerification,
      preferredLanguage: safeUser.preferred_language || 'en',
      assignedPropertyIds: JSON.parse(safeUser.assigned_properties || '[]')
    }
  });
});

// Send Email OTP for Account Registration
app.post('/api/auth/send-email-otp', async (req: Request, res: Response): Promise<void> => {
  if (await rejectIfRateLimitedAsync(req, res, 'email-otp', String(req.body?.email || ''))) return;
  try {
    const { email } = req.body;
    if (!email || !email.includes('@')) {
      res.status(400).json({ error: 'Valid email address is required' });
      return;
    }
    const existing = await findUserByEmail(email);
    if (existing) {
      res.status(400).json({ error: 'An account with this email address already exists' });
      return;
    }
    const issued = await issueEmailOtp(email, 'EMAIL_VERIFICATION');
    if (!issued.sent) {
      console.warn(`[Property Studio] Verification email was not issued (${issued.code}).`);
      const failure = publicEmailOtpFailure(issued.code);
      res.status(failure.status).json({ error: failure.error, code: failure.code });
      return;
    }

    res.json({
      success: true,
      message: 'Property Studio verification code dispatched. Check the inbox for that address.',
      expiresAt: issued.expiresAt,
      deliveredVia: issued.provider
    });
  } catch (err: any) {
    if (err instanceof OtpCooldownError || err?.name === 'OtpCooldownError') {
      res.status(429).json({ error: err.message });
      return;
    }
    res.status(500).json({ error: 'Unable to send a verification code.' });
  }
});

// Verify Email OTP
app.post('/api/auth/verify-email-otp', async (req: Request, res: Response): Promise<void> => {
  if (await rejectIfRateLimitedAsync(req, res, 'verify-email-otp', String(req.body?.email || ''))) return;
  try {
    const { email, otp } = req.body;
    if (!email || !otp) {
      res.status(400).json({ error: 'Email and verification code are required' });
      return;
    }
    const isValid = await verifyOtp(email, 'EMAIL_VERIFICATION', otp);
    if (!isValid) {
      res.status(400).json({ error: 'Invalid or expired verification code' });
      return;
    }
    res.json({ success: true, verified: true, message: 'Email address verified successfully' });
  } catch {
    res.status(500).json({ error: 'Unable to verify the code.' });
  }
});

// Self-Service Forgot Password
app.post('/api/auth/forgot-password', async (req: Request, res: Response): Promise<void> => {
  if (await rejectIfRateLimitedAsync(req, res, 'forgot-password', String(req.body?.email || ''))) return;
  try {
    const { email } = req.body;
    if (!email || !email.includes('@')) {
      res.status(400).json({ error: 'Valid email address is required' });
      return;
    }

    const acknowledgement = {
      success: true,
      message: 'If an active account exists with this email address, a password reset code has been dispatched.'
    };
    const existingUser = await findUserByEmail(email);
    if (existingUser) {
      try {
        const destination = resolveAuthoritativeOtpDestination(existingUser);
        await issueEmailOtp(existingUser.email, 'PASSWORD_RESET', fetch, {
          deliveryRecipient: destination.recipientEmail,
          purposeLabel: 'Password Reset'
        });
      } catch (err: any) {
        if (!(err instanceof OtpCooldownError) && err?.name !== 'OtpCooldownError') {
          console.warn('[Property Studio] Password reset email was not issued.');
        }
      }
    }
    res.json(acknowledgement);
  } catch {
    res.status(500).json({ error: 'Unable to process password reset request' });
  }
});

// Self-Service Reset Password
app.post('/api/auth/reset-password', async (req: Request, res: Response): Promise<void> => {
  if (await rejectIfRateLimitedAsync(req, res, 'reset-password', String(req.body?.email || ''))) return;
  try {
    const { email, otp, newPassword } = req.body;
    if (!email || !otp || !newPassword) {
      res.status(400).json({ error: 'Email, verification code, and new password are required' });
      return;
    }

    if (newPassword.length < 8) {
      res.status(400).json({ error: 'New password must be at least 8 characters long' });
      return;
    }

    const targetUser = await findUserByEmail(email);
    if (!targetUser) {
      res.status(400).json({ error: 'Invalid reset request' });
      return;
    }

    const isValid = await verifyOtp(email, 'PASSWORD_RESET', otp);
    if (!isValid) {
      res.status(400).json({ error: 'Invalid or expired password reset verification code' });
      return;
    }

    await resetPassword(targetUser.id, newPassword);

    await createAuditLog({
      actorId: targetUser.id,
      actorEmail: targetUser.email,
      actorRole: targetUser.role,
      action: 'USER_PASSWORD_RESET_VIA_OTP',
      targetId: targetUser.id,
      targetEmail: targetUser.email
    });

    res.json({ success: true, message: 'Password has been successfully reset. You may now sign in with your new password.' });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to reset password' });
  }
});

function phoneOtpUnavailable(res: Response, code: 'WHATSAPP_NOT_CONFIGURED' | 'PROVIDER_NOT_CONFIGURED' | 'OTP_NOT_CONFIGURED'): void {
  res.status(503).json({
    error: 'Mobile phone verification is not configured. No code was sent and no account was created.',
    code
  });
}

// Send the mobile phone OTP via 2Factor (Strictly SMS OTP) or WhatsApp.
app.post('/api/auth/send-phone-otp', async (req: Request, res: Response): Promise<void> => {
  const phone = normalizeIndianMobile(req.body?.phone);
  const channel: 'sms' = 'sms';
  if (await rejectIfRateLimitedAsync(req, res, 'phone-otp', phone || 'invalid')) return;
  try {
    if (!phone) {
      res.status(400).json({ error: 'A valid Indian mobile number is required' });
      return;
    }
    if (req.body?.intent === 'register') {
      const taken = await isPhoneTaken(phone);
      if (taken) {
        res.status(409).json({
          error: 'An account with this mobile number already exists. Please sign in instead.',
          code: 'PHONE_ALREADY_REGISTERED'
        });
        return;
      }
    }

    const activeUserId = (req as AuthenticatedRequest).user?.id;
    if (activeUserId) {
      const existingOwner = await findUserByPhone(phone);
      if (existingOwner && existingOwner.id !== activeUserId) {
        res.status(409).json({
          error: 'An account with this mobile number already exists. Please use a different phone number.',
          code: 'PHONE_ALREADY_REGISTERED'
        });
        return;
      }
    }
    if (!String(process.env.OTP_HASH_SECRET || '').trim()) {
      phoneOtpUnavailable(res, 'OTP_NOT_CONFIGURED');
      return;
    }

    const use2Factor = isTwoFactorConfigured();
    const useWhatsApp = !use2Factor && configuredWhatsAppProviders().length > 0;

    if (!use2Factor && !useWhatsApp) {
      phoneOtpUnavailable(res, 'WHATSAPP_NOT_CONFIGURED');
      return;
    }

    // 1. Primary Channel: 2Factor.in SMS OTP (Strict SMS delivery)
    if (use2Factor) {
      const { otp, expiresAt } = await generateOtp(phone, 'PHONE_VERIFICATION');
      const twoFactorRes = await sendTwoFactorOtp(phone, 'sms', otp);

      if (!twoFactorRes.success) {
        await discardUnconsumedOtp(phone, 'PHONE_VERIFICATION');
        res.status(502).json({
          error: twoFactorRes.error || 'Unable to deliver SMS OTP. Please try again.',
          code: 'PHONE_DELIVERY_FAILED'
        });
        return;
      }

      res.json({
        success: true,
        status: 'SUBMITTED',
        provider: '2factor',
        channel: 'sms',
        messageId: twoFactorRes.sessionId || null,
        message: 'SMS OTP dispatched to your mobile number.',
        expiresAt,
        deliveredVia: 'sms'
      });
      return;
    }

    // 2. WhatsApp Gateway Fallback
    const { otp, expiresAt } = await generateOtp(phone, 'PHONE_VERIFICATION');
    const dispatchResult = await sendWhatsAppOtp(phone, otp);
    if (!dispatchResult.success || dispatchResult.provider !== 'whatsapp') {
      await discardUnconsumedOtp(phone, 'PHONE_VERIFICATION');
      res.status(502).json({
        error: 'WhatsApp did not accept the verification code. No code remains active and no account was created.',
        code: 'WHATSAPP_DELIVERY_FAILED'
      });
      return;
    }
    res.json({
      success: true,
      status: 'SUBMITTED',
      provider: 'whatsapp',
      messageId: dispatchResult.messageId || null,
      message: 'OTP request accepted. Waiting for WhatsApp delivery...',
      expiresAt,
      deliveredVia: 'whatsapp'
    });
  } catch (err: any) {
    if (err instanceof OtpCooldownError || err?.name === 'OtpCooldownError') {
      res.status(429).json({ error: err.message });
      return;
    }
    if (err instanceof InvalidPhoneError || err?.name === 'InvalidPhoneError') {
      res.status(400).json({ error: 'A valid Indian mobile number is required' });
      return;
    }
    if (phone) {
      try {
        await discardUnconsumedOtp(phone, 'PHONE_VERIFICATION');
      } catch {
        // Generic failure
      }
    }
    res.status(500).json({ error: 'Unable to send a verification code.' });
  }
});

// Dedicated Voice OTP trigger endpoint - routed to SMS per client requirement
app.post('/api/auth/send-voice-otp', async (req: Request, res: Response): Promise<void> => {
  const phone = normalizeIndianMobile(req.body?.phone);
  if (await rejectIfRateLimitedAsync(req, res, 'phone-otp', phone || 'invalid')) return;
  try {
    if (!phone) {
      res.status(400).json({ error: 'A valid Indian mobile number is required' });
      return;
    }
    if (!isTwoFactorConfigured()) {
      res.status(503).json({
        error: 'Mobile phone verification is not configured. 2Factor integration required.',
        code: 'PROVIDER_NOT_CONFIGURED'
      });
      return;
    }
    const { otp, expiresAt } = await generateOtp(phone, 'PHONE_VERIFICATION');
    const twoFactorRes = await sendTwoFactorOtp(phone, 'sms', otp);
    if (!twoFactorRes.success) {
      await discardUnconsumedOtp(phone, 'PHONE_VERIFICATION');
      res.status(502).json({
        error: twoFactorRes.error || 'Unable to deliver SMS verification code. Please retry.',
        code: 'PHONE_DELIVERY_FAILED'
      });
      return;
    }
    res.json({
      success: true,
      status: 'SUBMITTED',
      provider: '2factor',
      channel: 'sms',
      messageId: twoFactorRes.sessionId || null,
      message: 'SMS OTP dispatched to your mobile number.',
      expiresAt,
      deliveredVia: 'sms'
    });
  } catch (err: any) {
    if (err instanceof OtpCooldownError || err?.name === 'OtpCooldownError') {
      res.status(429).json({ error: err.message });
      return;
    }
    if (err instanceof InvalidPhoneError || err?.name === 'InvalidPhoneError') {
      res.status(400).json({ error: 'A valid Indian mobile number is required' });
      return;
    }
    res.status(500).json({ error: 'Unable to dispatch voice verification call.' });
  }
});

// Query real-time OTP delivery status
app.get('/api/auth/phone-otp-status', async (req: Request, res: Response): Promise<void> => {
  const phone = normalizeIndianMobile(String(req.query.phone || ''));
  const messageId = String(req.query.messageId || '').trim();
  if (!phone && !messageId) {
    res.status(400).json({ error: 'Valid phone number or message ID is required' });
    return;
  }
  const record = await getAsyncOtpDeliveryStatus(messageId || phone || '');
  const now = Date.now();
  const queuedAt = record?.queuedAt || now;
  const elapsedSeconds = Math.max(0, Math.floor((now - queuedAt) / 1000));
  res.json({
    ok: true,
    status: record?.status || 'SUBMITTED',
    provider: record?.provider || (isTwoFactorConfigured() ? '2factor' : 'whatsapp'),
    channel: record?.channel || (record?.provider?.includes('voice') ? 'voice' : 'sms'),
    messageId: record?.providerMessageId || messageId || null,
    deliveredAt: record?.deliveredAt || null,
    failureReason: record?.failureReason || null,
    elapsedSeconds,
    isCarrierPending: (record?.status || 'SUBMITTED') === 'SUBMITTED' && elapsedSeconds > 15
  });
});

// Gupshup webhook & WhatsApp DLR callback endpoint (acknowledges synchronously < 50ms)
const handleGupshupCallback = async (req: Request, res: Response): Promise<void> => {
  const provided = (req.headers['x-webhook-secret'] || req.headers['x-webhook-token'] || req.query.secret || req.query.token) as string | undefined;

  // 1. Timing-safe verification supporting multi-secret rotation (GUPSHUP_WEBHOOK_SECRETS, GUPSHUP_WEBHOOK_SECRET, GUPSHUP_ACCOUNT_SECRET)
  if (!verifyWebhookSecret(provided)) {
    res.status(401).json({ error: 'Unauthorized: Invalid webhook secret token' });
    return;
  }

  // 2. Validate timestamp freshness if present in payload (tolerant of carrier DLR delay, blocks clock-skew anomalies)
  const rawTimestamp = req.body?.timestamp ?? req.body?.payload?.ts ?? req.body?.payload?.timestamp;
  if (!isValidWebhookTimestamp(rawTimestamp)) {
    console.warn('[Property Studio Webhook] Rejected callback with anomalous timestamp:', rawTimestamp);
    res.status(400).json({ error: 'Invalid or stale webhook event timestamp' });
    return;
  }

  // 3. Durable Event Deduplication: Detect and safely acknowledge duplicate delivery receipts
  const rawPayload = req.body?.payload || {};
  const gsId = String(rawPayload.gsId || rawPayload.id || req.body?.messageId || req.body?.id || '').trim();
  const eventType = String(rawPayload.type || req.body?.status || '').toLowerCase().trim();

  if (gsId && eventType) {
    const isDuplicate = await isWebhookEventDuplicate(gsId, eventType);
    if (isDuplicate) {
      // Safe acknowledgment without re-running state machine side-effects
      res.status(200).json({ success: true, duplicate: true, message: 'Duplicate event acknowledged' });
      return;
    }
  }

  // 4. Process event with sanitized logging (no phone numbers or sensitive payload content in logs)
  try {
    const event = processGupshupWebhookEvent(req.body);
    if (event.handled) {
      const maskedId = gsId ? `${gsId.slice(0, 8)}...` : 'unknown';
      console.log(`[Property Studio Webhook] Processed status callback: status=${event.status}, msgId=${maskedId}`);
    }
  } catch (err: any) {
    console.warn('[Property Studio Webhook] Processing warning:', err?.message || 'unknown error');
  }

  res.status(200).json({ success: true });
};

app.post('/api/webhooks/gupshup', handleGupshupCallback);
app.post('/api/auth/whatsapp-callback', handleGupshupCallback);

// Verify Phone OTP. Authenticates with provider mechanism and creates the single-use registration grant.
app.post('/api/auth/verify-phone-otp', async (req: Request, res: Response): Promise<void> => {
  const phone = normalizeIndianMobile(req.body?.phone);
  const otp = String(req.body?.otp || '').trim();
  const sessionId = typeof req.body?.sessionId === 'string' ? req.body.sessionId.trim() : '';
  const requestedChannel = (req.body?.channel === 'voice' ? 'voice' : req.body?.channel === 'sms' ? 'sms' : undefined) as 'sms' | 'voice' | undefined;
  if (await rejectIfRateLimitedAsync(req, res, 'phone-otp-verify', phone || 'invalid')) return;
  try {
    if (!phone || !otp) {
      res.status(400).json({ error: 'Phone number and verification code are required' });
      return;
    }

    if (!/^\d{4,6}$/.test(otp)) {
      res.status(400).json({ error: 'Verification code must be 6 numeric digits', code: 'INVALID_FORMAT' });
      return;
    }

    // 1. If 2Factor is configured, verify through channel-specific 2Factor provider verification mechanism
    if (isTwoFactorConfigured()) {
      let activeSessionId = sessionId;
      let effectiveChannel: 'sms' | 'voice' = requestedChannel || 'sms';

      if (sessionId) {
        const sessionRecord = await getAsyncOtpDeliveryStatus(sessionId);
        if (sessionRecord) {
          // Reject mismatched phone numbers
          const reqDigits = indianNationalDigits(phone);
          const recDigits = indianNationalDigits(sessionRecord.targetPhone);
          if (reqDigits && recDigits && reqDigits !== recDigits) {
            res.status(400).json({
              error: 'Verification session does not match the provided phone number.',
              code: 'SESSION_PHONE_MISMATCH'
            });
            return;
          }

          // Enforce channel association
          const recordChannel: 'sms' | 'voice' = sessionRecord.channel === 'voice' || sessionRecord.provider?.includes('voice') ? 'voice' : 'sms';
          if (requestedChannel && requestedChannel !== recordChannel) {
            res.status(400).json({
              error: `Verification channel mismatch. The verification code was sent via ${recordChannel.toUpperCase()}, but verification was requested for ${requestedChannel.toUpperCase()}.`,
              code: 'CHANNEL_MISMATCH'
            });
            return;
          }
          effectiveChannel = recordChannel;
        }
      } else {
        const phoneRecord = await getAsyncOtpDeliveryStatus(phone);
        if (phoneRecord?.providerMessageId && phoneRecord.provider?.includes('2factor')) {
          activeSessionId = phoneRecord.providerMessageId;
          const recordChannel: 'sms' | 'voice' = phoneRecord.channel === 'voice' || phoneRecord.provider?.includes('voice') ? 'voice' : 'sms';
          if (requestedChannel && requestedChannel !== recordChannel) {
            res.status(400).json({
              error: `Verification channel mismatch. The active code was sent via ${recordChannel.toUpperCase()}.`,
              code: 'CHANNEL_MISMATCH'
            });
            return;
          }
          effectiveChannel = recordChannel;
        }
      }

      if (activeSessionId) {
        const verifyRes = await verifyTwoFactorOtp(activeSessionId, otp, effectiveChannel);
        if (!verifyRes.success) {
          res.status(400).json({
            error: verifyRes.error || 'Invalid or expired mobile verification code',
            code: verifyRes.status
          });
          return;
        }

        // Provider confirmed! Mark verified in database & issue single-use registration grant
        await markPhoneOtpVerifiedByProvider(phone, otp);

        let associatedUser = null;
        const activeUserId = (req as AuthenticatedRequest).user?.id;
        if (activeUserId) {
          const existingOwner = await findUserByPhone(phone);
          if (existingOwner && existingOwner.id !== activeUserId) {
            res.status(409).json({
              error: 'An account with this mobile number already exists. Please use a different phone number.',
              code: 'PHONE_ALREADY_REGISTERED'
            });
            return;
          }
          associatedUser = await associateVerifiedPhone(activeUserId, phone);
          if (associatedUser) {
            (req as AuthenticatedRequest).user = associatedUser;
          }
        }

        const safeUser = associatedUser ? sanitizeSessionUser(associatedUser) : null;
        res.json({
          success: true,
          verified: true,
          provider: '2factor',
          channel: effectiveChannel,
          message: `Mobile number successfully verified via 2Factor ${effectiveChannel.toUpperCase()}`,
          phoneVerified: true,
          requiresPhoneVerification: false,
          user: safeUser || undefined
        });
        return;
      }
    }

    // 2. Local cryptographic verification fallback
    const isValid = await verifyOtp(phone, 'PHONE_VERIFICATION', otp);
    if (!isValid) {
      res.status(400).json({ error: 'Invalid or expired mobile verification code' });
      return;
    }
    await markPhoneOtpVerifiedByProvider(phone, otp);

    let associatedUser = null;
    const activeUserId = (req as AuthenticatedRequest).user?.id;
    if (activeUserId) {
      const existingOwner = await findUserByPhone(phone);
      if (existingOwner && existingOwner.id !== activeUserId) {
        res.status(409).json({
          error: 'An account with this mobile number already exists. Please use a different phone number.',
          code: 'PHONE_ALREADY_REGISTERED'
        });
        return;
      }
      associatedUser = await associateVerifiedPhone(activeUserId, phone);
      if (associatedUser) {
        (req as AuthenticatedRequest).user = associatedUser;
      }
    }

    const safeUser = associatedUser ? sanitizeSessionUser(associatedUser) : null;
    res.json({
      success: true,
      verified: true,
      phoneVerified: true,
      requiresPhoneVerification: false,
      message: 'Phone number successfully verified',
      user: safeUser || undefined
    });
  } catch (err: any) {
    console.error('[Property Studio] verify-phone-otp error:', err?.message || err);
    if (err instanceof InvalidPhoneError || err?.name === 'InvalidPhoneError') {
      res.status(400).json({ error: 'A valid Indian mobile number is required' });
      return;
    }
    res.status(500).json({ error: 'Unable to verify the code.' });
  }
});

// Admin status & balance check for 2Factor integration
app.get('/api/auth/twofactor-status', requireAuth, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  if (req.user?.role !== 'SUPER_ADMIN' && req.user?.role !== 'DEVELOPER') {
    res.status(403).json({ error: 'Admin access required' });
    return;
  }
  const configured = isTwoFactorConfigured();
  const settings = twoFactorSettings();
  const balanceInfo = configured ? await checkTwoFactorBalance() : null;
  res.json({
    configured,
    voiceEnabled: settings?.voiceEnabled ?? false,
    hasTemplate: Boolean(settings?.templateName),
    balance: balanceInfo?.balance ?? null
  });
});

// Registration endpoint
app.post('/api/auth/register', async (req: Request, res: Response): Promise<void> => {
  if (await rejectIfRateLimitedAsync(req, res, 'register', String(req.body?.email || ''))) return;
  try {
    const { name, email, password, role, phone, organization, otp, phoneOtp, townCity, location, city, state, profession, company, interests, avatar } = req.body;
    if (!name || !email || !password) {
      res.status(400).json({ error: 'Name, email, and password are required' });
      return;
    }

    const hasPhoneOtp = Boolean(phoneOtp && String(phoneOtp).trim());
    const hasEmailOtp = Boolean(otp && String(otp).trim());
    if (!hasPhoneOtp && !hasEmailOtp) {
      res.status(400).json({ error: 'Verification code (OTP) is required to register' });
      return;
    }

    const requestedRole = String(role || '').trim();
    if (requestedRole === 'SUPER_ADMIN' || requestedRole === 'DEVELOPER') {
      res.status(403).json({ error: 'That role cannot be registered through self-service. No account was created.' });
      return;
    }

    const safeRole = selfServeStorageRole(requestedRole);
    const seeker = safeRole === 'PROPERTY_SEEKER';

    let resolvedPhone = '';
    if (phone && typeof phone === 'string' && phone.trim()) {
      const normalized = normalizeIndianMobile(phone.trim());
      resolvedPhone = normalized || phone.trim();
    }

    if (seeker) {
      // Only Property Seeker has email OTP verification instead of mobile number
      if (!hasEmailOtp) {
        res.status(400).json({ error: 'Email verification code (OTP) is required for Property Seeker registration. Please verify your email address.' });
        return;
      }
    } else {
      // All remaining roles must have mobile number OTP verification
      if (!resolvedPhone || !normalizeIndianMobile(phone)) {
        res.status(400).json({ error: 'A valid Indian mobile number is required for registration.' });
        return;
      }
      if (!hasPhoneOtp) {
        res.status(400).json({ error: 'Mobile number OTP verification is required for professional registration. Please verify your mobile phone.' });
        return;
      }
    }

    // Default city: Hyderabad, state: Telangana, India
    const DEFAULT_SIGNUP_LOCATION = 'Hyderabad, Telangana, India';
    const rawLocationInput = typeof townCity === 'string' && townCity.trim()
      ? townCity.trim()
      : typeof location === 'string' && location.trim()
        ? location.trim()
        : [city, state].filter(Boolean).map(s => String(s).trim()).join(', ').trim() || DEFAULT_SIGNUP_LOCATION;

    const validatedLocationField = readProfileField(rawLocationInput, true, 'Location');
    if ('error' in validatedLocationField) {
      res.status(400).json({ error: validatedLocationField.error });
      return;
    }
    const resolvedTownCity = (!validatedLocationField.omit && validatedLocationField.value)
      ? validatedLocationField.value
      : DEFAULT_SIGNUP_LOCATION;

    const newUser = await registerVerifiedUser({
      name,
      email,
      password,
      role: safeRole,
      phone: resolvedPhone,
      organization: organization?.trim() || '',
      townCity: resolvedTownCity,
      otp: hasEmailOtp ? String(otp) : undefined,
      phoneOtp: hasPhoneOtp ? String(phoneOtp) : undefined,
      requirePhone: !seeker
    });

    let validatedProfession: string | null = null;
    if (profession !== undefined) {
      if (typeof profession !== 'string' || !profession.trim()) {
        res.status(400).json({ error: 'Please enter your profession.' });
        return;
      }
      const fieldRes = readProfileField(profession, true, 'Profession');
      if ('error' in fieldRes) {
        res.status(400).json({ error: fieldRes.error });
        return;
      }
      if (!fieldRes.omit && fieldRes.value && fieldRes.value.trim()) {
        validatedProfession = fieldRes.value.trim();
      } else {
        res.status(400).json({ error: 'Please enter your profession.' });
        return;
      }
    }
    let validatedCompany: string | null = null;
    if (company) {
      const fieldRes = readProfileField(company, true, 'Company');
      if (!('error' in fieldRes) && !fieldRes.omit && fieldRes.value) {
        validatedCompany = fieldRes.value;
      }
    }
    let validatedInterests: string[] | null = null;
    if (interests && Array.isArray(interests)) {
      const fieldRes = readInterestsField(interests, true);
      if (!('error' in fieldRes) && !fieldRes.omit && fieldRes.value) {
        validatedInterests = fieldRes.value;
      }
    }

    let validatedAvatar: string | null = null;
    if (avatar && typeof avatar === 'string' && avatar.trim()) {
      const avatarValidation = validateAvatarUpload(avatar.trim());
      if (avatarValidation.valid && avatarValidation.avatar) {
        validatedAvatar = avatarValidation.avatar;
      }
    }

    let updatedNewUser = newUser;
    if (validatedProfession || validatedCompany || validatedInterests || validatedAvatar) {
      const resUpdated = await updateUserProfileFields(newUser.id, {
        profession: validatedProfession,
        company: validatedCompany,
        interests: validatedInterests,
        avatar: validatedAvatar
      });
      if (resUpdated) updatedNewUser = resUpdated;
    }

    const { token } = await createSession(newUser.id, req.headers['user-agent'], req.ip);
    res.cookie('ps_session', token, sessionCookieOptions(req));

    if (safeRole !== 'PROPERTY_SEEKER') {
      try {
        await upsertProfessionalProfile({
          userId: newUser.id,
          role: safeRole,
          organization: organization?.trim() || ''
        });
      } catch {
        console.error('[Property Studio] The new account was created, but its professional profile was not.');
      }
    }

    sendWelcomeNotification({
      userId: newUser.id,
      name: newUser.name,
      email: newUser.email,
      role: safeRole
    }).catch((err: any) => console.warn('[Property Studio Email] Welcome email delivery failed:', err));

    const { password_hash, salt, ...safeUser } = updatedNewUser;
    res.json({
      success: true,
      user: {
        ...safeUser,
        townCity: updatedNewUser.town_city || resolvedTownCity,
        profession: updatedNewUser.profession || '',
        avatar: updatedNewUser.avatar || validatedAvatar || '',
        company: updatedNewUser.company || '',
        interests: typeof updatedNewUser.interests === 'string' ? JSON.parse(updatedNewUser.interests) : (updatedNewUser.interests || []),
        isVerified: true,
        phone_verified: Number(newUser.phone_verified || 0),
        assignedPropertyIds: JSON.parse(safeUser.assigned_properties || '[]')
      }
    });
  } catch (err: any) {
    if (err instanceof RegistrationRejected || err?.name === 'RegistrationRejected') {
      res.status(err.statusCode || 400).json({ error: err.message });
      return;
    }
    if (err instanceof InvalidPhoneError || err?.name === 'InvalidPhoneError') {
      res.status(400).json({ error: 'A valid Indian mobile number is required' });
      return;
    }
    const message = typeof err?.message === 'string' && !/postgres|sqlite|constraint|select |insert /i.test(err.message)
      ? err.message
      : 'Registration failed';
    res.status(400).json({ error: message });
  }
});

// Request Password Change OTP (Authenticated)
app.post('/api/auth/request-password-change-otp', requireAuth, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  if (await rejectIfRateLimitedAsync(req, res, 'request-password-change-otp', req.user.id)) return;
  try {
    const user = await findUserById(req.user.id);
    if (!user) {
      res.status(404).json({ error: 'User account not found' });
      return;
    }
    const destination = resolveAuthoritativeOtpDestination(user);
    const masked = maskEmailForDisplay(destination.recipientEmail);
    await issueEmailOtp(user.email, 'PASSWORD_CHANGE', fetch, {
      deliveryRecipient: destination.recipientEmail,
      purposeLabel: 'Password Change'
    });
    res.json({
      success: true,
      message: `Verification code dispatched to ${masked}`,
      destination: masked
    });
  } catch (err: any) {
    if (err instanceof OtpCooldownError || err?.name === 'OtpCooldownError') {
      res.status(429).json({ error: err.message });
      return;
    }
    res.status(400).json({ error: err.message || 'Failed to dispatch verification code' });
  }
});

// Change Password with mandatory OTP
app.post('/api/auth/change-password', requireAuth, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const { currentPassword, newPassword, otp } = req.body;
    if (!currentPassword || !newPassword) {
      res.status(400).json({ error: 'Current password and new password are required' });
      return;
    }
    if (!otp || typeof otp !== 'string' || !otp.trim()) {
      res.status(400).json({ error: 'Verification code (OTP) is required to change password' });
      return;
    }

    const policyError = validatePasswordPolicy(newPassword);
    if (policyError) {
      res.status(400).json({ error: policyError });
      return;
    }

    const user = await findUserById(req.user.id);
    if (!user) {
      res.status(404).json({ error: 'User account not found' });
      return;
    }

    const destination = resolveAuthoritativeOtpDestination(user);
    const isValidOtp = await verifyOtp(user.email, 'PASSWORD_CHANGE', otp.trim());
    if (!isValidOtp) {
      res.status(400).json({ error: 'Invalid or expired verification code' });
      return;
    }

    const ok = await changePassword(user.id, currentPassword, newPassword);
    if (!ok) {
      res.status(400).json({ error: 'Incorrect current password' });
      return;
    }

    await createAuditLog({
      actorId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      action: 'USER_PASSWORD_CHANGE_VIA_OTP',
      targetId: user.id,
      details: `Password changed successfully via OTP sent to ${destination.recipientEmail}`
    });

    sendPasswordChangeConfirmation(destination.recipientEmail, user.name).catch(() => {});

    res.json({ success: true, message: 'Password updated successfully' });
  } catch (err: any) {
    res.status(400).json({ error: err.message || 'Failed to update password' });
  }
});

// Lost Developer Account Recovery endpoint
app.post('/api/auth/recover-developer', async (req: Request, res: Response): Promise<void> => {
  try {
    const { recoverySecret, newPassword } = req.body;
    if (!recoverySecret || !newPassword) {
      res.status(400).json({ error: 'Recovery secret and new password are required' });
      return;
    }

    const result = await recoverDeveloperAccount(recoverySecret, newPassword);
    if (!result.success) {
      res.status(403).json({ error: result.error });
      return;
    }

    res.json({ success: true, message: 'Developer account successfully recovered. You may now log in.' });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Notification gateway status check
app.get('/api/notifications/status', (_req: Request, res: Response): void => {
  res.json({ success: true, ...getNotificationGatewayStatus() });
});

// Database, Authoritative Engine & Integration Health Check (Sanitized for public, diagnostics for Admin)
app.get('/api/database/status', async (req: Request, res: Response): Promise<void> => {
  try {
    const report = await buildHealthReport();
    const isPrivileged = (req as AuthenticatedRequest).user?.role === 'SUPER_ADMIN' ||
                         (req as AuthenticatedRequest).user?.role === 'DEVELOPER';

    // Public health check response: minimal sanitized status
    if (!isPrivileged) {
      res.status(report.httpStatus).json({
        success: report.httpStatus === 200,
        status: report.httpStatus === 200 ? 'healthy' : 'unhealthy'
      });
      return;
    }

    // Privileged diagnostics for Super Admin / Developer only
    const pgStatus = isPostgresAuthoritative() ? await checkPostgresHealth() : { connected: false as const };
    const schema = isPostgresAuthoritative() ? await checkSchemaReadiness() : null;
    if ('error' in pgStatus && pgStatus.error) {
      console.error(`[Property Studio] Database status check failed: ${pgStatus.error}`);
    }
    if (schema?.error) {
      console.error(`[Property Studio] Schema status check failed: ${schema.error}`);
    }
    res.status(report.httpStatus).json({
      success: report.httpStatus === 200,
      authoritativeDatabase: report.body,
      integrations: {
        postgres: {
          connected: pgStatus.connected,
          latencyMs: 'latencyMs' in pgStatus ? pgStatus.latencyMs : undefined,
          schemaReady: schema?.ready ?? false,
          missingTables: schema?.missing ?? []
        },
        mongodb: { configured: false, connected: false, role: 'NOT_USED' }
      }
    });
  } catch (err) {
    console.error('[Property Studio] Database status failed:', redactDatabaseError(err instanceof Error ? err.message : 'status failed'));
    res.status(503).json({ success: false, status: 'unhealthy' });
  }
});

app.get('/api/mongodb/status', (_req: Request, res: Response): void => {
  res.json({
    success: true,
    configured: false,
    connected: false,
    role: 'NOT_USED',
    status: 'NOT_CONFIGURED'
  });
});

app.post('/api/admin/migrate-to-postgres', requireAdmin, (_req: AuthenticatedRequest, res: Response): void => {
  res.status(410).json({ error: 'SQLite import is not available over HTTP. Deployment does not import old records.' });
});

app.get('/api/admin/reconcile-databases', requireAdmin, (_req: AuthenticatedRequest, res: Response): void => {
  res.status(410).json({ error: 'Database reconciliation against SQLite is disabled in the running service.' });
});

app.post('/api/admin/reverse-sync-to-sqlite', requireAdmin, (_req: AuthenticatedRequest, res: Response): void => {
  res.status(410).json({ error: 'SQLite reverse-sync is disabled. PostgreSQL remains the authoritative store.' });
});

// ==============================================================================
// PRIVILEGED USER & ROLE ADMINISTRATION
// ==============================================================================

// Get all users
app.get('/api/admin/users', requireAdmin, async (_req: Request, res: Response): Promise<void> => {
  try {
    const users = await getAllUsers();
    res.json({
      users: users.map(u => ({
        ...u,
        isVerified: Boolean(u.is_verified),
        assignedPropertyIds: JSON.parse(u.assigned_properties || '[]')
      }))
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Create user account
app.post('/api/admin/users', requireAdmin, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const { name, email, phone, role, organization, password } = req.body;
    if (!name || !email) {
      res.status(400).json({ error: 'Name and email are required' });
      return;
    }
    const existing = await findUserByEmail(email);
    if (existing) {
      res.status(400).json({ error: 'A user with this email already exists' });
      return;
    }

    if (role === 'DEVELOPER' && req.user.role !== 'DEVELOPER') {
      res.status(403).json({ error: 'Access Denied: Only Platform Developers can create Developer accounts.' });
      return;
    }
    if (role === 'SUPER_ADMIN' && req.user.role !== 'DEVELOPER') {
      res.status(403).json({ error: 'Access Denied: Only Platform Developers can create Super Admin accounts.' });
      return;
    }

    const newUser = await createUser({
      name,
      email,
      phone,
      role: role || 'PROPERTY_SEEKER',
      organization,
      password: password || undefined,
      isVerified: true
    });

    await createAuditLog({
      actorId: req.user.id,
      actorEmail: req.user.email,
      actorRole: req.user.role,
      action: 'ADMIN_USER_CREATED',
      targetId: newUser.id,
      targetEmail: newUser.email,
      details: { role: newUser.role }
    });

    res.json({ success: true, user: newUser });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Reset user password
app.post('/api/admin/users/:id/reset-password', requireAdmin, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const { newPassword } = req.body;
    if (!newPassword || newPassword.length < 6) {
      res.status(400).json({ error: 'New password must be at least 6 characters.' });
      return;
    }

    const targetUser = await findUserById(req.params.id);
    if (!targetUser) {
      res.status(404).json({ error: 'Target user not found.' });
      return;
    }

    if (req.user.role === 'SUPER_ADMIN' && targetUser.role === 'DEVELOPER') {
      res.status(403).json({ error: 'Access Denied: Super Admins cannot reset passwords for Developer accounts.' });
      return;
    }

    if (req.user.role === 'SUPER_ADMIN' && targetUser.role === 'SUPER_ADMIN' && req.user.id !== targetUser.id) {
      res.status(403).json({ error: 'Access Denied: Only Platform Developers can reset Super Admin passwords.' });
      return;
    }

    await resetPassword(targetUser.id, newPassword);

    await createAuditLog({
      actorId: req.user.id,
      actorEmail: req.user.email,
      actorRole: req.user.role,
      action: 'ADMIN_PASSWORD_RESET',
      targetId: targetUser.id,
      targetEmail: targetUser.email,
      details: { targetRole: targetUser.role }
    });

    sendSecurityAlertNotification({
      userId: targetUser.id,
      title: 'Password Reset by Administrator',
      message: 'Your Property Studio account password was reset by an administrator. Please sign in and update your credentials immediately.',
      actionRequired: true
    }).catch((err: any) => console.warn('[Property Studio Email] Admin reset-password email failed:', err));

    res.json({ success: true, message: `Password reset successfully for ${targetUser.email}` });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Change user role
app.patch('/api/admin/users/:id/role', requireAdmin, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const { role } = req.body;
    if (!role) {
      res.status(400).json({ error: 'New role is required' });
      return;
    }

    const result = await updateUserRole(req.user, req.params.id, role);
    if (!result.success) {
      res.status(403).json({ error: result.error });
      return;
    }

    sendSecurityAlertNotification({
      userId: req.params.id,
      title: 'Property Studio Role Updated',
      message: `An administrator has updated your Property Studio account role to ${role}.`,
      actionRequired: false
    }).catch((err: any) => console.warn('[Property Studio Email] Role update email failed:', err));

    res.json({ success: true, user: result.user });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Suspend or activate user
app.post('/api/admin/users/:id/suspend', requireAdmin, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const { suspend } = req.body;
    const result = await suspendUser(req.user, req.params.id, Boolean(suspend));
    if (!result.success) {
      res.status(403).json({ error: result.error });
      return;
    }
    if (suspend) {
      sendSecurityAlertNotification({
        userId: req.params.id,
        title: 'Account Suspended Notice',
        message: 'Your Property Studio account has been suspended by an administrator. If you believe this is in error, please contact support at info@propertystudio.org.',
        actionRequired: true
      }).catch((err: any) => console.warn('[Property Studio Email] Suspension alert failed:', err));
    } else {
      sendSecurityAlertNotification({
        userId: req.params.id,
        title: 'Account Re-Activated — Welcome Back',
        message: 'Your Property Studio account suspension has been lifted. Your account is now active and fully accessible.',
        actionRequired: false
      }).catch((err: any) => console.warn('[Property Studio Email] Account restoration email failed:', err));
    }

    res.json({ success: true, message: suspend ? 'User suspended' : 'User activated' });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Restrict or unrestrict user account
app.post('/api/admin/users/:id/restrict', requireAdmin, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const { restrict, reason } = req.body;
    const result = await restrictUser(req.user, req.params.id, Boolean(restrict), reason);
    if (!result.success) {
      res.status(403).json({ error: result.error });
      return;
    }
    if (restrict) {
      sendSecurityAlertNotification({
        userId: req.params.id,
        title: 'Account Restriction Notice',
        message: reason || 'Your account has been restricted by an administrator from performing protected actions.',
        actionRequired: true
      }).catch((err: any) => console.warn('[Property Studio Email] Restriction alert failed:', err));
    } else {
      sendSecurityAlertNotification({
        userId: req.params.id,
        title: 'Account Restriction Lifted — Account Restored',
        message: 'Your Property Studio account restrictions have been reviewed and lifted by an administrator. Full account capabilities and protected actions have been restored.',
        actionRequired: false
      }).catch((err: any) => console.warn('[Property Studio Email] Account restoration email failed:', err));
    }
    res.json({
      success: true,
      message: restrict ? 'User restricted successfully' : 'User unrestricted successfully',
      user: result.user
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Delete user account
app.delete('/api/admin/users/:id', requireAdmin, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const result = await deleteUser(req.user, req.params.id);
    if (!result.success) {
      res.status(403).json({ error: result.error });
      return;
    }
    res.json({ success: true, message: 'User account removed' });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Immutable Audit Logs
app.get('/api/admin/audit-logs', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  try {
    const limit = Number(req.query.limit) || 50;
    const offset = Number(req.query.offset) || 0;
    const action = req.query.action as string | undefined;
    const logs = await getAuditLogs(limit, offset, action);
    res.json({ logs });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Platform Activity & Growth Analytics Endpoint
app.get('/api/admin/activity-growth', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  try {
    const period = String(req.query.period || '7D').toUpperCase();
    const data = await getActivityGrowthData(period);
    res.json(data);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ==============================================================================
// LIVE COMMUNITY — POSTS, LINKS, PODCASTS, VIDEOS & LIKES
// ==============================================================================

// Check duplicate question
app.get('/api/community/check-duplicate', async (req: Request, res: Response): Promise<void> => {
  try {
    const title = String(req.query.title || '');
    const result = await checkDuplicateQuestion(title);
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// User public profile
app.get('/api/users/:id/profile', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const profile = await getUserPublicProfile(req.params.id, req.user?.id);
    if (!profile) {
      res.status(404).json({ error: 'User profile not found' });
      return;
    }
    res.json({ profile });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Follow / Unfollow a user
app.post('/api/users/:id/follow', requireAuth, requireUnrestricted, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    if (req.user.id === req.params.id) {
      res.status(400).json({ error: 'Cannot follow yourself' });
      return;
    }
    const result = await toggleFollowUser(req.user.id, req.params.id);
    res.json({ success: true, ...result });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Restore soft-deleted comment
app.post('/api/community/comments/:id/restore', requireAuth, requireUnrestricted, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const isElevated = req.user.role === 'DEVELOPER' || req.user.role === 'SUPER_ADMIN';
    const c = await getCommentById(req.params.id);
    if (!c) {
      res.status(404).json({ error: 'Comment not found' });
      return;
    }
    const ok = await restoreComment(req.params.id, req.user.id, isElevated);
    if (!ok) {
      res.status(403).json({ error: 'Unauthorized to restore this comment' });
      return;
    }
    const post = await getPostById(c.post_id);
    const allowedUserIds = await getPrivateCommunityAllowedViewers(post?.communityId, post?.authorId);
    broadcastSseEvent('COMMENT_UPDATED', {
      commentId: req.params.id,
      postId: c.post_id,
      content: c.original_content || c.content,
      updatedAt: new Date().toISOString()
    }, undefined, allowedUserIds);
    res.json({ success: true, message: 'Comment restored' });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});


// Fetch all community posts
app.get('/api/community/posts', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const communityId = req.query.communityId as string | undefined;
    const topic = req.query.topic as string | undefined;
    const mediaType = req.query.mediaType as string | undefined;
    const limit = req.query.limit ? Number(req.query.limit) : undefined;
    const offset = req.query.offset ? Number(req.query.offset) : undefined;

    const search = readCommunitySearch(req.query.q);
    if ('error' in search) {
      res.status(400).json({ error: search.error });
      return;
    }

    if (communityId) {
      const allowed = await canUserViewCommunityPosts(communityId, req.user?.id, req.user?.role);
      if (!allowed) {
        res.status(403).json({ error: 'This is a private community. Membership is required to view discussions.' });
        return;
      }
    }

    const status = req.query.status as string | undefined;
    const posts = await getAllPosts({
      communityId,
      topic,
      mediaType,
      q: search.q || undefined,
      limit,
      offset,
      currentUserId: req.user?.id,
      currentUserRole: req.user?.role,
      status
    });

    if (!communityId) {
      // Filter out posts from private communities that the current user cannot access
      const filtered: any[] = [];
      for (const p of posts) {
        if (!p.communityId) {
          filtered.push(p);
        } else {
          const ok = await canUserViewCommunityPosts(p.communityId, req.user?.id, req.user?.role);
          if (ok) filtered.push(p);
        }
      }
      res.json({ posts: filtered });
      return;
    }

    res.json({ posts });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Fetch single post with full comments
app.get('/api/community/posts/:id', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const post = await getPostById(req.params.id, req.user?.id);
    if (!post) {
      res.status(404).json({ error: 'Post not found' });
      return;
    }
    if (post.communityId) {
      const allowed = await canUserViewCommunityPosts(post.communityId, req.user?.id, req.user?.role);
      if (!allowed) {
        res.status(403).json({ error: 'This is a private community. Membership is required to view discussions.' });
        return;
      }
    }
    if (!canViewModeratedContent(post.status, post.authorId, req.user)) {
      res.status(404).json({ error: 'Post not found' });
      return;
    }
    res.json({ post });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Create community post
app.post('/api/community/posts', requireAuth, requireUnrestricted, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const {
      title, content, topic, communityId, communityName,
      propertyId, propertyName, links, attachments,
      mediaType, mediaUrl, thumbnailUrl, duration,
      postType, visibility, pollOptions,
      amaHostName, amaHostRole, amaStatus, amaStartTime, amaEndTime
    } = req.body;
    if (!title || !content || !topic) {
      res.status(400).json({ error: 'Title, content, and topic are required' });
      return;
    }

    // Role-gated video upload security:
    // Only Super Admin accounts can upload raw direct video files (data:video/ or blob:).
    // All other users are restricted from raw video file upload, but are fully permitted to share video links (YouTube, Vimeo, etc.), image files, and links.
    const isDirectVideoUpload = (url?: string) => {
      if (!url) return false;
      const str = String(url).trim().toLowerCase();
      return str.startsWith('data:video/') || str.startsWith('blob:');
    };

    const hasDirectVideoUpload =
      isDirectVideoUpload(mediaUrl) ||
      (Array.isArray(attachments) && attachments.some((a: any) => isDirectVideoUpload(typeof a === 'string' ? a : a?.url)));

    if (hasDirectVideoUpload && req.user.role !== 'SUPER_ADMIN') {
      res.status(403).json({
        error: 'Direct video file upload is exclusively reserved for Super Admin accounts. You can share video links (YouTube, Vimeo, etc.).'
      });
      return;
    }

    if (communityId) {
      const canPost = await canUserPostInCommunity(communityId, req.user.id, req.user.role);
      if (!canPost) {
        res.status(403).json({ error: 'You must be an approved member to post in this private community.' });
        return;
      }
    }

    const post = await createPost({
      authorId: req.user.id,
      authorName: req.user.name,
      authorRole: req.user.role,
      communityId,
      communityName,
      propertyId,
      propertyName,
      topic,
      title,
      content,
      links,
      attachments,
      mediaType: mediaType || 'POST',
      mediaUrl,
      thumbnailUrl,
      duration,
      postType,
      visibility,
      pollOptions,
      amaHostName,
      amaHostRole,
      amaStatus,
      amaStartTime,
      amaEndTime
    });

    if (post.status === 'PENDING_APPROVAL') {
      notifySuperAdminsOnSubmission({
        type: 'COMMUNITY_POST',
        title: post.title,
        submitterId: req.user.id,
        submitterName: req.user.name,
        submitterRole: req.user.role,
        communityName: post.communityName,
        itemId: post.id
      }).catch(err => console.warn('[Property Studio] notifySuperAdminsOnSubmission post error:', err));
    }

    broadcastSseEvent('POST_CREATED', { id: post.id, status: post.status });
    if (post.status === 'APPROVED' || post.status === 'PUBLISHED') {
      sendMentionNotifications({
        content: `${post.title} ${post.content}`,
        actorId: req.user.id,
        actorName: req.user.name,
        postTitle: post.title,
        postId: post.id,
        sourceId: post.id
      }).catch((err: any) => console.warn('[Property Studio Email] Post mention notification failed:', err));
    }
    recordActivity('posts');
    res.json({ success: true, post });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// Update post
app.put('/api/community/posts/:id', requireAuth, requireUnrestricted, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const post = await getPostById(req.params.id, req.user.id);
    if (!post) {
      res.status(404).json({ error: 'Post not found' });
      return;
    }
    let isCommunityMod = false;
    if (post.communityId) {
      const comm = await getCommunityById(post.communityId, req.user.id);
      if (comm && (comm.created_by_id === req.user.id || (comm.membership_role === 'MODERATOR' && comm.membership_status === 'ACTIVE'))) {
        isCommunityMod = true;
      }
    }
    const isElevated = req.user.role === 'DEVELOPER' || req.user.role === 'SUPER_ADMIN' || isCommunityMod;
    const updated = await updatePost(req.params.id, req.user.id, req.body, isElevated);
    if (!updated) {
      res.status(403).json({ error: 'Unauthorized to edit this post' });
      return;
    }
    broadcastSseEvent('POST_UPDATED', { id: updated.id, status: updated.status }, req.user.id);
    res.json({ success: true, post: updated });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Delete post (Restricted to elevated roles; authors must submit a deletion request)
app.delete('/api/community/posts/:id', requireAuth, requireUnrestricted, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const post = await getPostById(req.params.id, req.user.id);
    if (!post) {
      res.status(404).json({ error: 'Post not found' });
      return;
    }
    let isCommunityMod = false;
    if (post.communityId) {
      const comm = await getCommunityById(post.communityId, req.user.id);
      if (comm && (comm.created_by_id === req.user.id || (comm.membership_role === 'MODERATOR' && comm.membership_status === 'ACTIVE'))) {
        isCommunityMod = true;
      }
    }
    const isElevated = req.user.role === 'DEVELOPER' || req.user.role === 'SUPER_ADMIN' || isCommunityMod;
    if (!isElevated) {
      res.status(403).json({
        error: 'Direct post deletion is disabled for post owners. Please submit a deletion request with a mandatory reason for Super Admin approval.'
      });
      return;
    }
    const ok = await deletePost(req.params.id, req.user.id, isElevated);
    if (!ok) {
      res.status(403).json({ error: 'Unauthorized to delete this post' });
      return;
    }
    await createAuditLog({
      actorId: req.user.id,
      actorEmail: req.user.email,
      actorRole: req.user.role,
      action: 'DELETE_POST',
      targetId: req.params.id,
      details: { title: post.title }
    });
    broadcastSseEvent('POST_DELETED', { id: req.params.id });
    res.json({ success: true, message: 'Post removed' });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Community Post Owner-Initiated Deletion Request
app.post('/api/community/posts/:id/request-deletion', requireAuth, requireUnrestricted, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const { reason } = req.body || {};
    if (!reason || typeof reason !== 'string') {
      res.status(400).json({ error: 'A mandatory deletion reason is required.' });
      return;
    }
    const trimmedReason = reason.trim();
    if (trimmedReason.length < 10 || trimmedReason.length > 500) {
      res.status(400).json({ error: 'Deletion reason must be between 10 and 500 characters.' });
      return;
    }
    if (/[<>]/.test(trimmedReason)) {
      res.status(400).json({ error: 'Deletion reason cannot contain HTML tags.' });
      return;
    }

    const post = await getPostById(req.params.id, req.user.id);
    if (!post) {
      res.status(404).json({ error: 'Post not found' });
      return;
    }
    if (post.authorId !== req.user.id) {
      res.status(403).json({ error: 'Only the post author can request deletion.' });
      return;
    }
    if (post.status === 'DELETED') {
      res.status(400).json({ error: 'Post is already deleted.' });
      return;
    }
    if (post.status === 'PENDING_DELETION' || post.deletionStatus === 'PENDING') {
      res.status(409).json({ error: 'A deletion request is already pending review for this post.' });
      return;
    }

    const result = await requestPostDeletion(req.params.id, req.user.id, trimmedReason);
    if (!result.success) {
      res.status(400).json({ error: result.error || 'Failed to submit deletion request' });
      return;
    }

    await createAuditLog({
      actorId: req.user.id,
      actorEmail: req.user.email,
      actorRole: req.user.role,
      action: 'REQUEST_POST_DELETION',
      targetId: post.id,
      details: { reason: trimmedReason }
    });

    // In-app notification to the post author
    try {
      await createNotification({
        userId: req.user.id,
        actorId: 'system',
        actorName: 'Property Studio Moderation',
        type: 'MODERATION',
        title: 'Post Deletion Requested',
        message: `Your request to delete "${post.title}" has been submitted for Super Admin review. The post remains visible until approved.`,
        linkUrl: '/?view=community&filter=my_posts'
      });
      broadcastSseEvent('NOTIFICATION_CREATED', { userId: req.user.id }, req.user.id);
    } catch (notifErr) {
      console.warn('[Property Studio] Failed to send deletion request notification to author:', notifErr);
    }

    // In-app notification to Super Admins
    try {
      const adminIds = await getSuperAdminUserIds();
      for (const adminId of adminIds) {
        await createNotification({
          userId: adminId,
          actorId: req.user.id,
          actorName: req.user.name || 'User',
          type: 'MODERATION',
          title: 'Post Deletion Request Pending Review',
          message: `${req.user.name || 'Author'} requested deletion of "${post.title}". Reason: ${trimmedReason}`,
          linkUrl: '/admin?tab=MODERATION'
        });
        broadcastSseEvent('NOTIFICATION_CREATED', { userId: adminId }, adminId);
      }
    } catch (adminNotifErr) {
      console.warn('[Property Studio] Failed to notify Super Admins of post deletion request:', adminNotifErr);
    }

    // Broadcast SSE live event
    broadcastSseEvent('POST_DELETION_REQUESTED', {
      postId: post.id,
      authorId: post.authorId,
      title: post.title,
      reason: trimmedReason,
      status: 'PENDING_DELETION'
    });

    res.json({
      success: true,
      message: 'Deletion request submitted for Super Admin review. The post remains visible until approved.',
      post: result.post
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Super Admin Approve Post Deletion
app.post('/api/admin/posts/:id/approve-deletion', requireAdmin, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    if (req.user.role !== 'SUPER_ADMIN' && req.user.role !== 'DEVELOPER') {
      res.status(403).json({ error: 'Only a Super Admin can approve post deletion requests.' });
      return;
    }
    const post = await getPostById(req.params.id);
    if (!post) {
      res.status(404).json({ error: 'Post not found' });
      return;
    }
    if (post.status !== 'PENDING_DELETION' && post.deletionStatus !== 'PENDING') {
      res.status(400).json({ error: 'Post does not have a pending deletion request.' });
      return;
    }

    const result = await approvePostDeletion(req.params.id, req.user.id);
    if (!result.success) {
      res.status(400).json({ error: result.error || 'Failed to approve deletion' });
      return;
    }

    await createAuditLog({
      actorId: req.user.id,
      actorEmail: req.user.email,
      actorRole: req.user.role,
      action: 'APPROVE_POST_DELETION',
      targetId: post.id,
      details: {
        authorId: post.authorId,
        reason: post.deletionReason
      }
    });

    // Notify post author
    if (post.authorId) {
      try {
        await createNotification({
          userId: post.authorId,
          actorId: req.user.id,
          actorName: req.user.name || 'Super Admin',
          type: 'MODERATION',
          title: 'Post Deletion Approved',
          message: `Your request to delete "${post.title}" was approved by Super Admin. The post has been removed from public feeds.`,
          linkUrl: '/?view=community&filter=my_posts'
        });
        broadcastSseEvent('NOTIFICATION_CREATED', { userId: post.authorId }, post.authorId);
      } catch (notifErr) {
        console.warn('[Property Studio] Failed to notify author of deletion approval:', notifErr);
      }
    }

    if (post.authorId) {
      sendModerationDecisionEmailNotification({
        userId: post.authorId,
        targetType: 'POST',
        title: post.title,
        status: 'APPROVED',
        reason: 'Your request to delete this post was approved by Super Admin. The post has been removed from public feeds.',
        linkUrl: '/community'
      }).catch((err: any) => console.warn('[Property Studio Email] Deletion approval email failed:', err));
    }

    // Broadcast live events
    broadcastSseEvent('POST_DELETION_APPROVED', {
      postId: post.id,
      authorId: post.authorId
    });
    broadcastSseEvent('POST_DELETED', { id: post.id });

    res.json({
      success: true,
      message: 'Post deletion request approved. The post has been removed from feeds.',
      post: result.post
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Super Admin Reject Post Deletion
app.post('/api/admin/posts/:id/reject-deletion', requireAdmin, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    if (req.user.role !== 'SUPER_ADMIN' && req.user.role !== 'DEVELOPER') {
      res.status(403).json({ error: 'Only a Super Admin can reject post deletion requests.' });
      return;
    }
    const { reason } = req.body || {};
    if (!reason || typeof reason !== 'string') {
      res.status(400).json({ error: 'A mandatory rejection reason is required.' });
      return;
    }
    const trimmedReason = reason.trim();
    if (trimmedReason.length < 5 || trimmedReason.length > 500) {
      res.status(400).json({ error: 'Rejection reason must be between 5 and 500 characters.' });
      return;
    }

    const post = await getPostById(req.params.id);
    if (!post) {
      res.status(404).json({ error: 'Post not found' });
      return;
    }
    if (post.status !== 'PENDING_DELETION' && post.deletionStatus !== 'PENDING') {
      res.status(400).json({ error: 'Post does not have a pending deletion request.' });
      return;
    }

    const result = await rejectPostDeletion(req.params.id, req.user.id, trimmedReason);
    if (!result.success) {
      res.status(400).json({ error: result.error || 'Failed to reject deletion' });
      return;
    }

    await createAuditLog({
      actorId: req.user.id,
      actorEmail: req.user.email,
      actorRole: req.user.role,
      action: 'REJECT_POST_DELETION',
      targetId: post.id,
      details: {
        authorId: post.authorId,
        rejectionReason: trimmedReason
      }
    });

    // Notify post author
    if (post.authorId) {
      try {
        await createNotification({
          userId: post.authorId,
          actorId: req.user.id,
          actorName: req.user.name || 'Super Admin',
          type: 'MODERATION',
          title: 'Post Deletion Request Declined',
          message: `Your request to delete "${post.title}" was declined by Super Admin. Reason: ${trimmedReason}`,
          linkUrl: '/?view=community&filter=my_posts'
        });
        broadcastSseEvent('NOTIFICATION_CREATED', { userId: post.authorId }, post.authorId);
      } catch (notifErr) {
        console.warn('[Property Studio] Failed to notify author of deletion rejection:', notifErr);
      }
    }

    // Broadcast live event
    broadcastSseEvent('POST_DELETION_REJECTED', {
      postId: post.id,
      authorId: post.authorId,
      rejectionReason: trimmedReason,
      status: result.post?.status || 'APPROVED'
    });

    res.json({
      success: true,
      message: 'Post deletion request rejected. Post restored to original status.',
      post: result.post
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Get post deletion requests for admin
app.get('/api/admin/posts/deletion-requests', requireAdmin, async (_req: Request, res: Response): Promise<void> => {
  try {
    const requests = await getPostDeletionRequests();
    res.json({ requests });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Pin / Unpin post
app.patch('/api/community/posts/:id/pin', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  try {
    const { isPinned } = req.body;
    await pinPost(req.params.id, Boolean(isPinned));
    broadcastSseEvent('POST_UPDATED', { id: req.params.id, isPinned });
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/community/posts/:id/vote', requireAuth, requireUnrestricted, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    if (!isCommunityPostId(req.params.id)) {
      res.status(400).json({ error: 'Post id is not valid.' });
      return;
    }
    const vote = readCommunityVote(req.body?.vote);
    if (typeof vote !== 'number') {
      res.status(400).json({ error: vote.error });
      return;
    }
    const post = await getPostById(req.params.id, req.user?.id);
    if (!post || !canViewModeratedContent(post.status, post.authorId, req.user)) {
      res.status(404).json({ error: 'Post not found' });
      return;
    }
    const result = await castCommunityVote(req.params.id, req.user.id, vote);
    if (!result) {
      res.status(404).json({ error: 'Post not found' });
      return;
    }
    broadcastSseEvent('POST_VOTE_UPDATED', { postId: req.params.id, ...result });
    recordActivity('posts');
    res.json({ success: true, ...result });
  } catch {
    res.status(500).json({ error: 'Vote was not saved.' });
  }
});

app.post('/api/community/posts/:id/follow', requireAuth, requireUnrestricted, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    if (!isCommunityPostId(req.params.id)) {
      res.status(400).json({ error: 'Post id is not valid.' });
      return;
    }
    const post = await getPostById(req.params.id, req.user?.id);
    if (!post || !canViewModeratedContent(post.status, post.authorId, req.user)) {
      res.status(404).json({ error: 'Post not found' });
      return;
    }
    const result = await toggleCommunityFollow(req.params.id, req.user.id);
    if (!result) {
      res.status(404).json({ error: 'Post not found' });
      return;
    }
    broadcastSseEvent('POST_FOLLOW_UPDATED', { postId: req.params.id, ...result });
    recordActivity('posts');
    res.json({ success: true, ...result });
  } catch {
    res.status(500).json({ error: 'Follow was not saved.' });
  }
});

// Bookmark / Unbookmark post
app.post('/api/community/posts/:id/bookmark', requireAuth, requireUnrestricted, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    if (!isCommunityPostId(req.params.id)) {
      res.status(400).json({ error: 'Post id is not valid.' });
      return;
    }
    const post = await getPostById(req.params.id, req.user?.id);
    if (!post || !canViewModeratedContent(post.status, post.authorId, req.user)) {
      res.status(404).json({ error: 'Post not found' });
      return;
    }
    const result = await toggleBookmarkPost(req.user.id, req.params.id);
    res.json({ success: true, ...result });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Poll voting
app.post('/api/community/posts/:id/poll-vote', requireAuth, requireUnrestricted, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    if (!isCommunityPostId(req.params.id)) {
      res.status(400).json({ error: 'Post id is not valid.' });
      return;
    }
    const { optionId } = req.body;
    if (!optionId || typeof optionId !== 'string') {
      res.status(400).json({ error: 'optionId is required' });
      return;
    }
    const post = await getPostById(req.params.id, req.user?.id);
    if (!post || !canViewModeratedContent(post.status, post.authorId, req.user)) {
      res.status(404).json({ error: 'Post not found' });
      return;
    }
    const result = await voteCommunityPoll(req.params.id, req.user.id, optionId);
    if (!result) {
      res.status(400).json({ error: 'Could not record poll vote.' });
      return;
    }
    res.json({ success: true, ...result });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/community/posts/:id/upvote', requireAuth, requireUnrestricted, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const post = await getPostById(req.params.id, req.user?.id);
    if (!post || !canViewModeratedContent(post.status, post.authorId, req.user)) {
      res.status(404).json({ error: 'Post not found' });
      return;
    }
    const result = await togglePostLike(req.params.id, req.user.id);
    if (result.liked && post.authorId !== req.user.id) {
      sendReactionNotification({
        postAuthorId: post.authorId,
        actorId: req.user.id,
        actorName: req.user.name,
        postTitle: post.title,
        postId: post.id
      }).catch((err: any) => console.warn('[Property Studio Email] Upvote reaction notification failed:', err));
    }
    res.json({ success: true, ...result });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});


const recentCommentDebounceMap = new Map<string, { comment: any; time: number }>();

app.post('/api/community/posts/:id/reply', requireAuth, requireUnrestricted, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const content = String(req.body?.content || '').trim();
    if (!content) {
      res.status(400).json({ error: 'Comment content cannot be empty' });
      return;
    }
    const parentPost = await getPostById(req.params.id, req.user?.id);
    if (!parentPost) {
      res.status(404).json({ error: 'Post not found' });
      return;
    }
    if (parentPost.communityId) {
      const canParticipate = await canUserPostInCommunity(parentPost.communityId, req.user.id, req.user.role);
      if (!canParticipate) {
        res.status(403).json({ error: 'You must be an approved member to participate in this private community.' });
        return;
      }
    }
    if (!canViewModeratedContent(parentPost.status, parentPost.authorId, req.user)) {
      res.status(404).json({ error: 'Post not found' });
      return;
    }
    const comment = await createComment({
      postId: req.params.id,
      parentId: null,
      authorId: req.user.id,
      authorName: req.user.name,
      authorRole: req.user.role,
      content
    });

    if (parentPost.status === 'APPROVED' || parentPost.status === 'PUBLISHED') {
      if (parentPost.authorId !== req.user.id) {
        if (parentPost.postType === 'QUESTION' || parentPost.topic === 'Q&A' || (parentPost.title && parentPost.title.endsWith('?'))) {
          sendQuestionReplyNotification({
            questionAuthorId: parentPost.authorId,
            actorId: req.user.id,
            actorName: req.user.name,
            postTitle: parentPost.title,
            answerSnippet: content.slice(0, 150),
            postId: parentPost.id,
            commentId: comment.id
          }).catch((err: any) => console.warn('[Property Studio Email] Question reply notification failed:', err));
        } else {
          sendPostCommentNotification({
            postAuthorId: parentPost.authorId,
            actorId: req.user.id,
            actorName: req.user.name,
            postTitle: parentPost.title,
            commentSnippet: content.slice(0, 150),
            postId: parentPost.id,
            commentId: comment.id
          }).catch((err: any) => console.warn('[Property Studio Email] Post comment notification failed:', err));
        }
      }

      sendMentionNotifications({
        content,
        actorId: req.user.id,
        actorName: req.user.name,
        postTitle: parentPost.title,
        postId: parentPost.id,
        sourceId: comment.id
      }).catch((err: any) => console.warn('[Property Studio Email] Reply mention notification failed:', err));

      sendFollowedDiscussionNotifications({
        postId: parentPost.id,
        actorId: req.user.id,
        actorName: req.user.name,
        postTitle: parentPost.title,
        updateSnippet: content.slice(0, 150)
      }).catch((err: any) => console.warn('[Property Studio Email] Followed discussion notification failed:', err));
    }

    res.json({ success: true, comment });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/admin/posts/:id', requireSuperAdmin, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const ok = await deletePost(req.params.id, req.user.id, true);
    if (!ok) {
      res.status(404).json({ error: 'Post not found' });
      return;
    }
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Toggle Post Like
app.post('/api/community/posts/:id/like', requireAuth, requireUnrestricted, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const post = await getPostById(req.params.id, req.user?.id);
    if (!post || !canViewModeratedContent(post.status, post.authorId, req.user)) {
      res.status(404).json({ error: 'Post not found' });
      return;
    }
    const result = await togglePostLike(req.params.id, req.user.id);
    if (post.status === 'APPROVED' || post.status === 'PUBLISHED') {
      broadcastSseEvent('LIKE_CHANGED', { postId: req.params.id, upvotes: result.upvotes });
    }
    if (result.liked && post.authorId !== req.user.id) {
      sendReactionNotification({
        postAuthorId: post.authorId,
        actorId: req.user.id,
        actorName: req.user.name,
        postTitle: post.title,
        postId: post.id
      }).catch((err: any) => console.warn('[Property Studio Email] Like reaction notification failed:', err));
    }
    res.json({ success: true, ...result });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ==============================================================================
// COMMENTS & NESTED REPLIES
// ==============================================================================

// Fetch comments for a post (hierarchical Reddit-style tree, sorting & pagination)
app.get('/api/community/posts/:id/comments', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const post = await getPostById(req.params.id, req.user?.id);
    if (!post) {
      res.status(404).json({ error: 'Post not found' });
      return;
    }
    if (post.communityId) {
      const allowed = await canUserViewCommunityPosts(post.communityId, req.user?.id, req.user?.role);
      if (!allowed) {
        res.status(403).json({ error: 'This is a private community. Membership is required to view discussions.' });
        return;
      }
    }
    if (!canViewModeratedContent(post.status, post.authorId, req.user)) {
      res.status(404).json({ error: 'Post not found' });
      return;
    }
    const sort = (req.query.sort as 'best' | 'newest' | 'oldest') || 'best';
    const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
    const limit = Math.max(0, parseInt(String(req.query.limit || '50'), 10) || 50);

    const result = await getCommentsForPost(req.params.id, req.user?.id, sort, page, limit);
    res.json({
      comments: result.comments || result,
      totalRoots: result.totalRoots ?? (Array.isArray(result) ? result.length : 0),
      totalComments: result.totalComments ?? (Array.isArray(result) ? result.length : 0),
      page: result.page ?? page,
      limit: result.limit ?? limit,
      hasMore: Boolean(result.hasMore)
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});


// Support Ticket Enquiry API (Mandatory Name, Contact Mobile, and Message)
const handleSupportTicketSubmission = async (req: Request, res: Response): Promise<void> => {
  try {
    const { name, email, phone, topic, message, ticketId } = req.body || {};
    const cleanPhone = String(phone || '').replace(/[\s\-()]/g, '');
    if (!name || !String(name).trim() || !message || !String(message).trim() || !cleanPhone) {
      res.status(400).json({ error: 'Name, contact mobile number, and enquiry message are required.' });
      return;
    }
    const cleanTicketId = ticketId || `PS-SUP-${Date.now().toString().slice(-6)}`;
    await sendSupportTicketNotification({
      ticketId: cleanTicketId,
      name: String(name).trim(),
      email: String(email || '').trim(),
      phone: String(cleanPhone).trim(),
      topic: String(topic || 'General Enquiry').trim(),
      message: String(message).trim()
    });
    if (email && String(email).trim()) {
      sendSupportTicketUserConfirmation({
        ticketId: cleanTicketId,
        name: String(name).trim(),
        email: String(email).trim(),
        topic: String(topic || 'General Enquiry').trim(),
        message: String(message).trim(),
        isConfirmation: true
      }).catch((err: any) => console.warn('[Property Studio Email] Ticket confirmation email failed:', err));
    }
    res.json({ success: true, ticketId: cleanTicketId });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to submit enquiry' });
  }
};

app.post('/api/support/ticket', handleSupportTicketSubmission);
app.post('/api/support/tickets', handleSupportTicketSubmission);

// Add comment or nested reply to a post
app.post('/api/community/posts/:id/comments', requireAuth, requireUnrestricted, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const { content, parentId, isAmaAnswer } = req.body;
    if (!content || !content.trim()) {
      res.status(400).json({ error: 'Comment content cannot be empty' });
      return;
    }
    if (content.trim().length > 2000) {
      res.status(400).json({ error: 'Comment content exceeds maximum limit of 2000 characters' });
      return;
    }
    const parentPost = await getPostById(req.params.id, req.user?.id);
    if (!parentPost) {
      res.status(404).json({ error: 'Post not found' });
      return;
    }
    if (parentPost.communityId) {
      const canParticipate = await canUserPostInCommunity(parentPost.communityId, req.user.id, req.user.role);
      if (!canParticipate) {
        res.status(403).json({ error: 'You must be an approved member to participate in this private community.' });
        return;
      }
    }
    if (!canViewModeratedContent(parentPost.status, parentPost.authorId, req.user)) {
      res.status(404).json({ error: 'Post not found' });
      return;
    }

    let parentComment: any = null;
    if (parentId) {
      parentComment = await getCommentById(parentId);
      if (!parentComment) {
        res.status(404).json({ error: 'Parent comment not found' });
        return;
      }
      if (parentComment.post_id !== req.params.id) {
        res.status(400).json({ error: 'Parent comment does not belong to this discussion' });
        return;
      }
    }

    const comment = await createComment({
      postId: req.params.id,
      parentId: parentId || null,
      authorId: req.user.id,
      authorName: req.user.name,
      authorRole: req.user.role,
      authorAvatar: req.user.avatar || null,
      content: content.trim(),
      isAmaAnswer: Boolean(isAmaAnswer)
    });


    if (parentPost.status === 'APPROVED' || parentPost.status === 'PUBLISHED') {
      const allowedUserIds = await getPrivateCommunityAllowedViewers(parentPost.communityId, parentPost.authorId);
      broadcastSseEvent('COMMENT_CREATED', {
        comment,
        postId: req.params.id,
        parentId: parentId || null
      }, undefined, allowedUserIds);

      // Email notifications
      if (parentId && parentComment) {
        if (parentComment.author_id !== req.user.id) {
          sendCommentReplyNotification({
            parentAuthorId: parentComment.author_id,
            actorId: req.user.id,
            actorName: req.user.name,
            postTitle: parentPost.title,
            parentSnippet: parentComment.content ? parentComment.content.slice(0, 120) : undefined,
            replySnippet: content.slice(0, 150),
            postId: parentPost.id,
            replyId: comment.id
          }).catch((err: any) => console.warn('[Property Studio Email] Comment reply notification failed:', err));
        }
      } else if (!parentId && parentPost.authorId !== req.user.id) {
        if (parentPost.postType === 'QUESTION' || parentPost.topic === 'Q&A' || (parentPost.title && parentPost.title.endsWith('?'))) {
          sendQuestionReplyNotification({
            questionAuthorId: parentPost.authorId,
            actorId: req.user.id,
            actorName: req.user.name,
            postTitle: parentPost.title,
            answerSnippet: content.slice(0, 150),
            postId: parentPost.id,
            commentId: comment.id
          }).catch((err: any) => console.warn('[Property Studio Email] Question reply notification failed:', err));
        } else {
          sendPostCommentNotification({
            postAuthorId: parentPost.authorId,
            actorId: req.user.id,
            actorName: req.user.name,
            postTitle: parentPost.title,
            commentSnippet: content.slice(0, 150),
            postId: parentPost.id,
            commentId: comment.id
          }).catch((err: any) => console.warn('[Property Studio Email] Post comment notification failed:', err));
        }
      }

      sendMentionNotifications({
        content,
        actorId: req.user.id,
        actorName: req.user.name,
        postTitle: parentPost.title,
        postId: parentPost.id,
        sourceId: comment.id
      }).catch((err: any) => console.warn('[Property Studio Email] Comment mention notification failed:', err));

      sendFollowedDiscussionNotifications({
        postId: parentPost.id,
        actorId: req.user.id,
        actorName: req.user.name,
        postTitle: parentPost.title,
        updateSnippet: content.slice(0, 150)
      }).catch((err: any) => console.warn('[Property Studio Email] Followed discussion notification failed:', err));
    }
    res.json({ success: true, comment });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// Edit own comment
app.patch('/api/community/comments/:id', requireAuth, requireUnrestricted, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const { content } = req.body;
    if (!content || !content.trim()) {
      res.status(400).json({ error: 'Comment content cannot be empty' });
      return;
    }
    if (content.trim().length > 2000) {
      res.status(400).json({ error: 'Comment content exceeds maximum limit of 2000 characters' });
      return;
    }
    const updated = await updateComment(req.params.id, req.user.id, content.trim());
    const post = await getPostById(updated.postId);
    const allowedUserIds = await getPrivateCommunityAllowedViewers(post?.communityId, post?.authorId);
    broadcastSseEvent('COMMENT_UPDATED', {
      commentId: req.params.id,
      postId: updated.postId,
      content: updated.content,
      updatedAt: updated.updatedAt
    }, undefined, allowedUserIds);
    res.json({ success: true, comment: updated });
  } catch (err: any) {
    const status = err.message.includes('not found') ? 404 : err.message.includes('Unauthorized') ? 403 : 400;
    res.status(status).json({ error: err.message });
  }
});

// Delete comment
app.delete('/api/community/comments/:id', requireAuth, requireUnrestricted, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const isElevated = req.user.role === 'DEVELOPER' || req.user.role === 'SUPER_ADMIN';
    const c = await getCommentById(req.params.id);
    if (!c) {
      res.status(404).json({ error: 'Comment not found' });
      return;
    }
    const ok = await deleteComment(req.params.id, req.user.id, isElevated);
    if (!ok) {
      res.status(403).json({ error: 'Unauthorized to delete this comment' });
      return;
    }
    const post = await getPostById(c.post_id);
    const allowedUserIds = await getPrivateCommunityAllowedViewers(post?.communityId, post?.authorId);
    broadcastSseEvent('COMMENT_DELETED', { id: req.params.id, postId: c.post_id, isPlaceholder: true }, undefined, allowedUserIds);
    res.json({ success: true, message: 'Comment removed' });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Toggle Comment Like
app.post('/api/community/comments/:id/like', requireAuth, requireUnrestricted, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const result = await toggleCommentLike(req.params.id, req.user.id);
    const c = await getCommentById(req.params.id);
    const post = c ? await getPostById(c.post_id) : null;
    const allowedUserIds = await getPrivateCommunityAllowedViewers(post?.communityId, post?.authorId);
    broadcastSseEvent('COMMENT_LIKED', { commentId: req.params.id, likesCount: result.likesCount }, undefined, allowedUserIds);
    res.json({ success: true, ...result });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ==============================================================================
// MODERATION REPORTS
// ==============================================================================

app.post('/api/community/reports', requireAuth, requireUnrestricted, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const { targetType, targetId, reason } = req.body;
    if (!targetType || !targetId || !reason) {
      res.status(400).json({ error: 'Target type, target ID, and reason are required' });
      return;
    }

    const report = await createModerationReport({
      reporterId: req.user.id,
      reporterName: req.user.name,
      targetType,
      targetId,
      reason
    });

    res.json({ success: true, report });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

app.get('/api/admin/reports', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  try {
    const status = req.query.status as string | undefined;
    const reports = await getAllModerationReports(status);
    res.json({ reports });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.patch('/api/admin/reports/:id', requireAdmin, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const { status, resolutionNotes } = req.body;
    if (!status) {
      res.status(400).json({ error: 'Status is required' });
      return;
    }
    await resolveModerationReport(req.params.id, req.user.name, status, resolutionNotes);
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ==============================================================================
// USER NOTIFICATIONS
// ==============================================================================

app.get('/api/notifications', requireAuth, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const notifications = await getUserNotifications(req.user.id);
    const unreadCount = await getUnreadNotificationCount(req.user.id);
    res.json({ notifications, unreadCount });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/notifications/unread-count', requireAuth, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const count = await getUnreadNotificationCount(req.user.id);
    res.json({ unreadCount: count });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.patch('/api/notifications/:id/read', requireAuth, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    await markNotificationRead(req.params.id, req.user.id);
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/notifications/mark-all-read', requireAuth, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    await markAllNotificationsRead(req.user.id);
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ==============================================================================
// COMMUNITIES MANAGEMENT
// ==============================================================================

app.get('/api/communities', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    if (!req.user) {
      res.setHeader('Cache-Control', 'public, max-age=15, s-maxage=60, stale-while-revalidate=300');
    }
    const category = req.query.category as string | undefined;
    const location = req.query.location as string | undefined;
    const search = req.query.search as string | undefined;
    const visibility = req.query.visibility as string | undefined;

    const approved = await getAllCommunities('APPROVED', req.user?.id);
    let list = approved;
    if (req.user) {
      const all = await getAllCommunities(undefined, req.user.id);
      const own = all.filter(c => c.created_by_id === req.user!.id && c.status !== 'APPROVED');
      const seen = new Set(approved.map(c => c.id));
      list = [...own.filter(c => !seen.has(c.id)), ...approved];
    }

    if (category && category !== 'ALL') {
      list = list.filter(c => c.category?.toLowerCase() === category.toLowerCase());
    }
    if (location && location !== 'ALL') {
      list = list.filter(c => c.location?.toLowerCase().includes(location.toLowerCase()));
    }
    if (visibility && visibility !== 'ALL') {
      list = list.filter(c => (c.visibility || 'PUBLIC') === visibility.toUpperCase());
    }
    if (search && search.trim()) {
      const q = search.trim().toLowerCase();
      list = list.filter(c => c.name?.toLowerCase().includes(q) || c.description?.toLowerCase().includes(q) || c.location?.toLowerCase().includes(q));
    }

    res.json({ communities: list });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/communities/:id', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const community = await getCommunityById(req.params.id, req.user?.id);
    if (!community) {
      res.status(404).json({ error: 'Community not found' });
      return;
    }
    res.json({ community });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/admin/communities/all', requireAdmin, async (_req: Request, res: Response): Promise<void> => {
  try {
    const communities = await getAllCommunities();
    res.json({ communities });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/communities', requireAuth, requireUnrestricted, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const { name, description, category, location, coverImage, bannerImage, banner_image, icon, visibility, rules } = req.body;
    if (!name || !description || !category) {
      res.status(400).json({ error: 'Name, description, and category are required' });
      return;
    }

    const initialStatus = (req.user.role === 'SUPER_ADMIN' || req.user.role === 'DEVELOPER')
      ? 'APPROVED'
      : 'PENDING_APPROVAL';

    const newCommunity = await createCommunity({
      name,
      description,
      category,
      location,
      icon,
      bannerImage: bannerImage || coverImage || banner_image || '',
      visibility: visibility === 'PRIVATE' ? 'PRIVATE' : 'PUBLIC',
      rules,
      status: initialStatus,
      createdById: req.user.id,
      createdByName: req.user.name
    });

    if (newCommunity.status === 'PENDING_APPROVAL') {
      notifySuperAdminsOnSubmission({
        type: 'COMMUNITY_REQUEST',
        title: newCommunity.name,
        submitterId: req.user.id,
        submitterName: req.user.name,
        submitterRole: req.user.role,
        communityName: newCommunity.name,
        itemId: newCommunity.id
      }).catch(err => console.warn('[Property Studio] notifySuperAdminsOnSubmission community error:', err));
    }

    res.json({ success: true, community: newCommunity });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

app.patch('/api/communities/:id', requireAuth, requireUnrestricted, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    if (req.user.role === 'PROPERTY_SEEKER') {
      res.status(403).json({ error: 'Property Seekers cannot change community settings.' });
      return;
    }

    const community = await getCommunityById(req.params.id, req.user.id);
    if (!community) {
      res.status(404).json({ error: 'Community not found' });
      return;
    }

    const isCreator = community.created_by_id === req.user.id;
    const isElevated = req.user.role === 'SUPER_ADMIN';
    const isModerator = community.membership_role === 'MODERATOR' && community.membership_status === 'ACTIVE';

    if (!isCreator && !isElevated && !isModerator) {
      res.status(403).json({ error: 'Only community creators, moderators, and administrators can manage community settings.' });
      return;
    }

    const { name, description, category, location, coverImage, bannerImage, banner_image, icon, visibility, rules } = req.body;
    const updated = await updateCommunity(req.params.id, {
      name,
      description,
      category,
      location,
      icon,
      bannerImage: bannerImage || coverImage || banner_image,
      visibility,
      rules
    });

    res.json({ success: true, community: updated });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/communities/:id/join', requireAuth, requireUnrestricted, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const result = await joinCommunity(req.params.id, req.user.id);
    broadcastSseEvent('COMMUNITY_MEMBERSHIP_UPDATED', { communityId: req.params.id });
    recordActivity('communities');
    res.json({ success: true, ...result });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/communities/:id/leave', requireAuth, requireUnrestricted, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    await leaveCommunity(req.params.id, req.user.id);
    res.json({ success: true, message: 'Left community successfully' });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

app.get('/api/communities/:id/members', requireAuth, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const community = await getCommunityById(req.params.id, req.user.id);
    if (!community) {
      res.status(404).json({ error: 'Community not found' });
      return;
    }
    const isCreator = community.created_by_id === req.user.id;
    const isElevated = req.user.role === 'SUPER_ADMIN';
    const isModerator = community.membership_role === 'MODERATOR' && community.membership_status === 'ACTIVE';
    const isMember = community.membership_status === 'ACTIVE';

    if (community.visibility === 'PRIVATE' && !isMember && !isCreator && !isElevated) {
      res.status(403).json({ error: 'This is a private community. Membership is required to view members.' });
      return;
    }

    const statusFilter = (isCreator || isModerator || isElevated) ? undefined : 'ACTIVE';
    const members = await listCommunityMembers(req.params.id, statusFilter);
    const formatted = members.map((m: any) => ({
      id: m.id,
      communityId: m.community_id || m.communityId,
      userId: m.user_id || m.userId,
      role: m.role,
      status: m.status,
      userName: m.user_name || m.userName,
      userEmail: m.user_email || m.userEmail,
      userAvatar: m.user_avatar || m.userAvatar,
      userProfession: m.user_profession || m.userProfession,
      userRole: m.user_role || m.userRole,
      createdAt: m.created_at || m.createdAt,
      updatedAt: m.updated_at || m.updatedAt
    }));
    res.json({ members: formatted });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.patch('/api/communities/:id/members/:userId/status', requireAuth, requireUnrestricted, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const community = await getCommunityById(req.params.id, req.user.id);
    if (!community) {
      res.status(404).json({ error: 'Community not found' });
      return;
    }
    const isCreator = community.created_by_id === req.user.id;
    const isElevated = req.user.role === 'SUPER_ADMIN';
    const isModerator = community.membership_role === 'MODERATOR' && community.membership_status === 'ACTIVE';

    if (!isCreator && !isElevated && !isModerator) {
      res.status(403).json({ error: 'Only community creators and moderators can manage member requests.' });
      return;
    }

    const { status } = req.body;
    if (status !== 'ACTIVE' && status !== 'REJECTED') {
      res.status(400).json({ error: 'Status must be ACTIVE or REJECTED' });
      return;
    }

    const updated = await updateCommunityMemberStatus(req.params.id, req.params.userId, status);
    res.json({ success: true, member: updated });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.patch('/api/communities/:id/members/:userId/role', requireAuth, requireUnrestricted, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const community = await getCommunityById(req.params.id, req.user.id);
    if (!community) {
      res.status(404).json({ error: 'Community not found' });
      return;
    }
    const isCreator = community.created_by_id === req.user.id;
    const isElevated = req.user.role === 'SUPER_ADMIN';

    if (!isCreator && !isElevated) {
      res.status(403).json({ error: 'Only the community creator and administrators can assign roles.' });
      return;
    }

    const { role } = req.body;
    if (role !== 'MODERATOR' && role !== 'MEMBER') {
      res.status(400).json({ error: 'Role must be MODERATOR or MEMBER' });
      return;
    }

    const updated = await updateCommunityMemberRole(req.params.id, req.params.userId, role);
    res.json({ success: true, member: updated });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/communities/:id/members/:userId', requireAuth, requireUnrestricted, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const community = await getCommunityById(req.params.id, req.user.id);
    if (!community) {
      res.status(404).json({ error: 'Community not found' });
      return;
    }
    if (community.created_by_id === req.params.userId) {
      res.status(400).json({ error: 'Cannot remove the community creator.' });
      return;
    }
    const isCreator = community.created_by_id === req.user.id;
    const isElevated = req.user.role === 'SUPER_ADMIN';

    if (!isCreator && !isElevated) {
      res.status(403).json({ error: 'Only community creators and administrators can remove members.' });
      return;
    }

    await removeCommunityMember(req.params.id, req.params.userId);
    res.json({ success: true, message: 'Member removed from community' });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/me/communities', requireAuth, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const communities = await getUserJoinedCommunities(req.user.id);
    res.json({ communities });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Discussion Reposts
app.post('/api/community/posts/:id/repost', requireAuth, requireUnrestricted, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const post = await getPostById(req.params.id, req.user.id);
    if (!post) {
      res.status(404).json({ error: 'Post not found' });
      return;
    }
    if (post.communityId) {
      const canView = await canUserViewCommunityPosts(post.communityId, req.user.id, req.user.role);
      if (!canView) {
        res.status(403).json({ error: 'Cannot repost from private community without membership' });
        return;
      }
    }
    const note = typeof req.body?.note === 'string' ? req.body.note.trim() : undefined;
    const result = await toggleDiscussionRepost(req.params.id, req.user.id, req.user.name, note);
    broadcastSseEvent('POST_REPOSTED', { postId: req.params.id, ...result });
    recordActivity('posts');
    res.json({ success: true, ...result });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/me/discussion-reposts', requireAuth, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const reposts = await getUserDiscussionReposts(req.user.id);
    res.json({ reposts });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.patch('/api/admin/communities/:id/status', requireSuperAdmin, async (req: Request, res: Response): Promise<void> => {
  try {
    const { status, reason, rejection_reason: rejectionReason } = req.body;
    const recordedReason = reason || rejectionReason;
    if (!status || (status !== 'APPROVED' && status !== 'REJECTED')) {
      res.status(400).json({ error: 'Status must be APPROVED or REJECTED' });
      return;
    }

    const updated = await updateCommunityStatus(req.params.id, status, recordedReason);
    if (!updated) {
      res.status(404).json({ error: 'Community not found' });
      return;
    }

    res.json({ success: true, community: updated });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/admin/communities/:id', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  try {
    await deleteCommunity(req.params.id);
    res.json({ success: true, message: 'Community removed' });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ==============================================================================
// MEDIA, LEADS & CONFERENCE (GOOGLE DRIVE OBJECT STORAGE INTEGRATION)
// ==============================================================================

// Media Storage Configuration (Sanitized public disclosure; privileged details for Super Admin only)
app.get('/api/media/storage/config', (req: Request, res: Response): void => {
  const fullConfig = getMediaStorageConfig();
  const isSuperAdmin = (req as AuthenticatedRequest).user?.role === 'SUPER_ADMIN';

  if (!isSuperAdmin) {
    res.json({
      configured: fullConfig.configured,
      provider: fullConfig.provider,
      maxVideoSizeBytes: fullConfig.maxVideoSizeBytes,
      maxAudioSizeBytes: fullConfig.maxAudioSizeBytes,
      maxImageSizeBytes: fullConfig.maxImageSizeBytes
    });
    return;
  }

  res.json(fullConfig);
});

// Middleware to authorize upload intent creation:
// Authenticated members are permitted for video testimonials; Super Admin required for all other media
const authorizeUploadIntent = (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
  const purpose = String(req.body?.purpose || req.body?.mediaCategory || '').toUpperCase();
  if (purpose === 'TESTIMONIAL') {
    return requireAuth(req, res, next);
  }
  return requireSuperAdminOnly(req, res, next);
};

// Create Upload Intent (Authoritative Session Initiation)
app.post('/api/media/upload-intent', authorizeUploadIntent, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const { filename, fileName, contentType, mimeType, fileSizeBytes, fileSize, mediaCategory, purpose, title, clientChecksum } = req.body;
    const resolvedName = filename || fileName;
    const resolvedType = contentType || mimeType;
    const resolvedSize = Number(fileSizeBytes || fileSize);
    const rawCategory = String(mediaCategory || (purpose === 'TESTIMONIAL' ? 'VIDEO' : 'VIDEO')).toUpperCase();
    const resolvedCategory = (rawCategory === 'AUDIO' || rawCategory === 'IMAGE') ? (rawCategory as 'AUDIO' | 'IMAGE') : 'VIDEO';
    const clientOrigin = (req.headers.origin as string) || (req.headers.referer as string) || undefined;

    if (!resolvedName || !resolvedType || !resolvedSize) {
      res.status(400).json({ error: 'filename, contentType, and fileSizeBytes are required.' });
      return;
    }

    const intent = await createUploadIntent({
      filename: resolvedName,
      contentType: resolvedType,
      fileSizeBytes: resolvedSize,
      mediaCategory: resolvedCategory,
      podcastOrVideoTitle: title,
      userId: req.user.id,
      origin: clientOrigin
    });

    if (!intent.allowed) {
      res.status(400).json({ error: intent.error || 'Upload not permitted' });
      return;
    }

    if (intent.uploadId && intent.storageKey) {
      const expiresAt = new Date(Date.now() + (intent.expiresInSeconds || 3600) * 1000).toISOString();
      await createUploadIntentRecord({
        id: intent.uploadId,
        user_id: req.user.id,
        storage_key: intent.storageKey,
        storage_provider: intent.isMockProvider ? 'LOCAL_SIMULATED' : 'GOOGLE_DRIVE',
        expected_mime_type: resolvedType,
        expected_file_size: resolvedSize,
        media_category: resolvedCategory,
        status: 'PENDING',
        expires_at: expiresAt,
        session_uri_enc: intent.sessionUriEnc || null,
        client_checksum: typeof clientChecksum === 'string' ? clientChecksum.trim() : null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString()
      });
    }

    // Return upload session parameters to browser (never expose session_uri_enc)
    res.json({
      allowed: intent.allowed,
      uploadId: intent.uploadId,
      uploadUrl: intent.uploadUrl,
      storageKey: intent.storageKey,
      publicUrl: intent.publicUrl,
      expiresInSeconds: intent.expiresInSeconds,
      isMockProvider: intent.isMockProvider
    });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// Google Drive Streaming Upload Handler (Legacy fallback / server-proxied stream)
const handleGoogleDriveUploadStream = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  let createdDriveFileId: string | null = null;
  const uploadId = String(req.query.uploadId || '').trim();
  if (!uploadId) {
    res.status(400).json({ error: 'uploadId query parameter is required.' });
    return;
  }

  const isSuperAdmin = req.user?.role === 'SUPER_ADMIN';
  const claimResult = await claimUploadIntent(uploadId, req.user!.id, isSuperAdmin);
  if (!claimResult.success) {
    res.status(claimResult.status).json({
      error: claimResult.error,
      code: claimResult.status === 409 ? 'INTENT_STATE_CONFLICT' : undefined
    });
    return;
  }

  const intent = claimResult.intent!;

  try {
    const driveConfig = getGoogleDriveConfig();

    if (driveConfig.configured) {
      const pendingFolderId = await resolveDestinationFolderId(
        intent.media_category as any,
        'PENDING'
      );

      const filename = intent.storage_key.split('/').pop() || `${intent.id}.mp4`;
      const uploadUri = await initiateResumableDriveUpload({
        filename,
        contentType: intent.expected_mime_type,
        fileSizeBytes: intent.expected_file_size,
        folderId: pendingFolderId
      });

      const uploadResult = await uploadStreamToDrive({
        uploadUri,
        stream: req,
        contentType: intent.expected_mime_type,
        fileSizeBytes: intent.expected_file_size
      });

      createdDriveFileId = uploadResult.id;
      intent.storage_key = uploadResult.id;
      intent.storage_provider = 'GOOGLE_DRIVE';
      await updateUploadIntentStorageKey(uploadId, uploadResult.id, 'GOOGLE_DRIVE');

      res.status(200).json({
        success: true,
        uploadId,
        driveFileId: uploadResult.id,
        size: uploadResult.size
      });
      return;
    }

    if (process.env.NODE_ENV === 'production') {
      await failUploadIntent(uploadId, 'GOOGLE_DRIVE_NOT_CONFIGURED');
      res.status(503).json({ error: 'Google Drive cloud storage is not configured in production.' });
      return;
    }

    for await (const _chunk of req) {}
    res.status(200).json({
      success: true,
      uploadId,
      driveFileId: intent.storage_key,
      size: intent.expected_file_size,
      simulated: true
    });
  } catch (err: any) {
    if (createdDriveFileId) {
      deleteDriveFile(createdDriveFileId).catch((cleanupErr) => {
        console.warn(`[GoogleDriveStorage] Notice: Failed to cleanup partial file ${createdDriveFileId}:`, cleanupErr?.message);
      });
    }
    await failUploadIntent(uploadId, err?.message || 'DRIVE_STREAM_FAILED');
    console.error('[GoogleDriveStorage] Upload stream error:', err);
    if (!res.headersSent) {
      res.status(500).json({ error: err.message || 'Google Drive upload streaming error' });
    }
  }
};

app.post('/api/media/drive-upload', requireSuperAdminOnly, handleGoogleDriveUploadStream);
app.put('/api/media/drive-upload', requireSuperAdminOnly, handleGoogleDriveUploadStream);

// Resume / Query Active Upload Session Endpoint (Ownership protected)
app.get('/api/media/upload-session/:uploadId', requireAuth, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const uploadId = req.params.uploadId;
    if (!uploadId) {
      res.status(400).json({ error: 'uploadId parameter is required.' });
      return;
    }

    const intent = await getUploadIntentById(uploadId);
    if (!intent) {
      res.status(404).json({ error: 'Upload intent not found.' });
      return;
    }

    const isSuperAdmin = req.user?.role === 'SUPER_ADMIN';
    if (intent.user_id !== req.user.id && !isSuperAdmin) {
      res.status(403).json({ error: 'Access denied: You do not own this upload session.' });
      return;
    }

    if (intent.status === 'COMPLETED') {
      res.json({
        status: 'COMPLETED',
        completed: true,
        bytesUploaded: intent.expected_file_size,
        storageKey: intent.storage_key
      });
      return;
    }

    if (intent.status === 'FAILED') {
      res.status(409).json({
        status: 'FAILED',
        completed: false,
        error: intent.failure_reason || 'This upload session has failed.'
      });
      return;
    }

    const expiresAtMs = new Date(intent.expires_at).getTime();
    if (Date.now() > expiresAtMs || intent.status === 'EXPIRED') {
      res.status(400).json({ error: 'Upload session has expired. Please create a new upload intent.' });
      return;
    }

    // Google Drive direct resumable session
    if (intent.session_uri_enc) {
      try {
        const sessionUri = decryptSessionUri(intent.session_uri_enc);
        const offset = await queryDriveUploadOffset(sessionUri, intent.expected_file_size);
        res.json({
          status: intent.status,
          uploadUrl: sessionUri,
          bytesUploaded: offset.bytesUploaded,
          completed: offset.completed,
          expectedSizeBytes: intent.expected_file_size
        });
        return;
      } catch (decryptErr: any) {
        console.error('[UploadSession] Failed to decrypt session URI:', decryptErr.message);
      }
    }

    // Simulated mock provider
    res.json({
      status: intent.status,
      uploadUrl: `/api/media/upload-direct/${intent.id}`,
      bytesUploaded: 0,
      completed: false,
      expectedSizeBytes: intent.expected_file_size,
      isMockProvider: true
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to query upload session.' });
  }
});

// Abort & Clean Up Upload Session Endpoint (Ownership protected)
app.post('/api/media/upload-abort/:uploadId', requireAuth, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const uploadId = req.params.uploadId;
    if (!uploadId) {
      res.status(400).json({ error: 'uploadId parameter is required.' });
      return;
    }

    const intent = await getUploadIntentById(uploadId);
    if (!intent) {
      res.status(404).json({ error: 'Upload intent not found.' });
      return;
    }

    const isSuperAdmin = req.user?.role === 'SUPER_ADMIN';
    if (intent.user_id !== req.user.id && !isSuperAdmin) {
      res.status(403).json({ error: 'Access denied: You do not own this upload session.' });
      return;
    }

    if (intent.status === 'COMPLETED') {
      res.status(409).json({ error: 'Cannot abort: Upload is already completed.' });
      return;
    }

    // Clean up Google Drive file if created
    let abortReason = 'USER_ABORTED';
    if (intent.storage_key && intent.storage_provider === 'GOOGLE_DRIVE') {
      const deleted = await deleteDriveFile(intent.storage_key);
      if (!deleted) {
        abortReason = 'USER_ABORTED (CLEANUP_FAILED)';
      }
    }

    await failUploadIntent(uploadId, abortReason);
    res.json({ success: true, message: 'Upload session aborted and cleaned up successfully.' });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to abort upload session.' });
  }
});

// Confirm Upload Completion (Authenticates owner, verifies exact size, MD5 & magic bytes in Google Drive before persisting)
app.post('/api/media/upload-complete', requireAuth, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const {
      uploadId,
      fileId,
      title,
      summary,
      thumbnail,
      type,
      category,
      duration,
      tags,
      episode_title,
      episode_number,
      host,
      guest,
      guest_title,
      published_date,
      status,
      purpose,
      clientName,
      clientRole,
      location,
      clientChecksum
    } = req.body;

    if (!uploadId) {
      res.status(400).json({ error: 'uploadId is required.' });
      return;
    }
    if (!title || typeof title !== 'string' || !title.trim()) {
      res.status(400).json({ error: 'Title is required for media item.' });
      return;
    }

    // 1. Authoritative lookup of upload intent
    const intent = await getUploadIntentById(uploadId);
    if (!intent) {
      res.status(404).json({ error: 'Upload intent not found.' });
      return;
    }

    const isSuperAdmin = req.user?.role === 'SUPER_ADMIN';

    // 2. Ownership verification: intent creator or Super Admin
    if (intent.user_id !== req.user.id && !isSuperAdmin) {
      res.status(403).json({ error: 'Unauthorized: You do not own this upload intent.' });
      return;
    }

    // Super Admin privilege check for Broadcasts and Programs
    const resolvedPurpose = String(purpose || (type === 'FEATURED_TESTIMONIAL_VIDEO' ? 'TESTIMONIAL' : 'BROADCAST')).toUpperCase();
    if (resolvedPurpose !== 'TESTIMONIAL' && !isSuperAdmin) {
      res.status(403).json({ error: 'Unauthorized: Only Super Admin can publish broadcasts or academy videos.' });
      return;
    }

    // 3. Duplicate completion protection
    if (intent.status === 'COMPLETED' && intent.verified_checksum) {
      res.status(409).json({ error: 'This upload has already been verified and completed.' });
      return;
    }

    // 4. Expiration check
    if (intent.status === 'EXPIRED' || new Date(intent.expires_at).getTime() < Date.now()) {
      await updateUploadIntentStatus(uploadId, 'EXPIRED');
      res.status(400).json({ error: 'Upload intent has expired. Please initiate a new upload session.' });
      return;
    }

    // 5. Authoritative storage verification: exact size, MD5 checksum, container magic bytes
    const actualStorageKey = String(fileId || intent.storage_key).trim();
    const verification = await verifyObjectInStorage(
      actualStorageKey,
      intent.expected_mime_type,
      intent.expected_file_size,
      {
        expectedMd5: intent.client_checksum || clientChecksum,
        mediaCategory: intent.media_category as any
      }
    );

    if (!verification.verified) {
      // Clean up orphaned storage entity upon verification failure
      const deleted = await deleteDriveFile(actualStorageKey);
      const failReason = deleted
        ? (verification.error || 'STORAGE_VERIFICATION_FAILED')
        : `${verification.error || 'STORAGE_VERIFICATION_FAILED'} (CLEANUP_FAILED)`;
      await failUploadIntent(uploadId, failReason);
      res.status(400).json({ error: verification.error || 'Failed to verify object in Google Drive.' });
      return;
    }

    // If fileId differs from original storageKey, update the intent record
    if (actualStorageKey !== intent.storage_key) {
      await updateUploadIntentStorageKey(uploadId, actualStorageKey, intent.storage_provider || 'GOOGLE_DRIVE');
      intent.storage_key = actualStorageKey;
    }

    // 6. Move file to published folder if Google Drive is configured
    const driveConfig = getGoogleDriveConfig();
    const shouldPublishNow = isSuperAdmin && status !== 'DRAFT';
    if (driveConfig.configured && shouldPublishNow) {
      try {
        const publishedFolderId = await resolveDestinationFolderId(
          intent.media_category as any,
          'PUBLISHED'
        );
        await moveDriveFile(actualStorageKey, publishedFolderId);
      } catch (err: any) {
        console.warn('[GoogleDrive] Notice: could not move file to published folder:', err.message);
      }
    }

    const actualSize = verification.actualSizeBytes || intent.expected_file_size;
    const actualMime = verification.actualMimeType || intent.expected_mime_type;
    const nowIso = new Date().toISOString();
    const mediaId = "media_" + Date.now() + "_" + crypto.randomBytes(3).toString('hex');
    const streamUrl = `/api/media/${mediaId}/stream`;

    // 7. Persist to media_items based on purpose
    if (resolvedPurpose === 'TESTIMONIAL') {
      const testimonialStatus = isSuperAdmin ? 'PUBLISHED' : 'PENDING_APPROVAL';
      const resolvedClientName = String(clientName || req.user?.name || 'Community Member').trim();
      const resolvedClientRole = String(clientRole || req.user?.role || 'Buyer').trim();
      const resolvedLocation = String(location || 'Hyderabad').trim();

      await createMedia({
        id: mediaId,
        title: title.trim(),
        summary: (summary || '').trim(),
        video_url: streamUrl,
        media_url: streamUrl,
        thumbnail: thumbnail?.trim() || 'https://images.unsplash.com/photo-1545324418-cc1a3fa10c00?auto=format&fit=crop&w=800&q=80',
        type: 'FEATURED_TESTIMONIAL_VIDEO',
        category: resolvedClientRole,
        duration: duration?.trim() || '3:45',
        tags: JSON.stringify({
          clientName: resolvedClientName,
          clientRole: resolvedClientRole,
          location: resolvedLocation,
          storageKey: actualStorageKey,
          fileSizeBytes: actualSize
        }),
        author_id: req.user.id,
        author_name: resolvedClientName,
        status: testimonialStatus,
        published_date: testimonialStatus === 'PUBLISHED' ? nowIso : null,
        content_type: 'VIDEO',
        file_size: actualSize,
        mime_type: actualMime,
        storage_provider: intent.storage_provider || 'GOOGLE_DRIVE',
        storage_key: actualStorageKey
      });
    } else if (resolvedPurpose === 'PROGRAM') {
      await createMedia({
        id: mediaId,
        title: title.trim(),
        summary: (summary || '').trim(),
        video_url: streamUrl,
        media_url: streamUrl,
        thumbnail: thumbnail?.trim() || 'https://images.unsplash.com/photo-1516321318423-f06f85e504b3?auto=format&fit=crop&w=800&q=80',
        type: 'PROGRAM_ACADEMY_VIDEO',
        category: category?.trim() || 'Academy',
        duration: duration?.trim() || '15:00',
        tags: tags ? (Array.isArray(tags) ? JSON.stringify(tags) : String(tags)) : null,
        author_id: req.user.id,
        author_name: req.user.name || 'Swamy Reddy Javidi',
        status: 'PUBLISHED',
        published_date: nowIso,
        content_type: 'VIDEO',
        file_size: actualSize,
        mime_type: actualMime,
        storage_provider: intent.storage_provider || 'GOOGLE_DRIVE',
        storage_key: actualStorageKey
      });
    } else {
      // Default Broadcast / Masterclass
      const mediaItemStatus = status === 'DRAFT' ? 'DRAFT' : 'PUBLISHED';
      await createMedia({
        id: mediaId,
        title: title.trim(),
        summary: summary?.trim() || '',
        video_url: intent.media_category === 'VIDEO' ? streamUrl : '',
        audio_url: intent.media_category === 'AUDIO' ? streamUrl : '',
        media_url: streamUrl,
        thumbnail: thumbnail?.trim() || '',
        type: type || (intent.media_category === 'AUDIO' ? 'PODCAST' : 'MASTERCLASS'),
        category: category?.trim() || 'Real Estate Intelligence',
        duration: duration?.trim() || '15:00',
        tags: tags ? (Array.isArray(tags) ? JSON.stringify(tags) : String(tags)) : null,
        episode_title: episode_title?.trim() || null,
        episode_number: episode_number ? Number(episode_number) : null,
        host: host?.trim() || req.user?.name || 'Swamy Reddy Javidi',
        guest: guest?.trim() || null,
        guest_title: guest_title?.trim() || null,
        published_date: published_date || (mediaItemStatus === 'PUBLISHED' ? nowIso : null),
        status: mediaItemStatus,
        file_size: actualSize,
        mime_type: actualMime,
        storage_provider: intent.storage_provider || 'GOOGLE_DRIVE',
        storage_key: actualStorageKey,
        author_id: req.user.id,
        author_name: req.user.name || 'Swamy Reddy Javidi'
      });
    }

    // 8. Mark intent as COMPLETED with verified checksum and magic bytes audit
    await finalizeUploadIntent(uploadId, verification.md5Checksum, verification.magicBytesVerified);

    res.status(201).json({
      success: true,
      mediaId,
      mediaUrl: streamUrl,
      storageKey: actualStorageKey,
      fileSize: actualSize,
      mimeType: actualMime,
      md5Checksum: verification.md5Checksum,
      magicBytesVerified: verification.magicBytesVerified
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Direct Media Upload Handlers: Authenticated, verifies upload intent ownership, streams data without memory buffering
const handleDirectMediaUpload = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const uploadId = req.params.uploadId;
  if (!uploadId || typeof uploadId !== 'string' || !uploadId.trim()) {
    res.status(400).json({ error: 'Valid uploadId parameter is required.' });
    return;
  }

  // 1. Atomic state transition from PENDING to UPLOADING with ownership check
  const isSuperAdmin = req.user?.role === 'SUPER_ADMIN';
  const claimResult = await claimUploadIntent(uploadId, req.user!.id, isSuperAdmin);
  if (!claimResult.success) {
    res.status(claimResult.status).json({
      error: claimResult.error,
      code: claimResult.status === 409 ? 'INTENT_STATE_CONFLICT' : undefined
    });
    return;
  }

  const intent = claimResult.intent!;

  // 2. Strict request payload size validation
  const maxAllowed = Math.min(Number(intent.expected_file_size || DRIVE_STORAGE_LIMITS.MAX_VIDEO_SIZE_BYTES), DRIVE_STORAGE_LIMITS.MAX_VIDEO_SIZE_BYTES);
  const headerLength = Number(req.headers['content-length']);
  if (headerLength && headerLength > maxAllowed) {
    await failUploadIntent(uploadId, 'PAYLOAD_TOO_LARGE');
    res.status(413).json({
      error: `File size exceeds allowed limit of ${Math.round(maxAllowed / (1024 * 1024))}MB.`,
      code: 'PAYLOAD_TOO_LARGE'
    });
    return;
  }

  // Content-Range support for chunked upload simulation
  const contentRange = req.headers['content-range'];
  let rangeStart = 0;
  let rangeEnd = headerLength ? headerLength - 1 : 0;
  let totalBytes = intent.expected_file_size;

  if (contentRange) {
    const rangeMatch = String(contentRange).match(/bytes (\d+)-(\d+)\/(\d+|\*)/);
    if (rangeMatch) {
      rangeStart = parseInt(rangeMatch[1], 10);
      rangeEnd = parseInt(rangeMatch[2], 10);
      if (rangeMatch[3] !== '*') {
        totalBytes = parseInt(rangeMatch[3], 10);
      }
    }
  }

  // 3. Zero-buffer stream consumption with lifecycle state management
  let bytesReceived = 0;
  let aborted = false;

  const markFailed = async (reason: string) => {
    if (!aborted) {
      aborted = true;
      try {
        await failUploadIntent(uploadId, reason);
      } catch (e) {
        console.warn(`[UploadIntent] Failed to mark intent ${uploadId} as FAILED:`, e);
      }
    }
  };

  req.on('data', (chunk: Buffer) => {
    if (aborted) return;
    bytesReceived += chunk.length;

    if (bytesReceived > maxAllowed) {
      aborted = true;
      req.pause();
      failUploadIntent(uploadId, 'STREAM_OVERSIZED').catch(() => {});
      if (!res.headersSent) {
        res.status(413).json({
          error: `Stream size exceeded maximum allowed limit of ${Math.round(maxAllowed / (1024 * 1024))}MB.`,
          code: 'PAYLOAD_TOO_LARGE'
        });
      }
    }
  });

  req.on('end', async () => {
    if (aborted || res.headersSent) return;
    try {
      // If chunked and not finished, return HTTP 308 Resume Incomplete
      const currentByteCount = rangeStart + bytesReceived;
      if (contentRange && currentByteCount < totalBytes) {
        res.status(308).set({
          'Range': `bytes=0-${currentByteCount - 1}`
        }).json({
          incomplete: true,
          bytesReceived: currentByteCount,
          totalBytes
        });
        return;
      }

      // Transition to COMPLETED only after full transfer
      await finalizeUploadIntent(uploadId);
      res.status(200).json({
        success: true,
        uploadId,
        bytesReceived: currentByteCount,
        message: 'Direct upload verified and accepted.'
      });
    } catch {
      if (!res.headersSent) {
        res.status(500).json({ error: 'Failed to finalize upload session.' });
      }
    }
  });

  req.on('aborted', () => {
    markFailed('CLIENT_ABORTED');
  });

  req.on('close', () => {
    if (!req.readableEnded) {
      markFailed('CONNECTION_CLOSED_PREMATURELY');
    }
  });

  req.on('error', (err: any) => {
    markFailed(err?.message || 'STREAM_ERROR');
    if (!res.headersSent) {
      res.status(500).json({ error: err?.message || 'Upload streaming error' });
    }
  });
};

app.put('/api/media/upload-direct/:uploadId', requireAuth, handleDirectMediaUpload);
app.post('/api/media/upload-direct/:uploadId', requireAuth, handleDirectMediaUpload);

function verifyCronSecret(authHeader?: string): boolean {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return false;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return false;
  const token = authHeader.slice(7).trim();
  if (!token) return false;
  const secretBuf = Buffer.from(secret);
  const tokenBuf = Buffer.from(token);
  if (secretBuf.length !== tokenBuf.length) return false;
  return crypto.timingSafeEqual(secretBuf, tokenBuf);
}

/**
 * Strict Trusted-Origin policy for administrative operations.
 * Allows:
 * - Production domain: psbysrj01.vercel.app
 * - Legitimate project preview deployments: psbysrj01-*.vercel.app
 * - Localhost and loopback addresses (127.0.0.1, [::1]) on any port
 * - Explicit APP_URL / VERCEL_URL if configured
 * Rejects:
 * - Arbitrary third-party domains (e.g., evil.com)
 * - Arbitrary foreign Vercel domains (e.g., attacker.vercel.app, evil-site.vercel.app)
 */
function isTrustedOrigin(originOrUrl: string | undefined, hostHeader?: string): boolean {
  if (!originOrUrl || typeof originOrUrl !== 'string') return false;
  try {
    const parsed = new URL(originOrUrl);
    const hostname = parsed.hostname.toLowerCase();
    const protocol = parsed.protocol;

    // 1. Localhost / Loopback development, testing & Capacitor mobile WebView
    if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1' || hostname === '[::1]') {
      return protocol === 'http:' || protocol === 'https:' || (hostname === 'localhost' && protocol === 'capacitor:');
    }

    // Must use HTTPS in non-local environments
    if (protocol !== 'https:') {
      return false;
    }

    // 2. Authoritative Production Domain
    if (hostname === 'psbysrj01.vercel.app') {
      return true;
    }

    // 3. Legitimate Vercel Preview Deployments for psbysrj01
    // Matches psbysrj01-<branch-or-hash>-<team-slug>.vercel.app, NOT arbitrary-domain.vercel.app
    if (/^psbysrj01-[a-z0-9-]+(?:\.[a-z0-9-]+)*\.vercel\.app$/i.test(hostname)) {
      return true;
    }

    // 4. Configured Environment URLs (if set)
    const appUrl = process.env.APP_URL?.trim();
    if (appUrl) {
      try {
        if (new URL(appUrl).hostname.toLowerCase() === hostname) return true;
      } catch {}
    }
    const vercelUrl = process.env.VERCEL_URL?.trim();
    if (vercelUrl) {
      try {
        const vercelHost = vercelUrl.includes('://') ? new URL(vercelUrl).hostname.toLowerCase() : vercelUrl.toLowerCase();
        if (vercelHost === hostname) return true;
      } catch {}
    }

    // 5. If host header is provided and matches same-host exactly (e.g. custom domain)
    if (hostHeader) {
      const cleanHost = hostHeader.split(':')[0].toLowerCase();
      if (cleanHost === hostname && (cleanHost === 'psbysrj01.vercel.app' || /^psbysrj01-.*\.vercel\.app$/.test(cleanHost))) {
        return true;
      }
    }

    return false;
  } catch {
    return false;
  }
}

/**
 * Validates CSRF origin/referer for state-mutating manual administrative operations.
 * Must match trusted application origin.
 * Custom headers (e.g. X-PS-Action, X-Requested-With) NEVER independently establish same-origin.
 */
function validateCsrfOrigin(req: Request): boolean {
  const host = (req.headers['x-forwarded-host'] || req.headers.host) as string | undefined;
  const origin = req.headers.origin as string | undefined;
  const referer = req.headers.referer as string | undefined;

  // Origin takes precedence
  if (origin) {
    return isTrustedOrigin(origin, host);
  }

  // Fallback to Referer only if Origin is absent
  if (referer) {
    return isTrustedOrigin(referer, host);
  }

  // If neither Origin nor Referer is present, fail closed!
  return false;
}

interface CleanupExecutionResult {
  success: boolean;
  dryRun: boolean;
  scannedCount: number;
  cleanedCount: number;
  failedCount: number;
  cleanedIds: string[];
  failedIds: string[];
  batchesProcessed: number;
  hasMore: boolean;
  lockLost?: boolean;
  continuationStatus: 'COMPLETED' | 'CONTINUATION_SCHEDULED_NEXT_CYCLE' | 'HALTED_LOCK_LOST';
}

/**
 * Safe, bounded cleanup continuation processor with lease renewal.
 * Processes batches until either all items are cleaned or the 20-second execution budget is reached.
 * Guaranteed: Never exceeds Vercel 30-second execution ceiling.
 * Guaranteed: Safely halts if distributed lock cannot be renewed or is lost.
 */
export async function executeCleanupWithContinuation(
  isDryRun: boolean,
  staleMinutes: number,
  batchLimit: number,
  lockHandle?: DistributedLockHandle | null
): Promise<CleanupExecutionResult> {
  const startTime = Date.now();
  const MAX_EXECUTION_BUDGET_MS = 20_000; // 20-second execution ceiling
  let totalScanned = 0;
  let totalCleaned = 0;
  let totalFailed = 0;
  const cleanedIds: string[] = [];
  const failedIds: string[] = [];
  let batchesProcessed = 0;
  let hasMore = false;
  let lockLost = false;

  while (Date.now() - startTime < MAX_EXECUTION_BUDGET_MS) {
    // If lockHandle is present, ensure lease is renewed for another 60 seconds
    if (lockHandle) {
      try {
        const renewed = await renewDistributedLock(lockHandle, 60);
        if (!renewed) {
          console.warn('[CronCleanup] Lost distributed lock during execution. Halting cleanup safely.');
          lockLost = true;
          hasMore = true;
          break;
        }
      } catch (lockErr: any) {
        console.warn(`[CronCleanup] Lock renewal error: ${lockErr.message}. Halting cleanup safely.`);
        lockLost = true;
        hasMore = true;
        break;
      }
    }

    const staleIntents = await getStaleUploadIntents(staleMinutes, batchLimit);
    if (!staleIntents || staleIntents.length === 0) {
      hasMore = false;
      break;
    }

    batchesProcessed++;
    totalScanned += staleIntents.length;

    for (const item of staleIntents) {
      if (Date.now() - startTime >= MAX_EXECUTION_BUDGET_MS) {
        hasMore = true;
        break;
      }

      if (isDryRun) {
        totalCleaned++;
        cleanedIds.push(item.id);
        continue;
      }

      // Deletion Safety Guard 1: Never delete files for COMPLETED or finalized intents
      if (item.status === 'COMPLETED' || item.completed_at) {
        continue;
      }

      // Deletion Safety Guard 2: Never delete files referenced by any published or live media item
      if (item.storage_key && item.storage_provider === 'GOOGLE_DRIVE') {
        const inUse = await isStorageKeyInUse(item.storage_key);
        if (inUse) {
          console.warn(`[CronCleanup] Safety guard: storageKey ${item.storage_key} is referenced by an active media item. Skipping deletion.`);
          await failUploadIntent(item.id, 'SKIPPED_ACTIVE_MEDIA_REFERENCE');
          totalCleaned++;
          cleanedIds.push(item.id);
          continue;
        }

        const deleted = await deleteDriveFile(item.storage_key);
        if (deleted) {
          await failUploadIntent(item.id, 'STALE_UPLOAD_CLEANUP');
          totalCleaned++;
          cleanedIds.push(item.id);
        } else {
          console.warn(`[CronCleanup] Notice: failed to delete stale file ${item.storage_key} for intent ${item.id}`);
          await failUploadIntent(item.id, 'CLEANUP_DRIVE_DELETE_FAILED');
          totalFailed++;
          failedIds.push(item.id);
        }
      } else {
        await failUploadIntent(item.id, 'STALE_UPLOAD_CLEANUP');
        totalCleaned++;
        cleanedIds.push(item.id);
      }
    }

    if (staleIntents.length < batchLimit) {
      hasMore = false;
      break;
    }
  }

  // Quick check if further backlog remains for subsequent cycles (only if not already halted due to lock loss)
  if (!hasMore && !lockLost) {
    const remaining = await getStaleUploadIntents(staleMinutes, 1);
    hasMore = remaining.length > 0;
  }

  return {
    success: !lockLost,
    dryRun: isDryRun,
    scannedCount: totalScanned,
    cleanedCount: totalCleaned,
    failedCount: totalFailed,
    cleanedIds,
    failedIds,
    batchesProcessed,
    hasMore,
    lockLost,
    continuationStatus: lockLost
      ? 'HALTED_LOCK_LOST'
      : (hasMore ? 'CONTINUATION_SCHEDULED_NEXT_CYCLE' : 'COMPLETED')
  };
}

// ----------------------------------------------------------------------------
// 1. Scheduled Vercel Cron Endpoint (HTTP GET)
// ----------------------------------------------------------------------------
app.get('/api/cron/cleanup-stale-uploads', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    // Strictly require Authorization: Bearer <CRON_SECRET>
    const isCronAuthorized = verifyCronSecret(req.headers.authorization);
    if (!isCronAuthorized) {
      // Ordinary Super Admin session cookies are strictly REJECTED on GET
      res.status(401).json({ error: 'Unauthorized: Valid CRON_SECRET Bearer token required for scheduled execution.' });
      return;
    }

    // Acquire atomic distributed lease (Upstash Redis or Postgres lease, 60s expiration)
    let lockHandle: DistributedLockHandle | null = null;
    try {
      lockHandle = await acquireDistributedLock('cleanup_stale_uploads', 60);
    } catch (lockErr: any) {
      res.status(503).json({
        error: `Distributed lock service unavailable: ${lockErr.message}`,
        code: lockErr.code || 'LOCK_SERVICE_UNAVAILABLE'
      });
      return;
    }

    if (!lockHandle) {
      res.status(409).json({
        error: 'Cleanup job is already in progress on another serverless instance.',
        code: 'CLEANUP_ALREADY_IN_PROGRESS'
      });
      return;
    }

    try {
      const isDryRun = req.query.dryRun === 'true';
      const staleMinutes = Math.max(Number(req.query.staleMinutes) || 120, 5); // Minimum 5 mins
      const batchLimit = Math.min(Math.max(Number(req.query.limit) || 25, 1), 100); // 1-100 items

      const result = await executeCleanupWithContinuation(isDryRun, staleMinutes, batchLimit, lockHandle);
      res.json(result);
    } finally {
      if (lockHandle) {
        await releaseDistributedLock(lockHandle);
      }
    }
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to cleanup stale uploads.' });
  }
});

// ----------------------------------------------------------------------------
// 2. Manual Super Admin Cleanup Operation (HTTP POST)
// ----------------------------------------------------------------------------
app.post('/api/cron/cleanup-stale-uploads', requireAuth, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    // Strictly require authenticated SUPER_ADMIN role (no regular users, no developers)
    if (req.user?.role !== 'SUPER_ADMIN') {
      res.status(403).json({ error: 'Access denied: Only Super Admin can manually trigger stale uploads cleanup.' });
      return;
    }

    // Strictly enforce CSRF / Origin validation
    if (!validateCsrfOrigin(req)) {
      res.status(403).json({ error: 'Cross-origin request rejected (CSRF defense).' });
      return;
    }

    // Acquire atomic distributed lease
    let lockHandle: DistributedLockHandle | null = null;
    try {
      lockHandle = await acquireDistributedLock('cleanup_stale_uploads', 60);
    } catch (lockErr: any) {
      res.status(503).json({
        error: `Distributed lock service unavailable: ${lockErr.message}`,
        code: lockErr.code || 'LOCK_SERVICE_UNAVAILABLE'
      });
      return;
    }

    if (!lockHandle) {
      res.status(409).json({
        error: 'Cleanup job is already in progress on another serverless instance.',
        code: 'CLEANUP_ALREADY_IN_PROGRESS'
      });
      return;
    }

    try {
      const isDryRun = req.query.dryRun === 'true';
      const staleMinutes = Math.max(Number(req.query.staleMinutes) || 120, 5);
      const batchLimit = Math.min(Math.max(Number(req.query.limit) || 25, 1), 100);

      const result = await executeCleanupWithContinuation(isDryRun, staleMinutes, batchLimit, lockHandle);

      // Audit Log: Record manual execution (zero secrets logged)
      await createAuditLog({
        actorId: req.user.id,
        actorEmail: req.user.email,
        actorRole: 'SUPER_ADMIN',
        action: 'MANUAL_STALE_UPLOADS_CLEANUP',
        targetId: 'cron_cleanup',
        targetEmail: 'system@propertystudio.org',
        details: {
          dryRun: isDryRun,
          scannedCount: result.scannedCount,
          cleanedCount: result.cleanedCount,
          failedCount: result.failedCount,
          batchesProcessed: result.batchesProcessed,
          hasMore: result.hasMore
        }
      });

      res.json(result);
    } finally {
      if (lockHandle) {
        await releaseDistributedLock(lockHandle);
      }
    }
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to cleanup stale uploads.' });
  }
});

// Secure Media Stream / Delivery URL endpoint with HTTP Range Seeking support
app.get('/api/media/:id/stream', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const item = await getMediaById(req.params.id);
    if (!item) {
      res.status(404).json({ error: 'Media item not found.' });
      return;
    }

    const isSuperAdmin = req.user?.role === 'SUPER_ADMIN';

    // If draft or archived, only Super Admin can access
    if (item.status !== 'PUBLISHED' && !isSuperAdmin) {
      res.status(403).json({ error: 'Access denied: Media item is not published.' });
      return;
    }

    const wantsJson = req.headers.accept?.includes('application/json') || req.query.info === 'true';

    // If external URL (YouTube, Vimeo, etc.), return direct URL or redirect
    const rawUrl = item.media_url || item.video_url || item.audio_url || '';
    if (rawUrl.startsWith('http://') || rawUrl.startsWith('https://')) {
      if (!item.storage_key || (item.storage_provider !== 'GOOGLE_DRIVE' && item.storage_provider !== 'CLOUDFLARE_R2')) {
        if (wantsJson) {
          res.json({ streamUrl: rawUrl, isExternal: true, expiresAt: null });
        } else {
          res.redirect(rawUrl);
        }
        return;
      }
    }

    // Google Drive Storage Stream
    if (item.storage_key) {
      const driveConfig = getGoogleDriveConfig();

      if (!driveConfig.configured) {
        // Local simulated playback response
        if (wantsJson) {
          res.json({
            streamUrl: `/api/media/${item.id}/stream`,
            isExternal: false,
            simulated: true,
            storageKey: item.storage_key
          });
          return;
        }
        res.setHeader('Content-Type', item.mime_type || 'video/mp4');
        res.setHeader('Accept-Ranges', 'bytes');
        res.status(200).send(Buffer.from('simulated-video-stream'));
        return;
      }

      // Stream directly from Google Drive API v3 with HTTP Range support
      const driveStream = await getDriveFileStream(item.storage_key, req.headers.range);

      if (driveStream.error || !driveStream.stream) {
        res.status(driveStream.status || 500).json({ error: driveStream.error || 'Failed to stream media from Google Drive' });
        return;
      }

      // Set response headers (Content-Type, Content-Length, Content-Range, Accept-Ranges)
      for (const [headerKey, headerVal] of Object.entries(driveStream.headers)) {
        res.setHeader(headerKey, headerVal);
      }
      res.setHeader('Cache-Control', 'private, max-age=3600');

      res.status(driveStream.status);
      driveStream.stream.pipe(res);
      return;
    }

    if (wantsJson) {
      res.json({ streamUrl: rawUrl, isExternal: true, expiresAt: null });
    } else {
      res.status(404).json({ error: 'No stream available for this media item.' });
    }
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// HTML renderer for OAuth callback result - NEVER renders tokens, secrets, or IDs
function renderOAuthResultHtml(success: boolean, message: string): string {
  const title = success ? 'Google Drive Storage Connected' : 'Authorization Failed';
  const icon = success ? '✓' : '✕';
  const iconBg = success ? '#dcfce7' : '#fee2e2';
  const iconColor = success ? '#16a34a' : '#dc2626';

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title} - Property Studio</title>
</head>
<body style="margin: 0; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #f8fafc; color: #1e293b; display: flex; align-items: center; justify-content: center; min-height: 100vh; padding: 20px;">
  <div style="max-width: 440px; width: 100%; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 16px; padding: 32px 24px; text-align: center; box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.05);">
    <div style="width: 56px; height: 56px; border-radius: 50%; background: ${iconBg}; color: ${iconColor}; font-size: 28px; line-height: 56px; margin: 0 auto 16px;">
      ${icon}
    </div>
    <h2 style="margin: 0 0 8px; font-size: 20px; font-weight: 700; color: #0f172a;">${title}</h2>
    <p style="margin: 0 0 24px; font-size: 14px; color: #64748b; line-height: 1.5;">${message}</p>
    <a href="/" style="display: inline-block; padding: 10px 24px; background: #0f172a; color: #ffffff; text-decoration: none; border-radius: 10px; font-size: 14px; font-weight: 600;">
      Return to Property Studio
    </a>
  </div>
</body>
</html>`;
}

// Google Drive OAuth 2.0 Authorization Initiation (Super Admin only - generates cryptographically signed state)
app.get('/api/auth/google-drive/authorize', requireSuperAdminOnly, (req: AuthenticatedRequest, res: Response): void => {
  try {
    const host = req.get('host') || 'localhost:3000';
    const protocol = req.protocol === 'https' || req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http';
    const redirectUri = `${protocol}://${host}/api/auth/google-drive/callback`;
    const state = createOAuthState(req.user.id);
    const authUrl = getGoogleOAuthAuthorizeUrl(redirectUri, state);
    res.json({ authUrl, redirectUri });
  } catch (_err: any) {
    res.status(500).json({ error: 'Failed to initiate Google Drive authorization session.' });
  }
});

// Google Drive OAuth 2.0 Callback (Server-side code exchange, state validation, and secure storage)
app.get('/api/auth/google-drive/callback', async (req: Request, res: Response): Promise<void> => {
  const code = req.query.code as string | undefined;
  const state = req.query.state as string | undefined;
  const wantsJson = req.headers.accept?.includes('application/json');

  if (!code) {
    const errorMsg = 'Missing authorization code from Google.';
    if (wantsJson) {
      res.status(400).json({ success: false, error: errorMsg });
      return;
    }
    res.status(400).send(renderOAuthResultHtml(false, errorMsg));
    return;
  }

  // 1. Authoritative validation of OAuth state parameter (CSRF defense)
  const stateCheck = validateOAuthState(state);
  if (!stateCheck.valid) {
    const errorMsg = stateCheck.error || 'Invalid or expired authorization session. Please try again.';
    if (wantsJson) {
      res.status(400).json({ success: false, error: errorMsg });
      return;
    }
    res.status(400).send(renderOAuthResultHtml(false, errorMsg));
    return;
  }

  const host = req.get('host') || 'localhost:3000';
  const protocol = req.protocol === 'https' || req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http';
  const redirectUri = `${protocol}://${host}/api/auth/google-drive/callback`;

  try {
    // 2. Exchange authorization code server-side (tokens are never logged or exposed)
    const tokens = await exchangeOAuthCodeForTokens(code, redirectUri);

    // 3. Store credentials securely through approved server-side secret storage
    if (tokens.refreshToken) {
      await saveStoredRefreshToken(tokens.refreshToken);
    }

    // 4. Return only a success message to the browser
    const successMsg = 'Google Drive media storage has been securely connected and initialized on the server.';
    if (wantsJson) {
      res.status(200).json({ success: true, message: successMsg });
      return;
    }
    res.status(200).send(renderOAuthResultHtml(true, successMsg));
  } catch (_err: any) {
    // 5. Return only a sanitized failure message (never expose internal errors or token details)
    const errorMsg = 'Failed to complete server-side authorization. Please verify credentials in Google Cloud Console.';
    if (wantsJson) {
      res.status(500).json({ success: false, error: errorMsg });
      return;
    }
    res.status(500).send(renderOAuthResultHtml(false, errorMsg));
  }
});

// List Media Items (Filters drafts/archived for regular users, full access for Super Admin)
app.get('/api/media', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const isSuperAdmin = req.user?.role === 'SUPER_ADMIN';
    const type = req.query.type as string | undefined;
    const category = req.query.category as string | undefined;
    const status = req.query.status as string | undefined;
    const contentType = req.query.contentType as string | undefined;
    const broadcastStatus = req.query.broadcastStatus as string | undefined;
    const includeDrafts = isSuperAdmin && req.query.includeDrafts === 'true';

    if (!isSuperAdmin && !includeDrafts) {
      res.setHeader('Cache-Control', 'public, max-age=15, s-maxage=60, stale-while-revalidate=300');
    } else {
      res.setHeader('Cache-Control', 'private, no-cache');
    }

    const items = await getAllMedia({
      type,
      category,
      status: isSuperAdmin && status ? status : (includeDrafts ? undefined : 'PUBLISHED'),
      includeDrafts,
      contentType,
      broadcastStatus
    });
    res.json({ items });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Get Media Item by ID
app.get('/api/media/:id', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const item = await getMediaById(req.params.id);
    if (!item) {
      res.status(404).json({ error: 'Media item not found.' });
      return;
    }
    const isSuperAdmin = req.user?.role === 'SUPER_ADMIN';
    if (item.status !== 'PUBLISHED' && !isSuperAdmin) {
      res.status(403).json({ error: 'This media item has not been published.' });
      return;
    }
    res.json({ item });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Create Media Item (Super Admin only - supports Podcasts, Videos & Live Broadcasts)
app.post('/api/media', requireSuperAdminOnly, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const {
      title,
      summary,
      video_url,
      audio_url,
      media_url,
      thumbnail,
      type,
      category,
      duration,
      tags,
      episode_title,
      episode_number,
      host,
      guest,
      guest_title,
      published_date,
      status,
      file_size,
      mime_type,
      storage_provider,
      storage_key,
      author_name,
      broadcast_status,
      scheduled_start_time,
      actual_start_time,
      end_time,
      replay_url,
      content_type
    } = req.body;

    if (!title || typeof title !== 'string' || !title.trim()) {
      res.status(400).json({ error: 'Title is required for media item.' });
      return;
    }

    const inputUrl = (video_url || media_url || audio_url || '').trim();
    let resolvedProvider = storage_provider?.trim() || 'PERSISTENT_STORAGE';
    let resolvedThumbnail = thumbnail?.trim() || null;
    let resolvedVideoId = null;
    let resolvedContentType = content_type || (type === 'PODCAST' ? 'PODCAST' : 'VIDEO');
    const isLive = broadcast_status === 'LIVE';

    if (inputUrl) {
      const val = validateMediaUrl(inputUrl);
      if (!val.isValid) {
        res.status(400).json({ error: val.error || 'Invalid media URL.' });
        return;
      }

      const detected = detectMediaConfig(inputUrl, {
        explicitContentType: resolvedContentType,
        isLiveBroadcast: isLive,
        customThumbnail: resolvedThumbnail
      });

      resolvedProvider = detected.provider;
      resolvedContentType = detected.contentType;
      if (detected.providerVideoId) {
        resolvedVideoId = detected.providerVideoId;
      }
      if (!resolvedThumbnail && detected.thumbnailUrl) {
        resolvedThumbnail = detected.thumbnailUrl;
      }
    }

    const mediaId = await createMedia({
      title: title.trim(),
      summary: summary?.trim() || '',
      video_url: video_url?.trim() || null,
      audio_url: audio_url?.trim() || null,
      media_url: media_url?.trim() || video_url?.trim() || audio_url?.trim() || null,
      thumbnail: resolvedThumbnail,
      type: type || 'MASTERCLASS',
      category: category?.trim() || 'General',
      duration: duration?.trim() || '15:00',
      tags: tags ? (Array.isArray(tags) ? JSON.stringify(tags) : String(tags)) : null,
      episode_title: episode_title?.trim() || null,
      episode_number: episode_number ? Number(episode_number) : null,
      host: host?.trim() || author_name?.trim() || req.user?.name || 'Property Studio Host',
      guest: guest?.trim() || null,
      guest_title: guest_title?.trim() || null,
      published_date: published_date || (status !== 'DRAFT' ? new Date().toISOString() : null),
      status: status || 'PUBLISHED',
      file_size: file_size ? Number(file_size) : null,
      mime_type: mime_type?.trim() || null,
      storage_provider: resolvedProvider,
      storage_key: storage_key?.trim() || null,
      author_id: req.user?.id || null,
      author_name: author_name?.trim() || req.user?.name || 'Property Studio Host',
      broadcast_status: broadcast_status || null,
      scheduled_start_time: scheduled_start_time || null,
      actual_start_time: actual_start_time || null,
      end_time: end_time || null,
      replay_url: replay_url?.trim() || null,
      provider_video_id: resolvedVideoId,
      content_type: resolvedContentType
    });

    res.json({ success: true, mediaId });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// Update Media Broadcast Status (Super Admin only - LIVE, UPCOMING, ENDED)
app.post('/api/media/:id/broadcast-status', requireSuperAdminOnly, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const { broadcast_status, actual_start_time, end_time, replay_url } = req.body;
    if (broadcast_status !== null && !['LIVE', 'UPCOMING', 'ENDED'].includes(broadcast_status)) {
      res.status(400).json({ error: 'Invalid broadcast status. Must be LIVE, UPCOMING, ENDED, or null.' });
      return;
    }
    const updates: Record<string, any> = { broadcast_status };
    if (broadcast_status === 'LIVE') {
      updates.actual_start_time = actual_start_time || new Date().toISOString();
    } else if (broadcast_status === 'ENDED') {
      updates.end_time = end_time || new Date().toISOString();
      if (replay_url) updates.replay_url = replay_url.trim();
    }
    const updated = await updateMedia(req.params.id, updates);
    if (!updated) {
      res.status(404).json({ error: 'Media broadcast item not found.' });
      return;
    }
    broadcastSseEvent('MEDIA_BROADCAST_UPDATED', { id: req.params.id, broadcast_status });
    res.json({ success: true, message: `Broadcast status updated to ${broadcast_status || 'standard'}` });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// Update Media Item (Super Admin only)
app.put('/api/media/:id', requireSuperAdminOnly, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    await updateMedia(req.params.id, req.body);
    res.json({ success: true, message: 'Media item updated' });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// Publish/Unpublish Media Item (Super Admin only)
app.post('/api/media/:id/publish', requireSuperAdminOnly, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const published = req.body?.published !== false;
    const updated = await publishMedia(req.params.id, published);
    if (!updated) {
      res.status(404).json({ error: 'Media item not found' });
      return;
    }
    res.json({ success: true, item: updated, message: published ? 'Media published' : 'Media unpublished (draft)' });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// Archive Media Item (Super Admin only)
app.post('/api/media/:id/archive', requireSuperAdminOnly, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const updated = await archiveMedia(req.params.id);
    if (!updated) {
      res.status(404).json({ error: 'Media item not found' });
      return;
    }
    res.json({ success: true, item: updated, message: 'Media archived' });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// Delete Media Item (Super Admin only)
app.delete('/api/media/:id', requireSuperAdminOnly, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    await deleteMedia(req.params.id);
    res.json({ success: true, message: 'Media item deleted' });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ==============================================================================
// STUDIO BROADCAST / LIVE TELECAST ENDPOINTS (MODULE 4)
// ==============================================================================

// Live Streaming Provider Configuration Status
app.get('/api/studio/config', (_req: Request, res: Response): void => {
  res.json(getLiveStreamingConfig());
});

// List broadcasts (sanitized for viewers, private stream credentials reserved for Super Admin)
app.get('/api/studio/broadcasts', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const status = req.query.status as string | undefined;
    const includeArchived = req.query.includeArchived === 'true' || status === 'ARCHIVED';
    let broadcasts = await getAllStudioBroadcasts(includeArchived);
    if (status) {
      broadcasts = broadcasts.filter(b => b.status === status);
    }
    const isSuperAdmin = req.user?.role === 'SUPER_ADMIN';

    if (isSuperAdmin) {
      res.json({ broadcasts });
    } else {
      res.json({ broadcasts: broadcasts.map(sanitizeBroadcastForViewer) });
    }
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Get broadcast by ID
app.get('/api/studio/broadcasts/:id', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const broadcast = await getStudioBroadcastById(req.params.id);
    if (!broadcast) {
      res.status(404).json({ error: 'Broadcast not found' });
      return;
    }
    const isSuperAdmin = req.user?.role === 'SUPER_ADMIN';
    if (isSuperAdmin) {
      res.json({ broadcast });
    } else {
      res.json({ broadcast: sanitizeBroadcastForViewer(broadcast) });
    }
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Create Broadcast (Super Admin only)
app.post('/api/studio/broadcasts', requireSuperAdminOnly, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const { title, description, scheduledStartTime, scheduled_at, thumbnail, poster_url } = req.body;
    if (!title || typeof title !== 'string' || !title.trim()) {
      res.status(400).json({ error: 'Broadcast title is required' });
      return;
    }

    const streamConfig = await initializeBroadcastStream('pending', title.trim());
    const broadcastId = await createStudioBroadcast({
      title: title.trim(),
      description: description?.trim() || undefined,
      poster_url: (thumbnail || poster_url)?.trim() || undefined,
      scheduled_at: scheduledStartTime || scheduled_at || new Date().toISOString(),
      stream_url: streamConfig.playbackUrl,
      ingest_url: streamConfig.ingestUrl,
      stream_key: streamConfig.streamKey,
      provider: getLiveStreamingConfig().provider || 'unconfigured',
      created_by: req.user.id
    });

    const broadcast = await getStudioBroadcastById(broadcastId);
    res.status(201).json({ success: true, broadcast });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// Update Broadcast (Super Admin only)
app.put('/api/studio/broadcasts/:id', requireSuperAdminOnly, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const updated = await updateStudioBroadcast(req.params.id, req.body);
    if (!updated) {
      res.status(404).json({ error: 'Broadcast not found' });
      return;
    }
    res.json({ success: true, broadcast: updated });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// Start Broadcast (Super Admin only - status moves to LIVE)
app.post('/api/studio/broadcasts/:id/start', requireSuperAdminOnly, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const updated = await startStudioBroadcast(req.params.id);
    if (!updated) {
      res.status(404).json({ error: 'Broadcast not found' });
      return;
    }
    res.json({ success: true, broadcast: updated, message: 'Broadcast is now LIVE' });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// End Broadcast (Super Admin only - status moves to ENDED)
app.post('/api/studio/broadcasts/:id/end', requireSuperAdminOnly, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const updated = await endStudioBroadcast(req.params.id);
    if (!updated) {
      res.status(404).json({ error: 'Broadcast not found' });
      return;
    }
    res.json({ success: true, broadcast: updated, message: 'Broadcast ended' });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// Publish Replay (Super Admin only - status moves to REPLAY_AVAILABLE)
app.post('/api/studio/broadcasts/:id/publish-replay', requireSuperAdminOnly, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const { replayUrl } = req.body;
    if (!replayUrl || typeof replayUrl !== 'string') {
      res.status(400).json({ error: 'Replay URL is required' });
      return;
    }
    const updated = await publishBroadcastReplay(req.params.id, replayUrl.trim());
    if (!updated) {
      res.status(404).json({ error: 'Broadcast not found' });
      return;
    }
    res.json({ success: true, broadcast: updated, message: 'Replay published' });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// Delete Broadcast (Super Admin only)
app.delete('/api/studio/broadcasts/:id', requireSuperAdminOnly, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    await deleteStudioBroadcast(req.params.id);
    res.json({ success: true, message: 'Broadcast deleted' });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Media Engagement Endpoints
app.post('/api/media/:id/like', requireAuth, requireUnrestricted, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const result = await toggleMediaLike(req.params.id, req.user.id);
    broadcastSseEvent('MEDIA_ENGAGEMENT_UPDATED', { mediaId: req.params.id });
    recordActivity('media');
    res.json({ success: true, ...result });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/media/:id/react', requireAuth, requireUnrestricted, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const reactionType = req.body?.reactionType || 'THUMBS_UP';
    const result = await setMediaReaction(req.params.id, req.user.id, reactionType);
    broadcastSseEvent('MEDIA_ENGAGEMENT_UPDATED', { mediaId: req.params.id });
    recordActivity('media');
    res.json({ success: true, ...result });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/media/:id/comments', async (req: Request, res: Response): Promise<void> => {
  try {
    const comments = await getMediaComments(req.params.id);
    res.json({ comments });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/media/:id/comment', requireAuth, requireUnrestricted, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const text = String(req.body?.text || '').trim();
    const parentId = req.body?.parentId ? String(req.body.parentId).trim() : null;
    if (!text) {
      res.status(400).json({ error: 'Comment text cannot be empty.' });
      return;
    }
    if (text.length > 2000) {
      res.status(400).json({ error: 'Comment exceeds maximum allowed length.' });
      return;
    }
    const comment = await addMediaComment({
      mediaId: req.params.id,
      parentId,
      userId: req.user.id,
      authorName: req.user.name || 'Member',
      authorRole: req.user.role || 'PROPERTY_SEEKER',
      authorAvatar: req.user.avatar,
      text
    });
    broadcastSseEvent('MEDIA_ENGAGEMENT_UPDATED', { mediaId: req.params.id });
    recordActivity('media');
    res.json({ success: true, comment });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/media/:id/share', async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = (req as AuthenticatedRequest).user?.id || undefined;
    const platform = req.body?.platform || 'DIRECT_LINK';
    const result = await recordMediaShare(req.params.id, userId, platform);
    res.json({ success: true, ...result });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/media/:id/repost', requireAuth, requireUnrestricted, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const note = req.body?.note ? String(req.body.note).trim() : undefined;
    const result = await toggleMediaRepost(req.params.id, req.user.id, req.user.name, note);
    broadcastSseEvent('MEDIA_ENGAGEMENT_UPDATED', { mediaId: req.params.id });
    recordActivity('media');
    res.json({ success: true, ...result });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/media/:id/engagement', async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = (req as AuthenticatedRequest).user?.id || undefined;
    const engagement = await getMediaEngagement(req.params.id, userId);
    res.json({ engagement });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/me/reposts', requireAuth, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const reposts = await getUserReposts(req.user.id);
    res.json({ reposts });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/leads/:id', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  try {
    await deleteLead(req.params.id);
    res.json({ success: true, message: 'Lead deleted' });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/conference', async (_req: Request, res: Response): Promise<void> => {
  try {
    res.setHeader('Cache-Control', 'public, max-age=15, s-maxage=60, stale-while-revalidate=300');
    const conference = await getConferenceDetails();
    res.json({ conference });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.put('/api/conference', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  try {
    const updated = await updateConferenceDetails(req.body);
    res.json({ success: true, conference: updated });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// -----------------------------------------------------------------------------
// PS Academy Programs API
// -----------------------------------------------------------------------------
app.get('/api/programs', async (_req: Request, res: Response): Promise<void> => {
  try {
    res.setHeader('Cache-Control', 'public, max-age=15, s-maxage=60, stale-while-revalidate=300');
    const items = await getAllMedia({ type: 'ACADEMY_PROGRAM' });
    const programs = items.map(item => {
      let meta: { tab?: string; steps?: string[] } = {};
      try {
        if (item.tags) meta = JSON.parse(item.tags);
      } catch {}
      return {
        id: item.id,
        title: item.title,
        summary: item.summary,
        category: item.category || 'Legal',
        tab: meta.tab || 'TIPS',
        readTime: item.duration || '5 min watch',
        steps: Array.isArray(meta.steps) ? meta.steps : [],
        videoUrl: item.video_url || item.media_url || '',
        thumbnailUrl: item.thumbnail || '',
        isVideo: true,
        authorName: item.author_name || 'Property Studio Secretariat',
        createdAt: item.created_at
      };
    });
    res.json({ success: true, programs });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to fetch academy programs' });
  }
});

app.post('/api/programs', requireSuperAdminOnly, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const { title, summary, videoUrl, category, tab, readTime, steps, thumbnailUrl, fileSizeBytes, fileName } = req.body || {};
    if (!title || typeof title !== 'string' || !title.trim()) {
      res.status(400).json({ error: 'Title is required for academy video program.' });
      return;
    }

    const trimmedUrl = String(videoUrl || '').trim();
    if (!trimmedUrl && !fileSizeBytes && !fileName) {
      res.status(400).json({ error: 'Either a video link URL or a direct video upload file is required.' });
      return;
    }

    // Direct Video Upload: Enforce 700MB maximum limit
    const MAX_PROGRAM_VIDEO_SIZE = 700 * 1024 * 1024; // 700 MB
    if (fileSizeBytes && Number(fileSizeBytes) > MAX_PROGRAM_VIDEO_SIZE) {
      res.status(400).json({
        error: `Video file exceeds maximum size limit of 700 MB (provided: ${(Number(fileSizeBytes) / (1024 * 1024)).toFixed(1)} MB).`
      });
      return;
    }
    let resolvedThumbnail = (thumbnailUrl || '').trim();
    if (!resolvedThumbnail && trimmedUrl) {
      const yt = parseYouTubeUrl(trimmedUrl);
      if (yt.isValid && yt.thumbnailUrl) {
        resolvedThumbnail = yt.maxResThumbnailUrl || yt.thumbnailUrl;
      }
    }

    const validCategories = ['Legal', 'Site visit', 'Pricing', 'Finance'];
    const resolvedCategory = validCategories.includes(category) ? category : 'Legal';
    const validTabs = ['TIPS', 'FACTS', 'DEEP_DIVE'];
    const resolvedTab = validTabs.includes(tab) ? tab : 'TIPS';

    const cleanSteps = Array.isArray(steps)
      ? steps.map(s => String(s).trim()).filter(Boolean)
      : [];

    const programId = `prog_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    await createMedia({
      id: programId,
      title: title.trim(),
      summary: (summary || '').trim(),
      video_url: trimmedUrl || `/api/programs/${programId}/video`,
      media_url: trimmedUrl || `/api/programs/${programId}/video`,
      thumbnail: resolvedThumbnail || 'https://images.unsplash.com/photo-1545324418-cc1a3fa10c00?auto=format&fit=crop&w=800&q=80',
      type: 'ACADEMY_PROGRAM',
      category: resolvedCategory,
      duration: (readTime || '5 min watch').trim(),
      tags: JSON.stringify({ tab: resolvedTab, steps: cleanSteps, fileName, fileSizeBytes }),
      author_id: req.user?.id || 'admin',
      author_name: req.user?.name || 'Property Studio Secretariat',
      status: 'PUBLISHED',
      published_date: new Date().toISOString(),
      content_type: 'VIDEO',
      file_size: fileSizeBytes ? Number(fileSizeBytes) : null
    });

    res.status(201).json({
      success: true,
      program: {
        id: programId,
        title: title.trim(),
        summary: (summary || '').trim(),
        category: resolvedCategory,
        tab: resolvedTab,
        readTime: (readTime || '5 min watch').trim(),
        steps: cleanSteps,
        videoUrl: trimmedUrl || `/api/programs/${programId}/video`,
        thumbnailUrl: resolvedThumbnail,
        isVideo: true,
        fileName: fileName || '',
        fileSizeBytes: fileSizeBytes || 0,
        authorName: req.user?.name || 'Property Studio Secretariat',
        createdAt: new Date().toISOString()
      }
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to create academy video program' });
  }
});

app.delete('/api/programs/:id', requireSuperAdminOnly, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const deleted = await deleteMedia(req.params.id);
    if (!deleted) {
      res.status(404).json({ error: 'Program not found' });
      return;
    }
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to delete academy program' });
  }
});

// -----------------------------------------------------------------------------
// PS Testimonials Video API (Community Submissions with Super Admin Approval)
// -----------------------------------------------------------------------------
app.get('/api/testimonials/video', async (req: Request, res: Response): Promise<void> => {
  try {
    const isSuperAdminUser = (req as AuthenticatedRequest).user?.role === 'SUPER_ADMIN';
    const includePending = req.query.includePending === 'true' || isSuperAdminUser;

    res.setHeader('Cache-Control', 'public, max-age=5, s-maxage=15, stale-while-revalidate=60');
    const items = await getAllMedia({
      type: 'FEATURED_TESTIMONIAL_VIDEO',
      includeDrafts: includePending
    });

    const videoTestimonials = items
      .filter(item => includePending || item.status === 'PUBLISHED' || !item.status)
      .map(item => {
        let meta: any = {};
        try {
          if (item.tags) meta = JSON.parse(item.tags);
        } catch {}
        return {
          id: item.id,
          title: item.title,
          summary: item.summary,
          clientName: meta.clientName || item.author_name || 'Verified Client',
          clientRole: meta.clientRole || item.category || 'Buyer',
          location: meta.location || 'Hyderabad',
          duration: item.duration || '3:45',
          videoUrl: item.video_url || item.media_url || '',
          thumbnailUrl: item.thumbnail || '',
          status: item.status || 'PUBLISHED',
          fileName: meta.fileName || '',
          fileSizeBytes: meta.fileSizeBytes || item.file_size || 0,
          createdAt: item.created_at
        };
      });
    res.json({ success: true, videoTestimonials });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to fetch video testimonials' });
  }
});

// Submission open to everyone: Super Admin publishes immediately; community submissions default to PENDING_APPROVAL
app.post('/api/testimonials/video', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const { title, clientName, clientRole, location, summary, duration, videoUrl, thumbnailUrl, fileSizeBytes, fileName } = req.body || {};
    if (!title || typeof title !== 'string' || !title.trim()) {
      res.status(400).json({ error: 'Title is required for video testimonial.' });
      return;
    }

    const trimmedUrl = String(videoUrl || '').trim();
    if (!trimmedUrl && !fileSizeBytes && !fileName) {
      res.status(400).json({ error: 'Either a video link URL or a direct video upload file is required.' });
      return;
    }

    // Direct Video Upload: Enforce 700MB maximum limit
    const MAX_TESTIMONIAL_VIDEO_SIZE = 700 * 1024 * 1024; // 700 MB
    if (fileSizeBytes && Number(fileSizeBytes) > MAX_TESTIMONIAL_VIDEO_SIZE) {
      res.status(400).json({
        error: `Video file exceeds maximum size limit of 700 MB (provided: ${(Number(fileSizeBytes) / (1024 * 1024)).toFixed(1)} MB).`
      });
      return;
    }

    let resolvedThumbnail = (thumbnailUrl || '').trim();
    if (!resolvedThumbnail && trimmedUrl) {
      const yt = parseYouTubeUrl(trimmedUrl);
      if (yt.isValid && yt.thumbnailUrl) {
        resolvedThumbnail = yt.maxResThumbnailUrl || yt.thumbnailUrl;
      }
    }

    const testId = `vid_test_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const resolvedClientName = String(clientName || req.user?.name || 'Community Member').trim();
    const resolvedClientRole = String(clientRole || req.user?.role || 'Buyer').trim();
    const resolvedLocation = String(location || 'Hyderabad').trim();
    const resolvedDuration = String(duration || '3:45').trim();

    // Super Admin submissions go live immediately; all other roles/visitors require Super Admin approval
    const isSuperAdmin = req.user?.role === 'SUPER_ADMIN';
    const submissionStatus = isSuperAdmin ? 'PUBLISHED' : 'PENDING_APPROVAL';

    await createMedia({
      id: testId,
      title: title.trim(),
      summary: (summary || '').trim(),
      video_url: trimmedUrl || `/api/testimonials/video/${testId}/video`,
      media_url: trimmedUrl || `/api/testimonials/video/${testId}/video`,
      thumbnail: resolvedThumbnail || 'https://images.unsplash.com/photo-1545324418-cc1a3fa10c00?auto=format&fit=crop&w=800&q=80',
      type: 'FEATURED_TESTIMONIAL_VIDEO',
      category: resolvedClientRole,
      duration: resolvedDuration,
      tags: JSON.stringify({
        clientName: resolvedClientName,
        clientRole: resolvedClientRole,
        location: resolvedLocation,
        fileName,
        fileSizeBytes
      }),
      author_id: req.user?.id || 'guest',
      author_name: resolvedClientName,
      status: submissionStatus,
      published_date: isSuperAdmin ? new Date().toISOString() : null,
      content_type: 'VIDEO',
      file_size: fileSizeBytes ? Number(fileSizeBytes) : null
    });

    res.status(201).json({
      success: true,
      isPending: !isSuperAdmin,
      message: isSuperAdmin
        ? 'Video testimonial published live on the website.'
        : 'Video testimonial submitted successfully! It will appear on the website once approved by Super Admin.',
      videoTestimonial: {
        id: testId,
        title: title.trim(),
        summary: (summary || '').trim(),
        clientName: resolvedClientName,
        clientRole: resolvedClientRole,
        location: resolvedLocation,
        duration: resolvedDuration,
        videoUrl: trimmedUrl || `/api/testimonials/video/${testId}/video`,
        thumbnailUrl: resolvedThumbnail,
        status: submissionStatus,
        fileName: fileName || '',
        fileSizeBytes: fileSizeBytes || 0,
        createdAt: new Date().toISOString()
      }
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to create video testimonial' });
  }
});

// Super Admin Approval Endpoint to make a video testimonial live
app.patch('/api/testimonials/video/:id/approve', requireSuperAdminOnly, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const updated = await updateMedia(req.params.id, {
      status: 'PUBLISHED',
      published_date: new Date().toISOString()
    });
    if (!updated) {
      res.status(404).json({ error: 'Video testimonial not found' });
      return;
    }
    res.json({ success: true, message: 'Video testimonial approved and live on website.' });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to approve video testimonial' });
  }
});

// Super Admin Rejection Endpoint
app.patch('/api/testimonials/video/:id/reject', requireSuperAdminOnly, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const updated = await updateMedia(req.params.id, {
      status: 'REJECTED'
    });
    if (!updated) {
      res.status(404).json({ error: 'Video testimonial not found' });
      return;
    }
    res.json({ success: true, message: 'Video testimonial rejected.' });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to reject video testimonial' });
  }
});

app.delete('/api/testimonials/video/:id', requireSuperAdminOnly, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const deleted = await deleteMedia(req.params.id);
    if (!deleted) {
      res.status(404).json({ error: 'Video testimonial not found' });
      return;
    }
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to delete video testimonial' });
  }
});

// -----------------------------------------------------------------------------
// PS Text / Comment Testimonials API (Community Submissions with Super Admin Approval)
// -----------------------------------------------------------------------------
app.get('/api/testimonials', async (req: Request, res: Response): Promise<void> => {
  try {
    const isSuperAdminUser = (req as AuthenticatedRequest).user?.role === 'SUPER_ADMIN';
    const includePending = req.query.includePending === 'true' || isSuperAdminUser;

    res.setHeader('Cache-Control', 'public, max-age=5, s-maxage=15, stale-while-revalidate=60');
    const items = await getAllMedia({
      type: 'TEXT_TESTIMONIAL',
      includeDrafts: includePending
    });

    const testimonials = items
      .filter(item => includePending || item.status === 'PUBLISHED' || !item.status)
      .map(item => {
        let meta: any = {};
        try {
          if (item.tags) meta = JSON.parse(item.tags);
        } catch {}
        return {
          id: item.id,
          name: item.title,
          role: item.category || 'Buyer',
          location: meta.location || 'Hyderabad',
          rating: Number(meta.rating) || 5,
          content: item.summary,
          isVerified: true,
          helpfulCount: item.views || 1,
          date: item.created_at ? new Date(item.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : 'Recently',
          status: item.status || 'PUBLISHED'
        };
      });

    res.json({ success: true, testimonials });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to fetch testimonials' });
  }
});

app.post('/api/testimonials', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const { name, role, location, rating, content } = req.body || {};
    if (!name || typeof name !== 'string' || !name.trim()) {
      res.status(400).json({ error: 'Name is required for testimonial.' });
      return;
    }
    if (!content || typeof content !== 'string' || !content.trim()) {
      res.status(400).json({ error: 'Testimonial content is required.' });
      return;
    }

    const isSuperAdmin = req.user?.role === 'SUPER_ADMIN';
    const submissionStatus = isSuperAdmin ? 'PUBLISHED' : 'PENDING_APPROVAL';
    const testId = `test_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;

    await createMedia({
      id: testId,
      title: name.trim(),
      summary: content.trim(),
      video_url: '',
      thumbnail: '',
      duration: '',
      type: 'TEXT_TESTIMONIAL',
      category: (role || 'Buyer').trim(),
      tags: JSON.stringify({
        location: (location || 'Hyderabad').trim(),
        rating: Number(rating) || 5
      }),
      author_id: req.user?.id || 'guest',
      author_name: name.trim(),
      status: submissionStatus,
      published_date: isSuperAdmin ? new Date().toISOString() : null
    });

    res.status(201).json({
      success: true,
      isPending: !isSuperAdmin,
      message: isSuperAdmin
        ? 'Testimonial published live on the website!'
        : 'Testimonial submitted! It will appear on the website once approved by Super Admin.',
      testimonial: {
        id: testId,
        name: name.trim(),
        role: (role || 'Buyer').trim(),
        location: (location || 'Hyderabad').trim(),
        rating: Number(rating) || 5,
        content: content.trim(),
        isVerified: true,
        helpfulCount: 1,
        date: 'Just now',
        status: submissionStatus
      }
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to create testimonial' });
  }
});

app.patch('/api/testimonials/:id/approve', requireSuperAdminOnly, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const updated = await updateMedia(req.params.id, {
      status: 'PUBLISHED',
      published_date: new Date().toISOString()
    });
    if (!updated) {
      res.status(404).json({ error: 'Testimonial not found' });
      return;
    }
    res.json({ success: true, message: 'Testimonial approved and live on website.' });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to approve testimonial' });
  }
});

app.patch('/api/testimonials/:id/reject', requireSuperAdminOnly, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const updated = await updateMedia(req.params.id, {
      status: 'REJECTED'
    });
    if (!updated) {
      res.status(404).json({ error: 'Testimonial not found' });
      return;
    }
    res.json({ success: true, message: 'Testimonial rejected.' });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to reject testimonial' });
  }
});

app.delete('/api/testimonials/:id', requireSuperAdminOnly, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const deleted = await deleteMedia(req.params.id);
    if (!deleted) {
      res.status(404).json({ error: 'Testimonial not found' });
      return;
    }
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to delete testimonial' });
  }
});

app.get('/api/health', async (_req: Request, res: Response): Promise<void> => {
  try {
    const report = await buildHealthReport();
    res.status(report.httpStatus).json(report.body);
  } catch (err) {
    console.error('[Property Studio] Health report failed:', redactDatabaseError(err instanceof Error ? err.message : 'health failed'));
    res.status(503).json({
      status: 'UNAVAILABLE',
      authoritativeDatabase: 'unconfigured',
      sqliteFallback: false,
      database: { connected: false, schemaReady: false, missingTables: [], code: 'DATABASE_STARTUP_FAILED' }
    });
  }
});

// ==============================================================================
// EMAIL NOTIFICATION PREFERENCES & UNSUBSCRIBE ROUTES
// ==============================================================================

app.get('/api/notifications/preferences', requireAuth, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const preferences = await getUserNotificationPreferences(req.user.id);
    res.json({ success: true, preferences });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to fetch preferences' });
  }
});

app.put('/api/notifications/preferences', requireAuth, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const { communityReplies, mentionsReactions, followedDiscussions, joinedCommunityActivity, propertyRequirements, platformAnnouncements } = req.body || {};
    const updated = await updateUserNotificationPreferences(req.user.id, {
      communityReplies,
      mentionsReactions,
      followedDiscussions,
      joinedCommunityActivity,
      propertyRequirements,
      platformAnnouncements
    });
    res.json({ success: true, preferences: updated });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to update preferences' });
  }
});

app.get('/api/notifications/unsubscribe', async (req: Request, res: Response): Promise<void> => {
  try {
    const token = String(req.query?.token || '').trim();
    if (!token) {
      res.status(400).json({ error: 'Unsubscribe token is required.' });
      return;
    }
    const record = await getPreferencesByUnsubscribeToken(token);
    if (!record) {
      res.status(404).json({ error: 'Invalid or expired unsubscribe token.' });
      return;
    }
    res.json({
      success: true,
      user: { name: record.name, email: record.email },
      preferences: record.preferences
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/notifications/unsubscribe', async (req: Request, res: Response): Promise<void> => {
  try {
    const { token, category, all } = req.body || {};
    if (!token) {
      res.status(400).json({ error: 'Unsubscribe token is required.' });
      return;
    }
    const record = await getPreferencesByUnsubscribeToken(token);
    if (!record) {
      res.status(404).json({ error: 'Invalid or expired unsubscribe token.' });
      return;
    }
    let updates: any = {};
    if (all) {
      updates = {
        communityReplies: false,
        mentionsReactions: false,
        followedDiscussions: false,
        joinedCommunityActivity: false,
        propertyRequirements: false,
        platformAnnouncements: false
      };
    } else if (category) {
      updates[category] = false;
    }
    const updated = await updateUserNotificationPreferences(record.userId, updates);
    res.json({ success: true, preferences: updated, message: 'Notification preferences updated successfully.' });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

registerPlatformRoutes(app, { requireAuth, requireAdmin, requireUnrestricted });

// Central JSON error handler for all /api routes to prevent HTML error responses
app.use('/api', (err: any, _req: Request, res: Response, _next: NextFunction) => {
  console.error('[Property Studio] API error:', redactDatabaseError(err?.message || 'Internal error'));
  if (res.headersSent) return;
  if (err?.type === 'entity.too.large' || err?.status === 413) {
    res.status(413).json({ error: 'Image file must be 2MB or smaller.', code: 'ENTITY_TOO_LARGE' });
    return;
  }
  if (err instanceof SyntaxError && 'body' in err) {
    res.status(400).json({ error: 'Invalid JSON payload.', code: 'INVALID_JSON' });
    return;
  }
  const status = typeof err?.status === 'number' && err.status >= 400 && err.status < 600 ? err.status : 500;
  const message = err?.message && !/postgres|sqlite|constraint|syntax error|select |insert /i.test(err.message)
    ? err.message
    : 'The server could not complete that request.';
  res.status(status).json({ error: message, code: err?.code || 'SERVER_ERROR' });
});

app.use('/api', (_req: Request, res: Response) => {
  res.status(404).json({ error: 'Not found' });
});

// ==============================================================================
// VITE DEV SERVER & PRODUCTION STATIC SERVING
// ==============================================================================

async function start() {
  // Ensure database initialization executes and verifies authoritative engine
  try {
    await initDatabase();
  } catch (err: any) {
    console.error('[Property Studio] FATAL: Authoritative database initialization failed:', err);
    process.exit(1);
  }

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (req: Request, res: Response) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'Not found' });
        return;
      }
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa'
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[Property Studio] Live server running on http://0.0.0.0:${PORT}`);
    if (isPostgresAuthoritative()) {
      console.log(`[Property Studio] Authoritative engine: PostgreSQL (Neon / Managed Pooling Active)`);
    } else {
      console.log(`[Property Studio] Authoritative engine: SQLite (Local Development Persistence)`);
    }
  });
}

const entry = process.argv[1] || '';
if (entry.endsWith('server.ts') || entry.endsWith('server.js') || entry.endsWith('index.mjs')) {
  start().catch(err => {
    console.error('[Property Studio] Failed to start server:', err);
    process.exit(1);
  });
}

export { app, initDatabase, expressPathForHostedRequest, createHostedApiHandler };
