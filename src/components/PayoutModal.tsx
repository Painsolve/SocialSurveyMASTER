import { type FormEvent, useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { X, Wallet, CreditCard, Landmark, ArrowRight, ShieldCheck, ArrowLeft, Lock } from 'lucide-react';
import { ApiError, dataService } from '../services/dataService';
import type { FeatureSettings, PayoutRecord, PlatformRates } from '../types';
import TurnstileWidget from './TurnstileWidget';

interface PayoutModalProps {
  isOpen: boolean;
  onClose: () => void;
  balance: number;
  rates?: PlatformRates;
  featureSettings?: FeatureSettings;
  onPayoutCreated: (newBalance: number) => void;
  onNotify: (msg: string, type?: 'success' | 'info' | 'error') => void;
  previewHistory?: PayoutRecord[];
  initialMethod?: 'paypal' | 'bank' | 'crypto' | null;
}

export default function PayoutModal({
  isOpen,
  onClose,
  balance,
  rates,
  featureSettings,
  onPayoutCreated,
  onNotify,
  previewHistory,
  initialMethod = null,
}: PayoutModalProps) {
  const [selectedMethod, setSelectedMethod] = useState<'paypal' | 'bank' | 'crypto' | null>(initialMethod);
  const [destination, setDestination] = useState('');
  const [amount, setAmount] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<PayoutRecord[]>(previewHistory ?? []);
  const [turnstileToken, setTurnstileToken] = useState('');
  const [turnstileResetSignal, setTurnstileResetSignal] = useState(0);

  const mins = rates?.payoutMinimums ?? { paypal: 500, bank: 1000, crypto: 2000 };

  const payoutMethods = [
    { id: 'paypal' as const, name: 'PayPal', icon: Wallet, min: mins.paypal, placeholder: 'paypal-email@example.com' },
    { id: 'bank' as const, name: 'Bank Transfer', icon: Landmark, min: mins.bank, placeholder: 'Sort Code & Account / IBAN' },
    { id: 'crypto' as const, name: 'Crypto (USDT)', icon: CreditCard, min: mins.crypto, placeholder: 'TRC20 / ERC20 Wallet Address' },
  ];

  useEffect(() => {
    if (previewHistory !== undefined) {
      setHistory(previewHistory);
      setSelectedMethod(initialMethod);
      setError(null);
      return;
    }
    if (isOpen && dataService.getUserToken()) {
      dataService.getPayouts().then(setHistory).catch(() => {});
    } else {
      setSelectedMethod(null);
      setError(null);
    }
  }, [isOpen, previewHistory, initialMethod]);

  const isPayoutsHidden = featureSettings?.type === 'hidden';
  const isPayoutsDisabled = featureSettings?.type === 'disabled';
  const disabledMessage =
    featureSettings?.unlockRequirement?.trim() || 'Withdrawals are currently unavailable for your account.';

  if (!isOpen || isPayoutsHidden) return null;

  const activeMethod = isPayoutsDisabled ? undefined : payoutMethods.find((m) => m.id === selectedMethod);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedMethod) return;
    setError(null);
    setSubmitting(true);

    try {
      const res = await dataService.requestPayout({
        method: selectedMethod,
        destination,
        amount: Number(amount),
        ...(turnstileToken ? { turnstileToken } : {}),
      });
      onPayoutCreated(res.balanceAfter);
      setHistory((prev) => [res.payout, ...prev]);
      setSelectedMethod(null);
      setDestination('');
      setAmount('');
      onNotify(`Withdrawal of P${res.payout.amount} submitted!`, 'success');
    } catch (err) {
      if (
        err instanceof ApiError &&
        (err.code === 'ACCOUNT_INACTIVE' || err.code === 'INVALID_TOKEN' || err.status === 401)
      ) {
        return;
      }
      setError(err instanceof Error ? err.message : 'Failed to request payout.');
      setTurnstileResetSignal((s) => s + 1);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 z-[3000] flex items-center justify-center bg-black/90 backdrop-blur-sm p-2 sm:p-4"
      >
        <motion.div
          initial={{ scale: 0.9, y: 20 }}
          animate={{ scale: 1, y: 0 }}
          exit={{ scale: 0.9, y: 20 }}
          className="relative w-full max-w-md max-h-[90dvh] glass-card-purple rounded-2xl sm:rounded-3xl overflow-hidden flex flex-col"
        >
          <div className="bg-black/45 border-b border-white/10 p-3.5 sm:p-5 flex justify-between items-center gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="bg-[#eb008b]/20 p-2 rounded-lg text-[#eb008b] border border-[#eb008b]/30 shrink-0">
                <ShieldCheck size={20} />
              </div>
              <div className="min-w-0">
                <h3 className="text-white font-bold text-sm uppercase tracking-wider truncate">Payout Center</h3>
                <p className="text-[0.6rem] text-gray-500 uppercase truncate">Atomic ledger withdrawals</p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Payout Center"
              className="glass-card hover:bg-white/10 text-white min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl transition-colors shrink-0"
            >
              <X size={18} />
            </button>
          </div>

          <div className="p-3 sm:p-6 space-y-4 sm:space-y-5 overflow-y-auto flex-1 min-h-0">
            <div className="glass-card-purple p-3.5 sm:p-5 rounded-xl sm:rounded-2xl text-center border-[#eb008b]/20">
              <span className="text-[0.6rem] text-[#eb008b] font-extrabold uppercase block mb-1">Available for Withdrawal</span>
              <span className="text-3xl font-mono font-extrabold text-white tabular-nums">
                P{balance.toLocaleString()}
              </span>
            </div>

            {isPayoutsDisabled && (
              <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/35 flex items-start gap-2.5 text-xs text-amber-200">
                <Lock size={16} className="text-amber-400 shrink-0 mt-0.5" />
                <div>
                  <span className="font-extrabold uppercase tracking-wider text-amber-300 block mb-0.5">
                    Withdrawals Locked
                  </span>
                  <span className="leading-relaxed text-amber-100/90">{disabledMessage}</span>
                </div>
              </div>
            )}

            {!activeMethod ? (
              <div className="space-y-3">
                <h4 className="text-[0.7rem] font-extrabold text-gray-500 uppercase tracking-widest ml-1">Select Method</h4>
                {payoutMethods.map((method) => {
                  const Icon = method.icon;
                  const isLocked = isPayoutsDisabled || balance < method.min;
                  return (
                    <motion.button
                      key={method.id}
                      type="button"
                      whileHover={!isLocked ? { scale: 1.02, x: 4 } : {}}
                      whileTap={!isLocked ? { scale: 0.98 } : {}}
                      disabled={isLocked}
                      onClick={() => {
                        setSelectedMethod(method.id);
                        setAmount(String(balance));
                        setError(null);
                      }}
                      className={`w-full min-h-[56px] flex items-center justify-between p-3 sm:p-4 rounded-xl sm:rounded-2xl border transition-all ${
                        isLocked
                          ? 'bg-white/5 border-white/5 opacity-50 grayscale cursor-not-allowed'
                          : 'glass-card border-white/10 hover:border-[#eb008b]/50'
                      }`}
                    >
                      <div className="flex items-center gap-4 min-w-0">
                        <div className="p-2 rounded-xl bg-white/5 text-white shrink-0">
                          <Icon size={20} />
                        </div>
                        <div className="text-left min-w-0">
                          <span className="text-sm font-bold text-white block truncate">{method.name}</span>
                          <span className="text-[0.6rem] text-gray-500 uppercase font-mono tabular-nums">
                            Min. P{method.min.toLocaleString()}
                          </span>
                        </div>
                      </div>
                      {!isLocked ? (
                        <ArrowRight size={18} className="text-[#eb008b] shrink-0" />
                      ) : (
                        <span className="text-[0.55rem] font-extrabold text-red-500 uppercase shrink-0">Locked</span>
                      )}
                    </motion.button>
                  );
                })}
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-4">
                <button
                  type="button"
                  onClick={() => setSelectedMethod(null)}
                  className="min-h-[40px] text-xs text-[#00d4ff] font-bold uppercase flex items-center gap-1.5"
                >
                  <ArrowLeft size={14} /> Change method ({activeMethod.name})
                </button>

                <div>
                  <label className="text-[0.6rem] font-bold uppercase text-gray-400 block mb-1">
                    {activeMethod.name} Destination
                  </label>
                  <input
                    type="text"
                    required
                    value={destination}
                    onChange={(e) => setDestination(e.target.value)}
                    placeholder={activeMethod.placeholder}
                    className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2.5 text-sm text-white outline-none focus:border-[#00d4ff]"
                  />
                </div>

                <div>
                  <label className="text-[0.6rem] font-bold uppercase text-gray-400 block mb-1 font-mono tabular-nums">
                    Amount (Min P{activeMethod.min.toLocaleString()} · Max P{balance.toLocaleString()})
                  </label>
                  <input
                    type="number"
                    required
                    min={activeMethod.min}
                    max={balance}
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2.5 text-sm font-mono tabular-nums text-white outline-none focus:border-[#00d4ff]"
                  />
                </div>

                <TurnstileWidget onToken={setTurnstileToken} resetSignal={turnstileResetSignal} />

                {error && (
                  <div className="p-2.5 rounded-xl bg-red-500/15 border border-red-500/30 text-xs text-red-300">
                    {error}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full min-h-[44px] py-3 rounded-xl bg-[#eb008b] hover:bg-[#b500ff] text-white font-extrabold text-xs uppercase tracking-widest transition-colors disabled:opacity-50 font-mono tabular-nums"
                >
                  {submitting ? 'Submitting...' : `Request P${amount || 0} Payout`}
                </button>
              </form>
            )}

            {history.length > 0 && (
              <div className="space-y-2 pt-2 border-t border-white/10">
                <h4 className="text-[0.65rem] font-extrabold text-gray-500 uppercase tracking-widest">Recent Withdrawals</h4>
                <div className="space-y-2 max-h-36 overflow-y-auto">
                  {history.map((item) => (
                    <div key={item.id} className="glass-card p-3 rounded-xl flex justify-between items-center gap-3 text-xs">
                      <div className="min-w-0">
                        <span className="font-bold uppercase text-white block">{item.method}</span>
                        <span className="text-gray-400 block text-[0.65rem] truncate">{item.destination_masked}</span>
                      </div>
                      <div className="text-right shrink-0">
                        <span className="font-mono font-extrabold text-white tabular-nums block">
                          P{item.amount.toLocaleString()}
                        </span>
                        <span
                          className={`text-[0.55rem] font-extrabold uppercase ${
                            item.status === 'paid'
                              ? 'text-[#00ff88]'
                              : item.status === 'rejected'
                                ? 'text-red-400'
                                : 'text-[#00d4ff]'
                          }`}
                        >
                          {item.status}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="bg-black/45 px-4 py-3 text-center border-t border-white/10">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[40px] px-4 text-[0.7rem] text-[#eb008b] font-extrabold uppercase tracking-widest hover:text-white transition-colors"
            >
              Back to Dashboard
            </button>
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
}
