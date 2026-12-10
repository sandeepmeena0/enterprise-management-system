/**
 * @file conversationController.js
 * @description Controller for Team Chat Conversations, Channels & Real-time Messaging in MongoDB Atlas.
 */

const Conversation = require('../models/Conversation');
const Employee = require('../../hr/models/Employee');
const { resolveChannelMembers, canUserAccessChannel } = require('../utils/channelMembership');
const { getIstTimeString } = require('../../../shared/utils/dateUtils');

const canUserCreateChannels = (u) => Boolean(
  u && (
    u.isAdmin ||
    u.isSuperAdmin ||
    u.systemRole === 'admin' ||
    u.systemRole === 'hr' ||
    u.systemRole === 'team_leader' ||
    u.isDelegatedAdmin ||
    u.permissions?.createChannels === true ||
    u.permissions?.allAccess === true
  )
);

const canUserAuditMessages = (u) => {
  if (!u) return false;
  if (u.isSuperAdmin === true || String(u.employeeCode || '').toUpperCase() === 'ADM-001') return true;
  if (u.permissions?.auditMessages === true) return true;
  if (u.permissions?.auditMessages === false) return false;
  return Boolean(u.isAdmin || String(u.systemRole || '').toLowerCase() === 'admin');
};

const canUserManageChannelMembers = (u, conv) => {
  if (!u) return false;
  if (canUserCreateChannels(u)) return true;
  const uId = String(u._id || u.id || '').trim().toLowerCase();
  const uCode = String(u.employeeCode || '').trim().toLowerCase();
  return Boolean(
    (uId && String(conv?.createdBy || '').trim().toLowerCase() === uId) ||
    (uCode && String(conv?.creatorCode || '').trim().toLowerCase() === uCode)
  );
};

function emitConversationEvent(conv, event, data) {
  try {
    const { emitToAll, emitToUser } = require('../../../shared/socket/socketManager');
    const isDm = conv && (conv.type === 'dm' || (!conv.type && !String(conv.id || '').startsWith('channel_')));
    if (isDm && Array.isArray(conv.participants) && conv.participants.length > 0) {
      const seen = new Set();
      conv.participants.forEach(p => {
        if (!p) return;
        const ids = [];
        if (typeof p === 'object') {
          if (p._id) ids.push(String(p._id));
          if (p.id) ids.push(String(p.id));
          if (p.employeeCode) ids.push(String(p.employeeCode));
        } else {
          ids.push(String(p));
        }
        ids.forEach(id => {
          if (id && !seen.has(id)) {
            seen.add(id);
            emitToUser(id, event, data);
          }
        });
      });
    } else {
      emitToAll(event, data);
    }
  } catch (_) {}
}

