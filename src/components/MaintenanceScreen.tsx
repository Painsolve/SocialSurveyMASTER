import { RefreshCw, Wrench } from 'lucide-react';
import { motion } from 'motion/react';

interface MaintenanceScreenProps {
  message?: string | null;
  checking?: boolean;
  onCheckStatus: () => void;
  onSignOut?: () => void;
}

export default function MaintenanceScreen({
  message,
  checking = false,
  onCheckStatus,
  onSignOut,
}: MaintenanceScreenProps) {
  return (
    <div className="w-[92%] max-w-lg mx-auto py-16 md:py-24">
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        className="glass-card-purple rounded-3xl p-7 sm:p-10 border border-amber-500/35 text-center space-y-5"
      >
        <div className="mx-auto w-14 h-14 rounded-2xl bg-amber-500/15 border border-amber-500/40 text-amber-300 flex items-center justify-center">
          <Wrench size={26} />
        </div>

        <div className="space-y-2">
          <span className="text-[0.62rem] font-extrabold uppercase tracking-widest text-amber-300 block">
            Platform Maintenance
          </span>
          <h1 className="text-xl sm:text-2xl font-black uppercase tracking-tight text-white">
            We&apos;ll Be Right Back
          </h1>
          <p className="text-sm text-gray-300 leading-relaxed">
            {message?.trim() ||
              'SocialSurveys is temporarily paused for maintenance. Please check back shortly.'}
          </p>
        </div>

        <p className="text-xs text-gray-400 bg-black/35 border border-white/10 rounded-xl px-4 py-3">
          You are still signed in. This page will automatically reopen as soon as maintenance finishes.
        </p>

        <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
          <button
            type="button"
            disabled={checking}
            onClick={onCheckStatus}
            className="px-5 min-h-[44px] rounded-xl bg-amber-500 hover:bg-amber-400 text-black text-xs font-extrabold uppercase tracking-wider inline-flex items-center gap-2 transition-colors disabled:opacity-60"
          >
            <RefreshCw size={14} className={checking ? 'animate-spin' : ''} />
            {checking ? 'Checking...' : 'Check Status'}
          </button>
          {onSignOut && (
            <button
              type="button"
              onClick={onSignOut}
              className="px-4 min-h-[44px] rounded-xl bg-white/5 hover:bg-white/10 border border-white/15 text-gray-300 hover:text-white text-xs font-bold uppercase tracking-wider transition-colors"
            >
              Sign Out
            </button>
          )}
        </div>
      </motion.div>
    </div>
  );
}
