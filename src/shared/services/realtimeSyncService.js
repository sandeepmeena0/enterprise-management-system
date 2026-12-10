/**
 * @file realtimeSyncService.js
 * @description Centralized Real-time Cross-Tab & Cross-Device Synchronization Engine
 * using the browser BroadcastChannel API and custom event bridges.
 * 
 * Ensures that whenever an employee starts, pauses, or completes a task,
 * or when an Admin controls an employee's timer, all tabs, roles, and windows
 * update with zero latency and maintain matching elapsed times.
 */

import { subscribeSocketEvent, emitSocketEvent } from './socketService';
import { KEYS } from './storageService';
import { getIstTimeString, getLocalDateString } from '../utils/dateUtils';

const getLocalDateStr = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const SYNC_CHANNEL_NAME = 'inforag_realtime_sync_v1';

let syncChannel = null;
try {
  if (typeof window !== 'undefined' && typeof window.BroadcastChannel !== 'undefined') {
    syncChannel = new BroadcastChannel(SYNC_CHANNEL_NAME);
  }
} catch (err) {
  console.warn('BroadcastChannel not supported in this environment, falling back to storage events:', err);
}

/**
 * Safe single-item upsert/delete in localStorage mirror (never overwrites scoped collections)
 */
const applySingleItemMutation = (storageKey, payload, codeField = null) => {
  try {
    if (!storageKey || !payload) return;
    const raw = localStorage.getItem(storageKey);
    let list = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(list)) list = [];

    const action = payload.action || (payload.item ? 'update' : null);
    const item = payload.item || (payload._id ? payload : null);
    const targetId = payload.id || item?._id || item?.id;
    const targetCode = codeField ? (payload[codeField] || item?.[codeField]) : null;
    const targetDate = payload.date || item?.date;

    const matchesItem = (entry) => {
      if (!entry) return false;
      const entryId = String(entry._id || entry.id || '');
      const tId = String(targetId || '');
      if (tId && entryId && entryId === tId) return true;
      // Only fall back to codeField matching when at least one side lacks a real MongoDB ObjectId (e.g. offline tsk_... placeholder)
      const bothRealIds = Boolean(
        tId && entryId &&
        !tId.startsWith('tsk_') && !entryId.startsWith('tsk_') &&
        tId !== entryId
      );
      if (!bothRealIds && codeField && targetCode && entry[codeField] && String(entry[codeField]) === String(targetCode)) return true;
      if (storageKey === KEYS.HOLIDAYS && targetDate && entry.date === targetDate) return true;
      return false;
    };

    if (action === 'delete') {
      const next = list.filter(entry => !matchesItem(entry));
      localStorage.setItem(storageKey, JSON.stringify(next));
    } else if (item && (action === 'create' || action === 'update' || action === 'comment')) {
      const idx = list.findIndex(matchesItem);
      if (idx !== -1) {
        list[idx] = { ...list[idx], ...item };
      } else {
        list.unshift(item);
      }
      localStorage.setItem(storageKey, JSON.stringify(list));
    }

    const appliedLocally = Boolean(action === 'delete' || (item && (action === 'create' || action === 'update' || action === 'comment')));
    window.dispatchEvent(new CustomEvent('hrms_storage_change', {
      detail: { key: storageKey, remote: true, action, fromSocketMutation: appliedLocally }
    }));
    if (!appliedLocally) {
      window.dispatchEvent(new CustomEvent('ems_remote_sync', { detail: { key: storageKey, action, item, id: targetId } }));
    }
  } catch (err) {
    console.warn(`[RealtimeSync] Failed applying mutation for ${storageKey}:`, err);
  }
};

/**
 * Sync incoming attendance record into localStorage + per-user live timer keys (0ms multi-device same-ID sync)
 */
