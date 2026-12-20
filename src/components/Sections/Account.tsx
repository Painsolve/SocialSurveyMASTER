import { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import {
  User,
  Mail,
  MapPin,
  DollarSign,
  Gamepad2,
  Copy,
  Edit3,
  Briefcase,
  GraduationCap,
  Users,
  Calendar,
  Globe,
  Sparkles,
} from 'lucide-react';
import { ApiError, dataService, UserProfile } from '../../services/dataService';
import { RESPONSES } from '../../constants';
import type { LedgerEntry } from '../../types';
import DisplayWrapper from '../DisplayWrapper';
import FloatingSaveBar from '../FloatingSaveBar';

interface AccountProps {
  user: UserProfile | null;
  isActive?: boolean;
  onUserUpdated: (user: UserProfile) => void;
  onNotify: (message: string, type?: 'success' | 'info' | 'error') => void;
  previewLedger?: LedgerEntry[];
}

const COUNTRY_OPTIONS = [
  { value: '', label: 'Select country' },
  { value: 'GB', label: 'United Kingdom (GB)' },
  { value: 'US', label: 'United States (US)' },
  { value: 'CA', label: 'Canada (CA)' },
  { value: 'AU', label: 'Australia (AU)' },
  { value: 'IE', label: 'Ireland (IE)' },
  { value: 'DE', label: 'Germany (DE)' },
  { value: 'FR', label: 'France (FR)' },
  { value: 'NL', label: 'Netherlands (NL)' },
  { value: 'ES', label: 'Spain (ES)' },
  { value: 'IT', label: 'Italy (IT)' },
  { value: 'PT', label: 'Portugal (PT)' },
];

const GENDER_OPTIONS = [
  { value: '', label: 'Not set' },
  { value: 'female', label: 'Female' },
  { value: 'male', label: 'Male' },
  { value: 'non_binary', label: 'Non-binary' },
  { value: 'prefer_not_to_say', label: 'Prefer not to say' },
];

const LANGUAGE_OPTIONS = [
  { value: 'en', label: 'English' },
  { value: 'es', label: 'Spanish' },
  { value: 'fr', label: 'French' },
  { value: 'de', label: 'German' },
  { value: 'pt', label: 'Portuguese' },
  { value: 'it', label: 'Italian' },
  { value: 'nl', label: 'Dutch' },
  { value: 'other', label: 'Other' },
];

const EDUCATION_OPTIONS = [
  { value: '', label: 'Not set' },
  { value: 'secondary', label: 'Secondary / High School' },
  { value: 'vocational', label: 'Vocational / Trade' },
  { value: 'college', label: 'Some College / Associate' },
  { value: 'bachelors', label: "Bachelor's Degree" },
  { value: 'masters', label: "Master's Degree" },
  { value: 'doctorate', label: 'Doctorate / PhD' },
  { value: 'prefer_not_to_say', label: 'Prefer not to say' },
];

const EMPLOYMENT_OPTIONS = [
  { value: '', label: 'Not set' },
  { value: 'employed_full_time', label: 'Employed Full-Time' },
  { value: 'employed_part_time', label: 'Employed Part-Time' },
  { value: 'self_employed', label: 'Self-Employed / Freelance' },
  { value: 'student', label: 'Student' },
  { value: 'homemaker', label: 'Homemaker' },
  { value: 'retired', label: 'Retired' },
  { value: 'unemployed', label: 'Unemployed' },
  { value: 'prefer_not_to_say', label: 'Prefer not to say' },
];

const INCOME_BAND_OPTIONS = [
  { value: '', label: 'Not set' },
  { value: 'under_20k', label: 'Under 20k' },
  { value: '20k_40k', label: '20k – 40k' },
  { value: '40k_75k', label: '40k – 75k' },
  { value: '75k_120k', label: '75k – 120k' },
  { value: '120k_plus', label: '120k+' },
  { value: 'prefer_not_to_say', label: 'Prefer not to say' },
];

const SUGGESTED_INTERESTS = [
  'gaming',
  'technology',
  'finance',
  'shopping',
  'travel',
  'fitness',
  'streaming',
  'automotive',
  'food',
  'parenting',
];

function formatOptionLabel(options: Array<{ value: string; label: string }>, value?: string | null): string {
  if (!value) return 'Not set';
  return options.find((o) => o.value === value)?.label ?? value.replace(/_/g, ' ');
}

export default function Account({ user, isActive = true, onUserUpdated, onNotify, previewLedger }: AccountProps) {
  const [editing, setEditing] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [location, setLocation] = useState('');

  // Structured research demographics
  const [countryCode, setCountryCode] = useState('');
  const [postalPrefix, setPostalPrefix] = useState('');
  const [birthYear, setBirthYear] = useState('');
  const [gender, setGender] = useState('');
  const [language, setLanguage] = useState('en');
  const [educationLevel, setEducationLevel] = useState('');
  const [employmentStatus, setEmploymentStatus] = useState('');
  const [industry, setIndustry] = useState('');
  const [householdIncomeBand, setHouseholdIncomeBand] = useState('');
  const [householdSize, setHouseholdSize] = useState('');
  const [hasChildren, setHasChildren] = useState<'' | 'true' | 'false'>('');
  const [interestsText, setInterestsText] = useState('');
  const [savedSnapshot, setSavedSnapshot] = useState('');

  const [saving, setSaving] = useState(false);
  const [ledger, setLedger] = useState<LedgerEntry[]>([]);

  const serializeProfileFields = (fields: {
    displayName: string;
    location: string;
    countryCode: string;
    postalPrefix: string;
    birthYear: string;
    gender: string;
    language: string;
    educationLevel: string;
    employmentStatus: string;
    industry: string;
    householdIncomeBand: string;
    householdSize: string;
    hasChildren: '' | 'true' | 'false';
    interestsText: string;
  }) =>
    JSON.stringify({
      ...fields,
      interests: fields.interestsText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    });

  const syncFormFromUser = (u: UserProfile) => {
    const d = u.demographics;
    const list = d?.interests && d.interests.length > 0 ? d.interests : u.hobbies;
    const nextFields = {
      displayName: u.name || '',
      location: u.location || '',
      countryCode: d?.countryCode || '',
      postalPrefix: d?.postalPrefix || '',
      birthYear: d?.birthYear ? String(d.birthYear) : '',
      gender: d?.gender || '',
      language: d?.language || 'en',
      educationLevel: d?.educationLevel || '',
      employmentStatus: d?.employmentStatus || '',
      industry: d?.industry || '',
      householdIncomeBand: d?.householdIncomeBand || '',
      householdSize: d?.householdSize ? String(d.householdSize) : '',
      hasChildren: (d?.hasChildren === true ? 'true' : d?.hasChildren === false ? 'false' : '') as '' | 'true' | 'false',
      interestsText: (list || []).join(', '),
    };
    setDisplayName(nextFields.displayName);
    setLocation(nextFields.location);
    setCountryCode(nextFields.countryCode);
    setPostalPrefix(nextFields.postalPrefix);
    setBirthYear(nextFields.birthYear);
    setGender(nextFields.gender);
    setLanguage(nextFields.language);
    setEducationLevel(nextFields.educationLevel);
    setEmploymentStatus(nextFields.employmentStatus);
    setIndustry(nextFields.industry);
    setHouseholdIncomeBand(nextFields.householdIncomeBand);
    setHouseholdSize(nextFields.householdSize);
    setHasChildren(nextFields.hasChildren);
    setInterestsText(nextFields.interestsText);
    setSavedSnapshot(serializeProfileFields(nextFields));
  };

  useEffect(() => {
    if (user) {
      syncFormFromUser(user);
      if (previewLedger !== undefined) {
        setLedger(previewLedger);
      } else {
        dataService.getLedger().then(setLedger).catch(() => {});
      }
    }
  }, [user, previewLedger]);

  if (!user) {
    return (
      <div className="glass-card-purple rounded-2xl sm:rounded-[20px] p-5 sm:p-8 text-center text-sm text-gray-400">
        Sign in to manage your SocialSurveys account, demographics, and referral earnings.
      </div>
    );
  }

  const completenessPct = user.profileCompletenessPct ?? 0;
  const demo = user.demographics;
  const activeInterests = demo?.interests && demo.interests.length > 0 ? demo.interests : user.hobbies;
  const currentSnapshot = serializeProfileFields({
    displayName,
    location,
    countryCode,
    postalPrefix,
    birthYear,
    gender,
    language,
    educationLevel,
    employmentStatus,
    industry,
    householdIncomeBand,
    householdSize,
    hasChildren,
    interestsText,
  });
  const hasUnsavedChanges = editing && savedSnapshot !== '' && currentSnapshot !== savedSnapshot;

  const copyReferral = () => {
    navigator.clipboard.writeText(user.referralCode);
    onNotify(RESPONSES.REFERRAL_COPIED, 'success');
  };

  const toggleSuggestedInterest = (tag: string) => {
    const current = interestsText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const exists = current.some((item) => item.toLowerCase() === tag.toLowerCase());
    const next = exists
      ? current.filter((item) => item.toLowerCase() !== tag.toLowerCase())
      : [...current, tag];
    setInterestsText(next.join(', '));
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const parsedInterests = interestsText
        .split(',')
        .map((h) => h.trim())
        .filter(Boolean);

      const updated = await dataService.updateProfile({
        displayName,
        location,
        demographics: {
          countryCode,
          postalPrefix,
          birthYear: birthYear.trim() ? Number(birthYear) : null,
          gender,
          language,
          educationLevel,
          employmentStatus,
          industry,
          householdIncomeBand,
          householdSize: householdSize.trim() ? Number(householdSize) : null,
          hasChildren: hasChildren === '' ? null : hasChildren === 'true',
          interests: parsedInterests,
        },
      });
      onUserUpdated(updated);
      setEditing(false);
      onNotify(`Account updated (${updated.profileCompletenessPct ?? completenessPct}% complete)!`, 'success');
    } catch (err) {
      if (
        err instanceof ApiError &&
        (err.code === 'ACCOUNT_INACTIVE' || err.code === 'INVALID_TOKEN' || err.status === 401)
      ) {
        return;
      }
      onNotify(err instanceof Error ? err.message : 'Failed to update account.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleCancel = () => {
    syncFormFromUser(user);
    setEditing(false);
  };

  return (
    <div className={`glass-card-purple rounded-2xl sm:rounded-[20px] p-3 sm:p-5 ${hasUnsavedChanges ? 'mb-24 md:mb-16' : 'mb-5'}`}>
      <div className="flex flex-wrap justify-between items-center gap-3 mb-4 sm:mb-5">
        <div>
          <h2 className="font-extrabold uppercase tracking-widest text-[#eb008b] text-xl">Account Settings</h2>
          <p className="text-xs text-gray-400 mt-0.5">
            Structured research details unlock targeted surveys and account completion perks.
          </p>
        </div>
        {!editing ? (
          <button
            type="button"
            onClick={() => setEditing(true)}
            className="glass-card px-4 py-2 rounded-xl text-[0.65rem] font-extrabold uppercase text-[#00d4ff] flex items-center gap-1.5 border border-[#00d4ff]/30 hover:bg-[#00d4ff]/10 transition-colors"
          >
            <Edit3 size={12} /> Edit Account
          </button>
        ) : !hasUnsavedChanges ? (
          <button
            type="button"
            onClick={() => setEditing(false)}
            className="glass-card px-4 py-2 rounded-xl text-[0.65rem] font-extrabold uppercase text-gray-300 border border-white/10 hover:text-white transition-colors"
          >
            Close Editor
          </button>
        ) : (
          <span className="text-[0.65rem] font-extrabold uppercase tracking-wider text-[#00d4ff]">
            Editing Account
          </span>
        )}
      </div>

      {/* Account Completeness Meter */}
      <div className="bg-black/40 border border-white/10 rounded-xl sm:rounded-2xl p-3 sm:p-4 mb-4 sm:mb-6">
        <div className="flex flex-wrap justify-between items-center gap-2 mb-2">
          <div className="flex items-center gap-2">
            <Sparkles size={15} className="text-[#00d4ff]" />
            <span className="text-xs font-extrabold uppercase tracking-wider text-white">
              Research Account Completeness
            </span>
          </div>
          <span
            className={`text-sm font-extrabold font-mono tabular-nums ${
              completenessPct >= 80 ? 'text-[#00ff88]' : completenessPct >= 50 ? 'text-[#00d4ff]' : 'text-[#eb008b]'
            }`}
          >
            {completenessPct}%
          </span>
        </div>
        <div className="w-full h-2.5 bg-white/5 rounded-full overflow-hidden border border-white/5">
          <div
            className="h-full rounded-full transition-all duration-500 bg-gradient-to-r from-[#eb008b] via-[#b500ff] to-[#00ff88]"
            style={{ width: `${Math.min(100, Math.max(0, completenessPct))}%` }}
          />
        </div>
        <p className="text-[0.7rem] text-gray-400 mt-2">
          {completenessPct >= 100
            ? 'Your account is 100% complete — you receive maximum survey match optimization.'
            : 'Complete your country, postal prefix, birth year, household details, and interests to maximize matched surveys.'}
        </p>
      </div>

      <div className="space-y-5 sm:space-y-8">
        {/* Identity & Region */}
        <section>
          <h3 className="text-[#00d4ff] text-[0.8rem] font-extrabold uppercase mb-3 sm:mb-4">Personal & Region</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5 sm:gap-4">
            <div className="glass-card p-3 sm:p-4 rounded-xl sm:rounded-2xl">
              <div className="flex items-center gap-2 mb-1.5">
                <User size={14} className="text-gray-500" />
                <span className="text-[0.6rem] text-gray-400 uppercase font-bold">Display Name</span>
              </div>
              {editing ? (
                <input
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  className="bg-black/40 border border-white/10 rounded-lg px-2.5 py-1.5 text-sm text-white w-full outline-none"
                />
              ) : (
                <span className="text-[0.9rem] font-semibold text-white">
                  {user.name} ({user.username})
                </span>
              )}
            </div>

            <div className="glass-card p-3 sm:p-4 rounded-xl sm:rounded-2xl">
              <div className="flex items-center gap-2 mb-1.5">
                <Mail size={14} className="text-gray-500" />
                <span className="text-[0.6rem] text-gray-400 uppercase font-bold">Email</span>
              </div>
              <span className="text-[0.9rem] font-semibold text-white break-all">{user.email}</span>
            </div>

            <div className="glass-card p-3 sm:p-4 rounded-xl sm:rounded-2xl">
              <div className="flex items-center gap-2 mb-1.5">
                <MapPin size={14} className="text-gray-500" />
                <span className="text-[0.6rem] text-gray-400 uppercase font-bold">City / Region Label</span>
              </div>
              {editing ? (
                <input
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  placeholder="e.g. Manchester, UK"
                  className="bg-black/40 border border-white/10 rounded-lg px-2.5 py-1.5 text-sm text-white w-full outline-none"
                />
              ) : (
                <span className="text-[0.9rem] font-semibold text-white">{user.location || 'Not set'}</span>
              )}
            </div>

            <div className="glass-card p-3 sm:p-4 rounded-xl sm:rounded-2xl">
              <div className="flex items-center gap-2 mb-1.5">
                <Globe size={14} className="text-gray-500" />
                <span className="text-[0.6rem] text-gray-400 uppercase font-bold">Country</span>
              </div>
              {editing ? (
                <select
                  value={countryCode}
                  onChange={(e) => setCountryCode(e.target.value)}
                  className="bg-black/50 border border-white/15 rounded-lg px-2.5 py-1.5 text-sm text-white w-full outline-none"
                >
                  {COUNTRY_OPTIONS.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="text-[0.9rem] font-semibold text-white">
                  {formatOptionLabel(COUNTRY_OPTIONS, demo?.countryCode)}
                </span>
              )}
            </div>

            <div className="glass-card p-3 sm:p-4 rounded-xl sm:rounded-2xl">
              <div className="flex items-center gap-2 mb-1.5">
                <MapPin size={14} className="text-gray-500" />
                <span className="text-[0.6rem] text-gray-400 uppercase font-bold">Postal / ZIP Prefix</span>
              </div>
              {editing ? (
                <input
                  value={postalPrefix}
                  onChange={(e) => setPostalPrefix(e.target.value.toUpperCase())}
                  maxLength={12}
                  placeholder="e.g. SW1A or 90210"
                  className="bg-black/40 border border-white/10 rounded-lg px-2.5 py-1.5 text-sm font-mono uppercase text-white w-full outline-none"
                />
              ) : (
                <span className="text-[0.9rem] font-semibold font-mono text-white">
                  {demo?.postalPrefix || 'Not set'}
                </span>
              )}
            </div>

            <div className="glass-card p-3 sm:p-4 rounded-xl sm:rounded-2xl">
              <div className="flex items-center gap-2 mb-1.5">
                <Globe size={14} className="text-gray-500" />
                <span className="text-[0.6rem] text-gray-400 uppercase font-bold">Primary Language</span>
              </div>
              {editing ? (
                <select
                  value={language}
                  onChange={(e) => setLanguage(e.target.value)}
                  className="bg-black/50 border border-white/15 rounded-lg px-2.5 py-1.5 text-sm text-white w-full outline-none"
                >
                  {LANGUAGE_OPTIONS.map((l) => (
                    <option key={l.value} value={l.value}>
                      {l.label}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="text-[0.9rem] font-semibold text-white">
                  {formatOptionLabel(LANGUAGE_OPTIONS, demo?.language || 'en')}
                </span>
              )}
            </div>
          </div>
        </section>

        <hr className="border-white/5" />

        {/* Structured Demographics */}
        <section>
          <h3 className="text-[#00d4ff] text-[0.8rem] font-extrabold uppercase mb-3 sm:mb-4">Research Demographics</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5 sm:gap-4">
            <div className="glass-card p-3 sm:p-4 rounded-xl sm:rounded-2xl">
              <div className="flex items-center gap-2 mb-1.5">
                <Calendar size={14} className="text-gray-500" />
                <span className="text-[0.6rem] text-gray-400 uppercase font-bold">Birth Year</span>
              </div>
              {editing ? (
                <input
                  type="number"
                  min={1920}
                  max={new Date().getFullYear() - 13}
                  value={birthYear}
                  onChange={(e) => setBirthYear(e.target.value)}
                  placeholder="e.g. 1994"
                  className="bg-black/40 border border-white/10 rounded-lg px-2.5 py-1.5 text-sm font-mono tabular-nums text-white w-full outline-none"
                />
              ) : (
                <span className="text-[0.9rem] font-semibold font-mono tabular-nums text-white">
                  {demo?.birthYear ?? 'Not set'}
                </span>
              )}
            </div>

            <div className="glass-card p-3 sm:p-4 rounded-xl sm:rounded-2xl">
              <div className="flex items-center gap-2 mb-1.5">
                <User size={14} className="text-gray-500" />
                <span className="text-[0.6rem] text-gray-400 uppercase font-bold">Gender</span>
              </div>
              {editing ? (
                <select
                  value={gender}
                  onChange={(e) => setGender(e.target.value)}
                  className="bg-black/50 border border-white/15 rounded-lg px-2.5 py-1.5 text-sm text-white w-full outline-none"
                >
                  {GENDER_OPTIONS.map((g) => (
                    <option key={g.value} value={g.value}>
                      {g.label}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="text-[0.9rem] font-semibold text-white">
                  {formatOptionLabel(GENDER_OPTIONS, demo?.gender)}
                </span>
              )}
            </div>

            <div className="glass-card p-3 sm:p-4 rounded-xl sm:rounded-2xl">
              <div className="flex items-center gap-2 mb-1.5">
                <GraduationCap size={14} className="text-gray-500" />
                <span className="text-[0.6rem] text-gray-400 uppercase font-bold">Education Level</span>
              </div>
              {editing ? (
                <select
                  value={educationLevel}
                  onChange={(e) => setEducationLevel(e.target.value)}
                  className="bg-black/50 border border-white/15 rounded-lg px-2.5 py-1.5 text-sm text-white w-full outline-none"
                >
                  {EDUCATION_OPTIONS.map((ed) => (
                    <option key={ed.value} value={ed.value}>
                      {ed.label}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="text-[0.9rem] font-semibold text-white">
                  {formatOptionLabel(EDUCATION_OPTIONS, demo?.educationLevel)}
                </span>
              )}
            </div>

            <div className="glass-card p-3 sm:p-4 rounded-xl sm:rounded-2xl">
              <div className="flex items-center gap-2 mb-1.5">
                <Briefcase size={14} className="text-gray-500" />
                <span className="text-[0.6rem] text-gray-400 uppercase font-bold">Employment Status</span>
              </div>
              {editing ? (
                <select
                  value={employmentStatus}
                  onChange={(e) => setEmploymentStatus(e.target.value)}
                  className="bg-black/50 border border-white/15 rounded-lg px-2.5 py-1.5 text-sm text-white w-full outline-none"
                >
                  {EMPLOYMENT_OPTIONS.map((em) => (
                    <option key={em.value} value={em.value}>
                      {em.label}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="text-[0.9rem] font-semibold text-white">
                  {formatOptionLabel(EMPLOYMENT_OPTIONS, demo?.employmentStatus)}
                </span>
              )}
            </div>

            <div className="glass-card p-3 sm:p-4 rounded-xl sm:rounded-2xl">
              <div className="flex items-center gap-2 mb-1.5">
                <Briefcase size={14} className="text-gray-500" />
                <span className="text-[0.6rem] text-gray-400 uppercase font-bold">Industry</span>
              </div>
              {editing ? (
                <input
                  value={industry}
                  onChange={(e) => setIndustry(e.target.value)}
                  maxLength={64}
                  placeholder="e.g. Software, Healthcare, Retail"
                  className="bg-black/40 border border-white/10 rounded-lg px-2.5 py-1.5 text-sm text-white w-full outline-none"
                />
              ) : (
                <span className="text-[0.9rem] font-semibold text-white">{demo?.industry || 'Not set'}</span>
              )}
            </div>

            <div className="glass-card p-3 sm:p-4 rounded-xl sm:rounded-2xl">
              <div className="flex items-center gap-2 mb-1.5">
                <DollarSign size={14} className="text-gray-500" />
                <span className="text-[0.6rem] text-gray-400 uppercase font-bold">Household Income Band</span>
              </div>
              {editing ? (
                <select
                  value={householdIncomeBand}
                  onChange={(e) => setHouseholdIncomeBand(e.target.value)}
                  className="bg-black/50 border border-white/15 rounded-lg px-2.5 py-1.5 text-sm text-white w-full outline-none"
                >
                  {INCOME_BAND_OPTIONS.map((inc) => (
                    <option key={inc.value} value={inc.value}>
                      {inc.label}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="text-[0.9rem] font-semibold text-white">
                  {formatOptionLabel(INCOME_BAND_OPTIONS, demo?.householdIncomeBand || user.income)}
                </span>
              )}
            </div>

            <div className="glass-card p-3 sm:p-4 rounded-xl sm:rounded-2xl">
              <div className="flex items-center gap-2 mb-1.5">
                <Users size={14} className="text-gray-500" />
                <span className="text-[0.6rem] text-gray-400 uppercase font-bold">Household Size</span>
              </div>
              {editing ? (
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={householdSize}
                  onChange={(e) => setHouseholdSize(e.target.value)}
                  placeholder="1 - 20"
                  className="bg-black/40 border border-white/10 rounded-lg px-2.5 py-1.5 text-sm font-mono tabular-nums text-white w-full outline-none"
                />
              ) : (
                <span className="text-[0.9rem] font-semibold font-mono tabular-nums text-white">
                  {demo?.householdSize ?? 'Not set'}
                </span>
              )}
            </div>

            <div className="glass-card p-3 sm:p-4 rounded-xl sm:rounded-2xl">
              <div className="flex items-center gap-2 mb-1.5">
                <Users size={14} className="text-gray-500" />
                <span className="text-[0.6rem] text-gray-400 uppercase font-bold">Children in Household</span>
              </div>
              {editing ? (
                <select
                  value={hasChildren}
                  onChange={(e) => setHasChildren(e.target.value as '' | 'true' | 'false')}
                  className="bg-black/50 border border-white/15 rounded-lg px-2.5 py-1.5 text-sm text-white w-full outline-none"
                >
                  <option value="">Not set</option>
                  <option value="true">Yes</option>
                  <option value="false">No</option>
                </select>
              ) : (
                <span className="text-[0.9rem] font-semibold text-white">
                  {demo?.hasChildren === true ? 'Yes' : demo?.hasChildren === false ? 'No' : 'Not set'}
                </span>
              )}
            </div>

            <div className="glass-card p-3 sm:p-4 rounded-xl sm:rounded-2xl md:col-span-2 lg:col-span-3">
              <div className="flex items-center gap-2 mb-2">
                <Gamepad2 size={14} className="text-gray-500" />
                <span className="text-[0.6rem] text-gray-400 uppercase font-bold">Research Interests</span>
              </div>
              {editing ? (
                <div className="space-y-3">
                  <input
                    value={interestsText}
                    onChange={(e) => setInterestsText(e.target.value)}
                    placeholder="Comma-separated topics (e.g. gaming, technology, finance)"
                    className="bg-black/40 border border-white/10 rounded-lg px-3 py-2 text-sm text-white w-full outline-none"
                  />
                  <div className="flex flex-wrap gap-1.5">
                    {SUGGESTED_INTERESTS.map((tag) => {
                      const active = interestsText
                        .split(',')
                        .map((s) => s.trim().toLowerCase())
                        .includes(tag);
                      return (
                        <button
                          key={tag}
                          type="button"
                          onClick={() => toggleSuggestedInterest(tag)}
                          className={`px-2.5 py-1 rounded-lg text-[0.65rem] font-bold uppercase border transition-colors ${
                            active
                              ? 'bg-[#00d4ff]/20 border-[#00d4ff]/50 text-[#00d4ff]'
                              : 'bg-white/5 border-white/10 text-gray-400 hover:text-white'
                          }`}
                        >
                          {active ? `✓ ${tag}` : `+ ${tag}`}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : activeInterests.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {activeInterests.map((tag) => (
                    <span
                      key={tag}
                      className="px-2.5 py-1 rounded-lg text-[0.65rem] font-bold uppercase bg-[#00d4ff]/15 border border-[#00d4ff]/30 text-[#00d4ff]"
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              ) : (
                <span className="text-[0.9rem] font-semibold text-gray-400">None added</span>
              )}
            </div>
          </div>
        </section>

        <hr className="border-white/5" />

        {/* Referral Section */}
        <DisplayWrapper settings={user.displaySettings?.['feature.referral']}>
          <section>
            <h3 className="text-[#00d4ff] text-[0.8rem] font-extrabold uppercase mb-3 sm:mb-4">
              Referral Scheme ({user.rates?.referralPct ?? 15}%)
            </h3>
            <div className="glass-card p-3.5 sm:p-6 rounded-xl sm:rounded-2xl flex flex-col md:flex-row justify-between items-center gap-4 sm:gap-6">
              <div className="flex flex-col items-center md:items-start gap-3">
                <span className="text-[0.9rem] font-extrabold text-[#eb008b] tracking-widest uppercase">
                  {user.referralCode}
                </span>
                <motion.button
                  whileHover={{ scale: 1.02, backgroundColor: '#b500ff' }}
                  whileTap={{ scale: 0.95, backgroundColor: '#eb008b' }}
                  onClick={copyReferral}
                  className="bg-[#eb008b]/85 text-white px-6 py-2 rounded-xl font-extrabold text-[0.7rem] transition-colors flex items-center gap-2 border border-white/10"
                >
                  <Copy size={14} />
                  COPY CODE
                </motion.button>
              </div>

              <div className="flex gap-8">
                <div className="text-center md:text-right">
                  <span className="text-[0.6rem] text-gray-500 uppercase block mb-1">Successful Referrals</span>
                  <span className="text-[1.2rem] font-bold text-white font-mono tabular-nums">{user.referrals}</span>
                </div>
                <div className="text-center md:text-right">
                  <span className="text-[0.6rem] text-gray-500 uppercase block mb-1">Commissions Earned</span>
                  <span className="text-[1.2rem] font-bold text-[#eb008b] font-mono tabular-nums">P{user.commissions}</span>
                </div>
              </div>
            </div>
          </section>
        </DisplayWrapper>

        {ledger.length > 0 && (
          <>
            <hr className="border-white/5" />
            <section>
              <h3 className="text-[#00d4ff] text-[0.8rem] font-extrabold uppercase mb-3 sm:mb-4">Recent Ledger Activity</h3>
              <div className="space-y-2 max-h-56 overflow-y-auto">
                {ledger.slice(0, 10).map((tx) => {
                  const metaTitle =
                    typeof tx.metadata?.title === 'string' && tx.metadata.title.trim()
                      ? tx.metadata.title.trim()
                      : null;
                  const isXpOnly = tx.amount === 0 && (tx.xp_delta ?? 0) > 0;
                  return (
                    <div key={tx.id} className="glass-card p-2.5 sm:p-3 rounded-xl flex justify-between items-center gap-2.5 sm:gap-3 text-xs">
                      <div className="min-w-0">
                        <span className="font-bold uppercase text-white block truncate">
                          {tx.tx_type.replace(/_/g, ' ')}
                          {metaTitle ? ` · ${metaTitle}` : ''}
                        </span>
                        <span className="text-[0.6rem] text-gray-500 block font-mono tabular-nums">
                          {new Date(tx.created_at).toLocaleString()}
                        </span>
                      </div>
                      <div className="text-right font-mono tabular-nums shrink-0">
                        {isXpOnly ? (
                          <span className="font-extrabold block text-[#00d4ff]">+{tx.xp_delta} XP</span>
                        ) : (
                          <span className="font-extrabold block">
                            <span className={tx.amount >= 0 ? 'text-[#00ff88]' : 'text-[#eb008b]'}>
                              {tx.amount >= 0 ? `+P${tx.amount}` : `-P${Math.abs(tx.amount)}`}
                            </span>
                            {(tx.xp_delta ?? 0) > 0 && (
                              <>
                                <span className="text-gray-500"> · </span>
                                <span className="text-[#00d4ff]">+{tx.xp_delta} XP</span>
                              </>
                            )}
                          </span>
                        )}
                        <span className="text-[0.6rem] text-gray-500">Bal: P{tx.balance_after}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          </>
        )}
      </div>

      <FloatingSaveBar
        visible={isActive && hasUnsavedChanges}
        subtitle="Account & Research Demographics"
        saveLabel="Save Account"
        saving={saving}
        bottomClassName="bottom-24 md:bottom-5"
        onSave={handleSave}
        onCancel={handleCancel}
      />
    </div>
  );
}