const SEED_CHANNELS = [
  {
    id: 'channel_general',
    type: 'channel',
    name: 'General',
    channelName: '#general',
    description: 'Company-wide open discussion, daily greetings, and team collaboration',
    avatar: 'https://images.unsplash.com/photo-1522071820081-009f0129c71c?w=120',
    members: ['all'],
    isOnline: true,
    lastMessage: 'Welcome to Inforag Technology official workspace chat!',
    lastMessageTime: '09:00 AM',
    unreadCount: 0,
    messages: [
      {
        id: 'msg_gen_init',
        conversationId: 'channel_general',
        senderId: 'ADM-001',
        senderName: 'Inforag Admin',
        senderAvatar: 'https://images.unsplash.com/photo-1472099645785-5658abf4ff4e?w=120',
        senderRole: 'Administrator',
        text: '👋 Welcome everyone to the Inforag Technology company chat! Feel free to collaborate, share project updates, photos, videos, documents, and connect with teammates.',
        attachments: [],
        timestamp: '09:00 AM',
        createdAt: 1730000000000,
        readBy: ['ADM-001']
      }
    ]
  },
  {
    id: 'channel_it_dev',
    type: 'channel',
    name: 'IT & Software Development',
    channelName: '#it-software-development',
    description: 'Code architecture, sprint deliverables, bug fixes & tech stack updates',
    avatar: 'https://images.unsplash.com/photo-1555066931-4365d14bab8c?w=120',
    members: ['all_it'],
    isOnline: true,
    lastMessage: 'All sprint environments are live and operational.',
    lastMessageTime: '09:15 AM',
    unreadCount: 0,
    messages: [
      {
        id: 'msg_it_init',
        conversationId: 'channel_it_dev',
        senderId: 'ADM-001',
        senderName: 'Inforag Admin',
        senderAvatar: 'https://images.unsplash.com/photo-1472099645785-5658abf4ff4e?w=120',
        senderRole: 'Administrator',
        text: '💻 IT & Software Development channel is active. Share code files, pull request reviews, architecture diagrams, and testing logs here.',
        attachments: [],
        timestamp: '09:15 AM',
        createdAt: 1730000100000,
        readBy: ['ADM-001']
      }
    ]
  },
  {
    id: 'channel_marketing',
    type: 'channel',
    name: 'Digital Marketing & Growth',
    channelName: '#digital-marketing',
    description: 'Campaigns, SEO, PPC Ads, SMM, copywriting and creative design discussions',
    avatar: 'https://images.unsplash.com/photo-1460925895917-afdab827c52f?w=120',
    members: ['all_marketing'],
    isOnline: true,
    lastMessage: 'Weekly campaign creatives and review assets.',
    lastMessageTime: '10:30 AM',
    unreadCount: 0,
    messages: [
      {
        id: 'msg_mkt_init',
        conversationId: 'channel_marketing',
        senderId: 'ADM-001',
        senderName: 'Inforag Admin',
        senderAvatar: 'https://images.unsplash.com/photo-1472099645785-5658abf4ff4e?w=120',
        senderRole: 'Administrator',
        text: '🚀 Digital Marketing hub is ready! Share campaign creatives, Google & Meta Ads performance reports, SEO audit sheets, and copy decks.',
        attachments: [],
        timestamp: '10:30 AM',
        createdAt: 1730000200000,
        readBy: ['ADM-001']
      }
    ]
  },
  {
    id: 'channel_announcements',
    type: 'channel',
    name: 'Company Announcements',
    channelName: '#announcements',
    description: 'Official corporate notices, policy updates, and executive announcements',
    avatar: 'https://images.unsplash.com/photo-1557804506-669a67965ba0?w=120',
    members: ['all'],
    isOnline: true,
    lastMessage: 'Official guidelines and company updates.',
    lastMessageTime: 'Yesterday',
    unreadCount: 0,
    messages: [
      {
        id: 'msg_ann_init',
        conversationId: 'channel_announcements',
        senderId: 'ADM-001',
        senderName: 'HR & Executive Team',
        senderAvatar: 'https://images.unsplash.com/photo-1472099645785-5658abf4ff4e?w=120',
        senderRole: 'Executive',
        text: '📢 This channel is reserved for official Inforag Technology company-wide announcements, policy rollouts, and holiday reminders.',
        attachments: [],
        timestamp: 'Yesterday',
        createdAt: 1729900000000,
        readBy: ['ADM-001']
      }
    ]
  }
];

const stripHeavyAttachmentData = (convObj, isLite) => {
  if (!convObj || !Array.isArray(convObj.messages)) return convObj;
  // Cap messages per conversation to latest 200 messages (call logs & text are tiny; heavy attachments are stripped below)
  if (convObj.messages.length > 200) {
    convObj.messages = convObj.messages.slice(-200);
  }
  convObj.messages = convObj.messages.map(m => {
    if (!m || !Array.isArray(m.attachments) || m.attachments.length === 0) return m;
    return {
      ...m,
      attachments: m.attachments.map(att => {
        if (!att) return att;
        const rawLen = typeof att.dataUrl === 'string' ? att.dataUrl.length : 0;
        if (rawLen > 500) {
          return {
            ...att,
            dataUrl: '',
            hasFullMedia: true,
            conversationId: convObj.id
          };
        }
        return att;
      })
    };
  });
  return convObj;
};

