import { type FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ClipboardCheck,
  ClipboardList,
  ExternalLink,
  Info,
  Send,
  Star,
  X,
} from 'lucide-react';
import { ApiError, dataService } from '../services/dataService';
import { APP_VERSION } from '../version';
import type { Section } from '../App';
import type {
  AlphaFeedbackAnswerValue,
  AlphaFeedbackFormDefinition,
  AlphaFeedbackQuestion,
} from '../types';

interface AlphaFeedbackWidgetProps {
  userId: string;
  paused?: boolean;
  onNotify?: (message: string, type?: 'success' | 'info' | 'error') => void;
  availableSections?: Section[];
  onNavigateSection?: (section: Section) => void;
}

type AreaStatus = 'not_started' | 'started' | 'completed';

interface AreaGuide {
  shortLabel: string;
  whatIsIt: string;
  targetSection?: Section;
  targetLabel?: string;
  lockedHint?: string;
}

const AREA_GUIDES: Record<string, AreaGuide> = {
  'Landing Page': {
    shortLabel: 'Landing Page',
    whatIsIt: 'The public welcome website you saw before signing up or logging in.',
  },
  'Account Creation & Sign-In/Out': {
    shortLabel: 'Account & Sign-In',
    whatIsIt: 'The screens for creating a new account, signing in, and signing out.',
  },
  'Onboarding Survey': {
    shortLabel: 'Onboarding',
    whatIsIt: 'The welcome profile survey shown right after you first created your account.',
  },
  Surveys: {
    shortLabel: 'Surveys',
    whatIsIt: 'The Surveys tab where you browse available surveys and complete them.',
    targetSection: 'surveys',
    targetLabel: 'Open Surveys',
  },
  Arena: {
    shortLabel: 'Arena',
    whatIsIt: 'The Challenge Arena tab for competitions, rules pop-ups, and playing Tile Blitz.',
    targetSection: 'arena',
    targetLabel: 'Open Arena',
    lockedHint: 'Unlocks at Level 3 — you can skip this area if you haven’t unlocked it yet.',
  },
  Social: {
    shortLabel: 'Social',
    whatIsIt: 'The Social tab with the Earnings Leaderboard and Arena Hall of Fame.',
    targetSection: 'social',
    targetLabel: 'Open Social',
    lockedHint: 'Unlocks at Level 3 — you can skip this area if you haven’t unlocked it yet.',
  },
  Perks: {
    shortLabel: 'Perks',
    whatIsIt: 'The Perks tab for gifts, polls, missions, and level-unlocked rewards.',
    targetSection: 'incentives',
    targetLabel: 'Open Perks',
  },
  Me: {
    shortLabel: 'Me',
    whatIsIt: 'The Me tab containing Account, Profile, Level Rewards, and Analytics.',
    targetSection: 'account',
    targetLabel: 'Open Me',
  },
  'Overall App': {
    shortLabel: 'Overall App',
    whatIsIt: 'Your overall impression of SocialSurveys as a whole.',
  },
};

const DRAFT_KEY_PREFIX = 'ss_alpha_feedback_draft_';