const syncIncomingAttendanceToStorage = (data) => {
  if (!data) return;
  try {
    const today = getLocalDateStr();
    const empId = data.employeeId || (typeof data.employee === 'object' ? data.employee?._id : data.employee);
    const empCode = data.employeeCode;
    const targetKeys = Array.from(new Set([empId, empCode].filter(Boolean).map(String)));

    // 1. Upsert into KEYS.ATTENDANCE mirror
    try {
      const rawAtt = localStorage.getItem(KEYS.ATTENDANCE);
      let attList = rawAtt ? JSON.parse(rawAtt) : [];
      if (!Array.isArray(attList)) attList = [];
      const recDate = data.date || today;
      const idx = attList.findIndex(a => {
        const sameEmp = (empId && (String(a.employeeId) === String(empId) || String(a.employee?._id || a.employee) === String(empId))) ||
          (empCode && a.employeeCode && String(a.employeeCode).toUpperCase() === String(empCode).toUpperCase());
        return sameEmp && a.date === recDate;
      });
      if (idx !== -1) {
        const prevAtt = attList[idx];
        const incomingWork = Number(data.workSeconds) || 0;
        const prevWork = Number(prevAtt.workSeconds) || 0;
        let safeIsOnBreak = prevAtt.isOnBreak;
        if (data.isOnBreak !== undefined) {
          const breakEndedAt = Number(localStorage.getItem(`ems_timer_${empId || empCode}_break_ended_at`)) || 0;
          const dataBreakStart = Number(data.breakStartTimestamp) || 0;
          const isBreakStale = Boolean(data.isOnBreak && breakEndedAt > 0 && breakEndedAt >= dataBreakStart);
          safeIsOnBreak = isBreakStale ? false : Boolean(data.isOnBreak);
        }
        attList[idx] = {
          ...prevAtt,
          ...data,
          isOnBreak: safeIsOnBreak,
          // Never let a partial telemetry packet overwrite positive workSeconds with 0 while clocked in
          workSeconds: (data.isClockedIn && incomingWork === 0 && prevWork > 0) ? prevWork : (data.workSeconds !== undefined ? incomingWork : prevWork)
        };
      } else {
        attList.unshift(data);
      }
      localStorage.setItem(KEYS.ATTENDANCE, JSON.stringify(attList));
    } catch (_) {}

    // 2. Sync per-employee live timer keys ONLY for today's shift
    if (!data.date || data.date === today) {
      targetKeys.forEach(k => {
        try {
          localStorage.setItem(`ems_timer_${k}_work_session_date`, today);
          if (data.isClockedIn) {
            localStorage.setItem(`ems_timer_${k}_is_clocked_in`, 'true');
            if (data.isOnBreak !== undefined) {
              const breakEndedAt = Number(localStorage.getItem(`ems_timer_${k}_break_ended_at`)) || 0;
              const dataBreakStart = Number(data.breakStartTimestamp) || 0;
              const isBreakStale = Boolean(data.isOnBreak && breakEndedAt > 0 && breakEndedAt >= dataBreakStart);
              const effectiveOnBreak = isBreakStale ? false : Boolean(data.isOnBreak);

              localStorage.setItem(`ems_timer_${k}_is_running`, effectiveOnBreak ? 'false' : 'true');
              localStorage.setItem(`ems_timer_${k}_is_on_break`, effectiveOnBreak ? 'true' : 'false');
              if (effectiveOnBreak) {
                if (data.breakType) localStorage.setItem(`ems_timer_${k}_break_type`, data.breakType);
                if (data.breakStartTimestamp) localStorage.setItem(`ems_timer_${k}_break_start_timestamp`, String(data.breakStartTimestamp));
              } else {
                localStorage.removeItem(`ems_timer_${k}_break_start_time`);
                localStorage.removeItem(`ems_timer_${k}_break_start_timestamp`);
              }
            }
            localStorage.setItem(`ems_timer_${k}_had_clocked_out`, 'false');
            if (data.clockInTime) localStorage.setItem(`ems_timer_${k}_login_time`, data.clockInTime);
            if (data.clockInTimestamp) localStorage.setItem(`ems_timer_${k}_clock_in_timestamp`, String(data.clockInTimestamp));
            if (data.currentSessionStartTimestamp) localStorage.setItem(`ems_timer_${k}_current_session_start_timestamp`, String(data.currentSessionStartTimestamp));
            if (data.workSeconds !== undefined) {
              const curW = Number(localStorage.getItem(`ems_timer_${k}_work_seconds`)) || 0;
              const incW = Number(data.workSeconds) || 0;
              if (incW > 0 || curW === 0) {
                localStorage.setItem(`ems_timer_${k}_work_seconds`, String(incW));
              }
            }
            if (data.breakSeconds !== undefined) localStorage.setItem(`ems_timer_${k}_break_seconds`, String(data.breakSeconds));
            if (data.breakType) localStorage.setItem(`ems_timer_${k}_break_type`, data.breakType);
            if (Array.isArray(data.punchSessions)) localStorage.setItem(`ems_timer_${k}_punch_sessions`, JSON.stringify(data.punchSessions));
            if (Array.isArray(data.breakHistory)) localStorage.setItem(`ems_timer_${k}_break_history`, JSON.stringify(data.breakHistory));
            localStorage.removeItem(`ems_timer_${k}_clock_out`);
            localStorage.removeItem(`ems_timer_${k}_clockout_time`);
          } else if (data.isClockedOut || data.clockOutTime) {
            const outStr = data.clockOutTimestamp ? getIstTimeString(new Date(Number(data.clockOutTimestamp))) : (data.clockOutTime || data.clockOut || getIstTimeString());
            localStorage.setItem(`ems_timer_${k}_is_clocked_in`, 'false');
            localStorage.setItem(`ems_timer_${k}_is_running`, 'false');
            localStorage.setItem(`ems_timer_${k}_is_on_break`, 'false');
            localStorage.setItem(`ems_timer_${k}_had_clocked_out`, 'true');
            localStorage.setItem(`ems_timer_${k}_clock_out`, outStr);
            localStorage.setItem(`ems_timer_${k}_clockout_time`, outStr);
            if (data.workSeconds !== undefined) localStorage.setItem(`ems_timer_${k}_work_seconds`, String(data.workSeconds));
            if (Array.isArray(data.punchSessions)) localStorage.setItem(`ems_timer_${k}_punch_sessions`, JSON.stringify(data.punchSessions));
          }
        } catch (_) {}
      });
    }
  } catch (_) {}
};

/**
 * Bridge incoming Socket.IO events across different devices into the local app event bus
 */
