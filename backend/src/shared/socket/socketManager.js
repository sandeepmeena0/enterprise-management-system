/**
 * @file socketManager.js
 * @description Centralized Socket.IO Real-Time Synchronization Engine.
 * Enables zero-latency, cross-device instant updates for Timer, Shift Attendance, and Team Chat.
 */

const { Server } = require('socket.io');

let dbHelpers = null;
try {
  const callCtrl = require('../../modules/crm/controllers/callHistoryController');
  dbHelpers = callCtrl.dbHelpers;
} catch (e) {
  console.warn('[SocketManager] callHistoryController dbHelpers init:', e.message);
}

let io = null;
const activeCallsMap = new Map();
const activeScreenHostsMap = new Map(); // convId -> { hostSocketId, hostId, startedAt }
const activeHuddlesMap = new Map(); // convId -> Map<socketId, memberState>
const huddleTargetsMap = new Map(); // convId -> Set<string> (group member IDs/codes)
const busyUsersBySocketMap = new Map(); // socketId -> { keys: Set<string>, callId, conversationId }

const collectNormalizedKeys = (...vals) => {
  const keys = [];
  vals.flat().forEach(v => {
    if (!v) return;
    const s = String(v).trim().toLowerCase();
    if (s) keys.push(s);
  });
  return keys;
};

const getBusyUserKeys = () => {
  const set = new Set();
  for (const entry of busyUsersBySocketMap.values()) {
    entry.keys.forEach(k => set.add(k));
  }
  for (const roomMap of activeHuddlesMap.values()) {
    for (const member of roomMap.values()) {
      collectNormalizedKeys(member.id, member.employeeCode, member.email).forEach(k => set.add(k));
    }
  }
  return Array.from(set);
};

const isTargetBusy = (targetKeys = [], excludeSocketId = null) => {
  const normalized = collectNormalizedKeys(targetKeys);
  if (normalized.length === 0) return false;
  for (const [sockId, entry] of busyUsersBySocketMap.entries()) {
    if (excludeSocketId && sockId === excludeSocketId) continue;
    if (normalized.some(k => entry.keys.has(k))) return true;
  }
  for (const roomMap of activeHuddlesMap.values()) {
    for (const [sockId, member] of roomMap.entries()) {
      if (excludeSocketId && sockId === excludeSocketId) continue;
      const mKeys = new Set(collectNormalizedKeys(member.id, member.employeeCode, member.email));
      if (normalized.some(k => mKeys.has(k))) return true;
    }
  }
  return false;
};

const broadcastBusyState = () => {
  if (!io) return;
  io.to('company').emit('users:busy_state', { busyKeys: getBusyUserKeys() });
};

const markSocketBusy = (socketId, keys, meta = {}) => {
  if (!socketId) return;
  const norm = collectNormalizedKeys(keys);
  if (norm.length === 0) return;
  const prev = busyUsersBySocketMap.get(socketId);
  const merged = new Set(prev ? prev.keys : []);
  norm.forEach(k => merged.add(k));
  busyUsersBySocketMap.set(socketId, {
    keys: merged,
    callId: meta.callId || prev?.callId || null,
    conversationId: meta.conversationId || prev?.conversationId || null
  });
  broadcastBusyState();
};

const clearSocketBusy = (socketId) => {
  if (!socketId || !busyUsersBySocketMap.has(socketId)) return;
  busyUsersBySocketMap.delete(socketId);
  broadcastBusyState();
};

const getConversationMemberIds = async (conversationId, explicitMemberIds = []) => {
  const ids = new Set(
    (Array.isArray(explicitMemberIds) ? explicitMemberIds : [])
      .filter(v => v && !['all', 'all_it', 'all_marketing'].includes(String(v).toLowerCase()))
      .map(v => String(v).trim())
  );
  if (conversationId) {
    try {
      const Conversation = require('../../modules/crm/models/Conversation');
      const Employee = require('../../modules/hr/models/Employee');
      const { resolveChannelMembers } = require('../../modules/crm/utils/channelMembership');
      const conv = await Conversation.findOne({ id: String(conversationId) })
        .select('id type members excludedMembers participants createdBy creatorCode')
        .lean();
      if (conv) {
        const activeEmps = await Employee.find({
          status: { $nin: ['relieved', 'terminated', 'resigned_archived', 'resigned', 'inactive', 'suspended'] },
          isActive: { $ne: false }
        })
          .select('_id employeeCode department role systemRole status isActive resignation isAdmin isSuperAdmin isDelegatedAdmin')
          .lean();
        const { memberIds } = resolveChannelMembers(conv, activeEmps);
        memberIds.forEach(m => ids.add(String(m).trim()));
      }
    } catch (_) {}
  }
  if (conversationId) {
    huddleTargetsMap.set(String(conversationId), ids);
  }
  return ids;
};

