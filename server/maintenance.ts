import type { NextFunction, Response } from 'express';
import { db } from './db.ts';
import { verifyJwt } from './security.ts';
import { sendError, type PlatformRow, type RequestWithContext } from './middleware/tenant.ts';
import type { UserClaims } from './types.ts';

export type PlatformMaintenancePhase = 'normal' | 'grace_period' | 'active';

export interface PlatformMaintenanceState {
  enabled: boolean;
  phase: PlatformMaintenancePhase;
  message: string | null;
  graceMinutes: number;
  graceEndsAt: string | null;
  activeAt: string | null;
  serverNow: string;
  bypassUserIds: string[];
  bypassed: boolean;
}

export function parseBypassUserIds(raw: unknown): string[] {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return Array.from(new Set(parsed.filter((v): v is string => typeof v === 'string' && v.trim().length > 0)));
  } catch {
    return [];
  }
}

export function extractOptionalUserId(req: RequestWithContext): string | null {
  if (req.userClaims?.sub) return req.userClaims.sub;
  const auth = req.headers.authorization;
  if (!auth || !auth.startsWith('Bearer ')) return null;
  const claims = verifyJwt<UserClaims>(auth.slice(7).trim());
  if (!claims || claims.type !== 'user') return null;
  if (req.platformId && claims.platformId !== req.platformId) return null;
  return claims.sub;
}

export function computePlatformMaintenanceState(
  platform: Partial<PlatformRow> | Record<string, unknown> | undefined | null,
  userId?: string | null,
  nowMs = Date.now()
): PlatformMaintenanceState {
  const serverNow = new Date(nowMs).toISOString();
  if (!platform) {
    return {
      enabled: false,
      phase: 'normal',
      message: null,
      graceMinutes: 5,
      graceEndsAt: null,
      activeAt: null,
      serverNow,
      bypassUserIds: [],
      bypassed: false,
    };
  }

  const enabled = Number((platform as Record<string, unknown>).maintenance_enabled ?? 0) !== 0;
  const rawMessage = (platform as Record<string, unknown>).maintenance_message;
  const message = typeof rawMessage === 'string' && rawMessage.trim() ? rawMessage.trim() : null;
  const rawGrace = Number((platform as Record<string, unknown>).maintenance_grace_minutes ?? 5);
  const graceMinutes = Number.isFinite(rawGrace) ? Math.max(0, Math.min(60, Math.trunc(rawGrace))) : 5;
  const rawGraceEnds = (platform as Record<string, unknown>).maintenance_grace_ends_at;
  const graceEndsAt = typeof rawGraceEnds === 'string' && rawGraceEnds.trim() ? rawGraceEnds.trim() : null;
  const rawActiveAt = (platform as Record<string, unknown>).maintenance_active_at;
  const activeAt = typeof rawActiveAt === 'string' && rawActiveAt.trim() ? rawActiveAt.trim() : null;
  const bypassUserIds = parseBypassUserIds((platform as Record<string, unknown>).maintenance_bypass_user_ids);
  const bypassed = Boolean(userId && bypassUserIds.includes(userId));

  let phase: PlatformMaintenancePhase = 'normal';
  if (enabled) {
    const graceEndMs = graceEndsAt ? Date.parse(graceEndsAt) : NaN;
    if (Number.isFinite(graceEndMs) && nowMs < graceEndMs) {
      phase = 'grace_period';
    } else {
      phase = 'active';
    }
  }

  return {
    enabled,
    phase,
    message,
    graceMinutes,
    graceEndsAt: enabled ? graceEndsAt : null,
    activeAt: enabled ? activeAt ?? graceEndsAt : null,
    serverNow,
    bypassUserIds,
    bypassed,
  };
}

export async function getPlatformMaintenanceStateById(
  platformId: string,
  userId?: string | null
): Promise<PlatformMaintenanceState> {
  const row = (await db
    .prepare(
      `SELECT maintenance_enabled, maintenance_message, maintenance_grace_minutes,
              maintenance_grace_ends_at, maintenance_active_at, maintenance_bypass_user_ids
       FROM platforms WHERE id = ?`
    )
    .get(platformId)) as Record<string, unknown> | undefined;
  return computePlatformMaintenanceState(row, userId);
}

export function buildMaintenanceDetails(state: PlatformMaintenanceState) {
  return {
    phase: state.phase,
    message: state.message,
    graceEndsAt: state.graceEndsAt,
    activeAt: state.activeAt,
    serverNow: state.serverNow,
  };
}

