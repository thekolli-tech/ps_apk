import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { checkPostgresHealth, checkSchemaReadiness, ensurePostgresAdditiveSchema } from './postgres.ts';
import { applySqliteAdditiveSchema } from './platformSchema.ts';
import { OTP_RESEND_COOLDOWN_MS, OTP_TTL_MS, OtpCooldownError, generateOtpCode, sealOtp } from './otpCrypto.ts';
import { claimOtpProofSync, type SyncOtpClaimRunner } from './otpClaim.ts';
import { canonicalOtpTarget } from './otpTarget.ts';
import { isUniqueEmailError, RegistrationRejected } from './registrationError.ts';
import { indianNationalDigits, storedPhoneMatches, normalizeIndianMobile } from '../shared/indianMobile.ts';
import { communitySearchLikePattern } from '../shared/communityEngagement.ts';
import {
  pgFindUserByEmail,
  pgFindUserById,
  pgGetActiveDeveloperCount,
  pgGetAllUsers,
  pgCreateUser,
  pgUpdateUser,
  pgUpdateUserRole,
  pgDeleteUser,
  pgSuspendUser,
  pgChangePassword,
  pgResetPassword,
  pgUpdateLastLogin,
  pgRecoverDeveloperAccount,
  pgBootstrapProductionAccounts,
  pgCreateSession,
  pgGetSession,
  pgRevokeSession,
  pgRevokeAllUserSessions,
  pgGenerateOtp,
  pgVerifyOtp,
  pgMarkPhoneOtpVerifiedByProvider,
  pgFindUserByPhone,
  pgAssociateVerifiedPhone,
  pgIsTargetVerified,
  pgRegisterVerifiedUser,
  pgCreateAuditLog,
  pgGetAuditLogs,
  pgGetActivityGrowthData,
  pgGetAllPosts,
  pgGetPostById,
  pgCastCommunityVote,
  pgToggleCommunityFollow,
  pgToggleBookmarkPost,
  pgGetUserBookmarkedPostIds,
  pgToggleFollowUser,
  pgGetUserFollowStats,
  pgGetUserFollowedUserIds,
  pgVoteCommunityPoll,
  pgCheckDuplicateQuestion,
  pgGetUserPublicProfile,
  pgCommunityEngagement,
  pgProfessionsByUserId,
  pgUpdateProfileFields,
  pgCompleteUserProfile,
  pgCreatePost,
  pgUpdatePost,
  pgDeletePost,
  pgRequestPostDeletion,
  pgApprovePostDeletion,
  pgRejectPostDeletion,
  pgGetPostDeletionRequests,
  pgPinPost,
  pgUpvotePost,
  pgTogglePostLike,
  pgIsPostLikedByUser,
  pgGetUserLikedPostIds,
  pgGetCommentById,
  pgGetCommentsForPost,
  pgCreateComment,
  pgUpdateComment,
  pgDeleteComment,
  pgRestoreComment,
  pgGetActiveCommunityMemberIds,
  pgToggleCommentLike,
  pgGetUserLikedCommentIds,
  pgGetRepliesForPost,
  pgAddReply,
  pgDeleteReply,
  pgCreateModerationReport,
  pgGetAllModerationReports,
  pgResolveModerationReport,
  pgCreateNotification,
  pgGetUserNotifications,
  pgGetUnreadNotificationCount,
  pgMarkNotificationRead,
  pgMarkAllNotificationsRead,
  pgGetSuperAdminUserIds,
  pgRecordCommunityEvent,
  pgGetCommunityEventsSince,
  pgEnsureInitialCommunities,
  pgGetAllCommunities,
  pgGetCommunityById,
  pgCreateCommunity,
  pgUpdateCommunity,
  pgUpdateCommunityStatus,
  pgDeleteCommunity,
  pgJoinCommunity,
  pgLeaveCommunity,
  pgGetCommunityMembership,
  pgListCommunityMembers,
  pgUpdateCommunityMemberStatus,
  pgUpdateCommunityMemberRole,
  pgRemoveCommunityMember,
  pgGetUserJoinedCommunities,
  pgCanUserViewCommunityPosts,
  pgCanUserPostInCommunity,
  pgToggleDiscussionRepost,
  pgGetUserDiscussionReposts,
  pgGetAllMedia,
  pgGetMediaById,
  pgCreateMedia,
  pgUpdateMedia,
  pgDeleteMedia,
  pgPublishMedia,
  pgArchiveMedia,
  pgCreateStudioBroadcast,
  pgGetStudioBroadcastById,
  pgGetAllStudioBroadcasts,
  pgUpdateStudioBroadcast,
  pgStartStudioBroadcast,
  pgEndStudioBroadcast,
  pgPublishBroadcastReplay,
  pgDeleteStudioBroadcast,
  pgToggleMediaLike,
  pgSetMediaReaction,
  pgAddMediaComment,
  pgGetMediaComments,
  pgRecordMediaShare,
  pgToggleMediaRepost,
  pgGetMediaEngagement,
  pgGetUserReposts,
  pgGetAllLeads,
  pgCreateLead,
  pgDeleteLead,
  pgGetConferenceDetails,
  pgUpdateConferenceDetails,
  pgCreateUploadIntentRecord,
  pgGetUploadIntentById,
  pgUpdateUploadIntentStatus,
  pgUpdateUploadIntentStorageKey,
  pgClaimUploadIntent,
  pgFinalizeUploadIntent,
  pgFailUploadIntent,
  pgGetStaleUploadIntents,
  pgIsStorageKeyInUse,
  pgAcquireDistributedLock,
  pgReleaseDistributedLock,
  pgRenewDistributedLock,
  pgGetUserNotificationPreferences,
  pgUpdateUserNotificationPreferences,
  pgGetPreferencesByUnsubscribeToken,
  pgRecordEmailNotification,
  pgGetEmailNotificationByEvent,
  pgUpdateEmailNotificationStatus,
  pgGetPendingEmailNotifications,
  pgGetPostFollowerUserIds,
  pgFindUserByMention
} from './postgresRepo.ts';

import type {
  UserNotificationPreferences,
  DbEmailNotification,
  CreateEmailNotificationInput,
  ActivityBucket,
  ActivityGrowthData
} from './postgresRepo.ts';

export type {
  UserNotificationPreferences,
  DbEmailNotification,
  CreateEmailNotificationInput,
  ActivityBucket,
  ActivityGrowthData
};

type SqliteDatabase = import('node:sqlite').DatabaseSync;

const DATA_DIR = path.resolve(process.cwd(), 'data');
let sqliteDb: SqliteDatabase | null = null;

/**
 * Returns true if managed PostgreSQL is designated as authoritative via DATABASE_URL.
 * When true, silent SQLite fallback is strictly prohibited.
 */
export function isPostgresAuthoritative(): boolean {
  return Boolean(process.env.DATABASE_URL);
}

/** SQLite is available only as an explicit local-development database. */
export function isSqliteExplicit(): boolean {
  return !process.env.DATABASE_URL && process.env.DB_ENGINE === 'sqlite' && process.env.NODE_ENV !== 'production';
}

export function getSqliteDb(): SqliteDatabase {
  if (process.env.DATABASE_URL) {
    throw new Error('Refusing to open SQLite while DATABASE_URL is configured. PostgreSQL is authoritative and SQLite fallback is disabled.');
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Production refuses to open SQLite. Set DATABASE_URL for Neon PostgreSQL.');
  }
  if (process.env.DB_ENGINE !== 'sqlite') {
    throw new Error('SQLite is disabled. Set DATABASE_URL for PostgreSQL, or DB_ENGINE=sqlite for an explicit local-development database. Silent SQLite fallback is not allowed.');
  }
  if (!sqliteDb) {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    let dbFile = process.env.SQLITE_PATH || path.join(DATA_DIR, 'propertystudio.db');
    if (process.platform === 'win32' && dbFile.startsWith('/tmp/')) {
      const os = (process.getBuiltinModule ? process.getBuiltinModule('node:os') : null) as typeof import('node:os') | null;
      dbFile = path.join(os?.tmpdir?.() || process.env.TEMP || 'C:\\temp', path.basename(dbFile));
    }
    const dbDir = path.dirname(dbFile);
    if (!fs.existsSync(dbDir)) {
      try { fs.mkdirSync(dbDir, { recursive: true }); } catch {}
    }
    // A static import would evaluate node:sqlite while the Neon bundle loads.
    // import() is asynchronous, and SQLite callers are synchronous, so the
    // builtin is loaded here only after the checks above have passed.
    const sqlite = process.getBuiltinModule('node:' + 'sqlite') as typeof import('node:sqlite');
    sqliteDb = new sqlite.DatabaseSync(dbFile);
    try {
      sqliteDb.exec('PRAGMA journal_mode = WAL;');
      sqliteDb.exec('PRAGMA busy_timeout = 5000;');
      sqliteDb.exec('PRAGMA synchronous = NORMAL;');
      sqliteDb.exec('PRAGMA cache_size = -64000;');
      sqliteDb.exec('PRAGMA temp_store = MEMORY;');
    } catch {}
  }
  return sqliteDb;
}

export const db: SqliteDatabase = new Proxy({} as SqliteDatabase, {
  get(_target, prop) {
    const real = getSqliteDb() as any;
    const value = real[prop];
    return typeof value === 'function' ? value.bind(real) : value;
  }
});

// ==============================================================================
// TYPE DEFINITIONS
// ==============================================================================

export type UserRole =
  | 'DEVELOPER'
  | 'SUPER_ADMIN'
  | 'COMMUNITY_MODERATOR'
  | 'CONTENT_CREATOR'
  | 'PROPERTY_ADMIN'
  | 'AGENT'
  | 'PROPERTY_SEEKER'
  | 'LAND_OWNER'
  | 'LANDOWNER'
  | 'CHANNEL_PARTNER'
  | 'RESELLER'
  | 'RERA_AGENT'
  | 'REAL_ESTATE_MEDIA'
  | 'RERA_CONSULTANCY'
  | 'NON_RERA_BROKER'
  | 'SALES_PROFESSIONAL'
  | 'TRADER_INVESTOR'
  | 'VENDOR'
  | 'ARCHITECT_ENGINEER'
  | 'INTERIOR_DESIGNER'
  | 'INFLUENCER'
  | 'DIGITAL_MARKETER';

