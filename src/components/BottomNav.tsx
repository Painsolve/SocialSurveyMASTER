import { useState } from 'react';
import { ClipboardList, Sword, Users, Gift, User, Lock } from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import { Section } from '../App';
import { DisplaySettings } from '../types';

interface BottomNavProps {
  activeSection: Section;
  setActiveSection: (section: Section) => void;
  displaySettings?: DisplaySettings;
}

export default function BottomNav({ activeSection, setActiveSection, displaySettings }: BottomNavProps) {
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

  return (
    <nav className="fixed bottom-5 left-1/2 -translate-x-1/2 w-[92%] max-w-[500px] h-[65px] glass-card rounded-[20px] flex justify-around items-center px-2 z-[1000] md:static md:translate-x-0 md:w-full md:max-w-[1100px] md:bg-transparent md:border-none md:border-b md:border-[#b500ff]/30 md:rounded-none md:h-auto md:py-5 md:gap-2 md:shadow-none">
      {navItems.map((item) => {
        const Icon = item.icon;
        const isActive = activeSection === item.id;
        const settings = displaySettings?.[`section.${item.id}`];

        if (settings?.type === 'hidden') return null;
        const isDisabled = settings?.type === 'disabled';
        const pulseTick = pulseCounts[item.id] ?? 0;

        return (
          <motion.button
            key={item.id}
            type="button"
            whileTap={isDisabled || prefersReducedMotion ? {} : { scale: 0.92 }}
            whileHover={isDisabled ? {} : { color: '#ffffff' }}
            onClick={() => !isDisabled && handleNavTap(item.id)}
            disabled={isDisabled}
            className={`relative flex flex-col items-center justify-center gap-1 flex-1 min-h-[44px] min-w-[44px] rounded-xl transition-colors duration-200 md:flex-row md:px-4 md:py-2 md:glass-card md:gap-2 md:flex-none whitespace-nowrap shrink-0 ${
              isActive
                ? 'text-[#eb008b] md:bg-[#b500ff]/20 md:text-white md:border-[#eb008b]/50'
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
                className="pointer-events-none absolute inset-1 rounded-xl bg-[#eb008b]/10 border border-[#eb008b]/25 md:inset-0 md:bg-transparent md:border-[#eb008b]/50"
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
                  size={20}
                  className={isActive ? 'drop-shadow-[0_0_6px_#eb008b]' : ''}
                />
              </motion.div>

              {isDisabled && (
                <div className="absolute -top-1 -right-1 z-20 bg-black rounded-full p-0.5 border border-white/10">
                  <Lock size={8} className="text-white" />
                </div>
              )}
            </div>

            <span className="relative z-10 text-[0.55rem] font-semibold uppercase md:text-[0.75rem] whitespace-nowrap">
              {item.label}
            </span>
          </motion.button>
        );
      })}
    </nav>
  );
}
