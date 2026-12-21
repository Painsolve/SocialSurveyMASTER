import { type FormEvent, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { Check, CheckCircle2, ClipboardCheck, ClipboardList, Send, Star, X } from 'lucide-react';
import { ApiError, dataService } from '../services/dataService';
import { APP_VERSION } from '../version';
import type {
  AlphaFeedbackAnswerValue,
  AlphaFeedbackFormDefinition,
  AlphaFeedbackQuestion,
} from '../types';

interface AlphaFeedbackWidgetProps {
  userId: string;
  paused?: boolean;
  onNotify?: (message: string, type?: 'success' | 'info' | 'error') => void;
}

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

export default function AlphaFeedbackWidget({
  userId,
  paused = false,
  onNotify,
}: AlphaFeedbackWidgetProps) {
  const [form, setForm] = useState<AlphaFeedbackFormDefinition | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [justSubmitted, setJustSubmitted] = useState(false);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [isOpen, setIsOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [answers, setAnswers] = useState<Record<string, AlphaFeedbackAnswerValue>>(() =>
    readDraft(userId)
  );

  useEffect(() => {
    let active = true;
    setLoadingStatus(true);
    setJustSubmitted(false);
    setIsOpen(false);
    setAnswers(readDraft(userId));
    setErrorMsg(null);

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

  if (paused || loadingStatus || !form || !form.enabled) return null;
  if (submitted && !isOpen && !justSubmitted) return null;

  const hasSavedDraft = Object.values(answers).some((val) => {
    if (val === null || val === undefined) return false;
    if (typeof val === 'string') return val.trim().length > 0;
    if (Array.isArray(val)) return val.length > 0;
    return true;
  });

  const setAnswer = (questionId: string, value: AlphaFeedbackAnswerValue) => {
    setAnswers((prev) => ({ ...prev, [questionId]: value }));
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
    if (errorMsg) setErrorMsg(null);
  };

  const validateClient = (questions: AlphaFeedbackQuestion[]): string | null => {
    for (const q of questions) {
      if (!q.required) continue;
      const val = answers[q.id];
      if (q.type === 'short_text' || q.type === 'long_text' || q.type === 'single_choice') {
        if (typeof val !== 'string' || !val.trim()) {
          return `Please answer: "${q.label}"`;
        }
      } else if (q.type === 'multi_choice') {
        if (!Array.isArray(val) || val.length === 0) {
          return `Please select at least one option for: "${q.label}"`;
        }
      } else if (q.type === 'rating' || q.type === 'scale') {
        if (typeof val !== 'number') {
          return `Please choose a value for: "${q.label}"`;
        }
      } else if (q.type === 'yes_no') {
        if (typeof val !== 'boolean') {
          return `Please choose Yes or No for: "${q.label}"`;
        }
      }
    }
    return null;
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!form || form.questions.length === 0 || submitting || submitted) return;

    const validationError = validateClient(form.questions);
    if (validationError) {
      setErrorMsg(validationError);
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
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
          <div className="text-right text-[0.65rem] font-mono text-gray-500">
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
            rows={4}
            value={str}
            maxLength={maxLen}
            onChange={(e) => setAnswer(question.id, e.target.value)}
            placeholder={question.placeholder || 'Share as much detail as you like...'}
            className="w-full bg-black/50 border border-white/15 focus:border-[#00d4ff] rounded-xl px-4 py-3 text-sm text-white placeholder:text-gray-500 outline-none transition-colors resize-y min-h-[110px]"
          />
          <div className="text-right text-[0.65rem] font-mono text-gray-500">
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
              <span className="text-xs font-mono font-bold text-amber-300 ml-1">
                {current}/{max}
              </span>
            )}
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
                  className={`h-10 sm:min-w-[40px] rounded-xl border text-xs font-mono font-extrabold transition-colors ${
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
                <div className="shrink-0 border-b border-white/10 bg-[#080810]/90 backdrop-blur-md">
                  <div className="max-w-3xl mx-auto px-4 sm:px-6 py-4 flex items-center justify-between gap-4">
                    <div className="min-w-0">
                      <span className="inline-flex items-center gap-1.5 text-[0.6rem] font-extrabold uppercase tracking-widest text-[#00d4ff]">
                        <ClipboardCheck size={12} /> {form.subtitle}
                      </span>
                      <h2
                        id="alpha-feedback-title"
                        className="text-lg sm:text-xl font-extrabold uppercase tracking-wider text-white truncate"
                      >
                        {form.title}
                      </h2>
                    </div>

                    <button
                      type="button"
                      onClick={handleClose}
                      aria-label="Close alpha feedback"
                      className="w-10 h-10 rounded-full bg-white/5 hover:bg-white/15 border border-white/15 flex items-center justify-center text-gray-300 hover:text-white transition-colors shrink-0"
                    >
                      <X size={20} />
                    </button>
                  </div>
                </div>

                {/* Full-Screen Scrollable Body */}
                <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-6 sm:py-10">
                  <div className="max-w-2xl mx-auto">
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
                          <p className="text-xs text-gray-500 pt-1">
                            The questions for this one-time feedback form haven&apos;t been added yet. Check back shortly!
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
                      <form onSubmit={handleSubmit} className="space-y-6 pb-12">
                        <div className="glass-card rounded-2xl p-5 border border-[#00d4ff]/20 space-y-1.5">
                          <p className="text-sm text-gray-200 leading-relaxed">{form.intro}</p>
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                            <p className="text-[0.65rem] font-extrabold uppercase tracking-widest text-[#00d4ff]">
                              One-time submission · Questions marked * are required
                            </p>
                            <span
                              className={`text-[0.6rem] font-extrabold uppercase tracking-widest ${
                                hasSavedDraft ? 'text-[#00ff88]' : 'text-gray-400'
                              }`}
                            >
                              {hasSavedDraft ? 'Draft saved · Auto-saves as you go' : 'Auto-saves as you go'}
                            </span>
                          </div>
                        </div>

                        {form.questions.map((question, idx) => (
                          <div
                            key={question.id}
                            className="glass-card-purple rounded-2xl p-5 sm:p-6 space-y-3 border border-white/10"
                          >
                            <div className="space-y-1">
                              <div className="flex items-start gap-2.5">
                                <span className="text-[0.65rem] font-mono font-extrabold text-[#00d4ff] bg-[#00d4ff]/10 border border-[#00d4ff]/25 rounded-md px-1.5 py-0.5 shrink-0 mt-0.5">
                                  {idx + 1}
                                </span>
                                <label className="text-sm sm:text-base font-bold text-white leading-snug">
                                  {question.label}
                                  {question.required && (
                                    <span className="text-[#eb008b] ml-1" aria-hidden="true">
                                      *
                                    </span>
                                  )}
                                </label>
                              </div>
                              {question.description && (
                                <p className="text-xs text-gray-400 leading-relaxed pl-8">
                                  {question.description}
                                </p>
                              )}
                            </div>

                            <div className="pt-1">{renderQuestionInput(question)}</div>
                          </div>
                        ))}

                        {errorMsg && (
                          <div className="p-3.5 rounded-xl bg-red-500/15 border border-red-500/40 text-xs font-semibold text-red-200">
                            {errorMsg}
                          </div>
                        )}

                        <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-3 pt-2">
                          <button
                            type="button"
                            onClick={handleClose}
                            className="px-5 py-3 rounded-xl bg-white/5 hover:bg-white/10 border border-white/15 text-xs font-extrabold uppercase tracking-widest text-gray-300 transition-colors"
                          >
                            Close &amp; Resume Later
                          </button>

                          <button
                            type="submit"
                            disabled={submitting}
                            className="px-7 py-3.5 rounded-xl bg-[#00d4ff] hover:bg-[#33ddff] text-[#020202] font-extrabold text-xs uppercase tracking-widest flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
                          >
                            <Send size={14} />
                            {submitting ? 'Submitting...' : form.submitLabel}
                          </button>
                        </div>
                      </form>
                    )}
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body
        )}
    </>
  );
}
