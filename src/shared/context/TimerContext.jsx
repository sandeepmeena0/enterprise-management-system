/**
 * @file TimerContext.jsx
 * @description Central Work Session Timer & Dual Time-Tracking Engine:
 * 1. Multi-User Scoped Attendance Clock (Clock In, Clock Out, Gross Shift vs Net Productive Work).
 * 2. Enterprise Break Management Engine with persistent Break History Logging and Active Break Reminders.
 * 3. Accidental Clock-out Re-clock In Request with Real-Time Admin/HR Approval Workflow.
 *    - Instant timer resumption on request ("time starts tracking immediately").
 *    - Admin Acceptance: time is officially approved and merged into attendance.
 *    - Admin Rejection: unapproved extra time is discarded and not counted.
 * 4. Multi-tab and multi-user reactive synchronization without errors or crashes.
 */

import React, { createContext, useContext, useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useToast } from './ToastContext';
import { useAuth } from './AuthContext';
import { hrService } from '../../modules/hr/services/hrService';
import { getCompanySettings, getShiftPolicyForDate } from '../services/companySettingsService';
import { broadcastSyncEvent, SYNC_EVENTS } from '../services/realtimeSyncService';
import { isSocketConnected } from '../services/socketService';
import { PunchVerificationModal } from '../components/modals/PunchVerificationModal';
import {
  getCanonicalTimerKey,
  getTimerMirrorKeys,
  parseTimeToSeconds,
  formatSecondsToDigital,
  formatSecondsToHoursMins,
  normalizePunchSessions,
  readTimerStorage,
  writeTimerStorage,
  removeTimerStorage,
  calculateShiftWorkSeconds,
  calculateAutoOvertimeSeconds,
  getLocalDateString,
  getTaskTodaySeconds,
  syncTaskPauseState,
  performShiftClockOut,
  getIstTimeString
} from '../utils/timerUtils';

const defaultTimerContext = {
  isClockedIn: false,
  isOnBreak: false,
  breakType: null,
  workSeconds: 0,
  breakSeconds: 0,
  loginTime: null,
  clockOutTime: null,
  workDurationText: '00h 00m',
  breakDurationText: '00h 00m',
  overtimeText: '00h 00m',
  clockIn: async () => {},
  clockOut: async () => {},
  startBreak: async () => {},
  endBreak: async () => {},
  recordAuditLog: async () => {},
  adminForceClockOut: async () => {}
};

const TimerContext = createContext(defaultTimerContext);

export const BREAK_THRESHOLDS = {
  'Lunch Break': 45 * 60,       // 45 minutes
  'Tea Break': 15 * 60,         // 15 minutes
  'Tea / Coffee Break': 15 * 60,// 15 minutes
  'Personal Break': 15 * 60,    // 15 minutes
  'Quick Rest / Stretch': 10 * 60, // 10 minutes
  'Short Rest': 10 * 60,        // 10 minutes
  'Wellness & Prayer': 15 * 60  // 15 minutes
};

