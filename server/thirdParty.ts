import { db, DEFAULT_GLOBAL_CONFIG, writeAuditLog } from './db.ts';
import { getGlobalConfigs, getPlatformConfigs, type SparsePlatformRates } from './configResolver.ts';
import type {
  ConfigValues,
  DisplaySettingsMap,
  DisplayType,
  FeatureSettings,
  ThirdPartyProviderId,
  ThirdPartyXpConfig,
  ThirdPartyXpPair,
} from './types.ts';

export interface ThirdPartyProviderMeta {
  id: ThirdPartyProviderId;
  name: string;
  tagline: string;
  featureKey: string;
  integrated: boolean;
  secretEnvName: string | null;
  callbackNotes: string;
}

export const THIRD_PARTY_PROVIDERS: ThirdPartyProviderMeta[] = [
  {
    id: 'cpx',
    name: 'CPX Research',
    tagline: 'Primary live survey router with S2S completion, screen-out, and reversal postbacks.',
    featureKey: 'provider.cpx',
    integrated: true,
    secretEnvName: 'CPX_POSTBACK_SECRET',
    callbackNotes: 'MD5 signature verified using trans_id + "-" + CPX_POSTBACK_SECRET before deduplication.',
  },
  {
    id: 'bitlabs',
    name: 'BitLabs',
    tagline: 'High-yield profile-matched research walls.',
    featureKey: 'provider.bitlabs',
    integrated: false,
    secretEnvName: 'BITLABS_SECRET_KEY',
    callbackNotes: 'Provider adapter queued for Closed Alpha. Display gate and XP overrides are ready.',
  },
  {
    id: 'inbrain',
    name: 'InBrain',
    tagline: 'Instant mobile and desktop survey router.',
    featureKey: 'provider.inbrain',
    integrated: false,
    secretEnvName: 'INBRAIN_CALLBACK_SECRET',
    callbackNotes: 'Provider adapter queued for Closed Alpha. Display gate and XP overrides are ready.',
  },
  {
    id: 'pollfish',
    name: 'Pollfish',
    tagline: 'Short brand-pulse and consumer polls.',
    featureKey: 'provider.pollfish',
    integrated: false,
    secretEnvName: 'POLLFISH_SECRET_KEY',
    callbackNotes: 'Provider adapter queued for Closed Alpha. Display gate and XP overrides are ready.',
  },
];

const PROVIDER_MAP = new Map<string, ThirdPartyProviderMeta>(THIRD_PARTY_PROVIDERS.map((p) => [p.id, p]));
const ALLOWED_DISPLAY_TYPES = new Set<DisplayType>(['display', 'disabled', 'hidden']);
const REDACTED_QUERY_KEYS = new Set([
  'hash',
  'secure_hash',
  'secret',
  'token',
  'signature',
  'sig',
  'api_key',
  'apikey',
  'key',
  'password',
]);

export function isThirdPartyProviderId(value: unknown): value is ThirdPartyProviderId {
  return typeof value === 'string' && PROVIDER_MAP.has(value);
}

function clampXp(raw: unknown, fallback: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(100_000, Math.round(n)));
}

function sanitizeOptionalXpPair(raw: unknown): Partial<ThirdPartyXpPair> | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const out: Partial<ThirdPartyXpPair> = {};
  if (obj.successXp !== undefined && obj.successXp !== null && obj.successXp !== '') {
    const n = Number(obj.successXp);
    if (Number.isFinite(n)) out.successXp = Math.max(0, Math.min(100_000, Math.round(n)));
  }
  if (obj.screenoutXp !== undefined && obj.screenoutXp !== null && obj.screenoutXp !== '') {
    const n = Number(obj.screenoutXp);
    if (Number.isFinite(n)) out.screenoutXp = Math.max(0, Math.min(100_000, Math.round(n)));
  }
  return Object.keys(out).length > 0 ? out : null;
}

