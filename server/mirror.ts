import { db, initDatabase } from './db.ts';
import { getAppEnv, getDatabaseEngine, getMirrorConfig, isDevSeedsEnabled, isMirrorExportAllowed } from './env.ts';
import { applyDevSeedPrefillsOnStartup } from './ledger.ts';

// Strictly ordered parent-to-child table allowlist excluding secrets and ephemeral session/nonce tables
// Excluded: platform_api_keys, platform_external_keys, request_nonces, user_sessions
export const MIRROR_TABLE_ORDER = [
  'platforms',
  'staff_users',
  'global_configs',
  'platform_configs',
  'platform_users',
  'user_overrides',
  'ledger_transactions',
  'payout_requests',
  'postback_events',
  'surveys',
  'perk_definitions',
  'user_perk_progress',
  'user_checkins',
  'platform_level_configs',
  'platform_level_definitions',
  'user_level_reward_claims',
  'chat_messages',
  'arena_matches',
  'user_security_events',
  'user_risk_profiles',
  'fraud_signals',
  'fraud_cases',
  'fraud_whitelist',
  'audit_logs',
  'internal_surveys',
  'internal_survey_questions',
  'internal_survey_completions',
  'community_survey_flags',
  'platform_treasury',
  'platform_financial_ledger',
  'arena_games',
  'arena_modes',
  'arena_entry_tiers',
  'arena_legal_docs',
  'arena_legal_acceptances',
  'arena_tournaments',
  'arena_entries',
  'arena_replays',
  'moderation_meta',
  'moderation_blocked_words',
  'alpha_feedback_submissions',
  'leaderboard_window_settlements',
  'leaderboard_podium_awards',
  'activity_feed_events',
  'drop_grants',
  'user_reward_inventory',
  'drop_audit_log',
  'group_drop_cycles',
  'group_drop_contributions',
  'badge_definitions',
  'user_badges',
  'profile_reports',
  'friend_invite_codes',
  'friendships',
  'friend_streak_settlements',
  'friend_vaults',
  'friend_vault_members',
  'friend_vault_settlements',
  'friend_vault_member_payouts',
  'user_nudge_preferences',
  'user_nudge_states',
] as const;

export type MirrorTableName = (typeof MIRROR_TABLE_ORDER)[number];
const MIRROR_TABLE_SET = new Set<string>(MIRROR_TABLE_ORDER);
const SAFE_SQL_IDENTIFIER = /^[a-z_][a-z0-9_]*$/i;

export interface MirrorSnapshot {
  version: 1;
  exportedAt: string;
  sourceEnv: 'local' | 'test';
  tables: Record<string, Array<Record<string, unknown>>>;
}

export interface MirrorSyncStatus {
  state: 'not_applicable' | 'synced_from_test' | 'fallback_local_seed' | 'skipped';
  sourceHost: string | null;
  lastAttemptAt: string | null;
  tablesSynced: number;
  rowsSynced: number;
  note: string;
}

let currentMirrorStatus: MirrorSyncStatus = {
  state: 'not_applicable',
  sourceHost: null,
  lastAttemptAt: null,
  tablesSynced: 0,
  rowsSynced: 0,
  note: 'Startup mirror check has not run yet.',
};

export function getMirrorSyncStatus(): MirrorSyncStatus {
  return { ...currentMirrorStatus };
}

async function getTableColumns(tableName: string): Promise<string[]> {
  if (!MIRROR_TABLE_SET.has(tableName) || !SAFE_SQL_IDENTIFIER.test(tableName)) {
    throw new Error(`Disallowed mirror table: ${tableName}`);
  }
  if (getDatabaseEngine() === 'postgres') {
    const cols = (await db
      .prepare(`
        SELECT column_name AS name
        FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = ?
        ORDER BY ordinal_position ASC
      `)
      .all(tableName)) as Array<{ name: string }>;
    return cols.map((c) => c.name).filter((col) => SAFE_SQL_IDENTIFIER.test(col));
  }
  const cols = (await db.prepare(`PRAGMA table_info(${tableName})`).all()) as Array<{ name: string }>;
  return cols.map((c) => c.name).filter((col) => SAFE_SQL_IDENTIFIER.test(col));
}

