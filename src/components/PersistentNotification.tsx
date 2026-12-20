import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'motion/react';
import { X } from 'lucide-react';

interface PersistentNotificationProps {
  isOpen: boolean;
  message: string;
  type: 'success' | 'info' | 'error';
  onClose: () => void;
}

export default function PersistentNotification({ isOpen, message, type, onClose }: PersistentNotificationProps) {
  if (typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {isOpen && (
        <>
          {/* Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="fixed inset-0 z-[4500] bg-black/60 backdrop-blur-sm"
          />
          
          {/* Notification */}
          <motion.div
            initial={{ opacity: 0, scale: 0.9, x: '-50%', y: '-40%' }}
            animate={{ opacity: 1, scale: 1, x: '-50%', y: '-50%' }}
            exit={{ opacity: 0, scale: 0.9, x: '-50%', y: '-40%' }}
            className={`fixed top-1/2 left-1/2 z-[5000] px-10 py-10 rounded-[40px] border font-black text-xl uppercase tracking-widest shadow-[0_0_50px_rgba(0,0,0,0.65)] text-center flex flex-col items-center gap-8 max-w-md w-[90%] ${
              type === 'success' 
                ? 'bg-[#072014]/95 border-[#00ff88]/40 text-[#00ff88]' 
                : 'bg-[#1a0a2e]/95 border-[#b500ff]/40 text-white'
            }`}
            style={{
              boxShadow: type === 'success' ? '0 0 40px rgba(0, 255, 136, 0.1)' : '0 0 40px rgba(181, 0, 255, 0.1)'
            }}
          >
            {/* Close Button Top Right */}
            <button 
              onClick={onClose}
              className="absolute top-6 right-6 p-2 rounded-full bg-white/5 hover:bg-white/10 text-white/50 hover:text-white transition-all border border-white/5"
            >
              <X size={20} />
            </button>

            <div className="leading-relaxed max-w-[280px]">
              {message}
            </div>

            <motion.button 
              whileHover={{ scale: 1.05 }}
              whileTap={{ scale: 0.95 }}
              onClick={onClose}
              className="bg-white/10 hover:bg-white/20 text-white px-12 py-4 rounded-[20px] text-xs font-black tracking-[0.2em] transition-all border border-white/10"
            >
              DISMISS
            </motion.button>
          </motion.div>
        </>
      )}
    </AnimatePresence>,
    document.body
  );
}