function sanitizeFeatureSetting(raw: unknown): FeatureSettings | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const rawType = typeof obj.type === 'string' ? obj.type.trim() : '';
  if (!ALLOWED_DISPLAY_TYPES.has(rawType as DisplayType)) return null;
  const unlock =
    typeof obj.unlockRequirement === 'string' && obj.unlockRequirement.trim().length > 0
      ? obj.unlockRequirement.trim().slice(0, 240)
      : undefined;
  return unlock ? { type: rawType as DisplayType, unlockRequirement: unlock } : { type: rawType as DisplayType };
}

export function normalizeThirdPartyXpConfig(
  raw: Partial<ThirdPartyXpConfig> | undefined | null,
  fallback: ThirdPartyXpPair = { successXp: 25, screenoutXp: 5 }
): ThirdPartyXpConfig {
  const successXp = clampXp(raw?.successXp, fallback.successXp);
  const screenoutXp = clampXp(raw?.screenoutXp, fallback.screenoutXp);
  const cleanProviders: Partial<Record<ThirdPartyProviderId, Partial<ThirdPartyXpPair>>> = {};

  if (raw?.providers && typeof raw.providers === 'object') {
    for (const [k, v] of Object.entries(raw.providers)) {
      if (!isThirdPartyProviderId(k)) continue;
      const pair = sanitizeOptionalXpPair(v);
      if (pair) cleanProviders[k] = pair;
    }
  }

  return Object.keys(cleanProviders).length > 0
    ? { successXp, screenoutXp, providers: cleanProviders }
    : { successXp, screenoutXp };
}

/**
 * 4-tier XP inheritance:
 * Global Master → Global Provider Override → Platform Master Override → Platform Provider Override
 */
export function resolveThirdPartyXp(
  globalRates: ConfigValues['rates'],
  platformRates: SparsePlatformRates | undefined,
  providerId: ThirdPartyProviderId
): {
  successXp: number;
  screenoutXp: number;
  source: 'global_master' | 'global_provider' | 'platform_master' | 'platform_provider';
  masterBaseline: ThirdPartyXpPair;
  hasGlobalProviderOverride: boolean;
  globalProviderOverride: Partial<ThirdPartyXpPair> | null;
  hasPlatformProviderOverride: boolean;
  platformProviderOverride: Partial<ThirdPartyXpPair> | null;
} {
  const defaultPair = DEFAULT_GLOBAL_CONFIG.rates.thirdPartyXp ?? { successXp: 25, screenoutXp: 5 };
  const gCfg = normalizeThirdPartyXpConfig(globalRates.thirdPartyXp, defaultPair);
  const gMaster: ThirdPartyXpPair = { successXp: gCfg.successXp, screenoutXp: gCfg.screenoutXp };
  const gProv = gCfg.providers?.[providerId] ?? null;

  const pRaw = platformRates?.thirdPartyXp;
  const hasPlatformMaster =
    pRaw !== undefined &&
    (pRaw.successXp !== undefined || pRaw.screenoutXp !== undefined);
  const pMaster: ThirdPartyXpPair = {
    successXp: pRaw?.successXp !== undefined ? clampXp(pRaw.successXp, gMaster.successXp) : gMaster.successXp,
    screenoutXp: pRaw?.screenoutXp !== undefined ? clampXp(pRaw.screenoutXp, gMaster.screenoutXp) : gMaster.screenoutXp,
  };
  const pProvRaw = pRaw?.providers?.[providerId];
  const pProv = sanitizeOptionalXpPair(pProvRaw);

  const baselineSuccess = pProv?.successXp ?? (pRaw?.successXp !== undefined ? pMaster.successXp : gProv?.successXp ?? gMaster.successXp);
  const baselineScreenout =
    pProv?.screenoutXp ?? (pRaw?.screenoutXp !== undefined ? pMaster.screenoutXp : gProv?.screenoutXp ?? gMaster.screenoutXp);

  let source: 'global_master' | 'global_provider' | 'platform_master' | 'platform_provider' = 'global_master';
  if (pProv) source = 'platform_provider';
  else if (hasPlatformMaster) source = 'platform_master';
  else if (gProv) source = 'global_provider';

  return {
    successXp: baselineSuccess,
    screenoutXp: baselineScreenout,
    source,
    masterBaseline: hasPlatformMaster ? pMaster : gMaster,
    hasGlobalProviderOverride: Boolean(gProv),
    globalProviderOverride: gProv,
    hasPlatformProviderOverride: Boolean(pProv),
    platformProviderOverride: pProv,
  };
}