exports.getConversations = async (req, res) => {
  try {
    const isLite = req.query.lite === '1' || req.query.lite === 'true';
    let convs = await Conversation.find().sort({ updatedAt: -1 }).lean();

    if (!convs || convs.length === 0) {
      await Conversation.insertMany(SEED_CHANNELS);
      convs = await Conversation.find().sort({ updatedAt: -1 }).lean();
    }

    const activeEmployees = await Employee.find({
      status: { $nin: ['relieved', 'terminated', 'resigned_archived', 'resigned', 'inactive', 'suspended'] },
      isActive: { $ne: false }
    })
      .select('_id employeeCode name avatar role systemRole department email status isActive resignation isAdmin isSuperAdmin isDelegatedAdmin')
      .lean();

    const userId = req.headers['x-user-id'] || req.user?.id || req.user?._id;
    const userCode = req.headers['x-user-code'] || req.user?.employeeCode;
    const userEmail = req.headers['x-user-email'] || req.user?.email;

    const userIdentifiers = [userId, userCode, userEmail]
      .filter(Boolean)
      .map(id => String(id).toLowerCase().trim());

    convs = convs.map(c => {
      if (c.type === 'channel') {
        const { resolvedMembers, memberIds, isAutoChannel } = resolveChannelMembers(c, activeEmployees);
        return {
          ...c,
          resolvedMembers,
          memberCount: resolvedMembers.length,
          resolvedMemberIds: memberIds,
          isAutoChannel
        };
      }
      return c;
    });

    const callerCanAuditMessages = canUserAuditMessages(req.user);
    const includeAllForAdmin = callerCanAuditMessages && (req.query.includeAll === '1' || req.query.includeAll === 'true');
    const userJoinMs = (!callerCanAuditMessages && req.user?.createdAt) ? new Date(req.user.createdAt).getTime() : 0;
    const strictIdentifiers = [userId, userEmail]
      .filter(Boolean)
      .map(id => String(id).toLowerCase().trim());

    if (!includeAllForAdmin && (userIdentifiers.length > 0 || req.user)) {
      convs = convs.filter(c => {
        if (c.type === 'channel') {
          return canUserAccessChannel(c, req.user || { _id: userId, employeeCode: userCode, email: userEmail }, c.resolvedMembers);
        }
        const convTimeMs = new Date(c.updatedAt || c.createdAt || 0).getTime();
        const isMatchedByStrictId = (() => {
          if (strictIdentifiers.length === 0) return false;
          if (Array.isArray(c.participants) && c.participants.length > 0) {
            return c.participants.some(p => strictIdentifiers.includes(String(p).toLowerCase().trim()));
          }
          const pId = String(c.participantId || '').toLowerCase().trim();
          const pEmail = String(c.participantEmail || '').toLowerCase().trim();
          const cId = String(c.createdBy || '').toLowerCase().trim();
          return strictIdentifiers.some(u => [pId, pEmail, cId].includes(u));
        })();

        // Prevent a newly created employee with a recycled employeeCode from inheriting a deleted employee's old DMs
        if (userJoinMs > 0 && !isMatchedByStrictId && convTimeMs > 0 && convTimeMs < userJoinMs) {
          return false;
        }

        if (Array.isArray(c.participants) && c.participants.length > 0) {
          return c.participants.some(p => {
            const pStr = String(p).toLowerCase().trim();
            return userIdentifiers.includes(pStr);
          });
        }
        const pId = String(c.participantId || '').toLowerCase().trim();
        const pCode = String(c.participantCode || '').toLowerCase().trim();
        const pEmail = String(c.participantEmail || '').toLowerCase().trim();
        const cId = String(c.createdBy || '').toLowerCase().trim();
        const cCode = String(c.creatorCode || '').toLowerCase().trim();

        return userIdentifiers.some(u => [pId, pCode, pEmail, cId, cCode].includes(u));
      });
    }

    // Clean and deduplicate messages across conversations to eliminate database-level duplicate keys
    convs = convs.map(c => {
      const convObj = c.toObject ? c.toObject() : c;
      if (Array.isArray(convObj.messages)) {
        const seen = new Set();
        const dedupedMsgs = [];
        for (const m of convObj.messages) {
          if (!m) continue;
          const k = m.id || `${m.senderId || ''}_${m.createdAt || ''}_${m.text || ''}`;
          if (!seen.has(k)) {
            seen.add(k);
            dedupedMsgs.push(m);
          }
        }
        if (dedupedMsgs.length !== convObj.messages.length) {
          convObj.messages = dedupedMsgs;
          // Async background cleanup in MongoDB Atlas
          Conversation.updateOne({ id: convObj.id }, { $set: { messages: dedupedMsgs } }).catch(() => {});
        }
      }
      const stripped = stripHeavyAttachmentData(convObj, isLite);
      if (!callerCanAuditMessages && userJoinMs > 0 && Array.isArray(stripped.messages)) {
        stripped.messages = stripped.messages.filter(m => Number(m?.createdAt || 0) >= userJoinMs);
        if (stripped.messages.length === 0) {
          stripped.lastMessage = '';
          stripped.lastMessageTime = '';
          stripped.unreadCount = 0;
        } else {
          const lastM = stripped.messages[stripped.messages.length - 1];
          stripped.lastMessage = lastM.isDeletedForEveryone
            ? 'This message was deleted'
            : (lastM.text || (Array.isArray(lastM.attachments) && lastM.attachments.length > 0 ? 'Attachment' : ''));
          stripped.lastMessageTime = lastM.timestamp || stripped.lastMessageTime || '';
        }
      }
      if (!callerCanAuditMessages && Array.isArray(stripped.messages)) {
        stripped.messages = stripped.messages.map(m => {
          if (!m?.isDeletedForEveryone) return m;
          return {
            ...m,
            text: '',
            attachments: [],
            replyTo: undefined
          };
        });
      }
      return stripped;
    });

    res.json({
      success: true,
      data: convs
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

exports.getMessageAttachments = async (req, res) => {
  try {
    const { id, messageId } = req.params;
    const conv = await Conversation.findOne({ id }).lean();
    if (!conv) {
      return res.status(404).json({ success: false, message: 'Conversation not found' });
    }
    const msg = (conv.messages || []).find(m => String(m.id || '') === String(messageId));
    if (!msg || !Array.isArray(msg.attachments)) {
      return res.status(404).json({ success: false, message: 'Message or attachments not found' });
    }
    res.set('Cache-Control', 'private, max-age=86400');
    res.json({
      success: true,
      data: msg.attachments
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

exports.getAttachmentMedia = async (req, res) => {
  try {
    const { id, attId } = req.params;
    const conv = await Conversation.findOne({ id }).lean();
    if (!conv) {
      return res.status(404).json({ success: false, message: 'Conversation not found' });
    }
    let foundAtt = null;
    for (const msg of (conv.messages || [])) {
      if (!Array.isArray(msg?.attachments)) continue;
      const match = msg.attachments.find(a => String(a?.id || '') === String(attId));
      if (match) {
        foundAtt = match;
        break;
      }
    }
    if (!foundAtt) {
      return res.status(404).json({ success: false, message: 'Attachment not found' });
    }
    res.set('Cache-Control', 'private, max-age=86400');
    res.json({
      success: true,
      data: {
        id: foundAtt.id,
        name: foundAtt.name,
        category: foundAtt.category,
        mimeType: foundAtt.mimeType,
        sizeFormatted: foundAtt.sizeFormatted,
        sizeBytes: foundAtt.sizeBytes,
        thumbDataUrl: foundAtt.thumbDataUrl || '',
        dataUrl: foundAtt.dataUrl || ''
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

exports.createConversation = async (req, res) => {
  try {
    const u = req.user;
    const data = { ...(req.body || {}) };
    if (!data.id) {
      return res.status(400).json({ success: false, message: 'Conversation id is required' });
    }

    const isChannel = data.type === 'channel' || String(data.id).startsWith('channel_');
    let conv = await Conversation.findOne({ id: data.id });

    if (isChannel && !conv && u && !canUserCreateChannels(u)) {
      return res.status(403).json({
        success: false,
        message: 'Access denied: You need "Create Group Channels" permission from Admin to create a new group.'
      });
    }

    if (isChannel && u) {
      const creatorKeys = [u._id ? String(u._id) : '', u.employeeCode ? String(u.employeeCode).toUpperCase() : ''].filter(Boolean);
      const mergedMembers = Array.from(new Set([...(Array.isArray(data.members) ? data.members : []), ...creatorKeys]));
      data.members = mergedMembers;
      data.participants = Array.from(new Set([...(Array.isArray(data.participants) ? data.participants : []), ...mergedMembers]));
      if (!data.createdBy) data.createdBy = u._id ? String(u._id) : (u.employeeCode || '');
      if (!data.creatorCode) data.creatorCode = u.employeeCode || '';
      if (!data.createdByName) data.createdByName = u.name || 'Admin';
    }

    if (conv) {
      Object.assign(conv, data);
      await conv.save();
    } else {
      conv = new Conversation(data);
      await conv.save();
    }

    let responseConv = conv.toObject ? conv.toObject() : conv;
    if (isChannel) {
      const activeEmployees = await Employee.find({
        status: { $nin: ['relieved', 'terminated', 'resigned_archived', 'resigned', 'inactive', 'suspended'] },
        isActive: { $ne: false }
      })
        .select('_id employeeCode name avatar role systemRole department email status isActive resignation isAdmin isSuperAdmin isDelegatedAdmin')
        .lean();
      const { resolvedMembers, memberIds, isAutoChannel } = resolveChannelMembers(responseConv, activeEmployees);
      responseConv = {
        ...responseConv,
        resolvedMembers,
        memberCount: resolvedMembers.length,
        resolvedMemberIds: memberIds,
        isAutoChannel
      };
    }

    emitConversationEvent(responseConv, 'chat:conversation:updated', { conversation: responseConv });
    res.status(conv ? 200 : 201).json({ success: true, data: responseConv });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

exports.sendMessage = async (req, res) => {
  try {
    const { id } = req.params;
    const message = req.body;

    let conv = await Conversation.findOne({ id });
    if (!conv) {
      // Auto-upsert conversation container if missing
      conv = new Conversation({
        id,
        type: id.startsWith('channel_') ? 'channel' : 'dm',
        channelName: id.startsWith('channel_') ? `#${id.replace('channel_', '')}` : undefined,
        name: id.startsWith('channel_') ? id.replace('channel_', '') : undefined,
        participants: message.participants || [message.senderId],
        messages: [message],
        lastMessage: message.text || (message.attachments?.length ? `📎 Shared ${message.attachments.length} file(s)` : 'Attachment'),
        lastMessageTime: message.timestamp || getIstTimeString()
      });
      await conv.save();
      emitConversationEvent(conv, 'chat:message', { conversationId: id, message, conversation: conv });
      return res.status(201).json({ success: true, data: conv });
    }

    // Deduplicate existing messages in MongoDB document
    const seenMsgKeys = new Set();
    const cleanExisting = [];
    (conv.messages || []).forEach(m => {
      if (!m) return;
      const k = m.id || `${m.senderId || ''}_${m.createdAt || ''}_${m.text || ''}`;
      if (!seenMsgKeys.has(k)) {
        seenMsgKeys.add(k);
        cleanExisting.push(m);
      }
    });
    conv.messages = cleanExisting;

    // Check if message is already recorded to avoid duplicates
    const alreadyExists = conv.messages.some(m => m.id === message.id);
    if (!alreadyExists) {
      conv.messages.push(message);
    }

    // Cap message history to latest 300 messages per conversation to preserve MongoDB 16MB document boundary
    if (conv.messages.length > 300) {
      conv.messages = conv.messages.slice(-300);
    }

    conv.lastMessage = message.text || (message.attachments?.length ? `📎 Shared ${message.attachments.length} file(s)` : 'Attachment');
    conv.lastMessageTime = message.timestamp || getIstTimeString();

    await conv.save();
    try {
      const socketMessage = Array.isArray(message?.attachments) && message.attachments.length > 0
        ? {
            ...message,
            attachments: message.attachments.map(att => {
              if (att && typeof att.dataUrl === 'string' && att.dataUrl.length > 40000) {
                return { ...att, dataUrl: '', hasFullMedia: true, conversationId: id };
              }
              return att;
            })
          }
        : message;
      emitConversationEvent(conv, 'chat:message', { conversationId: id, message: socketMessage });
    } catch (_) {}
    res.json({ success: true, data: conv });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

exports.markAsRead = async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.body?.userId || req.headers['x-user-id'] || req.user?._id || req.user?.id;
    const userCode = req.body?.userCode || req.headers['x-user-code'] || req.user?.employeeCode;
    const userEmail = req.body?.userEmail || req.headers['x-user-email'] || req.user?.email;
    if (!userId && !userCode && !userEmail) {
      return res.status(400).json({ success: false, message: 'User ID is required' });
    }

    const conv = await Conversation.findOne({ id }).lean();
    if (!conv) {
      return res.status(404).json({ success: false, message: 'Conversation not found' });
    }

    const identifiers = [userId, userCode, userEmail].filter(Boolean).map(x => String(x).toLowerCase().trim());
    let updated = false;
    const nextMessages = Array.isArray(conv.messages) ? conv.messages.map(msg => {
      const readBy = Array.isArray(msg.readBy) ? [...msg.readBy] : [];
      const hasRead = readBy.some(r => identifiers.includes(String(r).toLowerCase().trim()));
      if (!hasRead) {
        if (userId) readBy.push(String(userId));
        if (userCode && String(userCode) !== String(userId)) readBy.push(String(userCode));
        if (userEmail && String(userEmail) !== String(userId)) readBy.push(String(userEmail).toLowerCase());
        updated = true;
        return { ...msg, readBy };
      }
      return msg;
    }) : [];

    let savedConv = conv;
    if (updated) {
      savedConv = await Conversation.findOneAndUpdate(
        { id },
        { $set: { messages: nextMessages } },
        { new: true }
      ).lean() || { ...conv, messages: nextMessages };
      emitConversationEvent(savedConv, 'chat:conversation:updated', { conversation: savedConv });
    }

    res.json({ success: true, data: savedConv });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

exports.syncBatch = async (req, res) => {
  try {
    const { conversations: batchConvs } = req.body;
    if (!Array.isArray(batchConvs) || batchConvs.length === 0) {
      return res.json({ success: true, count: 0 });
    }

    let syncedCount = 0;
    for (const item of batchConvs) {
      if (!item.id) continue;
      let existing = await Conversation.findOne({ id: item.id });
      if (!existing) {
        existing = new Conversation(item);
        await existing.save();
        syncedCount++;
      } else {
        // Merge messages if remote has fewer
        const remoteMsgIds = new Set(existing.messages.map(m => m.id));
        let addedMsg = false;
        (item.messages || []).forEach(m => {
          if (!remoteMsgIds.has(m.id)) {
            existing.messages.push(m);
            addedMsg = true;
          }
        });
        if (addedMsg) {
          existing.lastMessage = item.lastMessage || existing.lastMessage;
          existing.lastMessageTime = item.lastMessageTime || existing.lastMessageTime;
          await existing.save();
          syncedCount++;
        }
      }
    }

    res.json({ success: true, count: syncedCount });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

exports.deleteMessage = async (req, res) => {
  try {
    const { id, messageId } = req.params;
    const conv = await Conversation.findOne({ id });
    if (!conv) {
      return res.status(404).json({ success: false, message: 'Conversation not found' });
    }

    if (Array.isArray(conv.messages)) {
      const targetMsg = conv.messages.find(m => m && String(m.id) === String(messageId));
      if (targetMsg) {
        const actor = req.user;
        if (actor) {
          const isActorAdmin = Boolean(actor.isAdmin || actor.isSuperAdmin || String(actor.systemRole || '').toLowerCase() === 'admin');
          const actorIds = [actor._id, actor.id, actor.employeeCode, actor.email].filter(Boolean).map(v => String(v).toLowerCase().trim());
          const msgIds = [targetMsg.senderId, targetMsg.senderCode, targetMsg.senderEmail].filter(Boolean).map(v => String(v).toLowerCase().trim());
          if (!isActorAdmin && !msgIds.some(idStr => actorIds.includes(idStr))) {
            return res.status(403).json({ success: false, message: 'You can only delete your own messages.' });
          }
        }
        targetMsg.isDeletedForEveryone = true;
        targetMsg.deletedAt = Date.now();
        targetMsg.deletedBy = {
          id: String(req.user?.id || req.user?._id || req.headers['x-user-id'] || ''),
          name: req.user?.name || req.body?.deletedBy?.name || 'User',
          role: req.user?.role || ''
        };
      }

      if (conv.messages.length > 0) {
        const lastMsg = conv.messages[conv.messages.length - 1];
        conv.lastMessage = lastMsg.isDeletedForEveryone
          ? '🚫 Message deleted'
          : (lastMsg.text || (lastMsg.attachments?.length ? `📎 Shared ${lastMsg.attachments.length} file(s)` : 'Attachment'));
        conv.lastMessageTime = lastMsg.timestamp || '';
      } else {
        conv.lastMessage = '';
        conv.lastMessageTime = '';
      }

      conv.markModified('messages');
      await conv.save();
      emitConversationEvent(conv, 'chat:message:deleted', {
        conversationId: id,
        messageId,
        isDeletedForEveryone: true,
        deletedAt: targetMsg?.deletedAt || Date.now(),
        deletedBy: targetMsg?.deletedBy || null
      });
    }

    res.json({ success: true, messageId, conversationId: id });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

exports.reactToMessage = async (req, res) => {
  try {
    const { id, messageId } = req.params;
    const { emoji, user } = req.body || {};
    if (!emoji || !user) {
      return res.status(400).json({ success: false, message: 'Emoji and user details are required' });
    }

    const conv = await Conversation.findOne({ id });
    if (!conv) {
      return res.status(404).json({ success: false, message: 'Conversation not found' });
    }

    const userId = String(user.id || user._id || user.employeeCode || 'anon');
    const userName = user.name || 'Teammate';

    let updatedReactions = [];
    if (Array.isArray(conv.messages)) {
      const msg = conv.messages.find(m => m && String(m.id) === String(messageId));
      if (msg) {
        if (!Array.isArray(msg.reactions)) msg.reactions = [];

        const existingReactionIndex = msg.reactions.findIndex(r => r.emoji === emoji);
        if (existingReactionIndex !== -1) {
          const r = msg.reactions[existingReactionIndex];
          const userIdx = (r.users || []).findIndex(u => String(u?.id || u) === userId);
          if (userIdx !== -1) {
            r.users.splice(userIdx, 1);
            if (r.users.length === 0) {
              msg.reactions.splice(existingReactionIndex, 1);
            }
          } else {
            r.users.push({ id: userId, name: userName });
          }
        } else {
          msg.reactions.push({
            emoji,
            users: [{ id: userId, name: userName }]
          });
        }
        updatedReactions = msg.reactions;
        await conv.save();
        emitConversationEvent(conv, 'chat:message:reacted', {
          conversationId: id,
          messageId,
          reactions: updatedReactions,
          user
        });
      }
    }

    res.json({ success: true, conversationId: id, messageId, reactions: updatedReactions });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

exports.updateChannelMembers = async (req, res) => {
  try {
    const u = req.user;
    const { id } = req.params;
    const { action = 'add', memberIds = [] } = req.body || {};

    const conv = await Conversation.findOne({ id });
    if (!conv || conv.type !== 'channel') {
      return res.status(404).json({ success: false, message: 'Group / Channel not found' });
    }

    if (u && !canUserManageChannelMembers(u, conv)) {
      return res.status(403).json({
        success: false,
        message: 'Access denied: Only Admin, HR, Team Leaders, or the group creator can manage members.'
      });
    }

    const cleanIds = (Array.isArray(memberIds) ? memberIds : [memberIds])
      .filter(Boolean)
      .map(v => String(v).trim());

    const currentMembers = new Set(Array.isArray(conv.members) ? conv.members : []);
    const currentExcluded = new Set(Array.isArray(conv.excludedMembers) ? conv.excludedMembers : []);

    if (action === 'remove') {
      const lowerRemove = new Set(cleanIds.map(v => v.toLowerCase()));
      conv.members = Array.from(currentMembers).filter(m => !lowerRemove.has(String(m).toLowerCase()));
      cleanIds.forEach(cid => currentExcluded.add(cid));
      conv.excludedMembers = Array.from(currentExcluded);
    } else if (action === 'set') {
      conv.members = Array.from(new Set(cleanIds));
      conv.excludedMembers = [];
    } else {
      // 'add'
      const lowerAdd = new Set(cleanIds.map(v => v.toLowerCase()));
      cleanIds.forEach(cid => currentMembers.add(cid));
      conv.members = Array.from(currentMembers);
      conv.excludedMembers = Array.from(currentExcluded).filter(m => !lowerAdd.has(String(m).toLowerCase()));
    }

    conv.participants = Array.from(new Set([...(conv.members || []), ...(conv.participants || [])]));
    await conv.save();

    const activeEmployees = await Employee.find({
      status: { $nin: ['relieved', 'terminated', 'resigned_archived', 'resigned', 'inactive', 'suspended'] },
      isActive: { $ne: false }
    })
      .select('_id employeeCode name avatar role systemRole department email status isActive resignation isAdmin isSuperAdmin isDelegatedAdmin')
      .lean();

    const responseConv = conv.toObject();
    const { resolvedMembers, memberIds: resolvedIds, isAutoChannel } = resolveChannelMembers(responseConv, activeEmployees);
    const enriched = {
      ...responseConv,
      resolvedMembers,
      memberCount: resolvedMembers.length,
      resolvedMemberIds: resolvedIds,
      isAutoChannel
    };

    emitConversationEvent(enriched, 'chat:conversation:updated', { conversation: enriched });
    res.json({ success: true, data: enriched });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

exports.togglePinMessage = async (req, res) => {
  try {
    const { id, messageId } = req.params;
    const conv = await Conversation.findOne({ id });
    if (!conv) {
      return res.status(404).json({ success: false, message: 'Conversation not found' });
    }
    const pinned = Array.isArray(conv.pinnedMessageIds) ? [...conv.pinnedMessageIds] : [];
    const idx = pinned.indexOf(messageId);
    if (idx !== -1) {
      pinned.splice(idx, 1);
    } else {
      pinned.unshift(messageId);
    }
    conv.pinnedMessageIds = pinned.slice(0, 10);
    await conv.save();
    emitConversationEvent(conv, 'chat:conversation:updated', { conversation: conv });
    res.json({ success: true, data: { pinnedMessageIds: conv.pinnedMessageIds } });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

exports.deleteConversation = async (req, res) => {
  try {
    const { id } = req.params;
    const actor = req.user;
    const isAdminActor = Boolean(
      actor && (
        actor.isAdmin ||
        actor.isSuperAdmin ||
        String(actor.employeeCode || '').toUpperCase() === 'ADM-001' ||
        String(actor.systemRole || '').toLowerCase() === 'admin' ||
        String(actor.role || '').toLowerCase().includes('admin')
      )
    );
    if (!isAdminActor) {
      return res.status(403).json({ success: false, message: 'Only Admin can delete groups or channels.' });
    }

    if (id === 'channel_general') {
      return res.status(400).json({ success: false, message: 'Core #general channel cannot be deleted.' });
    }

    const conv = await Conversation.findOne({ id });
    if (!conv) {
      return res.status(404).json({ success: false, message: 'Group/channel not found.' });
    }

    await Conversation.deleteOne({ id });
    emitConversationEvent(conv, 'chat:conversation:deleted', { conversationId: id });
    res.json({ success: true, id, message: 'Group deleted successfully.' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};
