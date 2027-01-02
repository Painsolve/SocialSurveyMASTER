import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { DatabaseSync } from 'node:sqlite';
import pg from 'pg';
import type { PoolClient } from 'pg';
import type { ConfigValues } from './types.ts';
import { getDatabaseEngine } from './env.ts';
import { DEFAULT_BLOCKED_WORDS } from './moderation.ts';

// Match SQLite numeric types cleanly on PostgreSQL (int8 BIGINT / COUNT(*), numeric)
pg.types.setTypeParser(20, (val: string) => Number(val));
pg.types.setTypeParser(1700, (val: string) => Number(val));

export interface RunResult {
  changes: number;
  lastInsertRowid?: number | bigint;
}

export interface PreparedStatement {
  get: (...params: unknown[]) => Promise<any>;
  all: (...params: unknown[]) => Promise<any[]>;
  run: (...params: unknown[]) => Promise<RunResult>;
}

type TxContext =
  | { engine: 'postgres'; client: PoolClient; depth: number }
  | { engine: 'sqlite'; sqlite: DatabaseSync; depth: number };

const txStorage = new AsyncLocalStorage<TxContext>();

let pgPool: pg.Pool | null = null;
let sqliteDb: DatabaseSync | null = null;
let initialized = false;
let initPromise: Promise<void> | null = null;

// Serialize SQLite transactions and defer outside writes while a SQLite tx awaits
let sqliteTxTail: Promise<void> = Promise.resolve();
let activeSqliteTxPromise: Promise<void> | null = null;

function createPostgresPool(): pg.Pool {
  if (pgPool) return pgPool;
  const rawUrl = process.env.DATABASE_URL?.trim();
  if (!rawUrl) {
    throw new Error('DATABASE_URL is not configured for PostgreSQL mode.');
  }

  let connectionString = rawUrl;
  let useSsl = true;
  try {
    const parsed = new URL(rawUrl);
    const sslMode = parsed.searchParams.get('sslmode')?.toLowerCase();
    if (sslMode === 'disable') {
      useSsl = false;
    } else {
      parsed.searchParams.delete('sslmode');
      parsed.searchParams.delete('channel_binding');
      connectionString = parsed.toString();
    }
  } catch {
    // Fallback to raw connection string if URL parsing fails
  }

  pgPool = new pg.Pool({
    connectionString,
    ssl: useSsl ? { rejectUnauthorized: false } : undefined,
    max: 15,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 15_000,
  });

  pgPool.on('error', (err) => {
    console.error('[pg-pool] Idle client error:', err.message);
  });

  return pgPool;
}

function getSqliteDb(): DatabaseSync {
  if (process.env.APP_ENV?.trim().toLowerCase() === 'live') {
    throw new Error(
      'DATABASE_URL is required when APP_ENV=live. Embedded SQLite is strictly disabled in live mode.'
    );
  }
  if (sqliteDb) return sqliteDb;
  const DATA_DIR = path.resolve(process.cwd(), '.data');
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const DB_PATH = path.join(DATA_DIR, 'core_api.db');
  sqliteDb = new DatabaseSync(DB_PATH);
  sqliteDb.exec('PRAGMA journal_mode = WAL;');
  sqliteDb.exec('PRAGMA foreign_keys = ON;');
  return sqliteDb;
}

/**
 * Translates SQLite-style `?` positional parameters to PostgreSQL `$1, $2, ...`
 * while ignoring `?` inside single-quoted string literals or SQL comments.
 */
function translatePlaceholdersToPg(sql: string): string {
  let out = '';
  let paramIdx = 1;
  let inSingle = false;
  let inDouble = false;
  let inLineComment = false;
  let inBlockComment = false;

  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    const next = sql[i + 1];

    if (inLineComment) {
      out += ch;
      if (ch === '\n') inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      out += ch;
      if (ch === '*' && next === '/') {
        out += '/';
        i++;
        inBlockComment = false;
      }
      continue;
    }
    if (inSingle) {
      out += ch;
      if (ch === "'" && next === "'") {
        out += "'";
        i++;
      } else if (ch === "'") {
        inSingle = false;
      }
      continue;
    }
    if (inDouble) {
      out += ch;
      if (ch === '"' && next === '"') {
        out += '"';
        i++;
      } else if (ch === '"') {
        inDouble = false;
      }
      continue;
    }

    if (ch === '-' && next === '-') {
      inLineComment = true;
      out += '--';
      i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlockComment = true;
      out += '/*';
      i++;
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      out += ch;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      out += ch;
      continue;
    }
    if (ch === '?') {
      out += `$${paramIdx++}`;
      continue;
    }
    out += ch;
  }

  return out;
}

function normalizeSqlParams(params: unknown[]): unknown[] {
  return params.map((p) => (p === undefined ? null : p));
}

async function waitIfOutsideSqliteTx(): Promise<void> {
  if (txStorage.getStore()?.engine === 'sqlite') return;
  while (activeSqliteTxPromise) {
    await activeSqliteTxPromise;
  }
}

export const db = {
  prepare(sql: string): PreparedStatement {
    return {
      async get(...params: unknown[]) {
        if (getDatabaseEngine() === 'postgres') {
          const pgSql = translatePlaceholdersToPg(sql);
          const cleanParams = normalizeSqlParams(params);
          const store = txStorage.getStore();
          const result =
            store?.engine === 'postgres'
              ? await store.client.query(pgSql, cleanParams)
              : await createPostgresPool().query(pgSql, cleanParams);
          return result.rows[0] ?? undefined;
        }

        await waitIfOutsideSqliteTx();
        const sqlite = txStorage.getStore()?.engine === 'sqlite' ? (txStorage.getStore() as { sqlite: DatabaseSync }).sqlite : getSqliteDb();
        return sqlite.prepare(sql).get(...(normalizeSqlParams(params) as Array<string | number | bigint | Uint8Array | null>));
      },

      async all(...params: unknown[]) {
        if (getDatabaseEngine() === 'postgres') {
          const pgSql = translatePlaceholdersToPg(sql);
          const cleanParams = normalizeSqlParams(params);
          const store = txStorage.getStore();
          const result =
            store?.engine === 'postgres'
              ? await store.client.query(pgSql, cleanParams)
              : await createPostgresPool().query(pgSql, cleanParams);
          return result.rows;
        }

        await waitIfOutsideSqliteTx();
        const sqlite = txStorage.getStore()?.engine === 'sqlite' ? (txStorage.getStore() as { sqlite: DatabaseSync }).sqlite : getSqliteDb();
        return sqlite.prepare(sql).all(...(normalizeSqlParams(params) as Array<string | number | bigint | Uint8Array | null>));
      },

      async run(...params: unknown[]): Promise<RunResult> {
        if (getDatabaseEngine() === 'postgres') {
          const pgSql = translatePlaceholdersToPg(sql);
          const cleanParams = normalizeSqlParams(params);
          const store = txStorage.getStore();
          const result =
            store?.engine === 'postgres'
              ? await store.client.query(pgSql, cleanParams)
              : await createPostgresPool().query(pgSql, cleanParams);
          return {
            changes: Number(result.rowCount ?? 0),
          };
        }

        await waitIfOutsideSqliteTx();
        const sqlite = txStorage.getStore()?.engine === 'sqlite' ? (txStorage.getStore() as { sqlite: DatabaseSync }).sqlite : getSqliteDb();
        const res = sqlite.prepare(sql).run(...(normalizeSqlParams(params) as Array<string | number | bigint | Uint8Array | null>));
        return {
          changes: Number(res.changes ?? 0),
          lastInsertRowid: res.lastInsertRowid,
        };
      },
    };
  },

  async exec(sql: string): Promise<void> {
    if (getDatabaseEngine() === 'postgres') {
      const store = txStorage.getStore();
      if (store?.engine === 'postgres') {
        await store.client.query(sql);
      } else {
        await createPostgresPool().query(sql);
      }
      return;
    }

    await waitIfOutsideSqliteTx();
    const sqlite = txStorage.getStore()?.engine === 'sqlite' ? (txStorage.getStore() as { sqlite: DatabaseSync }).sqlite : getSqliteDb();
    sqlite.exec(sql);
  },

  async transaction<T>(fn: () => Promise<T>): Promise<T> {
    const existing = txStorage.getStore();

    if (getDatabaseEngine() === 'postgres') {
      if (existing?.engine === 'postgres') {
        const sp = `sp_${existing.depth + 1}_${crypto.randomBytes(3).toString('hex')}`;
        await existing.client.query(`SAVEPOINT ${sp}`);
        try {
          const res = await txStorage.run({ ...existing, depth: existing.depth + 1 }, fn);
          await existing.client.query(`RELEASE SAVEPOINT ${sp}`);
          return res;
        } catch (err) {
          try {
            await existing.client.query(`ROLLBACK TO SAVEPOINT ${sp}`);
            await existing.client.query(`RELEASE SAVEPOINT ${sp}`);
          } catch {
            // Ignore secondary rollback error
          }
          throw err;
        }
      }

      const client = await createPostgresPool().connect();
      await client.query('BEGIN');
      try {
        const res = await txStorage.run({ engine: 'postgres', client, depth: 0 }, fn);
        await client.query('COMMIT');
        return res;
      } catch (err) {
        try {
          await client.query('ROLLBACK');
        } catch {
          // Ignore secondary rollback error
        }
        throw err;
      } finally {
        client.release();
      }
    }

    // SQLite mode
    if (existing?.engine === 'sqlite') {
      const sp = `sp_${existing.depth + 1}_${crypto.randomBytes(3).toString('hex')}`;
      existing.sqlite.exec(`SAVEPOINT ${sp}`);
      try {
        const res = await txStorage.run({ ...existing, depth: existing.depth + 1 }, fn);
        existing.sqlite.exec(`RELEASE SAVEPOINT ${sp}`);
        return res;
      } catch (err) {
        try {
          existing.sqlite.exec(`ROLLBACK TO SAVEPOINT ${sp}`);
          existing.sqlite.exec(`RELEASE SAVEPOINT ${sp}`);
        } catch {
          // Ignore secondary rollback error
        }
        throw err;
      }
    }

    const prevTail = sqliteTxTail;
    let releaseTail!: () => void;
    sqliteTxTail = new Promise<void>((resolve) => {
      releaseTail = resolve;
    });

    await prevTail;
    const sqlite = getSqliteDb();
    let clearActive!: () => void;
    activeSqliteTxPromise = new Promise<void>((resolve) => {
      clearActive = resolve;
    });

    try {
      sqlite.exec('BEGIN IMMEDIATE');
      try {
        const res = await txStorage.run({ engine: 'sqlite', sqlite, depth: 0 }, fn);
        sqlite.exec('COMMIT');
        return res;
      } catch (err) {
        try {
          sqlite.exec('ROLLBACK');
        } catch {
          // Ignore secondary rollback error
        }
        throw err;
      }
    } finally {
      activeSqliteTxPromise = null;
      clearActive();
      releaseTail();
    }
  },
};