export interface DbUser {
  id: string;
  public_id: string;
  name: string;
  email: string;
  phone: string;
  role: UserRole;
  avatar: string;
  organization: string;
  company?: string | null;
  town_city: string | null;
  profession: string | null;
  interests?: string | null;
  wallet_balance: number;
  is_verified: number;
  email_verified: number;
  phone_verified: number;
  account_status: 'ACTIVE' | 'SUSPENDED' | 'DISABLED' | 'RESTRICTED';
  is_restricted?: number;
  restricted_reason?: string | null;
  preferred_language?: string | null;
  must_change_password: number;
  assigned_properties: string; // JSON
  password_hash: string;
  salt: string;
  last_login_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface DbSession {
  id: string; // Token hash
  user_id: string;
  expires_at: number;
  is_revoked: number;
  user_agent?: string;
  ip_address?: string;
  created_at: string;
}

export interface DbOtp {
  id: string;
  target: string;
  type: 'EMAIL_VERIFICATION' | 'PHONE_VERIFICATION' | 'PASSWORD_RESET' | 'PASSWORD_CHANGE' | string | 'PASSWORD_CHANGE' | string | 'PASSWORD_CHANGE' | string;
  otp_hash: string;
  otp_raw?: string;
  expires_at: number;
  attempt_count: number;
  is_verified: number;
  consumed_at?: string | null;
  created_at: string;
}

export interface DbAuditLog {
  id: string;
  actor_id: string;
  actor_email: string;
  actor_role: string;
  action: string;
  target_id?: string;
  target_email?: string;
  details?: string;
  ip_address?: string;
  status: 'SUCCESS' | 'FAILED';
  created_at: string;
}

export interface DbCommunity {
  id: string;
  name: string;
  slug: string;
  description: string;
  category: string;
  location: string;
  created_by_id: string;
  created_by_name: string;
  status: 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED';
  rejection_reason: string;
  member_count: number;
  icon: string;
  banner_image: string;
  rules: string;
  visibility?: 'PUBLIC' | 'PRIVATE';
  membership_status?: 'NONE' | 'PENDING' | 'ACTIVE' | 'REJECTED';
  membership_role?: 'CREATOR' | 'MODERATOR' | 'MEMBER';
  created_at: string;
  updated_at: string;
}

export interface DbCommunityMember {
  id: string;
  community_id: string;
  user_id: string;
  role: 'CREATOR' | 'MODERATOR' | 'MEMBER';
  status: 'ACTIVE' | 'PENDING' | 'REJECTED';
  created_at: string;
  updated_at: string;
  user_name?: string;
  user_email?: string;
  user_avatar?: string;
  user_profession?: string;
  user_role?: string;
}

export interface DbCommunityPostRepost {
  id: string;
  post_id: string;
  user_id: string;
  user_name?: string;
  note?: string;
  created_at: string;
}

export interface DbUserDiscussionRepostItem {
  repostId: string;
  postId: string;
  repostedAt: string;
  note?: string;
  title: string;
  content: string;
  topic: string;
  authorId: string;
  authorName: string;
  authorRole: string;
  authorProfession?: string;
  communityId?: string;
  communityName?: string;
  upvotes: number;
  commentsCount: number;
  shareUrl: string;
}

export interface DbCommunityPost {
  id: string;
  author_id?: string;
  author_name: string;
  author_role: string;
  community_id?: string;
  community_name?: string;
  property_id?: string;
  property_name?: string;
  topic: string;
  title: string;
  content: string;
  links: string; // JSON array of { title, url }
  attachments: string; // JSON array of { type, url, name }
  media_type: 'POST' | 'PODCAST' | 'VIDEO';
  media_url?: string;
  thumbnail_url?: string;
  duration?: string;
  post_type?: string;
  visibility?: string;
  poll_options?: string;
  poll_votes?: string;
  ama_host_name?: string | null;
  ama_host_role?: string | null;
  ama_status?: string | null;
  ama_start_time?: string | null;
  ama_end_time?: string | null;
  status: string;
  upvotes: number;
  comments_count: number;
  is_pinned: number;
  is_flagged: number;
  rejection_reason?: string | null;
  deletion_status?: string | null;
  deletion_reason?: string | null;
  deletion_requested_at?: string | null;
  deletion_requested_by?: string | null;
  deletion_reviewed_at?: string | null;
  deletion_reviewed_by?: string | null;
  deletion_rejection_reason?: string | null;
  previous_status?: string | null;
  created_at: string;
  updated_at: string;
}

export interface DbPostLike {
  id: string;
  post_id: string;
  user_id: string;
  created_at: string;
}

export interface DbCommunityComment {
  id: string;
  post_id: string;
  parent_id?: string | null;
  author_id: string;
  author_name: string;
  author_role: string;
  author_avatar?: string | null;
  content: string;
  likes_count: number;
  is_ama_answer?: number;
  is_deleted?: number;
  deleted_at?: string | null;
  deleted_by?: string | null;
  original_content?: string | null;
  created_at: string;
  updated_at: string;
}

export interface DbCommentLike {
  id: string;
  comment_id: string;
  user_id: string;
  created_at: string;
}

export interface DbModerationReport {
  id: string;
  reporter_id: string;
  reporter_name: string;
  target_type: 'POST' | 'COMMENT';
  target_id: string;
  reason: string;
  status: 'PENDING' | 'RESOLVED' | 'DISMISSED';
  reviewed_by?: string;
  resolution_notes?: string;
  created_at: string;
  updated_at: string;
}

export interface DbNotification {
  id: string;
  user_id: string;
  actor_id: string;
  actor_name: string;
  type: 'COMMENT' | 'REPLY' | 'LIKE' | 'MODERATION' | 'SYSTEM' | 'FOLLOW';
  title: string;
  message: string;
  link_url?: string;
  is_read: number;
  created_at: string;
}

export interface DbCommunityEvent {
  id: string;
  event_type: string;
  payload: string; // JSON
  target_user_id?: string | null;
  created_at: string;
}

export interface DbCommunityReply {
  id: string;
  post_id: string;
  author_id?: string;
  author_name: string;
  author_role: string;
  is_verified_builder: number;
  content: string;
  created_at: string;
}

export interface DbMediaUploadIntent {
  id: string;
  user_id: string;
  storage_key: string;
  storage_provider: string;
  expected_mime_type: string;
  expected_file_size: number;
  media_category: 'VIDEO' | 'AUDIO' | 'IMAGE';
  status: 'PENDING' | 'UPLOADING' | 'COMPLETED' | 'EXPIRED' | 'FAILED';
  expires_at: string;
  completed_at?: string | null;
  session_uri_enc?: string | null;
  client_checksum?: string | null;
  verified_checksum?: string | null;
  magic_bytes_verified?: boolean;
  failure_reason?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface DbMediaItem {
  id: string;
  title: string;
  summary: string;
  video_url: string;
  thumbnail: string;
  type: string;
  duration: string;
  views: number;
  author_name: string;
  created_at: string;
  status?: string;
  category?: string;
  tags?: string;
  episode_title?: string;
  episode_number?: string;
  host?: string;
  guest?: string;
  guest_title?: string;
  published_date?: string;
  audio_url?: string;
  media_url?: string;
  file_size?: number;
  mime_type?: string;
  storage_provider?: string;
  storage_key?: string;
  author_id?: string;
  updated_at?: string;
  broadcast_status?: string;
  scheduled_start_time?: string;
  actual_start_time?: string;
  end_time?: string;
  replay_url?: string;
  provider_video_id?: string;
  content_type?: string;
}

export interface DbStudioBroadcast {
  id: string;
  title: string;
  description: string;
  poster_url: string;
  scheduled_at: string;
  started_at?: string;
  ended_at?: string;
  status: 'SCHEDULED' | 'LIVE' | 'ENDED' | 'REPLAY_AVAILABLE' | 'ARCHIVED';
  stream_url?: string;
  replay_url?: string;
  ingest_url?: string;
  stream_key?: string;
  provider: string;
  viewer_count: number;
  recording_enabled: number;
  created_by?: string;
  created_at: string;
  updated_at: string;
}

export interface DbMediaComment {
  id: string;
  media_id: string;
  parent_id?: string | null;
  user_id: string;
  author_name: string;
  author_role?: string;
  author_avatar?: string;
  text: string;
  created_at: string;
}

export interface DbMediaEngagement {
  mediaId: string;
  likesCount: number;
  hasLiked: boolean;
  reactionsCount: number;
  userReaction: string | null;
  commentsCount: number;
  sharesCount: number;
  repostsCount: number;
  hasReposted: boolean;
}

export interface DbUserRepostItem {
  repostId: string;
  mediaId: string;
  repostedAt: string;
  note?: string;
  title: string;
  summary: string;
  videoUrl: string;
  thumbnail: string;
  type: string;
  duration: string;
  views: number;
  originalCreator: string;
}

export const DEFAULT_MEDIA_ITEMS: DbMediaItem[] = [];

export interface DbBuyerLead {
  id: string;
  name: string;
  phone: string;
  email: string;
  budget: string;
  property_type: string;
  micro_market: string;
  tier: 'STANDARD' | 'PREMIUM' | 'HNI';
  price: number;
  requirements: string;
  status: string;
  created_at: string;
}

export interface DbConferenceDetails {
  id: string;
  title: string;
  subtitle: string;
  date: string;
  time: string;
  stream_url: string;
  status: string;
  agenda: string; // JSON
  updated_at: string;
}

// ==============================================================================
// PASSWORD & CRYPTOGRAPHIC UTILITIES
// ==============================================================================

export function hashPassword(password: string, salt = crypto.randomBytes(16).toString('hex')): { hash: string; salt: string } {
  const hash = crypto.pbkdf2Sync(password, salt, 100000, 64, 'sha512').toString('hex');
  return { hash, salt };
}

export function verifyPassword(password: string, hash: string, salt: string): boolean {
  if (!password || !hash || !salt) return false;
  try {
    const verifyHash = crypto.pbkdf2Sync(password, salt, 100000, 64, 'sha512').toString('hex');
    const a = Buffer.from(hash, 'hex');
    const b = Buffer.from(verifyHash, 'hex');
    if (a.length !== b.length || a.length === 0) return false;
    return crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

// ==============================================================================
// ROLE & ACCESS CONTROL HIERARCHY
// ==============================================================================

export function canActorModifyRole(
  actorRole: UserRole,
  targetCurrentRole: UserRole,
  targetNewRole: UserRole,
  isTargetSelf: boolean,
  activeDeveloperCount: number
): { allowed: boolean; reason?: string } {
  if (actorRole !== 'DEVELOPER' && actorRole !== 'SUPER_ADMIN') {
    return { allowed: false, reason: 'Unauthorized: Only platform administrators can change user roles.' };
  }

  if (isTargetSelf) {
    return { allowed: false, reason: 'Security policy: You cannot modify your own role assignment.' };
  }

  if (actorRole === 'SUPER_ADMIN' && targetCurrentRole === 'DEVELOPER') {
    return { allowed: false, reason: 'Access Denied: Super Admins cannot modify, demote, or revoke Developer accounts.' };
  }

  if (actorRole === 'SUPER_ADMIN' && targetNewRole === 'DEVELOPER') {
    return { allowed: false, reason: 'Access Denied: Only platform Developers can grant the Developer role.' };
  }

  if (actorRole === 'SUPER_ADMIN' && (targetNewRole === 'SUPER_ADMIN' || targetCurrentRole === 'SUPER_ADMIN')) {
    return { allowed: false, reason: 'Access Denied: Only platform Developers can grant or revoke Super Admin privileges.' };
  }

  if (targetCurrentRole === 'DEVELOPER' && targetNewRole !== 'DEVELOPER' && activeDeveloperCount <= 1) {
    return { allowed: false, reason: 'Lockout Prevention: Cannot demote the last remaining platform Developer account.' };
  }

  return { allowed: true };
}

export function canActorDisableOrDeleteUser(
  actorRole: UserRole,
  targetCurrentRole: UserRole,
  isTargetSelf: boolean,
  activeDeveloperCount: number
): { allowed: boolean; reason?: string } {
  if (actorRole !== 'DEVELOPER' && actorRole !== 'SUPER_ADMIN') {
    return { allowed: false, reason: 'Unauthorized: Administrator privileges required.' };
  }

  if (isTargetSelf) {
    return { allowed: false, reason: 'Security policy: You cannot disable or delete your own active account.' };
  }

  if (actorRole === 'SUPER_ADMIN' && targetCurrentRole === 'DEVELOPER') {
    return { allowed: false, reason: 'Access Denied: Super Admins cannot disable, suspend, or delete Developer accounts.' };
  }

  if (actorRole === 'SUPER_ADMIN' && targetCurrentRole === 'SUPER_ADMIN') {
    return { allowed: false, reason: 'Access Denied: Only platform Developers can disable, suspend, or delete Super Admin accounts.' };
  }

  if (targetCurrentRole === 'DEVELOPER' && activeDeveloperCount <= 1) {
    return { allowed: false, reason: 'Lockout Prevention: Cannot disable or delete the last remaining platform Developer account.' };
  }

  return { allowed: true };
}

export function canActorRestrictUser(
  actorRole: UserRole,
  targetCurrentRole: UserRole,
  isTargetSelf: boolean
): { allowed: boolean; reason?: string } {
  if (actorRole !== 'DEVELOPER' && actorRole !== 'SUPER_ADMIN') {
    return { allowed: false, reason: 'Unauthorized: Administrator privileges required.' };
  }

  if (isTargetSelf) {
    return { allowed: false, reason: 'Security policy: You cannot restrict your own account.' };
  }

  if (targetCurrentRole === 'DEVELOPER') {
    return { allowed: false, reason: 'Access Denied: Super Admins and administrators cannot restrict Developer accounts.' };
  }

  if (actorRole === 'SUPER_ADMIN' && targetCurrentRole === 'SUPER_ADMIN') {
    return { allowed: false, reason: 'Access Denied: Super Admins can only restrict regular user accounts.' };
  }

  return { allowed: true };
}

// ==============================================================================
// DATABASE INITIALIZATION & MIGRATIONS
// ==============================================================================

let dbInitPromise: Promise<void> | null = null;

export async function initDatabase(): Promise<void> {
  if (dbInitPromise) return dbInitPromise;
  dbInitPromise = (async () => {
    if (process.env.NODE_ENV === 'production' && !process.env.DATABASE_URL) {
      throw new Error('Production startup requires DATABASE_URL. Refusing to start on SQLite or an unconfigured database.');
    }
    if (isPostgresAuthoritative()) {
      const health = await checkPostgresHealth();
      if (!health.connected) {
        throw new Error(`Authoritative PostgreSQL is unavailable (${health.failure || 'UNKNOWN'}: ${health.error || 'connection failed'}). Startup refused. SQLite fallback is disabled.`);
      }
      const schema = await checkSchemaReadiness();
      if (!schema.ready) {
        throw new Error(`PostgreSQL schema is not ready. Missing: ${schema.missing.join(', ') || 'unknown'}. Run npm run db:init. Startup does not migrate, seed, import, or bootstrap accounts.`);
      }
      await ensurePostgresAdditiveSchema();
      console.log('[Database] PostgreSQL connected and schema ready. No automatic seed, import, or account bootstrap.');
      return;
    }
    if (isSqliteExplicit()) {
      console.log('[Database] Explicit local SQLite mode. No demo seed and no privileged bootstrap.');
      sqliteInitDatabase();
      return;
    }
    throw new Error('No authoritative database configured. Set DATABASE_URL for Neon PostgreSQL. SQLite is available only when DB_ENGINE=sqlite and DATABASE_URL is unset.');
  })().catch(err => {
    dbInitPromise = null;
    throw err;
  });
  return dbInitPromise;
}

// ==============================================================================
// UNIFIED REPOSITORY DISPATCH
// ==============================================================================

export async function findUserByEmail(email: string): Promise<DbUser | null> {
  if (isPostgresAuthoritative()) return pgFindUserByEmail(email);
  return sqliteFindUserByEmail(email);
}

export async function findUserById(id: string): Promise<DbUser | null> {
  if (isPostgresAuthoritative()) return pgFindUserById(id);
  return sqliteFindUserById(id);
}

export async function getActiveDeveloperCount(): Promise<number> {
  if (isPostgresAuthoritative()) return pgGetActiveDeveloperCount();
  return sqliteGetActiveDeveloperCount();
}

export async function getAllUsers(): Promise<Array<Omit<DbUser, 'password_hash' | 'salt'> & { postCount: number }>> {
  if (isPostgresAuthoritative()) return pgGetAllUsers();
  return sqliteGetAllUsers();
}

export async function createUser(data: {
  name: string;
  email: string;
  phone?: string;
  role?: UserRole;
  avatar?: string;
  organization?: string;
  townCity?: string;
  password?: string;
  isVerified?: boolean;
  phoneVerified?: boolean;
}): Promise<DbUser> {
  if (isPostgresAuthoritative()) return pgCreateUser(data);
  return sqliteCreateUser(data);
}

export async function findUserByPhone(phone: string): Promise<DbUser | null> {
  if (isPostgresAuthoritative()) return pgFindUserByPhone(phone);
  return sqliteFindUserByPhone(phone);
}

export async function associateVerifiedPhone(userId: string, phone: string): Promise<DbUser | null> {
  if (isPostgresAuthoritative()) return pgAssociateVerifiedPhone(userId, phone);
  return sqliteAssociateVerifiedPhone(userId, phone);
}

export async function updateUser(id: string, updates: Partial<{
  name: string;
  phone: string;
  organization: string;
  avatar: string;
  wallet_balance: number;
  assigned_properties: string;
  email_verified: number;
  phone_verified: number;
}>): Promise<DbUser | null> {
  if (isPostgresAuthoritative()) return pgUpdateUser(id, updates);
  return sqliteUpdateUser(id, updates);
}

/** Updates only town/city and profession. Omitted keys are left unchanged. Role is not accepted. */
export async function updateUserProfileFields(
  id: string,
  fields: { townCity?: string | null; profession?: string | null; company?: string | null; avatar?: string | null; interests?: string[] | null; preferredLanguage?: string | null }
): Promise<DbUser | null> {
  if (isPostgresAuthoritative()) return pgUpdateProfileFields(id, fields);
  return sqliteUpdateProfileFields(id, fields);
}

/** Completes user profile registration after Google OAuth. */
export async function completeUserProfile(
  id: string,
  fields: {
    name?: string;
    role?: UserRole;
    phone?: string | null;
    organization?: string | null;
    profession?: string | null;
    company?: string | null;
    interests?: string[] | null;
    avatar?: string | null;
    townCity?: string | null;
    isVerified?: number;
  }
): Promise<DbUser | null> {
  if (isPostgresAuthoritative()) return pgCompleteUserProfile(id, fields);
  return sqliteCompleteUserProfile(id, fields);
}

export async function updateUserRole(
  actor: DbUser,
  targetUserId: string,
  newRole: UserRole
): Promise<{ success: boolean; user?: DbUser; error?: string }> {
  if (isPostgresAuthoritative()) return pgUpdateUserRole(actor, targetUserId, newRole);
  return sqliteUpdateUserRole(actor, targetUserId, newRole);
}

export async function deleteUser(
  actor: DbUser | { role: UserRole; id: string; email: string },
  targetUserId: string
): Promise<{ success: boolean; error?: string }> {
  if (isPostgresAuthoritative()) return pgDeleteUser(actor, targetUserId);
  return sqliteDeleteUser(actor, targetUserId);
}

export async function suspendUser(
  actor: DbUser,
  targetUserId: string,
  suspend: boolean
): Promise<{ success: boolean; error?: string }> {
  if (isPostgresAuthoritative()) return pgSuspendUser(actor, targetUserId, suspend);
  return sqliteSuspendUser(actor, targetUserId, suspend);
}

export async function restrictUser(
  actor: DbUser | { role: UserRole; id: string; email: string },
  targetUserId: string,
  restrict: boolean,
  reason?: string
): Promise<{ success: boolean; error?: string; user?: DbUser }> {
  if (isPostgresAuthoritative()) {
    const { pgRestrictUser } = await import('./postgresRepo.ts');
    return pgRestrictUser(actor, targetUserId, restrict, reason);
  }
  return sqliteRestrictUser(actor, targetUserId, restrict, reason);
}

export async function changePassword(userId: string, currentPass: string, newPass: string): Promise<boolean> {
  if (isPostgresAuthoritative()) return pgChangePassword(userId, currentPass, newPass);
  return sqliteChangePassword(userId, currentPass, newPass);
}

export async function resetPassword(userId: string, newPass: string): Promise<boolean> {
  if (isPostgresAuthoritative()) return pgResetPassword(userId, newPass);
  return sqliteResetPassword(userId, newPass);
}

export async function updateLastLogin(userId: string): Promise<void> {
  if (isPostgresAuthoritative()) return pgUpdateLastLogin(userId);
  sqliteUpdateLastLogin(userId);
}

export async function recoverDeveloperAccount(
  recoverySecret: string,
  newPassword: string
): Promise<{ success: boolean; error?: string }> {
  if (isPostgresAuthoritative()) return pgRecoverDeveloperAccount(recoverySecret, newPassword);
  return sqliteRecoverDeveloperAccount(recoverySecret, newPassword);
}

export async function bootstrapProductionAccounts(): Promise<void> {
  if (isPostgresAuthoritative()) return pgBootstrapProductionAccounts();
  sqliteBootstrapProductionAccounts();
}

export async function createSession(
  userId: string,
  userAgent?: string,
  ipAddress?: string
): Promise<{ token: string; session: DbSession }> {
  if (isPostgresAuthoritative()) return pgCreateSession(userId, userAgent, ipAddress);
  return sqliteCreateSession(userId, userAgent, ipAddress);
}

export async function getSession(rawToken: string): Promise<(DbSession & { user: DbUser }) | null> {
  if (isPostgresAuthoritative()) return pgGetSession(rawToken);
  return sqliteGetSession(rawToken);
}

export async function revokeSession(rawToken: string): Promise<boolean> {
  if (isPostgresAuthoritative()) return pgRevokeSession(rawToken);
  return sqliteRevokeSession(rawToken);
}

export async function revokeAllUserSessions(userId: string): Promise<boolean> {
  if (isPostgresAuthoritative()) return pgRevokeAllUserSessions(userId);
  return sqliteRevokeAllUserSessions(userId);
}

export async function discardUnconsumedOtp(
  target: string,
  type: 'EMAIL_VERIFICATION' | 'PHONE_VERIFICATION' | 'PASSWORD_RESET'
): Promise<void> {
  if (isPostgresAuthoritative()) {
    const { pgDiscardUnconsumedOtp } = await import('./postgresRepo.ts');
    await pgDiscardUnconsumedOtp(target, type);
    return;
  }
  sqliteDiscardUnconsumedOtp(target, type);
}

function sqliteDiscardUnconsumedOtp(target: string, type: string): void {
  db.prepare('DELETE FROM otps WHERE target = ? AND type = ? AND consumed_at IS NULL').run(canonicalOtpTarget(type, target), type);
}

export async function generateOtp(
  target: string,
  type: 'EMAIL_VERIFICATION' | 'PHONE_VERIFICATION' | 'PASSWORD_RESET'
): Promise<{ otp: string; expiresAt: number }> {
  if (isPostgresAuthoritative()) return pgGenerateOtp(target, type);
  return sqliteGenerateOtp(target, type);
}

export async function verifyOtp(
  target: string,
  type: 'EMAIL_VERIFICATION' | 'PHONE_VERIFICATION' | 'PASSWORD_RESET' | 'PASSWORD_CHANGE' | string,
  code: string
): Promise<boolean> {
  if (isPostgresAuthoritative()) return pgVerifyOtp(target, type, code);
  return sqliteVerifyOtp(target, type, code);
}

export async function markPhoneOtpVerifiedByProvider(
  phone: string,
  verifiedCode: string
): Promise<boolean> {
  if (isPostgresAuthoritative()) return pgMarkPhoneOtpVerifiedByProvider(phone, verifiedCode);
  return sqliteMarkPhoneOtpVerifiedByProvider(phone, verifiedCode);
}

export async function isTargetVerified(
  target: string,
  type: 'EMAIL_VERIFICATION' | 'PHONE_VERIFICATION' | 'PASSWORD_RESET'
): Promise<boolean> {
  if (isPostgresAuthoritative()) return pgIsTargetVerified(target, type);
  return sqliteIsTargetVerified(target, type);
}

export async function isPhoneTaken(phone: string): Promise<boolean> {
  const normalized = normalizeIndianMobile(phone);
  if (!normalized) return false;
  if (isPostgresAuthoritative()) {
    const { pgPhoneTaken } = await import('./postgresRepo.js');
    return pgPhoneTaken(normalized);
  }
  return sqlitePhoneTaken(normalized);
}

export async function registerVerifiedUser(data: {
  name: string;
  email: string;
  password: string;
  role: UserRole;
  phone?: string;
  organization?: string;
  townCity?: string;
  otp?: string;
  phoneOtp?: string;
  requirePhone?: boolean;
}): Promise<DbUser> {
  const payload = {
    ...data,
    townCity: data.townCity?.trim() || 'Hyderabad, Telangana, India'
  };
  if (isPostgresAuthoritative()) return pgRegisterVerifiedUser(payload);
  return sqliteRegisterVerifiedUser(payload);
}

export async function createAuditLog(entry: {
  actorId: string;
  actorEmail: string;
  actorRole: string;
  action: string;
  targetId?: string;
  targetEmail?: string;
  details?: any;
  ipAddress?: string;
  status?: 'SUCCESS' | 'FAILED';
}): Promise<DbAuditLog> {
  if (isPostgresAuthoritative()) return pgCreateAuditLog(entry);
  return sqliteCreateAuditLog(entry);
}

export async function getAuditLogs(limit = 50, offset = 0, filterAction?: string): Promise<DbAuditLog[]> {
  if (isPostgresAuthoritative()) return pgGetAuditLogs(limit, offset, filterAction);
  return sqliteGetAuditLogs(limit, offset, filterAction);
}

export async function getActivityGrowthData(period: string): Promise<ActivityGrowthData> {
  const normPeriod = (['7D', '30D', '90D', '1Y'].includes(period.toUpperCase()) ? period.toUpperCase() : '7D') as '7D' | '30D' | '90D' | '1Y';
  if (isPostgresAuthoritative()) return pgGetActivityGrowthData(normPeriod);
  return sqliteGetActivityGrowthData(normPeriod);
}

export async function getAllPosts(params?: {
  communityId?: string;
  topic?: string;
  mediaType?: string;
  q?: string;
  limit?: number;
  offset?: number;
  currentUserId?: string;
  currentUserRole?: string;
  status?: string;
}): Promise<any[]> {
  const posts = isPostgresAuthoritative() ? await pgGetAllPosts(params) : sqliteGetAllPosts(params);
  const withProfessions = await attachAuthorProfessions(posts);
  return attachCommunityEngagement(withProfessions, params?.currentUserId);
}

export async function getPostById(postId: string, currentUserId?: string): Promise<any> {
  const post = isPostgresAuthoritative() ? await pgGetPostById(postId, currentUserId) : sqliteGetPostById(postId, currentUserId);
  if (!post) return post;
  const [withProfession] = await attachAuthorProfessions([post]);
  const [enriched] = await attachCommunityEngagement([withProfession], currentUserId);
  return enriched;
}

export async function castCommunityVote(
  postId: string,
  userId: string,
  vote: 1 | -1 | 0
): Promise<{ agreeCount: number; disagreeCount: number; userVote: 1 | -1 | 0 } | null> {
  if (isPostgresAuthoritative()) return pgCastCommunityVote(postId, userId, vote);
  return sqliteCastCommunityVote(postId, userId, vote);
}

export async function toggleCommunityFollow(
  postId: string,
  userId: string
): Promise<{ following: boolean; followerCount: number } | null> {
  if (isPostgresAuthoritative()) return pgToggleCommunityFollow(postId, userId);
  return sqliteToggleCommunityFollow(postId, userId);
}

export async function toggleBookmarkPost(
  userId: string,
  postId: string
): Promise<{ bookmarked: boolean; bookmarkCount: number }> {
  if (isPostgresAuthoritative()) return pgToggleBookmarkPost(userId, postId);
  return sqliteToggleBookmarkPost(userId, postId);
}

export async function getUserBookmarkedPostIds(userId: string): Promise<string[]> {
  if (isPostgresAuthoritative()) return pgGetUserBookmarkedPostIds(userId);
  return sqliteGetUserBookmarkedPostIds(userId);
}

export async function toggleFollowUser(
  followerId: string,
  followingId: string
): Promise<{ following: boolean; followerCount: number; followingCount: number }> {
  if (isPostgresAuthoritative()) return pgToggleFollowUser(followerId, followingId);
  return sqliteToggleFollowUser(followerId, followingId);
}

export async function getUserFollowStats(
  userId: string,
  currentUserId?: string
): Promise<{ followerCount: number; followingCount: number; isFollowing: boolean }> {
  if (isPostgresAuthoritative()) return pgGetUserFollowStats(userId, currentUserId);
  return sqliteGetUserFollowStats(userId, currentUserId);
}

export async function getUserFollowedUserIds(followerId: string): Promise<string[]> {
  if (isPostgresAuthoritative()) return pgGetUserFollowedUserIds(followerId);
  return sqliteGetUserFollowedUserIds(followerId);
}

export async function voteCommunityPoll(
  postId: string,
  userId: string,
  optionId: string
): Promise<{ pollOptions: Array<{ id: string; text: string; votes: number }>; userVotedOptionId: string } | null> {
  if (isPostgresAuthoritative()) return pgVoteCommunityPoll(postId, userId, optionId);
  return sqliteVoteCommunityPoll(postId, userId, optionId);
}

export async function checkDuplicateQuestion(
  title: string
): Promise<{ exists: boolean; matches: Array<{ id: string; title: string; upvotes: number }> }> {
  if (isPostgresAuthoritative()) return pgCheckDuplicateQuestion(title);
  return sqliteCheckDuplicateQuestion(title);
}

export async function getUserPublicProfile(
  userId: string,
  currentUserId?: string
): Promise<any | null> {
  if (isPostgresAuthoritative()) return pgGetUserPublicProfile(userId, currentUserId);
  return sqliteGetUserPublicProfile(userId, currentUserId);
}

export async function createPost(post: {
  authorId?: string;
  authorName: string;
  authorRole: string;
  communityId?: string;
  communityName?: string;
  propertyId?: string;
  propertyName?: string;
  topic: string;
  title: string;
  content: string;
  links?: Array<{ title: string; url: string }>;
  attachments?: Array<{ type: string; url: string; name: string }>;
  mediaType?: 'POST' | 'PODCAST' | 'VIDEO';
  mediaUrl?: string;
  thumbnailUrl?: string;
  duration?: string;
  postType?: 'QUESTION' | 'POST' | 'POLL' | 'AMA';
  visibility?: 'PUBLIC' | 'COMMUNITY';
  pollOptions?: Array<{ id: string; text: string; votes?: number }>;
  amaHostName?: string;
  amaHostRole?: string;
  amaStatus?: 'UPCOMING' | 'LIVE' | 'ENDED';
  amaStartTime?: string;
  amaEndTime?: string;
}): Promise<any> {
  if (isPostgresAuthoritative()) return pgCreatePost(post);
  return sqliteCreatePost(post);
}

export async function updatePost(
  postId: string,
  authorId: string,
  updates: Partial<{ title: string; content: string; links: any[]; attachments: any[] }>,
  isElevated = false
): Promise<any> {
  if (isPostgresAuthoritative()) return pgUpdatePost(postId, authorId, updates, isElevated);
  return sqliteUpdatePost(postId, authorId, updates, isElevated);
}

export async function deletePost(postId: string, actorId?: string, isElevated = false): Promise<boolean> {
  if (isPostgresAuthoritative()) return pgDeletePost(postId, actorId, isElevated);
  return sqliteDeletePost(postId, actorId, isElevated);
}

export async function requestPostDeletion(postId: string, actorId: string, reason: string): Promise<{ success: boolean; error?: string; post?: any }> {
  if (isPostgresAuthoritative()) return pgRequestPostDeletion(postId, actorId, reason);
  return sqliteRequestPostDeletion(postId, actorId, reason);
}

export async function approvePostDeletion(postId: string, reviewerId: string): Promise<{ success: boolean; error?: string; post?: any }> {
  if (isPostgresAuthoritative()) return pgApprovePostDeletion(postId, reviewerId);
  return sqliteApprovePostDeletion(postId, reviewerId);
}

export async function rejectPostDeletion(postId: string, reviewerId: string, rejectionReason: string): Promise<{ success: boolean; error?: string; post?: any }> {
  if (isPostgresAuthoritative()) return pgRejectPostDeletion(postId, reviewerId, rejectionReason);
  return sqliteRejectPostDeletion(postId, reviewerId, rejectionReason);
}

export async function getPostDeletionRequests(): Promise<any[]> {
  if (isPostgresAuthoritative()) return pgGetPostDeletionRequests();
  return sqliteGetPostDeletionRequests();
}

export async function pinPost(postId: string, isPinned: boolean): Promise<boolean> {
  if (isPostgresAuthoritative()) return pgPinPost(postId, isPinned);
  return sqlitePinPost(postId, isPinned);
}

export async function upvotePost(postId: string): Promise<number> {
  if (isPostgresAuthoritative()) return pgUpvotePost(postId);
  return sqliteUpvotePost(postId);
}

export async function togglePostLike(postId: string, userId: string): Promise<{ upvotes: number; liked: boolean }> {
  if (isPostgresAuthoritative()) return pgTogglePostLike(postId, userId);
  return sqliteTogglePostLike(postId, userId);
}

export async function isPostLikedByUser(postId: string, userId: string): Promise<boolean> {
  if (isPostgresAuthoritative()) return pgIsPostLikedByUser(postId, userId);
  return sqliteIsPostLikedByUser(postId, userId);
}

export async function getUserLikedPostIds(userId: string): Promise<Set<string>> {
  if (isPostgresAuthoritative()) return pgGetUserLikedPostIds(userId);
  return sqliteGetUserLikedPostIds(userId);
}

export async function getCommentById(commentId: string): Promise<DbCommunityComment | null> {
  if (isPostgresAuthoritative()) return pgGetCommentById(commentId);
  return sqliteGetCommentById(commentId);
}

export async function getCommentsForPost(
  postId: string,
  currentUserId?: string,
  sortMode: 'best' | 'newest' | 'oldest' = 'best',
  page = 1,
  limit = 50
): Promise<any> {
  if (isPostgresAuthoritative()) return pgGetCommentsForPost(postId, currentUserId, sortMode, page, limit);
  return sqliteGetCommentsForPost(postId, currentUserId, sortMode, page, limit);
}

export async function createComment(data: {
  postId: string;
  parentId?: string | null;
  authorId: string;
  authorName: string;
  authorRole: string;
  authorAvatar?: string | null;
  content: string;
  isAmaAnswer?: boolean;
}): Promise<any> {
  if (isPostgresAuthoritative()) return pgCreateComment(data);
  return sqliteCreateComment(data);
}

export async function updateComment(commentId: string, actorId: string, content: string): Promise<any> {
  if (isPostgresAuthoritative()) return pgUpdateComment(commentId, actorId, content);
  return sqliteUpdateComment(commentId, actorId, content);
}

export async function deleteComment(commentId: string, actorId: string, isElevated = false): Promise<boolean> {
  if (isPostgresAuthoritative()) return pgDeleteComment(commentId, actorId, isElevated);
  return sqliteDeleteComment(commentId, actorId, isElevated);
}

export async function restoreComment(commentId: string, actorId: string, isElevated = false): Promise<boolean> {
  if (isPostgresAuthoritative()) return pgRestoreComment(commentId, actorId, isElevated);
  return sqliteRestoreComment(commentId, actorId, isElevated);
}

export async function toggleCommentLike(commentId: string, userId: string): Promise<{ likesCount: number; liked: boolean }> {
  if (isPostgresAuthoritative()) return pgToggleCommentLike(commentId, userId);
  return sqliteToggleCommentLike(commentId, userId);
}

export async function getUserLikedCommentIds(userId: string): Promise<Set<string>> {
  if (isPostgresAuthoritative()) return pgGetUserLikedCommentIds(userId);
  return sqliteGetUserLikedCommentIds(userId);
}

export async function getRepliesForPost(postId: string): Promise<DbCommunityReply[]> {
  if (isPostgresAuthoritative()) return pgGetRepliesForPost(postId);
  return sqliteGetRepliesForPost(postId);
}

export async function addReply(reply: {
  postId: string;
  authorId?: string;
  authorName: string;
  authorRole: string;
  isVerifiedBuilder?: boolean;
  content: string;
}): Promise<any> {
  if (isPostgresAuthoritative()) return pgAddReply(reply);
  return sqliteAddReply(reply);
}

export async function deleteReply(replyId: string): Promise<boolean> {
  if (isPostgresAuthoritative()) return pgDeleteReply(replyId);
  return sqliteDeleteReply(replyId);
}

export async function createModerationReport(data: {
  reporterId: string;
  reporterName: string;
  targetType: 'POST' | 'COMMENT';
  targetId: string;
  reason: string;
}): Promise<DbModerationReport> {
  if (isPostgresAuthoritative()) return pgCreateModerationReport(data);
  return sqliteCreateModerationReport(data);
}

export async function getAllModerationReports(status?: string): Promise<DbModerationReport[]> {
  if (isPostgresAuthoritative()) return pgGetAllModerationReports(status);
  return sqliteGetAllModerationReports(status);
}

export async function resolveModerationReport(
  reportId: string,
  reviewedBy: string,
  status: 'RESOLVED' | 'DISMISSED',
  resolutionNotes?: string
): Promise<boolean> {
  if (isPostgresAuthoritative()) return pgResolveModerationReport(reportId, reviewedBy, status, resolutionNotes);
  return sqliteResolveModerationReport(reportId, reviewedBy, status, resolutionNotes);
}

export async function createNotification(data: {
  userId: string;
  actorId: string;
  actorName: string;
  type: 'COMMENT' | 'REPLY' | 'LIKE' | 'MODERATION' | 'SYSTEM' | 'FOLLOW';
  title: string;
  message: string;
  linkUrl?: string;
}): Promise<DbNotification> {
  if (isPostgresAuthoritative()) return pgCreateNotification(data);
  return sqliteCreateNotification(data);
}

export async function getUserNotifications(userId: string, limit = 30): Promise<DbNotification[]> {
  if (isPostgresAuthoritative()) return pgGetUserNotifications(userId, limit);
  return sqliteGetUserNotifications(userId, limit);
}

export async function getUnreadNotificationCount(userId: string): Promise<number> {
  if (isPostgresAuthoritative()) return pgGetUnreadNotificationCount(userId);
  return sqliteGetUnreadNotificationCount(userId);
}

export async function markNotificationRead(id: string, userId: string): Promise<boolean> {
  if (isPostgresAuthoritative()) return pgMarkNotificationRead(id, userId);
  return sqliteMarkNotificationRead(id, userId);
}

export async function markAllNotificationsRead(userId: string): Promise<boolean> {
  if (isPostgresAuthoritative()) return pgMarkAllNotificationsRead(userId);
  return sqliteMarkAllNotificationsRead(userId);
}

export async function recordCommunityEvent(
  eventType: string,
  payload: any,
  targetUserId?: string | null
): Promise<DbCommunityEvent> {
  if (isPostgresAuthoritative()) return pgRecordCommunityEvent(eventType, payload, targetUserId);
  return sqliteRecordCommunityEvent(eventType, payload, targetUserId);
}

export async function getCommunityEventsSince(sinceTimestamp: string, targetUserId?: string): Promise<DbCommunityEvent[]> {
  if (isPostgresAuthoritative()) return pgGetCommunityEventsSince(sinceTimestamp, targetUserId);
  return sqliteGetCommunityEventsSince(sinceTimestamp, targetUserId);
}

export async function ensureInitialCommunities(): Promise<void> {
  if (isPostgresAuthoritative()) return pgEnsureInitialCommunities();
  sqliteEnsureInitialCommunities();
}

export async function getAllCommunities(status?: string, currentUserId?: string): Promise<DbCommunity[]> {
  if (isPostgresAuthoritative()) return pgGetAllCommunities(status, currentUserId);
  return sqliteGetAllCommunities(status, currentUserId);
}

export async function getCommunityById(id: string, currentUserId?: string): Promise<DbCommunity | null> {
  if (isPostgresAuthoritative()) return pgGetCommunityById(id, currentUserId);
  return sqliteGetCommunityById(id, currentUserId);
}

export async function createCommunity(community: {
  name: string;
  description: string;
  category: string;
  location?: string;
  createdById?: string;
  createdByName?: string;
  icon?: string;
  bannerImage?: string;
  visibility?: 'PUBLIC' | 'PRIVATE';
  rules?: string;
  status?: string;
}): Promise<DbCommunity> {
  if (isPostgresAuthoritative()) return pgCreateCommunity(community);
  return sqliteCreateCommunity(community);
}

export async function getSuperAdminUserIds(): Promise<string[]> {
  if (isPostgresAuthoritative()) return pgGetSuperAdminUserIds();
  return sqliteGetSuperAdminUserIds();
}

export async function updateCommunity(id: string, updates: {
  name?: string;
  description?: string;
  category?: string;
  location?: string;
  icon?: string;
  bannerImage?: string;
  visibility?: 'PUBLIC' | 'PRIVATE';
  rules?: string;
}): Promise<DbCommunity | null> {
  if (isPostgresAuthoritative()) return pgUpdateCommunity(id, updates);
  return sqliteUpdateCommunity(id, updates);
}

export async function joinCommunity(communityId: string, userId: string): Promise<{ status: 'ACTIVE' | 'PENDING'; message: string }> {
  if (isPostgresAuthoritative()) return pgJoinCommunity(communityId, userId);
  return sqliteJoinCommunity(communityId, userId);
}

export async function leaveCommunity(communityId: string, userId: string): Promise<boolean> {
  if (isPostgresAuthoritative()) return pgLeaveCommunity(communityId, userId);
  return sqliteLeaveCommunity(communityId, userId);
}

export async function getCommunityMembership(communityId: string, userId: string): Promise<{ isMember: boolean; status?: 'ACTIVE' | 'PENDING' | 'REJECTED'; role?: 'CREATOR' | 'MODERATOR' | 'MEMBER' }> {
  if (isPostgresAuthoritative()) return pgGetCommunityMembership(communityId, userId);
  return sqliteGetCommunityMembership(communityId, userId);
}

export async function listCommunityMembers(communityId: string, statusFilter?: string): Promise<DbCommunityMember[]> {
  if (isPostgresAuthoritative()) return pgListCommunityMembers(communityId, statusFilter);
  return sqliteListCommunityMembers(communityId, statusFilter);
}

export async function updateCommunityMemberStatus(communityId: string, userId: string, newStatus: 'ACTIVE' | 'REJECTED'): Promise<DbCommunityMember | null> {
  if (isPostgresAuthoritative()) return pgUpdateCommunityMemberStatus(communityId, userId, newStatus);
  return sqliteUpdateCommunityMemberStatus(communityId, userId, newStatus);
}

export async function updateCommunityMemberRole(communityId: string, userId: string, newRole: 'MODERATOR' | 'MEMBER'): Promise<DbCommunityMember | null> {
  if (isPostgresAuthoritative()) return pgUpdateCommunityMemberRole(communityId, userId, newRole);
  return sqliteUpdateCommunityMemberRole(communityId, userId, newRole);
}

export async function removeCommunityMember(communityId: string, userId: string): Promise<boolean> {
  if (isPostgresAuthoritative()) return pgRemoveCommunityMember(communityId, userId);
  return sqliteRemoveCommunityMember(communityId, userId);
}

export async function getUserJoinedCommunities(userId: string): Promise<DbCommunity[]> {
  if (isPostgresAuthoritative()) return pgGetUserJoinedCommunities(userId);
  return sqliteGetUserJoinedCommunities(userId);
}

export async function canUserViewCommunityPosts(communityId: string, userId?: string, userRole?: string): Promise<boolean> {
  if (isPostgresAuthoritative()) return pgCanUserViewCommunityPosts(communityId, userId, userRole);
  return sqliteCanUserViewCommunityPosts(communityId, userId, userRole);
}

export async function canUserPostInCommunity(communityId: string, userId: string, userRole?: string): Promise<boolean> {
  if (isPostgresAuthoritative()) return pgCanUserPostInCommunity(communityId, userId, userRole);
  return sqliteCanUserPostInCommunity(communityId, userId, userRole);
}

export async function toggleDiscussionRepost(postId: string, userId: string, userName?: string, note?: string): Promise<{ reposted: boolean; count: number }> {
  if (isPostgresAuthoritative()) return pgToggleDiscussionRepost(postId, userId, userName, note);
  return sqliteToggleDiscussionRepost(postId, userId, userName, note);
}

export async function getUserDiscussionReposts(userId: string): Promise<DbUserDiscussionRepostItem[]> {
  if (isPostgresAuthoritative()) return pgGetUserDiscussionReposts(userId);
  return sqliteGetUserDiscussionReposts(userId);
}

export async function updateCommunityStatus(
  id: string,
  status: 'APPROVED' | 'REJECTED',
  reason?: string
): Promise<DbCommunity | null> {
  if (isPostgresAuthoritative()) return pgUpdateCommunityStatus(id, status, reason);
  return sqliteUpdateCommunityStatus(id, status, reason);
}

export async function deleteCommunity(id: string): Promise<boolean> {
  if (isPostgresAuthoritative()) return pgDeleteCommunity(id);
  return sqliteDeleteCommunity(id);
}

export async function getAllMedia(params?: {
  type?: string;
  status?: string;
  category?: string;
  includeDrafts?: boolean;
  contentType?: string;
  broadcastStatus?: string;
}): Promise<DbMediaItem[]> {
  if (isPostgresAuthoritative()) return pgGetAllMedia(params);
  return sqliteGetAllMedia(params);
}

export async function getMediaById(id: string): Promise<DbMediaItem | null> {
  if (isPostgresAuthoritative()) return pgGetMediaById(id);
  return sqliteGetMediaById(id);
}

export async function createMedia(item: Record<string, any>): Promise<string> {
  if (isPostgresAuthoritative()) return pgCreateMedia(item as any);
  return sqliteCreateMedia(item);
}

export async function updateMedia(
  id: string,
  updates: Record<string, any>
): Promise<boolean> {
  if (isPostgresAuthoritative()) return pgUpdateMedia(id, updates);
  return sqliteUpdateMedia(id, updates);
}

export async function deleteMedia(id: string): Promise<boolean> {
  if (isPostgresAuthoritative()) return pgDeleteMedia(id);
  return sqliteDeleteMedia(id);
}

export async function publishMedia(id: string, published: boolean): Promise<boolean> {
  if (isPostgresAuthoritative()) return pgPublishMedia(id, published);
  return sqlitePublishMedia(id, published);
}

export async function createUploadIntentRecord(intent: DbMediaUploadIntent): Promise<void> {
  if (isPostgresAuthoritative()) return pgCreateUploadIntentRecord(intent);
  return sqliteCreateUploadIntentRecord(intent);
}

export async function getUploadIntentById(id: string): Promise<DbMediaUploadIntent | null> {
  if (isPostgresAuthoritative()) return pgGetUploadIntentById(id);
  return sqliteGetUploadIntentById(id);
}

export async function updateUploadIntentStatus(
  id: string,
  status: 'PENDING' | 'UPLOADING' | 'COMPLETED' | 'EXPIRED' | 'FAILED',
  completedAt?: string
): Promise<boolean> {
  if (isPostgresAuthoritative()) return pgUpdateUploadIntentStatus(id, status, completedAt);
  return sqliteUpdateUploadIntentStatus(id, status, completedAt);
}

export async function claimUploadIntent(
  id: string,
  userId: string,
  isSuperAdmin: boolean,
  staleTimeoutMinutes = 15
): Promise<{ success: boolean; intent?: DbMediaUploadIntent; error?: string; status: number }> {
  if (isPostgresAuthoritative()) return pgClaimUploadIntent(id, userId, isSuperAdmin, staleTimeoutMinutes);
  return sqliteClaimUploadIntent(id, userId, isSuperAdmin, staleTimeoutMinutes);
}

export async function finalizeUploadIntent(
  id: string,
  verifiedChecksum?: string,
  magicBytesVerified?: boolean
): Promise<boolean> {
  if (isPostgresAuthoritative()) return pgFinalizeUploadIntent(id, verifiedChecksum, magicBytesVerified);
  return sqliteFinalizeUploadIntent(id, verifiedChecksum, magicBytesVerified);
}

export async function failUploadIntent(id: string, reason?: string): Promise<boolean> {
  if (isPostgresAuthoritative()) return pgFailUploadIntent(id, reason);
  return sqliteFailUploadIntent(id, reason);
}

export async function getStaleUploadIntents(
  staleMinutes = 120,
  limit = 50
): Promise<DbMediaUploadIntent[]> {
  if (isPostgresAuthoritative()) return pgGetStaleUploadIntents(staleMinutes, limit);
  return sqliteGetStaleUploadIntents(staleMinutes, limit);
}

export async function isStorageKeyInUse(storageKey: string): Promise<boolean> {
  if (!storageKey || !storageKey.trim()) return false;
  if (isPostgresAuthoritative()) return pgIsStorageKeyInUse(storageKey);
  return sqliteIsStorageKeyInUse(storageKey);
}

export async function acquireSqlDistributedLock(
  lockKey: string,
  ownerToken: string,
  ttlSeconds = 60
): Promise<boolean> {
  if (isPostgresAuthoritative()) return pgAcquireDistributedLock(lockKey, ownerToken, ttlSeconds);
  return sqliteAcquireDistributedLock(lockKey, ownerToken, ttlSeconds);
}

export async function releaseSqlDistributedLock(
  lockKey: string,
  ownerToken: string
): Promise<boolean> {
  if (isPostgresAuthoritative()) return pgReleaseDistributedLock(lockKey, ownerToken);
  return sqliteReleaseDistributedLock(lockKey, ownerToken);
}

export async function renewSqlDistributedLock(
  lockKey: string,
  ownerToken: string,
  ttlSeconds = 60
): Promise<boolean> {
  if (isPostgresAuthoritative()) return pgRenewDistributedLock(lockKey, ownerToken, ttlSeconds);
  return sqliteRenewDistributedLock(lockKey, ownerToken, ttlSeconds);
}

export async function updateUploadIntentStorageKey(
  id: string,
  storageKey: string,
  storageProvider: string = 'GOOGLE_DRIVE'
): Promise<boolean> {
  if (isPostgresAuthoritative()) return pgUpdateUploadIntentStorageKey(id, storageKey, storageProvider);
  return sqliteUpdateUploadIntentStorageKey(id, storageKey, storageProvider);
}

export async function archiveMedia(id: string): Promise<boolean> {
  if (isPostgresAuthoritative()) return pgArchiveMedia(id);
  return sqliteArchiveMedia(id);
}

export async function createStudioBroadcast(item: {
  id?: string;
  title: string;
  description?: string;
  poster_url?: string;
  scheduled_at?: string;
  stream_url?: string;
  replay_url?: string;
  ingest_url?: string;
  stream_key?: string;
  provider?: string;
  created_by?: string;
}): Promise<string> {
  if (isPostgresAuthoritative()) return pgCreateStudioBroadcast(item);
  return sqliteCreateStudioBroadcast(item);
}

export async function getStudioBroadcastById(id: string): Promise<DbStudioBroadcast | null> {
  if (isPostgresAuthoritative()) return pgGetStudioBroadcastById(id);
  return sqliteGetStudioBroadcastById(id);
}

export async function getAllStudioBroadcasts(includeArchived = false): Promise<DbStudioBroadcast[]> {
  if (isPostgresAuthoritative()) return pgGetAllStudioBroadcasts(includeArchived);
  return sqliteGetAllStudioBroadcasts(includeArchived);
}

export async function updateStudioBroadcast(id: string, updates: Record<string, any>): Promise<boolean> {
  if (isPostgresAuthoritative()) return pgUpdateStudioBroadcast(id, updates);
  return sqliteUpdateStudioBroadcast(id, updates);
}

export async function startStudioBroadcast(id: string): Promise<boolean> {
  if (isPostgresAuthoritative()) return pgStartStudioBroadcast(id);
  return sqliteStartStudioBroadcast(id);
}

export async function endStudioBroadcast(id: string): Promise<boolean> {
  if (isPostgresAuthoritative()) return pgEndStudioBroadcast(id);
  return sqliteEndStudioBroadcast(id);
}

export async function publishBroadcastReplay(id: string, replayUrl: string): Promise<boolean> {
  if (isPostgresAuthoritative()) return pgPublishBroadcastReplay(id, replayUrl);
  return sqlitePublishBroadcastReplay(id, replayUrl);
}

export async function deleteStudioBroadcast(id: string): Promise<boolean> {
  if (isPostgresAuthoritative()) return pgDeleteStudioBroadcast(id);
  return sqliteDeleteStudioBroadcast(id);
}

export async function toggleMediaLike(mediaId: string, userId: string): Promise<{ liked: boolean; count: number }> {
  if (isPostgresAuthoritative()) return pgToggleMediaLike(mediaId, userId);
  return sqliteToggleMediaLike(mediaId, userId);
}

export async function setMediaReaction(mediaId: string, userId: string, reactionType?: string): Promise<{ reaction: string | null; count: number }> {
  if (isPostgresAuthoritative()) return pgSetMediaReaction(mediaId, userId, reactionType);
  return sqliteSetMediaReaction(mediaId, userId, reactionType);
}

export async function addMediaComment(comment: {
  mediaId: string;
  parentId?: string | null;
  userId: string;
  authorName: string;
  authorRole?: string;
  authorAvatar?: string;
  text: string;
}): Promise<DbMediaComment> {
  if (isPostgresAuthoritative()) return pgAddMediaComment(comment);
  return sqliteAddMediaComment(comment);
}

export async function getMediaComments(mediaId: string): Promise<DbMediaComment[]> {
  if (isPostgresAuthoritative()) return pgGetMediaComments(mediaId);
  return sqliteGetMediaComments(mediaId);
}

export async function recordMediaShare(mediaId: string, userId?: string, platform?: string): Promise<{ count: number }> {
  if (isPostgresAuthoritative()) return pgRecordMediaShare(mediaId, userId, platform);
  return sqliteRecordMediaShare(mediaId, userId, platform);
}

export async function toggleMediaRepost(mediaId: string, userId: string, userName?: string, note?: string): Promise<{ reposted: boolean; count: number }> {
  if (isPostgresAuthoritative()) return pgToggleMediaRepost(mediaId, userId, userName, note);
  return sqliteToggleMediaRepost(mediaId, userId, userName, note);
}

export async function getMediaEngagement(mediaId: string, userId?: string): Promise<DbMediaEngagement> {
  if (isPostgresAuthoritative()) return pgGetMediaEngagement(mediaId, userId);
  return sqliteGetMediaEngagement(mediaId, userId);
}

export async function getUserReposts(userId: string): Promise<DbUserRepostItem[]> {
  if (isPostgresAuthoritative()) return pgGetUserReposts(userId);
  return sqliteGetUserReposts(userId);
}

export async function getAllLeads(): Promise<DbBuyerLead[]> {
  if (isPostgresAuthoritative()) return pgGetAllLeads();
  return sqliteGetAllLeads();
}

export async function createLead(lead: {
  name: string;
  phone: string;
  email?: string;
  budget: string;
  property_type: string;
  micro_market: string;
  tier?: 'STANDARD' | 'PREMIUM' | 'HNI';
  price: number;
  requirements?: string;
}): Promise<string> {
  if (isPostgresAuthoritative()) return pgCreateLead(lead);
  return sqliteCreateLead(lead);
}

export async function deleteLead(id: string): Promise<boolean> {
  if (isPostgresAuthoritative()) return pgDeleteLead(id);
  return sqliteDeleteLead(id);
}

export async function getConferenceDetails(): Promise<DbConferenceDetails> {
  if (isPostgresAuthoritative()) return pgGetConferenceDetails();
  return sqliteGetConferenceDetails();
}

export async function updateConferenceDetails(details: {
  title: string;
  subtitle: string;
  date: string;
  time: string;
  stream_url?: string;
  status: string;
  agenda?: string;
}): Promise<DbConferenceDetails | null> {
  if (isPostgresAuthoritative()) return pgUpdateConferenceDetails(details);
  return sqliteUpdateConferenceDetails(details);
}

// ==============================================================================
// LOCAL SQLITE IMPLEMENTATION (RETAINED STRICTLY FOR LOCAL DEV & MIGRATION SOURCE)
// ==============================================================================

function sqliteInitDatabase(): void {
  db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      public_id TEXT UNIQUE,
      name TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      phone TEXT,
      role TEXT NOT NULL DEFAULT 'PROPERTY_SEEKER',
      avatar TEXT,
      organization TEXT,
      company TEXT,
      town_city TEXT,
      profession TEXT,
      interests TEXT DEFAULT '[]',
      wallet_balance REAL DEFAULT 0,
      is_verified INTEGER DEFAULT 0,
      email_verified INTEGER DEFAULT 0,
      phone_verified INTEGER DEFAULT 0,
      account_status TEXT DEFAULT 'ACTIVE',
      preferred_language TEXT DEFAULT 'en',
      must_change_password INTEGER DEFAULT 0,
      assigned_properties TEXT DEFAULT '[]',
      password_hash TEXT NOT NULL,
      salt TEXT NOT NULL,
      last_login_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at BIGINT NOT NULL,
      is_revoked INTEGER DEFAULT 0,
      user_agent TEXT,
      ip_address TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS otps (
      id TEXT PRIMARY KEY,
      target TEXT NOT NULL,
      type TEXT NOT NULL,
      otp_hash TEXT NOT NULL,
      otp_raw TEXT,
      expires_at INTEGER NOT NULL,
      attempt_count INTEGER DEFAULT 0,
      is_verified INTEGER DEFAULT 0,
      consumed_at TEXT,
      delivery_status TEXT DEFAULT 'SUBMITTED',
      provider_message_id TEXT,
      channel TEXT,
      provider TEXT,
      failure_reason TEXT,
      delivered_at TEXT,
      updated_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      actor_id TEXT NOT NULL,
      actor_email TEXT NOT NULL,
      actor_role TEXT NOT NULL,
      action TEXT NOT NULL,
      target_id TEXT,
      target_email TEXT,
      details TEXT,
      ip_address TEXT,
      status TEXT DEFAULT 'SUCCESS',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS communities (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      slug TEXT UNIQUE,
      description TEXT NOT NULL,
      category TEXT NOT NULL,
      location TEXT,
      created_by_id TEXT,
      created_by_name TEXT,
      status TEXT DEFAULT 'PENDING_APPROVAL',
      rejection_reason TEXT,
      member_count INTEGER DEFAULT 1,
      icon TEXT,
      banner_image TEXT,
      rules TEXT,
      visibility TEXT DEFAULT 'PUBLIC',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS community_posts (
      id TEXT PRIMARY KEY,
      author_id TEXT,
      author_name TEXT NOT NULL,
      author_role TEXT NOT NULL,
      community_id TEXT,
      community_name TEXT,
      property_id TEXT,
      property_name TEXT,
      topic TEXT NOT NULL,
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      links TEXT DEFAULT '[]',
      attachments TEXT DEFAULT '[]',
      media_type TEXT DEFAULT 'POST',
      media_url TEXT,
      thumbnail_url TEXT,
      duration TEXT,
      post_type TEXT DEFAULT 'POST',
      visibility TEXT DEFAULT 'PUBLIC',
      poll_options TEXT DEFAULT '[]',
      poll_votes TEXT DEFAULT '[]',
      ama_host_name TEXT,
      ama_host_role TEXT,
      ama_status TEXT DEFAULT 'LIVE',
      ama_start_time TEXT,
      ama_end_time TEXT,
      status TEXT DEFAULT 'PUBLISHED',
      upvotes INTEGER DEFAULT 0,
      comments_count INTEGER DEFAULT 0,
      is_pinned INTEGER DEFAULT 0,
      is_flagged INTEGER DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS post_likes (
      id TEXT PRIMARY KEY,
      post_id TEXT NOT NULL REFERENCES community_posts(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      UNIQUE(post_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS community_post_votes (
      id TEXT PRIMARY KEY,
      post_id TEXT NOT NULL REFERENCES community_posts(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      vote INTEGER NOT NULL CHECK (vote IN (1, -1)),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(post_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS community_post_follows (
      id TEXT PRIMARY KEY,
      post_id TEXT NOT NULL REFERENCES community_posts(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      UNIQUE(post_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS user_follows (
      id TEXT PRIMARY KEY,
      follower_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      following_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      UNIQUE(follower_id, following_id)
    );

    CREATE TABLE IF NOT EXISTS community_bookmarks (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      post_id TEXT NOT NULL REFERENCES community_posts(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      UNIQUE(user_id, post_id)
    );

    CREATE TABLE IF NOT EXISTS property_requirements (
      id TEXT PRIMARY KEY,
      seeker_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      property_type TEXT NOT NULL,
      location TEXT,
      budget TEXT,
      details TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS entity_reviews (
      id TEXT PRIMARY KEY,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      author_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      author_name TEXT NOT NULL,
      rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
      body TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'PENDING',
      rejection_reason TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(entity_type, entity_id, author_id)
    );

    CREATE TABLE IF NOT EXISTS community_comments (
      id TEXT PRIMARY KEY,
      post_id TEXT NOT NULL REFERENCES community_posts(id) ON DELETE CASCADE,
      parent_id TEXT REFERENCES community_comments(id) ON DELETE CASCADE,
      author_id TEXT NOT NULL,
      author_name TEXT NOT NULL,
      author_role TEXT NOT NULL,
      author_avatar TEXT,
      content TEXT NOT NULL,
      likes_count INTEGER DEFAULT 0,
      is_ama_answer INTEGER DEFAULT 0,
      is_deleted INTEGER DEFAULT 0,
      deleted_at TEXT,
      deleted_by TEXT,
      original_content TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS comment_likes (
      id TEXT PRIMARY KEY,
      comment_id TEXT NOT NULL REFERENCES community_comments(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      UNIQUE(comment_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS moderation_reports (
      id TEXT PRIMARY KEY,
      reporter_id TEXT NOT NULL,
      reporter_name TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id TEXT NOT NULL,
      reason TEXT NOT NULL,
      status TEXT DEFAULT 'PENDING',
      reviewed_by TEXT,
      resolution_notes TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      actor_id TEXT NOT NULL,
      actor_name TEXT NOT NULL,
      type TEXT NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      link_url TEXT,
      is_read INTEGER DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS community_events (
      id TEXT PRIMARY KEY,
      event_type TEXT NOT NULL,
      payload TEXT NOT NULL,
      target_user_id TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS community_replies (
      id TEXT PRIMARY KEY,
      post_id TEXT NOT NULL,
      author_id TEXT,
      author_name TEXT NOT NULL,
      author_role TEXT NOT NULL,
      is_verified_builder INTEGER DEFAULT 0,
      content TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS media_items (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      summary TEXT NOT NULL,
      video_url TEXT NOT NULL,
      thumbnail TEXT NOT NULL,
      type TEXT NOT NULL,
      duration TEXT DEFAULT '15:00',
      views INTEGER DEFAULT 0,
      author_name TEXT DEFAULT 'Swamy Reddy Javidi',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS media_upload_intents (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      storage_key TEXT NOT NULL,
      storage_provider TEXT NOT NULL DEFAULT 'CLOUDFLARE_R2',
      expected_mime_type TEXT NOT NULL,
      expected_file_size INTEGER NOT NULL,
      media_category TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'PENDING',
      expires_at TEXT NOT NULL,
      completed_at TEXT,
      session_uri_enc TEXT,
      client_checksum TEXT,
      verified_checksum TEXT,
      magic_bytes_verified INTEGER DEFAULT 0,
      failure_reason TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS buyer_leads (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      phone TEXT NOT NULL,
      email TEXT,
      budget TEXT NOT NULL,
      property_type TEXT NOT NULL,
      micro_market TEXT NOT NULL,
      tier TEXT NOT NULL,
      price REAL NOT NULL,
      requirements TEXT,
      status TEXT DEFAULT 'AVAILABLE',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS conference_details (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      subtitle TEXT NOT NULL,
      date TEXT NOT NULL,
      time TEXT NOT NULL,
      stream_url TEXT,
      status TEXT DEFAULT 'UPCOMING',
      agenda TEXT DEFAULT '[]',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS system_metadata (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);

  applySqliteAdditiveSchema(db);
}

function sqliteFindUserByEmail(email: string): DbUser | null {
  if (!email) return null;
  const stmt = db.prepare('SELECT * FROM users WHERE LOWER(email) = LOWER(?)');
  return (stmt.get(email.trim().toLowerCase()) as unknown as DbUser) || null;
}

function sqliteFindUserById(id: string): DbUser | null {
  if (!id) return null;
  const stmt = db.prepare('SELECT * FROM users WHERE id = ? OR public_id = ?');
  return (stmt.get(id, id) as unknown as DbUser) || null;
}

function sqliteProfessionsByUserId(ids: string[]): Map<string, string> {
  const unique = [...new Set(ids.filter(Boolean))];
  if (unique.length === 0) return new Map();
  const marks = unique.map(() => '?').join(', ');
  const rows = db.prepare(`SELECT id, profession FROM users WHERE id IN (${marks})`).all(...unique) as Array<{ id: string; profession: string | null }>;
  return new Map(rows.map(row => [row.id, row.profession || '']));
}

function collectAuthorIds(value: any, ids: string[]): void {
  if (!value || typeof value !== 'object') return;
  if (typeof value.authorId === 'string') ids.push(value.authorId);
  if (typeof value.author_id === 'string') ids.push(value.author_id);
  for (const reply of value.replies || []) collectAuthorIds(reply, ids);
  for (const comment of value.comments || []) collectAuthorIds(comment, ids);
}

function withAuthorProfession(value: any, professions: Map<string, string>): any {
  if (!value || typeof value !== 'object') return value;
  const authorId = value.authorId || value.author_id || '';
  const next = {
    ...value,
    authorProfession: professions.get(authorId) || ''
  };
  if (Array.isArray(value.replies)) {
    next.replies = value.replies.map((reply: any) => ({
      ...withAuthorProfession(reply, professions),
      authorName: reply.authorName || reply.author_name || ''
    }));
  }
  if (Array.isArray(value.comments)) {
    next.comments = value.comments.map((comment: any) => withAuthorProfession(comment, professions));
  }
  return next;
}

async function attachAuthorProfessions(posts: any[]): Promise<any[]> {
  const ids: string[] = [];
  for (const post of posts) collectAuthorIds(post, ids);
  const professions = isPostgresAuthoritative()
    ? await pgProfessionsByUserId(ids)
    : sqliteProfessionsByUserId(ids);
  return posts.map(post => withAuthorProfession(post, professions));
}

type CommunityEngagement = {
  agreeCount: number;
  disagreeCount: number;
  userVote: 1 | -1 | 0;
  followerCount: number;
  following: boolean;
  bookmarked: boolean;
  bookmarkCount: number;
  repostsCount?: number;
  hasReposted?: boolean;
};

function emptyEngagement(): CommunityEngagement {
  return { agreeCount: 0, disagreeCount: 0, userVote: 0, followerCount: 0, following: false, bookmarked: false, bookmarkCount: 0, repostsCount: 0, hasReposted: false };
}

function sqliteCommunityEngagement(ids: string[], userId?: string): Map<string, CommunityEngagement> {
  const result = new Map<string, CommunityEngagement>();
  if (ids.length === 0) return result;
  const marks = ids.map(() => '?').join(', ');
  const votes = db.prepare(`
    SELECT post_id,
      SUM(CASE WHEN vote = 1 THEN 1 ELSE 0 END) AS agree_count,
      SUM(CASE WHEN vote = -1 THEN 1 ELSE 0 END) AS disagree_count
    FROM community_post_votes
    WHERE post_id IN (${marks})
    GROUP BY post_id
  `).all(...ids) as Array<{ post_id: string; agree_count: number | null; disagree_count: number | null }>;
  const follows = db.prepare(`
    SELECT post_id, COUNT(*) AS follower_count
    FROM community_post_follows
    WHERE post_id IN (${marks})
    GROUP BY post_id
  `).all(...ids) as Array<{ post_id: string; follower_count: number }>;
  const bookmarks = db.prepare(`
    SELECT post_id, COUNT(*) AS bookmark_count
    FROM community_bookmarks
    WHERE post_id IN (${marks})
    GROUP BY post_id
  `).all(...ids) as Array<{ post_id: string; bookmark_count: number }>;
  let reposts: Array<{ post_id: string; repost_count: number }> = [];
  try {
    reposts = db.prepare(`
      SELECT post_id, COUNT(*) AS repost_count
      FROM community_post_reposts
      WHERE post_id IN (${marks})
      GROUP BY post_id
    `).all(...ids) as Array<{ post_id: string; repost_count: number }>;
  } catch {}
  for (const row of votes) {
    const current = result.get(row.post_id) || emptyEngagement();
    current.agreeCount = Number(row.agree_count || 0);
    current.disagreeCount = Number(row.disagree_count || 0);
    result.set(row.post_id, current);
  }
  for (const row of follows) {
    const current = result.get(row.post_id) || emptyEngagement();
    current.followerCount = Number(row.follower_count || 0);
    result.set(row.post_id, current);
  }
  for (const row of bookmarks) {
    const current = result.get(row.post_id) || emptyEngagement();
    current.bookmarkCount = Number(row.bookmark_count || 0);
    result.set(row.post_id, current);
  }
  for (const row of reposts) {
    const current = result.get(row.post_id) || emptyEngagement();
    current.repostsCount = Number(row.repost_count || 0);
    result.set(row.post_id, current);
  }
  if (userId) {
    const mine = db.prepare(`
      SELECT post_id, vote FROM community_post_votes WHERE user_id = ? AND post_id IN (${marks})
    `).all(userId, ...ids) as Array<{ post_id: string; vote: number }>;
    const followed = db.prepare(`
      SELECT post_id FROM community_post_follows WHERE user_id = ? AND post_id IN (${marks})
    `).all(userId, ...ids) as Array<{ post_id: string }>;
    const bookmarked = db.prepare(`
      SELECT post_id FROM community_bookmarks WHERE user_id = ? AND post_id IN (${marks})
    `).all(userId, ...ids) as Array<{ post_id: string }>;
    let reposted: Array<{ post_id: string }> = [];
    try {
      reposted = db.prepare(`
        SELECT post_id FROM community_post_reposts WHERE user_id = ? AND post_id IN (${marks})
      `).all(userId, ...ids) as Array<{ post_id: string }>;
    } catch {}
    for (const row of mine) {
      const current = result.get(row.post_id) || emptyEngagement();
      current.userVote = Number(row.vote) === -1 ? -1 : 1;
      result.set(row.post_id, current);
    }
    for (const row of followed) {
      const current = result.get(row.post_id) || emptyEngagement();
      current.following = true;
      result.set(row.post_id, current);
    }
    for (const row of bookmarked) {
      const current = result.get(row.post_id) || emptyEngagement();
      current.bookmarked = true;
      result.set(row.post_id, current);
    }
    for (const row of reposted) {
      const current = result.get(row.post_id) || emptyEngagement();
      current.hasReposted = true;
      result.set(row.post_id, current);
    }
  }
  return result;
}

async function attachCommunityEngagement(posts: any[], userId?: string): Promise<any[]> {
  const ids = posts.map(post => String(post?.id || '')).filter(Boolean);
  const engagement = isPostgresAuthoritative()
    ? await pgCommunityEngagement(ids, userId)
    : sqliteCommunityEngagement(ids, userId);
  return posts.map(post => ({
    ...post,
    ...(engagement.get(post.id) || emptyEngagement())
  }));
}

function sqliteVoteSnapshot(postId: string, userId: string): { agreeCount: number; disagreeCount: number; userVote: 1 | -1 | 0 } {
  const row = sqliteCommunityEngagement([postId], userId).get(postId) || emptyEngagement();
  return { agreeCount: row.agreeCount, disagreeCount: row.disagreeCount, userVote: row.userVote };
}

function sqliteCastCommunityVote(
  postId: string,
  userId: string,
  vote: 1 | -1 | 0
): { agreeCount: number; disagreeCount: number; userVote: 1 | -1 | 0 } | null {
  const post = db.prepare('SELECT id FROM community_posts WHERE id = ?').get(postId);
  if (!post) return null;
  const existing = db.prepare('SELECT vote FROM community_post_votes WHERE post_id = ? AND user_id = ?').get(postId, userId) as { vote: number } | undefined;
  const now = new Date().toISOString();
  if (vote === 0 || (existing && Number(existing.vote) === vote)) {
    db.prepare('DELETE FROM community_post_votes WHERE post_id = ? AND user_id = ?').run(postId, userId);
  } else if (existing) {
    db.prepare('UPDATE community_post_votes SET vote = ?, updated_at = ? WHERE post_id = ? AND user_id = ?').run(vote, now, postId, userId);
  } else {
    const id = `vote_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    db.prepare(`
      INSERT INTO community_post_votes (id, post_id, user_id, vote, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(id, postId, userId, vote, now, now);
  }
  return sqliteVoteSnapshot(postId, userId);
}

function sqliteToggleCommunityFollow(postId: string, userId: string): { following: boolean; followerCount: number } | null {
  const post = db.prepare('SELECT id FROM community_posts WHERE id = ?').get(postId);
  if (!post) return null;
  const existing = db.prepare('SELECT id FROM community_post_follows WHERE post_id = ? AND user_id = ?').get(postId, userId) as { id: string } | undefined;
  if (existing) {
    db.prepare('DELETE FROM community_post_follows WHERE post_id = ? AND user_id = ?').run(postId, userId);
  } else {
    const id = `follow_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    db.prepare('INSERT INTO community_post_follows (id, post_id, user_id, created_at) VALUES (?, ?, ?, ?)').run(
      id,
      postId,
      userId,
      new Date().toISOString()
    );
  }
  const row = sqliteCommunityEngagement([postId], userId).get(postId) || emptyEngagement();
  return { following: row.following, followerCount: row.followerCount };
}

function sqliteToggleBookmarkPost(userId: string, postId: string): { bookmarked: boolean; bookmarkCount: number } {
  const existing = db.prepare('SELECT id FROM community_bookmarks WHERE user_id = ? AND post_id = ?').get(userId, postId) as { id: string } | undefined;
  if (existing) {
    db.prepare('DELETE FROM community_bookmarks WHERE user_id = ? AND post_id = ?').run(userId, postId);
  } else {
    const id = `bkmk_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    db.prepare('INSERT INTO community_bookmarks (id, user_id, post_id, created_at) VALUES (?, ?, ?, ?)').run(
      id,
      userId,
      postId,
      new Date().toISOString()
    );
  }
  const countRow = db.prepare('SELECT COUNT(*) as count FROM community_bookmarks WHERE post_id = ?').get(postId) as { count: number };
  return {
    bookmarked: !existing,
    bookmarkCount: Number(countRow?.count || 0)
  };
}

function sqliteGetUserBookmarkedPostIds(userId: string): string[] {
  const rows = db.prepare('SELECT post_id FROM community_bookmarks WHERE user_id = ? ORDER BY created_at DESC').all(userId) as Array<{ post_id: string }>;
  return rows.map(r => r.post_id);
}

function sqliteToggleFollowUser(followerId: string, followingId: string): { following: boolean; followerCount: number; followingCount: number } {
  if (followerId === followingId) throw new Error('Cannot follow yourself');
  const existing = db.prepare('SELECT id FROM user_follows WHERE follower_id = ? AND following_id = ?').get(followerId, followingId) as { id: string } | undefined;
  if (existing) {
    db.prepare('DELETE FROM user_follows WHERE follower_id = ? AND following_id = ?').run(followerId, followingId);
  } else {
    const id = `ufol_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    db.prepare('INSERT INTO user_follows (id, follower_id, following_id, created_at) VALUES (?, ?, ?, ?)').run(
      id,
      followerId,
      followingId,
      new Date().toISOString()
    );
    const followerUser = sqliteFindUserById(followerId);
    if (followerUser) {
      sqliteCreateNotification({
        userId: followingId,
        actorId: followerId,
        actorName: followerUser.name,
        type: 'FOLLOW',
        title: 'New follower',
        message: `${followerUser.name} started following you`,
        linkUrl: `/community/user/${followerId}`
      });
    }
  }
  const followerCountRow = db.prepare('SELECT COUNT(*) as count FROM user_follows WHERE following_id = ?').get(followingId) as { count: number };
  const followingCountRow = db.prepare('SELECT COUNT(*) as count FROM user_follows WHERE follower_id = ?').get(followerId) as { count: number };
  return {
    following: !existing,
    followerCount: Number(followerCountRow?.count || 0),
    followingCount: Number(followingCountRow?.count || 0)
  };
}

function sqliteGetUserFollowStats(userId: string, currentUserId?: string): { followerCount: number; followingCount: number; isFollowing: boolean } {
  const followerCountRow = db.prepare('SELECT COUNT(*) as count FROM user_follows WHERE following_id = ?').get(userId) as { count: number };
  const followingCountRow = db.prepare('SELECT COUNT(*) as count FROM user_follows WHERE follower_id = ?').get(userId) as { count: number };
  let isFollowing = false;
  if (currentUserId) {
    const check = db.prepare('SELECT id FROM user_follows WHERE follower_id = ? AND following_id = ?').get(currentUserId, userId);
    isFollowing = Boolean(check);
  }
  return {
    followerCount: Number(followerCountRow?.count || 0),
    followingCount: Number(followingCountRow?.count || 0),
    isFollowing
  };
}

function sqliteGetUserFollowedUserIds(followerId: string): string[] {
  const rows = db.prepare('SELECT following_id FROM user_follows WHERE follower_id = ?').all(followerId) as Array<{ following_id: string }>;
  return rows.map(r => r.following_id);
}

function sqliteVoteCommunityPoll(
  postId: string,
  userId: string,
  optionId: string
): { pollOptions: Array<{ id: string; text: string; votes: number }>; userVotedOptionId: string } | null {
  const post = db.prepare('SELECT id, post_type, poll_options, poll_votes FROM community_posts WHERE id = ?').get(postId) as {
    id: string;
    post_type: string;
    poll_options: string | null;
    poll_votes: string | null;
  } | undefined;
  if (!post) return null;
  let options: Array<{ id: string; text: string; votes?: number }> = [];
  try { options = JSON.parse(post.poll_options || '[]'); } catch {}
  let votes: Record<string, string> = {};
  try { votes = JSON.parse(post.poll_votes || '{}'); } catch {}
  votes[userId] = optionId;

  const counts: Record<string, number> = {};
  for (const uid of Object.keys(votes)) {
    const optId = votes[uid];
    counts[optId] = (counts[optId] || 0) + 1;
  }
  const updatedOptions = options.map(opt => ({
    ...opt,
    votes: counts[opt.id] || 0
  }));

  db.prepare('UPDATE community_posts SET poll_options = ?, poll_votes = ?, updated_at = ? WHERE id = ?').run(
    JSON.stringify(updatedOptions),
    JSON.stringify(votes),
    new Date().toISOString(),
    postId
  );

  return {
    pollOptions: updatedOptions as Array<{ id: string; text: string; votes: number }>,
    userVotedOptionId: optionId
  };
}

function sqliteCheckDuplicateQuestion(title: string): { exists: boolean; matches: Array<{ id: string; title: string; upvotes: number }> } {
  const clean = title.trim().toLowerCase().replace(/[^\w\s]/g, '');
  if (!clean || clean.length < 5) return { exists: false, matches: [] };
  const queryWords = clean.split(/\s+/).filter(w => w.length > 2);
  if (queryWords.length === 0) return { exists: false, matches: [] };

  const candidates = db.prepare(`
    SELECT id, title, upvotes FROM community_posts
    WHERE status IN ('APPROVED', 'PUBLISHED', 'PENDING_APPROVAL')
    ORDER BY id DESC LIMIT 100
  `).all() as Array<{ id: string; title: string; upvotes: number }>;

  const matchesWithScore: Array<{ id: string; title: string; upvotes: number; score: number }> = [];

  for (const c of candidates) {
    const cWords = new Set(c.title.toLowerCase().replace(/[^\w\s]/g, '').split(/\s+/).filter(w => w.length > 2));
    let matchCount = 0;
    for (const qw of queryWords) {
      if (cWords.has(qw) || Array.from(cWords).some(cw => cw.includes(qw) || qw.includes(cw))) {
        matchCount++;
      }
    }
    const threshold = queryWords.length <= 2 ? 1 : 2;
    if (matchCount >= threshold) {
      matchesWithScore.push({ ...c, score: matchCount });
    }
  }

  matchesWithScore.sort((a, b) => b.score - a.score || b.upvotes - a.upvotes);
  const matches = matchesWithScore.slice(0, 5).map(({ id, title, upvotes }) => ({ id, title, upvotes }));

  return {
    exists: matches.length > 0,
    matches
  };
}

function sqliteGetUserPublicProfile(userId: string, currentUserId?: string): any {
  const user = sqliteFindUserById(userId);
  if (!user) return null;
  const followStats = sqliteGetUserFollowStats(user.id, currentUserId);
  const posts = sqliteGetAllPosts({ currentUserId, limit: 10 }).filter(p => p.authorId === user.id);
  const postCountRow = db.prepare("SELECT COUNT(*) as count FROM community_posts WHERE author_id = ? AND status IN ('APPROVED', 'PUBLISHED')").get(user.id) as { count: number };
  const commentCountRow = db.prepare("SELECT COUNT(*) as count FROM community_comments WHERE author_id = ?").get(user.id) as { count: number };

  let interests: string[] = [];
  try {
    if (typeof user.interests === 'string') interests = JSON.parse(user.interests);
    else if (Array.isArray(user.interests)) interests = user.interests;
  } catch {}

  return {
    id: user.id,
    publicId: user.public_id,
    name: user.name,
    role: user.role,
    profession: user.profession || null,
    company: user.company || null,
    avatar: user.avatar || null,
    townCity: user.town_city || null,
    interests,
    isVerified: Boolean(user.is_verified),
    createdAt: user.created_at,
    followerCount: followStats.followerCount,
    followingCount: followStats.followingCount,
    isFollowing: followStats.isFollowing,
    stats: {
      totalPosts: Number(postCountRow?.count || 0),
      totalAnswers: Number(commentCountRow?.count || 0)
    },
    recentPosts: posts
  };
}

function sqliteGetActiveDeveloperCount(): number {
  const stmt = db.prepare("SELECT COUNT(*) as count FROM users WHERE role = 'DEVELOPER' AND account_status = 'ACTIVE'");
  const res = stmt.get() as { count: number };
  return res?.count || 0;
}

function sqliteGetAllUsers(): Array<Omit<DbUser, 'password_hash' | 'salt'> & { postCount: number }> {
  const stmt = db.prepare(`
    SELECT u.id, u.public_id, u.name, u.email, u.phone, u.role, u.avatar, u.organization,
           u.town_city, u.profession, u.company, u.interests, u.is_restricted, u.restricted_reason,
           u.wallet_balance, u.is_verified, u.email_verified, u.phone_verified, u.account_status,
           u.must_change_password, u.assigned_properties, u.last_login_at, u.created_at, u.updated_at,
           COUNT(p.id) as postCount
    FROM users u
    LEFT JOIN community_posts p ON u.id = p.author_id
    GROUP BY u.id
    ORDER BY u.created_at DESC
  `);
  return stmt.all() as any;
}

function sqliteCreateUser(data: {
  name: string;
  email: string;
  phone?: string;
  role?: UserRole;
  avatar?: string;
  organization?: string;
  townCity?: string;
  password?: string;
  isVerified?: boolean;
  phoneVerified?: boolean;
}): DbUser {
  const id = `user_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const publicId = `usr_${crypto.randomBytes(4).toString('hex')}`;
  const normalizedEmail = data.email.trim().toLowerCase();
  const password = data.password || crypto.randomBytes(8).toString('hex');
  const { hash, salt } = hashPassword(password);
  const now = new Date().toISOString();
  const phoneVerifiedVal = data.phoneVerified !== undefined
    ? (data.phoneVerified ? 1 : 0)
    : (data.isVerified ? 1 : 0);

  const insert = db.prepare(`
    INSERT INTO users (id, public_id, name, email, phone, role, avatar, organization, town_city, wallet_balance, is_verified, email_verified, phone_verified, account_status, must_change_password, assigned_properties, password_hash, salt, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, 'ACTIVE', 0, '[]', ?, ?, ?, ?)
  `);

  insert.run(
    id,
    publicId,
    data.name.trim(),
    normalizedEmail,
    data.phone?.trim() || '',
    data.role || 'PROPERTY_SEEKER',
    data.avatar || 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?auto=format&fit=crop&w=256&q=80',
    data.organization?.trim() || '',
    data.townCity ?? null,
    data.isVerified ? 1 : 0,
    data.isVerified ? 1 : 0,
    phoneVerifiedVal,
    hash,
    salt,
    now,
    now
  );

  return sqliteFindUserById(id)!;
}

function sqliteUpdateUser(id: string, updates: Partial<{
  name: string;
  phone: string;
  organization: string;
  avatar: string;
  wallet_balance: number;
  assigned_properties: string;
  email_verified: number;
  phone_verified: number;
}>): DbUser | null {
  const fields: string[] = [];
  const values: any[] = [];

  for (const [key, val] of Object.entries(updates)) {
    if (val !== undefined) {
      fields.push(`${key} = ?`);
      values.push(val);
    }
  }

  if (fields.length === 0) return sqliteFindUserById(id);

  fields.push('updated_at = ?');
  values.push(new Date().toISOString());
  values.push(id);

  const query = `UPDATE users SET ${fields.join(', ')} WHERE id = ?`;
  db.prepare(query).run(...values);
  return sqliteFindUserById(id);
}

function sqliteUpdateProfileFields(
  id: string,
  fields: { townCity?: string | null; profession?: string | null; company?: string | null; avatar?: string | null; interests?: string[] | null; preferredLanguage?: string | null }
): DbUser | null {
  const sets: string[] = [];
  const values: Array<string | null> = [];
  if (fields.townCity !== undefined) {
    sets.push('town_city = ?');
    values.push(fields.townCity);
  }
  if (fields.profession !== undefined) {
    sets.push('profession = ?');
    values.push(fields.profession);
  }
  if (fields.company !== undefined) {
    sets.push('company = ?');
    values.push(fields.company);
  }
  if (fields.avatar !== undefined) {
    sets.push('avatar = ?');
    values.push(fields.avatar);
  }
  if (fields.interests !== undefined) {
    sets.push('interests = ?');
    values.push(fields.interests ? JSON.stringify(fields.interests) : null);
  }
  if (fields.preferredLanguage !== undefined) {
    sets.push('preferred_language = ?');
    values.push(fields.preferredLanguage);
  }
  if (sets.length === 0) return sqliteFindUserById(id);
  sets.push('updated_at = ?');
  values.push(new Date().toISOString());
  db.prepare(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`).run(...values, id);
  return sqliteFindUserById(id);
}

function sqliteCompleteUserProfile(
  id: string,
  fields: {
    name?: string;
    role?: UserRole;
    phone?: string | null;
    organization?: string | null;
    profession?: string | null;
    company?: string | null;
    interests?: string[] | null;
    avatar?: string | null;
    townCity?: string | null;
    isVerified?: number;
  }
): DbUser | null {
  const sets: string[] = [];
  const values: Array<any> = [];
  if (fields.name !== undefined) {
    sets.push('name = ?');
    values.push(fields.name);
  }
  if (fields.role !== undefined) {
    sets.push('role = ?');
    values.push(fields.role);
  }
  if (fields.phone !== undefined) {
    sets.push('phone = ?');
    values.push(fields.phone);
  }
  if (fields.organization !== undefined) {
    sets.push('organization = ?');
    values.push(fields.organization);
  }
  if (fields.townCity !== undefined) {
    sets.push('town_city = ?');
    values.push(fields.townCity);
  }
  if (fields.profession !== undefined) {
    sets.push('profession = ?');
    values.push(fields.profession);
  }
  if (fields.company !== undefined) {
    sets.push('company = ?');
    values.push(fields.company);
  }
  if (fields.avatar !== undefined) {
    sets.push('avatar = ?');
    values.push(fields.avatar);
  }
  if (fields.interests !== undefined) {
    sets.push('interests = ?');
    values.push(fields.interests ? JSON.stringify(fields.interests) : null);
  }
  if (fields.isVerified !== undefined) {
    sets.push('is_verified = ?');
    values.push(fields.isVerified);
  }
  if (sets.length === 0) return sqliteFindUserById(id);
  sets.push('updated_at = ?');
  values.push(new Date().toISOString());
  db.prepare(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`).run(...values, id);
  return sqliteFindUserById(id);
}

function sqliteUpdateUserRole(actor: DbUser, targetUserId: string, newRole: UserRole): { success: boolean; user?: DbUser; error?: string } {
  const targetUser = sqliteFindUserById(targetUserId);
  if (!targetUser) return { success: false, error: 'Target user not found' };

  const devCount = sqliteGetActiveDeveloperCount();
  const authCheck = canActorModifyRole(actor.role, targetUser.role, newRole, actor.id === targetUser.id, devCount);

  if (!authCheck.allowed) {
    sqliteCreateAuditLog({
      actorId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'ROLE_MODIFICATION_DENIED',
      targetId: targetUser.id,
      targetEmail: targetUser.email,
      details: { attemptedRole: newRole, currentRole: targetUser.role, reason: authCheck.reason },
      status: 'FAILED'
    });
    return { success: false, error: authCheck.reason };
  }

  const now = new Date().toISOString();
  db.prepare('UPDATE users SET role = ?, updated_at = ? WHERE id = ?').run(newRole, now, targetUser.id);

  sqliteCreateAuditLog({
    actorId: actor.id,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: newRole === 'SUPER_ADMIN' ? 'GRANT_SUPER_ADMIN' : targetUser.role === 'SUPER_ADMIN' ? 'REVOKE_SUPER_ADMIN' : 'UPDATE_ROLE',
    targetId: targetUser.id,
    targetEmail: targetUser.email,
    details: { previousRole: targetUser.role, newRole }
  });

  return { success: true, user: sqliteFindUserById(targetUserId)! };
}

function sqliteDeleteUser(actor: DbUser | { role: UserRole; id: string; email: string }, targetUserId: string): { success: boolean; error?: string } {
  const targetUser = sqliteFindUserById(targetUserId);
  if (!targetUser) return { success: false, error: 'User not found' };

  const devCount = sqliteGetActiveDeveloperCount();
  const check = canActorDisableOrDeleteUser(actor.role, targetUser.role, actor.id === targetUser.id, devCount);
  if (!check.allowed) {
    sqliteCreateAuditLog({
      actorId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'USER_DELETION_DENIED',
      targetId: targetUser.id,
      targetEmail: targetUser.email,
      details: { reason: check.reason },
      status: 'FAILED'
    });
    return { success: false, error: check.reason };
  }

  db.prepare('DELETE FROM users WHERE id = ?').run(targetUserId);

  sqliteCreateAuditLog({
    actorId: actor.id,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'DELETE_USER',
    targetId: targetUser.id,
    targetEmail: targetUser.email,
    details: { role: targetUser.role }
  });

  return { success: true };
}

function sqliteSuspendUser(actor: DbUser, targetUserId: string, suspend: boolean): { success: boolean; error?: string } {
  const targetUser = sqliteFindUserById(targetUserId);
  if (!targetUser) return { success: false, error: 'User not found' };

  const devCount = sqliteGetActiveDeveloperCount();
  const check = canActorDisableOrDeleteUser(actor.role, targetUser.role, actor.id === targetUser.id, devCount);
  if (!check.allowed) return { success: false, error: check.reason };

  const newStatus = suspend ? 'SUSPENDED' : 'ACTIVE';
  db.prepare('UPDATE users SET account_status = ?, updated_at = ? WHERE id = ?').run(newStatus, new Date().toISOString(), targetUserId);
  if (suspend) {
    sqliteRevokeAllUserSessions(targetUserId);
  }

  sqliteCreateAuditLog({
    actorId: actor.id,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: suspend ? 'SUSPEND_USER' : 'ACTIVATE_USER',
    targetId: targetUser.id,
    targetEmail: targetUser.email,
    details: { status: newStatus }
  });

  return { success: true };
}

function sqliteRestrictUser(
  actor: DbUser | { role: UserRole; id: string; email: string },
  targetUserId: string,
  restrict: boolean,
  reason?: string
): { success: boolean; error?: string; user?: DbUser } {
  const targetUser = sqliteFindUserById(targetUserId);
  if (!targetUser) return { success: false, error: 'User not found' };

  const check = canActorRestrictUser(actor.role, targetUser.role, actor.id === targetUser.id);
  if (!check.allowed) {
    sqliteCreateAuditLog({
      actorId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'USER_RESTRICTION_DENIED',
      targetId: targetUser.id,
      targetEmail: targetUser.email,
      details: { reason: check.reason },
      status: 'FAILED'
    });
    return { success: false, error: check.reason };
  }

  const isRestrictedVal = restrict ? 1 : 0;
  const restrictedReasonVal = restrict ? (reason?.trim() || 'Account restricted by administrator') : null;
  const newAccountStatus = restrict ? 'RESTRICTED' : 'ACTIVE';
  const now = new Date().toISOString();

  db.prepare(`
    UPDATE users
    SET is_restricted = ?, restricted_reason = ?, account_status = ?, updated_at = ?
    WHERE id = ?
  `).run(isRestrictedVal, restrictedReasonVal, newAccountStatus, now, targetUserId);

  sqliteCreateAuditLog({
    actorId: actor.id,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: restrict ? 'RESTRICT_USER' : 'UNRESTRICT_USER',
    targetId: targetUser.id,
    targetEmail: targetUser.email,
    details: { reason: restrictedReasonVal, isRestricted: isRestrictedVal }
  });

  const updatedUser = sqliteFindUserById(targetUserId);
  return { success: true, user: updatedUser! };
}

function sqliteChangePassword(userId: string, currentPass: string, newPass: string): boolean {
  const user = sqliteFindUserById(userId);
  if (!user) return false;
  const isValid = verifyPassword(currentPass, user.password_hash, user.salt);
  if (!isValid) return false;

  const { hash, salt } = hashPassword(newPass);
  const now = new Date().toISOString();
  db.prepare('UPDATE users SET password_hash = ?, salt = ?, must_change_password = 0, updated_at = ? WHERE id = ?').run(hash, salt, now, userId);
  sqliteRevokeAllUserSessions(userId);

  sqliteCreateAuditLog({
    actorId: user.id,
    actorEmail: user.email,
    actorRole: user.role,
    action: 'PASSWORD_CHANGED',
    targetId: user.id
  });

  return true;
}

function sqliteResetPassword(userId: string, newPass: string): boolean {
  const { hash, salt } = hashPassword(newPass);
  const now = new Date().toISOString();
  db.prepare('UPDATE users SET password_hash = ?, salt = ?, must_change_password = 0, updated_at = ? WHERE id = ?').run(hash, salt, now, userId);
  sqliteRevokeAllUserSessions(userId);
  return true;
}

function sqliteUpdateLastLogin(userId: string): void {
  const now = new Date().toISOString();
  db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(now, userId);
}

const sqliteRecoveryAttempts: { count: number; lockedUntil: number } = { count: 0, lockedUntil: 0 };

function sqliteRecoverDeveloperAccount(recoverySecret: string, newPassword: string): { success: boolean; error?: string } {
  const now = Date.now();
  if (sqliteRecoveryAttempts.lockedUntil > now) {
    const remainingSeconds = Math.ceil((sqliteRecoveryAttempts.lockedUntil - now) / 1000);
    return { success: false, error: `Emergency recovery endpoint is temporarily locked due to failed attempts. Try again in ${remainingSeconds} seconds.` };
  }

  const configuredSecret = process.env.DEVELOPER_RECOVERY_KEY || process.env.BOOTSTRAP_SECRET_TOKEN;
  if (!configuredSecret) {
    return { success: false, error: 'Emergency developer recovery is not configured on this server (DEVELOPER_RECOVERY_KEY is missing).' };
  }

  const secretBuffer = Buffer.from(recoverySecret);
  const configuredBuffer = Buffer.from(configuredSecret);
  const isMatch = secretBuffer.length === configuredBuffer.length && crypto.timingSafeEqual(secretBuffer, configuredBuffer);

  if (!isMatch) {
    sqliteRecoveryAttempts.count += 1;
    if (sqliteRecoveryAttempts.count >= 3) {
      sqliteRecoveryAttempts.lockedUntil = now + 15 * 60 * 1000;
      sqliteRecoveryAttempts.count = 0;
    }
    sqliteCreateAuditLog({
      actorId: 'anonymous_recovery_attempt',
      actorEmail: 'unknown',
      actorRole: 'SYSTEM',
      action: 'DEVELOPER_RECOVERY_FAILED_INVALID_KEY',
      status: 'FAILED',
      details: { attemptCount: sqliteRecoveryAttempts.count }
    });
    return { success: false, error: 'Invalid recovery authorization key.' };
  }

  sqliteRecoveryAttempts.count = 0;
  sqliteRecoveryAttempts.lockedUntil = 0;

  const devEmail = process.env.BOOTSTRAP_DEVELOPER_EMAIL?.trim().toLowerCase();
  if (!devEmail) {
    return { success: false, error: 'BOOTSTRAP_DEVELOPER_EMAIL is not configured. Recovery will not guess an account.' };
  }
  const devUser = sqliteFindUserByEmail(devEmail);

  if (!devUser) {
    return { success: false, error: 'Developer account is not provisioned. Run npm run bootstrap. Recovery does not create accounts.' };
  }

  sqliteResetPassword(devUser.id, newPassword);
  db.prepare("UPDATE users SET account_status = 'ACTIVE', updated_at = ? WHERE id = ?").run(new Date().toISOString(), devUser.id);

  sqliteCreateAuditLog({
    actorId: 'system_recovery',
    actorEmail: 'recovery@propertystudio.org',
    actorRole: 'SYSTEM',
    action: 'DEVELOPER_ACCOUNT_RECOVERED',
    targetId: devUser.id,
    targetEmail: devUser.email
  });

  return { success: true };
}

function sqliteBootstrapProductionAccounts(): void {
  const now = new Date().toISOString();
  const devEmail = process.env.BOOTSTRAP_DEVELOPER_EMAIL?.trim().toLowerCase();
  const devPassword = process.env.BOOTSTRAP_DEVELOPER_PASSWORD;
  const adminEmail = process.env.BOOTSTRAP_SUPER_ADMIN_EMAIL?.trim().toLowerCase();
  const adminPassword = process.env.BOOTSTRAP_SUPER_ADMIN_PASSWORD;
  if (!devEmail || !devPassword || !adminEmail || !adminPassword) {
    throw new Error('Bootstrap requires BOOTSTRAP_DEVELOPER_EMAIL, BOOTSTRAP_DEVELOPER_PASSWORD, BOOTSTRAP_SUPER_ADMIN_EMAIL, and BOOTSTRAP_SUPER_ADMIN_PASSWORD. Refusing to invent credentials.');
  }

  const existingDev = sqliteFindUserByEmail(devEmail);

  if (!existingDev) {
    const { hash, salt } = hashPassword(devPassword);
    const devId = 'user_dev_' + crypto.randomBytes(4).toString('hex');
    const publicId = 'dev_' + crypto.randomBytes(3).toString('hex');

    db.prepare(`
      INSERT INTO users (id, public_id, name, email, phone, role, avatar, organization, wallet_balance, is_verified, email_verified, phone_verified, account_status, must_change_password, assigned_properties, password_hash, salt, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 'DEVELOPER', ?, ?, 0, 1, 1, 1, 'ACTIVE', 0, '[]', ?, ?, ?, ?)
    `).run(
      devId,
      publicId,
      'Platform Developer',
      devEmail,
      '',
      '',
      'Property Studio',
      hash,
      salt,
      now,
      now
    );

    sqliteCreateAuditLog({
      actorId: 'system',
      actorEmail: 'system@propertystudio.org',
      actorRole: 'SYSTEM',
      action: 'BOOTSTRAP_DEVELOPER_CREATED',
      targetId: devId,
      targetEmail: devEmail,
      details: { role: 'DEVELOPER' }
    });
  }

  const existingAdmin = sqliteFindUserByEmail(adminEmail);

  if (!existingAdmin) {
    const { hash, salt } = hashPassword(adminPassword);
    const adminId = 'user_admin_' + crypto.randomBytes(4).toString('hex');
    const publicId = 'admin_' + crypto.randomBytes(3).toString('hex');

    db.prepare(`
      INSERT INTO users (id, public_id, name, email, phone, role, avatar, organization, wallet_balance, is_verified, email_verified, phone_verified, account_status, must_change_password, assigned_properties, password_hash, salt, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 'SUPER_ADMIN', ?, ?, 0, 1, 1, 1, 'ACTIVE', 0, '[]', ?, ?, ?, ?)
    `).run(
      adminId,
      publicId,
      'Platform Super Admin',
      adminEmail,
      '',
      '',
      'Property Studio',
      hash,
      salt,
      now,
      now
    );

    sqliteCreateAuditLog({
      actorId: 'system',
      actorEmail: 'system@propertystudio.org',
      actorRole: 'SYSTEM',
      action: 'BOOTSTRAP_SUPER_ADMIN_CREATED',
      targetId: adminId,
      targetEmail: adminEmail,
      details: { role: 'SUPER_ADMIN' }
    });
  }

}

function sqliteCreateSession(userId: string, userAgent?: string, ipAddress?: string): { token: string; session: DbSession } {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(rawToken);
  const now = new Date().toISOString();
  const expiresAt = Date.now() + 30 * 24 * 60 * 60 * 1000;

  const stmt = db.prepare(`
    INSERT INTO sessions (id, user_id, expires_at, is_revoked, user_agent, ip_address, created_at)
    VALUES (?, ?, ?, 0, ?, ?, ?)
  `);
  stmt.run(tokenHash, userId, expiresAt, userAgent || null, ipAddress || null, now);

  const session: DbSession = {
    id: tokenHash,
    user_id: userId,
    expires_at: expiresAt,
    is_revoked: 0,
    user_agent: userAgent,
    ip_address: ipAddress,
    created_at: now
  };

  return { token: rawToken, session };
}

function sqliteGetSession(rawToken: string): (DbSession & { user: DbUser }) | null {
  if (!rawToken) return null;
  const tokenHash = hashToken(rawToken);

  const stmt = db.prepare(`
    SELECT s.*, u.id as u_id, u.public_id, u.name, u.email, u.phone, u.role, u.avatar, u.organization,
           u.town_city, u.profession, u.company, u.interests, u.is_restricted, u.restricted_reason,
           u.wallet_balance, u.is_verified, u.email_verified, u.phone_verified, u.account_status,
           u.preferred_language,
           u.must_change_password, u.assigned_properties, u.created_at as u_created_at, u.updated_at as u_updated_at
    FROM sessions s
    JOIN users u ON s.user_id = u.id
    WHERE s.id = ? AND s.is_revoked = 0
  `);
  const row = stmt.get(tokenHash) as any;
  if (!row) return null;

  if (Date.now() > row.expires_at) {
    sqliteRevokeSession(rawToken);
    return null;
  }

  if (row.account_status === 'DISABLED' || row.account_status === 'SUSPENDED') {
    return null;
  }

  return {
    id: row.id,
    user_id: row.user_id,
    expires_at: row.expires_at,
    is_revoked: row.is_revoked,
    user_agent: row.user_agent,
    ip_address: row.ip_address,
    created_at: row.created_at,
    user: {
      id: row.u_id,
      public_id: row.public_id,
      name: row.name,
      email: row.email,
      phone: row.phone,
      role: row.role,
      avatar: row.avatar,
      organization: row.organization,
      town_city: row.town_city || null,
      profession: row.profession || null,
      company: row.company || null,
      interests: row.interests || '[]',
      is_restricted: Number(row.is_restricted || 0),
      restricted_reason: row.restricted_reason || null,
      wallet_balance: row.wallet_balance,
      is_verified: row.is_verified,
      email_verified: row.email_verified,
      phone_verified: row.phone_verified,
      account_status: row.account_status,
      preferred_language: row.preferred_language || 'en',
      must_change_password: row.must_change_password,
      assigned_properties: row.assigned_properties,
      password_hash: '',
      salt: '',
      last_login_at: null,
      created_at: row.u_created_at,
      updated_at: row.u_updated_at
    }
  };
}

function sqliteRevokeSession(rawToken: string): boolean {
  const tokenHash = hashToken(rawToken);
  const stmt = db.prepare('UPDATE sessions SET is_revoked = 1 WHERE id = ?');
  stmt.run(tokenHash);
  return true;
}

function sqliteRevokeAllUserSessions(userId: string): boolean {
  const stmt = db.prepare('UPDATE sessions SET is_revoked = 1 WHERE user_id = ?');
  stmt.run(userId);
  return true;
}

let sqliteTransactionDepth = 0;

function sqliteTransaction<T>(fn: () => T): T {
  const database = getSqliteDb();
  const outer = sqliteTransactionDepth === 0;
  if (outer) database.exec('BEGIN IMMEDIATE');
  sqliteTransactionDepth += 1;
  try {
    const result = fn();
    if (outer) database.exec('COMMIT');
    return result;
  } catch (error) {
    if (outer) {
      try {
        database.exec('ROLLBACK');
      } catch {
        // The original error is the one the caller needs.
      }
    }
    throw error;
  } finally {
    sqliteTransactionDepth -= 1;
  }
}

function sqliteRunner(): SyncOtpClaimRunner {
  const database = getSqliteDb();
  return {
    query(sql: string, params: unknown[]) {
      const statement = database.prepare(sql);
      const values = params as Array<string | number | null>;
      if (/^\s*select/i.test(sql)) {
        const rows = statement.all(...values) as Array<{ id: string; otp_hash: string; expires_at: number; attempt_count: number }>;
        return { rows, changes: rows.length };
      }
      const result = statement.run(...values);
      return { rows: [], changes: Number(result.changes || 0) };
    }
  };
}

function sqliteGenerateOtp(target: string, type: 'EMAIL_VERIFICATION' | 'PHONE_VERIFICATION' | 'PASSWORD_RESET'): { otp: string; expiresAt: number } {
  return sqliteTransaction(() => {
    const database = getSqliteDb();
    const normalizedTarget = canonicalOtpTarget(type, target);
    const recentOtp = database.prepare(`
      SELECT created_at FROM otps
      WHERE target = ? AND type = ? AND consumed_at IS NULL
      ORDER BY created_at DESC
      LIMIT 1
    `).get(normalizedTarget, type) as { created_at: string } | undefined;

    if (recentOtp) {
      const elapsed = Date.now() - new Date(recentOtp.created_at).getTime();
      if (elapsed < OTP_RESEND_COOLDOWN_MS) {
        const waitSeconds = Math.ceil((OTP_RESEND_COOLDOWN_MS - elapsed) / 1000);
        throw new OtpCooldownError(waitSeconds);
      }
    }

    const otp = generateOtpCode();
    const expiresAt = Date.now() + OTP_TTL_MS;
    const id = `otp_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const now = new Date().toISOString();
    database.prepare('DELETE FROM otps WHERE target = ? AND type = ? AND consumed_at IS NULL').run(normalizedTarget, type);
    database.prepare(`
      INSERT INTO otps (id, target, type, otp_hash, otp_raw, expires_at, attempt_count, is_verified, consumed_at, created_at)
      VALUES (?, ?, ?, ?, NULL, ?, 0, 0, NULL, ?)
    `).run(id, normalizedTarget, type, sealOtp(otp), expiresAt, now);
    return { otp, expiresAt };
  });
}

function sqliteVerifyOtp(target: string, type: string, code: string): boolean {
  const normalizedTarget = canonicalOtpTarget(type, target);
  return sqliteTransaction(() => claimOtpProofSync(sqliteRunner(), normalizedTarget, type, code));
}

function sqliteMarkPhoneOtpVerifiedByProvider(phone: string, verifiedCode: string): boolean {
  const normalizedTarget = canonicalOtpTarget('PHONE_VERIFICATION', phone);
  const codeHash = sealOtp(verifiedCode);
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const expiresAt = now + OTP_TTL_MS;

  return sqliteTransaction(() => {
    const database = getSqliteDb();
    database.prepare(`
      UPDATE otps
      SET is_verified = 1,
          otp_hash = ?,
          consumed_at = ?
      WHERE target = ?
        AND type = 'PHONE_VERIFICATION'
        AND consumed_at IS NULL
    `).run(codeHash, nowIso, normalizedTarget);

    database.prepare(`
      DELETE FROM otps
      WHERE target = ? AND type = 'PHONE_REGISTRATION_GRANT' AND consumed_at IS NULL
    `).run(normalizedTarget);

    const grantId = `g_${crypto.randomBytes(16).toString('hex')}`;
    database.prepare(`
      INSERT INTO otps (id, target, type, otp_hash, otp_raw, expires_at, attempt_count, is_verified, consumed_at, created_at)
      VALUES (?, ?, 'PHONE_REGISTRATION_GRANT', ?, NULL, ?, 0, 0, NULL, ?)
    `).run(grantId, normalizedTarget, codeHash, expiresAt, nowIso);

    return true;
  });
}

function sqlitePhoneTaken(e164: string): boolean {
  if (!indianNationalDigits(e164)) return false;
  const rows = getSqliteDb().prepare(`SELECT phone FROM users`).all() as Array<{ phone: string | null }>;
  return rows.some((row) => storedPhoneMatches(row.phone, e164));
}

function sqliteFindUserByPhone(phone: string): DbUser | null {
  if (!indianNationalDigits(phone)) return null;
  const rows = getSqliteDb().prepare(`SELECT id, phone FROM users`).all() as Array<{ id: string; phone: string | null }>;
  const match = rows.find((row) => storedPhoneMatches(row.phone, phone));
  if (match) return sqliteFindUserById(match.id);
  return null;
}

function sqliteAssociateVerifiedPhone(userId: string, phone: string): DbUser | null {
  const normalized = normalizeIndianMobile(phone) || phone.trim();
  const now = new Date().toISOString();
  getSqliteDb().prepare(`UPDATE users SET phone = ?, phone_verified = 1, updated_at = ? WHERE id = ?`).run(normalized, now, userId);
  return sqliteFindUserById(userId);
}

function sqliteRegisterVerifiedUser(data: {
  name: string;
  email: string;
  password: string;
  role: UserRole;
  phone?: string;
  organization?: string;
  townCity?: string;
  otp?: string;
  phoneOtp?: string;
  requirePhone?: boolean;
}): DbUser {
  const email = data.email.trim().toLowerCase();
  const phone = data.phone?.trim()
    ? (normalizeIndianMobile(data.phone) || data.phone.trim())
    : '';
  return sqliteTransaction(() => {
    const hasPhoneOtp = Boolean(data.phoneOtp && String(data.phoneOtp).trim());
    const hasEmailOtp = Boolean(data.otp && String(data.otp).trim());

    if (!hasPhoneOtp && !hasEmailOtp) {
      throw new RegistrationRejected(400, 'Verification code is required to complete registration');
    }

    if (hasEmailOtp) {
      const emailOk = claimOtpProofSync(sqliteRunner(), email, 'EMAIL_VERIFICATION', String(data.otp), { issueGrant: false, allowGrantFallback: true });
      if (!emailOk && !hasPhoneOtp) throw new RegistrationRejected(400, 'Invalid or expired email verification code');
    }

    if (hasPhoneOtp) {
      if (!phone) {
        throw new RegistrationRejected(400, 'A valid Indian mobile number is required');
      }
      const canonicalPhone = canonicalOtpTarget('PHONE_VERIFICATION', phone);
      const phoneOk = claimOtpProofSync(sqliteRunner(), canonicalPhone, 'PHONE_VERIFICATION', String(data.phoneOtp), { issueGrant: false, allowGrantFallback: true });
      if (!phoneOk) {
        throw new RegistrationRejected(400, 'Invalid or expired WhatsApp verification code');
      }
      if (sqlitePhoneTaken(phone)) {
        throw new RegistrationRejected(400, 'An account with this mobile number already exists');
      }
    } else if (data.requirePhone) {
      throw new RegistrationRejected(400, 'Mobile number OTP verification is required for registration. Please verify your mobile phone.');
    }

    try {
      const user = sqliteCreateUser({
        name: data.name,
        email,
        password: data.password,
        role: data.role,
        phone,
        organization: data.organization,
        townCity: data.townCity?.trim() || 'Hyderabad, Telangana, India',
        isVerified: true
      });
      if (hasPhoneOtp || data.requirePhone) {
        getSqliteDb().prepare('UPDATE users SET phone_verified = 1 WHERE id = ?').run(user.id);
        user.phone_verified = 1;
      }
      return user;
    } catch (error) {
      if (isUniqueEmailError(error)) throw new RegistrationRejected(400, 'An account with this email address already exists');
      throw error;
    }
  });
}

function sqliteIsTargetVerified(
  _target: string,
  _type: 'EMAIL_VERIFICATION' | 'PHONE_VERIFICATION' | 'PASSWORD_RESET'
): boolean {
  return false;
}

function sqliteCreateAuditLog(entry: {
  actorId: string;
  actorEmail: string;
  actorRole: string;
  action: string;
  targetId?: string;
  targetEmail?: string;
  details?: any;
  ipAddress?: string;
  status?: 'SUCCESS' | 'FAILED';
}): DbAuditLog {
  const id = `audit_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const now = new Date().toISOString();
  const detailsStr = typeof entry.details === 'string' ? entry.details : JSON.stringify(entry.details || {});

  const stmt = db.prepare(`
    INSERT INTO audit_logs (id, actor_id, actor_email, actor_role, action, target_id, target_email, details, ip_address, status, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  stmt.run(
    id,
    entry.actorId,
    entry.actorEmail,
    entry.actorRole,
    entry.action,
    entry.targetId || null,
    entry.targetEmail || null,
    detailsStr,
    entry.ipAddress || null,
    entry.status || 'SUCCESS',
    now
  );

  return {
    id,
    actor_id: entry.actorId,
    actor_email: entry.actorEmail,
    actor_role: entry.actorRole,
    action: entry.action,
    target_id: entry.targetId,
    target_email: entry.targetEmail,
    details: detailsStr,
    ip_address: entry.ipAddress,
    status: entry.status || 'SUCCESS',
    created_at: now
  };
}

function sqliteGetAuditLogs(limit = 50, offset = 0, filterAction?: string): DbAuditLog[] {
  if (filterAction) {
    const stmt = db.prepare('SELECT * FROM audit_logs WHERE action = ? ORDER BY created_at DESC LIMIT ? OFFSET ?');
    return stmt.all(filterAction, limit, offset) as unknown as DbAuditLog[];
  }
  const stmt = db.prepare('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT ? OFFSET ?');
  return stmt.all(limit, offset) as unknown as DbAuditLog[];
}

function sqliteGetActivityGrowthData(period: '7D' | '30D' | '90D' | '1Y'): ActivityGrowthData {
  const now = new Date();
  const buckets: ActivityBucket[] = [];
  let dateRange = '';

  const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  interface WindowDef {
    label: string;
    fullDate: string;
    startIso: string;
    endIso: string;
  }

  const windows: WindowDef[] = [];

  if (period === '7D') {
    for (let i = 6; i >= 0; i--) {
      const d = new Date(now.getTime() - i * 86400000);
      const start = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 0, 0, 0, 0));
      const end = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1, 0, 0, 0, 0));
      windows.push({
        label: dayNames[start.getUTCDay()],
        fullDate: start.toISOString().split('T')[0],
        startIso: start.toISOString(),
        endIso: end.toISOString()
      });
    }
    dateRange = `${monthNames[new Date(windows[0].startIso).getUTCMonth()]} ${new Date(windows[0].startIso).getUTCDate()} – ${monthNames[now.getUTCMonth()]} ${now.getUTCDate()}, ${now.getUTCFullYear()}`;
  } else if (period === '30D') {
    for (let i = 5; i >= 0; i--) {
      const endMs = now.getTime() - i * 5 * 86400000;
      const startMs = endMs - 5 * 86400000;
      const start = new Date(startMs);
      const end = new Date(endMs);
      windows.push({
        label: `${monthNames[start.getUTCMonth()]} ${start.getUTCDate()}`,
        fullDate: `${start.toISOString().split('T')[0]} to ${end.toISOString().split('T')[0]}`,
        startIso: start.toISOString(),
        endIso: end.toISOString()
      });
    }
    dateRange = `Last 30 Days (${monthNames[new Date(windows[0].startIso).getUTCMonth()]} ${new Date(windows[0].startIso).getUTCDate()} – ${monthNames[now.getUTCMonth()]} ${now.getUTCDate()}, ${now.getUTCFullYear()})`;
  } else if (period === '90D') {
    for (let i = 5; i >= 0; i--) {
      const endMs = now.getTime() - i * 15 * 86400000;
      const startMs = endMs - 15 * 86400000;
      const start = new Date(startMs);
      const end = new Date(endMs);
      windows.push({
        label: `${monthNames[start.getUTCMonth()]} ${start.getUTCDate()}`,
        fullDate: `${start.toISOString().split('T')[0]} to ${end.toISOString().split('T')[0]}`,
        startIso: start.toISOString(),
        endIso: end.toISOString()
      });
    }
    dateRange = `Last 90 Days (${monthNames[new Date(windows[0].startIso).getUTCMonth()]} ${new Date(windows[0].startIso).getUTCDate()} – ${monthNames[now.getUTCMonth()]} ${now.getUTCDate()}, ${now.getUTCFullYear()})`;
  } else {
    for (let i = 11; i >= 0; i--) {
      const mDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
      const mEnd = new Date(Date.UTC(mDate.getUTCFullYear(), mDate.getUTCMonth() + 1, 1));
      windows.push({
        label: monthNames[mDate.getUTCMonth()],
        fullDate: `${monthNames[mDate.getUTCMonth()]} ${mDate.getUTCFullYear()}`,
        startIso: mDate.toISOString(),
        endIso: mEnd.toISOString()
      });
    }
    dateRange = `Last 12 Months (${windows[0].label} ${new Date(windows[0].startIso).getUTCFullYear()} – ${windows[windows.length - 1].label} ${now.getUTCFullYear()})`;
  }

  let totalEvents = 0;
  let peakValue = 0;

  for (const win of windows) {
    let auditCount = 0;
    let postCount = 0;
    let userCount = 0;
    let txnCount = 0;

    try {
      const row = db.prepare(`
        SELECT
          (SELECT COUNT(*) FROM audit_logs WHERE created_at >= ? AND created_at < ?) AS audit_count,
          (SELECT COUNT(*) FROM community_posts WHERE created_at >= ? AND created_at < ? AND status != 'DELETED') AS post_count,
          (SELECT COUNT(*) FROM users WHERE created_at >= ? AND created_at < ?) AS user_count,
          (SELECT COUNT(*) FROM wallet_ledger WHERE created_at >= ? AND created_at < ?) AS txn_count
      `).get(
        win.startIso, win.endIso,
        win.startIso, win.endIso,
        win.startIso, win.endIso,
        win.startIso, win.endIso
      ) as any;

      auditCount = Number(row?.audit_count || 0);
      postCount = Number(row?.post_count || 0);
      userCount = Number(row?.user_count || 0);
      txnCount = Number(row?.txn_count || 0);
    } catch {
      auditCount = 0;
    }

    const count = auditCount + postCount + userCount + txnCount;
    totalEvents += count;
    if (count > peakValue) peakValue = count;

    buckets.push({
      label: win.label,
      fullDate: win.fullDate,
      count,
      breakdown: {
        audit: auditCount,
        posts: postCount,
        users: userCount,
        txns: txnCount
      }
    });
  }

  const mid = Math.floor(buckets.length / 2);
  const firstHalf = buckets.slice(0, mid).reduce((sum, b) => sum + b.count, 0);
  const secondHalf = buckets.slice(mid).reduce((sum, b) => sum + b.count, 0);

  let growthRate = '+0.0%';
  if (firstHalf > 0) {
    const diff = ((secondHalf - firstHalf) / firstHalf) * 100;
    growthRate = `${diff >= 0 ? '+' : ''}${diff.toFixed(1)}%`;
  } else if (secondHalf > 0) {
    growthRate = '+100.0%';
  }

  return {
    period,
    dateRange,
    totalEvents,
    growthRate,
    peakValue,
    isEmpty: totalEvents === 0,
    buckets
  };
}

function sqliteGetAllPosts(params?: {
  communityId?: string;
  topic?: string;
  mediaType?: string;
  q?: string;
  limit?: number;
  offset?: number;
  currentUserId?: string;
  currentUserRole?: string;
  status?: string;
}): any[] {
  let query = "SELECT p.* FROM community_posts p WHERE 1=1 AND p.status != 'DELETED'";
  const args: any[] = [];

  if (params?.status) {
    query += ' AND p.status = ?';
    args.push(params.status);
  } else if (params?.currentUserRole === 'SUPER_ADMIN' || params?.currentUserRole === 'DEVELOPER') {
    // Platform administrators see active & pending posts in general feed, excluding DELETED unless requested
    query += " AND p.status != 'DELETED'";
  } else if (params?.currentUserId) {
    query += " AND ((p.status IN ('APPROVED', 'PUBLISHED', 'PENDING_DELETION')) OR (p.author_id = ? AND p.status IN ('PENDING_APPROVAL', 'REJECTED', 'SUSPENDED', 'PENDING_DELETION')))";
    args.push(params.currentUserId);
  } else {
    query += " AND p.status IN ('APPROVED', 'PUBLISHED', 'PENDING_DELETION')";
  }

  if (params?.communityId) {
    query += ' AND p.community_id = ?';
    args.push(params.communityId);
  }

  if (params?.topic && params.topic !== 'ALL') {
    query += ' AND p.topic = ?';
    args.push(params.topic);
  }

  if (params?.mediaType && params.mediaType !== 'ALL') {
    query += ' AND p.media_type = ?';
    args.push(params.mediaType);
  }

  if (params?.q) {
    query += " AND (LOWER(p.title) LIKE ? ESCAPE '\\' OR LOWER(p.content) LIKE ? ESCAPE '\\')";
    const pattern = communitySearchLikePattern(params.q);
    args.push(pattern, pattern);
  }

  query += ' ORDER BY p.is_pinned DESC, p.created_at DESC';

  if (params?.limit) {
    query += ' LIMIT ? OFFSET ?';
    args.push(params.limit, params.offset || 0);
  }

  const posts = db.prepare(query).all(...args) as unknown as DbCommunityPost[];
  const userLikedPostIds = params?.currentUserId ? sqliteGetUserLikedPostIds(params.currentUserId) : new Set<string>();

  return posts.map(p => {
    let pollOptions = [];
    try { pollOptions = JSON.parse(p.poll_options || '[]'); } catch {}
    let pollVotes: Record<string, string> = {};
    try { pollVotes = JSON.parse(p.poll_votes || '{}'); } catch {}
    const userVotedOptionId = params?.currentUserId && pollVotes[params.currentUserId] ? pollVotes[params.currentUserId] : null;

    return {
      id: p.id,
      authorId: p.author_id,
      authorName: p.author_name,
      authorRole: p.author_role,
      communityId: p.community_id,
      communityName: p.community_name,
      propertyId: p.property_id,
      propertyName: p.property_name,
      topic: p.topic,
      title: p.title,
      content: p.content,
      links: JSON.parse(p.links || '[]'),
      attachments: JSON.parse(p.attachments || '[]'),
      mediaType: p.media_type || 'POST',
      mediaUrl: p.media_url,
      thumbnailUrl: p.thumbnail_url,
      duration: p.duration,
      status: p.status,
      upvotes: p.upvotes,
      userLiked: userLikedPostIds.has(p.id),
      commentsCount: p.comments_count || 0,
      isPinned: Boolean(p.is_pinned),
      isFlagged: Boolean(p.is_flagged),
      postType: (p.post_type as any) || 'POST',
      visibility: (p.visibility as any) || 'PUBLIC',
      pollOptions,
      userVotedOptionId,
      amaHostName: p.ama_host_name || null,
      amaHostRole: p.ama_host_role || null,
      amaStatus: p.ama_status || null,
      amaStartTime: p.ama_start_time || null,
      amaEndTime: p.ama_end_time || null,
      replies: sqliteGetRepliesForPost(p.id),
      rejectionReason: p.rejection_reason || null,
      deletionStatus: p.deletion_status || 'NONE',
      deletionReason: p.deletion_reason || null,
      deletionRequestedAt: p.deletion_requested_at || null,
      deletionRequestedBy: p.deletion_requested_by || null,
      deletionReviewedAt: p.deletion_reviewed_at || null,
      deletionReviewedBy: p.deletion_reviewed_by || null,
      deletionRejectionReason: p.deletion_rejection_reason || null,
      previousStatus: p.previous_status || null,
      createdAt: p.created_at,
      updatedAt: p.updated_at
    };
  });
}

function sqliteGetPostById(postId: string, currentUserId?: string): any {
  const stmt = db.prepare('SELECT * FROM community_posts WHERE id = ?');
  const p = stmt.get(postId) as DbCommunityPost | undefined;
  if (!p) return null;

  const userLiked = currentUserId ? sqliteIsPostLikedByUser(postId, currentUserId) : false;

  let pollOptions = [];
  try { pollOptions = JSON.parse(p.poll_options || '[]'); } catch {}
  let pollVotes: Record<string, string> = {};
  try { pollVotes = JSON.parse(p.poll_votes || '{}'); } catch {}
  const userVotedOptionId = currentUserId && pollVotes[currentUserId] ? pollVotes[currentUserId] : null;

  return {
    id: p.id,
    authorId: p.author_id,
    authorName: p.author_name,
    authorRole: p.author_role,
    communityId: p.community_id,
    communityName: p.community_name,
    propertyId: p.property_id,
    propertyName: p.property_name,
    topic: p.topic,
    title: p.title,
    content: p.content,
    links: JSON.parse(p.links || '[]'),
    attachments: JSON.parse(p.attachments || '[]'),
    mediaType: p.media_type || 'POST',
    mediaUrl: p.media_url,
    thumbnailUrl: p.thumbnail_url,
    duration: p.duration,
    status: p.status,
    upvotes: p.upvotes,
    userLiked,
    commentsCount: p.comments_count || 0,
    isPinned: Boolean(p.is_pinned),
    isFlagged: Boolean(p.is_flagged),
    postType: (p.post_type as any) || 'POST',
    visibility: (p.visibility as any) || 'PUBLIC',
    pollOptions,
    userVotedOptionId,
    amaHostName: p.ama_host_name || null,
    amaHostRole: p.ama_host_role || null,
    amaStatus: p.ama_status || null,
    amaStartTime: p.ama_start_time || null,
    amaEndTime: p.ama_end_time || null,
    replies: sqliteGetRepliesForPost(p.id),
    comments: sqliteGetCommentsForPost(p.id, currentUserId),
    rejectionReason: p.rejection_reason || null,
    deletionStatus: p.deletion_status || 'NONE',
    deletionReason: p.deletion_reason || null,
    deletionRequestedAt: p.deletion_requested_at || null,
    deletionRequestedBy: p.deletion_requested_by || null,
    deletionReviewedAt: p.deletion_reviewed_at || null,
    deletionReviewedBy: p.deletion_reviewed_by || null,
    deletionRejectionReason: p.deletion_rejection_reason || null,
    previousStatus: p.previous_status || null,
    createdAt: p.created_at,
    updatedAt: p.updated_at
  };
}

function sqliteCreatePost(post: {
  authorId?: string;
  authorName: string;
  authorRole: string;
  communityId?: string;
  communityName?: string;
  propertyId?: string;
  propertyName?: string;
  topic: string;
  title: string;
  content: string;
  links?: Array<{ title: string; url: string }>;
  attachments?: Array<{ type: string; url: string; name: string }>;
  mediaType?: 'POST' | 'PODCAST' | 'VIDEO';
  mediaUrl?: string;
  thumbnailUrl?: string;
  duration?: string;
  postType?: 'QUESTION' | 'POST' | 'POLL' | 'AMA';
  visibility?: 'PUBLIC' | 'COMMUNITY';
  pollOptions?: Array<{ id: string; text: string; votes?: number }>;
  amaHostName?: string;
  amaHostRole?: string;
  amaStatus?: 'UPCOMING' | 'LIVE' | 'ENDED';
  amaStartTime?: string;
  amaEndTime?: string;
}): any {
  const id = `post_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const now = new Date().toISOString();
  const linksStr = JSON.stringify(post.links || []);
  const attachmentsStr = JSON.stringify(post.attachments || []);
  const pollOptionsStr = post.pollOptions ? JSON.stringify(post.pollOptions) : null;
  const pollVotesStr = post.pollOptions ? JSON.stringify({}) : null;

  const initialStatus = (post.authorRole === 'SUPER_ADMIN' || post.authorRole === 'DEVELOPER' || post.postType === 'QUESTION')
    ? 'APPROVED'
    : 'PENDING_APPROVAL';

  const stmt = db.prepare(`
    INSERT INTO community_posts (
      id, author_id, author_name, author_role, community_id, community_name,
      property_id, property_name, topic, title, content, links, attachments,
      media_type, media_url, thumbnail_url, duration, status, upvotes, comments_count,
      is_pinned, is_flagged, post_type, visibility, poll_options, poll_votes,
      ama_host_name, ama_host_role, ama_status, ama_start_time, ama_end_time,
      created_at, updated_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  stmt.run(
    id,
    post.authorId || null,
    post.authorName,
    post.authorRole,
    post.communityId || null,
    post.communityName || null,
    post.propertyId || null,
    post.propertyName || null,
    post.topic,
    post.title,
    post.content,
    linksStr,
    attachmentsStr,
    post.mediaType || 'POST',
    post.mediaUrl || null,
    post.thumbnailUrl || null,
    post.duration || null,
    initialStatus,
    post.postType || 'POST',
    post.visibility || 'PUBLIC',
    pollOptionsStr,
    pollVotesStr,
    post.amaHostName || null,
    post.amaHostRole || null,
    post.amaStatus || (post.postType === 'AMA' ? 'UPCOMING' : null),
    post.amaStartTime || null,
    post.amaEndTime || null,
    now,
    now
  );

  sqliteRecordCommunityEvent('POST_CREATED', {
    id,
    title: post.title,
    authorName: post.authorName,
    communityId: post.communityId,
    mediaType: post.mediaType || 'POST',
    status: initialStatus
  }, post.authorId || null);

  return sqliteGetPostById(id);
}

function sqliteUpdatePost(
  postId: string,
  authorId: string,
  updates: Partial<{ title: string; content: string; links: any[]; attachments: any[] }>,
  isElevated = false
): any {
  const post = db.prepare('SELECT * FROM community_posts WHERE id = ?').get(postId) as DbCommunityPost | undefined;
  if (!post) return null;
  if (!isElevated && post.author_id !== authorId) return null;

  const now = new Date().toISOString();
  const title = updates.title || post.title;
  const content = updates.content || post.content;
  const links = updates.links ? JSON.stringify(updates.links) : post.links;
  const attachments = updates.attachments ? JSON.stringify(updates.attachments) : post.attachments;

  db.prepare(`
    UPDATE community_posts
    SET title = ?, content = ?, links = ?, attachments = ?, status = 'PENDING_APPROVAL', updated_at = ?
    WHERE id = ?
  `).run(title, content, links, attachments, now, postId);

  sqliteRecordCommunityEvent('POST_UPDATED', {
    id: postId,
    title,
    status: 'PENDING_APPROVAL',
    authorId: post.author_id
  }, post.author_id || null);
  return sqliteGetPostById(postId);
}

function sqliteDeletePost(postId: string, actorId?: string, isElevated = false): boolean {
  const post = db.prepare('SELECT * FROM community_posts WHERE id = ?').get(postId) as DbCommunityPost | undefined;
  if (!post) return false;
  if (actorId && !isElevated && post.author_id !== actorId) return false;

  const now = new Date().toISOString();
  db.prepare(
    `UPDATE community_posts 
     SET status = 'DELETED', 
         deletion_status = 'APPROVED', 
         deletion_reviewed_at = ?, 
         deletion_reviewed_by = ?, 
         updated_at = ? 
     WHERE id = ?`
  ).run(now, actorId || null, now, postId);
  sqliteRecordCommunityEvent('POST_DELETED', { id: postId, actorId });
  return true;
}

function sqliteRequestPostDeletion(
  postId: string,
  actorId: string,
  reason: string
): { success: boolean; error?: string; post?: any } {
  const post = db.prepare('SELECT * FROM community_posts WHERE id = ?').get(postId) as DbCommunityPost | undefined;
  if (!post) {
    return { success: false, error: 'Post not found' };
  }
  if (post.author_id !== actorId) {
    return { success: false, error: 'Forbidden: Only the post author can request deletion.' };
  }
  if (post.status === 'DELETED') {
    return { success: false, error: 'Post is already deleted.' };
  }
  if (post.status === 'PENDING_DELETION' || (post as any).deletion_status === 'PENDING') {
    return { success: false, error: 'A deletion request is already pending review for this post.' };
  }

  const now = new Date().toISOString();
  const prevStatus = post.status;
  db.prepare(
    `UPDATE community_posts 
     SET status = 'PENDING_DELETION',
         deletion_status = 'PENDING',
         deletion_reason = ?,
         deletion_requested_at = ?,
         deletion_requested_by = ?,
         previous_status = ?,
         updated_at = ?
     WHERE id = ?`
  ).run(reason.trim(), now, actorId, prevStatus, now, postId);

  sqliteRecordCommunityEvent('POST_DELETION_REQUESTED', {
    id: postId,
    authorId: post.author_id,
    reason: reason.trim()
  });

  const updated = sqliteGetPostById(postId, actorId);
  return { success: true, post: updated };
}

function sqliteApprovePostDeletion(
  postId: string,
  reviewerId: string
): { success: boolean; error?: string; post?: any } {
  const post = db.prepare('SELECT * FROM community_posts WHERE id = ?').get(postId) as DbCommunityPost | undefined;
  if (!post) {
    return { success: false, error: 'Post not found' };
  }
  const now = new Date().toISOString();

  db.prepare(
    `UPDATE community_posts 
     SET status = 'DELETED',
         deletion_status = 'APPROVED',
         deletion_reviewed_at = ?,
         deletion_reviewed_by = ?,
         updated_at = ?
     WHERE id = ?`
  ).run(now, reviewerId, now, postId);

  sqliteRecordCommunityEvent('POST_DELETION_APPROVED', {
    id: postId,
    authorId: post.author_id,
    reviewerId
  });
  sqliteRecordCommunityEvent('POST_DELETED', { id: postId, reviewerId });

  const updated = sqliteGetPostById(postId, reviewerId);
  return { success: true, post: updated };
}

function sqliteRejectPostDeletion(
  postId: string,
  reviewerId: string,
  rejectionReason: string
): { success: boolean; error?: string; post?: any } {
  const post = db.prepare('SELECT * FROM community_posts WHERE id = ?').get(postId) as DbCommunityPost | undefined;
  if (!post) {
    return { success: false, error: 'Post not found' };
  }
  const restoredStatus = (post as any).previous_status || 'APPROVED';
  const now = new Date().toISOString();

  db.prepare(
    `UPDATE community_posts 
     SET status = ?,
         deletion_status = 'REJECTED',
         deletion_rejection_reason = ?,
         deletion_reviewed_at = ?,
         deletion_reviewed_by = ?,
         updated_at = ?
     WHERE id = ?`
  ).run(restoredStatus, rejectionReason.trim(), now, reviewerId, now, postId);

  sqliteRecordCommunityEvent('POST_DELETION_REJECTED', {
    id: postId,
    authorId: post.author_id,
    reviewerId,
    rejectionReason: rejectionReason.trim()
  });

  const updated = sqliteGetPostById(postId, reviewerId);
  return { success: true, post: updated };
}

function sqliteGetPostDeletionRequests(): any[] {
  const rows = db.prepare(
    `SELECT * FROM community_posts 
     WHERE deletion_status = 'PENDING' OR status = 'PENDING_DELETION'
     ORDER BY deletion_requested_at DESC, created_at DESC`
  ).all() as unknown as DbCommunityPost[];

  return rows.map(p => ({
    id: p.id,
    authorId: p.author_id,
    authorName: p.author_name,
    authorRole: p.author_role,
    communityId: p.community_id,
    communityName: p.community_name,
    topic: p.topic,
    title: p.title,
    content: p.content,
    status: p.status,
    deletionStatus: (p as any).deletion_status || 'NONE',
    deletionReason: (p as any).deletion_reason || null,
    deletionRequestedAt: (p as any).deletion_requested_at || null,
    deletionRequestedBy: (p as any).deletion_requested_by || null,
    deletionReviewedAt: (p as any).deletion_reviewed_at || null,
    deletionReviewedBy: (p as any).deletion_reviewed_by || null,
    deletionRejectionReason: (p as any).deletion_rejection_reason || null,
    previousStatus: (p as any).previous_status || null,
    createdAt: p.created_at,
    updatedAt: p.updated_at
  }));
}

function sqlitePinPost(postId: string, isPinned: boolean): boolean {
  db.prepare('UPDATE community_posts SET is_pinned = ?, updated_at = ? WHERE id = ?').run(isPinned ? 1 : 0, new Date().toISOString(), postId);
  return true;
}

function sqliteUpvotePost(postId: string): number {
  db.prepare('UPDATE community_posts SET upvotes = upvotes + 1 WHERE id = ?').run(postId);
  const p = db.prepare('SELECT upvotes FROM community_posts WHERE id = ?').get(postId) as { upvotes: number };
  return p?.upvotes || 0;
}

function sqliteTogglePostLike(postId: string, userId: string): { upvotes: number; liked: boolean } {
  const check = db.prepare('SELECT id FROM post_likes WHERE post_id = ? AND user_id = ?').get(postId, userId) as { id: string } | undefined;
  let liked = false;

  if (check) {
    db.prepare('DELETE FROM post_likes WHERE post_id = ? AND user_id = ?').run(postId, userId);
    db.prepare('UPDATE community_posts SET upvotes = MAX(0, upvotes - 1) WHERE id = ?').run(postId);
    liked = false;
  } else {
    const likeId = `plike_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    db.prepare('INSERT INTO post_likes (id, post_id, user_id, created_at) VALUES (?, ?, ?, ?)').run(
      likeId,
      postId,
      userId,
      new Date().toISOString()
    );
    db.prepare('UPDATE community_posts SET upvotes = upvotes + 1 WHERE id = ?').run(postId);
    liked = true;

    const post = db.prepare('SELECT author_id, title FROM community_posts WHERE id = ?').get(postId) as { author_id?: string; title: string } | undefined;
    const user = sqliteFindUserById(userId);
    if (post && post.author_id && post.author_id !== userId && user) {
      sqliteCreateNotification({
        userId: post.author_id,
        actorId: userId,
        actorName: user.name,
        type: 'LIKE',
        title: 'New reaction on your post',
        message: `${user.name} liked your post "${post.title.slice(0, 40)}..."`,
        linkUrl: `/community#${postId}`
      });
    }
  }

  const p = db.prepare('SELECT upvotes FROM community_posts WHERE id = ?').get(postId) as { upvotes: number };
  const upvotes = p?.upvotes || 0;

  sqliteRecordCommunityEvent('LIKE_CHANGED', { postId, upvotes });
  return { upvotes, liked };
}

function sqliteIsPostLikedByUser(postId: string, userId: string): boolean {
  const check = db.prepare('SELECT 1 FROM post_likes WHERE post_id = ? AND user_id = ?').get(postId, userId);
  return Boolean(check);
}

function sqliteGetUserLikedPostIds(userId: string): Set<string> {
  const rows = db.prepare('SELECT post_id FROM post_likes WHERE user_id = ?').all(userId) as Array<{ post_id: string }>;
  return new Set(rows.map(r => r.post_id));
}

function sqliteGetCommentById(commentId: string): DbCommunityComment | null {
  const row = db.prepare('SELECT * FROM community_comments WHERE id = ?').get(commentId);
  return (row as unknown as DbCommunityComment) || null;
}

function sqliteGetCommentsForPost(
  postId: string,
  currentUserId?: string,
  sortMode: 'best' | 'newest' | 'oldest' = 'best',
  page = 1,
  limit = 50
): any {
  const comments = db.prepare(`
    SELECT * FROM community_comments 
    WHERE post_id = ? 
    ORDER BY created_at ASC
  `).all(postId) as unknown as DbCommunityComment[];

  const userLikedCommentIds = currentUserId ? sqliteGetUserLikedCommentIds(currentUserId) : new Set<string>();

  const commentMap = new Map<string, any>();
  const rootComments: any[] = [];

  for (const c of comments) {
    const isDeleted = Boolean(c.is_deleted);
    const item = {
      id: c.id,
      postId: c.post_id,
      parentId: c.parent_id || null,
      authorId: c.author_id,
      authorName: isDeleted ? '[deleted]' : c.author_name,
      authorRole: c.author_role,
      authorAvatar: isDeleted ? null : (c.author_avatar || null),
      content: isDeleted ? '[This comment was deleted by the author]' : c.content,
      likesCount: isDeleted ? 0 : Number(c.likes_count || 0),
      userLiked: isDeleted ? false : userLikedCommentIds.has(c.id),
      isAmaAnswer: Boolean(c.is_ama_answer),
      isDeleted,
      deletedAt: c.deleted_at || null,
      replies: [],
      createdAt: c.created_at,
      updatedAt: c.updated_at
    };
    commentMap.set(c.id, item);
  }

  for (const c of comments) {
    const item = commentMap.get(c.id)!;
    if (c.parent_id && commentMap.has(c.parent_id)) {
      commentMap.get(c.parent_id).replies.push(item);
    } else {
      rootComments.push(item);
    }
  }

  // Also include any legacy replies from community_replies table
  try {
    const legacyReplies = sqliteGetRepliesForPost(postId);
    for (const r of legacyReplies) {
      if (!commentMap.has(r.id)) {
        const item = {
          id: r.id,
          postId: r.post_id,
          parentId: null,
          authorId: r.author_id || 'author',
          authorName: r.author_name || 'Community Member',
          authorRole: r.author_role || 'MEMBER',
          authorAvatar: null,
          content: r.content,
          likesCount: 0,
          userLiked: false,
          isAmaAnswer: Boolean(r.is_verified_builder),
          isDeleted: false,
          deletedAt: null,
          replies: [],
          createdAt: r.created_at,
          updatedAt: r.created_at
        };
        commentMap.set(r.id, item);
        rootComments.push(item);
      }
    }
  } catch {}

  // Sort child replies in each node chronologically
  for (const item of commentMap.values()) {
    item.replies.sort((a: any, b: any) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
  }

  // Sort root comments
  if (sortMode === 'best') {
    rootComments.sort((a, b) => (b.likesCount - a.likesCount) || (new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()));
  } else if (sortMode === 'newest') {
    rootComments.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  } else if (sortMode === 'oldest') {
    rootComments.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
  }

  const totalRoots = rootComments.length;
  const totalComments = comments.length;
  const startIndex = Math.max(0, (page - 1) * limit);
  const paginatedRoots = limit > 0 ? rootComments.slice(startIndex, startIndex + limit) : rootComments;
  const hasMore = limit > 0 ? (startIndex + limit < totalRoots) : false;

  const result: any = paginatedRoots;
  result.comments = paginatedRoots;
  result.totalRoots = totalRoots;
  result.totalComments = totalComments;
  result.page = page;
  result.limit = limit;
  result.hasMore = hasMore;
  return result;
}

function sqliteCreateComment(data: {
  postId: string;
  parentId?: string | null;
  authorId: string;
  authorName: string;
  authorRole: string;
  authorAvatar?: string | null;
  content: string;
  isAmaAnswer?: boolean;
}): any {
  if (data.parentId) {
    const parent = sqliteGetCommentById(data.parentId);
    if (!parent) {
      // Check if it's a legacy reply from community_replies
      const legacyReplies = sqliteGetRepliesForPost(data.postId);
      const matchedLegacy = legacyReplies.find(lr => lr.id === data.parentId);
      if (!matchedLegacy) {
        throw new Error('Parent comment not found');
      }
      db.prepare(`
        INSERT OR IGNORE INTO community_comments (id, post_id, parent_id, author_id, author_name, author_role, author_avatar, content, likes_count, is_ama_answer, is_deleted, created_at, updated_at)
        VALUES (?, ?, NULL, ?, ?, ?, NULL, ?, 0, ?, 0, ?, ?)
      `).run(
        matchedLegacy.id,
        matchedLegacy.post_id,
        matchedLegacy.author_id || 'legacy_author',
        matchedLegacy.author_name,
        matchedLegacy.author_role,
        matchedLegacy.content,
        matchedLegacy.is_verified_builder ? 1 : 0,
        matchedLegacy.created_at,
        matchedLegacy.created_at
      );
    } else if (parent.post_id !== data.postId) {
      throw new Error('Parent comment does not belong to this discussion');
    }
  }

  const id = `comm_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO community_comments (id, post_id, parent_id, author_id, author_name, author_role, author_avatar, content, likes_count, is_ama_answer, is_deleted, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 0, ?, ?)
  `).run(
    id,
    data.postId,
    data.parentId || null,
    data.authorId,
    data.authorName,
    data.authorRole,
    data.authorAvatar || null,
    data.content.trim(),
    data.isAmaAnswer ? 1 : 0,
    now,
    now
  );

  db.prepare('UPDATE community_posts SET comments_count = comments_count + 1 WHERE id = ?').run(data.postId);

  const post = db.prepare('SELECT author_id, title FROM community_posts WHERE id = ?').get(data.postId) as { author_id?: string; title: string } | undefined;
  if (post && post.author_id && post.author_id !== data.authorId) {
    sqliteCreateNotification({
      userId: post.author_id,
      actorId: data.authorId,
      actorName: data.authorName,
      type: data.parentId ? 'REPLY' : 'COMMENT',
      title: data.parentId ? 'New reply in discussion' : 'New comment on your post',
      message: `${data.authorName}: "${data.content.slice(0, 60)}..."`,
      linkUrl: `/community#${data.postId}`
    });
  }

  sqliteRecordCommunityEvent('COMMENT_CREATED', {
    id,
    postId: data.postId,
    parentId: data.parentId || null,
    authorName: data.authorName
  });

  return {
    id,
    postId: data.postId,
    parentId: data.parentId || null,
    authorId: data.authorId,
    authorName: data.authorName,
    authorRole: data.authorRole,
    authorAvatar: data.authorAvatar || null,
    content: data.content.trim(),
    likesCount: 0,
    isAmaAnswer: Boolean(data.isAmaAnswer),
    isDeleted: false,
    replies: [],
    createdAt: now,
    updatedAt: now
  };
}

function sqliteUpdateComment(commentId: string, actorId: string, content: string): any {
  const c = sqliteGetCommentById(commentId);
  if (!c) throw new Error('Comment not found');
  if (c.author_id !== actorId) throw new Error('Unauthorized to edit this comment');
  if (c.is_deleted) throw new Error('Cannot edit a deleted comment');
  const trimmed = content.trim();
  if (!trimmed) throw new Error('Comment content cannot be empty');

  const now = new Date().toISOString();
  db.prepare('UPDATE community_comments SET content = ?, updated_at = ? WHERE id = ?').run(trimmed, now, commentId);

  sqliteRecordCommunityEvent('COMMENT_UPDATED', {
    id: commentId,
    postId: c.post_id,
    content: trimmed
  });

  return {
    id: c.id,
    postId: c.post_id,
    parentId: c.parent_id || null,
    authorId: c.author_id,
    authorName: c.author_name,
    authorRole: c.author_role,
    authorAvatar: c.author_avatar || null,
    content: trimmed,
    likesCount: c.likes_count,
    isAmaAnswer: Boolean(c.is_ama_answer),
    isDeleted: false,
    createdAt: c.created_at,
    updatedAt: now
  };
}

function sqliteDeleteComment(commentId: string, actorId: string, isElevated = false): boolean {
  const c = sqliteGetCommentById(commentId);
  if (!c) return false;
  if (!isElevated && c.author_id !== actorId) return false;
  if (c.is_deleted) return true;

  const now = new Date().toISOString();
  const placeholder = (!isElevated || c.author_id === actorId)
    ? '[This comment was deleted by the author]'
    : '[This comment was removed by moderators]';

  // NEVER permanently delete from database - all deletions are soft-deletions preserving tree relationships & audit history
  db.prepare(`
    UPDATE community_comments 
    SET is_deleted = 1,
        original_content = COALESCE(original_content, content),
        content = ?,
        author_name = '[deleted]',
        author_avatar = NULL,
        deleted_at = ?,
        deleted_by = ?,
        updated_at = ?
    WHERE id = ?
  `).run(placeholder, now, actorId, now, commentId);

  // Decrement active comments count on the post
  db.prepare('UPDATE community_posts SET comments_count = MAX(0, comments_count - 1) WHERE id = ?').run(c.post_id);

  sqliteRecordCommunityEvent('COMMENT_DELETED', { id: commentId, postId: c.post_id, isPlaceholder: true });
  return true;
}

function sqliteRestoreComment(commentId: string, actorId: string, isElevated = false): boolean {
  const c = sqliteGetCommentById(commentId);
  if (!c) return false;
  if (!isElevated && c.author_id !== actorId) return false;
  if (!c.is_deleted) return true;

  const now = new Date().toISOString();
  const author = db.prepare('SELECT name FROM users WHERE id = ?').get(c.author_id) as { name?: string } | undefined;
  const authorName = author?.name || 'Community Member';

  db.prepare(`
    UPDATE community_comments 
    SET is_deleted = 0,
        content = COALESCE(original_content, content),
        author_name = ?,
        deleted_at = NULL,
        deleted_by = NULL,
        updated_at = ?
    WHERE id = ?
  `).run(authorName, now, commentId);

  db.prepare('UPDATE community_posts SET comments_count = comments_count + 1 WHERE id = ?').run(c.post_id);
  sqliteRecordCommunityEvent('COMMENT_UPDATED', {
    id: commentId,
    postId: c.post_id,
    content: c.original_content || c.content
  });
  return true;
}

function sqliteToggleCommentLike(commentId: string, userId: string): { likesCount: number; liked: boolean } {
  const check = db.prepare('SELECT id FROM comment_likes WHERE comment_id = ? AND user_id = ?').get(commentId, userId) as { id: string } | undefined;
  let liked = false;

  if (check) {
    db.prepare('DELETE FROM comment_likes WHERE comment_id = ? AND user_id = ?').run(commentId, userId);
    db.prepare('UPDATE community_comments SET likes_count = MAX(0, likes_count - 1) WHERE id = ?').run(commentId);
    liked = false;
  } else {
    const likeId = `clike_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    db.prepare('INSERT INTO comment_likes (id, comment_id, user_id, created_at) VALUES (?, ?, ?, ?)').run(
      likeId,
      commentId,
      userId,
      new Date().toISOString()
    );
    db.prepare('UPDATE community_comments SET likes_count = likes_count + 1 WHERE id = ?').run(commentId);
    liked = true;
  }

  const c = db.prepare('SELECT likes_count FROM community_comments WHERE id = ?').get(commentId) as { likes_count: number };
  return { likesCount: c?.likes_count || 0, liked };
}

function sqliteGetUserLikedCommentIds(userId: string): Set<string> {
  const rows = db.prepare('SELECT comment_id FROM comment_likes WHERE user_id = ?').all(userId) as Array<{ comment_id: string }>;
  return new Set(rows.map(r => r.comment_id));
}

function sqliteGetRepliesForPost(postId: string): DbCommunityReply[] {
  const stmt = db.prepare('SELECT * FROM community_replies WHERE post_id = ? ORDER BY created_at ASC');
  return stmt.all(postId) as unknown as DbCommunityReply[];
}

function sqliteAddReply(reply: {
  postId: string;
  authorId?: string;
  authorName: string;
  authorRole: string;
  isVerifiedBuilder?: boolean;
  content: string;
}): any {
  const id = `reply_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO community_replies (id, post_id, author_id, author_name, author_role, is_verified_builder, content, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    reply.postId,
    reply.authorId || null,
    reply.authorName,
    reply.authorRole,
    reply.isVerifiedBuilder ? 1 : 0,
    reply.content,
    now
  );
  return { id, ...reply, isVerifiedBuilderReply: Boolean(reply.isVerifiedBuilder), createdAt: now };
}

function sqliteDeleteReply(replyId: string): boolean {
  db.prepare('DELETE FROM community_replies WHERE id = ?').run(replyId);
  return true;
}

function sqliteCreateModerationReport(data: {
  reporterId: string;
  reporterName: string;
  targetType: 'POST' | 'COMMENT';
  targetId: string;
  reason: string;
}): DbModerationReport {
  const id = `mod_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO moderation_reports (id, reporter_id, reporter_name, target_type, target_id, reason, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, 'PENDING', ?, ?)
  `).run(id, data.reporterId, data.reporterName, data.targetType, data.targetId, data.reason.trim(), now, now);

  if (data.targetType === 'POST') {
    db.prepare('UPDATE community_posts SET is_flagged = 1 WHERE id = ?').run(data.targetId);
  }

  return {
    id,
    reporter_id: data.reporterId,
    reporter_name: data.reporterName,
    target_type: data.targetType,
    target_id: data.targetId,
    reason: data.reason,
    status: 'PENDING',
    created_at: now,
    updated_at: now
  };
}

function sqliteGetAllModerationReports(status?: string): DbModerationReport[] {
  if (status) {
    const stmt = db.prepare('SELECT * FROM moderation_reports WHERE status = ? ORDER BY created_at DESC');
    return stmt.all(status) as unknown as DbModerationReport[];
  }
  const stmt = db.prepare('SELECT * FROM moderation_reports ORDER BY created_at DESC');
  return stmt.all() as unknown as DbModerationReport[];
}

function sqliteResolveModerationReport(reportId: string, reviewedBy: string, status: 'RESOLVED' | 'DISMISSED', resolutionNotes?: string): boolean {
  const now = new Date().toISOString();
  db.prepare(`
    UPDATE moderation_reports
    SET status = ?, reviewed_by = ?, resolution_notes = ?, updated_at = ?
    WHERE id = ?
  `).run(status, reviewedBy, resolutionNotes || null, now, reportId);
  return true;
}

function sqliteCreateNotification(data: {
  userId: string;
  actorId: string;
  actorName: string;
  type: 'COMMENT' | 'REPLY' | 'LIKE' | 'MODERATION' | 'SYSTEM' | 'FOLLOW';
  title: string;
  message: string;
  linkUrl?: string;
}): DbNotification {
  const id = `notif_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const now = new Date().toISOString();

  try {
    const user = db.prepare('SELECT id FROM users WHERE id = ?').get(data.userId);
    if (user) {
      db.prepare(`
        INSERT INTO notifications (id, user_id, actor_id, actor_name, type, title, message, link_url, is_read, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
      `).run(
        id,
        data.userId,
        data.actorId,
        data.actorName,
        data.type,
        data.title,
        data.message,
        data.linkUrl || null,
        now
      );

      sqliteRecordCommunityEvent('NOTIFICATION_EVENT', {
        id,
        userId: data.userId,
        title: data.title
      }, data.userId);
    }
  } catch (err) {
    console.warn('[Property Studio] Could not dispatch notification safely:', err);
  }

  return {
    id,
    user_id: data.userId,
    actor_id: data.actorId,
    actor_name: data.actorName,
    type: data.type,
    title: data.title,
    message: data.message,
    link_url: data.linkUrl,
    is_read: 0,
    created_at: now
  };
}

function sqliteGetUserNotifications(userId: string, limit = 30): DbNotification[] {
  const stmt = db.prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT ?');
  return stmt.all(userId, limit) as unknown as DbNotification[];
}

function sqliteGetUnreadNotificationCount(userId: string): number {
  const stmt = db.prepare('SELECT COUNT(*) as count FROM notifications WHERE user_id = ? AND is_read = 0');
  const res = stmt.get(userId) as { count: number };
  return res?.count || 0;
}

function sqliteMarkNotificationRead(id: string, userId: string): boolean {
  db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?').run(id, userId);
  return true;
}

function sqliteMarkAllNotificationsRead(userId: string): boolean {
  db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ?').run(userId);
  return true;
}

function sqliteRecordCommunityEvent(eventType: string, payload: any, targetUserId?: string | null): DbCommunityEvent {
  const id = `evt_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const now = new Date().toISOString();
  const payloadStr = JSON.stringify(payload);

  db.prepare(`
    INSERT INTO community_events (id, event_type, payload, target_user_id, created_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(id, eventType, payloadStr, targetUserId || null, now);

  return {
    id,
    event_type: eventType,
    payload: payloadStr,
    target_user_id: targetUserId || null,
    created_at: now
  };
}

function sqliteGetCommunityEventsSince(sinceTimestamp: string, targetUserId?: string): DbCommunityEvent[] {
  if (targetUserId) {
    const stmt = db.prepare(`
      SELECT * FROM community_events 
      WHERE created_at > ? AND (target_user_id IS NULL OR target_user_id = ?)
      ORDER BY created_at ASC
    `);
    return stmt.all(sinceTimestamp, targetUserId) as unknown as DbCommunityEvent[];
  }

  const stmt = db.prepare(`
    SELECT * FROM community_events 
    WHERE created_at > ? AND target_user_id IS NULL
    ORDER BY created_at ASC
  `);
  return stmt.all(sinceTimestamp) as unknown as DbCommunityEvent[];
}

function sqliteEnsureInitialCommunities(): void {
  // Intentionally empty. Local schema initialization must not seed communities.
}

function sqliteGetAllCommunities(status?: string, currentUserId?: string): DbCommunity[] {
  let query = 'SELECT * FROM communities';
  const params: any[] = [];
  if (status) {
    query += ' WHERE status = ? ORDER BY created_at DESC';
    params.push(status);
  } else {
    query += ' ORDER BY created_at DESC';
  }
  const rows = db.prepare(query).all(...params) as unknown as DbCommunity[];

  if (!currentUserId || rows.length === 0) {
    return rows.map(r => ({
      ...r,
      visibility: r.visibility || 'PUBLIC',
      membership_status: r.created_by_id === currentUserId ? 'ACTIVE' : 'NONE',
      membership_role: r.created_by_id === currentUserId ? 'CREATOR' : undefined
    }));
  }

  const ids = rows.map(r => r.id);
  const marks = ids.map(() => '?').join(', ');
  let memberships: Array<{ community_id: string; role: any; status: any }> = [];
  try {
    memberships = db.prepare(`
      SELECT community_id, role, status FROM community_members WHERE user_id = ? AND community_id IN (${marks})
    `).all(currentUserId, ...ids) as Array<{ community_id: string; role: any; status: any }>;
  } catch {}

  const memMap = new Map(memberships.map(m => [m.community_id, m]));

  return rows.map(r => {
    const mem = memMap.get(r.id);
    const isCreator = r.created_by_id === currentUserId;
    return {
      ...r,
      visibility: r.visibility || 'PUBLIC',
      membership_status: mem?.status || (isCreator ? 'ACTIVE' : 'NONE'),
      membership_role: mem?.role || (isCreator ? 'CREATOR' : undefined)
    };
  });
}

function sqliteGetCommunityById(id: string, currentUserId?: string): DbCommunity | null {
  const stmt = db.prepare('SELECT * FROM communities WHERE id = ?');
  const r = (stmt.get(id) as unknown as DbCommunity) || null;
  if (!r) return null;
  let membership_status: 'NONE' | 'PENDING' | 'ACTIVE' | 'REJECTED' = 'NONE';
  let membership_role: 'CREATOR' | 'MODERATOR' | 'MEMBER' | undefined = undefined;

  if (currentUserId) {
    try {
      const mem = db.prepare('SELECT role, status FROM community_members WHERE community_id = ? AND user_id = ?').get(id, currentUserId) as { role: any; status: any } | undefined;
      if (mem) {
        membership_status = mem.status;
        membership_role = mem.role;
      } else if (r.created_by_id === currentUserId) {
        membership_status = 'ACTIVE';
        membership_role = 'CREATOR';
      }
    } catch {}
  }

  return {
    ...r,
    visibility: r.visibility || 'PUBLIC',
    membership_status,
    membership_role
  };
}

function sqliteGetSuperAdminUserIds(): string[] {
  try {
    const rows = db.prepare("SELECT id FROM users WHERE role = 'SUPER_ADMIN'").all() as any[];
    const ids = rows.map(r => r.id);
    if (ids.length > 0) return ids;
  } catch (err) {
    console.warn('[Property Studio] Failed to query super admins from sqlite:', err);
  }
  return [];
}

function sqliteCreateCommunity(community: {
  name: string;
  description: string;
  category: string;
  location?: string;
  createdById?: string;
  createdByName?: string;
  icon?: string;
  bannerImage?: string;
  visibility?: 'PUBLIC' | 'PRIVATE';
  rules?: string;
  status?: string;
}): DbCommunity {
  const id = `comm_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const slug = community.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') + `-${Date.now().toString().slice(-4)}`;
  const now = new Date().toISOString();
  const visibility = community.visibility === 'PRIVATE' ? 'PRIVATE' : 'PUBLIC';
  const icon = community.icon?.trim() || 'Users';
  const bannerImage = community.bannerImage?.trim() || '';
  const initialStatus = community.status || 'PENDING_APPROVAL';

  const insert = db.prepare(`
    INSERT INTO communities (id, name, slug, description, category, location, created_by_id, created_by_name, status, rejection_reason, member_count, icon, banner_image, rules, visibility, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '', 1, ?, ?, ?, ?, ?, ?)
  `);

  insert.run(
    id,
    community.name.trim(),
    slug,
    community.description.trim(),
    community.category.trim(),
    community.location?.trim() || 'Western Corridor, Hyderabad',
    community.createdById || 'user_guest',
    community.createdByName || 'Property Seeker',
    initialStatus,
    icon,
    bannerImage,
    community.rules?.trim() || 'Constructive civil discourse and RERA compliance verification.',
    visibility,
    now,
    now
  );

  if (community.createdById) {
    const memberId = `cm_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    try {
      db.prepare(`
        INSERT OR IGNORE INTO community_members (id, community_id, user_id, role, status, created_at, updated_at)
        VALUES (?, ?, ?, 'CREATOR', 'ACTIVE', ?, ?)
      `).run(memberId, id, community.createdById, now, now);
    } catch {}
  }

  return sqliteGetCommunityById(id, community.createdById)!;
}

function sqliteUpdateCommunity(id: string, updates: {
  name?: string;
  description?: string;
  category?: string;
  location?: string;
  icon?: string;
  bannerImage?: string;
  visibility?: 'PUBLIC' | 'PRIVATE';
  rules?: string;
}): DbCommunity | null {
  const existing = sqliteGetCommunityById(id);
  if (!existing) return null;
  const now = new Date().toISOString();

  const sets: string[] = ['updated_at = ?'];
  const values: any[] = [now];

  if (updates.name !== undefined) {
    sets.push('name = ?');
    values.push(updates.name.trim());
  }
  if (updates.description !== undefined) {
    sets.push('description = ?');
    values.push(updates.description.trim());
  }
  if (updates.category !== undefined) {
    sets.push('category = ?');
    values.push(updates.category.trim());
  }
  if (updates.location !== undefined) {
    sets.push('location = ?');
    values.push(updates.location.trim());
  }
  if (updates.icon !== undefined) {
    sets.push('icon = ?');
    values.push(updates.icon.trim());
  }
  if (updates.bannerImage !== undefined) {
    sets.push('banner_image = ?');
    values.push(updates.bannerImage.trim());
  }
  if (updates.visibility !== undefined) {
    sets.push('visibility = ?');
    values.push(updates.visibility === 'PRIVATE' ? 'PRIVATE' : 'PUBLIC');
  }
  if (updates.rules !== undefined) {
    sets.push('rules = ?');
    values.push(updates.rules.trim());
  }

  values.push(id);
  db.prepare(`UPDATE communities SET ${sets.join(', ')} WHERE id = ?`).run(...values);
  return sqliteGetCommunityById(id);
}

function sqliteRecountCommunityMembers(communityId: string): void {
  try {
    const row = db.prepare("SELECT COUNT(*) as count FROM community_members WHERE community_id = ? AND status = 'ACTIVE'").get(communityId) as { count: number };
    const count = Math.max(1, Number(row?.count || 1));
    db.prepare('UPDATE communities SET member_count = ?, updated_at = ? WHERE id = ?').run(count, new Date().toISOString(), communityId);
  } catch {}
}

function sqliteJoinCommunity(communityId: string, userId: string): { status: 'ACTIVE' | 'PENDING'; message: string } {
  const comm = sqliteGetCommunityById(communityId);
  if (!comm) throw new Error('Community not found');
  const now = new Date().toISOString();

  const existing = db.prepare('SELECT id, status, role FROM community_members WHERE community_id = ? AND user_id = ?').get(communityId, userId) as { id: string; status: string; role: string } | undefined;
  if (existing) {
    if (existing.status === 'ACTIVE') {
      return { status: 'ACTIVE', message: 'You are already a member of this community.' };
    }
    if (existing.status === 'PENDING') {
      return { status: 'PENDING', message: 'Your membership request is pending approval.' };
    }
  }

  const isPrivate = comm.visibility === 'PRIVATE';
  const newStatus = isPrivate ? 'PENDING' : 'ACTIVE';
  const role = comm.created_by_id === userId ? 'CREATOR' : 'MEMBER';
  const memberId = existing?.id || `cm_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;

  if (existing) {
    db.prepare('UPDATE community_members SET status = ?, role = ?, updated_at = ? WHERE id = ?').run(newStatus, role, now, memberId);
  } else {
    db.prepare(`
      INSERT INTO community_members (id, community_id, user_id, role, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(memberId, communityId, userId, role, newStatus, now, now);
  }

  if (newStatus === 'ACTIVE' && (!existing || existing.status !== 'ACTIVE')) {
    sqliteRecountCommunityMembers(communityId);
  }

  return {
    status: newStatus,
    message: isPrivate
      ? 'Membership request submitted! Community moderators will review your request.'
      : 'Joined community successfully!'
  };
}

function sqliteLeaveCommunity(communityId: string, userId: string): boolean {
  const comm = sqliteGetCommunityById(communityId);
  if (!comm) return false;
  if (comm.created_by_id === userId) {
    throw new Error('Community creator cannot leave their own community.');
  }
  db.prepare('DELETE FROM community_members WHERE community_id = ? AND user_id = ?').run(communityId, userId);
  sqliteRecountCommunityMembers(communityId);
  return true;
}

function sqliteGetCommunityMembership(communityId: string, userId: string): { isMember: boolean; status?: 'ACTIVE' | 'PENDING' | 'REJECTED'; role?: 'CREATOR' | 'MODERATOR' | 'MEMBER' } {
  const comm = sqliteGetCommunityById(communityId);
  if (comm?.created_by_id === userId) {
    return { isMember: true, status: 'ACTIVE', role: 'CREATOR' };
  }
  try {
    const row = db.prepare('SELECT role, status FROM community_members WHERE community_id = ? AND user_id = ?').get(communityId, userId) as { role: any; status: any } | undefined;
    if (!row) return { isMember: false };
    return {
      isMember: row.status === 'ACTIVE',
      status: row.status,
      role: row.role
    };
  } catch {
    return { isMember: false };
  }
}

function sqliteListCommunityMembers(communityId: string, statusFilter?: string): DbCommunityMember[] {
  let query = `
    SELECT cm.id, cm.community_id, cm.user_id, cm.role, cm.status, cm.created_at, cm.updated_at,
           u.name as user_name, u.email as user_email, u.avatar as user_avatar, u.profession as user_profession, u.role as user_role
    FROM community_members cm
    JOIN users u ON cm.user_id = u.id
    WHERE cm.community_id = ?
  `;
  const params: any[] = [communityId];
  if (statusFilter) {
    query += ' AND cm.status = ?';
    params.push(statusFilter);
  }
  query += ' ORDER BY cm.created_at ASC';
  try {
    return db.prepare(query).all(...params) as unknown as DbCommunityMember[];
  } catch {
    return [];
  }
}

function sqliteUpdateCommunityMemberStatus(communityId: string, userId: string, newStatus: 'ACTIVE' | 'REJECTED'): DbCommunityMember | null {
  const now = new Date().toISOString();
  db.prepare('UPDATE community_members SET status = ?, updated_at = ? WHERE community_id = ? AND user_id = ?').run(newStatus, now, communityId, userId);
  sqliteRecountCommunityMembers(communityId);
  const updated = db.prepare(`
    SELECT cm.id, cm.community_id, cm.user_id, cm.role, cm.status, cm.created_at, cm.updated_at,
           u.name as user_name, u.email as user_email, u.avatar as user_avatar, u.profession as user_profession, u.role as user_role
    FROM community_members cm
    JOIN users u ON cm.user_id = u.id
    WHERE cm.community_id = ? AND cm.user_id = ?
  `).get(communityId, userId) as unknown as DbCommunityMember | undefined;
  return updated || null;
}

function sqliteUpdateCommunityMemberRole(communityId: string, userId: string, newRole: 'MODERATOR' | 'MEMBER'): DbCommunityMember | null {
  const now = new Date().toISOString();
  db.prepare('UPDATE community_members SET role = ?, updated_at = ? WHERE community_id = ? AND user_id = ?').run(newRole, now, communityId, userId);
  const updated = db.prepare(`
    SELECT cm.id, cm.community_id, cm.user_id, cm.role, cm.status, cm.created_at, cm.updated_at,
           u.name as user_name, u.email as user_email, u.avatar as user_avatar, u.profession as user_profession, u.role as user_role
    FROM community_members cm
    JOIN users u ON cm.user_id = u.id
    WHERE cm.community_id = ? AND cm.user_id = ?
  `).get(communityId, userId) as unknown as DbCommunityMember | undefined;
  return updated || null;
}

function sqliteRemoveCommunityMember(communityId: string, userId: string): boolean {
  db.prepare('DELETE FROM community_members WHERE community_id = ? AND user_id = ?').run(communityId, userId);
  sqliteRecountCommunityMembers(communityId);
  return true;
}

function sqliteGetUserJoinedCommunities(userId: string): DbCommunity[] {
  try {
    const rows = db.prepare(`
      SELECT c.*, cm.role as membership_role, cm.status as membership_status
      FROM communities c
      JOIN community_members cm ON c.id = cm.community_id
      WHERE cm.user_id = ? AND cm.status = 'ACTIVE'
      ORDER BY cm.created_at DESC
    `).all(userId) as unknown as DbCommunity[];
    return rows.map(r => ({
      ...r,
      visibility: r.visibility || 'PUBLIC'
    }));
  } catch {
    return [];
  }
}

function sqliteCanUserViewCommunityPosts(communityId: string, userId?: string, userRole?: string): boolean {
  const comm = sqliteGetCommunityById(communityId);
  if (!comm) return false;
  if (comm.visibility !== 'PRIVATE') return true;
  if (!userId) return false;
  if (userRole === 'SUPER_ADMIN' || userRole === 'DEVELOPER') return true;
  if (comm.created_by_id === userId) return true;
  try {
    const mem = db.prepare("SELECT status FROM community_members WHERE community_id = ? AND user_id = ? AND status = 'ACTIVE'").get(communityId, userId);
    return Boolean(mem);
  } catch {
    return false;
  }
}

function sqliteCanUserPostInCommunity(communityId: string, userId: string, userRole?: string): boolean {
  const comm = sqliteGetCommunityById(communityId);
  if (!comm) return false;
  if (userRole === 'SUPER_ADMIN' || userRole === 'DEVELOPER') return true;
  if (comm.created_by_id === userId) return true;
  if (comm.visibility !== 'PRIVATE') return true;
  try {
    const mem = db.prepare("SELECT status FROM community_members WHERE community_id = ? AND user_id = ? AND status = 'ACTIVE'").get(communityId, userId);
    return Boolean(mem);
  } catch {
    return false;
  }
}

function sqliteToggleDiscussionRepost(postId: string, userId: string, userName?: string, note?: string): { reposted: boolean; count: number } {
  const post = db.prepare('SELECT id FROM community_posts WHERE id = ?').get(postId);
  if (!post) throw new Error('Post not found');

  const existing = db.prepare('SELECT id FROM community_post_reposts WHERE post_id = ? AND user_id = ?').get(postId, userId) as { id: string } | undefined;
  let reposted = false;
  if (existing) {
    db.prepare('DELETE FROM community_post_reposts WHERE id = ?').run(existing.id);
    reposted = false;
  } else {
    const id = `cprepost_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    db.prepare(`
      INSERT OR IGNORE INTO community_post_reposts (id, post_id, user_id, user_name, note, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(id, postId, userId, userName || 'Community Member', note?.trim() || '', new Date().toISOString());
    reposted = true;
  }

  const countRow = db.prepare('SELECT COUNT(*) as count FROM community_post_reposts WHERE post_id = ?').get(postId) as { count: number };
  return { reposted, count: Number(countRow?.count || 0) };
}

function sqliteGetUserDiscussionReposts(userId: string): DbUserDiscussionRepostItem[] {
  try {
    const rows = db.prepare(`
      SELECT r.id as repost_id, r.post_id, r.note, r.created_at as reposted_at,
             p.title, p.content, p.topic, p.author_id, p.author_name, p.author_role,
             p.community_id, p.community_name, p.upvotes, p.comments_count
      FROM community_post_reposts r
      JOIN community_posts p ON r.post_id = p.id
      WHERE r.user_id = ?
      ORDER BY r.created_at DESC
    `).all(userId) as any[];

    return rows.map(r => ({
      repostId: r.repost_id,
      postId: r.post_id,
      repostedAt: r.reposted_at,
      note: r.note || '',
      title: r.title,
      content: r.content,
      topic: r.topic,
      authorId: r.author_id,
      authorName: r.author_name,
      originalAuthorName: r.author_name,
      authorRole: r.author_role,
      originalAuthorRole: r.author_role,
      communityId: r.community_id,
      communityName: r.community_name,
      upvotes: Number(r.upvotes || 0),
      commentsCount: Number(r.comments_count || 0),
      shareUrl: `/?view=community&post=${encodeURIComponent(r.post_id)}`,
      shareLink: `/?view=community&post=${encodeURIComponent(r.post_id)}`
    }));
  } catch {
    return [];
  }
}

function sqliteUpdateCommunityStatus(id: string, status: 'APPROVED' | 'REJECTED', reason?: string): DbCommunity | null {
  const now = new Date().toISOString();
  const update = db.prepare(`
    UPDATE communities 
    SET status = ?, rejection_reason = ?, updated_at = ?
    WHERE id = ?
  `);
  update.run(status, reason || '', now, id);
  return sqliteGetCommunityById(id);
}

function sqliteDeleteCommunity(id: string): boolean {
  const stmt = db.prepare('DELETE FROM communities WHERE id = ?');
  stmt.run(id);
  return true;
}

function sqliteGetAllMedia(params?: {
  type?: string;
  status?: string;
  category?: string;
  includeDrafts?: boolean;
  contentType?: string;
  broadcastStatus?: string;
}): DbMediaItem[] {
  let query = "SELECT * FROM media_items WHERE 1=1 AND id NOT IN ('media_01', 'media_02') AND status != 'DELETED'";
  const args: any[] = [];

  if (!params?.includeDrafts) {
    query += " AND (status = 'PUBLISHED' OR status IS NULL OR status = '')";
  } else if (params?.status) {
    query += ' AND status = ?';
    args.push(params.status);
  }

  if (params?.type && params.type !== 'ALL') {
    query += ' AND type = ?';
    args.push(params.type);
  }

  if (params?.category) {
    query += ' AND category = ?';
    args.push(params.category);
  }

  if (params?.contentType) {
    query += ' AND content_type = ?';
    args.push(params.contentType);
  }

  if (params?.broadcastStatus) {
    query += ' AND broadcast_status = ?';
    args.push(params.broadcastStatus);
  }

  query += ' ORDER BY created_at DESC';
  const stmt = db.prepare(query);
  const rows = stmt.all(...args) as unknown as DbMediaItem[];

  if (rows.length === 0 && (!params || Object.keys(params).length === 0 || params.includeDrafts)) {
    for (const item of DEFAULT_MEDIA_ITEMS) {
      try {
        db.prepare(
          "INSERT OR IGNORE INTO media_items (id, title, summary, video_url, thumbnail, type, duration, views, author_name, created_at, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PUBLISHED')"
        ).run(item.id, item.title, item.summary, item.video_url, item.thumbnail, item.type, item.duration, item.views, item.author_name, item.created_at);
      } catch {}
    }
    return db.prepare("SELECT * FROM media_items WHERE id NOT IN ('media_01', 'media_02') AND status != 'DELETED' ORDER BY created_at DESC").all() as unknown as DbMediaItem[];
  }
  return rows;
}

function sqliteGetMediaById(id: string): DbMediaItem | null {
  const stmt = db.prepare('SELECT * FROM media_items WHERE id = ?');
  const item = stmt.get(id) as unknown as DbMediaItem | undefined;
  if (!item) {
    const fallback = DEFAULT_MEDIA_ITEMS.find(m => m.id === id);
    return fallback || null;
  }
  return item;
}

function sqliteCreateMedia(item: Record<string, any>): string {
  const id = item.id || ('media_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex'));
  const now = new Date().toISOString();
  const insert = db.prepare(
    "INSERT INTO media_items (id, title, summary, video_url, thumbnail, type, duration, views, author_name, created_at, status, category, tags, episode_title, episode_number, host, guest, guest_title, published_date, audio_url, media_url, file_size, mime_type, storage_provider, storage_key, author_id, updated_at, broadcast_status, scheduled_start_time, actual_start_time, end_time, replay_url, provider_video_id, content_type) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
  );
  insert.run(
    id,
    item.title,
    item.summary || '',
    item.video_url || item.videoUrl || item.media_url || item.mediaUrl || '',
    item.thumbnail || '',
    item.type || 'MASTERCLASS',
    item.duration || '15:00',
    item.author_name || item.authorName || 'Swamy Reddy Javidi',
    now,
    item.status || 'PUBLISHED',
    item.category || 'Real Estate Intelligence',
    item.tags || '[]',
    item.episode_title || item.episodeTitle || '',
    item.episode_number || item.episodeNumber || '',
    item.host || 'Swamy Reddy Javidi',
    item.guest || '',
    item.guest_title || item.guestTitle || '',
    item.published_date || item.publishedDate || '',
    item.audio_url || item.audioUrl || '',
    item.media_url || item.mediaUrl || '',
    item.file_size || item.fileSize || 0,
    item.mime_type || item.mimeType || '',
    item.storage_provider || item.storageProvider || 'PERSISTENT_STORAGE',
    item.storage_key || item.storageKey || '',
    item.author_id || item.authorId || '',
    now,
    item.broadcast_status || item.broadcastStatus || null,
    item.scheduled_start_time || item.scheduledStartTime || null,
    item.actual_start_time || item.actualStartTime || null,
    item.end_time || item.endTime || null,
    item.replay_url || item.replayUrl || null,
    item.provider_video_id || item.providerVideoId || null,
    item.content_type || item.contentType || 'VIDEO'
  );
  return id;
}

function sqliteUpdateMedia(
  id: string,
  updates: Record<string, any>
): boolean {
  const fields: string[] = [];
  const args: any[] = [];
  for (const [key, val] of Object.entries(updates)) {
    if (val !== undefined && key !== 'id') {
      fields.push(key + ' = ?');
      args.push(val);
    }
  }
  if (fields.length === 0) return true;
  fields.push("updated_at = datetime('now')");
  args.push(id);
  const stmt = db.prepare("UPDATE media_items SET " + fields.join(', ') + " WHERE id = ?");
  const result = stmt.run(...args);
  return result.changes > 0;
}

function sqliteDeleteMedia(id: string): boolean {
  const stmt = db.prepare('DELETE FROM media_items WHERE id = ?');
  const result = stmt.run(id);
  return result.changes > 0;
}

function sqlitePublishMedia(id: string, published: boolean): boolean {
  const status = published ? 'PUBLISHED' : 'DRAFT';
  const result = db.prepare("UPDATE media_items SET status = ?, updated_at = datetime('now') WHERE id = ?").run(status, id);
  return result.changes > 0;
}

function sqliteArchiveMedia(id: string): boolean {
  db.prepare("UPDATE media_items SET status = 'ARCHIVED', updated_at = datetime('now') WHERE id = ?").run(id);
  return true;
}

function sqliteCreateStudioBroadcast(item: {
  id?: string;
  title: string;
  description?: string;
  poster_url?: string;
  scheduled_at?: string;
  stream_url?: string;
  replay_url?: string;
  ingest_url?: string;
  stream_key?: string;
  provider?: string;
  created_by?: string;
}): string {
  const id = item.id || ('sb_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex'));
  const now = new Date().toISOString();
  const scheduledAt = item.scheduled_at ? new Date(item.scheduled_at).toISOString() : now;
  db.prepare(
    "INSERT INTO studio_broadcasts (id, title, description, poster_url, scheduled_at, status, stream_url, replay_url, ingest_url, stream_key, provider, viewer_count, recording_enabled, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'SCHEDULED', ?, ?, ?, ?, ?, 0, 1, ?, ?, ?)"
  ).run(
    id,
    item.title,
    item.description || '',
    item.poster_url || '',
    scheduledAt,
    item.stream_url || '',
    item.replay_url || '',
    item.ingest_url || '',
    item.stream_key || '',
    item.provider || 'CLOUDFLARE_STREAM',
    item.created_by || 'admin',
    now,
    now
  );
  return id;
}

function sqliteGetStudioBroadcastById(id: string): DbStudioBroadcast | null {
  const row = db.prepare('SELECT * FROM studio_broadcasts WHERE id = ?').get(id) as any;
  if (!row) return null;
  return row as DbStudioBroadcast;
}

function sqliteGetAllStudioBroadcasts(includeArchived = false): DbStudioBroadcast[] {
  const sql = includeArchived
    ? 'SELECT * FROM studio_broadcasts ORDER BY scheduled_at DESC'
    : "SELECT * FROM studio_broadcasts WHERE status != 'ARCHIVED' ORDER BY scheduled_at DESC";
  return db.prepare(sql).all() as unknown as DbStudioBroadcast[];
}

function sqliteUpdateStudioBroadcast(id: string, updates: Record<string, any>): boolean {
  const fields: string[] = [];
  const args: any[] = [];
  for (const [key, val] of Object.entries(updates)) {
    if (val !== undefined && key !== 'id') {
      fields.push(key + ' = ?');
      args.push(key === 'scheduled_at' && val ? new Date(val).toISOString() : val);
    }
  }
  if (fields.length === 0) return true;
  fields.push("updated_at = datetime('now')");
  args.push(id);
  db.prepare("UPDATE studio_broadcasts SET " + fields.join(', ') + " WHERE id = ?").run(...args);
  return true;
}

function sqliteStartStudioBroadcast(id: string): boolean {
  db.prepare("UPDATE studio_broadcasts SET status = 'LIVE', started_at = datetime('now'), updated_at = datetime('now') WHERE id = ?").run(id);
  return true;
}

function sqliteEndStudioBroadcast(id: string): boolean {
  db.prepare("UPDATE studio_broadcasts SET status = 'ENDED', ended_at = datetime('now'), updated_at = datetime('now') WHERE id = ?").run(id);
  return true;
}

function sqlitePublishBroadcastReplay(id: string, replayUrl: string): boolean {
  db.prepare("UPDATE studio_broadcasts SET status = 'REPLAY_AVAILABLE', replay_url = ?, updated_at = datetime('now') WHERE id = ?").run(replayUrl, id);
  return true;
}

function sqliteDeleteStudioBroadcast(id: string): boolean {
  db.prepare('DELETE FROM studio_broadcasts WHERE id = ?').run(id);
  return true;
}

function sqliteToggleMediaLike(mediaId: string, userId: string): { liked: boolean; count: number } {
  const existingItem = sqliteGetMediaById(mediaId);
  if (existingItem) {
    try {
      db.prepare(`
        INSERT OR IGNORE INTO media_items (id, title, summary, video_url, thumbnail, type, duration, views, author_name, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(existingItem.id, existingItem.title, existingItem.summary, existingItem.video_url, existingItem.thumbnail, existingItem.type, existingItem.duration, existingItem.views, existingItem.author_name, existingItem.created_at);
    } catch {}
  }

  const existing = db.prepare('SELECT id FROM media_likes WHERE media_id = ? AND user_id = ?').get(mediaId, userId) as { id: string } | undefined;
  let liked = false;
  if (existing) {
    db.prepare('DELETE FROM media_likes WHERE id = ?').run(existing.id);
    liked = false;
  } else {
    const id = `mlike_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const now = new Date().toISOString();
    db.prepare('INSERT OR IGNORE INTO media_likes (id, media_id, user_id, created_at) VALUES (?, ?, ?, ?)').run(id, mediaId, userId, now);
    liked = true;
  }
  const countRow = db.prepare('SELECT COUNT(*) as count FROM media_likes WHERE media_id = ?').get(mediaId) as { count: number };
  return { liked, count: Number(countRow?.count || 0) };
}

function sqliteSetMediaReaction(mediaId: string, userId: string, reactionType = 'THUMBS_UP'): { reaction: string | null; count: number } {
  const existing = db.prepare('SELECT id, reaction_type FROM media_reactions WHERE media_id = ? AND user_id = ?').get(mediaId, userId) as { id: string; reaction_type: string } | undefined;
  let reaction: string | null = null;
  if (existing) {
    if (existing.reaction_type === reactionType) {
      db.prepare('DELETE FROM media_reactions WHERE id = ?').run(existing.id);
      reaction = null;
    } else {
      db.prepare('UPDATE media_reactions SET reaction_type = ? WHERE id = ?').run(reactionType, existing.id);
      reaction = reactionType;
    }
  } else {
    const id = `mreact_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const now = new Date().toISOString();
    db.prepare('INSERT OR REPLACE INTO media_reactions (id, media_id, user_id, reaction_type, created_at) VALUES (?, ?, ?, ?, ?)').run(id, mediaId, userId, reactionType, now);
    reaction = reactionType;
  }
  const countRow = db.prepare('SELECT COUNT(*) as count FROM media_reactions WHERE media_id = ?').get(mediaId) as { count: number };
  return { reaction, count: Number(countRow?.count || 0) };
}

function sqliteAddMediaComment(comment: {
  mediaId: string;
  parentId?: string | null;
  userId: string;
  authorName: string;
  authorRole?: string;
  authorAvatar?: string;
  text: string;
}): DbMediaComment {
  const id = `mcomm_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO media_comments (id, media_id, parent_id, user_id, author_name, author_role, author_avatar, text, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    comment.mediaId,
    comment.parentId || null,
    comment.userId,
    comment.authorName,
    comment.authorRole || 'PROPERTY_SEEKER',
    comment.authorAvatar || '',
    comment.text,
    now
  );
  return {
    id,
    media_id: comment.mediaId,
    parent_id: comment.parentId || null,
    user_id: comment.userId,
    author_name: comment.authorName,
    author_role: comment.authorRole,
    author_avatar: comment.authorAvatar,
    text: comment.text,
    created_at: now
  };
}

function sqliteGetMediaComments(mediaId: string): DbMediaComment[] {
  const stmt = db.prepare('SELECT * FROM media_comments WHERE media_id = ? ORDER BY created_at DESC');
  return stmt.all(mediaId) as unknown as DbMediaComment[];
}

function sqliteRecordMediaShare(mediaId: string, userId?: string, platform = 'DIRECT_LINK'): { count: number } {
  const id = `mshare_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const now = new Date().toISOString();
  db.prepare('INSERT INTO media_shares (id, media_id, user_id, platform, created_at) VALUES (?, ?, ?, ?, ?)').run(id, mediaId, userId || null, platform, now);
  const countRow = db.prepare('SELECT COUNT(*) as count FROM media_shares WHERE media_id = ?').get(mediaId) as { count: number };
  return { count: Number(countRow?.count || 0) };
}

function sqliteToggleMediaRepost(mediaId: string, userId: string, userName?: string, note?: string): { reposted: boolean; count: number } {
  const existingItem = sqliteGetMediaById(mediaId);
  if (existingItem) {
    try {
      db.prepare(`
        INSERT OR IGNORE INTO media_items (id, title, summary, video_url, thumbnail, type, duration, views, author_name, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(existingItem.id, existingItem.title, existingItem.summary, existingItem.video_url, existingItem.thumbnail, existingItem.type, existingItem.duration, existingItem.views, existingItem.author_name, existingItem.created_at);
    } catch {}
  }

  const existing = db.prepare('SELECT id FROM media_reposts WHERE media_id = ? AND user_id = ?').get(mediaId, userId) as { id: string } | undefined;
  let reposted = false;
  if (existing) {
    db.prepare('DELETE FROM media_reposts WHERE id = ?').run(existing.id);
    reposted = false;
  } else {
    const id = `mrepost_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const now = new Date().toISOString();
    db.prepare('INSERT OR IGNORE INTO media_reposts (id, media_id, user_id, user_name, note, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
      id,
      mediaId,
      userId,
      userName || '',
      note || '',
      now
    );
    reposted = true;
  }
  const countRow = db.prepare('SELECT COUNT(*) as count FROM media_reposts WHERE media_id = ?').get(mediaId) as { count: number };
  return { reposted, count: Number(countRow?.count || 0) };
}

function sqliteCreateUploadIntentRecord(intent: DbMediaUploadIntent): void {
  db.prepare(`
    INSERT INTO media_upload_intents (
      id, user_id, storage_key, storage_provider, expected_mime_type,
      expected_file_size, media_category, status, expires_at,
      session_uri_enc, client_checksum, failure_reason,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    intent.id,
    intent.user_id,
    intent.storage_key,
    intent.storage_provider || 'GOOGLE_DRIVE',
    intent.expected_mime_type || 'video/mp4',
    intent.expected_file_size || 0,
    intent.media_category || 'VIDEO',
    intent.status || 'PENDING',
    intent.expires_at || new Date(Date.now() + 3600000).toISOString(),
    intent.session_uri_enc || null,
    intent.client_checksum || null,
    intent.failure_reason || null,
    intent.created_at || new Date().toISOString(),
    intent.updated_at || new Date().toISOString()
  );
}

function sqliteGetUploadIntentById(id: string): DbMediaUploadIntent | null {
  const row = db.prepare('SELECT * FROM media_upload_intents WHERE id = ?').get(id) as any;
  if (!row) return null;
  return {
    id: row.id,
    user_id: row.user_id,
    storage_key: row.storage_key,
    storage_provider: row.storage_provider,
    expected_mime_type: row.expected_mime_type,
    expected_file_size: Number(row.expected_file_size),
    media_category: row.media_category,
    status: row.status,
    expires_at: row.expires_at,
    completed_at: row.completed_at || null,
    session_uri_enc: row.session_uri_enc || null,
    client_checksum: row.client_checksum || null,
    verified_checksum: row.verified_checksum || null,
    magic_bytes_verified: Boolean(row.magic_bytes_verified),
    failure_reason: row.failure_reason || null,
    created_at: row.created_at,
    updated_at: row.updated_at
  };
}

function sqliteUpdateUploadIntentStatus(
  id: string,
  status: 'PENDING' | 'UPLOADING' | 'COMPLETED' | 'EXPIRED' | 'FAILED',
  completedAt?: string
): boolean {
  if (completedAt) {
    const result = db.prepare('UPDATE media_upload_intents SET status = ?, completed_at = ?, updated_at = ? WHERE id = ?').run(
      status,
      completedAt,
      new Date().toISOString(),
      id
    );
    return result.changes > 0;
  } else {
    const result = db.prepare('UPDATE media_upload_intents SET status = ?, updated_at = ? WHERE id = ?').run(
      status,
      new Date().toISOString(),
      id
    );
    return result.changes > 0;
  }
}

function sqliteClaimUploadIntent(
  id: string,
  userId: string,
  isSuperAdmin: boolean,
  staleTimeoutMinutes = 15
): { success: boolean; intent?: DbMediaUploadIntent; error?: string; status: number } {
  const staleModifier = `-${staleTimeoutMinutes} minutes`;
  const result = db.prepare(`
    UPDATE media_upload_intents
    SET status = 'UPLOADING', updated_at = datetime('now')
    WHERE id = ?
      AND (? = 1 OR user_id = ?)
      AND (
        status = 'PENDING'
        OR (status = 'UPLOADING' AND datetime(updated_at) < datetime('now', ?))
      )
      AND datetime(expires_at) > datetime('now')
  `).run(id, isSuperAdmin ? 1 : 0, userId, staleModifier);

  if (result.changes > 0) {
    const row = sqliteGetUploadIntentById(id);
    if (row) {
      return { success: true, status: 200, intent: row };
    }
  }

  const existing = sqliteGetUploadIntentById(id);
  if (!existing) {
    return { success: false, status: 404, error: 'Upload intent not found.' };
  }

  if (existing.user_id !== userId && !isSuperAdmin) {
    return { success: false, status: 403, error: 'Access denied: You do not own this upload session.' };
  }

  const expiresAtMs = new Date(existing.expires_at).getTime();
  if (Date.now() > expiresAtMs || existing.status === 'EXPIRED') {
    return { success: false, status: 400, error: 'Upload session has expired. Please create a new upload intent.' };
  }

  if (existing.status === 'COMPLETED') {
    return { success: false, status: 409, error: 'This upload has already been verified and completed.' };
  }

  if (existing.status === 'UPLOADING') {
    return { success: false, status: 409, error: 'An upload transfer is already in progress for this session.' };
  }

  if (existing.status === 'FAILED') {
    return { success: false, status: 409, error: 'This upload intent has failed and cannot be reused.' };
  }

  return { success: false, status: 409, error: 'Upload intent is not in an uploadable state.' };
}

function sqliteFinalizeUploadIntent(
  id: string,
  verifiedChecksum?: string,
  magicBytesVerified?: boolean
): boolean {
  const result = db.prepare(`
    UPDATE media_upload_intents
    SET status = 'COMPLETED',
        completed_at = datetime('now'),
        updated_at = datetime('now'),
        verified_checksum = COALESCE(?, verified_checksum),
        magic_bytes_verified = COALESCE(?, magic_bytes_verified)
    WHERE id = ? AND (status = 'UPLOADING' OR status = 'PENDING')
  `).run(verifiedChecksum || null, magicBytesVerified ? 1 : null, id);
  return result.changes > 0;
}

function sqliteFailUploadIntent(id: string, reason?: string): boolean {
  const result = db.prepare(`
    UPDATE media_upload_intents
    SET status = 'FAILED',
        failure_reason = COALESCE(?, failure_reason),
        updated_at = datetime('now')
    WHERE id = ? AND (status = 'UPLOADING' OR status = 'PENDING' OR status = 'FAILED')
  `).run(reason || null, id);
  return result.changes > 0;
}

function sqliteGetStaleUploadIntents(staleMinutes = 120, limit = 50): DbMediaUploadIntent[] {
  const staleModifier = `-${staleMinutes} minutes`;
  const rows = db.prepare(`
    SELECT * FROM media_upload_intents
    WHERE (status = 'UPLOADING' AND datetime(updated_at) < datetime('now', ?))
       OR (status = 'PENDING' AND datetime(expires_at) < datetime('now'))
       OR (status = 'FAILED' AND failure_reason LIKE '%CLEANUP_DRIVE_DELETE_FAILED%' AND datetime(updated_at) < datetime('now', '-15 minutes'))
    ORDER BY updated_at ASC
    LIMIT ?
  `).all(staleModifier, limit) as any[];

  return rows.map(row => ({
    id: row.id,
    user_id: row.user_id,
    storage_key: row.storage_key,
    storage_provider: row.storage_provider,
    expected_mime_type: row.expected_mime_type,
    expected_file_size: Number(row.expected_file_size),
    media_category: row.media_category,
    status: row.status,
    expires_at: row.expires_at,
    completed_at: row.completed_at || null,
    session_uri_enc: row.session_uri_enc || null,
    client_checksum: row.client_checksum || null,
    verified_checksum: row.verified_checksum || null,
    magic_bytes_verified: Boolean(row.magic_bytes_verified),
    failure_reason: row.failure_reason || null,
    created_at: row.created_at,
    updated_at: row.updated_at
  }));
}

function sqliteUpdateUploadIntentStorageKey(
  id: string,
  storageKey: string,
  storageProvider: string = 'GOOGLE_DRIVE'
): boolean {
  db.prepare('UPDATE media_upload_intents SET storage_key = ?, storage_provider = ?, updated_at = ? WHERE id = ?').run(
    storageKey,
    storageProvider,
    new Date().toISOString(),
    id
  );
  return true;
}

function sqliteAcquireDistributedLock(
  lockKey: string,
  ownerToken: string,
  ttlSeconds: number
): boolean {
  const dbInstance = getSqliteDb();
  return sqliteTransaction(() => {
    // Purge expired lease if any
    dbInstance.prepare(`
      DELETE FROM system_distributed_locks
      WHERE lock_key = ? AND datetime(expires_at) < datetime('now')
    `).run(lockKey);

    const ttlModifier = `+${ttlSeconds} seconds`;
    const insertRes = dbInstance.prepare(`
      INSERT OR IGNORE INTO system_distributed_locks (lock_key, owner_token, expires_at, created_at, updated_at)
      VALUES (?, ?, datetime('now', ?), datetime('now'), datetime('now'))
    `).run(lockKey, ownerToken, ttlModifier);

    return Number(insertRes.changes) > 0;
  });
}

function sqliteReleaseDistributedLock(
  lockKey: string,
  ownerToken: string
): boolean {
  const dbInstance = getSqliteDb();
  const res = dbInstance.prepare(`
    DELETE FROM system_distributed_locks
    WHERE lock_key = ? AND owner_token = ?
  `).run(lockKey, ownerToken);
  return res.changes > 0;
}

function sqliteRenewDistributedLock(
  lockKey: string,
  ownerToken: string,
  ttlSeconds: number
): boolean {
  const dbInstance = getSqliteDb();
  return sqliteTransaction(() => {
    const ttlModifier = `+${ttlSeconds} seconds`;
    const res = dbInstance.prepare(`
      UPDATE system_distributed_locks
      SET expires_at = datetime('now', ?),
          updated_at = datetime('now')
      WHERE lock_key = ? AND owner_token = ? AND datetime(expires_at) > datetime('now')
    `).run(ttlModifier, lockKey, ownerToken);
    return Number(res.changes) > 0;
  });
}

function sqliteIsStorageKeyInUse(storageKey: string): boolean {
  if (!storageKey || !storageKey.trim()) return false;
  const dbInstance = getSqliteDb();
  const trimmed = storageKey.trim();
  const row = dbInstance.prepare(`
    SELECT 1 FROM media_items
    WHERE storage_key = ?
       OR video_url LIKE '%' || ? || '%'
       OR media_url LIKE '%' || ? || '%'
    LIMIT 1
  `).get(trimmed, trimmed, trimmed);
  return Boolean(row);
}

function sqliteGetMediaEngagement(mediaId: string, userId?: string): DbMediaEngagement {
  const likesCount = Number((db.prepare('SELECT COUNT(*) as count FROM media_likes WHERE media_id = ?').get(mediaId) as any)?.count || 0);
  const reactionsCount = Number((db.prepare('SELECT COUNT(*) as count FROM media_reactions WHERE media_id = ?').get(mediaId) as any)?.count || 0);
  const commentsCount = Number((db.prepare('SELECT COUNT(*) as count FROM media_comments WHERE media_id = ?').get(mediaId) as any)?.count || 0);
  const sharesCount = Number((db.prepare('SELECT COUNT(*) as count FROM media_shares WHERE media_id = ?').get(mediaId) as any)?.count || 0);
  const repostsCount = Number((db.prepare('SELECT COUNT(*) as count FROM media_reposts WHERE media_id = ?').get(mediaId) as any)?.count || 0);

  let hasLiked = false;
  let userReaction: string | null = null;
  let hasReposted = false;

  if (userId) {
    hasLiked = Boolean(db.prepare('SELECT id FROM media_likes WHERE media_id = ? AND user_id = ?').get(mediaId, userId));
    const reactRow = db.prepare('SELECT reaction_type FROM media_reactions WHERE media_id = ? AND user_id = ?').get(mediaId, userId) as { reaction_type: string } | undefined;
    userReaction = reactRow?.reaction_type || null;
    hasReposted = Boolean(db.prepare('SELECT id FROM media_reposts WHERE media_id = ? AND user_id = ?').get(mediaId, userId));
  }

  return {
    mediaId,
    likesCount,
    hasLiked,
    reactionsCount,
    userReaction,
    commentsCount,
    sharesCount,
    repostsCount,
    hasReposted
  };
}

function sqliteGetUserReposts(userId: string): DbUserRepostItem[] {
  const rows = db.prepare(`
    SELECT r.id as repost_id, r.media_id, r.note, r.created_at as reposted_at,
           m.title, m.summary, m.video_url, m.thumbnail, m.type, m.duration, m.views, m.author_name as original_creator
    FROM media_reposts r
    LEFT JOIN media_items m ON r.media_id = m.id
    WHERE r.user_id = ?
    ORDER BY r.created_at DESC
  `).all(userId) as any[];

  return rows.map(r => {
    const fallback = DEFAULT_MEDIA_ITEMS.find(m => m.id === r.media_id);
    return {
      repostId: r.repost_id,
      mediaId: r.media_id,
      repostedAt: r.reposted_at,
      note: r.note || '',
      title: r.title || fallback?.title || 'Video Broadcast',
      summary: r.summary || fallback?.summary || '',
      videoUrl: r.video_url || fallback?.video_url || '',
      thumbnail: r.thumbnail || fallback?.thumbnail || '',
      type: r.type || fallback?.type || 'MASTERCLASS',
      duration: r.duration || fallback?.duration || '15:00',
      views: Number(r.views || fallback?.views || 0),
      originalCreator: r.original_creator || fallback?.author_name || 'Swamy Reddy Javidi'
    };
  });
}

function sqliteGetAllLeads(): DbBuyerLead[] {
  const stmt = db.prepare('SELECT * FROM buyer_leads ORDER BY created_at DESC');
  return stmt.all() as unknown as DbBuyerLead[];
}

function sqliteCreateLead(lead: {
  name: string;
  phone: string;
  email?: string;
  budget: string;
  property_type?: string;
  propertyType?: string;
  micro_market?: string;
  microMarket?: string;
  tier?: 'STANDARD' | 'PREMIUM' | 'HNI';
  price?: number;
  requirements?: string;
}): string {
  const id = `lead_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const now = new Date().toISOString();
  const insert = db.prepare(`
    INSERT INTO buyer_leads (id, name, phone, email, budget, property_type, micro_market, tier, price, requirements, status, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'AVAILABLE', ?)
  `);
  insert.run(
    id,
    lead.name,
    lead.phone,
    lead.email || '',
    lead.budget,
    lead.property_type || lead.propertyType || 'Residential Plot / Villa',
    lead.micro_market || lead.microMarket || 'Western Corridor, Hyderabad',
    lead.tier || 'PREMIUM',
    Number(lead.price || 0),
    lead.requirements || '',
    now
  );
  return id;
}

function sqliteDeleteLead(id: string): boolean {
  const stmt = db.prepare('DELETE FROM buyer_leads WHERE id = ?');
  stmt.run(id);
  return true;
}

function sqliteGetConferenceDetails(): DbConferenceDetails {
  const stmt = db.prepare('SELECT * FROM conference_details LIMIT 1');
  const found = stmt.get() as unknown as DbConferenceDetails;
  if (found) return found;

  return {
    id: '',
    title: '',
    subtitle: '',
    date: '',
    time: '',
    stream_url: '',
    status: 'UNSCHEDULED',
    agenda: '[]',
    updated_at: new Date().toISOString()
  };
}

function sqliteUpdateConferenceDetails(details: {
  title: string;
  subtitle: string;
  date: string;
  time: string;
  stream_url?: string;
  status: string;
  agenda?: string;
}): DbConferenceDetails | null {
  const now = new Date().toISOString();
  const update = db.prepare(`
    UPDATE conference_details
    SET title = ?, subtitle = ?, date = ?, time = ?, stream_url = ?, status = ?, agenda = ?, updated_at = ?
    WHERE id = 'conf_main'
  `);
  update.run(
    details.title,
    details.subtitle,
    details.date,
    details.time,
    details.stream_url || '',
    details.status,
    details.agenda || '[]',
    now
  );
  return sqliteGetConferenceDetails();
}

export async function getActiveCommunityMemberIds(communityId: string): Promise<string[]> {
  if (isPostgresAuthoritative()) return pgGetActiveCommunityMemberIds(communityId);
  const rows = db.prepare("SELECT user_id FROM community_members WHERE community_id = ? AND status = 'ACTIVE'").all(communityId) as { user_id: string }[];
  return rows.map(r => r.user_id);
}


// ==============================================================================
// EMAIL NOTIFICATIONS & PREFERENCES DISPATCH & SQLITE
// ==============================================================================

function mapSqliteEmailNotification(row: any): DbEmailNotification {
  return {
    id: row.id,
    userId: row.user_id,
    eventId: row.event_id,
    notificationType: row.notification_type,
    category: row.category,
    recipientEmail: row.recipient_email,
    recipientName: row.recipient_name,
    subject: row.subject,
    htmlBody: row.html_body,
    textBody: row.text_body,
    status: row.status,
    attempts: Number(row.attempts || 0),
    lastError: row.last_error || null,
    messageId: row.message_id || null,
    sentAt: row.sent_at || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function sqliteGetUserNotificationPreferences(userId: string): UserNotificationPreferences {
  const row = db.prepare('SELECT * FROM user_notification_preferences WHERE user_id = ?').get(userId) as any;
  if (row) {
    return {
      userId: row.user_id,
      communityReplies: Boolean(row.community_replies),
      mentionsReactions: Boolean(row.mentions_reactions),
      followedDiscussions: Boolean(row.followed_discussions),
      joinedCommunityActivity: Boolean(row.joined_community_activity),
      propertyRequirements: Boolean(row.property_requirements),
      platformAnnouncements: Boolean(row.platform_announcements),
      unsubscribeToken: row.unsubscribe_token,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }

  const token = crypto.randomBytes(24).toString('hex');
  const now = new Date().toISOString();
  db.prepare(`
    INSERT OR IGNORE INTO user_notification_preferences
    (user_id, community_replies, mentions_reactions, followed_discussions, joined_community_activity, property_requirements, platform_announcements, unsubscribe_token, created_at, updated_at)
    VALUES (?, 1, 1, 1, 1, 1, 1, ?, ?, ?)
  `).run(userId, token, now, now);

  return {
    userId,
    communityReplies: true,
    mentionsReactions: true,
    followedDiscussions: true,
    joinedCommunityActivity: true,
    propertyRequirements: true,
    platformAnnouncements: true,
    unsubscribeToken: token,
    createdAt: now,
    updatedAt: now
  };
}

function sqliteUpdateUserNotificationPreferences(
  userId: string,
  prefs: Partial<UserNotificationPreferences>
): UserNotificationPreferences {
  const current = sqliteGetUserNotificationPreferences(userId);
  const now = new Date().toISOString();
  const updated = {
    communityReplies: prefs.communityReplies !== undefined ? (prefs.communityReplies ? 1 : 0) : (current.communityReplies ? 1 : 0),
    mentionsReactions: prefs.mentionsReactions !== undefined ? (prefs.mentionsReactions ? 1 : 0) : (current.mentionsReactions ? 1 : 0),
    followedDiscussions: prefs.followedDiscussions !== undefined ? (prefs.followedDiscussions ? 1 : 0) : (current.followedDiscussions ? 1 : 0),
    joinedCommunityActivity: prefs.joinedCommunityActivity !== undefined ? (prefs.joinedCommunityActivity ? 1 : 0) : (current.joinedCommunityActivity ? 1 : 0),
    propertyRequirements: prefs.propertyRequirements !== undefined ? (prefs.propertyRequirements ? 1 : 0) : (current.propertyRequirements ? 1 : 0),
    platformAnnouncements: prefs.platformAnnouncements !== undefined ? (prefs.platformAnnouncements ? 1 : 0) : (current.platformAnnouncements ? 1 : 0),
  };

  db.prepare(`
    UPDATE user_notification_preferences
    SET community_replies = ?,
        mentions_reactions = ?,
        followed_discussions = ?,
        joined_community_activity = ?,
        property_requirements = ?,
        platform_announcements = ?,
        updated_at = ?
    WHERE user_id = ?
  `).run(
    updated.communityReplies,
    updated.mentionsReactions,
    updated.followedDiscussions,
    updated.joinedCommunityActivity,
    updated.propertyRequirements,
    updated.platformAnnouncements,
    now,
    userId
  );

  return sqliteGetUserNotificationPreferences(userId);
}

function sqliteGetPreferencesByUnsubscribeToken(token: string): {
  userId: string;
  email: string;
  name: string;
  preferences: UserNotificationPreferences;
} | null {
  const row = db.prepare(`
    SELECT p.*, u.email, u.name
    FROM user_notification_preferences p
    LEFT JOIN users u ON u.id = p.user_id
    WHERE p.unsubscribe_token = ?
  `).get(token) as any;

  if (!row) return null;
  return {
    userId: row.user_id,
    email: row.email,
    name: row.name,
    preferences: {
      userId: row.user_id,
      communityReplies: Boolean(row.community_replies),
      mentionsReactions: Boolean(row.mentions_reactions),
      followedDiscussions: Boolean(row.followed_discussions),
      joinedCommunityActivity: Boolean(row.joined_community_activity),
      propertyRequirements: Boolean(row.property_requirements),
      platformAnnouncements: Boolean(row.platform_announcements),
      unsubscribeToken: row.unsubscribe_token,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    }
  };
}

function sqliteRecordEmailNotification(data: CreateEmailNotificationInput): DbEmailNotification | null {
  const existing = db.prepare('SELECT * FROM email_notifications WHERE user_id = ? AND event_id = ?').get(data.userId, data.eventId) as any;
  if (existing) {
    return mapSqliteEmailNotification(existing);
  }

  const id = `eml_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const now = new Date().toISOString();
  try {
    db.prepare(`
      INSERT INTO email_notifications (
        id, user_id, event_id, notification_type, category, recipient_email, recipient_name, subject, html_body, text_body, status, attempts, last_error, message_id, sent_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id, data.userId, data.eventId, data.notificationType, data.category,
      data.recipientEmail, data.recipientName, data.subject, data.htmlBody, data.textBody,
      data.status || 'PENDING', data.attempts || 0, data.lastError || null, data.messageId || null, data.sentAt || null, now, now
    );
    return {
      id,
      userId: data.userId,
      eventId: data.eventId,
      notificationType: data.notificationType,
      category: data.category,
      recipientEmail: data.recipientEmail,
      recipientName: data.recipientName,
      subject: data.subject,
      htmlBody: data.htmlBody,
      textBody: data.textBody,
      status: (data.status || 'PENDING') as any,
      attempts: data.attempts || 0,
      lastError: data.lastError || null,
      messageId: data.messageId || null,
      sentAt: data.sentAt || null,
      createdAt: now,
      updatedAt: now
    };
  } catch {
    const checkAgain = db.prepare('SELECT * FROM email_notifications WHERE user_id = ? AND event_id = ?').get(data.userId, data.eventId) as any;
    if (checkAgain) return mapSqliteEmailNotification(checkAgain);
    return null;
  }
}

function sqliteGetEmailNotificationByEvent(userId: string, eventId: string): DbEmailNotification | null {
  const row = db.prepare('SELECT * FROM email_notifications WHERE user_id = ? AND event_id = ?').get(userId, eventId) as any;
  return row ? mapSqliteEmailNotification(row) : null;
}

function sqliteUpdateEmailNotificationStatus(
  id: string,
  updates: { status: string; attempts?: number; lastError?: string | null; messageId?: string | null; sentAt?: string | null }
): void {
  const now = new Date().toISOString();
  db.prepare(`
    UPDATE email_notifications
    SET status = ?,
        attempts = COALESCE(?, attempts),
        last_error = ?,
        message_id = COALESCE(?, message_id),
        sent_at = COALESCE(?, sent_at),
        updated_at = ?
    WHERE id = ?
  `).run(
    updates.status,
    updates.attempts !== undefined ? updates.attempts : null,
    updates.lastError || null,
    updates.messageId || null,
    updates.sentAt || null,
    now,
    id
  );
}

function sqliteGetPendingEmailNotifications(limit = 20): DbEmailNotification[] {
  const rows = db.prepare(`
    SELECT * FROM email_notifications
    WHERE (status = 'PENDING' OR status = 'FAILED') AND attempts < 5
    ORDER BY created_at ASC
    LIMIT ?
  `).all(limit) as any[];
  return rows.map(mapSqliteEmailNotification);
}

function sqliteGetPostFollowerUserIds(postId: string): string[] {
  const rows = db.prepare('SELECT user_id FROM community_post_follows WHERE post_id = ?').all(postId) as { user_id: string }[];
  return rows.map(r => r.user_id);
}

function sqliteFindUserByMention(mention: string): DbUser | null {
  if (!mention) return null;
  const clean = mention.replace(/^@/, '').trim().toLowerCase();
  if (!clean) return null;
  const row = db.prepare(`
    SELECT * FROM users
    WHERE LOWER(REPLACE(name, ' ', '')) = ?
       OR LOWER(name) = ?
       OR LOWER(public_id) = ?
    LIMIT 1
  `).get(clean, clean, clean) as any;
  return row ? (row as DbUser) : null;
}

// Public Unified Dispatches
export async function getUserNotificationPreferences(userId: string): Promise<UserNotificationPreferences> {
  if (isPostgresAuthoritative()) return pgGetUserNotificationPreferences(userId);
  return sqliteGetUserNotificationPreferences(userId);
}

export async function updateUserNotificationPreferences(
  userId: string,
  prefs: Partial<UserNotificationPreferences>
): Promise<UserNotificationPreferences> {
  if (isPostgresAuthoritative()) return pgUpdateUserNotificationPreferences(userId, prefs);
  return sqliteUpdateUserNotificationPreferences(userId, prefs);
}

export async function getPreferencesByUnsubscribeToken(token: string): Promise<{
  userId: string;
  email: string;
  name: string;
  preferences: UserNotificationPreferences;
} | null> {
  if (isPostgresAuthoritative()) return pgGetPreferencesByUnsubscribeToken(token);
  return sqliteGetPreferencesByUnsubscribeToken(token);
}

export async function recordEmailNotification(data: CreateEmailNotificationInput): Promise<DbEmailNotification | null> {
  if (isPostgresAuthoritative()) return pgRecordEmailNotification(data);
  return sqliteRecordEmailNotification(data);
}

export async function getEmailNotificationByEvent(userId: string, eventId: string): Promise<DbEmailNotification | null> {
  if (isPostgresAuthoritative()) return pgGetEmailNotificationByEvent(userId, eventId);
  return sqliteGetEmailNotificationByEvent(userId, eventId);
}

export async function updateEmailNotificationStatus(
  id: string,
  updates: { status: string; attempts?: number; lastError?: string | null; messageId?: string | null; sentAt?: string | null }
): Promise<void> {
  if (isPostgresAuthoritative()) return pgUpdateEmailNotificationStatus(id, updates);
  return sqliteUpdateEmailNotificationStatus(id, updates);
}

export async function getPendingEmailNotifications(limit = 20): Promise<DbEmailNotification[]> {
  if (isPostgresAuthoritative()) return pgGetPendingEmailNotifications(limit);
  return sqliteGetPendingEmailNotifications(limit);
}

export async function getPostFollowerUserIds(postId: string): Promise<string[]> {
  if (isPostgresAuthoritative()) return pgGetPostFollowerUserIds(postId);
  return sqliteGetPostFollowerUserIds(postId);
}

export async function findUserByMention(mention: string): Promise<DbUser | null> {
  if (isPostgresAuthoritative()) return pgFindUserByMention(mention);
  return sqliteFindUserByMention(mention);
}
