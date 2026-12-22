import crypto from 'node:crypto';
import type { Request } from 'express';
import type { StaffClaims, UserClaims } from './types.ts';

// Runtime-safe JWT signing key: reads from env or generates an ephemeral 32-byte key in memory
const hasConfiguredJwtSecret = Boolean(process.env.JWT_SECRET && process.env.JWT_SECRET.trim().length >= 16);
if (!hasConfiguredJwtSecret && process.env.APP_ENV && process.env.APP_ENV.trim().toLowerCase() !== 'local') {
  console.warn(
    `[security] JWT_SECRET is unset or shorter than 16 chars in APP_ENV=${process.env.APP_ENV}. Ephemeral signing key generated — restarts will invalidate sessions and break decryption of stored platform API keys.`
  );
}
const JWT_SIGNING_SECRET = hasConfiguredJwtSecret
  ? process.env.JWT_SECRET!.trim()
  : crypto.randomBytes(32).toString('hex');

export function assertProductionSecurityConfig(): void {
  const appEnv = process.env.APP_ENV?.trim().toLowerCase() || 'local';
  if (appEnv === 'live') {
    if (!hasConfiguredJwtSecret) {
      throw new Error(
        'JWT_SECRET (>= 16 chars) is required when APP_ENV=live so sessions and encrypted platform secrets persist across restarts.'
      );
    }
    if (!process.env.DATABASE_URL?.trim()) {
      throw new Error(
        'DATABASE_URL is required when APP_ENV=live. Refusing to fall back to embedded SQLite in live mode.'
      );
    }
  }
}

const MASTER_KEY_MATERIAL = process.env.PLATFORM_KEY_MASTER_SECRET?.trim() || `${JWT_SIGNING_SECRET}:platform_key_master`;
const IP_SALT_MATERIAL = process.env.IP_HASH_SALT?.trim() || `${JWT_SIGNING_SECRET}:ip_hash_salt`;

function deriveAesKey(): Buffer {
  return crypto.createHash('sha256').update(MASTER_KEY_MATERIAL).digest();
}

export function encryptPlatformSecret(plaintext: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', deriveAesKey(), iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${iv.toString('hex')}.${authTag.toString('hex')}.${encrypted.toString('hex')}`;
}

export function decryptPlatformSecret(encoded: string): string | null {
  try {
    const parts = encoded.split('.');
    if (parts.length !== 3) return null;
    const [ivHex, tagHex, dataHex] = parts;
    const decipher = crypto.createDecipheriv('aes-256-gcm', deriveAesKey(), Buffer.from(ivHex, 'hex'));
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    const decrypted = Buffer.concat([decipher.update(Buffer.from(dataHex, 'hex')), decipher.final()]);
    return decrypted.toString('utf8');
  } catch {
    return null;
  }
}

export function computeGatewayHmac(params: {
  secret: string;
  method: string;
  pathWithQuery: string;
  timestamp: string;
  nonce: string;
  rawBody?: string;
}): string {
  const bodyHash = sha256Hex(params.rawBody ?? '');
  const canonical = `${params.method.toUpperCase()}\n${params.pathWithQuery}\n${params.timestamp}\n${params.nonce}\n${bodyHash}`;
  return crypto.createHmac('sha256', params.secret).update(canonical).digest('hex');
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  const keyBuf = Buffer.from(keyHex, 'hex');
  const derivedBuf = crypto.scryptSync(password, salt, 64);
  if (keyBuf.length !== derivedBuf.length) return false;
  return crypto.timingSafeEqual(keyBuf, derivedBuf);
}

export function timingSafeSecretEquals(provided: string, expected: string): boolean {
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function base64UrlEncode(input: Buffer | string): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function base64UrlDecode(input: string): string {
  let padded = input.replace(/-/g, '+').replace(/_/g, '/');
  while (padded.length % 4 !== 0) padded += '=';
  return Buffer.from(padded, 'base64').toString('utf8');
}

export function signJwt(payload: Omit<UserClaims, 'exp'> | Omit<StaffClaims, 'exp'>, ttlSeconds = 60 * 60 * 8): string {
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const nowMs = Date.now();
  const nowSec = Math.floor(nowMs / 1000);
  const exp = nowSec + ttlSeconds;
  const body = base64UrlEncode(JSON.stringify({ iat: nowSec, iatMs: nowMs, ...payload, exp }));
  const signature = base64UrlEncode(
    crypto.createHmac('sha256', JWT_SIGNING_SECRET).update(`${header}.${body}`).digest()
  );
  return `${header}.${body}.${signature}`;
}

export function verifyJwt<T extends { exp: number }>(token: string): T | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [header, body, sig] = parts;
    const expectedSig = base64UrlEncode(
      crypto.createHmac('sha256', JWT_SIGNING_SECRET).update(`${header}.${body}`).digest()
    );
    const sigBuf = Buffer.from(sig, 'utf8');
    const expBuf = Buffer.from(expectedSig, 'utf8');
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }
    const decoded = JSON.parse(base64UrlDecode(body)) as T;
    if (!decoded.exp || decoded.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}