const broadcastHuddleState = (conversationId) => {
  if (!io || !conversationId) return;
  const convKey = String(conversationId);
  const roomMap = activeHuddlesMap.get(convKey);
  const members = roomMap ? Array.from(roomMap.values()) : [];
  const payload = {
    conversationId: convKey,
    members,
    activeCount: members.length
  };
  io.to(`voice:${convKey}`).emit('huddle:state', payload);
  io.to(`chat:${convKey}`).emit('huddle:state', payload);
  const targetIds = huddleTargetsMap.get(convKey);
  if (targetIds && targetIds.size > 0) {
    const emittedRooms = new Set();
    targetIds.forEach(rawId => {
      const idStr = String(rawId).trim();
      if (!idStr) return;
      [idStr, idStr.toUpperCase()].forEach(r => {
        if (!emittedRooms.has(r)) {
          emittedRooms.add(r);
          io.to(`user:${r}`).emit('huddle:state', payload);
        }
      });
    });
  }
};

function initSocket(server) {
  if (io) return io;

  io = new Server(server, {
    cors: {
      origin: (origin, callback) => {
        // Dynamically allow client origin so credentials: true works seamlessly without wildcard CORS rejection
        callback(null, origin || true);
      },
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
      credentials: true
    },
    transports: ['polling', 'websocket'],
    maxHttpBufferSize: 1e7,
    pingTimeout: 30000,
    pingInterval: 15000
  });

  io.on('connection', (socket) => {
    // Automatically join the company-wide broadcast room
    socket.join('company');

    // Register user-specific room (verifies token authenticity if token provided, otherwise falls back gracefully)
    socket.on('join:user', async (data) => {
      try {
        const { verifyJwt } = require('../utils/authCrypto');
        const token = (data?.token || '').trim();
        const verified = token ? verifyJwt(token) : null;

        if (verified) {
          // Strictly bind to the authenticated token payload
          if (verified.sub) socket.join(`user:${String(verified.sub)}`);
          if (verified.id) socket.join(`user:${String(verified.id)}`);
          if (verified.employeeCode) socket.join(`user:${String(verified.employeeCode).toUpperCase()}`);
          if (verified.email) socket.join(`user:${String(verified.email).toLowerCase().trim()}`);
        }

        // Backward-compatible fallback for un-tokened clients (scoped to provided ID)
        const uid = data?.userId ? String(data.userId) : null;
        const code = data?.employeeCode ? String(data.employeeCode).toUpperCase() : null;
        const email = data?.email ? String(data.email).toLowerCase().trim() : null;
        if (uid) socket.join(`user:${uid}`);
        if (code) socket.join(`user:${code}`);
        if (email) socket.join(`user:${email}`);
        socket.emit('users:busy_state', { busyKeys: getBusyUserKeys() });
        // Re-sync any currently active group huddles strictly for channels this user belongs to
        const userKeys = new Set(collectNormalizedKeys(uid, code, email));
        for (const [convKey, roomMap] of activeHuddlesMap.entries()) {
          if (!roomMap || roomMap.size === 0) continue;
          let targets = huddleTargetsMap.get(convKey);
          if (!targets || targets.size === 0) {
            targets = await getConversationMemberIds(convKey);
          }
          const isMember = targets && targets.size > 0 && Array.from(targets).some(t => userKeys.has(String(t).trim().toLowerCase()));
          if (isMember) {
            const members = Array.from(roomMap.values());
            socket.emit('huddle:state', {
              conversationId: convKey,
              members,
              activeCount: members.length
            });
          }
        }
      } catch (err) {
        console.warn('[SocketManager] Error in join:user:', err.message);
      }
    });

    // Client heartbeat / ping
    socket.on('ping', () => {
      socket.emit('pong', { timestamp: Date.now() });
    });

    // Cross-device / cross-browser real-time synchronization relay
    socket.on('sync:event', (data) => {
      try {
        socket.to('company').emit('sync:event', data);
      } catch (err) {
        console.warn('[SocketManager] Error relaying sync:event:', err.message);
      }
    });

    // 🎙️ WebRTC Real-Time Voice/Video/Screen Signaling Relay (1-on-1 & Dynamic Group Huddle)
    socket.on('voice:join', (data) => {
      try {
        const { conversationId, user, callId, mediaState } = data || {};
        if (!conversationId && !callId) return;
        // Strict Privacy Isolation: 1-on-1 calls lock strictly to call:${callId}
        const roomName = callId ? `call:${callId}` : `voice:${conversationId}`;
        socket.join(roomName);
        markSocketBusy(socket.id, [user?.id, user?.employeeCode, user?.email], { callId, conversationId });

        if (!callId && conversationId) {
          const convKey = String(conversationId);
          if (!activeHuddlesMap.has(convKey)) {
            activeHuddlesMap.set(convKey, new Map());
          }
          activeHuddlesMap.get(convKey).set(socket.id, {
            socketId: socket.id,
            id: user?.id ? String(user.id) : socket.id,
            employeeCode: user?.employeeCode || '',
            name: user?.name || 'Teammate',
            avatar: user?.avatar || '',
            role: user?.role || 'Team Member',
            isMuted: Boolean(mediaState?.isMuted),
            isCameraOn: Boolean(mediaState?.isCameraOn),
            isScreenSharing: Boolean(mediaState?.isScreenSharing),
            joinedAt: Date.now()
          });
          broadcastHuddleState(convKey);
        }

        // Tell existing participants in this room that a new peer joined
        socket.to(roomName).emit('voice:peer_joined', {
          socketId: socket.id,
          user,
          mediaState: mediaState || { isMuted: false, isCameraOn: false, isScreenSharing: false },
          conversationId,
          callId
        });
      } catch (err) {
        console.warn('[SocketManager] voice:join error:', err.message);
      }
    });

    socket.on('voice:media_state', (data) => {
      try {
        const { conversationId, callId, isMuted, isCameraOn, isScreenSharing } = data || {};
        const roomName = callId ? `call:${callId}` : (conversationId ? `voice:${conversationId}` : null);
        if (!roomName) return;

        const mediaPayload = {
          socketId: socket.id,
          conversationId,
          callId,
          isMuted: Boolean(isMuted),
          isCameraOn: Boolean(isCameraOn),
          isScreenSharing: Boolean(isScreenSharing)
        };

        if (!callId && conversationId) {
          const convKey = String(conversationId);
          const roomMap = activeHuddlesMap.get(convKey);
          if (roomMap && roomMap.has(socket.id)) {
            const prev = roomMap.get(socket.id);
            roomMap.set(socket.id, {
              ...prev,
              isMuted: Boolean(isMuted),
              isCameraOn: Boolean(isCameraOn),
              isScreenSharing: Boolean(isScreenSharing)
            });
            broadcastHuddleState(convKey);
          }
        }

        socket.to(roomName).emit('voice:media_state', mediaPayload);
      } catch (err) {
        console.warn('[SocketManager] voice:media_state error:', err.message);
      }
    });

    socket.on('voice:signal', (data) => {
      try {
        const { targetSocketId, signal, user, conversationId, callId } = data || {};
        if (targetSocketId && io) {
          io.to(targetSocketId).emit('voice:signal', {
            senderSocketId: socket.id,
            signal,
            user,
            conversationId,
            callId
          });
        }
      } catch (err) {
        console.warn('[SocketManager] voice:signal error:', err.message);
      }
    });

    socket.on('voice:leave', (data) => {
      try {
        const { conversationId, user, callId } = data || {};
        const roomName = callId ? `call:${callId}` : (conversationId ? `voice:${conversationId}` : null);
        if (roomName) {
          socket.leave(roomName);
          socket.to(roomName).emit('voice:peer_left', {
            socketId: socket.id,
            user,
            conversationId,
            callId
          });
        }
        if (!callId && conversationId) {
          const convKey = String(conversationId);
          const roomMap = activeHuddlesMap.get(convKey);
          if (roomMap) {
            roomMap.delete(socket.id);
            if (roomMap.size === 0) activeHuddlesMap.delete(convKey);
          }
          broadcastHuddleState(convKey);
        }
        clearSocketBusy(socket.id);
      } catch (err) {
        console.warn('[SocketManager] voice:leave error:', err.message);
      }
    });

    // 📞 WhatsApp-Style Live Voice/Video Calling Engine (Targeted 1-on-1 & Group Member Ringing)
    socket.on('call:initiate', async (data) => {
      try {
        const {
          callId,
          caller,
          targetUserId,
          targetEmployeeCode,
          targetEmail,
          conversationId,
          isChannel,
          channelName,
          memberIds,
          callMode = 'audio'
        } = data || {};

        const callPayload = {
          callId: callId || `call_${Date.now()}_${caller?.id || 'anon'}`,
          caller,
          conversationId,
          isChannel: Boolean(isChannel),
          channelName: channelName || '',
          callMode: callMode === 'video' ? 'video' : 'audio',
          callerSocketId: socket.id,
          startedAt: Date.now()
        };

        // Check if 1-on-1 recipient is already on another call before ringing them
        if (!isChannel && isTargetBusy([targetUserId, targetEmployeeCode, targetEmail], socket.id)) {
          socket.emit('call:busy', {
            callId: callPayload.callId,
            conversationId,
            targetUserId,
            targetEmployeeCode,
            reason: 'on_another_call'
          });
          return;
        }

        // Caller joins their own isolated session room
        socket.join(`call:${callPayload.callId}`);
        markSocketBusy(socket.id, [caller?.id, caller?.employeeCode, caller?.email], {
          callId: callPayload.callId,
          conversationId
        });

        activeCallsMap.set(callPayload.callId, {
          callId: callPayload.callId,
          conversationId,
          caller,
          targetUserId,
          targetEmployeeCode,
          isChannel: Boolean(isChannel)
        });

        // Persist call start to MongoDB
        if (dbHelpers?.saveCallStart) {
          dbHelpers.saveCallStart({
            callId: callPayload.callId,
            conversationId,
            caller,
            targetUser: { id: targetUserId, employeeCode: targetEmployeeCode },
            isChannel,
            channelName,
            startedAt: callPayload.startedAt
          });
        }

        if (isChannel) {
          // Group/Channel Targeted Broadcast: Ring ONLY members of this specific group (any size)
          const groupMembers = await getConversationMemberIds(conversationId, memberIds);
          const callerKeys = new Set(
            [caller?.id, caller?.employeeCode, caller?.email]
              .filter(Boolean)
              .map(v => String(v).trim().toLowerCase())
          );
          const emittedRooms = new Set();
          groupMembers.forEach(rawId => {
            const idStr = String(rawId).trim();
            if (!idStr || callerKeys.has(idStr.toLowerCase())) return;
            // Do not interrupt members who are already in another active call
            if (isTargetBusy([idStr], socket.id)) return;
            [idStr, idStr.toUpperCase()].forEach(r => {
              if (!emittedRooms.has(r)) {
                emittedRooms.add(r);
                socket.to(`user:${r}`).emit('call:incoming', callPayload);
              }
            });
          });
          socket.to(`voice:${conversationId}`).emit('call:incoming', callPayload);
          socket.to(`chat:${conversationId}`).emit('call:incoming', callPayload);
          broadcastHuddleState(conversationId);
        } else {
          // 1-on-1 Direct Call: Strictly TARGETED delivery to recipient only
          let targeted = false;
          if (targetUserId) {
            io.to(`user:${String(targetUserId)}`).emit('call:incoming', callPayload);
            targeted = true;
          }
          if (targetEmployeeCode) {
            io.to(`user:${String(targetEmployeeCode).toUpperCase()}`).emit('call:incoming', callPayload);
            targeted = true;
          }
          if (targetEmail) {
            io.to(`user:${String(targetEmail).toLowerCase().trim()}`).emit('call:incoming', callPayload);
            targeted = true;
          }
          if (!targeted && conversationId) {
            socket.to(`voice:${conversationId}`).emit('call:incoming', callPayload);
          }
        }
      } catch (err) {
        console.warn('[SocketManager] call:initiate error:', err.message);
      }
    });

    socket.on('call:accept', (data) => {
      try {
        const { callId, conversationId, callerSocketId, callerId, acceptor } = data || {};
        const acceptedPayload = {
          callId,
          conversationId,
          acceptor,
          acceptorSocketId: socket.id,
          acceptedAt: Date.now()
        };

        // Acceptor joins the isolated call session room
        if (callId) {
          socket.join(`call:${callId}`);
        }
        markSocketBusy(socket.id, [acceptor?.id, acceptor?.employeeCode, acceptor?.email], { callId, conversationId });

        // Persist call acceptance to MongoDB
        if (dbHelpers?.saveCallAccept) {
          dbHelpers.saveCallAccept({
            callId,
            acceptor,
            acceptedAt: acceptedPayload.acceptedAt
          });
        }

        if (callerSocketId) {
          io.to(callerSocketId).emit('call:accepted', acceptedPayload);
        }
        if (callerId) {
          io.to(`user:${String(callerId)}`).emit('call:accepted', acceptedPayload);
        }
        if (callId) {
          socket.to(`call:${callId}`).emit('call:accepted', acceptedPayload);
        }
        if (conversationId) {
          socket.to(`voice:${conversationId}`).emit('call:accepted', acceptedPayload);
          socket.to(`chat:${conversationId}`).emit('call:accepted', acceptedPayload);
        }

        // Notify other devices/tabs of the acceptor that call was answered elsewhere
        const answeredPayload = {
          callId,
          conversationId,
          answeredBySocketId: socket.id,
          acceptor
        };
        if (acceptor?.id) {
          socket.to(`user:${String(acceptor.id)}`).emit('call:answered_elsewhere', answeredPayload);
        }
        if (acceptor?.employeeCode) {
          socket.to(`user:${String(acceptor.employeeCode).toUpperCase()}`).emit('call:answered_elsewhere', answeredPayload);
        }
      } catch (err) {
        console.warn('[SocketManager] call:accept error:', err.message);
      }
    });

    socket.on('call:decline', (data) => {
      try {
        const { callId, conversationId, callerSocketId, callerId, decliner, reason } = data || {};
        if (callId) activeCallsMap.delete(callId);
        const declinedPayload = {
          callId,
          conversationId,
          decliner,
          reason: reason || 'declined'
        };

        // Persist declined call to MongoDB
        if (dbHelpers?.saveCallEnd) {
          dbHelpers.saveCallEnd({
            callId,
            conversationId,
            status: 'declined',
            endedBy: decliner
          });
        }

        if (callerSocketId) {
          io.to(callerSocketId).emit('call:declined', declinedPayload);
        }
        if (callerId) {
          io.to(`user:${String(callerId)}`).emit('call:declined', declinedPayload);
        }
        if (callId) {
          socket.to(`call:${callId}`).emit('call:declined', declinedPayload);
        }
        if (conversationId) {
          socket.to(`voice:${conversationId}`).emit('call:declined', declinedPayload);
          socket.to(`chat:${conversationId}`).emit('call:declined', declinedPayload);
        }

        // Notify other devices of the decliner so ringing stops everywhere
        if (decliner?.id) {
          socket.to(`user:${String(decliner.id)}`).emit('call:cancelled', {
            callId,
            conversationId,
            reason: 'declined_on_other_device'
          });
        }
        if (decliner?.employeeCode) {
          socket.to(`user:${String(decliner.employeeCode).toUpperCase()}`).emit('call:cancelled', {
            callId,
            conversationId,
            reason: 'declined_on_other_device'
          });
        }
      } catch (err) {
        console.warn('[SocketManager] call:decline error:', err.message);
      }
    });

    socket.on('call:cancel', (data) => {
      try {
        const { callId, conversationId, targetUserId, targetEmployeeCode, caller, isChannel } = data || {};
        clearSocketBusy(socket.id);
        if (callId) activeCallsMap.delete(callId);
        const cancelPayload = { callId, conversationId, caller };

        if (callId) {
          socket.to(`call:${callId}`).emit('call:cancelled', cancelPayload);
          socket.leave(`call:${callId}`);
        }

        // Persist cancelled call to MongoDB
        if (dbHelpers?.saveCallEnd) {
          dbHelpers.saveCallEnd({
            callId,
            conversationId,
            status: 'cancelled'
          });
        }

        if (conversationId) {
          socket.to(`voice:${conversationId}`).emit('call:cancelled', cancelPayload);
          socket.to(`chat:${conversationId}`).emit('call:cancelled', cancelPayload);
        }
        if (targetUserId) io.to(`user:${String(targetUserId)}`).emit('call:cancelled', cancelPayload);
        if (targetEmployeeCode) io.to(`user:${String(targetEmployeeCode).toUpperCase()}`).emit('call:cancelled', cancelPayload);
        socket.to('company').emit('call:cancelled', cancelPayload);
      } catch (err) {
        console.warn('[SocketManager] call:cancel error:', err.message);
      }
    });

    socket.on('call:end', (data) => {
      try {
        const { callId, conversationId, durationSeconds, durationText, endedBy, targetUserId, targetEmployeeCode, isChannel } = data || {};
        clearSocketBusy(socket.id);
        if (callId) activeCallsMap.delete(callId);
        const endPayload = {
          callId,
          conversationId,
          durationSeconds: Number(durationSeconds) || 0,
          durationText: durationText || '0s',
          endedBy
        };

        const convKey = conversationId ? String(conversationId) : '';
        const huddleMap = convKey ? activeHuddlesMap.get(convKey) : null;
        if (isChannel || (huddleMap && huddleMap.size > 0)) {
          if (convKey) {
            socket.leave(`voice:${convKey}`);
            if (huddleMap) {
              huddleMap.delete(socket.id);
              if (huddleMap.size === 0) activeHuddlesMap.delete(convKey);
            }
            socket.to(`voice:${convKey}`).emit('voice:peer_left', {
              socketId: socket.id,
              user: endedBy,
              conversationId: convKey,
              callId
            });
            broadcastHuddleState(convKey);
          }
          if (!huddleMap || huddleMap.size === 0) {
            if (convKey) {
              socket.to(`chat:${convKey}`).emit('call:ended', endPayload);
            }
            if (dbHelpers?.saveCallEnd) {
              dbHelpers.saveCallEnd({
                callId,
                conversationId,
                durationSeconds: endPayload.durationSeconds,
                durationText: endPayload.durationText,
                status: (endPayload.durationSeconds > 0 ? 'completed' : 'missed'),
                endedBy
              });
            }
          }
          return;
        }

        if (callId) {
          socket.to(`call:${callId}`).emit('call:ended', endPayload);
          socket.leave(`call:${callId}`);
        }
        if (conversationId) {
          socket.to(`voice:${conversationId}`).emit('call:ended', endPayload);
          socket.to(`chat:${conversationId}`).emit('call:ended', endPayload);
        }
        if (targetUserId) {
          io.to(`user:${String(targetUserId)}`).emit('call:ended', endPayload);
        }
        if (targetEmployeeCode) {
          io.to(`user:${String(targetEmployeeCode).toUpperCase()}`).emit('call:ended', endPayload);
        }
        socket.to('company').emit('call:ended', endPayload);

        // Persist call end & duration to MongoDB
        if (dbHelpers?.saveCallEnd) {
          dbHelpers.saveCallEnd({
            callId,
            conversationId,
            durationSeconds: endPayload.durationSeconds,
            durationText: endPayload.durationText,
            status: (endPayload.durationSeconds > 0 ? 'completed' : 'missed'),
            endedBy
          });
        }
      } catch (err) {
        console.warn('[SocketManager] call:end error:', err.message);
      }
    });

    // ✏️ Live In-Chat Typing Indicator Relay
    socket.on('chat:typing', (data) => {
      try {
        const { conversationId, user, isTyping } = data || {};
        if (!conversationId) return;
        const payload = { conversationId, user, isTyping: Boolean(isTyping) };
        socket.to(`chat:${conversationId}`).emit('chat:typing', payload);
        socket.to('company').emit('chat:typing', payload);
      } catch (err) {
        console.warn('[SocketManager] chat:typing error:', err.message);
      }
    });

    // ❤️ Live In-Chat Emoji Reaction Relay
    socket.on('chat:reaction', (data) => {
      try {
        const { conversationId, messageId, reactions, user } = data || {};
        if (!conversationId || !messageId) return;
        const payload = { conversationId, messageId, reactions, user };
        socket.to(`chat:${conversationId}`).emit('chat:message:reacted', payload);
        socket.to('company').emit('chat:message:reacted', payload);
      } catch (err) {
        console.warn('[SocketManager] chat:reaction error:', err.message);
      }
    });

    // 🖥️ WebRTC Live Screen Sharing Relay
    socket.on('screen:start', (data) => {
      try {
        const {
          conversationId,
          host,
          startedAt,
          targetUserId,
          targetEmployeeCode,
          targetEmail,
          isChannel,
          channelName
        } = data || {};
        if (!conversationId) return;
        const roomName = `screen:${conversationId}`;
        socket.join(roomName);

        const payload = {
          conversationId,
          host: host || {},
          hostSocketId: socket.id,
          isChannel: Boolean(isChannel),
          channelName: channelName || '',
          startedAt: startedAt || Date.now()
        };

        activeScreenHostsMap.set(String(conversationId), {
          hostSocketId: socket.id,
          hostId: host?.id,
          startedAt: payload.startedAt
        });

        // Persist screen share session start to MongoDB Atlas
        if (dbHelpers?.saveScreenStart) {
          dbHelpers.saveScreenStart({
            sessionId: `screen_${payload.startedAt}_${host?.id || 'host'}`,
            conversationId,
            host,
            isChannel,
            channelName,
            startedAt: payload.startedAt
          });
        }

        // Targeted delivery to all recipient rooms
        if (targetUserId) {
          io.to(`user:${String(targetUserId)}`).emit('screen:started', payload);
        }
        if (targetEmployeeCode) {
          io.to(`user:${String(targetEmployeeCode).toUpperCase()}`).emit('screen:started', payload);
        }
        if (targetEmail) {
          io.to(`user:${String(targetEmail).toLowerCase().trim()}`).emit('screen:started', payload);
        }

        socket.to(`chat:${conversationId}`).emit('screen:started', payload);
        socket.to(`voice:${conversationId}`).emit('screen:started', payload);
        socket.to(roomName).emit('screen:started', payload);
        socket.to('company').emit('screen:started', payload);
      } catch (err) {
        console.warn('[SocketManager] screen:start error:', err.message);
      }
    });

    socket.on('screen:join', (data) => {
      try {
        const { conversationId, viewer, hostId } = data || {};
        if (!conversationId) return;
        const roomName = `screen:${conversationId}`;
        socket.join(roomName);

        const joinPayload = {
          viewerSocketId: socket.id,
          viewer,
          conversationId
        };

        // Tell presenter/host in the screen room that a viewer joined and is waiting for stream
        socket.to(roomName).emit('screen:viewer_joined', joinPayload);
        if (hostId) {
          io.to(`user:${String(hostId)}`).emit('screen:viewer_joined', joinPayload);
        }
      } catch (err) {
        console.warn('[SocketManager] screen:join error:', err.message);
      }
    });

    socket.on('screen:signal', (data) => {
      try {
        const { targetSocketId, signal, conversationId } = data || {};
        if (targetSocketId && io) {
          io.to(targetSocketId).emit('screen:signal', {
            senderSocketId: socket.id,
            signal,
            conversationId
          });
        }
      } catch (err) {
        console.warn('[SocketManager] screen:signal error:', err.message);
      }
    });

    socket.on('screen:leave', (data) => {
      try {
        const { conversationId } = data || {};
        if (!conversationId) return;
        const roomName = `screen:${conversationId}`;
        socket.leave(roomName);
        socket.to(roomName).emit('screen:viewer_left', {
          viewerSocketId: socket.id,
          conversationId
        });
      } catch (err) {
        console.warn('[SocketManager] screen:leave error:', err.message);
      }
    });

    socket.on('screen:stop', (data) => {
      try {
        const { conversationId, durationSeconds, durationText, targetUserId, targetEmployeeCode } = data || {};
        if (!conversationId) return;
        activeScreenHostsMap.delete(String(conversationId));
        const roomName = `screen:${conversationId}`;
        const stopPayload = { conversationId, durationSeconds, durationText };

        socket.to(roomName).emit('screen:stopped', stopPayload);
        socket.to(`chat:${conversationId}`).emit('screen:stopped', stopPayload);
        socket.to(`voice:${conversationId}`).emit('screen:stopped', stopPayload);
        socket.to('company').emit('screen:stopped', stopPayload);
        if (targetUserId) {
          io.to(`user:${String(targetUserId)}`).emit('screen:stopped', stopPayload);
        }
        if (targetEmployeeCode) {
          io.to(`user:${String(targetEmployeeCode).toUpperCase()}`).emit('screen:stopped', stopPayload);
        }
        socket.leave(roomName);

        // Persist session end to DB
        if (dbHelpers?.saveScreenStop) {
          dbHelpers.saveScreenStop({ conversationId, durationSeconds, durationText });
        }
      } catch (err) {
        console.warn('[SocketManager] screen:stop error:', err.message);
      }
    });

    socket.on('disconnecting', () => {
      try {
        clearSocketBusy(socket.id);
        for (const room of socket.rooms) {
          if (typeof room === 'string' && room.startsWith('call:')) {
            const callId = room.replace('call:', '');
            const callMeta = activeCallsMap.get(callId);
            const convId = callMeta?.conversationId;
            const endPayload = { callId, conversationId: convId, reason: 'peer_disconnected' };

            socket.to(room).emit('call:ended', endPayload);
            socket.to(room).emit('voice:peer_left', { socketId: socket.id, callId, conversationId: convId });
            if (convId) {
              socket.to(`voice:${convId}`).emit('call:ended', endPayload);
              socket.to(`chat:${convId}`).emit('call:ended', endPayload);
            }
            activeCallsMap.delete(callId);
          }
          if (typeof room === 'string' && room.startsWith('voice:')) {
            const convId = room.replace('voice:', '');
            const roomMap = activeHuddlesMap.get(convId);
            if (roomMap) {
              roomMap.delete(socket.id);
              if (roomMap.size === 0) activeHuddlesMap.delete(convId);
            }
            socket.to(room).emit('voice:peer_left', {
              socketId: socket.id,
              conversationId: convId
            });
            broadcastHuddleState(convId);
            // Only end the group call when the LAST member leaves
            if (!roomMap || roomMap.size === 0) {
              socket.to(`chat:${convId}`).emit('call:ended', {
                conversationId: convId,
                reason: 'peer_disconnected'
              });
            }
          }
          if (typeof room === 'string' && room.startsWith('screen:')) {
            const convId = room.replace('screen:', '');
            const activeHost = activeScreenHostsMap.get(String(convId));
            const isHost = activeHost && activeHost.hostSocketId === socket.id;

            if (isHost) {
              // Only if HOST disconnected!
              activeScreenHostsMap.delete(String(convId));
              const stopPayload = { conversationId: convId, reason: 'host_disconnected' };
              socket.to(room).emit('screen:stopped', stopPayload);
              socket.to(`chat:${convId}`).emit('screen:stopped', stopPayload);
              socket.to(`voice:${convId}`).emit('screen:stopped', stopPayload);
              socket.to('company').emit('screen:stopped', stopPayload);
            } else {
              // A viewer left / disconnected, inform presenter
              socket.to(room).emit('screen:viewer_left', {
                viewerSocketId: socket.id,
                conversationId: convId
              });
            }
          }
        }
      } catch (_) {}
    });

    socket.on('disconnect', () => {
      // Clean disconnect
    });
  });

  return io;
}

function getIO() {
  return io;
}

function emitToAll(event, data) {
  if (io) {
    try {
      io.to('company').emit(event, data);
    } catch (err) {
      console.warn(`[SocketManager] Failed to emit ${event}:`, err.message);
    }
  }
}

function emitToUser(userIdOrCode, event, data) {
  if (io && userIdOrCode) {
    try {
      io.to(`user:${userIdOrCode}`).emit(event, data);
    } catch (err) {
      console.warn(`[SocketManager] Failed to emit ${event} to ${userIdOrCode}:`, err.message);
    }
  }
}

module.exports = {
  initSocket,
  getIO,
  emitToAll,
  emitToUser
};