export function defaultMaintenanceMessage(phase: PlatformMaintenancePhase): string {
  if (phase === 'grace_period') {
    return 'Scheduled maintenance is starting shortly. New actions are paused while active sessions wrap up.';
  }
  return 'Platform maintenance is currently in progress. Your session is preserved — please check back shortly.';
}

export async function shiftArenaDeadlinesAfterMaintenance(
  platformId: string,
  activeAtIso: string | null,
  endedAtIso = new Date().toISOString()
): Promise<{ shiftedRoomsCount: number; downtimeSeconds: number }> {
  if (!activeAtIso) {
    return { shiftedRoomsCount: 0, downtimeSeconds: 0 };
  }
  const activeMs = Date.parse(activeAtIso);
  const endedMs = Date.parse(endedAtIso);
  if (!Number.isFinite(activeMs) || !Number.isFinite(endedMs) || endedMs <= activeMs) {
    return { shiftedRoomsCount: 0, downtimeSeconds: 0 };
  }

  const deltaMs = endedMs - activeMs;
  const downtimeSeconds = Math.round(deltaMs / 1000);

  const shiftIso = (raw: unknown): string | null => {
    if (typeof raw !== 'string' || !raw.trim()) return null;
    const ms = Date.parse(raw);
    if (!Number.isFinite(ms)) return null;
    return new Date(ms + deltaMs).toISOString();
  };

  let shiftedRoomsCount = 0;
  await db.transaction(async () => {
    const rooms = (await db
      .prepare(
        `SELECT id, countdown_starts_at, registration_closes_at, submission_deadline_at
         FROM arena_tournaments
         WHERE platform_id = ?
           AND status IN ('open', 'countdown', 'in_progress', 'flagged_hold')
           AND (countdown_starts_at IS NOT NULL OR registration_closes_at IS NOT NULL OR submission_deadline_at IS NOT NULL)`
      )
      .all(platformId)) as Array<{
      id: string;
      countdown_starts_at: string | null;
      registration_closes_at: string | null;
      submission_deadline_at: string | null;
    }>;

    const updateStmt = db.prepare(
      `UPDATE arena_tournaments
       SET countdown_starts_at = ?, registration_closes_at = ?, submission_deadline_at = ?
       WHERE platform_id = ? AND id = ?`
    );

    for (const room of rooms) {
      const nextCountdown = shiftIso(room.countdown_starts_at);
      const nextRegClose = shiftIso(room.registration_closes_at);
      const nextDeadline = shiftIso(room.submission_deadline_at);
      if (
        nextCountdown !== room.countdown_starts_at ||
        nextRegClose !== room.registration_closes_at ||
        nextDeadline !== room.submission_deadline_at
      ) {
        await updateStmt.run(nextCountdown, nextRegClose, nextDeadline, platformId, room.id);
        shiftedRoomsCount += 1;
      }
    }
  });

  return { shiftedRoomsCount, downtimeSeconds };
}

const ACTIVE_EXEMPT_PATHS = new Set([
  '/v1/platform/status',
  '/v1/auth/refresh',
  '/v1/auth/logout',
  '/v1/auth/login',
  '/v1/callbacks/cpx',
]);

export function enforceActiveMaintenance(req: RequestWithContext, res: Response, next: NextFunction) {
  if (!req.path.startsWith('/v1/') || ACTIVE_EXEMPT_PATHS.has(req.path) || req.path.startsWith('/v1/callbacks/')) {
    return next();
  }
  const state = computePlatformMaintenanceState(req.platform, extractOptionalUserId(req));
  if (state.phase !== 'active' || state.bypassed) {
    return next();
  }
  return sendError(
    res,
    req,
    503,
    'PLATFORM_MAINTENANCE',
    state.message || defaultMaintenanceMessage('active'),
    buildMaintenanceDetails(state)
  );
}

export function blockNewActionDuringMaintenance(req: RequestWithContext, res: Response, next: NextFunction) {
  const state = computePlatformMaintenanceState(req.platform, extractOptionalUserId(req));
  if (state.phase === 'normal' || state.bypassed) {
    return next();
  }
  return sendError(
    res,
    req,
    503,
    'PLATFORM_MAINTENANCE',
    state.message || defaultMaintenanceMessage(state.phase),
    buildMaintenanceDetails(state)
  );
}
