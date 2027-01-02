import crypto from 'node:crypto';
import { db } from './db.ts';
import { listFriendStreaksForUser } from './friendStreaks.ts';
import { listFriendVaultsForUser } from './friendVaults.ts';
import { getEffectiveSocialConfig } from './socialGuardrails.ts';

export interface InAppNudgeDto {
  nudgeKey: string;
  kind: 'friend_vault' | 'friend_streak';
  title: string;
  message: string;
  actionLabel: string;
  targetTab: 'friends';
  remainingSurveys: number;
  windowStartIso: string;
  windowEndIso: string;
  priority: number;
}

export async function getUserNudgePreference(platformId: string, userId: string): Promise<boolean> {
  const row = (await db
    .prepare(`SELECT nudges_enabled FROM user_nudge_preferences WHERE platform_id = ? AND user_id = ? LIMIT 1`)
    .get(platformId, userId)) as { nudges_enabled: number } | undefined;
  return row ? Boolean(row.nudges_enabled) : true;
}

export async function setUserNudgePreference(
  platformId: string,
  userId: string,
  enabled: boolean
): Promise<{ nudgesEnabled: boolean }> {
  const nowIso = new Date().toISOString();
  await db
    .prepare(`
      INSERT INTO user_nudge_preferences (platform_id, user_id, nudges_enabled, updated_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT (platform_id, user_id) DO UPDATE SET
        nudges_enabled = excluded.nudges_enabled,
        updated_at = excluded.updated_at
    `)
    .run(platformId, userId, enabled ? 1 : 0, nowIso);
  return { nudgesEnabled: enabled };
}

export async function setUserNudgeState(params: {
  platformId: string;
  userId: string;
  nudgeKey: string;
  windowStartIso: string;
  action: 'dismiss' | 'snooze';
  snoozeHours?: number;
}): Promise<void> {
  const config = await getEffectiveSocialConfig(params.platformId);
  const now = new Date();
  const nowIso = now.toISOString();
  const hours = Math.max(1, Math.min(168, Math.floor(params.snoozeHours ?? config.nudges.snoozeHoursDefault)));
  const snoozedUntil =
    params.action === 'snooze' ? new Date(now.getTime() + hours * 3600_000).toISOString() : null;
  const state = params.action === 'snooze' ? 'snoozed' : 'dismissed';

  await db
    .prepare(`
      INSERT INTO user_nudge_states (
        id, platform_id, user_id, nudge_key, window_start_iso, state, snoozed_until, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (platform_id, user_id, nudge_key, window_start_iso) DO UPDATE SET
        state = excluded.state,
        snoozed_until = excluded.snoozed_until,
        updated_at = excluded.updated_at
    `)
    .run(
      `uns_${crypto.randomBytes(8).toString('hex')}`,
      params.platformId,
      params.userId,
      params.nudgeKey.slice(0, 120),
      params.windowStartIso,
      state,
      snoozedUntil,
      nowIso
    );
}

export async function getActiveNudgesForUser(
  platformId: string,
  userId: string,
  now: Date = new Date()
): Promise<{ enabled: boolean; nudgesEnabled: boolean; snoozeHoursDefault: number; nudges: InAppNudgeDto[] }> {
  const config = await getEffectiveSocialConfig(platformId);
  const nudgesEnabled = await getUserNudgePreference(platformId, userId);

  if (!config.nudges.enabled || !nudgesEnabled) {
    return {
      enabled: config.nudges.enabled,
      nudgesEnabled,
      snoozeHoursDefault: config.nudges.snoozeHoursDefault,
      nudges: [],
    };
  }

  const nowIso = now.toISOString();
  const stateRows = (await db
    .prepare(`
      SELECT nudge_key, window_start_iso, state, snoozed_until
      FROM user_nudge_states
      WHERE platform_id = ? AND user_id = ?
    `)
    .all(platformId, userId)) as Array<{
    nudge_key: string;
    window_start_iso: string;
    state: 'dismissed' | 'snoozed';
    snoozed_until: string | null;
  }>;

  const hiddenKeys = new Set<string>();
  for (const s of stateRows) {
    const id = `${s.nudge_key}|${s.window_start_iso}`;
    if (s.state === 'dismissed') hiddenKeys.add(id);
    else if (s.state === 'snoozed' && s.snoozed_until && s.snoozed_until > nowIso) hiddenKeys.add(id);
  }

  const candidates: InAppNudgeDto[] = [];
  const nearThreshold = Math.max(1, config.nudges.nearUnlockSurveysRemaining);

  if (config.nudges.showVaultNudge && config.friendVaults.enabled) {
    const vaultsRes = await listFriendVaultsForUser(platformId, userId, now);
    for (const v of vaultsRes.vaults) {
      if (v.vaultStatus !== 'in_progress') continue;
      const me = v.members.find((m) => m.userId === userId);
      if (!me) continue;
      const remaining = Math.max(0, v.targetSurveysPerMember - me.surveysCompleted);
      if (remaining <= 0 || remaining > nearThreshold) continue;
      const nudgeKey = `vault:${v.id}`;
      if (hiddenKeys.has(`${nudgeKey}|${v.windowStartIso}`)) continue;
      const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
      const resetDayName =
        WEEKDAY_NAMES[Math.max(0, Math.min(6, Math.round(config.cadences.friendVaultSettlementDayOfWeek)))] ??
        'Sunday';
      candidates.push({
        nudgeKey,
        kind: 'friend_vault',
        title: `${v.name} unlock close`,
        message: `${remaining} survey${remaining === 1 ? '' : 's'} away from ${resetDayName}'s Friend Vault unlock.`,
        actionLabel: 'View Vault',
        targetTab: 'friends',
        remainingSurveys: remaining,
        windowStartIso: v.windowStartIso,
        windowEndIso: v.windowEndIso,
        priority: remaining === 1 ? 1 : 2,
      });
    }
  }

  if (config.nudges.showStreakNudge && config.friendStreaks.enabled) {
    const streaksRes = await listFriendStreaksForUser(platformId, userId, now);
    for (const s of streaksRes.streaks) {
      if (s.eligibilityStatus !== 'inactive_progress') continue;
      const remaining = Math.max(0, s.targetSurveys - s.mySurveys);
      if (remaining <= 0 || remaining > nearThreshold) continue;
      const nudgeKey = `streak:${s.friendshipId}`;
      if (hiddenKeys.has(`${nudgeKey}|${s.windowStartIso}`)) continue;
      candidates.push({
        nudgeKey,
        kind: 'friend_streak',
        title: `Streak with @${s.partnerUsername}`,
        message: `${remaining} survey${remaining === 1 ? '' : 's'} left to keep your weekly Friend Streak alive.`,
        actionLabel: 'View Streak',
        targetTab: 'friends',
        remainingSurveys: remaining,
        windowStartIso: s.windowStartIso,
        windowEndIso: s.windowEndIso,
        priority: remaining === 1 ? 2 : 3,
      });
    }
  }

  candidates.sort((a, b) => a.priority - b.priority || a.remainingSurveys - b.remainingSurveys);

  return {
    enabled: true,
    nudgesEnabled: true,
    snoozeHoursDefault: config.nudges.snoozeHoursDefault,
    nudges: candidates.slice(0, config.nudges.maxVisiblePerSession),
  };
}