const CORE_SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS platforms (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    api_host TEXT NOT NULL UNIQUE,
    web_origins TEXT NOT NULL DEFAULT '[]',
    currency_symbol TEXT NOT NULL DEFAULT 'P',
    cpx_app_id INTEGER,
    enabled_modules TEXT NOT NULL DEFAULT '[]',
    access_mode TEXT NOT NULL DEFAULT 'browser_origin_fallback' CHECK (access_mode IN ('strict_gateway', 'browser_origin_fallback')),
    require_turnstile INTEGER NOT NULL DEFAULT 0,
    rate_limit_rpm INTEGER NOT NULL DEFAULT 120,
    allow_registration INTEGER NOT NULL DEFAULT 1,
    allow_login INTEGER NOT NULL DEFAULT 1,
    sessions_revoked_at TEXT,
    onboarding_enabled INTEGER NOT NULL DEFAULT 0,
    onboarding_survey_id TEXT,
    onboarding_funding_source TEXT NOT NULL DEFAULT 'perks_pool',
    maintenance_enabled INTEGER NOT NULL DEFAULT 0,
    maintenance_message TEXT,
    maintenance_grace_minutes INTEGER NOT NULL DEFAULT 5,
    maintenance_grace_ends_at TEXT,
    maintenance_active_at TEXT,
    maintenance_bypass_user_ids TEXT NOT NULL DEFAULT '[]',
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS platform_api_keys (
    id TEXT PRIMARY KEY,
    platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
    key_prefix TEXT NOT NULL UNIQUE,
    secret_encrypted TEXT NOT NULL,
    label TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'rotating', 'revoked')),
    last_used_at TEXT,
    expires_at TEXT,
    created_by TEXT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS platform_external_keys (
    id TEXT PRIMARY KEY,
    platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
    key_prefix TEXT NOT NULL UNIQUE,
    secret_encrypted TEXT NOT NULL,
    label TEXT NOT NULL,
    permission_scope TEXT NOT NULL DEFAULT 'read_only' CHECK (permission_scope IN ('read_only', 'read_write')),
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
    last_used_at TEXT,
    expires_at TEXT,
    created_by TEXT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS request_nonces (
    key_id TEXT NOT NULL REFERENCES platform_api_keys(id) ON DELETE CASCADE,
    nonce TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    PRIMARY KEY (key_id, nonce)
  );

  CREATE TABLE IF NOT EXISTS staff_users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    display_name TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('super_admin', 'platform_admin', 'maintainer', 'support')),
    assigned_platforms TEXT NOT NULL DEFAULT '[]',
    is_active INTEGER NOT NULL DEFAULT 1,
    last_login_at TEXT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS global_configs (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_by TEXT,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS platform_configs (
    platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
    key TEXT NOT NULL,
    value TEXT NOT NULL,
    updated_by TEXT,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (platform_id, key)
  );

  CREATE TABLE IF NOT EXISTS platform_users (
    id TEXT PRIMARY KEY,
    platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
    email TEXT NOT NULL,
    username TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    display_name TEXT NOT NULL,
    location TEXT NOT NULL DEFAULT '',
    demographics TEXT NOT NULL DEFAULT '{}',
    profile_completeness_pct INTEGER NOT NULL DEFAULT 0,
    onboarding_completed INTEGER NOT NULL DEFAULT 1,
    activity_feed_opt_out INTEGER NOT NULL DEFAULT 0,
    bio TEXT,
    public_profile_enabled INTEGER NOT NULL DEFAULT 1,
    featured_badge_key TEXT,
    balance BIGINT NOT NULL DEFAULT 0 CHECK (balance >= 0),
    xp BIGINT NOT NULL DEFAULT 0 CHECK (xp >= 0),
    level INTEGER NOT NULL DEFAULT 1,
    referral_code TEXT NOT NULL,
    referred_by TEXT,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
    created_at TEXT NOT NULL,
    UNIQUE (platform_id, email),
    UNIQUE (platform_id, username),
    UNIQUE (platform_id, referral_code)
  );

  CREATE TABLE IF NOT EXISTS user_sessions (
    id TEXT PRIMARY KEY,
    platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
    refresh_token_hash TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    revoked_at TEXT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS user_overrides (
    platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
    overrides TEXT NOT NULL DEFAULT '{}',
    reason TEXT NOT NULL DEFAULT '',
    expires_at TEXT,
    updated_by TEXT,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (platform_id, user_id)
  );

  CREATE TABLE IF NOT EXISTS ledger_transactions (
    id TEXT PRIMARY KEY,
    platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
    tx_type TEXT NOT NULL,
    amount BIGINT NOT NULL,
    xp_delta INTEGER NOT NULL DEFAULT 0,
    balance_after BIGINT NOT NULL,
    reference_type TEXT,
    reference_id TEXT,
    idempotency_key TEXT NOT NULL,
    metadata TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL,
    UNIQUE (platform_id, idempotency_key)
  );

  CREATE TABLE IF NOT EXISTS payout_requests (
    id TEXT PRIMARY KEY,
    platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
    method TEXT NOT NULL CHECK (method IN ('paypal', 'bank', 'crypto')),
    destination_masked TEXT NOT NULL,
    destination_detail TEXT NOT NULL,
    amount BIGINT NOT NULL CHECK (amount > 0),
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'paid', 'rejected')),
    reviewed_by TEXT,
    review_note TEXT NOT NULL DEFAULT '',
    provider_tx_id TEXT,
    created_at TEXT NOT NULL,
    processed_at TEXT
  );

  CREATE TABLE IF NOT EXISTS postback_events (
    id TEXT PRIMARY KEY,
    platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
    provider TEXT NOT NULL,
    external_tx_id TEXT NOT NULL,
    user_id TEXT,
    raw_query TEXT NOT NULL,
    signature_valid INTEGER NOT NULL,
    processing_status TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE (platform_id, provider, external_tx_id)
  );

  CREATE TABLE IF NOT EXISTS surveys (
    id TEXT PRIMARY KEY,
    platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    base_reward INTEGER NOT NULL,
    base_exp INTEGER NOT NULL,
    estimated_minutes INTEGER NOT NULL,
    rating DOUBLE PRECISION NOT NULL DEFAULT 4.5,
    provider TEXT NOT NULL DEFAULT 'internal',
    launch_url TEXT,
    targeting_rules TEXT NOT NULL DEFAULT '{}',
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS perk_definitions (
    id TEXT PRIMARY KEY,
    platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
    slug TEXT NOT NULL,
    type TEXT NOT NULL CHECK (type IN ('assignment', 'milestone', 'loyalty', 'simple', 'gift')),
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    icon_key TEXT NOT NULL DEFAULT 'gift',
    reward INTEGER NOT NULL DEFAULT 0,
    exp INTEGER NOT NULL DEFAULT 0,
    drop_table_key TEXT,
    drop_count INTEGER NOT NULL DEFAULT 0,
    badge_key TEXT,
    is_global_slot INTEGER NOT NULL DEFAULT 0,
    criteria TEXT NOT NULL DEFAULT '[]',
    options TEXT NOT NULL DEFAULT '[]',
    eligibility_rules TEXT NOT NULL DEFAULT '{}',
    starts_at TEXT,
    expires_at TEXT,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    UNIQUE (platform_id, slug)
  );

  CREATE TABLE IF NOT EXISTS user_perk_progress (
    platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
    perk_id TEXT NOT NULL REFERENCES perk_definitions(id) ON DELETE CASCADE,
    progress TEXT NOT NULL DEFAULT '{}',
    completed_at TEXT,
    claimed_at TEXT,
    PRIMARY KEY (platform_id, user_id, perk_id)
  );

  CREATE TABLE IF NOT EXISTS user_checkins (
    platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
    checkin_date TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (platform_id, user_id, checkin_date)
  );

  CREATE TABLE IF NOT EXISTS platform_level_configs (
    platform_id TEXT PRIMARY KEY REFERENCES platforms(id) ON DELETE CASCADE,
    is_enabled INTEGER NOT NULL DEFAULT 1,
    curve_base_xp INTEGER NOT NULL DEFAULT 250,
    curve_growth_factor DOUBLE PRECISION NOT NULL DEFAULT 1.35,
    updated_by TEXT,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS platform_level_definitions (
    id TEXT PRIMARY KEY,
    platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
    level_number INTEGER NOT NULL CHECK (level_number >= 1),
    title TEXT NOT NULL DEFAULT '',
    xp_required_override INTEGER,
    feature_unlocks TEXT NOT NULL DEFAULT '[]',
    rewards TEXT NOT NULL DEFAULT '[]',
    rate_bonuses TEXT NOT NULL DEFAULT '{}',
    updated_by TEXT,
    updated_at TEXT NOT NULL,
    UNIQUE (platform_id, level_number)
  );

  CREATE TABLE IF NOT EXISTS user_level_reward_claims (
    platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
    level_number INTEGER NOT NULL,
    reward_id TEXT NOT NULL,
    grant_mode TEXT NOT NULL CHECK (grant_mode IN ('auto_grant', 'manual_claim')),
    claimed_at TEXT NOT NULL,
    PRIMARY KEY (platform_id, user_id, level_number, reward_id)
  );

  CREATE TABLE IF NOT EXISTS chat_messages (
    id TEXT PRIMARY KEY,
    platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
    room TEXT NOT NULL DEFAULT 'global',
    user_id TEXT,
    sender_name TEXT NOT NULL,
    body TEXT NOT NULL,
    is_deleted INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS arena_matches (
    id TEXT PRIMARY KEY,
    platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
    game_id TEXT NOT NULL,
    user_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
    wager_amount BIGINT NOT NULL,
    outcome TEXT NOT NULL DEFAULT 'pending',
    payout_amount BIGINT NOT NULL DEFAULT 0,
    telemetry TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS user_security_events (
    id TEXT PRIMARY KEY,
    platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
    user_id TEXT REFERENCES platform_users(id) ON DELETE CASCADE,
    event_type TEXT NOT NULL,
    ip_address TEXT NOT NULL DEFAULT '',
    ip_hash TEXT NOT NULL DEFAULT '',
    ip_subnet TEXT NOT NULL DEFAULT '',
    country_code TEXT NOT NULL DEFAULT '',
    user_agent TEXT NOT NULL DEFAULT '',
    device_hash TEXT NOT NULL DEFAULT '',
    timezone TEXT NOT NULL DEFAULT '',
    risk_delta INTEGER NOT NULL DEFAULT 0,
    metadata TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS user_risk_profiles (
    platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
    signup_ip_hash TEXT NOT NULL DEFAULT '',
    last_ip_hash TEXT NOT NULL DEFAULT '',
    last_ip_subnet TEXT NOT NULL DEFAULT '',
    last_device_hash TEXT NOT NULL DEFAULT '',
    last_country TEXT NOT NULL DEFAULT '',
    last_timezone TEXT NOT NULL DEFAULT '',
    risk_score INTEGER NOT NULL DEFAULT 0,
    risk_status TEXT NOT NULL DEFAULT 'clear' CHECK (risk_status IN ('clear', 'watchlist', 'high_risk', 'blocked')),
    flags TEXT NOT NULL DEFAULT '[]',
    payout_hold INTEGER NOT NULL DEFAULT 0,
    manual_override_reason TEXT NOT NULL DEFAULT '',
    last_evaluated_at TEXT NOT NULL,
    PRIMARY KEY (platform_id, user_id)
  );

  CREATE TABLE IF NOT EXISTS fraud_signals (
    id TEXT PRIMARY KEY,
    platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
    source TEXT NOT NULL,
    signal_code TEXT NOT NULL,
    severity TEXT NOT NULL CHECK (severity IN ('low', 'medium', 'high', 'critical')),
    score_delta INTEGER NOT NULL DEFAULT 0,
    details TEXT NOT NULL DEFAULT '{}',
    resolved_at TEXT,
    resolved_by TEXT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS fraud_cases (
    platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
    review_status TEXT NOT NULL DEFAULT 'pending_review' CHECK (review_status IN ('none', 'pending_review', 'approved', 'approved_hold', 'confirmed_blocked', 'cleared', 'whitelisted')),
    cluster_key TEXT NOT NULL DEFAULT '',
    trigger_reason TEXT NOT NULL DEFAULT '',
    review_note TEXT NOT NULL DEFAULT '',
    reviewed_by TEXT,
    reviewed_by_type TEXT NOT NULL DEFAULT '',
    reviewed_at TEXT,
    ai_verdict TEXT,
    ai_confidence REAL,
    ai_summary TEXT,
    ai_recommended_action TEXT,
    ai_reviewed_at TEXT,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (platform_id, user_id)
  );

  CREATE TABLE IF NOT EXISTS fraud_whitelist (
    id TEXT PRIMARY KEY,
    platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
    user_a_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
    user_b_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
    reason TEXT NOT NULL DEFAULT '',
    created_by TEXT,
    created_at TEXT NOT NULL,
    UNIQUE (platform_id, user_a_id, user_b_id)
  );

  CREATE TABLE IF NOT EXISTS audit_logs (
    id TEXT PRIMARY KEY,
    actor_type TEXT NOT NULL,
    actor_id TEXT NOT NULL,
    platform_id TEXT,
    action TEXT NOT NULL,
    target_type TEXT NOT NULL,
    target_id TEXT NOT NULL,
    diff TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS internal_surveys (
    id TEXT PRIMARY KEY,
    platform_id TEXT REFERENCES platforms(id) ON DELETE CASCADE,
    scope TEXT NOT NULL DEFAULT 'platform' CHECK (scope IN ('global', 'platform', 'user')),
    target_user_id TEXT REFERENCES platform_users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    reward_p INTEGER NOT NULL DEFAULT 100,
    reward_xp INTEGER NOT NULL DEFAULT 50,
    screenout_reward_p INTEGER NOT NULL DEFAULT 0,
    screenout_reward_xp INTEGER NOT NULL DEFAULT 0,
    screenout_min_pct INTEGER NOT NULL DEFAULT 0,
    estimated_minutes INTEGER NOT NULL DEFAULT 3,
    quota INTEGER,
    completions_count INTEGER NOT NULL DEFAULT 0,
    quality_threshold INTEGER NOT NULL DEFAULT 10,
    is_onboarding INTEGER NOT NULL DEFAULT 0,
    onboarding_profile_mapping_json TEXT NOT NULL DEFAULT '{}',
    expires_at TEXT,
    is_active INTEGER NOT NULL DEFAULT 1,
    is_community INTEGER NOT NULL DEFAULT 0,
    is_boosted INTEGER NOT NULL DEFAULT 0,
    host_spend_p INTEGER NOT NULL DEFAULT 0,
    moderation_status TEXT NOT NULL DEFAULT 'active' CHECK (moderation_status IN ('active', 'flagged', 'hidden', 'removed')),
    moderation_note TEXT,
    moderated_by TEXT,
    moderated_at TEXT,
    flag_count INTEGER NOT NULL DEFAULT 0,
    host_notified_at TEXT,
    created_by TEXT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS internal_survey_questions (
    id TEXT PRIMARY KEY,
    survey_id TEXT NOT NULL REFERENCES internal_surveys(id) ON DELETE CASCADE,
    sort_order INTEGER NOT NULL DEFAULT 0,
    question_text TEXT NOT NULL,
    question_type TEXT NOT NULL DEFAULT 'regular' CHECK (question_type IN ('screener', 'regular', 'quality_check')),
    answer_format TEXT NOT NULL DEFAULT 'single_choice' CHECK (answer_format IN ('single_choice', 'text')),
    options_json TEXT NOT NULL DEFAULT '[]',
    expected_answer TEXT,
    quality_weight INTEGER NOT NULL DEFAULT 5
  );

  CREATE TABLE IF NOT EXISTS internal_survey_completions (
    id TEXT PRIMARY KEY,
    survey_id TEXT NOT NULL REFERENCES internal_surveys(id) ON DELETE CASCADE,
    platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
    answers_json TEXT NOT NULL DEFAULT '{}',
    outcome TEXT NOT NULL DEFAULT 'completed' CHECK (outcome IN ('completed', 'screened_out', 'failed_quality')),
    passed_checks INTEGER NOT NULL DEFAULT 1,
    quality_score INTEGER NOT NULL DEFAULT 0,
    reward_credited INTEGER NOT NULL DEFAULT 0,
    xp_credited INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    UNIQUE (survey_id, user_id)
  );

  CREATE TABLE IF NOT EXISTS community_survey_flags (
    id TEXT PRIMARY KEY,
    platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
    survey_id TEXT NOT NULL REFERENCES internal_surveys(id) ON DELETE CASCADE,
    reporter_user_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
    reason TEXT NOT NULL CHECK (reason IN ('spam', 'phishing', 'inappropriate', 'harassment', 'other')),
    details TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'dismissed', 'actioned')),
    created_at TEXT NOT NULL,
    UNIQUE (survey_id, reporter_user_id)
  );

  CREATE TABLE IF NOT EXISTS platform_treasury (
    platform_id TEXT PRIMARY KEY REFERENCES platforms(id) ON DELETE CASCADE,
    master_balance_p BIGINT NOT NULL DEFAULT 0,
    reserve_pool_p BIGINT NOT NULL DEFAULT 0,
    users_pool_p BIGINT NOT NULL DEFAULT 0,
    cashout_pool_p BIGINT NOT NULL DEFAULT 0,
    third_party_pool_p BIGINT NOT NULL DEFAULT 0,
    surveys_pool_p BIGINT NOT NULL DEFAULT 0,
    booster_pool_p BIGINT NOT NULL DEFAULT 0,
    perks_pool_p BIGINT NOT NULL DEFAULT 0,
    arena_pool_p BIGINT NOT NULL DEFAULT 0,
    arena_held_pool_p BIGINT NOT NULL DEFAULT 0,
    referrals_pool_p BIGINT NOT NULL DEFAULT 0,
    pools_initialized INTEGER NOT NULL DEFAULT 0,
    getting_low_threshold_p BIGINT NOT NULL DEFAULT 0,
    low_threshold_p BIGINT NOT NULL DEFAULT 0,
    pool_thresholds_json TEXT NOT NULL DEFAULT '{}',
    warning_basis TEXT NOT NULL DEFAULT 'available_balance' CHECK (warning_basis IN ('available_balance', 'master_balance')),
    p_per_gbp DOUBLE PRECISION NOT NULL DEFAULT 100,
    p_per_eur DOUBLE PRECISION NOT NULL DEFAULT 100,
    p_per_usd DOUBLE PRECISION NOT NULL DEFAULT 100,
    total_3p_platform_p BIGINT NOT NULL DEFAULT 0,
    total_3p_user_p BIGINT NOT NULL DEFAULT 0,
    total_3p_settled_p BIGINT NOT NULL DEFAULT 0,
    total_internal_survey_p BIGINT NOT NULL DEFAULT 0,
    total_booster_spent_p BIGINT NOT NULL DEFAULT 0,
    total_perk_level_ref_p BIGINT NOT NULL DEFAULT 0,
    total_arena_spent_p BIGINT NOT NULL DEFAULT 0,
    total_payout_settled_p BIGINT NOT NULL DEFAULT 0,
    total_ops_expense_p BIGINT NOT NULL DEFAULT 0,
    total_capital_deposited_p BIGINT NOT NULL DEFAULT 0,
    updated_by TEXT,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS platform_financial_ledger (
    id TEXT PRIMARY KEY,
    platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
    entry_type TEXT NOT NULL,
    category TEXT NOT NULL,
    master_delta_p BIGINT NOT NULL DEFAULT 0,
    user_delta_p BIGINT NOT NULL DEFAULT 0,
    platform_earned_p BIGINT NOT NULL DEFAULT 0,
    master_balance_after_p BIGINT NOT NULL DEFAULT 0,
    pool_deltas_json TEXT NOT NULL DEFAULT '{}',
    user_id TEXT,
    reference_type TEXT,
    reference_id TEXT,
    note TEXT NOT NULL DEFAULT '',
    staff_id TEXT,
    idempotency_key TEXT NOT NULL,
    metadata TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL,
    UNIQUE (platform_id, idempotency_key)
  );

  CREATE TABLE IF NOT EXISTS arena_games (
    id TEXT PRIMARY KEY,
    platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
    slug TEXT NOT NULL,
    engine_type TEXT NOT NULL CHECK (engine_type IN ('tile_blitz', 'grid_recall', 'circuit_rush', 'combo_duel')),
    title TEXT NOT NULL,
    subtitle TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    skill_category TEXT NOT NULL DEFAULT '',
    display_setting_key TEXT NOT NULL,
    default_rules_json TEXT NOT NULL DEFAULT '{}',
    engine_ready INTEGER NOT NULL DEFAULT 0,
    engine_version TEXT NOT NULL DEFAULT '1.0.0',
    is_active INTEGER NOT NULL DEFAULT 1,
    kill_switch_paused INTEGER NOT NULL DEFAULT 0,
    sort_order INTEGER NOT NULL DEFAULT 0,
    updated_by TEXT,
    updated_at TEXT NOT NULL,
    UNIQUE (platform_id, slug)
  );

  CREATE TABLE IF NOT EXISTS arena_modes (
    id TEXT PRIMARY KEY,
    platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
    game_id TEXT NOT NULL REFERENCES arena_games(id) ON DELETE CASCADE,
    mode_key TEXT NOT NULL,
    title TEXT NOT NULL,
    format TEXT NOT NULL CHECK (format IN ('duel_1v1_live', 'duel_1v1_async', 'lobby_fixed', 'lobby_flexible', 'async_leaderboard', 'live_elimination', 'solo_pve_ladder')),
    min_entrants INTEGER NOT NULL DEFAULT 2,
    max_entrants INTEGER NOT NULL DEFAULT 2,
    matchmaking_timeout_sec INTEGER NOT NULL DEFAULT 60,
    post_min_start_window_sec INTEGER NOT NULL DEFAULT 15,
    lobby_expiry_ttl_sec INTEGER NOT NULL DEFAULT 900,
    window_duration_sec INTEGER NOT NULL DEFAULT 21600,
    early_cap_behavior TEXT NOT NULL DEFAULT 'wait_for_deadline' CHECK (early_cap_behavior IN ('settle_immediately', 'wait_for_deadline')),
    under_minimum_policy TEXT NOT NULL DEFAULT 'auto_refund_cancel' CHECK (under_minimum_policy IN ('auto_refund_cancel', 'sponsor_and_settle')),
    settlement_buffer_sec INTEGER NOT NULL DEFAULT 120,
    auto_spawn_enabled INTEGER NOT NULL DEFAULT 0,
    target_open_rooms INTEGER NOT NULL DEFAULT 1,
    max_entries_per_user_bracket INTEGER NOT NULL DEFAULT 1,
    daily_user_entry_cap INTEGER NOT NULL DEFAULT 20,
    rule_overrides_json TEXT NOT NULL DEFAULT '{}',
    tie_breaker_summary TEXT NOT NULL DEFAULT '',
    disconnect_policy_summary TEXT NOT NULL DEFAULT '',
    is_active INTEGER NOT NULL DEFAULT 1,
    kill_switch_paused INTEGER NOT NULL DEFAULT 0,
    is_archived INTEGER NOT NULL DEFAULT 0,
    updated_by TEXT,
    updated_at TEXT NOT NULL,
    UNIQUE (platform_id, game_id, mode_key)
  );

  CREATE TABLE IF NOT EXISTS arena_entry_tiers (
    id TEXT PRIMARY KEY,
    platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
    mode_id TEXT NOT NULL REFERENCES arena_modes(id) ON DELETE CASCADE,
    tier_label TEXT NOT NULL,
    entry_fee_p BIGINT NOT NULL CHECK (entry_fee_p >= 1),
    platform_fee_bps INTEGER NOT NULL DEFAULT 500 CHECK (platform_fee_bps >= 0 AND platform_fee_bps <= 5000),
    base_payouts_json TEXT NOT NULL DEFAULT '[]',
    milestone_tables_json TEXT NOT NULL DEFAULT '[]',
    bounties_json TEXT NOT NULL DEFAULT '[]',
    min_collected_prize_p BIGINT NOT NULL DEFAULT 0,
    max_guaranteed_liability_p BIGINT NOT NULL DEFAULT 0,
    allow_arena_subsidy INTEGER NOT NULL DEFAULT 0,
    is_active INTEGER NOT NULL DEFAULT 1,
    kill_switch_paused INTEGER NOT NULL DEFAULT 0,
    is_archived INTEGER NOT NULL DEFAULT 0,
    updated_by TEXT,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS arena_legal_docs (
    id TEXT PRIMARY KEY,
    platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
    doc_type TEXT NOT NULL CHECK (doc_type IN ('master_terms', 'game_rules', 'eula', 'privacy_policy')),
    game_id TEXT REFERENCES arena_games(id) ON DELETE SET NULL,
    version INTEGER NOT NULL DEFAULT 1,
    title TEXT NOT NULL,
    body_markdown TEXT NOT NULL DEFAULT '',
    significant_terms_overrides_json TEXT NOT NULL DEFAULT '{}',
    require_reconsent INTEGER NOT NULL DEFAULT 1,
    is_published INTEGER NOT NULL DEFAULT 1,
    published_by TEXT,
    published_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS arena_legal_acceptances (
    id TEXT PRIMARY KEY,
    platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
    doc_id TEXT NOT NULL REFERENCES arena_legal_docs(id) ON DELETE CASCADE,
    doc_type TEXT NOT NULL,
    version INTEGER NOT NULL,
    ip_hash TEXT NOT NULL DEFAULT '',
    accepted_at TEXT NOT NULL,
    UNIQUE (platform_id, user_id, doc_id)
  );

  CREATE TABLE IF NOT EXISTS arena_tournaments (
    id TEXT PRIMARY KEY,
    platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
    game_id TEXT NOT NULL REFERENCES arena_games(id) ON DELETE CASCADE,
    mode_id TEXT NOT NULL REFERENCES arena_modes(id) ON DELETE CASCADE,
    tier_id TEXT NOT NULL REFERENCES arena_entry_tiers(id) ON DELETE CASCADE,
    title TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'countdown', 'in_progress', 'settling', 'settled', 'cancelled_refunded', 'flagged_hold')),
    snapshot_config_json TEXT NOT NULL DEFAULT '{}',
    deterministic_seed TEXT NOT NULL DEFAULT '',
    deterministic_payload_json TEXT NOT NULL DEFAULT '{}',
    entrants_count INTEGER NOT NULL DEFAULT 0,
    min_entrants INTEGER NOT NULL,
    max_entrants INTEGER NOT NULL,
    opens_at TEXT NOT NULL,
    countdown_starts_at TEXT,
    registration_closes_at TEXT,
    submission_deadline_at TEXT,
    settled_at TEXT,
    total_held_p BIGINT NOT NULL DEFAULT 0,
    total_prizes_paid_p BIGINT NOT NULL DEFAULT 0,
    platform_fee_swept_p BIGINT NOT NULL DEFAULT 0,
    arena_subsidy_used_p BIGINT NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS arena_entries (
    id TEXT PRIMARY KEY,
    tournament_id TEXT NOT NULL REFERENCES arena_tournaments(id) ON DELETE CASCADE,
    platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
    attempt_number INTEGER NOT NULL DEFAULT 1,
    entry_fee_p BIGINT NOT NULL,
    prize_share_p BIGINT NOT NULL,
    fee_share_p BIGINT NOT NULL,
    hold_ledger_id TEXT,
    hold_idempotency_key TEXT NOT NULL,
    settlement_ledger_id TEXT,
    status TEXT NOT NULL DEFAULT 'held' CHECK (status IN ('held', 'playing', 'submitted', 'verified', 'flagged_review', 'settled', 'refunded', 'forfeited')),
    server_score DOUBLE PRECISION,
    tie_breaker_primary DOUBLE PRECISION,
    tie_breaker_secondary DOUBLE PRECISION,
    final_rank INTEGER,
    prize_awarded_p BIGINT NOT NULL DEFAULT 0,
    xp_awarded INTEGER NOT NULL DEFAULT 0,
    started_at TEXT,
    submitted_at TEXT,
    engine_version TEXT NOT NULL DEFAULT '1.0.0',
    checkpoint_moves_json TEXT NOT NULL DEFAULT '[]',
    checkpoint_updated_at TEXT,
    created_at TEXT NOT NULL,
    UNIQUE (platform_id, hold_idempotency_key)
  );

  CREATE TABLE IF NOT EXISTS arena_replays (
    id TEXT PRIMARY KEY,
    entry_id TEXT NOT NULL REFERENCES arena_entries(id) ON DELETE CASCADE,
    tournament_id TEXT NOT NULL REFERENCES arena_tournaments(id) ON DELETE CASCADE,
    platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
    engine_version TEXT NOT NULL DEFAULT '1.0.0',
    input_log_json TEXT NOT NULL DEFAULT '[]',
    replay_summary_json TEXT NOT NULL DEFAULT '{}',
    client_reported_score DOUBLE PRECISION NOT NULL DEFAULT 0,
    server_replayed_score DOUBLE PRECISION NOT NULL DEFAULT 0,
    score_mismatch INTEGER NOT NULL DEFAULT 0,
    min_input_interval_ms INTEGER NOT NULL DEFAULT 0,
    anti_cheat_flags_json TEXT NOT NULL DEFAULT '[]',
    review_status TEXT NOT NULL DEFAULT 'clean' CHECK (review_status IN ('clean', 'held_for_staff', 'staff_approved', 'staff_voided')),
    reviewed_by TEXT,
    review_note TEXT NOT NULL DEFAULT '',
    reviewed_at TEXT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS moderation_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS moderation_blocked_words (
    id TEXT PRIMARY KEY,
    term TEXT NOT NULL UNIQUE,
    category TEXT NOT NULL DEFAULT 'custom',
    match_mode TEXT NOT NULL DEFAULT 'contains' CHECK (match_mode IN ('contains', 'exact')),
    is_active INTEGER NOT NULL DEFAULT 1,
    created_by TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS alpha_feedback_submissions (
    id TEXT PRIMARY KEY,
    platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
    answers_json TEXT NOT NULL DEFAULT '{}',
    questions_snapshot_json TEXT NOT NULL DEFAULT '[]',
    app_version TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    UNIQUE (platform_id, user_id)
  );

  CREATE TABLE IF NOT EXISTS leaderboard_window_settlements (
    id TEXT PRIMARY KEY,
    platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
    period TEXT NOT NULL CHECK (period IN ('daily', 'weekly', 'monthly')),
    window_start_iso TEXT NOT NULL,
    window_end_iso TEXT NOT NULL,
    funding_pool TEXT NOT NULL DEFAULT 'perks',
    winners_count INTEGER NOT NULL DEFAULT 0,
    total_awarded_p BIGINT NOT NULL DEFAULT 0,
    total_awarded_xp INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'settled',
    triggered_by TEXT NOT NULL DEFAULT 'auto',
    settled_at TEXT NOT NULL,
    UNIQUE (platform_id, period, window_start_iso)
  );

  CREATE TABLE IF NOT EXISTS leaderboard_podium_awards (
    id TEXT PRIMARY KEY,
    settlement_id TEXT NOT NULL REFERENCES leaderboard_window_settlements(id) ON DELETE CASCADE,
    platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
    period TEXT NOT NULL CHECK (period IN ('daily', 'weekly', 'monthly')),
    window_start_iso TEXT NOT NULL,
    window_end_iso TEXT NOT NULL,
    rank INTEGER NOT NULL,
    user_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
    username TEXT NOT NULL,
    net_earnings_p BIGINT NOT NULL DEFAULT 0,
    net_surveys_completed INTEGER NOT NULL DEFAULT 0,
    requested_p BIGINT NOT NULL DEFAULT 0,
    awarded_p BIGINT NOT NULL DEFAULT 0,
    awarded_xp INTEGER NOT NULL DEFAULT 0,
    drop_table_key TEXT,
    awarded_drop_count INTEGER NOT NULL DEFAULT 0,
    badge_key TEXT,
    capped_reasons_json TEXT NOT NULL DEFAULT '[]',
    settled_at TEXT NOT NULL,
    UNIQUE (platform_id, period, window_start_iso, user_id)
  );

  CREATE TABLE IF NOT EXISTS activity_feed_events (
    id TEXT PRIMARY KEY,
    platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
    user_id TEXT REFERENCES platform_users(id) ON DELETE CASCADE,
    event_type TEXT NOT NULL,
    actor_handle TEXT NOT NULL,
    amount_p BIGINT,
    amount_xp INTEGER,
    metric_value INTEGER,
    label TEXT NOT NULL,
    metadata_json TEXT NOT NULL DEFAULT '{}',
    dedupe_key TEXT NOT NULL,
    visible_after TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE (platform_id, dedupe_key)
  );

  CREATE TABLE IF NOT EXISTS drop_grants (
    id TEXT PRIMARY KEY,
    platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
    table_key TEXT NOT NULL DEFAULT 'default',
    source_type TEXT NOT NULL,
    source_ref_id TEXT,
    status TEXT NOT NULL DEFAULT 'sealed' CHECK (status IN ('sealed', 'opened', 'expired', 'revoked')),
    idempotency_key TEXT NOT NULL,
    granted_by TEXT,
    note TEXT,
    roll_result_json TEXT,
    expires_at TEXT,
    opened_at TEXT,
    created_at TEXT NOT NULL,
    UNIQUE (platform_id, idempotency_key)
  );

  CREATE TABLE IF NOT EXISTS user_reward_inventory (
    id TEXT PRIMARY KEY,
    platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
    item_type TEXT NOT NULL CHECK (item_type IN ('boost_24h', 'fee_free_payout_voucher', 'streak_shield', 'arena_ticket')),
    label TEXT NOT NULL,
    value_num INTEGER NOT NULL DEFAULT 0,
    quantity INTEGER NOT NULL DEFAULT 1,
    remaining_uses INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'consumed', 'expired', 'revoked')),
    source_grant_id TEXT,
    metadata_json TEXT NOT NULL DEFAULT '{}',
    activated_at TEXT,
    expires_at TEXT,
    consumed_at TEXT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS drop_audit_log (
    id TEXT PRIMARY KEY,
    platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
    grant_id TEXT NOT NULL,
    user_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
    table_key TEXT NOT NULL,
    source_type TEXT NOT NULL,
    action TEXT NOT NULL,
    rolled_entry_key TEXT,
    reward_type TEXT,
    requested_value INTEGER,
    awarded_value INTEGER,
    weight_snapshot_json TEXT NOT NULL DEFAULT '{}',
    capped_reasons_json TEXT NOT NULL DEFAULT '[]',
    pool_balance_after_p BIGINT,
    rng_ticket INTEGER,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS group_drop_cycles (
    id TEXT PRIMARY KEY,
    platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
    cycle_number INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'boost_live', 'completed')),
    target_clean_surveys INTEGER NOT NULL,
    current_clean_surveys INTEGER NOT NULL DEFAULT 0,
    boost_pct INTEGER NOT NULL DEFAULT 15,
    boost_duration_hours INTEGER NOT NULL DEFAULT 48,
    boost_starts_at TEXT,
    boost_ends_at TEXT,
    eligible_mode TEXT NOT NULL DEFAULT 'contributors_only' CHECK (eligible_mode IN ('contributors_only', 'all_eligible')),
    min_user_contributions INTEGER NOT NULL DEFAULT 1,
    completed_at TEXT,
    created_at TEXT NOT NULL,
    UNIQUE (platform_id, cycle_number)
  );

  CREATE TABLE IF NOT EXISTS group_drop_contributions (
    id TEXT PRIMARY KEY,
    platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
    cycle_id TEXT NOT NULL REFERENCES group_drop_cycles(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
    source_type TEXT NOT NULL CHECK (source_type IN ('internal', 'cpx')),
    source_ref_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE (platform_id, source_type, source_ref_id)
  );

  CREATE TABLE IF NOT EXISTS user_badges (
    id TEXT PRIMARY KEY,
    platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
    badge_key TEXT NOT NULL,
    tier TEXT NOT NULL DEFAULT 'bronze',
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    source_type TEXT NOT NULL,
    metadata_json TEXT NOT NULL DEFAULT '{}',
    is_suppressed INTEGER NOT NULL DEFAULT 0,
    suppressed_reason TEXT,
    awarded_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (platform_id, user_id, badge_key)
  );

  CREATE TABLE IF NOT EXISTS profile_reports (
    id TEXT PRIMARY KEY,
    platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
    reported_user_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
    reporter_user_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
    reason TEXT NOT NULL CHECK (reason IN ('inappropriate_bio', 'impersonation', 'spam_scam', 'harassment', 'other')),
    details TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'dismissed', 'actioned')),
    resolution_note TEXT,
    resolved_by TEXT,
    resolved_at TEXT,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS badge_definitions (
    id TEXT PRIMARY KEY,
    platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
    badge_key TEXT NOT NULL,
    tier TEXT NOT NULL DEFAULT 'bronze' CHECK (tier IN ('bronze', 'silver', 'gold', 'mythic')),
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    source_type TEXT NOT NULL DEFAULT 'custom' CHECK (source_type IN ('streak', 'percentile', 'group_drop', 'podium', 'level', 'perk', 'arena', 'custom')),
    target INTEGER NOT NULL DEFAULT 1,
    rules_json TEXT NOT NULL DEFAULT '{}',
    is_active INTEGER NOT NULL DEFAULT 1,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (platform_id, badge_key)
  );

  CREATE TABLE IF NOT EXISTS friend_invite_codes (
    id TEXT PRIMARY KEY,
    platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
    code TEXT NOT NULL,
    uses_count INTEGER NOT NULL DEFAULT 0,
    max_uses INTEGER NOT NULL DEFAULT 10,
    expires_at TEXT,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    UNIQUE (platform_id, code)
  );

  CREATE TABLE IF NOT EXISTS friendships (
    id TEXT PRIMARY KEY,
    platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
    user_low_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
    user_high_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
    requested_by TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined', 'blocked')),
    blocked_by TEXT,
    origin TEXT NOT NULL DEFAULT 'username' CHECK (origin IN ('username', 'invite_link', 'referral')),
    pair_streak_weeks INTEGER NOT NULL DEFAULT 0,
    last_settled_window_start TEXT,
    cooldown_until TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (platform_id, user_low_id, user_high_id)
  );

  CREATE TABLE IF NOT EXISTS friend_streak_settlements (
    id TEXT PRIMARY KEY,
    platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
    friendship_id TEXT NOT NULL REFERENCES friendships(id) ON DELETE CASCADE,
    user_low_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
    user_high_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
    window_start_iso TEXT NOT NULL,
    window_end_iso TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('paid', 'skipped_inactive', 'skipped_fraud', 'skipped_cap', 'skipped_pool_floor', 'skipped_unlinked')),
    low_surveys INTEGER NOT NULL DEFAULT 0,
    high_surveys INTEGER NOT NULL DEFAULT 0,
    streak_week_num INTEGER NOT NULL DEFAULT 0,
    requested_per_user_p BIGINT NOT NULL DEFAULT 0,
    awarded_low_p BIGINT NOT NULL DEFAULT 0,
    awarded_high_p BIGINT NOT NULL DEFAULT 0,
    awarded_xp INTEGER NOT NULL DEFAULT 0,
    skip_reason TEXT,
    capped_reasons_json TEXT NOT NULL DEFAULT '[]',
    settled_by TEXT NOT NULL DEFAULT 'auto',
    settled_at TEXT NOT NULL,
    UNIQUE (platform_id, friendship_id, window_start_iso)
  );

  CREATE TABLE IF NOT EXISTS friend_vaults (
    id TEXT PRIMARY KEY,
    platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
    owner_user_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
    current_streak_weeks INTEGER NOT NULL DEFAULT 0,
    max_members INTEGER NOT NULL DEFAULT 4,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS friend_vault_members (
    id TEXT PRIMARY KEY,
    platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
    vault_id TEXT NOT NULL REFERENCES friend_vaults(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
    role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'member')),
    status TEXT NOT NULL DEFAULT 'invited' CHECK (status IN ('invited', 'active', 'left', 'kicked')),
    invited_by TEXT,
    joined_at TEXT,
    left_at TEXT,
    updated_at TEXT NOT NULL,
    UNIQUE (platform_id, vault_id, user_id)
  );

  CREATE TABLE IF NOT EXISTS friend_vault_settlements (
    id TEXT PRIMARY KEY,
    platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
    vault_id TEXT NOT NULL REFERENCES friend_vaults(id) ON DELETE CASCADE,
    window_start_iso TEXT NOT NULL,
    window_end_iso TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('paid', 'partial_paid', 'skipped_incomplete', 'skipped_fraud', 'skipped_cap', 'skipped_pool_floor')),
    target_surveys_per_member INTEGER NOT NULL DEFAULT 0,
    eligible_members_count INTEGER NOT NULL DEFAULT 0,
    active_members_count INTEGER NOT NULL DEFAULT 0,
    streak_week_num INTEGER NOT NULL DEFAULT 0,
    total_awarded_p BIGINT NOT NULL DEFAULT 0,
    total_awarded_xp INTEGER NOT NULL DEFAULT 0,
    skip_reason TEXT,
    settled_by TEXT NOT NULL DEFAULT 'auto',
    settled_at TEXT NOT NULL,
    UNIQUE (platform_id, vault_id, window_start_iso)
  );

  CREATE TABLE IF NOT EXISTS friend_vault_member_payouts (
    id TEXT PRIMARY KEY,
    settlement_id TEXT NOT NULL REFERENCES friend_vault_settlements(id) ON DELETE CASCADE,
    platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
    vault_id TEXT NOT NULL REFERENCES friend_vaults(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
    surveys_completed INTEGER NOT NULL DEFAULT 0,
    requested_p BIGINT NOT NULL DEFAULT 0,
    awarded_p BIGINT NOT NULL DEFAULT 0,
    awarded_xp INTEGER NOT NULL DEFAULT 0,
    boost_pct_requested INTEGER NOT NULL DEFAULT 0,
    boost_pct_applied INTEGER NOT NULL DEFAULT 0,
    drop_grant_id TEXT,
    status TEXT NOT NULL,
    capped_reasons_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL,
    UNIQUE (settlement_id, user_id)
  );

  CREATE TABLE IF NOT EXISTS user_nudge_preferences (
    platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
    nudges_enabled INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (platform_id, user_id)
  );

  CREATE TABLE IF NOT EXISTS user_nudge_states (
    id TEXT PRIMARY KEY,
    platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
    nudge_key TEXT NOT NULL,
    window_start_iso TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('dismissed', 'snoozed')),
    snoozed_until TEXT,
    updated_at TEXT NOT NULL,
    UNIQUE (platform_id, user_id, nudge_key, window_start_iso)
  );
`;

const CORE_INDEX_SQL = `
  CREATE INDEX IF NOT EXISTS idx_sec_events_ip ON user_security_events (platform_id, ip_hash);
  CREATE INDEX IF NOT EXISTS idx_sec_events_device ON user_security_events (platform_id, device_hash);
  CREATE INDEX IF NOT EXISTS idx_sec_events_user_time ON user_security_events (platform_id, user_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_fraud_signals_user ON fraud_signals (platform_id, user_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_request_nonces_exp ON request_nonces (expires_at);
  CREATE INDEX IF NOT EXISTS idx_internal_surveys_scope ON internal_surveys (scope, platform_id, target_user_id, is_active);
  CREATE INDEX IF NOT EXISTS idx_internal_survey_q_order ON internal_survey_questions (survey_id, sort_order);
  CREATE INDEX IF NOT EXISTS idx_internal_survey_comp_user ON internal_survey_completions (platform_id, user_id, survey_id);
  CREATE INDEX IF NOT EXISTS idx_fin_ledger_platform_time ON platform_financial_ledger (platform_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_fin_ledger_type ON platform_financial_ledger (platform_id, entry_type, category);
  CREATE INDEX IF NOT EXISTS idx_arena_games_platform ON arena_games (platform_id, sort_order);
  CREATE INDEX IF NOT EXISTS idx_arena_modes_game ON arena_modes (platform_id, game_id);
  CREATE INDEX IF NOT EXISTS idx_arena_tiers_mode ON arena_entry_tiers (platform_id, mode_id);
  CREATE INDEX IF NOT EXISTS idx_arena_legal_docs_plat ON arena_legal_docs (platform_id, doc_type, is_published, version);
  CREATE INDEX IF NOT EXISTS idx_arena_legal_acc_user ON arena_legal_acceptances (platform_id, user_id, doc_type);
  CREATE INDEX IF NOT EXISTS idx_arena_tournaments_plat_status ON arena_tournaments (platform_id, status, game_id, mode_id);
  CREATE INDEX IF NOT EXISTS idx_arena_entries_user ON arena_entries (platform_id, user_id, status);
  CREATE INDEX IF NOT EXISTS idx_arena_entries_tourn ON arena_entries (tournament_id, status);
  CREATE INDEX IF NOT EXISTS idx_arena_replays_review ON arena_replays (platform_id, review_status, created_at);
  CREATE INDEX IF NOT EXISTS idx_arena_entries_platform_created ON arena_entries (platform_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_arena_replays_platform_created ON arena_replays (platform_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_moderation_blocked_words_active ON moderation_blocked_words (is_active, category);
  CREATE INDEX IF NOT EXISTS idx_alpha_feedback_platform_time ON alpha_feedback_submissions (platform_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_lb_settlements_plat_period ON leaderboard_window_settlements (platform_id, period, settled_at);
  CREATE INDEX IF NOT EXISTS idx_lb_podium_plat_period ON leaderboard_podium_awards (platform_id, period, window_start_iso, rank);
  CREATE INDEX IF NOT EXISTS idx_activity_feed_visible ON activity_feed_events (platform_id, visible_after DESC);
  CREATE INDEX IF NOT EXISTS idx_activity_feed_user ON activity_feed_events (platform_id, user_id);
  CREATE INDEX IF NOT EXISTS idx_drop_grants_user_status ON drop_grants (platform_id, user_id, status, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_drop_grants_source ON drop_grants (platform_id, source_type, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_reward_inv_user_active ON user_reward_inventory (platform_id, user_id, item_type, status, expires_at);
  CREATE INDEX IF NOT EXISTS idx_drop_audit_plat_created ON drop_audit_log (platform_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_drop_audit_grant ON drop_audit_log (platform_id, grant_id);
  CREATE INDEX IF NOT EXISTS idx_internal_surveys_community_mod ON internal_surveys (platform_id, is_community, moderation_status, is_active, created_at);
  CREATE INDEX IF NOT EXISTS idx_internal_surveys_host_created ON internal_surveys (platform_id, is_community, created_by, created_at);
  CREATE INDEX IF NOT EXISTS idx_comm_flags_plat_status ON community_survey_flags (platform_id, status, created_at);
  CREATE INDEX IF NOT EXISTS idx_group_drop_cycles_plat_status ON group_drop_cycles (platform_id, status, cycle_number DESC);
  CREATE INDEX IF NOT EXISTS idx_group_drop_contrib_cycle_user ON group_drop_contributions (platform_id, cycle_id, user_id);
  CREATE INDEX IF NOT EXISTS idx_user_badges_user ON user_badges (platform_id, user_id, awarded_at DESC);
  CREATE INDEX IF NOT EXISTS idx_profile_reports_plat_status ON profile_reports (platform_id, status, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_profile_reports_target ON profile_reports (platform_id, reported_user_id, status);
  CREATE INDEX IF NOT EXISTS idx_badge_defs_plat_active ON badge_definitions (platform_id, is_active, sort_order, badge_key);
  CREATE INDEX IF NOT EXISTS idx_friend_invites_user ON friend_invite_codes (platform_id, user_id, is_active);
  CREATE INDEX IF NOT EXISTS idx_friendships_low ON friendships (platform_id, user_low_id, status);
  CREATE INDEX IF NOT EXISTS idx_friendships_high ON friendships (platform_id, user_high_id, status);
  CREATE INDEX IF NOT EXISTS idx_friend_streak_settle_plat ON friend_streak_settlements (platform_id, window_start_iso, settled_at DESC);
  CREATE INDEX IF NOT EXISTS idx_friend_vaults_owner ON friend_vaults (platform_id, owner_user_id, status);
  CREATE INDEX IF NOT EXISTS idx_friend_vault_members_user ON friend_vault_members (platform_id, user_id, status);
  CREATE INDEX IF NOT EXISTS idx_friend_vault_members_vault ON friend_vault_members (platform_id, vault_id, status);
  CREATE INDEX IF NOT EXISTS idx_friend_vault_settle_plat ON friend_vault_settlements (platform_id, window_start_iso, settled_at DESC);
  CREATE INDEX IF NOT EXISTS idx_user_nudge_states_lookup ON user_nudge_states (platform_id, user_id, window_start_iso);
`;

async function ensureColumn(tableName: string, columnName: string, alterSql: string): Promise<void> {
  if (getDatabaseEngine() === 'postgres') {
    await db.exec(`ALTER TABLE ${tableName} ADD COLUMN IF NOT EXISTS ${alterSql};`);
    return;
  }

  const cols = (await db.prepare(`PRAGMA table_info(${tableName})`).all()) as Array<{ name: string }>;
  if (!cols.some((c) => c.name === columnName)) {
    await db.exec(`ALTER TABLE ${tableName} ADD COLUMN ${alterSql};`);
  }
}

export const DEFAULT_GLOBAL_CONFIG: ConfigValues = {
  features: {
    'section.surveys': { type: 'display' },
    'section.arena': { type: 'display' },
    'section.social': { type: 'display' },
    'section.incentives': { type: 'display' },
    'section.account': { type: 'display' },
    'feature.me_profile': { type: 'display' },
    'feature.me_account': { type: 'display' },
    'feature.me_analytics': { type: 'display' },
    'feature.milestone_pass': { type: 'display' },
    'feature.payouts': { type: 'display' },
    'feature.chat': { type: 'display' },
    'feature.survey_boost': { type: 'display' },
    'feature.internal_surveys': { type: 'display' },
    'feature.3p_surveys': { type: 'display' },
    'provider.cpx': { type: 'display' },
    'provider.bitlabs': { type: 'disabled', unlockRequirement: 'BitLabs integration in Closed Alpha roadmap' },
    'provider.inbrain': { type: 'disabled', unlockRequirement: 'InBrain integration in Closed Alpha roadmap' },
    'provider.pollfish': { type: 'disabled', unlockRequirement: 'Pollfish integration in Closed Alpha roadmap' },
    'feature.leaderboard': { type: 'display' },
    'feature.activity_feed': { type: 'display' },
    'feature.drops': { type: 'display' },
    'feature.group_drops': { type: 'display' },
    'feature.public_profiles': { type: 'display' },
    'feature.community_surveys': { type: 'display' },
    'feature.referral': { type: 'display' },
    'feature.arena_tile_blitz': { type: 'display' },
    'feature.arena_grid_recall': { type: 'display' },
    'feature.arena_circuit_rush': { type: 'display' },
    'feature.arena_combo_duel': { type: 'display' },
    'feature.friends': { type: 'display' },
    'feature.friend_streaks': { type: 'display' },
    'feature.friend_vaults': { type: 'display' },
    'feature.nudges': { type: 'display' },
  },
  rates: {
    defaultBoostPct: 0,
    boostSchedule: {
      enabled: true,
      dayOfWeek: 1,
      pct: 10,
      label: 'MONDAY 10% BOOST',
      minLevel: 1,
    },
    referralPct: 15,
    payoutMinimums: {
      paypal: 500,
      bank: 1000,
      crypto: 2000,
    },
    thirdPartyXp: {
      successXp: 25,
      screenoutXp: 5,
    },
  },
  social: {
    cadences: {
      timezone: 'Europe/London',
      dailyResetHour: 0,
      dailyResetMinute: 0,
      weeklyResetDayOfWeek: 1, // Monday
      weeklyResetHour: 0,
      weeklyResetMinute: 0,
      monthlyResetDayOfMonth: 1,
      monthlyResetHour: 0,
      monthlyResetMinute: 0,
      friendStreakSettlementDayOfWeek: 0, // Configurable; default Sunday 20:00
      friendStreakSettlementHour: 20,
      friendStreakSettlementMinute: 0,
      friendVaultSettlementDayOfWeek: 0, // Configurable; default Sunday 20:00
      friendVaultSettlementHour: 20,
      friendVaultSettlementMinute: 0,
    },
    ceilings: {
      maxTotalBoostPct: 100,
      maxReferralBonusPct: 50,
      maxWeeklyPairBonusP: 500,
      maxDailyUserSocialBonusP: 500,
      maxWeeklyUserSocialBonusP: 2000,
      minPoolFloorsP: {
        perks: 5000,
        booster: 5000,
        referrals: 5000,
        reserve: 10000,
      },
    },
    cleanSurveys: {
      excludeAdminAdjust: true,
      excludeCommunitySurveys: true,
      excludeScreenouts: true,
      excludeFailedQuality: true,
      subtractReversals: true,
      deductReversalsInCurrentWindow: true,
      allowNegativeWindowScore: true,
      hideNegativeFromPublicLeaderboard: true,
      includeReferralBonusInLeaderboard: false,
      includeLevelRewardsInLeaderboard: false,
      includePerkCreditsInLeaderboard: false,
      minCleanSurveySeconds: 0,
    },
    communitySurveys: {
      freeXp: 10,
      paidBoostedXp: 20,
      dailyXpCap: 100,
      weeklyXpCap: 400,
      dailyCompletionXpCap: 10,
      cooldownMinutes: 2,
      maxRewardedPerHostPerDay: 2,
      maxRewardedPerHostTotal: 5,
      allowSubmitWhenCapped: true,
      silentCapEnforcement: true,
      excludeFromLeaderboards: true,
      excludeFromGroupDrops: true,
      freeHostQuotaPerWeek: 2,
      paidHostMinSpendP: 50,
      blockExternalUrls: true,
      minHostLevel: 1,
      boostRevenuePool: 'perks',
      autoHideFlagThreshold: 3,
      maxQuestionsFree: 5,
      maxQuestionsBoosted: 10,
      maxResponsesFree: 50,
      maxResponsesBoosted: 500,
    },
    activityFeed: {
      enabled: true,
      minPayoutEventP: 500,
      minArenaWinStreak: 2,
      minCleanSurveyMilestone: 5,
      delaySeconds: 60,
      maxItems: 50,
      handleDisplayMode: 'masked',
      emptyStateMode: 'hide',
      includeSoloInArenaStreak: false,
      includePodiumWins: true,
      includeGroupDrops: true,
      includeFriendVaults: true,
    },
    eligibility: {
      disqualifyBlocked: true,
      disqualifyPendingReview: true,
      disqualifyWatchlist: false,
      disqualifyApprovedHold: false,
    },
    leaderboard: {
      defaultPeriod: 'weekly',
      fundingPool: 'perks',
      autoSettlePodiumPrizes: true,
      maxEntries: 50,
      allTimeEnabled: true,
      periods: {
        daily: {
          enabled: true,
          minNetSurveys: 2,
          minNetEarningsP: 50,
          prizes: [
            { rankFrom: 1, rankTo: 1, prizeP: 50, prizeXp: 40, badgeKey: 'daily_champ' },
            { rankFrom: 2, rankTo: 2, prizeP: 25, prizeXp: 25 },
            { rankFrom: 3, rankTo: 3, prizeP: 10, prizeXp: 15 },
          ],
        },
        weekly: {
          enabled: true,
          minNetSurveys: 5,
          minNetEarningsP: 150,
          prizes: [
            { rankFrom: 1, rankTo: 1, prizeP: 200, prizeXp: 150, badgeKey: 'weekly_champ' },
            { rankFrom: 2, rankTo: 2, prizeP: 100, prizeXp: 90, badgeKey: 'weekly_podium' },
            { rankFrom: 3, rankTo: 3, prizeP: 50, prizeXp: 50, badgeKey: 'weekly_podium' },
          ],
        },
        monthly: {
          enabled: true,
          minNetSurveys: 15,
          minNetEarningsP: 500,
          prizes: [
            { rankFrom: 1, rankTo: 1, prizeP: 500, prizeXp: 300, badgeKey: 'monthly_champ' },
            { rankFrom: 2, rankTo: 2, prizeP: 250, prizeXp: 180, badgeKey: 'monthly_podium' },
            { rankFrom: 3, rankTo: 3, prizeP: 125, prizeXp: 100, badgeKey: 'monthly_podium' },
          ],
        },
      },
    },
    drops: {
      enabled: true,
      fundingPool: 'perks',
      floorFallbackMode: 'pay_full_then_pause',
      fallbackXp: 15,
      maxDropsPerUserPerDay: 5,
      maxDropsPerUserPerWeek: 20,
      emitToActivityFeed: true,
      minFeedPayoutP: 50,
      entries: [
        {
          key: 'xp_small',
          label: '+25 XP',
          rewardType: 'bonus_xp',
          value: 25,
          weight: 32,
          rarity: 'common',
          enabled: true,
          announceInFeed: false,
        },
        {
          key: 'p_small',
          label: 'P25 Bonus',
          rewardType: 'bonus_p',
          value: 25,
          weight: 26,
          rarity: 'common',
          enabled: true,
          announceInFeed: false,
        },
        {
          key: 'boost_24h_10',
          label: '+10% Boost (24h)',
          rewardType: 'boost_24h',
          value: 10,
          durationHours: 24,
          weight: 16,
          rarity: 'uncommon',
          enabled: true,
          announceInFeed: true,
        },
        {
          key: 'streak_shield_1',
          label: 'Streak Shield',
          rewardType: 'streak_shield',
          value: 1,
          weight: 10,
          rarity: 'uncommon',
          enabled: true,
          announceInFeed: false,
        },
        {
          key: 'arena_ticket_50',
          label: 'P50 Arena Ticket',
          rewardType: 'arena_ticket',
          value: 50,
          weight: 8,
          rarity: 'rare',
          enabled: true,
          announceInFeed: true,
        },
        {
          key: 'fee_free_voucher',
          label: 'Fee-Free Payout Voucher',
          rewardType: 'fee_free_payout_voucher',
          value: 1,
          weight: 5,
          rarity: 'rare',
          enabled: true,
          announceInFeed: true,
        },
        {
          key: 'combo_p_xp',
          label: 'Combo: P50 + 40 XP',
          rewardType: 'bonus_p',
          value: 50,
          bonusRewards: [{ rewardType: 'bonus_xp', value: 40, label: '+40 XP' }],
          weight: 8,
          rarity: 'rare',
          enabled: true,
          announceInFeed: true,
        },
        {
          key: 'p_jackpot',
          label: 'P250 Jackpot',
          rewardType: 'bonus_p',
          value: 250,
          weight: 3,
          rarity: 'epic',
          enabled: true,
          announceInFeed: true,
        },
      ],
      tables: [
        {
          key: 'default',
          label: 'Mystery Chest',
          description: 'Balanced mix of bonus points, XP, boosts, vouchers, and combo bundles.',
          enabled: true,
          entries: [
            { key: 'xp_small', label: '+25 XP', rewardType: 'bonus_xp', value: 25, weight: 30, rarity: 'common', enabled: true, announceInFeed: false },
            { key: 'p_small', label: 'P25 Bonus', rewardType: 'bonus_p', value: 25, weight: 24, rarity: 'common', enabled: true, announceInFeed: false },
            { key: 'boost_24h_10', label: '+10% Boost (24h)', rewardType: 'boost_24h', value: 10, durationHours: 24, weight: 14, rarity: 'uncommon', enabled: true, announceInFeed: true },
            { key: 'streak_shield_1', label: 'Streak Shield', rewardType: 'streak_shield', value: 1, weight: 8, rarity: 'uncommon', enabled: true, announceInFeed: false },
            { key: 'arena_ticket_50', label: 'P50 Arena Ticket', rewardType: 'arena_ticket', value: 50, weight: 8, rarity: 'rare', enabled: true, announceInFeed: true },
            { key: 'fee_free_voucher', label: 'Fee-Free Payout Voucher', rewardType: 'fee_free_payout_voucher', value: 1, weight: 5, rarity: 'rare', enabled: true, announceInFeed: true },
            { key: 'combo_p_xp', label: 'Combo: P50 + 40 XP', rewardType: 'bonus_p', value: 50, bonusRewards: [{ rewardType: 'bonus_xp', value: 40, label: '+40 XP' }], weight: 8, rarity: 'rare', enabled: true, announceInFeed: true },
            { key: 'p_jackpot', label: 'P250 Jackpot', rewardType: 'bonus_p', value: 250, weight: 3, rarity: 'epic', enabled: true, announceInFeed: true },
          ],
        },
        {
          key: 'points_only',
          label: 'Points Crate',
          description: 'Guaranteed Bonus Points (P) every single time you unlock it.',
          enabled: true,
          entries: [
            { key: 'p_20', label: 'P20 Points', rewardType: 'bonus_p', value: 20, weight: 45, rarity: 'common', enabled: true, announceInFeed: false },
            { key: 'p_50', label: 'P50 Points', rewardType: 'bonus_p', value: 50, weight: 30, rarity: 'uncommon', enabled: true, announceInFeed: true },
            { key: 'p_100', label: 'P100 Stash', rewardType: 'bonus_p', value: 100, weight: 18, rarity: 'rare', enabled: true, announceInFeed: true },
            { key: 'p_300', label: 'P300 Vault', rewardType: 'bonus_p', value: 300, weight: 7, rarity: 'epic', enabled: true, announceInFeed: true },
          ],
        },
        {
          key: 'xp_only',
          label: 'XP Capsule',
          description: 'Pure XP boost to race up your Milestone Pass faster.',
          enabled: true,
          entries: [
            { key: 'xp_25', label: '+25 XP', rewardType: 'bonus_xp', value: 25, weight: 45, rarity: 'common', enabled: true, announceInFeed: false },
            { key: 'xp_60', label: '+60 XP', rewardType: 'bonus_xp', value: 60, weight: 30, rarity: 'uncommon', enabled: true, announceInFeed: false },
            { key: 'xp_125', label: '+125 XP', rewardType: 'bonus_xp', value: 125, weight: 18, rarity: 'rare', enabled: true, announceInFeed: true },
            { key: 'xp_250', label: '+250 XP Surge', rewardType: 'bonus_xp', value: 250, weight: 7, rarity: 'epic', enabled: true, announceInFeed: true },
          ],
        },
      ],
    },
    groupDrops: {
      enabled: true,
      targetCleanSurveys: 100,
      boostPct: 15,
      boostDurationHours: 48,
      eligibleMode: 'contributors_only',
      minUserContributions: 1,
      bonusChestTableKey: null,
      bonusChestCount: 0,
      cooldownHoursAfterBoost: 0,
    },
    friends: {
      enabled: true,
      maxActiveFriends: 50,
      maxPendingOutgoing: 20,
      inviteLinkEnabled: true,
      inviteLinkDefaultMaxUses: 10,
      inviteLinkExpiresHours: 168,
      declineCooldownHours: 24,
      maxRequestsPerDay: 15,
    },
    friendStreaks: {
      enabled: true,
      requireReferralLink: true,
      minSurveysPerUserPerWeek: 2,
      bonusPerUserP: 50,
      bonusPerUserXp: 40,
      fundingPool: 'referrals',
      badgeKey: null,
      autoSettle: true,
      resetStreakOnSkip: true,
      streakMultiplierTiers: [
        { minWeek: 1, bonusMultiplierPct: 100 },
        { minWeek: 4, bonusMultiplierPct: 125 },
        { minWeek: 8, bonusMultiplierPct: 150 },
      ],
      replaceSignupBonus: false,
    },
    friendVaults: {
      enabled: true,
      minMembers: 2,
      maxMembers: 4,
      maxActiveVaultsPerOwner: 3,
      maxTotalVaultMemberships: 3,
      allowMultipleVaultsTogether: false,
      maxSharedVaultsPerPair: 1,
      minSurveysPerMemberPerWeek: 3,
      baseVaultBonusP: 100,
      baseVaultBonusXp: 75,
      perExtraMemberBonusP: 25,
      boostPctReward: 10,
      boostDurationHours: 24,
      dropTableKey: null,
      badgeKey: null,
      fundingPool: 'perks',
      requireAllMembersClean: true,
      autoSettle: true,
    },
    nudges: {
      enabled: true,
      maxVisiblePerSession: 2,
      snoozeHoursDefault: 24,
      showStreakNudge: true,
      showVaultNudge: true,
      nearUnlockSurveysRemaining: 2,
    },
  },
};

async function seedDefaults(): Promise<void> {
  const now = new Date().toISOString();

  await db
    .prepare(`
      INSERT INTO platforms (id, name, api_host, web_origins, currency_symbol, cpx_app_id, enabled_modules, is_active, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)
      ON CONFLICT (id) DO NOTHING
    `)
    .run(
      'ss',
      'SocialSurveys',
      'ss.api.socialsurvey.co.uk',
      JSON.stringify(['https://socialsurvey.co.uk', 'https://www.socialsurvey.co.uk']),
      'P',
      32138,
      JSON.stringify(['surveys', 'cpx', 'perks', 'payouts', 'leaderboard', 'chat', 'arena']),
      now
    );

  await db
    .prepare(`
      INSERT INTO platform_treasury (
        platform_id, master_balance_p, getting_low_threshold_p, low_threshold_p, warning_basis, updated_at
      )
      VALUES ('ss', 0, 25000, 5000, 'available_balance', ?)
      ON CONFLICT (platform_id) DO NOTHING
    `)
    .run(now);

  await db
    .prepare(`
      INSERT INTO global_configs (key, value, updated_by, updated_at)
      VALUES (?, ?, NULL, ?)
      ON CONFLICT (key) DO NOTHING
    `)
    .run('features', JSON.stringify(DEFAULT_GLOBAL_CONFIG.features), now);

  await db
    .prepare(`
      INSERT INTO global_configs (key, value, updated_by, updated_at)
      VALUES (?, ?, NULL, ?)
      ON CONFLICT (key) DO NOTHING
    `)
    .run('rates', JSON.stringify(DEFAULT_GLOBAL_CONFIG.rates), now);

  await db
    .prepare(`
      INSERT INTO global_configs (key, value, updated_by, updated_at)
      VALUES (?, ?, NULL, ?)
      ON CONFLICT (key) DO NOTHING
    `)
    .run('social', JSON.stringify(DEFAULT_GLOBAL_CONFIG.social), now);

  const REMOVED_LEGACY_FEATURE_KEYS = [
    'feature.arena_bolt',
    'feature.arena_grid',
    'feature.arena_trophy',
    'feature.daily_question',
    'feature.milestones',
  ];

  const migrateFeatureMap = (rawJson: string): { changed: boolean; nextJson: string } => {
    try {
      const parsed = JSON.parse(rawJson) as Record<string, unknown>;
      let changed = false;
      if ('feature.season_pass' in parsed) {
        if (!('feature.milestone_pass' in parsed)) {
          parsed['feature.milestone_pass'] = parsed['feature.season_pass'];
        }
        delete parsed['feature.season_pass'];
        changed = true;
      }
      for (const legacyKey of REMOVED_LEGACY_FEATURE_KEYS) {
        if (legacyKey in parsed) {
          delete parsed[legacyKey];
          changed = true;
        }
      }
      return { changed, nextJson: JSON.stringify(parsed) };
    } catch {
      return { changed: false, nextJson: rawJson };
    }
  };

  const existingGlobalFeaturesRow = (await db
    .prepare(`SELECT value FROM global_configs WHERE key = 'features'`)
    .get()) as { value: string } | undefined;

  if (existingGlobalFeaturesRow) {
    try {
      const parsed = JSON.parse(existingGlobalFeaturesRow.value) as Record<string, unknown>;
      let updated = false;
      if ('feature.season_pass' in parsed) {
        if (!('feature.milestone_pass' in parsed)) {
          parsed['feature.milestone_pass'] = parsed['feature.season_pass'];
        }
        delete parsed['feature.season_pass'];
        updated = true;
      }
      for (const [k, v] of Object.entries(DEFAULT_GLOBAL_CONFIG.features)) {
        if (!(k in parsed)) {
          parsed[k] = v;
          updated = true;
        }
      }
      for (const legacyKey of REMOVED_LEGACY_FEATURE_KEYS) {
        if (legacyKey in parsed) {
          delete parsed[legacyKey];
          updated = true;
        }
      }
      if (updated) {
        await db.prepare(`UPDATE global_configs SET value = ? WHERE key = 'features'`).run(JSON.stringify(parsed));
      }
    } catch {
      // Ignore malformed JSON
    }
  }

  const platformFeatureRows = (await db
    .prepare(`SELECT platform_id, value FROM platform_configs WHERE key = 'features'`)
    .all()) as Array<{ platform_id: string; value: string }>;

  for (const row of platformFeatureRows) {
    const res = migrateFeatureMap(row.value);
    if (res.changed) {
      await db
        .prepare(`UPDATE platform_configs SET value = ? WHERE platform_id = ? AND key = 'features'`)
        .run(res.nextJson, row.platform_id);
    }
  }

  const userOverrideRows = (await db
    .prepare(`SELECT platform_id, user_id, overrides FROM user_overrides`)
    .all()) as Array<{ platform_id: string; user_id: string; overrides: string }>;

  for (const row of userOverrideRows) {
    try {
      const parsed = JSON.parse(row.overrides) as {
        features?: Record<string, unknown>;
        displaySettings?: Record<string, unknown>;
      };
      let changed = false;
      for (const bucket of [parsed?.features, parsed?.displaySettings]) {
        if (!bucket) continue;
        if ('feature.season_pass' in bucket) {
          if (!('feature.milestone_pass' in bucket)) {
            bucket['feature.milestone_pass'] = bucket['feature.season_pass'];
          }
          delete bucket['feature.season_pass'];
          changed = true;
        }
        for (const legacyKey of REMOVED_LEGACY_FEATURE_KEYS) {
          if (legacyKey in bucket) {
            delete bucket[legacyKey];
            changed = true;
          }
        }
      }
      if (changed) {
        await db
          .prepare(`UPDATE user_overrides SET overrides = ? WHERE platform_id = ? AND user_id = ?`)
          .run(JSON.stringify(parsed), row.platform_id, row.user_id);
      }
    } catch {
      // Ignore malformed JSON
    }
  }

  const levelDefRows = (await db
    .prepare(`SELECT id, feature_unlocks FROM platform_level_definitions`)
    .all()) as Array<{ id: string; feature_unlocks: string }>;

  for (const row of levelDefRows) {
    try {
      const gates = JSON.parse(row.feature_unlocks) as Array<{ featureKey?: string }>;
      if (Array.isArray(gates)) {
        const hasLegacy = gates.some(
          (g) => g.featureKey === 'feature.season_pass' || (g.featureKey && REMOVED_LEGACY_FEATURE_KEYS.includes(g.featureKey))
        );
        if (hasLegacy) {
          const migrated = gates
            .filter((g) => !g.featureKey || !REMOVED_LEGACY_FEATURE_KEYS.includes(g.featureKey))
            .map((g) => (g.featureKey === 'feature.season_pass' ? { ...g, featureKey: 'feature.milestone_pass' } : g));
          await db
            .prepare(`UPDATE platform_level_definitions SET feature_unlocks = ? WHERE id = ?`)
            .run(JSON.stringify(migrated), row.id);
        }
      }
    } catch {
      // Ignore malformed JSON
    }
  }

  const ssFeaturesRow = (await db
    .prepare(`SELECT value, updated_by FROM platform_configs WHERE platform_id = 'ss' AND key = 'features'`)
    .get()) as { value: string; updated_by: string | null } | undefined;
  if (ssFeaturesRow && !ssFeaturesRow.updated_by && ssFeaturesRow.value === JSON.stringify(DEFAULT_GLOBAL_CONFIG.features)) {
    await db.prepare(`DELETE FROM platform_configs WHERE platform_id = 'ss' AND key = 'features'`).run();
  }

  const ssRatesRow = (await db
    .prepare(`SELECT value, updated_by FROM platform_configs WHERE platform_id = 'ss' AND key = 'rates'`)
    .get()) as { value: string; updated_by: string | null } | undefined;
  if (ssRatesRow && !ssRatesRow.updated_by && ssRatesRow.value === JSON.stringify(DEFAULT_GLOBAL_CONFIG.rates)) {
    await db.prepare(`DELETE FROM platform_configs WHERE platform_id = 'ss' AND key = 'rates'`).run();
  }

  await db
    .prepare(`
      INSERT INTO platform_level_configs (
        platform_id, is_enabled, curve_base_xp, curve_growth_factor, updated_by, updated_at
      )
      VALUES ('ss', 1, 250, 1.35, NULL, ?)
      ON CONFLICT (platform_id) DO NOTHING
    `)
    .run(now);

  const ssLevelCount = (await db
    .prepare(`SELECT COUNT(*) AS count FROM platform_level_definitions WHERE platform_id = 'ss'`)
    .get()) as { count: number };

  if (Number(ssLevelCount.count) === 0) {
    const seedLevels = [
      { levelNumber: 1, title: 'Initiate', featureUnlocks: [], rewards: [], rateBonuses: {} },
      {
        levelNumber: 2,
        title: 'Explorer',
        featureUnlocks: [],
        rewards: [{ id: 'ss_l2_bonus', type: 'currency', amount: 100, title: 'Explorer Welcome Bonus', grantMode: 'auto_grant' }],
        rateBonuses: {},
      },
      {
        levelNumber: 3,
        title: 'Challenger',
        featureUnlocks: [],
        rewards: [{ id: 'ss_l3_pass', type: 'currency', amount: 150, title: 'Challenger Cache', grantMode: 'manual_claim' }],
        rateBonuses: { boostPctBonus: 2 },
      },
      {
        levelNumber: 4,
        title: 'Pathfinder',
        featureUnlocks: [],
        rewards: [{ id: 'ss_l4_xp', type: 'xp', amount: 150, title: 'Momentum XP Burst', grantMode: 'manual_claim' }],
        rateBonuses: { referralPctBonus: 1 },
      },
      {
        levelNumber: 5,
        title: 'Insider',
        featureUnlocks: [],
        rewards: [{ id: 'ss_l5_bonus', type: 'currency', amount: 300, title: 'Insider Tier Drop', grantMode: 'manual_claim' }],
        rateBonuses: { boostPctBonus: 3 },
      },
      {
        levelNumber: 6,
        title: 'Specialist',
        featureUnlocks: [],
        rewards: [{ id: 'ss_l6_auto', type: 'currency', amount: 250, title: 'Specialist Stipend', grantMode: 'auto_grant' }],
        rateBonuses: { payoutMinDiscountPct: 5 },
      },
      {
        levelNumber: 7,
        title: 'Strategist',
        featureUnlocks: [],
        rewards: [{ id: 'ss_l7_cache', type: 'currency', amount: 500, title: 'Strategist Vault', grantMode: 'manual_claim' }],
        rateBonuses: { referralPctBonus: 2 },
      },
      {
        levelNumber: 8,
        title: 'Vanguard',
        featureUnlocks: [],
        rewards: [{ id: 'ss_l8_drop', type: 'currency', amount: 650, title: 'Vanguard Milestone', grantMode: 'manual_claim' }],
        rateBonuses: { boostPctBonus: 5 },
      },
      {
        levelNumber: 9,
        title: 'Mastermind',
        featureUnlocks: [],
        rewards: [{ id: 'ss_l9_auto', type: 'currency', amount: 750, title: 'Mastermind Surge', grantMode: 'auto_grant' }],
        rateBonuses: { payoutMinDiscountPct: 5 },
      },
      {
        levelNumber: 10,
        title: 'Elite Champion',
        featureUnlocks: [],
        rewards: [{ id: 'ss_l10_grand', type: 'currency', amount: 1500, title: 'Apex Milestone Grand Prize', grantMode: 'manual_claim' }],
        rateBonuses: { boostPctBonus: 5, referralPctBonus: 2, payoutMinDiscountPct: 10 },
      },
    ];

    for (const lvl of seedLevels) {
      await db
        .prepare(`
          INSERT INTO platform_level_definitions (
            id, platform_id, level_number, title, xp_required_override,
            feature_unlocks, rewards, rate_bonuses, updated_by, updated_at
          )
          VALUES (?, 'ss', ?, ?, NULL, ?, ?, ?, NULL, ?)
          ON CONFLICT (platform_id, level_number) DO NOTHING
        `)
        .run(
          crypto.randomUUID(),
          lvl.levelNumber,
          lvl.title,
          JSON.stringify(lvl.featureUnlocks),
          JSON.stringify(lvl.rewards),
          JSON.stringify(lvl.rateBonuses),
          now
        );
    }
  }

  const chatCount = (await db
    .prepare(`SELECT COUNT(*) AS count FROM chat_messages WHERE platform_id = 'ss'`)
    .get()) as { count: number };
  if (Number(chatCount.count) === 0) {
    await db
      .prepare(`
        INSERT INTO chat_messages (id, platform_id, room, user_id, sender_name, body, is_deleted, created_at)
        VALUES (?, 'ss', 'global', NULL, 'System', 'Connected to SocialSurveys Live API.', 0, ?)
      `)
      .run(crypto.randomUUID(), now);
  }

  // One-time seed of starter moderation blocklist (never re-seeds after admin edits/deletions)
  const modSeeded = await db
    .prepare(`SELECT value FROM moderation_meta WHERE key = 'blocked_words_seeded_v1'`)
    .get();
  if (!modSeeded) {
    const insertWord = db.prepare(`
      INSERT INTO moderation_blocked_words (id, term, category, match_mode, is_active, created_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, 1, NULL, ?, ?)
      ON CONFLICT (term) DO NOTHING
    `);
    for (const entry of DEFAULT_BLOCKED_WORDS) {
      await insertWord.run(crypto.randomUUID(), entry.term, entry.category, entry.matchMode, now, now);
    }
    await db
      .prepare(`
        INSERT INTO moderation_meta (key, value, updated_at)
        VALUES ('blocked_words_seeded_v1', '1', ?)
        ON CONFLICT (key) DO NOTHING
      `)
      .run(now);
  }
}

export async function initDatabase(): Promise<void> {
  if (initialized) return;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    const engine = getDatabaseEngine();
    if (engine === 'postgres') {
      createPostgresPool();
    } else {
      getSqliteDb();
    }

    await db.exec(CORE_SCHEMA_SQL);

    await ensureColumn('platforms', 'access_mode', `access_mode TEXT NOT NULL DEFAULT 'browser_origin_fallback'`);
    await ensureColumn('platforms', 'require_turnstile', `require_turnstile INTEGER NOT NULL DEFAULT 0`);
    await ensureColumn('platforms', 'rate_limit_rpm', `rate_limit_rpm INTEGER NOT NULL DEFAULT 120`);
    await ensureColumn('platform_users', 'profile_completeness_pct', `profile_completeness_pct INTEGER NOT NULL DEFAULT 0`);
    await ensureColumn('surveys', 'targeting_rules', `targeting_rules TEXT NOT NULL DEFAULT '{}'`);
    await ensureColumn('internal_surveys', 'quality_threshold', `quality_threshold INTEGER NOT NULL DEFAULT 10`);
    await ensureColumn('internal_surveys', 'screenout_reward_p', `screenout_reward_p INTEGER NOT NULL DEFAULT 0`);
    await ensureColumn('internal_surveys', 'screenout_reward_xp', `screenout_reward_xp INTEGER NOT NULL DEFAULT 0`);
    await ensureColumn('internal_surveys', 'screenout_min_pct', `screenout_min_pct INTEGER NOT NULL DEFAULT 0`);
    await ensureColumn('internal_survey_questions', 'quality_weight', `quality_weight INTEGER NOT NULL DEFAULT 5`);
    await ensureColumn('internal_survey_completions', 'quality_score', `quality_score INTEGER NOT NULL DEFAULT 0`);
    await ensureColumn('platform_treasury', 'reserve_pool_p', `reserve_pool_p BIGINT NOT NULL DEFAULT 0`);
    await ensureColumn('platform_treasury', 'users_pool_p', `users_pool_p BIGINT NOT NULL DEFAULT 0`);
    await ensureColumn('platform_treasury', 'cashout_pool_p', `cashout_pool_p BIGINT NOT NULL DEFAULT 0`);
    await ensureColumn('platform_treasury', 'third_party_pool_p', `third_party_pool_p BIGINT NOT NULL DEFAULT 0`);
    await ensureColumn('platform_treasury', 'surveys_pool_p', `surveys_pool_p BIGINT NOT NULL DEFAULT 0`);
    await ensureColumn('platform_treasury', 'booster_pool_p', `booster_pool_p BIGINT NOT NULL DEFAULT 0`);
    await ensureColumn('platform_treasury', 'perks_pool_p', `perks_pool_p BIGINT NOT NULL DEFAULT 0`);
    await ensureColumn('platform_treasury', 'arena_pool_p', `arena_pool_p BIGINT NOT NULL DEFAULT 0`);
    await ensureColumn('platform_treasury', 'arena_held_pool_p', `arena_held_pool_p BIGINT NOT NULL DEFAULT 0`);
    await ensureColumn('platform_treasury', 'referrals_pool_p', `referrals_pool_p BIGINT NOT NULL DEFAULT 0`);
    await ensureColumn('platform_treasury', 'pools_initialized', `pools_initialized INTEGER NOT NULL DEFAULT 0`);
    await ensureColumn('platform_treasury', 'total_3p_settled_p', `total_3p_settled_p BIGINT NOT NULL DEFAULT 0`);
    await ensureColumn('platform_treasury', 'total_booster_spent_p', `total_booster_spent_p BIGINT NOT NULL DEFAULT 0`);
    await ensureColumn('platform_treasury', 'total_arena_spent_p', `total_arena_spent_p BIGINT NOT NULL DEFAULT 0`);
    await ensureColumn('platform_treasury', 'pool_thresholds_json', `pool_thresholds_json TEXT NOT NULL DEFAULT '{}'`);
    await ensureColumn('platform_treasury', 'p_per_gbp', `p_per_gbp DOUBLE PRECISION NOT NULL DEFAULT 100`);
    await ensureColumn('platform_treasury', 'p_per_eur', `p_per_eur DOUBLE PRECISION NOT NULL DEFAULT 100`);
    await ensureColumn('platform_treasury', 'p_per_usd', `p_per_usd DOUBLE PRECISION NOT NULL DEFAULT 100`);
    await ensureColumn('platform_financial_ledger', 'pool_deltas_json', `pool_deltas_json TEXT NOT NULL DEFAULT '{}'`);
    await ensureColumn('arena_games', 'engine_version', `engine_version TEXT NOT NULL DEFAULT '1.0.0'`);
    await ensureColumn('arena_modes', 'is_archived', `is_archived INTEGER NOT NULL DEFAULT 0`);
    await ensureColumn('arena_entry_tiers', 'is_archived', `is_archived INTEGER NOT NULL DEFAULT 0`);
    await ensureColumn('arena_entries', 'engine_version', `engine_version TEXT NOT NULL DEFAULT '1.0.0'`);
    await ensureColumn('arena_entries', 'checkpoint_moves_json', `checkpoint_moves_json TEXT NOT NULL DEFAULT '[]'`);
    await ensureColumn('arena_entries', 'checkpoint_updated_at', `checkpoint_updated_at TEXT`);
    await ensureColumn('arena_entries', 'xp_awarded', `xp_awarded INTEGER NOT NULL DEFAULT 0`);
    await ensureColumn('arena_replays', 'engine_version', `engine_version TEXT NOT NULL DEFAULT '1.0.0'`);
    await ensureColumn('arena_replays', 'replay_summary_json', `replay_summary_json TEXT NOT NULL DEFAULT '{}'`);
    await ensureColumn('platforms', 'onboarding_enabled', `onboarding_enabled INTEGER NOT NULL DEFAULT 0`);
    await ensureColumn('platforms', 'onboarding_survey_id', `onboarding_survey_id TEXT`);
    await ensureColumn('platforms', 'onboarding_funding_source', `onboarding_funding_source TEXT NOT NULL DEFAULT 'perks_pool'`);
    await ensureColumn('platforms', 'allow_registration', `allow_registration INTEGER NOT NULL DEFAULT 1`);
    await ensureColumn('platforms', 'allow_login', `allow_login INTEGER NOT NULL DEFAULT 1`);
    await ensureColumn('platforms', 'sessions_revoked_at', `sessions_revoked_at TEXT`);
    await ensureColumn('platforms', 'maintenance_enabled', `maintenance_enabled INTEGER NOT NULL DEFAULT 0`);
    await ensureColumn('platforms', 'maintenance_message', `maintenance_message TEXT`);
    await ensureColumn('platforms', 'maintenance_grace_minutes', `maintenance_grace_minutes INTEGER NOT NULL DEFAULT 5`);
    await ensureColumn('platforms', 'maintenance_grace_ends_at', `maintenance_grace_ends_at TEXT`);
    await ensureColumn('platforms', 'maintenance_active_at', `maintenance_active_at TEXT`);
    await ensureColumn('platforms', 'maintenance_bypass_user_ids', `maintenance_bypass_user_ids TEXT NOT NULL DEFAULT '[]'`);
    await ensureColumn('internal_surveys', 'is_onboarding', `is_onboarding INTEGER NOT NULL DEFAULT 0`);
    await ensureColumn('internal_surveys', 'onboarding_profile_mapping_json', `onboarding_profile_mapping_json TEXT NOT NULL DEFAULT '{}'`);
    await ensureColumn('internal_surveys', 'is_community', `is_community INTEGER NOT NULL DEFAULT 0`);
    await ensureColumn('internal_surveys', 'is_boosted', `is_boosted INTEGER NOT NULL DEFAULT 0`);
    await ensureColumn('internal_surveys', 'host_spend_p', `host_spend_p INTEGER NOT NULL DEFAULT 0`);
    await ensureColumn('internal_surveys', 'moderation_status', `moderation_status TEXT NOT NULL DEFAULT 'active'`);
    await ensureColumn('internal_surveys', 'moderation_note', `moderation_note TEXT`);
    await ensureColumn('internal_surveys', 'moderated_by', `moderated_by TEXT`);
    await ensureColumn('internal_surveys', 'moderated_at', `moderated_at TEXT`);
    await ensureColumn('internal_surveys', 'flag_count', `flag_count INTEGER NOT NULL DEFAULT 0`);
    await ensureColumn('internal_surveys', 'host_notified_at', `host_notified_at TEXT`);
    await ensureColumn('platform_users', 'onboarding_completed', `onboarding_completed INTEGER NOT NULL DEFAULT 1`);
    await ensureColumn('platform_users', 'activity_feed_opt_out', `activity_feed_opt_out INTEGER NOT NULL DEFAULT 0`);
    await ensureColumn('perk_definitions', 'drop_table_key', `drop_table_key TEXT`);
    await ensureColumn('perk_definitions', 'drop_count', `drop_count INTEGER NOT NULL DEFAULT 0`);
    await ensureColumn('leaderboard_podium_awards', 'drop_table_key', `drop_table_key TEXT`);
    await ensureColumn('leaderboard_podium_awards', 'awarded_drop_count', `awarded_drop_count INTEGER NOT NULL DEFAULT 0`);
    await ensureColumn('platform_users', 'bio', `bio TEXT`);
    await ensureColumn('platform_users', 'public_profile_enabled', `public_profile_enabled INTEGER NOT NULL DEFAULT 1`);
    await ensureColumn('platform_users', 'featured_badge_key', `featured_badge_key TEXT`);
    await ensureColumn('user_badges', 'is_suppressed', `is_suppressed INTEGER NOT NULL DEFAULT 0`);
    await ensureColumn('user_badges', 'suppressed_reason', `suppressed_reason TEXT`);
    await ensureColumn('perk_definitions', 'badge_key', `badge_key TEXT`);
    await ensureColumn('badge_definitions', 'rules_json', `rules_json TEXT NOT NULL DEFAULT '{}'`);

    await db.exec(CORE_INDEX_SQL);
    try {
      await db.exec(
        `CREATE UNIQUE INDEX IF NOT EXISTS idx_platform_users_platform_username_lower ON platform_users (platform_id, LOWER(username));`
      );
    } catch (err) {
      console.warn(
        '[db] Could not create case-insensitive unique username index (duplicate usernames may already exist):',
        err instanceof Error ? err.message : err
      );
    }
    await seedDefaults();
    initialized = true;
  })();

  try {
    await initPromise;
  } catch (err) {
    initPromise = null;
    throw err;
  }
}

export async function closeDatabase(): Promise<void> {
  if (pgPool) {
    await pgPool.end();
    pgPool = null;
  }
  if (sqliteDb) {
    sqliteDb.close();
    sqliteDb = null;
  }
  initialized = false;
  initPromise = null;
}

export async function writeAuditLog(params: {
  actorType: 'staff' | 'system' | 'user';
  actorId: string;
  platformId?: string | null;
  action: string;
  targetType: string;
  targetId: string;
  diff?: Record<string, unknown>;
}): Promise<void> {
  await db
    .prepare(`
      INSERT INTO audit_logs (id, actor_type, actor_id, platform_id, action, target_type, target_id, diff, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .run(
      crypto.randomUUID(),
      params.actorType,
      params.actorId,
      params.platformId ?? null,
      params.action,
      params.targetType,
      params.targetId,
      JSON.stringify(params.diff ?? {}),
      new Date().toISOString()
    );
}
