import { useState, useRef, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Lock, MessageSquare, Send, X } from 'lucide-react';
import { ApiError, dataService } from '../services/dataService';
import type { ChatMessage, FeatureSettings } from '../types';

interface ChatProps {
  isAuthenticated: boolean;
  settings?: FeatureSettings;
  paused?: boolean;
  onNotify?: (message: string, type?: 'success' | 'info' | 'error') => void;
  onOpenProfile?: (username: string) => void;
  publicProfilesEnabled?: boolean;
}

export default function Chat({
  isAuthenticated,
  settings,
  paused = false,
  onNotify,
  onOpenProfile,
  publicProfilesEnabled = true,
}: ChatProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [inputValue, setInputValue] = useState('');
  const scrollRef = useRef<HTMLDivElement>(null);

  const isHidden = settings?.type === 'hidden';
  const isDisabled = settings?.type === 'disabled';

  useEffect(() => {
    if (isDisabled || isHidden || paused) {
      setIsOpen(false);
    }
  }, [isDisabled, isHidden, paused]);

  useEffect(() => {
    if (!isOpen || !isAuthenticated || isDisabled || isHidden || paused) return;
    let active = true;
    const load = () => {
      dataService
        .getChat()
        .then((rows) => {
          if (active) setMessages(rows);
        })
        .catch(() => {});
    };
    load();
    const timer = setInterval(load, 8000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [isOpen, isAuthenticated, isDisabled, isHidden, paused]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, isOpen]);

  if (isHidden || paused) return null;

  const handleTriggerClick = () => {
    if (isDisabled) {
      onNotify?.(settings?.unlockRequirement || 'Chat is currently disabled.', 'info');
      return;
    }
    setIsOpen(!isOpen);
  };

  const handleSend = async () => {
    if (!inputValue.trim() || !isAuthenticated || isDisabled) return;
    const body = inputValue.trim();
    setInputValue('');
    try {
      const created = await dataService.sendChat(body);
      setMessages((prev) => [...prev, created]);
    } catch (err) {
      if (
        err instanceof ApiError &&
        (err.code === 'ACCOUNT_INACTIVE' || err.code === 'INVALID_TOKEN' || err.status === 401)
      ) {
        return;
      }
      setInputValue(body);
      onNotify?.(err instanceof Error ? err.message : 'Unable to send message.', 'error');
    }
  };

  return (
    <>
      <motion.button
        whileHover={isDisabled ? undefined : { scale: 1.1 }}
        whileTap={{ scale: 0.92 }}
        onClick={handleTriggerClick}
        aria-disabled={isDisabled}
        title={isDisabled ? settings?.unlockRequirement || 'Chat disabled' : 'Global Comms'}
        className={`fixed bottom-[100px] right-5 w-12 h-12 rounded-full flex items-center justify-center z-[999] transition-colors ${
          isDisabled
            ? 'bg-[#1a1a22]/90 border border-white/15 text-gray-400 cursor-not-allowed'
            : 'bg-[#eb008b] text-white shadow-[0_0_20px_rgba(235,0,139,0.4)]'
        }`}
      >
        {isDisabled ? <Lock size={18} /> : isOpen ? <X size={20} /> : <MessageSquare size={20} />}
      </motion.button>

      <AnimatePresence>
        {isOpen && !isDisabled && (
          <motion.div
            initial={{ opacity: 0, y: 20, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 20, scale: 0.95 }}
            className="fixed bottom-[160px] right-5 left-5 md:left-auto md:w-[320px] h-[50vh] md:h-[450px] glass-card-purple backdrop-blur-md rounded-[20px] flex flex-col z-[1001] overflow-hidden"
          >
            <div className="bg-[#b500ff]/20 p-3 font-extrabold text-[0.7rem] uppercase tracking-widest flex justify-between items-center border-b border-[#b500ff]/20">
              <span>Global Comms</span>
              <div className="flex gap-1 items-center">
                <div className="w-2 h-2 rounded-full bg-[#00ff88] animate-pulse" />
                <span className="text-[0.5rem] opacity-70">LIVE</span>
              </div>
            </div>

            <div ref={scrollRef} className="flex-grow p-4 overflow-y-auto space-y-3 scrollbar-hide">
              {!isAuthenticated ? (
                <div className="h-full flex items-center justify-center text-center text-xs text-gray-400 px-4">
                  Sign in to read and post messages in SocialSurveys Global Comms.
                </div>
              ) : (
                messages.map((msg) => (
                  <div
                    key={msg.id}
                    className={`max-w-[85%] p-2 rounded-xl text-[0.75rem] ${
                      msg.isSelf ? 'glass-card-pink ml-auto' : 'glass-card mr-auto'
                    }`}
                  >
                    <div className="flex justify-between gap-4 mb-1">
                      {msg.user !== 'System' && msg.publicProfileEnabled && publicProfilesEnabled && onOpenProfile ? (
                        <button
                          type="button"
                          onClick={() => onOpenProfile(msg.user)}
                          className="font-bold text-[#eb008b] hover:text-[#00d4ff] hover:underline transition-colors cursor-pointer text-left"
                        >
                          {msg.user}
                        </button>
                      ) : (
                        <span className={`font-bold ${msg.user === 'System' ? 'text-[#00d4ff]' : 'text-[#eb008b]'}`}>
                          {msg.user}
                        </span>
                      )}
                      <span className="text-[0.6rem] opacity-40">{msg.time}</span>
                    </div>
                    <p className="text-gray-200 leading-relaxed">{msg.text}</p>
                  </div>
                ))
              )}
            </div>

            <div className="p-3 bg-[#111] border-t border-white/5 flex items-center gap-2">
              <input
                type="text"
                maxLength={280}
                disabled={!isAuthenticated}
                value={inputValue}
                onChange={(e) => setInputValue(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleSend()}
                placeholder={isAuthenticated ? 'Message...' : 'Sign in to chat'}
                className="bg-transparent border-none text-white flex-grow min-w-0 outline-none text-[0.8rem] placeholder:text-gray-600 disabled:opacity-50"
              />
              {isAuthenticated && (
                <span className="text-[0.6rem] tabular-nums text-gray-500 shrink-0">
                  {inputValue.length}/280
                </span>
              )}
              <motion.button
                whileHover={{ scale: 1.1, backgroundColor: '#b500ff' }}
                whileTap={{ scale: 0.9, backgroundColor: '#eb008b' }}
                disabled={!isAuthenticated || !inputValue.trim()}
                onClick={handleSend}
                aria-label="Send message"
                className="bg-[#eb008b] text-white p-2 rounded-lg transition-colors disabled:opacity-40 shrink-0"
              >
                <Send size={14} />
              </motion.button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
