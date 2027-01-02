import { useState } from 'react';
import { motion } from 'motion/react';
import { Star, Clock, Zap, Sparkles, ArrowRight, ShieldCheck, Users } from 'lucide-react';
import { BoostInfo, DisplaySettings, FeatureSettings, InternalSurveySummary, Survey, UserProfile } from '../../types';
import DisplayWrapper from '../DisplayWrapper';
import GroupDropsCard from '../GroupDropsCard';
import LiveWinsTicker from '../LiveWinsTicker';
import CommunitySurveysView from './CommunitySurveysView';

interface SurveysProps {
  onOpenSurvey: (url: string, id: string) => void;
  surveys?: Survey[];
  internalSurveys?: InternalSurveySummary[];
  onOpenInternalSurvey?: (surveyId: string) => void;
  boost?: BoostInfo;
  displaySettings?: DisplaySettings;
  isAuthenticated: boolean;
  onRequireAuth: () => void;
  profileCompletenessPct?: number;
  onGoToAccount?: () => void;
  onboardingRequired?: boolean;
  onboardingSurveyId?: string | null;
  userBalanceP?: number;
  onUserUpdated?: (user: UserProfile) => void;
  onOpenProfile?: (username: string) => void;
  publicProfilesEnabled?: boolean;
}

const FUTURE_3P_PROVIDERS: Array<{
  key: 'provider.bitlabs' | 'provider.inbrain' | 'provider.pollfish';
  name: string;
  tagline: string;
}> = [
  { key: 'provider.bitlabs', name: 'BitLabs', tagline: 'High-yield profile-matched research walls' },
  { key: 'provider.inbrain', name: 'InBrain', tagline: 'Instant mobile & desktop survey router' },
  { key: 'provider.pollfish', name: 'Pollfish', tagline: 'Short brand-pulse & consumer polls' },
];

