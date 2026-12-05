/**
 * @file rtcConfig.js
 * @description Shared WebRTC ICE configuration with STUN + TURN relay fallback
 * so voice, video, and screen sharing stay connected across symmetric NATs & mobile/office networks.
 */

const customTurnUrl = import.meta.env.VITE_TURN_URL || '';
const customTurnUser = import.meta.env.VITE_TURN_USERNAME || '';
const customTurnCred = import.meta.env.VITE_TURN_CREDENTIAL || '';

const iceServers = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
  {
    urls: 'turn:openrelay.metered.ca:80',
    username: 'openrelayproject',
    credential: 'openrelayproject'
  },
  {
    urls: 'turn:openrelay.metered.ca:443',
    username: 'openrelayproject',
    credential: 'openrelayproject'
  },
  {
    urls: 'turn:openrelay.metered.ca:443?transport=tcp',
    username: 'openrelayproject',
    credential: 'openrelayproject'
  }
];

if (customTurnUrl) {
  iceServers.unshift({
    urls: customTurnUrl,
    ...(customTurnUser ? { username: customTurnUser } : {}),
    ...(customTurnCred ? { credential: customTurnCred } : {})
  });
}

export const RTC_CONFIG = {
  iceServers,
  iceCandidatePoolSize: 10,
  bundlePolicy: 'max-bundle'
};
