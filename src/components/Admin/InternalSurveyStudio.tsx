import { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BarChart3,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  Clock,
  Edit3,
  Globe,
  Layers,
  Plus,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import { dataService } from '../../services/dataService';
import type {
  AdminInternalSurvey,
  AdminInternalSurveyResponses,
  AdminOnboardingConfig,
  InternalSurveyAnswerFormat,
  InternalSurveyQuestionType,
  InternalSurveyScope,
  OnboardingFundingSource,
  StaffRole,
} from '../../types';
import FloatingSaveBar from '../FloatingSaveBar';
import InfoHint from './InfoHint';
import NumericInput from './NumericInput';

interface InternalSurveyStudioProps {
  selectedPlatform: string;
  staffRole: StaffRole;
  onNotify: (msg: string, type?: 'success' | 'info' | 'error') => void;
}

const PROFILE_MAPPING_OPTIONS: Array<{ value: string; label: string }> = [
  { value: '', label: 'Auto-detect from question prompt' },
  { value: 'countryCode', label: 'Country (countryCode + location)' },
  { value: 'postalPrefix', label: 'Postal / ZIP Prefix' },
  { value: 'birthYear', label: 'Birth Year / Age' },
  { value: 'gender', label: 'Gender Identity' },
  { value: 'language', label: 'Primary Language' },
  { value: 'educationLevel', label: 'Education Level' },
  { value: 'employmentStatus', label: 'Employment Status' },
  { value: 'industry', label: 'Industry / Sector' },
  { value: 'householdIncomeBand', label: 'Household Income Band' },
  { value: 'householdSize', label: 'Household Size' },
  { value: 'hasChildren', label: 'Has Children / Dependents' },
  { value: 'interests', label: 'Interests / Hobbies' },
];

const FUNDING_SOURCE_OPTIONS: Array<{ value: OnboardingFundingSource; label: string }> = [
  { value: 'perks_pool', label: 'Perks Pool' },
  { value: 'surveys_pool', label: 'Surveys Pool' },
  { value: 'reserve_pool', label: 'Reserve Pool' },
  { value: 'master_balance', label: 'Master Balance (Unallocated)' },
];

interface QuestionDraft {
  localId: string;
  id?: string;
  questionText: string;
  questionType: InternalSurveyQuestionType;
  answerFormat: InternalSurveyAnswerFormat;
  options: string[];
  expectedAnswers: string[];
  expectedTextRaw: string;
  qualityWeight: string;
}

interface SurveyDraft {
  editingId: string | null;
  scope: InternalSurveyScope;
  targetUserIdentifier: string;
  title: string;
  description: string;
  rewardP: string;
  rewardXp: string;
  screenoutRewardP: string;
  screenoutRewardXp: string;
  screenoutMinPct: string;
  estimatedMinutes: string;
  quota: string;
  qualityThreshold: string;
  expiresAtLocal: string;
  isActive: boolean;
  isOnboarding: boolean;
  onboardingProfileMapping: Record<string, string>;
  questions: QuestionDraft[];
}

function makeLocalId() {
  return `q_${Math.random().toString(36).slice(2, 10)}`;
}

function toDatetimeLocalValue(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function makeQuestionDraft(type: InternalSurveyQuestionType): QuestionDraft {
  const newId =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `q_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  if (type === 'screener') {
    return {
      localId: newId,
      id: newId,
      questionText: '',
      questionType: 'screener',
      answerFormat: 'single_choice',
      options: ['Yes', 'No'],
      expectedAnswers: ['Yes'],
      expectedTextRaw: '',
      qualityWeight: '0',
    };
  }
  if (type === 'quality_check') {
    return {
      localId: newId,
      id: newId,
      questionText: 'Quality Check: Please select "Blue" below to confirm you are reading carefully.',
      questionType: 'quality_check',
      answerFormat: 'single_choice',
      options: ['Red', 'Blue', 'Green'],
      expectedAnswers: ['Blue'],
      expectedTextRaw: '',
      qualityWeight: '5',
    };
  }
  return {
    localId: newId,
    id: newId,
    questionText: '',
    questionType: 'regular',
    answerFormat: 'single_choice',
    options: ['Strongly Agree', 'Neutral', 'Disagree'],
    expectedAnswers: [],
    expectedTextRaw: '',
    qualityWeight: '0',
  };
}

function emptyDraft(): SurveyDraft {
  return {
    editingId: null,
    scope: 'platform',
    targetUserIdentifier: '',
    title: '',
    description: '',
    rewardP: '150',
    rewardXp: '75',
    screenoutRewardP: '0',
    screenoutRewardXp: '0',
    screenoutMinPct: '0',
    estimatedMinutes: '3',
    quota: '100',
    qualityThreshold: '10',
    expiresAtLocal: '',
    isActive: true,
    isOnboarding: false,
    onboardingProfileMapping: {},
    questions: [makeQuestionDraft('screener'), makeQuestionDraft('regular')],
  };
}

function draftFromSurvey(survey: AdminInternalSurvey): SurveyDraft {
  return {
    editingId: survey.id,
    scope: survey.scope,
    targetUserIdentifier: survey.targetEmail || survey.targetUsername || survey.targetUserId || '',
    title: survey.title,
    description: survey.description,
    rewardP: String(survey.rewardP),
    rewardXp: String(survey.rewardXp),
    screenoutRewardP: String(survey.screenoutRewardP ?? 0),
    screenoutRewardXp: String(survey.screenoutRewardXp ?? 0),
    screenoutMinPct: String(survey.screenoutMinPct ?? 0),
    estimatedMinutes: String(survey.estimatedMinutes),
    quota: survey.quota === null ? '' : String(survey.quota),
    qualityThreshold: String(survey.qualityThreshold ?? 10),
    expiresAtLocal: toDatetimeLocalValue(survey.expiresAt),
    isActive: survey.isActive,
    isOnboarding: Boolean(survey.isOnboarding),
    onboardingProfileMapping: { ...(survey.onboardingProfileMapping ?? {}) },
    questions: survey.questions.map((q) => ({
      localId: q.id || makeLocalId(),
      id: q.id,
      questionText: q.questionText,
      questionType: q.questionType,
      answerFormat: q.answerFormat,
      options: q.options.length ? [...q.options] : ['Option A', 'Option B'],
      expectedAnswers: [...q.expectedAnswers],
      expectedTextRaw: q.answerFormat === 'text' ? q.expectedAnswers.join(', ') : '',
      qualityWeight: q.questionType === 'quality_check' ? String(q.qualityWeight || 5) : '0',
    })),
  };
}

function serializeDraft(d: SurveyDraft): string {
  return JSON.stringify({
    editingId: d.editingId,
    scope: d.scope,
    targetUserIdentifier: d.targetUserIdentifier,
    title: d.title,
    description: d.description,
    rewardP: d.rewardP,
    rewardXp: d.rewardXp,
    screenoutRewardP: d.screenoutRewardP,
    screenoutRewardXp: d.screenoutRewardXp,
    screenoutMinPct: d.screenoutMinPct,
    estimatedMinutes: d.estimatedMinutes,
    quota: d.quota,
    qualityThreshold: d.qualityThreshold,
    expiresAtLocal: d.expiresAtLocal,
    isActive: d.isActive,
    isOnboarding: d.isOnboarding,
    onboardingProfileMapping: d.onboardingProfileMapping,
    questions: d.questions.map((q) => ({
      id: q.id,
      questionText: q.questionText,
      questionType: q.questionType,
      answerFormat: q.answerFormat,
      options: q.options,
      expectedAnswers: q.expectedAnswers,
      expectedTextRaw: q.expectedTextRaw,
      qualityWeight: q.qualityWeight,
    })),
  });
}

function questionTypeMeta(type: InternalSurveyQuestionType) {
  switch (type) {
    case 'screener':
      return {
        label: 'Smart Screener',
        badge: 'bg-[#b500ff]/15 text-[#d98aff] border-[#b500ff]/35',
        hint: 'Respondents who miss qualifying answers are terminated immediately.',
      };
    case 'quality_check':
      return {
        label: 'Quality Check',
        badge: 'bg-amber-500/15 text-amber-300 border-amber-500/35',
        hint: 'Hidden trap check. Failure adds its negative heat toward the survey quality threshold.',
      };
    default:
      return {
        label: 'Regular Question',
        badge: 'bg-[#00d4ff]/15 text-[#00d4ff] border-[#00d4ff]/35',
        hint: 'Standard research question collected upon submission.',
      };
  }
}

export default function InternalSurveyStudio({
  selectedPlatform,
  staffRole,
  onNotify,
}: InternalSurveyStudioProps) {
  const [surveys, setSurveys] = useState<AdminInternalSurvey[]>([]);
  const [platformUsers, setPlatformUsers] = useState<Array<{ id: string; username: string; email: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [showEditor, setShowEditor] = useState(false);
  const [draft, setDraft] = useState<SurveyDraft>(emptyDraft);
  const [savedDraftSnapshot, setSavedDraftSnapshot] = useState<string>(() => serializeDraft(emptyDraft()));
  const [expandedQuestionLocalId, setExpandedQuestionLocalId] = useState<string | null>(
    () => draft.questions[0]?.localId ?? null
  );
  const [pendingActiveToggles, setPendingActiveToggles] = useState<Record<string, boolean>>({});
  const [seedingSamples, setSeedingSamples] = useState(false);

  // Onboarding Survey Management State
  const [onboardingConfig, setOnboardingConfig] = useState<AdminOnboardingConfig | null>(null);
  const [onboardingEnabledDraft, setOnboardingEnabledDraft] = useState(false);
  const [onboardingSurveyIdDraft, setOnboardingSurveyIdDraft] = useState<string>('');
  const [onboardingFundingDraft, setOnboardingFundingDraft] = useState<OnboardingFundingSource>('perks_pool');
  const [savingOnboarding, setSavingOnboarding] = useState(false);
  const [seedingOnboarding, setSeedingOnboarding] = useState(false);

  // Response / Answer Viewer State
  const [responsesViewer, setResponsesViewer] = useState<AdminInternalSurveyResponses | null>(null);
  const [loadingResponsesId, setLoadingResponsesId] = useState<string | null>(null);
  const editorRef = useRef<HTMLDivElement | null>(null);

  const scrollToEditor = () => {
    requestAnimationFrame(() => {
      editorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  };

  const canManageGlobal = staffRole === 'super_admin';
  const canEditOnboarding = staffRole === 'super_admin' || staffRole === 'platform_admin' || staffRole === 'maintainer';
  const onboardingDirty =
    onboardingConfig !== null &&
    (onboardingEnabledDraft !== onboardingConfig.onboardingEnabled ||
      (onboardingSurveyIdDraft || null) !== (onboardingConfig.onboardingSurveyId || null) ||
      onboardingFundingDraft !== onboardingConfig.onboardingFundingSource);
  const currentDraftSnapshot = serializeDraft(draft);
  const isFormDirty = showEditor && currentDraftSnapshot !== savedDraftSnapshot;
  const pendingToggleEntries = Object.entries(pendingActiveToggles);
  const hasPendingToggles = pendingToggleEntries.length > 0;
  const hasUnsavedChanges = isFormDirty || hasPendingToggles;
  const totalQcHeatConfigured = draft.questions.reduce(
    (sum, q) => (q.questionType === 'quality_check' ? sum + Math.max(1, Number(q.qualityWeight || 5)) : sum),
    0
  );

  const loadData = async () => {
    setLoading(true);
    try {
      const [surveyRows, userRows, obCfg] = await Promise.all([
        dataService.getAdminInternalSurveys(selectedPlatform),
        dataService.getAdminUsers(selectedPlatform).catch(() => []),
        dataService.getAdminPlatformOnboarding(selectedPlatform).catch(() => null),
      ]);
      setSurveys(surveyRows);
      setPlatformUsers(
        (Array.isArray(userRows) ? userRows : []).map((u: any) => ({
          id: String(u.id),
          username: String(u.username),
          email: String(u.email),
        }))
      );
      if (obCfg) {
        setOnboardingConfig(obCfg);
        setOnboardingEnabledDraft(obCfg.onboardingEnabled);
        setOnboardingSurveyIdDraft(obCfg.onboardingSurveyId ?? '');
        setOnboardingFundingDraft(obCfg.onboardingFundingSource);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load internal surveys.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setShowEditor(false);
    setPendingActiveToggles({});
    setConfirmDeleteId(null);
    setResponsesViewer(null);
    const fresh = emptyDraft();
    setDraft(fresh);
    setSavedDraftSnapshot(serializeDraft(fresh));
    setExpandedQuestionLocalId(fresh.questions[0]?.localId ?? null);
    loadData();
  }, [selectedPlatform]);

  const startNewSurvey = () => {
    if (isFormDirty) {
      onNotify('Save or cancel your current survey edits first.', 'info');
      return;
    }
    if (showEditor && !draft.editingId) {
      setShowEditor(false);
      return;
    }
    const fresh = emptyDraft();
    setDraft(fresh);
    setSavedDraftSnapshot(serializeDraft(fresh));
    setExpandedQuestionLocalId(fresh.questions[0]?.localId ?? null);
    setShowEditor(true);
    setConfirmDeleteId(null);
    scrollToEditor();
  };

  const startEditSurvey = (survey: AdminInternalSurvey) => {
    if (isFormDirty) {
      onNotify('Save or cancel your current survey edits first.', 'info');
      return;
    }
    if (showEditor && draft.editingId === survey.id) {
      setShowEditor(false);
      return;
    }
    const next = draftFromSurvey(survey);
    setDraft(next);
    setSavedDraftSnapshot(serializeDraft(next));
    setExpandedQuestionLocalId(next.questions[0]?.localId ?? null);
    setShowEditor(true);
    setConfirmDeleteId(null);
    scrollToEditor();
  };

  const openResponsesViewer = async (surveyId: string) => {
    if (responsesViewer?.survey.id === surveyId) {
      setResponsesViewer(null);
      return;
    }
    setLoadingResponsesId(surveyId);
    try {
      const res = await dataService.getAdminInternalSurveyResponses(selectedPlatform, surveyId);
      setResponsesViewer(res);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not load survey responses.', 'error');
    } finally {
      setLoadingResponsesId(null);
    }
  };

  const updateQuestion = (localId: string, updater: (prev: QuestionDraft) => QuestionDraft) => {
    setDraft((prev) => ({
      ...prev,
      questions: prev.questions.map((q) => (q.localId === localId ? updater(q) : q)),
    }));
  };

  const moveQuestion = (index: number, direction: -1 | 1) => {
    setDraft((prev) => {
      const next = [...prev.questions];
      const target = index + direction;
      if (target < 0 || target >= next.length) return prev;
      [next[index], next[target]] = [next[target], next[index]];
      return { ...prev, questions: next };
    });
  };

  const addQuestionToDraft = (type: InternalSurveyQuestionType) => {
    const nextQ = makeQuestionDraft(type);
    setDraft((prev) => ({
      ...prev,
      questions: [...prev.questions, nextQ],
    }));
    setExpandedQuestionLocalId(nextQ.localId);
  };

  const removeQuestion = (localId: string) => {
    setDraft((prev) => {
      if (prev.questions.length <= 1) return prev;
      const filtered = prev.questions.filter((q) => q.localId !== localId);
      if (expandedQuestionLocalId === localId) {
        setExpandedQuestionLocalId(filtered[0]?.localId ?? null);
      }
      return { ...prev, questions: filtered };
    });
  };

  const stageToggleActive = (survey: AdminInternalSurvey) => {
    const currentEffective =
      survey.id in pendingActiveToggles ? pendingActiveToggles[survey.id] : survey.isActive;
    const nextVal = !currentEffective;
    setPendingActiveToggles((prev) => {
      const copy = { ...prev };
      if (nextVal === survey.isActive) {
        delete copy[survey.id];
      } else {
        copy[survey.id] = nextVal;
      }
      return copy;
    });
  };

  const handleSaveAll = async () => {
    if (!hasUnsavedChanges || saving) return;

    if (isFormDirty && draft.scope === 'global' && !canManageGlobal) {
      onNotify('Only super admins can publish global surveys.', 'error');
      return;
    }

    setSaving(true);
    try {
      for (const [surveyId, isActiveVal] of pendingToggleEntries) {
        await dataService.updateAdminInternalSurvey(selectedPlatform, surveyId, { isActive: isActiveVal });
      }

      if (isFormDirty) {
        const payload = {
          scope: draft.scope,
          targetUserIdentifier: draft.scope === 'user' ? draft.targetUserIdentifier.trim() : null,
          title: draft.title.trim(),
          description: draft.description.trim(),
          rewardP: Number(draft.rewardP || 0),
          rewardXp: Number(draft.rewardXp || 0),
          screenoutRewardP: Math.max(0, Number(draft.screenoutRewardP || 0)),
          screenoutRewardXp: Math.max(0, Number(draft.screenoutRewardXp || 0)),
          screenoutMinPct: Math.min(100, Math.max(0, Number(draft.screenoutMinPct || 0))),
          estimatedMinutes: Number(draft.estimatedMinutes || 3),
          quota: draft.quota.trim() === '' ? null : Number(draft.quota),
          qualityThreshold: Math.max(1, Number(draft.qualityThreshold || 10)),
          expiresAt: draft.expiresAtLocal ? new Date(draft.expiresAtLocal).toISOString() : null,
          isActive: draft.isActive,
          isOnboarding: draft.isOnboarding,
          onboardingProfileMapping: draft.onboardingProfileMapping,
          questions: draft.questions.map((q) => ({
            id: q.id,
            questionText: q.questionText.trim(),
            questionType: q.questionType,
            answerFormat: q.answerFormat,
            options: q.answerFormat === 'single_choice' ? q.options.map((o) => o.trim()).filter(Boolean) : [],
            expectedAnswers:
              q.questionType === 'regular'
                ? []
                : q.answerFormat === 'text'
                  ? q.expectedTextRaw
                      .split(',')
                      .map((s) => s.trim())
                      .filter(Boolean)
                  : q.expectedAnswers,
            qualityWeight:
              q.questionType === 'quality_check' ? Math.max(1, Number(q.qualityWeight || 5)) : 0,
          })),
        };

        if (draft.editingId) {
          await dataService.updateAdminInternalSurvey(selectedPlatform, draft.editingId, payload);
        } else {
          await dataService.createAdminInternalSurvey(selectedPlatform, payload);
        }
        setShowEditor(false);
        const fresh = emptyDraft();
        setDraft(fresh);
        setSavedDraftSnapshot(serializeDraft(fresh));
        setExpandedQuestionLocalId(fresh.questions[0]?.localId ?? null);
      }

      setPendingActiveToggles({});
      await loadData();
      onNotify(
        isFormDirty
          ? draft.editingId
            ? 'Internal survey updated.'
            : 'Internal survey published!'
          : 'Survey status changes saved.',
        'success'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save internal survey changes.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleCancelAll = () => {
    setPendingActiveToggles({});
    if (showEditor) {
      if (draft.editingId) {
        const original = surveys.find((s) => s.id === draft.editingId);
        if (original) {
          const restored = draftFromSurvey(original);
          setDraft(restored);
          setSavedDraftSnapshot(serializeDraft(restored));
          setExpandedQuestionLocalId(restored.questions[0]?.localId ?? null);
        }
      } else {
        const fresh = emptyDraft();
        setDraft(fresh);
        setSavedDraftSnapshot(serializeDraft(fresh));
        setExpandedQuestionLocalId(fresh.questions[0]?.localId ?? null);
      }
      setShowEditor(false);
    }
  };

  const handleDelete = async (surveyId: string) => {
    try {
      await dataService.deleteAdminInternalSurvey(selectedPlatform, surveyId);
      setConfirmDeleteId(null);
      if (draft.editingId === surveyId) {
        setShowEditor(false);
        const fresh = emptyDraft();
        setDraft(fresh);
        setSavedDraftSnapshot(serializeDraft(fresh));
      }
      if (responsesViewer?.survey.id === surveyId) {
        setResponsesViewer(null);
      }
      onNotify('Internal survey deleted.', 'info');
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to delete internal survey.', 'error');
    }
  };

  const handleSeedSamples = async () => {
    if (!canManageGlobal || seedingSamples) return;
    setSeedingSamples(true);
    try {
      const res = await dataService.seedAdminSampleInternalSurveys(selectedPlatform);
      await loadData();
      if (res.createdCount > 0) {
        onNotify(
          `Generated ${res.createdCount} sample internal survey${res.createdCount === 1 ? '' : 's'}${res.skippedCount > 0 ? ` (${res.skippedCount} already existed)` : ''}.`,
          'success'
        );
      } else {
        onNotify('All sample internal surveys already exist on this platform.', 'info');
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to generate sample surveys.', 'error');
    } finally {
      setSeedingSamples(false);
    }
  };

  return (
    <div className="space-y-6 pb-20">
      {/* Header Bar */}
      <div className="glass-card-purple p-5 rounded-2xl border border-white/10 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-extrabold uppercase tracking-wider text-white flex items-center gap-2">
            <ClipboardList size={18} className="text-[#00d4ff]" />
            Internal Survey Studio
          </h2>
          <p className="text-xs text-gray-400 mt-1">
            Create native surveys with smart screeners, quality checks, custom P/XP rewards, quotas, and global, platform, or per-user targeting.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {canManageGlobal && (
            <button
              type="button"
              disabled={seedingSamples || isFormDirty}
              onClick={handleSeedSamples}
              className="px-3.5 py-2.5 rounded-xl text-xs font-extrabold uppercase tracking-wider flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 bg-[#00d4ff]/15 hover:bg-[#00d4ff]/25 border border-[#00d4ff]/40 text-[#00d4ff] disabled:opacity-45 disabled:cursor-not-allowed"
            >
              <Sparkles size={14} />
              {seedingSamples ? 'Generating...' : 'Generate Sample Surveys'}
            </button>
          )}

          <button
            type="button"
            disabled={isFormDirty}
            onClick={startNewSurvey}
            className={`px-4 py-2.5 rounded-xl text-xs font-extrabold uppercase tracking-wider flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 disabled:opacity-45 disabled:cursor-not-allowed ${
              showEditor && !draft.editingId
                ? 'bg-white/10 hover:bg-white/15 text-gray-200 border border-white/15'
                : 'bg-[#eb008b] hover:bg-[#b500ff] text-white'
            }`}
          >
            {showEditor && !draft.editingId ? (
              <>
                <X size={14} /> Close Builder
              </>
            ) : (
              <>
                <Plus size={14} /> New Internal Survey
              </>
            )}
          </button>
        </div>
      </div>

      {/* Mandatory Onboarding Survey Controls */}
      <div className="glass-card-purple p-5 rounded-2xl border border-[#00d4ff]/25 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1 max-w-2xl">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-white flex items-center gap-1.5">
                <UserCheck size={15} className="text-[#00ff88]" />
                New-User Onboarding Survey Gate
                <InfoHint
                  label="Mandatory Onboarding Gate"
                  text="Locks brand-new members onto this platform to the Surveys screen until they submit the selected onboarding survey, seeding their demographic profile immediately."
                />
              </h3>
              <span
                className={`px-2 py-0.5 rounded-md text-[0.62rem] font-extrabold uppercase border ${
                  onboardingEnabledDraft
                    ? 'bg-[#00ff88]/15 border-[#00ff88]/35 text-[#00ff88]'
                    : 'bg-white/5 border-white/15 text-gray-400'
                }`}
              >
                {onboardingEnabledDraft ? 'Mandatory Gate Active' : 'Disabled (Default Start)'}
              </span>
            </div>
            <p className="text-xs text-gray-400 leading-relaxed">
              When enabled, newly registered members are gated to the Surveys screen with only the onboarding survey visible until completed. Answers populate their research profile fields and reward P/XP from the selected treasury source.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {canEditOnboarding && !surveys.some((s) => s.isOnboarding) && (
              <button
                type="button"
                disabled={seedingOnboarding}
                onClick={async () => {
                  setSeedingOnboarding(true);
                  try {
                    const res = await dataService.seedAdminDefaultOnboardingSurvey(selectedPlatform);
                    setOnboardingConfig(res);
                    setOnboardingEnabledDraft(res.onboardingEnabled);
                    setOnboardingSurveyIdDraft(res.onboardingSurveyId ?? '');
                    setOnboardingFundingDraft(res.onboardingFundingSource);
                    await loadData();
                    onNotify('Standard 8-question onboarding survey created and enabled.', 'success');
                  } catch (err) {
                    onNotify(
                      err instanceof Error ? err.message : 'Could not create default onboarding survey.',
                      'error'
                    );
                  } finally {
                    setSeedingOnboarding(false);
                  }
                }}
                className="px-3 py-2 rounded-xl bg-[#00ff88]/15 hover:bg-[#00ff88]/25 border border-[#00ff88]/40 text-[#00ff88] text-xs font-extrabold uppercase tracking-wider whitespace-nowrap"
              >
                {seedingOnboarding ? 'Creating...' : 'Create Default Onboarding Survey'}
              </button>
            )}

            <button
              type="button"
              disabled={!canEditOnboarding}
              onClick={() => setOnboardingEnabledDraft((prev) => !prev)}
              className={`px-3.5 py-2 rounded-xl border text-xs font-extrabold uppercase tracking-wider transition-colors whitespace-nowrap disabled:opacity-40 ${
                onboardingEnabledDraft
                  ? 'bg-[#00ff88] text-black border-[#00ff88]'
                  : 'bg-white/5 hover:bg-white/10 text-gray-300 border-white/15'
              }`}
            >
              {onboardingEnabledDraft ? 'Onboarding: ON' : 'Onboarding: OFF'}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-1">
          <div>
            <label className="flex items-center gap-1 text-[0.65rem] font-bold uppercase text-gray-400 mb-1">
              Active Onboarding Survey
              <InfoHint
                label="Active Onboarding Survey"
                text="Selects which internal survey new users must complete when the onboarding gate is turned ON."
              />
            </label>
            <select
              disabled={!canEditOnboarding}
              value={onboardingSurveyIdDraft}
              onChange={(e) => setOnboardingSurveyIdDraft(e.target.value)}
              className="w-full bg-black/55 border border-white/15 rounded-xl px-3 py-2 text-xs text-white outline-none focus:border-[#00d4ff] disabled:opacity-50"
            >
              <option value="">Select an internal survey...</option>
              {surveys.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.isOnboarding ? '[Onboarding] ' : ''}
                  {s.title} (+P{s.rewardP}, +{s.rewardXp} XP)
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="flex items-center gap-1 text-[0.65rem] font-bold uppercase text-gray-400 mb-1">
              Reward P Funding Source
              <InfoHint
                label="Onboarding Funding Source"
                text="Chooses which platform treasury pot pays the onboarding completion P reward (default Perks Pool)."
              />
            </label>
            <select
              disabled={!canEditOnboarding}
              value={onboardingFundingDraft}
              onChange={(e) => setOnboardingFundingDraft(e.target.value as OnboardingFundingSource)}
              className="w-full bg-black/55 border border-white/15 rounded-xl px-3 py-2 text-xs text-white outline-none focus:border-[#00d4ff] disabled:opacity-50"
            >
              {FUNDING_SOURCE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-end gap-2">
            {onboardingSurveyIdDraft && surveys.find((s) => s.id === onboardingSurveyIdDraft) && (
              <button
                type="button"
                disabled={isFormDirty}
                onClick={() => {
                  const target = surveys.find((s) => s.id === onboardingSurveyIdDraft);
                  if (target) startEditSurvey(target);
                }}
                className="px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/15 text-xs font-bold text-gray-200 whitespace-nowrap disabled:opacity-40"
              >
                Edit Survey & Rewards
              </button>
            )}
            {onboardingDirty && (
              <button
                type="button"
                disabled={savingOnboarding || !canEditOnboarding}
                onClick={async () => {
                  setSavingOnboarding(true);
                  try {
                    const updated = await dataService.updateAdminPlatformOnboarding(selectedPlatform, {
                      onboardingEnabled: onboardingEnabledDraft,
                      onboardingSurveyId: onboardingSurveyIdDraft || null,
                      onboardingFundingSource: onboardingFundingDraft,
                    });
                    setOnboardingConfig(updated);
                    setOnboardingEnabledDraft(updated.onboardingEnabled);
                    setOnboardingSurveyIdDraft(updated.onboardingSurveyId ?? '');
                    setOnboardingFundingDraft(updated.onboardingFundingSource);
                    await loadData();
                    onNotify('Onboarding survey settings saved.', 'success');
                  } catch (err) {
                    onNotify(
                      err instanceof Error ? err.message : 'Failed to save onboarding settings.',
                      'error'
                    );
                  } finally {
                    setSavingOnboarding(false);
                  }
                }}
                className="px-4 py-2 rounded-xl bg-[#00d4ff] hover:opacity-90 text-black text-xs font-extrabold uppercase tracking-wider whitespace-nowrap disabled:opacity-50"
              >
                {savingOnboarding ? 'Saving...' : 'Save Onboarding'}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Create / Edit Builder (uses FloatingSaveBar for Save / Cancel) */}
      {showEditor && (
        <div
          ref={editorRef}
          className={`glass-card-pink p-5 sm:p-6 rounded-2xl border space-y-6 scroll-mt-24 transition-all ${
            draft.editingId
              ? 'border-[#00d4ff]/55 ring-1 ring-[#00d4ff]/25'
              : 'border-[#eb008b]/30'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-4">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-extrabold uppercase tracking-wider text-white">
                  {draft.editingId ? 'Edit Internal Survey' : 'Create Internal Survey'}
                </h3>
                {draft.editingId && (
                  <span className="px-2 py-0.5 rounded-md text-[0.65rem] font-extrabold uppercase bg-[#00d4ff]/15 border border-[#00d4ff]/40 text-[#00d4ff] max-w-xs truncate">
                    Editing: {draft.title || 'Untitled Survey'}
                  </span>
                )}
              </div>
              <p className="text-xs text-gray-400 mt-0.5">
                Configure issuance scope, payouts, limits, and screening/quality questions.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-4">
              <label className="flex items-center gap-2 text-xs font-bold text-[#00d4ff] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={draft.isOnboarding}
                  onChange={(e) => setDraft((prev) => ({ ...prev, isOnboarding: e.target.checked }))}
                  className="accent-[#00d4ff] w-4 h-4"
                />
                Onboarding Survey
                <InfoHint
                  label="Onboarding Survey Flag"
                  text="Marks this survey as a profile-populating onboarding survey, enabling 'Profile Data Target' mapping per question."
                />
              </label>
              <label className="flex items-center gap-2 text-xs font-bold text-gray-200 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={draft.isActive}
                  onChange={(e) => setDraft((prev) => ({ ...prev, isActive: e.target.checked }))}
                  className="accent-[#00ff88] w-4 h-4"
                />
                Survey Active
              </label>
            </div>
          </div>

          {/* Issuance Scope */}
          <div className="space-y-3">
            <label className="flex items-center gap-1.5 text-[0.7rem] font-extrabold uppercase tracking-wider text-gray-300">
              Issuance Scope
              <InfoHint
                label="Survey Issuance Scope"
                text="Platform limits visibility to this site; Global publishes across all tenant platforms (Super Admin only); Specific User targets one member privately."
              />
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <button
                type="button"
                onClick={() => setDraft((prev) => ({ ...prev, scope: 'platform' }))}
                className={`p-3 rounded-xl border text-left transition-colors ${
                  draft.scope === 'platform'
                    ? 'bg-[#eb008b]/15 border-[#eb008b] text-white'
                    : 'bg-black/40 border-white/10 text-gray-400 hover:border-white/25'
                }`}
              >
                <div className="flex items-center gap-2 text-xs font-extrabold uppercase">
                  <Layers size={14} className="text-[#eb008b]" />
                  Platform ({selectedPlatform.toUpperCase()})
                </div>
                <p className="text-[0.7rem] text-gray-400 mt-1">Visible to all members on {selectedPlatform.toUpperCase()}.</p>
              </button>

              <button
                type="button"
                disabled={!canManageGlobal}
                onClick={() => setDraft((prev) => ({ ...prev, scope: 'global' }))}
                className={`p-3 rounded-xl border text-left transition-colors disabled:opacity-45 disabled:cursor-not-allowed ${
                  draft.scope === 'global'
                    ? 'bg-[#00d4ff]/15 border-[#00d4ff] text-white'
                    : 'bg-black/40 border-white/10 text-gray-400 hover:border-white/25'
                }`}
              >
                <div className="flex items-center gap-2 text-xs font-extrabold uppercase">
                  <Globe size={14} className="text-[#00d4ff]" />
                  Global (All Platforms)
                </div>
                <p className="text-[0.7rem] text-gray-400 mt-1">
                  {canManageGlobal ? 'Issued across every tenant platform.' : 'Requires Super Admin role.'}
                </p>
              </button>

              <button
                type="button"
                onClick={() => setDraft((prev) => ({ ...prev, scope: 'user' }))}
                className={`p-3 rounded-xl border text-left transition-colors ${
                  draft.scope === 'user'
                    ? 'bg-[#b500ff]/15 border-[#b500ff] text-white'
                    : 'bg-black/40 border-white/10 text-gray-400 hover:border-white/25'
                }`}
              >
                <div className="flex items-center gap-2 text-xs font-extrabold uppercase">
                  <UserCheck size={14} className="text-[#d98aff]" />
                  Specific User
                </div>
                <p className="text-[0.7rem] text-gray-400 mt-1">Direct assignment to one member account.</p>
              </button>
            </div>

            {draft.scope === 'user' && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 p-3 rounded-xl bg-black/30 border border-[#b500ff]/30">
                <div>
                  <label className="block text-[0.65rem] font-bold uppercase text-gray-400 mb-1">
                    Pick User on {selectedPlatform.toUpperCase()}
                  </label>
                  <select
                    value={
                      platformUsers.some(
                        (u) =>
                          u.email.toLowerCase() === draft.targetUserIdentifier.toLowerCase() ||
                          u.id === draft.targetUserIdentifier
                      )
                        ? platformUsers.find(
                            (u) =>
                              u.email.toLowerCase() === draft.targetUserIdentifier.toLowerCase() ||
                              u.id === draft.targetUserIdentifier
                          )?.email ?? ''
                        : ''
                    }
                    onChange={(e) => setDraft((prev) => ({ ...prev, targetUserIdentifier: e.target.value }))}
                    className="w-full bg-black/60 border border-white/15 rounded-xl px-3 py-2 text-xs text-white outline-none"
                  >
                    <option value="">Select a registered member...</option>
                    {platformUsers.map((u) => (
                      <option key={u.id} value={u.email}>
                        @{u.username} ({u.email})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[0.65rem] font-bold uppercase text-gray-400 mb-1">
                    Or Enter User ID / Username / Email
                  </label>
                  <input
                    value={draft.targetUserIdentifier}
                    onChange={(e) => setDraft((prev) => ({ ...prev, targetUserIdentifier: e.target.value }))}
                    placeholder="user@example.com or username"
                    className="w-full bg-black/60 border border-white/15 rounded-xl px-3 py-2 text-xs text-white outline-none"
                  />
                </div>
              </div>
            )}
          </div>

          {/* Core Survey Metadata, Rewards, Quota & Expiry */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="md:col-span-2 grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="md:col-span-2">
                <label className="block text-[0.65rem] font-bold uppercase text-gray-400 mb-1">Survey Title</label>
                <input
                  value={draft.title}
                  onChange={(e) => setDraft((prev) => ({ ...prev, title: e.target.value }))}
                  placeholder="e.g. Mobile Payout Experience Pulse Check"
                  className="w-full bg-black/50 border border-white/15 rounded-xl px-3 py-2.5 text-sm text-white outline-none focus:border-[#00d4ff]"
                />
              </div>
              <div>
                <label className="block text-[0.65rem] font-bold uppercase text-gray-400 mb-1">Est. Time (Min)</label>
                <NumericInput
                  allowEmpty
                  min={1}
                  max={120}
                  integer
                  label="Est. Time (Min)"
                  value={draft.estimatedMinutes.trim() === '' ? null : Number(draft.estimatedMinutes)}
                  onChangeValue={(v) => setDraft((prev) => ({ ...prev, estimatedMinutes: String(v) }))}
                  onEmpty={() => setDraft((prev) => ({ ...prev, estimatedMinutes: '' }))}
                  className="w-full bg-black/50 border border-white/15 rounded-xl px-3 py-2.5 text-sm text-white tabular-nums outline-none focus:border-[#00d4ff]"
                />
              </div>
            </div>

            <div className="md:col-span-2">
              <label className="block text-[0.65rem] font-bold uppercase text-gray-400 mb-1">Short Description</label>
              <input
                value={draft.description}
                onChange={(e) => setDraft((prev) => ({ ...prev, description: e.target.value }))}
                placeholder="Brief summary shown to eligible respondents before starting..."
                className="w-full bg-black/50 border border-white/15 rounded-xl px-3 py-2.5 text-xs text-white outline-none focus:border-[#00d4ff]"
              />
            </div>

            <div className="md:col-span-2 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
              <div>
                <label className="block text-[0.65rem] font-bold uppercase text-gray-400 mb-1">Reward (P)</label>
                <NumericInput
                  allowEmpty
                  min={0}
                  integer
                  label="Reward (P)"
                  value={draft.rewardP.trim() === '' ? null : Number(draft.rewardP)}
                  onChangeValue={(v) => setDraft((prev) => ({ ...prev, rewardP: String(v) }))}
                  onEmpty={() => setDraft((prev) => ({ ...prev, rewardP: '' }))}
                  className="w-full bg-black/50 border border-white/15 rounded-xl px-3 py-2 text-sm text-[#00ff88] font-bold tabular-nums outline-none"
                />
              </div>
              <div>
                <label className="block text-[0.65rem] font-bold uppercase text-gray-400 mb-1">Bonus (XP)</label>
                <NumericInput
                  allowEmpty
                  min={0}
                  integer
                  label="Bonus (XP)"
                  value={draft.rewardXp.trim() === '' ? null : Number(draft.rewardXp)}
                  onChangeValue={(v) => setDraft((prev) => ({ ...prev, rewardXp: String(v) }))}
                  onEmpty={() => setDraft((prev) => ({ ...prev, rewardXp: '' }))}
                  className="w-full bg-black/50 border border-white/15 rounded-xl px-3 py-2 text-sm text-[#00d4ff] font-bold tabular-nums outline-none"
                />
              </div>
              <div>
                <label className="flex items-center gap-1 text-[0.65rem] font-bold uppercase text-amber-300 mb-1">
                  Screen-Out (P)
                  <InfoHint
                    label="Screen-Out P Reward"
                    text="Consolation P paid if a member is screened out after passing initial Smart Screeners and reaching Screen-Out Min %."
                  />
                </label>
                <NumericInput
                  allowEmpty
                  min={0}
                  integer
                  label="Screen-Out (P)"
                  value={draft.screenoutRewardP.trim() === '' ? null : Number(draft.screenoutRewardP)}
                  onChangeValue={(v) => setDraft((prev) => ({ ...prev, screenoutRewardP: String(v) }))}
                  onEmpty={() => setDraft((prev) => ({ ...prev, screenoutRewardP: '' }))}
                  className="w-full bg-black/50 border border-amber-500/35 rounded-xl px-3 py-2 text-sm text-amber-300 font-bold tabular-nums outline-none focus:border-amber-400"
                />
              </div>
              <div>
                <label className="flex items-center gap-1 text-[0.65rem] font-bold uppercase text-amber-300 mb-1">
                  Screen-Out (XP)
                  <InfoHint
                    label="Screen-Out XP Reward"
                    text="Consolation XP credited on qualifying late screen-outs (subject to Social Guardrail daily/weekly XP caps)."
                  />
                </label>
                <NumericInput
                  allowEmpty
                  min={0}
                  integer
                  label="Screen-Out (XP)"
                  value={draft.screenoutRewardXp.trim() === '' ? null : Number(draft.screenoutRewardXp)}
                  onChangeValue={(v) => setDraft((prev) => ({ ...prev, screenoutRewardXp: String(v) }))}
                  onEmpty={() => setDraft((prev) => ({ ...prev, screenoutRewardXp: '' }))}
                  className="w-full bg-black/50 border border-amber-500/35 rounded-xl px-3 py-2 text-sm text-[#00d4ff] font-bold tabular-nums outline-none focus:border-amber-400"
                />
              </div>
              <div>
                <label className="flex items-center gap-1 text-[0.65rem] font-bold uppercase text-amber-300 mb-1">
                  Screen-Out Min %
                  <InfoHint
                    label="Screen-Out Minimum Progress"
                    text="Minimum % of survey questions a user must reach before a screen-out becomes eligible for partial P/XP compensation."
                  />
                </label>
                <NumericInput
                  allowEmpty
                  min={0}
                  max={100}
                  integer
                  label="Screen-Out Min %"
                  value={draft.screenoutMinPct.trim() === '' ? null : Number(draft.screenoutMinPct)}
                  onChangeValue={(v) => setDraft((prev) => ({ ...prev, screenoutMinPct: String(v) }))}
                  onEmpty={() => setDraft((prev) => ({ ...prev, screenoutMinPct: '' }))}
                  className="w-full bg-black/50 border border-amber-500/35 rounded-xl px-3 py-2 text-sm text-amber-200 font-bold tabular-nums outline-none focus:border-amber-400"
                />
              </div>
              <p className="col-span-2 sm:col-span-3 lg:col-span-5 text-[0.65rem] text-gray-400 leading-relaxed">
                Screen-Out P and XP default to 0 and only credit if the member gets past initial{' '}
                <span className="px-1.5 py-0.5 rounded bg-[#b500ff]/15 border border-[#b500ff]/35 text-[#d98aff] font-bold">
                  Smart Screener
                </span>{' '}
                questions and reaches at least the Screen-Out Min % completion.
              </p>
            </div>

            <div className="md:col-span-2 grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="flex items-center gap-1 text-[0.65rem] font-bold uppercase text-gray-400 mb-1">
                  Quota (Blank = Unlimited)
                  <InfoHint
                    label="Completion Quota"
                    text="Maximum clean completions allowed before the survey automatically closes as Quota Full. Screened-out or QC-failed attempts don't consume quota."
                  />
                </label>
                <NumericInput
                  allowEmpty
                  min={1}
                  integer
                  label="Completion Quota"
                  value={draft.quota.trim() === '' ? null : Number(draft.quota)}
                  onChangeValue={(v) => setDraft((prev) => ({ ...prev, quota: String(v) }))}
                  onEmpty={() => setDraft((prev) => ({ ...prev, quota: '' }))}
                  placeholder="Unlimited"
                  className="w-full bg-black/50 border border-white/15 rounded-xl px-3 py-2 text-sm text-white tabular-nums outline-none"
                />
              </div>
              <div>
                <label className="flex items-center gap-1 text-[0.65rem] font-bold uppercase text-amber-300 mb-1">
                  QC Fail Heat Threshold
                  <InfoHint
                    label="Quality Control Heat Threshold"
                    text="Each missed Quality Check adds its Heat Value to the attempt. If total accumulated heat meets or exceeds this threshold, the submission is rejected as QC Failed with zero reward."
                  />
                </label>
                <NumericInput
                  allowEmpty
                  min={1}
                  max={1000}
                  integer
                  label="QC Fail Heat Threshold"
                  value={draft.qualityThreshold.trim() === '' ? null : Number(draft.qualityThreshold)}
                  onChangeValue={(v) => setDraft((prev) => ({ ...prev, qualityThreshold: String(v) }))}
                  onEmpty={() => setDraft((prev) => ({ ...prev, qualityThreshold: '' }))}
                  placeholder="10"
                  className="w-full bg-black/50 border border-amber-500/35 rounded-xl px-3 py-2 text-sm text-amber-300 font-bold tabular-nums outline-none focus:border-amber-400"
                />
              </div>
              <div>
                <label className="block text-[0.65rem] font-bold uppercase text-gray-400 mb-1">
                  Expiry (Optional)
                </label>
                <input
                  type="datetime-local"
                  value={draft.expiresAtLocal}
                  onChange={(e) => setDraft((prev) => ({ ...prev, expiresAtLocal: e.target.value }))}
                  className="w-full bg-black/50 border border-white/15 rounded-xl px-3 py-2 text-xs text-white outline-none"
                />
              </div>
            </div>
          </div>

          {/* Collapsible Accordion Question Builder */}
          <div className="space-y-3 pt-2 border-t border-white/10">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h4 className="text-xs font-extrabold uppercase tracking-wider text-white inline-flex items-center gap-1.5">
                    Questions ({draft.questions.length})
                    <InfoHint
                      label="Question Types"
                      text="Smart Screener immediately terminates non-qualifying respondents; Regular Question collects data; Quality Check adds negative heat silently if failed until threshold is hit."
                    />
                  </h4>
                  {totalQcHeatConfigured > 0 && (
                    <span className="px-2 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 text-amber-300 text-[0.62rem] font-bold tabular-nums">
                      QC Heat Pool: {totalQcHeatConfigured} / Threshold {draft.qualityThreshold || 10}
                    </span>
                  )}
                </div>
                <p className="text-[0.7rem] text-gray-400 mt-0.5">
                  Click any question row to expand or collapse. Failed screeners end immediately; missed quality checks add negative heat until the threshold is hit.
                </p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => addQuestionToDraft('screener')}
                  className="px-3 py-1.5 rounded-lg bg-[#b500ff]/20 hover:bg-[#b500ff]/35 border border-[#b500ff]/40 text-[#e7b3ff] text-[0.68rem] font-bold uppercase whitespace-nowrap shrink-0"
                >
                  + Smart Screener
                </button>
                <button
                  type="button"
                  onClick={() => addQuestionToDraft('regular')}
                  className="px-3 py-1.5 rounded-lg bg-[#00d4ff]/15 hover:bg-[#00d4ff]/30 border border-[#00d4ff]/35 text-[#00d4ff] text-[0.68rem] font-bold uppercase whitespace-nowrap shrink-0"
                >
                  + Regular Question
                </button>
                <button
                  type="button"
                  onClick={() => addQuestionToDraft('quality_check')}
                  className="px-3 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/30 border border-amber-500/35 text-amber-300 text-[0.68rem] font-bold uppercase whitespace-nowrap shrink-0"
                >
                  + Quality Check
                </button>
              </div>
            </div>

            <div className="space-y-2">
              {draft.questions.map((q, idx) => {
                const meta = questionTypeMeta(q.questionType);
                const needsExpected = q.questionType === 'screener' || q.questionType === 'quality_check';
                const isExpanded = expandedQuestionLocalId === q.localId;

                return (
                  <div
                    key={q.localId}
                    className={`rounded-xl border transition-colors ${
                      isExpanded ? 'bg-black/55 border-white/20' : 'bg-black/35 border-white/10 hover:border-white/20'
                    }`}
                  >
                    {/* Accordion Summary Header */}
                    <div
                      role="button"
                      tabIndex={0}
                      onClick={() =>
                        setExpandedQuestionLocalId((prev) => (prev === q.localId ? null : q.localId))
                      }
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setExpandedQuestionLocalId((prev) => (prev === q.localId ? null : q.localId));
                        }
                      }}
                      className="w-full px-3.5 py-2.5 flex items-center justify-between gap-3 cursor-pointer select-none"
                    >
                      <div className="flex items-center gap-2 min-w-0 flex-1">
                        <span className="text-xs font-mono font-bold text-gray-400 shrink-0">Q{idx + 1}</span>
                        <span
                          className={`px-2 py-0.5 rounded-md text-[0.62rem] font-extrabold uppercase border shrink-0 ${meta.badge}`}
                        >
                          {meta.label}
                        </span>
                        {q.questionType === 'quality_check' && (
                          <span className="px-2 py-0.5 rounded-md text-[0.62rem] font-extrabold uppercase bg-amber-500/15 border border-amber-500/35 text-amber-300 tabular-nums shrink-0">
                            Heat +{q.qualityWeight || '5'}
                          </span>
                        )}
                        <span className="text-xs text-gray-200 font-medium truncate">
                          {q.questionText.trim() || 'Click to write question prompt...'}
                        </span>
                      </div>

                      <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => moveQuestion(idx, -1)}
                          aria-label="Move question up"
                          className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-gray-300 disabled:opacity-30"
                        >
                          <ArrowUp size={13} />
                        </button>
                        <button
                          type="button"
                          disabled={idx === draft.questions.length - 1}
                          onClick={() => moveQuestion(idx, 1)}
                          aria-label="Move question down"
                          className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-gray-300 disabled:opacity-30"
                        >
                          <ArrowDown size={13} />
                        </button>
                        <button
                          type="button"
                          disabled={draft.questions.length <= 1}
                          onClick={() => removeQuestion(q.localId)}
                          aria-label="Remove question"
                          className="p-1.5 rounded-lg bg-red-500/10 hover:bg-red-500/25 text-red-300 disabled:opacity-30"
                        >
                          <Trash2 size={13} />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedQuestionLocalId((prev) => (prev === q.localId ? null : q.localId))
                          }
                          aria-label={isExpanded ? 'Collapse question' : 'Expand question'}
                          className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-gray-300 ml-1"
                        >
                          {isExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                        </button>
                      </div>
                    </div>

                    {isExpanded && (
                      <div className="px-4 pb-4 pt-2 border-t border-white/10 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <select
                              value={q.questionType}
                              onChange={(e) => {
                                const nextType = e.target.value as InternalSurveyQuestionType;
                                updateQuestion(q.localId, (prevQ) => ({
                                  ...prevQ,
                                  questionType: nextType,
                                  qualityWeight:
                                    nextType === 'quality_check'
                                      ? prevQ.qualityWeight && Number(prevQ.qualityWeight) > 0
                                        ? prevQ.qualityWeight
                                        : '5'
                                      : '0',
                                  expectedAnswers:
                                    nextType === 'regular'
                                      ? []
                                      : prevQ.expectedAnswers.length > 0
                                        ? prevQ.expectedAnswers
                                        : prevQ.options[0]
                                          ? [prevQ.options[0]]
                                          : [],
                                }));
                              }}
                              className="bg-black/60 border border-white/15 rounded-lg px-2.5 py-1.5 text-[0.7rem] text-gray-200 font-semibold outline-none"
                            >
                              <option value="screener">Smart Screener</option>
                              <option value="regular">Regular Question</option>
                              <option value="quality_check">Quality Check</option>
                            </select>

                            <select
                              value={q.answerFormat}
                              onChange={(e) => {
                                const nextFmt = e.target.value as InternalSurveyAnswerFormat;
                                updateQuestion(q.localId, (prevQ) => ({
                                  ...prevQ,
                                  answerFormat: nextFmt,
                                }));
                              }}
                              className="bg-black/60 border border-white/15 rounded-lg px-2.5 py-1.5 text-[0.7rem] text-gray-200 font-semibold outline-none"
                            >
                              <option value="single_choice">Multiple Choice</option>
                              <option value="text">Short Text</option>
                            </select>

                            {q.questionType === 'quality_check' && (
                              <div className="flex items-center gap-1.5 bg-amber-500/10 border border-amber-500/30 rounded-lg px-2.5 py-1">
                                <span className="text-[0.65rem] font-bold uppercase text-amber-300 inline-flex items-center gap-1">
                                  Heat Value
                                  <InfoHint
                                    label="Quality Check Heat Weight"
                                    text="Heat points added to the user's submission if they fail this attention check. Hitting the survey QC Fail Heat Threshold rejects the completion."
                                  />
                                </span>
                                <NumericInput
                                  allowEmpty
                                  min={1}
                                  max={1000}
                                  integer
                                  label="Heat Value"
                                  value={q.qualityWeight.trim() === '' ? null : Number(q.qualityWeight)}
                                  onChangeValue={(v) =>
                                    updateQuestion(q.localId, (prevQ) => ({
                                      ...prevQ,
                                      qualityWeight: String(v),
                                    }))
                                  }
                                  onEmpty={() =>
                                    updateQuestion(q.localId, (prevQ) => ({
                                      ...prevQ,
                                      qualityWeight: '',
                                    }))
                                  }
                                  className="w-16 bg-black/60 border border-amber-500/35 rounded px-1.5 py-0.5 text-xs text-amber-200 font-bold tabular-nums outline-none"
                                />
                              </div>
                            )}
                          </div>
                        </div>

                        <p className="text-[0.68rem] text-gray-400">{meta.hint}</p>

                        {draft.isOnboarding && (
                          <div className="flex flex-wrap items-center gap-2 bg-[#00d4ff]/10 border border-[#00d4ff]/25 rounded-xl px-3 py-2">
                            <span className="text-[0.65rem] font-extrabold uppercase text-[#00d4ff] shrink-0 inline-flex items-center gap-1">
                              Profile Data Target
                              <InfoHint
                                label="Onboarding Profile Mapping"
                                text="Maps the user's answer on this question directly into their research profile field on completion."
                              />
                            </span>
                            <select
                              value={draft.onboardingProfileMapping[q.id || q.localId] ?? ''}
                              onChange={(e) => {
                                const val = e.target.value;
                                const key = q.id || q.localId;
                                setDraft((prev) => {
                                  const nextMap = { ...prev.onboardingProfileMapping };
                                  if (val) nextMap[key] = val;
                                  else delete nextMap[key];
                                  return { ...prev, onboardingProfileMapping: nextMap };
                                });
                              }}
                              className="flex-1 min-w-[200px] bg-black/60 border border-white/15 rounded-lg px-2.5 py-1 text-xs text-white outline-none"
                            >
                              {PROFILE_MAPPING_OPTIONS.map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                          </div>
                        )}

                        <input
                          value={q.questionText}
                          onChange={(e) =>
                            updateQuestion(q.localId, (prevQ) => ({ ...prevQ, questionText: e.target.value }))
                          }
                          placeholder="Enter question prompt..."
                          className="w-full bg-black/50 border border-white/15 rounded-xl px-3 py-2 text-xs text-white outline-none focus:border-[#00d4ff]"
                        />

                    {q.answerFormat === 'single_choice' ? (
                      <div className="space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="text-[0.65rem] font-bold uppercase text-gray-400">
                            Choices {needsExpected ? '(Click badge to mark qualifying / expected answer)' : ''}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              updateQuestion(q.localId, (prevQ) => ({
                                ...prevQ,
                                options: [...prevQ.options, `Option ${prevQ.options.length + 1}`],
                              }))
                            }
                            className="text-[0.65rem] font-bold text-[#00d4ff] hover:underline uppercase"
                          >
                            + Add Choice
                          </button>
                        </div>

                        <div className="space-y-1.5">
                          {q.options.map((opt, optIdx) => {
                            const isExpected = q.expectedAnswers.some(
                              (exp) => exp.toLowerCase() === opt.trim().toLowerCase()
                            );
                            return (
                              <div key={`${q.localId}_opt_${optIdx}`} className="flex items-center gap-2">
                                {needsExpected && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      updateQuestion(q.localId, (prevQ) => {
                                        const trimmed = opt.trim();
                                        if (!trimmed) return prevQ;
                                        if (prevQ.questionType === 'quality_check') {
                                          return { ...prevQ, expectedAnswers: [trimmed] };
                                        }
                                        const exists = prevQ.expectedAnswers.some(
                                          (e) => e.toLowerCase() === trimmed.toLowerCase()
                                        );
                                        return {
                                          ...prevQ,
                                          expectedAnswers: exists
                                            ? prevQ.expectedAnswers.filter((e) => e.toLowerCase() !== trimmed.toLowerCase())
                                            : [...prevQ.expectedAnswers, trimmed],
                                        };
                                      })
                                    }
                                    className={`px-2.5 py-1.5 rounded-lg text-[0.65rem] font-extrabold uppercase border transition-colors whitespace-nowrap shrink-0 ${
                                      isExpected
                                        ? 'bg-[#00ff88]/20 border-[#00ff88]/50 text-[#00ff88]'
                                        : 'bg-white/5 border-white/10 text-gray-400 hover:text-white'
                                    }`}
                                  >
                                    {isExpected ? 'Pass' : 'Mark Pass'}
                                  </button>
                                )}

                                <input
                                  value={opt}
                                  onChange={(e) => {
                                    const nextVal = e.target.value;
                                    updateQuestion(q.localId, (prevQ) => {
                                      const oldVal = prevQ.options[optIdx];
                                      const nextOptions = prevQ.options.map((o, i) => (i === optIdx ? nextVal : o));
                                      const nextExpected = prevQ.expectedAnswers.map((exp) =>
                                        exp.toLowerCase() === oldVal.trim().toLowerCase() ? nextVal.trim() : exp
                                      );
                                      return {
                                        ...prevQ,
                                        options: nextOptions,
                                        expectedAnswers: nextExpected.filter(Boolean),
                                      };
                                    });
                                  }}
                                  className="flex-1 bg-black/50 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none"
                                />

                                <button
                                  type="button"
                                  disabled={q.options.length <= 2}
                                  onClick={() =>
                                    updateQuestion(q.localId, (prevQ) => {
                                      const removed = prevQ.options[optIdx];
                                      return {
                                        ...prevQ,
                                        options: prevQ.options.filter((_, i) => i !== optIdx),
                                        expectedAnswers: prevQ.expectedAnswers.filter(
                                          (e) => e.toLowerCase() !== removed.trim().toLowerCase()
                                        ),
                                      };
                                    })
                                  }
                                  aria-label="Remove option"
                                  className="p-1.5 rounded-lg bg-white/5 hover:bg-red-500/20 text-gray-400 hover:text-red-300 disabled:opacity-30"
                                >
                                  <X size={12} />
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ) : (
                      needsExpected && (
                        <div>
                          <label className="block text-[0.65rem] font-bold uppercase text-gray-400 mb-1">
                            Accepted Answer(s) (comma-separated, case-insensitive)
                          </label>
                          <input
                            value={q.expectedTextRaw}
                            onChange={(e) =>
                              updateQuestion(q.localId, (prevQ) => ({ ...prevQ, expectedTextRaw: e.target.value }))
                            }
                            placeholder="e.g. blue, navy"
                            className="w-full bg-black/50 border border-amber-500/30 rounded-lg px-3 py-2 text-xs text-white outline-none"
                          />
                        </div>
                      )
                    )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Responses & Answers Inspector */}
      {responsesViewer && (
        <div className="glass-card-purple p-5 sm:p-6 rounded-2xl border border-[#00d4ff]/35 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-white/10 pb-4">
            <div>
              <div className="text-[0.65rem] font-extrabold uppercase tracking-wider text-[#00d4ff]">
                Survey Answers &amp; Results
              </div>
              <h3 className="text-base font-extrabold text-white mt-0.5">{responsesViewer.survey.title}</h3>
              <div className="flex flex-wrap gap-3 mt-1.5 text-xs text-gray-300 tabular-nums">
                <span className="text-[#00ff88] font-bold">
                  {responsesViewer.survey.completionsCount} Completed
                </span>
                <span>{responsesViewer.survey.screenedOutCount} Screened Out</span>
                <span className="text-amber-300">{responsesViewer.survey.failedQualityCount} QC Failed</span>
                <span className="text-amber-200/80">
                  QC Threshold: {responsesViewer.survey.qualityThreshold}
                </span>
                <span className="text-gray-400">
                  Total Attempts: {responsesViewer.responses.length}
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setResponsesViewer(null)}
              className="p-2 rounded-xl bg-white/5 hover:bg-white/15 border border-white/10 text-gray-300 hover:text-white"
              aria-label="Close responses viewer"
            >
              <X size={15} />
            </button>
          </div>

          {/* Per-question choice summary */}
          <div className="space-y-3">
            <h4 className="text-xs font-extrabold uppercase tracking-wider text-gray-300">
              Question Breakdown
            </h4>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {responsesViewer.questionBreakdown.map((qb, idx) => (
                <div key={qb.questionId} className="p-3.5 rounded-xl bg-black/40 border border-white/10 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-xs font-bold text-white">
                      <span className="text-[#00d4ff] font-mono mr-1.5">Q{idx + 1}</span>
                      {qb.questionText}
                    </p>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {qb.questionType === 'quality_check' && (
                        <span className="px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 text-amber-300 text-[0.6rem] font-extrabold tabular-nums">
                          Heat +{qb.qualityWeight}
                        </span>
                      )}
                      <span className="text-[0.65rem] text-gray-400 tabular-nums">
                        {qb.totalAnswers} ans
                      </span>
                    </div>
                  </div>

                  {qb.answerFormat === 'single_choice' ? (
                    <div className="space-y-1.5 pt-1">
                      {qb.choiceCounts.map((c) => {
                        const pct = qb.totalAnswers > 0 ? Math.round((c.count / qb.totalAnswers) * 100) : 0;
                        return (
                          <div key={c.option} className="space-y-0.5">
                            <div className="flex justify-between text-[0.7rem] text-gray-300 tabular-nums">
                              <span>{c.option}</span>
                              <span className="font-bold text-white">
                                {c.count} ({pct}%)
                              </span>
                            </div>
                            <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                              <div
                                className="h-full bg-[#00d4ff]"
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="text-[0.7rem] text-gray-400">
                      Short-text responses are shown in the respondent log below.
                    </p>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* Individual Respondent Answers */}
          <div className="space-y-3">
            <h4 className="text-xs font-extrabold uppercase tracking-wider text-gray-300">
              Individual Submissions ({responsesViewer.responses.length})
            </h4>

            {responsesViewer.responses.length === 0 ? (
              <p className="text-xs text-gray-400 py-4 text-center bg-black/30 rounded-xl border border-white/5">
                No members have submitted this survey yet.
              </p>
            ) : (
              <div className="space-y-2.5 max-h-[420px] overflow-y-auto pr-1">
                {responsesViewer.responses.map((entry) => (
                  <div
                    key={entry.id}
                    className="p-3.5 rounded-xl bg-black/45 border border-white/10 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-extrabold text-white">@{entry.username}</span>
                        {entry.email && <span className="text-gray-400">({entry.email})</span>}
                        <span
                          className={`px-2 py-0.5 rounded-md text-[0.62rem] font-extrabold uppercase border ${
                            entry.outcome === 'completed'
                              ? 'bg-[#00ff88]/15 border-[#00ff88]/30 text-[#00ff88]'
                              : entry.outcome === 'screened_out'
                                ? 'bg-amber-500/15 border-amber-500/30 text-amber-300'
                                : 'bg-red-500/15 border-red-500/30 text-red-300'
                          }`}
                        >
                          {entry.outcome === 'completed'
                            ? `Completed (+P${entry.rewardCredited}, +${entry.xpCredited} XP)`
                            : entry.outcome === 'screened_out'
                              ? entry.rewardCredited > 0 || entry.xpCredited > 0
                                ? `Screened Out (${[
                                    entry.rewardCredited > 0 ? `+P${entry.rewardCredited}` : '',
                                    entry.xpCredited > 0 ? `+${entry.xpCredited} XP` : '',
                                  ]
                                    .filter(Boolean)
                                    .join(', ')})`
                                : 'Screened Out'
                              : 'QC Failed'}
                        </span>
                        <span className="px-2 py-0.5 rounded-md text-[0.62rem] font-bold bg-amber-500/10 border border-amber-500/25 text-amber-200 tabular-nums inline-flex items-center gap-1">
                          Heat: {entry.qualityScore} / {responsesViewer.survey.qualityThreshold}
                          <InfoHint
                            label="Quality Heat Score"
                            text="Accumulated quality-check penalty points for this submission versus the survey's rejection threshold."
                          />
                        </span>
                      </div>
                      <span className="text-[0.68rem] text-gray-400 tabular-nums">
                        {new Date(entry.createdAt).toLocaleString()}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                      {responsesViewer.survey.questions.map((q, qIdx) => (
                        <div key={q.id} className="px-2.5 py-1.5 rounded-lg bg-white/5 text-[0.7rem]">
                          <div className="text-gray-400 truncate">
                            Q{qIdx + 1}: {q.questionText}
                          </div>
                          <div className="text-white font-semibold mt-0.5 break-words">
                            {entry.answers[q.id] || '—'}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Existing Internal Surveys List */}
      <div className="glass-card-purple p-5 rounded-2xl border border-white/10 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-extrabold uppercase tracking-wider text-gray-300">
            Issued Internal Surveys ({surveys.length})
          </h3>
          {loading && <span className="text-xs text-gray-400">Refreshing...</span>}
        </div>

        {!loading && surveys.length === 0 ? (
          <div className="py-10 text-center space-y-2 border border-dashed border-white/10 rounded-xl">
            <Sparkles size={22} className="mx-auto text-[#00d4ff]" />
            <p className="text-sm font-bold text-white">No internal surveys yet</p>
            <p className="text-xs text-gray-400">
              Click "New Internal Survey" above to publish a global, platform, or user-specific survey.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {surveys.map((survey) => {
              const expired = Boolean(survey.expiresAt && Date.parse(survey.expiresAt) <= Date.now());
              const effectiveActive =
                survey.id in pendingActiveToggles ? pendingActiveToggles[survey.id] : survey.isActive;
              const isToggleDirty = survey.id in pendingActiveToggles;
              const quotaFull = survey.quota !== null && survey.completionsCount >= survey.quota;
              const screenerCount = survey.questions.filter((q) => q.questionType === 'screener').length;
              const qcCount = survey.questions.filter((q) => q.questionType === 'quality_check').length;
              const isGlobalSurvey = survey.scope === 'global';
              const canEditThis = !isGlobalSurvey || canManageGlobal;
              const totalAttempts = survey.completionsCount + survey.screenedOutCount + survey.failedQualityCount;
              const isBeingEdited = showEditor && draft.editingId === survey.id;
              const screenoutParts = [
                survey.screenoutRewardP > 0 ? `P${survey.screenoutRewardP}` : '',
                survey.screenoutRewardXp > 0 ? `${survey.screenoutRewardXp} XP` : '',
              ].filter(Boolean);

              return (
                <div
                  key={survey.id}
                  className={`p-4 rounded-xl border flex flex-col lg:flex-row lg:items-center justify-between gap-4 transition-colors ${
                    isBeingEdited
                      ? 'bg-[#00d4ff]/10 border-[#00d4ff]/60 ring-1 ring-[#00d4ff]/30'
                      : isToggleDirty
                        ? 'bg-[#eb008b]/10 border-[#eb008b]/40'
                        : 'bg-black/40 border-white/10'
                  }`}
                >
                  <div className="space-y-2 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`px-2 py-0.5 rounded-md text-[0.65rem] font-extrabold uppercase border ${
                          survey.scope === 'global'
                            ? 'bg-[#00d4ff]/15 border-[#00d4ff]/35 text-[#00d4ff]'
                            : survey.scope === 'user'
                              ? 'bg-[#b500ff]/15 border-[#b500ff]/35 text-[#e7b3ff]'
                              : 'bg-[#eb008b]/15 border-[#eb008b]/35 text-[#eb008b]'
                        }`}
                      >
                        {survey.scope === 'global'
                          ? 'Global'
                          : survey.scope === 'user'
                            ? `User: ${survey.targetUsername || survey.targetEmail || survey.targetUserId}`
                            : `Platform: ${(survey.platformId || selectedPlatform).toUpperCase()}`}
                      </span>

                      <span
                        className={`px-2 py-0.5 rounded-md text-[0.65rem] font-extrabold uppercase border ${
                          !effectiveActive
                            ? 'bg-gray-500/15 border-gray-500/30 text-gray-400'
                            : expired
                              ? 'bg-red-500/15 border-red-500/30 text-red-300'
                              : quotaFull
                                ? 'bg-amber-500/15 border-amber-500/30 text-amber-300'
                                : 'bg-[#00ff88]/15 border-[#00ff88]/30 text-[#00ff88]'
                        }`}
                      >
                        {!effectiveActive
                          ? 'Paused'
                          : expired
                            ? 'Expired'
                            : quotaFull
                              ? 'Quota Full'
                              : 'Live'}
                      </span>

                      {(survey.isOnboarding || onboardingConfig?.onboardingSurveyId === survey.id) && (
                        <span className="px-2 py-0.5 rounded-md text-[0.62rem] font-extrabold uppercase bg-[#00d4ff]/15 border border-[#00d4ff]/40 text-[#00d4ff]">
                          {onboardingConfig?.onboardingSurveyId === survey.id && onboardingConfig?.onboardingEnabled
                            ? 'Active Onboarding'
                            : 'Onboarding'}
                        </span>
                      )}

                      {isBeingEdited && (
                        <span className="px-2 py-0.5 rounded-md text-[0.62rem] font-extrabold uppercase bg-[#00d4ff]/20 border border-[#00d4ff]/45 text-[#00d4ff]">
                          Editing
                        </span>
                      )}

                      {isToggleDirty && (
                        <span className="text-[0.62rem] font-extrabold uppercase text-[#eb008b]">
                          · Unsaved
                        </span>
                      )}

                      <span className="text-xs font-extrabold text-white truncate">{survey.title}</span>
                    </div>

                    {survey.description && <p className="text-xs text-gray-400">{survey.description}</p>}

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[0.7rem] text-gray-300 tabular-nums">
                      <span className="text-[#00ff88] font-bold">P{survey.rewardP}</span>
                      <span className="text-[#00d4ff] font-bold">{survey.rewardXp} XP</span>
                      {screenoutParts.length > 0 && (
                        <span className="text-amber-300 font-bold">
                          Screen-Out: {screenoutParts.join(' + ')} (≥{survey.screenoutMinPct}%)
                        </span>
                      )}
                      <span className="flex items-center gap-1">
                        <CheckCircle2 size={12} className="text-[#00ff88]" />
                        {survey.completionsCount} / {survey.quota ?? '∞'} Completed
                      </span>
                      <span>Screened Out: {survey.screenedOutCount}</span>
                      <span className="flex items-center gap-1 text-amber-300">
                        <ShieldCheck size={12} />
                        QC Failed: {survey.failedQualityCount} (Max Heat {survey.qualityThreshold})
                      </span>
                      <span>
                        {survey.questions.length} Qs ({screenerCount} Screener · {qcCount} QC)
                      </span>
                      {survey.expiresAt && (
                        <span className="flex items-center gap-1 text-gray-400">
                          <Clock size={12} />
                          Exp: {new Date(survey.expiresAt).toLocaleString()}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={loadingResponsesId === survey.id}
                      onClick={() => openResponsesViewer(survey.id)}
                      className={`px-3 py-1.5 rounded-lg border text-xs font-bold flex items-center gap-1.5 whitespace-nowrap ${
                        responsesViewer?.survey.id === survey.id
                          ? 'bg-[#00d4ff] text-black border-[#00d4ff]'
                          : 'bg-white/5 hover:bg-white/10 border-white/10 text-gray-200'
                      }`}
                    >
                      <BarChart3 size={12} />
                      {loadingResponsesId === survey.id ? 'Loading...' : `Answers (${totalAttempts})`}
                    </button>

                    {canEditThis && (
                      <>
                        <button
                          type="button"
                          onClick={() => stageToggleActive(survey)}
                          className="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-bold text-gray-200 whitespace-nowrap"
                        >
                          {effectiveActive ? 'Pause' : 'Resume'}
                        </button>
                        <button
                          type="button"
                          disabled={isFormDirty && draft.editingId !== survey.id}
                          onClick={() => startEditSurvey(survey)}
                          className={`px-3 py-1.5 rounded-lg border text-xs font-bold flex items-center gap-1 whitespace-nowrap disabled:opacity-40 ${
                            isBeingEdited
                              ? 'bg-[#00d4ff] text-black border-[#00d4ff]'
                              : 'bg-[#00d4ff]/15 hover:bg-[#00d4ff]/25 border-[#00d4ff]/30 text-[#00d4ff]'
                          }`}
                        >
                          <Edit3 size={12} /> {isBeingEdited ? 'Editing' : 'Edit'}
                        </button>
                        {confirmDeleteId === survey.id ? (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleDelete(survey.id)}
                              className="px-2.5 py-1.5 rounded-lg bg-red-500 text-white text-xs font-extrabold whitespace-nowrap"
                            >
                              Confirm
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-2 py-1.5 rounded-lg bg-white/10 text-gray-300 text-xs font-bold whitespace-nowrap"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(survey.id)}
                            aria-label="Delete internal survey"
                            className="p-2 rounded-lg bg-red-500/10 hover:bg-red-500/25 border border-red-500/25 text-red-300"
                          >
                            <Trash2 size={13} />
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <FloatingSaveBar
        visible={hasUnsavedChanges}
        subtitle={`${selectedPlatform.toUpperCase()} ${
          isFormDirty
            ? draft.editingId
              ? 'Internal Survey Edits'
              : 'New Internal Survey Draft'
            : `${pendingToggleEntries.length} Status Toggle${pendingToggleEntries.length === 1 ? '' : 's'}`
        }`}
        saveLabel={isFormDirty && !draft.editingId && !hasPendingToggles ? 'Publish Survey' : 'Save Changes'}
        saving={saving}
        onSave={handleSaveAll}
        onCancel={handleCancelAll}
      />
    </div>
  );
}
