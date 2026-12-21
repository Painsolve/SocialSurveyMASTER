import crypto from 'node:crypto';
import { db } from './db.ts';

export type ModerationWordCategory =
  | 'slur'
  | 'hate'
  | 'profanity'
  | 'sexual'
  | 'harassment'
  | 'impersonation'
  | 'custom';

export type ModerationMatchMode = 'contains' | 'exact';

export const MODERATION_CATEGORIES: ModerationWordCategory[] = [
  'slur',
  'hate',
  'profanity',
  'sexual',
  'harassment',
  'impersonation',
  'custom',
];

export interface BlockedWordRecord {
  id: string;
  term: string;
  category: ModerationWordCategory;
  matchMode: ModerationMatchMode;
  isActive: boolean;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export const USERNAME_REGEX = /^[A-Za-z0-9_]{4,30}$/;

export function validateUsernameFormat(
  raw: unknown
): { ok: true; username: string } | { ok: false; code: string; message: string } {
  if (typeof raw !== 'string') {
    return {
      ok: false,
      code: 'INVALID_USERNAME',
      message: 'Username must be 4–30 characters using only letters, numbers, and underscores.',
    };
  }
  const trimmed = raw.trim();
  if (/\s/.test(trimmed)) {
    return {
      ok: false,
      code: 'INVALID_USERNAME',
      message: 'Username cannot contain spaces. Use underscores (_) instead.',
    };
  }
  if (trimmed.length < 4 || trimmed.length > 30) {
    return {
      ok: false,
      code: 'INVALID_USERNAME',
      message: 'Username must be between 4 and 30 characters.',
    };
  }
  if (!USERNAME_REGEX.test(trimmed)) {
    return {
      ok: false,
      code: 'INVALID_USERNAME',
      message: 'Username can only contain letters, numbers, and underscores (_).',
    };
  }
  return { ok: true, username: trimmed };
}

export const DEFAULT_BLOCKED_WORDS: Array<{
  term: string;
  category: ModerationWordCategory;
  matchMode: ModerationMatchMode;
}> = [
  // Slurs (contains to catch obfuscated or compound usage)
  { term: 'nigger', category: 'slur', matchMode: 'contains' },
  { term: 'nigga', category: 'slur', matchMode: 'contains' },
  { term: 'faggot', category: 'slur', matchMode: 'contains' },
  { term: 'fag', category: 'slur', matchMode: 'exact' },
  { term: 'dyke', category: 'slur', matchMode: 'exact' },
  { term: 'tranny', category: 'slur', matchMode: 'contains' },
  { term: 'retard', category: 'slur', matchMode: 'contains' },
  { term: 'spastic', category: 'slur', matchMode: 'contains' },
  { term: 'spaz', category: 'slur', matchMode: 'exact' },
  { term: 'chink', category: 'slur', matchMode: 'contains' },
  { term: 'gook', category: 'slur', matchMode: 'exact' },
  { term: 'kike', category: 'slur', matchMode: 'contains' },
  { term: 'spic', category: 'slur', matchMode: 'exact' },
  { term: 'wetback', category: 'slur', matchMode: 'contains' },
  { term: 'paki', category: 'slur', matchMode: 'contains' },
  { term: 'coon', category: 'slur', matchMode: 'exact' },
  { term: 'raghead', category: 'slur', matchMode: 'contains' },
  { term: 'towelhead', category: 'slur', matchMode: 'contains' },
  { term: 'beaner', category: 'slur', matchMode: 'contains' },
  { term: 'shemale', category: 'slur', matchMode: 'contains' },
  { term: 'cripple', category: 'slur', matchMode: 'exact' },
  { term: 'mongoloid', category: 'slur', matchMode: 'contains' },

  // Hate / extremism
  { term: 'nazi', category: 'hate', matchMode: 'contains' },
  { term: 'neonazi', category: 'hate', matchMode: 'contains' },
  { term: 'hitler', category: 'hate', matchMode: 'contains' },
  { term: 'whitepower', category: 'hate', matchMode: 'contains' },
  { term: 'whitesupremacy', category: 'hate', matchMode: 'contains' },
  { term: 'kkk', category: 'hate', matchMode: 'exact' },
  { term: 'heil', category: 'hate', matchMode: 'exact' },
  { term: 'holocaust', category: 'hate', matchMode: 'contains' },
  { term: 'genocide', category: 'hate', matchMode: 'contains' },
  { term: 'isis', category: 'hate', matchMode: 'exact' },
  { term: 'alqaeda', category: 'hate', matchMode: 'contains' },

  // Strong profanity
  { term: 'fuck', category: 'profanity', matchMode: 'contains' },
  { term: 'shit', category: 'profanity', matchMode: 'contains' },
  { term: 'bitch', category: 'profanity', matchMode: 'contains' },
  { term: 'cunt', category: 'profanity', matchMode: 'contains' },
  { term: 'bastard', category: 'profanity', matchMode: 'contains' },
  { term: 'wanker', category: 'profanity', matchMode: 'contains' },
  { term: 'wank', category: 'profanity', matchMode: 'exact' },
  { term: 'twat', category: 'profanity', matchMode: 'contains' },
  { term: 'bellend', category: 'profanity', matchMode: 'contains' },
  { term: 'prick', category: 'profanity', matchMode: 'exact' },
  { term: 'dickhead', category: 'profanity', matchMode: 'contains' },
  { term: 'dick', category: 'profanity', matchMode: 'exact' },
  { term: 'asshole', category: 'profanity', matchMode: 'contains' },
  { term: 'arsehole', category: 'profanity', matchMode: 'contains' },
  { term: 'ass', category: 'profanity', matchMode: 'exact' },
  { term: 'arse', category: 'profanity', matchMode: 'exact' },
  { term: 'piss', category: 'profanity', matchMode: 'exact' },
  { term: 'slut', category: 'profanity', matchMode: 'exact' },
  { term: 'whore', category: 'profanity', matchMode: 'contains' },
  { term: 'skank', category: 'profanity', matchMode: 'contains' },
  { term: 'slag', category: 'profanity', matchMode: 'exact' },

  // Explicit sexual
  { term: 'porn', category: 'sexual', matchMode: 'contains' },
  { term: 'pornhub', category: 'sexual', matchMode: 'contains' },
  { term: 'blowjob', category: 'sexual', matchMode: 'contains' },
  { term: 'handjob', category: 'sexual', matchMode: 'contains' },
  { term: 'cum', category: 'sexual', matchMode: 'exact' },
  { term: 'jizz', category: 'sexual', matchMode: 'contains' },
  { term: 'dildo', category: 'sexual', matchMode: 'contains' },
  { term: 'pussy', category: 'sexual', matchMode: 'contains' },
  { term: 'cock', category: 'sexual', matchMode: 'exact' },
  { term: 'penis', category: 'sexual', matchMode: 'exact' },
  { term: 'vagina', category: 'sexual', matchMode: 'exact' },
  { term: 'tits', category: 'sexual', matchMode: 'exact' },
  { term: 'tit', category: 'sexual', matchMode: 'exact' },
  { term: 'boobs', category: 'sexual', matchMode: 'exact' },
  { term: 'onlyfans', category: 'sexual', matchMode: 'contains' },
  { term: 'hentai', category: 'sexual', matchMode: 'contains' },
  { term: 'incest', category: 'sexual', matchMode: 'contains' },
  { term: 'bestiality', category: 'sexual', matchMode: 'contains' },

  // Harassment / severe safety
  { term: 'kys', category: 'harassment', matchMode: 'exact' },
  { term: 'killyourself', category: 'harassment', matchMode: 'contains' },
  { term: 'rape', category: 'harassment', matchMode: 'contains' },
  { term: 'rapist', category: 'harassment', matchMode: 'contains' },
  { term: 'pedo', category: 'harassment', matchMode: 'contains' },
  { term: 'paedo', category: 'harassment', matchMode: 'contains' },
  { term: 'pedophile', category: 'harassment', matchMode: 'contains' },
  { term: 'paedophile', category: 'harassment', matchMode: 'contains' },
  { term: 'molest', category: 'harassment', matchMode: 'contains' },
  { term: 'groomer', category: 'harassment', matchMode: 'contains' },

  // Staff / platform impersonation
  { term: 'admin', category: 'impersonation', matchMode: 'exact' },
  { term: 'administrator', category: 'impersonation', matchMode: 'contains' },
  { term: 'moderator', category: 'impersonation', matchMode: 'contains' },
  { term: 'mod', category: 'impersonation', matchMode: 'exact' },
  { term: 'staff', category: 'impersonation', matchMode: 'exact' },
  { term: 'support', category: 'impersonation', matchMode: 'exact' },
  { term: 'helpdesk', category: 'impersonation', matchMode: 'contains' },
  { term: 'official', category: 'impersonation', matchMode: 'exact' },
  { term: 'socialsurveys', category: 'impersonation', matchMode: 'contains' },
  { term: 'socialsurvey', category: 'impersonation', matchMode: 'contains' },
  { term: 'system', category: 'impersonation', matchMode: 'exact' },
  { term: 'owner', category: 'impersonation', matchMode: 'exact' },
];

function decodeLeetspeak(input: string): string {
  return input
    .toLowerCase()
    .replaceAll('0', 'o')
    .replaceAll('1', 'i')
    .replaceAll('3', 'e')
    .replaceAll('4', 'a')
    .replaceAll('5', 's')
    .replaceAll('7', 't')
    .replaceAll('8', 'b')
    .replaceAll('@', 'a')
    .replaceAll('$', 's');
}

export function normalizeModerationTerm(raw: string): string {
  return decodeLeetspeak(raw.trim()).replace(/[^a-z0-9]/g, '');
}

function buildTextVariants(input: string): {
  rawLower: string;
  compact: string;
  compactDecoded: string;
  segments: Set<string>;
} {
  const rawLower = input.trim().toLowerCase();
  const compact = rawLower.replace(/[^a-z0-9]/g, '');
  const decoded = decodeLeetspeak(rawLower);
  const compactDecoded = decoded.replace(/[^a-z0-9]/g, '');
  const rawParts = rawLower.split(/[_\s-]+/).filter(Boolean);
  const decodedParts = decoded.split(/[_\s-]+/).filter(Boolean);
  const segments = new Set<string>([...rawParts, ...decodedParts, rawLower, decoded]);
  return { rawLower, compact, compactDecoded, segments };
}

function mapBlockedWordRow(row: Record<string, unknown>): BlockedWordRecord {
  const rawCat = String(row.category ?? 'custom');
  const category = (MODERATION_CATEGORIES.includes(rawCat as ModerationWordCategory)
    ? rawCat
    : 'custom') as ModerationWordCategory;
  const matchMode: ModerationMatchMode = row.match_mode === 'exact' ? 'exact' : 'contains';
  return {
    id: String(row.id),
    term: String(row.term),
    category,
    matchMode,
    isActive: Number(row.is_active ?? 1) !== 0,
    createdBy: row.created_by ? String(row.created_by) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at ?? row.created_at),
  };
}

