import { BarChart3 } from 'lucide-react';

export default function AnalyticsPlaceholder() {
  return (
    <div className="glass-card-purple rounded-[20px] p-8 sm:p-10 mb-6 text-center">
      <div className="w-12 h-12 rounded-2xl bg-[#00d4ff]/15 border border-[#00d4ff]/30 text-[#00d4ff] flex items-center justify-center mx-auto mb-4">
        <BarChart3 size={24} />
      </div>
      <span className="text-[0.65rem] font-extrabold uppercase tracking-widest text-[#00d4ff] block mb-1">
        Cross-Board Analytics
      </span>
      <h2 className="text-xl font-extrabold uppercase tracking-wider text-white">Analytics Coming Soon</h2>
      <p className="text-xs sm:text-sm text-gray-400 max-w-md mx-auto mt-2 leading-relaxed">
        Unified personal insights across surveys, XP progression velocity, earnings pacing, and Arena history will be
        unlocked here in a future update.
      </p>
    </div>
  );
}
