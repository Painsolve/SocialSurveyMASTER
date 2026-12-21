import { type FormEvent, useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { Lock, Mail, User, Sparkles, Wrench, X } from 'lucide-react';
import { dataService, UserProfile } from '../services/dataService';
import type { PlatformMaintenanceStatus } from '../types';
import TurnstileWidget from './TurnstileWidget';

interface AuthModalProps {
  isOpen: boolean;
  initialMode?: 'login' | 'register';
  canClose: boolean;
  inline?: boolean;
  maintenance?: PlatformMaintenanceStatus | null;
  onClose: () => void;
  onSuccess: (user: UserProfile) => void;
}

export default function AuthModal({
  isOpen,
  initialMode = 'register',
  canClose,
  inline = false,
  maintenance,
  onClose,
  onSuccess,
}: AuthModalProps) {
  const isMaintOn = maintenance?.phase === 'grace_period' || maintenance?.phase === 'active';
  const [mode, setMode] = useState<'login' | 'register'>(isMaintOn ? 'login' : initialMode);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [referralCode, setReferralCode] = useState('');
  const [turnstileToken, setTurnstileToken] = useState('');
  const [turnstileResetSignal, setTurnstileResetSignal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setMode(isMaintOn ? 'login' : initialMode);
      setConfirmPassword('');
      setError(null);
      setTurnstileResetSignal((s) => s + 1);
    }
  }, [isOpen, initialMode, isMaintOn]);

  if (!isOpen) return null;

  const passwordsMismatch = mode === 'register' && confirmPassword.length > 0 && password !== confirmPassword;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (mode === 'register' && password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setLoading(true);
    try {
      const res =
        mode === 'login'
          ? await dataService.login({ email, password, ...(turnstileToken ? { turnstileToken } : {}) })
          : await dataService.register({
              email,
              password,
              username,
              displayName,
              referralCode,
              ...(turnstileToken ? { turnstileToken } : {}),
            });
      onSuccess(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
      setTurnstileResetSignal((s) => s + 1);
    } finally {
      setLoading(false);
    }
  };

  const card = (
    <motion.div
      initial={{ scale: 0.96, opacity: 0 }}
      animate={{ scale: 1, opacity: 1 }}
      className={`w-full max-w-md glass-card-purple rounded-3xl p-5 sm:p-6 relative border border-[#b500ff]/30 ${
        inline ? '' : 'max-h-[90dvh] overflow-y-auto'
      }`}
    >
      {canClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close authentication modal"
            className="absolute top-4 right-4 text-gray-400 hover:text-white min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl bg-white/5 hover:bg-white/10 transition-colors"
          >
            <X size={16} />
          </button>
        )}

        <div className="mb-5 pr-10">
          <span className="text-[0.6rem] font-extrabold uppercase tracking-widest text-[#00d4ff] flex items-center gap-1.5 mb-1">
            <Sparkles size={12} /> SocialSurveys Platform Access
          </span>
          <h2 className="text-xl font-extrabold uppercase tracking-wider text-white">
            {mode === 'login' ? 'Sign In' : 'Create Account'}
          </h2>
          <p className="text-xs text-gray-400 mt-1">
            Accounts are isolated to SocialSurveys and backed by the live API ledger.
          </p>
        </div>

        {isMaintOn && (
          <div className="mb-4 p-3 rounded-xl bg-amber-500/15 border border-amber-500/35 text-xs text-amber-200 flex items-start gap-2">
            <Wrench size={14} className="shrink-0 mt-0.5" />
            <div>
              <span className="font-extrabold uppercase tracking-wider text-[0.62rem] block">
                {maintenance?.phase === 'active' ? 'Maintenance Active' : 'Maintenance Starting Soon'}
              </span>
              <span className="opacity-90">
                {maintenance?.message?.trim() ||
                  'New registrations are paused. Only approved bypass accounts can sign in right now.'}
              </span>
            </div>
          </div>
        )}

        <div className="flex gap-2 mb-5 bg-black/30 p-1 rounded-xl border border-white/10">
          <button
            type="button"
            onClick={() => {
              setMode('login');
              setConfirmPassword('');
              setError(null);
            }}
            className={`flex-1 min-h-[44px] py-2 rounded-lg text-xs font-extrabold uppercase tracking-wider transition-colors ${
              mode === 'login' ? 'bg-[#eb008b] text-white' : 'text-gray-400 hover:text-white'
            }`}
          >
            Sign In
          </button>
          <button
            type="button"
            disabled={isMaintOn}
            onClick={() => {
              if (isMaintOn) return;
              setMode('register');
              setConfirmPassword('');
              setError(null);
            }}
            className={`flex-1 min-h-[44px] py-2 rounded-lg text-xs font-extrabold uppercase tracking-wider transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
              mode === 'register' ? 'bg-[#eb008b] text-white' : 'text-gray-400 hover:text-white'
            }`}
          >
            Register
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3">
          <div>
            <label className="text-[0.6rem] uppercase font-bold text-gray-400 block mb-1">Email</label>
            <div className="flex items-center gap-2 bg-black/40 border border-white/10 rounded-xl px-3 py-2.5">
              <Mail size={14} className="text-gray-500" />
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="bg-transparent text-sm text-white w-full outline-none placeholder:text-gray-600"
              />
            </div>
          </div>

          {mode === 'register' && (
            <>
              <div>
                <label className="text-[0.6rem] uppercase font-bold text-gray-400 block mb-1">Username</label>
                <div className="flex items-center gap-2 bg-black/40 border border-white/10 rounded-xl px-3 py-2.5">
                  <User size={14} className="text-gray-500" />
                  <input
                    type="text"
                    required
                    minLength={3}
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="SurveyPro99"
                    className="bg-transparent text-sm text-white w-full outline-none placeholder:text-gray-600"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-[0.6rem] uppercase font-bold text-gray-400 block mb-1">Display Name</label>
                  <input
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Optional"
                    className="bg-black/40 border border-white/10 rounded-xl px-3 py-2.5 text-sm text-white w-full outline-none placeholder:text-gray-600"
                  />
                </div>
                <div>
                  <label className="text-[0.6rem] uppercase font-bold text-gray-400 block mb-1">Referral Code</label>
                  <input
                    type="text"
                    value={referralCode}
                    onChange={(e) => setReferralCode(e.target.value)}
                    placeholder="Optional"
                    className="bg-black/40 border border-white/10 rounded-xl px-3 py-2.5 text-sm text-white w-full outline-none placeholder:text-gray-600 uppercase"
                  />
                </div>
              </div>
            </>
          )}

          <div>
            <label className="text-[0.6rem] uppercase font-bold text-gray-400 block mb-1">Password</label>
            <div className="flex items-center gap-2 bg-black/40 border border-white/10 rounded-xl px-3 py-2.5">
              <Lock size={14} className="text-gray-500" />
              <input
                type="password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Min. 6 characters"
                className="bg-transparent text-sm text-white w-full outline-none placeholder:text-gray-600"
              />
            </div>
          </div>

          {mode === 'register' && (
            <div>
              <label className="text-[0.6rem] uppercase font-bold text-gray-400 block mb-1">Confirm Password</label>
              <div
                className={`flex items-center gap-2 bg-black/40 border rounded-xl px-3 py-2.5 transition-colors ${
                  passwordsMismatch ? 'border-red-500/50' : 'border-white/10'
                }`}
              >
                <Lock size={14} className="text-gray-500" />
                <input
                  type="password"
                  required
                  minLength={6}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter password"
                  className="bg-transparent text-sm text-white w-full outline-none placeholder:text-gray-600"
                />
              </div>
              {passwordsMismatch && (
                <p className="text-[0.65rem] text-red-400 font-semibold mt-1">Passwords do not match.</p>
              )}
            </div>
          )}

          <TurnstileWidget onToken={setTurnstileToken} resetSignal={turnstileResetSignal} />

          {error && (
            <div className="p-3 rounded-xl bg-red-500/15 border border-red-500/30 text-xs text-red-300 font-semibold">
              {error}
            </div>
          )}

          <motion.button
            whileHover={{ scale: 1.01 }}
            whileTap={{ scale: 0.98 }}
            disabled={loading}
            type="submit"
            className="w-full min-h-[44px] py-3 rounded-xl bg-[#eb008b] hover:bg-[#b500ff] text-white font-extrabold text-xs uppercase tracking-widest transition-colors disabled:opacity-50 mt-2"
          >
            {loading ? 'Authenticating...' : mode === 'login' ? 'Sign In to SocialSurveys' : 'Create Account'}
          </motion.button>
        </form>
      </motion.div>
  );

  if (inline) {
    return <div className="w-[92%] max-w-md mx-auto py-8 sm:py-12">{card}</div>;
  }

  return (
    <div className="fixed inset-0 z-[2500] flex items-center justify-center bg-black/85 backdrop-blur-md p-3 sm:p-4">
      {card}
    </div>
  );
}