export async function listBlockedWords(options?: {
  search?: string;
  category?: string;
  activeOnly?: boolean;
}): Promise<BlockedWordRecord[]> {
  const clauses: string[] = [];
  const params: unknown[] = [];

  if (options?.activeOnly) {
    clauses.push('is_active = 1');
  }
  if (options?.category && MODERATION_CATEGORIES.includes(options.category as ModerationWordCategory)) {
    clauses.push('category = ?');
    params.push(options.category);
  }
  if (options?.search && options.search.trim()) {
    clauses.push('LOWER(term) LIKE LOWER(?)');
    params.push(`%${options.search.trim()}%`);
  }

  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = (await db
    .prepare(`SELECT * FROM moderation_blocked_words ${whereSql} ORDER BY category ASC, term ASC`)
    .all(...params)) as Record<string, unknown>[];

  return rows.map(mapBlockedWordRow);
}

export interface ModerationCheckResult {
  blocked: boolean;
  match?: {
    id: string;
    term: string;
    category: ModerationWordCategory;
    matchMode: ModerationMatchMode;
  };
}

/**
 * Reusable moderation check against active blocked terms.
 * Currently used for username creation; designed to plug straight into chat/content moderation later.
 */
export async function checkTextAgainstBlocklist(text: string): Promise<ModerationCheckResult> {
  if (!text || !text.trim()) return { blocked: false };
  const terms = await listBlockedWords({ activeOnly: true });
  if (terms.length === 0) return { blocked: false };

  const variants = buildTextVariants(text);

  for (const rule of terms) {
    const cleanRule = rule.term.trim().toLowerCase();
    const compactRule = cleanRule.replace(/[^a-z0-9]/g, '');
    if (!compactRule) continue;

    if (rule.matchMode === 'exact') {
      if (variants.segments.has(cleanRule) || variants.segments.has(compactRule)) {
        return {
          blocked: true,
          match: {
            id: rule.id,
            term: rule.term,
            category: rule.category,
            matchMode: rule.matchMode,
          },
        };
      }
      // Also catch exact username match when underscores are stripped (e.g. "a_d_m_i_n" or "ad_min")
      if (variants.compact === compactRule || variants.compactDecoded === compactRule) {
        return {
          blocked: true,
          match: {
            id: rule.id,
            term: rule.term,
            category: rule.category,
            matchMode: rule.matchMode,
          },
        };
      }
    } else {
      if (
        variants.rawLower.includes(cleanRule) ||
        variants.compact.includes(compactRule) ||
        variants.compactDecoded.includes(compactRule)
      ) {
        return {
          blocked: true,
          match: {
            id: rule.id,
            term: rule.term,
            category: rule.category,
            matchMode: rule.matchMode,
          },
        };
      }
    }
  }

  return { blocked: false };
}

