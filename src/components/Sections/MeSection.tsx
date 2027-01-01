import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Award, BarChart3, Check, ChevronDown, Lock, Settings2 } from 'lucide-react';
import type { LedgerEntry, MilestonePassResponse, UserAnalyticsSnapshot, UserProfile } from '../../types';
import DisplayWrapper from '../DisplayWrapper';
import Account from './Account';
import ProfileView from './ProfileView';
import UserAnalytics from './UserAnalytics';

export type MeSubTabId = 'account' | 'profile' | 'analytics';

interface MeSectionProps {
  user: UserProfile | null;
  isActive: boolean;
  subTab: MeSubTabId;
  onSubTabChange: (next: MeSubTabId) => void;
  onUserUpdated: (user: UserProfile) => void;
  onNotify: (message: string, type?: 'success' | 'info' | 'error') => void;
  initialMenuOpen?: boolean;
  previewLedger?: LedgerEntry[];
  previewMilestonePass?: MilestonePassResponse;
  previewAnalytics?: UserAnalyticsSnapshot;
}

const ME_TABS: Array<{
  id: MeSubTabId;
  featureKey: string;
  label: string;
  description: string;
  icon: typeof Award;
}> = [
  {
    id: 'account',
    featureKey: 'feature.me_account',
    label: 'Account',
    description: 'Details, research demographics, referrals & ledger',
    icon: Settings2,
  },
  {
    id: 'profile',
    featureKey: 'feature.me_profile',
    label: 'Profile',
    description: 'Level, XP progress, Milestone Pass & social standing',
    icon: Award,
  },
  {
    id: 'analytics',
    featureKey: 'feature.me_analytics',
    label: 'Analytics',
    description: 'Survey outcomes, completion rates, earnings & streaks',
    icon: BarChart3,
  },
];