export async function resolveProviderXpForUser(platformId: string, providerId: ThirdPartyProviderId): Promise<ThirdPartyXpPair> {
  const globalCfg = await getGlobalConfigs();
  const sparse = await getPlatformConfigs(platformId);
  const resolved = resolveThirdPartyXp(globalCfg.rates, sparse.rates, providerId);
  return { successXp: resolved.successXp, screenoutXp: resolved.screenoutXp };
}

function buildCallbackUrlTemplate(providerId: ThirdPartyProviderId, platformId: string | null, apiHost: string | null): string | null {
  if (providerId !== 'cpx') return null;
  const pid = platformId || 'ss';
  const baseHost = apiHost && apiHost.trim().length > 0 ? `https://${apiHost.trim()}` : 'https://<your-api-host>';
  return `${baseHost}/v1/callbacks/cpx?platform=${encodeURIComponent(pid)}&trans_id={trans_id}&user_id={user_id}&status={status}&amount_local={amount_local}&amount_usd={amount_usd}&hash={secure_hash}`;
}

export async function getAdminThirdPartyOverview(scope: 'global' | string) {
  const isGlobal = scope === 'global';
  const globalCfg = await getGlobalConfigs();
  const globalMasterXp: ThirdPartyXpPair = {
    successXp: globalCfg.rates.thirdPartyXp?.successXp ?? 25,
    screenoutXp: globalCfg.rates.thirdPartyXp?.screenoutXp ?? 5,
  };

  let platformRow: { id: string; name: string; api_host: string } | undefined;
  let sparseFeatures: DisplaySettingsMap = {};
  let sparseRates: SparsePlatformRates = {};

  if (!isGlobal) {
    platformRow = (await db
      .prepare(`SELECT id, name, api_host FROM platforms WHERE id = ?`)
      .get(scope)) as { id: string; name: string; api_host: string } | undefined;
    if (!platformRow) {
      throw new Error('PLATFORM_NOT_FOUND');
    }
    const pCfg = await getPlatformConfigs(scope);
    sparseFeatures = pCfg.features;
    sparseRates = pCfg.rates;
  }

  const gMasterGate: FeatureSettings = globalCfg.features['feature.3p_surveys'] ?? { type: 'display' };
  const pMasterGate = !isGlobal ? (sparseFeatures['feature.3p_surveys'] ?? null) : null;

  const pMasterXpRaw = !isGlobal ? sparseRates.thirdPartyXp : undefined;
  const pMasterXpOverride: Partial<ThirdPartyXpPair> | null =
    pMasterXpRaw && (pMasterXpRaw.successXp !== undefined || pMasterXpRaw.screenoutXp !== undefined)
      ? {
          ...(pMasterXpRaw.successXp !== undefined ? { successXp: clampXp(pMasterXpRaw.successXp, globalMasterXp.successXp) } : {}),
          ...(pMasterXpRaw.screenoutXp !== undefined
            ? { screenoutXp: clampXp(pMasterXpRaw.screenoutXp, globalMasterXp.screenoutXp) }
            : {}),
        }
      : null;

  const effectiveMasterXp: ThirdPartyXpPair = {
    successXp: pMasterXpOverride?.successXp ?? globalMasterXp.successXp,
    screenoutXp: pMasterXpOverride?.screenoutXp ?? globalMasterXp.screenoutXp,
  };

  // Live postback counts per provider
  const statsRows = (
    isGlobal
      ? await db
          .prepare(
            `SELECT provider, processing_status, COUNT(*) AS cnt
             FROM postback_events
             GROUP BY provider, processing_status`
          )
          .all()
      : await db
          .prepare(
            `SELECT provider, processing_status, COUNT(*) AS cnt
             FROM postback_events
             WHERE platform_id = ?
             GROUP BY provider, processing_status`
          )
          .all(scope)
  ) as Array<{ provider: string; processing_status: string; cnt: number }>;

  const statsMap = new Map<
    string,
    { totalEvents: number; credited: number; screenouts: number; reversals: number; rejected: number }
  >();
  for (const row of statsRows) {
    const key = String(row.provider).toLowerCase();
    const bucket = statsMap.get(key) ?? { totalEvents: 0, credited: 0, screenouts: 0, reversals: 0, rejected: 0 };
    const count = Number(row.cnt ?? 0);
    bucket.totalEvents += count;
    if (row.processing_status === 'credited') bucket.credited += count;
    else if (
      row.processing_status === 'screenout_credited' ||
      row.processing_status === 'screenout_platform_credited' ||
      row.processing_status === 'screenout_logged'
    ) {
      bucket.screenouts += count;
    } else if (
      row.processing_status === 'reversed' ||
      row.processing_status === 'reversed_partial' ||
      row.processing_status === 'reversal_no_original'
    ) {
      bucket.reversals += count;
    } else if (row.processing_status === 'rejected_signature') {
      bucket.rejected += count;
    }
    statsMap.set(key, bucket);
  }

  const rawRate = Number(process.env.CPX_USD_TO_LOCAL_RATE);
  const cpxUsdRate = Number.isFinite(rawRate) && rawRate > 0 ? rawRate : null;

  const providers = THIRD_PARTY_PROVIDERS.map((meta) => {
    const gGate: FeatureSettings = globalCfg.features[meta.featureKey] ?? { type: 'display' };
    const pGate = !isGlobal ? (sparseFeatures[meta.featureKey] ?? null) : null;
    const xpResolved = resolveThirdPartyXp(globalCfg.rates, isGlobal ? undefined : sparseRates, meta.id);
    const secretConfigured = meta.secretEnvName ? Boolean(process.env[meta.secretEnvName]?.trim()) : false;
    const stats = statsMap.get(meta.id) ?? { totalEvents: 0, credited: 0, screenouts: 0, reversals: 0, rejected: 0 };

    return {
      ...meta,
      secretConfigured,
      usdRateConfigured: meta.id === 'cpx' ? cpxUsdRate !== null : false,
      usdToLocalRate: meta.id === 'cpx' ? cpxUsdRate : null,
      callbackUrlTemplate: buildCallbackUrlTemplate(meta.id, platformRow?.id ?? null, platformRow?.api_host ?? null),
      gate: {
        effective: pGate ?? gGate,
        source: (pGate ? 'platform' : 'global') as 'global' | 'platform',
        globalValue: gGate,
        platformOverride: pGate,
      },
      xp: {
        effective: { successXp: xpResolved.successXp, screenoutXp: xpResolved.screenoutXp },
        source: xpResolved.source,
        masterBaseline: xpResolved.masterBaseline,
        hasGlobalProviderOverride: xpResolved.hasGlobalProviderOverride,
        globalProviderOverride: xpResolved.globalProviderOverride,
        hasPlatformProviderOverride: xpResolved.hasPlatformProviderOverride,
        platformProviderOverride: xpResolved.platformProviderOverride,
      },
      stats,
    };
  });

  return {
    scope,
    platformId: platformRow?.id ?? null,
    platformName: platformRow?.name ?? null,
    platformApiHost: platformRow?.api_host ?? null,
    masterGate: {
      effective: pMasterGate ?? gMasterGate,
      source: (pMasterGate ? 'platform' : 'global') as 'global' | 'platform',
      globalValue: gMasterGate,
      platformOverride: pMasterGate,
    },
    masterXp: {
      effective: effectiveMasterXp,
      source: (pMasterXpOverride ? 'platform' : 'global') as 'global' | 'platform',
      globalValue: globalMasterXp,
      platformOverride: pMasterXpOverride,
    },
    providers,
  };
}