export async function createBlockedWords(params: {
  terms: string[];
  category?: ModerationWordCategory;
  matchMode?: ModerationMatchMode;
  createdBy?: string | null;
}): Promise<{ added: BlockedWordRecord[]; skippedDuplicates: string[] }> {
  const category: ModerationWordCategory =
    params.category && MODERATION_CATEGORIES.includes(params.category) ? params.category : 'custom';
  const matchMode: ModerationMatchMode = params.matchMode === 'exact' ? 'exact' : 'contains';
  const now = new Date().toISOString();

  const added: BlockedWordRecord[] = [];
  const skippedDuplicates: string[] = [];
  const seen = new Set<string>();

  for (const raw of params.terms) {
    const clean = raw.trim().toLowerCase().slice(0, 80);
    if (!clean || clean.length < 2 || seen.has(clean)) continue;
    seen.add(clean);

    const existing = await db
      .prepare(`SELECT id FROM moderation_blocked_words WHERE LOWER(term) = LOWER(?)`)
      .get(clean);
    if (existing) {
      skippedDuplicates.push(clean);
      continue;
    }

    const id = crypto.randomUUID();
    await db
      .prepare(
        `INSERT INTO moderation_blocked_words (id, term, category, match_mode, is_active, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, 1, ?, ?, ?)`
      )
      .run(id, clean, category, matchMode, params.createdBy ?? null, now, now);

    added.push({
      id,
      term: clean,
      category,
      matchMode,
      isActive: true,
      createdBy: params.createdBy ?? null,
      createdAt: now,
      updatedAt: now,
    });
  }

  return { added, skippedDuplicates };
}