export function verifyCpxSignature(transId: string, providedHash: string): boolean {
  const secret = process.env.CPX_POSTBACK_SECRET?.trim();
  if (!secret) return false;
  // CPX Research hash = md5(trans_id + '-' + secret)
  const expected = crypto.createHash('md5').update(`${transId}-${secret}`).digest('hex');
  return timingSafeSecretEquals(providedHash.toLowerCase(), expected.toLowerCase());
}

export function maskDestination(method: 'paypal' | 'bank' | 'crypto', raw: string): string {
  const trimmed = raw.trim();
  if (method === 'paypal' && trimmed.includes('@')) {
    const [local, domain] = trimmed.split('@');
    const visible = local.slice(0, 2);
    return `${visible}***@${domain}`;
  }
  if (trimmed.length <= 6) return '***';
  return `${trimmed.slice(0, 3)}***${trimmed.slice(-3)}`;
}

export function isValidHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function normalizeClientIp(rawIp: string): string {
  let ip = rawIp.trim();
  if (ip.includes(',')) {
    ip = ip.split(',')[0].trim();
  }
  if (ip.startsWith('::ffff:')) {
    ip = ip.slice(7);
  }
  return ip;
}

export function computeIpSubnet(ip: string): string {
  const clean = normalizeClientIp(ip);
  if (!clean) return '';
  if (clean.includes('.')) {
    const parts = clean.split('.');
    if (parts.length === 4) {
      return `${parts[0]}.${parts[1]}.${parts[2]}.0/24`;
    }
  }
  if (clean.includes(':')) {
    const parts = clean.split(':').filter(Boolean);
    return `${parts.slice(0, 3).join(':')}::/48`;
  }
  return clean;
}

export function hashIp(ip: string): string {
  const clean = normalizeClientIp(ip);
  if (!clean) return '';
  return crypto.createHmac('sha256', IP_SALT_MATERIAL).update(clean).digest('hex');
}

export function hashDeviceFingerprint(rawFingerprint: string, userAgent: string): string {
  const clean = rawFingerprint.trim();
  if (!clean) return '';
  return crypto.createHmac('sha256', IP_SALT_MATERIAL).update(`${clean}|${userAgent.slice(0, 120)}`).digest('hex');
}

export interface ClientTelemetry {
  ipAddress: string;
  ipHash: string;
  ipSubnet: string;
  countryCode: string;
  userAgent: string;
  deviceHash: string;
  timezone: string;
}

export function extractClientTelemetry(req: Request): ClientTelemetry {
  // Respect Express trust proxy (req.ip resolves first hop when trust proxy = 1)
  const rawForwarded = typeof req.headers['cf-connecting-ip'] === 'string'
    ? req.headers['cf-connecting-ip']
    : req.ip || (typeof req.headers['x-forwarded-for'] === 'string' ? req.headers['x-forwarded-for'] : '') || req.socket?.remoteAddress || '';

  const ipAddress = normalizeClientIp(rawForwarded);
  const ipHash = hashIp(ipAddress);
  const ipSubnet = computeIpSubnet(ipAddress);
  const userAgent = String(req.headers['user-agent'] ?? '').slice(0, 300);

  const rawCountry = String(req.headers['cf-ipcountry'] ?? req.headers['x-country-code'] ?? '').trim().toUpperCase();
  const countryCode = /^[A-Z]{2}$/.test(rawCountry) ? rawCountry : '';

  const bodyObj = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
  const rawDevice = String(
    req.headers['x-device-fingerprint'] ?? bodyObj.deviceFingerprint ?? ''
  ).trim().slice(0, 128);
  const deviceHash = rawDevice ? hashDeviceFingerprint(rawDevice, userAgent) : '';

  const rawTz = String(req.headers['x-timezone'] ?? bodyObj.timezone ?? '').trim().slice(0, 64);

  return {
    ipAddress,
    ipHash,
    ipSubnet,
    countryCode,
    userAgent,
    deviceHash,
    timezone: rawTz,
  };
}

export async function verifyTurnstileToken(
  token: string | undefined,
  remoteIp: string
): Promise<{ ok: boolean; skipped?: boolean; reason?: string }> {
  const secret = process.env.TURNSTILE_SECRET_KEY?.trim();
  if (!secret) {
    return { ok: true, skipped: true };
  }
  if (!token || typeof token !== 'string' || !token.trim()) {
    return { ok: false, reason: 'Missing Turnstile verification challenge token.' };
  }

  try {
    const form = new URLSearchParams();
    form.set('secret', secret);
    form.set('response', token.trim());
    if (remoteIp) form.set('remoteip', remoteIp);

    const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    });
    const json = (await response.json()) as { success?: boolean; 'error-codes'?: string[] };
    if (!json.success) {
      return {
        ok: false,
        reason: `Turnstile challenge failed (${(json['error-codes'] ?? []).join(', ') || 'invalid_token'}).`,
      };
    }
    return { ok: true };
  } catch {
    return { ok: false, reason: 'Unable to reach Turnstile verification service.' };
  }
}