function readDraft(userId: string): Record<string, AlphaFeedbackAnswerValue> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(`${DRAFT_KEY_PREFIX}${userId}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, AlphaFeedbackAnswerValue>)
      : {};
  } catch {
    return {};
  }
}

function writeDraft(userId: string, answers: Record<string, AlphaFeedbackAnswerValue>) {
  if (typeof window === 'undefined') return;
  try {
    const hasAny = Object.values(answers).some((val) => {
      if (val === null || val === undefined) return false;
      if (typeof val === 'string') return val.length > 0;
      if (Array.isArray(val)) return val.length > 0;
      return true;
    });
    if (!hasAny) {
      window.localStorage.removeItem(`${DRAFT_KEY_PREFIX}${userId}`);
      return;
    }
    window.localStorage.setItem(`${DRAFT_KEY_PREFIX}${userId}`, JSON.stringify(answers));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

function clearDraft(userId: string) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(`${DRAFT_KEY_PREFIX}${userId}`);
  } catch {
    // Ignore storage errors
  }
}

function isQuestionAnswered(question: AlphaFeedbackQuestion, val: AlphaFeedbackAnswerValue): boolean {
  if (question.type === 'short_text' || question.type === 'long_text' || question.type === 'single_choice') {
    return typeof val === 'string' && val.trim().length > 0;
  }
  if (question.type === 'multi_choice') {
    return Array.isArray(val) && val.length > 0;
  }
  if (question.type === 'rating' || question.type === 'scale') {
    return typeof val === 'number';
  }
  if (question.type === 'yes_no') {
    return typeof val === 'boolean';
  }
  return false;
}

function getAreaName(question: AlphaFeedbackQuestion): string {
  const sec = question.section?.trim();
  if (!sec) return 'Overall App';
  return sec.split(' — ')[0].trim();
}

function getSubSectionTitle(question: AlphaFeedbackQuestion): string | null {
  const sec = question.section?.trim();
  if (!sec || !sec.includes(' — ')) return null;
  return sec.split(' — ').slice(1).join(' — ').trim();
}

function getDisplayLabel(question: AlphaFeedbackQuestion): string {
  if (question.label.includes(' — ')) {
    return question.label.split(' — ').slice(1).join(' — ').trim();
  }
  return question.label;
}

function computeAreaStatus(
  questions: AlphaFeedbackQuestion[],
  answers: Record<string, AlphaFeedbackAnswerValue>
): AreaStatus {
  const answeredCount = questions.filter((q) => isQuestionAnswered(q, answers[q.id])).length;
  if (answeredCount === 0) return 'not_started';

  const requiredQuestions = questions.filter((q) => q.required);
  if (requiredQuestions.length > 0) {
    const allRequiredDone = requiredQuestions.every((q) => isQuestionAnswered(q, answers[q.id]));
    return allRequiredDone ? 'completed' : 'started';
  }

  // Optional-only areas (e.g. Level 3 Arena / Social): completed once every non-text rating question is answered
  const nonTextQuestions = questions.filter((q) => q.type !== 'short_text' && q.type !== 'long_text');
  const targets = nonTextQuestions.length > 0 ? nonTextQuestions : questions;
  const allTargetsDone = targets.every((q) => isQuestionAnswered(q, answers[q.id]));
  return allTargetsDone ? 'completed' : 'started';
}

const STATUS_DOT_CLASS: Record<AreaStatus, string> = {
  not_started: 'bg-red-500 shadow-[0_0_6px_rgba(239,68,68,0.65)]',
  started: 'bg-[#00d4ff] shadow-[0_0_6px_rgba(0,212,255,0.65)]',
  completed: 'bg-[#00ff88] shadow-[0_0_6px_rgba(0,255,136,0.65)]',
};

const STATUS_TEXT: Record<AreaStatus, string> = {
  not_started: 'Not started',
  started: 'In progress',
  completed: 'Completed',
};

export default function AlphaFeedbackWidget({
  userId,
  paused = false,
  onNotify,
  availableSections,
  onNavigateSection,
}: AlphaFeedbackWidgetProps) {
  const [form, setForm] = useState<AlphaFeedbackFormDefinition | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [justSubmitted, setJustSubmitted] = useState(false);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [isOpen, setIsOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [activeArea, setActiveArea] = useState<string>('');
  const [missingIds, setMissingIds] = useState<string[]>([]);
  const [answers, setAnswers] = useState<Record<string, AlphaFeedbackAnswerValue>>(() =>
    readDraft(userId)
  );
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const questionRefs = useRef<Record<string, HTMLDivElement | null>>({});

  useEffect(() => {
    let active = true;
    setLoadingStatus(true);
    setJustSubmitted(false);
    setIsOpen(false);
    setAnswers(readDraft(userId));
    setErrorMsg(null);
    setMissingIds([]);

    dataService
      .getAlphaFeedbackStatus()
      .then((res) => {
        if (!active) return;
        setForm(res.form);
        setSubmitted(res.submitted);
        if (res.submitted) {
          clearDraft(userId);
          setAnswers({});
        }
      })
      .catch(() => {
        if (!active) return;
        setForm(null);
      })
      .finally(() => {
        if (active) setLoadingStatus(false);
      });

    return () => {
      active = false;
    };
  }, [userId]);

  useEffect(() => {
    if (loadingStatus || submitted) return;
    writeDraft(userId, answers);
  }, [userId, answers, loadingStatus, submitted]);

  useEffect(() => {
    if (paused && isOpen) {
      setIsOpen(false);
    }
  }, [paused, isOpen]);

  const areas = useMemo(() => {
    const questions = form?.questions ?? [];
    const map = new Map<string, AlphaFeedbackQuestion[]>();
    for (const q of questions) {
      const areaName = getAreaName(q);
      const list = map.get(areaName);
      if (list) list.push(q);
      else map.set(areaName, [q]);
    }
    return Array.from(map.entries()).map(([name, areaQuestions]) => {
      const subGroups: Array<{
        title: string | null;
        note?: string;
        questions: AlphaFeedbackQuestion[];
      }> = [];
      for (const q of areaQuestions) {
        const subTitle = getSubSectionTitle(q);
        const last = subGroups[subGroups.length - 1];
        if (last && last.title === subTitle) {
          last.questions.push(q);
        } else {
          subGroups.push({
            title: subTitle,
            note: q.sectionNote,
            questions: [q],
          });
        }
      }
      return {
        name,
        guide: AREA_GUIDES[name] ?? {
          shortLabel: name,
          whatIsIt: '',
        },
        questions: areaQuestions,
        subGroups,
      };
    });
  }, [form?.questions]);

  useEffect(() => {
    if (areas.length > 0 && !areas.some((a) => a.name === activeArea)) {
      setActiveArea(areas[0].name);
    }
  }, [areas, activeArea]);

  useEffect(() => {
    if (!isOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        handleClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isOpen, justSubmitted]);

  const handleClose = () => {
    setIsOpen(false);
    if (justSubmitted) {
      setJustSubmitted(false);
    }
  };

  const selectArea = (areaName: string) => {
    setActiveArea(areaName);
    setErrorMsg(null);
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleViewAreaInApp = (section: Section) => {
    setIsOpen(false);
    onNavigateSection?.(section);
    onNotify?.('Feedback draft saved — tap the blue icon on the bottom left to continue.', 'info');
  };

  if (paused || loadingStatus || !form || !form.enabled) return null;
  if (submitted && !isOpen && !justSubmitted) return null;

  const hasSavedDraft = Object.values(answers).some((val) => {
    if (val === null || val === undefined) return false;
    if (typeof val === 'string') return val.trim().length > 0;
    if (Array.isArray(val)) return val.length > 0;
    return true;
  });

  const allRequiredQuestions = form.questions.filter((q) => q.required);
  const completedRequiredCount = allRequiredQuestions.filter((q) =>
    isQuestionAnswered(q, answers[q.id])
  ).length;

  const activeAreaIndex = Math.max(
    0,
    areas.findIndex((a) => a.name === activeArea)
  );
  const currentArea = areas[activeAreaIndex] ?? null;

  const setAnswer = (questionId: string, value: AlphaFeedbackAnswerValue) => {
    setAnswers((prev) => ({ ...prev, [questionId]: value }));
    setMissingIds((prev) => (prev.includes(questionId) ? prev.filter((id) => id !== questionId) : prev));
    if (errorMsg) setErrorMsg(null);
  };

  const toggleMultiOption = (questionId: string, option: string) => {
    setAnswers((prev) => {
      const current = Array.isArray(prev[questionId]) ? (prev[questionId] as string[]) : [];
      const next = current.includes(option)
        ? current.filter((item) => item !== option)
        : [...current, option];
      return { ...prev, [questionId]: next };
    });
    setMissingIds((prev) => (prev.includes(questionId) ? prev.filter((id) => id !== questionId) : prev));
    if (errorMsg) setErrorMsg(null);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!form || form.questions.length === 0 || submitting || submitted) return;

    const missingRequired = form.questions.filter(
      (q) => q.required && !isQuestionAnswered(q, answers[q.id])
    );

    if (missingRequired.length > 0) {
      const firstMissing = missingRequired[0];
      const targetArea = getAreaName(firstMissing);
      const missingAreaNames = Array.from(new Set(missingRequired.map((q) => getAreaName(q))));
      setMissingIds(missingRequired.map((q) => q.id));
      setActiveArea(targetArea);
      setErrorMsg(
        `Please complete the required questions first (${missingRequired.length} remaining in: ${missingAreaNames.join(', ')}).`
      );
      window.setTimeout(() => {
        const el = questionRefs.current[firstMissing.id];
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }, 60);
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
    setMissingIds([]);
    try {
      await dataService.submitAlphaFeedback({
        answers,
        appVersion: APP_VERSION,
      });
      clearDraft(userId);
      setAnswers({});
      setSubmitted(true);
      setJustSubmitted(true);
      onNotify?.('Alpha feedback submitted. Thank you!', 'success');
    } catch (err) {
      if (err instanceof ApiError && err.code === 'ALREADY_SUBMITTED') {
        clearDraft(userId);
        setAnswers({});
        setSubmitted(true);
        setJustSubmitted(true);
        return;
      }
      setErrorMsg(err instanceof Error ? err.message : 'Unable to submit feedback right now.');
    } finally {
      setSubmitting(false);
    }
  };

  const renderQuestionInput = (question: AlphaFeedbackQuestion) => {
    const value = answers[question.id];

    if (question.type === 'short_text') {
      const str = typeof value === 'string' ? value : '';
      const maxLen = question.maxLength ?? 240;
      return (
        <div className="space-y-1.5">
          <input
            type="text"
            value={str}
            maxLength={maxLen}
            onChange={(e) => setAnswer(question.id, e.target.value)}
            placeholder={question.placeholder || 'Type your answer...'}
            className="w-full bg-black/50 border border-white/15 focus:border-[#00d4ff] rounded-xl px-4 py-3 text-sm text-white placeholder:text-gray-500 outline-none transition-colors"
          />
          <div className="text-right text-[0.65rem] text-gray-500">
            {str.length}/{maxLen}
          </div>
        </div>
      );
    }

    if (question.type === 'long_text') {
      const str = typeof value === 'string' ? value : '';
      const maxLen = question.maxLength ?? 2000;
      return (
        <div className="space-y-1.5">
          <textarea
            rows={3}
            value={str}
            maxLength={maxLen}
            onChange={(e) => setAnswer(question.id, e.target.value)}
            placeholder={question.placeholder || 'Share as much detail as you like...'}
            className="w-full bg-black/50 border border-white/15 focus:border-[#00d4ff] rounded-xl px-4 py-3 text-sm text-white placeholder:text-gray-500 outline-none transition-colors resize-y min-h-[92px]"
          />
          <div className="text-right text-[0.65rem] text-gray-500">
            {str.length}/{maxLen}
          </div>
        </div>
      );
    }

    if (question.type === 'single_choice') {
      const options = question.options ?? [];
      return (
        <div className="space-y-2">
          {options.map((option) => {
            const selected = value === option;
            return (
              <button
                key={option}
                type="button"
                onClick={() => setAnswer(question.id, option)}
                className={`w-full text-left px-4 py-3 rounded-xl border text-sm transition-colors flex items-center gap-3 ${
                  selected
                    ? 'bg-[#00d4ff]/15 border-[#00d4ff] text-white'
                    : 'bg-white/[0.03] border-white/10 text-gray-300 hover:border-white/25 hover:text-white'
                }`}
              >
                <span
                  className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                    selected ? 'border-[#00d4ff] bg-[#00d4ff]' : 'border-gray-500'
                  }`}
                >
                  {selected && <span className="w-1.5 h-1.5 rounded-full bg-[#020202]" />}
                </span>
                <span className="leading-snug">{option}</span>
              </button>
            );
          })}
        </div>
      );
    }

    if (question.type === 'multi_choice') {
      const options = question.options ?? [];
      const selectedArr = Array.isArray(value) ? value : [];
      return (
        <div className="space-y-2">
          {options.map((option) => {
            const selected = selectedArr.includes(option);
            return (
              <button
                key={option}
                type="button"
                onClick={() => toggleMultiOption(question.id, option)}
                className={`w-full text-left px-4 py-3 rounded-xl border text-sm transition-colors flex items-center gap-3 ${
                  selected
                    ? 'bg-[#eb008b]/15 border-[#eb008b] text-white'
                    : 'bg-white/[0.03] border-white/10 text-gray-300 hover:border-white/25 hover:text-white'
                }`}
              >
                <span
                  className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                    selected ? 'border-[#eb008b] bg-[#eb008b] text-white' : 'border-gray-500'
                  }`}
                >
                  {selected && <Check size={12} strokeWidth={3} />}
                </span>
                <span className="leading-snug">{option}</span>
              </button>
            );
          })}
        </div>
      );
    }

    if (question.type === 'rating') {
      const min = question.min ?? 1;
      const max = question.max ?? 5;
      const current = typeof value === 'number' ? value : 0;
      const stars = Array.from({ length: max - min + 1 }, (_, i) => min + i);
      return (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            {stars.map((num) => {
              const filled = current >= num;
              return (
                <button
                  key={num}
                  type="button"
                  onClick={() => setAnswer(question.id, num)}
                  aria-label={`Rate ${num} out of ${max}`}
                  className={`w-11 h-11 rounded-xl border flex items-center justify-center transition-colors ${
                    filled
                      ? 'bg-amber-400/20 border-amber-400 text-amber-300'
                      : 'bg-white/[0.03] border-white/10 text-gray-500 hover:border-white/30 hover:text-gray-300'
                  }`}
                >
                  <Star size={20} fill={filled ? 'currentColor' : 'none'} />
                </button>
              );
            })}
            {current > 0 && (
              <span className="text-xs font-bold text-amber-300 ml-1 tabular-nums">
                {current}/{max}
              </span>
            )}
          </div>
          {(question.minLabel || question.maxLabel) && (
            <div className="flex justify-between text-[0.65rem] text-gray-500 uppercase tracking-wider max-w-[260px]">
              <span>{question.minLabel || ''}</span>
              <span>{question.maxLabel || ''}</span>
            </div>
          )}
        </div>
      );
    }

    if (question.type === 'scale') {
      const min = question.min ?? 0;
      const max = question.max ?? 10;
      const current = typeof value === 'number' ? value : null;
      const steps = Array.from({ length: max - min + 1 }, (_, i) => min + i);
      return (
        <div className="space-y-2">
          <div className="grid grid-cols-6 sm:flex sm:flex-wrap gap-1.5">
            {steps.map((num) => {
              const selected = current === num;
              return (
                <button
                  key={num}
                  type="button"
                  onClick={() => setAnswer(question.id, num)}
                  className={`h-10 sm:min-w-[40px] rounded-xl border text-xs font-extrabold transition-colors ${
                    selected
                      ? 'bg-[#00d4ff] border-[#00d4ff] text-[#020202]'
                      : 'bg-white/[0.03] border-white/10 text-gray-300 hover:border-white/30 hover:text-white'
                  }`}
                >
                  {num}
                </button>
              );
            })}
          </div>
          {(question.minLabel || question.maxLabel) && (
            <div className="flex justify-between text-[0.65rem] text-gray-500 uppercase tracking-wider">
              <span>{question.minLabel || ''}</span>
              <span>{question.maxLabel || ''}</span>
            </div>
          )}
        </div>
      );
    }

    if (question.type === 'yes_no') {
      return (
        <div className="grid grid-cols-2 gap-3 max-w-xs">
          {[
            { label: 'Yes', val: true },
            { label: 'No', val: false },
          ].map((item) => {
            const selected = value === item.val;
            return (
              <button
                key={item.label}
                type="button"
                onClick={() => setAnswer(question.id, item.val)}
                className={`py-3 rounded-xl border text-xs font-extrabold uppercase tracking-widest transition-colors ${
                  selected
                    ? 'bg-[#00ff88]/20 border-[#00ff88] text-[#00ff88]'
                    : 'bg-white/[0.03] border-white/10 text-gray-300 hover:border-white/25 hover:text-white'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      );
    }

    return null;
  };

  const canJumpToCurrentArea = Boolean(
    currentArea?.guide.targetSection &&
      onNavigateSection &&
      (!availableSections || availableSections.includes(currentArea.guide.targetSection))
  );

  const isCurrentAreaLocked = Boolean(
    currentArea?.guide.targetSection &&
      availableSections &&
      !availableSections.includes(currentArea.guide.targetSection)
  );

  return (
    <>
      {!submitted && (
        <motion.button
          type="button"
          whileHover={{ scale: 1.1 }}
          whileTap={{ scale: 0.92 }}
          onClick={() => setIsOpen(true)}
          title={hasSavedDraft ? `${form.title} (draft saved)` : form.title}
          aria-label={hasSavedDraft ? `Resume ${form.title} draft` : `Open ${form.title}`}
          className="fixed bottom-[100px] left-5 w-12 h-12 rounded-full flex items-center justify-center z-[999] bg-[#00d4ff] text-[#020202] shadow-[0_0_20px_rgba(0,212,255,0.45)] transition-colors"
        >
          <ClipboardList size={20} />
          <span
            aria-hidden="true"
            className={`absolute -top-0.5 -right-0.5 w-3.5 h-3.5 rounded-full border-2 border-[#020202] ${
              hasSavedDraft ? 'bg-[#00ff88]' : 'bg-[#eb008b]'
            }`}
          />
        </motion.button>
      )}

      {typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {isOpen && (
              <motion.div
                role="dialog"
                aria-modal="true"
                aria-labelledby="alpha-feedback-title"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.2 }}
                className="fixed inset-0 z-[2000] bg-[#020202]/96 backdrop-blur-xl flex flex-col"
              >
                {/* Sticky Top Header */}
                <div className="shrink-0 border-b border-white/10 bg-[#080810]/95 backdrop-blur-md">
                  <div className="max-w-3xl mx-auto px-4 sm:px-6 py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <span className="inline-flex items-center gap-1.5 text-[0.6rem] font-extrabold uppercase tracking-widest text-[#00d4ff]">
                        <ClipboardCheck size={12} /> {form.subtitle}
                      </span>
                      <h2
                        id="alpha-feedback-title"
                        className="text-base sm:text-lg font-extrabold uppercase tracking-wider text-white truncate"
                      >
                        {form.title}
                      </h2>
                    </div>

                    <button
                      type="button"
                      onClick={handleClose}
                      aria-label="Close alpha feedback"
                      className="w-9 h-9 rounded-full bg-white/5 hover:bg-white/15 border border-white/15 flex items-center justify-center text-gray-300 hover:text-white transition-colors shrink-0"
                    >
                      <X size={18} />
                    </button>
                  </div>
                </div>

                {/* Full-Screen Scrollable Body */}
                <div
                  ref={scrollContainerRef}
                  className="flex-1 overflow-y-auto px-4 sm:px-6 py-5 sm:py-6"
                >
                  <div className="max-w-3xl mx-auto space-y-5">
                    {justSubmitted || submitted ? (
                      <motion.div
                        initial={{ opacity: 0, scale: 0.96 }}
                        animate={{ opacity: 1, scale: 1 }}
                        className="glass-card-purple rounded-3xl p-8 sm:p-10 text-center space-y-5 border border-[#00ff88]/30"
                      >
                        <div className="w-16 h-16 rounded-full bg-[#00ff88]/15 border border-[#00ff88]/40 text-[#00ff88] flex items-center justify-center mx-auto">
                          <CheckCircle2 size={32} />
                        </div>
                        <div className="space-y-2">
                          <h3 className="text-xl sm:text-2xl font-extrabold uppercase tracking-wider text-white">
                            {form.thankYouTitle}
                          </h3>
                          <p className="text-sm text-gray-300 leading-relaxed max-w-md mx-auto">
                            {form.thankYouMessage}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={handleClose}
                          className="px-6 py-3 rounded-xl bg-[#00d4ff] text-[#020202] font-extrabold text-xs uppercase tracking-widest hover:opacity-90 transition-opacity"
                        >
                          Back to SocialSurveys
                        </button>
                      </motion.div>
                    ) : form.questions.length === 0 ? (
                      <div className="glass-card-purple rounded-3xl p-8 sm:p-10 text-center space-y-4 border border-[#00d4ff]/25">
                        <div className="w-14 h-14 rounded-2xl bg-[#00d4ff]/15 border border-[#00d4ff]/35 text-[#00d4ff] flex items-center justify-center mx-auto">
                          <ClipboardList size={26} />
                        </div>
                        <div className="space-y-2">
                          <h3 className="text-lg font-extrabold uppercase tracking-wider text-white">
                            Alpha Form Coming Soon
                          </h3>
                          <p className="text-sm text-gray-300 leading-relaxed max-w-md mx-auto">
                            {form.intro}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={handleClose}
                          className="mt-2 px-5 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-extrabold uppercase tracking-widest text-white transition-colors"
                        >
                          Close
                        </button>
                      </div>
                    ) : (
                      <form id="alpha-feedback-form" onSubmit={handleSubmit} className="space-y-5 pb-6">
                        {/* Area Picker Grid */}
                        <div className="rounded-2xl border border-white/10 bg-[#0b0714]/90 p-3.5 sm:p-4 space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-[0.65rem] font-extrabold uppercase tracking-widest text-gray-300">
                              Select an Area to Review
                            </span>
                            <div className="flex items-center gap-3 text-[0.62rem] font-semibold text-gray-400">
                              <span className="inline-flex items-center gap-1.5">
                                <span className={`w-2 h-2 rounded-full ${STATUS_DOT_CLASS.not_started}`} />
                                Not started
                              </span>
                              <span className="inline-flex items-center gap-1.5">
                                <span className={`w-2 h-2 rounded-full ${STATUS_DOT_CLASS.started}`} />
                                Started
                              </span>
                              <span className="inline-flex items-center gap-1.5">
                                <span className={`w-2 h-2 rounded-full ${STATUS_DOT_CLASS.completed}`} />
                                Done
                              </span>
                            </div>
                          </div>

                          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                            {areas.map((area) => {
                              const status = computeAreaStatus(area.questions, answers);
                              const isActive = currentArea?.name === area.name;
                              const hasMissing = area.questions.some((q) => missingIds.includes(q.id));
                              return (
                                <button
                                  key={area.name}
                                  type="button"
                                  onClick={() => selectArea(area.name)}
                                  title={`${area.guide.shortLabel} — ${STATUS_TEXT[status]}`}
                                  className={`px-3 py-2.5 rounded-xl border text-left text-xs font-bold transition-colors flex items-center justify-between gap-2 ${
                                    isActive
                                      ? 'bg-[#00d4ff]/15 border-[#00d4ff] text-white'
                                      : hasMissing
                                        ? 'bg-red-500/10 border-red-500/45 text-red-100 hover:border-red-400'
                                        : 'bg-white/[0.03] border-white/10 text-gray-300 hover:border-white/25 hover:text-white'
                                  }`}
                                >
                                  <span className="truncate">{area.guide.shortLabel}</span>
                                  <span
                                    aria-label={STATUS_TEXT[status]}
                                    className={`w-2.5 h-2.5 rounded-full shrink-0 ${STATUS_DOT_CLASS[status]}`}
                                  />
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        {errorMsg && (
                          <div className="p-3.5 rounded-xl bg-red-500/15 border border-red-500/40 text-xs font-semibold text-red-200">
                            {errorMsg}
                          </div>
                        )}

                        {/* Active Area Container */}
                        {currentArea && (
                          <div className="rounded-2xl border border-[#00d4ff]/25 bg-[#0d0818]/90 overflow-hidden">
                            {/* Area Header & Helper Guide */}
                            <div className="p-4 sm:p-5 border-b border-white/10 bg-white/[0.02] flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
                              <div className="space-y-1 min-w-0">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <h3 className="text-base sm:text-lg font-extrabold uppercase tracking-wider text-white">
                                    {currentArea.name}
                                  </h3>
                                  <span className="text-[0.62rem] font-bold uppercase tracking-wider text-[#00d4ff] bg-[#00d4ff]/10 border border-[#00d4ff]/25 rounded-md px-2 py-0.5 tabular-nums">
                                    Area {activeAreaIndex + 1} of {areas.length}
                                  </span>
                                </div>
                                {currentArea.guide.whatIsIt && (
                                  <p className="text-xs text-gray-300 leading-relaxed flex items-start gap-1.5">
                                    <Info size={13} className="text-[#00d4ff] shrink-0 mt-0.5" />
                                    <span>{currentArea.guide.whatIsIt}</span>
                                  </p>
                                )}
                                {isCurrentAreaLocked && currentArea.guide.lockedHint && (
                                  <p className="text-[0.7rem] font-semibold text-amber-300/90 pt-0.5">
                                    {currentArea.guide.lockedHint}
                                  </p>
                                )}
                              </div>

                              {canJumpToCurrentArea && currentArea.guide.targetSection && (
                                <button
                                  type="button"
                                  onClick={() => handleViewAreaInApp(currentArea.guide.targetSection!)}
                                  className="shrink-0 inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/5 hover:bg-[#00d4ff]/15 border border-white/15 hover:border-[#00d4ff]/45 text-[0.7rem] font-extrabold uppercase tracking-wider text-[#00d4ff] transition-colors"
                                >
                                  <ExternalLink size={12} />
                                  {currentArea.guide.targetLabel || 'View Section'}
                                </button>
                              )}
                            </div>

                            {/* Sub-Sections (visibly separated bordered blocks) */}
                            <div className="p-4 sm:p-5 space-y-5">
                              {currentArea.subGroups.map((sub, subIdx) => (
                                <div
                                  key={`${currentArea.name}_${sub.title ?? subIdx}`}
                                  className={
                                    currentArea.subGroups.length > 1 || sub.title
                                      ? 'rounded-2xl border border-white/12 bg-black/30 p-3.5 sm:p-4 space-y-3'
                                      : 'space-y-3'
                                  }
                                >
                                  {(sub.title || sub.note) && (
                                    <div className="pb-2 border-b border-white/10 space-y-0.5">
                                      {sub.title && (
                                        <h4 className="text-xs font-extrabold uppercase tracking-widest text-[#00d4ff]">
                                          {sub.title}
                                        </h4>
                                      )}
                                      {sub.note && (
                                        <p className="text-xs text-gray-400 leading-relaxed">{sub.note}</p>
                                      )}
                                    </div>
                                  )}

                                  <div className="space-y-3">
                                    {sub.questions.map((question) => {
                                      const isMissing = missingIds.includes(question.id);
                                      return (
                                        <div
                                          key={question.id}
                                          ref={(el) => {
                                            questionRefs.current[question.id] = el;
                                          }}
                                          className={`rounded-xl p-3.5 sm:p-4 space-y-2.5 border transition-colors ${
                                            isMissing
                                              ? 'bg-red-500/10 border-red-400/70'
                                              : 'bg-white/[0.02] border-white/10'
                                          }`}
                                        >
                                          <div className="space-y-0.5">
                                            <label className="text-sm font-bold text-white leading-snug block">
                                              {getDisplayLabel(question)}
                                              {question.required && (
                                                <span className="text-[#eb008b] ml-1" aria-hidden="true">
                                                  *
                                                </span>
                                              )}
                                            </label>
                                            {question.description && (
                                              <p className="text-xs text-gray-400 leading-relaxed">
                                                {question.description}
                                              </p>
                                            )}
                                            {isMissing && (
                                              <p className="text-[0.68rem] font-semibold text-red-300">
                                                Required — please answer this question before submitting.
                                              </p>
                                            )}
                                          </div>
                                          {renderQuestionInput(question)}
                                        </div>
                                      );
                                    })}
                                  </div>
                                </div>
                              ))}
                            </div>

                            {/* Prev / Next Area Footer */}
                            <div className="px-4 sm:px-5 py-3.5 border-t border-white/10 bg-black/25 flex items-center justify-between gap-3">
                              <button
                                type="button"
                                disabled={activeAreaIndex === 0}
                                onClick={() => selectArea(areas[activeAreaIndex - 1].name)}
                                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-extrabold uppercase tracking-wider text-gray-300 hover:text-white disabled:opacity-35 disabled:cursor-not-allowed transition-colors"
                              >
                                <ArrowLeft size={14} />
                                Previous
                              </button>

                              {activeAreaIndex < areas.length - 1 ? (
                                <button
                                  type="button"
                                  onClick={() => selectArea(areas[activeAreaIndex + 1].name)}
                                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#b500ff]/25 hover:bg-[#b500ff]/40 border border-[#b500ff]/50 text-xs font-extrabold uppercase tracking-wider text-white transition-colors"
                                >
                                  Next: {areas[activeAreaIndex + 1].guide.shortLabel}
                                  <ArrowRight size={14} />
                                </button>
                              ) : (
                                <span className="text-[0.68rem] font-bold uppercase tracking-wider text-[#00ff88]">
                                  Final Area
                                </span>
                              )}
                            </div>
                          </div>
                        )}
                      </form>
                    )}
                  </div>
                </div>

                {/* Sticky Bottom Submission Bar */}
                {!justSubmitted && !submitted && form.questions.length > 0 && (
                  <div className="shrink-0 border-t border-white/10 bg-[#080810]/95 backdrop-blur-md">
                    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
                      <div className="text-xs text-gray-300 flex items-center gap-2.5 tabular-nums">
                        <span className="font-bold text-white">
                          {completedRequiredCount}/{allRequiredQuestions.length} required
                        </span>
                        <span
                          className={`text-[0.65rem] font-bold uppercase tracking-wider ${
                            hasSavedDraft ? 'text-[#00ff88]' : 'text-gray-500'
                          }`}
                        >
                          {hasSavedDraft ? 'Draft saved' : 'Auto-saves'}
                        </span>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={handleClose}
                          className="px-3.5 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/15 text-[0.68rem] font-extrabold uppercase tracking-wider text-gray-300 transition-colors"
                        >
                          Save &amp; Close
                        </button>
                        <button
                          type="submit"
                          form="alpha-feedback-form"
                          disabled={submitting}
                          className="px-5 py-2.5 rounded-xl bg-[#00d4ff] hover:bg-[#33ddff] text-[#020202] font-extrabold text-[0.68rem] uppercase tracking-widest inline-flex items-center gap-1.5 transition-colors disabled:opacity-50"
                        >
                          <Send size={13} />
                          {submitting ? 'Submitting...' : form.submitLabel}
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </motion.div>
            )}
          </AnimatePresence>,
          document.body
        )}
    </>
  );
}