export async function exportTestMirrorSnapshot(): Promise<MirrorSnapshot> {
  if (!isMirrorExportAllowed()) {
    throw new Error('MIRROR_DISABLED_IN_LIVE');
  }
  const appEnv = getAppEnv();
  const sourceEnv: 'local' | 'test' = appEnv === 'test' ? 'test' : 'local';
  const tables: Record<string, Array<Record<string, unknown>>> = {};

  for (const tableName of MIRROR_TABLE_ORDER) {
    const cols = await getTableColumns(tableName);
    if (cols.length === 0) {
      tables[tableName] = [];
      continue;
    }
    const selectList = cols.join(', ');
    const rows = (await db.prepare(`SELECT ${selectList} FROM ${tableName}`).all()) as Array<Record<string, unknown>>;
    tables[tableName] = rows;
  }

  return {
    version: 1,
    exportedAt: new Date().toISOString(),
    sourceEnv,
    tables,
  };
}

export async function applyMirrorSnapshotToSqlite(snapshot: MirrorSnapshot): Promise<{ tablesSynced: number; rowsSynced: number }> {
  if (!snapshot || snapshot.version !== 1 || !snapshot.tables || typeof snapshot.tables !== 'object') {
    throw new Error('INVALID_MIRROR_SNAPSHOT');
  }

  let tablesSynced = 0;
  let rowsSynced = 0;
  const engine = getDatabaseEngine();

  if (engine === 'sqlite') {
    await db.exec('PRAGMA foreign_keys = OFF;');
  }

  try {
    await db.transaction(async () => {
      await db.prepare('DELETE FROM request_nonces').run();
      await db.prepare('DELETE FROM user_sessions').run();

      // Clear mirrored tables in reverse child-to-parent order
      for (let i = MIRROR_TABLE_ORDER.length - 1; i >= 0; i -= 1) {
        const tableName = MIRROR_TABLE_ORDER[i];
        if (!SAFE_SQL_IDENTIFIER.test(tableName)) continue;
        await db.prepare(`DELETE FROM ${tableName}`).run();
      }

      // Hydrate tables in parent-to-child order using parameterized prepared statements
      for (const tableName of MIRROR_TABLE_ORDER) {
        const incomingRows = snapshot.tables[tableName];
        if (!Array.isArray(incomingRows) || incomingRows.length === 0) {
          tablesSynced += 1;
          continue;
        }

        const localCols = await getTableColumns(tableName);
        if (localCols.length === 0) continue;

        const sampleRow = incomingRows[0];
        if (!sampleRow || typeof sampleRow !== 'object') continue;

        const insertCols = localCols.filter((col) => Object.prototype.hasOwnProperty.call(sampleRow, col));
        if (insertCols.length === 0) continue;

        const placeholders = insertCols.map(() => '?').join(', ');
        const stmt = db.prepare(`INSERT INTO ${tableName} (${insertCols.join(', ')}) VALUES (${placeholders})`);

        for (const row of incomingRows) {
          if (!row || typeof row !== 'object') continue;
          const values = insertCols.map((col) => {
            const v = (row as Record<string, unknown>)[col];
            if (v === undefined) return null;
            if (v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'bigint') {
              return v;
            }
            if (typeof v === 'boolean') return v ? 1 : 0;
            return JSON.stringify(v);
          });
          await stmt.run(...(values as Array<string | number | null | bigint>));
          rowsSynced += 1;
        }

        tablesSynced += 1;
      }

      // Prune any local gateway keys whose platform no longer exists in mirrored snapshot
      await db.prepare('DELETE FROM platform_api_keys WHERE platform_id NOT IN (SELECT id FROM platforms)').run();
    });
  } finally {
    if (engine === 'sqlite') {
      await db.exec('PRAGMA foreign_keys = ON;');
    }
  }

  return { tablesSynced, rowsSynced };
}

