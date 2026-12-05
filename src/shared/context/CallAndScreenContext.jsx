import React, { createContext, useContext, useState, useRef, useEffect, useCallback } from 'react';
import { useAuth } from './AuthContext';
import { useCRM } from './CRMContext';
import { useHR } from '../../modules/hr/context/HRContext';
import { useToast } from './ToastContext';
import { useUserShiftStatus } from '../../modules/crm/utils/useUserShiftStatus';
import { emitSocketEvent, subscribeSocketEvent, isSocketConnected, getSocket } from '../services/socketService';
import { ringtoneService } from '../../modules/crm/utils/ringtoneService';
import { canScreenShare } from '../utils/permissionUtils';
import { RTC_CONFIG } from '../config/rtcConfig';

const formatCallDuration = (secs) => {
  const m = Math.floor(secs / 60);
  const s = Math.floor(secs % 60);
  return m > 0 ? `${m}m ${s}s` : `${s}s`;
};

const getDmPartner = (conv, currentUser, employees = []) => {
  if (!conv || conv.type === 'channel') return null;
  const myId = String(currentUser?._id || currentUser?.id || '');
  const myCode = String(currentUser?.employeeCode || '').toUpperCase();
  const otherId = (conv.participants || []).find(p => String(p) !== myId && String(p).toUpperCase() !== myCode);
  return employees.find(e =>
    String(e._id) === String(otherId) ||
    String(e.id) === String(otherId) ||
    String(e.employeeCode || '').toUpperCase() === String(otherId || '').toUpperCase()
  ) || (conv.participantName ? {
    _id: otherId,
    name: conv.participantName,
    avatar: conv.participantAvatar,
    role: conv.participantRole
  } : null);
};

const CallAndScreenContext = createContext(null);

export const useCallAndScreen = () => {
  const ctx = useContext(CallAndScreenContext);
  if (!ctx) {
    throw new Error('useCallAndScreen must be used within CallAndScreenProvider');
  }
  return ctx;
};

