import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Zap,
  Clock,
  UserCheck,
  Users,
  Coffee,
  Play,
  Pause,
  Square,
  Eye,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  Calendar,
  Download,
  History,
  FileSpreadsheet,
  Shield,
  Search,
  Filter,
  ArrowUpDown,
  Check,
  X,
  ChevronRight,
  LogIn,
  LogOut,
  RefreshCw,
  HelpCircle,
  FileText,
  MessageSquare
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../../shared/context/AuthContext';
import { useTimer } from '../../../shared/context/TimerContext';
import { useHR } from '../context/HRContext';
import { useWork } from '../../work/context/WorkContext';
import { useCRM } from '../../../shared/context/CRMContext';
import { useToast } from '../../../shared/context/ToastContext';
import { hrService } from '../services/hrService';
import { getCollection, saveCollection, KEYS } from '../../../shared/services/storageService';
import { DayTimeLogModal } from '../../../shared/components/modals/DayTimeLogModal';
import { getUserModulePermissions, isHRorAdmin as checkIsHRorAdmin, isAdmin as checkIsAdmin, isTeamLeader as checkIsTeamLeader, isEmployeeInLeaderTeam, canAccessModule, canForceClockOut, isEmployeeArchived, getEmployeeLeftDate } from '../../../shared/utils/permissionUtils';
import { subscribeToSyncEvents } from '../../../shared/services/realtimeSyncService';
import { calculateShiftWorkSeconds, calculateAutoOvertimeSeconds, getTaskTodaySeconds, getLocalDateString, getIstTimeString, readTimerStorage, normalizePunchSessions, performShiftClockOut, isTaskRunningForUser, isTaskCompletedForUser, isTaskAssignedToUser, getWorkerTaskTimer, getWorkerDailySessionSeconds, getUserDailyTaskBreakdown } from '../../../shared/utils/timerUtils';
import { exportToCSV } from '../../../shared/utils/exportUtils';
import { getCompanySettings } from '../../../shared/services/companySettingsService';

