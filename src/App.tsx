/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState, useEffect, useRef, lazy, Suspense, type SyntheticEvent } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'motion/react';
import { ApiError, dataService, UserProfile } from './services/dataService';
import { RESPONSES } from './constants';
import { Perk, Survey, type InternalSurveySubmitResult, type InternalSurveySummary } from './types';
import Header from './components/Header';
import BottomNav from './components/BottomNav';
import Surveys from './components/Sections/Surveys';
import Arena from './components/Sections/Arena';
import Social from './components/Sections/Social';
import Incentives from './components/Sections/Incentives';
import MeSection, { MeSubTabId } from './components/Sections/MeSection';
import Chat from './components/Chat';
import SurveyModal from './components/SurveyModal';
import InternalSurveyModal from './components/InternalSurveyModal';
import PayoutModal from './components/PayoutModal';
import IncentiveCard from './components/IncentiveCard';
import GlobalPopup from './components/GlobalPopup';
import PersistentNotification from './components/PersistentNotification';
import DisplayWrapper from './components/DisplayWrapper';
import AuthModal from './components/AuthModal';
import LandingPage from './components/LandingPage';

const AdminConsole = lazy(() => import('./components/Admin/AdminConsole'));

export type Section = 'surveys' | 'arena' | 'social' | 'incentives' | 'account';
export type AppTarget = 'all' | 'user' | 'admin' | 'landing';

const SECTION_ORDER: Section[] = ['surveys', 'arena', 'social', 'incentives', 'account'];