export default function MeSection({
  user,
  isActive,
  subTab,
  onSubTabChange,
  onUserUpdated,
  onNotify,
  initialMenuOpen = false,
  previewLedger,
  previewMilestonePass,
  previewAnalytics,
}: MeSectionProps) {
  const prefersReducedMotion = useReducedMotion();
  const [menuOpen, setMenuOpen] = useState(initialMenuOpen);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const visibleTabs = ME_TABS.filter(
    (item) => user?.displaySettings?.[item.featureKey]?.type !== 'hidden'
  );

  // If the current sub-tab is hidden or disabled (while another enabled tab exists), switch cleanly
  useEffect(() => {
    if (!user) return;
    const currentConfig = ME_TABS.find((t) => t.id === subTab);
    const currentSetting = currentConfig ? user.displaySettings?.[currentConfig.featureKey] : undefined;
    if (currentSetting?.type === 'hidden' || currentSetting?.type === 'disabled') {
      const firstOpen =
        visibleTabs.find((t) => user.displaySettings?.[t.featureKey]?.type !== 'disabled') ??
        (currentSetting?.type === 'hidden' ? visibleTabs[0] : undefined);
      if (firstOpen && firstOpen.id !== subTab) {
        onSubTabChange(firstOpen.id);
      }
    }
  }, [user?.displaySettings, subTab]);

  useEffect(() => {
    if (!menuOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [menuOpen]);

  if (visibleTabs.length === 0) {
    return (
      <div className="glass-card-purple rounded-2xl sm:rounded-[20px] p-5 sm:p-8 text-center text-xs text-gray-400">
        No views are currently enabled in this section.
      </div>
    );
  }

  const activeOption = visibleTabs.find((t) => t.id === subTab) ?? visibleTabs[0];
  const ActiveIcon = activeOption.icon;
  const activeSetting = user?.displaySettings?.[activeOption.featureKey];
  const hasPendingLevelRewards =
    user?.displaySettings?.['feature.me_profile']?.type !== 'hidden' &&
    user?.displaySettings?.['feature.me_profile']?.type !== 'disabled' &&
    (user?.claimableLevelRewardsCount ?? 0) > 0;

  return (
    <div className="space-y-3 sm:space-y-4">
      {/* Top Me Section Dropdown Switcher */}
      <div className="relative z-30 flex flex-wrap items-center justify-between gap-3">
        <div ref={menuRef} className="relative inline-block w-full sm:w-auto">
          <button
            type="button"
            aria-expanded={menuOpen}
            aria-haspopup="listbox"
            onClick={() => setMenuOpen((o) => !o)}
            className="w-full sm:w-[290px] min-h-[46px] bg-[#0d0d14] border border-white/15 hover:border-[#eb008b]/60 rounded-xl px-3 sm:px-4 py-2 sm:py-2.5 flex items-center justify-between gap-3 transition-colors"
          >
            <span className="flex items-center gap-2.5 min-w-0">
              <span className="relative p-1.5 rounded-lg bg-[#eb008b]/20 text-[#eb008b] shrink-0">
                <ActiveIcon size={15} />
                {hasPendingLevelRewards && activeOption.id !== 'profile' && (
                  <span
                    aria-label="Level rewards ready to claim"
                    className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-[#00ff88] ring-2 ring-[#0d0d14] shadow-[0_0_8px_#00ff88]"
                  />
                )}
              </span>
              <span className="text-left min-w-0">
                <span className="text-[0.55rem] font-extrabold uppercase tracking-widest text-gray-400 block leading-none mb-0.5">
                  Me
                </span>
                <span className="text-xs font-extrabold uppercase tracking-wider text-white flex items-center gap-1.5 truncate">
                  {activeOption.label}
                  {activeSetting?.type === 'disabled' && <Lock size={11} className="text-amber-300 shrink-0" />}
                </span>
              </span>
            </span>
            <ChevronDown
              size={16}
              className={`text-gray-400 shrink-0 transition-transform duration-200 ${
                menuOpen ? 'rotate-180 text-[#eb008b]' : ''
              }`}
            />
          </button>

          <AnimatePresence>
            {menuOpen && (
              <motion.div
                role="listbox"
                aria-label="Me section view"
                initial={prefersReducedMotion ? false : { opacity: 0, y: -6, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -6, scale: 0.98 }}
                transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                className="absolute left-0 top-full mt-2 w-full sm:w-[320px] bg-[#0d0d14]/95 backdrop-blur-xl border border-white/15 rounded-2xl p-1.5 shadow-[0_16px_48px_rgba(0,0,0,0.85)] z-50 space-y-1"
              >
                {visibleTabs.map((item) => {
                  const Icon = item.icon;
                  const active = activeOption.id === item.id;
                  const itemSetting = user?.displaySettings?.[item.featureKey];
                  const isDisabled = itemSetting?.type === 'disabled';
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="option"
                      aria-selected={active}
                      aria-disabled={isDisabled}
                      disabled={isDisabled}
                      onClick={() => {
                        if (isDisabled) return;
                        onSubTabChange(item.id);
                        setMenuOpen(false);
                      }}
                      className={`w-full min-h-[44px] text-left px-3 py-2.5 rounded-xl flex items-center justify-between gap-3 transition-colors ${
                        isDisabled
                          ? 'text-gray-400 border border-transparent opacity-60 cursor-not-allowed'
                          : active
                            ? 'bg-[#eb008b]/20 text-white border border-[#eb008b]/40'
                            : 'text-gray-300 hover:bg-white/5 hover:text-white border border-transparent'
                      }`}
                    >
                      <span className="flex items-center gap-3 min-w-0">
                        <span
                          className={`p-1.5 rounded-lg shrink-0 ${
                            active ? 'bg-[#eb008b] text-white' : 'bg-white/5 text-gray-400'
                          }`}
                        >
                          <Icon size={14} />
                        </span>
                        <span className="min-w-0">
                          <span className="text-xs font-extrabold uppercase tracking-wider flex items-center gap-1.5 truncate">
                            {item.label}
                            {item.id === 'profile' && hasPendingLevelRewards && (
                              <span
                                aria-label="Level rewards ready to claim"
                                className="w-2 h-2 rounded-full bg-[#00ff88] shadow-[0_0_8px_#00ff88] shrink-0"
                              />
                            )}
                            {isDisabled && <Lock size={11} className="text-amber-300 shrink-0" />}
                          </span>
                          <span className="text-[0.65rem] text-gray-400 block truncate">
                            {isDisabled
                              ? itemSetting?.unlockRequirement || 'Locked'
                              : item.description}
                          </span>
                        </span>
                      </span>
                      {active && <Check size={14} className="text-[#eb008b] shrink-0" />}
                    </button>
                  );
                })}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>

      {/* Active Sub-View (never mounts disabled views so no background requests fire) */}
      <div className="relative z-0">
        {activeSetting?.type === 'disabled' ? (
          <div className="glass-card-purple rounded-2xl sm:rounded-[20px] p-8 sm:p-12 flex flex-col items-center justify-center gap-3 text-center border border-white/10">
            <div className="p-3 rounded-2xl bg-black/40 border border-white/10 text-amber-300">
              <Lock size={20} />
            </div>
            <span className="text-[0.65rem] font-black uppercase tracking-[0.2em] text-gray-300">
              {activeSetting.unlockRequirement || 'Locked'}
            </span>
          </div>
        ) : (
          <DisplayWrapper settings={activeSetting}>
            {activeOption.id === 'account' && (
              <Account
                user={user}
                isActive={isActive && activeOption.id === 'account'}
                onUserUpdated={onUserUpdated}
                onNotify={onNotify}
                previewLedger={previewLedger}
              />
            )}

            {activeOption.id === 'profile' && user && (
              <ProfileView
                user={user}
                onUserUpdated={onUserUpdated}
                onNotify={onNotify}
                previewMilestonePass={previewMilestonePass}
              />
            )}

            {activeOption.id === 'analytics' && (
              <UserAnalytics user={user} previewAnalytics={previewAnalytics} />
            )}
          </DisplayWrapper>
        )}
      </div>
    </div>
  );
}
