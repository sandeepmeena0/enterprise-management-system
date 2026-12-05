import React, { useEffect } from 'react';
import { Phone, PhoneOff, Radio, Lock } from 'lucide-react';
import { ringtoneService } from '../../utils/ringtoneService';

/**
 * @file IncomingCallModal.jsx
 * @description WhatsApp-Style Incoming Live Voice Call Modal.
 * Displays targeted incoming call notification with concentric pulse waves,
 * caller identity card, ringtone playback, and instant Accept / Decline actions.
 */
export const IncomingCallModal = ({
  incomingCall,
  onAccept,
  onDecline
}) => {
  // Keyboard accessibility: Enter = Accept, Escape = Decline
  useEffect(() => {
    if (!incomingCall) return;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onDecline();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        ringtoneService.unlock();
        onAccept();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [incomingCall, onAccept, onDecline]);

  if (!incomingCall) return null;

  const { caller, isChannel, channelName, callMode } = incomingCall;
  const callerName = caller?.name || 'Colleague';
  const callerAvatar = caller?.avatar || 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=100';
  const callerRole = caller?.role || 'Team Member';
  const formattedChannel = channelName ? (String(channelName).startsWith('#') ? channelName : `#${channelName}`) : '#group';

  return (
    <div className="fixed top-4 right-4 z-[9999] w-[340px] max-w-[calc(100vw-2rem)] pointer-events-auto animate-fadeIn select-none">
      <div className="rounded-2xl bg-white dark:bg-[#111c35] border-2 border-emerald-500/70 dark:border-emerald-500/60 shadow-2xl shadow-slate-950/30 p-3.5 relative overflow-hidden">
        {/* Top Call Type Pill */}
        <div className="flex items-center justify-between gap-2 mb-2.5">
          <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/80 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/80 text-[10.5px] font-extrabold">
            <Radio size={11} className="text-emerald-500 animate-pulse" />
            <span className="truncate max-w-[200px]">
              {isChannel
                ? `${formattedChannel} • ${callMode === 'video' ? 'Video Call' : 'Group Call'}`
                : `Incoming ${callMode === 'video' ? 'Video' : 'Voice'} Call`}
            </span>
          </div>
          <span className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 animate-pulse">
            Ringing...
          </span>
        </div>

        {/* Caller Row + Compact Non-Blocking Controls */}
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="relative shrink-0">
              <span className="absolute -inset-1 rounded-full bg-emerald-500/25 animate-ping" />
              <img
                src={callerAvatar}
                alt={callerName}
                className="w-11 h-11 rounded-full object-cover border-2 border-emerald-500 relative z-10"
              />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-black text-slate-900 dark:text-slate-100 truncate m-0">
                {callerName}
              </h2>
              <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 truncate m-0">
                {isChannel ? `Started call in ${formattedChannel}` : callerRole}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onDecline}
              className="w-10 h-10 rounded-full bg-rose-500 hover:bg-rose-600 active:scale-95 text-white flex items-center justify-center cursor-pointer border-0 shadow-md shadow-rose-500/30 transition-all"
              title="Decline / Dismiss (Esc)"
            >
              <PhoneOff size={17} />
            </button>
            <button
              type="button"
              onClick={() => {
                ringtoneService.unlock();
                onAccept();
              }}
              className="w-10 h-10 rounded-full bg-emerald-500 hover:bg-emerald-600 active:scale-95 text-white flex items-center justify-center cursor-pointer border-0 shadow-md shadow-emerald-500/30 transition-all animate-bounce"
              title="Accept Call (Enter)"
            >
              <Phone size={17} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
