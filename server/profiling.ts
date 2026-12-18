import type { StructuredDemographics, SurveyTargetingRules } from './types.ts';

export const VALID_GENDERS = new Set([
  'male',
  'female',
  'non_binary',
  'prefer_not_to_say',
  '',
]);

export const VALID_LANGUAGES = new Set([
  'en',
  'es',
  'fr',
  'de',
  'pt',
  'it',
  'nl',
  'other',
  '',
]);

export const VALID_EDUCATION_LEVELS = new Set([
  'secondary',
  'vocational',
  'college',
  'bachelors',
  'masters',
  'doctorate',
  'prefer_not_to_say',
  '',
]);

export const VALID_EMPLOYMENT_STATUSES = new Set([
  'employed_full_time',
  'employed_part_time',
  'self_employed',
  'student',
  'unemployed',
  'retired',
  'homemaker',
  'prefer_not_to_say',
  '',
]);

export const VALID_INCOME_BANDS = new Set([
  'under_20k',
  '20k_40k',
  '40k_75k',
  '75k_120k',
  '120k_plus',
  'prefer_not_to_say',
  'Not set',
  'Prefer not to say',
  '',
]);

export function defaultStructuredDemographics(): StructuredDemographics {
  return {
    countryCode: '',
    postalPrefix: '',
    birthYear: null,
    gender: '',
    language: 'en',
    educationLevel: '',
    employmentStatus: '',
    industry: '',
    householdIncomeBand: '',
    householdSize: null,
    hasChildren: null,
    interests: [],
    income: 'Prefer not to say',
    hobbies: [],
    profileUpdatedAt: null,
  };
}

export function parseDemographics(raw: unknown): StructuredDemographics {
  const base = defaultStructuredDemographics();
  let obj: Record<string, unknown> = {};

  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        obj = parsed as Record<string, unknown>;
      }
    } catch {
      obj = {};
    }
  } else if (raw && typeof raw === 'object') {
    obj = raw as Record<string, unknown>;
  }

  const legacyHobbies = Array.isArray(obj.hobbies)
    ? obj.hobbies.map((v) => String(v).trim()).filter(Boolean).slice(0, 15)
    : [];
  const rawInterests = Array.isArray(obj.interests)
    ? obj.interests.map((v) => String(v).trim()).filter(Boolean).slice(0, 15)
    : legacyHobbies;

  const rawBirthYear = obj.birthYear !== undefined && obj.birthYear !== null && obj.birthYear !== ''
    ? Math.trunc(Number(obj.birthYear))
    : null;
  const currentYear = new Date().getUTCFullYear();
  const birthYear = rawBirthYear !== null && Number.isFinite(rawBirthYear) && rawBirthYear >= 1920 && rawBirthYear <= currentYear - 13
    ? rawBirthYear
    : null;

  const rawHouseSize = obj.householdSize !== undefined && obj.householdSize !== null && obj.householdSize !== ''
    ? Math.trunc(Number(obj.householdSize))
    : null;
  const householdSize = rawHouseSize !== null && Number.isFinite(rawHouseSize) && rawHouseSize >= 1 && rawHouseSize <= 20
    ? rawHouseSize
    : null;

  const hasChildren = typeof obj.hasChildren === 'boolean' ? obj.hasChildren : null;

  const householdIncomeBand = typeof obj.householdIncomeBand === 'string'
    ? obj.householdIncomeBand.trim()
    : typeof obj.income === 'string' && obj.income !== 'Not set' && obj.income !== 'Prefer not to say'
      ? obj.income.trim()
      : '';

  return {
    countryCode: typeof obj.countryCode === 'string' ? obj.countryCode.trim().toUpperCase().slice(0, 2) : base.countryCode,
    postalPrefix: typeof obj.postalPrefix === 'string' ? obj.postalPrefix.trim().toUpperCase().slice(0, 12) : base.postalPrefix,
    birthYear,
    gender: typeof obj.gender === 'string' ? obj.gender.trim() : base.gender,
    language: typeof obj.language === 'string' && obj.language.trim() ? obj.language.trim().toLowerCase() : base.language,
    educationLevel: typeof obj.educationLevel === 'string' ? obj.educationLevel.trim() : base.educationLevel,
    employmentStatus: typeof obj.employmentStatus === 'string' ? obj.employmentStatus.trim() : base.employmentStatus,
    industry: typeof obj.industry === 'string' ? obj.industry.trim().slice(0, 64) : base.industry,
    householdIncomeBand,
    householdSize,
    hasChildren,
    interests: rawInterests,
    income: householdIncomeBand || (typeof obj.income === 'string' ? obj.income : base.income),
    hobbies: rawInterests,
    profileUpdatedAt: typeof obj.profileUpdatedAt === 'string' ? obj.profileUpdatedAt : null,
  };
}

