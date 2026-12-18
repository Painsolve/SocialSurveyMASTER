import { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'motion/react';
import { X, ExternalLink, RefreshCw, ShieldCheck } from 'lucide-react';

interface SurveyModalProps {
  url: string;
  isOpen: boolean;
  onClose: () => void;
  onComplete: (status: 'success' | 'screenout' | 'quotafull' | 'closed') => void;
}

function detectStatusFromUrl(currentUrl: string, initialUrl: string): 'success' | 'screenout' | 'quotafull' | 'closed' | null {
  if (!currentUrl || currentUrl === initialUrl || currentUrl === 'about:blank') return null;
  if (currentUrl.includes('status=success') || currentUrl.includes('/success')) return 'success';
  if (currentUrl.includes('status=screenout') || currentUrl.includes('/screenout')) return 'screenout';
  if (currentUrl.includes('status=quotafull') || currentUrl.includes('/quotafull')) return 'quotafull';
  if (currentUrl.includes('status=closed') || currentUrl.includes('/closed')) return 'closed';
  return null;
}

export default function SurveyModal({ url, isOpen, onClose, onComplete }: SurveyModalProps) {
  const [loading, setLoading] = useState(true);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setLoading(true);
      setError(false);
    }
  }, [isOpen, url]);

  // Monitor the iframe URL for redirects back to our app
  useEffect(() => {
    const initialUrl = url;
    const interval = setInterval(() => {
      if (!iframeRef.current || !isOpen) return;

      try {
        const currentUrl = iframeRef.current.contentWindow?.location.href;
        const detected = currentUrl ? detectStatusFromUrl(currentUrl, initialUrl) : null;
        if (detected) {
          onComplete(detected);
          clearInterval(interval);
        }
      } catch {
        // Cross-origin error is expected while the user is on the survey site
      }
    }, 1000);

    return () => clearInterval(interval);
  }, [isOpen, onComplete, url]);

  const handleCloseClick = () => {
    try {
      const currentUrl = iframeRef.current?.contentWindow?.location.href;
      const detected = currentUrl ? detectStatusFromUrl(currentUrl, url) : null;
      if (detected) {
        onComplete(detected);
        return;
      }
    } catch {
      // Cross-origin while still on 3P survey provider: treat X as early exit / closed
    }
    onClose();
  };

  if (!isOpen || typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 z-[4700] h-[100dvh] w-screen bg-[#05010a] flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="shrink-0 bg-[#0d0517] border-b border-white/10 px-4 py-3 flex justify-between items-center gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="bg-[#eb008b]/20 p-2 rounded-lg text-[#eb008b] border border-[#eb008b]/30 shrink-0">
              <ShieldCheck size={18} />
            </div>
            <div className="min-w-0">
              <h3 className="text-white font-bold text-sm uppercase tracking-wider truncate">Secure Survey Session</h3>
              <p className="text-[0.6rem] text-gray-500 uppercase truncate">Do not refresh or close this window</p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => window.open(url, '_blank')}
              className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl text-gray-400 hover:text-white hover:bg-white/5 transition-colors"
              title="Open in new tab"
              aria-label="Open survey in new tab"
            >
              <ExternalLink size={18} />
            </button>
            <button
              type="button"
              onClick={handleCloseClick}
              aria-label="Close survey"
              className="min-w-[40px] min-h-[40px] flex items-center justify-center glass-card hover:bg-white/10 text-white rounded-xl transition-colors"
            >
              <X size={20} />
            </button>
          </div>
        </div>

        {/* Iframe Container */}
        <div className="flex-1 min-h-0 relative bg-white">
          {loading && (
            <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-[#0a0a0a]/95">
              <RefreshCw size={40} className="text-[#eb008b] animate-spin mb-4" />
              <p className="text-[#eb008b] font-bold uppercase tracking-widest text-xs">Loading Survey...</p>
            </div>
          )}

          <iframe
            ref={iframeRef}
            src={url}
            className="w-full h-full border-none"
            onLoad={() => setLoading(false)}
            onError={() => setError(true)}
            sandbox="allow-forms allow-popups allow-scripts allow-same-origin"
            title="Survey Content"
          />

          {error && (
            <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-[#0a0a0a] p-6 text-center">
              <X size={40} className="text-red-500 mb-4" />
              <h3 className="text-white font-bold mb-2">Iframe Blocked</h3>
              <p className="text-gray-400 text-sm mb-6">This survey provider does not allow in-app viewing for security reasons.</p>
              <button
                type="button"
                onClick={() => window.open(url, '_blank')}
                className="bg-[#eb008b]/80 hover:bg-[#eb008b] text-white px-8 py-3 rounded-2xl font-bold uppercase tracking-widest text-xs border border-white/10"
              >
                Open in New Tab
              </button>
            </div>
          )}
        </div>

        {/* Footer Info */}
        <div className="shrink-0 bg-[#0d0517] p-2.5 text-center border-t border-white/10">
          <p className="text-[0.6rem] text-gray-500 uppercase tracking-widest">
            SocialSurveys Verification Active • Intercepting Redirects
          </p>
        </div>
      </motion.div>
    </AnimatePresence>,
    document.body
  );
}
