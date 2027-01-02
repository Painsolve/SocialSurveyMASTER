/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState, useEffect, useRef, lazy, Suspense } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence, useReducedMotion } from 'motion/react';
import { ApiError, dataService, UserProfile } from './services/dataService';
import { RESPONSES } from './constants';
import { APP_VERSION } from './version';
import { Perk, type InternalSurveySubmitResult, type InternalSurveySummary, type PlatformMaintenanceStatus } from './types';
import Header from './components/Header';
import BottomNav from './components/BottomNav';
import Surveys from './components/Sections/Surveys';
import Arena from './components/Sections/Arena';
import Social from './components/Sections/Social';
import Incentives from './components/Sections/Incentives';
import MeSection, { MeSubTabId } from './components/Sections/MeSection';
import Chat from './components/Chat';
import AlphaFeedbackWidget from './components/AlphaFeedbackWidget';
import SurveyModal from './components/SurveyModal';
import InternalSurveyModal from './components/InternalSurveyModal';
import PayoutModal from './components/PayoutModal';
import IncentiveCard from './components/IncentiveCard';
import GlobalPopup from './components/GlobalPopup';
import PersistentNotification from './components/PersistentNotification';
import DisplayWrapper from './components/DisplayWrapper';
import AuthModal from './components/AuthModal';
import LandingPage from './components/LandingPage';
import MaintenanceScreen from './components/MaintenanceScreen';
import PublicProfileModal from './components/PublicProfileModal';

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
const LANDING_SITE_URL = (() => {
  if (!IS_USER_ONLY) return '/';
  if (typeof window !== 'undefined') {
    const host = window.location.hostname.toLowerCase();
    const baseDomain = 'socialsurvey.co.uk';
    if (host === `app-test.${baseDomain}` || host.startsWith('app-test.')) {
      return `https://test.${baseDomain}`;
    }
    if (host === `app.${baseDomain}` || host.startsWith('app.')) {
      return `https://${baseDomain}`;
    }
  }
  return IS_TEST_DEPLOYMENT ? 'https://test.socialsurvey.co.uk' : 'https://socialsurvey.co.uk';
})();

