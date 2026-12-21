import type { ReactNode } from 'react';
import { motion } from 'motion/react';
import { Lock, LogIn, LogOut, UserPlus } from 'lucide-react';

interface HeaderProps {
  balance: number;
  level?: number;
  username?: string;
  isAuthenticated: boolean;
  payoutsDisabled?: boolean;
  hidePayoutTrigger?: boolean;
  maintenanceActive?: boolean;
  centerNav?: ReactNode;
  onBalanceClick?: () => void;
  onAuthClick?: () => void;
  onRegisterClick?: () => void;
  onLogoutClick?: () => void;
  onLogoClick?: () => void;
}

export default function Header({
  balance,
  level = 1,
  username,
  isAuthenticated,
  payoutsDisabled = false,
  hidePayoutTrigger = false,
  maintenanceActive = false,
  centerNav,
  onBalanceClick,
  onAuthClick,
  onRegisterClick,
  onLogoutClick,
  onLogoClick,
}: HeaderProps) {
  const canOpenPayouts = !hidePayoutTrigger && Boolean(onBalanceClick);

  return (
    <header
      className={
        centerNav
          ? 'w-full px-2.5 sm:px-0 sm:w-[92%] max-w-[1100px] flex justify-between items-center py-3 sm:py-4 gap-3 md:fixed md:top-4 md:inset-x-0 md:mx-auto md:z-[1000] md:grid md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] md:items-center md:gap-2 lg:gap-3 md:px-4 md:py-2 md:bg-[#08080c]/88 md:backdrop-blur-md md:border md:border-white/10 md:rounded-[20px] md:shadow-[0_8px_28px_rgba(0,0,0,0.45)]'
          : 'w-full px-2.5 sm:px-0 sm:w-[92%] max-w-[1100px] flex justify-between items-center py-3 sm:py-5 gap-3'
      }
    >
      {isAuthenticated && onLogoClick ? (
        <button
          type="button"
          onClick={onLogoClick}
          className={`font-extrabold uppercase shrink-0 text-left hover:opacity-85 transition-opacity cursor-pointer ${
            centerNav
              ? 'text-base md:text-sm lg:text-base xl:text-lg tracking-[2px] md:tracking-[1.5px] xl:tracking-[2px] md:justify-self-start'
              : 'text-base sm:text-lg tracking-[2px]'
          }`}
        >
          SOCIAL<span className="text-[#eb008b]">SURVEYS</span>
        </button>
      ) : (
        <div
          className={`font-extrabold uppercase shrink-0 ${
            centerNav
              ? 'text-base md:text-sm lg:text-base xl:text-lg tracking-[2px] md:tracking-[1.5px] xl:tracking-[2px] md:justify-self-start'
              : 'text-base sm:text-lg tracking-[2px]'
          }`}
        >
          SOCIAL<span className="text-[#eb008b]">SURVEYS</span>
        </div>
      )}

      {centerNav && (
        <div className="contents md:flex md:justify-center md:justify-self-center md:min-w-0">
          {centerNav}
        </div>
      )}

      <div
        className={`flex items-center gap-2 min-w-0 ${
          centerNav ? 'sm:gap-3 md:gap-2 md:justify-self-end' : 'sm:gap-3'
        }`}
      >
        {isAuthenticated ? (
          <>
            {canOpenPayouts ? (
              <motion.button
                type="button"
                initial={{ opacity: 0, x: 20 }}
                animate={{ opacity: 1, x: 0 }}
                whileHover={{ scale: 1.03 }}
                whileTap={{ scale: 0.97 }}
                onClick={onBalanceClick}
                aria-label={payoutsDisabled ? 'Payouts Unavailable' : 'Open Payout Center'}
                className={`glass-card-purple px-3.5 sm:px-4 py-2 min-h-[44px] rounded-xl text-right cursor-pointer transition-colors min-w-0 ${
                  centerNav
                    ? 'max-w-[180px] md:px-3 md:py-1.5 md:min-h-[40px] md:max-w-[140px] lg:max-w-[170px] xl:max-w-[220px]'
                    : 'max-w-[190px] sm:max-w-xs'
                } ${
                  payoutsDisabled
                    ? 'border-white/10 opacity-75 hover:border-amber-500/40'
                    : 'hover:border-[#eb008b]/50'
                }`}
              >
                <span className="text-[0.55rem] text-[#eb008b] font-extrabold flex items-center justify-end gap-1 uppercase truncate">
                  <span className="truncate">{username} · LVL {level}</span>
                  {payoutsDisabled && <Lock size={10} className="text-amber-400 shrink-0" />}
                </span>
                <span
                  className={`font-mono font-extrabold tabular-nums block leading-tight ${
                    centerNav ? 'text-base md:text-sm xl:text-base' : 'text-base sm:text-lg'
                  }`}
                >
                  P{balance.toLocaleString()}
                </span>
              </motion.button>
            ) : (
              <motion.div
                initial={{ opacity: 0, x: 20 }}
                animate={{ opacity: 1, x: 0 }}
                className={`glass-card-purple px-3.5 sm:px-4 py-2 min-h-[44px] rounded-xl text-right min-w-0 ${
                  centerNav
                    ? 'max-w-[180px] md:px-3 md:py-1.5 md:min-h-[40px] md:max-w-[140px] lg:max-w-[170px] xl:max-w-[220px]'
                    : 'max-w-[190px] sm:max-w-xs'
                }`}
              >
                <span className="text-[0.55rem] text-[#eb008b] font-extrabold block uppercase truncate">
                  {username} · LVL {level}
                </span>
                <span
                  className={`font-mono font-extrabold tabular-nums block leading-tight ${
                    centerNav ? 'text-base md:text-sm xl:text-base' : 'text-base sm:text-lg'
                  }`}
                >
                  P{balance.toLocaleString()}
                </span>
              </motion.div>
            )}

            <button
              type="button"
              onClick={onLogoutClick}
              title="Sign Out"
              aria-label="Sign Out"
              className={`glass-card min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-gray-400 hover:text-white transition-colors shrink-0 ${
                centerNav ? 'md:min-h-[40px] md:min-w-[40px]' : ''
              }`}
            >
              <LogOut size={16} />
            </button>
          </>
        ) : (
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onAuthClick}
              className={`glass-card px-3.5 min-h-[44px] rounded-xl text-xs font-extrabold uppercase tracking-wider flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                maintenanceActive
                  ? 'text-gray-400 hover:text-gray-200 opacity-60 hover:opacity-90'
                  : 'text-gray-200 hover:text-white'
              }`}
            >
              <LogIn size={14} />
              Sign In
            </button>
            <motion.button
              type="button"
              whileHover={maintenanceActive ? undefined : { scale: 1.03 }}
              whileTap={maintenanceActive ? undefined : { scale: 0.97 }}
              disabled={maintenanceActive}
              onClick={onRegisterClick ?? onAuthClick}
              className="bg-[#eb008b] hover:bg-[#b500ff] text-white px-4 min-h-[44px] rounded-xl text-xs font-extrabold uppercase tracking-wider flex items-center gap-1.5 transition-colors whitespace-nowrap disabled:opacity-45 disabled:cursor-not-allowed"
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