if (typeof window !== 'undefined') {
  subscribeSocketEvent('attendance:update', (data) => {
    try {
      syncIncomingAttendanceToStorage(data);
      window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: KEYS.ATTENDANCE, remote: true } }));
      if (data?.isClockedIn) {
        window.dispatchEvent(new CustomEvent('ems_clocked_in', { detail: data }));
      } else if (data?.isClockedOut || data?.clockOutTime) {
        window.dispatchEvent(new CustomEvent('ems_clocked_out', { detail: data }));
      }
      if (data?.isOnBreak) {
        window.dispatchEvent(new CustomEvent('ems_break_started', { detail: data }));
      } else if (data?.isOnBreak === false) {
        window.dispatchEvent(new CustomEvent('ems_break_ended', { detail: data }));
      }
      if (data?.employeeId || data?.employeeCode) {
        window.dispatchEvent(new CustomEvent('ems_telemetry_update', { detail: data }));
      }
    } catch (_) {}
  });

  subscribeSocketEvent('attendance:force_clock_out', (data) => {
    try {
      const empId = data?.employeeId || data?.targetEmpId;
      const empCode = data?.employeeCode || data?.targetEmpCode;
      const logoutStr = data?.clockOutTimestamp ? getIstTimeString(new Date(Number(data.clockOutTimestamp))) : (data?.clockOutTime || getIstTimeString());
      const targetKeys = [empId, empCode].filter(Boolean);

      targetKeys.forEach(k => {
        try {
          localStorage.setItem(`ems_timer_${k}_is_clocked_in`, 'false');
          localStorage.setItem(`ems_timer_${k}_is_running`, 'false');
          localStorage.setItem(`ems_timer_${k}_is_on_break`, 'false');
          localStorage.setItem(`ems_timer_${k}_clock_out`, logoutStr);
          localStorage.setItem(`ems_timer_${k}_clockout_time`, logoutStr);
          localStorage.setItem(`ems_timer_${k}_had_clocked_out`, 'true');
          localStorage.removeItem(`ems_active_task_timer_${k}`);
        } catch (_) {}
      });

      try {
        const rawAtt = localStorage.getItem(KEYS.ATTENDANCE);
        if (rawAtt) {
          const today = getLocalDateStr();
          let attList = JSON.parse(rawAtt) || [];
          let changed = false;
          attList = attList.map(a => {
            const matchesEmp = (empId && (String(a.employeeId) === String(empId) || String(a.employee) === String(empId))) ||
              (empCode && (String(a.employeeCode) === String(empCode) || String(a.employeeId) === String(empCode)));
            if (matchesEmp && a.date === today) {
              changed = true;
              return {
                ...a,
                isClockedIn: false,
                clockOutTime: logoutStr,
                clockOut: logoutStr,
                status: 'present'
              };
            }
            return a;
          });
          if (changed) {
            localStorage.setItem(KEYS.ATTENDANCE, JSON.stringify(attList));
          }
        }
      } catch (_) {}

      // Instant telemetry update for 0ms Live Operations & Team Live Table sync across browsers
      window.dispatchEvent(new CustomEvent('ems_telemetry_update', {
        detail: {
          employeeId: empId,
          employeeCode: empCode,
          isClockedIn: false,
          isOnBreak: false,
          clockOutTime: logoutStr,
          status: 'present',
          activeTask: null
        }
      }));

      window.dispatchEvent(new CustomEvent('ems_force_clock_out', { detail: data }));
      window.dispatchEvent(new CustomEvent('ems_clocked_out', { detail: data }));
      window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: KEYS.ATTENDANCE } }));
    } catch (_) {}
  });

  subscribeSocketEvent('task:updated', (data) => {
    try {
      if (data && (data._id || data.id)) {
        applySingleItemMutation(KEYS.TASKS, { action: 'update', item: data }, 'taskCode');
      } else {
        window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: KEYS.TASKS, remote: true } }));
        window.dispatchEvent(new CustomEvent('ems_remote_sync', { detail: { key: KEYS.TASKS, action: 'update' } }));
      }
      if (data?.timerRunning) {
        window.dispatchEvent(new CustomEvent('ems_task_timer_started', { detail: { ...data, remote: true } }));
      } else if (data?.status === 'completed') {
        window.dispatchEvent(new CustomEvent('ems_task_timer_stopped', { detail: { ...data, remote: true } }));
      } else {
        window.dispatchEvent(new CustomEvent('ems_task_timer_paused', { detail: { ...data, remote: true } }));
      }
    } catch (_) {}
  });

  subscribeSocketEvent('task:deleted', (data) => {
    try {
      applySingleItemMutation(KEYS.TASKS, { action: 'delete', id: data?._id || data?.id, taskCode: data?.taskCode }, 'taskCode');
    } catch (_) {}
  });

  subscribeSocketEvent('chat:message', (data) => {
    try {
      const { conversationId, message, conversation } = data || {};
      let foundConv = false;
      if (conversationId && message) {
        try {
          const rawConvs = localStorage.getItem(KEYS.CONVERSATIONS);
          let convList = rawConvs ? JSON.parse(rawConvs) : [];
          if (!Array.isArray(convList)) convList = [];
          const idx = convList.findIndex(c => c.id === conversationId);
          if (idx !== -1) {
            foundConv = true;
            if (!Array.isArray(convList[idx].messages)) convList[idx].messages = [];
            const alreadyExists = convList[idx].messages.some(m => m && m.id && m.id === message.id);
            if (!alreadyExists) {
              convList[idx].messages.push(message);
            }
            convList[idx].lastMessage = message.text || (message.attachments?.length ? `📎 Shared ${message.attachments.length} file(s)` : 'Attachment');
            convList[idx].lastMessageTime = message.timestamp || new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
            convList[idx].updatedAt = Date.now();
            localStorage.setItem(KEYS.CONVERSATIONS, JSON.stringify(convList));
          } else if (conversation && conversation.id) {
            foundConv = true;
            convList.unshift(conversation);
            localStorage.setItem(KEYS.CONVERSATIONS, JSON.stringify(convList));
          }
        } catch (_) {}

        window.dispatchEvent(new CustomEvent('ems_chat_message_sent', { detail: { message, conversationId } }));
      }

      window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: KEYS.CONVERSATIONS, remote: true } }));
      if (!foundConv) {
        window.dispatchEvent(new CustomEvent('ems_remote_sync', { detail: { key: KEYS.CONVERSATIONS, action: 'message' } }));
      }
    } catch (_) {}
  });

  subscribeSocketEvent('chat:message:deleted', (data) => {
    try {
      const { conversationId, messageId, deletedAt, deletedBy } = data || {};
      if (conversationId && messageId) {
        try {
          const rawConvs = localStorage.getItem(KEYS.CONVERSATIONS);
          let convList = rawConvs ? JSON.parse(rawConvs) : [];
          if (Array.isArray(convList)) {
            const idx = convList.findIndex(c => c.id === conversationId);
            if (idx !== -1 && Array.isArray(convList[idx].messages)) {
              convList[idx].messages = convList[idx].messages.map(m => {
                if (!m || String(m.id) !== String(messageId)) return m;
                return {
                  ...m,
                  isDeletedForEveryone: true,
                  deletedAt: deletedAt || Date.now(),
                  deletedBy: deletedBy || m.deletedBy || null
                };
              });
              if (convList[idx].messages.length > 0) {
                const lastMsg = convList[idx].messages[convList[idx].messages.length - 1];
                convList[idx].lastMessage = lastMsg.isDeletedForEveryone
                  ? '🚫 Message deleted'
                  : (lastMsg.text || (lastMsg.attachments?.length ? `📎 Shared ${lastMsg.attachments.length} file(s)` : 'Attachment'));
                convList[idx].lastMessageTime = lastMsg.timestamp || '';
              } else {
                convList[idx].lastMessage = '';
                convList[idx].lastMessageTime = '';
              }
              convList[idx].updatedAt = Date.now();
              localStorage.setItem(KEYS.CONVERSATIONS, JSON.stringify(convList));
            }
          }
        } catch (_) {}
        window.dispatchEvent(new CustomEvent('ems_chat_message_deleted', { detail: { messageId, conversationId, isDeletedForEveryone: true, deletedAt, deletedBy } }));
        window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: KEYS.CONVERSATIONS, remote: true } }));
      }
    } catch (_) {}
  });

  subscribeSocketEvent('chat:conversation:updated', (data) => {
    try {
      const conv = data?.conversation || data;
      if (conv && conv.id) {
        try {
          const rawConvs = localStorage.getItem(KEYS.CONVERSATIONS);
          let convList = rawConvs ? JSON.parse(rawConvs) : [];
          if (!Array.isArray(convList)) convList = [];
          const idx = convList.findIndex(c => c.id === conv.id);
          if (idx !== -1) {
            const prevMsgs = Array.isArray(convList[idx].messages) ? convList[idx].messages : [];
            const prevReadById = new Map();
            prevMsgs.forEach(pm => {
              if (pm?.id && Array.isArray(pm.readBy) && pm.readBy.length > 0) {
                prevReadById.set(String(pm.id), pm.readBy);
              }
            });
            const nextMsgs = Array.isArray(conv.messages)
              ? conv.messages.map(nm => {
                const prevR = nm?.id ? prevReadById.get(String(nm.id)) : null;
                if (!prevR) return nm;
                return { ...nm, readBy: Array.from(new Set([...(Array.isArray(nm.readBy) ? nm.readBy : []), ...prevR])) };
              })
              : prevMsgs;
            convList[idx] = { ...convList[idx], ...conv, messages: nextMsgs };
          } else {
            convList.unshift(conv);
          }
          localStorage.setItem(KEYS.CONVERSATIONS, JSON.stringify(convList));
        } catch (_) {}
      }
      window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: KEYS.CONVERSATIONS, remote: true } }));
      window.dispatchEvent(new CustomEvent('ems_remote_sync', { detail: { key: KEYS.CONVERSATIONS, action: 'update' } }));
    } catch (_) {}
  });

  // ✏️ Live In-Chat Typing Indicator Relay
  subscribeSocketEvent('chat:typing', (data) => {
    try {
      window.dispatchEvent(new CustomEvent('ems_chat_typing', { detail: data }));
    } catch (_) {}
  });

  // ❤️ Live In-Chat Message Emoji Reaction Sync
  subscribeSocketEvent('chat:message:reacted', (data) => {
    try {
      const { conversationId, messageId, reactions } = data || {};
      if (conversationId && messageId) {
        try {
          const rawConvs = localStorage.getItem(KEYS.CONVERSATIONS);
          let convList = rawConvs ? JSON.parse(rawConvs) : [];
          if (Array.isArray(convList)) {
            const idx = convList.findIndex(c => c.id === conversationId);
            if (idx !== -1 && Array.isArray(convList[idx].messages)) {
              const mIdx = convList[idx].messages.findIndex(m => String(m.id) === String(messageId));
              if (mIdx !== -1) {
                convList[idx].messages[mIdx].reactions = reactions || [];
                localStorage.setItem(KEYS.CONVERSATIONS, JSON.stringify(convList));
              }
            }
          }
        } catch (_) {}
        window.dispatchEvent(new CustomEvent('ems_chat_reaction', { detail: data }));
        window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: KEYS.CONVERSATIONS, remote: true } }));
      }
    } catch (_) {}
  });

  subscribeSocketEvent('chat:conversation:deleted', (data) => {
    try {
      const convId = String(data?.conversationId || data?.id || '');
      if (!convId) return;
      const rawConvs = localStorage.getItem(KEYS.CONVERSATIONS);
      const convList = rawConvs ? JSON.parse(rawConvs) : [];
      if (Array.isArray(convList)) {
        const nextList = convList.filter(c => String(c.id || c._id) !== convId);
        if (nextList.length !== convList.length) {
          localStorage.setItem(KEYS.CONVERSATIONS, JSON.stringify(nextList));
        }
      }
      window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: KEYS.CONVERSATIONS, remote: true } }));
      window.dispatchEvent(new CustomEvent('ems_remote_sync', { detail: { key: KEYS.CONVERSATIONS, action: 'delete', conversationId: convId } }));
    } catch (_) {}
  });

  // 📡 Real-time CRM, Work & HR Entity Synchronization across ALL devices (0ms latency)
  subscribeSocketEvent('lead:updated', (data) => applySingleItemMutation(KEYS.LEADS, data, 'leadCode'));
  subscribeSocketEvent('ticket:updated', (data) => applySingleItemMutation(KEYS.TICKETS, data, 'ticketCode'));
  subscribeSocketEvent('notice:updated', (data) => applySingleItemMutation(KEYS.NOTICES, data, 'noticeCode'));
  subscribeSocketEvent('event:updated', (data) => applySingleItemMutation(KEYS.EVENTS, data));
  subscribeSocketEvent('expense:updated', (data) => applySingleItemMutation(KEYS.EXPENSES, data, 'expenseCode'));
  subscribeSocketEvent('project:updated', (data) => applySingleItemMutation(KEYS.PROJECTS, data, 'projectCode'));

  // 📞 WhatsApp-Style Live Voice Calling Signaling Events
  subscribeSocketEvent('call:incoming', (data) => {
    try {
      window.dispatchEvent(new CustomEvent('ems_call_incoming', { detail: data }));
    } catch (_) {}
  });

  subscribeSocketEvent('call:cancelled', (data) => {
    try {
      window.dispatchEvent(new CustomEvent('ems_call_cancelled', { detail: data }));
    } catch (_) {}
  });

  subscribeSocketEvent('call:accepted', (data) => {
    try {
      window.dispatchEvent(new CustomEvent('ems_call_accepted', { detail: data }));
    } catch (_) {}
  });

  subscribeSocketEvent('call:answered_elsewhere', (data) => {
    try {
      window.dispatchEvent(new CustomEvent('ems_call_answered_elsewhere', { detail: data }));
    } catch (_) {}
  });

  subscribeSocketEvent('call:declined', (data) => {
    try {
      window.dispatchEvent(new CustomEvent('ems_call_declined', { detail: data }));
    } catch (_) {}
  });

  subscribeSocketEvent('call:busy', (data) => {
    try {
      window.dispatchEvent(new CustomEvent('ems_call_busy', { detail: data }));
    } catch (_) {}
  });

  subscribeSocketEvent('users:busy_state', (data) => {
    try {
      window.dispatchEvent(new CustomEvent('ems_users_busy_state', { detail: data }));
    } catch (_) {}
  });

  subscribeSocketEvent('call:ended', (data) => {
    try {
      window.dispatchEvent(new CustomEvent('ems_call_ended', { detail: data }));
    } catch (_) {}
  });

  // 🖥️ Live WebRTC Screen Sharing Events
  subscribeSocketEvent('screen:started', (data) => {
    try {
      window.dispatchEvent(new CustomEvent('ems_screen_started', { detail: data }));
    } catch (_) {}
  });

  subscribeSocketEvent('screen:stopped', (data) => {
    try {
      window.dispatchEvent(new CustomEvent('ems_screen_stopped', { detail: data }));
    } catch (_) {}
  });
  subscribeSocketEvent('timesheet:updated', (data) => applySingleItemMutation(KEYS.TIMESHEETS, data));
  subscribeSocketEvent('leave:updated', (data) => {
    applySingleItemMutation(KEYS.LEAVES, data);
    window.dispatchEvent(new CustomEvent('ems_leaves_updated', { detail: data || {} }));
  });
  subscribeSocketEvent('resignation:updated', (data) => applySingleItemMutation(KEYS.RESIGNATIONS, data, 'id'));
  subscribeSocketEvent('holiday:updated', (data) => applySingleItemMutation(KEYS.HOLIDAYS, data));
  subscribeSocketEvent('appreciation:updated', (data) => applySingleItemMutation(KEYS.APPRECIATIONS, data));
  subscribeSocketEvent('employee:updated', (data) => {
    applySingleItemMutation(KEYS.EMPLOYEES, data, 'employeeCode');
    window.dispatchEvent(new CustomEvent('ems_employees_updated', { detail: data || {} }));
  });
  subscribeSocketEvent('employees:updated', (data) => {
    window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: KEYS.EMPLOYEES, remote: true } }));
    window.dispatchEvent(new CustomEvent('ems_remote_sync', { detail: { key: KEYS.EMPLOYEES, action: 'update' } }));
  });
  subscribeSocketEvent('attendance:updated', (data) => {
    window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: KEYS.ATTENDANCE, remote: true } }));
    window.dispatchEvent(new CustomEvent('ems_remote_sync', { detail: { key: KEYS.ATTENDANCE, action: 'update' } }));
  });
  subscribeSocketEvent('attendance:deleted', (data) => {
    try {
      if (!data?.id) return;
      const raw = localStorage.getItem(KEYS.ATTENDANCE);
      if (raw) {
        let list = JSON.parse(raw);
        if (Array.isArray(list)) {
          const next = list.filter(a => String(a._id || a.id) !== String(data.id));
          localStorage.setItem(KEYS.ATTENDANCE, JSON.stringify(next));
          window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: KEYS.ATTENDANCE, remote: true } }));
          window.dispatchEvent(new CustomEvent('ems_remote_sync', { detail: { key: KEYS.ATTENDANCE, action: 'delete' } }));
        }
      }
    } catch (_) {}
  });
  subscribeSocketEvent('document:updated', (data) => {
    window.dispatchEvent(new CustomEvent('ems_documents_updated', { detail: data || {} }));
  });
  // 📡 Real-time Company Branding & Work Shift Policy sync across all devices (0ms)
  subscribeSocketEvent('settings:updated', (data) => {
    try {
      const settings = data?.settings || data;
      if (settings && typeof settings === 'object') {
        const existing = (() => {
          try { return JSON.parse(localStorage.getItem('EMS_COMPANY_SETTINGS') || '{}'); } catch { return {}; }
        })();
        const merged = { ...existing, ...settings };
        localStorage.setItem('EMS_COMPANY_SETTINGS', JSON.stringify(merged));
        if (typeof document !== 'undefined' && merged.companyName) {
          document.title = `${merged.companyName} — Enterprise Management System`;
        }
        window.dispatchEvent(new CustomEvent('company-settings-updated', { detail: merged }));
      }
    } catch (_) {}
  });

  // 🔒 Real-time session revocation when an employee is relieved / deactivated OR logged out from other devices
  subscribeSocketEvent('session:revoked', (data) => {
    try {
      if (!data) return;
      const rawSession = localStorage.getItem('ems_auth_session');
      if (!rawSession) return;
      const sessionUser = JSON.parse(rawSession);
      const isMatch =
        (data.employeeId && String(sessionUser?._id || sessionUser?.id) === String(data.employeeId)) ||
        (data.employeeCode && String(sessionUser?.employeeCode || '').toUpperCase() === String(data.employeeCode).toUpperCase()) ||
        (data.email && String(sessionUser?.email || '').toLowerCase() === String(data.email).toLowerCase());
      if (!isMatch) return;

      // If this revocation specifies minTokenVersion ("Logout Other Devices"), keep the device that already holds the fresh token!
      if (data.minTokenVersion) {
        try {
          const tok = localStorage.getItem('ems_auth_token') || '';
          const parts = tok.split('.');
          if (parts.length === 3) {
            const payload = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')));
            if (Number(payload?.tokenVersion || 0) >= Number(data.minTokenVersion)) {
              return;
            }
          }
        } catch (_) {}
      } else if (String(sessionUser?.employeeCode || '').toUpperCase() === 'ADM-001') {
        return;
      }

      localStorage.removeItem('ems_auth_session');
      localStorage.removeItem('ems_auth_token');
      window.dispatchEvent(new CustomEvent('ems_force_logout', { detail: data }));
    } catch (_) {}
  });

  // 📡 Real-time permissions and access updates across all devices
  subscribeSocketEvent('employee:permissions:updated', (data) => {
    try {
      if (data?.employeeId || data?.employeeCode || data?.email) {
        // 1. Update local machine EMS_USER_PERMISSIONS map
        const rawMap = localStorage.getItem('EMS_USER_PERMISSIONS');
        const parsedMap = rawMap ? JSON.parse(rawMap) : {};
        if (data.employeeId) parsedMap[String(data.employeeId)] = data.permissions || {};
        if (data.employeeCode) parsedMap[String(data.employeeCode)] = data.permissions || {};
        if (data.email) parsedMap[String(data.email).toLowerCase()] = data.permissions || {};
        localStorage.setItem('EMS_USER_PERMISSIONS', JSON.stringify(parsedMap));

        // 2. Dispatch browser events for immediate 0ms UI re-render
        window.dispatchEvent(new CustomEvent('ems_permissions_updated', { detail: data }));
        window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: 'EMS_USER_PERMISSIONS' } }));
      }
    } catch (_) {}
  });

  // 📡 Centralized sync message processor (Handles BroadcastChannel + Socket.IO identically)
  const handleIncomingSyncMessage = (message) => {
    try {
      if (!message || message.sourceTabId === window.__ems_tab_id) return;
      window.dispatchEvent(new CustomEvent('ems_realtime_sync', { detail: message }));

      const { type, payload } = message;
      if (type === SYNC_EVENTS.TASK_TIMER_STARTED) {
        window.dispatchEvent(new CustomEvent('ems_task_timer_started', { detail: payload }));
        window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: KEYS.TASKS, remote: true } }));
      } else if (type === SYNC_EVENTS.TASK_TIMER_PAUSED) {
        window.dispatchEvent(new CustomEvent('ems_task_timer_paused', { detail: payload }));
        window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: KEYS.TASKS, remote: true } }));
      } else if (type === SYNC_EVENTS.TASK_TIMER_STOPPED || type === SYNC_EVENTS.TASK_COMPLETED) {
        window.dispatchEvent(new CustomEvent('ems_task_timer_stopped', { detail: payload }));
        window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: KEYS.TASKS, remote: true } }));
      } else if (type === SYNC_EVENTS.SHIFT_CLOCKED_IN) {
        syncIncomingAttendanceToStorage({ ...payload, isClockedIn: true });
        window.dispatchEvent(new CustomEvent('ems_clocked_in', { detail: payload }));
        window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: KEYS.ATTENDANCE, remote: true } }));
      } else if (type === SYNC_EVENTS.SHIFT_CLOCKED_OUT) {
        syncIncomingAttendanceToStorage({ ...payload, isClockedIn: false, isClockedOut: true });
        try {
          const empKeys = [payload.userKey, payload.employeeId, payload.employeeCode].filter(Boolean);
          const logoutStr = payload.clockOutTimestamp ? getIstTimeString(new Date(Number(payload.clockOutTimestamp))) : (payload.clockOutTime || payload.logoutTime || getIstTimeString());
          empKeys.forEach(k => {
            localStorage.setItem(`ems_timer_${k}_is_clocked_in`, 'false');
            localStorage.setItem(`ems_timer_${k}_is_running`, 'false');
            localStorage.setItem(`ems_timer_${k}_is_on_break`, 'false');
            localStorage.setItem(`ems_timer_${k}_clockout_time`, logoutStr);
            localStorage.setItem(`ems_timer_${k}_clock_out`, logoutStr);
            localStorage.setItem(`ems_timer_${k}_had_clocked_out`, 'true');
          });
        } catch (_) {}
        window.dispatchEvent(new CustomEvent('ems_clocked_out', { detail: { ...payload, isRemoteSync: true } }));
        window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: KEYS.ATTENDANCE, remote: true } }));
      } else if (type === SYNC_EVENTS.BREAK_STARTED || type === 'BREAK_STARTED') {
        syncIncomingAttendanceToStorage({ ...payload, isOnBreak: true });
        try {
          const empKeys = [payload.userKey, payload.employeeId, payload.employeeCode].filter(Boolean);
          const breakType = payload.breakType || 'Break';
          empKeys.forEach(k => {
            localStorage.setItem(`ems_timer_${k}_is_on_break`, 'true');
            localStorage.setItem(`ems_timer_${k}_is_running`, 'false');
            localStorage.setItem(`ems_timer_${k}_break_type`, breakType);
          });
        } catch (_) {}
        window.dispatchEvent(new CustomEvent('ems_break_started', { detail: { ...payload, isRemoteSync: true } }));
        window.dispatchEvent(new CustomEvent('ems_telemetry_update', { detail: payload }));
        window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: KEYS.ATTENDANCE, remote: true } }));
      } else if (type === SYNC_EVENTS.BREAK_ENDED || type === 'BREAK_ENDED') {
        syncIncomingAttendanceToStorage({ ...payload, isOnBreak: false, breakType: null });
        try {
          const empKeys = [payload.userKey, payload.employeeId, payload.employeeCode].filter(Boolean);
          empKeys.forEach(k => {
            localStorage.setItem(`ems_timer_${k}_is_on_break`, 'false');
            localStorage.setItem(`ems_timer_${k}_is_running`, 'true');
            localStorage.removeItem(`ems_timer_${k}_break_type`);
          });
        } catch (_) {}
        window.dispatchEvent(new CustomEvent('ems_break_ended', { detail: { ...payload, isRemoteSync: true } }));
        window.dispatchEvent(new CustomEvent('ems_telemetry_update', { detail: payload }));
        window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: KEYS.ATTENDANCE, remote: true } }));
      } else if (type === SYNC_EVENTS.STORAGE_MUTATION) {
        if (payload?.key) {
          // Trigger remote MongoDB refresh on other devices (role-scoped, safe from overwrites)
          window.dispatchEvent(new CustomEvent('ems_remote_sync', { detail: { key: payload.key, action: 'mutation' } }));
          window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: payload.key, remote: true } }));
        }
      } else if (type === 'PERMISSIONS_UPDATED' && payload) {
        try {
          const rawMap = localStorage.getItem('EMS_USER_PERMISSIONS');
          const parsedMap = rawMap ? JSON.parse(rawMap) : {};
          if (payload.employeeId) parsedMap[String(payload.employeeId)] = payload.permissions || {};
          if (payload.employeeCode) parsedMap[String(payload.employeeCode)] = payload.permissions || {};
          if (payload.email) parsedMap[String(payload.email).toLowerCase()] = payload.permissions || {};
          localStorage.setItem('EMS_USER_PERMISSIONS', JSON.stringify(parsedMap));
        } catch (_) {}

        window.dispatchEvent(new CustomEvent('ems_permissions_updated', { detail: payload }));
        window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: 'EMS_USER_PERMISSIONS' } }));
      }
    } catch (_) {}
  };

  // 1. Cross-Device Socket.IO Relay
  subscribeSocketEvent('sync:event', handleIncomingSyncMessage);

  // 2. Cross-Tab BroadcastChannel Relay (0ms same-browser sync)
  if (syncChannel) {
    syncChannel.onmessage = (event) => {
      handleIncomingSyncMessage(event.data);
    };
  }

  // 3. Native Cross-Tab Storage Event (survives any channel disconnects in same browser)
  window.addEventListener('storage', (event) => {
    if (!event.key) return;
    try {
      if (event.key === KEYS.ATTENDANCE || event.key === 'hrms_attendance') {
        window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: KEYS.ATTENDANCE, remote: true } }));
        const raw = event.newValue;
        if (raw) {
          const list = JSON.parse(raw);
          if (Array.isArray(list)) {
            const today = getLocalDateStr();
            const todayRec = list.find(a => a.date === today);
            if (todayRec) {
              if (todayRec.isClockedIn) {
                window.dispatchEvent(new CustomEvent('ems_clocked_in', { detail: todayRec }));
              } else if (todayRec.clockOutTime || todayRec.isClockedOut) {
                window.dispatchEvent(new CustomEvent('ems_clocked_out', { detail: todayRec }));
              }
            }
          }
        }
      } else if (event.key === KEYS.TASKS || event.key === 'ems_tasks') {
        window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: KEYS.TASKS, remote: true } }));
      } else if (event.key.startsWith('ems_timer_')) {
        window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: event.key, remote: true } }));
        if (event.key.endsWith('_is_clocked_in') && event.newValue === 'true') {
          window.dispatchEvent(new CustomEvent('ems_clocked_in', { detail: { userKey: event.key } }));
        } else if (event.key.endsWith('_is_clocked_in') && event.newValue === 'false') {
          window.dispatchEvent(new CustomEvent('ems_clocked_out', { detail: { userKey: event.key } }));
        }
      }
    } catch (_) {}
  });

  // 📡 Live Telemetry broadcast from server to instantly update Live Operations & same-ID devices
  subscribeSocketEvent('attendance:telemetry', (data) => {
    try {
      if (data && (data.employeeId || data.employeeCode)) {
        syncIncomingAttendanceToStorage(data);
      }
      window.dispatchEvent(new CustomEvent('ems_telemetry_update', { detail: data }));
    } catch (_) {}
  });

  // 📡 Real-time Actor Audit Trail broadcast (tracks WHO clocked in/out or ran/paused tasks for WHOM)
  subscribeSocketEvent('attendance:audit:created', (record) => {
    try {
      if (record) {
        applySingleItemMutation(KEYS.ATTENDANCE_AUDIT, { action: 'create', item: record });
      }
    } catch (_) {}
  });
}

