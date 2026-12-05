import React, { useState, useEffect, useRef } from 'react';
import {
  Mic,
  MicOff,
  Video,
  VideoOff,
  Monitor,
  MonitorOff,
  Volume2,
  VolumeX,
  Phone,
  PhoneOff,
  Users,
  Radio,
  Lock,
  Maximize2,
  Minimize2
} from 'lucide-react';
import { useUserShiftStatus } from '../../utils/useUserShiftStatus';
import { useCallAndScreen } from '../../../../shared/context/CallAndScreenContext';
import { isSocketConnected } from '../../../../shared/services/socketService';

const StreamVideo = ({ stream, muted = false, className = '' }) => {
  const videoRef = useRef(null);
  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    if (el.srcObject !== stream) {
      el.srcObject = stream || null;
    }
    if (stream) {
      el.play().catch(() => {});
    }
  }, [stream]);

  return (
    <video
      ref={videoRef}
      autoPlay
      playsInline
      muted={muted}
      className={className}
    />
  );
};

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
    isCameraOn,
    isCallScreenSharing,
    localVideoStream,
    callScreenStream,
    remoteVideoStreams,
    isSpeaking,
    callDuration,
    isCallTimerRunning,
    huddleMembers: activeCallMembers,
    liveHuddlesByConv,
    activeCallConv,
    activeCallPartner,
    startCall,
    cancelCall,
    endCall,
    toggleMute,
    toggleDeafen,
    toggleCamera,
    toggleCallScreenShare
  } = useCallAndScreen();

  const [isStageExpanded, setIsStageExpanded] = useState(false);
  const [isTheaterMode, setIsTheaterMode] = useState(false);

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

  // Listen for Header Call/Huddle/Video trigger button
  useEffect(() => {
    const handleTriggerCall = async (e) => {
      if (e.detail?.conversationId && e.detail.conversationId !== activeConv?.id) return;
      const mode = e.detail?.callMode || 'audio';
      if (callState === 'idle') {
        if (mode === 'video') setIsStageExpanded(true);
        await startCall({ activeConv, activePartner, partnerShiftState, isChannel, callMode: mode });
      }
    };
    window.addEventListener('ems_trigger_voice_call', handleTriggerCall);
    return () => window.removeEventListener('ems_trigger_voice_call', handleTriggerCall);
  }, [activeConv, activePartner, partnerShiftState, isChannel, callState, startCall]);

  const partnerIsClockedIn = Boolean(partnerShiftState?.isClockedIn);
  const partnerIsOnBreak = Boolean(partnerShiftState?.isOnBreak);
  const canICall = isClockedIn && !isOnBreak;

  const isCallForThisConv = Boolean(activeCallConv?.id && activeConv?.id && String(activeCallConv.id) === String(activeConv.id));
  const socketConvMembers = activeConv?.id ? (liveHuddlesByConv?.[String(activeConv.id)] || []) : [];
  // When connected to real-time socket, server huddle state is authoritative (never fall back to stale localStorage)
  const effectiveIdleMembers = isSocketConnected() ? socketConvMembers : (socketConvMembers.length > 0 ? socketConvMembers : storedHuddleMembers);
  // Always show activeCallMembers while in a call (even when user switches to another DM or group chat!)
  const displayMembers = callState !== 'idle' ? activeCallMembers : effectiveIdleMembers;

  const hasRemoteVideo = Object.keys(remoteVideoStreams || {}).length > 0;
  useEffect(() => {
    if (callState === 'connected' && (isCameraOn || isCallScreenSharing || hasRemoteVideo)) {
      setIsStageExpanded(true);
    }
    if (callState === 'idle') {
      setIsStageExpanded(false);
      setIsTheaterMode(false);
    }
  }, [callState, isCameraOn, isCallScreenSharing, hasRemoteVideo]);

  // Hide idle bar when no call or channel huddle is active (header Huddle/Call button handles starting)
  if (callState === 'idle' && !(isChannel && effectiveIdleMembers.length > 0)) {
    return null;
  }

  const displayPartner = activeCallPartner || activePartner;
  const displayIsChannel = callState !== 'idle' ? Boolean(activeCallConv?.type === 'channel') : isChannel;
  const rawGroupName = callState !== 'idle'
    ? (activeCallConv?.channelName || activeCallConv?.name || 'Group')
    : (activeConv?.channelName || activeConv?.name || 'Group');
  const displayGroupName = String(rawGroupName).startsWith('#') ? rawGroupName : `#${rawGroupName}`;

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
        /* ── 2. Call Connected & Unified Audio/Video/Screen Share Stage ── */
        <div className="flex flex-col border-l-4 border-l-emerald-500 animate-fadeIn">
          <div className="p-2 sm:p-2.5 px-3 sm:px-5 flex items-center justify-between flex-wrap gap-2 bg-gradient-to-r from-emerald-500/10 via-teal-500/10 to-blue-500/10">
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
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-extrabold text-[12.5px] text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                    <Radio size={14} className="text-emerald-500 animate-pulse shrink-0" />
                    <span>
                      {displayIsChannel
                        ? `${displayGroupName} (${displayMembers.length} joined)`
                        : `Live Call${displayPartner?.name ? ` • ${displayPartner.name}` : ''}`}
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
                    ? 'Members of this group can join anytime'
                    : isMuted
                      ? 'Mic Off • You can hear others'
                      : isSpeaking
                        ? 'You are speaking...'
                        : 'Live Audio & Video Ready'}
                </div>
              </div>
            </div>

            {/* Individual Call Controls (Mic, Camera, Screen Share, Deafen, Stage Toggle, End) */}
            <div className="flex items-center gap-1.5 flex-wrap shrink-0">
              <button
                type="button"
                onClick={toggleMute}
                className={`p-1.5 px-2.5 rounded-lg font-bold flex items-center gap-1 cursor-pointer transition-colors border ${
                  isMuted
                    ? 'bg-rose-100 dark:bg-rose-950 text-rose-700 dark:text-rose-300 border-rose-300 dark:border-rose-800'
                    : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700 hover:bg-slate-100'
                }`}
                title={isMuted ? 'Turn Mic On' : 'Mute Mic'}
              >
                {isMuted ? <MicOff size={14} /> : <Mic size={14} className="text-emerald-600" />}
                <span className="hidden sm:inline text-[11px]">{isMuted ? 'Mic Off' : 'Mic On'}</span>
              </button>

              <button
                type="button"
                onClick={toggleCamera}
                className={`p-1.5 px-2.5 rounded-lg font-bold flex items-center gap-1 cursor-pointer transition-colors border ${
                  isCameraOn
                    ? 'bg-indigo-600 text-white border-indigo-700'
                    : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700 hover:bg-slate-100'
                }`}
                title={isCameraOn ? 'Turn Camera Off' : 'Turn Camera On'}
              >
                {isCameraOn ? <Video size={14} /> : <VideoOff size={14} />}
                <span className="hidden sm:inline text-[11px]">{isCameraOn ? 'Cam On' : 'Cam Off'}</span>
              </button>

              <button
                type="button"
                onClick={toggleCallScreenShare}
                className={`p-1.5 px-2.5 rounded-lg font-bold flex items-center gap-1 cursor-pointer transition-colors border ${
                  isCallScreenSharing
                    ? 'bg-blue-600 text-white border-blue-700'
                    : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700 hover:bg-slate-100'
                }`}
                title={isCallScreenSharing ? 'Stop Screen Share' : 'Share Screen in Call'}
              >
                {isCallScreenSharing ? <MonitorOff size={14} /> : <Monitor size={14} />}
                <span className="hidden md:inline text-[11px]">{isCallScreenSharing ? 'Stop Share' : 'Share'}</span>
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
                onClick={() => {
                  if (!isStageExpanded) setIsStageExpanded(true);
                  setIsTheaterMode(prev => !prev);
                }}
                className={`p-1.5 px-2 rounded-lg cursor-pointer transition-colors border flex items-center gap-1 ${
                  isTheaterMode
                    ? 'bg-blue-600 text-white border-blue-700'
                    : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700 hover:bg-slate-100'
                }`}
                title={isTheaterMode ? 'Exit Fullscreen Stage' : 'Fullscreen Video & Screen Stage'}
              >
                <Maximize2 size={13} />
                <span className="hidden lg:inline text-[11px]">{isTheaterMode ? 'Exit FS' : 'Fullscreen'}</span>
              </button>

              <button
                type="button"
                onClick={() => setIsStageExpanded(prev => !prev)}
                className="p-1.5 px-2 rounded-lg cursor-pointer transition-colors border bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700 hover:bg-slate-100"
                title={isStageExpanded ? 'Collapse Meeting Stage' : 'Expand Participant Grid'}
              >
                {isStageExpanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
              </button>

              <button
                type="button"
                onClick={endCall}
                className="p-1.5 px-3 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold flex items-center gap-1.5 cursor-pointer border-0 shadow-md shadow-rose-600/30 transition-transform active:scale-95"
                title={displayIsChannel ? 'Leave Group Call' : 'End Call'}
              >
                <PhoneOff size={13} />
                <span className="text-[11px]">{displayIsChannel ? 'Leave' : 'End'}</span>
              </button>
            </div>
          </div>

          {/* Expandable Meeting Stage: Screen Share Spotlight + Dynamic Participant Grid */}
          {isStageExpanded && (() => {
            const remoteScreenShares = displayMembers
              .filter(member => {
                const isSelf = String(member.id) === String(currentUser?._id || currentUser?.id || currentUser?.employeeCode || 'me');
                if (isSelf || !member.isScreenSharing || !member.socketId) return false;
                const peerStreams = remoteVideoStreams?.[member.socketId] || [];
                return peerStreams.length > 0;
              })
              .map(member => {
                const peerStreams = remoteVideoStreams?.[member.socketId] || [];
                // When both camera and screen are active, the newest stream is screen (or only stream if camera is off)
                const screenStream = member.isCameraOn && peerStreams.length > 1
                  ? peerStreams[peerStreams.length - 1]
                  : peerStreams[0];
                return { member, screenStream };
              })
              .filter(item => Boolean(item.screenStream));

            const gridColsClass =
              displayMembers.length <= 1
                ? 'grid-cols-1 max-w-md mx-auto w-full'
                : displayMembers.length === 2
                  ? 'grid-cols-1 sm:grid-cols-2'
                  : displayMembers.length <= 4
                    ? 'grid-cols-2'
                    : displayMembers.length <= 6
                      ? 'grid-cols-2 sm:grid-cols-3'
                      : 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-4';

            return (
              <div
                className={
                  isTheaterMode
                    ? 'fixed inset-0 z-[1060] bg-slate-950 text-white flex flex-col justify-between p-4 sm:p-6 overflow-y-auto animate-fadeIn'
                    : 'p-3 bg-slate-900 text-white border-t border-slate-800 flex flex-col gap-3 max-h-[560px] overflow-y-auto'
                }
              >
                {isTheaterMode && (
                  <div className="flex items-center justify-between gap-3 pb-3 mb-3 border-b border-slate-800 shrink-0">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Radio size={15} className="text-emerald-400 animate-pulse shrink-0" />
                      <span className="font-extrabold text-sm truncate">
                        {displayIsChannel ? `${displayGroupName} (${displayMembers.length} joined)` : `Live Call${displayPartner?.name ? ` • ${displayPartner.name}` : ''}`}
                      </span>
                      {isCallTimerRunning && (
                        <span className="text-xs font-mono font-black px-2 py-0.5 rounded-md bg-emerald-500 text-white">
                          {formatDigitalTimer(callDuration)}
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => setIsTheaterMode(false)}
                      className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold border border-slate-700 cursor-pointer flex items-center gap-1.5"
                    >
                      <Minimize2 size={14} />
                      <span>Exit Fullscreen</span>
                    </button>
                  </div>
                )}

                <div className={`flex flex-col gap-3 ${isTheaterMode ? 'flex-1 justify-center' : ''}`}>
                  {/* Screen Share Spotlight (Local or Active Remote Screen Share — always above participant grid) */}
                  {(isCallScreenSharing && callScreenStream) && (
                    <div className="rounded-xl overflow-hidden border border-blue-500/60 bg-black relative shrink-0 group">
                      <div className="absolute top-2.5 left-2.5 z-10 px-2.5 py-1 rounded-md bg-blue-600/90 text-[11px] font-bold flex items-center gap-1.5 shadow">
                        <Monitor size={12} /> You are sharing your screen
                      </div>
                      <button
                        type="button"
                        onClick={() => setIsTheaterMode(prev => !prev)}
                        className="absolute top-2.5 right-2.5 z-10 px-2.5 py-1 rounded-md bg-slate-900/80 hover:bg-slate-800 text-white text-[10.5px] font-bold border border-slate-700 cursor-pointer flex items-center gap-1"
                        title={isTheaterMode ? 'Exit Fullscreen' : 'Enlarge Screen'}
                      >
                        {isTheaterMode ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
                        <span>{isTheaterMode ? 'Compact' : 'Enlarge'}</span>
                      </button>
                      <StreamVideo
                        stream={callScreenStream}
                        muted
                        className={`w-full object-contain mx-auto ${isTheaterMode ? 'max-h-[65vh]' : 'max-h-[320px]'}`}
                      />
                    </div>
                  )}

                  {remoteScreenShares.map(({ member, screenStream }) => (
                    <div key={`screen_${member.socketId || member.id}`} className="rounded-xl overflow-hidden border border-blue-500/60 bg-black relative shrink-0 group">
                      <div className="absolute top-2.5 left-2.5 z-10 px-2.5 py-1 rounded-md bg-blue-600/90 text-[11px] font-bold flex items-center gap-1.5 shadow">
                        <Monitor size={12} /> {member.name}&apos;s Screen
                      </div>
                      <button
                        type="button"
                        onClick={() => setIsTheaterMode(prev => !prev)}
                        className="absolute top-2.5 right-2.5 z-10 px-2.5 py-1 rounded-md bg-slate-900/80 hover:bg-slate-800 text-white text-[10.5px] font-bold border border-slate-700 cursor-pointer flex items-center gap-1"
                        title={isTheaterMode ? 'Exit Fullscreen' : 'Enlarge Screen'}
                      >
                        {isTheaterMode ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
                        <span>{isTheaterMode ? 'Compact' : 'Enlarge'}</span>
                      </button>
                      <StreamVideo
                        stream={screenStream}
                        className={`w-full object-contain mx-auto ${isTheaterMode ? 'max-h-[65vh]' : 'max-h-[320px]'}`}
                      />
                    </div>
                  ))}

                  {/* Dynamic Participant Grid (auto-arranges for 1, 2, 4, 6, 8+ members) */}
                  <div className={`grid ${gridColsClass} gap-2.5`}>
                    {displayMembers.map((member) => {
                      const isSelf = String(member.id) === String(currentUser?._id || currentUser?.id || currentUser?.employeeCode || 'me');
                      const peerStreams = !isSelf && member.socketId ? (remoteVideoStreams?.[member.socketId] || []) : [];
                      const primaryStream = isSelf
                        ? localVideoStream
                        : (member.isCameraOn ? (peerStreams[0] || null) : null);
                      const memberMuted = isSelf ? isMuted : Boolean(member.isMuted);
                      const memberCam = isSelf ? isCameraOn : Boolean(member.isCameraOn && primaryStream);
                      const memberScreen = isSelf ? isCallScreenSharing : Boolean(member.isScreenSharing);

                      return (
                        <div
                          key={member.socketId || member.id}
                          className={`relative rounded-xl overflow-hidden bg-slate-800 border ${isTheaterMode ? 'min-h-[210px]' : 'min-h-[155px]'} flex flex-col items-center justify-between p-2 ${
                            isSelf && isSpeaking && !memberMuted
                              ? 'border-emerald-400 ring-2 ring-emerald-500/40'
                              : 'border-slate-700'
                          }`}
                        >
                          <div className="w-full flex-1 flex items-center justify-center overflow-hidden rounded-lg bg-slate-900/60">
                            {memberCam && primaryStream ? (
                              <StreamVideo
                                stream={primaryStream}
                                muted={isSelf}
                                className={`w-full object-cover rounded-lg ${isTheaterMode ? 'h-[200px]' : 'h-[145px]'}`}
                              />
                            ) : (
                              <div className="flex flex-col items-center justify-center py-4 gap-1.5">
                                <img
                                  src={member.avatar || 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=100'}
                                  alt={member.name}
                                  className={`${isTheaterMode ? 'w-16 h-16' : 'w-14 h-14'} rounded-full object-cover border-2 border-slate-600`}
                                />
                              </div>
                            )}
                          </div>

                          {/* Name & Live Mic/Cam/Screen Status Overlay */}
                          <div className="mt-1.5 w-full flex items-center justify-between gap-1 px-1 text-[11px]">
                            <span className="font-bold truncate text-slate-100">
                              {member.name}{isSelf ? ' (You)' : ''}
                            </span>
                            <div className="flex items-center gap-1 shrink-0">
                              {memberScreen && (
                                <span className="p-0.5 rounded bg-blue-600 text-white" title="Sharing Screen">
                                  <Monitor size={10} />
                                </span>
                              )}
                              <span
                                className={`p-0.5 rounded ${memberMuted ? 'bg-rose-600/80 text-white' : 'bg-emerald-600/80 text-white'}`}
                                title={memberMuted ? 'Mic Off' : 'Mic On'}
                              >
                                {memberMuted ? <MicOff size={10} /> : <Mic size={10} />}
                              </span>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {isTheaterMode && (
                  <div className="pt-4 mt-4 border-t border-slate-800 flex items-center justify-center gap-2.5 flex-wrap shrink-0">
                    <button
                      type="button"
                      onClick={toggleMute}
                      className={`px-3.5 py-2 rounded-xl font-bold text-xs flex items-center gap-1.5 cursor-pointer border ${
                        isMuted ? 'bg-rose-600 text-white border-rose-500' : 'bg-slate-800 hover:bg-slate-700 text-white border-slate-700'
                      }`}
                    >
                      {isMuted ? <MicOff size={15} /> : <Mic size={15} className="text-emerald-400" />}
                      <span>{isMuted ? 'Mic Off' : 'Mic On'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={toggleCamera}
                      className={`px-3.5 py-2 rounded-xl font-bold text-xs flex items-center gap-1.5 cursor-pointer border ${
                        isCameraOn ? 'bg-indigo-600 text-white border-indigo-500' : 'bg-slate-800 hover:bg-slate-700 text-white border-slate-700'
                      }`}
                    >
                      {isCameraOn ? <Video size={15} /> : <VideoOff size={15} />}
                      <span>{isCameraOn ? 'Cam On' : 'Cam Off'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={toggleCallScreenShare}
                      className={`px-3.5 py-2 rounded-xl font-bold text-xs flex items-center gap-1.5 cursor-pointer border ${
                        isCallScreenSharing ? 'bg-blue-600 text-white border-blue-500' : 'bg-slate-800 hover:bg-slate-700 text-white border-slate-700'
                      }`}
                    >
                      {isCallScreenSharing ? <MonitorOff size={15} /> : <Monitor size={15} />}
                      <span>{isCallScreenSharing ? 'Stop Share' : 'Share Screen'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={toggleDeafen}
                      className={`px-3 py-2 rounded-xl font-bold text-xs flex items-center gap-1.5 cursor-pointer border ${
                        isDeafened ? 'bg-amber-600 text-white border-amber-500' : 'bg-slate-800 hover:bg-slate-700 text-white border-slate-700'
                      }`}
                    >
                      {isDeafened ? <VolumeX size={15} /> : <Volume2 size={15} />}
                    </button>
                    <button
                      type="button"
                      onClick={() => { setIsTheaterMode(false); endCall(); }}
                      className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs flex items-center gap-1.5 cursor-pointer border-0"
                    >
                      <PhoneOff size={15} />
                      <span>{displayIsChannel ? 'Leave Call' : 'End Call'}</span>
                    </button>
                  </div>
                )}
              </div>
            );
          })()}
        </div>
      ) : (
        /* ── 3. Channel Huddle Active Banner (Idle user can join) ── */
        <div className="p-2 px-3 sm:px-5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            {canICall ? (
              <span className="inline-flex items-center gap-1.5 text-[11.5px] font-bold text-emerald-600 dark:text-emerald-400">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse shrink-0" />
                <span>
                  {displayGroupName} — Live Call ({effectiveIdleMembers.length} in call) • {effectiveIdleMembers.map(m => m.name || 'Member').join(', ')}
                </span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-[11.5px] font-bold text-amber-600 dark:text-amber-400">
                <Lock size={13} className="shrink-0" />
                <span>Clock into your shift to join Group Call</span>
              </span>
            )}
          </div>

          <div>
            <button
              type="button"
              onClick={() => startCall({ activeConv, activePartner, partnerShiftState, isChannel })}
              disabled={!canICall || callState !== 'idle' || (!isChannel && (!partnerIsClockedIn || partnerIsOnBreak))}
              title={callState !== 'idle' ? 'Finish your current call before joining another' : 'Join active group call (starts muted)'}
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg font-bold text-[11.5px] transition-all border ${
                canICall && callState === 'idle' && (isChannel || (partnerIsClockedIn && !partnerIsOnBreak))
                  ? 'bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white cursor-pointer shadow-md shadow-emerald-600/30 border-transparent animate-pulse hover:scale-102'
                  : 'bg-slate-200/70 dark:bg-slate-800 text-slate-400 border-slate-300 dark:border-slate-700 cursor-not-allowed opacity-75'
              }`}
            >
              <Phone size={13} />
              <span>Join Group Call</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
