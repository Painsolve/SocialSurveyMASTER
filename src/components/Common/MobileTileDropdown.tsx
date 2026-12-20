import { ReactNode, useEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';

interface MobileTileDropdownProps {
  /** Small uppercase label shown above or inside the trigger area when helpful */
  label?: string;
  /** Content rendered inside the trigger button (typically the selected tile) */
  triggerContent: ReactNode;
  /** Render prop receiving a close() helper so option clicks collapse the menu */
  children: (close: () => void) => ReactNode;
  /** Optional accent border class for the trigger button */
  triggerClassName?: string;
  /** Optional chevron color class */
  chevronClassName?: string;
  /** Optional accessible label for the trigger button */
  ariaLabel?: string;
  /** Optional z-index class for stacked dropdowns on the same screen */
  zIndexClassName?: string;
}

export default function MobileTileDropdown({
  label,
  triggerContent,
  children,
  triggerClassName = 'glass-card border-[#00d4ff]/40',
  chevronClassName = 'text-[#00d4ff]',
  ariaLabel = 'Toggle selection dropdown',
  zIndexClassName = 'z-30',
}: MobileTileDropdownProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: MouseEvent | TouchEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  return (
    <div ref={containerRef} className={`relative md:hidden ${open ? zIndexClassName : ''}`}>
      <button
        type="button"
        aria-expanded={open}
        aria-label={ariaLabel}
        onClick={() => setOpen((prev) => !prev)}
        className={`w-full p-3 sm:p-3.5 rounded-xl sm:rounded-2xl border flex items-center justify-between gap-2.5 sm:gap-3 text-left transition-colors ${triggerClassName}`}
      >
        <div className="min-w-0 flex-1">
          {label && (
            <div className="text-[0.6rem] uppercase font-bold tracking-wider text-[#00d4ff] mb-0.5">
              {label}
            </div>
          )}
          {triggerContent}
        </div>
        <ChevronDown
          size={18}
          className={`shrink-0 transition-transform ${chevronClassName} ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open && (
        <div
          className={`absolute top-full left-0 right-0 mt-1.5 sm:mt-2 ${zIndexClassName} p-2 sm:p-3 rounded-xl sm:rounded-2xl border border-white/30 shadow-2xl space-y-1.5 sm:space-y-2 bg-[#0d0d12] max-h-[65vh] overflow-y-auto`}
        >
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}
