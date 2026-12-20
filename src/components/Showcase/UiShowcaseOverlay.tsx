import { useRef, useState, type ReactNode } from 'react';
import { LayoutGroup } from 'motion/react';
import { toPng } from 'html-to-image';
import { Check, Download, FileCode, Monitor, Smartphone, X } from 'lucide-react';
import AuthModal from '../AuthModal';
import BottomNav from '../BottomNav';
import GlobalPopup from '../GlobalPopup';
import Header from '../Header';
import IncentiveCard from '../IncentiveCard';
import InternalSurveyModal from '../InternalSurveyModal';
import LandingPage from '../LandingPage';
import PayoutModal from '../PayoutModal';
import Arena from '../Sections/Arena';
import Incentives from '../Sections/Incentives';
import MeSection, { type MeSubTabId } from '../Sections/MeSection';
import Social from '../Sections/Social';
import Surveys from '../Sections/Surveys';
import {
  SHOWCASE_ARENA_HALL_OF_FAME,
  SHOWCASE_ARENA_OVERVIEW,
  SHOWCASE_INTERNAL_SURVEYS,
  SHOWCASE_INTERNAL_SURVEY_DETAIL,
  SHOWCASE_LEADERBOARD,
  SHOWCASE_LEDGER,
  SHOWCASE_MILESTONE_PASS,
  SHOWCASE_PERKS,
  SHOWCASE_PAYOUT_HISTORY,
  SHOWCASE_SURVEYS,
  SHOWCASE_USER,
  SHOWCASE_USER_ANALYTICS,
} from './showcaseData';
import { buildShowcaseHtmlDocument, collectLiveAppCss } from './htmlExporter';

type CategoryFilter = 'all' | 'public' | 'member' | 'me' | 'modals';
type ViewportPreset = 'desktop' | 'mobile';

interface UiShowcaseOverlayProps {
  onClose: () => void;
  onNotify?: (msg: string, type?: 'success' | 'info' | 'error') => void;
}

interface ShowcaseViewSpec {
  id: string;
  title: string;
  category: Exclude<CategoryFilter, 'all'>;
  categoryLabel: string;
  render: () => ReactNode;
  modalHeight?: boolean;
}

const noop = () => {};

function MemberShellPreview({
  section,
  showFeaturedPerk = true,
  children,
}: {
  section: 'surveys' | 'arena' | 'social' | 'incentives' | 'account';
  showFeaturedPerk?: boolean;
  children: ReactNode;
}) {
  const featured = SHOWCASE_PERKS.find((p) => p.isGlobal);
  return (
    <div className="bg-[#020202] text-white relative overflow-hidden transform-gpu">
      <div className="absolute inset-0 pointer-events-none bg-[radial-gradient(circle_at_50%_-20%,#1e0033_0%,#020202_80%)] z-0" />
      <div className="relative z-10 flex flex-col items-center pb-24 md:pt-24 md:pb-10">
        <Header
          balance={SHOWCASE_USER.balance}
          level={SHOWCASE_USER.level}
          username={SHOWCASE_USER.username}
          isAuthenticated={true}
          onBalanceClick={noop}
          onLogoutClick={noop}
        />

        <main className="w-[92%] max-w-[1040px] space-y-6">
          {showFeaturedPerk && featured && (
            <div>
              <h3 className="text-[0.6rem] font-extrabold text-[#eb008b] uppercase tracking-widest mb-2 ml-1">
                Featured Incentive
              </h3>
              <div className="max-w-md">
                <IncentiveCard perk={featured} onClaim={noop} />
              </div>
            </div>
          )}

          {children}
        </main>

        <div className="w-[92%] max-w-[1040px] mt-4">
          <BottomNav
            activeSection={section}
            setActiveSection={noop}
            displaySettings={SHOWCASE_USER.displaySettings}
          />
        </div>
      </div>
    </div>
  );
}

