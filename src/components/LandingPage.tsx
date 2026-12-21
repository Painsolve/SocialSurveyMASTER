import { motion } from 'motion/react';
import { ArrowRight, CheckCircle2, Gift, ShieldCheck, Sparkles, Trophy, Users, Wallet, Wrench, Zap } from 'lucide-react';
import type { PlatformMaintenanceStatus } from '../types';

interface LandingPageProps {
  onGetStarted: () => void;
  onSignIn: () => void;
  maintenance?: PlatformMaintenanceStatus | null;
  graceRemainingLabel?: string;
}

export default function LandingPage({
  onGetStarted,
  onSignIn,
  maintenance,
  graceRemainingLabel,
}: LandingPageProps) {
  const isMaintGrace = maintenance?.phase === 'grace_period';
  const isMaintActive = maintenance?.phase === 'active';
  const isMaintOn = isMaintGrace || isMaintActive;
  const pMark = <strong className="font-extrabold text-[#b500ff]">P</strong>;

  const highlights = [
    {
      icon: Zap,
      color: '#eb008b',
      title: 'Verified Surveys',
      description: (
        <>
          Earn {pMark} from top-tier research panels with additional reward boosts and level milestones.
        </>
      ),
    },
    {
      icon: Trophy,
      color: '#00d4ff',
      title: 'Compete & Win',
      description: (
        <>
          Enter skill competitions across different game types with transparent guaranteed {pMark} prizes.
        </>
      ),
    },
    {
      icon: Users,
      color: '#b500ff',
      title: 'Community & Social',
      description:
        'Connect with other earners in real-time chats, climb the leaderboard, and earn referral commissions.',
    },
    {
      icon: Wallet,
      color: '#00ff88',
      title: 'Secure Redemption',
      description: (
        <>
          Seamlessly cash out your earned {pMark} via PayPal or choose a gift-card.
        </>
      ),
    },
  ];

  return (
    <div className="w-[92%] max-w-[1100px] mx-auto py-8 md:py-14 space-y-10">
      {isMaintOn && (
        <div
          className={`rounded-2xl p-4 sm:p-5 border flex items-center gap-3.5 ${
            isMaintActive
              ? 'bg-amber-500/10 border-amber-500/40 text-amber-200'
              : 'bg-[#00d4ff]/10 border-[#00d4ff]/40 text-[#b8f0ff]'
          }`}
        >
          <Wrench size={18} className="shrink-0" />
          <div className="min-w-0">
            <p className="text-xs font-extrabold uppercase tracking-wider">
              {isMaintActive
                ? 'Maintenance in Progress'
                : `Maintenance Starting Soon${graceRemainingLabel ? ` · ${graceRemainingLabel}` : ''}`}
            </p>
            <p className="text-xs opacity-90 mt-0.5">
              {maintenance?.message?.trim() ||
                (isMaintActive
                  ? 'Sign-ups and standard sign-ins are temporarily paused while maintenance is underway.'
                  : 'New sign-ups and sign-ins are temporarily paused while current sessions finish up.')}
            </p>
          </div>
        </div>
      )}

      {/* Hero */}
      <motion.section
        initial={{ opacity: 0, y: 18 }}
        animate={{ opacity: 1, y: 0 }}
        className="glass-card-purple rounded-[28px] p-8 md:p-14 text-center relative overflow-hidden border border-[#b500ff]/30"
      >
        <div className="absolute -top-28 left-1/2 -translate-x-1/2 w-[28rem] h-[28rem] bg-[radial-gradient(circle,rgba(235,0,139,0.22)_0%,transparent_70%)] rounded-full pointer-events-none" />

        <div className="relative z-10 max-w-2xl mx-auto space-y-6">
          <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-black/40 border border-[#00d4ff]/30 text-[#00d4ff] text-[0.65rem] font-extrabold uppercase tracking-widest">
            <Sparkles size={12} /> Earn, Compete &amp; Socialize
          </div>

          <h1 className="text-3xl sm:text-5xl font-black uppercase tracking-tight leading-[1.08] text-white">
            Surveys, Rewards, Arena Games &amp; <span className="text-[#eb008b]">Guaranteed Prizes</span>
          </h1>

          <p className="text-sm sm:text-base text-gray-300 leading-relaxed max-w-xl mx-auto">
            <strong className="font-bold text-white">SocialSurveys</strong> goes beyond standard rewards. Earn {pMark} from verified surveys, play deterministic <strong className="font-bold text-white">skill competitions</strong>, and connect with the community.
          </p>

          <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
            <motion.button
              whileHover={isMaintOn ? undefined : { scale: 1.03 }}
              whileTap={isMaintOn ? undefined : { scale: 0.97 }}
              disabled={isMaintOn}
              onClick={onGetStarted}
              className="w-full sm:w-auto px-8 py-3.5 rounded-2xl bg-[#eb008b] hover:bg-[#b500ff] text-white font-extrabold text-xs uppercase tracking-widest flex items-center justify-center gap-2 transition-colors shadow-[0_0_25px_rgba(235,0,139,0.35)] disabled:opacity-45 disabled:cursor-not-allowed disabled:shadow-none"
            >
              Create Free Account <ArrowRight size={15} />
            </motion.button>
            <motion.button
              whileHover={{ scale: 1.03 }}
              whileTap={{ scale: 0.97 }}
              onClick={onSignIn}
              className={`w-full sm:w-auto px-8 py-3.5 rounded-2xl glass-card border font-extrabold text-xs uppercase tracking-widest transition-colors ${
                isMaintOn
                  ? 'border-white/10 text-gray-400 hover:text-gray-200 hover:border-white/25 opacity-60 hover:opacity-90'
                  : 'border-white/15 hover:border-white/35 text-white'
              }`}
            >
              Sign In
            </motion.button>
          </div>

          <div className="flex flex-wrap justify-center gap-x-6 gap-y-2 pt-4 text-[0.65rem] font-bold uppercase tracking-wider text-gray-400">
            <span className="flex items-center gap-1.5">
              <CheckCircle2 size={13} className="text-[#00ff88]" /> Surveys &amp; Earning
            </span>
            <span className="flex items-center gap-1.5">
              <ShieldCheck size={13} className="text-[#00d4ff]" /> Fair Skill Competitions
            </span>
            <span className="flex items-center gap-1.5">
              <Users size={13} className="text-[#eb008b]" /> Community &amp; Social
            </span>
          </div>
        </div>
      </motion.section>

      {/* Feature Highlights */}
      <section className="grid grid-cols-1 md:grid-cols-2 gap-5">
        {highlights.map((item) => {
          const Icon = item.icon;
          return (
            <motion.div
              key={item.title}
              whileHover={{ scale: 1.01 }}
              className="glass-card p-6 rounded-2xl border border-white/10 flex items-start gap-4"
            >
              <div
                className="p-3 rounded-xl border shrink-0"
                style={{
                  backgroundColor: `${item.color}18`,
                  borderColor: `${item.color}40`,
                  color: item.color,
                }}
              >
                <Icon size={22} />
              </div>
              <div>
                <h2 className="text-sm font-extrabold uppercase tracking-wider text-white mb-1.5">{item.title}</h2>
                <p className="text-xs text-gray-400 leading-relaxed">{item.description}</p>
              </div>
            </motion.div>
          );
        })}
      </section>

      {/* How It Works */}
      <section className="glass-card-pink rounded-[24px] p-6 md:p-8 border border-[#eb008b]/25">
        <h2 className="text-center text-xs font-extrabold uppercase tracking-widest text-[#eb008b] mb-6">
          How It Works
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 text-center">
          <div className="space-y-2">
            <span className="inline-block px-3 py-1 rounded-full bg-white/5 text-[#00d4ff] text-xs font-extrabold">
              01
            </span>
            <h3 className="text-sm font-extrabold uppercase text-white">Create Your Profile</h3>
            <p className="text-xs text-gray-400">
              Sign up in seconds and complete your profile to unlock your personal survey feed.
            </p>
          </div>
          <div className="space-y-2">
            <span className="inline-block px-3 py-1 rounded-full bg-white/5 text-[#eb008b] text-xs font-extrabold">
              02
            </span>
            <h3 className="text-sm font-extrabold uppercase text-white">Compete &amp; Earn</h3>
            <p className="text-xs text-gray-400">
              Complete surveys, finish missions, compete in the Arena &amp; reach milestones to maximise your earnings.
            </p>
          </div>
          <div className="space-y-2">
            <span className="inline-block px-3 py-1 rounded-full bg-white/5 text-[#00ff88] text-xs font-extrabold">
              03
            </span>
            <h3 className="text-sm font-extrabold uppercase text-white">Withdraw Your Balance</h3>
            <p className="text-xs text-gray-400">
              Once you earned enough, cash out your {pMark}. So what you waiting for?
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
