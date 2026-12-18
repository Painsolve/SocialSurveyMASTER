import { motion } from 'motion/react';
import { LogIn, LogOut, UserPlus } from 'lucide-react';

interface HeaderProps {
  balance: number;
  level?: number;
  username?: string;
  isAuthenticated: boolean;
  onBalanceClick?: () => void;
  onAuthClick?: () => void;
  onRegisterClick?: () => void;
  onLogoutClick?: () => void;
}

export default function Header({
  balance,
  level = 1,
  username,
  isAuthenticated,
  onBalanceClick,
  onAuthClick,
  onRegisterClick,
  onLogoutClick,
}: HeaderProps) {
  return (
    <header className="w-[92%] max-w-[1100px] flex justify-between items-center py-4 sm:py-5 gap-3">
      <div className="font-extrabold text-base sm:text-lg tracking-[2px] uppercase shrink-0">
        SOCIAL<span className="text-[#eb008b]">SURVEYS</span>
      </div>

      <div className="flex items-center gap-2 sm:gap-3 min-w-0">
        {isAuthenticated ? (
          <>
            <motion.button
              type="button"
              initial={{ opacity: 0, x: 20 }}
              animate={{ opacity: 1, x: 0 }}
              whileHover={{ scale: 1.03 }}
              whileTap={{ scale: 0.97 }}
              onClick={onBalanceClick}
              aria-label="Open Payout Center"
              className="glass-card-purple px-3.5 sm:px-4 py-2 min-h-[44px] rounded-xl text-right cursor-pointer hover:border-[#eb008b]/50 transition-colors min-w-0 max-w-[190px] sm:max-w-xs"
            >
              <span className="text-[0.55rem] text-[#eb008b] font-extrabold block uppercase truncate">
                {username} · LVL {level}
              </span>
              <span className="text-base sm:text-lg font-mono font-extrabold tabular-nums block">
                P{balance.toLocaleString()}
              </span>
            </motion.button>

            <button
              type="button"
              onClick={onLogoutClick}
              title="Sign Out"
              aria-label="Sign Out"
              className="glass-card min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-gray-400 hover:text-white transition-colors shrink-0"
            >
              <LogOut size={16} />
            </button>
          </>
        ) : (
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onAuthClick}
              className="glass-card px-3.5 min-h-[44px] rounded-xl text-xs font-extrabold uppercase tracking-wider text-gray-200 hover:text-white flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <LogIn size={14} />
              Sign In
            </button>
            <motion.button
              type="button"
              whileHover={{ scale: 1.03 }}
              whileTap={{ scale: 0.97 }}
              onClick={onRegisterClick ?? onAuthClick}
              className="bg-[#eb008b] hover:bg-[#b500ff] text-white px-4 min-h-[44px] rounded-xl text-xs font-extrabold uppercase tracking-wider flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <UserPlus size={14} />
              <span className="hidden sm:inline">Get Started</span>
              <span className="sm:hidden">Join</span>
            </motion.button>
          </div>
        )}
      </div>
    </header>
  );
}
