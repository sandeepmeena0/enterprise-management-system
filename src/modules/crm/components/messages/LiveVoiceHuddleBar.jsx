import React, { useState, useEffect } from 'react';
import {
  Mic,
  MicOff,
  Volume2,
  VolumeX,
  Phone,
  PhoneOff,
  Users,
  Radio,
  Lock,
  Coffee
} from 'lucide-react';
import { useUserShiftStatus } from '../../utils/useUserShiftStatus';
import { useCallAndScreen } from '../../../../shared/context/CallAndScreenContext';

const formatDigitalTimer = (secs) => {
  const m = Math.floor(secs / 60);
  const s = Math.floor(secs % 60);
  return `${m < 10 ? '0' : ''}${m}:${s < 10 ? '0' : ''}${s}`;
};

/**
 * @file LiveVoiceHuddleBar.jsx
 * @description Thin UI bar for active Voice Calls & Channel Huddles, backed by global CallAndScreenContext
 * so calls persist seamlessly across CRM tab switches just like Google Meet.
 */
export const LiveVoiceHuddleBar = ({
  activeConv,
  currentUser,
  activePartner,
  partnerShiftState,
  isChannel
}) => {
  const { isClockedIn, isOnBreak } = useUserShiftStatus(currentUser);
  const {
    callState,
    isMuted,
    isDeafened,
    isSpeaking,
    callDuration,
    isCallTimerRunning,
    huddleMembers: activeCallMembers,
    activeCallConv,
    activeCallPartner,
    startCall,
    cancelCall,
    endCall,
    toggleMute,
    toggleDeafen
  } = useCallAndScreen();

  const huddleKey = activeConv?.id ? `ems_huddle_${activeConv.id}` : null;
  const [storedHuddleMembers, setStoredHuddleMembers] = useState([]);

  // Sync active channel huddle participants from localStorage when idle
  useEffect(() => {
    if (!huddleKey || typeof localStorage === 'undefined') {
      setStoredHuddleMembers([]);
      return;
    }
    const syncHuddle = () => {
      try {
        const raw = localStorage.getItem(huddleKey);
        if (raw) {
          const list = JSON.parse(raw);
          setStoredHuddleMembers(Array.isArray(list) ? list : []);
        } else {
          setStoredHuddleMembers([]);
        }
      } catch (_) {
        setStoredHuddleMembers([]);
      }
    };

    syncHuddle();
    const handleStorageChange = (e) => {
      if (!e.detail || e.detail.key === huddleKey) syncHuddle();
    };
    const handleNativeStorage = (e) => {
      if (!e.key || e.key === huddleKey) syncHuddle();
    };
    window.addEventListener('hrms_storage_change', handleStorageChange);
    window.addEventListener('storage', handleNativeStorage);
    return () => {
      window.removeEventListener('hrms_storage_change', handleStorageChange);
      window.removeEventListener('storage', handleNativeStorage);
    };
  }, [huddleKey]);

  // Listen for Header Call/Huddle trigger button
  useEffect(() => {
    const handleTriggerCall = (e) => {
      if (e.detail?.conversationId && e.detail.conversationId !== activeConv?.id) return;
      if (callState === 'idle') {
        startCall({ activeConv, activePartner, partnerShiftState, isChannel });
      }
    };
    window.addEventListener('ems_trigger_voice_call', handleTriggerCall);
    return () => window.removeEventListener('ems_trigger_voice_call', handleTriggerCall);
  }, [activeConv, activePartner, partnerShiftState, isChannel, callState, startCall]);

  const partnerIsClockedIn = Boolean(partnerShiftState?.isClockedIn);
  const partnerIsOnBreak = Boolean(partnerShiftState?.isOnBreak);
  const canICall = isClockedIn && !isOnBreak;

  const isCallForThisConv = Boolean(activeCallConv?.id && activeConv?.id && String(activeCallConv.id) === String(activeConv.id));
  const displayMembers = callState !== 'idle' && isCallForThisConv ? activeCallMembers : storedHuddleMembers;

  // Hide idle bar when no call or channel huddle is active (header Huddle/Call button handles starting)
  if (callState === 'idle' && !(isChannel && storedHuddleMembers.length > 0)) {
    return null;
  }

  const displayPartner = activeCallPartner || activePartner;
  const displayIsChannel = callState !== 'idle' ? Boolean(activeCallConv?.type === 'channel') : isChannel;

  return (
    <div className="shrink-0 border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/90 dark:bg-[#0c1427]/90 text-xs transition-all">
      {/* ── 1. Outgoing Ringing State (Calling Partner — NO timer until answered) ── */}
      {callState === 'outgoing_ringing' ? (
        <div className="p-2 sm:p-2.5 px-3 sm:px-5 flex items-center justify-between gap-3 bg-gradient-to-r from-blue-500/10 via-indigo-500/10 to-purple-500/10 border-l-4 border-l-blue-500 animate-fadeIn">
          <div className="flex items-center gap-3 min-w-0">
            <div className="relative shrink-0">
              <span className="absolute -inset-1 rounded-full bg-blue-500/30 animate-ping" />
              <img
                src={displayPartner?.avatar || 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=100'}
                alt={displayPartner?.name}
                className="w-8 h-8 rounded-full object-cover border-2 border-blue-500 shadow-sm relative z-10"
              />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-extrabold text-[12.5px] text-slate-900 dark:text-slate-100 truncate">
                  Calling {displayPartner?.name || 'Colleague'}...
                </span>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-blue-100 dark:bg-blue-950 text-blue-700 dark:text-sky-300 animate-pulse">
                  Ringing 📞
                </span>
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                Waiting for answer • Timer will start once recipient picks up
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => cancelCall(false)}
            className="p-1.5 px-3 rounded-lg bg-rose-500 hover:bg-rose-600 text-white font-bold flex items-center gap-1.5 cursor-pointer border-0 shadow-sm transition-transform active:scale-95 shrink-0"
            title="Cancel Call"
          >
            <PhoneOff size={13} />
            <span className="text-[11px]">Cancel</span>
          </button>
        </div>
      ) : callState === 'connected' ? (
        /* ── 2. Call Connected & Live WebRTC Stream Active ── */
        <div className="p-2 sm:p-2.5 px-3 sm:px-5 flex items-center justify-between gap-3 bg-gradient-to-r from-emerald-500/10 via-teal-500/10 to-blue-500/10 border-l-4 border-l-emerald-500 animate-fadeIn">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            <div className="flex items-center -space-x-2 shrink-0">
              <img
                src={currentUser?.avatar || 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=100'}
                alt={currentUser?.name}
                className={`w-8 h-8 rounded-full object-cover ring-2 ${
                  isSpeaking ? 'ring-emerald-500 scale-105' : 'ring-slate-300 dark:ring-slate-700'
                }`}
              />
              {!displayIsChannel && displayPartner && (
                <img
                  src={displayPartner?.avatar || 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=100'}
                  alt={displayPartner?.name}
                  className="w-8 h-8 rounded-full object-cover ring-2 ring-emerald-500"
                />
              )}
            </div>

            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-extrabold text-[12.5px] text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                  <Radio size={14} className="text-emerald-500 animate-pulse shrink-0" />
                  <span>
                    {displayIsChannel
                      ? `Group Voice Huddle (${displayMembers.length})`
                      : `Live Voice Call${displayPartner?.name ? ` • ${displayPartner.name}` : ''}`}
                  </span>
                </span>
                {isCallTimerRunning ? (
                  <span className="text-[11px] font-mono font-black px-2 py-0.5 rounded-md bg-emerald-500 text-white shadow-xs">
                    {formatDigitalTimer(callDuration)}
                  </span>
                ) : (
                  <span className="text-[10.5px] font-bold px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-400/30 animate-pulse">
                    Waiting for teammates...
                  </span>
                )}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {!isCallTimerRunning
                  ? 'No one else has joined yet — call timer starts when someone joins'
                  : isMuted
                    ? 'Microphone Muted'
                    : isSpeaking
                      ? 'You are speaking...'
                      : 'Live 2-Way Audio Stream Active'}
              </div>
            </div>
          </div>

          {/* Call Controls */}
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={toggleMute}
              className={`p-1.5 px-2.5 rounded-lg font-bold flex items-center gap-1 cursor-pointer transition-colors border ${
                isMuted
                  ? 'bg-rose-100 dark:bg-rose-950 text-rose-700 dark:text-rose-300 border-rose-300 dark:border-rose-800'
                  : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700 hover:bg-slate-100'
              }`}
              title={isMuted ? 'Unmute microphone' : 'Mute microphone'}
            >
              {isMuted ? <MicOff size={14} /> : <Mic size={14} className="text-emerald-600" />}
              <span className="hidden sm:inline text-[11px]">{isMuted ? 'Unmute' : 'Mute'}</span>
            </button>

            <button
              type="button"
              onClick={toggleDeafen}
              className={`p-1.5 px-2 rounded-lg cursor-pointer transition-colors border ${
                isDeafened
                  ? 'bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-300 border-amber-300 dark:border-amber-800'
                  : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700 hover:bg-slate-100'
              }`}
              title={isDeafened ? 'Undeafen speakers' : 'Deafen (mute incoming audio)'}
            >
              {isDeafened ? <VolumeX size={14} /> : <Volume2 size={14} />}
            </button>

            <button
              type="button"
              onClick={endCall}
              className="p-1.5 px-3 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold flex items-center gap-1.5 cursor-pointer border-0 shadow-md shadow-rose-600/30 transition-transform active:scale-95"
              title="End Voice Call"
            >
              <PhoneOff size={13} />
              <span className="text-[11px]">End Call</span>
            </button>
          </div>
        </div>
      ) : (
        /* ── 3. Channel Huddle Active Banner (Idle user can join) ── */
        <div className="p-2 px-3 sm:px-5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            {canICall ? (
              <span className="inline-flex items-center gap-1.5 text-[11.5px] font-bold text-emerald-600 dark:text-emerald-400">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse shrink-0" />
                <span>
                  Channel Huddle Active ({storedHuddleMembers.length} member{storedHuddleMembers.length > 1 ? 's' : ''} in call) • {storedHuddleMembers.map(m => m.name || 'Member').join(', ')}
                </span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-[11.5px] font-bold text-amber-600 dark:text-amber-400">
                <Lock size={13} className="shrink-0" />
                <span>Clock into your shift to join Voice Huddle</span>
              </span>
            )}
          </div>

          <div>
            <button
              type="button"
              onClick={() => startCall({ activeConv, activePartner, partnerShiftState, isChannel })}
              disabled={!canICall || (!isChannel && (!partnerIsClockedIn || partnerIsOnBreak))}
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg font-bold text-[11.5px] transition-all border ${
                canICall && (isChannel || (partnerIsClockedIn && !partnerIsOnBreak))
                  ? 'bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white cursor-pointer shadow-md shadow-emerald-600/30 border-transparent animate-pulse hover:scale-102'
                  : 'bg-slate-200/70 dark:bg-slate-800 text-slate-400 border-slate-300 dark:border-slate-700 cursor-not-allowed opacity-75'
              }`}
            >
              <Phone size={13} />
              <span>Join Voice Huddle</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