export const TimerProvider = ({ children }) => {
  const { addToast } = useToast();
  const { currentUser: authUser } = useAuth();
  const currentUser = authUser || null;
  const currentUserRef = useRef(currentUser);
  currentUserRef.current = currentUser;

  const getTodayStr = () => getLocalDateString();

  // Derive canonical userKey for multi-user storage isolation
  const userKey = useMemo(() => {
    return getCanonicalTimerKey(currentUser) || '';
  }, [currentUser]);

  // Anti-overwrite Hydration Lock:
  // hydratedUserKey (React state) ONLY updates in the same batched commit where all timer state is reset/hydrated for userKey.
  // Until hydratedUserKey === userKey, NO tick(), heartbeat, or localStorage write may fire — preventing 100% of cross-user leakage!
  const prevUserKeyRef = useRef(userKey);
  const isHydratingRef = useRef(false);
  const [hydratedUserKey, setHydratedUserKey] = useState(userKey);
  const [, setCompanySettingsTick] = useState(0);

  useEffect(() => {
    const onSettingsChange = () => setCompanySettingsTick(t => t + 1);
    window.addEventListener('company-settings-updated', onSettingsChange);
    return () => window.removeEventListener('company-settings-updated', onSettingsChange);
  }, []);

  // Resolve canonical employee profile from storage to bridge _id, employeeCode, and name
  const resolvedEmp = useMemo(() => {
    if (!currentUser) return null;
    try {
      const empsRaw = localStorage.getItem('hrms_employees');
      const allEmps = empsRaw ? JSON.parse(empsRaw) : [];
      const match = allEmps.find(e =>
        (currentUser?._id && (e._id === currentUser._id || e.employeeCode === currentUser._id)) ||
        (currentUser?.employeeCode && (e.employeeCode === currentUser.employeeCode || e._id === currentUser.employeeCode)) ||
        (currentUser?.email && e.email?.toLowerCase() === currentUser.email?.toLowerCase()) ||
        (currentUser?.name && e.name?.toLowerCase() === currentUser.name?.toLowerCase()) ||
        (userKey && (e.employeeCode === userKey || e._id === userKey))
      );
      return match || currentUser;
    } catch {
      return currentUser;
    }
  }, [currentUser, userKey]);

  const targetEmpId = resolvedEmp?._id || currentUser?._id || '';
  const targetEmpCode = resolvedEmp?.employeeCode || currentUser?.employeeCode || (userKey && !userKey.startsWith('emp_') ? userKey : '');
  const targetEmpName = currentUser?.name || resolvedEmp?.name || '';

  // Helper: robustly check if an attendance record belongs to the current user (MongoDB & local storage universal)
  const isRecordForUser = useCallback((rec, dateStr) => {
    if (!rec || (dateStr && rec.date !== dateStr)) return false;
    if (!currentUser) return false;

    const recEmp = rec.employee && typeof rec.employee === 'object' ? String(rec.employee._id || '') : String(rec.employee || '');
    const recEmpId = String(rec.employeeId || recEmp || '');
    const recEmpCode = String(rec.employeeCode || '').trim().toUpperCase();
    const recEmpName = String(rec.employeeName || '').trim().toLowerCase();
    const recEmpEmail = String(rec.employeeEmail || rec.email || '').trim().toLowerCase();

    const currId = currentUser?._id ? String(currentUser._id) : '';
    const currIdStr = currentUser?.id ? String(currentUser.id) : '';
    const currCode = currentUser?.employeeCode ? String(currentUser.employeeCode).trim().toUpperCase() : '';
    const currName = String(currentUser?.name || targetEmpName || '').trim().toLowerCase();
    const currEmail = String(currentUser?.email || '').trim().toLowerCase();
    const tId = String(targetEmpId || '');
    const tCode = String(targetEmpCode || '').trim().toUpperCase();
    const uKey = String(userKey || '').trim().toUpperCase();

    // Check Employee ID / ObjectId match (ONLY if non-empty)
    if (recEmpId) {
      if (tId && recEmpId === tId) return true;
      if (currId && recEmpId === currId) return true;
      if (currIdStr && recEmpId === currIdStr) return true;
      if (tCode && recEmpId.toUpperCase() === tCode) return true;
      if (uKey && recEmpId.toUpperCase() === uKey) return true;
    }

    if (recEmp) {
      if (tId && recEmp === tId) return true;
      if (currId && recEmp === currId) return true;
      if (currIdStr && recEmp === currIdStr) return true;
      if (tCode && recEmp.toUpperCase() === tCode) return true;
      if (uKey && recEmp.toUpperCase() === uKey) return true;
    }

    // Check Employee Code match (ONLY if non-empty)
    if (recEmpCode) {
      if (tCode && recEmpCode === tCode) return true;
      if (currCode && recEmpCode === currCode) return true;
      if (uKey && recEmpCode === uKey) return true;
      if (tId && recEmpCode === tId.toUpperCase()) return true;
    }

    // Check Email match
    if (recEmpEmail && currEmail && recEmpEmail === currEmail) {
      return true;
    }

    // Strict Exact Name match ONLY if currName has at least 3 characters and is NOT a generic role word like 'admin' or 'employee'
    const genericNames = ['employee', 'admin', 'administrator', 'team member', 'hr', 'user'];
    if (recEmpName && currName && !genericNames.includes(currName) && recEmpName === currName) {
      return true;
    }

    return false;
  }, [targetEmpId, targetEmpCode, userKey, currentUser, targetEmpName]);

  const isEventForMe = useCallback((e) => {
    if (!e) return false;
    const detail = e.detail || e;
    const evKey = detail?.userKey || detail?.empKey || detail?.employeeKey || detail?.employeeCode || detail?.employeeId;
    const evId = detail?.employeeId || detail?.userId || detail?._id;
    const evCode = detail?.employeeCode;

    if (!evKey && !evId && !evCode) return true; // generic broadcast event

    const cId = currentUser?._id ? String(currentUser._id) : '';
    const cCode = currentUser?.employeeCode ? String(currentUser.employeeCode).trim().toUpperCase() : '';
    const uKey = String(userKey || '').trim().toUpperCase();
    const tId = String(targetEmpId || '');
    const tCode = String(targetEmpCode || '').trim().toUpperCase();

    if (evKey) {
      const normEvKey = String(evKey).trim().toUpperCase();
      if (uKey && normEvKey === uKey) return true;
      if (tCode && normEvKey === tCode) return true;
      if (cCode && normEvKey === cCode) return true;
      if (tId && String(evKey) === tId) return true;
      if (cId && String(evKey) === cId) return true;
    }
    if (evId) {
      const sEvId = String(evId);
      if (cId && sEvId === cId) return true;
      if (tId && sEvId === tId) return true;
      if (uKey && sEvId.toUpperCase() === uKey) return true;
    }
    if (evCode) {
      const normEvCode = String(evCode).trim().toUpperCase();
      if (cCode && normEvCode === cCode) return true;
      if (tCode && normEvCode === tCode) return true;
      if (uKey && normEvCode === uKey) return true;
    }
    return false;
  }, [userKey, targetEmpId, targetEmpCode, currentUser]);

  const k = useCallback((name) => `ems_timer_${userKey}_${name}`, [userKey]);

  // ── Helper to read state with userKey scoping ──
  const readUserItem = useCallback((name, fallback = null) => {
    const scoped = localStorage.getItem(`ems_timer_${userKey}_${name}`);
    if (scoped !== null) return scoped;
    return fallback;
  }, [userKey]);

  // ── Helper: Accurately compute total task seconds worked today (logged timesheets + active unsubmitted timer) ──
  const getTodayTaskSecondsForUser = useCallback(() => {
    const today = getTodayStr();
    let totalSecs = 0;
    try {
      const rawTimesheets = localStorage.getItem('ems_timesheets');
      let userTodayTs = [];
      if (rawTimesheets) {
        const ts = JSON.parse(rawTimesheets) || [];
        const rawUserTs = ts.filter(t => t.date === today && (
          String(t.employeeId) === String(targetEmpId) ||
          String(t.employeeId) === String(targetEmpCode) ||
          String(t.employeeId) === String(userKey)
        ));
        // Deduplicate timesheets by task for today so multiple auto-saves don't sum cumulatively
        const taskMap = new Map();
        rawUserTs.forEach(t => {
          const key = String(t.taskId || t.taskCode || t.taskTitle || t._id);
          const dur = Number(t.totalDurationSeconds) || 0;
          if (!taskMap.has(key) || dur > (Number(taskMap.get(key).totalDurationSeconds) || 0)) {
            taskMap.set(key, t);
          }
        });
        userTodayTs = Array.from(taskMap.values());
        totalSecs = userTodayTs.reduce((acc, t) => acc + (Number(t.totalDurationSeconds) || 0), 0);
      }
      const rawActiveTimer = localStorage.getItem(`ems_active_task_timer_${userKey}`);
      if (rawActiveTimer) {
        const at = JSON.parse(rawActiveTimer);
        if (at && (at.date === today || at.sessionDate === today)) {
          // Strictly take today's session seconds, NOT all-time lifetime accumulatedSeconds!
          let atSecs = 0;
          if (at.accumulatedTodaySeconds !== undefined && at.accumulatedTodaySeconds !== null) {
            atSecs = Number(at.accumulatedTodaySeconds) || 0;
          } else if (at.dailySessions?.[today] !== undefined) {
            atSecs = Number(at.dailySessions[today]) || 0;
          } else {
            atSecs = Number(at.todayWorkSeconds) || 0;
          }
          if (at.timerRunning && at.startedAt) {
            const todayMidnight = new Date();
            todayMidnight.setHours(0, 0, 0, 0);
            const effStart = Math.max(Number(at.startedAt), todayMidnight.getTime());
            atSecs += Math.max(0, Math.floor((Date.now() - effStart) / 1000));
          }
          const loggedForAt = userTodayTs
            .filter(ts => String(ts.taskId) === String(at.taskId) || (at.taskCode && ts.taskCode === at.taskCode) || (at.title && ts.taskTitle === at.title))
            .reduce((acc, t) => Math.max(acc, Number(t.totalDurationSeconds) || 0), 0);
          const unsubmittedAtSecs = Math.max(0, atSecs - loggedForAt);
          totalSecs += unsubmittedAtSecs;
        }
      }
    } catch {}
    return totalSecs;
  }, [targetEmpId, targetEmpCode, userKey]);

  // ── Centralized Audit Logging Helper ──
  const recordAuditLog = useCallback(async (eventData) => {
    try {
      const today = getTodayStr();
      const nowStr = getIstTimeString();
      await hrService.createAttendanceAuditLog({
        employeeId: targetEmpId,
        employeeName: targetEmpName,
        employeeCode: targetEmpCode,
        date: today,
        timeFormatted: nowStr,
        actor: currentUser?.isAdmin ? 'admin' : 'employee',
        actorId: targetEmpId,
        actorName: targetEmpName,
        ...eventData
      });
    } catch (e) {
      console.warn('Failed to record attendance audit log:', e);
    }
  }, [targetEmpId, targetEmpCode, targetEmpName, currentUser]);

  // ── Admin Override Force Clock-Out Listener ──
  useEffect(() => {
    const handleForceClockOutEvent = (e) => {
      const { employeeId, employeeCode, adminName, adminId, auditNote } = e.detail || {};
      const myIds = [userKey, currentUser?._id, currentUser?.employeeCode, currentUser?.email].filter(Boolean).map(s => String(s).toLowerCase());
      const targetIds = [employeeId, employeeCode].filter(Boolean).map(s => String(s).toLowerCase());
      const isForMe = myIds.some(id => targetIds.includes(id));
      if (isForMe) {
        setIsRunning(false);
        setIsOnBreak(false);
        setIsClockedIn(false);
        setHadClockedOutToday(true);
        const logoutStr = e.detail?.clockOutTime || (e.detail?.clockOutTimestamp ? getIstTimeString(new Date(Number(e.detail.clockOutTimestamp))) : getIstTimeString());
        setClockOutTime(logoutStr);

        const mirrorKeys = getTimerMirrorKeys(currentUser || userKey);
        mirrorKeys.forEach(k => {
          localStorage.setItem(`ems_timer_${k}_is_clocked_in`, 'false');
          localStorage.setItem(`ems_timer_${k}_is_running`, 'false');
          localStorage.setItem(`ems_timer_${k}_is_on_break`, 'false');
          localStorage.setItem(`ems_timer_${k}_clockout_time`, logoutStr);
          localStorage.setItem(`ems_timer_${k}_clock_out`, logoutStr);
          localStorage.setItem(`ems_timer_${k}_had_clocked_out`, 'true');
        });

        addToast({
          title: '⚠️ Shift Forcefully Clocked Out',
          message: `Administrator ${adminName || 'Admin'} [ID: ${adminId || 'ADM'}] clocked out your shift. Reason: "${auditNote || 'Manual admin override'}"`,
          type: 'warning'
        });
      }
    };

    window.addEventListener('ems_force_clock_out', handleForceClockOutEvent);
    return () => window.removeEventListener('ems_force_clock_out', handleForceClockOutEvent);
  }, [userKey, currentUser, addToast]);

  // ── 1. Daily Clock In / Out State (User-Scoped & Validated against Today) ──
  // ── 1. Daily Clock In / Out State (User-Scoped & Validated against Today) ──
  const [sessionDate, setSessionDate] = useState(() => {
    const today = getTodayStr();
    const todayMidnight = new Date();
    todayMidnight.setHours(0, 0, 0, 0);
    const todayMidnightMs = todayMidnight.getTime();
    const mirrorKeys = getTimerMirrorKeys(currentUser || userKey);
    let hasStaleSession = false;
    for (const mk of mirrorKeys) {
      const stored = localStorage.getItem(`ems_timer_${mk}_work_session_date`);
      const storedInTs = Number(localStorage.getItem(`ems_timer_${mk}_clock_in_timestamp`));
      if (stored && stored !== today) {
        hasStaleSession = true;
        break;
      }
      if (storedInTs > 0 && storedInTs < todayMidnightMs) {
        hasStaleSession = true;
        break;
      }
    }
    if (hasStaleSession) {
      for (const mk of mirrorKeys) {
        localStorage.removeItem(`ems_timer_${mk}_login_time`);
        localStorage.removeItem(`ems_timer_${mk}_first_clock_in_of_day`);
        localStorage.removeItem(`ems_timer_${mk}_clockout_time`);
        localStorage.removeItem(`ems_timer_${mk}_clock_out`);
        localStorage.removeItem(`ems_timer_${mk}_clock_in_timestamp`);
        localStorage.removeItem(`ems_timer_${mk}_clock_out_timestamp`);
        localStorage.removeItem(`ems_timer_${mk}_current_session_start_timestamp`);
        localStorage.removeItem(`ems_timer_${mk}_break_start_time`);
        localStorage.removeItem(`ems_timer_${mk}_break_start_timestamp`);
        localStorage.removeItem(`ems_timer_${mk}_break_history`);
        localStorage.removeItem(`ems_timer_${mk}_session_break_baseline`);
        localStorage.setItem(`ems_timer_${mk}_work_seconds`, '0');
        localStorage.setItem(`ems_timer_${mk}_break_seconds`, '0');
        localStorage.setItem(`ems_timer_${mk}_current_break_seconds`, '0');
        localStorage.setItem(`ems_timer_${mk}_is_clocked_in`, 'false');
        localStorage.setItem(`ems_timer_${mk}_is_running`, 'false');
        localStorage.setItem(`ems_timer_${mk}_is_on_break`, 'false');
        localStorage.setItem(`ems_timer_${mk}_had_clocked_out`, 'false');
        localStorage.setItem(`ems_timer_${mk}_work_session_date`, today);
        localStorage.removeItem(`ems_timer_${mk}_punch_sessions`);
      }
      return today;
    }
    const currentStored = localStorage.getItem(`ems_timer_${userKey}_work_session_date`);
    return currentStored || today;
  });

  const isTodaySession = sessionDate === getTodayStr();

  const [loginTime, setLoginTime] = useState(() => {
    if (!currentUser || !userKey || !isTodaySession) return null;
    const todayMidnight = new Date();
    todayMidnight.setHours(0, 0, 0, 0);
    const todayMidnightMs = todayMidnight.getTime();
    const storedClockInTs = Number(localStorage.getItem(`ems_timer_${userKey}_clock_in_timestamp`));
    const scoped = localStorage.getItem(`ems_timer_${userKey}_login_time`);
    if (scoped && storedClockInTs >= todayMidnightMs) return scoped;
    try {
      const attRaw = localStorage.getItem('hrms_attendance');
      if (attRaw) {
        const att = JSON.parse(attRaw);
        const today = getTodayStr();
        const rec = att.find(a => isRecordForUser(a, today));
        if (rec?.clockInTime || rec?.clockIn) {
          const recInTs = Number(rec?.clockInTimestamp);
          if (!recInTs || recInTs >= todayMidnightMs) {
            return rec.clockInTime || rec.clockIn;
          }
        }
      }
    } catch {}
    return null;
  });

  const [clockOutTime, setClockOutTime] = useState(() => {
    if (!currentUser || !userKey || !isTodaySession) return null;
    const scoped = localStorage.getItem(`ems_timer_${userKey}_clockout_time`) || localStorage.getItem(`ems_timer_${userKey}_clock_out`);
    if (scoped && scoped !== '--' && scoped !== '—' && scoped !== 'null') return scoped;
    try {
      const attRaw = localStorage.getItem('hrms_attendance');
      if (attRaw) {
        const att = JSON.parse(attRaw);
        const today = getTodayStr();
        const rec = att.find(a => isRecordForUser(a, today));
        const val = rec?.clockOutTime || rec?.clockOut;
        if (val && val !== '--' && val !== '—' && val !== 'null') return val;
      }
    } catch {}
    return null;
  });

  const [hadClockedOutToday, setHadClockedOutToday] = useState(() => {
    if (!isTodaySession) return false;
    const sessionD = localStorage.getItem(`ems_timer_${userKey}_work_session_date`);
    if (sessionD && sessionD !== getTodayStr()) return false;
    const saved = localStorage.getItem(`ems_timer_${userKey}_had_clocked_out`);
    if (saved !== null) return JSON.parse(saved) === true;
    return Boolean(clockOutTime && clockOutTime !== '--' && clockOutTime !== '—');
  });

  const [isClockedIn, setIsClockedIn] = useState(() => {
    if (!isTodaySession) return false;
    const todayMidnight = new Date();
    todayMidnight.setHours(0, 0, 0, 0);
    const todayMidnightMs = todayMidnight.getTime();
    const storedClockInTs = Number(localStorage.getItem(`ems_timer_${userKey}_clock_in_timestamp`));
    const hadOut = localStorage.getItem(`ems_timer_${userKey}_had_clocked_out`) === 'true';
    const saved = localStorage.getItem(`ems_timer_${userKey}_is_clocked_in`);

    if (hadOut) return false;

    // Strict validation: must have actually clocked in today!
    if (saved === 'true' && storedClockInTs >= todayMidnightMs) {
      return true;
    }

    try {
      const attRaw = localStorage.getItem('hrms_attendance');
      if (attRaw) {
        const att = JSON.parse(attRaw);
        const today = getTodayStr();
        const rec = att.find(a => isRecordForUser(a, today));
        if (rec && rec.date === today && (rec.clockInTime || rec.clockIn) && !rec.clockOutTime && rec.isClockedIn === true && rec.status !== 'on_leave' && rec.status !== 'absent') {
          return true;
        }
      }
    } catch (_) {}
    return false;
  });

  const [isRunning, setIsRunning] = useState(() => {
    if (!isTodaySession) return false;
    const saved = localStorage.getItem(`ems_timer_${userKey}_is_running`);
    if (saved !== null) return JSON.parse(saved);
    return false;
  });

  // Automatic real-time overtime seconds (work outside 10:00 AM - 07:00 PM shift window; no request/permission required)
  const [overtimeSeconds, setOvertimeSeconds] = useState(0);

  // Active productive work seconds (starts strictly from 0 on a fresh day, hydrates from Atlas across devices)
  const [workSeconds, setWorkSeconds] = useState(() => {
    if (!isTodaySession) return 0;
    const todayMidnight = new Date();
    todayMidnight.setHours(0, 0, 0, 0);
    const todayMidnightMs = todayMidnight.getTime();
    const maxGrossToday = Math.max(0, Math.floor((Date.now() - todayMidnightMs) / 1000));

    try {
      const attRaw = localStorage.getItem('hrms_attendance');
      if (attRaw) {
        const att = JSON.parse(attRaw);
        const today = getTodayStr();
        const rec = att.find(a => isRecordForUser(a, today));
        if (rec && rec.date === today) {
          if (rec.clockOutTime) {
            return Number(rec.workSeconds) || 0;
          }
          let inTs = Number(rec.clockInTimestamp);
          if (!inTs && rec.clockInTime) {
            inTs = todayMidnightMs + parseTimeToSeconds(rec.clockInTime) * 1000;
          }
          if (inTs && inTs >= todayMidnightMs && rec.isClockedIn) {
            const bSecs = Number(rec.breakSeconds) || 0;
            return Math.min(maxGrossToday, Math.max(0, Math.floor((Date.now() - inTs) / 1000) - bSecs));
          }
        }
      }
    } catch (_) {}

    const saved = localStorage.getItem(`ems_timer_${userKey}_work_seconds`);
    if (saved) return Math.min(maxGrossToday, Math.max(0, parseInt(saved, 10)));
    return 0;
  });

  // Saved official seconds before accidental clock-out
  const [savedOfficialWorkSeconds, setSavedOfficialWorkSeconds] = useState(() => {
    if (!isTodaySession) return 0;
    const saved = localStorage.getItem(`ems_timer_${userKey}_saved_official_seconds`);
    return saved ? parseInt(saved, 10) : 0;
  });

  // Cumulative break seconds for current day
  const [breakSeconds, setBreakSeconds] = useState(() => {
    if (!isTodaySession) return 0;
    const saved = localStorage.getItem(`ems_timer_${userKey}_break_seconds`);
    if (saved) return parseInt(saved, 10);
    return 0;
  });

  // ── 2. Active Break & History State ──
  const [isOnBreak, setIsOnBreak] = useState(() => {
    if (!isTodaySession) return false;
    const saved = localStorage.getItem(`ems_timer_${userKey}_is_on_break`);
    if (saved) return JSON.parse(saved);
    return false;
  });

  const [breakType, setBreakType] = useState(() => {
    return localStorage.getItem(`ems_timer_${userKey}_break_type`) || 'Lunch Break';
  });

  const [currentBreakSeconds, setCurrentBreakSeconds] = useState(() => {
    if (!isTodaySession) return 0;
    const saved = localStorage.getItem(`ems_timer_${userKey}_current_break_seconds`);
    return saved ? parseInt(saved, 10) : 0;
  });

  const [breakStartTime, setBreakStartTime] = useState(() => {
    if (!isTodaySession) return null;
    return localStorage.getItem(`ems_timer_${userKey}_break_start_time`) || null;
  });

  const [customBreakLimitMinutes, setCustomBreakLimitMinutes] = useState(() => {
    const saved = localStorage.getItem(`ems_timer_${userKey}_custom_break_limit`);
    return saved ? parseInt(saved, 10) : 15;
  });

  const [breakReminderSent, setBreakReminderSent] = useState(false);

  // Persistent Break History List (Strictly scoped to today)
  const [breakHistory, setBreakHistory] = useState(() => {
    if (!isTodaySession) return [];
    const saved = localStorage.getItem(`ems_timer_${userKey}_break_history`);
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          const today = getTodayStr();
          return parsed.filter(b => b.date === today);
        }
      } catch (e) {}
    }
    return [];
  });

  // ── 2.5 Multi-Session Cumulative Punch Sessions (Option 1) ──
  const [punchSessions, setPunchSessions] = useState(() => {
    if (!isTodaySession) return [];
    const saved = localStorage.getItem(`ems_timer_${userKey}_punch_sessions`);
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      } catch (e) {}
    }
    return [];
  });

  // ── 3. Accidental Clock-out Re-Clock In Request State ──
  // Statuses: 'none' | 'pending' | 'approved' | 'rejected'
  const [reclockStatus, setReclockStatus] = useState(() => {
    if (!isTodaySession) return 'none';
    return localStorage.getItem(`ems_timer_${userKey}_reclock_status`) || 'none';
  });

  // Running seconds for the unapproved re-clock session
  const [reclockSessionSeconds, setReclockSessionSeconds] = useState(() => {
    if (!isTodaySession) return 0;
    const saved = localStorage.getItem(`ems_timer_${userKey}_reclock_session_seconds`);
    return saved ? parseInt(saved, 10) : 0;
  });

  // All Re-Clock in requests across the system (for Admin / HR dashboard approvals)
  const [reclockRequests, setReclockRequests] = useState(() => {
    try {
      const raw = localStorage.getItem('ems_reclock_requests');
      return raw ? JSON.parse(raw) : [];
    } catch (e) {
      return [];
    }
  });

  // Approved Leave status for today
  const [isOnLeaveToday, setIsOnLeaveToday] = useState(false);
  const [todayLeaveRecord, setTodayLeaveRecord] = useState(null);

  // Reload timer state ONLY when userKey actually changes (prevents same-user object churn from resetting timers)
  const hasHydratedInitialRef = useRef(false);
  useEffect(() => {
    const activeUser = currentUserRef.current;
    if (!userKey || !activeUser) {
      hasHydratedInitialRef.current = false;
      isHydratingRef.current = false;
      prevUserKeyRef.current = '';
      setIsClockedIn(false);
      setIsRunning(false);
      setIsOnBreak(false);
      setBreakType(null);
      setWorkSeconds(0);
      setOvertimeSeconds(0);
      setBreakSeconds(0);
      setCurrentBreakSeconds(0);
      setBreakHistory([]);
      setBreakStartTime(null);
      setBreakReminderSent(false);
      setLoginTime(null);
      setClockOutTime(null);
      setHadClockedOutToday(false);
      setPunchSessions([]);
      setReclockStatus('none');
      setReclockSessionSeconds(0);
      setSavedOfficialWorkSeconds(0);
      setIsOnLeaveToday(false);
      setTodayLeaveRecord(null);
      setHydratedUserKey('');
      return;
    }

    if (hasHydratedInitialRef.current && prevUserKeyRef.current === userKey) {
      return; // Same user already hydrated — NEVER tear down or pause active 1-second ticker!
    }
    hasHydratedInitialRef.current = true;

    if (prevUserKeyRef.current !== userKey) {
      setIsClockedIn(false);
      setIsRunning(false);
      setIsOnBreak(false);
      setBreakType(null);
      setWorkSeconds(0);
      setOvertimeSeconds(0);
      setBreakSeconds(0);
      setCurrentBreakSeconds(0);
      setBreakHistory([]);
      setBreakStartTime(null);
      setBreakReminderSent(false);
      setLoginTime(null);
      setClockOutTime(null);
      setHadClockedOutToday(false);
      setPunchSessions([]);
      setReclockStatus('none');
      setReclockSessionSeconds(0);
      setSavedOfficialWorkSeconds(0);
      setIsOnLeaveToday(false);
      setTodayLeaveRecord(null);
    }

    isHydratingRef.current = true;
    prevUserKeyRef.current = userKey;

    const today = getTodayStr();
    const storedDate = readTimerStorage(currentUser, 'work_session_date') || today;
    const isToday = storedDate === today;

    setSessionDate(storedDate);
    if (!isToday) {
      setWorkSeconds(0);
      setOvertimeSeconds(0);
      setBreakSeconds(0);
      setCurrentBreakSeconds(0);
      setBreakHistory([]);
      setBreakStartTime(null);
      setIsClockedIn(false);
      setIsRunning(false);
      setIsOnBreak(false);
      setLoginTime(null);
      setClockOutTime(null);
      setHadClockedOutToday(false);
      setPunchSessions([]);
      setReclockStatus('none');
      setReclockSessionSeconds(0);
      setSavedOfficialWorkSeconds(0);

      writeTimerStorage(currentUser, 'work_session_date', today);
      writeTimerStorage(currentUser, 'work_seconds', '0');
      writeTimerStorage(currentUser, 'overtime_seconds', '0');
      writeTimerStorage(currentUser, 'break_seconds', '0');
      writeTimerStorage(currentUser, 'current_break_seconds', '0');
      writeTimerStorage(currentUser, 'is_clocked_in', 'false');
      writeTimerStorage(currentUser, 'is_running', 'false');
      writeTimerStorage(currentUser, 'is_on_break', 'false');
      writeTimerStorage(currentUser, 'had_clocked_out', 'false');
      removeTimerStorage(currentUser, 'login_time');
      removeTimerStorage(currentUser, 'clockout_time');
      removeTimerStorage(currentUser, 'clock_out');
      removeTimerStorage(currentUser, 'clock_in_timestamp');
      removeTimerStorage(currentUser, 'clock_out_timestamp');
      removeTimerStorage(currentUser, 'break_start_time');
      removeTimerStorage(currentUser, 'break_start_timestamp');
    } else {
      // Authoritative cross-check with hrms_attendance
      let attRec = null;
      try {
        const attRaw = localStorage.getItem('hrms_attendance');
        if (attRaw) {
          const list = JSON.parse(attRaw) || [];
          attRec = list.find(a => isRecordForUser(a, today));
        }
      } catch (_) {}

      const todayMidnight = new Date();
      todayMidnight.setHours(0, 0, 0, 0);
      const todayMidnightMs = todayMidnight.getTime();

      const inVal = readTimerStorage(currentUser, 'is_clocked_in');
      const storedClockInTs = Number(readTimerStorage(currentUser, 'clock_in_timestamp')) || 0;
      const hasAttClockIn = Boolean(attRec?.clockInTime || attRec?.clockIn);
      const hasAttClockOut = Boolean(attRec?.clockOutTime || attRec?.clockOut);

      // Strict check: an employee is clocked in ONLY if they have a verified today clock-in AND have NOT clocked out
      const attExplicitlyClockedOut = Boolean(hasAttClockOut && attRec?.isClockedIn === false);
      const localClockedInValid = (inVal === 'true' || inVal === true) && (
        storedClockInTs >= todayMidnightMs || hasAttClockIn
      );
      const resolvedIsClockedIn = !attExplicitlyClockedOut && (
        inVal !== null
          ? localClockedInValid
          : Boolean(hasAttClockIn && !hasAttClockOut && attRec?.isClockedIn !== false && attRec?.status !== 'on_leave' && attRec?.status !== 'absent')
      );
      setIsClockedIn(resolvedIsClockedIn);

      const runVal = readTimerStorage(currentUser, 'is_running');
      setIsRunning(resolvedIsClockedIn && (runVal !== null ? (runVal === 'true' || runVal === true) : true));

      const onBrkVal = readTimerStorage(currentUser, 'is_on_break');
      const resolvedIsOnBreak = resolvedIsClockedIn && (onBrkVal !== null ? (onBrkVal === 'true' || onBrkVal === true) : Boolean(attRec?.isOnBreak));
      setIsOnBreak(resolvedIsOnBreak);

      const brkType = readTimerStorage(currentUser, 'break_type');
      setBreakType(resolvedIsOnBreak ? (brkType || attRec?.breakType || null) : null);

      const cTime = readTimerStorage(currentUser, 'clockout_time') || readTimerStorage(currentUser, 'clock_out') || attRec?.clockOutTime || attRec?.clockOut || null;
      const hadOut = readTimerStorage(currentUser, 'had_clocked_out');
      const resolvedHadClockedOut = !resolvedIsClockedIn && (hadOut !== null ? (hadOut === 'true' || hadOut === true) : Boolean(cTime || hasAttClockOut));
      setHadClockedOutToday(resolvedHadClockedOut);
      setClockOutTime(resolvedHadClockedOut ? cTime : null);

      const rawLoginTime = readTimerStorage(currentUser, 'login_time') || attRec?.clockInTime || attRec?.clockIn || null;
      const lTime = (resolvedIsClockedIn || resolvedHadClockedOut) ? rawLoginTime : null;
      setLoginTime(lTime);

      // Clean up any dirty past-day punch sessions from today's punch_sessions in localStorage
      let localSessions = [];
      try {
        const rawS = localStorage.getItem(`ems_timer_${userKey}_punch_sessions`);
        if (rawS) localSessions = JSON.parse(rawS) || [];
      } catch (_) {}
      const cleanLocalSessions = localSessions.filter(s => Number(s.inTimestamp || 0) >= todayMidnightMs);
      if (cleanLocalSessions.length !== localSessions.length) {
        localStorage.setItem(`ems_timer_${userKey}_punch_sessions`, JSON.stringify(cleanLocalSessions));
      }
      setPunchSessions(cleanLocalSessions);

      // Hydrate breakHistory strictly for this user & today
      let localBreaks = [];
      try {
        const rawBh = localStorage.getItem(`ems_timer_${userKey}_break_history`);
        if (rawBh) {
          const parsedBh = JSON.parse(rawBh);
          if (Array.isArray(parsedBh)) localBreaks = parsedBh.filter(b => b.date === today);
        }
      } catch (_) {}
      setBreakHistory(localBreaks);

      const candInTs = [];
      if (cleanLocalSessions.length > 0 && Number(cleanLocalSessions[0]?.inTimestamp) >= todayMidnightMs) {
        candInTs.push(Number(cleanLocalSessions[0].inTimestamp));
      }
      const storedFirstIn = readTimerStorage(currentUser, 'first_clock_in_of_day');
      if (storedFirstIn && storedFirstIn !== '--' && storedFirstIn !== '—' && storedFirstIn !== 'Active') {
        const s = parseTimeToSeconds(storedFirstIn);
        if (s > 0) candInTs.push(todayMidnightMs + s * 1000);
      }
      if (lTime && lTime !== '--' && lTime !== '—' && lTime !== 'Active') {
        const s = parseTimeToSeconds(lTime);
        if (s > 0) candInTs.push(todayMidnightMs + s * 1000);
      }
      const attTs = Number(attRec?.clockInTimestamp);
      if (attTs >= todayMidnightMs && attTs <= Date.now()) candInTs.push(attTs);
      const storedTs = Number(readTimerStorage(currentUser, 'clock_in_timestamp'));
      if (storedTs >= todayMidnightMs && storedTs <= Date.now()) candInTs.push(storedTs);

      const firstInTs = candInTs.length > 0 ? Math.min(...candInTs) : (todayMidnightMs + Math.max(0, Math.floor((Date.now() - todayMidnightMs) / 1000)) * 1000);
      const maxElapsedSinceIn = (firstInTs && firstInTs >= todayMidnightMs)
        ? Math.max(0, Math.floor((Date.now() - firstInTs) / 1000))
        : Math.max(0, Math.floor((Date.now() - todayMidnightMs) / 1000));

      const todayTaskSecs = getTodayTaskSecondsForUser();
      const secVal = readTimerStorage(currentUser, 'work_seconds');
      let resolvedWorkSecs = 0;
      if (resolvedIsClockedIn || resolvedHadClockedOut) {
        const rawSec = secVal ? Math.max(0, parseInt(secVal, 10)) : (Number(attRec?.workSeconds) || 0);
        resolvedWorkSecs = Math.max(rawSec, todayTaskSecs);
        const safeMaxElapsed = Math.max(maxElapsedSinceIn, todayTaskSecs);
        resolvedWorkSecs = Math.min(resolvedWorkSecs, safeMaxElapsed);
        writeTimerStorage(currentUser, 'work_seconds', String(resolvedWorkSecs));
      } else {
        // Not clocked in and not clocked out yet today: must be strictly 0!
        resolvedWorkSecs = 0;
        writeTimerStorage(currentUser, 'work_seconds', '0');
        writeTimerStorage(currentUser, 'overtime_seconds', '0');
      }
      setWorkSeconds(resolvedWorkSecs);

      const otVal = Number(readTimerStorage(currentUser, 'overtime_seconds')) || Number(attRec?.overtimeSeconds) || 0;
      setOvertimeSeconds((resolvedIsClockedIn || resolvedHadClockedOut) ? otVal : 0);

      // Clean up hrms_attendance in localStorage if it contains dirty past-day seconds
      if (attRec && (Number(attRec.workSeconds) > maxElapsedSinceIn || (Array.isArray(attRec.punchSessions) && attRec.punchSessions.some(s => Number(s.inTimestamp || 0) < todayMidnightMs)))) {
        try {
          const rawAtt = localStorage.getItem('hrms_attendance');
          if (rawAtt) {
            const list = JSON.parse(rawAtt) || [];
            const idx = list.findIndex(a => isRecordForUser(a, today));
            if (idx >= 0) {
              list[idx].workSeconds = resolvedWorkSecs;
              list[idx].totalWorkingHours = +(resolvedWorkSecs / 3600).toFixed(2);
              list[idx].punchSessions = (list[idx].punchSessions || []).filter(s => Number(s.inTimestamp || 0) >= todayMidnightMs);
              localStorage.setItem('hrms_attendance', JSON.stringify(list));
            }
          }
        } catch (_) {}
      }

      const brkSec = readTimerStorage(currentUser, 'break_seconds');
      setBreakSeconds((resolvedIsClockedIn || resolvedHadClockedOut) ? (brkSec ? parseInt(brkSec, 10) : (Number(attRec?.breakSeconds) || 0)) : 0);

      const rStatus = readTimerStorage(currentUser, 'reclock_status') || 'none';
      setReclockStatus(rStatus);

      const rSec = readTimerStorage(currentUser, 'reclock_session_seconds');
      setReclockSessionSeconds(rSec ? parseInt(rSec, 10) : 0);

      const sSec = readTimerStorage(currentUser, 'saved_official_seconds');
      setSavedOfficialWorkSeconds(sSec ? parseInt(sSec, 10) : resolvedWorkSecs);
    }

    // Release hydration barrier in the SAME batched commit so next render sees 100% clean state for userKey
    setHydratedUserKey(userKey);
    const timer = setTimeout(() => {
      isHydratingRef.current = false;
    }, 60);
    return () => clearTimeout(timer);
  }, [userKey]);

  // Synchronize Authoritative Live Shift State from Database across all devices / laptops
  const syncLiveShiftState = useCallback(async () => {
    const reqUserKey = userKey;
    if (!reqUserKey || !currentUser || hydratedUserKey !== reqUserKey) return;
    const today = getTodayStr();

    try {
      let rec = null;
      // 1. Check local mirror first
      try {
        const attRaw = localStorage.getItem('hrms_attendance');
        if (attRaw) {
          const list = JSON.parse(attRaw);
          if (Array.isArray(list)) {
            rec = list.find(a => isRecordForUser(a, today));
          }
        }
      } catch {}

      // 2. Query MongoDB Atlas backend for latest attendance record & live telemetry
      try {
        const [remoteList, telemetryRes] = await Promise.allSettled([
          hrService.getDailyAttendance(today),
          hrService.getLiveTelemetry(today)
        ]);

        // Abort if user logged out or switched accounts while request was in flight!
        if (prevUserKeyRef.current !== reqUserKey) return;

        let telemetryMap = {};
        if (telemetryRes.status === 'fulfilled' && telemetryRes.value) {
          telemetryMap = telemetryRes.value?.data || telemetryRes.value || {};
        }

        const myTelem = (targetEmpCode && telemetryMap[targetEmpCode]) ||
          (targetEmpCode && telemetryMap[targetEmpCode.toLowerCase()]) ||
          (targetEmpId && telemetryMap[String(targetEmpId)]) ||
          (userKey && telemetryMap[String(userKey)]) ||
          (currentUser?.name && telemetryMap[`name_${currentUser.name.trim().toLowerCase()}`]);

        if (remoteList.status === 'fulfilled' && Array.isArray(remoteList.value)) {
          const remoteRec = remoteList.value.find(a => isRecordForUser(a, today));
          if (remoteRec) {
            rec = { ...remoteRec, ...(myTelem || {}) };
            try {
              const attRaw = localStorage.getItem('hrms_attendance');
              let attList = attRaw ? JSON.parse(attRaw) : [];
              if (!Array.isArray(attList)) attList = [];
              const idx = attList.findIndex(a => isRecordForUser(a, today));
              if (idx !== -1) {
                // FLICKER PREVENTION: Protect active local break or recent resume from stale remote records
                const localIsOnBreak = localStorage.getItem(`ems_timer_${userKey}_is_on_break`) === 'true';
                const breakEndedAt = Number(localStorage.getItem(`ems_timer_${userKey}_break_ended_at`)) || 0;
                const remoteBreakStart = Number(rec?.breakStartTimestamp) || 0;
                let safeIsOnBreak = rec?.isOnBreak;
                if (localIsOnBreak) {
                  safeIsOnBreak = true;
                } else if (breakEndedAt > 0 && breakEndedAt >= remoteBreakStart) {
                  safeIsOnBreak = false;
                }
                attList[idx] = {
                  ...attList[idx],
                  ...rec,
                  isOnBreak: safeIsOnBreak !== undefined ? safeIsOnBreak : attList[idx].isOnBreak
                };
              } else {
                attList.unshift(rec);
              }
              localStorage.setItem('hrms_attendance', JSON.stringify(attList));
            } catch (_) {}
          }
        }

        if (!rec && myTelem) {
          rec = myTelem;
        }
      } catch (err) {}

      const localSessionDate = localStorage.getItem(`ems_timer_${userKey}_work_session_date`);

      // If localSessionDate is from a previous calendar day, reset all live timer keys for fresh day start
      if (localSessionDate && localSessionDate !== today) {
        localStorage.removeItem(`ems_timer_${userKey}_login_time`);
        localStorage.removeItem(`ems_timer_${userKey}_clockout_time`);
        localStorage.removeItem(`ems_timer_${userKey}_clock_in_timestamp`);
        localStorage.removeItem(`ems_timer_${userKey}_clock_out_timestamp`);
        localStorage.removeItem(`ems_timer_${userKey}_break_start_time`);
        localStorage.removeItem(`ems_timer_${userKey}_break_start_timestamp`);
        localStorage.removeItem(`ems_timer_${userKey}_punch_sessions`);
        localStorage.removeItem(`ems_timer_${userKey}_current_session_start_timestamp`);
        localStorage.setItem(`ems_timer_${userKey}_work_seconds`, '0');
        localStorage.setItem(`ems_timer_${userKey}_break_seconds`, '0');
        localStorage.setItem(`ems_timer_${userKey}_current_break_seconds`, '0');
        localStorage.setItem(`ems_timer_${userKey}_is_clocked_in`, 'false');
        localStorage.setItem(`ems_timer_${userKey}_is_running`, 'false');
        localStorage.setItem(`ems_timer_${userKey}_is_on_break`, 'false');
        localStorage.setItem(`ems_timer_${userKey}_had_clocked_out`, 'false');
        localStorage.setItem(`ems_timer_${userKey}_work_session_date`, today);
      }

      const localIsClockedIn = localStorage.getItem(`ems_timer_${userKey}_is_clocked_in`) === 'true';
      const localHadClockedOut = localStorage.getItem(`ems_timer_${userKey}_had_clocked_out`) === 'true';

      // 🌟 Remote MongoDB is authoritative over stale local cache:
      // If remote record shows isClockedIn is true for today, employee is actively working regardless of local stale clock-out flag!
      const remoteIsClockedIn = Boolean(
        rec &&
        rec.date === today &&
        rec.isClockedIn === true &&
        (rec.clockInTime || rec.clockIn) &&
        !rec.clockOutTime &&
        rec.status !== 'on_leave'
      );
      // 🌟 Check if employee is on approved leave today
      const isRecordOnLeave = Boolean(rec && rec.date === today && rec.status === 'on_leave');
      if (isRecordOnLeave) {
        setIsOnLeaveToday(true);
        setTodayLeaveRecord(rec);
        // If employee is on leave and NOT actively working, keep shift inactive
        // But if they explicitly clocked in for urgent work, preserve the active session!
        if (!remoteIsClockedIn && !localIsClockedIn) {
          setIsClockedIn(false);
          setIsRunning(false);
          setIsOnBreak(false);
          setHadClockedOutToday(false);
          return;
        }
      } else {
        setIsOnLeaveToday(false);
        setTodayLeaveRecord(null);
      }


      const remoteIsClockedOut = Boolean(
        rec &&
        rec.date === today &&
        (rec.clockOutTime || rec.clockOut) &&
        rec.isClockedIn === false
      );

      // Remote MongoDB active clock-in overrides stale local clock-out flags across devices
      const isActuallyClockedIn = !remoteIsClockedOut && (
        remoteIsClockedIn || (!localHadClockedOut && localIsClockedIn && (!localSessionDate || localSessionDate === today))
      );
      const isActuallyClockedOut = !isActuallyClockedIn && (
        remoteIsClockedOut || localHadClockedOut || Boolean(rec && rec.date === today && (rec.clockOutTime || rec.clockOut))
      );

      if (prevUserKeyRef.current !== reqUserKey) return;

      if (isActuallyClockedIn) {
        const inTime = rec?.clockInTime || rec?.clockIn || localStorage.getItem(`ems_timer_${userKey}_login_time`);
        if (!inTime) return;
        let inTs = Number(rec?.clockInTimestamp);
        const todayMidnight = new Date();
        todayMidnight.setHours(0, 0, 0, 0);

        if (!inTs || inTs < todayMidnight.getTime()) {
          const parsedSecs = parseTimeToSeconds(inTime);
          inTs = todayMidnight.getTime() + parsedSecs * 1000;
        }

        const bSecs = Number(rec?.breakSeconds) || 0;
        const maxGrossSecs = (inTs && inTs >= todayMidnight.getTime())
          ? Math.max(0, Math.floor((Date.now() - inTs) / 1000))
          : Math.max(0, Math.floor((Date.now() - todayMidnight.getTime()) / 1000));

        // 🌟 Option 1: Multi-session calculation for effectiveWorkSecs strictly for today
        let remoteSessions = Array.isArray(rec?.punchSessions) ? rec.punchSessions : [];
        if (remoteSessions.length === 0) {
          try {
            const rawS = localStorage.getItem(`ems_timer_${userKey}_punch_sessions`);
            if (rawS) remoteSessions = JSON.parse(rawS) || [];
          } catch {}
        }
        remoteSessions = remoteSessions.filter(s => Number(s.inTimestamp || 0) >= todayMidnight.getTime());
        setPunchSessions(remoteSessions);
        localStorage.setItem(`ems_timer_${userKey}_punch_sessions`, JSON.stringify(remoteSessions));

        const pastSessionsSecs = remoteSessions.reduce((acc, s) => acc + (Number(s.durationSeconds) || 0), 0);
        // ANTI-FLICKER SSOT: Prefer authoritative server session timestamp over local fallback so ALL open browsers compute identical seconds!
        const remoteSessTs = Number(rec?.currentSessionStartTimestamp || 0);
        const localSessTs = Number(localStorage.getItem(`ems_timer_${userKey}_current_session_start_timestamp`) || 0);
        let sessStartTs = (remoteSessTs >= todayMidnight.getTime() && remoteSessTs <= Date.now())
          ? remoteSessTs
          : ((localSessTs >= todayMidnight.getTime() && localSessTs <= Date.now()) ? localSessTs : inTs);
        sessStartTs = Math.max(sessStartTs, todayMidnight.getTime());
        const curSessionGrossSecs = Math.max(0, Math.floor((Date.now() - sessStartTs) / 1000));
        const sessionBreakBaseline = Number(localStorage.getItem(`ems_timer_${userKey}_session_break_baseline`)) || 0;
        const curSessionBreaks = Math.max(0, bSecs - sessionBreakBaseline);
        const effectiveWorkSecs = Math.min(maxGrossSecs, pastSessionsSecs + Math.max(0, curSessionGrossSecs - curSessionBreaks));

        const localIsOnBreak = localStorage.getItem(`ems_timer_${userKey}_is_on_break`) === 'true';
        const localBreakStartTs = Number(localStorage.getItem(`ems_timer_${userKey}_break_start_timestamp`));
        const breakEndedAt = Number(localStorage.getItem(`ems_timer_${userKey}_break_ended_at`)) || 0;
        const remoteBreakStart = Number(rec?.breakStartTimestamp) || 0;
        const isRemoteBreakStale = Boolean(rec?.isOnBreak && breakEndedAt > 0 && breakEndedAt >= remoteBreakStart);

        let effectiveOnBreak = false;
        if (localIsOnBreak && localBreakStartTs && (Date.now() - localBreakStartTs < 2 * 3600 * 1000)) {
          effectiveOnBreak = true;
        } else if (!isRemoteBreakStale && rec?.isOnBreak) {
          effectiveOnBreak = remoteBreakStart > breakEndedAt;
        }

        setIsClockedIn(true);
        setIsRunning(!effectiveOnBreak);
        setIsOnBreak(effectiveOnBreak);
        setLoginTime(inTime);
        setClockOutTime(null);
        setHadClockedOutToday(false);

        // 🌟 FLICKER PREVENTION: When actively on break, never overwrite breakSeconds with stale remote bSecs (which is 0 or frozen)!
        const localStoredBreakSecs = Number(localStorage.getItem(`ems_timer_${userKey}_break_seconds`)) || 0;
        const effectiveBreakSecs = effectiveOnBreak
          ? Math.max(bSecs, localStoredBreakSecs)
          : (bSecs > 0 ? bSecs : localStoredBreakSecs);
        setBreakSeconds(prev => (effectiveOnBreak ? Math.max(prev, effectiveBreakSecs) : effectiveBreakSecs));

        // 🌟 ANTI-FLICKER MULTI-BROWSER SYNC:
        // Never bounce backwards on network/tab drift; only snap on real desync (> 30s) or cold hydration (prev === 0).
        setWorkSeconds(prev => {
          if (prev === 0) return effectiveWorkSecs;
          if (Math.abs(prev - effectiveWorkSecs) > 30) {
            return effectiveWorkSecs;
          }
          return prev;
        });

        if (rec?.breakType) setBreakType(rec.breakType);
        if (Array.isArray(rec?.breakHistory) && rec.breakHistory.length > 0) {
          setBreakHistory(rec.breakHistory);
          localStorage.setItem(`ems_timer_${userKey}_break_history`, JSON.stringify(rec.breakHistory));
        }

        const mirrorKeys = [userKey, targetEmpId, targetEmpCode].filter(Boolean);
        for (const uk of mirrorKeys) {
          localStorage.setItem(`ems_timer_${uk}_work_session_date`, today);
          localStorage.setItem(`ems_timer_${uk}_is_clocked_in`, 'true');
          localStorage.setItem(`ems_timer_${uk}_is_running`, effectiveOnBreak ? 'false' : 'true');
          localStorage.setItem(`ems_timer_${uk}_is_on_break`, effectiveOnBreak ? 'true' : 'false');
          localStorage.setItem(`ems_timer_${uk}_login_time`, inTime);
          localStorage.setItem(`ems_timer_${uk}_clock_in_timestamp`, String(inTs));
          localStorage.setItem(`ems_timer_${uk}_current_session_start_timestamp`, String(sessStartTs));
          localStorage.setItem(`ems_timer_${uk}_had_clocked_out`, 'false');
          const curStoredBreak = Number(localStorage.getItem(`ems_timer_${uk}_break_seconds`)) || 0;
          const breakToPersist = effectiveOnBreak ? Math.max(curStoredBreak, effectiveBreakSecs) : effectiveBreakSecs;
          localStorage.setItem(`ems_timer_${uk}_break_seconds`, String(breakToPersist));
          localStorage.setItem(`ems_timer_${uk}_work_seconds`, String(effectiveWorkSecs));
          localStorage.removeItem(`ems_timer_${uk}_clockout_time`);
          localStorage.removeItem(`ems_timer_${uk}_clock_out_timestamp`);
        }
      } else if (isActuallyClockedOut) {
        const outTime = rec?.clockOutTime || rec?.clockOut || localStorage.getItem(`ems_timer_${userKey}_clockout_time`) || null;
        const inTime = rec?.clockInTime || rec?.clockIn || localStorage.getItem(`ems_timer_${userKey}_login_time`) || null;
        const finalWorkSecs = Number(rec?.workSeconds) || Math.round((Number(rec?.totalWorkingHours) || 0) * 3600) || Number(localStorage.getItem(`ems_timer_${userKey}_work_seconds`)) || 0;

        if (Array.isArray(rec?.punchSessions) && rec.punchSessions.length > 0) {
          setPunchSessions(rec.punchSessions);
          localStorage.setItem(`ems_timer_${userKey}_punch_sessions`, JSON.stringify(rec.punchSessions));
        }

        setIsClockedIn(false);
        setIsRunning(false);
        setIsOnBreak(false);
        setHadClockedOutToday(true);
        setClockOutTime(outTime);
        if (inTime) setLoginTime(inTime);
        if (finalWorkSecs > 0) setWorkSeconds(finalWorkSecs);

        localStorage.setItem(`ems_timer_${userKey}_work_session_date`, today);
        localStorage.setItem(`ems_timer_${userKey}_is_clocked_in`, 'false');
        localStorage.setItem(`ems_timer_${userKey}_is_running`, 'false');
        localStorage.setItem(`ems_timer_${userKey}_is_on_break`, 'false');
        localStorage.setItem(`ems_timer_${userKey}_had_clocked_out`, 'true');
        if (outTime) localStorage.setItem(`ems_timer_${userKey}_clockout_time`, outTime);
        if (inTime) localStorage.setItem(`ems_timer_${userKey}_login_time`, inTime);
        if (finalWorkSecs > 0) localStorage.setItem(`ems_timer_${userKey}_work_seconds`, String(finalWorkSecs));
      } else {
        // User has not clocked in today: Ensure state is cleanly reset to 0:00 and not clocked in
        setIsClockedIn(false);
        setIsRunning(false);
        setIsOnBreak(false);
        setHadClockedOutToday(false);
        setClockOutTime(null);
        setLoginTime(null);
        setWorkSeconds(0);
        setOvertimeSeconds(0);
        setBreakSeconds(0);
      }
    } catch (e) {
      console.warn('Error in syncLiveShiftState:', e);
    }
  }, [userKey, hydratedUserKey, currentUser, targetEmpId, targetEmpCode, isRecordForUser]);

  // Socket-aware periodic sync (0ms live sync via Socket.IO; 120s safety-net poll when connected, 20s fallback when offline)
  useEffect(() => {
    if (!userKey || hydratedUserKey !== userKey) return;
    syncLiveShiftState();
    let pollCounter = 0;
    const interval = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      pollCounter += 1;
      if (isSocketConnected() && pollCounter % 6 !== 0) return;
      syncLiveShiftState();
    }, 20000);
    const handleSync = () => syncLiveShiftState();
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') syncLiveShiftState();
    };

    const handleTelemetryUpdate = (e) => {
      if (!userKey || hydratedUserKey !== userKey || prevUserKeyRef.current !== userKey) return;
      const data = e?.detail;
      if (!data) return;
      if (data.date && data.date !== getTodayStr()) return;
      const isForMe = (data.employeeId && (String(data.employeeId) === String(targetEmpId) || String(data.employeeId) === String(userKey))) ||
        (data.employeeCode && targetEmpCode && String(data.employeeCode).toUpperCase() === String(targetEmpCode).toUpperCase());
      if (!isForMe) return;

      if (data.isClockedIn) {
        // Sync canonical shift timestamps into localStorage so ALL open browsers compute identical wall-clock seconds!
        const todayMidnight = new Date();
        todayMidnight.setHours(0, 0, 0, 0);
        const todayMidnightMs = todayMidnight.getTime();
        const mirrorKeys = getTimerMirrorKeys(currentUser);
        for (const uk of mirrorKeys) {
          if (data.clockInTimestamp && Number(data.clockInTimestamp) >= todayMidnightMs) {
            const existingTs = Number(localStorage.getItem(`ems_timer_${uk}_clock_in_timestamp`)) || 0;
            const safeTs = (existingTs >= todayMidnightMs) ? Math.min(existingTs, Number(data.clockInTimestamp)) : Number(data.clockInTimestamp);
            localStorage.setItem(`ems_timer_${uk}_clock_in_timestamp`, String(safeTs));
          }
          if (data.currentSessionStartTimestamp && Number(data.currentSessionStartTimestamp) >= todayMidnightMs) {
            localStorage.setItem(`ems_timer_${uk}_current_session_start_timestamp`, String(data.currentSessionStartTimestamp));
          }
          if (data.clockInTime) {
            const existingLogin = localStorage.getItem(`ems_timer_${uk}_login_time`);
            const existingFirst = localStorage.getItem(`ems_timer_${uk}_first_clock_in_of_day`);
            const authLogin = existingFirst || existingLogin;
            const exSec = authLogin ? parseTimeToSeconds(authLogin) : 0;
            const newSec = parseTimeToSeconds(data.clockInTime);
            if (!authLogin || (newSec > 0 && newSec <= exSec)) {
              localStorage.setItem(`ems_timer_${uk}_login_time`, data.clockInTime);
              localStorage.setItem(`ems_timer_${uk}_first_clock_in_of_day`, data.clockInTime);
            }
          }
        }

        setIsClockedIn(true);
        if (data.isOnBreak !== undefined) {
          const breakEndedAt = Number(localStorage.getItem(`ems_timer_${userKey}_break_ended_at`)) || 0;
          const telemBreakStart = Number(data.breakStartTimestamp) || 0;
          const isTelemBreakStale = Boolean(data.isOnBreak && breakEndedAt > 0 && breakEndedAt >= telemBreakStart);
          const effectiveOnBreak = isTelemBreakStale ? false : Boolean(data.isOnBreak);

          setIsRunning(!effectiveOnBreak);
          setIsOnBreak(effectiveOnBreak);
          if (effectiveOnBreak && data.breakType) {
            setBreakType(data.breakType);
          } else if (!effectiveOnBreak) {
            setBreakType(null);
          }
        }
        if (data.clockInTime) setLoginTime(data.clockInTime);
        setClockOutTime(null);
        setHadClockedOutToday(false);

        // ANTI-FLICKER: NEVER do (clientNow - serverHeartbeatAt) clock-skew math and NEVER pull workSeconds backwards while ticking!
        const remoteSecs = Number(data.workSeconds) || 0;
        if (remoteSecs > 0) {
          setWorkSeconds(prev => {
            if (prev === 0) return remoteSecs;
            if (remoteSecs > prev + 10) return remoteSecs;
            return prev;
          });
        }
        if (data.overtimeSeconds !== undefined) {
          const remoteOt = Number(data.overtimeSeconds) || 0;
          setOvertimeSeconds(prev => Math.max(prev, remoteOt));
        }
      } else if (data.isClockedOut || data.clockOutTime) {
        setIsClockedIn(false);
        setIsRunning(false);
        setIsOnBreak(false);
        setHadClockedOutToday(true);
        if (data.clockOutTime) setClockOutTime(data.clockOutTime);
        if (data.workSeconds !== undefined) setWorkSeconds(Number(data.workSeconds));
        if (data.overtimeSeconds !== undefined) setOvertimeSeconds(Number(data.overtimeSeconds));
      }
    };

    const handleClockedOut = (e) => {
      const isTarget = isEventForMe(e);
      if (!isTarget) return;

      const detail = e?.detail;
      setIsClockedIn(false);
      setIsRunning(false);
      setIsOnBreak(false);
      setHadClockedOutToday(true);
      if (detail?.logoutTime || detail?.clockOutTime) {
        setClockOutTime(detail.logoutTime || detail.clockOutTime);
      }
      if (detail?.workSeconds !== undefined) {
        setWorkSeconds(Number(detail.workSeconds));
      }

      const mirrorKeys = getTimerMirrorKeys(currentUser);
      for (const uk of mirrorKeys) {
        localStorage.setItem(`ems_timer_${uk}_is_clocked_in`, 'false');
        localStorage.setItem(`ems_timer_${uk}_is_running`, 'false');
        localStorage.setItem(`ems_timer_${uk}_is_on_break`, 'false');
        localStorage.setItem(`ems_timer_${uk}_had_clocked_out`, 'true');
        if (detail?.logoutTime || detail?.clockOutTime) {
          localStorage.setItem(`ems_timer_${uk}_clockout_time`, detail.logoutTime || detail.clockOutTime);
          localStorage.setItem(`ems_timer_${uk}_clock_out`, detail.logoutTime || detail.clockOutTime);
        }
        if (detail?.workSeconds !== undefined) {
          localStorage.setItem(`ems_timer_${uk}_work_seconds`, String(detail.workSeconds));
        }
      }
    };

    const handleStorageChange = (e) => {
      // Only resync if change came from remote/other tabs/devices to avoid clobbering fresh local break/resume actions
      if (e?.detail?.remote) {
        handleSync();
      }
    };

    window.addEventListener('focus', handleSync);
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('ems_clocked_in', handleSync);
    window.addEventListener('ems_clocked_out', handleClockedOut);
    window.addEventListener('ems_telemetry_update', handleTelemetryUpdate);
    window.addEventListener('hrms_storage_change', handleStorageChange);
    window.addEventListener('ems_socket_reconnected', handleSync);
    return () => {
      clearInterval(interval);
      window.removeEventListener('focus', handleSync);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('ems_clocked_in', handleSync);
      window.removeEventListener('ems_clocked_out', handleClockedOut);
      window.removeEventListener('ems_telemetry_update', handleTelemetryUpdate);
      window.removeEventListener('hrms_storage_change', handleStorageChange);
      window.removeEventListener('ems_socket_reconnected', handleSync);
    };
  }, [syncLiveShiftState, isEventForMe, currentUser, userKey, hydratedUserKey, targetEmpId, targetEmpCode]);

  // Listen for global reclock requests updates (e.g. from Admin in another tab or component)
  useEffect(() => {
    const handleReclockSync = () => {
      try {
        const raw = localStorage.getItem('ems_reclock_requests');
        const list = raw ? JSON.parse(raw) : [];
        setReclockRequests(list);

        // Check if current user's request status changed
        const myActiveReq = list.find(r => r.employeeId === userKey && r.date === getTodayStr());
        if (myActiveReq) {
          if (myActiveReq.status === 'approved' && reclockStatus === 'pending') {
            setReclockStatus('approved');
            localStorage.setItem(`ems_timer_${userKey}_reclock_status`, 'approved');
            // Merge unapproved session into official
            setSavedOfficialWorkSeconds(workSeconds);
            localStorage.setItem(`ems_timer_${userKey}_saved_official_seconds`, workSeconds.toString());
            addToast('🎉 Admin approved your Re-Clock In! Hours are officially counted.', 'success');
          } else if (myActiveReq.status === 'rejected' && reclockStatus === 'pending') {
            setReclockStatus('rejected');
            setIsRunning(false);
            setIsClockedIn(false);
            // Discard unapproved seconds
            setWorkSeconds(savedOfficialWorkSeconds);
            setReclockSessionSeconds(0);
            localStorage.setItem(`ems_timer_${userKey}_reclock_status`, 'rejected');
            localStorage.setItem(`ems_timer_${userKey}_work_seconds`, savedOfficialWorkSeconds.toString());
            localStorage.setItem(`ems_timer_${userKey}_is_clocked_in`, 'false');
            localStorage.setItem(`ems_timer_${userKey}_is_running`, 'false');
            localStorage.setItem(`ems_timer_${userKey}_reclock_session_seconds`, '0');
            addToast('❌ Re-Clock In request was rejected by Admin. Extra session time was discarded.', 'error');
          }
        }
      } catch (e) {
        console.error('Error syncing reclock requests:', e);
      }
    };

    window.addEventListener('ems_reclock_requests_updated', handleReclockSync);
    window.addEventListener('storage', handleReclockSync);
    return () => {
      window.removeEventListener('ems_reclock_requests_updated', handleReclockSync);
      window.removeEventListener('storage', handleReclockSync);
    };
  }, [userKey, reclockStatus, workSeconds, savedOfficialWorkSeconds, addToast]);

  // Check and perform auto-rollover if date changed while page was open
  useEffect(() => {
    if (!userKey || hydratedUserKey !== userKey || isHydratingRef.current || prevUserKeyRef.current !== userKey) return;
    const today = getTodayStr();
    if (sessionDate !== today) {
      // 1. Auto-close previous day's shift session in hrms_attendance so forgotten clock-outs are cleanly finalized!
      try {
        const rawAtt = localStorage.getItem('hrms_attendance');
        if (rawAtt) {
          const list = JSON.parse(rawAtt);
          if (Array.isArray(list)) {
            let changed = false;
            const updated = list.map(a => {
              const isMatch = a.date === sessionDate && (
                String(a.employeeId) === String(userKey) ||
                String(a.employee) === String(userKey) ||
                (targetEmpCode && String(a.employeeCode) === String(targetEmpCode)) ||
                (targetEmpId && String(a.employeeId) === String(targetEmpId))
              );
              if (isMatch && !a.clockOutTime) {
                changed = true;
                const prevSecs = Number(localStorage.getItem(`ems_timer_${userKey}_work_seconds`)) || Number(a.workSeconds) || 32400;
                const cappedSecs = Math.min(Math.max(prevSecs, 28800), 32400); // 8-9h standard
                return {
                  ...a,
                  clockOutTime: '11:59 PM',
                  isClockedIn: false,
                  status: 'present',
                  workSeconds: cappedSecs,
                  totalWorkingHours: +(cappedSecs / 3600).toFixed(2),
                  notes: (a.notes ? a.notes + ' • ' : '') + 'Auto-closed at midnight (forgotten clock-out)'
                };
              }
              return a;
            });
            if (changed) {
              localStorage.setItem('hrms_attendance', JSON.stringify(updated));
              window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: 'hrms_attendance' } }));
            }
          }
        }
      } catch (_) {}

      localStorage.setItem(`ems_timer_${userKey}_work_session_date`, today);
      setWorkSeconds(0);
      setBreakSeconds(0);
      setIsClockedIn(false);
      setIsRunning(false);
      setIsOnBreak(false);
      setLoginTime(null);
      setClockOutTime(null);
      setHadClockedOutToday(false);
      setCurrentBreakSeconds(0);
      setBreakStartTime(null);
      setReclockStatus('none');
      setReclockSessionSeconds(0);
      setSavedOfficialWorkSeconds(0);

      localStorage.setItem(`ems_timer_${userKey}_work_seconds`, '0');
      localStorage.setItem(`ems_timer_${userKey}_break_seconds`, '0');
      localStorage.setItem(`ems_timer_${userKey}_is_clocked_in`, 'false');
      localStorage.setItem(`ems_timer_${userKey}_is_running`, 'false');
      localStorage.setItem(`ems_timer_${userKey}_is_on_break`, 'false');
      localStorage.setItem(`ems_timer_${userKey}_had_clocked_out`, 'false');
      localStorage.removeItem(`ems_timer_${userKey}_login_time`);
      localStorage.removeItem(`ems_timer_${userKey}_clockout_time`);
      localStorage.removeItem(`ems_timer_${userKey}_break_start_time`);
      localStorage.setItem(`ems_timer_${userKey}_reclock_status`, 'none');
      localStorage.setItem(`ems_timer_${userKey}_reclock_session_seconds`, '0');
      localStorage.setItem(`ems_timer_${userKey}_saved_official_seconds`, '0');

      window.dispatchEvent(new CustomEvent('ems_day_rollover', {
        detail: { newDate: today, previousDate: sessionDate, userKey }
      }));
    }
  }, [sessionDate, userKey, hydratedUserKey]);

  // Save break history
  useEffect(() => {
    if (!userKey || hydratedUserKey !== userKey || isHydratingRef.current || prevUserKeyRef.current !== userKey) return;
    localStorage.setItem(`ems_timer_${userKey}_break_history`, JSON.stringify(breakHistory));
  }, [breakHistory, userKey, hydratedUserKey]);

  // ── True Wall-Clock Timestamp Engine (Immune to tab sleep, throttle & page reloads) ──
  useEffect(() => {
    // CRITICAL: NEVER gate setInterval registration on `isHydratingRef.current` (a ref change never triggers re-render!)
    if (!userKey || hydratedUserKey !== userKey || prevUserKeyRef.current !== userKey) return;
    let interval = null;

    const tick = () => {
      const liveUser = currentUserRef.current;
      if (!userKey || !liveUser || prevUserKeyRef.current !== userKey || isHydratingRef.current) return;
      const today = getTodayStr();
      const inVal = localStorage.getItem(`ems_timer_${userKey}_is_clocked_in`) === 'true';
      const onBreakVal = localStorage.getItem(`ems_timer_${userKey}_is_on_break`) === 'true';
      const hadOutVal = localStorage.getItem(`ems_timer_${userKey}_had_clocked_out`) === 'true';
      let clockInTs = Number(localStorage.getItem(`ems_timer_${userKey}_clock_in_timestamp`));
      let breakStartTs = Number(localStorage.getItem(`ems_timer_${userKey}_break_start_timestamp`));

      const todayMidnight = new Date();
      todayMidnight.setHours(0, 0, 0, 0);
      const todayMidnightMs = todayMidnight.getTime();
      const maxPossibleGrossSecs = Math.max(0, Math.floor((Date.now() - todayMidnightMs) / 1000));

      // 🌙 Strict Midnight Auto-Close (User Requirement): Auto-clock out at 11:59 PM if employee hasn't clocked out
      const nowClock = new Date();
      if (inVal && nowClock.getHours() === 23 && nowClock.getMinutes() >= 59) {
        performShiftClockOut(currentUser, { reason: 'Midnight 11:59 PM Auto-Close', nowTs: nowClock.getTime(), nowStr: '11:59 PM' });
        setIsClockedIn(false);
        setIsRunning(false);
        setIsOnBreak(false);
        setClockOutTime('11:59 PM');
        setHadClockedOutToday(true);
        window.dispatchEvent(new CustomEvent('ems_task_timer_stopped', { detail: { reason: 'midnight_autoclose' } }));
        window.dispatchEvent(new CustomEvent('ems_clocked_out', { detail: { reason: 'midnight_autoclose' } }));
        return;
      }

      // Guard: Check if active timer belongs to a prior calendar day (midnight rollover / forgotten clock-out)
      const storedSessionDate = localStorage.getItem(`ems_timer_${userKey}_work_session_date`);
      const isPastDaySession = Boolean(
        (storedSessionDate && storedSessionDate !== today) ||
        (clockInTs && clockInTs < todayMidnightMs)
      );

      if (isPastDaySession) {
        // Auto-close yesterday's attendance record in background before resetting today's session
        try {
          const inDate = (clockInTs && clockInTs < todayMidnightMs)
            ? getLocalDateString(new Date(clockInTs))
            : (storedSessionDate || '');
          const rawAtt = localStorage.getItem('hrms_attendance');
          if (rawAtt && inDate) {
            const list = JSON.parse(rawAtt);
            if (Array.isArray(list)) {
              let changed = false;
              const updated = list.map(a => {
                const isMatch = a.date === inDate && (
                  String(a.employeeId) === String(userKey) ||
                  String(a.employee) === String(userKey) ||
                  (targetEmpCode && String(a.employeeCode) === String(targetEmpCode)) ||
                  (targetEmpId && String(a.employeeId) === String(targetEmpId))
                );
                if (isMatch && !a.clockOutTime) {
                  changed = true;
                  const prevSecs = Number(localStorage.getItem(`ems_timer_${userKey}_work_seconds`)) || Number(a.workSeconds) || 32400;
                  const cappedSecs = Math.min(Math.max(prevSecs, 28800), 32400);
                  return {
                    ...a,
                    clockOutTime: '11:59 PM',
                    clockOut: '11:59 PM',
                    isClockedIn: false,
                    isOnBreak: false,
                    status: 'present',
                    workSeconds: cappedSecs,
                    totalWorkingHours: +(cappedSecs / 3600).toFixed(2),
                    notes: (a.notes ? a.notes + ' • ' : '') + 'Auto-closed at midnight (11:59 PM)'
                  };
                }
                return a;
              });
              if (changed) {
                localStorage.setItem('hrms_attendance', JSON.stringify(updated));
                window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: 'hrms_attendance' } }));
                window.dispatchEvent(new CustomEvent('ems_attendance_updated', { detail: { date: inDate } }));
              }
            }
          }
        } catch (_) {}

        clockInTs = null;
        const mirrorKeys = getTimerMirrorKeys(currentUser);
        for (const uk of mirrorKeys) {
          localStorage.removeItem(`ems_timer_${uk}_clock_in_timestamp`);
          localStorage.removeItem(`ems_timer_${uk}_clock_out_timestamp`);
          localStorage.removeItem(`ems_timer_${uk}_login_time`);
          localStorage.removeItem(`ems_timer_${uk}_clock_out`);
          localStorage.removeItem(`ems_timer_${uk}_clockout_time`);
          localStorage.removeItem(`ems_timer_${uk}_current_session_start_timestamp`);
          localStorage.removeItem(`ems_timer_${uk}_break_start_time`);
          localStorage.removeItem(`ems_timer_${uk}_break_start_timestamp`);
          localStorage.removeItem(`ems_timer_${uk}_punch_sessions`);
          localStorage.removeItem(`ems_timer_${uk}_break_history`);
          localStorage.removeItem(`ems_timer_${uk}_session_break_baseline`);
          localStorage.setItem(`ems_timer_${uk}_is_clocked_in`, 'false');
          localStorage.setItem(`ems_timer_${uk}_is_running`, 'false');
          localStorage.setItem(`ems_timer_${uk}_is_on_break`, 'false');
          localStorage.setItem(`ems_timer_${uk}_had_clocked_out`, 'false');
          localStorage.setItem(`ems_timer_${uk}_work_seconds`, '0');
          localStorage.setItem(`ems_timer_${uk}_break_seconds`, '0');
          localStorage.setItem(`ems_timer_${uk}_current_break_seconds`, '0');
          localStorage.setItem(`ems_timer_${uk}_work_session_date`, today);

          // 🛡️ Freeze runaway task timer from yesterday so it cannot run runaway hours overnight
          try {
            const rawActiveTask = localStorage.getItem(`ems_active_task_timer_${uk}`);
            if (rawActiveTask) {
              const parsedTask = JSON.parse(rawActiveTask);
              if (parsedTask && parsedTask.timerRunning) {
                localStorage.setItem(`ems_active_task_timer_${uk}`, JSON.stringify({
                  ...parsedTask,
                  timerRunning: false,
                  startedAt: null
                }));
              }
            }
          } catch (_) {}
        }

        // Freeze any runaway tasks in KEYS.TASKS with startedAt from a past day
        try {
          const allTasks = getCollection(KEYS.TASKS) || [];
          let tasksChanged = false;
          const sanitizedTasks = allTasks.map(t => {
            if (t.timerRunning && t.startedAt && Number(t.startedAt) < todayMidnightMs) {
              tasksChanged = true;
              return { ...t, timerRunning: false, startedAt: null };
            }
            return t;
          });
          if (tasksChanged) {
            saveCollection(KEYS.TASKS, sanitizedTasks);
          }
        } catch (_) {}
        setIsClockedIn(false);
        setIsRunning(false);
        setIsOnBreak(false);
        setHadClockedOutToday(false);
        setWorkSeconds(0);
        setBreakSeconds(0);
        setCurrentBreakSeconds(0);
        setBreakHistory([]);
        setLoginTime(null);
        setClockOutTime(null);
        return;
      }

      // Calculate past completed breaks for today from break_history
      let pastBreakSecs = 0;
      try {
        const rawBh = localStorage.getItem(`ems_timer_${userKey}_break_history`);
        if (rawBh) {
          const parsed = JSON.parse(rawBh);
          if (Array.isArray(parsed)) {
            pastBreakSecs = parsed.filter(b => b.date === today).reduce((acc, b) => acc + (Number(b.durationSeconds) || 0), 0);
          }
        }
      } catch {}

      let activeBreakSecs = 0;
      // Break is strictly counted ONLY if user is clocked in AND has explicitly started a break
      if (inVal && onBreakVal) {
        if (!breakStartTs) {
          breakStartTs = Date.now();
          localStorage.setItem(`ems_timer_${userKey}_break_start_timestamp`, breakStartTs.toString());
        }
        activeBreakSecs = Math.max(0, Math.floor((Date.now() - breakStartTs) / 1000));
        setCurrentBreakSeconds(activeBreakSecs);
        localStorage.setItem(`ems_timer_${userKey}_current_break_seconds`, activeBreakSecs.toString());

        const threshold = (() => {
          if (customBreakLimitMinutes > 0) return customBreakLimitMinutes * 60;
          const cfg = getCompanySettings();
          const bt = String(breakType || '').toLowerCase();
          if (bt.includes('lunch') && Number(cfg?.lunchDurationMinutes) > 0) {
            return Number(cfg.lunchDurationMinutes) * 60;
          }
          if ((bt.includes('tea') || bt.includes('coffee')) && Number(cfg?.teaBreakMinutes) > 0) {
            return Number(cfg.teaBreakMinutes) * 60;
          }
          return BREAK_THRESHOLDS[breakType] || (20 * 60);
        })();
        if (activeBreakSecs >= threshold && !breakReminderSent) {
          setBreakReminderSent(true);
          addToast({
            title: `☕ Break Reminder (${breakType})`,
            message: `You've been on ${breakType} for ${Math.floor(threshold / 60)} minutes. Remember to resume when ready!`,
            type: 'warning'
          });
        }
      } else {
        // User is working or not on break - clean up any stale break timestamps
        activeBreakSecs = 0;
        setCurrentBreakSeconds(0);
        if (!onBreakVal) {
          localStorage.removeItem(`ems_timer_${userKey}_break_start_timestamp`);
          localStorage.removeItem(`ems_timer_${userKey}_break_start_time`);
          localStorage.setItem(`ems_timer_${userKey}_current_break_seconds`, '0');
        }
      }

      const totalBreaks = pastBreakSecs + activeBreakSecs;
      setBreakSeconds(totalBreaks);

      if (inVal) {
        // ── Option 1: Cumulative Multi-Session Shift Calculation ──
        // 1. Sum of all previous completed punch sessions strictly for today (strictly normalized)
        let storedSessions = [];
        try {
          const rawSess = localStorage.getItem(`ems_timer_${userKey}_punch_sessions`);
          if (rawSess) storedSessions = JSON.parse(rawSess) || [];
        } catch {}
        storedSessions = normalizePunchSessions((storedSessions || []).filter(s => Number(s.inTimestamp || 0) >= todayMidnightMs));
        const pastSessionsSecs = storedSessions.reduce((acc, s) => acc + (Number(s.durationSeconds) || 0), 0);

        const lastSessionOut = storedSessions.length > 0
          ? Math.max(...storedSessions.map(s => Number(s.outTimestamp || s.inTimestamp || 0)))
          : 0;

        // 2. Active session start timestamp (starts freshly from now on each clock in)
        let sessStartTs = Number(localStorage.getItem(`ems_timer_${userKey}_current_session_start_timestamp`));
        if (!sessStartTs || sessStartTs < todayMidnightMs) {
          let attInTs = 0;
          try {
            const rawAtt = localStorage.getItem('hrms_attendance');
            if (rawAtt) {
              const list = JSON.parse(rawAtt);
              const rec = list.find(a => isRecordForUser(a, today));
              attInTs = Number(rec?.currentSessionStartTimestamp || 0);
            }
          } catch (_) {}

          if (attInTs && attInTs >= todayMidnightMs) {
            sessStartTs = attInTs;
          } else if (clockInTs && clockInTs >= todayMidnightMs && storedSessions.length === 0) {
            sessStartTs = clockInTs;
          } else {
            sessStartTs = Date.now();
          }
          localStorage.setItem(`ems_timer_${userKey}_current_session_start_timestamp`, sessStartTs.toString());
        }

        // If sessStartTs is earlier than lastSessionOut, it's a stale timestamp from the prior session
        if (lastSessionOut > 0 && sessStartTs < lastSessionOut) {
          sessStartTs = Date.now();
          localStorage.setItem(`ems_timer_${userKey}_current_session_start_timestamp`, sessStartTs.toString());
        }

        const curSessionGrossSecs = Math.max(0, Math.floor((Date.now() - sessStartTs) / 1000));
        const sessionBreakBaseline = Number(localStorage.getItem(`ems_timer_${userKey}_session_break_baseline`)) || 0;
        // Total break duration strictly incurred during this active session
        const curSessionBreaks = Math.max(0, totalBreaks - sessionBreakBaseline);

        // ⏱️ Physical Upper Bound: Shift work seconds can NEVER exceed physical wall-clock time since FIRST clock-in minus breaks!
        const candFirstIn = [];
        if (storedSessions.length > 0 && Number(storedSessions[0]?.inTimestamp) >= todayMidnightMs) {
          candFirstIn.push(Number(storedSessions[0].inTimestamp));
        }
        const storedFirstStr = localStorage.getItem(`ems_timer_${userKey}_first_clock_in_of_day`);
        if (storedFirstStr && storedFirstStr !== '--' && storedFirstStr !== '—' && storedFirstStr !== 'Active') {
          const s = parseTimeToSeconds(storedFirstStr);
          if (s > 0) candFirstIn.push(todayMidnightMs + s * 1000);
        }
        const loginStr = localStorage.getItem(`ems_timer_${userKey}_login_time`);
        if (loginStr && loginStr !== '--' && loginStr !== '—' && loginStr !== 'Active') {
          const s = parseTimeToSeconds(loginStr);
          if (s > 0) candFirstIn.push(todayMidnightMs + s * 1000);
        }
        if (clockInTs && clockInTs >= todayMidnightMs) {
          candFirstIn.push(clockInTs);
        }
        try {
          const rawAtt = localStorage.getItem('hrms_attendance');
          if (rawAtt) {
            const list = JSON.parse(rawAtt);
            const rec = list.find(a => isRecordForUser(a, today));
            const attTs = Number(rec?.clockInTimestamp || 0);
            if (attTs >= todayMidnightMs) candFirstIn.push(attTs);
            const aStr = rec?.clockInTime || rec?.clockIn;
            if (aStr && aStr !== '--' && aStr !== '—' && aStr !== 'Active') {
              const s = parseTimeToSeconds(aStr);
              if (s > 0) candFirstIn.push(todayMidnightMs + s * 1000);
            }
          }
        } catch (_) {}

        let firstClockInTs = candFirstIn.length > 0 ? Math.min(...candFirstIn) : sessStartTs;

        const maxPossibleElapsedSinceClockIn = Math.max(0, Math.floor((Date.now() - firstClockInTs) / 1000));
        const maxPossibleNetWorkSecs = Math.max(0, maxPossibleElapsedSinceClockIn - totalBreaks);

        // Total working time = strictly physical shift sessions minus breaks (never inflated/flickered by teammate task times)
        const baseSessionNet = pastSessionsSecs + Math.max(0, curSessionGrossSecs - curSessionBreaks);
        const netWorkSecs = Math.min(maxPossibleNetWorkSecs, baseSessionNet);
        setWorkSeconds(prev => (prev === netWorkSecs ? prev : netWorkSecs));

        // Automatic real-time overtime (work before 10:00 AM or after 07:00 PM; 9h window includes breaks; NO permission required)
        const cfg = getCompanySettings();
        const liveOvertimeSecs = calculateAutoOvertimeSeconds({
          punchSessions: storedSessions,
          currentSessionStartMs: sessStartTs,
          isClockedIn: true,
          isOnBreak: onBreakVal,
          breakHistory,
          breakStartMs: breakStartTs,
          clockInTimestamp: firstClockInTs,
          clockInTime: loginTime,
          nowMs: Date.now(),
          shiftStartTime: cfg?.shiftStartTime || '10:00 AM',
          shiftEndTime: cfg?.shiftEndTime || '07:00 PM',
          minOvertimeMinutes: Number(cfg?.minOvertimeMinutes ?? 0)
        });
        setOvertimeSeconds(prev => (prev === liveOvertimeSecs ? prev : liveOvertimeSecs));

        try {
          window.dispatchEvent(new CustomEvent('ems_shift_tick', { detail: { workSeconds: netWorkSecs, overtimeSeconds: liveOvertimeSecs } }));
        } catch (_) {}

        const nowTs = Date.now();
        const storedWorkVal = Number(localStorage.getItem(`ems_timer_${userKey}_work_seconds`) || 0);
        if (nowTs - lastStorageWriteTs > 2000 || Math.abs(netWorkSecs - storedWorkVal) > 2) {
          lastStorageWriteTs = nowTs;
          const mirrorKeys = [userKey, targetEmpId, targetEmpCode].filter(Boolean);
          for (const uk of mirrorKeys) {
            localStorage.setItem(`ems_timer_${uk}_break_seconds`, totalBreaks.toString());
            localStorage.setItem(`ems_timer_${uk}_work_seconds`, netWorkSecs.toString());
            localStorage.setItem(`ems_timer_${uk}_overtime_seconds`, liveOvertimeSecs.toString());
          }
        }

        // 📡 Transmit periodic live heartbeat pulse (every 3.5s) so other browsers/devices (Admin Live Operations) see continuous live ticking!
        if (nowTs - lastHeartbeatPulseTs > 3500) {
          lastHeartbeatPulseTs = nowTs;
          const strictLoginStr = localStorage.getItem(`ems_timer_${userKey}_login_time`);
          // Only transmit heartbeat if THIS exact user has a verified today clock-in timestamp & login time!
          if (!strictLoginStr || !firstClockInTs || firstClockInTs < todayMidnightMs) {
            return;
          }
          let activeTaskPayload = null;
          try {
            const rawTaskTimer = localStorage.getItem(`ems_active_task_timer_${userKey}`);
            if (rawTaskTimer) {
              const parsed = JSON.parse(rawTaskTimer);
              if (parsed && parsed.timerRunning && parsed.taskId) {
                activeTaskPayload = {
                  taskId: parsed.taskId,
                  taskCode: parsed.taskCode || 'TSK',
                  title: parsed.title || 'Live Task',
                  timerRunning: true,
                  startedAt: parsed.startedAt,
                  accumulatedTodaySeconds: parsed.accumulatedTodaySeconds ?? parsed.todayWorkSeconds ?? 0,
                  todayWorkSeconds: parsed.accumulatedTodaySeconds ?? parsed.todayWorkSeconds ?? 0,
                  accumulatedSeconds: parsed.accumulatedSeconds ?? 0
                };
              }
            }
          } catch (_) {}

          hrService.sendHeartbeat({
            employeeId: targetEmpId || userKey,
            employeeCode: targetEmpCode || userKey,
            employeeName: currentUser?.name,
            date: today,
            isClockedIn: true,
            clockInTime: strictLoginStr,
            clockInTimestamp: firstClockInTs,
            currentSessionStartTimestamp: sessStartTs,
            workSeconds: netWorkSecs,
            breakSeconds: totalBreaks,
            overtimeSeconds: liveOvertimeSecs,
            isOnBreak: onBreakVal,
            breakType: breakType,
            breakStartTimestamp: onBreakVal ? breakStartTs : null,
            activeTask: activeTaskPayload
          }).catch(() => {});
        }

        if (reclockStatus === 'pending') {
          const rBase = Number(localStorage.getItem(`ems_timer_${userKey}_saved_official_seconds`) || 0);
          const rSecs = Math.max(0, netWorkSecs - rBase);
          setReclockSessionSeconds(rSecs);
          localStorage.setItem(`ems_timer_${userKey}_reclock_session_seconds`, rSecs.toString());
        }
      } else if (!hadOutVal) {
        // Not clocked in and haven't clocked out today
        setWorkSeconds(0);
        writeTimerStorage(currentUser, 'work_seconds', '0');
      }
    };

    let lastStorageWriteTs = 0;
    let lastHeartbeatPulseTs = 0;

    tick();
    interval = setInterval(tick, 1000);

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        tick();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('focus', handleVisibilityChange);

    return () => {
      if (interval) clearInterval(interval);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('focus', handleVisibilityChange);
    };
  }, [isClockedIn, isOnBreak, breakType, breakReminderSent, reclockStatus, userKey, hydratedUserKey, targetEmpId, targetEmpCode, addToast]);



  useEffect(() => {
    if (!userKey || hydratedUserKey !== userKey || isHydratingRef.current || prevUserKeyRef.current !== userKey) return;
    writeTimerStorage(currentUser, 'is_running', isRunning);
  }, [isRunning, userKey, hydratedUserKey, currentUser]);

  useEffect(() => {
    if (!userKey || hydratedUserKey !== userKey || isHydratingRef.current || prevUserKeyRef.current !== userKey) return;
    writeTimerStorage(currentUser, 'is_on_break', isOnBreak);
    writeTimerStorage(currentUser, 'break_type', breakType || '');
  }, [isOnBreak, breakType, userKey, hydratedUserKey, currentUser]);

  useEffect(() => {
    if (!userKey || hydratedUserKey !== userKey || isHydratingRef.current || prevUserKeyRef.current !== userKey) return;
    writeTimerStorage(currentUser, 'is_clocked_in', isClockedIn);
  }, [isClockedIn, userKey, hydratedUserKey, currentUser]);

  useEffect(() => {
    if (!userKey || hydratedUserKey !== userKey || isHydratingRef.current || prevUserKeyRef.current !== userKey) return;
    writeTimerStorage(currentUser, 'had_clocked_out', hadClockedOutToday);
  }, [hadClockedOutToday, userKey, hydratedUserKey, currentUser]);

  // ── Actions ──
  const togglePauseResume = () => {
    if (!isClockedIn || hadClockedOutToday) {
      addToast('Cannot run timer when clocked out. Please clock in first.', 'warning');
      return;
    }
    if (isOnBreak) {
      resumeFromBreak();
      return;
    }
    // Taking a break is the official shift work pause mechanism
    startTeaBreak();
  };

  /**
   * Start a new break session with custom duration support
   */
  const startBreak = (type = 'Tea Break', notes = '', customMinutes = null) => {
    const startTimeStr = getIstTimeString();
    const minutesChosen = customMinutes && customMinutes > 0
      ? Number(customMinutes)
      : (BREAK_THRESHOLDS[type] ? Math.round(BREAK_THRESHOLDS[type] / 60) : 15);

    setBreakType(type);
    setCustomBreakLimitMinutes(minutesChosen);
    setIsOnBreak(true);
    setIsRunning(false);
    setCurrentBreakSeconds(0);
    setBreakStartTime(startTimeStr);
    setBreakReminderSent(false);

    const mirrorKeys = getTimerMirrorKeys(currentUser);
    const nowMs = Date.now();
    for (const uk of mirrorKeys) {
      localStorage.setItem(`ems_timer_${uk}_break_type`, type);
      localStorage.setItem(`ems_timer_${uk}_custom_break_limit`, minutesChosen.toString());
      localStorage.setItem(`ems_timer_${uk}_break_start_time`, startTimeStr);
      localStorage.setItem(`ems_timer_${uk}_break_start_timestamp`, nowMs.toString());
      localStorage.setItem(`ems_timer_${uk}_current_break_seconds`, '0');
      localStorage.setItem(`ems_timer_${uk}_is_on_break`, 'true');
      localStorage.setItem(`ems_timer_${uk}_is_running`, 'false');
      localStorage.setItem(`ems_timer_${uk}_is_clocked_in`, 'true');
      localStorage.setItem(`ems_timer_${uk}_work_seconds`, (workSeconds || 0).toString());
      localStorage.removeItem(`ems_timer_${uk}_break_ended_at`);
    }

    // Immediately update local hrms_attendance mirror so all UI components see isOnBreak: true synchronously
    try {
      const today = getTodayStr();
      const rawAtt = localStorage.getItem('hrms_attendance');
      if (rawAtt) {
        const list = JSON.parse(rawAtt);
        if (Array.isArray(list)) {
          const updated = list.map(a => {
            if (isRecordForUser(a, today)) {
              return { ...a, isOnBreak: true, breakType: type, status: 'present' };
            }
            return a;
          });
          localStorage.setItem('hrms_attendance', JSON.stringify(updated));
          window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: 'hrms_attendance' } }));
        }
      }
    } catch {}

    const telemPayload = {
      employeeId: targetEmpId || userKey,
      employeeCode: targetEmpCode || userKey,
      employeeName: currentUser?.name,
      date: getTodayStr(),
      isClockedIn: true,
      isOnBreak: true,
      breakType: type,
      breakStartTimestamp: nowMs,
      workSeconds: workSeconds || 0,
      breakSeconds: breakSeconds || 0,
      timestamp: nowMs
    };
    window.dispatchEvent(new CustomEvent('ems_telemetry_update', { detail: telemPayload }));
    broadcastSyncEvent(SYNC_EVENTS.BREAK_STARTED, telemPayload);

    // Also notify remote tabs/devices to pause running task timer for this employee
    try {
      const activeSnapshotRaw = localStorage.getItem(`ems_active_task_timer_${userKey}`);
      if (activeSnapshotRaw) {
        const activeSnap = JSON.parse(activeSnapshotRaw);
        if (activeSnap && activeSnap.timerRunning) {
          broadcastSyncEvent(SYNC_EVENTS.TASK_TIMER_PAUSED, {
            taskId: activeSnap.taskId || activeSnap._id,
            taskCode: activeSnap.taskCode || '',
            taskTitle: activeSnap.title || '',
            empKey: userKey,
            employeeId: targetEmpId,
            employeeCode: targetEmpCode,
            accumulatedSeconds: Number(activeSnap.accumulatedSeconds || activeSnap.timerSeconds || 0),
            todayWorkSeconds: Number(activeSnap.todayWorkSeconds || activeSnap.accumulatedTodaySeconds || 0),
            accumulatedTodaySeconds: Number(activeSnap.accumulatedTodaySeconds || activeSnap.todayWorkSeconds || 0),
            dailySessions: activeSnap.dailySessions || {},
            reason: `${type} Started`
          });
        }
      }
    } catch (_) {}

    // Notify other components (WorkContext task timers pause) with user identity
    window.dispatchEvent(new CustomEvent('ems_break_started', {
      detail: {
        userKey,
        employeeId: targetEmpId,
        employeeCode: targetEmpCode,
        breakType: type,
        targetMinutes: minutesChosen,
        breakStartTimestamp: nowMs,
        notes
      }
    }));

    // Record audit trail event for break trigger
    const isTea = type.toLowerCase().includes('tea');
    const isLunch = type.toLowerCase().includes('lunch');
    const logType = isTea ? 'tea_break_start' : (isLunch ? 'lunch_break_start' : 'break_start');
    const logAction = isTea ? 'Tea Break Started' : (isLunch ? 'Lunch Break Started' : `${type} Started`);

    recordAuditLog({
      type: logType,
      action: logAction,
      details: `${type} (${minutesChosen} min target) started at ${startTimeStr}. Work and task timers paused.`
    });

    try {
      hrService.markAttendance({
        employee: targetEmpId,
        employeeId: targetEmpId,
        employeeCode: targetEmpCode,
        date: getTodayStr(),
        status: 'present',
        isOnBreak: true,
        breakType: type,
        breakStartTimestamp: nowMs,
        workSeconds,
        breakSeconds
      }).catch(() => {});
    } catch {}

    try {
      hrService.sendHeartbeat({
        employeeId: targetEmpId || userKey,
        employeeCode: targetEmpCode || userKey,
        isOnBreak: true,
        breakType: type,
        breakStartTimestamp: Date.now(),
        workSeconds
      }).catch(() => {});
    } catch (_) {}

    addToast({
      title: `On ${type} ☕ (${minutesChosen} min target)`,
      message: `Break started at ${startTimeStr}. Task & work timers paused. Break timer active.`,
      type: 'info'
    });
  };

  /**
   * Resume working from break and record into Break History
   */
  const resumeFromBreak = () => {
    const endTimeStr = getIstTimeString();
    const sTime = breakStartTime || loginTime;
    const breakStartMs = Number(localStorage.getItem(`ems_timer_${userKey}_break_start_timestamp`));
    const duration = breakStartMs ? Math.max(1, Math.floor((Date.now() - breakStartMs) / 1000)) : (currentBreakSeconds > 0 ? currentBreakSeconds : 60);

    const newRecord = {
      id: `brk_${Date.now()}`,
      type: breakType,
      targetMinutes: customBreakLimitMinutes,
      startTime: sTime,
      endTime: endTimeStr,
      durationSeconds: duration,
      durationText: formatMinutesSeconds(duration),
      date: getTodayStr(),
      notes: `Resumed work at ${endTimeStr}`
    };

    const today = getTodayStr();
    const updatedHistory = [newRecord, ...breakHistory.filter(b => b.date === today)];
    setBreakHistory(updatedHistory);

    setIsOnBreak(false);
    setIsRunning(true);
    setCurrentBreakSeconds(0);
    setBreakStartTime(null);
    setBreakReminderSent(false);

    const mirrorKeys = getTimerMirrorKeys(currentUser);
    const nowMs = Date.now();
    // Mathematically exact sum of all completed breaks strictly for today (prevents double-counting duration)
    const totalBreaksAfterResume = updatedHistory.reduce((acc, b) => acc + (Number(b.durationSeconds) || 0), 0);

    for (const uk of mirrorKeys) {
      localStorage.setItem(`ems_timer_${uk}_is_on_break`, 'false');
      localStorage.setItem(`ems_timer_${uk}_is_running`, 'true');
      localStorage.setItem(`ems_timer_${uk}_current_break_seconds`, '0');
      localStorage.setItem(`ems_timer_${uk}_break_ended_at`, String(nowMs));
      localStorage.removeItem(`ems_timer_${uk}_break_start_time`);
      localStorage.removeItem(`ems_timer_${uk}_break_start_timestamp`);
      localStorage.setItem(`ems_timer_${uk}_break_seconds`, totalBreaksAfterResume.toString());
      localStorage.setItem(`ems_timer_${uk}_break_history`, JSON.stringify(updatedHistory));
    }
    setBreakSeconds(totalBreaksAfterResume);

    // Immediately update local hrms_attendance mirror so all UI components see isOnBreak: false synchronously
    try {
      const today = getTodayStr();
      const rawAtt = localStorage.getItem('hrms_attendance');
      if (rawAtt) {
        const list = JSON.parse(rawAtt);
        if (Array.isArray(list)) {
          const updated = list.map(a => {
            if (isRecordForUser(a, today)) {
              return { ...a, isOnBreak: false, breakType: null, status: 'present', breakSeconds: totalBreaksAfterResume };
            }
            return a;
          });
          localStorage.setItem('hrms_attendance', JSON.stringify(updated));
          window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: 'hrms_attendance' } }));
        }
      }
    } catch {}

    const telemPayload = {
      employeeId: targetEmpId || userKey,
      employeeCode: targetEmpCode || userKey,
      employeeName: currentUser?.name,
      date: today,
      isClockedIn: true,
      isOnBreak: false,
      breakType: null,
      breakStartTimestamp: null,
      workSeconds: workSeconds || 0,
      breakSeconds: totalBreaksAfterResume,
      timestamp: nowMs
    };
    window.dispatchEvent(new CustomEvent('ems_telemetry_update', { detail: telemPayload }));
    broadcastSyncEvent(SYNC_EVENTS.BREAK_ENDED, telemPayload);

    // Notify other components (WorkContext task timers can resume) with user identity
    window.dispatchEvent(new CustomEvent('ems_break_ended', {
      detail: {
        userKey,
        employeeId: targetEmpId,
        employeeCode: targetEmpCode
      }
    }));

    // Record audit trail event for break completion
    const isTea = breakType.toLowerCase().includes('tea');
    const isLunch = breakType.toLowerCase().includes('lunch');
    const logType = isTea ? 'tea_break_end' : (isLunch ? 'lunch_break_end' : 'break_end');
    const logAction = isTea ? 'Resumed from Tea Break' : (isLunch ? 'Resumed from Lunch Break' : `Resumed from ${breakType}`);

    recordAuditLog({
      type: logType,
      action: logAction,
      durationSeconds: duration,
      durationText: formatMinutesSeconds(duration),
      details: `Ended ${breakType} after ${formatMinutesSeconds(duration)}. Work session resumed at ${endTimeStr}.`
    });

    try {
      hrService.markAttendance({
        employee: targetEmpId,
        employeeId: targetEmpId,
        employeeCode: targetEmpCode,
        date: getTodayStr(),
        status: 'present',
        isOnBreak: false,
        breakType: null,
        workSeconds,
        breakSeconds: totalBreaksAfterResume,
        breakHistory: [newRecord, ...breakHistory]
      }).catch(() => {});
    } catch {}

    try {
      hrService.sendHeartbeat({
        employeeId: targetEmpId || userKey,
        employeeCode: targetEmpCode || userKey,
        employeeName: currentUser?.name,
        date: getTodayStr(),
        isClockedIn: true,
        isOnBreak: false,
        breakType: null,
        breakStartTimestamp: null,
        workSeconds: workSeconds || 0,
        breakSeconds: totalBreaksAfterResume
      }).catch(() => {});
    } catch (_) {}

    addToast({
      title: 'Welcome Back! 🚀',
      message: `Break ended (${newRecord.durationText}). Recorded to Break History. Working timer resumed.`,
      type: 'success'
    });
  };

  /**
   * Extend active break by custom minutes
   */
  const extendBreak = (addMinutes = 5) => {
    setCustomBreakLimitMinutes(prev => {
      const next = prev + addMinutes;
      localStorage.setItem(`ems_timer_${userKey}_custom_break_limit`, next.toString());
      setBreakReminderSent(false);
      addToast(`Break extended by +${addMinutes} mins (New target: ${next} mins)`, 'info');
      return next;
    });
  };

  const deleteBreakHistoryItem = (id) => {
    setBreakHistory(prev => {
      const filtered = prev.filter(b => b.id !== id);
      const mirrorKeys = getTimerMirrorKeys(currentUser);
      for (const uk of mirrorKeys) {
        localStorage.setItem(`ems_timer_${uk}_break_history`, JSON.stringify(filtered));
      }
      return filtered;
    });
    addToast('Break log item removed', 'info');
  };

  const clearTodayBreaks = () => {
    setBreakHistory([]);
    setBreakSeconds(0);
    const mirrorKeys = getTimerMirrorKeys(currentUser);
    for (const uk of mirrorKeys) {
      localStorage.setItem(`ems_timer_${uk}_break_seconds`, '0');
      localStorage.setItem(`ems_timer_${uk}_break_history`, JSON.stringify([]));
    }
    addToast('Break history cleared for today', 'info');
  };

  const startTeaBreak = () => {
    const cfg = getCompanySettings();
    const teaMins = Number(cfg?.teaBreakMinutes) > 0 ? Number(cfg.teaBreakMinutes) : 15;
    startBreak('Tea Break', '', teaMins);
  };

  const startLunchBreak = () => {
    const cfg = getCompanySettings();
    const lunchMins = Number(cfg?.lunchDurationMinutes) > 0 ? Number(cfg.lunchDurationMinutes) : 45;
    startBreak('Lunch Break', '', lunchMins);
  };

  /**
   * Reset shift timer to 00:00:00
   */
  const resetShiftTimer = () => {
    setWorkSeconds(0);
    setBreakSeconds(0);
    setCurrentBreakSeconds(0);
    setIsRunning(false);
    setIsClockedIn(false);
    setIsOnBreak(false);
    setLoginTime(null);
    setClockOutTime(null);
    setBreakStartTime(null);
    setHadClockedOutToday(false);
    setPunchSessions([]);
    setReclockStatus('none');
    setReclockSessionSeconds(0);
    setSavedOfficialWorkSeconds(0);

    localStorage.setItem(`ems_timer_${userKey}_work_seconds`, '0');
    localStorage.setItem(`ems_timer_${userKey}_break_seconds`, '0');
    localStorage.setItem(`ems_timer_${userKey}_is_clocked_in`, 'false');
    localStorage.setItem(`ems_timer_${userKey}_is_running`, 'false');
    localStorage.setItem(`ems_timer_${userKey}_is_on_break`, 'false');
    localStorage.setItem(`ems_timer_${userKey}_had_clocked_out`, 'false');
    localStorage.setItem(`ems_timer_${userKey}_punch_sessions`, JSON.stringify([]));
    localStorage.removeItem(`ems_timer_${userKey}_login_time`);
    localStorage.removeItem(`ems_timer_${userKey}_clockout_time`);
    localStorage.removeItem(`ems_timer_${userKey}_clock_in_timestamp`);
    localStorage.removeItem(`ems_timer_${userKey}_clock_out_timestamp`);
    localStorage.removeItem(`ems_timer_${userKey}_break_start_time`);
    localStorage.removeItem(`ems_timer_${userKey}_break_start_timestamp`);
    localStorage.removeItem(`ems_timer_${userKey}_current_session_start_timestamp`);
    localStorage.removeItem(`ems_timer_${userKey}_current_session_in`);
    localStorage.setItem(`ems_timer_${userKey}_reclock_status`, 'none');
    localStorage.setItem(`ems_timer_${userKey}_reclock_session_seconds`, '0');
    localStorage.setItem(`ems_timer_${userKey}_saved_official_seconds`, '0');

    addToast('Work shift timer reset to 00:00:00', 'info');
  };

  /**
   * Clock In Handler (Starts shift or resumes existing shift with continuous hour tracking)
   */
  const [punchVerifyMode, setPunchVerifyMode] = useState(null);

  const handleClockIn = () => {
    const lastOutTs = Number(localStorage.getItem(`ems_timer_${userKey}_clock_out_timestamp`) || 0);
    if (lastOutTs > 0 && Date.now() - lastOutTs < 60000) {
      addToast('Please wait 1 minute after Clock Out before clocking in again.', 'warning');
      return;
    }
    setPunchVerifyMode('clock_in');
  };

  const executeClockIn = (verification = null) => {
    const today = getTodayStr();
    const nowStr = getIstTimeString();
    const todayMidnight = new Date();
    todayMidnight.setHours(0, 0, 0, 0);
    const nowMs = Date.now();

    // 🌟 Check if user already had an active or recorded clock-in today in attendance mirror (e.g. from Online Atlas)
    let existingRec = null;
    try {
      const attRaw = localStorage.getItem('hrms_attendance');
      if (attRaw) {
        const list = JSON.parse(attRaw);
        existingRec = list.find(a => isRecordForUser(a, today));
      }
    } catch (_) {}

    const storedSessionDate = localStorage.getItem(`ems_timer_${userKey}_work_session_date`);
    const storedLogin = (storedSessionDate === today ? localStorage.getItem(`ems_timer_${userKey}_login_time`) : null);
    const storedClockInTs = Number(localStorage.getItem(`ems_timer_${userKey}_clock_in_timestamp`));
    const hasStoredClockIn = Boolean(storedSessionDate === today && (storedLogin || (storedClockInTs && storedClockInTs >= todayMidnight.getTime())));

    const hasRemoteSessionToday = Boolean(
      existingRec &&
      existingRec.date === today &&
      (existingRec.clockInTime || existingRec.clockIn)
    );

    let existingSessions = [];
    try {
      const rawS = localStorage.getItem(`ems_timer_${userKey}_punch_sessions`);
      if (rawS) existingSessions = JSON.parse(rawS) || [];
    } catch (_) {}
    if (existingSessions.length === 0 && Array.isArray(existingRec?.punchSessions) && existingRec.punchSessions.length > 0) {
      existingSessions = existingRec.punchSessions;
    }
    existingSessions = (existingSessions || []).filter(s => Number(s.inTimestamp || 0) >= todayMidnight.getTime());

    const userPunchSessions = (existingSessions || []).filter(s => Number(s.inTimestamp || 0) >= todayMidnight.getTime());
    const storedClockInTsForUser = Number(localStorage.getItem(`ems_timer_${userKey}_clock_in_timestamp`));
    const storedFirstIn = (storedSessionDate === today && storedClockInTsForUser >= todayMidnight.getTime())
      ? (localStorage.getItem(`ems_timer_${userKey}_first_clock_in_of_day`) || storedLogin)
      : null;
    const attFirstIn = (existingRec && existingRec.date === today && existingRec.clockInTime && existingRec.clockInTime !== '--' && existingRec.clockInTime !== '—') ? (existingRec.clockInTime || existingRec.clockIn) : null;
    const hasRecordedSessions = userPunchSessions.some(s => s.outTime || Number(s.durationSeconds) > 0);

    // User has a prior clock-in today if they have existing punch sessions, or had previously clocked in/out today
    const hasPriorClockInToday = Boolean(
      hasRecordedSessions ||
      (storedFirstIn && storedFirstIn !== '--' && storedFirstIn !== '—') ||
      (storedLogin && storedLogin !== '--' && storedLogin !== '—') ||
      (attFirstIn && attFirstIn !== '--' && attFirstIn !== '—') ||
      (storedClockInTsForUser >= todayMidnight.getTime()) ||
      (Number(existingRec?.clockInTimestamp) >= todayMidnight.getTime()) ||
      localStorage.getItem(`ems_timer_${userKey}_had_clocked_out`) === 'true' ||
      Boolean(existingRec?.clockOutTime)
    );

    const isFirstClockIn = !hasPriorClockInToday;

    setSessionDate(today);

    let initialLoginTime = nowStr;
    let clockInTs = Number(localStorage.getItem(`ems_timer_${userKey}_clock_in_timestamp`));
    let preservedWorkSecs = 0;

    if (hasPriorClockInToday) {
      // 🌟 RESUME / RE-CLOCK IN: Preserve the original first clock-in of the day and prior work time!
      initialLoginTime = userPunchSessions[0]?.inTime || storedFirstIn || attFirstIn || storedLogin || nowStr;
      const parsedSecs = parseTimeToSeconds(initialLoginTime);
      const parsedInTs = parsedSecs > 0 ? (todayMidnight.getTime() + parsedSecs * 1000) : 0;
      if (parsedInTs > 0) {
        clockInTs = (!clockInTs || clockInTs < todayMidnight.getTime()) ? parsedInTs : Math.min(clockInTs, parsedInTs);
      }
      setLoginTime(initialLoginTime);

      // Check task seconds worked today so preservedWorkSecs is always >= task time
      const todayTaskSecs = getTodayTaskSecondsForUser();

      // Normalize previous completed sessions strictly bounded by time elapsed since clock in
      const normalizedSessions = normalizePunchSessions(existingSessions);
      const pastSessionsSecs = normalizedSessions.reduce((acc, s) => acc + (Number(s.durationSeconds) || 0), 0);
      const curSavedWorkSecs = Number(localStorage.getItem(`ems_timer_${userKey}_work_seconds`)) || 0;
      const maxElapsedSinceIn = Math.max(0, Math.floor((nowMs - clockInTs) / 1000));
      const targetMinWork = Math.max(pastSessionsSecs, todayTaskSecs, curSavedWorkSecs);
      const safeMaxElapsed = Math.max(maxElapsedSinceIn, todayTaskSecs);
      preservedWorkSecs = Math.min(safeMaxElapsed, targetMinWork);

      setWorkSeconds(preservedWorkSecs);
      setPunchSessions(normalizedSessions);

      const mirrorKeys = getTimerMirrorKeys(currentUser);
      for (const uk of mirrorKeys) {
        localStorage.setItem(`ems_timer_${uk}_first_clock_in_of_day`, initialLoginTime);
        localStorage.setItem(`ems_timer_${uk}_login_time`, initialLoginTime);
        localStorage.setItem(`ems_timer_${uk}_clock_in_timestamp`, String(clockInTs));
        localStorage.setItem(`ems_timer_${uk}_work_seconds`, String(preservedWorkSecs));
        localStorage.setItem(`ems_timer_${uk}_saved_official_seconds`, String(preservedWorkSecs));
        localStorage.setItem(`ems_timer_${uk}_punch_sessions`, JSON.stringify(normalizedSessions));
        localStorage.setItem(`ems_timer_${uk}_current_session_start_timestamp`, nowMs.toString());
        localStorage.setItem(`ems_timer_${uk}_current_session_in`, nowStr);
        localStorage.setItem(`ems_timer_${uk}_session_break_baseline`, (breakSeconds || 0).toString());
      }
    } else {
      // 🌟 FIRST CLOCK-IN OF THE DAY: Fresh shift start
      clockInTs = nowMs;
      initialLoginTime = nowStr;
      setLoginTime(nowStr);
      setWorkSeconds(0);
      setBreakSeconds(0);
      setCurrentBreakSeconds(0);
      setBreakHistory([]);
      setPunchSessions([]);

      const mirrorKeys = getTimerMirrorKeys(currentUser);
      for (const uk of mirrorKeys) {
        localStorage.setItem(`ems_timer_${uk}_first_clock_in_of_day`, nowStr);
        localStorage.setItem(`ems_timer_${uk}_login_time`, nowStr);
        localStorage.setItem(`ems_timer_${uk}_punch_sessions`, JSON.stringify([]));
        localStorage.setItem(`ems_timer_${uk}_break_history`, JSON.stringify([]));
        localStorage.setItem(`ems_timer_${uk}_break_seconds`, '0');
        localStorage.setItem(`ems_timer_${uk}_current_break_seconds`, '0');
        localStorage.setItem(`ems_timer_${uk}_work_seconds`, '0');
        localStorage.setItem(`ems_timer_${uk}_saved_official_seconds`, '0');
        localStorage.setItem(`ems_timer_${uk}_clock_in_timestamp`, nowMs.toString());
        localStorage.setItem(`ems_timer_${uk}_current_session_start_timestamp`, nowMs.toString());
        localStorage.setItem(`ems_timer_${uk}_current_session_in`, nowStr);
      }
    }

    const mirrorKeys = getTimerMirrorKeys(currentUser);
    for (const uk of mirrorKeys) {
      localStorage.setItem(`ems_timer_${uk}_session_break_baseline`, (breakSeconds || 0).toString());
      localStorage.setItem(`ems_timer_${uk}_work_session_date`, today);
      localStorage.removeItem(`ems_timer_${uk}_clockout_time`);
      localStorage.removeItem(`ems_timer_${uk}_clock_out`);
      localStorage.removeItem(`ems_timer_${uk}_clock_out_timestamp`);
      localStorage.setItem(`ems_timer_${uk}_is_clocked_in`, 'true');
      localStorage.setItem(`ems_timer_${uk}_is_running`, 'true');
      localStorage.setItem(`ems_timer_${uk}_is_on_break`, 'false');
      localStorage.setItem(`ems_timer_${uk}_had_clocked_out`, 'false');
      localStorage.removeItem(`ems_timer_${uk}_break_start_time`);
      localStorage.removeItem(`ems_timer_${uk}_break_start_timestamp`);
      localStorage.setItem(`ems_timer_${uk}_current_break_seconds`, '0');
      localStorage.setItem(`ems_timer_${uk}_reclock_status`, 'none');
      localStorage.setItem(`ems_timer_${uk}_reclock_session_seconds`, '0');
    }

    setClockOutTime(null);
    setIsClockedIn(true);
    setIsRunning(true);
    setIsOnBreak(false);
    setHadClockedOutToday(false);
    setReclockStatus('none');
    setReclockSessionSeconds(0);

    const initialClockIn = initialLoginTime || nowStr;

    // Sync to Attendance Collection / Time Logs
    try {
      const attRaw = localStorage.getItem('hrms_attendance');
      const attendance = attRaw ? JSON.parse(attRaw) : [];
      const existingIdx = attendance.findIndex(a => isRecordForUser(a, today));

      const existingRec = existingIdx >= 0 ? attendance[existingIdx] : null;

      const existingPunchSessions = existingRec?.punchSessions || punchSessions || [];
      const currentWorkSeconds = isFirstClockIn ? 0 : preservedWorkSecs;

      // ⏱️ Dynamic Shift Policy Calculation from Company Settings
      const companySettings = getCompanySettings();
      const datePolicy = getShiftPolicyForDate(companySettings, today);
      const shiftStartTime = datePolicy.shiftStartTime || '10:00 AM';
      const graceMins = datePolicy.gracePeriodMinutes !== undefined ? Number(datePolicy.gracePeriodMinutes) : 15;
      const shiftStartSecs = parseTimeToSeconds(shiftStartTime);
      const graceLimitSecs = shiftStartSecs + (graceMins * 60);
      const clockInSecs = parseTimeToSeconds(initialClockIn);
      const isLateCheckIn = clockInSecs > graceLimitSecs;
      const lateMins = isLateCheckIn ? Math.floor((clockInSecs - shiftStartSecs) / 60) : 0;

      // ⚠️ Corporate Grace Period & Half-Day Policy:
      // If employee clocks in after grace period (e.g. > 10:15 AM), directly mark status as 'half_day'
      const computedStatus = isLateCheckIn
        ? 'half_day'
        : (existingRec?.status === 'absent' ? 'present' : (existingRec?.status || 'present'));

      const record = {
        _id: existingRec ? existingRec._id : `att_${targetEmpId}_${Date.now()}`,
        employeeId: targetEmpId,
        employeeCode: targetEmpCode,
        employeeName: targetEmpName,
        date: today,
        status: computedStatus,
        clockInTime: initialClockIn,
        clockIn: initialClockIn,
        clockOutTime: null,
        clockOut: null,
        clockInTimestamp: clockInTs || nowMs,
        currentSessionStartTimestamp: nowMs,
        currentSessionIn: nowStr,
        clockOutTimestamp: null,
        workSeconds: currentWorkSeconds,
        breakSeconds: existingRec?.breakSeconds || breakSeconds || 0,
        isOnBreak: false,
        isClockedIn: true,
        punchSessions: isFirstClockIn ? [] : existingPunchSessions,
        totalWorkingHours: +(currentWorkSeconds / 3600).toFixed(2),
        isLate: isLateCheckIn,
        lateByMinutes: lateMins,
        notes: isLateCheckIn
          ? (existingRec?.notes || `Late check-in by ${lateMins} mins (Shift Start: ${shiftStartTime}, Grace: ${graceMins}m) - Marked Half Day as per Company Policy`)
          : (existingRec?.notes || ''),
        clockInLocation: existingRec?.clockInLocation || verification?.location || null,
        clockInSelfie: existingRec?.clockInSelfie || verification?.selfie || '',
        punchProof: verification ? {
          type: 'clock_in',
          time: nowStr,
          timestamp: nowMs,
          selfie: verification.selfie || '',
          location: verification.location || null
        } : undefined,
        updatedAt: new Date().toISOString()
      };

      if (existingIdx >= 0) {
        attendance[existingIdx] = { ...attendance[existingIdx], ...record };
      } else {
        attendance.unshift(record);
      }
      localStorage.setItem('hrms_attendance', JSON.stringify(attendance));
      window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: 'hrms_attendance' } }));
      window.dispatchEvent(new CustomEvent('ems_attendance_updated', { detail: { record } }));
      broadcastSyncEvent(SYNC_EVENTS.SHIFT_CLOCKED_IN, record);

      // Immediately sync clock-in to MongoDB Atlas backend via hrService BEFORE sending heartbeat
      try {
        hrService.markAttendance(record)
          .then(() => {
            hrService.sendHeartbeat({
              employeeId: targetEmpId || userKey,
              employeeCode: targetEmpCode || userKey,
              employeeName: targetEmpName,
              date: today,
              isClockedIn: true,
              clockInTime: initialClockIn,
              clockInTimestamp: clockInTs,
              currentSessionStartTimestamp: nowMs,
              workSeconds: currentWorkSeconds,
              isOnBreak: false
            }).catch(() => {});
          })
          .catch(err => console.warn('Sync clock in to backend notice:', err));
      } catch (err) {}
    } catch (e) {
      console.error('Error recording clock-in to attendance:', e);
    }

    // Notify WorkContext and other modules
    window.dispatchEvent(new CustomEvent('ems_clocked_in', {
      detail: {
        userKey,
        employeeId: targetEmpId,
        employeeCode: targetEmpCode,
        loginTime: initialClockIn,
        date: today
      }
    }));

    // Record audit trail for clock-in trigger
    recordAuditLog({
      type: 'clock_in',
      action: isFirstClockIn ? 'Shift Clock In' : 'Shift Resumed',
      details: isFirstClockIn
        ? `${targetEmpName} clocked in to begin shift at ${nowStr}. Live work timer running.`
        : `Shift resumed at ${nowStr}. Continuing time tracking.`
    });

    const isOvertimePeriod = new Date().getHours() >= 19;
    addToast({
      title: isFirstClockIn
        ? 'Clocked In Successfully! 🟢'
        : (isOvertimePeriod ? 'Shift Resumed (Overtime Period) ⏱️' : 'Shift Resumed! 🟢'),
      message: isFirstClockIn
        ? `Shift started at ${nowStr}. Live work timer running.`
        : (isOvertimePeriod
            ? `Clocked in for overtime (post 7:00 PM). Shift auto-seals at 11:59 PM.`
            : `Shift resumed at ${nowStr}. Continuing time tracking.`),
      type: 'success'
    });
  };

  // ── Periodic Live Heartbeat to Backend (Every 8s while clocked in) ──
  useEffect(() => {
    // CRITICAL: NEVER gate setInterval registration on `isHydratingRef.current` (a ref change never triggers re-render!)
    if (!isClockedIn || !userKey || hydratedUserKey !== userKey || prevUserKeyRef.current !== userKey) return;

    const pulseHeartbeat = () => {
      try {
        const liveUser = currentUserRef.current;
        if (!userKey || !liveUser || prevUserKeyRef.current !== userKey || isHydratingRef.current) return;
        const today = getTodayStr();
        const todayMidnight = new Date();
        todayMidnight.setHours(0, 0, 0, 0);
        const todayMidnightMs = todayMidnight.getTime();

        // Strictly verify THIS user is actually clocked in today in localStorage (NEVER leak prior user's React state!)
        const localSessionDate = localStorage.getItem(`ems_timer_${userKey}_work_session_date`);
        const localInFlag = localStorage.getItem(`ems_timer_${userKey}_is_clocked_in`) === 'true';
        const localLoginTime = localStorage.getItem(`ems_timer_${userKey}_login_time`);
        const localClockInTs = Number(localStorage.getItem(`ems_timer_${userKey}_clock_in_timestamp`)) || 0;
        if (!localInFlag || !localLoginTime || (localSessionDate && localSessionDate !== today) || (localClockInTs > 0 && localClockInTs < todayMidnightMs)) {
          return;
        }

        const sessStart = Number(localStorage.getItem(`ems_timer_${userKey}_current_session_start_timestamp`)) ||
                          localClockInTs || undefined;
        const storedWork = Number(localStorage.getItem(`ems_timer_${userKey}_work_seconds`)) || 0;
        const storedBreak = Number(localStorage.getItem(`ems_timer_${userKey}_break_seconds`)) || 0;
        const storedOt = Number(localStorage.getItem(`ems_timer_${userKey}_overtime_seconds`)) || 0;
        let activeTaskData = null;
        try {
          const rawTask = localStorage.getItem(`ems_active_task_timer_${userKey}`);
          if (rawTask) {
            const p = JSON.parse(rawTask);
            // ONLY transmit activeTask when actively running — NEVER echo a paused task as active!
            if (p && p.taskId && p.timerRunning === true && p.startedAt) {
              activeTaskData = {
                taskId: p.taskId,
                taskCode: p.taskCode || 'TSK',
                title: p.title || 'Live Task',
                timerRunning: true,
                startedAt: p.startedAt,
                accumulatedTodaySeconds: p.accumulatedTodaySeconds ?? p.todayWorkSeconds ?? 0,
                todayWorkSeconds: p.accumulatedTodaySeconds ?? p.todayWorkSeconds ?? 0,
                accumulatedSeconds: p.accumulatedSeconds ?? 0
              };
            }
          }
        } catch (_) {}

        hrService.sendHeartbeat({
          employeeId: targetEmpId || userKey,
          employeeCode: targetEmpCode || userKey,
          employeeName: currentUser?.name,
          date: today,
          isClockedIn: true,
          clockInTime: localLoginTime,
          clockInTimestamp: localClockInTs >= todayMidnightMs ? localClockInTs : undefined,
          currentSessionStartTimestamp: sessStart,
          isOnBreak: Boolean(isOnBreak),
          breakType: isOnBreak ? breakType : null,
          workSeconds: storedWork,
          breakSeconds: storedBreak,
          overtimeSeconds: storedOt,
          activeTask: activeTaskData
        }).catch(() => {});
      } catch (_) {}
    };

    pulseHeartbeat();
    const hbInterval = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      pulseHeartbeat();
    }, 180000);
    return () => clearInterval(hbInterval);
  }, [isClockedIn, isOnBreak, userKey, hydratedUserKey, targetEmpId, targetEmpCode, breakType]);



  /**
   * Clock Out Handler
   */
  const handleClockOut = () => {
    setPunchVerifyMode('clock_out');
  };

  const executeClockOut = async (verification = null) => {
    if (!isClockedIn) {
      addToast({ title: 'Not Clocked In', message: 'You are not currently clocked in. Please clock in first.', type: 'warning' });
      return;
    }
    const today = getTodayStr();
    const logoutTs = Date.now();
    const logoutStr = getIstTimeString(new Date(logoutTs));

    if (isOnBreak) {
      await resumeFromBreak();
    }

    // Execute canonical unified shift clock-out
    performShiftClockOut(currentUser, { reason: 'User Manual Clock Out', nowTs: logoutTs, nowStr: logoutStr });

    const finalSecs = calculateShiftWorkSeconds(currentUser, today, logoutTs);

    setClockOutTime(logoutStr);
    setHadClockedOutToday(true);
    setSavedOfficialWorkSeconds(finalSecs);
    setWorkSeconds(finalSecs);
    setIsRunning(false);
    setIsOnBreak(false);
    setIsClockedIn(false);

    try {
      const rawSess = readTimerStorage(currentUser, 'punch_sessions');
      if (rawSess) {
        setPunchSessions(typeof rawSess === 'string' ? JSON.parse(rawSess) : rawSess);
      }
    } catch (_) {}

    const cfg = getCompanySettings();
    const datePolicy = getShiftPolicyForDate(cfg, today);
    const finalOvertimeSecs = calculateAutoOvertimeSeconds({
      punchSessions: (() => {
        try {
          const r = readTimerStorage(currentUser, 'punch_sessions');
          return r ? (typeof r === 'string' ? JSON.parse(r) : r) : punchSessions;
        } catch { return punchSessions; }
      })(),
      isClockedIn: false,
      breakHistory,
      clockInTime: loginTime,
      clockOutTime: logoutStr,
      clockOutTimestamp: logoutTs,
      nowMs: logoutTs,
      shiftStartTime: datePolicy.shiftStartTime || '10:00 AM',
      shiftEndTime: datePolicy.shiftEndTime || '07:00 PM',
      minOvertimeMinutes: Number(datePolicy.minOvertimeMinutes ?? 0)
    });
    setOvertimeSeconds(finalOvertimeSecs);
    writeTimerStorage(currentUser, 'overtime_seconds', finalOvertimeSecs);
    const halfDayHrs = datePolicy.halfDayThresholdHours !== undefined ? Number(datePolicy.halfDayThresholdHours) : 4.5;
    const finalWorkHrs = +(finalSecs / 3600).toFixed(2);
    const shiftStartSecs = parseTimeToSeconds(datePolicy.shiftStartTime || '10:00 AM');
    const graceMins = datePolicy.gracePeriodMinutes !== undefined ? Number(datePolicy.gracePeriodMinutes) : 15;
    const graceLimitSecs = shiftStartSecs + (graceMins * 60);
    const clockInSecs = parseTimeToSeconds(loginTime);
    const isLateCheckIn = clockInSecs > graceLimitSecs;
    const clockOutStatus = (isLateCheckIn || (finalWorkHrs > 0 && finalWorkHrs < halfDayHrs)) ? 'half_day' : 'present';
    hrService.markAttendance({
      employee: targetEmpId || userKey,
      employeeId: targetEmpId || userKey,
      employeeCode: targetEmpCode || userKey,
      employeeName: targetEmpName,
      date: getTodayStr(),
      status: clockOutStatus,
      clockInTime: loginTime,
      clockOutTime: logoutStr,
      clockOutTimestamp: logoutTs,
      workSeconds: finalSecs,
      overtimeSeconds: finalOvertimeSecs,
      isClockedIn: false,
      clockOutLocation: verification?.location || null,
      clockOutSelfie: verification?.selfie || '',
      punchProof: verification ? {
        type: 'clock_out',
        time: logoutStr,
        timestamp: logoutTs,
        selfie: verification.selfie || '',
        location: verification.location || null
      } : undefined
    }).catch(() => {});

    hrService.sendHeartbeat({
      employeeId: targetEmpId || userKey,
      employeeCode: targetEmpCode || userKey,
      employeeName: targetEmpName,
      date: getTodayStr(),
      isClockedIn: false,
      clockInTime: loginTime,
      clockOutTime: logoutStr,
      clockOutTimestamp: logoutTs,
      workSeconds: finalSecs,
      overtimeSeconds: finalOvertimeSecs,
      isOnBreak: false,
      activeTask: null
    }).catch(() => {});

    recordAuditLog({
      type: 'clock_out',
      action: 'Shift Clock Out',
      durationSeconds: finalSecs,
      durationText: formatHoursMinutes(finalSecs),
      details: `${targetEmpName} ended shift at ${logoutStr}. Total Productive Work: ${formatHoursMinutes(finalSecs)}, Total Breaks: ${formatHoursMinutes(breakSeconds)}${finalOvertimeSecs > 0 ? `, Auto Overtime: ${formatHoursMinutes(finalOvertimeSecs)}` : ''}.`
    });

    window.dispatchEvent(new CustomEvent('ems_clocked_out', {
      detail: { employeeId: targetEmpId, employeeCode: targetEmpCode, clockOutTime: logoutStr, workSeconds: finalSecs, overtimeSeconds: finalOvertimeSecs }
    }));
    broadcastSyncEvent(SYNC_EVENTS.SHIFT_CLOCKED_OUT, {
      employeeId: targetEmpId,
      employeeCode: targetEmpCode,
      clockOutTime: logoutStr,
      workSeconds: finalSecs,
      overtimeSeconds: finalOvertimeSecs
    });

    addToast({
      title: 'Shift Clocked Out 🔴',
      message: `Shift ended at ${logoutStr}. Total Productive Work: ${formatHoursMinutes(finalSecs)} | Breaks: ${formatHoursMinutes(breakSeconds)}${finalOvertimeSecs > 0 ? ` | Overtime Saved: ${formatHoursMinutes(finalOvertimeSecs)}` : ''}.`,
      type: 'info'
    });
  };

  /**
   * ── Accidental Clock-out: Re-Clock In Request ──
   * Allows employee to resume working immediately while sending a real-time request to Admin.
   * "fir se clock in karne se time fir se suru ho jaye chahe admin accept kare ya nhi bhi"
   */
  const requestReclockIn = (reason = 'Accidental Clock-out / Same-day Resume') => {
    const today = getTodayStr();
    const nowStr = getIstTimeString();

    // 1. Immediately resume timer so no productive time is lost!
    setIsClockedIn(true);
    setIsRunning(true);
    setIsOnBreak(false);
    setReclockStatus('pending');
    setReclockSessionSeconds(0);

    localStorage.setItem(`ems_timer_${userKey}_is_clocked_in`, 'true');
    localStorage.setItem(`ems_timer_${userKey}_is_running`, 'true');
    localStorage.setItem(`ems_timer_${userKey}_reclock_status`, 'pending');
    localStorage.setItem(`ems_timer_${userKey}_reclock_session_seconds`, '0');

    // 2. Create Re-Clock in request record for Admin review
    const newRequest = {
      id: `reclock_${Date.now()}`,
      employeeId: userKey,
      employeeName: currentUser?.name || 'Employee',
      employeeAvatar: currentUser?.avatar || 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=100',
      employeeRole: currentUser?.role || 'Team Member',
      date: today,
      originalClockIn: loginTime || '09:00 AM',
      accidentalClockOut: clockOutTime || nowStr,
      requestedAt: nowStr,
      reason: reason || 'Accidental Clock-out / Resuming Shift',
      status: 'pending',
      officialHoursBeforeClockout: formatHoursMinutes(savedOfficialWorkSeconds || workSeconds)
    };

    try {
      const raw = localStorage.getItem('ems_reclock_requests');
      const list = raw ? JSON.parse(raw) : [];
      // Remove any existing pending request for this user today to avoid duplicates
      const filtered = list.filter(r => !(r.employeeId === userKey && r.date === today));
      filtered.unshift(newRequest);
      localStorage.setItem('ems_reclock_requests', JSON.stringify(filtered));
      setReclockRequests(filtered);
      window.dispatchEvent(new CustomEvent('ems_reclock_requests_updated'));
    } catch (e) {
      console.error('Error saving reclock request:', e);
    }

    addToast({
      title: '🟡 Re-Clock In Request Sent!',
      message: `Your work timer has resumed immediately (${nowStr}). Admin has been notified for approval.`,
      type: 'warning'
    });
  };

  /**
   * ── Admin Action: Approve Re-Clock In Request ──
   * Officially merges the re-clocked session time into the employee's attendance!
   */
  const approveReclockRequest = (requestId) => {
    try {
      const raw = localStorage.getItem('ems_reclock_requests');
      const list = raw ? JSON.parse(raw) : [];
      const targetReq = list.find(r => r.id === requestId);

      if (!targetReq) {
        addToast('Request not found', 'error');
        return;
      }

      const approverName = currentUser?.name || 'Administrator';
      const approverLabel = currentUser?.employeeCode ? `${approverName} (${currentUser.employeeCode})` : approverName;

      targetReq.status = 'approved';
      targetReq.approvedAt = getIstTimeString();
      targetReq.reviewedBy = approverLabel;
      targetReq.reviewedById = currentUser?._id;
      targetReq.reviewedByCode = currentUser?.employeeCode;

      localStorage.setItem('ems_reclock_requests', JSON.stringify(list));
      setReclockRequests(list);

      // If approved user is the current active session
      if (targetReq.employeeId === userKey) {
        setReclockStatus('approved');
        localStorage.setItem(`ems_timer_${userKey}_reclock_status`, 'approved');
        setSavedOfficialWorkSeconds(workSeconds);
        localStorage.setItem(`ems_timer_${userKey}_saved_official_seconds`, workSeconds.toString());
      } else {
        // Update target user's storage directly
        localStorage.setItem(`ems_timer_${targetReq.employeeId}_reclock_status`, 'approved');
      }

      // Update today's attendance record with updated status
      const attRaw = localStorage.getItem('hrms_attendance');
      const attendance = attRaw ? JSON.parse(attRaw) : [];
      const idx = attendance.findIndex(a => (
        a.employeeId === targetReq.employeeId ||
        a.employeeCode === targetReq.employeeId ||
        (a.employeeName && targetReq.employeeName && a.employeeName.toLowerCase() === targetReq.employeeName.toLowerCase())
      ) && a.date === targetReq.date);
      if (idx >= 0) {
        attendance[idx].reclockApproved = true;
        attendance[idx].clockOutTime = null; // reopened
        attendance[idx].notes = `Re-clock in approved by ${approverLabel}`;
        localStorage.setItem('hrms_attendance', JSON.stringify(attendance));
      }

      window.dispatchEvent(new CustomEvent('ems_reclock_requests_updated'));
      window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: 'hrms_attendance' } }));

      addToast({
        title: '✅ Re-Clock In Approved',
        message: `Approved re-clock in for ${targetReq.employeeName}. Their resumed working hours are officially counted!`,
        type: 'success'
      });
    } catch (e) {
      console.error('Error approving reclock request:', e);
      addToast('Failed to approve request', 'error');
    }
  };

  /**
   * ── Admin Action: Reject Re-Clock In Request ──
   * Discards the extra re-clock session time completely!
   * "or regect kar diya to time count nhi hota"
   */
  const rejectReclockRequest = (requestId) => {
    try {
      const raw = localStorage.getItem('ems_reclock_requests');
      const list = raw ? JSON.parse(raw) : [];
      const targetReq = list.find(r => r.id === requestId);

      if (!targetReq) {
        addToast('Request not found', 'error');
        return;
      }

      const approverName = currentUser?.name || 'Administrator';
      const approverLabel = currentUser?.employeeCode ? `${approverName} (${currentUser.employeeCode})` : approverName;

      targetReq.status = 'rejected';
      targetReq.rejectedAt = getIstTimeString();
      targetReq.reviewedBy = approverLabel;
      targetReq.reviewedById = currentUser?._id;
      targetReq.reviewedByCode = currentUser?.employeeCode;

      localStorage.setItem('ems_reclock_requests', JSON.stringify(list));
      setReclockRequests(list);

      // If rejected user is currently active in this session
      if (targetReq.employeeId === userKey) {
        setReclockStatus('rejected');
        setIsRunning(false);
        setIsClockedIn(false);
        setWorkSeconds(savedOfficialWorkSeconds);
        setReclockSessionSeconds(0);

        localStorage.setItem(`ems_timer_${userKey}_reclock_status`, 'rejected');
        localStorage.setItem(`ems_timer_${userKey}_is_clocked_in`, 'false');
        localStorage.setItem(`ems_timer_${userKey}_is_running`, 'false');
        localStorage.setItem(`ems_timer_${userKey}_work_seconds`, savedOfficialWorkSeconds.toString());
        localStorage.setItem(`ems_timer_${userKey}_reclock_session_seconds`, '0');
      } else {
        // Update target user's storage directly to rollback
        const prevOfficial = localStorage.getItem(`ems_timer_${targetReq.employeeId}_saved_official_seconds`) || '0';
        localStorage.setItem(`ems_timer_${targetReq.employeeId}_reclock_status`, 'rejected');
        localStorage.setItem(`ems_timer_${targetReq.employeeId}_is_clocked_in`, 'false');
        localStorage.setItem(`ems_timer_${targetReq.employeeId}_is_running`, 'false');
        localStorage.setItem(`ems_timer_${targetReq.employeeId}_work_seconds`, prevOfficial);
        localStorage.setItem(`ems_timer_${targetReq.employeeId}_reclock_session_seconds`, '0');
      }

      window.dispatchEvent(new CustomEvent('ems_reclock_requests_updated'));
      window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: 'hrms_attendance' } }));

      addToast({
        title: '❌ Re-Clock In Request Rejected',
        message: `Rejected request for ${targetReq.employeeName}. Unapproved extra time was discarded and will not count.`,
        type: 'info'
      });
    } catch (e) {
      console.error('Error rejecting reclock request:', e);
      addToast('Failed to reject request', 'error');
    }
  };

  // ── Format Helpers & Dynamic Shift Target Calculations (Synced with Company Shift Policy) ──
  const liveCompanyCfg = getCompanySettings();
  const configuredHours = Math.max(1, Number(liveCompanyCfg?.standardWorkHours) || 9);
  const TARGET_SHIFT_SECONDS = Math.round(configuredHours * 3600);
  const targetShiftSeconds = TARGET_SHIFT_SECONDS;
  const targetShiftHoursText = `${Math.floor(configuredHours)}h ${String(Math.round((configuredHours % 1) * 60)).padStart(2, '0')}m`;
  const shiftProgressPercent = Math.min(100, Math.round((workSeconds / TARGET_SHIFT_SECONDS) * 100));
  const isShiftTargetReached = workSeconds >= TARGET_SHIFT_SECONDS;
  const remainingShiftSeconds = Math.max(0, TARGET_SHIFT_SECONDS - workSeconds);

  const formatSeconds = (totalSecs) => {
    const hrs = String(Math.floor(totalSecs / 3600)).padStart(2, '0');
    const mins = String(Math.floor((totalSecs % 3600) / 60)).padStart(2, '0');
    const secs = String(totalSecs % 60).padStart(2, '0');
    return `${hrs}:${mins}:${secs}`;
  };

  const formatHoursMinutes = (totalSecs) => {
    const hrs = Math.floor(totalSecs / 3600);
    const mins = Math.floor((totalSecs % 3600) / 60);
    return `${hrs}h ${mins}m`;
  };

  const formatBreakDuration = (totalSecs) => {
    const safe = Math.max(0, Math.floor(Number(totalSecs) || 0));
    const hrs = Math.floor(safe / 3600);
    const mins = Math.floor((safe % 3600) / 60);
    const secs = safe % 60;
    if (hrs > 0) return `${hrs}h ${mins}m`;
    if (mins > 0) return `${mins}m ${secs}s`;
    return `${secs}s`;
  };

  const formatMinutesSeconds = (totalSecs) => {
    const mins = Math.floor(totalSecs / 60);
    const secs = totalSecs % 60;
    if (mins === 0) return `${secs}s`;
    return `${mins}m ${secs}s`;
  };

  const grossSeconds = workSeconds + breakSeconds;

  const dynamicBreakLimit = (() => {
    if (customBreakLimitMinutes > 0) return customBreakLimitMinutes * 60;
    const bt = String(breakType || '').toLowerCase();
    if (bt.includes('lunch') && Number(liveCompanyCfg?.lunchDurationMinutes) > 0) {
      return Number(liveCompanyCfg.lunchDurationMinutes) * 60;
    }
    if ((bt.includes('tea') || bt.includes('coffee')) && Number(liveCompanyCfg?.teaBreakMinutes) > 0) {
      return Number(liveCompanyCfg.teaBreakMinutes) * 60;
    }
    return BREAK_THRESHOLDS[breakType] || 20 * 60;
  })();
  const activeBreakLimit = dynamicBreakLimit;
  const activeBreakProgress = Math.min(100, Math.round((currentBreakSeconds / activeBreakLimit) * 100));
  const isBreakOverdue = currentBreakSeconds > activeBreakLimit;
  const breakRemainingSeconds = Math.max(0, activeBreakLimit - currentBreakSeconds);

  const pendingReclockRequests = (reclockRequests || []).filter(r => r.status === 'pending');

  return (
    <TimerContext.Provider value={{
      loginTime,
      clockOutTime,
      hadClockedOutToday,
      workSeconds,
      overtimeSeconds,
      overtimeText: formatHoursMinutes(overtimeSeconds),
      breakSeconds,
      grossSeconds,
      currentBreakSeconds,
      breakStartTime,
      isRunning,
      isOnBreak,
      breakType,
      customBreakLimitMinutes,
      isClockedIn,
      isOnLeaveToday,
      todayLeaveRecord,
      breakHistory,
      punchSessions,
      activeBreakLimit,
      activeBreakProgress,
      isBreakOverdue,
      breakRemainingSeconds,
      breakRemainingTimeString: formatMinutesSeconds(breakRemainingSeconds),
      targetShiftSeconds,
      targetShiftHoursText,
      shiftProgressPercent,
      isShiftTargetReached,
      remainingShiftSeconds,
      remainingShiftText: isShiftTargetReached
        ? `🎉 ${targetShiftHoursText} Shift Target Completed!`
        : `${formatHoursMinutes(remainingShiftSeconds)} remaining to ${targetShiftHoursText} target`,
      timeString: (!isClockedIn && !hadClockedOutToday) ? '00:00:00' : formatSeconds(workSeconds),
      breakTimeString: formatSeconds(breakSeconds),
      currentBreakTimeString: formatSeconds(currentBreakSeconds),
      workDurationText: (!isClockedIn && !hadClockedOutToday) ? '00h 00m' : formatHoursMinutes(workSeconds),
      breakDurationText: formatBreakDuration(breakSeconds),
      grossDurationText: formatHoursMinutes(grossSeconds),
      togglePauseResume,
      startBreak,
      startTeaBreak,
      startLunchBreak,
      resumeFromBreak,
      endBreak: resumeFromBreak,
      extendBreak,
      handleClockIn,
      handleClockOut,
      resetShiftTimer,
      deleteBreakHistoryItem,
      clearTodayBreaks,
      formatSeconds,
      formatHoursMinutes,
      formatMinutesSeconds,
      // ── Accidental Clock-out Re-clock In Request Feature ──
      reclockStatus,
      reclockSessionSeconds,
      reclockSessionTimeString: formatSeconds(reclockSessionSeconds),
      reclockRequests,
      pendingReclockRequests,
      requestReclockIn,
      approveReclockRequest,
      rejectReclockRequest,
      // ── Audit Trail & Admin Overrides ──
      recordAuditLog,
      adminForceClockOut: async (targetEmpId, auditNote) => {
        return await hrService.adminForceClockOut(targetEmpId, auditNote);
      }
    }}>
      {children}
      <PunchVerificationModal
        isOpen={Boolean(punchVerifyMode)}
        mode={punchVerifyMode || 'clock_in'}
        onCancel={() => setPunchVerifyMode(null)}
        onConfirm={async (verification) => {
          const activeMode = punchVerifyMode;
          setPunchVerifyMode(null);
          if (activeMode === 'clock_out') {
            await executeClockOut(verification);
          } else {
            executeClockIn(verification);
          }
        }}
      />
    </TimerContext.Provider>
  );
};

export const useTimer = () => {
  const context = useContext(TimerContext);
  return context || defaultTimerContext;
};
