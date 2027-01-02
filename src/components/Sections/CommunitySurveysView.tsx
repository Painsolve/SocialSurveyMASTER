import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Clock,
  Flag,
  MessageSquarePlus,
  Plus,
  Sparkles,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { dataService } from '../../services/dataService';
import type {
  CommunitySurveyDetail,
  CommunitySurveyFlagReason,
  CommunitySurveyHostQuota,
  CommunitySurveyMine,
  CommunitySurveyQuestionInput,
  CommunitySurveySummary,
  UserProfile,
} from '../../types';

interface CommunitySurveysViewProps {
  userBalanceP?: number;
  onUserUpdated?: (user: UserProfile) => void;
  onOpenProfile?: (username: string) => void;
  publicProfilesEnabled?: boolean;
}

type InnerTab = 'browse' | 'mine';

const FLAG_REASONS: Array<{ value: CommunitySurveyFlagReason; label: string }> = [
  { value: 'spam', label: 'Spam or promo' },
  { value: 'phishing', label: 'Phishing / scam link' },
  { value: 'inappropriate', label: 'Inappropriate content' },
  { value: 'harassment', label: 'Harassment or abuse' },
  { value: 'other', label: 'Other issue' },
];

const EMPTY_QUESTION = (): CommunitySurveyQuestionInput => ({
  questionText: '',
  answerFormat: 'single_choice',
  options: ['', ''],
});

