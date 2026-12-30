import { useState } from 'react';
import { ClipboardList, Sword, Users, Gift, User, Lock } from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import { Section } from '../App';
import { DisplaySettings } from '../types';

interface BottomNavProps {
  activeSection: Section;
  setActiveSection: (section: Section) => void;
  displaySettings?: DisplaySettings;
  badges?: Partial<Record<Section, boolean>>;
}

export default function BottomNav({ activeSection, setActiveSection, displaySettings, badges }: BottomNavProps) {
  const prefersReducedMotion = useReducedMotion();
  const [pulseCounts, setPulseCounts] = useState<Record<string, number>>({});

  const navItems = [
    { id: 'surveys', label: 'Surveys', icon: ClipboardList },
    { id: 'arena', label: 'Arena', icon: Sword },
    { id: 'social', label: 'Social', icon: Users },
    { id: 'incentives', label: 'Perks', icon: Gift },
    { id: 'account', label: 'Me', icon: User },
  ] as const;

  const handleNavTap = (id: Section) => {
    setPulseCounts((prev) => ({ ...prev, [id]: (prev[id] ?? 0) + 1 }));
    setActiveSection(id);
  };

  const visibleItems = navItems.filter(
    (item) => displaySettings?.[`section.${item.id}`]?.type !== 'hidden'
  );

  if (visibleItems.length === 0) return null;

  return (
    <nav className="fixed bottom-5 left-1/2 -translate-x-1/2 w-[92%] max-w-[500px] min-h-[68px] glass-card backdrop-blur-md rounded-[20px] flex justify-around items-center gap-1 px-2 py-1.5 z-[1000] md:static md:translate-x-0 md:w-fit md:max-w-full md:min-h-0 md:h-auto md:justify-center md:px-1.5 md:py-1 md:gap-1 md:rounded-[14px] md:bg-white/[0.04] md:border md:border-white/10 md:shadow-none md:backdrop-blur-none lg:px-2 lg:py-1.5 lg:gap-1.5 lg:rounded-[16px]">
      {visibleItems.map((item) => {
        const Icon = item.icon;
        const isActive = activeSection === item.id;
        const settings = displaySettings?.[`section.${item.id}`];

        if (settings?.type === 'hidden') return null;
        const isDisabled = settings?.type === 'disabled';
        const hasBadge = Boolean(badges?.[item.id]) && !isDisabled;
        const pulseTick = pulseCounts[item.id] ?? 0;

        return (
          <motion.button
            key={item.id}
            type="button"
            whileTap={isDisabled || prefersReducedMotion ? {} : { scale: 0.92 }}
            whileHover={isDisabled ? {} : { color: '#ffffff' }}
            onClick={() => !isDisabled && handleNavTap(item.id)}
            disabled={isDisabled}
            aria-disabled={isDisabled}
            title={isDisabled ? settings?.unlockRequirement || 'Locked' : undefined}
            className={`relative flex flex-col items-center justify-center gap-1 flex-1 min-h-[54px] min-w-[44px] py-2.5 px-1 rounded-xl transition-colors duration-200 md:flex-none md:min-h-[42px] md:min-w-[52px] md:px-2 md:py-1.5 md:gap-0.5 md:rounded-[11px] lg:flex-row lg:min-h-[40px] lg:min-w-0 lg:px-3 lg:py-2 lg:gap-1.5 xl:px-3.5 xl:gap-2 whitespace-nowrap shrink-0 ${
              isActive
                ? 'text-[#eb008b] md:text-white'
                : 'text-gray-400'
            } ${isDisabled ? 'opacity-30 grayscale cursor-not-allowed' : ''}`}
          >
            {isActive && (
              <motion.span
                layoutId="activeNavHalo"
                transition={
                  prefersReducedMotion
                    ? { duration: 0 }
                    : { type: 'spring', stiffness: 360, damping: 30 }
                }
                className="pointer-events-none absolute inset-0 rounded-xl bg-[#eb008b]/10 border border-[#eb008b]/25 md:rounded-[11px] md:bg-[#b500ff]/20 md:border-[#eb008b]/50"
              />
            )}

            <div className="relative flex items-center justify-center">
              {pulseTick > 0 && !prefersReducedMotion && (
                <motion.span
                  key={`ring-${item.id}-${pulseTick}`}
                  aria-hidden="true"
                  initial={{ scale: 0.65, opacity: 0.75 }}
                  animate={{ scale: 2.1, opacity: 0 }}
                  transition={{ duration: 0.48, ease: [0.16, 1, 0.3, 1] }}
                  className="pointer-events-none absolute inset-0 rounded-full bg-[#eb008b]/35 border border-[#eb008b]/70"
                />
              )}

              <motion.div
                key={`icon-${item.id}-${pulseTick}`}
                initial={false}
                animate={
                  pulseTick > 0 && !prefersReducedMotion
                    ? { scale: [1, 1.3, 0.94, 1.08, 1] }
                    : { scale: 1 }
                }
                transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
                className="relative z-10 flex items-center justify-center"
              >
                <Icon
                  size={18}
                  className={`lg:w-[18px] lg:h-[18px] ${isActive ? 'drop-shadow-[0_0_6px_#eb008b]' : ''}`}
                />
              </motion.div>

              {hasBadge && (
                <span
                  aria-label="Notification available"
                  className="absolute -top-0.5 -right-0.5 z-20 w-2 h-2 rounded-full bg-[#00ff88] ring-2 ring-[#08080c] shadow-[0_0_8px_#00ff88]"
                />
              )}

              {isDisabled && (
                <div className="absolute -top-1 -right-1 z-20 bg-black rounded-full p-0.5 border border-white/10">
                  <Lock size={8} className="text-white" />
                </div>
              )}
            </div>

            <span className="relative z-10 text-[0.55rem] font-semibold uppercase lg:text-[0.68rem] xl:text-[0.72rem] whitespace-nowrap">
              {item.label}
            </span>
          </motion.button>
        );
      })}
    </nav>
  );
}