export function computeProfileCompleteness(demo: StructuredDemographics): number {
  let score = 0;
  if (/^[A-Z]{2}$/.test(demo.countryCode)) score += 10;
  if (demo.postalPrefix.length >= 2) score += 10;
  if (demo.birthYear !== null) score += 15;
  if (demo.gender && demo.gender !== '') score += 10;
  if (demo.language && demo.language !== '') score += 5;
  if (demo.educationLevel && demo.educationLevel !== '') score += 10;
  if (demo.employmentStatus && demo.employmentStatus !== '') score += 10;
  if (demo.householdIncomeBand && demo.householdIncomeBand !== '' && demo.householdIncomeBand !== 'Not set') score += 10;
  if (demo.householdSize !== null || demo.hasChildren !== null) score += 10;
  if (demo.interests.length > 0) score += 10;
  return Math.min(100, score);
}

export function validateAndMergeDemographics(
  prevRaw: unknown,
  patchRaw: unknown
): { data: StructuredDemographics; completenessPct: number } | { error: { code: string; message: string } } {
  const prev = parseDemographics(prevRaw);
  const patch = (patchRaw && typeof patchRaw === 'object' ? patchRaw : {}) as Record<string, unknown>;

  const next = { ...prev };

  if (patch.countryCode !== undefined) {
    const cc = String(patch.countryCode ?? '').trim().toUpperCase();
    if (cc !== '' && !/^[A-Z]{2}$/.test(cc)) {
      return { error: { code: 'INVALID_COUNTRY', message: 'Country code must be a 2-letter ISO code (e.g. GB, US).' } };
    }
    next.countryCode = cc;
  }

  if (patch.postalPrefix !== undefined) {
    next.postalPrefix = String(patch.postalPrefix ?? '').trim().toUpperCase().slice(0, 12);
  }

  if (patch.birthYear !== undefined) {
    if (patch.birthYear === null || patch.birthYear === '') {
      next.birthYear = null;
    } else {
      const yr = Math.trunc(Number(patch.birthYear));
      const maxYr = new Date().getUTCFullYear() - 13;
      if (!Number.isFinite(yr) || yr < 1920 || yr > maxYr) {
        return { error: { code: 'INVALID_BIRTH_YEAR', message: `Birth year must be between 1920 and ${maxYr}.` } };
      }
      next.birthYear = yr;
    }
  }

  if (patch.gender !== undefined) {
    const g = String(patch.gender ?? '').trim();
    if (!VALID_GENDERS.has(g)) {
      return { error: { code: 'INVALID_GENDER', message: 'Invalid gender selection.' } };
    }
    next.gender = g;
  }

  if (patch.language !== undefined) {
    const lang = String(patch.language ?? '').trim().toLowerCase();
    if (!VALID_LANGUAGES.has(lang)) {
      return { error: { code: 'INVALID_LANGUAGE', message: 'Invalid language code.' } };
    }
    next.language = lang || 'en';
  }

  if (patch.educationLevel !== undefined) {
    const edu = String(patch.educationLevel ?? '').trim();
    if (!VALID_EDUCATION_LEVELS.has(edu)) {
      return { error: { code: 'INVALID_EDUCATION', message: 'Invalid education level.' } };
    }
    next.educationLevel = edu;
  }

  if (patch.employmentStatus !== undefined) {
    const emp = String(patch.employmentStatus ?? '').trim();
    if (!VALID_EMPLOYMENT_STATUSES.has(emp)) {
      return { error: { code: 'INVALID_EMPLOYMENT', message: 'Invalid employment status.' } };
    }
    next.employmentStatus = emp;
  }

  if (patch.industry !== undefined) {
    next.industry = String(patch.industry ?? '').trim().slice(0, 64);
  }

  if (patch.householdIncomeBand !== undefined) {
    const band = String(patch.householdIncomeBand ?? '').trim();
    if (!VALID_INCOME_BANDS.has(band)) {
      return { error: { code: 'INVALID_INCOME_BAND', message: 'Invalid household income band.' } };
    }
    next.householdIncomeBand = band;
    next.income = band || 'Prefer not to say';
  } else if (patch.income !== undefined) {
    const inc = String(patch.income ?? '').trim().slice(0, 48);
    next.income = inc || 'Prefer not to say';
    if (VALID_INCOME_BANDS.has(inc)) {
      next.householdIncomeBand = inc;
    }
  }

  if (patch.householdSize !== undefined) {
    if (patch.householdSize === null || patch.householdSize === '') {
      next.householdSize = null;
    } else {
      const hs = Math.trunc(Number(patch.householdSize));
      if (!Number.isFinite(hs) || hs < 1 || hs > 20) {
        return { error: { code: 'INVALID_HOUSEHOLD_SIZE', message: 'Household size must be between 1 and 20.' } };
      }
      next.householdSize = hs;
    }
  }

  if (patch.hasChildren !== undefined) {
    next.hasChildren = patch.hasChildren === null || patch.hasChildren === '' ? null : Boolean(patch.hasChildren);
  }

  if (patch.interests !== undefined) {
    next.interests = Array.isArray(patch.interests)
      ? patch.interests.map((x) => String(x).trim()).filter(Boolean).slice(0, 15)
      : [];
    next.hobbies = next.interests;
  } else if (patch.hobbies !== undefined) {
    next.hobbies = Array.isArray(patch.hobbies)
      ? patch.hobbies.map((x) => String(x).trim()).filter(Boolean).slice(0, 15)
      : [];
    next.interests = next.hobbies;
  }

  next.profileUpdatedAt = new Date().toISOString();
  const completenessPct = computeProfileCompleteness(next);

  return { data: next, completenessPct };
}

