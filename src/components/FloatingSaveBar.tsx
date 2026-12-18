import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Check, X } from 'lucide-react';

interface FloatingSaveBarProps {
  visible: boolean;
  title?: string;
  subtitle?: string;
  saveLabel?: string;
  savingLabel?: string;
  cancelLabel?: string;
  saving?: boolean;
  saveDisabled?: boolean;
  bottomClassName?: string;
  onSave: () => void;
  onCancel: () => void;
}

export default function FloatingSaveBar({
  visible,
  title = 'Unsaved Changes',
  subtitle,
  saveLabel = 'Save Changes',
  savingLabel = 'Saving...',
  cancelLabel = 'Cancel',
  saving = false,
  saveDisabled = false,
  bottomClassName = 'bottom-5',
  onSave,
  onCancel,
}: FloatingSaveBarProps) {
  const prefersReducedMotion = useReducedMotion();

  if (typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {visible && (
        <motion.div
          initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, y: 20, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: 20, scale: 0.98 }}
          transition={
            prefersReducedMotion
              ? { duration: 0.1 }
              : { duration: 0.18, ease: [0.16, 1, 0.3, 1] }
          }
          className={`fixed ${bottomClassName} left-1/2 -translate-x-1/2 z-[1200] w-[calc(100%-1.5rem)] max-w-[680px]`}
        >
          <div className="bg-[#0d0d14]/95 backdrop-blur-xl border border-white/15 rounded-2xl px-4 py-3 shadow-[0_12px_40px_rgba(0,0,0,0.75)] flex flex-wrap sm:flex-nowrap items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-extrabold uppercase tracking-wider text-white">{title}</p>
              {subtitle && <p className="text-[0.7rem] text-gray-400 truncate">{subtitle}</p>}
            </div>

            <div className="flex items-center gap-2 shrink-0 ml-auto">
              <button
                type="button"
                onClick={onCancel}
                disabled={saving}
                className="px-3.5 py-2 rounded-xl border border-white/15 bg-white/5 hover:bg-white/10 text-xs font-bold uppercase text-gray-200 flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50 transition-colors"
              >
                <X size={14} /> {cancelLabel}
              </button>
              <button
                type="button"
                onClick={onSave}
                disabled={saving || saveDisabled}
                className="px-4 py-2 rounded-xl bg-[#00ff88] hover:opacity-90 text-black text-xs font-extrabold uppercase flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50 transition-opacity"
              >
                <Check size={14} /> {saving ? savingLabel : saveLabel}
              </button>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
}
