import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'motion/react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Clock,
  Filter,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import { ApiError, dataService } from '../services/dataService';
import type { InternalSurveyDetail, InternalSurveySubmitResult } from '../types';

interface InternalSurveyModalProps {
  isOpen: boolean;
  surveyId: string | null;
  onClose: () => void;
  onCompleted: (surveyId: string, result: InternalSurveySubmitResult) => void;
  previewDetail?: InternalSurveyDetail;
}

export default function InternalSurveyModal({
  isOpen,
  surveyId,
  onClose,
  onCompleted,
  previewDetail,
}: InternalSurveyModalProps) {
  const [detail, setDetail] = useState<InternalSurveyDetail | null>(previewDetail ?? null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [currentStep, setCurrentStep] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [checkingStep, setCheckingStep] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [result, setResult] = useState<InternalSurveySubmitResult | null>(null);
  const [confirmExitOpen, setConfirmExitOpen] = useState(false);

  useEffect(() => {
    if (!isOpen) return;

    setCurrentStep(0);
    setAnswers({});
    setCheckingStep(false);
    setSubmitting(false);
    setSubmitError(null);
    setResult(null);
    setLoadError(null);
    setConfirmExitOpen(false);

    if (previewDetail) {
      setDetail(previewDetail);
      setLoading(false);
      return;
    }

    if (!surveyId) {
      setDetail(null);
      return;
    }

    let cancelled = false;
    setLoading(true);
    dataService
      .getInternalSurveyDetail(surveyId)
      .then((res) => {
        if (!cancelled) {
          setDetail(res);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          if (
            err instanceof ApiError &&
            (err.code === 'ACCOUNT_INACTIVE' || err.code === 'INVALID_TOKEN' || err.status === 401)
          ) {
            return;
          }
          setLoadError(err instanceof Error ? err.message : 'Unable to load survey.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, surveyId, previewDetail]);

  if (!isOpen || typeof document === 'undefined') return null;

  const hasProgress = Object.values(answers).some((v) => typeof v === 'string' && v.trim().length > 0);
  const handleCloseRequest = () => {
    if (!loading && !loadError && !result && hasProgress) {
      setConfirmExitOpen(true);
      return;
    }
    onClose();
  };

  const questions = detail?.questions ?? [];
  const activeQuestion = questions[currentStep];
  const currentAnswer = activeQuestion ? answers[activeQuestion.id] ?? '' : '';
  const isLastStep = questions.length > 0 && currentStep === questions.length - 1;
  const progressPct = questions.length > 0 ? Math.round(((currentStep + 1) / questions.length) * 100) : 0;

  const handleNext = async () => {
    if (!detail || !activeQuestion || !currentAnswer.trim() || checkingStep || submitting) return;

    if (previewDetail) {
      setCurrentStep((s) => Math.min(questions.length - 1, s + 1));
      return;
    }

    setCheckingStep(true);
    setSubmitError(null);
    try {
      const checkRes = await dataService.checkInternalSurveyStep(detail.id, {
        questionId: activeQuestion.id,
        answer: currentAnswer,
        answers,
      });

      if (checkRes.terminated) {
        const terminatedResult: InternalSurveySubmitResult = {
          outcome: checkRes.outcome || 'screened_out',
          creditedReward: checkRes.creditedReward ?? 0,
          creditedExp: checkRes.creditedExp ?? 0,
          balance: checkRes.balance,
          xp: checkRes.xp,
          level: checkRes.level,
          message:
            checkRes.message ||
            'Based on your responses, this survey session has ended.',
        };
        setResult(terminatedResult);
        onCompleted(detail.id, terminatedResult);
        return;
      }

      setCurrentStep((s) => Math.min(questions.length - 1, s + 1));
    } catch (err) {
      if (
        err instanceof ApiError &&
        (err.code === 'ACCOUNT_INACTIVE' || err.code === 'INVALID_TOKEN' || err.status === 401)
      ) {
        return;
      }
      setSubmitError(err instanceof Error ? err.message : 'Failed to validate response.');
    } finally {
      setCheckingStep(false);
    }
  };

  const handleSubmit = async () => {
    if (!detail || submitting || checkingStep) return;
    if (previewDetail) {
      setResult({
        outcome: 'completed',
        creditedReward: detail.rewardP,
        creditedExp: detail.rewardXp,
        message: `Survey completed! +P${detail.rewardP} and +${detail.rewardXp} XP credited to your account.`,
      });
      return;
    }

    setSubmitting(true);
    setSubmitError(null);
    try {
      const res = await dataService.submitInternalSurvey(detail.id, answers);
      setResult(res);
      onCompleted(detail.id, res);
    } catch (err) {
      if (
        err instanceof ApiError &&
        (err.code === 'ACCOUNT_INACTIVE' || err.code === 'INVALID_TOKEN' || err.status === 401)
      ) {
        return;
      }
      setSubmitError(err instanceof Error ? err.message : 'Failed to submit survey.');
    } finally {
      setSubmitting(false);
    }
  };

  return createPortal(
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 z-[4700] h-[100dvh] w-screen bg-[#05010a] flex flex-col overflow-hidden"
      >
        {/* Full-screen Survey Header */}
        <div className="shrink-0 bg-[#0d0517] border-b border-white/10 px-4 py-3 flex justify-between items-center gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="bg-[#eb008b]/20 p-2 rounded-lg text-[#eb008b] border border-[#eb008b]/30 shrink-0">
              <ShieldCheck size={18} />
            </div>
            <div className="min-w-0">
              <h3 className="text-white font-bold text-sm uppercase tracking-wider truncate">Secure Survey Session</h3>
              <p className="text-[0.6rem] text-gray-500 uppercase truncate">Do not refresh or close this window</p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleCloseRequest}
              aria-label="Close survey"
              className="min-w-[40px] min-h-[40px] flex items-center justify-center glass-card hover:bg-white/10 text-white rounded-xl transition-colors"
            >
              <X size={20} />
            </button>
          </div>
        </div>

        {/* Interactive Survey Canvas */}
        <div className="flex-1 min-h-0 relative bg-[#0a0a0a] overflow-y-auto flex items-center justify-center p-4 sm:p-8">
          {confirmExitOpen && (
            <div className="fixed inset-0 z-[4710] bg-black/80 flex items-center justify-center p-4">
              <div className="w-full max-w-sm bg-[#120822] border border-amber-500/40 rounded-2xl p-5 space-y-3 text-center">
                <AlertTriangle size={28} className="text-amber-300 mx-auto" />
                <h4 className="text-sm font-extrabold uppercase text-white">Discard Survey Progress?</h4>
                <p className="text-xs text-gray-300 leading-relaxed">
                  Closing now will discard your current answers with no reward earned. You can reopen this survey later.
                </p>
                <div className="flex items-center justify-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setConfirmExitOpen(false)}
                    className="px-4 min-h-[40px] py-2 rounded-xl bg-white/5 border border-white/15 text-xs font-bold uppercase text-gray-200"
                  >
                    Keep Going
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmExitOpen(false);
                      onClose();
                    }}
                    className="px-4 min-h-[40px] py-2 rounded-xl bg-amber-400 text-black text-xs font-extrabold uppercase"
                  >
                    Discard &amp; Exit
                  </button>
                </div>
              </div>
            </div>
          )}
            {loading && (
              <div className="flex flex-col items-center justify-center py-12">
                <RefreshCw size={40} className="text-[#eb008b] animate-spin mb-4" />
                <p className="text-[#eb008b] font-bold uppercase tracking-widest text-xs">Loading Survey...</p>
              </div>
            )}

            {!loading && loadError && (
              <div className="w-full max-w-md glass-card rounded-2xl p-6 border border-white/10 text-center space-y-4">
                <AlertTriangle size={32} className="mx-auto text-red-400" />
                <p className="text-sm text-gray-200 font-semibold">{loadError}</p>
                <button
                  type="button"
                  onClick={onClose}
                  className="bg-[#eb008b]/80 hover:bg-[#eb008b] text-white px-6 py-2.5 rounded-xl font-bold uppercase tracking-widest text-xs"
                >
                  Close
                </button>
              </div>
            )}

            {!loading && !loadError && result && (
              <div className="w-full max-w-lg glass-card rounded-3xl p-8 border border-white/10 text-center space-y-5">
                {result.outcome === 'completed' ? (
                  <div className="w-16 h-16 mx-auto rounded-2xl bg-[#00ff88]/15 border border-[#00ff88]/40 flex items-center justify-center text-[#00ff88]">
                    <CheckCircle2 size={32} />
                  </div>
                ) : result.outcome === 'screened_out' ? (
                  <div className="w-16 h-16 mx-auto rounded-2xl bg-amber-500/15 border border-amber-500/40 flex items-center justify-center text-amber-300">
                    <Filter size={28} />
                  </div>
                ) : (
                  <div className="w-16 h-16 mx-auto rounded-2xl bg-red-500/15 border border-red-500/40 flex items-center justify-center text-red-300">
                    <ShieldAlert size={28} />
                  </div>
                )}

                <div>
                  <h4 className="text-xl font-extrabold text-white">
                    {result.outcome === 'completed'
                      ? 'Reward Credited!'
                      : result.outcome === 'screened_out'
                        ? result.creditedReward > 0 || result.creditedExp > 0
                          ? 'Screen-Out Reward Credited'
                          : 'Did Not Qualify'
                        : 'Quality Check Failed'}
                  </h4>
                  <p className="text-sm text-gray-300 mt-2 max-w-md mx-auto leading-relaxed">
                    {result.message}
                  </p>
                </div>

                {(result.outcome === 'completed' ||
                  (result.outcome === 'screened_out' &&
                    (result.creditedReward > 0 || result.creditedExp > 0))) && (
                  <div
                    className={`inline-flex items-center gap-3 px-5 py-2.5 rounded-xl bg-black/50 text-sm font-extrabold tabular-nums border ${
                      result.outcome === 'completed'
                        ? 'border-[#00ff88]/30'
                        : 'border-amber-500/35'
                    }`}
                  >
                    {(result.outcome === 'completed' || result.creditedReward > 0) && (
                      <span className={result.outcome === 'completed' ? 'text-[#00ff88]' : 'text-amber-300'}>
                        +P{result.creditedReward}
                      </span>
                    )}
                    {(result.outcome === 'completed' || result.creditedReward > 0) && result.creditedExp > 0 && (
                      <span className="text-gray-600">|</span>
                    )}
                    {result.creditedExp > 0 && (
                      <span className="text-[#00d4ff]">+{result.creditedExp} XP</span>
                    )}
                  </div>
                )}

                <div>
                  <button
                    type="button"
                    onClick={onClose}
                    className="px-7 py-3 rounded-2xl bg-[#eb008b] hover:bg-[#b500ff] text-white text-xs font-extrabold uppercase tracking-widest transition-colors"
                  >
                    Return to Surveys
                  </button>
                </div>
              </div>
            )}

            {!loading && !loadError && !result && detail && activeQuestion && (
              <div className="w-full max-w-2xl glass-card rounded-3xl p-6 sm:p-8 border border-white/10 space-y-6">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-white/10">
                  <div className="min-w-0">
                    <h4 className="text-base sm:text-lg font-extrabold text-white truncate">{detail.title}</h4>
                    {detail.description && currentStep === 0 && (
                      <p className="text-xs text-gray-400 mt-1">{detail.description}</p>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0 text-xs font-extrabold tabular-nums">
                    <span className="px-2.5 py-1 rounded-lg bg-[#00ff88]/15 border border-[#00ff88]/30 text-[#00ff88]">
                      P{detail.rewardP}
                    </span>
                    <span className="px-2.5 py-1 rounded-lg bg-[#00d4ff]/15 border border-[#00d4ff]/30 text-[#00d4ff]">
                      {detail.rewardXp}XP
                    </span>
                  </div>
                </div>

                {/* Progress Bar */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-[0.72rem] font-bold text-gray-400 tabular-nums">
                    <span>
                      Question {currentStep + 1} of {questions.length}
                    </span>
                    <span className="flex items-center gap-1">
                      <Clock size={12} /> ~{detail.estimatedMinutes} min
                    </span>
                  </div>

                  <div className="h-2 w-full rounded-full bg-white/10 overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-[#eb008b] to-[#00d4ff] transition-all duration-300"
                      style={{ width: `${progressPct}%` }}
                    />
                  </div>
                </div>

                {/* Question Prompt */}
                <div className="space-y-3.5">
                  <h5 className="text-base sm:text-lg font-bold text-white leading-snug">
                    {activeQuestion.questionText}
                  </h5>

                  {activeQuestion.answerFormat === 'single_choice' ? (
                    <div className="space-y-2.5">
                      {activeQuestion.options.map((opt) => {
                        const selected = currentAnswer === opt;
                        return (
                          <button
                            key={opt}
                            type="button"
                            disabled={checkingStep || submitting}
                            onClick={() =>
                              setAnswers((prev) => ({
                                ...prev,
                                [activeQuestion.id]: opt,
                              }))
                            }
                            className={`w-full text-left px-4 py-3.5 rounded-xl border text-sm font-semibold transition-all flex items-center justify-between gap-3 disabled:opacity-60 ${
                              selected
                                ? 'bg-[#eb008b]/20 border-[#eb008b] text-white shadow-[0_0_20px_rgba(235,0,139,0.2)]'
                                : 'bg-black/40 border-white/10 text-gray-300 hover:border-white/25 hover:text-white'
                            }`}
                          >
                            <span>{opt}</span>
                            <span
                              className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                                selected ? 'border-[#eb008b] bg-[#eb008b]' : 'border-gray-500'
                              }`}
                            >
                              {selected && <span className="w-1.5 h-1.5 rounded-full bg-white" />}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <textarea
                      rows={4}
                      value={currentAnswer}
                      disabled={checkingStep || submitting}
                      onChange={(e) =>
                        setAnswers((prev) => ({
                          ...prev,
                          [activeQuestion.id]: e.target.value,
                        }))
                      }
                      placeholder="Type your response here..."
                      className="w-full bg-black/50 border border-white/15 focus:border-[#00d4ff] rounded-xl px-4 py-3 text-sm text-white outline-none resize-none"
                    />
                  )}
                </div>

                {submitError && (
                  <p className="text-xs font-semibold text-red-300 bg-red-500/15 border border-red-500/30 rounded-xl px-3.5 py-2.5">
                    {submitError}
                  </p>
                )}

                {/* Navigation Footer */}
                <div className="flex items-center justify-between gap-3 pt-3 border-t border-white/10">
                  <button
                    type="button"
                    disabled={currentStep === 0 || submitting || checkingStep}
                    onClick={() => setCurrentStep((s) => Math.max(0, s - 1))}
                    className="px-4 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-bold text-gray-300 flex items-center gap-1.5 disabled:opacity-35"
                  >
                    <ArrowLeft size={13} /> Back
                  </button>

                  {isLastStep ? (
                    <button
                      type="button"
                      disabled={!currentAnswer.trim() || submitting || checkingStep}
                      onClick={handleSubmit}
                      className="px-6 py-2.5 rounded-xl bg-[#00ff88] hover:opacity-90 text-black text-xs font-extrabold uppercase tracking-wider disabled:opacity-40 transition-opacity"
                    >
                      {submitting ? 'Submitting...' : 'Submit Survey'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={!currentAnswer.trim() || checkingStep || submitting}
                      onClick={handleNext}
                      className="px-6 py-2.5 rounded-xl bg-[#eb008b] hover:bg-[#b500ff] text-white text-xs font-extrabold uppercase tracking-wider flex items-center gap-1.5 disabled:opacity-40 transition-colors"
                    >
                      {checkingStep ? 'Checking...' : 'Next'} {!checkingStep && <ArrowRight size={13} />}
                    </button>
                  )}
                </div>
              </div>
            )}
        </div>

        {/* Full-screen Survey Footer */}
        <div className="shrink-0 bg-[#0d0517] p-2.5 text-center border-t border-white/10">
          <p className="text-[0.6rem] text-gray-500 uppercase tracking-widest">
            SocialSurveys Verification Active • Intercepting Redirects
          </p>
        </div>
      </motion.div>
    </AnimatePresence>,
    document.body
  );
}