export function parseSurveyTargeting(raw: unknown): SurveyTargetingRules {
  if (!raw) return {};
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!parsed || typeof parsed !== 'object') return {};
    return parsed as SurveyTargetingRules;
  } catch {
    return {};
  }
}

export function evaluateSurveyForUser(params: {
  surveyRow: Record<string, unknown>;
  demographics: StructuredDemographics;
  completenessPct: number;
  riskScore: number;
  boostPct: number;
}): {
  eligible: boolean;
  matchScore: number;
  inactivityReason?: string;
  survey: {
    id: string;
    title: string;
    baseReward: number;
    reward: number;
    boostPct: number;
    exp: number;
    time: string;
    rating: number;
    launchUrl: string | null;
    matchScore: number;
    targetingTags: string[];
  };
} {
  const { surveyRow, demographics, completenessPct, riskScore, boostPct } = params;
  const rules = parseSurveyTargeting(surveyRow.targeting_rules);
  const currentYear = new Date().getUTCFullYear();
  const userAge = demographics.birthYear ? currentYear - demographics.birthYear : null;

  let eligible = true;
  let inactivityReason: string | undefined;

  if (typeof rules.maxRiskScore === 'number' && riskScore > rules.maxRiskScore) {
    eligible = false;
    inactivityReason = 'Risk score exceeds survey limit.';
  }

  if (eligible && typeof rules.minProfileCompleteness === 'number' && completenessPct < rules.minProfileCompleteness) {
    eligible = false;
    inactivityReason = `Requires ${rules.minProfileCompleteness}% profile completion.`;
  }

  if (eligible && Array.isArray(rules.countries) && rules.countries.length > 0) {
    const allowed = rules.countries.map((c) => c.toUpperCase());
    if (!demographics.countryCode || !allowed.includes(demographics.countryCode.toUpperCase())) {
      eligible = false;
      inactivityReason = `Restricted to ${allowed.join(', ')}`;
    }
  }

  if (eligible && (typeof rules.minAge === 'number' || typeof rules.maxAge === 'number')) {
    if (userAge === null) {
      eligible = false;
      inactivityReason = 'Birth year required in profile.';
    } else {
      if (typeof rules.minAge === 'number' && userAge < rules.minAge) eligible = false;
      if (typeof rules.maxAge === 'number' && userAge > rules.maxAge) eligible = false;
    }
  }

  if (eligible && Array.isArray(rules.genders) && rules.genders.length > 0) {
    if (!demographics.gender || !rules.genders.includes(demographics.gender)) {
      eligible = false;
    }
  }

  if (eligible && Array.isArray(rules.employmentStatuses) && rules.employmentStatuses.length > 0) {
    if (!demographics.employmentStatus || !rules.employmentStatuses.includes(demographics.employmentStatus)) {
      eligible = false;
    }
  }

  // Compute match optimization score (0-100) for ranking surveys
  let matchScore = 50 + Math.round(completenessPct * 0.3);
  const preferred = Array.isArray(rules.preferredInterests)
    ? rules.preferredInterests.map((i) => i.toLowerCase())
    : [];
  const userInterests = demographics.interests.map((i) => i.toLowerCase());
  const overlapCount = preferred.filter((p) => userInterests.some((u) => u.includes(p) || p.includes(u))).length;
  matchScore = Math.min(100, matchScore + overlapCount * 15);

  const targetingTags: string[] = [];
  if (Array.isArray(rules.countries) && rules.countries.length > 0) {
    targetingTags.push(rules.countries.join('/'));
  }
  if (typeof rules.minProfileCompleteness === 'number' && rules.minProfileCompleteness > 0) {
    targetingTags.push(`${rules.minProfileCompleteness}%+ Profile`);
  }
  if (preferred.length > 0) {
    targetingTags.push(...preferred.slice(0, 2));
  }

  const baseReward = Number(surveyRow.base_reward);
  const reward = Math.round(baseReward * (1 + boostPct / 100));

  return {
    eligible,
    matchScore,
    inactivityReason,
    survey: {
      id: String(surveyRow.id),
      title: String(surveyRow.title),
      baseReward,
      reward,
      boostPct,
      exp: Number(surveyRow.base_exp),
      time: `${surveyRow.estimated_minutes}m`,
      rating: Number(surveyRow.rating),
      launchUrl: surveyRow.launch_url ? String(surveyRow.launch_url) : null,
      matchScore,
      targetingTags,
    },
  };
}
