/**
 * Distributed Lock System for Property Studio
 * - Primary Engine: Upstash Redis REST API (Serverless, atomic SET NX + Lua EVAL release).
 * - Fallback Engine (when Upstash is unconfigured, e.g. local SQLite/Postgres dev): SQL-backed atomic lease table.
 * - Fault Tolerance: If Upstash is configured but fails/times out, throws DistributedLockError (NEVER falls back to unsafe in-memory lock).
 * - Safe Ownership: Lock is bound to unique invocation token; cannot be released by another invocation.
 */

import crypto from 'crypto';
import { isPostgresAuthoritative, acquireSqlDistributedLock, releaseSqlDistributedLock, renewSqlDistributedLock } from './db.ts';

export interface DistributedLockHandle {
  lockKey: string;
  ownerToken: string;
  leaseExpiresAt: number;
  backend: 'upstash_redis' | 'postgres' | 'sqlite';
}

export class DistributedLockError extends Error {
  constructor(message: string, public readonly code: string = 'LOCK_BACKEND_ERROR') {
    super(message);
    this.name = 'DistributedLockError';
  }
}

/**
 * Acquires a distributed lock using Upstash Redis REST API.
 * Uses atomic SET NX with TTL.
 */
async function acquireRedisLock(
  url: string,
  token: string,
  lockKey: string,
  ownerToken: string,
  ttlSeconds: number
): Promise<boolean> {
  const cleanUrl = url.replace(/\/+$/, '');
  const endpoint = `${cleanUrl}`;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 2000);

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(['SET', `lock:${lockKey}`, ownerToken, 'EX', String(ttlSeconds), 'NX']),
      signal: controller.signal
    });

    if (!res.ok) {
      const errSnippet = (await res.text()).slice(0, 150);
      throw new Error(`Upstash HTTP ${res.status}: ${errSnippet}`);
    }

    const data = (await res.json()) as { result?: any; error?: string };
    if (data.error) {
      throw new Error(`Upstash error: ${data.error}`);
    }

    return data.result === 'OK';
  } catch (err: any) {
    if (err.name === 'AbortError') {
      throw new DistributedLockError('Upstash Redis lock acquisition timed out (2000ms limit).', 'REDIS_TIMEOUT');
    }
    if (err instanceof DistributedLockError) throw err;
    throw new DistributedLockError(`Upstash Redis lock service error: ${err.message}`, 'REDIS_ERROR');
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * Releases a distributed lock using Upstash Redis REST API.
 * Uses atomic Lua script: check token before DEL to ensure only owner can release.
 */
async function releaseRedisLock(
  url: string,
  token: string,
  lockKey: string,
  ownerToken: string
): Promise<boolean> {
  const cleanUrl = url.replace(/\/+$/, '');
  const endpoint = `${cleanUrl}`;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 2000);

  const luaScript = 'if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end';

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(['EVAL', luaScript, '1', `lock:${lockKey}`, ownerToken]),
      signal: controller.signal
    });

    if (!res.ok) return false;
    const data = (await res.json()) as { result?: any };
    return Number(data.result) === 1;
  } catch {
    return false;
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * Safely renews a distributed lock in Upstash Redis REST API using atomic Lua script.
 * Verifies ownerToken before setting new expiration. Returns true if renewed, false if lost.
 */
async function renewRedisLock(
  url: string,
  token: string,
  lockKey: string,
  ownerToken: string,
  ttlSeconds: number
): Promise<boolean> {
  const cleanUrl = url.replace(/\/+$/, '');
  const endpoint = `${cleanUrl}`;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 2000);

  const luaScript = 'if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("expire", KEYS[1], ARGV[2]) else return 0 end';

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(['EVAL', luaScript, '1', `lock:${lockKey}`, ownerToken, String(ttlSeconds)]),
      signal: controller.signal
    });

    if (!res.ok) {
      const errSnippet = (await res.text()).slice(0, 150);
      throw new Error(`Upstash HTTP ${res.status}: ${errSnippet}`);
    }

    const data = (await res.json()) as { result?: any; error?: string };
    if (data.error) {
      throw new Error(`Upstash error: ${data.error}`);
    }

    return Number(data.result) === 1;
  } catch (err: any) {
    if (err.name === 'AbortError') {
      throw new DistributedLockError('Upstash Redis lock renewal timed out (2000ms limit).', 'REDIS_TIMEOUT');
    }
    if (err instanceof DistributedLockError) throw err;
    throw new DistributedLockError(`Upstash Redis lock renewal error: ${err.message}`, 'REDIS_ERROR');
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * Main entrypoint to acquire a distributed lock.
 * If lock is already held, returns null.
 * If backend fails, throws DistributedLockError (caller must handle and return 503/409, never proceed).
 */
export async function acquireDistributedLock(
  lockKey: string,
  ttlSeconds = 60
): Promise<DistributedLockHandle | null> {
  const ownerToken = `token_${Date.now()}_${crypto.randomBytes(12).toString('hex')}`;
  const upstashUrl = process.env.UPSTASH_REDIS_REST_URL?.trim();
  const upstashToken = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();

  if (upstashUrl && upstashToken) {
    const cleanUrl = upstashUrl.replace(/\/+$/, '');
    if (cleanUrl.startsWith('http://') || cleanUrl.startsWith('https://')) {
      const acquired = await acquireRedisLock(cleanUrl, upstashToken, lockKey, ownerToken, ttlSeconds);
      if (!acquired) return null;
      return {
        lockKey,
        ownerToken,
        leaseExpiresAt: Date.now() + (ttlSeconds * 1000),
        backend: 'upstash_redis'
      };
    }
  }

  // Fallback to SQL-backed lease (PostgreSQL in production without Redis, or SQLite in local tests)
  const acquired = await acquireSqlDistributedLock(lockKey, ownerToken, ttlSeconds);
  if (!acquired) return null;

  return {
    lockKey,
    ownerToken,
    leaseExpiresAt: Date.now() + (ttlSeconds * 1000),
    backend: isPostgresAuthoritative() ? 'postgres' : 'sqlite'
  };
}

/**
 * Main entrypoint to safely release a distributed lock.
 * Guaranteed: Only releases if ownerToken matches active lease.
 */
export async function releaseDistributedLock(handle: DistributedLockHandle): Promise<boolean> {
  if (!handle || !handle.lockKey || !handle.ownerToken) return false;

  if (handle.backend === 'upstash_redis') {
    const upstashUrl = process.env.UPSTASH_REDIS_REST_URL?.trim();
    const upstashToken = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
    if (upstashUrl && upstashToken) {
      return releaseRedisLock(upstashUrl, upstashToken, handle.lockKey, handle.ownerToken);
    }
  }

  return releaseSqlDistributedLock(handle.lockKey, handle.ownerToken);
}

/**
 * Main entrypoint to safely renew a distributed lock.
 * Guaranteed: Only extends TTL if ownerToken matches active lease.
 * If lease already expired or was claimed by another worker, returns false.
 */
export async function renewDistributedLock(
  handle: DistributedLockHandle,
  ttlSeconds = 60
): Promise<boolean> {
  if (!handle || !handle.lockKey || !handle.ownerToken) return false;

  if (handle.backend === 'upstash_redis') {
    const upstashUrl = process.env.UPSTASH_REDIS_REST_URL?.trim();
    const upstashToken = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
    if (upstashUrl && upstashToken) {
      const renewed = await renewRedisLock(upstashUrl, upstashToken, handle.lockKey, handle.ownerToken, ttlSeconds);
      if (renewed) {
        handle.leaseExpiresAt = Date.now() + (ttlSeconds * 1000);
      }
      return renewed;
    }
  }

  const renewed = await renewSqlDistributedLock(handle.lockKey, handle.ownerToken, ttlSeconds);
  if (renewed) {
    handle.leaseExpiresAt = Date.now() + (ttlSeconds * 1000);
  }
  return renewed;
}
