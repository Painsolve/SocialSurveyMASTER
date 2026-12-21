import { motion, AnimatePresence } from 'motion/react';
import { X, Star, Clock, Zap, Trophy, Target, Gift, Calendar, ArrowRight } from 'lucide-react';
import { Perk } from '../types';
import { Survey } from '../services/dataService';

interface GlobalPopupProps {
  isOpen: boolean;
  onClose: () => void;
  type: 'survey' | 'perk';
  data: Survey | Perk | null;
  onAction: (data: any) => void;
}

export default function GlobalPopup({ isOpen, onClose, type, data, onAction }: GlobalPopupProps) {
  if (!isOpen || !data) return null;

  const isSurvey = type === 'survey';
  const surveyData = data as Survey;
  const perkData = data as Perk;

  const getIcon = () => {
    if (isSurvey) return Target;
    if (perkData.icon) return perkData.icon;
    const map: Record<string, typeof Zap> = {
      target: Target,
      calendar: Calendar,
      zap: Zap,
      gift: Gift,
      trophy: Trophy,
    };
    return (perkData.iconKey && map[perkData.iconKey]) || Zap;
  };

  const Icon = getIcon();

  // Dynamic colors based on type or perk type
  const getColor = () => {
    if (isSurvey) return '#eb008b'; // Pink for surveys
    switch (perkData.type) {
      case 'assignment': return '#eb008b';
      case 'milestone': return '#00d4ff';
      case 'loyalty': return '#f3ba2f';
      case 'gift': return '#00ff88';
      default: return '#b500ff';
    }
  };

  const color = getColor();

  const isOnboardingSurvey =
    isSurvey &&
    (Boolean(surveyData.isOnboarding) || surveyData.title === 'Welcome Onboarding & Research Profile');

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onClick={onClose}
        className="fixed inset-0 z-[4000] flex items-center justify-center bg-black/90 backdrop-blur-md p-2.5 sm:p-4"
      >
        <motion.div
          initial={{ scale: 0.8, y: 50, opacity: 0 }}
          animate={{ scale: 1, y: 0, opacity: 1 }}
          exit={{ scale: 0.8, y: 50, opacity: 0 }}
          onClick={(e) => e.stopPropagation()}
          className="relative w-full max-w-lg glass-card rounded-2xl sm:rounded-[32px] overflow-hidden flex flex-col shadow-[0_0_50px_rgba(0,0,0,0.5)] border-white/10"
          style={{ 
            boxShadow: `0 0 40px ${color}15`,
            border: `1px solid ${color}30`
          }}
        >
          {/* Decorative Glow */}
          <div
            className="absolute -top-24 -right-24 w-64 h-64 rounded-full pointer-events-none"
            style={{ background: `radial-gradient(circle, ${color}33 0%, transparent 70%)` }}
          />

          {/* Close Button */}
          <button 
            onClick={onClose}
            className="absolute top-6 right-6 z-10 p-2 rounded-full bg-white/5 hover:bg-white/10 text-white/50 hover:text-white transition-all border border-white/5"
          >
            <X size={20} />
          </button>

          {/* Content */}
          <div className="p-5 pt-10 sm:p-8 sm:pt-12 text-center flex flex-col items-center">
            {/* Icon Circle */}
            <motion.div 
              initial={{ rotate: -10, scale: 0.9 }}
              animate={{ rotate: 0, scale: 1 }}
              className="p-4 sm:p-5 rounded-2xl sm:rounded-3xl mb-4 sm:mb-6 border"
              style={{ 
                backgroundColor: `${color}15`,
                borderColor: `${color}30`,
                color: color
              }}
            >
              <Icon size={40} strokeWidth={1.5} className="sm:w-12 sm:h-12" />
            </motion.div>

            <h2 className="text-xl sm:text-2xl font-black uppercase tracking-tighter text-white mb-2 leading-tight text-center">
              {isOnboardingSurvey ? (
                <>
                  Welcome
                  <br />
                  Lets get to know you
                </>
              ) : isSurvey ? (
                surveyData.title
              ) : (
                perkData.title
              )}
            </h2>
            
            <p className="text-gray-400 text-sm mb-5 sm:mb-8 max-w-xs mx-auto leading-relaxed">
              {isSurvey ? 'A new paying survey opportunity is available for you.' : perkData.description}
            </p>

            {/* Stats Grid */}
            <div className="grid grid-cols-2 gap-2.5 sm:gap-4 w-full mb-5 sm:mb-8">
              <div className="glass-card p-3 sm:p-4 rounded-xl sm:rounded-2xl border-white/5">
                <span className="text-[0.6rem] text-gray-500 uppercase font-black tracking-widest block mb-1">Reward</span>
                <span className="text-lg sm:text-xl font-black text-[#00ff88]">P{data.reward.toLocaleString()}</span>
              </div>
              <div className="glass-card p-3 sm:p-4 rounded-xl sm:rounded-2xl border-white/5">
                <span className="text-[0.6rem] text-gray-500 uppercase font-black tracking-widest block mb-1">Experience</span>
                <span className="text-lg sm:text-xl font-black text-[#00d4ff]">{data.exp}XP</span>
              </div>
            </div>

            {isSurvey && (
              <div className="flex justify-center gap-8 mb-8 w-full py-4 border-y border-white/5">
                <div className="flex flex-col items-center">
                  <div className="flex items-center gap-1 text-yellow-500 mb-1">
                    <Star size={14} fill="currentColor" />
                    <span className="font-bold text-sm">{surveyData.rating}</span>
                  </div>
                  <span className="text-[0.5rem] text-gray-500 uppercase font-bold">Rating</span>
                </div>
                <div className="flex flex-col items-center">
                  <div className="flex items-center gap-1 text-white mb-1">
                    <Clock size={14} />
                    <span className="font-bold text-sm">{surveyData.time}</span>
                  </div>
                  <span className="text-[0.5rem] text-gray-500 uppercase font-bold">Duration</span>
                </div>
              </div>
            )}

            {/* Action Button */}
            <motion.button
              whileHover={{ scale: 1.02, boxShadow: `0 10px 20px ${color}30` }}
              whileTap={{ scale: 0.98 }}
              onClick={() => onAction(data)}
              className="w-full py-5 rounded-2xl font-black text-sm uppercase tracking-widest flex items-center justify-center gap-3 transition-all border border-white/10"
              style={{ 
                backgroundColor: color,
                color: '#000'
              }}
            >
              {isSurvey ? 'Start Survey Now' : 'Claim Reward'}
              <ArrowRight size={18} />
            </motion.button>

            <button 
              onClick={onClose}
              className="mt-6 text-[0.6rem] font-black text-gray-500 uppercase tracking-widest hover:text-white transition-colors"
            >
              Maybe Later
            </button>
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
}