const viteEnv = (import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {};
const APP_TARGET: AppTarget =
  viteEnv.VITE_APP_TARGET === 'user' ||
  viteEnv.VITE_APP_TARGET === 'admin' ||
  viteEnv.VITE_APP_TARGET === 'landing'
    ? viteEnv.VITE_APP_TARGET
    : 'all';
const IS_USER_ONLY = APP_TARGET === 'user';
const IS_ADMIN_ONLY = APP_TARGET === 'admin';
const IS_LANDING_ONLY = APP_TARGET === 'landing';
const HIDE_ADMIN_LINK = IS_USER_ONLY || IS_LANDING_ONLY || viteEnv.VITE_HIDE_ADMIN_LINK === 'true';
const IS_TEST_DEPLOYMENT = (() => {
  const explicit = viteEnv.VITE_APP_ENV?.trim().toLowerCase();
  if (explicit === 'live') return false;
  if (explicit === 'test') return true;
  const host = typeof window !== 'undefined' ? window.location.hostname.toLowerCase() : '';
  const apiBase = (viteEnv.VITE_ADMIN_API_BASE_URL || viteEnv.VITE_API_BASE_URL || '').toLowerCase();
  return (
    /(^|[.-])(test|staging)([.-]|$)/.test(host) ||
    /^https?:\/\/([^/]*[.-])?(test|staging)([.-]|$)/.test(apiBase)
  );
})();
const LANDING_APP_ORIGIN = (() => {
  const explicit = viteEnv.VITE_APP_URL?.trim().replace(/\/+$/, '');
  if (explicit) {
    return /^https?:\/\//i.test(explicit) ? explicit : `https://${explicit}`;
  }
  if (typeof window !== 'undefined') {
    const host = window.location.hostname.toLowerCase();
    const baseDomain = 'socialsurvey.co.uk';
    if (host.startsWith('test.') || IS_TEST_DEPLOYMENT) {
      return `https://app-test.${baseDomain}`;
    }
    return `https://app.${baseDomain}`;
  }
  return 'https://app.socialsurvey.co.uk';
})();

export default function App() {
  const prefersReducedMotion = useReducedMotion();
  const [activeSection, setActiveSection] = useState<Section>('surveys');
  const [meSubTab, setMeSubTab] = useState<MeSubTabId>('profile');
  const [isTransitioning, setIsTransitioning] = useState(false);
  const transitionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latestTargetXRef = useRef<string>('0%');
  const [user, setUser] = useState<UserProfile | null>(null);
  const [authModal, setAuthModal] = useState<{ isOpen: boolean; mode: 'login' | 'register' }>({
    isOpen: false,
    mode: IS_USER_ONLY ? 'login' : 'register',
  });
  const [isAdminView, setIsAdminView] = useState(() => {
    if (IS_ADMIN_ONLY) return true;
    if (IS_USER_ONLY || IS_LANDING_ONLY) return false;
    return window.location.pathname === '/admin' || window.location.hash === '#admin';
  });
  const [isRestoringSession, setIsRestoringSession] = useState(
    () =>
      !IS_LANDING_ONLY &&
      !IS_ADMIN_ONLY &&
      !(APP_TARGET === 'all' && (window.location.pathname === '/admin' || window.location.hash === '#admin')) &&
      dataService.hasUserSession()
  );
  const isRestoringSessionRef = useRef(isRestoringSession);
  isRestoringSessionRef.current = isRestoringSession;

  // Notification State
  const [notification, setNotification] = useState<{ message: string; type: 'success' | 'info' | 'error' } | null>(null);

  // Modal States
  const [surveyModal, setSurveyModal] = useState<{ isOpen: boolean; url: string; activeSurveyId: string | null }>({
    isOpen: false,
    url: '',
    activeSurveyId: null,
  });
  const [activeInternalSurveyId, setActiveInternalSurveyId] = useState<string | null>(null);
  const [isPayoutModalOpen, setIsPayoutModalOpen] = useState(false);
  const [globalPopup, setGlobalPopup] = useState<{ isOpen: boolean; type: 'survey' | 'perk'; data: any }>({
    isOpen: false,
    type: 'survey',
    data: null,
  });
  const [persistentNotification, setPersistentNotification] = useState<{
    isOpen: boolean;
    message: string;
    type: 'success' | 'info' | 'error';
  }>({
    isOpen: false,
    message: '',
    type: 'success',
  });

  // Data State
  const [surveys, setSurveys] = useState<Survey[]>([]);
  const [internalSurveys, setInternalSurveys] = useState<InternalSurveySummary[]>([]);
  const [perks, setPerks] = useState<Perk[]>([]);

  // Listen for #admin hash navigation (disabled in split single-target builds)
  useEffect(() => {
    if (IS_ADMIN_ONLY || IS_USER_ONLY || IS_LANDING_ONLY) return;
    const onHashChange = () => {
      setIsAdminView(window.location.pathname === '/admin' || window.location.hash === '#admin');
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  useEffect(() => {
    const baseTitle = IS_ADMIN_ONLY || isAdminView ? 'ADMIN - SS' : 'SocialSurveys';
    document.title = IS_TEST_DEPLOYMENT ? `<TEST> ${baseTitle}` : baseTitle;
  }, [isAdminView]);

  useEffect(() => {
    dataService.setOnUserSessionInvalidated((code) => {
      setUser(null);
      setSurveys([]);
      setInternalSurveys([]);
      setPerks([]);
      setIsTransitioning(false);
      setSurveyModal({ isOpen: false, url: '', activeSurveyId: null });
      setActiveInternalSurveyId(null);
      setIsPayoutModalOpen(false);
      setGlobalPopup({ isOpen: false, type: 'survey', data: null });
      setActiveSection('surveys');
      if (!isRestoringSessionRef.current || code === 'ACCOUNT_INACTIVE' || code === 'SESSION_REVOKED' || code === 'LOGIN_DISABLED') {
        const message =
          code === 'ACCOUNT_INACTIVE'
            ? 'Account suspended. You have been signed out.'
            : code === 'SESSION_REVOKED'
              ? 'Your session was signed out by an administrator. Please sign in again.'
              : code === 'LOGIN_DISABLED'
                ? 'User logins are temporarily paused on this platform.'
                : 'Your session expired. Please sign in again.';
        showNotification(message, 'info');
      }
    });
    return () => dataService.setOnUserSessionInvalidated(null);
  }, []);

  useEffect(() => {
    if (IS_LANDING_ONLY || IS_ADMIN_ONLY || isAdminView) return;

    let cancelled = false;
    const consumeAuthQueryParam = () => {
      const params = new URLSearchParams(window.location.search);
      const authParam = params.get('auth');
      if (authParam === 'login' || authParam === 'register') {
        params.delete('auth');
        const nextQuery = params.toString();
        const nextUrl = `${window.location.pathname}${nextQuery ? `?${nextQuery}` : ''}${window.location.hash}`;
        window.history.replaceState({}, '', nextUrl);
        setAuthModal({ isOpen: !IS_USER_ONLY, mode: authParam });
      }
    };

    if (!dataService.hasUserSession()) {
      setIsRestoringSession(false);
      consumeAuthQueryParam();
      return;
    }

    (async () => {
      try {
        const userData = await dataService.getUserProfile();
        if (cancelled) return;
        setUser(userData);
        const [surveyData, internalSurveyData, perkData] = await Promise.all([
          dataService.getSurveys().catch(() => [] as Survey[]),
          dataService.getInternalSurveys().catch(() => [] as InternalSurveySummary[]),
          dataService.getPerks().catch(() => [] as Perk[]),
        ]);
        if (cancelled) return;
        setSurveys(surveyData);
        setInternalSurveys(internalSurveyData);
        setPerks(perkData);
      } catch {
        if (cancelled) return;
        dataService.setUserToken(null);
        setUser(null);
        consumeAuthQueryParam();
      } finally {
        if (!cancelled) {
          setIsRestoringSession(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isAdminView]);

  const loadAuthenticatedData = async () => {
    try {
      const [userData, surveyData, internalSurveyData, perkData] = await Promise.all([
        dataService.getUserProfile(),
        dataService.getSurveys(),
        dataService.getInternalSurveys().catch(() => []),
        dataService.getPerks(),
      ]);
      setUser(userData);
      setSurveys(surveyData);
      setInternalSurveys(internalSurveyData);
      setPerks(perkData);
    } catch (error) {
      if (
        error instanceof ApiError &&
        (error.code === 'ACCOUNT_INACTIVE' || error.code === 'INVALID_TOKEN' || error.status === 401)
      ) {
        return;
      }
      showNotification(
        error instanceof Error ? error.message : 'Unable to refresh live platform data.',
        'error'
      );
    }
  };

  const refreshUserProfile = async () => {
    if (!dataService.getUserToken()) return;
    try {
      const freshUser = await dataService.getUserProfile();
      setUser(freshUser);
      dataService.getPerks().then(setPerks).catch(() => {});
    } catch {
      // Session expiry errors are handled by dataService session invalidation callback
    }
  };

  // Sync authenticated user ID into CPX Research config dynamically
  useEffect(() => {
    const win = window as any;
    if (user && win.config?.general_config) {
      win.config.general_config.ext_user_id = user.id;
      if (user.cpxAppId) {
        win.config.general_config.app_id = user.cpxAppId;
      }
    }
  }, [user?.id, user?.cpxAppId]);

  const showNotification = (message: string, type: 'success' | 'info' | 'error' = 'info') => {
    setNotification({ message, type });
    setTimeout(() => setNotification(null), 4000);
  };

  const openAuth = (mode: 'login' | 'register') => {
    if (IS_LANDING_ONLY) {
      window.location.href = `${LANDING_APP_ORIGIN}/?auth=${mode}`;
      return;
    }
    setAuthModal({ isOpen: !IS_USER_ONLY, mode });
  };

  const handleAuthSuccess = async (loggedInUser: UserProfile) => {
    setUser(loggedInUser);
    setAuthModal({ ...authModal, isOpen: false });
    await loadAuthenticatedData();
    showNotification(`Welcome, ${loggedInUser.username}!`, 'success');
  };

  const handleLogout = async () => {
    await dataService.logout();
    setUser(null);
    setSurveys([]);
    setInternalSurveys([]);
    setPerks([]);
    setActiveInternalSurveyId(null);
    setIsTransitioning(false);
    setActiveSection('surveys');
    showNotification('Signed out of SocialSurveys.', 'info');
  };

  const isOnboardingLocked = Boolean(user?.onboardingRequired && !user?.onboardingCompleted);
  const payoutsGate = user?.displaySettings?.['feature.payouts'];
  const isPayoutsHidden = isOnboardingLocked || payoutsGate?.type === 'hidden';
  const isPayoutsDisabled = !isPayoutsHidden && payoutsGate?.type === 'disabled';
  const visibleSections = isOnboardingLocked
    ? (['surveys'] as Section[])
    : SECTION_ORDER.filter((sec) => user?.displaySettings?.[`section.${sec}`]?.type !== 'hidden');
  const effectiveSections = visibleSections.length > 0 ? visibleSections : (['surveys'] as Section[]);
  const activeIndex = Math.max(0, effectiveSections.indexOf(activeSection));
  const targetX = `-${(activeIndex / effectiveSections.length) * 100}%`;
  latestTargetXRef.current = targetX;

  useEffect(() => {
    if (user && !effectiveSections.includes(activeSection)) {
      setActiveSection(effectiveSections[0]);
      setIsTransitioning(false);
    }
  }, [user, activeSection, effectiveSections.join('|')]);

  useEffect(() => {
    return () => {
      if (transitionTimerRef.current) {
        clearTimeout(transitionTimerRef.current);
      }
    };
  }, []);

  const navigateToSection = (nextSection: Section) => {
    if (isOnboardingLocked && nextSection !== 'surveys') return;
    const settings = user?.displaySettings?.[`section.${nextSection}`];
    if (settings?.type === 'hidden' || settings?.type === 'disabled') return;
    if (nextSection === activeSection) return;

    if (!prefersReducedMotion) {
      setIsTransitioning(true);
      if (transitionTimerRef.current) {
        clearTimeout(transitionTimerRef.current);
      }
      // Failsafe unlock in case animation callbacks are interrupted by tab backgrounding
      transitionTimerRef.current = setTimeout(() => {
        setIsTransitioning(false);
        transitionTimerRef.current = null;
      }, 1100);
    }

    setActiveSection(nextSection);

    if (typeof window !== 'undefined' && window.scrollY > 80) {
      window.scrollTo({ top: 0, behavior: prefersReducedMotion ? 'auto' : 'smooth' });
    }
  };

  const blockTransitionInteraction = (e: SyntheticEvent) => {
    e.preventDefault();
    e.stopPropagation();
  };

  const handleClaimIncentive = async (_amount: number, _exp: number = 0, perkId?: string, data?: any) => {
    if (!user) {
      openAuth('login');
      return;
    }

    const idToClaim = perkId || globalPopup.data?.id;
    if (!idToClaim) return;

    try {
      const res = await dataService.claimPerk(idToClaim, data?.value);
      const leveledUp = res.level > user.level;
      setUser((prev) => (prev ? { ...prev, balance: res.balance, xp: res.xp, level: res.level } : prev));
      if (leveledUp) {
        dataService.getUserProfile().then(setUser).catch(() => {});
      }
      const freshPerks = await dataService.getPerks().catch(() => null);
      if (freshPerks) {
        setPerks(freshPerks);
      } else {
        setPerks((prev) => prev.filter((p) => p.id !== res.removedPerkId));
      }

      const message = data?.value
        ? `Answer "${data.value}" recorded! ${RESPONSES.INCENTIVE_CLAIMED(res.creditedReward, res.creditedExp)}`
        : RESPONSES.INCENTIVE_CLAIMED(res.creditedReward, res.creditedExp);

      showNotification(message, 'success');
      if (globalPopup.isOpen) {
        setGlobalPopup({ ...globalPopup, isOpen: false });
      }
    } catch (err) {
      if (
        err instanceof ApiError &&
        (err.code === 'ACCOUNT_INACTIVE' || err.code === 'INVALID_TOKEN' || err.status === 401)
      ) {
        return;
      }
      showNotification(err instanceof Error ? err.message : 'Could not claim incentive.', 'error');
    }
  };

  const showPersistentNotification = (message: string, type: 'success' | 'info' | 'error' = 'info') => {
    setPersistentNotification({ isOpen: true, message, type });
  };

  const openSurvey = (url: string, surveyId: string | null = null) => {
    setSurveyModal({ isOpen: true, url, activeSurveyId: surveyId });
    if (globalPopup.isOpen) {
      setGlobalPopup({ ...globalPopup, isOpen: false });
    }
  };

  const triggerGlobalPopup = (type: 'survey' | 'perk', data: any) => {
    setGlobalPopup({ isOpen: true, type, data });
  };

  const handleSurveyComplete = async (status: 'success' | 'screenout' | 'quotafull' | 'closed') => {
    const activeId = surveyModal.activeSurveyId;
    setSurveyModal({ ...surveyModal, isOpen: false, activeSurveyId: null });

    if (status === 'success') {
      if (activeId) {
        try {
          const res = await dataService.completeSurvey(activeId);
          const leveledUp = user ? res.level > user.level : false;
          setUser((prev) => (prev ? { ...prev, balance: res.balance, xp: res.xp, level: res.level } : prev));
          if (leveledUp) {
            dataService.getUserProfile().then(setUser).catch(() => {});
          }
          setSurveys((prev) => prev.filter((s) => s.id !== activeId));
          dataService.getPerks().then(setPerks).catch(() => {});
          showPersistentNotification(
            `Survey Completed! P${res.creditedReward} and ${res.creditedExp}XP added to your balance.`,
            'success'
          );
          return;
        } catch (err) {
          if (
            err instanceof ApiError &&
            (err.code === 'ACCOUNT_INACTIVE' || err.code === 'INVALID_TOKEN' || err.status === 401)
          ) {
            return;
          }
          showNotification(err instanceof Error ? err.message : 'Could not verify survey completion.', 'error');
          return;
        }
      } else {
        await loadAuthenticatedData();
        showPersistentNotification(
          'Survey session completed! Your account syncs automatically upon provider verification.',
          'success'
        );
      }
    } else if (status === 'screenout') {
      showNotification(RESPONSES.SURVEY_SCREENOUT, 'info');
    } else if (status === 'quotafull') {
      showNotification(RESPONSES.SURVEY_QUOTAFULL, 'info');
    } else if (status === 'closed') {
      showNotification(RESPONSES.SURVEY_CLOSED, 'info');
    }
  };

  useEffect(() => {
    (window as any).openSurveyInApp = (url: string) => openSurvey(url, null);
  }, []);

  if (IS_ADMIN_ONLY || (!IS_USER_ONLY && isAdminView)) {
    return (
      <>
        <Suspense
          fallback={
            <div className="min-h-screen bg-[#020202] text-gray-300 flex items-center justify-center text-xs font-extrabold uppercase tracking-widest">
              Loading Control Plane...
            </div>
          }
        >
          <AdminConsole
            onExit={
              IS_ADMIN_ONLY
                ? undefined
                : () => {
                    if (window.location.hash === '#admin') {
                      window.location.hash = '';
                    }
                    setIsAdminView(false);
                    if (dataService.getUserToken()) {
                      loadAuthenticatedData();
                    }
                  }
            }
            onUserBlocked={(blockedUserId) => {
              if (user?.id === blockedUserId) {
                dataService.setUserToken(null);
                setUser(null);
                setSurveys([]);
                setInternalSurveys([]);
                setPerks([]);
                setIsTransitioning(false);
                setSurveyModal({ isOpen: false, url: '', activeSurveyId: null });
                setActiveInternalSurveyId(null);
                setIsPayoutModalOpen(false);
                setGlobalPopup({ isOpen: false, type: 'survey', data: null });
                setActiveSection('surveys');
              }
            }}
            onNotify={showNotification}
          />
        </Suspense>
        <AnimatePresence>
          {notification && (
            <motion.div
              initial={{ opacity: 0, y: 50, x: '-50%' }}
              animate={{ opacity: 1, y: 0, x: '-50%' }}
              exit={{ opacity: 0, y: 20, x: '-50%' }}
              className={`fixed bottom-8 left-1/2 z-[3500] px-6 py-3 rounded-2xl border font-bold text-sm uppercase tracking-widest shadow-2xl backdrop-blur-xl ${
                notification.type === 'success'
                  ? 'bg-[#00ff88]/20 border-[#00ff88]/40 text-[#00ff88]'
                  : notification.type === 'error'
                    ? 'bg-red-500/20 border-red-500/40 text-red-300'
                    : 'bg-[#b500ff]/20 border-[#b500ff]/40 text-white'
              }`}
            >
              {notification.message}
            </motion.div>
          )}
        </AnimatePresence>
      </>
    );
  }

  return (
    <div className="min-h-screen bg-[#020202] text-white selection:bg-[#eb008b]/30">
      <div className="fixed inset-0 pointer-events-none bg-[radial-gradient(circle_at_50%_-20%,#1e0033_0%,#020202_80%)] z-0" />

      <div
        className={`relative z-10 flex flex-col items-center pb-24 md:pb-10 ${
          !IS_LANDING_ONLY && !isRestoringSession && user && !isOnboardingLocked
            ? 'md:pt-[104px]'
            : ''
        }`}
      >
        <Header
          balance={user?.balance || 0}
          level={user?.level || 1}
          username={user?.username}
          isAuthenticated={Boolean(user)}
          payoutsDisabled={isPayoutsDisabled}
          hidePayoutTrigger={isPayoutsHidden}
          centerNav={
            !IS_LANDING_ONLY && !isRestoringSession && user && !isOnboardingLocked ? (
              <BottomNav
                activeSection={activeSection}
                setActiveSection={navigateToSection}
                displaySettings={user?.displaySettings}
              />
            ) : undefined
          }
          onBalanceClick={isPayoutsHidden ? undefined : () => setIsPayoutModalOpen(true)}
          onAuthClick={() => openAuth('login')}
          onRegisterClick={() => openAuth('register')}
          onLogoutClick={handleLogout}
        />

        {IS_LANDING_ONLY ? (
          <LandingPage
            onGetStarted={() => openAuth('register')}
            onSignIn={() => openAuth('login')}
          />
        ) : isRestoringSession ? (
          <div className="w-[92%] max-w-[1100px] min-h-[55vh] flex flex-col items-center justify-center gap-3 text-center">
            <div className="w-8 h-8 rounded-full border-2 border-[#eb008b] border-t-transparent animate-spin" />
            <p className="text-[0.65rem] font-extrabold uppercase tracking-widest text-gray-400">
              Restoring Session...
            </p>
          </div>
        ) : !user ? (
          IS_USER_ONLY ? (
            <AuthModal
              isOpen={true}
              inline={true}
              initialMode={authModal.mode}
              canClose={false}
              onClose={() => {}}
              onSuccess={handleAuthSuccess}
            />
          ) : (
            <LandingPage
              onGetStarted={() => openAuth('register')}
              onSignIn={() => openAuth('login')}
            />
          )
        ) : (
          <>
            <main className="w-[92%] max-w-[1100px] min-h-[500px]">
              {/* Cross-page Featured Incentive remains anchored outside the horizontal page track */}
              {!isOnboardingLocked && perks.find((p) => p.isGlobal) && (
                <div className="mb-6">
                  <h3 className="text-[0.6rem] font-extrabold text-[#eb008b] uppercase tracking-widest mb-2 ml-1">
                    Featured Incentive
                  </h3>
                  <div className="max-w-md">
                    <IncentiveCard perk={perks.find((p) => p.isGlobal)!} onClaim={handleClaimIncentive} />
                  </div>
                </div>
              )}

              {/* Clipped horizontal page carousel matching nav bar order; no touch-swipe, locked during scroll */}
              <div className="relative overflow-x-clip touch-pan-y">
                {isTransitioning && (
                  <div
                    aria-hidden="true"
                    onClick={blockTransitionInteraction}
                    onMouseDown={blockTransitionInteraction}
                    onPointerDown={blockTransitionInteraction}
                    onPointerUp={blockTransitionInteraction}
                    onTouchStart={blockTransitionInteraction}
                    onTouchEnd={blockTransitionInteraction}
                    className="absolute inset-0 z-40 pointer-events-auto touch-none select-none cursor-default"
                  />
                )}

                <motion.div
                  className={`flex items-start will-change-transform ${
                    isTransitioning ? 'pointer-events-none select-none' : ''
                  }`}
                  style={{ width: `${effectiveSections.length * 100}%` }}
                  initial={false}
                  animate={{ x: targetX }}
                  transition={
                    prefersReducedMotion
                      ? { duration: 0 }
                      : { type: 'spring', stiffness: 250, damping: 28, mass: 0.9 }
                  }
                  onAnimationComplete={(definition: { x?: string }) => {
                    if (definition?.x && definition.x !== latestTargetXRef.current) {
                      return;
                    }
                    if (transitionTimerRef.current) {
                      clearTimeout(transitionTimerRef.current);
                      transitionTimerRef.current = null;
                    }
                    setIsTransitioning(false);
                  }}
                >
                  {effectiveSections.map((secId, idx) => {
                    const isCurrent = idx === activeIndex;
                    return (
                      <motion.div
                        key={secId}
                        aria-hidden={!isCurrent}
                        inert={!isCurrent || isTransitioning ? true : undefined}
                        style={{ width: `${100 / effectiveSections.length}%` }}
                        animate={
                          prefersReducedMotion
                            ? { opacity: 1 }
                            : {
                                opacity: isCurrent ? 1 : isTransitioning ? 0.9 : 0.45,
                                scale: isCurrent ? 1 : 0.985,
                              }
                        }
                        transition={
                          prefersReducedMotion
                            ? { duration: 0 }
                            : { duration: 0.24, ease: [0.16, 1, 0.3, 1] }
                        }
                        className={`shrink-0 min-w-0 ${
                          !isCurrent ? 'max-h-[80vh] overflow-hidden pointer-events-none select-none' : ''
                        }`}
                      >
                        {secId === 'surveys' && (
                          <DisplayWrapper settings={user?.displaySettings?.['section.surveys']}>
                            <Surveys
                              onOpenSurvey={(url, id) => {
                                const survey = surveys.find((s) => s.id === id);
                                if (survey) {
                                  triggerGlobalPopup('survey', survey);
                                } else {
                                  openSurvey(url, id);
                                }
                              }}
                              surveys={surveys}
                              internalSurveys={internalSurveys}
                              onOpenInternalSurvey={(surveyId) => {
                                const item = internalSurveys.find((s) => s.id === surveyId);
                                if (item) {
                                  triggerGlobalPopup('survey', {
                                    id: item.id,
                                    title: item.title,
                                    reward: item.rewardP,
                                    exp: item.rewardXp,
                                    time: `${item.estimatedMinutes} min`,
                                    rating: 4.9,
                                    isInternal: true,
                                  });
                                } else {
                                  setActiveInternalSurveyId(surveyId);
                                }
                              }}
                              boost={user?.boost}
                              displaySettings={user?.displaySettings}
                              isAuthenticated={true}
                              onRequireAuth={() => openAuth('login')}
                              profileCompletenessPct={user?.profileCompletenessPct ?? 0}
                              onGoToAccount={() => {
                                setMeSubTab('account');
                                navigateToSection('account');
                              }}
                              onboardingRequired={isOnboardingLocked}
                              onboardingSurveyId={user?.onboardingSurveyId ?? null}
                            />
                          </DisplayWrapper>
                        )}

                        {secId === 'arena' && (
                          <DisplayWrapper settings={user?.displaySettings?.['section.arena']}>
                            <Arena
                              onNotify={showNotification}
                              displaySettings={user?.displaySettings}
                              userBalance={user?.balance ?? 0}
                              onBalanceUpdated={(newBal) =>
                                setUser((prev) => (prev ? { ...prev, balance: newBal } : prev))
                              }
                              onUserSync={refreshUserProfile}
                              perks={perks}
                              onClaimPerk={handleClaimIncentive}
                            />
                          </DisplayWrapper>
                        )}

                        {secId === 'social' && (
                          <DisplayWrapper settings={user?.displaySettings?.['section.social']}>
                            <Social user={user} />
                          </DisplayWrapper>
                        )}

                        {secId === 'incentives' && (
                          <DisplayWrapper settings={user?.displaySettings?.['section.incentives']}>
                            <Incentives perks={perks} onClaim={handleClaimIncentive} />
                          </DisplayWrapper>
                        )}

                        {secId === 'account' && (
                          <DisplayWrapper settings={user?.displaySettings?.['section.account']}>
                            <MeSection
                              user={user}
                              isActive={activeSection === 'account'}
                              subTab={meSubTab}
                              onSubTabChange={setMeSubTab}
                              onUserUpdated={(updatedUser) => {
                                setUser(updatedUser);
                                dataService.getSurveys().then(setSurveys).catch(() => {});
                                dataService.getPerks().then(setPerks).catch(() => {});
                              }}
                              onNotify={showNotification}
                            />
                          </DisplayWrapper>
                        )}
                      </motion.div>
                    );
                  })}
                </motion.div>
              </div>
            </main>

            {!isOnboardingLocked && (
              <Chat
                isAuthenticated={true}
                settings={user?.displaySettings?.['feature.chat']}
                onNotify={showNotification}
              />
            )}
          </>
        )}

        <SurveyModal
          isOpen={surveyModal.isOpen}
          url={surveyModal.url}
          onClose={() => {
            void handleSurveyComplete('closed');
            void loadAuthenticatedData();
          }}
          onComplete={handleSurveyComplete}
        />

        <InternalSurveyModal
          isOpen={Boolean(activeInternalSurveyId)}
          surveyId={activeInternalSurveyId}
          onClose={() => setActiveInternalSurveyId(null)}
          onCompleted={async (completedId, result: InternalSurveySubmitResult) => {
            setInternalSurveys((prev) => prev.filter((item) => item.id !== completedId));
            if (result.onboardingCompleted) {
              setUser((prev) =>
                prev
                  ? {
                      ...prev,
                      balance: typeof result.balance === 'number' ? result.balance : prev.balance,
                      xp: result.xp ?? prev.xp,
                      level: result.level ?? prev.level,
                      profileCompletenessPct: result.profileCompletenessPct ?? prev.profileCompletenessPct,
                      onboardingRequired: false,
                      onboardingCompleted: true,
                    }
                  : prev
              );
              await loadAuthenticatedData();
              showPersistentNotification(
                result.message || 'Welcome aboard! Your research profile is complete and full access is unlocked.',
                'success'
              );
              return;
            }
            const hasPayout =
              result.outcome === 'completed' ||
              (result.outcome === 'screened_out' && (result.creditedReward > 0 || result.creditedExp > 0));
            if (hasPayout && typeof result.balance === 'number') {
              const leveledUp = user ? (result.level ?? user.level) > user.level : false;
              setUser((prev) =>
                prev
                  ? {
                      ...prev,
                      balance: result.balance!,
                      xp: result.xp ?? prev.xp,
                      level: result.level ?? prev.level,
                    }
                  : prev
              );
              if (leveledUp) {
                dataService.getUserProfile().then(setUser).catch(() => {});
              }
              if (result.outcome === 'completed') {
                dataService.getPerks().then(setPerks).catch(() => {});
                showNotification(
                  `Survey completed! +P${result.creditedReward} and +${result.creditedExp} XP added.`,
                  'success'
                );
              } else {
                const parts = [
                  result.creditedReward > 0 ? `+P${result.creditedReward}` : '',
                  result.creditedExp > 0 ? `+${result.creditedExp} XP` : '',
                ].filter(Boolean);
                showNotification(
                  `Screened out after qualifying progress — ${parts.join(' and ')} credited!`,
                  'success'
                );
              }
            }
          }}
        />

        <PayoutModal
          isOpen={isPayoutModalOpen && !isPayoutsHidden}
          onClose={() => setIsPayoutModalOpen(false)}
          balance={user?.balance || 0}
          rates={user?.rates}
          featureSettings={payoutsGate}
          onPayoutCreated={(newBalance) =>
            setUser((prev) => (prev ? { ...prev, balance: newBalance } : prev))
          }
          onNotify={showNotification}
        />

        <AuthModal
          isOpen={!IS_USER_ONLY && !IS_LANDING_ONLY && authModal.isOpen}
          initialMode={authModal.mode}
          canClose={true}
          onClose={() => setAuthModal({ ...authModal, isOpen: false })}
          onSuccess={handleAuthSuccess}
        />

        <GlobalPopup
          isOpen={globalPopup.isOpen}
          onClose={() => setGlobalPopup({ ...globalPopup, isOpen: false })}
          type={globalPopup.type}
          data={globalPopup.data}
          onAction={(data) => {
            if (globalPopup.type === 'survey') {
              if (data.isInternal) {
                setGlobalPopup((prev) => ({ ...prev, isOpen: false }));
                setActiveInternalSurveyId(data.id);
              } else if (data.launchUrl) {
                openSurvey(data.launchUrl, data.id);
              } else {
                showNotification('Survey launch URL is unavailable.', 'info');
              }
            } else {
              handleClaimIncentive(data.reward, data.exp, data.id);
            }
          }}
        />

        <PersistentNotification
          isOpen={persistentNotification.isOpen}
          message={persistentNotification.message}
          type={persistentNotification.type}
          onClose={() => setPersistentNotification({ ...persistentNotification, isOpen: false })}
        />

        <AnimatePresence>
          {notification && (
            <motion.div
              initial={{ opacity: 0, y: 50, x: '-50%' }}
              animate={{ opacity: 1, y: 0, x: '-50%' }}
              exit={{ opacity: 0, y: 20, x: '-50%' }}
              className={`fixed bottom-24 left-1/2 z-[3000] px-6 py-3 rounded-2xl border font-bold text-sm uppercase tracking-widest shadow-2xl backdrop-blur-xl ${
                notification.type === 'success'
                  ? 'bg-[#00ff88]/20 border-[#00ff88]/40 text-[#00ff88]'
                  : notification.type === 'error'
                    ? 'bg-red-500/20 border-red-500/40 text-red-300'
                    : 'bg-[#b500ff]/20 border-[#b500ff]/40 text-white'
              }`}
            >
              {notification.message}
            </motion.div>
          )}
        </AnimatePresence>

        <footer className="mt-12 mb-6 text-[0.7rem] text-gray-500 flex items-center gap-2">
          <span>V2.0 Core API</span>
          <span className="text-gray-700">|</span>
          <a href="/" className="hover:text-white transition-colors">
            &copy; 2026 Painsolve
          </a>
          {!HIDE_ADMIN_LINK && (
            <>
              <span className="text-gray-700">|</span>
              <button
                onClick={() => setIsAdminView(true)}
                className="text-gray-600 hover:text-[#00d4ff] transition-colors"
              >
                Staff Portal
              </button>
            </>
          )}
        </footer>
      </div>
    </div>
  );
}
