import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Info } from 'lucide-react';

interface InfoHintProps {
  text: string;
  label?: string;
  defaultText?: string;
  rangeText?: string;
  className?: string;
}

export default function InfoHint({
  text,
  label = 'Setting info',
  defaultText,
  rangeText,
  className = '',
}: InfoHintProps) {
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const [hoverOpen, setHoverOpen] = useState(false);
  const [tapOpen, setTapOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number; placement: 'top' | 'bottom' } | null>(null);

  const isOpen = hoverOpen || tapOpen;

  const updatePosition = () => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const popoverWidth = Math.min(280, window.innerWidth - 16);
    const spaceAbove = rect.top;
    const placement: 'top' | 'bottom' = spaceAbove >= 120 ? 'top' : 'bottom';
    const top = placement === 'top' ? rect.top - 8 : rect.bottom + 8;
    const centeredLeft = rect.left + rect.width / 2 - popoverWidth / 2;
    const left = Math.max(8, Math.min(centeredLeft, window.innerWidth - popoverWidth - 8));
    setCoords({ top, left, placement });
  };

  useEffect(() => {
    if (!isOpen) return;
    updatePosition();

    const handleReposition = () => updatePosition();
    window.addEventListener('scroll', handleReposition, true);
    window.addEventListener('resize', handleReposition);
    return () => {
      window.removeEventListener('scroll', handleReposition, true);
      window.removeEventListener('resize', handleReposition);
    };
  }, [isOpen]);

  useEffect(() => {
    if (!tapOpen) return;

    const handleOutside = (e: Event) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target)) return;
      if (popoverRef.current?.contains(target)) return;
      setTapOpen(false);
    };

    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
    };
  }, [tapOpen]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-label={label}
        aria-expanded={isOpen}
        onMouseEnter={() => setHoverOpen(true)}
        onMouseLeave={() => setHoverOpen(false)}
        onFocus={() => setHoverOpen(true)}
        onBlur={() => setHoverOpen(false)}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setTapOpen((prev) => !prev);
        }}
        className={`inline-flex items-center justify-center w-3.5 h-3.5 rounded-full border transition-colors align-middle shrink-0 ${
          isOpen
            ? 'border-[#00d4ff] bg-[#00d4ff]/20 text-[#00d4ff]'
            : 'border-white/25 bg-white/5 text-gray-400 hover:border-[#00d4ff]/70 hover:text-[#00d4ff]'
        } ${className}`}
      >
        <Info size={9} strokeWidth={2.5} />
      </button>

      {isOpen &&
        coords &&
        typeof document !== 'undefined' && (
          <>
            {createPortal(
              <div
                ref={popoverRef}
                role="tooltip"
                style={{
                  position: 'fixed',
                  top: coords.top,
                  left: coords.left,
                  width: Math.min(280, window.innerWidth - 16),
                  transform: coords.placement === 'top' ? 'translateY(-100%)' : 'translateY(0)',
                }}
                className="z-[4800] pointer-events-auto rounded-xl bg-[#120722]/98 border border-[#00d4ff]/40 px-3 py-2.5 text-[0.7rem] leading-relaxed text-gray-200 shadow-[0_12px_32px_rgba(0,0,0,0.65)] backdrop-blur-md space-y-1.5"
              >
                <div className="whitespace-pre-line">{text}</div>
                {(defaultText || rangeText) && (
                  <div className="pt-1 border-t border-white/10 text-[0.62rem] text-gray-400 flex flex-wrap gap-x-2.5 gap-y-0.5">
                    {defaultText && <span>Default: <span className="text-gray-200 font-medium">{defaultText}</span></span>}
                    {rangeText && <span>Range: <span className="text-gray-200 font-medium">{rangeText}</span></span>}
                  </div>
                )}
              </div>,
              document.body
            )}
          </>
        )}
    </>
  );
}