export default function App() {
  const prefersReducedMotion = useReducedMotion();
  const [activeSection, setActiveSection] = useState<Section>('surveys');
  const [meSubTab, setMeSubTab] = useState<MeSubTabId>('profile');
  const [navDirection, setNavDirection] = useState<1 | -1>(1);
  const [hasMountedSurveys, setHasMountedSurveys] = useState(true);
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
  const [viewingProfileUsername, setViewingProfileUsername] = useState<string | null>(null);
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
  const [internalSurveys, setInternalSurveys] = useState<InternalSurveySummary[]>([]);
  const [perks, setPerks] = useState<Perk[]>([]);
  const [maintenanceStatus, setMaintenanceStatus] = useState<PlatformMaintenanceStatus | null>(null);
  const [checkingMaintenance, setCheckingMaintenance] = useState(false);
  const [maintTickNow, setMaintTickNow] = useState(() => Date.now());
  const prevMaintBlockingRef = useRef(false);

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
      setInternalSurveys([]);
      setPerks([]);
      setSurveyModal({ isOpen: false, url: '', activeSurveyId: null });
      setActiveInternalSurveyId(null);
      setIsPayoutModalOpen(false);
      setViewingProfileUsername(null);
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
        const [internalSurveyData, perkData] = await Promise.all([
          dataService.getInternalSurveys().catch(() => [] as InternalSurveySummary[]),
          dataService.getPerks().catch(() => [] as Perk[]),
        ]);
        if (cancelled) return;
        setInternalSurveys(internalSurveyData);
        setPerks(perkData);
      } catch (err) {
        if (cancelled) return;
        if (err instanceof ApiError && err.code === 'PLATFORM_MAINTENANCE') {
          return;
        }
        if (
          err instanceof ApiError &&
          (err.status === 401 || err.status === 403 || err.code === 'ACCOUNT_INACTIVE' || err.code === 'SESSION_REVOKED')
        ) {
          dataService.setUserToken(null);
          setUser(null);
          consumeAuthQueryParam();
        }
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
      const [userData, internalSurveyData, perkData] = await Promise.all([
        dataService.getUserProfile(),
        dataService.getInternalSurveys().catch(() => []),
        dataService.getPerks(),
      ]);
      setUser(userData);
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

  const refreshMaintenanceStatus = async (manual = false) => {
    if (IS_ADMIN_ONLY || isAdminView || IS_LANDING_ONLY) return;
    if (manual) setCheckingMaintenance(true);
    try {
      const next = await dataService.getPlatformStatus();
      setMaintenanceStatus(next);
      setMaintTickNow(Date.now());
    } catch {
      // Ignore transient status poll errors
    } finally {
      if (manual) setCheckingMaintenance(false);
    }
  };

  useEffect(() => {
    if (IS_ADMIN_ONLY || isAdminView || IS_LANDING_ONLY) return;
    dataService.setOnPlatformMaintenance((incoming) => {
      setMaintenanceStatus((prev) => ({
        phase: incoming.phase || 'active',
        message: incoming.message ?? prev?.message ?? null,
        graceEndsAt: incoming.graceEndsAt ?? prev?.graceEndsAt ?? null,
        activeAt: incoming.activeAt ?? prev?.activeAt ?? null,
        serverNow: incoming.serverNow || new Date().toISOString(),
        bypassed: false,
      }));
      setMaintTickNow(Date.now());
    });
    return () => dataService.setOnPlatformMaintenance(null);
  }, [isAdminView]);

  useEffect(() => {
    if (IS_ADMIN_ONLY || isAdminView || IS_LANDING_ONLY) return;
    void refreshMaintenanceStatus();
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void refreshMaintenanceStatus();
    }, 30_000);
    const onFocus = () => void refreshMaintenanceStatus();
    window.addEventListener('focus', onFocus);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [isAdminView, user?.id]);

  useEffect(() => {
    if (maintenanceStatus?.phase !== 'grace_period') return;
    const timer = setInterval(() => setMaintTickNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [maintenanceStatus?.phase]);

  const effectiveMaintenancePhase = (() => {
    if (!maintenanceStatus || maintenanceStatus.phase === 'normal') return 'normal' as const;
    if (maintenanceStatus.phase === 'grace_period' && maintenanceStatus.graceEndsAt) {
      if (maintTickNow >= Date.parse(maintenanceStatus.graceEndsAt)) {
        return 'active' as const;
      }
      return 'grace_period' as const;
    }
    return maintenanceStatus.phase;
  })();

  const effectiveMaintenance: PlatformMaintenanceStatus | null = maintenanceStatus
    ? { ...maintenanceStatus, phase: effectiveMaintenancePhase }
    : null;

  const isMaintBlockingUser =
    effectiveMaintenancePhase === 'active' &&
    !maintenanceStatus?.bypassed &&
    (Boolean(user) || dataService.hasUserSession());

  const graceRemainingLabel = (() => {
    if (effectiveMaintenancePhase !== 'grace_period' || !maintenanceStatus?.graceEndsAt) return '';
    const sec = Math.max(0, Math.ceil((Date.parse(maintenanceStatus.graceEndsAt) - maintTickNow) / 1000));
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m}:${String(s).padStart(2, '0')}`;
  })();

  // Auto-restore authenticated data cleanly when maintenance turns off
  useEffect(() => {
    const wasBlocking = prevMaintBlockingRef.current;
    prevMaintBlockingRef.current = isMaintBlockingUser;
    if (wasBlocking && !isMaintBlockingUser && dataService.hasUserSession()) {
      void loadAuthenticatedData();
    }
  }, [isMaintBlockingUser]);

  // Sync authenticated user ID into CPX Research config dynamically
  useEffect(() => {
    const win = window as any;
    if (!win.config?.general_config) return;
    if (user) {
      win.config.general_config.ext_user_id = user.id;
      if (user.cpxAppId) {
        win.config.general_config.app_id = user.cpxAppId;
      }
    } else {
      win.config.general_config.ext_user_id = '';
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
    await Promise.all([loadAuthenticatedData(), refreshMaintenanceStatus()]);
    showNotification(`Welcome, ${loggedInUser.username}!`, 'success');
  };

  const handleLogout = async () => {
    await dataService.logout();
    setUser(null);
    setInternalSurveys([]);
    setPerks([]);
    setActiveInternalSurveyId(null);
    setViewingProfileUsername(null);
    setActiveSection('surveys');
    setHasMountedSurveys(true);
    showNotification('Signed out of SocialSurveys.', 'info');
  };

  const isOnboardingLocked = Boolean(user?.onboardingRequired && !user?.onboardingCompleted);
  const payoutsGate = user?.displaySettings?.['feature.payouts'];
  const publicProfilesGate = user?.displaySettings?.['feature.public_profiles'];
  const isPublicProfilesClickable = !publicProfilesGate || publicProfilesGate.type === 'display';
  const isPayoutsHidden = isOnboardingLocked || payoutsGate?.type === 'hidden';
  const isPayoutsDisabled = !isPayoutsHidden && payoutsGate?.type === 'disabled';
  const visibleSections = isOnboardingLocked
    ? (['surveys'] as Section[])
    : SECTION_ORDER.filter((sec) => user?.displaySettings?.[`section.${sec}`]?.type !== 'hidden');
  const effectiveSections = visibleSections.length > 0 ? visibleSections : (['surveys'] as Section[]);
  const hasPendingLevelRewards = Boolean(
    user &&
      !isOnboardingLocked &&
      user.displaySettings?.['feature.me_profile']?.type !== 'hidden' &&
      user.displaySettings?.['feature.me_profile']?.type !== 'disabled' &&
      (user.claimableLevelRewardsCount ?? 0) > 0
  );
  const hasClaimablePerks = Boolean(
    user &&
      !isOnboardingLocked &&
      perks.some((p) => !p.isGlobal && p.isClaimable && p.meetsEligibility !== false)
  );
  useEffect(() => {
    if (!user) return;
    const isHidden = !effectiveSections.includes(activeSection);
    const isDisabled = user.displaySettings?.[`section.${activeSection}`]?.type === 'disabled';
    if (isHidden || isDisabled) {
      const firstEnabled =
        effectiveSections.find(
          (sec) => user.displaySettings?.[`section.${sec}`]?.type !== 'disabled'
        ) ?? (isHidden ? effectiveSections[0] : undefined);
      if (firstEnabled && firstEnabled !== activeSection) {
        setActiveSection(firstEnabled);
      }
    }
  }, [user, activeSection, effectiveSections.join('|')]);

  useEffect(() => {
    if (activeSection === 'surveys' && !hasMountedSurveys) {
      setHasMountedSurveys(true);
    }
  }, [activeSection, hasMountedSurveys]);

  const navigateToSection = (nextSection: Section) => {
    if (isOnboardingLocked && nextSection !== 'surveys') return;
    const settings = user?.displaySettings?.[`section.${nextSection}`];
    if (settings?.type === 'hidden' || settings?.type === 'disabled') return;
    if (nextSection === activeSection) return;

    const currentIndex = Math.max(0, effectiveSections.indexOf(activeSection));
    const nextIndex = effectiveSections.indexOf(nextSection);
    setNavDirection(nextIndex >= currentIndex ? 1 : -1);
    setActiveSection(nextSection);

    if (typeof window !== 'undefined' && window.scrollY > 80) {
      window.scrollTo({ top: 0, behavior: prefersReducedMotion ? 'auto' : 'smooth' });
    }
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

      const baseMessage = data?.value
        ? `Answer "${data.value}" recorded! ${RESPONSES.INCENTIVE_CLAIMED(res.creditedReward, res.creditedExp)}`
        : RESPONSES.INCENTIVE_CLAIMED(res.creditedReward, res.creditedExp);
      const chestNote =
        (res.grantedDropsCount ?? 0) > 0
          ? ` + ${res.grantedDropsCount} Mystery Chest${(res.grantedDropsCount ?? 0) > 1 ? 's' : ''} (open in Account → Mystery Drops)!`
          : '';

      showNotification(`${baseMessage}${chestNote}`, 'success');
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
      showNotification(err instanceof Error ? err.message : 'Could not claim perk.', 'error');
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
    setSurveyModal({ ...surveyModal, isOpen: false, activeSurveyId: null });

    if (status === 'success') {
      await loadAuthenticatedData();
      showPersistentNotification(
        'Survey session completed! Your account syncs automatically upon provider verification.',
        'success'
      );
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
                setInternalSurveys([]);
                setPerks([]);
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
        {typeof document !== 'undefined' &&
          createPortal(
            <AnimatePresence>
              {notification && (
                <motion.div
                  initial={{ opacity: 0, y: 50, x: '-50%' }}
                  animate={{ opacity: 1, y: 0, x: '-50%' }}
                  exit={{ opacity: 0, y: 20, x: '-50%' }}
                  className={`fixed bottom-8 left-1/2 z-[9999] max-w-[92vw] text-center pointer-events-none px-6 py-3 rounded-2xl border font-bold text-sm uppercase tracking-widest shadow-2xl backdrop-blur-xl ${
                    notification.type === 'success'
                      ? 'bg-[#071f14]/92 border-[#00ff88]/50 text-[#00ff88]'
                      : notification.type === 'error'
                        ? 'bg-[#260910]/92 border-red-500/50 text-red-300'
                        : 'bg-[#1a072b]/92 border-[#b500ff]/50 text-white'
                  }`}
                >
                  {notification.message}
                </motion.div>
              )}
            </AnimatePresence>,
            document.body
          )}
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
          maintenanceActive={effectiveMaintenancePhase !== 'normal'}
          centerNav={
            !IS_LANDING_ONLY && !isRestoringSession && user && !isOnboardingLocked && !isMaintBlockingUser ? (
              <BottomNav
                activeSection={activeSection}
                setActiveSection={navigateToSection}
                displaySettings={user?.displaySettings}
                badges={{
                  account: hasPendingLevelRewards,
                  incentives: hasClaimablePerks,
                }}
              />
            ) : undefined
          }
          onBalanceClick={isPayoutsHidden ? undefined : () => setIsPayoutModalOpen(true)}
          onAuthClick={() => openAuth('login')}
          onRegisterClick={() => openAuth('register')}
          onLogoutClick={handleLogout}
          onLogoClick={
            user && !isMaintBlockingUser
              ? () => {
                  const mainSection = effectiveSections.includes('surveys')
                    ? 'surveys'
                    : (effectiveSections[0] ?? 'surveys');
                  navigateToSection(mainSection);
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }
              : undefined
          }
        />

        {IS_LANDING_ONLY ? (
          <LandingPage
            onGetStarted={() => openAuth('register')}
            onSignIn={() => openAuth('login')}
            maintenance={effectiveMaintenance}
            graceRemainingLabel={graceRemainingLabel}
          />
        ) : isMaintBlockingUser ? (
          <MaintenanceScreen
            message={effectiveMaintenance?.message}
            checking={checkingMaintenance}
            onCheckStatus={() => void refreshMaintenanceStatus(true)}
            onSignOut={handleLogout}
          />
        ) : isRestoringSession ? (
          <div className="w-full px-2.5 sm:px-0 sm:w-[92%] max-w-[1100px] min-h-[55vh] flex flex-col items-center justify-center gap-3 text-center">
            <div className="w-8 h-8 rounded-full border-2 border-[#eb008b] border-t-transparent animate-spin" />
            <p className="text-[0.65rem] font-extrabold uppercase tracking-widest text-gray-400">
              Restoring Session...
            </p>
          </div>
        ) : !user && effectiveMaintenancePhase === 'active' && dataService.hasUserSession() ? (
          <MaintenanceScreen
            message={effectiveMaintenance?.message}
            checking={checkingMaintenance}
            onCheckStatus={() => void refreshMaintenanceStatus(true)}
            onSignOut={handleLogout}
          />
        ) : !user ? (
          IS_USER_ONLY ? (
            <AuthModal
              isOpen={true}
              inline={true}
              initialMode={authModal.mode}
              canClose={false}
              maintenance={effectiveMaintenance}
              onClose={() => {}}
              onSuccess={handleAuthSuccess}
            />
          ) : (
            <LandingPage
              onGetStarted={() => openAuth('register')}
              onSignIn={() => openAuth('login')}
              maintenance={effectiveMaintenance}
              graceRemainingLabel={graceRemainingLabel}
            />
          )
        ) : (
          <>
            {effectiveMaintenancePhase === 'grace_period' && !maintenanceStatus?.bypassed && (
              <div className="w-full px-2.5 sm:px-0 sm:w-[92%] max-w-[1100px] mb-4">
                <div className="rounded-2xl bg-amber-500/15 border border-amber-500/45 px-4 py-3 text-amber-200 flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <span className="text-xs font-extrabold uppercase tracking-wider block">
                      Maintenance starting in {graceRemainingLabel || 'soon'} — finish up now
                    </span>
                    <span className="text-xs opacity-90">
                      {effectiveMaintenance?.message?.trim() ||
                        'New Arena entries and payouts are paused. Active submissions can finish before maintenance starts.'}
                    </span>
                  </div>
                </div>
              </div>
            )}
            {effectiveMaintenancePhase !== 'normal' && maintenanceStatus?.bypassed && (
              <div className="w-full px-2.5 sm:px-0 sm:w-[92%] max-w-[1100px] mb-4">
                <div className="rounded-2xl bg-[#00d4ff]/10 border border-[#00d4ff]/35 px-4 py-2.5 text-[#a9ecff] text-xs font-bold flex flex-wrap items-center justify-between gap-2">
                  <span>
                    {effectiveMaintenancePhase === 'active'
                      ? 'Maintenance is active — bypass enabled for your account.'
                      : `Maintenance grace active (${graceRemainingLabel}) — bypass enabled for your account.`}
                  </span>
                </div>
              </div>
            )}
            <main className="w-full px-2.5 sm:px-0 sm:w-[92%] max-w-[1100px] min-h-[500px]">
              {/* Cross-page Featured Incentive remains anchored outside the horizontal page track */}
              {!isOnboardingLocked && perks.find((p) => p.isGlobal && p.meetsEligibility !== false) && (
                <div className="mb-4 sm:mb-6">
                  <h3 className="text-[0.6rem] font-extrabold text-[#eb008b] uppercase tracking-widest mb-2 ml-1">
                    Featured Perk
                  </h3>
                  <div className="max-w-md">
                    <IncentiveCard perk={perks.find((p) => p.isGlobal && p.meetsEligibility !== false)!} onClaim={handleClaimIncentive} />
                  </div>
                </div>
              )}

              {/* Render only active tab (Surveys stays hidden via CSS when visited to preserve CPX Research DOM) */}
              <div className="relative overflow-x-clip">
                {effectiveSections.includes('surveys') && (activeSection === 'surveys' || hasMountedSurveys) && (
                  <motion.div
                    key="surveys-panel"
                    aria-hidden={activeSection !== 'surveys'}
                    initial={false}
                    animate={
                      activeSection === 'surveys'
                        ? { opacity: 1, x: 0 }
                        : { opacity: 0, x: 0 }
                    }
                    transition={
                      prefersReducedMotion
                        ? { duration: 0 }
                        : { duration: 0.2, ease: [0.16, 1, 0.3, 1] }
                    }
                    className={activeSection === 'surveys' ? 'block' : 'hidden'}
                  >
                    <DisplayWrapper settings={user?.displaySettings?.['section.surveys']}>
                      <Surveys
                        onOpenSurvey={(url, id) => openSurvey(url, id)}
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
                              isOnboarding: Boolean(item.isOnboarding),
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
                        userBalanceP={user?.balance ?? 0}
                        onUserUpdated={(updated) => setUser(updated)}
                        onOpenProfile={setViewingProfileUsername}
                        publicProfilesEnabled={isPublicProfilesClickable}
                      />
                    </DisplayWrapper>
                  </motion.div>
                )}

                {activeSection !== 'surveys' && (
                  <motion.div
                    key={activeSection}
                    initial={prefersReducedMotion ? false : { opacity: 0, x: navDirection * 24 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={
                      prefersReducedMotion
                        ? { duration: 0 }
                        : { duration: 0.22, ease: [0.16, 1, 0.3, 1] }
                    }
                  >
                    {activeSection === 'arena' && effectiveSections.includes('arena') && (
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
                          onOpenProfile={setViewingProfileUsername}
                          publicProfilesEnabled={isPublicProfilesClickable}
                        />
                      </DisplayWrapper>
                    )}

                    {activeSection === 'social' && effectiveSections.includes('social') && (
                      <DisplayWrapper settings={user?.displaySettings?.['section.social']}>
                        <Social
                          user={user}
                          onOpenProfile={setViewingProfileUsername}
                          publicProfilesEnabled={isPublicProfilesClickable}
                        />
                      </DisplayWrapper>
                    )}

                    {activeSection === 'incentives' && effectiveSections.includes('incentives') && (
                      <DisplayWrapper settings={user?.displaySettings?.['section.incentives']}>
                        <Incentives perks={perks} onClaim={handleClaimIncentive} />
                      </DisplayWrapper>
                    )}

                    {activeSection === 'account' && effectiveSections.includes('account') && (
                      <DisplayWrapper settings={user?.displaySettings?.['section.account']}>
                        <MeSection
                          user={user}
                          isActive={activeSection === 'account'}
                          subTab={meSubTab}
                          onSubTabChange={setMeSubTab}
                          onUserUpdated={(updatedUser) => {
                            setUser(updatedUser);
                            dataService.getPerks().then(setPerks).catch(() => {});
                          }}
                          onNotify={showNotification}
                        />
                      </DisplayWrapper>
                    )}
                  </motion.div>
                )}
              </div>
            </main>

            {!isOnboardingLocked && (
              <Chat
                isAuthenticated={true}
                settings={user?.displaySettings?.['feature.chat']}
                paused={isMaintBlockingUser}
                onNotify={showNotification}
                onOpenProfile={setViewingProfileUsername}
                publicProfilesEnabled={isPublicProfilesClickable}
              />
            )}

            <AlphaFeedbackWidget
              userId={user.id}
              paused={isMaintBlockingUser}
              onNotify={showNotification}
              availableSections={effectiveSections}
              onNavigateSection={(section) => navigateToSection(section)}
            />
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
          maintenance={effectiveMaintenance}
          onClose={() => setAuthModal({ ...authModal, isOpen: false })}
          onSuccess={handleAuthSuccess}
        />

        <PublicProfileModal
          username={viewingProfileUsername}
          onClose={() => setViewingProfileUsername(null)}
          friendsEnabled={
            !isOnboardingLocked &&
            (!user?.displaySettings?.['feature.friends'] ||
              user.displaySettings['feature.friends'].type === 'display')
          }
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

        {typeof document !== 'undefined' &&
          createPortal(
            <AnimatePresence>
              {notification && (
                <motion.div
                  initial={{ opacity: 0, y: 50, x: '-50%' }}
                  animate={{ opacity: 1, y: 0, x: '-50%' }}
                  exit={{ opacity: 0, y: 20, x: '-50%' }}
                  className={`fixed bottom-24 md:bottom-8 left-1/2 z-[9999] max-w-[92vw] text-center pointer-events-none px-6 py-3 rounded-2xl border font-bold text-sm uppercase tracking-widest shadow-2xl backdrop-blur-xl ${
                    notification.type === 'success'
                      ? 'bg-[#071f14]/92 border-[#00ff88]/50 text-[#00ff88]'
                      : notification.type === 'error'
                        ? 'bg-[#260910]/92 border-red-500/50 text-red-300'
                        : 'bg-[#1a072b]/92 border-[#b500ff]/50 text-white'
                  }`}
                >
                  {notification.message}
                </motion.div>
              )}
            </AnimatePresence>,
            document.body
          )}

        <footer className="mt-12 mb-6 text-[0.7rem] text-gray-500 flex items-center gap-2">
          <span className="">{APP_VERSION}</span>
          <span className="text-gray-700">|</span>
          <a href={LANDING_SITE_URL} className="hover:text-white transition-colors">
            &copy; 2026 SocialSurveys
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