export interface UpdateThirdPartyConfigInput {
  scope: 'global' | string;
  masterGate?: FeatureSettings | null;
  masterXp?: Partial<ThirdPartyXpPair> | null;
  providers?: Record<
    string,
    {
      gate?: FeatureSettings | null;
      xp?: Partial<ThirdPartyXpPair> | null;
    }
  >;
}

export async function updateThirdPartyConfig(input: UpdateThirdPartyConfigInput, staffId: string) {
  const isGlobal = input.scope === 'global';
  const now = new Date().toISOString();

  if (isGlobal) {
    const globalCfg = await getGlobalConfigs();
    const nextFeatures: DisplaySettingsMap = { ...globalCfg.features };
    const nextRates: ConfigValues['rates'] = { ...globalCfg.rates };
    const current3p = normalizeThirdPartyXpConfig(globalCfg.rates.thirdPartyXp);
    const nextProvidersXp: Partial<Record<ThirdPartyProviderId, Partial<ThirdPartyXpPair>>> = {
      ...(current3p.providers ?? {}),
    };

    if (input.masterGate !== undefined) {
      const cleanGate = sanitizeFeatureSetting(input.masterGate);
      if (cleanGate) nextFeatures['feature.3p_surveys'] = cleanGate;
    }

    let nextSuccess = current3p.successXp;
    let nextScreenout = current3p.screenoutXp;
    if (input.masterXp && typeof input.masterXp === 'object') {
      const cleanMaster = sanitizeOptionalXpPair(input.masterXp);
      if (cleanMaster?.successXp !== undefined) nextSuccess = cleanMaster.successXp;
      if (cleanMaster?.screenoutXp !== undefined) nextScreenout = cleanMaster.screenoutXp;
    }

    if (input.providers && typeof input.providers === 'object') {
      for (const [rawId, patch] of Object.entries(input.providers)) {
        if (!isThirdPartyProviderId(rawId) || !patch || typeof patch !== 'object') continue;
        const meta = PROVIDER_MAP.get(rawId)!;
        if (patch.gate !== undefined) {
          const cleanGate = sanitizeFeatureSetting(patch.gate);
          if (cleanGate) nextFeatures[meta.featureKey] = cleanGate;
        }
        if (patch.xp === null) {
          delete nextProvidersXp[rawId];
        } else if (patch.xp !== undefined) {
          const cleanXp = sanitizeOptionalXpPair(patch.xp);
          if (cleanXp) nextProvidersXp[rawId] = cleanXp;
          else delete nextProvidersXp[rawId];
        }
      }
    }

    nextRates.thirdPartyXp =
      Object.keys(nextProvidersXp).length > 0
        ? { successXp: nextSuccess, screenoutXp: nextScreenout, providers: nextProvidersXp }
        : { successXp: nextSuccess, screenoutXp: nextScreenout };

    await db.prepare(`
      INSERT INTO global_configs (key, value, updated_by, updated_at)
      VALUES ('features', ?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at
    `).run(JSON.stringify(nextFeatures), staffId, now);

    await db.prepare(`
      INSERT INTO global_configs (key, value, updated_by, updated_at)
      VALUES ('rates', ?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at
    `).run(JSON.stringify(nextRates), staffId, now);

    await writeAuditLog({
      actorType: 'staff',
      actorId: staffId,
      action: '3p_surveys.config.update',
      targetType: 'global_configs',
      targetId: 'global',
      diff: {
        masterGateUpdated: input.masterGate !== undefined,
        masterXpUpdated: input.masterXp !== undefined,
        providersUpdated: input.providers ? Object.keys(input.providers) : [],
      },
    });

    return getAdminThirdPartyOverview('global');
  }

  // Platform override scope
  const platformRow = (await db.prepare(`SELECT id FROM platforms WHERE id = ?`).get(input.scope)) as
    | { id: string }
    | undefined;
  if (!platformRow) {
    throw new Error('PLATFORM_NOT_FOUND');
  }

  const current = await getPlatformConfigs(input.scope);
  const nextFeatures: DisplaySettingsMap = { ...current.features };
  const nextRates: SparsePlatformRates = { ...current.rates };
  const current3p = current.rates.thirdPartyXp ? { ...current.rates.thirdPartyXp } : {};
  const nextProvidersXp: Partial<Record<ThirdPartyProviderId, Partial<ThirdPartyXpPair>>> = {
    ...(current3p.providers ?? {}),
  };

  if (input.masterGate === null) {
    delete nextFeatures['feature.3p_surveys'];
  } else if (input.masterGate !== undefined) {
    const cleanGate = sanitizeFeatureSetting(input.masterGate);
    if (cleanGate) nextFeatures['feature.3p_surveys'] = cleanGate;
  }

  if (input.masterXp === null) {
    delete current3p.successXp;
    delete current3p.screenoutXp;
  } else if (input.masterXp !== undefined) {
    const cleanMaster = sanitizeOptionalXpPair(input.masterXp);
    if (cleanMaster?.successXp !== undefined) current3p.successXp = cleanMaster.successXp;
    if (cleanMaster?.screenoutXp !== undefined) current3p.screenoutXp = cleanMaster.screenoutXp;
  }

  if (input.providers && typeof input.providers === 'object') {
    for (const [rawId, patch] of Object.entries(input.providers)) {
      if (!isThirdPartyProviderId(rawId) || !patch || typeof patch !== 'object') continue;
      const meta = PROVIDER_MAP.get(rawId)!;
      if (patch.gate === null) {
        delete nextFeatures[meta.featureKey];
      } else if (patch.gate !== undefined) {
        const cleanGate = sanitizeFeatureSetting(patch.gate);
        if (cleanGate) nextFeatures[meta.featureKey] = cleanGate;
      }
      if (patch.xp === null) {
        delete nextProvidersXp[rawId];
      } else if (patch.xp !== undefined) {
        const cleanXp = sanitizeOptionalXpPair(patch.xp);
        if (cleanXp) nextProvidersXp[rawId] = cleanXp;
        else delete nextProvidersXp[rawId];
      }
    }
  }

  const next3pObj: Partial<ThirdPartyXpConfig> = {};
  if (current3p.successXp !== undefined) next3pObj.successXp = current3p.successXp;
  if (current3p.screenoutXp !== undefined) next3pObj.screenoutXp = current3p.screenoutXp;
  if (Object.keys(nextProvidersXp).length > 0) next3pObj.providers = nextProvidersXp;

  if (Object.keys(next3pObj).length > 0) {
    nextRates.thirdPartyXp = next3pObj;
  } else {
    delete nextRates.thirdPartyXp;
  }

  if (Object.keys(nextFeatures).length === 0) {
    await db.prepare(`DELETE FROM platform_configs WHERE platform_id = ? AND key = 'features'`).run(input.scope);
  } else {
    await db.prepare(`
      INSERT INTO platform_configs (platform_id, key, value, updated_by, updated_at)
      VALUES (?, 'features', ?, ?, ?)
      ON CONFLICT(platform_id, key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at
    `).run(input.scope, JSON.stringify(nextFeatures), staffId, now);
  }

  if (Object.keys(nextRates).length === 0) {
    await db.prepare(`DELETE FROM platform_configs WHERE platform_id = ? AND key = 'rates'`).run(input.scope);
  } else {
    await db.prepare(`
      INSERT INTO platform_configs (platform_id, key, value, updated_by, updated_at)
      VALUES (?, 'rates', ?, ?, ?)
      ON CONFLICT(platform_id, key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at
    `).run(input.scope, JSON.stringify(nextRates), staffId, now);
  }

  await writeAuditLog({
    actorType: 'staff',
    actorId: staffId,
    platformId: input.scope,
    action: '3p_surveys.config.update',
    targetType: 'platform_configs',
    targetId: input.scope,
    diff: {
      masterGateUpdated: input.masterGate !== undefined,
      masterXpUpdated: input.masterXp !== undefined,
      providersUpdated: input.providers ? Object.keys(input.providers) : [],
    },
  });

  return getAdminThirdPartyOverview(input.scope);
}

