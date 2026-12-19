export type AppEnv = 'local' | 'test' | 'live';

export function getAppEnv(): AppEnv {
  const raw = process.env.APP_ENV?.trim().toLowerCase();
  if (raw === 'live') return 'live';
  if (raw === 'test') return 'test';
  return 'local';
}

export function isLiveEnv(): boolean {
  return getAppEnv() === 'live';
}

export function isDevSeedsEnabled(): boolean {
  if (isLiveEnv()) {
    return false;
  }
  const flag = process.env.ALLOW_DEV_SEEDS?.trim().toLowerCase();
  if (flag === 'false' || flag === '0' || flag === 'no') {
    return false;
  }
  return true;
}

export function isMirrorExportAllowed(): boolean {
  return !isLiveEnv();
}

export interface MirrorConfig {
  configured: boolean;
  url: string | null;
  targetHost: string | null;
  hasSecret: boolean;
  secretValid: boolean;
}

export function getMirrorConfig(): MirrorConfig {
  const rawUrl = process.env.TEST_DB_MIRROR_URL?.trim() || '';
  const secret = process.env.MIRROR_SYNC_SECRET?.trim() || '';
  const hasSecret = secret.length > 0;
  const secretValid = secret.length >= 16;

  if (!rawUrl) {
    return {
      configured: false,
      url: null,
      targetHost: null,
      hasSecret,
      secretValid,
    };
  }

  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return {
        configured: true,
        url: null,
        targetHost: null,
        hasSecret,
        secretValid,
      };
    }
    return {
      configured: true,
      url: parsed.origin,
      targetHost: parsed.host,
      hasSecret,
      secretValid,
    };
  } catch {
    return {
      configured: true,
      url: null,
      targetHost: null,
      hasSecret,
      secretValid,
    };
  }
}

export type DatabaseEngine = 'postgres' | 'sqlite';

export function getDatabaseEngine(): DatabaseEngine {
  return process.env.DATABASE_URL?.trim() ? 'postgres' : 'sqlite';
}

export function getRuntimeEnvSummary() {
  const mirror = getMirrorConfig();
  return {
    appEnv: getAppEnv(),
    devSeedsEnabled: isDevSeedsEnabled(),
    mirrorExportAllowed: isMirrorExportAllowed(),
    databaseEngine: getDatabaseEngine(),
    mirrorConfig: {
      configured: mirror.configured,
      targetHost: mirror.targetHost,
      hasSecret: mirror.hasSecret,
    },
  };
}