async function runFallbackDevSeedsIfAllowed(
  note: string,
  sourceHost: string | null,
  attemptAt: string | null
): Promise<MirrorSyncStatus> {
  const devSeedsAllowed = isDevSeedsEnabled();
  if (devSeedsAllowed) {
    await applyDevSeedPrefillsOnStartup();
    currentMirrorStatus = {
      state: 'fallback_local_seed',
      sourceHost,
      lastAttemptAt: attemptAt,
      tablesSynced: 0,
      rowsSynced: 0,
      note,
    };
  } else {
    currentMirrorStatus = {
      state: 'skipped',
      sourceHost,
      lastAttemptAt: attemptAt,
      tablesSynced: 0,
      rowsSynced: 0,
      note: `${note} Dev seeds are disabled.`,
    };
  }
  return getMirrorSyncStatus();
}

export async function initializeStartupDatabaseState(): Promise<MirrorSyncStatus> {
  await initDatabase();
  const appEnv = getAppEnv();
  const mirrorCfg = getMirrorConfig();
  const nowIso = new Date().toISOString();

  if (appEnv !== 'local') {
    if (isDevSeedsEnabled()) {
      await applyDevSeedPrefillsOnStartup();
    }
    currentMirrorStatus = {
      state: 'not_applicable',
      sourceHost: null,
      lastAttemptAt: null,
      tablesSynced: 0,
      rowsSynced: 0,
      note:
        appEnv === 'live'
          ? 'Live profile active: dev starter grants, treasury prefills, and mirror sync are disabled.'
          : 'Test profile active: serving authoritative Test environment database.',
    };
    return getMirrorSyncStatus();
  }

  if (!mirrorCfg.configured) {
    return runFallbackDevSeedsIfAllowed(
      `TEST_DB_MIRROR_URL not configured; using local ${getDatabaseEngine() === 'postgres' ? 'PostgreSQL' : 'SQLite'} dev seeds.`,
      null,
      null
    );
  }

  if (!mirrorCfg.url || !mirrorCfg.secretValid) {
    console.warn('[mirror-sync] Invalid TEST_DB_MIRROR_URL or MIRROR_SYNC_SECRET (<16 chars); falling back to local dev seeds.');
    return runFallbackDevSeedsIfAllowed(
      'Invalid mirror URL or missing/short MIRROR_SYNC_SECRET; fell back to local dev seeds.',
      mirrorCfg.targetHost,
      nowIso
    );
  }

  const endpoint = `${mirrorCfg.url}/v1/system/mirror-export`;
  try {
    const response = await fetch(endpoint, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'X-Mirror-Secret': process.env.MIRROR_SYNC_SECRET!.trim(),
      },
      signal: AbortSignal.timeout(4000),
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    const payload = (await response.json()) as { ok?: boolean; data?: MirrorSnapshot } | MirrorSnapshot;
    const snapshot =
      payload && typeof payload === 'object' && 'ok' in payload && payload.ok === true && payload.data
        ? payload.data
        : (payload as MirrorSnapshot);

    const { tablesSynced, rowsSynced } = await applyMirrorSnapshotToSqlite(snapshot);
    currentMirrorStatus = {
      state: 'synced_from_test',
      sourceHost: mirrorCfg.targetHost,
      lastAttemptAt: nowIso,
      tablesSynced,
      rowsSynced,
      note: `Mirrored ${rowsSynced} rows across ${tablesSynced} tables from ${mirrorCfg.targetHost}.`,
    };
    console.log(`[mirror-sync] ${currentMirrorStatus.note}`);
    return getMirrorSyncStatus();
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'Unknown error';
    console.warn(`[mirror-sync] Failed to pull Test DB mirror from ${mirrorCfg.targetHost} (${reason}); falling back to local dev seeds.`);
    return runFallbackDevSeedsIfAllowed(
      `Test DB mirror unreachable (${reason}); fell back to local dev seeds.`,
      mirrorCfg.targetHost,
      nowIso
    );
  }
}