export default function Surveys({
  onOpenSurvey,
  surveys = [],
  internalSurveys = [],
  onOpenInternalSurvey,
  boost,
  displaySettings,
  isAuthenticated,
  onRequireAuth,
  profileCompletenessPct = 0,
  onGoToAccount,
  onboardingRequired = false,
  onboardingSurveyId = null,
  userBalanceP = 0,
  onUserUpdated,
  onOpenProfile,
  publicProfilesEnabled = true,
}: SurveysProps) {
  const [surveyTab, setSurveyTab] = useState<'official' | 'community'>('official');
  const communityFeature = displaySettings?.['feature.community_surveys'];
  const showCommunityTab = isAuthenticated && !onboardingRequired && communityFeature?.type !== 'hidden';
  const activeTab = showCommunityTab ? surveyTab : 'official';
  const handleStart = (survey: Survey) => {
    if (!isAuthenticated) {
      onRequireAuth();
      return;
    }
    if (survey.isInternal) {
      onOpenInternalSurvey?.(survey.id);
      return;
    }
    if (survey.launchUrl) {
      onOpenSurvey(survey.launchUrl, survey.id);
    }
  };

  const hasActiveBoost = (boost?.pct ?? 0) > 0;
  const showOptimizationPrompt =
    isAuthenticated && !onboardingRequired && profileCompletenessPct < 50 && Boolean(onGoToAccount);
  const internalFeature = displaySettings?.['feature.internal_surveys'];
  const threePFeature = displaySettings?.['feature.3p_surveys'];
  const cpxFeature = displaySettings?.['provider.cpx'];

  const includeInternal = isAuthenticated && (onboardingRequired || internalFeature?.type !== 'hidden');
  const includeExternalCatalog = isAuthenticated && !onboardingRequired && threePFeature?.type !== 'hidden';

  const visibleInternalRows = includeInternal
    ? onboardingRequired
      ? internalSurveys.filter((item) =>
          onboardingSurveyId ? item.id === onboardingSurveyId : Boolean(item.isOnboarding)
        )
      : internalSurveys.filter((item) => !item.isOnboarding)
    : [];

  const mappedInternalSurveys: Survey[] = visibleInternalRows.map((item) => ({
    id: item.id,
    title: item.title,
    reward: item.rewardP,
    exp: item.rewardXp,
    time: `${item.estimatedMinutes} min`,
    rating: 4.9,
    boostPct: item.boostPct,
    isInternal: true,
  }));

  const visibleExternalSurveys: Survey[] = includeExternalCatalog ? surveys : [];
  const unifiedRecommendedSurveys: Survey[] = [...mappedInternalSurveys, ...visibleExternalSurveys];

  const visibleFutureProviders = FUTURE_3P_PROVIDERS.filter(
    (p) => displaySettings?.[p.key]?.type !== 'hidden'
  );
  const showCpxProvider = cpxFeature?.type !== 'hidden';
  const showThreePSection =
    !onboardingRequired &&
    threePFeature?.type !== 'hidden' &&
    (showCpxProvider || visibleFutureProviders.length > 0);

  const threePLiveSection = showThreePSection ? (
    <div className="glass-card-purple rounded-2xl sm:rounded-[20px] p-3 sm:p-5 space-y-3.5 sm:space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-extrabold uppercase tracking-widest text-[#00d4ff] text-xl">Live Surveys</h2>
        <span className="text-[0.62rem] font-extrabold uppercase tracking-wider text-gray-400">
          Third-Party Partners
        </span>
      </div>

      {showCpxProvider && (
        <DisplayWrapper settings={cpxFeature}>
          <div id="survey-container" className="min-h-[200px]">
            <div className="flex flex-col items-center justify-center py-10 text-gray-600">
              <div className="w-8 h-8 border-2 border-[#00d4ff]/30 border-t-[#00d4ff] rounded-full animate-spin mb-4" />
              <p className="text-[0.6rem] uppercase font-bold tracking-widest">Connecting to CPX Instance...</p>
            </div>
          </div>
        </DisplayWrapper>
      )}

      {visibleFutureProviders.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 sm:gap-3 pt-2 border-t border-white/10">
          {visibleFutureProviders.map((prov) => {
            const pSetting: FeatureSettings | undefined = displaySettings?.[prov.key];
            return (
              <DisplayWrapper key={prov.key} settings={pSetting}>
                <div className="glass-card p-3 sm:p-4 rounded-xl sm:rounded-2xl border border-white/10 flex flex-col justify-between gap-2 min-h-[112px]">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-extrabold uppercase tracking-wider text-white">{prov.name}</h3>
                    <span className="text-[0.58rem] font-extrabold uppercase px-2 py-0.5 rounded bg-[#00d4ff]/15 text-[#00d4ff] border border-[#00d4ff]/30">
                      3P Router
                    </span>
                  </div>
                  <p className="text-[0.7rem] text-gray-400 leading-relaxed">{prov.tagline}</p>
                  <div className="text-[0.62rem] font-bold uppercase tracking-wider text-[#00ff88]">
                    {pSetting?.type === 'display' ? 'Provider Active' : 'Provider Locked'}
                  </div>
                </div>
              </DisplayWrapper>
            );
          })}
        </div>
      )}
    </div>
  ) : null;

  return (
    <div className="space-y-4 sm:space-y-6">
      {isAuthenticated && !onboardingRequired && (
        <LiveWinsTicker displaySettings={displaySettings} enabled={isAuthenticated && !onboardingRequired} />
      )}
      {showCommunityTab && (
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setSurveyTab('official')}
            className={`px-4 min-h-[42px] rounded-xl text-xs font-extrabold uppercase tracking-wider border transition-colors cursor-pointer ${
              activeTab === 'official'
                ? 'bg-[#eb008b]/20 border-[#eb008b]/60 text-white'
                : 'bg-white/5 border-white/10 text-gray-400 hover:text-white'
            }`}
          >
            Official Surveys
          </button>
          <button
            type="button"
            onClick={() => setSurveyTab('community')}
            className={`inline-flex items-center gap-1.5 px-4 min-h-[42px] rounded-xl text-xs font-extrabold uppercase tracking-wider border transition-colors cursor-pointer ${
              activeTab === 'community'
                ? 'bg-[#00d4ff]/20 border-[#00d4ff]/60 text-[#7ae9ff]'
                : 'bg-white/5 border-white/10 text-gray-400 hover:text-white'
            }`}
          >
            <Users size={14} />
            Community
          </button>
        </div>
      )}
      {activeTab === 'community' ? (
        <CommunitySurveysView
          userBalanceP={userBalanceP}
          onUserUpdated={onUserUpdated}
          onOpenProfile={onOpenProfile}
          publicProfilesEnabled={publicProfilesEnabled}
        />
      ) : (
        <>
      {isAuthenticated && !onboardingRequired && (
        <GroupDropsCard displaySettings={displaySettings} />
      )}
      {onboardingRequired && (
        <div className="glass-card-purple rounded-xl sm:rounded-2xl p-3.5 sm:p-5 border border-[#00ff88]/35 flex flex-wrap items-center justify-between gap-3 sm:gap-4">
          <div className="flex items-start gap-3">
            <div className="p-2.5 rounded-xl bg-[#00ff88]/15 text-[#00ff88] shrink-0">
              <ShieldCheck size={18} />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-extrabold uppercase tracking-wider text-white">
                Complete Onboarding to Unlock Full Access
              </h3>
              <p className="text-xs text-gray-300 mt-1 leading-relaxed">
                Complete your onboarding survey below to set up your profile, gain access and begin earning!
              </p>
            </div>
          </div>
          {mappedInternalSurveys[0] && (
            <button
              type="button"
              onClick={() => handleStart(mappedInternalSurveys[0])}
              className="bg-[#00ff88] text-black px-5 min-h-[44px] rounded-xl text-xs font-extrabold uppercase tracking-wider flex items-center gap-1.5 hover:opacity-90 transition-opacity shrink-0 whitespace-nowrap"
            >
              Start Onboarding <ArrowRight size={14} />
            </button>
          )}
        </div>
      )}

      {showOptimizationPrompt && (
        <div className="glass-card-purple rounded-xl sm:rounded-2xl p-3 sm:p-4 border border-[#00d4ff]/30 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="p-2 rounded-xl bg-[#00d4ff]/15 text-[#00d4ff] shrink-0">
              <Sparkles size={16} />
            </div>
            <div className="min-w-0">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-white">
                Profile <span className="tabular-nums">{profileCompletenessPct}%</span> Complete — Unlock Targeted Surveys
              </h3>
              <p className="text-xs text-gray-400 mt-0.5">
                Add your country, birth year, household details, and interests to match with higher-paying targeted research surveys.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onGoToAccount}
            className="bg-[#00d4ff] text-black px-4 min-h-[44px] rounded-xl text-[0.65rem] font-extrabold uppercase tracking-wider flex items-center gap-1.5 hover:opacity-90 transition-opacity shrink-0 whitespace-nowrap"
          >
            Complete Profile <ArrowRight size={13} />
          </button>
        </div>
      )}

      {/* Recommended Surveys (Unified External + Internal List, or strictly Onboarding Survey when gated) */}
      <div className="glass-card-pink rounded-2xl sm:rounded-[20px] p-3 sm:p-5">
        <div className="flex flex-wrap justify-between items-center gap-2.5 sm:gap-3 mb-3.5 sm:mb-5">
          <h2 className="font-extrabold uppercase tracking-widest text-[#eb008b] text-xl">
            {onboardingRequired ? 'Required Onboarding' : 'Recommended'}
          </h2>

          {!onboardingRequired && (
            <DisplayWrapper settings={displaySettings?.['feature.survey_boost']}>
              <div
                className={`flex items-center gap-2 px-3.5 py-2 rounded-xl border whitespace-nowrap shrink-0 ${
                  hasActiveBoost
                    ? 'bg-[#00ff88]/10 border-[#00ff88]/40 text-[#00ff88]'
                    : 'bg-black/20 border-[#b500ff]/30 text-gray-400'
                }`}
              >
                <Zap size={12} />
                <span className="text-[0.6rem] font-extrabold uppercase tracking-wider">
                  {boost?.label || 'NO ACTIVE BOOST'}
                </span>
              </div>
            </DisplayWrapper>
          )}
        </div>

        {!isAuthenticated ? (
          <div className="py-10 text-center space-y-3">
            <p className="text-sm text-gray-300 font-semibold">Sign in to load your personalized surveys and active boost multiplier.</p>
            <button
              type="button"
              onClick={onRequireAuth}
              className="bg-[#eb008b] hover:bg-[#b500ff] text-white px-6 min-h-[44px] rounded-xl font-extrabold text-xs uppercase tracking-widest transition-colors"
            >
              Sign In / Create Account
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5 sm:gap-4">
            {unifiedRecommendedSurveys.map((survey) => {
              const boosted = (survey.boostPct ?? 0) > 0;
              const isHighMatch = (survey.matchScore ?? 0) >= 75;
              const visibleTags = (survey.targetingTags ?? []).slice(0, 2);
              const cardContent = (
                <motion.div
                  key={survey.id}
                  whileHover={{ scale: 1.02 }}
                  className="glass-card p-3 sm:p-4 rounded-xl sm:rounded-2xl relative group overflow-hidden flex flex-col h-full"
                >
                  <div className="absolute top-3 right-3 flex flex-col gap-1 items-end">
                    <span
                      className={`px-2 py-1 rounded-md text-[0.65rem] font-extrabold tabular-nums border transition-colors ${
                        boosted
                          ? 'bg-[#00ff88]/15 text-[#00ff88] border-[#00ff88]/30'
                          : 'bg-[#eb008b]/15 text-[#eb008b] border-[#eb008b]/30'
                      }`}
                    >
                      P{survey.reward.toLocaleString()}
                    </span>
                    <span className="bg-[#00d4ff]/15 text-[#00d4ff] px-2 py-1 rounded-md text-[0.65rem] font-extrabold tabular-nums border border-[#00d4ff]/30">
                      {survey.exp.toLocaleString()}XP
                    </span>
                  </div>

                  <h3 className="text-[#00d4ff] text-[0.8rem] font-extrabold uppercase mb-2 pr-16">
                    {survey.title}
                  </h3>

                  {(isHighMatch || visibleTags.length > 0) && (
                    <div className="flex flex-wrap gap-1.5 mb-2 pr-14">
                      {isHighMatch && (
                        <span className="text-[0.55rem] font-extrabold uppercase px-2 py-0.5 rounded bg-[#00ff88]/15 text-[#00ff88] border border-[#00ff88]/30 tabular-nums">
                          {survey.matchScore}% Match
                        </span>
                      )}
                      {visibleTags.map((tag) => (
                        <span
                          key={tag}
                          className="text-[0.55rem] font-bold uppercase px-2 py-0.5 rounded bg-white/5 text-gray-300 border border-white/10"
                        >
                          {tag}
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="flex gap-4 mt-auto pt-2 mb-4">
                    <div className="flex flex-col">
                      <span className="text-[0.6rem] text-gray-400 uppercase">Rating</span>
                      <div className="flex items-center gap-1 text-[0.9rem] font-semibold tabular-nums">
                        <Star size={12} className="text-yellow-500 fill-yellow-500" />
                        {survey.rating}
                      </div>
                    </div>
                    <div className="flex flex-col">
                      <span className="text-[0.6rem] text-gray-400 uppercase">Time</span>
                      <div className="flex items-center gap-1 text-[0.9rem] font-semibold tabular-nums">
                        <Clock size={12} className="text-gray-400" />
                        {survey.time}
                      </div>
                    </div>
                  </div>

                  <motion.button
                    type="button"
                    whileHover={{ scale: 1.02, backgroundColor: '#eb008b' }}
                    whileTap={{ scale: 0.95, backgroundColor: '#b500ff' }}
                    onClick={() => handleStart(survey)}
                    className="w-full min-h-[44px] bg-[#b500ff]/85 text-white py-2.5 rounded-xl font-extrabold text-[0.7rem] transition-colors duration-200 border border-white/10"
                  >
                    {onboardingRequired ? 'START ONBOARDING SURVEY' : 'START SURVEY'}
                  </motion.button>
                </motion.div>
              );

              if (survey.isInternal && !onboardingRequired && internalFeature?.type === 'disabled') {
                return (
                  <DisplayWrapper key={survey.id} settings={internalFeature} className="h-full">
                    {cardContent}
                  </DisplayWrapper>
                );
              }

              if (!survey.isInternal && threePFeature?.type === 'disabled') {
                return (
                  <DisplayWrapper key={survey.id} settings={threePFeature} className="h-full">
                    {cardContent}
                  </DisplayWrapper>
                );
              }

              return cardContent;
            })}
            {unifiedRecommendedSurveys.length === 0 && (
              <div className="col-span-full py-10 text-center text-gray-500 uppercase text-sm font-bold">
                {onboardingRequired
                  ? 'Loading your onboarding survey...'
                  : 'No recommended surveys available right now. Check back soon or explore Live Surveys below!'}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Live Surveys (3P Providers & CPX Research Widget) */}
      {threePLiveSection &&
        (threePFeature?.type === 'disabled' ? (
          <DisplayWrapper settings={threePFeature}>{threePLiveSection}</DisplayWrapper>
        ) : (
          threePLiveSection
        ))}
        </>
      )}
    </div>
  );
}
