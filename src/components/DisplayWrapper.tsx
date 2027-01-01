import React from 'react';
import { motion } from 'motion/react';
import { Lock } from 'lucide-react';
import { DisplayType, FeatureSettings } from '../types';

interface DisplayWrapperProps {
  settings?: FeatureSettings;
  children: React.ReactNode;
  fallback?: React.ReactNode;
  className?: string;
  key?: string | number;
}

export default function DisplayWrapper({ settings, children, fallback, className = "" }: DisplayWrapperProps) {
  if (!settings || settings.type === 'display') {
    return <div className={className}>{children}</div>;
  }

  if (settings.type === 'hidden') {
    return null;
  }

  if (settings.type === 'disabled') {
    return (
      <div className={`relative isolate group ${className}`}>
        {/* Disabled Overlay */}
        <div className="absolute inset-0 z-10 bg-black/40 backdrop-blur-[2px] rounded-[inherit] flex flex-col items-center justify-center cursor-not-allowed transition-all group-hover:bg-black/50">
          <motion.div 
            initial={{ scale: 0.9, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            className="bg-black/60 p-3 rounded-2xl border border-white/10 flex flex-col items-center gap-2 shadow-2xl"
          >
            <Lock size={20} className="text-gray-400" />
            <span className="text-[0.6rem] font-black uppercase tracking-[0.2em] text-gray-400">
              {settings.unlockRequirement || 'Locked'}
            </span>
          </motion.div>
        </div>
        
        {/* Content (Disabled) */}
        <div className="opacity-40 grayscale pointer-events-none select-none">
          {children}
        </div>
      </div>
    );
  }

  return <div className={className}>{children}</div>;
}