export const CallAndScreenProvider = ({ children }) => {
  const { currentUser: authUser } = useAuth() || {};
  const { currentUser: hrUser, employees = [] } = useHR() || {};
  const currentUser = authUser || hrUser;
  const { sendMessage } = useCRM() || {};
  const { addToast } = useToast() || {};
  const { isClockedIn, isOnBreak } = useUserShiftStatus(currentUser);

  const myId = String(currentUser?._id || currentUser?.id || currentUser?.employeeCode || 'me');

  // ── Global Screen Share State ──
  const [screenStream, setScreenStream] = useState(null);
  const screenStreamRef = useRef(null);
  const screenMicStreamRef = useRef(null);
  const [isScreenMicMuted, setIsScreenMicMuted] = useState(false);
  const [isScreenShareOpen, setIsScreenShareOpen] = useState(false);
  const [isScreenShareHost, setIsScreenShareHost] = useState(false);
  const [screenShareSessionConv, setScreenShareSessionConv] = useState(null);
  const screenShareConvRef = useRef(null);
  const [screenShareSessionData, setScreenShareSessionData] = useState(null);
  const screenShareDataRef = useRef(null);
  const [activeScreenSharesByConv, setActiveScreenSharesByConv] = useState({});

  useEffect(() => {
    screenStreamRef.current = screenStream;
  }, [screenStream]);

  useEffect(() => {
    screenShareConvRef.current = screenShareSessionConv;
  }, [screenShareSessionConv]);

  useEffect(() => {
    screenShareDataRef.current = screenShareSessionData;
  }, [screenShareSessionData]);

  // Ref-backed stopScreenShare so videoTrack.onended never hits a stale closure
  const stopScreenShareRef = useRef(null);

  const stopScreenShare = useCallback((silent = false) => {
    const sessionConv = screenShareConvRef.current;
    const sessionData = screenShareDataRef.current;
    const convId = sessionConv?.id || sessionData?.convId;
    const isChannel = sessionConv?.type === 'channel';
    const targetPartner = !isChannel && sessionConv ? getDmPartner(sessionConv, currentUser, employees) : null;
    const targetUserId = targetPartner?._id || targetPartner?.id;
    const targetEmployeeCode = targetPartner?.employeeCode;

    const startedAt = sessionData?.startedAt || Date.now();
    const durationSeconds = Math.max(1, Math.floor((Date.now() - startedAt) / 1000));
    const mins = Math.floor(durationSeconds / 60);
    const secs = durationSeconds % 60;
    const durationText = mins > 0 ? `${mins}m ${secs}s` : `${secs}s`;

    if (convId) {
      setActiveScreenSharesByConv(prev => {
        if (!prev[String(convId)]) return prev;
        const next = { ...prev };
        delete next[String(convId)];
        return next;
      });
      emitSocketEvent('screen:stop', {
        conversationId: convId,
        targetUserId,
        targetEmployeeCode,
        durationSeconds,
        durationText
      });

      const sKey = `ems_screenshare_${convId}`;
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(sKey);
        window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: sKey } }));
      }
    }

    if (screenStreamRef.current) {
      screenStreamRef.current.getTracks().forEach(track => {
        try {
          track.onended = null;
          track.stop();
        } catch (_) {}
      });
      screenStreamRef.current = null;
      setScreenStream(null);
    }

    if (screenMicStreamRef.current) {
      screenMicStreamRef.current.getTracks().forEach(track => {
        try { track.stop(); } catch (_) {}
      });
      screenMicStreamRef.current = null;
    }
    setIsScreenMicMuted(false);

    setIsScreenShareHost(false);
    setIsScreenShareOpen(false);
    setScreenShareSessionConv(null);
    setScreenShareSessionData(null);

    if (!silent) {
      if (convId && sendMessage) {
        sendMessage(convId, `⏹️ Live screen share session ended.`);
      }
      addToast?.('Screen share stopped', 'info');
    }
  }, [currentUser, employees, sendMessage, addToast]);

  useEffect(() => {
    stopScreenShareRef.current = stopScreenShare;
  }, [stopScreenShare]);

  const startScreenShare = useCallback(async (activeConv) => {
    if (!activeConv?.id) return;
    if (!isClockedIn) {
      addToast?.('🔒 Shift Clock-In Required: You must clock into your shift to share your screen.', 'warning');
      return;
    }
    if (isOnBreak) {
      addToast?.('☕ Screen sharing is paused while on break.', 'warning');
      return;
    }
    if (!canScreenShare(currentUser)) {
      addToast?.('Screen share is disabled for your role.', 'error');
      return;
    }
    if (!isSocketConnected()) {
      addToast?.('📡 Real-time signaling server is currently reconnecting. Screen share will resume once connected.', 'warning');
      return;
    }
    if (callStateRef.current !== 'idle') {
      addToast?.('🖥️ You are on an active call — use the Share button inside your call bar.', 'warning');
      return;
    }
    if (activeConv?.type !== 'channel') {
      const dmPartner = getDmPartner(activeConv, currentUser, employees);
      if (dmPartner && isPartnerOnAnotherCall(dmPartner)) {
        addToast?.(`📞 ${dmPartner?.name || 'Teammate'} is currently on another call.`, 'warning');
        return;
      }
    }

    // Stop any previous share before starting a new one
    if (screenStreamRef.current) {
      stopScreenShare(true);
    }

    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
        addToast?.('Screen sharing is not supported by your browser.', 'error');
        return;
      }
      let stream;
      try {
        stream = await navigator.mediaDevices.getDisplayMedia({
          video: { cursor: 'always' },
          audio: true
        });
      } catch (displayErr) {
        if (displayErr.name === 'NotAllowedError') throw displayErr;
        stream = await navigator.mediaDevices.getDisplayMedia({
          video: { cursor: 'always' },
          audio: false
        });
      }

      // Also capture presenter's microphone voice so viewers hear the presenter while screen sharing (Google Meet style)
      try {
        const micStream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true
          },
          video: false
        });
        screenMicStreamRef.current = micStream;
        micStream.getAudioTracks().forEach(track => {
          track.enabled = true;
          stream.addTrack(track);
        });
        setIsScreenMicMuted(false);
      } catch (micErr) {
        console.warn('[ScreenShare] Microphone unavailable for screen share:', micErr);
      }

      const activeIsChannel = activeConv?.type === 'channel';
      const targetPartner = !activeIsChannel ? getDmPartner(activeConv, currentUser, employees) : null;
      const targetUserId = targetPartner?._id || targetPartner?.id;
      const targetEmployeeCode = targetPartner?.employeeCode;
      const targetEmail = targetPartner?.email;

      const sessionData = {
        hostId: String(currentUser?._id || currentUser?.id || currentUser?.employeeCode || 'host'),
        hostName: currentUser?.name || 'Teammate',
        hostAvatar: currentUser?.avatar || '',
        hostRole: currentUser?.role || 'Team Member',
        convId: activeConv.id,
        startedAt: Date.now()
      };

      screenStreamRef.current = stream;
      screenShareConvRef.current = activeConv;
      screenShareDataRef.current = sessionData;

      setScreenStream(stream);
      setIsScreenShareHost(true);
      setIsScreenShareOpen(true);
      setScreenShareSessionConv(activeConv);
      setScreenShareSessionData(sessionData);

      setActiveScreenSharesByConv(prev => ({ ...prev, [String(activeConv.id)]: sessionData }));
      const sKey = `ems_screenshare_${activeConv.id}`;
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(sKey, JSON.stringify(sessionData));
        window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: sKey } }));
      }

      emitSocketEvent('screen:start', {
        conversationId: activeConv.id,
        host: {
          id: sessionData.hostId,
          name: sessionData.hostName,
          avatar: sessionData.hostAvatar,
          role: sessionData.hostRole
        },
        targetUserId,
        targetEmployeeCode,
        targetEmail,
        isChannel: activeIsChannel,
        channelName: activeConv?.channelName || activeConv?.name || '',
        startedAt: sessionData.startedAt
      });

      const videoTrack = stream.getVideoTracks()[0];
      if (videoTrack) {
        videoTrack.onended = () => {
          stopScreenShareRef.current?.();
        };
      }

      if (sendMessage) {
        sendMessage(activeConv.id, `🖥️ Started live screen share session.`);
      }
      addToast?.('🖥️ Live Screen Sharing started', 'success');
    } catch (err) {
      if (err.name !== 'NotAllowedError') {
        console.error('Error starting screen share:', err);
        addToast?.('Failed to start screen share.', 'error');
      }
    }
  }, [isClockedIn, isOnBreak, currentUser, employees, sendMessage, addToast, stopScreenShare]);

  const watchScreenShare = useCallback((conv, sessionData) => {
    setIsScreenShareHost(false);
    screenShareConvRef.current = conv || null;
    screenShareDataRef.current = sessionData || null;
    setScreenShareSessionConv(conv || null);
    setScreenShareSessionData(sessionData);
    setIsScreenShareOpen(true);
  }, []);

  const closeScreenShareModal = useCallback(() => {
    setIsScreenShareOpen(false);
    if (!isScreenShareHost) {
      screenShareConvRef.current = null;
      screenShareDataRef.current = null;
      setScreenShareSessionConv(null);
      setScreenShareSessionData(null);
    }
  }, [isScreenShareHost]);

  const openScreenShareModal = useCallback(() => {
    setIsScreenShareOpen(true);
  }, []);

  const toggleScreenMicMute = useCallback(async () => {
    if (!screenMicStreamRef.current) {
      try {
        const micStream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
          video: false
        });
        screenMicStreamRef.current = micStream;
        micStream.getAudioTracks().forEach(track => {
          track.enabled = true;
          if (screenStreamRef.current) {
            try { screenStreamRef.current.addTrack(track); } catch (_) {}
          }
        });
        setIsScreenMicMuted(false);
      } catch (_) {
        addToast?.('Could not access microphone. Please allow mic permission.', 'warning');
      }
      return;
    }
    const nextMuted = !isScreenMicMuted;
    screenMicStreamRef.current.getAudioTracks().forEach(track => {
      track.enabled = !nextMuted;
    });
    setIsScreenMicMuted(nextMuted);
  }, [isScreenMicMuted, addToast]);

  // Global screen:started & screen:stopped listeners so localStorage & viewer state always sync immediately
  useEffect(() => {
    const handleScreenStarted = (data) => {
      const payload = data?.detail || data;
      if (!payload?.conversationId) return;
      const startedConvId = String(payload.conversationId);
      const sessionObj = {
        hostId: payload.host?.id,
        hostName: payload.host?.name || 'Teammate',
        hostAvatar: payload.host?.avatar || '',
        hostRole: payload.host?.role || 'Team Member',
        convId: payload.conversationId,
        startedAt: payload.startedAt || Date.now()
      };
      setActiveScreenSharesByConv(prev => ({ ...prev, [startedConvId]: sessionObj }));
      if (typeof localStorage !== 'undefined') {
        try {
          const sKey = `ems_screenshare_${startedConvId}`;
          localStorage.setItem(sKey, JSON.stringify(sessionObj));
          window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: sKey } }));
        } catch (_) {}
      }
    };

    const handleScreenStopped = (data) => {
      const payload = data?.detail || data;
      if (!payload?.conversationId) return;
      const stoppedConvId = String(payload.conversationId);
      setActiveScreenSharesByConv(prev => {
        if (!prev[stoppedConvId]) return prev;
        const next = { ...prev };
        delete next[stoppedConvId];
        return next;
      });
      const sKey = `ems_screenshare_${stoppedConvId}`;
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(sKey);
        window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: sKey } }));
      }
      if (typeof sessionStorage !== 'undefined') {
        try {
          const pendingRaw = sessionStorage.getItem('ems_pending_watch_screen');
          if (pendingRaw) {
            const pending = JSON.parse(pendingRaw);
            if (String(pending?.conversationId || pending?.convId || '') === stoppedConvId) {
              sessionStorage.removeItem('ems_pending_watch_screen');
            }
          }
        } catch (_) {}
      }
      const activeSessionId = String(screenShareConvRef.current?.id || screenShareDataRef.current?.convId || '');
      if (!isScreenShareHost && activeSessionId && activeSessionId === stoppedConvId) {
        screenShareConvRef.current = null;
        screenShareDataRef.current = null;
        setIsScreenShareOpen(false);
        setScreenShareSessionConv(null);
        setScreenShareSessionData(null);
      }
    };

    const unsubStarted = subscribeSocketEvent('screen:started', handleScreenStarted);
    const unsubSocket = subscribeSocketEvent('screen:stopped', handleScreenStopped);
    window.addEventListener('ems_screen_started', handleScreenStarted);
    window.addEventListener('ems_screen_stopped', handleScreenStopped);
    return () => {
      unsubStarted();
      unsubSocket();
      window.removeEventListener('ems_screen_started', handleScreenStarted);
      window.removeEventListener('ems_screen_stopped', handleScreenStopped);
    };
  }, [isScreenShareHost]);

  // ── Global Voice Call / Huddle State ──
  // Call States: 'idle' | 'outgoing_ringing' | 'connected'
  const [callState, setCallState] = useState('idle');
  const callStateRef = useRef('idle');
  const [isMuted, setIsMuted] = useState(false);
  const [isDeafened, setIsDeafened] = useState(false);
  const isDeafenedRef = useRef(false);
  const [audioLevel, setAudioLevel] = useState(0);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [callDuration, setCallDuration] = useState(0);
  const [huddleMembers, setHuddleMembers] = useState([]);
  const [liveHuddlesByConv, setLiveHuddlesByConv] = useState({});
  const [busyUserKeys, setBusyUserKeys] = useState([]);
  const [activeCallConv, setActiveCallConv] = useState(null);
  const [activeCallPartner, setActiveCallPartner] = useState(null);

  const [isCameraOn, setIsCameraOn] = useState(false);
  const isCameraOnRef = useRef(false);
  const [localVideoStream, setLocalVideoStream] = useState(null);
  const localVideoStreamRef = useRef(null);

  const [isCallScreenSharing, setIsCallScreenSharing] = useState(false);
  const isCallScreenSharingRef = useRef(false);
  const [callScreenStream, setCallScreenStream] = useState(null);
  const callScreenStreamRef = useRef(null);

  const [remoteVideoStreams, setRemoteVideoStreams] = useState({}); // { [socketId]: MediaStream[] }

  const activeCallConvRef = useRef(null);
  const activeCallPartnerRef = useRef(null);
  const activeCallIdRef = useRef(null);
  const callRoleRef = useRef(null); // 'caller' | 'callee'
  const callStartEpochRef = useRef(null);
  const durationIntervalRef = useRef(null);
  const ringingTimeoutRef = useRef(null);
  const disconnectTimersRef = useRef(new Map());

  const audioStreamRef = useRef(null);
  const audioContextRef = useRef(null);
  const analyserRef = useRef(null);
  const animFrameRef = useRef(null);

  const peersRef = useRef(new Map());
  const peerVideoSendersRef = useRef(new Map());
  const peerScreenSendersRef = useRef(new Map());
  const audioElementsRef = useRef(new Map());
  const remoteAudioNodesRef = useRef(new Map());
  const peerUsersRef = useRef(new Map());
  const iceCandidatesQueueRef = useRef(new Map());
  const isMutedRef = useRef(false);

  useEffect(() => {
    callStateRef.current = callState;
  }, [callState]);

  useEffect(() => {
    isDeafenedRef.current = isDeafened;
  }, [isDeafened]);

  useEffect(() => {
    isMutedRef.current = isMuted;
  }, [isMuted]);

  useEffect(() => {
    isCameraOnRef.current = isCameraOn;
  }, [isCameraOn]);

  useEffect(() => {
    localVideoStreamRef.current = localVideoStream;
  }, [localVideoStream]);

  useEffect(() => {
    isCallScreenSharingRef.current = isCallScreenSharing;
  }, [isCallScreenSharing]);

  useEffect(() => {
    callScreenStreamRef.current = callScreenStream;
  }, [callScreenStream]);

  useEffect(() => {
    activeCallConvRef.current = activeCallConv;
  }, [activeCallConv]);

  useEffect(() => {
    activeCallPartnerRef.current = activeCallPartner;
  }, [activeCallPartner]);

  const stopAllVoice = useCallback(() => {
    ringtoneService.stop();
    if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
    if (durationIntervalRef.current) {
      clearInterval(durationIntervalRef.current);
      durationIntervalRef.current = null;
    }
    if (ringingTimeoutRef.current) {
      clearTimeout(ringingTimeoutRef.current);
      ringingTimeoutRef.current = null;
    }
    disconnectTimersRef.current.forEach(t => clearTimeout(t));
    disconnectTimersRef.current.clear();

    peersRef.current.forEach(pc => {
      try { pc.close(); } catch (_) {}
    });
    peersRef.current.clear();
    peerVideoSendersRef.current.clear();
    peerScreenSendersRef.current.clear();
    setRemoteVideoStreams({});

    if (localVideoStreamRef.current) {
      localVideoStreamRef.current.getTracks().forEach(t => t.stop());
      localVideoStreamRef.current = null;
    }
    setLocalVideoStream(null);
    setIsCameraOn(false);
    isCameraOnRef.current = false;

    if (callScreenStreamRef.current) {
      callScreenStreamRef.current.getTracks().forEach(t => t.stop());
      callScreenStreamRef.current = null;
    }
    setCallScreenStream(null);
    setIsCallScreenSharing(false);
    isCallScreenSharingRef.current = false;

    audioElementsRef.current.forEach(el => {
      try {
        el.pause();
        el.srcObject = null;
        if (el.parentNode) el.parentNode.removeChild(el);
      } catch (_) {}
    });
    audioElementsRef.current.clear();

    remoteAudioNodesRef.current.forEach(({ source, gainNode }) => {
      try {
        if (source) source.disconnect();
        if (gainNode) gainNode.disconnect();
      } catch (_) {}
    });
    remoteAudioNodesRef.current.clear();
    peerUsersRef.current.clear();
    iceCandidatesQueueRef.current.clear();

    if (audioStreamRef.current) {
      audioStreamRef.current.getTracks().forEach(t => t.stop());
      audioStreamRef.current = null;
    }
    if (audioContextRef.current && audioContextRef.current.state !== 'closed') {
      audioContextRef.current.close().catch(() => {});
      audioContextRef.current = null;
    }
    analyserRef.current = null;

    const conv = activeCallConvRef.current;
    const isChannel = Boolean(conv?.type === 'channel');
    const huddleKey = conv?.id ? `ems_huddle_${conv.id}` : null;

    if (conv?.id || activeCallIdRef.current) {
      emitSocketEvent('voice:leave', {
        conversationId: conv?.id,
        callId: activeCallIdRef.current,
        user: { id: myId }
      });
    }

    setCallState('idle');
    callStateRef.current = 'idle';
    setIsMuted(false);
    setIsDeafened(false);
    setAudioLevel(0);
    setIsSpeaking(false);
    setCallDuration(0);
    setActiveCallConv(null);
    setActiveCallPartner(null);
    activeCallConvRef.current = null;
    activeCallPartnerRef.current = null;
    activeCallIdRef.current = null;
    callRoleRef.current = null;
    callStartEpochRef.current = null;

    if (huddleKey && typeof localStorage !== 'undefined') {
      try {
        if (!isChannel) {
          localStorage.removeItem(huddleKey);
          setHuddleMembers([]);
          window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: huddleKey } }));
        } else {
          const raw = localStorage.getItem(huddleKey);
          if (raw) {
            const currentList = JSON.parse(raw);
            const remaining = currentList.filter(m => String(m.id) !== myId);
            if (remaining.length > 0) {
              localStorage.setItem(huddleKey, JSON.stringify(remaining));
            } else {
              localStorage.removeItem(huddleKey);
            }
            setHuddleMembers(remaining);
            window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: huddleKey } }));
          } else {
            setHuddleMembers([]);
          }
        }
      } catch (_) {}
    } else {
      setHuddleMembers([]);
    }
  }, [myId]);

  const cleanupPeer = useCallback((socketId) => {
    const dt = disconnectTimersRef.current.get(socketId);
    if (dt) {
      clearTimeout(dt);
      disconnectTimersRef.current.delete(socketId);
    }

    const pc = peersRef.current.get(socketId);
    if (pc) {
      try { pc.close(); } catch (_) {}
      peersRef.current.delete(socketId);
    }
    const audioEl = audioElementsRef.current.get(socketId);
    if (audioEl) {
      try {
        audioEl.pause();
        audioEl.srcObject = null;
        if (audioEl.parentNode) audioEl.parentNode.removeChild(audioEl);
      } catch (_) {}
      audioElementsRef.current.delete(socketId);
    }
    const audioNodes = remoteAudioNodesRef.current.get(socketId);
    if (audioNodes) {
      try {
        if (audioNodes.source) audioNodes.source.disconnect();
        if (audioNodes.gainNode) audioNodes.gainNode.disconnect();
      } catch (_) {}
      remoteAudioNodesRef.current.delete(socketId);
    }
    peerUsersRef.current.delete(socketId);
    iceCandidatesQueueRef.current.delete(socketId);
    peerVideoSendersRef.current.delete(socketId);
    peerScreenSendersRef.current.delete(socketId);
    setRemoteVideoStreams(prev => {
      if (!prev[socketId]) return prev;
      const next = { ...prev };
      delete next[socketId];
      return next;
    });
    setHuddleMembers(prev => prev.filter(m => m.socketId !== socketId));

    const isChannel = Boolean(activeCallConvRef.current?.type === 'channel');
    if (!isChannel && callStateRef.current !== 'idle') {
      stopAllVoice();
    }
  }, [stopAllVoice]);

  const startDurationTimer = useCallback(() => {
    if (callStartEpochRef.current && durationIntervalRef.current) return;
    if (durationIntervalRef.current) clearInterval(durationIntervalRef.current);
    callStartEpochRef.current = Date.now();
    setCallDuration(0);
    durationIntervalRef.current = setInterval(() => {
      if (callStartEpochRef.current) {
        setCallDuration(Math.floor((Date.now() - callStartEpochRef.current) / 1000));
      }
    }, 1000);
  }, []);

  // Re-sync call timer immediately when switching back to browser tab
  useEffect(() => {
    const handleVisibility = () => {
      if (!document.hidden && callStartEpochRef.current) {
        setCallDuration(Math.floor((Date.now() - callStartEpochRef.current) / 1000));
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, []);

  const createPeerConnection = useCallback((targetSocketId, isInitiator, peerUser) => {
    if (peersRef.current.has(targetSocketId)) {
      return peersRef.current.get(targetSocketId);
    }

    let pc;
    try {
      pc = new RTCPeerConnection(RTC_CONFIG);
    } catch (err) {
      console.error('[LiveVoice] RTCPeerConnection creation failed:', err);
      return null;
    }

    if (audioStreamRef.current) {
      const existingTrackIds = new Set(pc.getSenders().map(s => s.track?.id).filter(Boolean));
      audioStreamRef.current.getAudioTracks().forEach(track => {
        if (!existingTrackIds.has(track.id)) {
          try {
            pc.addTrack(track, audioStreamRef.current);
          } catch (_) {}
        }
      });
    }

    if (localVideoStreamRef.current) {
      const vTrack = localVideoStreamRef.current.getVideoTracks()[0];
      if (vTrack) {
        try {
          const sender = pc.addTrack(vTrack, localVideoStreamRef.current);
          peerVideoSendersRef.current.set(targetSocketId, sender);
          try {
            const isGroupCall = Boolean(activeCallConvRef.current?.type === 'channel');
            const params = sender.getParameters();
            if (!params.encodings || params.encodings.length === 0) params.encodings = [{}];
            params.encodings[0].maxBitrate = isGroupCall ? 320000 : 650000;
            params.encodings[0].maxFramerate = isGroupCall ? 20 : 24;
            sender.setParameters(params).catch(() => {});
          } catch (_) {}
        } catch (_) {}
      }
    }

    if (callScreenStreamRef.current) {
      const sTrack = callScreenStreamRef.current.getVideoTracks()[0];
      if (sTrack) {
        try {
          const sender = pc.addTrack(sTrack, callScreenStreamRef.current);
          peerScreenSendersRef.current.set(targetSocketId, sender);
        } catch (_) {}
      }
    }

    pc.ontrack = (event) => {
      if (event.track?.kind === 'video') {
        // Isolate each video track in its own MediaStream so camera vs screen tracks never collide or linger
        const videoStream = new MediaStream([event.track]);
        const removeVideoStream = () => {
          setRemoteVideoStreams(prev => {
            const existing = prev[targetSocketId] || [];
            const filtered = existing.filter(s => s.id !== videoStream.id && s.getVideoTracks().some(t => t.readyState === 'live' && !t.muted));
            if (filtered.length === 0) {
              if (!prev[targetSocketId]) return prev;
              const next = { ...prev };
              delete next[targetSocketId];
              return next;
            }
            return { ...prev, [targetSocketId]: filtered };
          });
        };

        setRemoteVideoStreams(prev => {
          const existing = (prev[targetSocketId] || []).filter(s => s.getVideoTracks().some(t => t.readyState === 'live' && !t.muted));
          if (existing.some(s => s.getVideoTracks().some(t => t.id === event.track.id))) return prev;
          return { ...prev, [targetSocketId]: [...existing, videoStream] };
        });

        event.track.onended = removeVideoStream;
        event.track.onmute = removeVideoStream;
        event.track.onunmute = () => {
          if (event.track.readyState === 'live') {
            setRemoteVideoStreams(prev => {
              const existing = prev[targetSocketId] || [];
              if (existing.some(s => s.id === videoStream.id)) return prev;
              return { ...prev, [targetSocketId]: [...existing, videoStream] };
            });
          }
        };
        return;
      }

      const audioOnlyRemote = new MediaStream([event.track]);
      let audioEl = audioElementsRef.current.get(targetSocketId);
      if (!audioEl) {
        audioEl = document.createElement('audio');
        audioEl.autoplay = true;
        audioEl.playsInline = true;
        audioEl.volume = 1.0;
        audioEl.muted = isDeafenedRef.current;
        audioEl.style.display = 'none';
        document.body.appendChild(audioEl);
        audioElementsRef.current.set(targetSocketId, audioEl);
      }
      audioEl.srcObject = audioOnlyRemote;
      audioEl.muted = isDeafenedRef.current;

      const playAudio = () => {
        const playPromise = audioEl.play();
        if (playPromise !== undefined) {
          playPromise.catch(() => {
            try {
              const prevNodes = remoteAudioNodesRef.current.get(targetSocketId);
              if (prevNodes) {
                try { prevNodes.source?.disconnect(); } catch (_) {}
                try { prevNodes.gainNode?.disconnect(); } catch (_) {}
                remoteAudioNodesRef.current.delete(targetSocketId);
              }
              const audioCtx = ringtoneService.getAudioContext();
              if (audioCtx) {
                if (audioCtx.state === 'suspended') {
                  audioCtx.resume().catch(() => {});
                }
                const source = audioCtx.createMediaStreamSource(audioOnlyRemote);
                const gainNode = audioCtx.createGain();
                gainNode.gain.value = isDeafenedRef.current ? 0 : 1.0;
                source.connect(gainNode);
                gainNode.connect(audioCtx.destination);
                remoteAudioNodesRef.current.set(targetSocketId, { source, gainNode });
              }
            } catch (_) {}

            const unlock = () => {
              audioEl.play().catch(() => {});
              const ctx = ringtoneService.getAudioContext();
              if (ctx && ctx.state === 'suspended') {
                ctx.resume().catch(() => {});
              }
              window.removeEventListener('click', unlock);
              window.removeEventListener('keydown', unlock);
              window.removeEventListener('touchstart', unlock);
            };
            window.addEventListener('click', unlock, { once: true });
            window.addEventListener('keydown', unlock, { once: true });
            window.addEventListener('touchstart', unlock, { once: true });
          });
        }
      };

      playAudio();
      if (event.track) {
        event.track.onunmute = () => playAudio();
      }
    };

    pc.onicecandidate = (event) => {
      if (event.candidate) {
        emitSocketEvent('voice:signal', {
          targetSocketId,
          signal: { candidate: event.candidate },
          conversationId: activeCallConvRef.current?.id,
          callId: activeCallIdRef.current
        });
      }
    };

    const triggerIceRestart = () => {
      try {
        if (!pc || pc.connectionState === 'closed' || pc.signalingState !== 'stable') return;
        const mySockId = getSocket()?.id || '';
        const shouldSendRestart = callRoleRef.current === 'caller' || (mySockId && targetSocketId && mySockId >= targetSocketId);
        if (!shouldSendRestart) return;
        if (typeof pc.restartIce === 'function') pc.restartIce();
        pc.createOffer({ iceRestart: true, offerToReceiveAudio: true, offerToReceiveVideo: true })
          .then(offer => pc.setLocalDescription(offer))
          .then(() => {
            emitSocketEvent('voice:signal', {
              targetSocketId,
              signal: { sdp: pc.localDescription },
              user: {
                id: myId,
                employeeCode: currentUser?.employeeCode || '',
                name: currentUser?.name || 'Teammate',
                avatar: currentUser?.avatar || '',
                role: currentUser?.role || 'Team Member'
              },
              conversationId: activeCallConvRef.current?.id,
              callId: activeCallIdRef.current
            });
          })
          .catch(() => {});
      } catch (_) {}
    };

    pc.oniceconnectionstatechange = () => {
      if (pc.iceConnectionState === 'disconnected' || pc.iceConnectionState === 'failed') {
        triggerIceRestart();
      }
    };

    // Tab-switch & NAT resilient connection state handling
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected') {
        const dt = disconnectTimersRef.current.get(targetSocketId);
        if (dt) {
          clearTimeout(dt);
          disconnectTimersRef.current.delete(targetSocketId);
        }
        startDurationTimer();
      } else if (pc.connectionState === 'disconnected') {
        triggerIceRestart();
        if (!disconnectTimersRef.current.has(targetSocketId)) {
          const timer = setTimeout(() => {
            disconnectTimersRef.current.delete(targetSocketId);
            const currentPc = peersRef.current.get(targetSocketId);
            if (currentPc && (currentPc.connectionState === 'disconnected' || currentPc.connectionState === 'failed' || currentPc.connectionState === 'closed')) {
              cleanupPeer(targetSocketId);
            }
          }, 14000);
          disconnectTimersRef.current.set(targetSocketId, timer);
        }
      } else if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        cleanupPeer(targetSocketId);
      }
    };

    if (peerUser) {
      peerUsersRef.current.set(targetSocketId, peerUser);
      setHuddleMembers(prev => {
        const already = prev.some(m => m.socketId === targetSocketId || (peerUser.id && String(m.id) === String(peerUser.id)));
        if (already) return prev;
        return [...prev, { ...peerUser, socketId: targetSocketId, isMuted: false }];
      });
    }

    if (isInitiator) {
      pc.createOffer({ offerToReceiveAudio: true, offerToReceiveVideo: true })
        .then(offer => pc.setLocalDescription(offer))
        .then(() => {
          emitSocketEvent('voice:signal', {
            targetSocketId,
            signal: { sdp: pc.localDescription },
            user: {
              id: myId,
              name: currentUser?.name || 'Teammate',
              avatar: currentUser?.avatar || '',
              role: currentUser?.role || 'Team Member'
            },
            conversationId: activeCallConvRef.current?.id,
            callId: activeCallIdRef.current
          });
        })
        .catch(err => console.error('[LiveVoice] Error creating offer:', err));
    }

    peersRef.current.set(targetSocketId, pc);
    return pc;
  }, [myId, currentUser, cleanupPeer, startDurationTimer]);

  const setupLocalMic = useCallback(async ({ withVideo = false, isGroup = false, startMuted = false } = {}) => {
    if (audioStreamRef.current && (!withVideo || localVideoStreamRef.current)) {
      if (startMuted) {
        audioStreamRef.current.getAudioTracks().forEach(t => { t.enabled = false; });
        setIsMuted(true);
        isMutedRef.current = true;
        setIsSpeaking(false);
      }
      return audioStreamRef.current;
    }

    ringtoneService.unlock();
    const videoConstraints = withVideo
      ? (isGroup
          ? { width: { ideal: 480, max: 640 }, height: { ideal: 270, max: 360 }, frameRate: { ideal: 18, max: 24 } }
          : { width: { ideal: 640, max: 960 }, height: { ideal: 360, max: 540 }, frameRate: { ideal: 24, max: 30 } })
      : false;

    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        },
        video: videoConstraints
      });
    } catch (err) {
      if (withVideo) {
        // Fallback cleanly to audio-only if camera is unavailable/busy
        stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
          video: false
        });
      } else {
        throw err;
      }
    }

    const audioOnly = new MediaStream(stream.getAudioTracks());
    if (startMuted) {
      audioOnly.getAudioTracks().forEach(t => { t.enabled = false; });
      setIsMuted(true);
      isMutedRef.current = true;
      setIsSpeaking(false);
    } else {
      setIsMuted(false);
      isMutedRef.current = false;
    }
    audioStreamRef.current = audioOnly;

    const vTrack = stream.getVideoTracks()[0];
    if (vTrack) {
      const camStream = new MediaStream([vTrack]);
      localVideoStreamRef.current = camStream;
      setLocalVideoStream(camStream);
      setIsCameraOn(true);
      isCameraOnRef.current = true;
    }

    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (AudioContextClass) {
      const audioCtx = new AudioContextClass();
      if (audioCtx.state === 'suspended') {
        await audioCtx.resume();
      }
      audioContextRef.current = audioCtx;
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256;
      analyserRef.current = analyser;

      const source = audioCtx.createMediaStreamSource(stream);
      source.connect(analyser);

      const dataArray = new Uint8Array(analyser.frequencyBinCount);
      const checkAudio = () => {
        if (!analyserRef.current) return;
        analyserRef.current.getByteFrequencyData(dataArray);
        let sum = 0;
        for (let i = 0; i < dataArray.length; i++) {
          sum += dataArray[i];
        }
        const avg = sum / dataArray.length;
        setAudioLevel(avg);
        setIsSpeaking(avg > 15 && !(audioStreamRef.current?.getAudioTracks()[0]?.enabled === false));

        animFrameRef.current = requestAnimationFrame(checkAudio);
      };
      checkAudio();
    }

    return stream;
  }, []);

  const connectHuddleRoom = useCallback((convOverride = null, startTimerImmediately = true) => {
    const conv = convOverride || activeCallConvRef.current;
    if (!conv?.id) return;
    const isChannel = Boolean(conv?.type === 'channel');
    const huddleKey = `ems_huddle_${conv.id}`;

    ringtoneService.stop();
    setCallState('connected');
    callStateRef.current = 'connected';
    if (startTimerImmediately) {
      startDurationTimer();
    }

    emitSocketEvent('voice:join', {
      conversationId: conv.id,
      callId: isChannel ? null : activeCallIdRef.current,
      mediaState: {
        isMuted: isMutedRef.current,
        isCameraOn: isCameraOnRef.current,
        isScreenSharing: isCallScreenSharingRef.current
      },
      user: {
        id: myId,
        employeeCode: currentUser?.employeeCode || '',
        name: currentUser?.name || 'Teammate',
        avatar: currentUser?.avatar || '',
        role: currentUser?.role || 'Team Member'
      }
    });

    const selfMember = {
      id: myId,
      name: currentUser?.name || 'Teammate',
      avatar: currentUser?.avatar || 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=100',
      role: currentUser?.role || 'Team Member',
      isMuted: isMutedRef.current,
      joinedAt: Date.now()
    };

    setHuddleMembers(prev => {
      const filtered = prev.filter(m => String(m.id) !== myId);
      return [...filtered, selfMember];
    });

    if (isChannel && typeof localStorage !== 'undefined') {
      try {
        const raw = localStorage.getItem(huddleKey);
        const currentList = raw ? JSON.parse(raw) : [];
        const filtered = currentList.filter(m => String(m.id) !== myId);
        filtered.push(selfMember);
        localStorage.setItem(huddleKey, JSON.stringify(filtered));
        window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: huddleKey } }));
      } catch (_) {}
    }
  }, [myId, currentUser, startDurationTimer]);

  const cancelCall = useCallback((wasTimeout = false) => {
    const conv = activeCallConvRef.current;
    const partner = activeCallPartnerRef.current;
    const isChannel = Boolean(conv?.type === 'channel');

    ringtoneService.stop();
    if (ringingTimeoutRef.current) clearTimeout(ringingTimeoutRef.current);

    emitSocketEvent('call:cancel', {
      callId: activeCallIdRef.current,
      conversationId: conv?.id,
      targetUserId: partner?._id || partner?.id,
      targetEmployeeCode: partner?.employeeCode,
      caller: { id: myId, name: currentUser?.name || 'Teammate' },
      isChannel
    });

    if (sendMessage && conv?.id) {
      sendMessage(conv.id, wasTimeout ? '📞 Missed Voice Call (No Answer)' : '📞 Missed Voice Call');
    }

    stopAllVoice();
    addToast?.(wasTimeout ? `No answer from ${partner?.name || 'recipient'}` : 'Call cancelled', 'info');
  }, [sendMessage, stopAllVoice, addToast]);

  const isPartnerOnAnotherCall = useCallback((partner) => {
    if (!partner) return false;
    const pKeys = [partner._id, partner.id, partner.employeeCode, partner.email]
      .filter(Boolean)
      .map(v => String(v).trim().toLowerCase());
    if (pKeys.length === 0) return false;
    const busySet = new Set((busyUserKeys || []).map(k => String(k).trim().toLowerCase()));
    Object.values(liveHuddlesByConv || {}).forEach(members => {
      (members || []).forEach(m => {
        [m.id, m.employeeCode, m.email].filter(Boolean).forEach(k => busySet.add(String(k).trim().toLowerCase()));
      });
    });
    return pKeys.some(k => busySet.has(k));
  }, [busyUserKeys, liveHuddlesByConv]);

  const startCall = useCallback(async ({ activeConv, activePartner, partnerShiftState, isChannel, callMode = 'audio' } = {}) => {
    if (!activeConv?.id) return;
    if (callStateRef.current !== 'idle') {
      addToast?.('A voice call is already active. End it first before starting a new one.', 'warning');
      return;
    }

    if (!isClockedIn) {
      addToast?.('🔒 Shift Clock-In Required: You must clock into your shift to start a voice call.', 'warning');
      return;
    }
    if (isOnBreak) {
      addToast?.('☕ You are on break. Voice calls are unavailable during break.', 'warning');
      return;
    }

    if (!isChannel) {
      if (!partnerShiftState?.isClockedIn) {
        addToast?.(`🔴 ${activePartner?.name || 'Partner'} is Clocked Out. Both team members must be clocked in.`, 'warning');
        return;
      }
      if (partnerShiftState?.isOnBreak) {
        addToast?.(`☕ ${activePartner?.name || 'Partner'} is currently on ${partnerShiftState?.breakType || 'Break'}. Call unavailable.`, 'warning');
        return;
      }
      if (isPartnerOnAnotherCall(activePartner)) {
        addToast?.(`📞 ${activePartner?.name || 'Partner'} is currently on another call.`, 'warning');
        return;
      }
    }

    if (!isSocketConnected()) {
      addToast?.('📡 Real-time signaling server is currently reconnecting. Voice calls will resume once connection is established.', 'warning');
      return;
    }

    try {
      ringtoneService.unlock();
      try {
        const dummy = new Audio();
        dummy.play().catch(() => {});
      } catch (_) {}

      // Check if a group call is ALREADY active in this channel before acquiring mic
      let existingOthers = 0;
      if (isChannel) {
        const liveMembers = liveHuddlesByConv?.[String(activeConv.id)] || [];
        existingOthers = liveMembers.filter(m => String(m.id) !== myId).length;
        if (existingOthers === 0) {
          try {
            const raw = localStorage.getItem(`ems_huddle_${activeConv.id}`);
            const list = raw ? JSON.parse(raw) : [];
            existingOthers = list.filter(m => String(m.id) !== myId).length;
          } catch (_) {}
        }
      }

      // Group calls ALWAYS start with mic MUTED (even for the first caller); 1-on-1 calls start with mic ON
      await setupLocalMic({
        withVideo: callMode === 'video',
        isGroup: Boolean(isChannel),
        startMuted: Boolean(isChannel)
      });

      const newCallId = `call_${Date.now()}_${myId}`;
      activeCallIdRef.current = newCallId;
      callRoleRef.current = 'caller';
      setActiveCallConv(activeConv);
      setActiveCallPartner(activePartner || null);
      activeCallConvRef.current = activeConv;
      activeCallPartnerRef.current = activePartner || null;

      if (!isChannel) {
        setCallState('outgoing_ringing');
        callStateRef.current = 'outgoing_ringing';
        ringtoneService.startOutgoingRingback();

        emitSocketEvent('call:initiate', {
          callId: newCallId,
          caller: {
            id: myId,
            name: currentUser?.name || 'Teammate',
            avatar: currentUser?.avatar || '',
            role: currentUser?.role || 'Team Member'
          },
          targetUserId: activePartner?._id || activePartner?.id,
          targetEmployeeCode: activePartner?.employeeCode,
          targetEmail: activePartner?.email,
          conversationId: activeConv.id,
          isChannel: false,
          channelName: '',
          callMode: callMode === 'video' ? 'video' : 'audio'
        });

        if (ringingTimeoutRef.current) clearTimeout(ringingTimeoutRef.current);
        ringingTimeoutRef.current = setTimeout(() => {
          if (callStateRef.current === 'outgoing_ringing' && activeCallIdRef.current === newCallId) {
            cancelCall(true);
          }
        }, 35000);

        addToast?.(`Calling ${activePartner?.name || 'Partner'}... 📞`, 'info');
      } else {
        // Group Channel: if call already active (existingOthers > 0), silently join without re-ringing everyone
        const groupMemberIds = Array.from(new Set([
          ...(Array.isArray(activeConv.members) ? activeConv.members : []),
          ...(Array.isArray(activeConv.participants) ? activeConv.participants : []),
          activeConv.createdBy,
          activeConv.creatorCode
        ].filter(Boolean).map(v => String(v))));

        connectHuddleRoom(activeConv, existingOthers > 0);
        if (existingOthers === 0) {
          emitSocketEvent('call:initiate', {
            callId: newCallId,
            caller: {
              id: myId,
              employeeCode: currentUser?.employeeCode || '',
              name: currentUser?.name || 'Teammate',
              avatar: currentUser?.avatar || '',
              role: currentUser?.role || 'Team Member'
            },
            conversationId: activeConv.id,
            isChannel: true,
            channelName: activeConv?.channelName || activeConv?.name || 'Channel',
            memberIds: groupMemberIds,
            callMode: callMode === 'video' ? 'video' : (activeConv?._callMode || 'audio')
          });
          addToast?.('🎙️ Group Call started — waiting for teammates to join', 'success');
        } else {
          addToast?.('🎙️ Joined Group Call (Mic muted — click Mic to unmute)', 'success');
        }
      }
    } catch (err) {
      console.error('Call initiation error:', err);
      addToast?.('Could not access microphone. Please grant mic permissions.', 'error');
      stopAllVoice();
    }
  }, [isClockedIn, isOnBreak, myId, currentUser, liveHuddlesByConv, setupLocalMic, cancelCall, connectHuddleRoom, stopAllVoice, addToast]);

  const endCall = useCallback(() => {
    const conv = activeCallConvRef.current;
    const partner = activeCallPartnerRef.current;
    ringtoneService.playCallEndTone();

    const elapsedSeconds = callStartEpochRef.current
      ? Math.max(1, Math.floor((Date.now() - callStartEpochRef.current) / 1000))
      : callDuration;
    const durationText = formatCallDuration(elapsedSeconds);

    emitSocketEvent('call:end', {
      callId: activeCallIdRef.current,
      conversationId: conv?.id,
      isChannel: Boolean(conv?.type === 'channel'),
      durationSeconds: elapsedSeconds,
      durationText,
      endedBy: { id: myId, name: currentUser?.name || 'Teammate' },
      targetUserId: partner?._id || partner?.id,
      targetEmployeeCode: partner?.employeeCode
    });

    if (sendMessage && conv?.id && elapsedSeconds > 0 && callStartEpochRef.current) {
      sendMessage(conv.id, `📞 Voice Call • ${durationText}`);
    }

    stopAllVoice();
    addToast?.(callStartEpochRef.current ? `Call ended (${durationText})` : 'Huddle ended', 'info');
  }, [callDuration, myId, currentUser, sendMessage, stopAllVoice, addToast]);

  const broadcastMediaState = useCallback((overrides = {}) => {
    const conv = activeCallConvRef.current;
    const isChannel = Boolean(conv?.type === 'channel');
    const nextMuted = overrides.isMuted !== undefined ? overrides.isMuted : isMutedRef.current;
    const nextCam = overrides.isCameraOn !== undefined ? overrides.isCameraOn : isCameraOnRef.current;
    const nextScreen = overrides.isScreenSharing !== undefined ? overrides.isScreenSharing : isCallScreenSharingRef.current;

    setHuddleMembers(prev => prev.map(m => (
      String(m.id) === myId ? { ...m, isMuted: nextMuted, isCameraOn: nextCam, isScreenSharing: nextScreen } : m
    )));

    if (!conv?.id && !activeCallIdRef.current) return;
    emitSocketEvent('voice:media_state', {
      conversationId: conv?.id,
      callId: isChannel ? null : activeCallIdRef.current,
      isMuted: nextMuted,
      isCameraOn: nextCam,
      isScreenSharing: nextScreen
    });
  }, [myId]);

  const renegotiateAllPeers = useCallback(async () => {
    const convId = activeCallConvRef.current?.id;
    const callId = activeCallIdRef.current;
    const sendOffer = async (targetSocketId, pc) => {
      if (!pc || pc.connectionState === 'closed') return;
      if (pc.signalingState !== 'stable') {
        setTimeout(() => {
          if (pc.connectionState !== 'closed' && pc.signalingState === 'stable') {
            sendOffer(targetSocketId, pc).catch(() => {});
          }
        }, 300);
        return;
      }
      const offer = await pc.createOffer({ offerToReceiveAudio: true, offerToReceiveVideo: true });
      await pc.setLocalDescription(offer);
      emitSocketEvent('voice:signal', {
        targetSocketId,
        signal: { sdp: pc.localDescription },
        user: {
          id: myId,
          employeeCode: currentUser?.employeeCode || '',
          name: currentUser?.name || 'Teammate',
          avatar: currentUser?.avatar || '',
          role: currentUser?.role || 'Team Member'
        },
        conversationId: convId,
        callId
      });
    };

    for (const [targetSocketId, pc] of peersRef.current.entries()) {
      try {
        await sendOffer(targetSocketId, pc);
      } catch (err) {
        console.warn('[LiveCall] Renegotiation error:', err);
      }
    }
  }, [myId, currentUser]);

  const toggleMute = useCallback(() => {
    if (!audioStreamRef.current) return;
    const track = audioStreamRef.current.getAudioTracks()[0];
    if (track) {
      const next = !isMuted;
      track.enabled = !next;
      setIsMuted(next);
      isMutedRef.current = next;
      if (next) setIsSpeaking(false);
      broadcastMediaState({ isMuted: next });
    }
  }, [isMuted, broadcastMediaState]);

  const toggleCamera = useCallback(async () => {
    if (callStateRef.current === 'idle') return;
    if (isCameraOnRef.current) {
      // Turn camera OFF
      if (localVideoStreamRef.current) {
        localVideoStreamRef.current.getTracks().forEach(t => t.stop());
        localVideoStreamRef.current = null;
      }
      setLocalVideoStream(null);
      setIsCameraOn(false);
      isCameraOnRef.current = false;

      for (const [sockId, sender] of peerVideoSendersRef.current.entries()) {
        const pc = peersRef.current.get(sockId);
        if (pc && sender) {
          try { pc.removeTrack(sender); } catch (_) {}
        }
      }
      peerVideoSendersRef.current.clear();
      broadcastMediaState({ isCameraOn: false });
      await renegotiateAllPeers();
    } else {
      // Turn camera ON
      try {
        const camStream = await navigator.mediaDevices.getUserMedia({
          video: {
            width: { ideal: 640, max: 1280 },
            height: { ideal: 360, max: 720 },
            frameRate: { ideal: 24, max: 30 }
          },
          audio: false
        });
        const vTrack = camStream.getVideoTracks()[0];
        if (!vTrack) return;

        localVideoStreamRef.current = camStream;
        setLocalVideoStream(camStream);
        setIsCameraOn(true);
        isCameraOnRef.current = true;

        vTrack.onended = () => {
          if (isCameraOnRef.current) {
            toggleCamera();
          }
        };

        for (const [sockId, pc] of peersRef.current.entries()) {
          if (!pc || pc.connectionState === 'closed') continue;
          try {
            const sender = pc.addTrack(vTrack, camStream);
            peerVideoSendersRef.current.set(sockId, sender);
          } catch (_) {}
        }
        broadcastMediaState({ isCameraOn: true });
        await renegotiateAllPeers();
      } catch (err) {
        console.warn('[LiveCall] Camera error:', err);
        addToast?.('Could not access camera. Please check browser permissions.', 'error');
      }
    }
  }, [addToast, broadcastMediaState, renegotiateAllPeers]);

  const toggleCallScreenShare = useCallback(async () => {
    if (callStateRef.current === 'idle') return;
    if (isCallScreenSharingRef.current) {
      if (callScreenStreamRef.current) {
        callScreenStreamRef.current.getTracks().forEach(t => t.stop());
        callScreenStreamRef.current = null;
      }
      setCallScreenStream(null);
      setIsCallScreenSharing(false);
      isCallScreenSharingRef.current = false;

      for (const [sockId, sender] of peerScreenSendersRef.current.entries()) {
        const pc = peersRef.current.get(sockId);
        if (pc && sender) {
          try { pc.removeTrack(sender); } catch (_) {}
        }
      }
      peerScreenSendersRef.current.clear();
      broadcastMediaState({ isScreenSharing: false });
      await renegotiateAllPeers();
    } else {
      try {
        const scrStream = await navigator.mediaDevices.getDisplayMedia({
          video: { frameRate: { ideal: 24, max: 30 } },
          audio: false
        });
        const sTrack = scrStream.getVideoTracks()[0];
        if (!sTrack) return;

        callScreenStreamRef.current = scrStream;
        setCallScreenStream(scrStream);
        setIsCallScreenSharing(true);
        isCallScreenSharingRef.current = true;

        sTrack.onended = () => {
          if (isCallScreenSharingRef.current) {
            toggleCallScreenShare();
          }
        };

        for (const [sockId, pc] of peersRef.current.entries()) {
          if (!pc || pc.connectionState === 'closed') continue;
          try {
            const sender = pc.addTrack(sTrack, scrStream);
            peerScreenSendersRef.current.set(sockId, sender);
          } catch (_) {}
        }
        broadcastMediaState({ isScreenSharing: true });
        await renegotiateAllPeers();
      } catch (err) {
        if (err?.name !== 'AbortError' && err?.name !== 'NotAllowedError') {
          addToast?.('Could not start screen share inside call.', 'error');
        }
      }
    }
  }, [addToast, broadcastMediaState, renegotiateAllPeers]);

  const toggleDeafen = useCallback(() => {
    const next = !isDeafened;
    setIsDeafened(next);
    audioElementsRef.current.forEach(el => {
      el.muted = next;
    });
    remoteAudioNodesRef.current.forEach(nodes => {
      if (nodes?.gainNode?.gain) {
        nodes.gainNode.gain.value = next ? 0 : 1.0;
      }
    });
  }, [isDeafened]);

  // Global Call Signaling Listeners (stay alive across all CRM routes)
  useEffect(() => {
    const handleAccepted = (data) => {
      const callData = data?.detail || data;
      if (!callData || callStateRef.current !== 'outgoing_ringing') return;

      // Strictly match callId when present so another call cannot falsely trigger connected state
      const matchesCall = activeCallIdRef.current && callData.callId
        ? String(callData.callId) === String(activeCallIdRef.current)
        : (activeCallConvRef.current?.id && callData.conversationId && String(callData.conversationId) === String(activeCallConvRef.current.id));

      if (matchesCall) {
        if (callData.callId) activeCallIdRef.current = callData.callId;
        ringtoneService.stop();
        if (ringingTimeoutRef.current) clearTimeout(ringingTimeoutRef.current);
        connectHuddleRoom(activeCallConvRef.current, true);
        addToast?.('📞 Call connected', 'success');

        const isChannel = Boolean(activeCallConvRef.current?.type === 'channel');
        if (!isChannel && callData.acceptorSocketId) {
          createPeerConnection(callData.acceptorSocketId, true, callData.acceptor);
        }
      }
    };

    const handleDeclined = (data) => {
      const callData = data?.detail || data;
      if (!callData || callStateRef.current === 'idle') return;
      const matchesCall = activeCallIdRef.current && callData.callId
        ? String(callData.callId) === String(activeCallIdRef.current)
        : (activeCallConvRef.current?.id && callData.conversationId && String(callData.conversationId) === String(activeCallConvRef.current.id));

      if (matchesCall) {
        // In a group call, 1 member declining must NOT end the call for everyone else
        if (activeCallConvRef.current?.type === 'channel') {
          const declinerName = callData.decliner?.name || 'A teammate';
          addToast?.(`${declinerName} declined the group call.`, 'info');
          return;
        }
        ringtoneService.playCallEndTone();
        if (ringingTimeoutRef.current) clearTimeout(ringingTimeoutRef.current);
        const convId = activeCallConvRef.current?.id;
        const partnerName = activeCallPartnerRef.current?.name || 'Partner';
        const isBusy = callData.reason === 'on_another_call';
        stopAllVoice();
        if (sendMessage && convId) {
          sendMessage(convId, isBusy ? '📞 Call Busy (On Another Call)' : '📞 Call Declined');
        }
        addToast?.(isBusy ? `📞 ${partnerName} is currently on another call.` : `${partnerName} declined the call.`, 'warning');
      }
    };

    const handleRemoteEnded = (data) => {
      const callData = data?.detail || data;
      if (!callData) return;

      // Always clear stale channel huddle cache when the call ends, even if local user already left (idle)
      if (callData.conversationId) {
        const endedConvId = String(callData.conversationId);
        setLiveHuddlesByConv(prev => {
          if (!prev[endedConvId]) return prev;
          const next = { ...prev };
          delete next[endedConvId];
          return next;
        });
        if (typeof localStorage !== 'undefined') {
          try {
            const huddleKey = `ems_huddle_${endedConvId}`;
            if (localStorage.getItem(huddleKey)) {
              localStorage.removeItem(huddleKey);
              window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: huddleKey } }));
            }
          } catch (_) {}
        }
      }

      if (callStateRef.current === 'idle') return;
      // In a group call, a transient peer_disconnected event must not kill the local user's active session
      if (activeCallConvRef.current?.type === 'channel' && callData.reason === 'peer_disconnected') {
        return;
      }
      const matchesCall = activeCallIdRef.current && callData.callId
        ? String(callData.callId) === String(activeCallIdRef.current)
        : (activeCallConvRef.current?.id && callData.conversationId && String(callData.conversationId) === String(activeCallConvRef.current.id));

      if (matchesCall) {
        ringtoneService.playCallEndTone();
        stopAllVoice();
        const endedByName = callData.endedBy?.name;
        const durPart = callData.durationText ? ` (${callData.durationText})` : '';
        addToast?.(endedByName ? `📞 ${endedByName} ended the call${durPart}` : `Call ended${durPart}`, 'info');
      }
    };

    const handleCancelled = (data) => {
      const callData = data?.detail || data;
      if (!callData || callStateRef.current === 'idle') return;
      const matchesCall = activeCallIdRef.current && callData.callId
        ? String(callData.callId) === String(activeCallIdRef.current)
        : (activeCallConvRef.current?.id && callData.conversationId && String(callData.conversationId) === String(activeCallConvRef.current.id));

      if (matchesCall) {
        ringtoneService.stop();
        stopAllVoice();
        addToast?.('Call cancelled by caller', 'info');
      }
    };

    const handleGlobalUserAccepted = async (e) => {
      const callData = e.detail;
      if (!callData) return;
      if (callData.callId) activeCallIdRef.current = callData.callId;
      callRoleRef.current = 'callee';

      const convObj = {
        id: callData.conversationId,
        type: callData.isChannel ? 'channel' : 'dm',
        channelName: callData.channelName || '',
        name: callData.channelName || callData.caller?.name || 'Voice Call'
      };
      setActiveCallConv(convObj);
      activeCallConvRef.current = convObj;
      if (!callData.isChannel && callData.caller) {
        setActiveCallPartner(callData.caller);
        activeCallPartnerRef.current = callData.caller;
      }

      try {
        await setupLocalMic({
          withVideo: callData.callMode === 'video',
          isGroup: Boolean(callData.isChannel),
          startMuted: Boolean(callData.isChannel)
        });
        connectHuddleRoom(convObj, true);
      } catch (err) {
        console.error('[LiveVoice] Error joining on accepted call:', err);
        addToast?.('Could not access microphone.', 'error');
      }
    };

    const handleAnsweredElsewhere = (data) => {
      const callData = data?.detail || data;
      if (!callData) return;
      if (callData.callId && activeCallIdRef.current && String(callData.callId) === String(activeCallIdRef.current) && callStateRef.current === 'outgoing_ringing') {
        stopAllVoice();
      }
    };

    const handleBusy = (data) => {
      const callData = data?.detail || data;
      if (!callData || callStateRef.current === 'idle') return;
      const matchesCall = activeCallIdRef.current && callData.callId
        ? String(callData.callId) === String(activeCallIdRef.current)
        : (activeCallConvRef.current?.id && callData.conversationId && String(callData.conversationId) === String(activeCallConvRef.current.id));
      if (matchesCall) {
        ringtoneService.playCallEndTone();
        const partnerName = activeCallPartnerRef.current?.name || 'Teammate';
        stopAllVoice();
        addToast?.(`📞 ${partnerName} is currently on another call.`, 'warning');
      }
    };

    const unsubAccepted = subscribeSocketEvent('call:accepted', handleAccepted);
    const unsubDeclined = subscribeSocketEvent('call:declined', handleDeclined);
    const unsubBusy = subscribeSocketEvent('call:busy', handleBusy);
    const unsubEnded = subscribeSocketEvent('call:ended', handleRemoteEnded);
    const unsubCancelled = subscribeSocketEvent('call:cancelled', handleCancelled);
    const unsubAnsweredElsewhere = subscribeSocketEvent('call:answered_elsewhere', handleAnsweredElsewhere);

    window.addEventListener('ems_call_accepted', handleAccepted);
    window.addEventListener('ems_call_declined', handleDeclined);
    window.addEventListener('ems_call_busy', handleBusy);
    window.addEventListener('ems_call_ended', handleRemoteEnded);
    window.addEventListener('ems_call_cancelled', handleCancelled);
    window.addEventListener('ems_call_answered_elsewhere', handleAnsweredElsewhere);
    window.addEventListener('ems_call_user_accepted', handleGlobalUserAccepted);

    return () => {
      unsubAccepted();
      unsubDeclined();
      unsubBusy();
      unsubEnded();
      unsubCancelled();
      unsubAnsweredElsewhere();
      window.removeEventListener('ems_call_accepted', handleAccepted);
      window.removeEventListener('ems_call_declined', handleDeclined);
      window.removeEventListener('ems_call_busy', handleBusy);
      window.removeEventListener('ems_call_ended', handleRemoteEnded);
      window.removeEventListener('ems_call_cancelled', handleCancelled);
      window.removeEventListener('ems_call_answered_elsewhere', handleAnsweredElsewhere);
      window.removeEventListener('ems_call_user_accepted', handleGlobalUserAccepted);
    };
  }, [connectHuddleRoom, createPeerConnection, setupLocalMic, stopAllVoice, sendMessage, addToast]);

  // WebRTC Signaling Listeners (persist across all CRM routes)
  useEffect(() => {
    const unsubJoined = subscribeSocketEvent('voice:peer_joined', (data) => {
      if (!data || callStateRef.current === 'idle') return;
      const isChannel = Boolean(activeCallConvRef.current?.type === 'channel');
      if (!isChannel) {
        if (!activeCallIdRef.current || !data.callId || String(data.callId) !== String(activeCallIdRef.current)) return;
      } else {
        if (String(data.conversationId) !== String(activeCallConvRef.current?.id)) return;
      }

      if (data.socketId && (callStateRef.current === 'connected' || callStateRef.current === 'outgoing_ringing')) {
        // In channel huddle, start duration timer when another peer joins
        if (isChannel) startDurationTimer();
        // In a group call, every existing peer initiates WebRTC to the newly joined peer to form a full mesh
        const shouldInitiate = isChannel ? true : (callRoleRef.current === 'caller');
        createPeerConnection(data.socketId, shouldInitiate, data.user);
      }
    });

    const unsubSignal = subscribeSocketEvent('voice:signal', async (data) => {
      if (!data || callStateRef.current === 'idle') return;
      const isChannel = Boolean(activeCallConvRef.current?.type === 'channel');
      if (!isChannel) {
        if (!activeCallIdRef.current || !data.callId || String(data.callId) !== String(activeCallIdRef.current)) return;
      } else {
        if (String(data.conversationId) !== String(activeCallConvRef.current?.id)) return;
      }

      const { senderSocketId, signal, user } = data;
      if (!senderSocketId || !signal) return;
      if (callStateRef.current !== 'connected' && callStateRef.current !== 'outgoing_ringing') return;

      if (signal?.sdp?.type === 'offer' && !audioStreamRef.current) {
        try {
          await setupLocalMic({ withVideo: false, isGroup: Boolean(isChannel) });
        } catch (micErr) {
          console.warn('[LiveVoice] Could not acquire mic:', micErr);
        }
      }

      let pc = peersRef.current.get(senderSocketId);
      if (!pc && signal?.sdp?.type === 'offer') {
        pc = createPeerConnection(senderSocketId, false, user);
      }
      if (!pc) return;

      if (signal.sdp) {
        try {
          if (signal.sdp.type === 'answer' && pc.signalingState !== 'have-local-offer') return;

          if (signal.sdp.type === 'offer' && pc.signalingState !== 'stable') {
            const mySockId = getSocket()?.id || '';
            const isPolite = callRoleRef.current === 'callee' || (mySockId && senderSocketId && mySockId < senderSocketId);
            if (!isPolite) return;
            if (pc.signalingState === 'have-local-offer') {
              try { await pc.setLocalDescription({ type: 'rollback' }); } catch (_) {}
            }
          }

          await pc.setRemoteDescription(new RTCSessionDescription(signal.sdp));

          const queued = iceCandidatesQueueRef.current.get(senderSocketId) || [];
          for (const cand of queued) {
            try { await pc.addIceCandidate(new RTCIceCandidate(cand)); } catch (_) {}
          }
          iceCandidatesQueueRef.current.delete(senderSocketId);

          if (signal.sdp.type === 'offer') {
            if (audioStreamRef.current) {
              const existingTrackIds = new Set(pc.getSenders().map(s => s.track?.id).filter(Boolean));
              audioStreamRef.current.getAudioTracks().forEach(track => {
                if (!existingTrackIds.has(track.id)) {
                  try { pc.addTrack(track, audioStreamRef.current); } catch (_) {}
                }
              });
            }
            if (localVideoStreamRef.current) {
              const vTrack = localVideoStreamRef.current.getVideoTracks()[0];
              const existingTrackIds = new Set(pc.getSenders().map(s => s.track?.id).filter(Boolean));
              if (vTrack && !existingTrackIds.has(vTrack.id)) {
                try {
                  const sender = pc.addTrack(vTrack, localVideoStreamRef.current);
                  peerVideoSendersRef.current.set(senderSocketId, sender);
                } catch (_) {}
              }
            }
            if (callScreenStreamRef.current) {
              const sTrack = callScreenStreamRef.current.getVideoTracks()[0];
              const existingTrackIds = new Set(pc.getSenders().map(s => s.track?.id).filter(Boolean));
              if (sTrack && !existingTrackIds.has(sTrack.id)) {
                try {
                  const sender = pc.addTrack(sTrack, callScreenStreamRef.current);
                  peerScreenSendersRef.current.set(senderSocketId, sender);
                } catch (_) {}
              }
            }
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            emitSocketEvent('voice:signal', {
              targetSocketId: senderSocketId,
              signal: { sdp: pc.localDescription },
              user: {
                id: myId,
                name: currentUser?.name || 'Teammate',
                avatar: currentUser?.avatar || '',
                role: currentUser?.role || 'Team Member'
              },
              conversationId: activeCallConvRef.current?.id,
              callId: activeCallIdRef.current
            });
          }
        } catch (err) {
          console.warn('[LiveVoice] Error handling SDP signal:', err);
        }
      } else if (signal.candidate) {
        if (pc.remoteDescription && pc.remoteDescription.type) {
          try { await pc.addIceCandidate(new RTCIceCandidate(signal.candidate)); } catch (_) {}
        } else {
          const queue = iceCandidatesQueueRef.current.get(senderSocketId) || [];
          queue.push(signal.candidate);
          iceCandidatesQueueRef.current.set(senderSocketId, queue);
        }
      }
    });

    const unsubLeft = subscribeSocketEvent('voice:peer_left', (data) => {
      if (!data || callStateRef.current === 'idle') return;
      const matches =
        (data.callId && activeCallIdRef.current && String(data.callId) === String(activeCallIdRef.current)) ||
        (data.conversationId && activeCallConvRef.current?.id && String(data.conversationId) === String(activeCallConvRef.current.id));
      if (matches && data.socketId) {
        cleanupPeer(data.socketId);
      }
    });

    const unsubMediaState = subscribeSocketEvent('voice:media_state', (data) => {
      if (!data || !data.socketId) return;
      if (!data.isCameraOn && !data.isScreenSharing) {
        setRemoteVideoStreams(prev => {
          if (!prev[data.socketId]) return prev;
          const next = { ...prev };
          delete next[data.socketId];
          return next;
        });
      }
      setHuddleMembers(prev => prev.map(m => (
        m.socketId === data.socketId
          ? {
              ...m,
              isMuted: Boolean(data.isMuted),
              isCameraOn: Boolean(data.isCameraOn),
              isScreenSharing: Boolean(data.isScreenSharing)
            }
          : m
      )));
    });

    const unsubHuddleState = subscribeSocketEvent('huddle:state', (data) => {
      if (!data?.conversationId) return;
      const convId = String(data.conversationId);
      const members = Array.isArray(data.members) ? data.members : [];
      setLiveHuddlesByConv(prev => {
        if (members.length === 0) {
          if (!prev[convId]) return prev;
          const next = { ...prev };
          delete next[convId];
          return next;
        }
        return { ...prev, [convId]: members };
      });
      if (typeof localStorage !== 'undefined') {
        try {
          const huddleKey = `ems_huddle_${convId}`;
          if (members.length === 0) {
            localStorage.removeItem(huddleKey);
          } else {
            localStorage.setItem(huddleKey, JSON.stringify(members));
          }
          window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: huddleKey } }));
        } catch (_) {}
      }
      if (activeCallConvRef.current?.id && String(activeCallConvRef.current.id) === convId && callStateRef.current !== 'idle') {
        setHuddleMembers(members);
      }
    });

    const unsubSocketConnect = subscribeSocketEvent('connect', () => {
      const conv = activeCallConvRef.current;
      if (callStateRef.current === 'connected' && conv?.id) {
        const isChannel = Boolean(conv?.type === 'channel');
        emitSocketEvent('voice:join', {
          conversationId: conv.id,
          callId: isChannel ? null : activeCallIdRef.current,
          mediaState: {
            isMuted: isMutedRef.current,
            isCameraOn: isCameraOnRef.current,
            isScreenSharing: isCallScreenSharingRef.current
          },
          user: {
            id: myId,
            employeeCode: currentUser?.employeeCode || '',
            name: currentUser?.name || 'Teammate',
            avatar: currentUser?.avatar || '',
            role: currentUser?.role || 'Team Member'
          }
        });
      }
    });

    const unsubBusyState = subscribeSocketEvent('users:busy_state', (data) => {
      if (Array.isArray(data?.busyKeys)) {
        setBusyUserKeys(data.busyKeys);
      }
    });

    return () => {
      unsubJoined();
      unsubSignal();
      unsubLeft();
      unsubMediaState();
      unsubHuddleState();
      unsubBusyState();
      unsubSocketConnect();
    };
  }, [createPeerConnection, cleanupPeer, setupLocalMic, startDurationTimer, myId, currentUser]);

  // Auto-hangup if current user clocks out or starts a break
  useEffect(() => {
    if ((callState === 'connected' || callState === 'outgoing_ringing') && (!isClockedIn || isOnBreak)) {
      stopAllVoice();
      addToast?.('Call ended: You clocked out or went on break.', 'info');
    }
  }, [isClockedIn, isOnBreak, callState, stopAllVoice, addToast]);

  const value = {
    // Screen Share
    screenStream,
    isScreenMicMuted,
    isScreenShareOpen,
    isScreenShareHost,
    screenShareSessionConv,
    screenShareSessionData,
    activeScreenSharesByConv,
    startScreenShare,
    stopScreenShare,
    toggleScreenMicMute,
    watchScreenShare,
    openScreenShareModal,
    closeScreenShareModal,
    // Voice / Video / Screen-Share Call & Group Huddle
    callState,
    isMuted,
    isDeafened,
    isCameraOn,
    isCallScreenSharing,
    localVideoStream,
    callScreenStream,
    remoteVideoStreams,
    isSpeaking,
    audioLevel,
    callDuration,
    isCallTimerRunning: Boolean(callStartEpochRef.current),
    huddleMembers,
    liveHuddlesByConv,
    busyUserKeys,
    isPartnerOnAnotherCall,
    activeCallConv,
    activeCallPartner,
    startCall,
    cancelCall,
    endCall,
    toggleMute,
    toggleDeafen,
    toggleCamera,
    toggleCallScreenShare
  };

  return (
    <CallAndScreenContext.Provider value={value}>
      {children}
    </CallAndScreenContext.Provider>
  );
};