export default function UiShowcaseOverlay({ onClose, onNotify }: UiShowcaseOverlayProps) {
  const [category, setCategory] = useState<CategoryFilter>('all');
  const [viewport, setViewport] = useState<ViewportPreset>('desktop');
  const [mePreviewTab, setMePreviewTab] = useState<MeSubTabId>('profile');
  const [exportingId, setExportingId] = useState<string | null>(null);
  const [exportingAll, setExportingAll] = useState(false);
  const [exportingHtml, setExportingHtml] = useState(false);
  const [downloadedIds, setDownloadedIds] = useState<Record<string, boolean>>({});
  const frameRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const views: ShowcaseViewSpec[] = [
    {
      id: 'landing-page',
      title: 'Public Landing Page',
      category: 'public',
      categoryLabel: 'Public & Auth',
      render: () => (
        <div className="bg-[#020202] text-white relative overflow-hidden transform-gpu">
          <div className="absolute inset-0 pointer-events-none bg-[radial-gradient(circle_at_50%_-20%,#1e0033_0%,#020202_80%)] z-0" />
          <div className="relative z-10 flex flex-col items-center pb-8">
            <Header
              balance={0}
              isAuthenticated={false}
              onAuthClick={noop}
              onRegisterClick={noop}
            />
            <LandingPage onGetStarted={noop} onSignIn={noop} />
          </div>
        </div>
      ),
    },
    {
      id: 'auth-signin',
      title: 'Sign In Modal',
      category: 'public',
      categoryLabel: 'Public & Auth',
      modalHeight: true,
      render: () => (
        <div className="relative h-[620px] bg-[#020202] overflow-hidden transform-gpu">
          <AuthModal
            isOpen={true}
            initialMode="login"
            canClose={true}
            onClose={noop}
            onSuccess={noop}
          />
        </div>
      ),
    },
    {
      id: 'auth-register',
      title: 'Create Account Modal',
      category: 'public',
      categoryLabel: 'Public & Auth',
      modalHeight: true,
      render: () => (
        <div className="relative h-[760px] bg-[#020202] overflow-hidden transform-gpu">
          <AuthModal
            isOpen={true}
            initialMode="register"
            canClose={true}
            onClose={noop}
            onSuccess={noop}
          />
        </div>
      ),
    },
    {
      id: 'member-surveys',
      title: 'Surveys Feed & Active Boost',
      category: 'member',
      categoryLabel: 'Member Views',
      render: () => (
        <MemberShellPreview section="surveys">
          <Surveys
            onOpenSurvey={noop}
            surveys={SHOWCASE_SURVEYS}
            internalSurveys={SHOWCASE_INTERNAL_SURVEYS}
            onOpenInternalSurvey={noop}
            boost={SHOWCASE_USER.boost}
            displaySettings={SHOWCASE_USER.displaySettings}
            isAuthenticated={true}
            onRequireAuth={noop}
            profileCompletenessPct={SHOWCASE_USER.profileCompletenessPct}
            onGoToAccount={noop}
          />
        </MemberShellPreview>
      ),
    },
    {
      id: 'member-internal-surveys',
      title: 'Internal Survey Session & Smart Screener',
      category: 'member',
      categoryLabel: 'Member Views',
      render: () => (
        <MemberShellPreview section="surveys">
          <div className="py-6 space-y-4">
            <div className="p-5 rounded-2xl glass-card-purple border border-[#eb008b]/30 space-y-3">
              <div className="flex items-center justify-between">
                <span className="px-2.5 py-0.5 rounded-md text-[0.65rem] font-extrabold uppercase bg-[#eb008b]/20 text-[#eb008b] border border-[#eb008b]/40">
                  Platform Survey
                </span>
                <span className="text-xs text-[#00ff88] font-bold">+P180 · +90 XP</span>
              </div>
              <h4 className="text-base font-extrabold text-white">Weekly Payout &amp; Arena Feedback</h4>
              <p className="text-xs text-gray-300">
                Share quick feedback on withdrawal speeds and Challenge Arena game modes.
              </p>
              <div className="flex items-center gap-3 pt-2">
                <button
                  type="button"
                  className="px-5 py-2.5 rounded-xl bg-[#eb008b] text-white text-xs font-bold uppercase tracking-widest"
                >
                  Start Survey (3 Min)
                </button>
              </div>
            </div>

            <div className="p-6 rounded-3xl glass-card border border-white/10 space-y-5">
              <div className="flex items-center justify-between text-xs text-gray-400 pb-3 border-b border-white/10">
                <span className="font-bold text-white uppercase tracking-wider">Question 1 of 4</span>
                <span className="text-[#b500ff] font-extrabold uppercase">Smart Screener</span>
              </div>
              <h5 className="text-sm sm:text-base font-bold text-white">
                Have you completed at least one payout or survey in the last 30 days?
              </h5>
              <div className="space-y-2.5">
                {['Yes, active this month', 'No, just browsing'].map((opt, oIdx) => (
                  <div
                    key={opt}
                    className={`p-3.5 rounded-xl border text-xs font-semibold flex items-center justify-between ${
                      oIdx === 0
                        ? 'bg-[#00ff88]/15 border-[#00ff88]/40 text-[#00ff88]'
                        : 'bg-black/40 border-white/10 text-gray-300'
                    }`}
                  >
                    <span>{opt}</span>
                    <span className="w-4 h-4 rounded-full border border-current flex items-center justify-center text-[10px]">
                      {oIdx === 0 ? '✓' : ''}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </MemberShellPreview>
      ),
    },
    {
      id: 'member-arena',
      title: 'Challenge Arena',
      category: 'member',
      categoryLabel: 'Member Views',
      render: () => (
        <MemberShellPreview section="arena" showFeaturedPerk={false}>
          <Arena
            onNotify={noop}
            displaySettings={SHOWCASE_USER.displaySettings}
            userBalance={SHOWCASE_USER.balance}
            perks={SHOWCASE_PERKS}
            onClaimPerk={noop}
            previewData={SHOWCASE_ARENA_OVERVIEW}
          />
        </MemberShellPreview>
      ),
    },
    {
      id: 'member-social-earned',
      title: 'Social Leaderboard (Earned)',
      category: 'member',
      categoryLabel: 'Member Views',
      render: () => (
        <MemberShellPreview section="social" showFeaturedPerk={false}>
          <Social
            user={SHOWCASE_USER}
            previewLeaderboard={SHOWCASE_LEADERBOARD}
            initialTab="earned"
          />
        </MemberShellPreview>
      ),
    },
    {
      id: 'member-social-battles',
      title: 'Social Leaderboard (Battles)',
      category: 'member',
      categoryLabel: 'Member Views',
      render: () => (
        <MemberShellPreview section="social" showFeaturedPerk={false}>
          <Social
            user={SHOWCASE_USER}
            previewLeaderboard={SHOWCASE_LEADERBOARD}
            previewArenaLeaderboard={SHOWCASE_ARENA_HALL_OF_FAME}
            initialTab="battles"
          />
        </MemberShellPreview>
      ),
    },
    {
      id: 'member-incentives',
      title: 'Perks & Incentives',
      category: 'member',
      categoryLabel: 'Member Views',
      render: () => (
        <MemberShellPreview section="incentives" showFeaturedPerk={true}>
          <Incentives perks={SHOWCASE_PERKS} onClaim={noop} />
        </MemberShellPreview>
      ),
    },
    {
      id: 'me-dropdown-open',
      title: 'Me Navigation Dropdown Open',
      category: 'me',
      categoryLabel: 'Me & Milestone Pass',
      render: () => (
        <MemberShellPreview section="account" showFeaturedPerk={false}>
          <div className="min-h-[420px]">
            <MeSection
              user={SHOWCASE_USER}
              isActive={true}
              subTab={mePreviewTab}
              onSubTabChange={setMePreviewTab}
              onUserUpdated={noop}
              onNotify={noop}
              initialMenuOpen={true}
              previewLedger={SHOWCASE_LEDGER}
              previewMilestonePass={SHOWCASE_MILESTONE_PASS}
              previewAnalytics={SHOWCASE_USER_ANALYTICS}
            />
          </div>
        </MemberShellPreview>
      ),
    },
    {
      id: 'me-profile-milestone-pass',
      title: 'Me · Profile & Milestone Pass',
      category: 'me',
      categoryLabel: 'Me & Milestone Pass',
      render: () => (
        <MemberShellPreview section="account" showFeaturedPerk={false}>
          <MeSection
            user={SHOWCASE_USER}
            isActive={true}
            subTab="profile"
            onSubTabChange={noop}
            onUserUpdated={noop}
            onNotify={noop}
            previewMilestonePass={SHOWCASE_MILESTONE_PASS}
          />
        </MemberShellPreview>
      ),
    },
    {
      id: 'me-account-demographics',
      title: 'Me · Account, Demographics & Ledger',
      category: 'me',
      categoryLabel: 'Me & Milestone Pass',
      render: () => (
        <MemberShellPreview section="account" showFeaturedPerk={false}>
          <MeSection
            user={SHOWCASE_USER}
            isActive={true}
            subTab="account"
            onSubTabChange={noop}
            onUserUpdated={noop}
            onNotify={noop}
            previewLedger={SHOWCASE_LEDGER}
          />
        </MemberShellPreview>
      ),
    },
    {
      id: 'me-analytics',
      title: 'Me · Survey & Earnings Analytics',
      category: 'me',
      categoryLabel: 'Me & Milestone Pass',
      render: () => (
        <MemberShellPreview section="account" showFeaturedPerk={false}>
          <MeSection
            user={SHOWCASE_USER}
            isActive={true}
            subTab="analytics"
            onSubTabChange={noop}
            onUserUpdated={noop}
            onNotify={noop}
            previewAnalytics={SHOWCASE_USER_ANALYTICS}
          />
        </MemberShellPreview>
      ),
    },
    {
      id: 'modal-payout-methods',
      title: 'Payouts & Withdrawal Modal',
      category: 'modals',
      categoryLabel: 'Modals & Popups',
      modalHeight: true,
      render: () => (
        <div className="relative h-[680px] bg-[#020202] overflow-hidden transform-gpu">
          <PayoutModal
            isOpen={true}
            onClose={noop}
            balance={SHOWCASE_USER.balance}
            rates={SHOWCASE_USER.rates}
            onPayoutCreated={noop}
            onNotify={noop}
            previewHistory={SHOWCASE_PAYOUT_HISTORY}
          />
        </div>
      ),
    },
    {
      id: 'modal-survey-launch',
      title: 'Survey Launch Confirmation Modal',
      category: 'modals',
      categoryLabel: 'Modals & Popups',
      modalHeight: true,
      render: () => (
        <div className="relative h-[680px] bg-[#020202] overflow-hidden transform-gpu">
          <GlobalPopup
            isOpen={true}
            onClose={noop}
            type="survey"
            data={SHOWCASE_SURVEYS[0]}
            onAction={noop}
          />
        </div>
      ),
    },
    {
      id: 'modal-internal-survey',
      title: 'Direct Internal Survey Runner Modal',
      category: 'modals',
      categoryLabel: 'Modals & Popups',
      modalHeight: true,
      render: () => (
        <div className="relative h-[680px] bg-[#020202] overflow-hidden transform-gpu">
          <InternalSurveyModal
            isOpen={true}
            surveyId={SHOWCASE_INTERNAL_SURVEY_DETAIL.id}
            previewDetail={SHOWCASE_INTERNAL_SURVEY_DETAIL}
            onClose={noop}
            onCompleted={noop}
          />
        </div>
      ),
    },
  ];

  const filteredViews =
    category === 'all' ? views : views.filter((view) => view.category === category);

  const exportSinglePng = async (viewId: string) => {
    const node = frameRefs.current[viewId];
    if (!node) return;
    setExportingId(viewId);
    try {
      const dataUrl = await toPng(node, {
        cacheBust: true,
        pixelRatio: 2,
        backgroundColor: '#020202',
      });
      const link = document.createElement('a');
      link.download = `socialsurveys-${viewport}-${viewId}.png`;
      link.href = dataUrl;
      link.click();
      setDownloadedIds((prev) => ({ ...prev, [viewId]: true }));
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : `Failed to export ${viewId}.`, 'error');
    } finally {
      setExportingId(null);
    }
  };

  const exportAllPngs = async () => {
    if (exportingAll) return;
    setExportingAll(true);
    try {
      for (const view of filteredViews) {
        await exportSinglePng(view.id);
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      onNotify?.(`Exported ${filteredViews.length} PNG screenshots.`, 'success');
    } finally {
      setExportingAll(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[4500] bg-[#020202] text-white overflow-y-auto print:static print:overflow-visible print:bg-[#020202]">
      {/* Sticky Showcase Control Bar (hidden when printing to PDF) */}
      <div className="sticky top-0 z-40 bg-[#0b0b12]/95 backdrop-blur-xl border-b border-white/10 print:hidden">
        <div className="w-[94%] max-w-[1280px] mx-auto py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-xs text-[#00d4ff] font-semibold">
              <span>UI Screen Capture</span>
              <span aria-hidden="true">&middot;</span>
              <span className="text-amber-300">Temporary Preview Tool</span>
            </div>
            <h2 className="text-base sm:text-lg font-extrabold tracking-tight text-white">
              App Views &amp; Menus Gallery ({filteredViews.length})
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Viewport Width Toggle */}
            <div className="flex items-center gap-1 p-1 bg-black/50 border border-white/10 rounded-xl">
              <button
                type="button"
                onClick={() => setViewport('desktop')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                  viewport === 'desktop'
                    ? 'bg-[#00d4ff] text-black'
                    : 'text-gray-300 hover:text-white'
                }`}
              >
                <Monitor size={13} /> Desktop
              </button>
              <button
                type="button"
                onClick={() => setViewport('mobile')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                  viewport === 'mobile'
                    ? 'bg-[#00d4ff] text-black'
                    : 'text-gray-300 hover:text-white'
                }`}
              >
                <Smartphone size={13} /> Mobile
              </button>
            </div>

            <button
              type="button"
              disabled={exportingAll}
              onClick={exportAllPngs}
              className="px-3.5 py-2 rounded-xl bg-[#eb008b] hover:bg-[#b500ff] text-white text-xs font-bold flex items-center gap-1.5 transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Download size={14} />
              {exportingAll ? 'Exporting...' : 'Download All PNGs'}
            </button>

            <button
              type="button"
              disabled={exportingHtml}
              onClick={async () => {
                if (exportingHtml) return;
                setExportingHtml(true);
                try {
                  const compiledCss = await collectLiveAppCss();
                  const exportViews = filteredViews.map((view) => {
                    const node = frameRefs.current[view.id];
                    return {
                      id: view.id,
                      title: view.title,
                      categoryLabel: view.categoryLabel,
                      outerHtml: node
                        ? node.outerHTML
                        : '<div class="p-6 text-sm text-gray-400">Preview content loading...</div>',
                    };
                  });
                  const htmlContent = buildShowcaseHtmlDocument({
                    views: exportViews,
                    compiledCss,
                    viewport,
                  });
                  const blob = new Blob([htmlContent], { type: 'text/html;charset=utf-8' });
                  const url = URL.createObjectURL(blob);
                  const link = document.createElement('a');
                  link.href = url;
                  link.download = `socialsurveys-ui-gallery-${viewport}-${Date.now()}.html`;
                  link.click();
                  setTimeout(() => URL.revokeObjectURL(url), 1000);
                  onNotify?.('Exported 1-to-1 HTML/CSS document bundle with all views.', 'success');
                } catch (err) {
                  onNotify?.(
                    err instanceof Error ? err.message : 'Failed to export HTML bundle.',
                    'error'
                  );
                } finally {
                  setExportingHtml(false);
                }
              }}
              className="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-white text-xs font-bold flex items-center gap-1.5 transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <FileCode size={14} /> {exportingHtml ? 'Exporting HTML...' : 'Download HTML Bundle'}
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close UI Showcase"
              className="p-2 rounded-xl bg-white/5 hover:bg-white/15 border border-white/10 text-gray-300 hover:text-white transition-colors shrink-0"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Category Filter Tabs */}
        <div className="w-[94%] max-w-[1280px] mx-auto pb-3 flex flex-wrap gap-1.5">
          {(
            [
              { id: 'all', label: 'All Views' },
              { id: 'public', label: 'Public & Auth' },
              { id: 'member', label: 'Member Views' },
              { id: 'me', label: 'Me & Milestone Pass' },
              { id: 'modals', label: 'Modals & Popups' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setCategory(item.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                category === item.id
                  ? 'bg-white text-black'
                  : 'bg-white/5 text-gray-300 hover:bg-white/10 hover:text-white'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {/* Rendered Screen Gallery */}
      <div className="w-[94%] max-w-[1280px] mx-auto py-8 space-y-10 print:w-full print:max-w-none print:py-0 print:space-y-0">
        {filteredViews.map((view, idx) => {
          const isExporting = exportingId === view.id;
          const isDownloaded = Boolean(downloadedIds[view.id]);
          return (
            <section
              key={view.id}
              className="bg-[#0a0a10] border border-white/10 rounded-2xl overflow-hidden print:border-0 print:rounded-none print:break-after-page print:bg-[#020202]"
            >
              {/* View Header Strip */}
              <div className="px-5 py-3.5 border-b border-white/10 flex flex-wrap items-center justify-between gap-3 bg-[#0f0f18] print:bg-[#020202] print:border-white/10">
                <div className="flex items-center gap-3 min-w-0">
                  <span className="text-xs font-mono tabular-nums text-gray-400">
                    {String(idx + 1).padStart(2, '0')}
                  </span>
                  <h3 className="text-sm font-bold text-white truncate">{view.title}</h3>
                  <span className="text-xs text-gray-400 hidden sm:inline">&middot; {view.categoryLabel}</span>
                </div>

                <button
                  type="button"
                  disabled={isExporting || exportingAll}
                  onClick={() => exportSinglePng(view.id)}
                  className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-[#eb008b] text-white text-xs font-semibold flex items-center gap-1.5 transition-colors disabled:opacity-50 print:hidden whitespace-nowrap shrink-0"
                >
                  {isDownloaded ? <Check size={13} className="text-[#00ff88]" /> : <Download size={13} />}
                  {isExporting ? 'Capturing...' : 'Download PNG'}
                </button>
              </div>

              {/* Capture Target Frame */}
              <div className="p-4 sm:p-6 bg-[#040408] overflow-x-auto print:p-2 print:bg-[#020202]">
                <div
                  ref={(el) => {
                    frameRefs.current[view.id] = el;
                  }}
                  className={`mx-auto rounded-2xl border border-white/10 overflow-hidden bg-[#020202] shadow-2xl ${
                    viewport === 'mobile' ? 'w-[390px]' : 'w-[1040px]'
                  }`}
                >
                  <LayoutGroup id={`showcase-${view.id}`}>
                    {view.render()}
                  </LayoutGroup>
                </div>
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
