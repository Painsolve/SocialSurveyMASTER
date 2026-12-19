import { db, DEFAULT_GLOBAL_CONFIG } from './db.ts';
import { getCumulativeLevelBonuses, getLevelFeatureGates } from './levels.ts';
import type {
  AnnotatedConfigField,
  ConfigValues,
  DisplaySettingsMap,
  PlatformRatesConfig,
  ResolvedBoost,
  ResolvedUserConfig,
  UserOverridesPayload,
} from './types.ts';

function safeJsonParse<T>(raw: string | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export interface SparsePlatformRates {
  defaultBoostPct?: number;
  boostSchedule?: PlatformRatesConfig['boostSchedule'];
  referralPct?: number;
  payoutMinimums?: Partial<PlatformRatesConfig['payoutMinimums']>;
  thirdPartyXp?: {
    successXp?: number;
    screenoutXp?: number;
    providers?: NonNullable<PlatformRatesConfig['thirdPartyXp']>['providers'];
  };
}

export interface SparsePlatformConfigs {
  features: DisplaySettingsMap;
  rates: SparsePlatformRates;
}

export async function getGlobalConfigs(): Promise<ConfigValues> {
  const rows = (await db.prepare(`SELECT key, value FROM global_configs`).all()) as Array<{ key: string; value: string }>;
  const map = new Map(rows.map((r) => [r.key, r.value]));
  const storedFeatures = safeJsonParse<DisplaySettingsMap>(map.get('features'), DEFAULT_GLOBAL_CONFIG.features);
  const storedRates = safeJsonParse<Partial<PlatformRatesConfig>>(map.get('rates'), DEFAULT_GLOBAL_CONFIG.rates);
  const defaultThirdPartyXp = DEFAULT_GLOBAL_CONFIG.rates.thirdPartyXp ?? { successXp: 25, screenoutXp: 5 };
  return {
    features: {
      ...DEFAULT_GLOBAL_CONFIG.features,
      ...storedFeatures,
    },
    rates: {
      ...DEFAULT_GLOBAL_CONFIG.rates,
      ...storedRates,
      payoutMinimums: {
        ...DEFAULT_GLOBAL_CONFIG.rates.payoutMinimums,
        ...(storedRates.payoutMinimums ?? {}),
      },
      thirdPartyXp: {
        successXp:
          storedRates.thirdPartyXp?.successXp !== undefined && Number.isFinite(Number(storedRates.thirdPartyXp.successXp))
            ? Math.max(0, Math.round(Number(storedRates.thirdPartyXp.successXp)))
            : defaultThirdPartyXp.successXp,
        screenoutXp:
          storedRates.thirdPartyXp?.screenoutXp !== undefined && Number.isFinite(Number(storedRates.thirdPartyXp.screenoutXp))
            ? Math.max(0, Math.round(Number(storedRates.thirdPartyXp.screenoutXp)))
            : defaultThirdPartyXp.screenoutXp,
        ...(storedRates.thirdPartyXp?.providers && typeof storedRates.thirdPartyXp.providers === 'object'
          ? { providers: storedRates.thirdPartyXp.providers }
          : {}),
      },
    },
  };
}

export async function getPlatformConfigs(platformId: string): Promise<SparsePlatformConfigs> {
  const rows = (await db
    .prepare(`SELECT key, value FROM platform_configs WHERE platform_id = ?`)
    .all(platformId)) as Array<{ key: string; value: string }>;
  const map = new Map(rows.map((r) => [r.key, r.value]));
  return {
    features: map.has('features') ? safeJsonParse<DisplaySettingsMap>(map.get('features'), {}) : {},
    rates: map.has('rates') ? safeJsonParse<SparsePlatformRates>(map.get('rates'), {}) : {},
  };
}

export async function getAdminPlatformConfigSnapshot(platformId: string) {
  const globalCfg = await getGlobalConfigs();
  const sparse = await getPlatformConfigs(platformId);

  const allFeatureKeys = new Set<string>([
    ...Object.keys(globalCfg.features),
    ...Object.keys(sparse.features),
  ]);

  const effectiveFeatures: DisplaySettingsMap = {};
  const featureSources: Record<string, 'global' | 'platform'> = {};

  for (const key of allFeatureKeys) {
    const pVal = sparse.features[key];
    const gVal = globalCfg.features[key] ?? { type: 'display' };
    effectiveFeatures[key] = pVal ?? gVal;
    featureSources[key] = pVal ? 'platform' : 'global';
  }

  const global3pXp = globalCfg.rates.thirdPartyXp ?? { successXp: 25, screenoutXp: 5 };
  const effectiveRates: PlatformRatesConfig = {
    defaultBoostPct: sparse.rates.defaultBoostPct ?? globalCfg.rates.defaultBoostPct,
    boostSchedule:
      sparse.rates.boostSchedule !== undefined ? sparse.rates.boostSchedule : globalCfg.rates.boostSchedule,
    referralPct: sparse.rates.referralPct ?? globalCfg.rates.referralPct,
    payoutMinimums: {
      paypal: sparse.rates.payoutMinimums?.paypal ?? globalCfg.rates.payoutMinimums.paypal,
      bank: sparse.rates.payoutMinimums?.bank ?? globalCfg.rates.payoutMinimums.bank,
      crypto: sparse.rates.payoutMinimums?.crypto ?? globalCfg.rates.payoutMinimums.crypto,
    },
    thirdPartyXp: {
      successXp:
        sparse.rates.thirdPartyXp?.successXp !== undefined && Number.isFinite(Number(sparse.rates.thirdPartyXp.successXp))
          ? Math.max(0, Math.round(Number(sparse.rates.thirdPartyXp.successXp)))
          : global3pXp.successXp,
      screenoutXp:
        sparse.rates.thirdPartyXp?.screenoutXp !== undefined && Number.isFinite(Number(sparse.rates.thirdPartyXp.screenoutXp))
          ? Math.max(0, Math.round(Number(sparse.rates.thirdPartyXp.screenoutXp)))
          : global3pXp.screenoutXp,
      ...(global3pXp.providers || sparse.rates.thirdPartyXp?.providers
        ? {
            providers: {
              ...(global3pXp.providers ?? {}),
              ...(sparse.rates.thirdPartyXp?.providers ?? {}),
            },
          }
        : {}),
    },
  };

  const rateSources = {
    defaultBoostPct: sparse.rates.defaultBoostPct !== undefined ? 'platform' : 'global',
    boostSchedule: sparse.rates.boostSchedule !== undefined ? 'platform' : 'global',
    referralPct: sparse.rates.referralPct !== undefined ? 'platform' : 'global',
    payoutMinimums: sparse.rates.payoutMinimums !== undefined ? 'platform' : 'global',
    thirdPartyXp: sparse.rates.thirdPartyXp !== undefined ? 'platform' : 'global',
  } as const;

  return {
    global: globalCfg,
    platformOverrides: sparse,
    effectivePlatform: {
      features: effectiveFeatures,
      rates: effectiveRates,
      featureSources,
      rateSources,
    },
  };
}

export async function getUserOverrides(platformId: string, userId: string): Promise<{
  overrides: UserOverridesPayload;
  reason: string;
  expiresAt: string | null;
  updatedAt: string | null;
}> {
  const row = (await db
    .prepare(`SELECT overrides, reason, expires_at, updated_at FROM user_overrides WHERE platform_id = ? AND user_id = ?`)
    .get(platformId, userId)) as { overrides: string; reason: string; expires_at: string | null; updated_at: string } | undefined;

  if (!row) {
    return { overrides: {}, reason: '', expiresAt: null, updatedAt: null };
  }

  if (row.expires_at && new Date(row.expires_at).getTime() <= Date.now()) {
    return { overrides: {}, reason: row.reason, expiresAt: row.expires_at, updatedAt: row.updated_at };
  }

  return {
    overrides: safeJsonParse<UserOverridesPayload>(row.overrides, {}),
    reason: row.reason,
    expiresAt: row.expires_at,
    updatedAt: row.updated_at,
  };
}

function evaluateBoost(
  rates: PlatformRatesConfig,
  userLevel: number,
  layer: 'global' | 'platform'
): { pct: number; label: string; source: 'global' | 'platform' | 'platform_schedule' } {
  const schedule = rates.boostSchedule;
  const nowDay = new Date().getUTCDay();
  const scheduleMatchesDay =
    schedule && (schedule.dayOfWeek === undefined || schedule.dayOfWeek === null || schedule.dayOfWeek === nowDay);
  const meetsLevel = !schedule?.minLevel || userLevel >= schedule.minLevel;

  if (schedule?.enabled && scheduleMatchesDay && meetsLevel && schedule.pct > rates.defaultBoostPct) {
    return {
      pct: schedule.pct,
      label: schedule.label || `${schedule.pct}% PROMO BOOST`,
      source: layer === 'platform' ? 'platform_schedule' : 'global',
    };
  }

  return {
    pct: rates.defaultBoostPct ?? 0,
    label: rates.defaultBoostPct > 0 ? `${rates.defaultBoostPct}% BOOST` : 'NO ACTIVE BOOST',
    source: layer,
  };
}

export async function resolveConfigForUser(platformId: string, userId: string | null, userLevel = 1): Promise<{
  effective: ResolvedUserConfig;
  annotated: {
    boostPct: AnnotatedConfigField<number>;
    referralPct: AnnotatedConfigField<number>;
    payoutMinimums: AnnotatedConfigField<{ paypal: number; bank: number; crypto: number }>;
    displaySettings: Record<string, AnnotatedConfigField<DisplaySettingsMap[string]>>;
  };
  rawOverrides: UserOverridesPayload;
}> {
  const snapshot = await getAdminPlatformConfigSnapshot(platformId);
  const globalCfg = snapshot.global;
  const sparsePlatform = snapshot.platformOverrides;
  const effectivePlatform = snapshot.effectivePlatform;

  const levelGates = await getLevelFeatureGates(platformId);
  const levelBonuses = await getCumulativeLevelBonuses(platformId, userLevel);

  const userOverrideRecord = userId
    ? await getUserOverrides(platformId, userId)
    : { overrides: {} as UserOverridesPayload };
  const overrides = userOverrideRecord.overrides;

  // 1. Boost resolution (Global -> Sparse Platform -> Level Bonuses -> User Override)
  const globalBoost = evaluateBoost(globalCfg.rates, userLevel, 'global');
  const hasPlatformBoostOverride =
    sparsePlatform.rates.defaultBoostPct !== undefined || sparsePlatform.rates.boostSchedule !== undefined;
  const platformBoost = evaluateBoost(
    effectivePlatform.rates,
    userLevel,
    hasPlatformBoostOverride ? 'platform' : 'global'
  );

  const levelAdjustedPct = platformBoost.pct + levelBonuses.boostPctBonus;
  const levelAdjustedLabel =
    levelBonuses.boostPctBonus > 0
      ? platformBoost.pct > 0
        ? `${platformBoost.label} (+${levelBonuses.boostPctBonus}% LVL)`
        : `+${levelBonuses.boostPctBonus}% LVL ${userLevel} BOOST`
      : platformBoost.label;

  let resolvedBoost: ResolvedBoost = {
    pct: levelAdjustedPct,
    label: levelAdjustedLabel,
    source: platformBoost.source,
    globalDefaultPct: globalBoost.pct,
    platformDefaultPct: platformBoost.pct,
  };

  if (typeof overrides.boostPct === 'number' && !Number.isNaN(overrides.boostPct)) {
    resolvedBoost = {
      pct: overrides.boostPct,
      label: `${overrides.boostPct}% VIP OVERRIDE`,
      source: 'user_override',
      globalDefaultPct: globalBoost.pct,
      platformDefaultPct: platformBoost.pct,
    };
  }

  // 2. Display Settings resolution per key (Master Global/Platform -> Level Gates -> User Override)
  const allFeatureKeys = new Set<string>([
    ...Object.keys(effectivePlatform.features),
    ...Array.from(levelGates.keys()),
    ...Object.keys(overrides.displaySettings ?? {}),
  ]);

  const effectiveDisplay: DisplaySettingsMap = {};
  const annotatedDisplay: Record<string, AnnotatedConfigField<DisplaySettingsMap[string]>> = {};

  for (const key of allFeatureKeys) {
    const gVal = globalCfg.features[key] ?? { type: 'display' };
    const pVal = sparsePlatform.features[key];
    const basePlatformVal = pVal ?? gVal;
    const uVal = overrides.displaySettings?.[key];
    const gate = levelGates.get(key);

    let levelGatedVal = basePlatformVal;
    if (basePlatformVal.type === 'display' && gate && userLevel < gate.unlockLevel) {
      levelGatedVal = {
        type: gate.lockedMode,
        unlockRequirement: gate.label || `Unlocks at Level ${gate.unlockLevel}`,
      };
    }

    const finalVal = uVal ?? levelGatedVal;
    const source: AnnotatedConfigField<DisplaySettingsMap[string]>['source'] = uVal
      ? 'user_override'
      : pVal
        ? 'platform'
        : 'global';

    effectiveDisplay[key] = finalVal;
    annotatedDisplay[key] = {
      value: finalVal,
      source,
      globalValue: gVal,
      platformValue: basePlatformVal,
      overrideValue: uVal,
    };
  }

  // 3. Payout minimums & referral % (including cumulative level bonuses)
  const globalMins = globalCfg.rates.payoutMinimums;
  const platformMins = effectivePlatform.rates.payoutMinimums;
  const discountMult = Math.max(0.1, 1 - levelBonuses.payoutMinDiscountPct / 100);
  const levelAdjustedMins = {
    paypal: Math.max(10, Math.round(platformMins.paypal * discountMult)),
    bank: Math.max(10, Math.round(platformMins.bank * discountMult)),
    crypto: Math.max(10, Math.round(platformMins.crypto * discountMult)),
  };

  const effectiveMins = {
    paypal: overrides.payoutMinOverride?.paypal ?? levelAdjustedMins.paypal,
    bank: overrides.payoutMinOverride?.bank ?? levelAdjustedMins.bank,
    crypto: overrides.payoutMinOverride?.crypto ?? levelAdjustedMins.crypto,
  };

  const hasMinOverride =
    overrides.payoutMinOverride &&
    (overrides.payoutMinOverride.paypal !== undefined ||
      overrides.payoutMinOverride.bank !== undefined ||
      overrides.payoutMinOverride.crypto !== undefined);

  const referralPct = Math.min(100, effectivePlatform.rates.referralPct + levelBonuses.referralPctBonus);
  const thirdPartyXp = effectivePlatform.rates.thirdPartyXp ?? { successXp: 25, screenoutXp: 5 };

  return {
    effective: {
      boost: resolvedBoost,
      displaySettings: effectiveDisplay,
      rates: {
        referralPct,
        payoutMinimums: effectiveMins,
        thirdPartyXp,
      },
    },
    annotated: {
      boostPct: {
        value: resolvedBoost.pct,
        source: resolvedBoost.source,
        globalValue: globalBoost.pct,
        platformValue: platformBoost.pct,
        overrideValue: typeof overrides.boostPct === 'number' ? overrides.boostPct : undefined,
      },
      referralPct: {
        value: referralPct,
        source: sparsePlatform.rates.referralPct !== undefined ? 'platform' : 'global',
        globalValue: globalCfg.rates.referralPct,
        platformValue: effectivePlatform.rates.referralPct,
      },
      payoutMinimums: {
        value: effectiveMins,
        source: hasMinOverride ? 'user_override' : sparsePlatform.rates.payoutMinimums !== undefined ? 'platform' : 'global',
        globalValue: globalMins,
        platformValue: platformMins,
        overrideValue: hasMinOverride ? effectiveMins : undefined,
      },
      displaySettings: annotatedDisplay,
    },
    rawOverrides: overrides,
  };
}