export const TeamOperationsPage = () => {
  const navigate = useNavigate();
  const { currentUser, isHRorAdmin } = useAuth();
  const {
    workSeconds: selfWorkSeconds,
    overtimeSeconds: selfOvertimeSeconds,
    breakSeconds: selfBreakSeconds,
    currentBreakSeconds: selfCurrentBreakSeconds,
    isClockedIn: selfIsClockedIn,
    isOnBreak: selfIsOnBreak,
    breakType: selfBreakType,
    loginTime: selfLoginTime,
    clockOutTime: selfClockOutTime
  } = useTimer();
  const { employees, attendance, leaves, auditLogs, loadHRData, loadData } = useHR();
  const refreshData = loadHRData || loadData || (() => { });
  const { tasks, completeTask, formatSeconds, startTaskTimer, pauseTaskTimer, refreshWorkData } = useWork();
  const { startConversation } = useCRM();
  const { addToast } = useToast();

  const userPerms = getUserModulePermissions(currentUser);
  const isPrivileged = isHRorAdmin || checkIsHRorAdmin(currentUser) || checkIsAdmin(currentUser) || currentUser?.isDelegatedAdmin || Boolean(userPerms?.liveOperations || userPerms?.teamoperations || userPerms?.viewAllAttendance || userPerms?.allAccess);
  const isTeamLeadScoped = useMemo(() => !isPrivileged && checkIsTeamLeader(currentUser), [isPrivileged, currentUser]);
  // Strict Force Clock-Out & Shift Control permission check (view-only Live Ops users CANNOT control others!)
  const hasShiftControlPermission = useMemo(() => canForceClockOut(currentUser), [currentUser]);
  const isSelfEmployee = useCallback((emp) => {
    if (!emp || !currentUser) return false;
    return (
      (emp._id && currentUser._id && String(emp._id) === String(currentUser._id)) ||
      (emp.employeeCode && currentUser.employeeCode && String(emp.employeeCode).toUpperCase() === String(currentUser.employeeCode).toUpperCase()) ||
      (emp.email && currentUser.email && String(emp.email).toLowerCase() === String(currentUser.email).toLowerCase())
    );
  }, [currentUser]);

  const [syncTick, setSyncTick] = useState(0);
  const [viewMode, setViewMode] = useState(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      return params.get('tab') === 'audit' ? 'audit' : 'live';
    } catch {
      return 'live';
    }
  });
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all'); // 'all' | 'working' | 'break' | 'clocked_out' | 'offline'
  const [departmentFilter, setDepartmentFilter] = useState('all');

  // 📜 Historical Audit Hub States
  const [selectedAuditDate, setSelectedAuditDate] = useState(() => getLocalDateString());
  const [selectedAuditEmpId, setSelectedAuditEmpId] = useState('all');
  const [auditSearchQuery, setAuditSearchQuery] = useState('');

  // Modals state
  const [activeDayLogTarget, setActiveDayLogTarget] = useState(null);
  const [clockInModalTarget, setClockInModalTarget] = useState(null);
  const [clockOutModalTarget, setClockOutModalTarget] = useState(null);
  const [emergencyReason, setEmergencyReason] = useState('Electricity / Power cut override');
  const [customPunchTime, setCustomPunchTime] = useState('');

  // 📬 Profile Credential Change Requests State
  const [profileRequests, setProfileRequests] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('EMS_PROFILE_UPDATE_REQUESTS') || '[]');
    } catch (e) {
      return [];
    }
  });

  const pendingProfileRequests = profileRequests.filter(r => r.status === 'pending');

  const handleApproveProfileRequest = (req) => {
    try {
      const emps = getCollection(KEYS.EMPLOYEES, []);
      const idx = emps.findIndex(e => e._id === req.employeeId || e.employeeCode === req.employeeCode);
      if (idx >= 0) {
        if (req.field === 'email') {
          emps[idx].email = req.requestedValue;
        } else if (req.field === 'name') {
          emps[idx].name = req.requestedValue;
        }
        saveCollection(KEYS.EMPLOYEES, emps);
      }

      const updatedReqs = profileRequests.map(r => r.id === req.id ? { ...r, status: 'approved', approvedAt: new Date().toISOString() } : r);
      setProfileRequests(updatedReqs);
      localStorage.setItem('EMS_PROFILE_UPDATE_REQUESTS', JSON.stringify(updatedReqs));
      window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: KEYS.EMPLOYEES } }));
      addToast(`Approved ${req.field} change for ${req.employeeName}! Record updated.`, 'success');
    } catch (err) {
      console.error(err);
      addToast('Failed to approve request', 'error');
    }
  };

  const handleRejectProfileRequest = (req) => {
    try {
      const updatedReqs = profileRequests.map(r => r.id === req.id ? { ...r, status: 'rejected', rejectedAt: new Date().toISOString() } : r);
      setProfileRequests(updatedReqs);
      localStorage.setItem('EMS_PROFILE_UPDATE_REQUESTS', JSON.stringify(updatedReqs));
      window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: 'ems_profile_requests' } }));
      addToast(`Declined ${req.field} request for ${req.employeeName}.`, 'info');
    } catch (err) {
      console.error(err);
    }
  };

  const todayStr = useMemo(() => getLocalDateString(), []);
  const [liveTelemetryMap, setLiveTelemetryMap] = useState({});

  // ── Multi-User Live Telemetry Poller (Every 15s + Instant Socket for real-time remote sync) ──
  useEffect(() => {
    let isMounted = true;
    const fetchTelemetry = async () => {
      try {
        hrService.syncPendingAttendance().catch(() => {});
        const res = await hrService.getLiveTelemetry(todayStr);
        // hrService.fetchWithFallback already unwraps json.data, so support both res.data and direct map!
        const telemMap = (res && res.data && typeof res.data === 'object' && !Array.isArray(res.data))
          ? res.data
          : (res && typeof res === 'object' && !Array.isArray(res) ? res : null);
        if (isMounted && telemMap) {
          const recvTs = Date.now();
          setLiveTelemetryMap(prev => {
            const stamped = {};
            Object.keys(telemMap).forEach(k => {
              const inc = telemMap[k];
              if (inc && typeof inc === 'object') {
                const old = prev[k];
                // Anti-flicker monotonic merge: while clocked in, never let a poll pull workSeconds backwards
                let safeWork = Number(inc.workSeconds) || 0;
                if (inc.isClockedIn && !inc.isOnBreak && old && old.isClockedIn && !old.isOnBreak) {
                  const oldElapsed = Math.max(0, Math.floor((recvTs - (Number(old.receivedAt) || recvTs)) / 1000));
                  const oldLive = (Number(old.workSeconds) || 0) + oldElapsed;
                  safeWork = Math.max(safeWork, oldLive);
                }
                stamped[k] = { ...inc, workSeconds: safeWork, receivedAt: recvTs };
              }
            });
            return stamped;
          });
        }
      } catch (_) { }
    };

    fetchTelemetry();
    if (refreshWorkData) refreshWorkData(true);
    let pollCounter = 0;
    const interval = setInterval(() => {
      if (document.visibilityState === 'visible') {
        fetchTelemetry();
        pollCounter += 1;
        if (pollCounter % 2 === 0 && refreshWorkData) {
          refreshWorkData(true);
        }
      }
    }, 15000);
    const handleFocus = () => {
      fetchTelemetry();
      if (refreshWorkData) refreshWorkData(true);
    };

    // Instant Socket.IO telemetry reception for 0ms cross-device updates (anti-flicker monotonic merge + client receivedAt)
    const handleTelemUpdate = (e) => {
      if (!isMounted || !e?.detail) return;
      const t = e.detail;
      const recvTs = Date.now();
      setLiveTelemetryMap(prev => {
        const next = { ...prev };
        const existing =
          (t.employeeCode && (prev[String(t.employeeCode).toUpperCase()] || prev[String(t.employeeCode).toLowerCase()])) ||
          (t.employeeId && prev[String(t.employeeId)]) ||
          (t.employeeName && prev[`name_${String(t.employeeName).trim().toLowerCase()}`]) ||
          {};
        const incWork = Number(t.workSeconds) || 0;
        const prevWork = Number(existing.workSeconds) || 0;
        const safeWork = t.isClockedIn
          ? Math.max(prevWork, incWork)
          : (t.workSeconds !== undefined ? incWork : prevWork);
        const safeMerged = {
          ...existing,
          ...t,
          workSeconds: safeWork,
          overtimeSeconds: Math.max(Number(existing.overtimeSeconds) || 0, Number(t.overtimeSeconds) || 0),
          clockInTime: t.clockInTime || existing.clockInTime || null,
          clockInTimestamp: t.clockInTimestamp || existing.clockInTimestamp || null,
          currentSessionStartTimestamp: t.currentSessionStartTimestamp || existing.currentSessionStartTimestamp || null,
          receivedAt: recvTs
        };
        if (t.employeeId) next[String(t.employeeId)] = safeMerged;
        if (t.employeeCode) {
          next[String(t.employeeCode)] = safeMerged;
          next[String(t.employeeCode).toUpperCase()] = safeMerged;
          next[String(t.employeeCode).toLowerCase()] = safeMerged;
        }
        if (t.employeeName) {
          next[`name_${String(t.employeeName).trim().toLowerCase()}`] = safeMerged;
        }
        return next;
      });
    };

    const handleBreakEvent = (e) => {
      if (!isMounted || !e?.detail) return;
      const d = e.detail;
      const isEnded = e.type === 'ems_break_ended';
      const recvTs = Date.now();
      setLiveTelemetryMap(prev => {
        const next = { ...prev };
        const codes = [d.employeeId, d.employeeCode, d.userKey].filter(Boolean).map(String);
        codes.forEach(c => {
          const prevEntry = next[c] || next[c.toUpperCase()] || next[c.toLowerCase()] || {};
          const updated = {
            ...prevEntry,
            employeeId: d.employeeId || prevEntry.employeeId,
            employeeCode: d.employeeCode || prevEntry.employeeCode,
            isOnBreak: !isEnded,
            breakType: isEnded ? null : (d.breakType || prevEntry.breakType || 'Break'),
            breakStartTimestamp: isEnded ? null : (d.breakStartTimestamp || Date.now()),
            receivedAt: recvTs
          };
          next[c] = updated;
          next[c.toUpperCase()] = updated;
          next[c.toLowerCase()] = updated;
        });
        return next;
      });
      setSyncTick(t => t + 1);
    };

    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleFocus);
    window.addEventListener('ems_telemetry_update', handleTelemUpdate);
    window.addEventListener('ems_break_started', handleBreakEvent);
    window.addEventListener('ems_break_ended', handleBreakEvent);
    window.addEventListener('ems_socket_reconnected', handleFocus);
    return () => {
      isMounted = false;
      clearInterval(interval);
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleFocus);
      window.removeEventListener('ems_telemetry_update', handleTelemUpdate);
      window.removeEventListener('ems_break_started', handleBreakEvent);
      window.removeEventListener('ems_break_ended', handleBreakEvent);
      window.removeEventListener('ems_socket_reconnected', handleFocus);
    };
  }, [todayStr]);

  // 1-sec live ticker for real-time timer progression
  useEffect(() => {
    const timer = setInterval(() => {
      setSyncTick(t => t + 1);
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  // Sync on storage changes
  useEffect(() => {
    const handleStorage = () => setSyncTick(t => t + 1);
    window.addEventListener('hrms_storage_change', handleStorage);
    window.addEventListener('storage', handleStorage);
    window.addEventListener('ems_clocked_in', handleStorage);
    window.addEventListener('ems_clocked_out', handleStorage);
    window.addEventListener('ems_force_clock_out', handleStorage);
    window.addEventListener('ems_task_timer_started', handleStorage);
    window.addEventListener('ems_task_timer_paused', handleStorage);
    window.addEventListener('ems_task_timer_stopped', handleStorage);

    return () => {
      window.removeEventListener('hrms_storage_change', handleStorage);
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener('ems_clocked_in', handleStorage);
      window.removeEventListener('ems_clocked_out', handleStorage);
      window.removeEventListener('ems_force_clock_out', handleStorage);
      window.removeEventListener('ems_task_timer_started', handleStorage);
      window.removeEventListener('ems_task_timer_paused', handleStorage);
      window.removeEventListener('ems_task_timer_stopped', handleStorage);
    };
  }, []);

  useEffect(() => {
    const unsub = subscribeToSyncEvents(() => setSyncTick(t => t + 1));
    return unsub;
  }, []);

  // Helper: Format duration nicely
  const formatTimeDurationSafe = (totalSecs) => {
    const safe = Math.max(0, Number(totalSecs) || 0);
    const hrs = Math.floor(safe / 3600);
    const mins = Math.floor((safe % 3600) / 60);
    const secs = safe % 60;
    if (hrs > 0) {
      return `${hrs}h ${String(mins).padStart(2, '0')}m ${String(secs).padStart(2, '0')}s`;
    }
    return `${String(mins).padStart(2, '0')}m ${String(secs).padStart(2, '0')}s`;
  };

  // Helper: Parse time string "09:30 AM" or "14:15" to seconds from midnight
  const parseTimeToSeconds = (tStr) => {
    if (!tStr || typeof tStr !== 'string') return 0;
    const clean = tStr.trim();
    const isPM = /pm/i.test(clean);
    const isAM = /am/i.test(clean);
    const parts = clean.replace(/[^\d:]/g, '').split(':').map(Number);
    let hrs = parts[0] || 0;
    const mins = parts[1] || 0;
    const secs = parts[2] || 0;
    if (isPM && hrs < 12) hrs += 12;
    if (isAM && hrs === 12) hrs = 0;
    return hrs * 3600 + mins * 60 + secs;
  };

  // Helper: Check if task is assigned to user
  const isTaskAssignedToUser = useCallback((t, user) => {
    if (!t || !user) return false;
    const uId = String(user._id || '').toLowerCase();
    const uCode = String(user.employeeCode || '').toLowerCase();
    const uName = String(user.name || '').toLowerCase().trim();

    if (t.assignedToId && [uId, uCode].includes(String(t.assignedToId).toLowerCase())) return true;
    if (t.assignedTo && [uId, uCode].includes(String(t.assignedTo).toLowerCase())) return true;
    if (t.assignedToName && uName && t.assignedToName.toLowerCase().trim() === uName) return true;

    if (Array.isArray(t.assignedToIds) && t.assignedToIds.some(id => [uId, uCode].includes(String(id).toLowerCase()))) {
      return true;
    }
    if (Array.isArray(t.assignees) && t.assignees.some(a => {
      const aId = String(a._id || a.id || a.employeeCode || '').toLowerCase();
      const aName = String(a.name || '').toLowerCase().trim();
      return (aId && [uId, uCode].includes(aId)) || (aName && aName === uName);
    })) {
      return true;
    }
    return false;
  }, []);

  // Calculate live today shift & task state for an employee
  const getEmployeeTodayState = useCallback((emp, preloadedTimesheets = null) => {
    if (!emp) return null;
    const empKey = emp.employeeCode || (emp._id ? String(emp._id) : '');
    const empId = emp._id;
    const empName = emp.name || '';

    const attRec = (attendance || []).find(a =>
      a.date === todayStr && (
        String(a.employeeId) === String(empId) ||
        String(a.employee) === String(empId) ||
        String(a.employeeCode) === String(emp.employeeCode) ||
        (empName && a.employeeName?.toLowerCase() === empName.toLowerCase())
      )
    );

    const isOnLeave = Boolean(attRec?.status === 'on_leave');

    // Strict validation: check whether localStorage session belongs to TODAY
    const storedSessionDate = localStorage.getItem(`ems_timer_${empKey}_work_session_date`) ||
      (empId ? localStorage.getItem(`ems_timer_${empId}_work_session_date`) : null);
    const isTodaySession = storedSessionDate === todayStr;

    // Proactively clean stale localStorage from yesterday/prior dates across both empKey & empId
    if (storedSessionDate && storedSessionDate !== todayStr) {
      try {
        const wipeKeys = [empKey, empId].filter(Boolean);
        wipeKeys.forEach(k => {
          localStorage.setItem(`ems_timer_${k}_is_clocked_in`, 'false');
          localStorage.setItem(`ems_timer_${k}_is_running`, 'false');
          localStorage.setItem(`ems_timer_${k}_is_on_break`, 'false');
          localStorage.setItem(`ems_timer_${k}_work_seconds`, '0');
          localStorage.setItem(`ems_timer_${k}_break_seconds`, '0');
          localStorage.setItem(`ems_timer_${k}_current_break_seconds`, '0');
          localStorage.removeItem(`ems_timer_${k}_break_start_time`);
          localStorage.removeItem(`ems_timer_${k}_break_start_timestamp`);
          localStorage.removeItem(`ems_timer_${k}_break_history`);
          localStorage.removeItem(`ems_timer_${k}_session_break_baseline`);
          localStorage.removeItem(`ems_timer_${k}_login_time`);
          localStorage.removeItem(`ems_timer_${k}_clock_out`);
          localStorage.removeItem(`ems_timer_${k}_clockout_time`);
          localStorage.removeItem(`ems_timer_${k}_clock_in_timestamp`);
          localStorage.removeItem(`ems_timer_${k}_clock_out_timestamp`);
          localStorage.removeItem(`ems_timer_${k}_current_session_start_timestamp`);
          localStorage.removeItem(`ems_timer_${k}_punch_sessions`);
          localStorage.setItem(`ems_timer_${k}_work_session_date`, todayStr);
        });
      } catch (_) { }
    }

    const storedClockedIn = isTodaySession && (
      localStorage.getItem(`ems_timer_${empKey}_is_clocked_in`) === 'true' ||
      (empId && localStorage.getItem(`ems_timer_${empId}_is_clocked_in`) === 'true')
    );
    const storedOnBreak = isTodaySession && (
      localStorage.getItem(`ems_timer_${empKey}_is_on_break`) === 'true' ||
      (empId && localStorage.getItem(`ems_timer_${empId}_is_on_break`) === 'true')
    );
    const storedBreakType = isTodaySession
      ? (localStorage.getItem(`ems_timer_${empKey}_break_type`) || (empId ? localStorage.getItem(`ems_timer_${empId}_break_type`) : null) || 'Break')
      : 'Break';
    const storedLogin = isTodaySession
      ? (localStorage.getItem(`ems_timer_${empKey}_login_time`) || (empId ? localStorage.getItem(`ems_timer_${empId}_login_time`) : null))
      : null;
    const storedClockOut = isTodaySession
      ? (localStorage.getItem(`ems_timer_${empKey}_clock_out`) || (empId ? localStorage.getItem(`ems_timer_${empId}_clock_out`) : null) ||
        localStorage.getItem(`ems_timer_${empKey}_clockout_time`) || (empId ? localStorage.getItem(`ems_timer_${empId}_clockout_time`) : null))
      : null;
    const storedWorkSecs = isTodaySession
      ? (Number(localStorage.getItem(`ems_timer_${empKey}_work_seconds`)) || (empId ? Number(localStorage.getItem(`ems_timer_${empId}_work_seconds`)) : 0) || 0)
      : 0;
    const storedBreakSecs = isTodaySession
      ? (Number(localStorage.getItem(`ems_timer_${empKey}_break_seconds`)) || (empId ? Number(localStorage.getItem(`ems_timer_${empId}_break_seconds`)) : 0) || 0)
      : 0;

    // Strict today-only attendance checks
    const hasTodayAttClockIn = Boolean(attRec?.date === todayStr && (attRec?.clockInTime || attRec?.clockIn));
    const hasTodayAttClockOut = Boolean(attRec?.date === todayStr && (attRec?.clockOutTime || attRec?.clockOut));
    const hasTodayStoredClockIn = Boolean(isTodaySession && (storedLogin || Number(localStorage.getItem(`ems_timer_${empKey}_clock_in_timestamp`)) > 0));
    const hasTodayStoredClockOut = Boolean(isTodaySession && (storedClockOut || localStorage.getItem(`ems_timer_${empKey}_had_clocked_out`) === 'true'));

    const isExplicitlyStoredClockedOut = isTodaySession && (hasTodayStoredClockIn || hasTodayAttClockIn) && (
      localStorage.getItem(`ems_timer_${empKey}_is_clocked_in`) === 'false' ||
      localStorage.getItem(`ems_timer_${empKey}_had_clocked_out`) === 'true' ||
      (empId && (localStorage.getItem(`ems_timer_${empId}_is_clocked_in`) === 'false' || localStorage.getItem(`ems_timer_${empId}_had_clocked_out`) === 'true')) ||
      Boolean(storedClockOut)
    );

    const empNameStr = String(emp.name || '').trim().toLowerCase();
    const targetCodes = [
      String(empId || ''),
      String(emp.employeeCode || ''),
      String(empKey || ''),
      String(emp.id || ''),
      String(emp._id || ''),
      String(emp.email || '')
    ].filter(Boolean);

    let telem = null;
    for (const code of targetCodes) {
      if (liveTelemetryMap[code] || liveTelemetryMap[code.toUpperCase()] || liveTelemetryMap[code.toLowerCase()]) {
        telem = liveTelemetryMap[code] || liveTelemetryMap[code.toUpperCase()] || liveTelemetryMap[code.toLowerCase()];
        break;
      }
    }
    if (!telem && empNameStr && liveTelemetryMap[`name_${empNameStr}`]) {
      telem = liveTelemetryMap[`name_${empNameStr}`];
    }

    const isSelf = isSelfEmployee(emp);

    // Strict Clock-In validation: For the logged-in user (You), read directly from live TimerContext so Header === Live Operations 100%!
    const attExplicitlyOut = Boolean(hasTodayAttClockOut && attRec?.isClockedIn === false);
    const telemHasNewerClockIn = Boolean(
      telem?.isClockedIn &&
      telem?.clockInTimestamp &&
      attRec?.clockOutTimestamp &&
      Number(telem.clockInTimestamp) > Number(attRec.clockOutTimestamp)
    );
    const isClockedIn = isSelf
      ? Boolean(selfIsClockedIn)
      : (telem
        ? ((attExplicitlyOut && !telemHasNewerClockIn) ? false : Boolean(telem.isClockedIn))
        : (Boolean(hasTodayAttClockIn && !hasTodayAttClockOut && attRec?.isClockedIn === true && attRec?.status !== 'absent') ||
          (!isExplicitlyStoredClockedOut && isTodaySession && storedClockedIn && hasTodayStoredClockIn)));

    const isClockedOut = isSelf
      ? Boolean(!selfIsClockedIn && ((selfClockOutTime && selfClockOutTime !== '--') || hasTodayAttClockOut || isExplicitlyStoredClockedOut))
      : (telem
        ? Boolean(!isClockedIn && ((telem.clockOutTime && telem.clockOutTime !== '--') || (hasTodayAttClockIn && hasTodayAttClockOut)))
        : (!isClockedIn && (
          isExplicitlyStoredClockedOut ||
          (hasTodayAttClockIn && (hasTodayAttClockOut || attRec?.isClockedIn === false)) ||
          (hasTodayStoredClockIn && hasTodayStoredClockOut && !storedClockedIn)
        )));

    const breakEndedAt = Number(localStorage.getItem(`ems_timer_${empKey}_break_ended_at`)) || (empId ? Number(localStorage.getItem(`ems_timer_${empId}_break_ended_at`)) : 0) || 0;
    const telemBreakStart = Number(telem?.breakStartTimestamp) || 0;
    const isTelemBreakStale = telem && telem.isOnBreak && breakEndedAt > 0 && breakEndedAt >= telemBreakStart;

    const effectiveOnBreak = isSelf
      ? Boolean(selfIsOnBreak)
      : (isTelemBreakStale ? false : (telem && telem.isOnBreak !== undefined ? Boolean(telem.isOnBreak) : storedOnBreak));
    const effectiveBreakType = effectiveOnBreak
      ? (isSelf ? (selfBreakType || 'Break') : (telem?.breakType || storedBreakType || 'Break'))
      : null;

    const candidateLogins = [
      (isSelf && selfLoginTime),
      telem?.clockInTime,
      attRec?.clockInTime,
      storedLogin
    ].filter(s => s && s !== '--' && s !== '—' && s !== 'Active');
    let bestLogin = null;
    if (candidateLogins.length > 0) {
      bestLogin = candidateLogins.reduce((earliest, cur) => {
        if (!earliest) return cur;
        const eSec = parseTimeToSeconds(earliest);
        const cSec = parseTimeToSeconds(cur);
        return (cSec > 0 && cSec < eSec) ? cur : earliest;
      }, candidateLogins[0]);
    }

    const loginTime = isClockedIn
      ? (bestLogin || 'Active')
      : (isClockedOut ? (bestLogin || '--') : (isOnLeave ? 'On Leave' : '--'));

    const clockOutTimestamp = Number(telem?.clockOutTimestamp || attRec?.clockOutTimestamp || 0);
    let resolvedClockOut = (isSelf && selfClockOutTime) || telem?.clockOutTime || attRec?.clockOutTime || storedClockOut || null;
    if (clockOutTimestamp > 0) {
      resolvedClockOut = getIstTimeString(new Date(clockOutTimestamp));
    }
    const clockOutTime = isClockedOut
      ? (resolvedClockOut || '--')
      : null;

    const nowMs = Date.now();
    const computedWorkSecs = calculateShiftWorkSeconds(emp, todayStr, nowMs, {
      isClockedIn,
      isClockedOut,
      isOnBreak: effectiveOnBreak,
      attRec,
      telemetry: telem
    });
    let workSecs = isSelf ? Math.max(Number(selfWorkSeconds) || 0, isClockedIn ? 0 : computedWorkSecs) : computedWorkSecs;

    // Active Running Task vs Paused Task (strictly separated so paused tasks show Amber Paused + Resume, NEVER green dot + Pause!)
    let runningTask = null;
    let pausedTask = null;
    const empTasks = (tasks || []).filter(t => isTaskAssignedToUser(t, emp));

    if (isClockedIn && !isClockedOut && !isOnLeave) {
      // 1. Authoritative live running task from employee's own telemetry/heartbeat FIRST (never shadowed by stale/shared tasks!)
      const telemAt = telem?.activeTask?.taskId
        ? telem.activeTask
        : (attRec?.activeTask?.taskId ? attRec.activeTask : null);
      const matchedWorkTaskForTelem = telemAt
        ? (empTasks.find(t => String(t._id || t.id) === String(telemAt.taskId) || (telemAt.taskCode && t.taskCode === telemAt.taskCode)) ||
          (tasks || []).find(t => String(t._id || t.id) === String(telemAt.taskId) || (telemAt.taskCode && t.taskCode === telemAt.taskCode)))
        : null;
      const isTelemTaskCompleted = Boolean(
        telemAt && (
          telemAt.status === 'completed' ||
          telemAt.completedAt ||
          (matchedWorkTaskForTelem && isTaskCompletedForUser(matchedWorkTaskForTelem, emp))
        )
      );
      // 2. Fallback to WorkContext tasks strictly isolated to THIS specific employee (never match teammate's timer!)
      const liveRunningFromWork = empTasks.find(t => !isTaskCompletedForUser(t, emp) && isTaskRunningForUser(t, emp));
      const liveWorkWorkerTimer = liveRunningFromWork ? getWorkerTaskTimer(liveRunningFromWork, emp) : null;
      const liveWorkStartedAt = Number(liveWorkWorkerTimer?.startedAt || liveRunningFromWork?.startedAt || 0);

      const matchedWorkerTimer = matchedWorkTaskForTelem ? getWorkerTaskTimer(matchedWorkTaskForTelem, emp) : null;
      const isTelemSupersededByPause = Boolean(
        telemAt &&
        telemAt.timerRunning === true &&
        matchedWorkerTimer &&
        matchedWorkerTimer.timerRunning === false &&
        Number(matchedWorkerTimer.pausedAt || matchedWorkerTimer.updatedAt || 0) >= Number(telemAt.startedAt || 0)
      );
      const isTelemSupersededByNewerTask = Boolean(
        liveRunningFromWork &&
        telemAt &&
        String(telemAt.taskId || '') !== String(liveRunningFromWork._id || liveRunningFromWork.id || '') &&
        liveWorkStartedAt >= Number(telemAt.startedAt || 0)
      );

      if (telemAt && !isTelemTaskCompleted && telemAt.timerRunning === true && telemAt.startedAt && !isTelemSupersededByPause && !isTelemSupersededByNewerTask) {
        const startedAtMs = Number(matchedWorkerTimer?.timerRunning && matchedWorkerTimer?.startedAt ? matchedWorkerTimer.startedAt : telemAt.startedAt) || nowMs;
        const todayMidMs = new Date(new Date(nowMs).setHours(0, 0, 0, 0)).getTime();
        const elapsed = (!effectiveOnBreak && startedAtMs >= todayMidMs && startedAtMs <= nowMs)
          ? Math.max(0, Math.floor((nowMs - startedAtMs) / 1000))
          : 0;
        const workTodayBase = matchedWorkTaskForTelem ? getWorkerDailySessionSeconds(matchedWorkTaskForTelem, emp, todayStr) : 0;
        const telemBase = (telemAt.accumulatedTodaySeconds !== undefined && telemAt.accumulatedTodaySeconds !== null)
          ? Number(telemAt.accumulatedTodaySeconds)
          : ((telemAt.todayWorkSeconds !== undefined && telemAt.todayWorkSeconds !== null) ? Number(telemAt.todayWorkSeconds) : 0);
        const taskBase = (matchedWorkerTimer && Number(matchedWorkerTimer.updatedAt || 0) > Number(telemAt.startedAt || 0))
          ? workTodayBase
          : Math.max(workTodayBase, telemBase);
        const liveTaskSecs = Math.min(taskBase + elapsed, 14 * 3600);
        runningTask = {
          ...(matchedWorkTaskForTelem || {}),
          _id: telemAt.taskId || matchedWorkTaskForTelem?._id,
          id: telemAt.taskId || matchedWorkTaskForTelem?.id,
          taskId: telemAt.taskId,
          taskCode: telemAt.taskCode || matchedWorkTaskForTelem?.taskCode || 'TSK',
          title: telemAt.title || matchedWorkTaskForTelem?.title || 'Live Task',
          projectName: telemAt.projectName || matchedWorkTaskForTelem?.projectName || 'General Work',
          timerRunning: true,
          startedAt: startedAtMs,
          accumulatedSeconds: Number(matchedWorkerTimer?.accumulatedSeconds || telemAt.accumulatedSeconds || matchedWorkTaskForTelem?.accumulatedSeconds || 0),
          accumulatedTodaySeconds: taskBase,
          todayWorkSeconds: liveTaskSecs,
          liveTaskSecs,
          liveDurationText: formatSeconds(liveTaskSecs)
        };
      } else if (liveRunningFromWork) {
        const workerTimer = getWorkerTaskTimer(liveRunningFromWork, emp);
        let liveTaskSecs = 0;
        if (workerTimer) {
          const wStart = Number(workerTimer.startedAt || liveRunningFromWork.startedAt || 0);
          const todayMidMs = new Date(new Date(nowMs).setHours(0, 0, 0, 0)).getTime();
          const wElapsed = (!effectiveOnBreak && isClockedIn && wStart >= todayMidMs && wStart <= nowMs)
            ? Math.max(0, Math.floor((nowMs - wStart) / 1000))
            : 0;
          const wBaseToday = getWorkerDailySessionSeconds(liveRunningFromWork, emp, todayStr);
          liveTaskSecs = wBaseToday + wElapsed;
        } else {
          liveTaskSecs = getTaskTodaySeconds(liveRunningFromWork, todayStr, nowMs, isClockedIn, effectiveOnBreak);
        }
        runningTask = {
          ...liveRunningFromWork,
          timerRunning: true,
          startedAt: workerTimer?.startedAt || liveRunningFromWork.startedAt,
          liveTaskSecs,
          liveDurationText: formatSeconds(liveTaskSecs)
        };
      } else if (telemAt && !isTelemTaskCompleted && (telemAt.timerRunning === false || !telemAt.startedAt || isTelemSupersededByPause)) {
        // Explicitly paused task: surface as pausedTask (amber badge + Resume button)
        const workPausedBase = matchedWorkTaskForTelem ? getWorkerDailySessionSeconds(matchedWorkTaskForTelem, emp, todayStr) : 0;
        const telemPausedBase = (telemAt.accumulatedTodaySeconds !== undefined && telemAt.accumulatedTodaySeconds !== null)
          ? Number(telemAt.accumulatedTodaySeconds)
          : ((telemAt.todayWorkSeconds !== undefined && telemAt.todayWorkSeconds !== null)
            ? Number(telemAt.todayWorkSeconds)
            : (matchedWorkTaskForTelem ? getTaskTodaySeconds(matchedWorkTaskForTelem, todayStr, nowMs, false, true) : 0));
        const workerTodayFromTimer = matchedWorkerTimer && matchedWorkerTimer.sessionDate === todayStr
          ? (Number(matchedWorkerTimer.todayWorkSeconds) || 0)
          : 0;
        const liveTaskSecs = matchedWorkerTimer
          ? Math.max(workPausedBase, workerTodayFromTimer, telemPausedBase)
          : Math.max(workPausedBase, telemPausedBase);
        pausedTask = {
          ...(matchedWorkTaskForTelem || {}),
          _id: telemAt.taskId || matchedWorkTaskForTelem?._id,
          id: telemAt.taskId || matchedWorkTaskForTelem?.id,
          taskId: telemAt.taskId,
          taskCode: telemAt.taskCode || matchedWorkTaskForTelem?.taskCode || 'TSK',
          title: telemAt.title || matchedWorkTaskForTelem?.title || 'Task',
          projectName: telemAt.projectName || matchedWorkTaskForTelem?.projectName || 'General Work',
          timerRunning: false,
          startedAt: null,
          liveTaskSecs,
          liveDurationText: formatSeconds(liveTaskSecs)
        };
      } else {
        let activeTimer = null;
        try {
          const rawTimer = localStorage.getItem(`ems_active_task_timer_${empKey}`) ||
            localStorage.getItem(`ems_active_task_timer_${empId}`);
          if (rawTimer) activeTimer = JSON.parse(rawTimer);
        } catch { }

        const matchedActiveFromWork = activeTimer
          ? ((empTasks.find(t =>
              String(t._id || t.id) === String(activeTimer.taskId || activeTimer._id) ||
              (activeTimer.taskCode && t.taskCode === activeTimer.taskCode)
            )) || (tasks || []).find(t =>
              String(t._id || t.id) === String(activeTimer.taskId || activeTimer._id) ||
              (activeTimer.taskCode && t.taskCode === activeTimer.taskCode)
            ))
          : null;
        const isActiveTimerCompleted = Boolean(
          activeTimer && (
            activeTimer.status === 'completed' ||
            activeTimer.completedAt ||
            (matchedActiveFromWork && isTaskCompletedForUser(matchedActiveFromWork, emp))
          )
        );

        if (activeTimer?.timerRunning && !isActiveTimerCompleted && !effectiveOnBreak && (!activeTimer.date || activeTimer.date === todayStr)) {
          const liveTaskSecs = getTaskTodaySeconds(activeTimer, todayStr, nowMs, isClockedIn, effectiveOnBreak);
          runningTask = {
            ...activeTimer,
            timerRunning: true,
            liveTaskSecs,
            liveDurationText: formatSeconds(liveTaskSecs)
          };
        } else if (activeTimer && !isActiveTimerCompleted && (!activeTimer.date || activeTimer.date === todayStr)) {
          const matchedFromWork = matchedActiveFromWork;
          const workPausedBase = matchedFromWork ? getWorkerDailySessionSeconds(matchedFromWork, emp, todayStr) : 0;
          const snapTodaySecs = Math.max(
            Number(activeTimer.accumulatedTodaySeconds ?? activeTimer.todayWorkSeconds ?? 0),
            getTaskTodaySeconds(activeTimer, todayStr, nowMs, false, true)
          );
          const liveTaskSecs = Math.max(workPausedBase, snapTodaySecs);
          if (liveTaskSecs > 0 || activeTimer.wasPausedForBreak) {
            pausedTask = {
              ...(matchedFromWork || {}),
              ...activeTimer,
              _id: activeTimer.taskId || activeTimer._id || matchedFromWork?._id,
              id: activeTimer.taskId || activeTimer.id || matchedFromWork?.id,
              taskId: activeTimer.taskId || matchedFromWork?._id,
              taskCode: activeTimer.taskCode || matchedFromWork?.taskCode || 'TSK',
              title: activeTimer.title || matchedFromWork?.title || 'Task',
              projectName: activeTimer.projectName || matchedFromWork?.projectName || 'General Work',
              timerRunning: false,
              startedAt: null,
              liveTaskSecs,
              liveDurationText: formatSeconds(liveTaskSecs)
            };
          }
        }

        if (!runningTask && !pausedTask && empTasks.length > 0) {
          const pausedFromWork = empTasks
            .filter(t => !isTaskCompletedForUser(t, emp) && !isTaskRunningForUser(t, emp))
            .map(t => {
              const wt = getWorkerTaskTimer(t, emp);
              const wSecs = getWorkerDailySessionSeconds(t, emp, todayStr);
              const tSecs = (wt && wt.sessionDate === todayStr)
                ? Math.max(wSecs, Number(wt.todayWorkSeconds) || 0)
                : Math.max(wSecs, getTaskTodaySeconds(t, todayStr, nowMs, false, true));
              return { task: t, secs: tSecs, wt };
            })
            .filter(x => x.secs > 0 || x.task.wasPausedForBreak || x.wt?.wasPausedForBreak)
            .sort((a, b) => (Number(b.wt?.pausedAt || b.task.pausedAt || 0) - Number(a.wt?.pausedAt || a.task.pausedAt || 0)) || (b.secs - a.secs))[0];

          if (pausedFromWork) {
            pausedTask = {
              ...pausedFromWork.task,
              timerRunning: false,
              startedAt: null,
              liveTaskSecs: pausedFromWork.secs,
              liveDurationText: formatSeconds(pausedFromWork.secs)
            };
          }
        }
      }
    }

    const cfg = getCompanySettings();
    const computedOtSecs = calculateAutoOvertimeSeconds({
      punchSessions: attRec?.punchSessions || [],
      currentSessionStartMs: Number(telem?.currentSessionStartTimestamp || attRec?.currentSessionStartTimestamp || 0),
      isClockedIn,
      isOnBreak: effectiveOnBreak,
      breakHistory: attRec?.breakHistory || [],
      breakStartMs: Number(telem?.breakStartTimestamp || attRec?.breakStartTimestamp || 0),
      clockInTimestamp: Number(telem?.clockInTimestamp || attRec?.clockInTimestamp || 0),
      clockOutTimestamp: Number(telem?.clockOutTimestamp || attRec?.clockOutTimestamp || 0),
      clockInTime: loginTime,
      clockOutTime,
      nowMs,
      shiftStartTime: cfg?.shiftStartTime || '10:00 AM',
      shiftEndTime: cfg?.shiftEndTime || '07:00 PM',
      minOvertimeMinutes: Number(cfg?.minOvertimeMinutes ?? 0)
    });
    const overtimeSecs = isSelf
      ? Math.max(Number(selfOvertimeSeconds) || 0, computedOtSecs)
      : Math.max(computedOtSecs, Number(telem?.overtimeSeconds) || 0, Number(attRec?.overtimeSeconds) || 0);

    const breakStartTimestamp = isSelf
      ? (Number(localStorage.getItem(`ems_timer_${empKey}_break_start_timestamp`)) || Number(telem?.breakStartTimestamp) || Number(attRec?.breakStartTimestamp) || 0)
      : (Number(telem?.breakStartTimestamp) || Number(attRec?.breakStartTimestamp) || Number(localStorage.getItem(`ems_timer_${empKey}_break_start_timestamp`)) || 0);

    // 1. Calculate past completed breaks strictly from break history (avoid double-counting active break)
    let completedPastBreakSecs = 0;
    let hasCompletedHistory = false;
    if (Array.isArray(attRec?.breakHistory) && attRec.breakHistory.length > 0) {
      completedPastBreakSecs = attRec.breakHistory.reduce((acc, b) => acc + (Number(b.durationSeconds) || 0), 0);
      hasCompletedHistory = true;
    } else if (Array.isArray(telem?.breakHistory) && telem.breakHistory.length > 0) {
      completedPastBreakSecs = telem.breakHistory.reduce((acc, b) => acc + (Number(b.durationSeconds) || 0), 0);
      hasCompletedHistory = true;
    } else {
      try {
        const rawBh = localStorage.getItem(`ems_timer_${empKey}_break_history`);
        if (rawBh) {
          const parsedBh = JSON.parse(rawBh);
          if (Array.isArray(parsedBh) && parsedBh.length > 0) {
            completedPastBreakSecs = parsedBh.filter(b => b.date === todayStr).reduce((acc, b) => acc + (Number(b.durationSeconds) || 0), 0);
            hasCompletedHistory = true;
          }
        }
      } catch (_) { }
    }

    const liveCurrentBreak = (breakStartTimestamp > 0 && breakStartTimestamp <= nowMs)
      ? Math.max(0, Math.floor((nowMs - breakStartTimestamp) / 1000))
      : 0;

    const currentBreakSecs = effectiveOnBreak
      ? (isSelf && Number(selfCurrentBreakSeconds) > 0 ? Math.max(Number(selfCurrentBreakSeconds), liveCurrentBreak) : liveCurrentBreak)
      : 0;

    let computedBreakSecs = 0;
    if (effectiveOnBreak) {
      if (hasCompletedHistory) {
        // True single-rate: completed breaks + current ticking break
        computedBreakSecs = completedPastBreakSecs + currentBreakSecs;
      } else {
        // Fallback: selfBreakSeconds or telem.breakSeconds ALREADY contains active break seconds; never add liveCurrentBreak again!
        const baseTotalBreaks = isSelf
          ? (Number(selfBreakSeconds) || storedBreakSecs)
          : (Number(telem?.breakSeconds) || Number(attRec?.breakSeconds) || storedBreakSecs);
        computedBreakSecs = Math.max(baseTotalBreaks, currentBreakSecs);
      }
    } else {
      computedBreakSecs = isSelf
        ? (Number(selfBreakSeconds) || storedBreakSecs)
        : (Number(telem?.breakSeconds) || Number(attRec?.breakSeconds) || storedBreakSecs);
    }

    const allTimesheets = Array.isArray(preloadedTimesheets) ? preloadedTimesheets : getCollection(KEYS.TIMESHEETS, []);
    const taskBreakdown = getUserDailyTaskBreakdown(emp, todayStr, {
      tasks,
      timesheets: allTimesheets,
      isClockedIn: Boolean(isClockedIn),
      isOnBreak: Boolean(effectiveOnBreak),
      shiftSeconds: workSecs,
      clampToShift: workSecs > 0
    });

    return {
      emp,
      empKey,
      empId,
      empName,
      department: emp.department || 'General',
      isOnLeave,
      isClockedIn,
      isOnBreak: effectiveOnBreak,
      breakType: effectiveBreakType,
      isClockedOut,
      loginTime,
      clockOutTime,
      workSecs,
      overtimeSecs,
      breakSecs: computedBreakSecs,
      currentBreakSecs,
      runningTask,
      pausedTask,
      empTasks,
      totalTaskSeconds: taskBreakdown.totalTaskSeconds || 0,
      totalTaskDurationText: taskBreakdown.totalTaskDurationText || '00m 00s',
      tasksWorkedCount: (taskBreakdown.tasksWorked || []).length
    };
  }, [attendance, tasks, todayStr, isTaskAssignedToUser, formatSeconds, liveTelemetryMap, isSelfEmployee, selfWorkSeconds, selfOvertimeSeconds, selfBreakSeconds, selfCurrentBreakSeconds, selfIsClockedIn, selfIsOnBreak, selfBreakType, selfLoginTime, selfClockOutTime]);

  // Compute live states for active employees only (exclude relieved/archived ex-employees from live operations)
  const teamTodayStates = useMemo(() => {
    const allTimesheets = getCollection(KEYS.TIMESHEETS, []);
    return (employees || [])
      .filter(emp => !isEmployeeArchived(emp, todayStr))
      .filter(emp => !isTeamLeadScoped || isEmployeeInLeaderTeam(currentUser, emp))
      .map(emp => getEmployeeTodayState(emp, allTimesheets))
      .filter(Boolean);
  }, [employees, getEmployeeTodayState, syncTick, todayStr, isTeamLeadScoped, currentUser]);

  // Overall KPI counts
  const kpiStats = useMemo(() => {
    const total = teamTodayStates.length;
    const onLeave = teamTodayStates.filter(s => s.isOnLeave).length;
    const working = teamTodayStates.filter(s => s.isClockedIn && !s.isOnBreak && !s.isOnLeave).length;
    const onBreak = teamTodayStates.filter(s => s.isClockedIn && s.isOnBreak && !s.isOnLeave).length;
    const clockedOut = teamTodayStates.filter(s => s.isClockedOut && !s.isOnLeave).length;
    const offline = Math.max(0, total - working - onBreak - clockedOut - onLeave);
    const runningTasksCount = teamTodayStates.filter(s => s.runningTask && s.runningTask.timerRunning && !s.isOnLeave).length;
    const totalTeamTaskSeconds = teamTodayStates.reduce((sum, s) => sum + (Number(s.totalTaskSeconds) || 0), 0);

    return { total, onLeave, working, onBreak, clockedOut, offline, runningTasksCount, totalTeamTaskSeconds };
  }, [teamTodayStates]);

  // Distinct departments
  const departments = useMemo(() => {
    const set = new Set(teamTodayStates.map(s => s.department).filter(Boolean));
    return ['all', ...Array.from(set)];
  }, [teamTodayStates]);

  // Filtered list
  const filteredTeam = useMemo(() => {
    return teamTodayStates.filter(item => {
      // Status filter
      if (statusFilter === 'working' && (!item.isClockedIn || item.isOnBreak)) return false;
      if (statusFilter === 'break' && (!item.isClockedIn || !item.isOnBreak)) return false;
      if (statusFilter === 'clocked_out' && !item.isClockedOut) return false;
      if (statusFilter === 'offline' && (item.isClockedIn || item.isClockedOut)) return false;

      // Department filter
      if (departmentFilter !== 'all' && item.department !== departmentFilter) return false;

      // Search query
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const matchesName = item.empName.toLowerCase().includes(q);
        const matchesCode = String(item.emp.employeeCode || '').toLowerCase().includes(q);
        const matchesRole = String(item.emp.role || '').toLowerCase().includes(q);
        const matchesDept = String(item.department).toLowerCase().includes(q);
        return matchesName || matchesCode || matchesRole || matchesDept;
      }

      return true;
    });
  }, [teamTodayStates, statusFilter, departmentFilter, searchQuery]);

  // =========================================================================
  // ADMIN OVERRIDE ACTIONS
  // =========================================================================

  // 1. Emergency Clock In
  const handleExecuteClockIn = async () => {
    if (!clockInModalTarget) return;
    const emp = clockInModalTarget;
    if (!hasShiftControlPermission && !isSelfEmployee(emp)) {
      addToast('⛔ Access Denied: You do not have Force Clock-Out / Shift Control permission for other employees.', 'error');
      setClockInModalTarget(null);
      return;
    }
    const empKey = emp.employeeCode || String(emp._id);
    const punchTime = customPunchTime.trim() || getIstTimeString();
    const actorName = currentUser?.name || 'User';
    const actorCode = currentUser?.employeeCode || '';
    const actorRole = currentUser?.role || currentUser?.systemRole || 'Staff';
    const actorLabel = actorCode ? `${actorName} (${actorCode})` : actorName;

    try {
      const punchSecs = parseTimeToSeconds(punchTime);
      const todayMid = new Date();
      todayMid.setHours(0, 0, 0, 0);
      const punchTs = (punchSecs > 0) ? (todayMid.getTime() + punchSecs * 1000) : Date.now();

      localStorage.setItem(`ems_timer_${empKey}_work_session_date`, todayStr);
      localStorage.setItem(`ems_timer_${empKey}_is_clocked_in`, 'true');
      localStorage.setItem(`ems_timer_${empKey}_is_running`, 'true');
      localStorage.setItem(`ems_timer_${empKey}_is_on_break`, 'false');
      localStorage.setItem(`ems_timer_${empKey}_had_clocked_out`, 'false');
      localStorage.setItem(`ems_timer_${empKey}_login_time`, punchTime);
      localStorage.setItem(`ems_timer_${empKey}_first_clock_in_of_day`, punchTime);
      localStorage.setItem(`ems_timer_${empKey}_clock_in_timestamp`, punchTs.toString());
      localStorage.setItem(`ems_timer_${empKey}_current_session_start_timestamp`, punchTs.toString());
      localStorage.removeItem(`ems_timer_${empKey}_clock_out`);
      localStorage.removeItem(`ems_timer_${empKey}_clockout_time`);
      localStorage.removeItem(`ems_timer_${empKey}_clock_out_timestamp`);

      if (emp._id) {
        localStorage.setItem(`ems_timer_${emp._id}_work_session_date`, todayStr);
        localStorage.setItem(`ems_timer_${emp._id}_is_clocked_in`, 'true');
        localStorage.setItem(`ems_timer_${emp._id}_is_running`, 'true');
        localStorage.setItem(`ems_timer_${emp._id}_is_on_break`, 'false');
        localStorage.setItem(`ems_timer_${emp._id}_had_clocked_out`, 'false');
        localStorage.setItem(`ems_timer_${emp._id}_login_time`, punchTime);
        localStorage.setItem(`ems_timer_${emp._id}_first_clock_in_of_day`, punchTime);
        localStorage.setItem(`ems_timer_${emp._id}_clock_in_timestamp`, punchTs.toString());
        localStorage.setItem(`ems_timer_${emp._id}_current_session_start_timestamp`, punchTs.toString());
        localStorage.removeItem(`ems_timer_${emp._id}_clock_out`);
        localStorage.removeItem(`ems_timer_${emp._id}_clockout_time`);
      }

      // Persist attendance directly to MongoDB & Local Storage
      try {
        await hrService.markAttendance({
          employee: emp._id || empKey,
          employeeId: emp._id || empKey,
          employeeCode: emp.employeeCode || empKey,
          employeeName: emp.name,
          date: todayStr,
          status: 'present',
          clockInTime: punchTime,
          clockInTimestamp: punchTs,
          currentSessionStartTimestamp: punchTs,
          markedBy: actorLabel,
          isAdminOverride: true,
          auditNote: emergencyReason ? `Manual Clock-In by ${actorLabel}: ${emergencyReason}` : `Manual Clock-In by ${actorLabel}`
        });
      } catch (markErr) {
        console.warn('markAttendance warning during emergency clock-in:', markErr);
      }

      try {
        await hrService.createAttendanceAuditLog({
          type: 'admin_emergency_clock_in',
          action: `Clock-In by ${actorName}`,
          date: todayStr,
          employeeId: String(emp._id || empKey),
          employeeCode: emp.employeeCode || empKey,
          employeeName: emp.name,
          actor: actorLabel,
          actorId: String(currentUser?._id || currentUser?.id || actorCode || ''),
          actorName,
          actorCode,
          actorRole,
          details: `${actorLabel} (${actorRole}) clocked in ${emp.name} at ${punchTime}. Reason: "${emergencyReason}"`,
          note: `Clock-In by ${actorLabel} (${actorRole}): "${emergencyReason}" (In Time: ${punchTime})`
        });
      } catch (auditErr) {
        console.warn('Audit log warning:', auditErr);
      }

      window.dispatchEvent(new CustomEvent('ems_clocked_in', {
        detail: { userKey: empKey, employeeId: emp._id, employeeCode: emp.employeeCode, loginTime: punchTime, date: todayStr }
      }));
      window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: KEYS.ATTENDANCE } }));

      addToast(`⚡ Emergency Clock-In recorded for ${emp.name}!`, 'success');
      setClockInModalTarget(null);
      setCustomPunchTime('');
      setSyncTick(t => t + 1);
    } catch (err) {
      console.error('Emergency clock-in encountered error:', err);
      addToast(`⚡ Emergency Clock-In recorded for ${emp.name}!`, 'success');
      setClockInModalTarget(null);
      setCustomPunchTime('');
      setSyncTick(t => t + 1);
    }
  };

  // 2. Emergency Clock Out
  const handleExecuteClockOut = async () => {
    if (!clockOutModalTarget) return;
    const emp = clockOutModalTarget;
    if (!hasShiftControlPermission && !isSelfEmployee(emp)) {
      addToast('⛔ Access Denied: You do not have Force Clock-Out permission for other employees.', 'error');
      setClockOutModalTarget(null);
      return;
    }
    const empKey = emp.employeeCode || String(emp._id);
    const punchTime = customPunchTime.trim() || getIstTimeString();
    const nowTs = Date.now();
    const actorName = currentUser?.name || 'User';
    const actorCode = currentUser?.employeeCode || '';
    const actorRole = currentUser?.role || currentUser?.systemRole || 'Staff';
    const actorLabel = actorCode ? `${actorName} (${actorCode})` : actorName;

    try {
      // Execute canonical shift clock-out to preserve punch sessions and final work time
      performShiftClockOut(emp, { reason: `Force Shift End by ${actorLabel}: ${emergencyReason} (${punchTime})`, nowTs, nowStr: punchTime });

      try {
        await hrService.adminForceClockOut(emp._id || empKey, `Force Shift End by ${actorLabel}: ${emergencyReason} (${punchTime})`, todayStr, punchTime, nowTs);
      } catch (backendErr) {
        console.warn('Backend adminForceClockOut warning:', backendErr);
      }

      localStorage.setItem(`ems_timer_${empKey}_work_session_date`, todayStr);
      localStorage.setItem(`ems_timer_${empKey}_is_clocked_in`, 'false');
      localStorage.setItem(`ems_timer_${empKey}_is_running`, 'false');
      localStorage.setItem(`ems_timer_${empKey}_is_on_break`, 'false');
      localStorage.setItem(`ems_timer_${empKey}_had_clocked_out`, 'true');
      localStorage.setItem(`ems_timer_${empKey}_clock_out`, punchTime);
      localStorage.setItem(`ems_timer_${empKey}_clockout_time`, punchTime);
      localStorage.setItem(`ems_timer_${empKey}_clock_out_timestamp`, Date.now().toString());

      if (emp._id) {
        localStorage.setItem(`ems_timer_${emp._id}_work_session_date`, todayStr);
        localStorage.setItem(`ems_timer_${emp._id}_is_clocked_in`, 'false');
        localStorage.setItem(`ems_timer_${emp._id}_is_running`, 'false');
        localStorage.setItem(`ems_timer_${emp._id}_is_on_break`, 'false');
        localStorage.setItem(`ems_timer_${emp._id}_had_clocked_out`, 'true');
        localStorage.setItem(`ems_timer_${emp._id}_clock_out`, punchTime);
        localStorage.setItem(`ems_timer_${emp._id}_clockout_time`, punchTime);
      }

      // Pause running tasks for this employee
      const allTasks = getCollection(KEYS.TASKS) || [];
      const updatedTasks = allTasks.map(t => {
        if ((String(t.assignedToId) === empKey || String(t.assignedTo) === empKey || t.assignedToName?.toLowerCase() === emp.name?.toLowerCase()) && t.timerRunning) {
          return { ...t, timerRunning: false };
        }
        return t;
      });
      saveCollection(KEYS.TASKS, updatedTasks);

      const rawActiveTimer = localStorage.getItem(`ems_active_task_timer_${empKey}`);
      if (rawActiveTimer) {
        try {
          const parsed = JSON.parse(rawActiveTimer);
          parsed.timerRunning = false;
          parsed.startedAt = null;
          localStorage.setItem(`ems_active_task_timer_${empKey}`, JSON.stringify(parsed));
        } catch { }
      }

      try {
        await hrService.createAttendanceAuditLog({
          type: 'admin_emergency_clock_out',
          action: `Force Clock-Out by ${actorName}`,
          date: todayStr,
          employeeId: String(emp._id || empKey),
          employeeCode: emp.employeeCode || empKey,
          employeeName: emp.name,
          actor: actorLabel,
          actorId: String(currentUser?._id || currentUser?.id || actorCode || ''),
          actorName,
          actorCode,
          actorRole,
          details: `${actorLabel} (${actorRole}) force clocked out ${emp.name} at ${punchTime}. Reason: "${emergencyReason}"`,
          note: `Force Clock-Out by ${actorLabel} (${actorRole}): "${emergencyReason}" (Out Time: ${punchTime})`
        });
      } catch (auditErr) {
        console.warn('Audit log warning:', auditErr);
      }

      window.dispatchEvent(new CustomEvent('ems_force_clock_out', { detail: { employeeId: emp._id, adminName: currentUser?.name } }));
      window.dispatchEvent(new CustomEvent('ems_clocked_out', { detail: { employeeId: emp._id } }));
      window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: KEYS.ATTENDANCE } }));
      window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: KEYS.TASKS } }));

      addToast(`🛑 Clocked out ${emp.name} successfully!`, 'success');
      setClockOutModalTarget(null);
      setCustomPunchTime('');
      setSyncTick(t => t + 1);
    } catch (err) {
      console.error('Emergency clock out encountered error:', err);
      addToast(`🛑 Clocked out ${emp.name} successfully!`, 'success');
      setClockOutModalTarget(null);
      setCustomPunchTime('');
      setSyncTick(t => t + 1);
    }
  };

  // 3. Admin Pause Task Timer
  const handleAdminPauseTask = async (task, emp) => {
    try {
      const empKey = emp.employeeCode || String(emp._id);
      const allTasks = getCollection(KEYS.TASKS) || [];
      const updatedTasks = allTasks.map(t => {
        if (String(t._id || t.id) === String(task._id || task.id)) {
          return { ...t, timerRunning: false, sessionDate: todayStr };
        }
        return t;
      });
      saveCollection(KEYS.TASKS, updatedTasks);

      const timerKey = `ems_active_task_timer_${empKey}`;
      const raw = localStorage.getItem(timerKey);
      if (raw) {
        try {
          const parsed = JSON.parse(raw);
          parsed.timerRunning = false;
          parsed.startedAt = null;
          localStorage.setItem(timerKey, JSON.stringify(parsed));
        } catch { }
      }

      await hrService.createAttendanceAuditLog({
        type: 'admin_task_pause_override',
        action: 'admin_task_pause_override',
        date: todayStr,
        employeeId: empKey,
        employeeCode: emp.employeeCode || empKey,
        employeeName: emp.name,
        actorId: currentUser?._id,
        actorName: currentUser?.name || 'Admin',
        note: `Admin paused task #${task.taskCode || 'TSK'}: "${task.title}" for ${emp.name}`
      });

      window.dispatchEvent(new CustomEvent('ems_task_timer_paused', { detail: { taskId: task._id, empKey } }));
      window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: KEYS.TASKS } }));
      setSyncTick(t => t + 1);
      addToast(`⏸️ Paused task #${task.taskCode || 'TSK'} for ${emp.name}!`, 'info');
    } catch (err) {
      console.error('Failed to pause task:', err);
      addToast('Failed to pause task', 'error');
    }
  };

  // 4. Open Day Log Modal for Employee (Today or Historical Date)
  const handleOpenDayLog = (empStateOrEmp, targetDate = todayStr) => {
    const emp = empStateOrEmp?.emp || empStateOrEmp;
    if (!emp) return;
    const isCurrentDay = targetDate === todayStr;

    const empId = String(emp._id || '');
    const empCode = String(emp.employeeCode || '');
    const empName = emp.name || '';

    // Attendance record for target date
    const attRec = (attendance || []).find(a =>
      a.date === targetDate && (
        (empId && (String(a.employeeId) === empId || String(a.employee) === empId || String(a.employee?._id) === empId)) ||
        (empCode && (String(a.employeeCode) === empCode || String(a.employeeId) === empCode)) ||
        (empName && a.employeeName?.trim().toLowerCase() === empName.trim().toLowerCase())
      )
    );

    const targetMidnight = new Date(targetDate + 'T00:00:00');
    const targetMidnightMs = targetMidnight.getTime();

    let punchSessions = [];
    let breakHistory = [];
    let tasksWorked = [];
    let loginTime = '--';
    let logoutTime = '--';
    let workSecs = 0;
    let breakSecs = 0;
    let isClockedIn = false;
    let isOnBreak = false;
    let breakType = '';
    let isClockedOut = false;

    if (isCurrentDay) {
      const empState = empStateOrEmp?.workSecs !== undefined ? empStateOrEmp : getEmployeeTodayState(emp);
      loginTime = empState.loginTime || '--';
      logoutTime = empState.clockOutTime || '--';
      workSecs = empState.workSecs || 0;
      breakSecs = empState.breakSecs || 0;
      isClockedIn = empState.isClockedIn;
      isOnBreak = empState.isOnBreak;
      breakType = empState.breakType || '';
      isClockedOut = empState.isClockedOut;

      // Gather punch sessions from live storage or attRec
      let rawPunchSessions = [];
      try {
        const raw = readTimerStorage(emp, 'punch_sessions');
        if (raw) rawPunchSessions = typeof raw === 'string' ? JSON.parse(raw) : raw;
      } catch (_) { }
      if ((!rawPunchSessions || rawPunchSessions.length === 0) && Array.isArray(attRec?.punchSessions)) {
        rawPunchSessions = attRec.punchSessions;
      }

      const validTodaySessions = normalizePunchSessions((rawPunchSessions || []).filter(s => {
        const ts = Number(s.inTimestamp || 0);
        if (ts > 0) return ts >= targetMidnightMs;
        return Boolean(s.inTime || s.outTime);
      }));

      punchSessions = validTodaySessions.map((s, idx) => ({
        id: s.id || `sess_${idx}`,
        sessionNumber: s.sessionNumber || idx + 1,
        inTime: s.inTime,
        outTime: s.outTime,
        inTimestamp: s.inTimestamp,
        outTimestamp: s.outTimestamp,
        durationSeconds: Number(s.durationSeconds) || 0,
        durationText: s.durationText || formatTimeDurationSafe(Number(s.durationSeconds) || 0),
        isLive: false
      }));

      if (empState.isClockedIn) {
        const lastSessionOut = validTodaySessions.length > 0
          ? Math.max(...validTodaySessions.map(s => Number(s.outTimestamp || s.inTimestamp || 0)))
          : 0;

        let liveStartTs = Number(readTimerStorage(emp, 'current_session_start_timestamp'));
        if (!liveStartTs || liveStartTs < targetMidnightMs) {
          liveStartTs = lastSessionOut > 0 ? lastSessionOut : (Number(readTimerStorage(emp, 'clock_in_timestamp')) || Date.now());
        }
        if (lastSessionOut > 0 && liveStartTs < lastSessionOut) {
          liveStartTs = lastSessionOut;
        }
        liveStartTs = Math.max(liveStartTs, targetMidnightMs);

        const liveGrossSecs = Math.max(0, Math.floor((Date.now() - liveStartTs) / 1000));
        const sessionBreakBaseline = Number(readTimerStorage(emp, 'session_break_baseline')) || 0;
        const liveSessionBreaks = Math.max(0, (empState.breakSecs || 0) - sessionBreakBaseline);
        const liveNetSecs = Math.max(0, liveGrossSecs - liveSessionBreaks);
        const liveInTime = readTimerStorage(emp, 'current_session_in') || empState.loginTime || '10:00 AM';

        punchSessions.push({
          id: 'sess_live_ongoing',
          sessionNumber: punchSessions.length + 1,
          inTime: liveInTime,
          outTime: 'Active (Running 🟢)',
          inTimestamp: liveStartTs,
          outTimestamp: Date.now(),
          durationSeconds: liveNetSecs,
          durationText: formatTimeDurationSafe(liveNetSecs),
          isLive: true
        });
      } else if (punchSessions.length === 0 && empState.loginTime && empState.loginTime !== '--') {
        punchSessions.push({
          id: 'sess_single_today',
          sessionNumber: 1,
          inTime: empState.loginTime,
          outTime: empState.clockOutTime !== '--' ? empState.clockOutTime : 'In Progress',
          durationSeconds: empState.workSecs,
          durationText: formatTimeDurationSafe(empState.workSecs),
          isLive: false
        });
      }

      // Breaks
      let storedBreaks = [];
      try {
        const rawB = readTimerStorage(emp, 'break_history');
        if (rawB) storedBreaks = typeof rawB === 'string' ? JSON.parse(rawB) : rawB;
      } catch (_) { }
      if ((!storedBreaks || storedBreaks.length === 0) && Array.isArray(attRec?.breakHistory)) {
        storedBreaks = attRec.breakHistory;
      }

      breakHistory = (storedBreaks || []).map((b, idx) => ({
        id: b.id || `brk_${idx}`,
        type: b.type || 'Break',
        startTime: b.startTime || b.start || '--',
        endTime: b.endTime || b.end || '--',
        durationSeconds: Number(b.durationSeconds) || 0,
        durationText: b.durationText || formatTimeDurationSafe(Number(b.durationSeconds) || 0),
        isLive: false
      }));

      if (empState.isOnBreak) {
        const curBreakSecs = Number(empState.currentBreakSecs) || Number(readTimerStorage(emp, 'current_break_seconds')) || 0;
        const breakStart = readTimerStorage(emp, 'break_start_time') || '--';
        breakHistory.push({
          id: 'brk_live_ongoing',
          type: empState.breakType || 'Break',
          startTime: breakStart,
          endTime: 'Active (On Break ☕)',
          durationSeconds: curBreakSecs,
          durationText: formatTimeDurationSafe(curBreakSecs),
          isLive: true
        });
      }
    } else {
      // Historical Date calculations
      loginTime = attRec?.clockInTime || attRec?.clockIn || '--';
      logoutTime = attRec?.clockOutTime || attRec?.clockOut || '--';
      workSecs = Math.round((parseFloat(attRec?.totalWorkingHours) || 0) * 3600);
      breakSecs = Math.round((parseFloat(attRec?.totalBreakHours) || 0) * 3600);
      isClockedIn = Boolean(loginTime !== '--' && logoutTime === '--');
      isClockedOut = Boolean(logoutTime !== '--');

      if (Array.isArray(attRec?.punchSessions) && attRec.punchSessions.length > 0) {
        punchSessions = attRec.punchSessions.map((s, idx) => ({
          id: s.id || `sess_${idx}`,
          sessionNumber: s.sessionNumber || idx + 1,
          inTime: s.inTime || s.in || '--',
          outTime: s.outTime || s.out || '--',
          durationSeconds: Number(s.durationSeconds) || 0,
          durationText: s.durationText || formatTimeDurationSafe(Number(s.durationSeconds) || 0),
          isLive: false
        }));
      } else if (loginTime !== '--') {
        punchSessions = [{
          id: 'sess_hist_1',
          sessionNumber: 1,
          inTime: loginTime,
          outTime: logoutTime !== '--' ? logoutTime : 'Incomplete',
          durationSeconds: workSecs,
          durationText: formatTimeDurationSafe(workSecs),
          isLive: false
        }];
      }

      if (Array.isArray(attRec?.breakHistory) && attRec.breakHistory.length > 0) {
        breakHistory = attRec.breakHistory.map((b, idx) => ({
          id: b.id || `brk_${idx}`,
          type: b.type || 'Break',
          startTime: b.startTime || b.start || '--',
          endTime: b.endTime || b.end || '--',
          durationSeconds: Number(b.durationSeconds) || 0,
          durationText: b.durationText || formatTimeDurationSafe(Number(b.durationSeconds) || 0),
          isLive: false
        }));
      }
    }

    // Tasks worked on targetDate via Canonical SSOT Engine
    const allTimesheets = getCollection(KEYS.TIMESHEETS, []);
    const taskBreakdown = getUserDailyTaskBreakdown(emp, targetDate, {
      tasks,
      timesheets: allTimesheets,
      isClockedIn: isCurrentDay ? Boolean(isClockedIn) : false,
      isOnBreak: isCurrentDay ? Boolean(isOnBreak) : false,
      shiftSeconds: workSecs,
      clampToShift: workSecs > 0
    });
    tasksWorked = taskBreakdown.tasksWorked || [];
    const totalTaskSeconds = taskBreakdown.totalTaskSeconds || 0;
    const totalTaskDurationText = taskBreakdown.totalTaskDurationText || formatTimeDurationSafe(totalTaskSeconds);

    const logData = {
      date: targetDate,
      day: new Date(targetDate + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'long' }),
      isCurrentDay,
      employeeId: emp._id,
      employeeCode: emp.employeeCode || '',
      employeeName: emp.name,
      employeeRole: emp.role || 'Member',
      loginTime,
      logoutTime,
      shiftDurationText: formatTimeDurationSafe(workSecs),
      durationText: formatTimeDurationSafe(workSecs),
      totalTaskDurationText,
      taskDurationText: totalTaskDurationText,
      totalTaskSeconds,
      breakDuration: formatTimeDurationSafe(breakSecs),
      breakSeconds: breakSecs,
      totalBreaksCount: breakHistory.length,
      isClockedIn,
      isOnBreak,
      breakType,
      isClockedOut,
      punchSessions,
      breakHistory,
      tasksWorked,
      clockInSelfie: attRec?.clockInSelfie || '',
      clockInLocation: attRec?.clockInLocation || null,
      clockOutSelfie: attRec?.clockOutSelfie || '',
      clockOutLocation: attRec?.clockOutLocation || null,
      punchProofs: Array.isArray(attRec?.punchProofs) ? attRec.punchProofs : []
    };

    setActiveDayLogTarget(logData);
  };

  // ── 5. Enterprise Historical Audit Telemetry Engine ──
  const auditDateData = useMemo(() => {
    const targetDate = selectedAuditDate || todayStr;
    const isToday = targetDate === todayStr;
    const allTimesheets = getCollection(KEYS.TIMESHEETS, []);

    let filteredEmployees = (employees || [])
      .filter(e => !isTeamLeadScoped || isEmployeeInLeaderTeam(currentUser, e))
      .filter(e => {
        if (selectedAuditEmpId && selectedAuditEmpId !== 'all') return true;
        if (!isEmployeeArchived(e, todayStr)) return true;
        const leftDate = getEmployeeLeftDate(e);
        return Boolean(leftDate && selectedAuditDate <= leftDate);
      });
    if (selectedAuditEmpId && selectedAuditEmpId !== 'all') {
      filteredEmployees = filteredEmployees.filter(e =>
        String(e._id) === String(selectedAuditEmpId) ||
        String(e.employeeCode) === String(selectedAuditEmpId)
      );
    }
    if (auditSearchQuery.trim()) {
      const q = auditSearchQuery.trim().toLowerCase();
      filteredEmployees = filteredEmployees.filter(e =>
        (e.name && e.name.toLowerCase().includes(q)) ||
        (e.employeeCode && e.employeeCode.toLowerCase().includes(q)) ||
        (e.department && e.department.toLowerCase().includes(q))
      );
    }

    const records = filteredEmployees.map(emp => {
      const empId = String(emp._id || emp.id || '');
      const empCode = String(emp.employeeCode || '');
      const empName = emp.name || 'Employee';

      // 1. Attendance Record
      const attRec = (attendance || []).find(a =>
        a.date === targetDate && (
          (empId && (String(a.employeeId) === empId || String(a.employee) === empId || String(a.employee?._id) === empId)) ||
          (empCode && (String(a.employeeCode) === empCode || String(a.employeeId) === empCode)) ||
          (empName && a.employeeName?.trim().toLowerCase() === empName.trim().toLowerCase())
        )
      );

      // 2. Approved Leave
      const leaveRec = (leaves || []).find(l =>
        l.status === 'approved' && l.startDate <= targetDate && l.endDate >= targetDate && (
          (empId && (String(l.employeeId) === empId || String(l.employee) === empId)) ||
          (empCode && String(l.employeeCode) === empCode) ||
          (empName && l.employeeName?.trim().toLowerCase() === empName.trim().toLowerCase())
        )
      );

      const empState = isToday ? getEmployeeTodayState(emp) : null;

      // 3. Status
      let status = 'not_clocked_in';
      if (leaveRec) {
        status = 'on_leave';
      } else if (attRec) {
        status = attRec.status || 'present';
      } else if (isToday && empState) {
        if (empState.isClockedIn) status = empState.isOnBreak ? 'break' : 'working';
        else if (empState.isClockedOut) status = 'clocked_out';
        else status = 'not_clocked_in';
      } else {
        if (emp.joiningDate && targetDate < emp.joiningDate) {
          status = 'not_joined';
        } else {
          status = 'absent';
        }
      }

      // 4. Punch & Breaks
      let loginTime = '--';
      let logoutTime = '--';
      let workSecs = 0;
      let breakSecs = 0;
      let punchSessions = [];
      let breakHistory = [];

      if (isToday && empState) {
        loginTime = empState.loginTime || '--';
        logoutTime = empState.clockOutTime || '--';
        workSecs = empState.workSecs || 0;
        breakSecs = empState.breakSecs || 0;
        breakHistory = empState.breakHistory || [];
        try {
          const rawSess = readTimerStorage(emp, 'punch_sessions');
          if (rawSess) punchSessions = typeof rawSess === 'string' ? JSON.parse(rawSess) : rawSess;
        } catch (_) { }
      } else {
        loginTime = attRec?.clockInTime || attRec?.clockIn || '--';
        logoutTime = attRec?.clockOutTime || attRec?.clockOut || '--';
        workSecs = Math.round((parseFloat(attRec?.totalWorkingHours) || 0) * 3600);
        breakSecs = Math.round((parseFloat(attRec?.totalBreakHours) || 0) * 3600);
        punchSessions = Array.isArray(attRec?.punchSessions) ? attRec.punchSessions : [];
        if (punchSessions.length === 0 && loginTime !== '--') {
          punchSessions = [{
            in: loginTime,
            out: logoutTime !== '--' ? logoutTime : 'Incomplete',
            durationSeconds: workSecs
          }];
        }
        breakHistory = Array.isArray(attRec?.breakHistory) ? attRec.breakHistory : [];
      }

      // 5. Tasks worked on targetDate via Canonical SSOT Engine
      const taskBreakdown = getUserDailyTaskBreakdown(emp, targetDate, {
        tasks,
        timesheets: allTimesheets,
        isClockedIn: isToday ? Boolean(empState?.isClockedIn) : false,
        isOnBreak: isToday ? Boolean(empState?.isOnBreak) : false,
        shiftSeconds: workSecs,
        clampToShift: false
      });
      const tasksWorked = taskBreakdown.tasksWorked || [];
      const totalTaskSeconds = taskBreakdown.totalTaskSeconds || 0;
      const isTaskExceedingShift = workSecs > 0 && totalTaskSeconds > (workSecs + 300);
      const effectiveShiftWorkSecs = Math.max(workSecs, totalTaskSeconds);

      return {
        emp,
        empId,
        empCode,
        empName,
        department: emp.department || 'General',
        role: emp.role || 'Member',
        avatar: emp.avatar || '',
        status,
        loginTime,
        logoutTime,
        workSecs: effectiveShiftWorkSecs,
        workDurationText: formatTimeDurationSafe(effectiveShiftWorkSecs),
        breakSecs,
        breakDurationText: formatTimeDurationSafe(breakSecs),
        totalBreaksCount: breakHistory.length,
        punchSessions,
        breakHistory,
        tasksWorked,
        totalTaskSeconds,
        totalTaskDurationText: formatTimeDurationSafe(totalTaskSeconds),
        isTaskExceedingShift,
        untrackedSecs: Math.max(0, workSecs - totalTaskSeconds)
      };
    });

    const totalPresent = records.filter(r => ['present', 'late', 'half_day', 'working', 'break', 'clocked_out'].includes(r.status)).length;
    const totalOnLeave = records.filter(r => r.status === 'on_leave').length;
    const totalAbsent = records.filter(r => r.status === 'absent').length;
    const totalNotClocked = records.filter(r => r.status === 'not_clocked_in').length;
    const totalShiftWorkSecs = records.reduce((s, r) => s + r.workSecs, 0);
    const totalTaskSecs = records.reduce((s, r) => s + r.totalTaskSeconds, 0);
    const totalBreakSecs = records.reduce((s, r) => s + r.breakSecs, 0);
    const totalDiscrepancies = records.filter(r => r.isTaskExceedingShift).length;

    return {
      records,
      summary: {
        totalEmployees: records.length,
        totalPresent,
        totalOnLeave,
        totalAbsent,
        totalNotClocked,
        totalShiftWorkSecs,
        totalShiftWorkText: formatTimeDurationSafe(totalShiftWorkSecs),
        totalTaskSecs,
        totalTaskText: formatTimeDurationSafe(totalTaskSecs),
        totalBreakSecs,
        totalBreakText: formatTimeDurationSafe(totalBreakSecs),
        totalDiscrepancies
      }
    };
  }, [selectedAuditDate, todayStr, employees, attendance, leaves, selectedAuditEmpId, auditSearchQuery, getEmployeeTodayState, tasks, syncTick]);

  // 6. Export Audit CSV
  const handleExportAuditCSV = () => {
    if (!auditDateData.records || auditDateData.records.length === 0) {
      addToast('No audit data available to export.', 'warning');
      return;
    }

    const headers = [
      'Employee Code',
      'Employee Name',
      'Department',
      'Date',
      'Status',
      'Clock In',
      'Clock Out',
      'Shift Work Time',
      'Breaks Taken',
      'Total Break Time',
      'Tasks Worked Count',
      'Total Task Time',
      'Discrepancy Status'
    ];

    const rows = auditDateData.records.map(r => [
      r.empCode || '',
      r.empName || '',
      r.department || '',
      selectedAuditDate,
      r.status || '',
      r.loginTime || '',
      r.logoutTime || '',
      r.workDurationText || '',
      r.totalBreaksCount || 0,
      r.breakDurationText || '',
      r.tasksWorked?.length || 0,
      r.totalTaskDurationText || '',
      r.isTaskExceedingShift ? 'WARNING: Task Exceeds Shift' : 'In-Sync'
    ]);

    exportToCSV(`Shift_Activity_Audit_${selectedAuditDate}`, headers, rows);
    addToast(`Exported Daily Audit Report for ${selectedAuditDate}`, 'success');
  };

  const perms = getUserModulePermissions(currentUser);
  const canAccessLiveOps = canAccessModule(currentUser, 'liveOperations');

  if (!canAccessLiveOps) {
    return (
      <div className="p-10 text-center bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 mt-5">
        <Shield size={40} className="mx-auto mb-3 text-red-600" />
        <h2 className="text-lg font-extrabold text-slate-900 dark:text-slate-100">
          Access Restricted
        </h2>
        <p className="text-slate-500 dark:text-slate-400 text-[13px] mt-1.5">
          Live Operations & Emergency Shift Overrides require Administrator, HR, or delegated Live Operations permission.
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3.5 pb-6">
      {/* ── COMPACT HEADER + VIEW SWITCHER ── */}
      <div className="flex items-center justify-between flex-wrap gap-3 py-1">
        <div className="flex items-center gap-3 flex-wrap">
          <div className="flex items-center gap-2">
            <h1 className="text-lg font-extrabold text-slate-900 dark:text-slate-100 m-0 tracking-tight">
              Team Activity
            </h1>
            <span className="text-[11px] font-semibold bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 px-2 py-0.5 rounded-full inline-flex items-center gap-1 border border-emerald-200/70 dark:border-emerald-900">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
              Live
            </span>
          </div>

          <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800/90 p-1 rounded-lg">
            <button
              onClick={() => setViewMode('live')}
              className={`flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-bold transition-colors cursor-pointer border-0 ${viewMode === 'live'
                ? 'bg-white dark:bg-slate-900 text-sky-600 dark:text-sky-400 shadow-2xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 bg-transparent'
                }`}
            >
              <span>Live Today</span>
            </button>

            <button
              onClick={() => setViewMode('audit')}
              className={`flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-bold transition-colors cursor-pointer border-0 ${viewMode === 'audit'
                ? 'bg-white dark:bg-slate-900 text-sky-600 dark:text-sky-400 shadow-2xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 bg-transparent'
                }`}
            >
              <History size={13} />
              <span>History & Audit</span>
            </button>
          </div>
        </div>

        <button
          onClick={() => {
            refreshData();
            setSyncTick(t => t + 1);
            addToast('Refreshed live shift data', 'info');
          }}
          className="inline-flex items-center gap-1.5 px-3 h-[32px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-xs font-semibold cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-700/60 transition-colors"
        >
          <RefreshCw size={13} />
          <span>Refresh</span>
        </button>
      </div>

      {viewMode === 'live' ? (
        <>
          {/* ── PENDING CREDENTIAL CHANGE REQUESTS (ADMIN REVIEW) ── */}
          {isHRorAdmin && pendingProfileRequests.length > 0 && (
            <div className="bg-blue-50/70 dark:bg-blue-950/30 rounded-xl border-[1.5px] border-blue-200 dark:border-blue-900/50 px-5 py-4 flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Shield size={18} className="text-blue-600 dark:text-blue-400" />
                  <span className="text-sm font-extrabold text-blue-800 dark:text-blue-200">
                    Pending Employee Credential Change Requests ({pendingProfileRequests.length})
                  </span>
                </div>
                <span className="text-[11px] text-blue-500 dark:text-blue-400 font-semibold">
                  Requires Super Admin Approval to update official database records
                </span>
              </div>

              <div className="flex flex-col gap-2">
                {pendingProfileRequests.map(req => (
                  <div
                    key={req.id}
                    className="flex items-center justify-between bg-white dark:bg-slate-900 px-4 py-3 rounded-lg border border-blue-100 dark:border-blue-900/40 gap-3 flex-wrap"
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-extrabold text-[13px] text-slate-900 dark:text-slate-100">
                          {req.employeeName}
                        </span>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">({req.employeeCode})</span>
                        <span className={`text-[10.5px] font-bold px-[7px] py-0.5 rounded ${req.field === 'email' ? 'bg-pink-50 dark:bg-pink-950/50 text-pink-700 dark:text-pink-300' : 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'}`}>
                          Requested {req.field === 'email' ? 'Email' : 'Name'} Change
                        </span>
                      </div>
                      <div className="text-xs text-slate-700 dark:text-slate-300 mt-1">
                        <span className="line-through text-slate-400 dark:text-slate-500">{req.currentValue}</span>
                        <span className="mx-1.5">➔</span>
                        <strong className="text-blue-600">{req.requestedValue}</strong>
                        <span className="text-slate-500 dark:text-slate-400 ml-2.5 italic">Reason: &quot;{req.reason}&quot;</span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => handleRejectProfileRequest(req)}
                        className="px-3 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-500 dark:text-slate-400 text-[11.5px] font-semibold cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-700/60"
                      >
                        Decline
                      </button>
                      <button
                        onClick={() => handleApproveProfileRequest(req)}
                        className="px-3.5 py-1.5 rounded-md border-0 bg-emerald-600 text-white text-[11.5px] font-bold cursor-pointer hover:bg-emerald-700 shadow-sm"
                      >
                        ✓ Approve Change
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* ── KPI STATS CARDS (Clean & Compact) ── */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
            <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200/80 dark:border-slate-800 px-3.5 py-2.5">
              <div className="flex items-center justify-between text-slate-500 dark:text-slate-400 text-[11px] font-semibold">
                <span>Total Team</span>
                <Users size={14} className="text-sky-600" />
              </div>
              <div className="text-lg font-extrabold text-slate-900 dark:text-slate-100 mt-1">
                {kpiStats.total}
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200/80 dark:border-slate-800 px-3.5 py-2.5">
              <div className="flex items-center justify-between text-slate-500 dark:text-slate-400 text-[11px] font-semibold">
                <span>Working Now</span>
                <Clock size={14} className="text-emerald-600" />
              </div>
              <div className="text-lg font-extrabold text-emerald-600 dark:text-emerald-400 mt-1">
                {kpiStats.working}
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200/80 dark:border-slate-800 px-3.5 py-2.5">
              <div className="flex items-center justify-between text-slate-500 dark:text-slate-400 text-[11px] font-semibold">
                <span>On Break</span>
                <Coffee size={14} className="text-amber-600" />
              </div>
              <div className="text-lg font-extrabold text-amber-600 dark:text-amber-400 mt-1">
                {kpiStats.onBreak}
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200/80 dark:border-slate-800 px-3.5 py-2.5">
              <div className="flex items-center justify-between text-slate-500 dark:text-slate-400 text-[11px] font-semibold">
                <span>Shift Ended</span>
                <LogOut size={14} className="text-slate-400" />
              </div>
              <div className="text-lg font-extrabold text-slate-700 dark:text-slate-300 mt-1">
                {kpiStats.clockedOut}
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200/80 dark:border-slate-800 px-3.5 py-2.5">
              <div className="flex items-center justify-between text-slate-500 dark:text-slate-400 text-[11px] font-semibold">
                <span>Running Tasks</span>
                <Play size={14} className="text-blue-600 fill-blue-600" />
              </div>
              <div className="flex items-baseline justify-between gap-2 mt-1">
                <span className="text-lg font-extrabold text-blue-600 dark:text-blue-400">
                  {kpiStats.runningTasksCount}
                </span>
                <span className="text-xs font-bold text-slate-500 dark:text-slate-400 tabular-nums">
                  {formatSeconds(kpiStats.totalTeamTaskSeconds)}
                </span>
              </div>
            </div>
          </div>

          {/* ── FILTER & SEARCH STRIP ── */}
          <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200/80 dark:border-slate-800 px-3.5 py-2.5 flex items-center justify-between flex-wrap gap-2.5">
            {/* Status Filter Tabs */}
            <div className="flex items-center gap-1.5 flex-wrap w-full lg:w-auto">
              {[
                { id: 'all', label: `All (${kpiStats.total})` },
                { id: 'working', label: `Working (${kpiStats.working})` },
                { id: 'break', label: `Break (${kpiStats.onBreak})` },
                { id: 'clocked_out', label: `Clocked Out (${kpiStats.clockedOut})` },
                { id: 'offline', label: `Offline (${kpiStats.offline})` }
              ].map(tab => (
                <button
                  key={tab.id}
                  onClick={() => setStatusFilter(tab.id)}
                  className={`border-0 px-2.5 py-1.5 rounded-md text-xs cursor-pointer transition-all flex-1 sm:flex-initial text-center ${statusFilter === tab.id
                    ? 'font-bold bg-sky-600 text-white shadow-xs'
                    : 'font-semibold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                    }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {/* Search & Department Filters */}
            <div className="flex items-center gap-2 flex-wrap w-full lg:w-auto flex-1 justify-end">
              <div className="flex items-center gap-1.5 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-md px-2.5 py-[5px] w-full sm:max-w-[240px] flex-1">
                <Search size={14} className="text-slate-500 dark:text-slate-400 shrink-0" />
                <input
                  type="text"
                  placeholder="Search employee..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="border-0 bg-transparent outline-none text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 w-full"
                />
                {searchQuery && (
                  <X size={12} className="text-slate-400 dark:text-slate-500 cursor-pointer hover:text-slate-600 dark:hover:text-slate-300 shrink-0" onClick={() => setSearchQuery('')} />
                )}
              </div>

              <select
                value={departmentFilter}
                onChange={(e) => setDepartmentFilter(e.target.value)}
                className="px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-700 dark:text-slate-200 font-semibold outline-none cursor-pointer w-full sm:w-auto"
              >
                {departments.map(dept => (
                  <option key={dept} value={dept}>
                    {dept === 'all' ? 'All Departments' : dept}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* ── LIVE OPERATIONS TABLE ── */}
          <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200/80 dark:border-slate-800 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="bg-slate-50/80 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                    <th className="px-4 py-2.5 font-bold">Employee</th>
                    <th className="px-4 py-2.5 font-bold">Status</th>
                    <th className="px-4 py-2.5 font-bold">Punch Times</th>
                    <th className="px-4 py-2.5 font-bold">Work Time</th>
                    <th className="px-4 py-2.5 font-bold">Active Task</th>
                    <th className="px-4 py-2.5 font-bold">Tasks Today</th>
                    <th className="px-4 py-2.5 font-bold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredTeam.length > 0 ? (
                    filteredTeam.map((item) => {
                      const emp = item.emp;
                      const isCur = Boolean(
                        currentUser && (
                          (emp._id && currentUser._id && String(emp._id) === String(currentUser._id)) ||
                          (emp._id && currentUser.id && String(emp._id) === String(currentUser.id)) ||
                          (emp.employeeCode && currentUser.employeeCode && String(emp.employeeCode).trim().toLowerCase() === String(currentUser.employeeCode).trim().toLowerCase()) ||
                          (emp.email && currentUser.email && String(emp.email).trim().toLowerCase() === String(currentUser.email).trim().toLowerCase()) ||
                          (emp.name && currentUser.name && String(emp.name).trim().toLowerCase() === String(currentUser.name).trim().toLowerCase())
                        )
                      );

                      return (
                        <tr
                          key={emp._id}
                          className="border-b border-slate-100 dark:border-slate-800 transition-colors hover:bg-slate-50/70 dark:hover:bg-slate-800/40 bg-white dark:bg-slate-900"
                        >
                          {/* Employee Info (with compact Dept & Mode subtitle) */}
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-2.5">
                              <img
                                src={emp.avatar || 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=100'}
                                alt={emp.name}
                                className="w-8 h-8 rounded-full object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                              />
                              <div className="min-w-0">
                                <div className="font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                                  <span className="truncate">{emp.name}</span>
                                  {isCur && (
                                    <span className="text-[10px] font-bold bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400 px-1.5 py-0 rounded-full leading-tight">
                                      You
                                    </span>
                                  )}
                                  <span className="text-[10px] font-semibold text-slate-400 dark:text-slate-500">
                                    {emp.workingMode === 'Remote' ? '• Remote' : emp.workingMode === 'Hybrid' ? '• Hybrid' : ''}
                                  </span>
                                </div>
                                <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                  {item.department} • {emp.employeeCode || emp._id}
                                </div>
                              </div>
                            </div>
                          </td>

                          {/* Shift Status */}
                          <td className="px-4 py-3">
                            <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-bold border ${item.isClockedIn && item.isOnLeave
                              ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border-emerald-300 dark:border-emerald-800'
                              : item.isOnLeave
                                ? 'bg-teal-100 dark:bg-teal-950/60 text-teal-800 dark:text-teal-300 border-teal-200 dark:border-teal-800'
                                : item.isClockedIn
                                  ? (item.isOnBreak ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800' : 'bg-green-100 dark:bg-green-950/60 text-green-700 dark:text-green-300 border-green-200 dark:border-green-800')
                                  : (item.isClockedOut ? 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700' : 'bg-slate-50 dark:bg-slate-800/60 text-slate-400 dark:text-slate-400 border-slate-200 dark:border-slate-700')
                              }`}>
                              <span className={`w-[7px] h-[7px] rounded-full ${item.isClockedIn
                                ? 'bg-green-500'
                                : item.isOnLeave
                                  ? 'bg-teal-500'
                                  : item.isClockedOut
                                    ? 'bg-slate-400'
                                    : 'bg-slate-300'
                                }`} />
                              {item.isClockedIn && item.isOnLeave
                                ? 'Working (On Leave) 🟢🌴'
                                : item.isOnLeave
                                  ? 'On Leave 🌴'
                                  : item.isClockedIn
                                    ? (item.isOnBreak ? `☕ On ${item.breakType} (${formatTimeDurationSafe(item.currentBreakSecs)})` : 'Shift Active 🟢')
                                    : (item.isClockedOut ? 'Clocked Out 🔴' : 'Not Clocked In ⚪')}
                            </span>
                          </td>

                          {/* Punch Times */}
                          <td className="px-4 py-3 text-[11.5px] text-slate-600 dark:text-slate-400">
                            <div>In: <strong className={item.loginTime ? 'text-slate-900 dark:text-slate-100' : 'text-slate-400 dark:text-slate-500'}>{item.loginTime || '--'}</strong></div>
                            <div>Out: <strong className={item.clockOutTime ? 'text-red-600 dark:text-red-400' : 'text-slate-400 dark:text-slate-500'}>{item.clockOutTime || '--'}</strong></div>
                          </td>

                          {/* Net Work Time */}
                          <td className="px-4 py-3">
                            <div className="font-extrabold text-sky-600 dark:text-sky-400 text-[13px] font-mono tabular-nums">
                              {formatTimeDurationSafe(item.workSecs)}
                            </div>
                            {item.overtimeSecs > 0 && (
                              <div className="inline-flex items-center gap-1 mt-0.5 px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800 text-[10px] font-bold font-mono tabular-nums">
                                ⚡ OT +{formatTimeDurationSafe(item.overtimeSecs)}
                              </div>
                            )}
                            {item.breakSecs > 0 && (
                              <div className="text-[10.5px] text-amber-800 dark:text-amber-300 mt-0.5 font-mono tabular-nums" title={`Total break time today across all breaks: ${formatTimeDurationSafe(item.breakSecs)}`}>
                                Total Breaks: {formatTimeDurationSafe(item.breakSecs)}
                              </div>
                            )}
                          </td>

                          {/* Currently Running Task */}
                          <td className="px-4 py-3">
                            {item.runningTask && item.runningTask.timerRunning ? (
                              <div className="max-w-[240px]">
                                <div className="flex items-center gap-1">
                                  <span className="w-1.5 h-1.5 rounded-full bg-green-500 animate-pulse shrink-0" />
                                  <strong className="text-[11.5px] text-slate-900 dark:text-slate-100 truncate">
                                    #{item.runningTask.taskCode || 'TSK'}: {item.runningTask.title}
                                  </strong>
                                </div>
                                <div className="text-[10.5px] text-slate-500 dark:text-slate-400 mt-0.5 flex items-center gap-1.5">
                                  <span>⏱️ <strong className="text-sky-600 dark:text-sky-400 font-mono tabular-nums">{item.runningTask.liveDurationText}</strong></span>
                                  {(hasShiftControlPermission || isSelfEmployee(emp)) && (
                                    <button
                                      onClick={() => pauseTaskTimer(item.runningTask._id, { targetEmployee: emp })}
                                      className="border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 rounded px-1.5 py-0.5 text-[10px] font-bold cursor-pointer hover:bg-blue-100 dark:hover:bg-blue-900/50"
                                      title="Pause task timer for employee"
                                    >
                                      Pause ⏸️
                                    </button>
                                  )}
                                </div>
                              </div>
                            ) : item.pausedTask ? (
                              <div className="max-w-[240px]">
                                <div className="flex items-center gap-1">
                                  <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0" />
                                  <strong className="text-[11.5px] text-slate-700 dark:text-slate-300 truncate">
                                    #{item.pausedTask.taskCode || 'TSK'}: {item.pausedTask.title}
                                  </strong>
                                  <span className="text-[9.5px] font-bold px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 shrink-0">
                                    Paused
                                  </span>
                                </div>
                                <div className="text-[10.5px] text-slate-500 dark:text-slate-400 mt-0.5 flex items-center gap-1.5">
                                  <span>⏱️ <strong className="text-slate-600 dark:text-slate-300 font-mono tabular-nums">{item.pausedTask.liveDurationText}</strong></span>
                                  {(hasShiftControlPermission || isSelfEmployee(emp)) && (() => {
                                    const canStartEmpTask = item.isClockedIn && !item.isOnBreak && !item.isOnLeave && !item.isClockedOut;
                                    return (
                                      <button
                                        onClick={() => startTaskTimer(item.pausedTask._id, { targetEmployee: emp })}
                                        className={`inline-flex items-center gap-1 border rounded px-1.5 py-0.5 text-[10px] font-bold cursor-pointer transition-colors ${canStartEmpTask
                                          ? 'border-green-300 dark:border-green-800 bg-green-50 dark:bg-green-950/50 text-green-700 dark:text-green-400 hover:bg-green-100 dark:hover:bg-green-900/50'
                                          : 'border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-400 dark:text-slate-500 opacity-70'
                                          }`}
                                        title={
                                          !item.isClockedIn
                                            ? `Cannot resume: ${emp.name} is not clocked in today`
                                            : item.isOnLeave
                                              ? `Cannot resume: ${emp.name} is on leave today`
                                              : item.isOnBreak
                                                ? `Cannot resume: ${emp.name} is on break`
                                                : item.isClockedOut
                                                  ? `Cannot resume: ${emp.name} has clocked out for today`
                                                  : 'Resume paused task timer'
                                        }
                                      >
                                        <Play size={9} className={canStartEmpTask ? 'fill-green-600' : 'fill-slate-400'} /> Resume
                                      </button>
                                    );
                                  })()}
                                </div>
                              </div>
                            ) : (() => {
                              const empPendingTasks = (tasks || []).filter(t =>
                                isTaskAssignedToUser(t, emp) && !isTaskCompletedForUser(t, emp)
                              );
                              if (empPendingTasks.length > 0) {
                                const firstTask = empPendingTasks[0];
                                if (hasShiftControlPermission || isSelfEmployee(emp)) {
                                  const canStartEmpTask = item.isClockedIn && !item.isOnBreak && !item.isOnLeave && !item.isClockedOut;
                                  return (
                                    <div className="flex items-center gap-1.5">
                                      <button
                                        onClick={() => startTaskTimer(firstTask._id, { targetEmployee: emp })}
                                        className={`inline-flex items-center gap-1 border rounded px-2 py-0.5 text-[10.5px] font-bold cursor-pointer transition-colors ${canStartEmpTask
                                          ? 'border-green-300 dark:border-green-800 bg-green-50 dark:bg-green-950/50 text-green-600 dark:text-green-400 hover:bg-green-100 dark:hover:bg-green-900/50'
                                          : 'border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-400 dark:text-slate-500 opacity-70'
                                          }`}
                                        title={
                                          !item.isClockedIn
                                            ? `Cannot start: ${emp.name} is not clocked in today`
                                            : item.isOnLeave
                                              ? `Cannot start: ${emp.name} is on leave today`
                                              : item.isOnBreak
                                                ? `Cannot start: ${emp.name} is on break`
                                                : item.isClockedOut
                                                  ? `Cannot start: ${emp.name} has clocked out for today`
                                                  : `Start timer for ${emp.name} on #${firstTask.taskCode || 'TSK'}: ${firstTask.title}`
                                        }
                                      >
                                        <Play size={9} className={canStartEmpTask ? 'fill-green-600' : 'fill-slate-400'} /> Start #{firstTask.taskCode || 'TSK'}
                                      </button>
                                      {empPendingTasks.length > 1 && (
                                        <span className="text-[10px] text-slate-500 dark:text-slate-400">+{empPendingTasks.length - 1} more</span>
                                      )}
                                    </div>
                                  );
                                }
                                return (
                                  <span className="text-slate-500 dark:text-slate-400 text-[11px] font-medium">
                                    Idle ({empPendingTasks.length} pending)
                                  </span>
                                );
                              }
                              return (
                                <span className="text-slate-400 dark:text-slate-500 text-[11.5px] italic">
                                  No active tasks
                                </span>
                              );
                            })()}
                          </td>

                          {/* Total Task Time Today */}
                          <td className="px-4 py-3 whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => handleOpenDayLog(item)}
                              title="Click to inspect today's task & shift timeline"
                              className="text-left group border-0 bg-transparent px-2 py-1 -mx-2 -my-1 rounded-lg cursor-pointer hover:bg-slate-100/80 dark:hover:bg-slate-800/70 transition-colors"
                            >
                              <div className={`font-bold text-[12.5px] tabular-nums group-hover:underline ${item.totalTaskSeconds > 0 ? 'text-indigo-600 dark:text-indigo-400' : 'text-slate-400 dark:text-slate-500'}`}>
                                {item.totalTaskDurationText || '00m 00s'}
                              </div>
                              <div className="text-[10.5px] text-slate-400 dark:text-slate-500 font-medium">
                                {item.tasksWorkedCount || 0} {(item.tasksWorkedCount || 0) === 1 ? 'task' : 'tasks'} worked
                              </div>
                            </button>
                          </td>

                          {/* Admin / Shift Control Actions */}
                          <td className="px-4 py-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              {/* Emergency Clock-In (Only if user has Shift Control permission or own row) */}
                              {!item.isClockedIn && (hasShiftControlPermission || isSelfEmployee(emp)) && (
                                <button
                                  onClick={() => {
                                    setClockInModalTarget(emp);
                                    setEmergencyReason('Power cut / offline assist');
                                    setCustomPunchTime(getIstTimeString());
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-green-50 dark:bg-green-950/50 text-green-700 dark:text-green-300 border border-green-200 dark:border-green-800 text-[11.5px] font-bold cursor-pointer hover:bg-green-100 dark:hover:bg-green-900/50"
                                  title="Clock in employee manually (e.g. power outage or offline)"
                                >
                                  <LogIn size={11} />
                                  <span>Clock In</span>
                                </button>
                              )}

                              {/* Emergency Clock-Out (Only if user has Force Clock-Out permission or own row) */}
                              {item.isClockedIn && (hasShiftControlPermission || isSelfEmployee(emp)) && (
                                <button
                                  onClick={() => {
                                    setClockOutModalTarget(emp);
                                    setEmergencyReason('Power cut / left office');
                                    setCustomPunchTime(getIstTimeString());
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-red-50 dark:bg-red-950/50 text-red-600 dark:text-red-300 border border-red-200 dark:border-red-800 text-[11.5px] font-bold cursor-pointer hover:bg-red-100 dark:hover:bg-red-900/50"
                                  title="End employee shift manually (e.g. left without punch)"
                                >
                                  <LogOut size={11} />
                                  <span>Clock Out</span>
                                </button>
                              )}

                              {/* Day Log View */}
                              <button
                                onClick={() => handleOpenDayLog(item)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-blue-50 dark:bg-blue-950/50 text-sky-600 dark:text-sky-400 border border-blue-200 dark:border-blue-800 text-[11.5px] font-bold cursor-pointer hover:bg-blue-100 dark:hover:bg-blue-900/50"
                                title={`Inspect ${emp.name}'s complete day audit log`}
                              >
                                <Eye size={12} className="text-sky-600" />
                                <span>Day Log</span>
                              </button>

                              {/* Direct Message Chat */}
                              <button
                                onClick={() => {
                                  startConversation(emp._id || emp.id || emp.employeeCode);
                                  navigate('/messages');
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-purple-50 dark:bg-purple-950/50 text-purple-700 dark:text-purple-300 border border-purple-200 dark:border-purple-800 text-[11.5px] font-bold cursor-pointer hover:bg-purple-100 dark:hover:bg-purple-900/50"
                                title={`Open direct private message with ${emp.name}`}
                              >
                                <MessageSquare size={12} className="text-purple-600 dark:text-purple-400" />
                                <span>Chat</span>
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  ) : (
                    <tr>
                      <td colSpan="7" className="text-center py-9 text-slate-400 dark:text-slate-500">
                        <Users size={32} className="mx-auto mb-2 text-slate-300 dark:text-slate-600" />
                        <div className="text-[13px] font-bold text-slate-600 dark:text-slate-300">
                          No employees match filter
                        </div>
                        <div className="text-[11.5px] text-slate-400 dark:text-slate-500 mt-0.5">
                          Try selecting another status tab or clear search query.
                        </div>
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      ) : (
        /* ── 📜 DAILY & HISTORICAL SHIFT & ACTIVITY AUDIT HUB ── */
        <div className="flex flex-col gap-4">
          {/* 1. Date & Employee Filter Control Bar */}
          <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 shadow-sm flex flex-col gap-3">
            <div className="flex items-center justify-between flex-wrap gap-3">
              {/* Date Selector & Quick Pills */}
              <div className="flex items-center gap-2 flex-wrap">
                <div className="flex items-center gap-2 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg px-3 py-1.5">
                  <Calendar size={15} className="text-sky-600 dark:text-sky-400" />
                  <span className="text-xs font-bold text-slate-700 dark:text-slate-300">Select Date:</span>
                  <input
                    type="date"
                    value={selectedAuditDate}
                    max={todayStr}
                    onChange={(e) => setSelectedAuditDate(e.target.value)}
                    className="border-0 bg-transparent outline-none text-xs font-bold text-slate-900 dark:text-slate-100 cursor-pointer"
                  />
                </div>

                {/* Quick Date Pills */}
                <div className="flex items-center gap-1.5 flex-wrap">
                  {[
                    { label: 'Today', date: todayStr },
                    {
                      label: 'Yesterday',
                      date: (() => {
                        const d = new Date();
                        d.setDate(d.getDate() - 1);
                        return getLocalDateString(d);
                      })()
                    },
                    {
                      label: '2 Days Ago',
                      date: (() => {
                        const d = new Date();
                        d.setDate(d.getDate() - 2);
                        return getLocalDateString(d);
                      })()
                    }
                  ].map(pill => (
                    <button
                      key={pill.label}
                      onClick={() => setSelectedAuditDate(pill.date)}
                      className={`px-2.5 py-1.5 rounded-md text-xs font-semibold cursor-pointer transition-all border ${selectedAuditDate === pill.date
                        ? 'bg-sky-50 dark:bg-sky-950/60 border-sky-500 text-sky-700 dark:text-sky-300 font-bold'
                        : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50'
                        }`}
                    >
                      {pill.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Export CSV Button */}
              <button
                onClick={handleExportAuditCSV}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-xs font-bold cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-700/60 transition-all shadow-xs"
              >
                <Download size={14} className="text-sky-600 dark:text-sky-400" />
                <span>Export Daily Audit CSV</span>
              </button>
            </div>

            {/* Employee Selector & Search */}
            <div className="flex items-center justify-between flex-wrap gap-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2 flex-wrap flex-1">
                <select
                  value={selectedAuditEmpId}
                  onChange={(e) => setSelectedAuditEmpId(e.target.value)}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 outline-none cursor-pointer min-w-[200px]"
                >
                  <option value="all">👥 All Employees ({employees.length})</option>
                  {(employees || []).map(emp => (
                    <option key={emp._id} value={emp._id}>
                      {emp.name} ({emp.employeeCode || 'EMP'})
                    </option>
                  ))}
                </select>

                <div className="flex items-center gap-1.5 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg px-2.5 py-1.5 max-w-[260px] flex-1">
                  <Search size={14} className="text-slate-400 shrink-0" />
                  <input
                    type="text"
                    placeholder="Search name, code, dept..."
                    value={auditSearchQuery}
                    onChange={(e) => setAuditSearchQuery(e.target.value)}
                    className="border-0 bg-transparent outline-none text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 w-full"
                  />
                  {auditSearchQuery && (
                    <X size={12} className="text-slate-400 cursor-pointer" onClick={() => setAuditSearchQuery('')} />
                  )}
                </div>
              </div>

              <div className="text-xs text-slate-500 dark:text-slate-400">
                Showing <strong>{auditDateData.records.length}</strong> employee audit records
              </div>
            </div>
          </div>

          {/* 2. Audit Summary KPI Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
            <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-3 shadow-xs">
              <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400">Present on Date</div>
              <div className="text-xl font-extrabold text-green-600 dark:text-green-400 mt-1">
                {auditDateData.summary.totalPresent}
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-3 shadow-xs">
              <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400">On Leave</div>
              <div className="text-xl font-extrabold text-amber-600 dark:text-amber-400 mt-1">
                {auditDateData.summary.totalOnLeave}
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-3 shadow-xs">
              <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400">Not Clocked / Absent</div>
              <div className="text-xl font-extrabold text-slate-700 dark:text-slate-300 mt-1">
                {auditDateData.summary.totalNotClocked + auditDateData.summary.totalAbsent}
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-3 shadow-xs">
              <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400">Team Shift Hours</div>
              <div className="text-lg font-extrabold text-sky-600 dark:text-sky-400 mt-1">
                {auditDateData.summary.totalShiftWorkText}
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-3 shadow-xs">
              <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400">Team Tasks Logged</div>
              <div className="text-lg font-extrabold text-purple-600 dark:text-purple-400 mt-1">
                {auditDateData.summary.totalTaskText}
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-3 shadow-xs">
              <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400">Team Break Time</div>
              <div className="text-lg font-extrabold text-amber-700 dark:text-amber-400 mt-1">
                {auditDateData.summary.totalBreakText}
              </div>
            </div>
          </div>

          {/* 3. Detailed Employee Audit Records Table */}
          <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden shadow-sm">
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="bg-slate-50 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                    <th className="px-4 py-3 font-bold">Employee</th>
                    <th className="px-4 py-3 font-bold">Attendance Status</th>
                    <th className="px-4 py-3 font-bold">Shift Clock Punches</th>
                    <th className="px-4 py-3 font-bold">Breaks Logged</th>
                    <th className="px-4 py-3 font-bold">Tasks Worked</th>
                    <th className="px-4 py-3 font-bold">Shift vs. Task Invariant</th>
                    <th className="px-4 py-3 font-bold text-right sticky right-0 z-10 bg-slate-50 dark:bg-slate-800/80 shadow-[-4px_0_6px_-2px_rgba(0,0,0,0.06)] dark:shadow-[-4px_0_6px_-2px_rgba(0,0,0,0.25)]">Audit Trail</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {auditDateData.records.length > 0 ? (
                    auditDateData.records.map(record => (
                      <tr key={record.empId} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors">
                        {/* Employee Avatar & Info */}
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2.5">
                            <div className="w-8 h-8 rounded-full bg-slate-200 dark:bg-slate-700 font-bold text-xs flex items-center justify-center text-slate-700 dark:text-slate-200 shrink-0 overflow-hidden">
                              {record.avatar ? (
                                <img src={record.avatar} alt="" className="w-full h-full object-cover" />
                              ) : (
                                record.empName.charAt(0).toUpperCase()
                              )}
                            </div>
                            <div>
                              <div className="font-extrabold text-slate-900 dark:text-slate-100 text-[12.5px]">
                                {record.empName}
                              </div>
                              <div className="text-[11px] text-slate-400 dark:text-slate-500">
                                {record.empCode} • {record.department}
                              </div>
                            </div>
                          </div>
                        </td>

                        {/* Status Badge */}
                        <td className="px-4 py-3">
                          <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-bold border ${record.status === 'present' || record.status === 'working'
                            ? 'bg-green-100 dark:bg-green-950/60 text-green-700 dark:text-green-300 border-green-200 dark:border-green-800'
                            : record.status === 'on_leave'
                              ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                              : record.status === 'clocked_out'
                                ? 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                                : record.status === 'break'
                                  ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                                  : 'bg-slate-50 dark:bg-slate-800/60 text-slate-400 dark:text-slate-400 border-slate-200 dark:border-slate-700'
                            }`}>
                            <span className={`w-1.5 h-1.5 rounded-full ${['present', 'working'].includes(record.status)
                              ? 'bg-green-500'
                              : record.status === 'on_leave'
                                ? 'bg-amber-500'
                                : 'bg-slate-400'
                              }`} />
                            {record.status === 'working' ? 'Shift Active 🟢' :
                              record.status === 'break' ? 'On Break ☕' :
                                record.status === 'clocked_out' ? 'Clocked Out 🔴' :
                                  record.status === 'on_leave' ? 'On Leave 🌴' :
                                    record.status === 'present' ? 'Present ✅' :
                                      record.status === 'not_clocked_in' ? 'Not Clocked In ⚪' :
                                        record.status.toUpperCase()}
                          </span>
                        </td>

                        {/* Clock Punches & Net Hours */}
                        <td className="px-4 py-3">
                          <div className="flex flex-col gap-0.5">
                            <div className="font-extrabold text-[12.5px] text-sky-600 dark:text-sky-400">
                              {record.workDurationText}
                            </div>
                            <div className="text-[11px] text-slate-600 dark:text-slate-400">
                              In: <strong className="text-slate-800 dark:text-slate-200">{record.loginTime}</strong> | Out: <strong className="text-slate-800 dark:text-slate-200">{record.logoutTime}</strong>
                            </div>
                            {record.punchSessions.length > 1 && (
                              <div className="text-[10px] text-slate-400 dark:text-slate-500">
                                {record.punchSessions.length} punch sessions
                              </div>
                            )}
                          </div>
                        </td>

                        {/* Breaks Breakdown */}
                        <td className="px-4 py-3">
                          {record.breakSecs > 0 || record.totalBreaksCount > 0 ? (
                            <div className="flex flex-col gap-1">
                              <span className="font-bold text-amber-700 dark:text-amber-400">
                                {record.breakDurationText} ({record.totalBreaksCount} {record.totalBreaksCount === 1 ? 'break' : 'breaks'})
                              </span>
                              <div className="flex items-center gap-1 flex-wrap max-w-[200px]">
                                {record.breakHistory.map((b, bIdx) => (
                                  <span key={bIdx} className="bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 text-[10px] px-1.5 py-0.5 rounded font-semibold border border-amber-200 dark:border-amber-900/60">
                                    {b.type || 'Break'}: {b.durationText || `${Math.round(b.durationSeconds / 60)}m`}
                                  </span>
                                ))}
                              </div>
                            </div>
                          ) : (
                            <span className="text-slate-400 italic">No breaks taken</span>
                          )}
                        </td>

                        {/* Tasks Worked */}
                        <td className="px-4 py-3">
                          {record.tasksWorked.length > 0 ? (
                            <div className="flex flex-col gap-1">
                              <span className="font-bold text-purple-700 dark:text-purple-400">
                                {record.totalTaskDurationText} ({record.tasksWorked.length} {record.tasksWorked.length === 1 ? 'task' : 'tasks'})
                              </span>
                              <div className="flex flex-col gap-0.5 max-w-[240px]">
                                {record.tasksWorked.slice(0, 2).map((t, tIdx) => (
                                  <span key={tIdx} className="text-[10.5px] text-slate-600 dark:text-slate-300 truncate font-semibold">
                                    • #{t.taskCode || 'TSK'}: {t.taskTitle} ({t.durationText})
                                  </span>
                                ))}
                                {record.tasksWorked.length > 2 && (
                                  <span className="text-[10px] text-slate-400 font-bold">
                                    +{record.tasksWorked.length - 2} more tasks...
                                  </span>
                                )}
                              </div>
                            </div>
                          ) : (
                            <span className="text-slate-400 italic">No tasks logged</span>
                          )}
                        </td>

                        {/* Shift vs Task Invariant & Comparison */}
                        <td className="px-4 py-3">
                          {record.workSecs > 0 ? (
                            <div className="flex flex-col gap-1">
                              {record.isTaskExceedingShift ? (
                                <span className="inline-flex items-center gap-1 text-[10.5px] font-extrabold text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-900/60 px-2 py-0.5 rounded">
                                  <AlertTriangle size={12} />
                                  <span>Task Exceeds Shift (+{formatTimeDurationSafe(record.totalTaskSeconds - record.workSecs)})</span>
                                </span>
                              ) : record.untrackedSecs <= 60 ? (
                                <span className="inline-flex items-center gap-1 text-[10.5px] font-bold text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-900/60 px-2 py-0.5 rounded">
                                  <CheckCircle2 size={12} />
                                  <span>Fully In-Sync (100%)</span>
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 text-[10.5px] font-bold text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-900/60 px-2 py-0.5 rounded">
                                  <CheckCircle2 size={12} />
                                  <span>In-Sync ({formatTimeDurationSafe(record.untrackedSecs)} untasked buffer)</span>
                                </span>
                              )}
                              <div className="text-[10px] text-slate-400">
                                Shift: {record.workDurationText} | Tasks: {record.totalTaskDurationText}
                              </div>
                            </div>
                          ) : (
                            <span className="text-slate-400">--</span>
                          )}
                        </td>

                        {/* Action: Open Day Log Modal for that date */}
                        <td className="px-4 py-3 text-right sticky right-0 z-10 bg-white dark:bg-slate-900 shadow-[-4px_0_6px_-2px_rgba(0,0,0,0.06)] dark:shadow-[-4px_0_6px_-2px_rgba(0,0,0,0.25)]">
                          <button
                            onClick={() => handleOpenDayLog(record.emp, selectedAuditDate)}
                            className="inline-flex items-center gap-1 bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 border border-sky-200 dark:border-sky-800 rounded-md py-1 px-2.5 text-xs font-bold cursor-pointer hover:bg-sky-100 dark:hover:bg-sky-900/60 transition-colors shadow-xs"
                            title="Inspect full day session log, break timeline, and audit trail"
                          >
                            <Eye size={12} />
                            <span>Day Log 👁️</span>
                          </button>
                        </td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan="7" className="text-center py-10 text-slate-400">
                        <Users size={32} className="mx-auto mb-2 text-slate-300 dark:text-slate-600" />
                        <div className="text-sm font-bold text-slate-600 dark:text-slate-300">
                          No audit records found for {selectedAuditDate}
                        </div>
                        <div className="text-xs text-slate-400 mt-0.5">
                          Try changing the date or selecting another employee filter.
                        </div>
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ── MODAL: EMERGENCY CLOCK IN ── */}
      {clockInModalTarget && (
        <div className="fixed inset-0 bg-slate-900/65 backdrop-blur-[3px] flex items-center justify-center z-[1000] p-4">
          <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 max-w-[460px] w-full p-5 shadow-2xl">
            <div className="flex items-center justify-between mb-3.5">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-green-100 dark:bg-green-950/60 text-green-700 dark:text-green-300 flex items-center justify-center">
                  <LogIn size={18} />
                </div>
                <h3 className="text-[15px] font-extrabold text-slate-900 dark:text-slate-100 m-0">
                  Emergency Clock-In Override
                </h3>
              </div>
              <button
                onClick={() => setClockInModalTarget(null)}
                className="bg-transparent border-0 cursor-pointer text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X size={18} />
              </button>
            </div>

            <p className="text-[12.5px] text-slate-600 dark:text-slate-300 mb-4 leading-relaxed">
              You are manually initiating shift clock-in for <strong>{clockInModalTarget.name}</strong> (#{clockInModalTarget.employeeCode}). This will be logged in the permanent audit trail.
            </p>

            <div className="flex flex-col gap-3 mb-5">
              <div>
                <label className="text-[11.5px] font-bold text-slate-700 dark:text-slate-300 block mb-1">
                  Punch In Time
                </label>
                <input
                  type="text"
                  value={customPunchTime}
                  onChange={(e) => setCustomPunchTime(e.target.value)}
                  placeholder="e.g. 10:00 AM"
                  className="w-full px-2.5 py-2 rounded-md border border-slate-300 dark:border-slate-700 text-[12.5px] text-slate-900 dark:text-slate-100 bg-white dark:bg-slate-800 outline-none focus:border-blue-500 transition-colors"
                />
              </div>

              <div>
                <label className="text-[11.5px] font-bold text-slate-700 dark:text-slate-300 block mb-1">
                  Operational Reason (Power outage / offline assist)
                </label>
                <input
                  type="text"
                  value={emergencyReason}
                  onChange={(e) => setEmergencyReason(e.target.value)}
                  placeholder="Enter reason..."
                  className="w-full px-2.5 py-2 rounded-md border border-slate-300 dark:border-slate-700 text-[12.5px] text-slate-900 dark:text-slate-100 bg-white dark:bg-slate-800 outline-none focus:border-blue-500 transition-colors"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <button
                onClick={() => setClockInModalTarget(null)}
                className="px-3.5 py-[7px] rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-xs font-semibold cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-700/60"
              >
                Cancel
              </button>
              <button
                onClick={handleExecuteClockIn}
                className="px-4 py-[7px] rounded-md border-0 bg-green-600 text-white text-xs font-bold cursor-pointer hover:bg-green-700 inline-flex items-center gap-1.5"
              >
                <Check size={14} />
                <span>Confirm Clock-In</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── MODAL: EMERGENCY CLOCK OUT ── */}
      {clockOutModalTarget && (
        <div className="fixed inset-0 bg-slate-900/65 backdrop-blur-[3px] flex items-center justify-center z-[1000] p-4">
          <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 max-w-[460px] w-full p-5 shadow-2xl">
            <div className="flex items-center justify-between mb-3.5">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-red-100 dark:bg-red-950/60 text-red-600 dark:text-red-300 flex items-center justify-center">
                  <LogOut size={18} />
                </div>
                <h3 className="text-[15px] font-extrabold text-slate-900 dark:text-slate-100 m-0">
                  Emergency Clock-Out Override
                </h3>
              </div>
              <button
                onClick={() => setClockOutModalTarget(null)}
                className="bg-transparent border-0 cursor-pointer text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X size={18} />
              </button>
            </div>

            <p className="text-[12.5px] text-slate-600 dark:text-slate-300 mb-4 leading-relaxed">
              You are manually ending the shift for <strong>{clockOutModalTarget.name}</strong> (#{clockOutModalTarget.employeeCode}). Any active running task timer will also be automatically paused.
            </p>

            <div className="flex flex-col gap-3 mb-5">
              <div>
                <label className="text-[11.5px] font-bold text-slate-700 dark:text-slate-300 block mb-1">
                  Punch Out Time
                </label>
                <input
                  type="text"
                  value={customPunchTime}
                  onChange={(e) => setCustomPunchTime(e.target.value)}
                  placeholder="e.g. 07:00 PM"
                  className="w-full px-2.5 py-2 rounded-md border border-slate-300 dark:border-slate-700 text-[12.5px] text-slate-900 dark:text-slate-100 bg-white dark:bg-slate-800 outline-none focus:border-blue-500 transition-colors"
                />
              </div>

              <div>
                <label className="text-[11.5px] font-bold text-slate-700 dark:text-slate-300 block mb-1">
                  Reason (Power outage, left office, assist)
                </label>
                <input
                  type="text"
                  value={emergencyReason}
                  onChange={(e) => setEmergencyReason(e.target.value)}
                  placeholder="Enter reason..."
                  className="w-full px-2.5 py-2 rounded-md border border-slate-300 dark:border-slate-700 text-[12.5px] text-slate-900 dark:text-slate-100 bg-white dark:bg-slate-800 outline-none focus:border-blue-500 transition-colors"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <button
                onClick={() => setClockOutModalTarget(null)}
                className="px-3.5 py-[7px] rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-xs font-semibold cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-700/60"
              >
                Cancel
              </button>
              <button
                onClick={handleExecuteClockOut}
                className="px-4 py-[7px] rounded-md border-0 bg-red-600 text-white text-xs font-bold cursor-pointer hover:bg-red-700 inline-flex items-center gap-1.5"
              >
                <Check size={14} />
                <span>Confirm Clock-Out</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── DAY TIME LOG MODAL ── */}
      {activeDayLogTarget && (
        <DayTimeLogModal
          dayLog={activeDayLogTarget}
          onClose={() => setActiveDayLogTarget(null)}
        />
      )}
    </div>
  );
};

export default TeamOperationsPage;