function redactRawQueryJson(raw: string): Record<string, string> {
  let parsed: Record<string, unknown> = {};
  try {
    const val = JSON.parse(raw);
    if (val && typeof val === 'object' && !Array.isArray(val)) {
      parsed = val as Record<string, unknown>;
    }
  } catch {
    return {};
  }

  const clean: Record<string, string> = {};
  for (const [k, v] of Object.entries(parsed)) {
    if (REDACTED_QUERY_KEYS.has(k.toLowerCase())) {
      clean[k] = '[redacted]';
    } else if (v === null || v === undefined) {
      clean[k] = '';
    } else if (typeof v === 'object') {
      clean[k] = '[object]';
    } else {
      clean[k] = String(v).slice(0, 180);
    }
  }
  return clean;
}

export async function listAdminPostbackEvents(params: {
  allowedPlatformIds: string[] | null; // null = unrestricted (super_admin)
  platformId?: string;
  provider?: string;
  status?: string;
  search?: string;
  limit?: number;
}) {
  const where: string[] = [];
  const args: (string | number)[] = [];

  if (params.platformId && params.platformId !== 'all' && params.platformId !== 'global') {
    if (params.allowedPlatformIds !== null && !params.allowedPlatformIds.includes(params.platformId)) {
      return { items: [], total: 0, statuses: [] };
    }
    where.push(`platform_id = ?`);
    args.push(params.platformId);
  } else if (params.allowedPlatformIds !== null) {
    if (params.allowedPlatformIds.length === 0) {
      return { items: [], total: 0, statuses: [] };
    }
    where.push(`platform_id IN (${params.allowedPlatformIds.map(() => '?').join(', ')})`);
    args.push(...params.allowedPlatformIds);
  }

  if (params.provider && params.provider !== 'all') {
    where.push(`LOWER(provider) = ?`);
    args.push(params.provider.trim().toLowerCase());
  }

  if (params.status && params.status !== 'all') {
    where.push(`processing_status = ?`);
    args.push(params.status.trim());
  }

  const trimmedSearch = (params.search ?? '').trim().slice(0, 120);
  if (trimmedSearch) {
    const like = `%${trimmedSearch}%`;
    where.push(`(LOWER(external_tx_id) LIKE LOWER(?) OR LOWER(COALESCE(user_id, '')) LIKE LOWER(?))`);
    args.push(like, like);
  }

  const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const limit = Math.max(1, Math.min(100, Math.round(Number(params.limit ?? 40))));

  const totalRow = (await db
    .prepare(`SELECT COUNT(*) AS cnt FROM postback_events ${whereSql}`)
    .get(...args)) as { cnt: number };

  const rows = (await db
    .prepare(
      `SELECT id, platform_id, provider, external_tx_id, user_id, raw_query, signature_valid, processing_status, created_at
       FROM postback_events
       ${whereSql}
       ORDER BY created_at DESC
       LIMIT ?`
    )
    .all(...args, limit)) as Array<{
      id: string;
      platform_id: string;
      provider: string;
      external_tx_id: string;
      user_id: string | null;
      raw_query: string;
      signature_valid: number;
      processing_status: string;
      created_at: string;
    }>;

  const statuses = [
    'credited',
    'screenout_credited',
    'screenout_platform_credited',
    'screenout_logged',
    'reversed',
    'reversed_partial',
    'reversal_no_original',
    'rejected_signature',
    'ignored_status',
  ];

  return {
    items: rows.map((r) => ({
      id: r.id,
      platformId: r.platform_id,
      provider: r.provider,
      externalTxId: r.external_tx_id,
      userId: r.user_id,
      signatureValid: Boolean(r.signature_valid),
      processingStatus: r.processing_status,
      parsedQuery: redactRawQueryJson(r.raw_query),
      createdAt: r.created_at,
    })),
    total: Number(totalRow?.cnt ?? 0),
    statuses,
  };
}