export default function CommunitySurveysView({
  userBalanceP = 0,
  onUserUpdated,
  onOpenProfile,
  publicProfilesEnabled = true,
}: CommunitySurveysViewProps) {
  const [tab, setTab] = useState<InnerTab>('browse');
  const [surveys, setSurveys] = useState<CommunitySurveySummary[]>([]);
  const [mine, setMine] = useState<CommunitySurveyMine[]>([]);
  const [hostQuota, setHostQuota] = useState<CommunitySurveyHostQuota | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ kind: 'success' | 'info'; text: string } | null>(null);

  // Create modal state
  const [createOpen, setCreateOpen] = useState(false);
  const [cTitle, setCTitle] = useState('');
  const [cDesc, setCDesc] = useState('');
  const [cBoosted, setCBoosted] = useState(false);
  const [cQuota, setCQuota] = useState('');
  const [cQuestions, setCQuestions] = useState<CommunitySurveyQuestionInput[]>([EMPTY_QUESTION()]);
  const [createBusy, setCreateBusy] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  // Answer modal state
  const [activeDetail, setActiveDetail] = useState<CommunitySurveyDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [submitBusy, setSubmitBusy] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  // Report modal state
  const [flagTarget, setFlagTarget] = useState<CommunitySurveySummary | null>(null);
  const [flagReason, setFlagReason] = useState<CommunitySurveyFlagReason>('spam');
  const [flagDetails, setFlagDetails] = useState('');
  const [flagBusy, setFlagBusy] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [browseRes, mineRes] = await Promise.all([
        dataService.getCommunitySurveys(),
        dataService.getMyCommunitySurveys(),
      ]);
      setSurveys(browseRes.surveys);
      setHostQuota(browseRes.hostQuota);
      setMine(mineRes.surveys);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to load Community Surveys right now.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const maxAllowedQuestions = cBoosted
    ? (hostQuota?.maxQuestionsBoosted ?? 10)
    : (hostQuota?.maxQuestionsFree ?? 5);
  const maxAllowedResponses = cBoosted
    ? (hostQuota?.maxResponsesBoosted ?? 500)
    : (hostQuota?.maxResponsesFree ?? 50);

  const openCreateModal = () => {
    setCreateError(null);
    setCTitle('');
    setCDesc('');
    setCBoosted(Boolean(hostQuota && hostQuota.freeQuotaRemaining <= 0));
    setCQuota('');
    setCQuestions([EMPTY_QUESTION()]);
    setCreateOpen(true);
  };

  const handleAddQuestion = () => {
    if (cQuestions.length >= maxAllowedQuestions) return;
    setCQuestions((prev) => [...prev, EMPTY_QUESTION()]);
  };

  const handleRemoveQuestion = (idx: number) => {
    if (cQuestions.length <= 1) return;
    setCQuestions((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleCreateSubmit = async () => {
    setCreateBusy(true);
    setCreateError(null);
    try {
      const res = await dataService.createCommunitySurvey({
        title: cTitle.trim(),
        description: cDesc.trim(),
        isBoosted: cBoosted,
        quota: cQuota.trim() ? Number(cQuota.trim()) : null,
        questions: cQuestions.map((q) => ({
          questionText: q.questionText.trim(),
          answerFormat: q.answerFormat,
          options:
            q.answerFormat === 'single_choice'
              ? (q.options ?? []).map((o) => o.trim()).filter(Boolean)
              : [],
        })),
      });
      if (res.user && onUserUpdated) onUserUpdated(res.user);
      setHostQuota(res.hostQuota);
      setCreateOpen(false);
      setTab('mine');
      setBanner({
        kind: 'success',
        text: cBoosted
          ? 'Boosted Community Survey published! It is now featured at the top of Browse.'
          : 'Community Survey published! Members can now answer and share feedback.',
      });
      await loadAll();
    } catch (err: unknown) {
      setCreateError(err instanceof Error ? err.message : 'Could not publish your survey.');
    } finally {
      setCreateBusy(false);
    }
  };

  const openAnswerModal = async (summary: CommunitySurveySummary) => {
    setSubmitError(null);
    setAnswers({});
    setDetailLoading(true);
    setActiveDetail(null);
    try {
      const res = await dataService.getCommunitySurveyDetail(summary.id);
      setActiveDetail(res.survey);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not open this survey.');
    } finally {
      setDetailLoading(false);
    }
  };

  const handleAnswerSubmit = async () => {
    if (!activeDetail) return;
    setSubmitBusy(true);
    setSubmitError(null);
    try {
      const res = await dataService.submitCommunitySurvey(activeDetail.id, answers);
      if (res.user && onUserUpdated) onUserUpdated(res.user);
      setActiveDetail(null);
      setBanner({ kind: 'success', text: res.message });
      await loadAll();
    } catch (err: unknown) {
      setSubmitError(err instanceof Error ? err.message : 'Could not submit your answers.');
    } finally {
      setSubmitBusy(false);
    }
  };

  const handleFlagSubmit = async () => {
    if (!flagTarget) return;
    setFlagBusy(true);
    try {
      const res = await dataService.flagCommunitySurvey(flagTarget.id, flagReason, flagDetails.trim());
      setFlagTarget(null);
      setFlagDetails('');
      setFlagReason('spam');
      setBanner({
        kind: 'info',
        text: res.autoHidden
          ? 'Thanks for reporting — this survey was temporarily hidden for staff review.'
          : 'Thanks for reporting. Our moderation team will review this survey.',
      });
      await loadAll();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not submit report.');
    } finally {
      setFlagBusy(false);
    }
  };

  const handleArchiveMine = async (surveyId: string) => {
    try {
      await dataService.archiveCommunitySurvey(surveyId);
      setBanner({ kind: 'info', text: 'Your survey has been closed and hidden from Browse.' });
      await loadAll();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not close survey.');
    }
  };

  return (
    <div className="space-y-4">
      {/* Header bar */}
      <div className="glass-card-purple rounded-2xl p-4 border border-white/10 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <div className="flex items-center gap-2">
            <Users size={16} className="text-[#00d4ff]" />
            <h2 className="font-extrabold uppercase tracking-widest text-[#00d4ff] text-base sm:text-lg">
              Community Surveys
            </h2>
          </div>
          <p className="text-xs text-gray-300">
            Quick polls & surveys hosted by members for XP — earn feedback or share your opinion.
          </p>
          {hostQuota && (
            <div className="flex flex-wrap items-center gap-2 pt-1 text-[0.66rem]">
              <span className="px-2 py-0.5 rounded-full bg-white/5 border border-white/10 text-gray-200 font-semibold">
                Free slots: {hostQuota.freeQuotaRemaining}/{hostQuota.freeHostQuotaPerWeek} this week
              </span>
              <span className="px-2 py-0.5 rounded-full bg-[#00d4ff]/10 border border-[#00d4ff]/25 text-[#7ae9ff] font-semibold">
                +{hostQuota.freeXp} XP free · +{hostQuota.paidBoostedXp} XP boosted
              </span>
              {!hostQuota.silentCapEnforcement && hostQuota.capNotice && (
                <span className="px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/30 text-amber-300 font-semibold">
                  {hostQuota.capNotice}
                </span>
              )}
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={openCreateModal}
          disabled={!hostQuota?.eligibleToHost}
          title={hostQuota?.ineligibleReason ?? 'Host a Community Survey'}
          className="inline-flex items-center gap-1.5 px-4 min-h-[44px] rounded-xl bg-[#00d4ff] hover:bg-[#5ce1ff] text-black text-xs font-extrabold uppercase tracking-wider transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
        >
          <MessageSquarePlus size={15} />
          Create Survey
        </button>
      </div>

      {hostQuota && !hostQuota.eligibleToHost && hostQuota.ineligibleReason && (
        <div className="text-xs text-amber-200 bg-amber-500/10 border border-amber-500/30 rounded-xl px-3.5 py-2.5 flex items-center gap-2">
          <AlertTriangle size={14} className="shrink-0" />
          <span>{hostQuota.ineligibleReason}</span>
        </div>
      )}

      {banner && (
        <div
          className={`text-xs rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-2 border ${
            banner.kind === 'success'
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
              : 'bg-[#00d4ff]/10 border-[#00d4ff]/30 text-[#9deeff]'
          }`}
        >
          <span className="flex items-center gap-2">
            <CheckCircle2 size={14} className="shrink-0" />
            {banner.text}
          </span>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="p-1 rounded hover:bg-white/10 cursor-pointer"
            aria-label="Dismiss message"
          >
            <X size={13} />
          </button>
        </div>
      )}

      {error && (
        <div className="text-xs text-[#ff70c0] bg-[#eb008b]/10 border border-[#eb008b]/30 rounded-xl px-3.5 py-2.5 flex items-center gap-2">
          <AlertTriangle size={14} className="shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Sub-tabs */}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => setTab('browse')}
          className={`px-4 min-h-[40px] rounded-xl text-xs font-bold uppercase tracking-wider border transition-colors cursor-pointer ${
            tab === 'browse'
              ? 'bg-[#00d4ff]/20 border-[#00d4ff]/50 text-[#7ae9ff]'
              : 'bg-white/5 border-white/10 text-gray-300 hover:bg-white/10'
          }`}
        >
          Browse ({surveys.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('mine')}
          className={`px-4 min-h-[40px] rounded-xl text-xs font-bold uppercase tracking-wider border transition-colors cursor-pointer ${
            tab === 'mine'
              ? 'bg-[#eb008b]/20 border-[#eb008b]/50 text-[#ff8ed0]'
              : 'bg-white/5 border-white/10 text-gray-300 hover:bg-white/10'
          }`}
        >
          My Hosted ({mine.length})
        </button>
      </div>

      {/* Content */}
      {loading ? (
        <div className="glass-card rounded-2xl p-8 text-center text-xs text-gray-400">
          Loading Community Surveys...
        </div>
      ) : tab === 'browse' ? (
        surveys.length === 0 ? (
          <div className="glass-card rounded-2xl p-8 text-center space-y-2 border border-white/10">
            <Users size={26} className="text-gray-500 mx-auto" />
            <p className="text-sm font-bold text-white">No open Community Surveys right now</p>
            <p className="text-xs text-gray-400">
              Be the first to ask the community a question and collect instant feedback!
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {surveys.map((item) => (
              <div
                key={item.id}
                className={`glass-card rounded-2xl p-4 border flex flex-col justify-between gap-3 ${
                  item.isBoosted ? 'border-amber-400/40 shadow-[0_0_18px_rgba(251,191,36,0.12)]' : 'border-white/10'
                }`}
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {item.isBoosted && (
                        <span className="inline-flex items-center gap-1 text-[0.58rem] font-extrabold uppercase px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30">
                          <Sparkles size={10} />
                          Boosted
                        </span>
                      )}
                      {item.xpRewardPreview != null && item.xpRewardPreview > 0 && (
                        <span className="text-[0.6rem] font-extrabold px-1.5 py-0.5 rounded bg-[#00ff88]/15 text-[#00ff88] border border-[#00ff88]/30">
                          +{item.xpRewardPreview} XP
                        </span>
                      )}
                    </div>
                    {!item.hasFlagged && (
                      <button
                        type="button"
                        onClick={() => setFlagTarget(item)}
                        className="p-1.5 rounded-lg text-gray-500 hover:text-amber-300 hover:bg-amber-500/10 transition-colors cursor-pointer"
                        title="Report survey"
                        aria-label={`Report ${item.title}`}
                      >
                        <Flag size={13} />
                      </button>
                    )}
                  </div>
                  <h3 className="text-sm font-bold text-white leading-snug">{item.title}</h3>
                  {item.description && (
                    <p className="text-xs text-gray-300 line-clamp-2">{item.description}</p>
                  )}
                </div>

                <div className="space-y-2.5 pt-2 border-t border-white/10">
                  <div className="flex items-center justify-between text-[0.66rem] text-gray-400">
                    {item.hostPublicProfileEnabled && publicProfilesEnabled && onOpenProfile ? (
                      <button
                        type="button"
                        onClick={() => onOpenProfile(item.hostUsername)}
                        className="text-[#00d4ff] hover:underline font-semibold cursor-pointer text-left"
                      >
                        By {item.hostUsername}
                      </button>
                    ) : (
                      <span>By {item.hostUsername}</span>
                    )}
                    <span className="inline-flex items-center gap-1">
                      <Clock size={11} /> {item.questionCount}Q · ~{item.estimatedMinutes}m
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void openAnswerModal(item)}
                    className="w-full min-h-[42px] rounded-xl bg-white/10 hover:bg-[#00d4ff] hover:text-black text-white text-xs font-extrabold uppercase tracking-wider transition-colors cursor-pointer"
                  >
                    Answer Survey
                  </button>
                </div>
              </div>
            ))}
          </div>
        )
      ) : mine.length === 0 ? (
        <div className="glass-card rounded-2xl p-8 text-center space-y-2 border border-white/10">
          <BarChart3 size={26} className="text-gray-500 mx-auto" />
          <p className="text-sm font-bold text-white">You haven’t hosted any surveys yet</p>
          <p className="text-xs text-gray-400">
            Create a quick poll or question set to gather responses from the community.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {mine.map((item) => (
            <div key={item.id} className="glass-card rounded-2xl p-4 border border-white/10 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <h3 className="text-sm font-bold text-white">{item.title}</h3>
                    {item.isBoosted && (
                      <span className="text-[0.6rem] font-bold px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30">
                        Boosted ({item.hostSpendP} P)
                      </span>
                    )}
                    {item.moderationStatus !== 'active' && (
                      <span className="text-[0.6rem] font-bold uppercase px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30">
                        {item.moderationStatus}
                      </span>
                    )}
                    {!item.isActive && item.moderationStatus === 'active' && (
                      <span className="text-[0.6rem] font-bold uppercase px-1.5 py-0.5 rounded bg-white/10 text-gray-300">
                        Closed
                      </span>
                    )}
                  </div>
                  <p className="text-[0.68rem] text-gray-400 mt-0.5">
                    {item.completionsCount}
                    {item.quota != null ? ` / ${item.quota}` : ''} responses · {item.questionCount} questions
                  </p>
                </div>

                {item.isActive && item.moderationStatus === 'active' && (
                  <button
                    type="button"
                    onClick={() => void handleArchiveMine(item.id)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-[#eb008b]/20 text-[0.68rem] text-gray-300 hover:text-[#ff70c0] border border-white/10 transition-colors cursor-pointer"
                  >
                    <Trash2 size={12} />
                    Close
                  </button>
                )}
              </div>

              {item.moderationStatus !== 'active' && (
                <div className="text-[0.7rem] text-amber-200 bg-amber-500/10 border border-amber-500/30 rounded-lg px-3 py-2">
                  This survey is currently <strong>{item.moderationStatus}</strong> and hidden from Browse while staff review it.
                  {item.moderationNote ? ` Note: ${item.moderationNote}` : ''}
                </div>
              )}

              <div className="space-y-2.5 pt-2 border-t border-white/10">
                {item.results.map((r, rIdx) => (
                  <div key={r.questionId} className="space-y-1.5">
                    <p className="text-xs font-semibold text-gray-200">
                      {rIdx + 1}. {r.questionText}{' '}
                      <span className="text-gray-500 font-normal">({r.totalAnswers})</span>
                    </p>
                    {r.answerFormat === 'single_choice' ? (
                      <div className="space-y-1">
                        {r.optionCounts.map((oc) => (
                          <div key={oc.option} className="space-y-0.5">
                            <div className="flex justify-between text-[0.66rem] text-gray-300">
                              <span>{oc.option}</span>
                              <span>
                                {oc.count} ({oc.pct}%)
                              </span>
                            </div>
                            <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                              <div
                                className="h-full rounded-full bg-[#00d4ff]"
                                style={{ width: `${oc.pct}%` }}
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : r.recentTextAnswers.length === 0 ? (
                      <p className="text-[0.66rem] text-gray-500 italic">No responses yet.</p>
                    ) : (
                      <ul className="space-y-1 pl-3 border-l border-white/10">
                        {r.recentTextAnswers.map((ans, aIdx) => (
                          <li key={aIdx} className="text-[0.7rem] text-gray-300">
                            “{ans}”
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Create Survey Modal */}
      {createOpen && hostQuota && typeof document !== 'undefined' && createPortal(
        <div className="fixed inset-0 z-[4600] h-[100dvh] w-screen bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5">
          <div className="bg-[#121226] border border-white/15 rounded-2xl w-full max-w-2xl max-h-[calc(100dvh-2rem)] sm:max-h-[90vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="shrink-0 flex items-center justify-between px-5 py-3.5 border-b border-white/10">
              <h3 className="text-sm font-extrabold uppercase tracking-wider text-white">
                Create Community Survey
              </h3>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="p-1.5 rounded-lg hover:bg-white/10 text-gray-400 hover:text-white cursor-pointer"
                aria-label="Close modal"
              >
                <X size={16} />
              </button>
            </div>

            <div className="flex-1 min-h-0 p-5 space-y-4 overflow-y-auto">
              {/* Free vs Boosted selector */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setCBoosted(false);
                    if (cQuestions.length > hostQuota.maxQuestionsFree) {
                      setCQuestions((prev) => prev.slice(0, hostQuota.maxQuestionsFree));
                    }
                    if (
                      hostQuota.maxResponsesFree > 0 &&
                      cQuota.trim() &&
                      Number(cQuota) > hostQuota.maxResponsesFree
                    ) {
                      setCQuota(String(hostQuota.maxResponsesFree));
                    }
                  }}
                  disabled={hostQuota.freeQuotaRemaining <= 0}
                  className={`p-3 rounded-xl border text-left transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                    !cBoosted
                      ? 'bg-[#00d4ff]/15 border-[#00d4ff]/50 text-white'
                      : 'bg-white/5 border-white/10 text-gray-300'
                  }`}
                >
                  <div className="text-xs font-extrabold">Free Survey</div>
                  <div className="text-[0.66rem] text-gray-300 mt-0.5">
                    {hostQuota.freeQuotaRemaining} left this week · up to {hostQuota.maxQuestionsFree} Qs ·{' '}
                    {hostQuota.maxResponsesFree > 0 ? `max ${hostQuota.maxResponsesFree} replies` : 'unlimited replies'} · +{hostQuota.freeXp} XP
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCBoosted(true);
                    if (
                      hostQuota.maxResponsesBoosted > 0 &&
                      cQuota.trim() &&
                      Number(cQuota) > hostQuota.maxResponsesBoosted
                    ) {
                      setCQuota(String(hostQuota.maxResponsesBoosted));
                    }
                  }}
                  className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                    cBoosted
                      ? 'bg-amber-500/15 border-amber-400/50 text-white'
                      : 'bg-white/5 border-white/10 text-gray-300'
                  }`}
                >
                  <div className="text-xs font-extrabold flex items-center gap-1">
                    <Sparkles size={12} className="text-amber-300" />
                    Boosted Survey ({hostQuota.paidHostMinSpendP.toLocaleString()} P)
                  </div>
                  <div className="text-[0.66rem] text-gray-300 mt-0.5">
                    Featured first · up to {hostQuota.maxQuestionsBoosted} Qs ·{' '}
                    {hostQuota.maxResponsesBoosted > 0 ? `max ${hostQuota.maxResponsesBoosted} replies` : 'unlimited replies'} · +{hostQuota.paidBoostedXp} XP
                  </div>
                </button>
              </div>

              {cBoosted && userBalanceP < hostQuota.paidHostMinSpendP && (
                <p className="text-[0.7rem] text-[#ff70c0] bg-[#eb008b]/10 border border-[#eb008b]/30 rounded-lg px-3 py-2">
                  You need {hostQuota.paidHostMinSpendP.toLocaleString()} P to boost (current balance: {userBalanceP.toLocaleString()} P).
                </p>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="block sm:col-span-2 space-y-1">
                  <span className="text-[0.68rem] font-semibold text-gray-300">Title *</span>
                  <input
                    type="text"
                    value={cTitle}
                    onChange={(e) => setCTitle(e.target.value)}
                    maxLength={100}
                    placeholder="e.g. Which Arena mode should we host Friday?"
                    className="w-full bg-black/50 border border-white/10 rounded-xl px-3 py-2 text-xs text-white outline-none focus:border-[#00d4ff]/50"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[0.68rem] font-semibold text-gray-300">
                    Max Replies {maxAllowedResponses > 0 ? `(1–${maxAllowedResponses})` : '(optional)'}
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={maxAllowedResponses > 0 ? maxAllowedResponses : 5000}
                    value={cQuota}
                    onChange={(e) => setCQuota(e.target.value)}
                    placeholder={maxAllowedResponses > 0 ? `Default ${maxAllowedResponses}` : 'Unlimited'}
                    className="w-full bg-black/50 border border-white/10 rounded-xl px-3 py-2 text-xs text-white outline-none focus:border-[#00d4ff]/50"
                  />
                </label>
              </div>

              <label className="block space-y-1">
                <span className="text-[0.68rem] font-semibold text-gray-300">Short description (optional)</span>
                <textarea
                  value={cDesc}
                  onChange={(e) => setCDesc(e.target.value)}
                  maxLength={400}
                  rows={2}
                  placeholder="Give members a quick context sentence."
                  className="w-full bg-black/50 border border-white/10 rounded-xl px-3 py-2 text-xs text-white outline-none focus:border-[#00d4ff]/50 resize-none"
                />
              </label>

              {hostQuota.blockExternalUrls && (
                <p className="text-[0.65rem] text-gray-400">
                  Safety rule: External links are blocked inside Community Surveys.
                </p>
              )}

              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-white">
                    Questions ({cQuestions.length}/{maxAllowedQuestions})
                  </span>
                  <button
                    type="button"
                    onClick={handleAddQuestion}
                    disabled={cQuestions.length >= maxAllowedQuestions}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-[0.7rem] font-semibold text-white cursor-pointer disabled:opacity-40"
                  >
                    <Plus size={12} /> Add Question
                  </button>
                </div>

                {cQuestions.map((q, qIdx) => (
                  <div key={qIdx} className="bg-black/35 border border-white/10 rounded-xl p-3 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[0.68rem] font-bold text-[#00d4ff]">Question {qIdx + 1}</span>
                      <div className="flex items-center gap-2">
                        <select
                          value={q.answerFormat}
                          onChange={(e) => {
                            const fmt = e.target.value === 'text' ? 'text' : 'single_choice';
                            setCQuestions((prev) =>
                              prev.map((item, i) =>
                                i === qIdx
                                  ? { ...item, answerFormat: fmt, options: fmt === 'single_choice' ? (item.options?.length ? item.options : ['', '']) : [] }
                                  : item
                              )
                            );
                          }}
                          className="bg-black/60 border border-white/10 rounded-lg px-2 py-1 text-[0.68rem] text-white outline-none"
                        >
                          <option value="single_choice">Multiple Choice</option>
                          <option value="text">Short Text</option>
                        </select>
                        {cQuestions.length > 1 && (
                          <button
                            type="button"
                            onClick={() => handleRemoveQuestion(qIdx)}
                            className="p-1 text-gray-500 hover:text-[#ff70c0] cursor-pointer"
                            aria-label="Remove question"
                          >
                            <Trash2 size={13} />
                          </button>
                        )}
                      </div>
                    </div>

                    <input
                      type="text"
                      value={q.questionText}
                      onChange={(e) =>
                        setCQuestions((prev) =>
                          prev.map((item, i) => (i === qIdx ? { ...item, questionText: e.target.value } : item))
                        )
                      }
                      maxLength={240}
                      placeholder="Ask your question..."
                      className="w-full bg-black/50 border border-white/10 rounded-lg px-3 py-2 text-xs text-white outline-none focus:border-[#00d4ff]/50"
                    />

                    {q.answerFormat === 'single_choice' && (
                      <div className="space-y-1.5 pl-1">
                        {(q.options ?? []).map((opt, oIdx) => (
                          <div key={oIdx} className="flex items-center gap-1.5">
                            <input
                              type="text"
                              value={opt}
                              onChange={(e) =>
                                setCQuestions((prev) =>
                                  prev.map((item, i) =>
                                    i === qIdx
                                      ? {
                                          ...item,
                                          options: (item.options ?? []).map((o, oi) =>
                                            oi === oIdx ? e.target.value : o
                                          ),
                                        }
                                      : item
                                  )
                                )
                              }
                              maxLength={80}
                              placeholder={`Option ${oIdx + 1}`}
                              className="flex-1 bg-black/50 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none"
                            />
                            {(q.options?.length ?? 0) > 2 && (
                              <button
                                type="button"
                                onClick={() =>
                                  setCQuestions((prev) =>
                                    prev.map((item, i) =>
                                      i === qIdx
                                        ? { ...item, options: (item.options ?? []).filter((_, oi) => oi !== oIdx) }
                                        : item
                                    )
                                  )
                                }
                                className="p-1 text-gray-500 hover:text-[#ff70c0] cursor-pointer"
                                aria-label="Remove option"
                              >
                                <X size={13} />
                              </button>
                            )}
                          </div>
                        ))}
                        {(q.options?.length ?? 0) < 6 && (
                          <button
                            type="button"
                            onClick={() =>
                              setCQuestions((prev) =>
                                prev.map((item, i) =>
                                  i === qIdx ? { ...item, options: [...(item.options ?? []), ''] } : item
                                )
                              )
                            }
                            className="text-[0.68rem] text-[#00d4ff] hover:underline cursor-pointer pt-0.5"
                          >
                            + Add option
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>

              {createError && (
                <div className="text-xs text-[#ff70c0] bg-[#eb008b]/10 border border-[#eb008b]/30 rounded-lg px-3 py-2">
                  {createError}
                </div>
              )}
            </div>

            <div className="shrink-0 px-5 py-3.5 border-t border-white/10 bg-[#121226] flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="px-4 min-h-[44px] rounded-xl bg-white/5 hover:bg-white/10 text-xs font-semibold text-gray-300 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={createBusy}
                onClick={() => void handleCreateSubmit()}
                className="px-5 min-h-[44px] rounded-xl bg-[#00d4ff] hover:bg-[#5ce1ff] text-black text-xs font-extrabold uppercase tracking-wider cursor-pointer disabled:opacity-50"
              >
                {createBusy ? 'Publishing...' : cBoosted ? `Publish (${hostQuota.paidHostMinSpendP.toLocaleString()} P)` : 'Publish Free'}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Answer Modal */}
      {(detailLoading || activeDetail) && typeof document !== 'undefined' && createPortal(
        <div className="fixed inset-0 z-[4600] h-[100dvh] w-screen bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5">
          <div className="bg-[#121226] border border-white/15 rounded-2xl w-full max-w-xl max-h-[calc(100dvh-2rem)] sm:max-h-[90vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="shrink-0 flex items-center justify-between px-5 py-3.5 border-b border-white/10">
              <h3 className="text-sm font-extrabold text-white truncate pr-2">
                {activeDetail?.title ?? 'Loading survey...'}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setActiveDetail(null);
                  setDetailLoading(false);
                }}
                className="p-1.5 rounded-lg hover:bg-white/10 text-gray-400 hover:text-white cursor-pointer"
                aria-label="Close modal"
              >
                <X size={16} />
              </button>
            </div>

            {detailLoading || !activeDetail ? (
              <div className="p-8 text-center text-xs text-gray-400">Loading questions...</div>
            ) : (
              <>
                <div className="flex-1 min-h-0 p-5 space-y-4 overflow-y-auto">
                  {activeDetail.description && (
                    <p className="text-xs text-gray-300">{activeDetail.description}</p>
                  )}
                  <div className="flex items-center gap-2 text-[0.68rem] text-gray-400">
                    {activeDetail.hostPublicProfileEnabled && publicProfilesEnabled && onOpenProfile ? (
                      <button
                        type="button"
                        onClick={() => onOpenProfile(activeDetail.hostUsername)}
                        className="text-[#00d4ff] hover:underline font-semibold cursor-pointer"
                      >
                        Hosted by {activeDetail.hostUsername}
                      </button>
                    ) : (
                      <span>Hosted by {activeDetail.hostUsername}</span>
                    )}
                    {activeDetail.xpRewardPreview != null && activeDetail.xpRewardPreview > 0 && (
                      <span className="px-2 py-0.5 rounded bg-[#00ff88]/15 text-[#00ff88] font-bold">
                        +{activeDetail.xpRewardPreview} XP
                      </span>
                    )}
                  </div>

                  {activeDetail.questions.map((q, idx) => (
                    <div key={q.id} className="space-y-2 bg-black/30 border border-white/10 rounded-xl p-3.5">
                      <p className="text-xs font-bold text-white">
                        {idx + 1}. {q.questionText}
                      </p>
                      {q.answerFormat === 'single_choice' ? (
                        <div className="space-y-1.5">
                          {q.options.map((opt) => {
                            const selected = answers[q.id] === opt;
                            return (
                              <button
                                key={opt}
                                type="button"
                                onClick={() => setAnswers((prev) => ({ ...prev, [q.id]: opt }))}
                                className={`w-full text-left px-3 py-2 rounded-lg text-xs border transition-colors cursor-pointer ${
                                  selected
                                    ? 'bg-[#00d4ff]/20 border-[#00d4ff] text-white font-semibold'
                                    : 'bg-white/5 border-white/10 text-gray-300 hover:bg-white/10'
                                }`}
                              >
                                {opt}
                              </button>
                            );
                          })}
                        </div>
                      ) : (
                        <textarea
                          rows={2}
                          maxLength={400}
                          value={answers[q.id] ?? ''}
                          onChange={(e) => setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))}
                          placeholder="Type your answer..."
                          className="w-full bg-black/50 border border-white/10 rounded-lg px-3 py-2 text-xs text-white outline-none focus:border-[#00d4ff]/50 resize-none"
                        />
                      )}
                    </div>
                  ))}

                  {submitError && (
                    <div className="text-xs text-[#ff70c0] bg-[#eb008b]/10 border border-[#eb008b]/30 rounded-lg px-3 py-2">
                      {submitError}
                    </div>
                  )}
                </div>

                <div className="shrink-0 px-5 py-3.5 border-t border-white/10 bg-[#121226] flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setActiveDetail(null)}
                    className="px-4 min-h-[44px] rounded-xl bg-white/5 hover:bg-white/10 text-xs font-semibold text-gray-300 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={submitBusy}
                    onClick={() => void handleAnswerSubmit()}
                    className="px-5 min-h-[44px] rounded-xl bg-[#00ff88] hover:opacity-90 text-black text-xs font-extrabold uppercase tracking-wider cursor-pointer disabled:opacity-50"
                  >
                    {submitBusy ? 'Submitting...' : 'Submit Answers'}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>,
        document.body
      )}

      {/* Report Modal */}
      {flagTarget && typeof document !== 'undefined' && createPortal(
        <div className="fixed inset-0 z-[4600] h-[100dvh] w-screen bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[#121226] border border-white/15 rounded-2xl w-full max-w-md max-h-[calc(100dvh-2rem)] overflow-y-auto p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
                <Flag size={15} className="text-amber-300" />
                Report Community Survey
              </h3>
              <button
                type="button"
                onClick={() => setFlagTarget(null)}
                className="p-1.5 rounded-lg hover:bg-white/10 text-gray-400 cursor-pointer"
                aria-label="Close modal"
              >
                <X size={15} />
              </button>
            </div>
            <p className="text-xs text-gray-300">“{flagTarget.title}”</p>
            <label className="block space-y-1">
              <span className="text-[0.68rem] font-semibold text-gray-300">Reason</span>
              <select
                value={flagReason}
                onChange={(e) => setFlagReason(e.target.value as CommunitySurveyFlagReason)}
                className="w-full bg-black/50 border border-white/10 rounded-xl px-3 py-2 text-xs text-white outline-none"
              >
                {FLAG_REASONS.map((r) => (
                  <option key={r.value} value={r.value}>
                    {r.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="block space-y-1">
              <span className="text-[0.68rem] font-semibold text-gray-300">Details (optional)</span>
              <textarea
                rows={2}
                maxLength={300}
                value={flagDetails}
                onChange={(e) => setFlagDetails(e.target.value)}
                placeholder="Tell staff briefly what looked wrong..."
                className="w-full bg-black/50 border border-white/10 rounded-xl px-3 py-2 text-xs text-white outline-none resize-none"
              />
            </label>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setFlagTarget(null)}
                className="px-4 min-h-[40px] rounded-xl bg-white/5 text-xs font-semibold text-gray-300 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={flagBusy}
                onClick={() => void handleFlagSubmit()}
                className="px-4 min-h-[40px] rounded-xl bg-amber-400 text-black text-xs font-extrabold uppercase cursor-pointer disabled:opacity-50"
              >
                {flagBusy ? 'Sending...' : 'Submit Report'}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