export async function updateBlockedWord(
  id: string,
  patch: {
    term?: string;
    category?: ModerationWordCategory;
    matchMode?: ModerationMatchMode;
    isActive?: boolean;
  }
): Promise<BlockedWordRecord | null> {
  const existing = (await db
    .prepare(`SELECT * FROM moderation_blocked_words WHERE id = ?`)
    .get(id)) as Record<string, unknown> | undefined;
  if (!existing) return null;

  const nextTerm =
    typeof patch.term === 'string' && patch.term.trim().length >= 2
      ? patch.term.trim().toLowerCase().slice(0, 80)
      : String(existing.term);
  const nextCategory: ModerationWordCategory =
    patch.category && MODERATION_CATEGORIES.includes(patch.category)
      ? patch.category
      : (String(existing.category) as ModerationWordCategory);
  const nextMatchMode: ModerationMatchMode =
    patch.matchMode === 'exact' || patch.matchMode === 'contains'
      ? patch.matchMode
      : existing.match_mode === 'exact'
        ? 'exact'
        : 'contains';
  const nextActive = typeof patch.isActive === 'boolean' ? (patch.isActive ? 1 : 0) : Number(existing.is_active ?? 1);
  const now = new Date().toISOString();

  await db
    .prepare(
      `UPDATE moderation_blocked_words
       SET term = ?, category = ?, match_mode = ?, is_active = ?, updated_at = ?
       WHERE id = ?`
    )
    .run(nextTerm, nextCategory, nextMatchMode, nextActive, now, id);

  const updated = (await db
    .prepare(`SELECT * FROM moderation_blocked_words WHERE id = ?`)
    .get(id)) as Record<string, unknown>;
  return mapBlockedWordRow(updated);
}

export async function deleteBlockedWord(id: string): Promise<boolean> {
  const result = await db.prepare(`DELETE FROM moderation_blocked_words WHERE id = ?`).run(id);
  return Number(result.changes ?? 0) > 0;
}