/**
 * Broadcast an event across all open tabs/windows
 * @param {string} type - Event type (e.g. 'TASK_TIMER_STARTED', 'TASK_TIMER_PAUSED')
 * @param {object} payload - Event payload
 */
export const broadcastSyncEvent = (type, payload = {}) => {
  const message = {
    type,
    payload,
    timestamp: Date.now(),
    sourceTabId: window.__ems_tab_id || (window.__ems_tab_id = Math.random().toString(36).substring(2, 9))
  };

  if (syncChannel) {
    try {
      syncChannel.postMessage(message);
    } catch (e) {
      console.warn('Failed to postMessage on syncChannel:', e);
    }
  }

  // Also emit through Socket.IO so other devices/browsers receive it in real-time!
  try {
    emitSocketEvent('sync:event', message);
  } catch (e) {}

  // Also dispatch locally on current window so subscribers on the active tab get uniform handling
  try {
    window.dispatchEvent(new CustomEvent('ems_realtime_sync', { detail: message }));
  } catch (e) {}
};

/**
 * Subscribe to real-time events across all tabs
 * @param {Function} callback - Called with { type, payload, timestamp, sourceTabId }
 * @returns {Function} Unsubscribe function
 */
export const subscribeToSyncEvents = (callback) => {
  if (typeof window === 'undefined') return () => {};

  const handleMessage = (event) => {
    if (event?.data && typeof callback === 'function') {
      try {
        callback(event.data);
      } catch (err) {
        console.error('Error in realtime sync listener:', err);
      }
    }
  };

  const handleLocalCustom = (event) => {
    if (event?.detail && typeof callback === 'function') {
      try {
        callback(event.detail);
      } catch (err) {
        console.error('Error in local sync listener:', err);
      }
    }
  };

  if (syncChannel) {
    syncChannel.addEventListener('message', handleMessage);
  }
  window.addEventListener('ems_realtime_sync', handleLocalCustom);

  return () => {
    if (syncChannel) {
      syncChannel.removeEventListener('message', handleMessage);
    }
    window.removeEventListener('ems_realtime_sync', handleLocalCustom);
  };
};

export const SYNC_EVENTS = {
  TASK_TIMER_STARTED: 'TASK_TIMER_STARTED',
  TASK_TIMER_PAUSED: 'TASK_TIMER_PAUSED',
  TASK_TIMER_STOPPED: 'TASK_TIMER_STOPPED',
  TASK_COMPLETED: 'TASK_COMPLETED',
  SHIFT_CLOCKED_IN: 'SHIFT_CLOCKED_IN',
  SHIFT_CLOCKED_OUT: 'SHIFT_CLOCKED_OUT',
  BREAK_STARTED: 'BREAK_STARTED',
  BREAK_ENDED: 'BREAK_ENDED',
  STORAGE_MUTATION: 'STORAGE_MUTATION'
};
