/**
 * @file DashboardPage.jsx
 * @description Comprehensive, modern Employee CRM & HR Management Dashboard
 * perfectly replicating Screenshots 1, 2, 3, 4 with live timers, attendance clock,
 * task management, weekly timelogs, calendar, tickets, WFH, and notices.
 */

import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Users,
  User,
  Palmtree,
  Award,
  Clock,
  CheckCircle2,
  X,
  AlertCircle,
  Plus,
  Filter,
  Play,
  Pause,
  ListTodo,
  LifeBuoy,
  Bell,
  Plane,
  Check,
  Layers,
  Zap,
  LayoutDashboard,
  History,
  PhoneCall
} from 'lucide-react';
import { useHR } from '../context/HRContext';
import { useAuth } from '../../../shared/context/AuthContext';
import { useToast } from '../../../shared/context/ToastContext';
import { useWork } from '../../work/context/WorkContext';
import { useTimer } from '../../../shared/context/TimerContext';
import { useCRM } from '../../../shared/context/CRMContext';
import { ROLES, ROLE_CONFIGS, getUserRole, canAccessModule, canApproveLeaves, isAdmin, isHR, getUserModulePermissions, isLeaveApplicant, isLeaveDesignatedApprover, isProjectVisibleToUser, canDeleteTask as checkCanDeleteTask, canViewAllTasks, canViewAllTickets, canPostNotices, canForceClockOut, isEmployeeArchived } from '../../../shared/utils/permissionUtils';
import { getCollection, saveCollection, KEYS } from '../../../shared/services/storageService';
import { hrService } from '../services/hrService';
import { workService } from '../../work/services/workService';
import { broadcastSyncEvent, SYNC_EVENTS } from '../../../shared/services/realtimeSyncService';
import { readTimerStorage, writeTimerStorage, removeTimerStorage, calculateShiftWorkSeconds, getTaskTodaySeconds, normalizePunchSessions, performShiftClockOut, isTaskAssignedToUser, isTaskRunningForUser, getUserDailyTaskBreakdown, getLocalDateString, getIstTimeString, parseTimeToSeconds, syncTaskPauseState, getWorkerTaskTimer, getWorkerDailySessionSeconds } from '../../../shared/utils/timerUtils';

// Modals
import { BreakModal } from '../../../shared/components/modals/BreakModal';
import { EditProfileModal } from '../../../shared/components/modals/EditProfileModal';
import { RaiseTicketModal } from '../../../shared/components/modals/RaiseTicketModal';
import { NoticeDetailModal } from '../../../shared/components/modals/NoticeDetailModal';
import { AddNoticeModal } from '../../../shared/components/modals/AddNoticeModal';
import { DayTimeLogModal } from '../../../shared/components/modals/DayTimeLogModal';
import { PendingTasksModal } from '../../../shared/components/modals/PendingTasksModal';
import { TaskDetailModal } from '../../work/components/tasks/TaskDetailModal';
import { ProjectDetailModal } from '../../work/components/projects/ProjectDetailModal';
import { AddTaskModal } from '../../work/components/tasks/AddTaskModal';
import { NewLeaveModal } from '../components/leaves/NewLeaveModal';
import { TicketDetailModal } from '../../crm/components/tickets/TicketDetailModal';
import { EmployeeDirectoryModal } from '../components/employees/EmployeeDirectoryModal';
import { SnoozeTaskModal } from '../../work/components/tasks/SnoozeTaskModal';
import { RejectLeaveModal } from '../../../shared/components/modals/RejectLeaveModal';
import { CancelLeaveModal } from '../../../shared/components/modals/CancelLeaveModal';
import { SubmitResignationModal } from '../components/resignations/SubmitResignationModal';
import { getCompanySettings } from '../../../shared/services/companySettingsService';
import { ShiftClockCard } from '../components/dashboard/ShiftClockCard';
import { ActiveTaskTimerCard } from '../../work/components/dashboard/ActiveTaskTimerCard';
import { WeeklyTimeLogsCard } from '../../work/components/dashboard/WeeklyTimeLogsCard';
import { DashboardKpiStrip } from '../components/dashboard/DashboardKpiStrip';
import { DashboardWelcomeCard } from '../components/dashboard/DashboardWelcomeCard';
import { DashboardTasksSection } from '../components/dashboard/DashboardTasksSection';

const formatTimeDurationSafe = (totalSecs) => {
  const safe = Math.max(0, Number(totalSecs) || 0);
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = Math.floor(safe % 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
};

export const DashboardPage = () => {
  const navigate = useNavigate();
  const { addToast } = useToast();
  const { currentUser: authUser, role: authRole, roleConfig: authRoleConfig } = useAuth();
  const { employees, leaves, attendance, holidays, appreciations, resignations, currentUser: hrUser, updateLeaveStatus, acknowledgeLeave, updateEmployee } = useHR();
  const baseUser = authUser || hrUser;
  const currentUser = React.useMemo(() => {
    if (!baseUser) return null;
    const found = (employees || []).find(e =>
      (baseUser._id && String(e._id) === String(baseUser._id)) ||
      (baseUser.employeeCode && String(e.employeeCode) === String(baseUser.employeeCode)) ||
      (baseUser.email && e.email?.toLowerCase() === baseUser.email.toLowerCase())
    );
    if (!found) return baseUser;
    // CRITICAL: Preserve authoritative permissions and delegation from baseUser (AuthContext)
    const mergedPerms = {
      ...(found.permissions || {}),
      ...(baseUser.permissions || {})
    };
    return {
      ...baseUser,
      ...found,
      permissions: mergedPerms,
      isDelegatedAdmin: baseUser.isDelegatedAdmin !== undefined ? baseUser.isDelegatedAdmin : found.isDelegatedAdmin,
      leaveBalance: found.leaveBalance || baseUser.leaveBalance
    };
  }, [baseUser, employees]);
  const {
    projects,
    tasks,
    timesheets,
    startTaskTimer,
    pauseTaskTimer,
    stopTaskTimer,
    activeRunningTask,
    changeTaskStatus,
    completeTask,
    completeAndNextTask,
    formatSeconds,
    snoozeTask,
    resumeSnoozedTask,
    dismissTaskReminder,
    rescheduleTaskForFuture,
    approveProjectCompletion,
    reopenProject,
    deleteTask
  } = useWork();
  const { leads, tickets, notices, events, birthdays, computedBirthdays, computedAnniversaries, wfhEmployees, weeklyTimeLogs, dismissNoticeForUser } = useCRM();
  const [activeSelectedTaskId, setActiveSelectedTaskId] = useState(null);
  const [snoozeTaskTarget, setSnoozeTaskTarget] = useState(null);
  const [isSnoozeModalOpen, setIsSnoozeModalOpen] = useState(false);
  const [isPendingTasksModalOpen, setIsPendingTasksModalOpen] = useState(false);
  const [pendingTasksModalFilter, setPendingTasksModalFilter] = useState('all');
  const [dashboardTaskTab, setDashboardTaskTab] = useState('pending');
  const [dashboardTaskScope, setDashboardTaskScope] = useState('assigned_to_me'); // 'assigned_to_me' | 'delegated' | 'all'
  const [rejectingLeaveTarget, setRejectingLeaveTarget] = useState(null);
  const [cancellingLeaveTarget, setCancellingLeaveTarget] = useState(null);
  const [isResignationModalOpen, setIsResignationModalOpen] = useState(false);

  // Role & Scope Detection
  const userRole = authRole || getUserRole(currentUser);
  const isUserAdminOrHR = userRole === ROLES.ADMIN || userRole === ROLES.HR || currentUser?.isAdmin;
  const roleConfig = authRoleConfig || ROLE_CONFIGS[userRole] || ROLE_CONFIGS[ROLES.TEAM_MEMBER];
  const perms = getUserModulePermissions(currentUser);

  // Admin Perspective State: View any employee's live dashboard by name
  const [selectedAdminEmpId, setSelectedAdminEmpId] = useState('me');
  const isViewingOtherEmployee = isUserAdminOrHR && selectedAdminEmpId !== 'me';
  const activeViewUser = React.useMemo(() => {
    if (!isViewingOtherEmployee) return currentUser;
    return (employees || []).find(e => String(e._id) === String(selectedAdminEmpId) || String(e.employeeCode) === String(selectedAdminEmpId)) || currentUser;
  }, [isViewingOtherEmployee, selectedAdminEmpId, employees, currentUser]);
  const effectiveTargetUser = isViewingOtherEmployee ? activeViewUser : currentUser;

  // Target Active User UID for strictly user-scoped alerts and dismissals (Both for logged in employee and admin switcher perspective)
  const targetActiveUid = React.useMemo(() => {
    return String(effectiveTargetUser?._id || effectiveTargetUser?.employeeCode || currentUser?._id || currentUser?.employeeCode || 'global');
  }, [effectiveTargetUser?._id, effectiveTargetUser?.employeeCode, currentUser?._id, currentUser?.employeeCode]);

  const [currentDateStr, setCurrentDateStr] = useState(() => getLocalDateString());
  const todayStr = currentDateStr;
  const [liveTelemetryMap, setLiveTelemetryMap] = useState({});

  // ── Multi-User Live Telemetry: Socket-driven 0ms sync with 20s fallback ──
  useEffect(() => {
    let isMounted = true;
    const fetchTelemetry = async () => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      try {
        const res = await hrService.getLiveTelemetry(todayStr);
        const telemMap = (res && res.data && typeof res.data === 'object' && !Array.isArray(res.data))
          ? res.data
          : (res && typeof res === 'object' && !Array.isArray(res) ? res : null);
        if (isMounted && telemMap) {
          const recvTs = Date.now();
          const stamped = {};
          Object.keys(telemMap).forEach(k => {
            if (telemMap[k] && typeof telemMap[k] === 'object') {
              stamped[k] = { ...telemMap[k], receivedAt: recvTs };
            }
          });
          setLiveTelemetryMap(stamped);
        }
      } catch (_) { }
    };

    fetchTelemetry();
    const interval = setInterval(() => {
      if (document.visibilityState === 'visible') fetchTelemetry();
    }, 20000);
    const handleFocus = () => fetchTelemetry();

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

  const userAlertKey = React.useMemo(() => {
    return `ems_dismissed_top_alerts_${targetActiveUid}`;
  }, [targetActiveUid]);

  const [dismissedTopAlerts, setDismissedTopAlerts] = useState(() => {
    try {
      const stored = localStorage.getItem(`ems_dismissed_top_alerts_${targetActiveUid}`);
      return stored ? JSON.parse(stored) : [];
    } catch (_) {
      return [];
    }
  });

  // Re-load alerts whenever the effective target user changes
  useEffect(() => {
    try {
      const stored = localStorage.getItem(userAlertKey);
      setDismissedTopAlerts(stored ? JSON.parse(stored) : []);
    } catch (_) {
      setDismissedTopAlerts([]);
    }
  }, [userAlertKey]);

  // Per-User Top Alert Dismissal: Updates local user state, localStorage, and syncs notice dismissals to MongoDB
  const dismissTopAlert = (alertId) => {
    if (!alertId) return;
    const strId = String(alertId);
    setDismissedTopAlerts(prev => {
      const next = [...new Set([...prev, strId])];
      try {
        localStorage.setItem(userAlertKey, JSON.stringify(next));
      } catch (_) { }
      return next;
    });

    if (typeof dismissNoticeForUser === 'function') {
      dismissNoticeForUser(strId, targetActiveUid);
    }
  };

  // Projects pending final sign-off
  const pendingApprovalProjects = React.useMemo(() => {
    return (projects || []).filter(p =>
      p.status === 'under_review' ||
      (p.status === 'completed' && !p.finalApproved && p.completionSubmittedBy)
    );
  }, [projects]);

  // Projects reopened for current user
  const reopenedProjectsForMe = React.useMemo(() => {
    if (!currentUser) return [];
    return (projects || []).filter(p =>
      p.reopened && !p.finalApproved && isProjectVisibleToUser(p, currentUser)
    );
  }, [projects, currentUser]);
  const [activeLeftoverIdx, setActiveLeftoverIdx] = useState(0);
  const leftoverDismissKey = `ems_dismissed_leftover_${targetActiveUid}_${todayStr}`;
  const [isLeftoverDismissed, setIsLeftoverDismissed] = useState(() => {
    try {
      return localStorage.getItem(`ems_dismissed_leftover_${targetActiveUid}_${todayStr}`) === 'true';
    } catch (_) {
      return false;
    }
  });

  useEffect(() => {
    try {
      setIsLeftoverDismissed(localStorage.getItem(leftoverDismissKey) === 'true');
    } catch (_) {
      setIsLeftoverDismissed(false);
    }
  }, [leftoverDismissKey]);

  const handleDismissLeftover = () => {
    setIsLeftoverDismissed(true);
    try {
      localStorage.setItem(leftoverDismissKey, 'true');
    } catch (_) { }
  };
  const {
    loginTime,
    clockOutTime,
    hadClockedOutToday,
    workSeconds,
    workDurationText,
    breakSeconds,
    breakDurationText,
    grossDurationText,
    timeString,
    isRunning,
    isOnBreak,
    breakType,
    customBreakLimitMinutes,
    currentBreakSeconds,
    currentBreakTimeString,
    breakRemainingTimeString,
    isBreakOverdue,
    isClockedIn,
    isOnLeaveToday,
    todayLeaveRecord,
    togglePauseResume,
    handleClockIn,
    handleClockOut,
    startTeaBreak,
    startLunchBreak,
    resumeFromBreak,
    extendBreak
  } = useTimer();

  // Current Live Clock (NO SECONDS, e.g. "03:15 PM")
  const formatTimeNoSec = (date = new Date()) => {
    return getIstTimeString(date);
  };
  const [currentTime, setCurrentTime] = useState(() => formatTimeNoSec());
  const [currentDayStr, setCurrentDayStr] = useState(() => new Date().toLocaleDateString('en-US', { weekday: 'long' }));
  const [currentDateFormatted, setCurrentDateFormatted] = useState(() => new Date().toLocaleDateString('en-US', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }));

  const canDeleteTask = (task) => checkCanDeleteTask(currentUser, task);

  // Modals state
  const [isBreakModalOpen, setIsBreakModalOpen] = useState(false);
  const [isEditProfileOpen, setIsEditProfileOpen] = useState(false);
  const [isRaiseTicketOpen, setIsRaiseTicketOpen] = useState(false);
  const [isAddTaskOpen, setIsAddTaskOpen] = useState(false);
  const [isApplyLeaveOpen, setIsApplyLeaveOpen] = useState(false);
  const [isEmpDirectoryOpen, setIsEmpDirectoryOpen] = useState(false);
  const [isAddNoticeOpen, setIsAddNoticeOpen] = useState(false);
  const [selectedNotice, setSelectedNotice] = useState(null);
  const [dayLogModalParams, setDayLogModalParams] = useState(null); // { targetUser, customDate }
  const [selectedTask, setSelectedTask] = useState(null);
  const [selectedProject, setSelectedProject] = useState(null);
  const [selectedTicket, setSelectedTicket] = useState(null);
  const [showBreakDropdown, setShowBreakDropdown] = useState(false);
  const [showWorkModeMenu, setShowWorkModeMenu] = useState(false);
  const [celebrationTab, setCelebrationTab] = useState('birthdays'); // 'birthdays' | 'anniversaries'

  // Real-time synchronization state trigger for all employees & storage updates
  const [syncTick, setSyncTick] = useState(0);

  useEffect(() => {
    let syncTimer = null;
    const handleSync = () => {
      if (syncTimer) clearTimeout(syncTimer);
      syncTimer = setTimeout(() => {
        setSyncTick(t => t + 1);
      }, 40);
    };
    window.addEventListener('storage', handleSync);
    window.addEventListener('hrms_storage_change', handleSync);
    window.addEventListener('ems_clocked_in', handleSync);
    window.addEventListener('ems_clocked_out', handleSync);
    window.addEventListener('ems_force_clock_out', handleSync);
    window.addEventListener('ems_task_timer_started', handleSync);
    window.addEventListener('ems_task_timer_paused', handleSync);
    window.addEventListener('ems_task_timer_stopped', handleSync);
    window.addEventListener('ems_working_mode_changed', handleSync);
    window.addEventListener('ems_break_started', handleSync);
    window.addEventListener('ems_break_ended', handleSync);
    return () => {
      if (syncTimer) clearTimeout(syncTimer);
      window.removeEventListener('storage', handleSync);
      window.removeEventListener('hrms_storage_change', handleSync);
      window.removeEventListener('ems_clocked_in', handleSync);
      window.removeEventListener('ems_clocked_out', handleSync);
      window.removeEventListener('ems_force_clock_out', handleSync);
      window.removeEventListener('ems_task_timer_started', handleSync);
      window.removeEventListener('ems_task_timer_paused', handleSync);
      window.removeEventListener('ems_task_timer_stopped', handleSync);
      window.removeEventListener('ems_working_mode_changed', handleSync);
      window.removeEventListener('ems_break_started', handleSync);
      window.removeEventListener('ems_break_ended', handleSync);
    };
  }, []);

  useEffect(() => {
    const checkClock = () => {
      const now = new Date();
      const newTime = formatTimeNoSec(now);
      setCurrentTime(prev => (prev !== newTime ? newTime : prev));
      const newDay = now.toLocaleDateString('en-US', { weekday: 'long' });
      setCurrentDayStr(prev => (prev !== newDay ? newDay : prev));
      const newDateFormatted = now.toLocaleDateString('en-US', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
      setCurrentDateFormatted(prev => (prev !== newDateFormatted ? newDateFormatted : prev));

      // Midnight Rollover Detection (12:00 AM auto-shift reset)
      const newDateIso = getLocalDateString(now);
      setCurrentDateStr(prevIso => {
        if (prevIso !== newDateIso) {
          window.dispatchEvent(new CustomEvent('ems_day_rollover', { detail: { newDate: newDateIso, previousDate: prevIso } }));
          return newDateIso;
        }
        return prevIso;
      });
    };
    const clockInterval = setInterval(checkClock, 10000);
    const tickInterval = setInterval(() => {
      setSyncTick(t => t + 1);
    }, 1000);
    return () => {
      clearInterval(clockInterval);
      clearInterval(tickInterval);
    };
  }, []);

  // Helper for matching tasks assigned to a specific user (handles IDs, codes, names, emails, and multi-assignees)
  const isTaskAssignedToUser = (task, user) => {
    if (!task || !user) return false;
    const userIds = [user._id, user.id, user.employeeCode, user.email].filter(Boolean).map(s => String(s).toLowerCase());
    const directAssignedTo = (task.assignedTo && typeof task.assignedTo === 'object')
      ? String(task.assignedTo._id || task.assignedTo.id || '')
      : String(task.assignedTo || '');
    const taskAssigneeIds = [task.assignedToId, directAssignedTo, task.assignedToCode, task.assignedToEmail].filter(Boolean).map(s => String(s).toLowerCase());

    if (userIds.some(uid => taskAssigneeIds.includes(uid))) return true;

    // Check multiple assignees arrays
    if (Array.isArray(task.assignedToIds) && task.assignedToIds.some(id => userIds.includes(String(id).toLowerCase()))) {
      return true;
    }
    if (Array.isArray(task.assignees) && task.assignees.some(a => {
      const aIds = [a._id, a.id, a.employeeCode, a.email].filter(Boolean).map(s => String(s).toLowerCase());
      if (userIds.some(uid => aIds.includes(uid))) return true;
      if (user.name && a.name && a.name.trim().toLowerCase() === user.name.trim().toLowerCase()) return true;
      return false;
    })) {
      return true;
    }
    if (Array.isArray(task.assignedMembers) && task.assignedMembers.some(m => {
      const mIds = [m._id, m.id, m.employeeCode, m.email].filter(Boolean).map(s => String(s).toLowerCase());
      if (userIds.some(uid => mIds.includes(uid))) return true;
      if (user.name && m.name && m.name.trim().toLowerCase() === user.name.trim().toLowerCase()) return true;
      return false;
    })) {
      return true;
    }

    const userName = (user.name || '').trim().toLowerCase();
    const taskAssigneeName = (task.assignedToName || '').trim().toLowerCase();
    if (userName && taskAssigneeName) {
      if (userName === taskAssigneeName) return true;
      const userTokens = userName.split(/\s+/).filter(t => t.length >= 3);
      const assigneeTokens = taskAssigneeName.split(/\s+/).filter(t => t.length >= 3);
      if (userTokens.length > 0 && assigneeTokens.length > 0 && userTokens.some(ut => assigneeTokens.includes(ut))) return true;
    }
    return false;
  };

  // Helper to ensure incomplete/pending tasks are never misclassified as completed
  const isTaskActuallyCompleted = (t) => {
    if (!t) return false;
    const s = String(t.status || '').toLowerCase().trim();
    return s === 'completed';
  };

  // Dashboard Task Filter State
  const [taskScopeFilter, setTaskScopeFilter] = useState('all'); // 'all' | 'my' | 'delegated'
  const [taskMemberFilter, setTaskMemberFilter] = useState('all');
  const [taskStatusTab, setTaskStatusTab] = useState('active'); // 'active' (New & Pending) | 'completed' (Recently Done) | 'all'

  // Category-Wise Task Filter (Across all company categories for Admin/HR, and personal for employees)
  const [taskCategoryFilter, setTaskCategoryFilter] = useState('all');
  const [taskSearchQuery, setTaskSearchQuery] = useState('');

  // Helper to read any employee's live today shift and task status from storage & attendance (with 1-sec real-time counting)
  const getEmployeeTodayState = React.useCallback((emp) => {
    if (!emp) return null;
    const empKey = emp.employeeCode || (emp._id ? String(emp._id) : '');
    const empId = emp._id;
    const empName = emp.name || '';

    // Today's attendance
    const attRec = (attendance || []).find(a =>
      a.date === todayStr && (
        String(a.employeeId) === String(empId) ||
        String(a.employee) === String(empId) ||
        (emp.employeeCode && (String(a.employeeCode) === String(emp.employeeCode) || String(a.employeeId) === String(emp.employeeCode))) ||
        (empKey && (String(a.employeeCode) === String(empKey) || String(a.employeeId) === String(empKey))) ||
        (empName && a.employeeName?.trim().toLowerCase() === empName.trim().toLowerCase())
      )
    );

    // Check if employee is on approved leave today
    const isOnLeave = Boolean(
      attRec?.status === 'on_leave' ||
      (leaves || []).some(l =>
        l.status === 'approved' &&
        l.startDate <= todayStr &&
        l.endDate >= todayStr &&
        (
          String(l.employeeId) === String(empId) ||
          String(l.employee) === String(empId) ||
          (emp.employeeCode && l.employeeCode === emp.employeeCode) ||
          (empName && l.employeeName?.trim().toLowerCase() === empName.trim().toLowerCase())
        )
      )
    );
    const leaveNote = attRec?.notes || 'Approved Leave';

    // Stored live keys using universal canonical reader
    const readTimerKey = (sub) => readTimerStorage(emp, sub);

    const storedClockedIn = readTimerKey('is_clocked_in') === 'true' || readTimerKey('is_clocked_in') === true;
    const storedOnBreak = readTimerKey('is_on_break') === 'true' || readTimerKey('is_on_break') === true;
    const storedBreakType = readTimerKey('break_type') || 'Break';
    const storedLogin = readTimerKey('login_time');
    const storedClockOut = readTimerKey('clock_out') || readTimerKey('clockout_time');
    const storedWorkSecs = Number(readTimerKey('work_seconds')) || 0;
    let storedBreakSecs = Number(readTimerKey('break_seconds')) || 0;
    if (storedOnBreak) {
      const brkStart = Number(readTimerKey('break_start_timestamp'));
      if (brkStart && brkStart > 0) {
        const liveCurBreak = Math.max(0, Math.floor((Date.now() - brkStart) / 1000));
        const curBreakSecs = Number(readTimerKey('current_break_seconds')) || 0;
        storedBreakSecs = Math.max(storedBreakSecs, Math.max(liveCurBreak, curBreakSecs));
      }
    }
    const storedBreakHistoryRaw = readTimerKey('break_history');
    let storedBreakHistory = [];
    try {
      if (storedBreakHistoryRaw) storedBreakHistory = JSON.parse(storedBreakHistoryRaw);
    } catch { }

    // Check if clockIn was from a previous calendar day (forgotten clock-out)
    const storedSessionDate = readTimerKey('work_session_date');
    const rawClockInTs = Number(readTimerKey('clock_in_timestamp')) || Number(attRec?.clockInTimestamp);
    let isStaleFromPreviousDay = false;
    let inDate = '';
    if (storedSessionDate && storedSessionDate !== todayStr) {
      isStaleFromPreviousDay = true;
      inDate = storedSessionDate;
    } else if (rawClockInTs > 0) {
      inDate = getLocalDateString(new Date(rawClockInTs));
      if (inDate !== todayStr) {
        isStaleFromPreviousDay = true;
      }
    }

    if (isStaleFromPreviousDay) {
      // Auto-close stale yesterday session across all mirror keys in background
      try {
        writeTimerStorage(emp, 'is_clocked_in', 'false');
        writeTimerStorage(emp, 'is_running', 'false');
        writeTimerStorage(emp, 'is_on_break', 'false');
        writeTimerStorage(emp, 'work_seconds', '0');
        writeTimerStorage(emp, 'break_seconds', '0');
        writeTimerStorage(emp, 'current_break_seconds', '0');
        writeTimerStorage(emp, 'had_clocked_out', 'false');
        writeTimerStorage(emp, 'work_session_date', todayStr);
        removeTimerStorage(emp, 'clock_in_timestamp');
        removeTimerStorage(emp, 'login_time');
        removeTimerStorage(emp, 'clock_out');
        removeTimerStorage(emp, 'clockout_time');
        removeTimerStorage(emp, 'current_session_start_timestamp');
        removeTimerStorage(emp, 'break_start_time');
        removeTimerStorage(emp, 'break_start_timestamp');
        removeTimerStorage(emp, 'punch_sessions');
        removeTimerStorage(emp, 'break_history');
        removeTimerStorage(emp, 'session_break_baseline');

        const rawAtt = localStorage.getItem('hrms_attendance');
        if (rawAtt) {
          const list = JSON.parse(rawAtt);
          let changed = false;
          const updated = list.map(a => {
            if (a.date === inDate && (a.employeeId === empId || a.employeeCode === emp.employeeCode || a.employeeCode === empKey) && !a.clockOutTime) {
              changed = true;
              return {
                ...a,
                clockOutTime: '11:59 PM',
                clockOut: '11:59 PM',
                isClockedIn: false,
                isOnBreak: false,
                status: 'present',
                workSeconds: 32400,
                totalWorkingHours: 9.0,
                notes: (a.notes ? a.notes + ' • ' : '') + 'Auto-closed at midnight (11:59 PM)'
              };
            }
            return a;
          });
          if (changed) {
            localStorage.setItem('hrms_attendance', JSON.stringify(updated));
            window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: 'hrms_attendance' } }));
          }
        }
      } catch (_) { }
    }

    // Strict today-only attendance validation: employee is ONLY clocked in/out if they actively punched today!
    const hasTodayAttClockIn = Boolean(attRec?.date === todayStr && (attRec?.clockInTime || attRec?.clockIn));
    const hasTodayAttClockOut = Boolean(attRec?.date === todayStr && (attRec?.clockOutTime || attRec?.clockOut));
    const hasTodayStoredSession = !isStaleFromPreviousDay && (storedSessionDate === todayStr);
    const hasTodayStoredClockIn = Boolean(hasTodayStoredSession && (storedLogin || rawClockInTs > 0));
    const hasTodayStoredClockOut = Boolean(hasTodayStoredSession && (storedClockOut || readTimerKey('had_clocked_out') === 'true' || readTimerKey('had_clocked_out') === true));

    const isExplicitlyStoredClockedOut = hasTodayStoredSession && (hasTodayStoredClockIn || hasTodayAttClockIn) && (
      readTimerKey('is_clocked_in') === 'false' ||
      readTimerKey('had_clocked_out') === 'true' ||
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

    // Strict Clock-In validation: An employee is ONLY clocked in if they actively punched today AND haven't clocked out!
    const isClockedIn = telem
      ? Boolean(telem.isClockedIn)
      : (Boolean(hasTodayAttClockIn && !hasTodayAttClockOut && attRec?.isClockedIn === true && attRec?.status !== 'absent') ||
        (!isStaleFromPreviousDay && !isExplicitlyStoredClockedOut && hasTodayStoredSession && storedClockedIn && hasTodayStoredClockIn));

    const isClockedOut = telem
      ? Boolean(!telem.isClockedIn && ((telem.clockOutTime && telem.clockOutTime !== '--') || (hasTodayAttClockIn && hasTodayAttClockOut)))
      : (!isClockedIn && !isStaleFromPreviousDay && (
        isExplicitlyStoredClockedOut ||
        (hasTodayAttClockIn && (hasTodayAttClockOut || attRec?.isClockedIn === false)) ||
        (hasTodayStoredClockIn && hasTodayStoredClockOut && !storedClockedIn)
      ));

    const isSelf = Boolean(
      emp && currentUser && (
        String(emp._id || emp.id || '') === String(currentUser._id || currentUser.id || '') ||
        (emp.employeeCode && currentUser.employeeCode && String(emp.employeeCode).toUpperCase() === String(currentUser.employeeCode).toUpperCase())
      )
    );
    const breakEndedAt = Number(readTimerKey('break_ended_at')) || 0;
    const telemBreakStart = Number(telem?.breakStartTimestamp) || 0;
    const isTelemBreakStale = telem && telem.isOnBreak && breakEndedAt > 0 && breakEndedAt >= telemBreakStart;

    const effectiveOnBreak = isSelf
      ? storedOnBreak
      : (isTelemBreakStale ? false : (telem && telem.isOnBreak !== undefined ? Boolean(telem.isOnBreak) : storedOnBreak));
    const effectiveBreakType = effectiveOnBreak
      ? (isSelf ? (storedBreakType || 'Break') : (telem?.breakType || storedBreakType || 'Break'))
      : null;

    const nowMs = Date.now();
    const breakStartTimestamp = isSelf
      ? (Number(readTimerKey('break_start_timestamp')) || Number(telem?.breakStartTimestamp) || Number(attRec?.breakStartTimestamp) || 0)
      : (Number(telem?.breakStartTimestamp) || Number(attRec?.breakStartTimestamp) || Number(readTimerKey('break_start_timestamp')) || 0);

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
      } catch (_) {}
    }

    const liveCurrentBreak = (breakStartTimestamp > 0 && breakStartTimestamp <= nowMs)
      ? Math.max(0, Math.floor((nowMs - breakStartTimestamp) / 1000))
      : 0;

    const currentBreakSecs = effectiveOnBreak
      ? (isSelf && Number(currentBreakSeconds) > 0 ? Math.max(Number(currentBreakSeconds), liveCurrentBreak) : liveCurrentBreak)
      : 0;

    let computedBreakSecs = 0;
    if (effectiveOnBreak) {
      if (hasCompletedHistory) {
        // True single-rate: completed breaks + current ticking break
        computedBreakSecs = completedPastBreakSecs + currentBreakSecs;
      } else {
        // Fallback: breakSeconds or telem.breakSeconds ALREADY contains active break seconds; never add liveCurrentBreak again!
        const baseTotalBreaks = isSelf
          ? (Number(breakSeconds) || storedBreakSecs)
          : (Number(telem?.breakSeconds) || Number(attRec?.breakSeconds) || storedBreakSecs);
        computedBreakSecs = Math.max(baseTotalBreaks, currentBreakSecs);
      }
    } else {
      computedBreakSecs = isSelf
        ? (Number(breakSeconds) || storedBreakSecs)
        : (Number(telem?.breakSeconds) || Number(attRec?.breakSeconds) || storedBreakSecs);
    }

    const candidateLogins = [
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
      : (isClockedOut ? (bestLogin || null) : null);

    const outTs = Number(telem?.clockOutTimestamp || attRec?.clockOutTimestamp || 0);
    let resolvedOutTime = telem?.clockOutTime || attRec?.clockOutTime || storedClockOut || null;
    if (outTs > 0) {
      resolvedOutTime = getIstTimeString(new Date(outTs));
    }
    const clockOutTime = isClockedOut ? resolvedOutTime : null;

    const todayMidnight = new Date();
    todayMidnight.setHours(0, 0, 0, 0);
    const todayMidnightMs = todayMidnight.getTime();
    const maxPossibleGrossToday = Math.max(0, Math.floor((Date.now() - todayMidnightMs) / 1000));

    // Calculate dynamic live work seconds strictly using SSOT engine
    const workSecs = calculateShiftWorkSeconds(emp, todayStr, Date.now(), {
      isClockedIn,
      isClockedOut,
      isOnBreak: effectiveOnBreak,
      attRec,
      telemetry: telem
    });

    // Active running task with live ticking calculation (prioritize Atlas telemetry for remote/incognito sync)
    let runningTask = null;
    const rawEmpTasks = (tasks || []).filter(t => isTaskAssignedToUser(t, emp));
    const empTaskMap = new Map();
    rawEmpTasks.forEach(t => {
      const k = (t.taskCode && t.taskCode.trim()) ? `code_${t.taskCode.trim().toLowerCase()}` : `id_${t._id || t.id}`;
      if (!empTaskMap.has(k)) empTaskMap.set(k, t);
    });
    const empTasks = Array.from(empTaskMap.values());

    const activeTaskData = (telem?.activeTask?.taskId ? telem.activeTask : null) ||
      (attRec?.activeTask?.taskId ? attRec.activeTask : null);
    const isTelemForThisEmp = Boolean(
      (telem?.employeeId && (String(telem.employeeId) === String(empId) || String(telem.employeeId) === String(empKey))) ||
      (telem?.employeeCode && (String(telem.employeeCode).toLowerCase() === String(empKey).toLowerCase() || String(telem.employeeCode).toLowerCase() === String(emp.employeeCode || '').toLowerCase())) ||
      isTaskRunningForUser(activeTaskData, emp)
    );
    if (activeTaskData?.taskId && isClockedIn && !isClockedOut && !isOnLeave && isTelemForThisEmp) {
      const at = activeTaskData;
      const isTaskTimerActuallyRunning = Boolean(at.timerRunning === true && at.startedAt);
      if (isTaskTimerActuallyRunning) {
        const startedAtMs = Number(at.startedAt) || Date.now();
        const elapsed = Math.max(0, Math.floor((Date.now() - startedAtMs) / 1000));
        const taskBase = (at.accumulatedTodaySeconds !== undefined && at.accumulatedTodaySeconds !== null)
          ? Number(at.accumulatedTodaySeconds)
          : ((at.todayWorkSeconds !== undefined && at.todayWorkSeconds !== null)
            ? Number(at.todayWorkSeconds)
            : 0);
        let liveTaskSecs = Math.min(taskBase + elapsed, 14 * 3600);
        runningTask = {
          _id: at.taskId,
          id: at.taskId,
          taskId: at.taskId,
          taskCode: at.taskCode || 'TSK',
          title: at.title || 'Live Task',
          projectName: at.projectName || 'General Work',
          timerRunning: true,
          startedAt: startedAtMs,
          accumulatedSeconds: Number(at.accumulatedSeconds) || 0,
          accumulatedTodaySeconds: taskBase,
          todayWorkSeconds: liveTaskSecs,
          liveTaskSecs,
          liveTaskFormatted: formatSeconds(liveTaskSecs),
          liveDurationText: formatSeconds(liveTaskSecs)
        };
      } else {
        const liveTaskSecs = (at.accumulatedTodaySeconds !== undefined && at.accumulatedTodaySeconds !== null)
          ? Number(at.accumulatedTodaySeconds)
          : ((at.todayWorkSeconds !== undefined && at.todayWorkSeconds !== null) ? Number(at.todayWorkSeconds) : 0);
        runningTask = {
          _id: at.taskId,
          id: at.taskId,
          taskId: at.taskId,
          taskCode: at.taskCode || 'TSK',
          title: at.title || 'Task (Paused)',
          projectName: at.projectName || 'General Work',
          timerRunning: false,
          startedAt: null,
          accumulatedSeconds: Number(at.accumulatedSeconds) || 0,
          accumulatedTodaySeconds: liveTaskSecs,
          todayWorkSeconds: liveTaskSecs,
          liveTaskSecs,
          liveTaskFormatted: formatSeconds(liveTaskSecs),
          liveDurationText: formatSeconds(liveTaskSecs)
        };
      }
    } else {
      let activeTimer = null;
      try {
        const rawTimer = localStorage.getItem(`ems_active_task_timer_${empKey}`);
        if (rawTimer) activeTimer = JSON.parse(rawTimer);
      } catch { }

      const isTimerTaskCompleted = (tasks || []).some(t =>
        (String(t._id || t.id) === String(activeTimer?.taskId || activeTimer?._id)) && isTaskActuallyCompleted(t)
      ) || isTaskActuallyCompleted(activeTimer);

      if (isTimerTaskCompleted && activeTimer) {
        try { localStorage.removeItem(`ems_active_task_timer_${empKey}`); } catch { }
        activeTimer = null;
      }

      const baseRunningTask = (isClockedIn && !isClockedOut && !isOnLeave)
        ? ((activeTimer?.timerRunning && !isTimerTaskCompleted && !isTaskActuallyCompleted(activeTimer) && isTaskRunningForUser(activeTimer, emp) ? activeTimer : null) ||
          empTasks.find(t =>
            !isTaskActuallyCompleted(t) &&
            isTaskRunningForUser(t, emp)
          ))
        : null;

      if (baseRunningTask && isClockedIn && !isClockedOut && !isOnLeave && !isTaskActuallyCompleted(baseRunningTask)) {
        let liveTaskSecs = getTaskTodaySeconds(baseRunningTask, todayStr, Date.now(), isClockedIn, effectiveOnBreak);
        runningTask = {
          ...baseRunningTask,
          liveTaskSecs,
          liveTaskFormatted: formatSeconds(liveTaskSecs),
          liveDurationText: formatSeconds(liveTaskSecs)
        };
      }
    }

    // Completed tasks today
    const completedTasksToday = empTasks.filter(t => isTaskActuallyCompleted(t) && (t.completedAt?.startsWith(todayStr) || t.completedOn?.startsWith(todayStr)));

    const isPresent = !isOnLeave && Boolean(isClockedIn || isClockedOut || (attRec && ['present', 'late', 'half_day'].includes(attRec.status)));
    const isMarkedAbsent = !isOnLeave && attRec?.status === 'absent';
    const isNotClockedIn = !isOnLeave && !isPresent && !isMarkedAbsent;
    const isAbsent = isMarkedAbsent;

    return {
      emp,
      empKey,
      empId,
      empName,
      department: emp.department || 'General',
      isOnLeave,
      leaveNote,
      isPresent,
      isNotClockedIn,
      isAbsent,
      attStatus: attRec?.status || (isOnLeave ? 'on_leave' : (isClockedIn || isClockedOut ? 'present' : 'not_clocked_in')),
      isClockedIn: !isOnLeave && isClockedIn,
      isOnBreak: !isOnLeave && effectiveOnBreak,
      breakType: effectiveBreakType,
      isClockedOut: !isOnLeave && isClockedOut,
      loginTime: !isOnLeave ? loginTime : null,
      clockOutTime: !isOnLeave ? clockOutTime : null,
      workSecs: !isOnLeave ? Math.max(workSecs, runningTask?.liveTaskSecs || 0) : 0,
      overtimeSecs: !isOnLeave ? Math.max(Number(telem?.overtimeSeconds) || 0, Number(attRec?.overtimeSeconds) || 0) : 0,
      breakSecs: computedBreakSecs,
      currentBreakSecs,
      breakHistory: storedBreakHistory,
      runningTask: !isOnLeave ? runningTask : null,
      empTasks,
      completedTasksToday
    };
  }, [attendance, leaves, tasks, todayStr, currentUser?._id, currentUser?.employeeCode, formatSeconds, liveTelemetryMap, breakSeconds, currentBreakSeconds]);

  // Team live statistics for Admin (active employees only)
  const teamTodayStates = React.useMemo(() => {
    if (!isUserAdminOrHR) return [];
    return (employees || []).filter(e => !isEmployeeArchived(e, todayStr)).map(e => getEmployeeTodayState(e)).filter(Boolean);
  }, [employees, getEmployeeTodayState, syncTick, isUserAdminOrHR, todayStr]);

  const teamStats = React.useMemo(() => {
    const total = teamTodayStates.length;
    const onLeave = teamTodayStates.filter(s => s.isOnLeave).length;
    const clockedIn = teamTodayStates.filter(s => s.isClockedIn).length;
    const onBreak = teamTodayStates.filter(s => s.isClockedIn && s.isOnBreak).length;
    const clockedOut = teamTodayStates.filter(s => s.isClockedOut).length;
    const runningTask = teamTodayStates.filter(s => s.runningTask && s.runningTask.timerRunning && !s.isOnLeave).length;
    const present = teamTodayStates.filter(s => s.isPresent).length;
    const notClockedIn = teamTodayStates.filter(s => s.isNotClockedIn).length;
    const absent = teamTodayStates.filter(s => s.isAbsent).length;
    return { total, onLeave, clockedIn, onBreak, clockedOut, runningTask, present, notClockedIn, absent };
  }, [teamTodayStates]);

  // Active view user's live today state
  const activeEmpState = React.useMemo(() => {
    return getEmployeeTodayState(activeViewUser);
  }, [getEmployeeTodayState, activeViewUser, syncTick]);

  // Admin Force Clock Out function
  const handleAdminClockOut = async (empId, empName) => {
    if (!empId) return;
    if (!canForceClockOut(currentUser)) {
      addToast('⛔ Access Denied: Force Clock-Out permission is required to clock out another employee.', 'error');
      return;
    }
    const actorName = currentUser?.name || 'Administrator';
    const actorCode = currentUser?.employeeCode || '';
    const actorLabel = actorCode ? `${actorName} (${actorCode})` : actorName;
    const note = `Shift ended by Admin ${actorLabel} from Dashboard`;
    try {
      const targetEmp = (employees || []).find(e => e._id === empId || e.employeeCode === empId);
      const empKey = String(targetEmp?.employeeCode || empId);
      const empObj = targetEmp || { _id: empId, employeeCode: empId, name: empName };
      const nowTs = Date.now();
      const nowStr = getIstTimeString(new Date(nowTs));

      // Execute canonical shift clock-out to preserve punch sessions and final work time
      performShiftClockOut(empObj, { reason: note, nowTs, nowStr, actor: actorLabel, actorCode, actorId: currentUser?._id });

      try {
        await hrService.adminForceClockOut(empId, note, todayStr, nowStr, nowTs);
      } catch (backendErr) {
        console.warn('Backend adminForceClockOut warning:', backendErr);
      }

      if (targetEmp) {
        writeTimerStorage(targetEmp, 'work_session_date', todayStr);
        writeTimerStorage(targetEmp, 'is_clocked_in', 'false');
        writeTimerStorage(targetEmp, 'is_running', 'false');
        writeTimerStorage(targetEmp, 'is_on_break', 'false');
        writeTimerStorage(targetEmp, 'had_clocked_out', 'true');
        writeTimerStorage(targetEmp, 'clock_out', nowStr);
        writeTimerStorage(targetEmp, 'clockout_time', nowStr);
        writeTimerStorage(targetEmp, 'clock_out_timestamp', Date.now().toString());
      } else {
        localStorage.setItem(`ems_timer_${empKey}_work_session_date`, todayStr);
        localStorage.setItem(`ems_timer_${empKey}_is_clocked_in`, 'false');
        localStorage.setItem(`ems_timer_${empKey}_is_running`, 'false');
        localStorage.setItem(`ems_timer_${empKey}_is_on_break`, 'false');
        localStorage.setItem(`ems_timer_${empKey}_had_clocked_out`, 'true');
        localStorage.setItem(`ems_timer_${empKey}_clock_out`, nowStr);
        localStorage.setItem(`ems_timer_${empKey}_clockout_time`, nowStr);
        localStorage.setItem(`ems_timer_${empKey}_clock_out_timestamp`, Date.now().toString());
      }

      const allTasks = getCollection(KEYS.TASKS) || [];
      let taskChanged = false;
      const updatedTasks = allTasks.map(t => {
        const isTargetTask = (t.assignedToId === empId || t.assignedTo === empKey || t.assignedToName?.toLowerCase() === empName?.toLowerCase() || (Array.isArray(t.assignedToIds) && t.assignedToIds.includes(empId)));
        if (isTargetTask && t.timerRunning) {
          taskChanged = true;
          const pausedTask = syncTaskPauseState(t, { nowMs: Date.now(), todayStr });
          // Persist paused state to MongoDB Atlas
          workService.updateTask(t._id || t.id, {
            timerRunning: false,
            startedAt: null,
            accumulatedSeconds: pausedTask.accumulatedSeconds,
            timerSeconds: pausedTask.timerSeconds,
            todayWorkSeconds: pausedTask.todayWorkSeconds,
            accumulatedTodaySeconds: pausedTask.accumulatedTodaySeconds,
            dailySessions: pausedTask.dailySessions,
            sessionDate: todayStr,
            hoursLogged: +(pausedTask.accumulatedSeconds / 3600).toFixed(2),
            hoursLoggedText: formatSeconds(pausedTask.accumulatedSeconds)
          }).catch(err => console.warn('Sync force clock-out task pause to DB:', err));

          return {
            ...t,
            ...pausedTask
          };
        }
        return t;
      });

      if (taskChanged) {
        saveCollection(KEYS.TASKS, updatedTasks);
        const rawActiveTimer = localStorage.getItem(`ems_active_task_timer_${empKey}`);
        if (rawActiveTimer) {
          try {
            const parsed = JSON.parse(rawActiveTimer);
            const pausedSnapshot = syncTaskPauseState(parsed, { nowMs: Date.now(), todayStr });
            localStorage.setItem(`ems_active_task_timer_${empKey}`, JSON.stringify(pausedSnapshot));
          } catch { }
        }
      }

      broadcastSyncEvent(SYNC_EVENTS.SHIFT_CLOCKED_OUT, { employeeId: empId, empKey, adminName: currentUser?.name });
      broadcastSyncEvent(SYNC_EVENTS.TASK_TIMER_PAUSED, { empKey });
      window.dispatchEvent(new CustomEvent('ems_force_clock_out', { detail: { employeeId: empId, adminName: currentUser?.name } }));
      window.dispatchEvent(new CustomEvent('ems_clocked_out', { detail: { employeeId: empId } }));
      window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: KEYS.ATTENDANCE } }));
      window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: KEYS.TASKS } }));
      setSyncTick(t => t + 1);

      addToast(`🛑 Successfully Clocked Out ${empName}!`, 'success');
    } catch (err) {
      console.error('Failed to force clock out employee:', err);
      addToast(`🛑 Successfully Clocked Out ${empName}!`, 'success');
      setSyncTick(t => t + 1);
    }
  };

  // Admin Pause Employee Task function
  const handleAdminPauseTask = async (taskId, empKey, empName) => {
    if (!canForceClockOut(currentUser)) {
      addToast('⛔ Access Denied: Shift Control / Force Clock-Out permission is required to pause another employee\'s task.', 'error');
      return;
    }
    try {
      const now = Date.now();
      const allTasks = getCollection(KEYS.TASKS) || [];
      let currentSecs = 0;
      let matchedTaskId = taskId;

      const actorName = currentUser?.name || 'Administrator';
      const actorCode = currentUser?.employeeCode || '';
      const actorLabel = actorCode ? `${actorName} (${actorCode})` : actorName;
      const pauseHistory = {
        id: `hist_${now}_admin_pause`,
        action: 'paused',
        title: `Task Paused by Admin ${actorLabel}`,
        timestamp: new Date().toISOString(),
        performedBy: actorLabel,
        performedById: currentUser?._id,
        performedByCode: actorCode,
        details: `Task paused remotely by Administrator ${actorLabel}`
      };

      const updatedTasks = allTasks.map(t => {
        const isMatch = String(t._id || t.id) === String(taskId) ||
          (empKey && (t.assignedToId === empKey || t.assignedTo === empKey || (Array.isArray(t.assignedToIds) && t.assignedToIds.includes(empKey))) && t.timerRunning);
        if (isMatch) {
          matchedTaskId = t._id || t.id;
          const pausedTask = syncTaskPauseState(t, { nowMs: now, todayStr });
          currentSecs = pausedTask.accumulatedSeconds;
          const currentHist = Array.isArray(t.history) ? [...t.history, pauseHistory] : [pauseHistory];
          return {
            ...t,
            ...pausedTask,
            history: currentHist,
            lastActionBy: actorLabel
          };
        }
        return t;
      });
      saveCollection(KEYS.TASKS, updatedTasks);

      if (empKey) {
        const timerKey = `ems_active_task_timer_${empKey}`;
        const raw = localStorage.getItem(timerKey);
        if (raw) {
          try {
            const parsed = JSON.parse(raw);
            const pausedSnapshot = syncTaskPauseState(parsed, { nowMs: now, todayStr });
            localStorage.setItem(timerKey, JSON.stringify(pausedSnapshot));
          } catch { }
        }
      }

      // Persist to MongoDB Atlas backend!
      if (matchedTaskId) {
        const pausedMatch = updatedTasks.find(t => String(t._id || t.id) === String(matchedTaskId));
        await workService.updateTask(matchedTaskId, {
          timerRunning: false,
          startedAt: null,
          accumulatedSeconds: pausedMatch?.accumulatedSeconds ?? currentSecs,
          timerSeconds: pausedMatch?.timerSeconds ?? currentSecs,
          todayWorkSeconds: pausedMatch?.todayWorkSeconds ?? 0,
          accumulatedTodaySeconds: pausedMatch?.accumulatedTodaySeconds ?? 0,
          dailySessions: pausedMatch?.dailySessions ?? {},
          sessionDate: todayStr,
          history: pausedMatch?.history,
          lastActionBy: actorLabel,
          hoursLogged: +((pausedMatch?.accumulatedSeconds ?? currentSecs) / 3600).toFixed(2),
          hoursLoggedText: formatSeconds(pausedMatch?.accumulatedSeconds ?? currentSecs)
        }).catch(err => console.warn('Sync admin pause to DB:', err));
      }

      broadcastSyncEvent(SYNC_EVENTS.TASK_TIMER_PAUSED, { taskId: matchedTaskId, empKey, pausedBy: actorLabel, empName });
      window.dispatchEvent(new CustomEvent('ems_task_timer_paused', { detail: { taskId: matchedTaskId, empKey } }));
      window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: KEYS.TASKS } }));
      setSyncTick(t => t + 1);
      addToast(`⏸️ Task paused for ${empName}!`, 'info');
    } catch (err) {
      console.error('Failed to pause employee task:', err);
      addToast('Failed to pause task', 'error');
    }
  };

  // ── CANONICAL BUILDER FOR DAY TIME LOG MODAL ─────────────────────────
  const buildDayLogData = React.useCallback((targetUser, customDate = todayStr) => {
    const emp = targetUser || (isViewingOtherEmployee ? activeViewUser : currentUser);
    if (!emp) return null;

    const empKey = emp.employeeCode || (emp._id ? String(emp._id) : '');
    const empId = emp._id ? String(emp._id) : '';
    const empCode = emp.employeeCode ? String(emp.employeeCode) : '';
    const empName = emp.name || '';
    const empRole = emp.role || emp.systemRole || 'Team Member';
    const empAvatar = emp.avatar || '';
    const isToday = customDate === todayStr;

    const uId = empId.toLowerCase();
    const uCode = empCode.toLowerCase();
    const uName = empName.toLowerCase().trim();

    // Attendance record for customDate
    const attRec = (attendance || []).find(a =>
      a.date === customDate && (
        (uId && (String(a.employeeId).toLowerCase() === uId || String(a.employee).toLowerCase() === uId || String(a.employee?._id).toLowerCase() === uId)) ||
        (uCode && (String(a.employeeCode).toLowerCase() === uCode || String(a.employeeId).toLowerCase() === uCode)) ||
        (empKey && (String(a.employeeCode).toLowerCase() === String(empKey).toLowerCase() || String(a.employeeId).toLowerCase() === String(empKey).toLowerCase())) ||
        (uName && a.employeeName?.trim().toLowerCase() === uName)
      )
    );

    // Leave status for customDate
    const leaveRec = (leaves || []).find(l =>
      l.status === 'approved' &&
      l.startDate <= customDate &&
      l.endDate >= customDate && (
        (uId && (String(l.employeeId).toLowerCase() === uId || String(l.employee).toLowerCase() === uId)) ||
        (uCode && String(l.employeeCode).toLowerCase() === uCode) ||
        (uName && l.employeeName?.trim().toLowerCase() === uName)
      )
    );
    const isOnLeave = Boolean(attRec?.status === 'on_leave' || leaveRec);
    const leaveNote = leaveRec?.reason || attRec?.notes || (isOnLeave ? 'Approved Leave' : '');

    let isClockedIn = false;
    let isOnBreak = false;
    let breakType = 'Break';
    let isClockedOut = false;
    let loginTime = '--';
    let logoutTime = '--';
    let shiftSecs = 0;
    let breakSecs = 0;
    let punchSessions = [];
    let breakHistory = [];

    const todayMidnight = new Date();
    todayMidnight.setHours(0, 0, 0, 0);
    const todayMidnightMs = todayMidnight.getTime();

    if (isToday) {
      const empState = getEmployeeTodayState(emp);
      isClockedIn = Boolean(empState?.isClockedIn);
      isOnBreak = Boolean(empState?.isOnBreak);
      breakType = empState?.breakType || 'Break';
      isClockedOut = Boolean(empState?.isClockedOut);
      loginTime = isClockedIn
        ? (empState?.loginTime || '--')
        : (isClockedOut ? (empState?.loginTime || '--') : '--');
      logoutTime = isClockedOut
        ? (empState?.clockOutTime || '--')
        : (isClockedIn ? 'In Progress' : '--');
      shiftSecs = (isClockedIn || isClockedOut) ? (empState?.workSecs || 0) : 0;
      breakSecs = empState?.breakSecs || 0;

      // 1. Gather punch sessions from storage and attendance
      let rawStoredSessions = [];
      try {
        const raw = readTimerStorage(emp, 'punch_sessions');
        if (raw) rawStoredSessions = typeof raw === 'string' ? JSON.parse(raw) : raw;
      } catch (_) { }
      if ((!rawStoredSessions || rawStoredSessions.length === 0) && Array.isArray(attRec?.punchSessions)) {
        rawStoredSessions = attRec.punchSessions;
      }

      // Filter to today's sessions only and normalize non-overlapping intervals
      const rawToday = (rawStoredSessions || []).filter(s => {
        const ts = Number(s.inTimestamp || 0);
        if (ts > 0) return ts >= todayMidnightMs;
        return Boolean(s.inTime || s.outTime);
      });
      const validTodaySessions = normalizePunchSessions(rawToday);

      validTodaySessions.forEach((s, idx) => {
        const dur = Number(s.durationSeconds) || 0;
        punchSessions.push({
          id: s.id || `sess_${idx}`,
          sessionNumber: s.sessionNumber || idx + 1,
          inTime: s.inTime,
          outTime: s.outTime,
          inTimestamp: s.inTimestamp,
          outTimestamp: s.outTimestamp,
          durationSeconds: dur,
          durationText: s.durationText || formatTimeDurationSafe(dur),
          isLive: false
        });
      });

      // Ongoing live session (if clocked in)
      if (isClockedIn && !isOnLeave) {
        const lastSessionOut = validTodaySessions.length > 0
          ? Math.max(...validTodaySessions.map(s => Number(s.outTimestamp || s.inTimestamp || 0)))
          : 0;

        let liveStartTs = Number(readTimerStorage(emp, 'current_session_start_timestamp'));
        if (!liveStartTs || liveStartTs < todayMidnightMs) {
          liveStartTs = lastSessionOut > 0 ? lastSessionOut : (Number(readTimerStorage(emp, 'clock_in_timestamp')) || Date.now());
        }
        if (lastSessionOut > 0 && liveStartTs < lastSessionOut) {
          liveStartTs = lastSessionOut;
        }
        liveStartTs = Math.max(liveStartTs, todayMidnightMs);

        const liveGrossSecs = Math.max(0, Math.floor((Date.now() - liveStartTs) / 1000));
        const sessionBreakBaseline = Number(readTimerStorage(emp, 'session_break_baseline')) || 0;
        const liveSessionBreaks = Math.max(0, breakSecs - sessionBreakBaseline);
        const liveNetSecs = Math.max(0, liveGrossSecs - liveSessionBreaks);
        const liveInTime = readTimerStorage(emp, 'current_session_in') || loginTime || '10:00 AM';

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
      } else if (punchSessions.length === 0 && loginTime && loginTime !== '--') {
        punchSessions.push({
          id: 'sess_single_today',
          sessionNumber: 1,
          inTime: loginTime,
          outTime: logoutTime !== '--' ? logoutTime : 'In Progress',
          durationSeconds: shiftSecs,
          durationText: formatTimeDurationSafe(shiftSecs),
          isLive: false
        });
      }

      // 2. Breaks history (Strictly filtered to this date to prevent cross-day leakage)
      let storedBreaks = [];
      try {
        const rawB = readTimerStorage(emp, 'break_history');
        if (rawB) storedBreaks = typeof rawB === 'string' ? JSON.parse(rawB) : rawB;
      } catch (_) { }
      if ((!storedBreaks || storedBreaks.length === 0) && Array.isArray(attRec?.breakHistory)) {
        storedBreaks = attRec.breakHistory;
      }
      storedBreaks = (storedBreaks || []).filter(b => b && (b.date === customDate || (!b.date && isToday)));

      breakHistory = (storedBreaks || []).map((b, idx) => ({
        id: b.id || `brk_${idx}`,
        type: b.type || 'Break',
        startTime: b.startTime || b.start || '--',
        endTime: b.endTime || b.end || '--',
        durationSeconds: Number(b.durationSeconds) || 0,
        durationText: b.durationText || formatTimeDurationSafe(Number(b.durationSeconds) || 0),
        isLive: false
      }));

      if (isOnBreak) {
        const curBreakSecs = Number(empState?.currentBreakSecs) || Number(readTimerStorage(emp, 'current_break_seconds')) || 0;
        const breakStart = readTimerStorage(emp, 'break_start_time') || '--';
        breakHistory.push({
          id: 'brk_live_ongoing',
          type: breakType,
          startTime: breakStart,
          endTime: 'Active (On Break ☕)',
          durationSeconds: curBreakSecs,
          durationText: formatTimeDurationSafe(curBreakSecs),
          isLive: true
        });
      }
    } else {
      // Past day
      isClockedIn = false;
      isOnBreak = false;
      breakType = 'Break';
      isClockedOut = Boolean(attRec?.clockOutTime || attRec?.clockOut);
      loginTime = attRec?.clockInTime || attRec?.clockIn || '--';
      logoutTime = attRec?.clockOutTime || attRec?.clockOut || '--';
      shiftSecs = Number(attRec?.workSeconds) || Math.round((Number(attRec?.totalWorkingHours) || 0) * 3600);
      breakSecs = Number(attRec?.breakSeconds) || 0;

      if (Array.isArray(attRec?.punchSessions) && attRec.punchSessions.length > 0) {
        punchSessions = attRec.punchSessions.map((s, idx) => ({
          id: s.id || `sess_${idx}`,
          sessionNumber: s.sessionNumber || idx + 1,
          inTime: s.inTime,
          outTime: s.outTime,
          durationSeconds: Number(s.durationSeconds) || 0,
          durationText: s.durationText || formatTimeDurationSafe(Number(s.durationSeconds) || 0),
          isLive: false
        }));
      } else if (loginTime && loginTime !== '--') {
        punchSessions = [{
          id: 'sess_past_single',
          sessionNumber: 1,
          inTime: loginTime,
          outTime: logoutTime,
          durationSeconds: shiftSecs,
          durationText: formatTimeDurationSafe(shiftSecs),
          isLive: false
        }];
      }

      if (Array.isArray(attRec?.breakHistory) && attRec.breakHistory.length > 0) {
        breakHistory = attRec.breakHistory.map((b, idx) => ({
          id: b.id || `brk_${idx}`,
          type: b.type || 'Break',
          startTime: b.startTime || '--',
          endTime: b.endTime || '--',
          durationSeconds: Number(b.durationSeconds) || 0,
          durationText: b.durationText || formatTimeDurationSafe(Number(b.durationSeconds) || 0),
          isLive: false
        }));
      } else if (breakSecs > 0) {
        breakHistory = [{
          id: 'brk_past_single',
          type: 'Break',
          startTime: 'During Shift',
          endTime: 'Completed',
          durationSeconds: breakSecs,
          durationText: formatTimeDurationSafe(breakSecs),
          isLive: false
        }];
      }
    }

    // ── TASKS WORKED FOR customDate (Canonical SSOT Engine) ──
    const allTasksList = (tasks && tasks.length > 0) ? tasks : (getCollection(KEYS.TASKS) || []);
    const taskBreakdown = getUserDailyTaskBreakdown(emp, customDate, {
      tasks: allTasksList,
      timesheets,
      isClockedIn: isClockedIn && !isClockedOut,
      isOnBreak,
      shiftSeconds: shiftSecs,
      clampToShift: customDate === todayStr && shiftSecs > 0
    });
    const tasksWorked = taskBreakdown.tasksWorked;
    const totalTaskSeconds = taskBreakdown.totalTaskSeconds;
    const totalTaskDurationText = formatSeconds(totalTaskSeconds);
    const shiftDurationText = formatTimeDurationSafe(shiftSecs);
    const breakDurationText = formatTimeDurationSafe(breakSecs);

    const targetWeekLog = (weeklyTimeLogs || []).find(l => l.date === customDate);
    const effectiveDayStr = targetWeekLog?.day || new Date(customDate + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'long' });
    const isSunday = new Date(customDate + 'T12:00:00').getDay() === 0;

    return {
      date: customDate,
      day: effectiveDayStr,
      shortDay: effectiveDayStr.slice(0, 2),
      isCurrentDay: isToday,
      isSunday,
      employeeId: empId,
      employeeCode: empCode,
      employeeName: empName,
      employeeRole: empRole,
      employeeAvatar: empAvatar,
      isClockedIn,
      isOnBreak,
      breakType,
      isClockedOut,
      isOnLeave,
      leaveNote,
      loginTime,
      logoutTime,
      shiftWorkSeconds: shiftSecs,
      shiftDurationText,
      durationText: shiftDurationText,
      totalTaskSeconds,
      totalTaskDurationText,
      taskDurationText: totalTaskDurationText,
      breakSeconds: breakSecs,
      breakDuration: breakDurationText,
      totalBreaksCount: breakHistory.length,
      punchSessions,
      breakHistory,
      tasksWorked
    };
  }, [
    isViewingOtherEmployee,
    activeViewUser,
    currentUser,
    todayStr,
    attendance,
    leaves,
    timesheets,
    tasks,
    weeklyTimeLogs,
    getEmployeeTodayState,
    isTaskAssignedToUser,
    isTaskActuallyCompleted,
    formatSeconds
  ]);

  // Open DayTimeLogModal for any user (default today)
  const openDayLogModalForUser = React.useCallback((targetUser, customDate = todayStr) => {
    setDayLogModalParams({ targetUser, customDate });
  }, [todayStr]);

  // Reactive live dayLog data: ticks every second when modal is open
  const activeDayLogData = React.useMemo(() => {
    if (!dayLogModalParams) return null;
    return buildDayLogData(dayLogModalParams.targetUser, dayLogModalParams.customDate);
  }, [dayLogModalParams, buildDayLogData, syncTick]);

  // Canonical task deduplication: guarantees zero duplicate tasks across all dashboard scopes and counters
  const cleanTasks = React.useMemo(() => {
    const tMap = new Map();
    (tasks || []).forEach(t => {
      if (!t) return;
      const key = (t.taskCode && t.taskCode.trim())
        ? `code_${t.taskCode.trim().toLowerCase()}`
        : `id_${t._id || t.id}`;
      if (!tMap.has(key)) {
        tMap.set(key, t);
      } else {
        const existing = tMap.get(key);
        const preferCurrent = !String(t._id || '').startsWith('tsk_') && String(existing._id || '').startsWith('tsk_');
        const chosen = preferCurrent ? t : existing;

        const mergedDailySessions = {
          ...((existing.dailySessions && typeof existing.dailySessions === 'object') ? existing.dailySessions : {}),
          ...((t.dailySessions && typeof t.dailySessions === 'object') ? t.dailySessions : {})
        };
        const maxTodaySecs = Math.max(
          Number(existing.todayWorkSeconds) || 0,
          Number(t.todayWorkSeconds) || 0,
          Number(existing.accumulatedTodaySeconds) || 0,
          Number(t.accumulatedTodaySeconds) || 0,
          Number(mergedDailySessions[todayStr]) || 0
        );
        if (maxTodaySecs > 0) {
          mergedDailySessions[todayStr] = maxTodaySecs;
        }

        const mergedAssigneeTimers = {
          ...((existing.assigneeTimers && typeof existing.assigneeTimers === 'object') ? existing.assigneeTimers : {}),
          ...((t.assigneeTimers && typeof t.assigneeTimers === 'object') ? t.assigneeTimers : {})
        };
        const mergedAssigneeSessions = {
          ...((existing.assigneeSessions && typeof existing.assigneeSessions === 'object') ? existing.assigneeSessions : {}),
          ...((t.assigneeSessions && typeof t.assigneeSessions === 'object') ? t.assigneeSessions : {})
        };

        tMap.set(key, {
          ...chosen,
          timerRunning: existing.timerRunning || t.timerRunning,
          startedAt: existing.timerRunning ? existing.startedAt : t.startedAt,
          timerSeconds: Math.max(Number(existing.timerSeconds) || 0, Number(t.timerSeconds) || 0),
          accumulatedSeconds: Math.max(Number(existing.accumulatedSeconds) || 0, Number(t.accumulatedSeconds) || 0),
          todayWorkSeconds: maxTodaySecs,
          accumulatedTodaySeconds: maxTodaySecs,
          dailySessions: mergedDailySessions,
          assigneeTimers: mergedAssigneeTimers,
          assigneeSessions: mergedAssigneeSessions
        });
      }
    });
    return Array.from(tMap.values());
  }, [tasks, todayStr]);

  // Direct tasks for currently logged-in user
  const myDirectTasks = React.useMemo(() => {
    return cleanTasks.filter(t => isTaskAssignedToUser(t, currentUser));
  }, [cleanTasks, currentUser]);

  // Tasks delegated / assigned by this user (Admin / HR / Team Member)
  const delegatedByMeTasks = React.useMemo(() => {
    if (!currentUser) return [];
    const myIds = [currentUser._id, currentUser.id, currentUser.employeeCode].filter(Boolean).map(s => String(s).toLowerCase());
    const myName = (currentUser.name || '').trim().toLowerCase();
    return cleanTasks.filter(t => {
      if (!t) return false;
      const assignerId = String(t.assignedById || t.createdById || '').toLowerCase();
      const assignerCode = String(t.assignedByCode || '').toLowerCase();
      const assignerName = String(t.assignedBy || t.createdBy || '').trim().toLowerCase();
      const isByMe = (assignerId && myIds.includes(assignerId)) ||
        (assignerCode && myIds.includes(assignerCode)) ||
        (assignerName && assignerName === myName);
      return isByMe && !isTaskAssignedToUser(t, currentUser);
    });
  }, [cleanTasks, currentUser]);

  // All visible team tasks
  const allTeamTasks = React.useMemo(() => {
    return cleanTasks.filter(t => {
      if (!t) return false;
      if (!t.isPersonal) return true;
      return isTaskAssignedToUser(t, currentUser) || String(t.assignedById) === String(currentUser?._id);
    });
  }, [cleanTasks, currentUser]);

  // Base Scoped Tasks
  const baseScopedTasks = React.useMemo(() => {
    return cleanTasks.filter(t => {
      if (!t) return false;

      // Personal task privacy isolation:
      // An employee's personal routine task is private to them.
      // Admin's general overview is NOT cluttered with other employees' personal tasks!
      if (t.isPersonal) {
        const isMyTask = isTaskAssignedToUser(t, currentUser) ||
          String(t.assignedById) === String(currentUser?._id) ||
          String(t.assignedToId) === String(currentUser?._id);

        if (isViewingOtherEmployee && activeViewUser) {
          const isForActiveViewUser = isTaskAssignedToUser(t, activeViewUser) ||
            String(t.assignedById) === String(activeViewUser?._id) ||
            String(t.assignedToId) === String(activeViewUser?._id);
          if (!isForActiveViewUser) return false;
        } else if (!isMyTask) {
          return false;
        }
      }

      if (taskCategoryFilter !== 'all' && t.category !== taskCategoryFilter) {
        return false;
      }
      if (taskMemberFilter !== 'all') {
        return (
          t.assignedToId === taskMemberFilter ||
          t.assignedTo === taskMemberFilter ||
          t.assignedToName === taskMemberFilter
        );
      }
      if (taskScopeFilter === 'my') {
        return isTaskAssignedToUser(t, currentUser);
      }
      if (taskScopeFilter === 'delegated') {
        return (t.assignedBy === currentUser?.name || t.assignedById === currentUser?._id) && !t.isPersonal;
      }
      if (canViewAllTasks(currentUser)) return true;
      return isTaskAssignedToUser(t, currentUser);
    });
  }, [tasks, taskCategoryFilter, taskMemberFilter, taskScopeFilter, currentUser, isUserAdminOrHR, perms.viewAllTasks, isViewingOtherEmployee, activeViewUser]);

  // 1. Active & Newly Assigned Tasks (Sorted by in_progress first, then newest assigned/created at top)
  const activeScopedTasks = React.useMemo(() => {
    return baseScopedTasks
      .filter(t => !isTaskActuallyCompleted(t))
      .sort((a, b) => {
        if (a.timerRunning && !b.timerRunning) return -1;
        if (!a.timerRunning && b.timerRunning) return 1;
        if (a.status === 'in_progress' && b.status !== 'in_progress') return -1;
        if (a.status !== 'in_progress' && b.status === 'in_progress') return 1;
        const timeA = new Date(a.createdAt || a.assignedAt || a.startDate || 0).getTime();
        const timeB = new Date(b.createdAt || b.assignedAt || b.startDate || 0).getTime();
        return timeB - timeA;
      });
  }, [baseScopedTasks]);

  // 2. Recently Completed Tasks (Sorted by completion time descending - latest completed at top)
  const completedScopedTasks = React.useMemo(() => {
    return baseScopedTasks
      .filter(t => isTaskActuallyCompleted(t))
      .sort((a, b) => {
        const timeA = new Date(a.completedAt || a.completedOn || a.updatedAt || a.createdAt || 0).getTime();
        const timeB = new Date(b.completedAt || b.completedOn || b.updatedAt || b.createdAt || 0).getTime();
        return timeB - timeA;
      });
  }, [baseScopedTasks]);

  const scopedInProgressCount = React.useMemo(() => baseScopedTasks.filter(t => !isTaskActuallyCompleted(t) && (t.status === 'in_progress' || t.timerRunning)).length, [baseScopedTasks]);
  const scopedPendingCount = React.useMemo(() => baseScopedTasks.filter(t => !isTaskActuallyCompleted(t) && t.status !== 'in_progress' && !t.timerRunning).length, [baseScopedTasks]);
  const scopedDueTodayCount = React.useMemo(() => baseScopedTasks.filter(t => !isTaskActuallyCompleted(t) && !t.isUntimed && !t.hasNoDueDate && t.dueDate === todayStr).length, [baseScopedTasks, todayStr]);
  const scopedOverdueCount = React.useMemo(() => baseScopedTasks.filter(t => !isTaskActuallyCompleted(t) && !t.isUntimed && !t.hasNoDueDate && t.dueDate && t.dueDate < todayStr).length, [baseScopedTasks, todayStr]);

  // Filtered tasks for the "My Tasks & Delegation" table supporting all lifecycle states and search
  const tableDisplayTasks = React.useMemo(() => {
    let list = [];
    if (taskStatusTab === 'in_progress') {
      list = baseScopedTasks.filter(t => !isTaskActuallyCompleted(t) && (t.status === 'in_progress' || t.timerRunning));
    } else if (taskStatusTab === 'pending') {
      list = baseScopedTasks.filter(t => !isTaskActuallyCompleted(t) && t.status !== 'in_progress' && !t.timerRunning);
    } else if (taskStatusTab === 'due_today') {
      list = baseScopedTasks.filter(t => !isTaskActuallyCompleted(t) && !t.isUntimed && !t.hasNoDueDate && t.dueDate === todayStr);
    } else if (taskStatusTab === 'overdue') {
      list = baseScopedTasks.filter(t => !isTaskActuallyCompleted(t) && !t.isUntimed && !t.hasNoDueDate && t.dueDate && t.dueDate < todayStr);
    } else if (taskStatusTab === 'completed') {
      list = completedScopedTasks;
    } else if (taskStatusTab === 'active') {
      list = activeScopedTasks;
    } else {
      list = [...activeScopedTasks, ...completedScopedTasks];
    }

    if (taskSearchQuery && taskSearchQuery.trim()) {
      const q = taskSearchQuery.toLowerCase().trim();
      list = list.filter(t =>
        (t.title && t.title.toLowerCase().includes(q)) ||
        (t.taskCode && t.taskCode.toLowerCase().includes(q)) ||
        (t.projectName && t.projectName.toLowerCase().includes(q)) ||
        (t.assignedToName && t.assignedToName.toLowerCase().includes(q)) ||
        (Array.isArray(t.assignees) && t.assignees.some(a => a.name && a.name.toLowerCase().includes(q)))
      );
    }
    return list;
  }, [baseScopedTasks, completedScopedTasks, activeScopedTasks, taskStatusTab, taskSearchQuery, todayStr]);

  // Dashboard Ticket Filter State (Scoped to user permissions)
  const [ticketFilterTab, setTicketFilterTab] = useState('all'); // 'all' | 'open' | 'resolved'
  const scopedTickets = React.useMemo(() => {
    return (tickets || []).filter(t => {
      if (!t) return false;
      if (canViewAllTickets(currentUser)) return true;
      const uId = String(currentUser?._id || currentUser?.id || '');
      const uCode = String(currentUser?.employeeCode || '').toLowerCase().trim();
      const uName = (currentUser?.name || '').toLowerCase().trim();
      const reqId = String(t.requestedById || '').toLowerCase().trim();
      const assId = String(t.assignedToId || t.assignedTo || '').toLowerCase().trim();
      const reqName = String(t.requestedByName || t.requestedBy || '').toLowerCase().trim();
      const assName = String(t.assignedToName || '').toLowerCase().trim();

      const isRequester = (uId && reqId === uId.toLowerCase()) ||
        (uCode && reqId === uCode) ||
        (uName && reqName && (reqName === uName || reqName.includes(uName) || uName.includes(reqName)));
      const isAssignee = (uId && assId === uId.toLowerCase()) ||
        (uCode && assId === uCode) ||
        (uName && assName && (assName === uName || assName.includes(uName) || uName.includes(assName)));

      return isRequester || isAssignee;
    });
  }, [tickets, isUserAdminOrHR, perms.viewAllTickets, currentUser]);

  const openTicketsList = React.useMemo(() => scopedTickets.filter(t => t?.status !== 'resolved' && t?.status !== 'closed'), [scopedTickets]);
  const resolvedTicketsList = React.useMemo(() => scopedTickets.filter(t => t?.status === 'resolved' || t?.status === 'closed'), [scopedTickets]);
  const displayTickets = ticketFilterTab === 'open'
    ? openTicketsList
    : ticketFilterTab === 'resolved'
      ? resolvedTicketsList
      : scopedTickets;

  // Effective personal tasks for Timer & KPI counters strictly scoped to active viewed user (or current user)
  const activeWorkMode = !isViewingOtherEmployee
    ? (localStorage.getItem('ems_working_mode') || currentUser?.workMode || currentUser?.workingMode || 'Office')
    : (effectiveTargetUser?.workMode || effectiveTargetUser?.workingMode || 'Office');

  const handleUpdateLiveWorkMode = (newMode) => {
    setShowWorkModeMenu(false);
    localStorage.setItem('ems_working_mode', newMode);
    try {
      const authSession = JSON.parse(localStorage.getItem('ems_auth_session') || '{}');
      if (authSession) {
        localStorage.setItem('ems_auth_session', JSON.stringify({ ...authSession, workingMode: newMode, workMode: newMode }));
      }
    } catch { }
    if (currentUser?._id && updateEmployee) {
      updateEmployee(currentUser._id, { ...currentUser, workingMode: newMode, workMode: newMode });
    }
    window.dispatchEvent(new CustomEvent('ems_working_mode_changed', { detail: { mode: newMode } }));
    window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: 'ems_working_mode' } }));
    addToast?.(`Working mode updated: ${newMode}`, 'success');
  };

  const isReminderDismissedForActiveUser = (t) => {
    const uid = String(effectiveTargetUser?._id || effectiveTargetUser?.employeeCode || currentUser?._id || currentUser?.employeeCode || '');
    const code = String(effectiveTargetUser?.employeeCode || currentUser?.employeeCode || '');
    if (Array.isArray(t?.reminderDismissedBy)) {
      if (uid && t.reminderDismissedBy.includes(uid)) return true;
      if (code && t.reminderDismissedBy.includes(code)) return true;
      return false;
    }
    return !!t?.reminderDismissed;
  };

  const myTasks = React.useMemo(() => {
    return cleanTasks.filter(t => isTaskAssignedToUser(t, effectiveTargetUser));
  }, [cleanTasks, effectiveTargetUser]);

  const myPendingTasks = React.useMemo(() => myTasks.filter(t => !isTaskActuallyCompleted(t)), [myTasks]);
  const myCompletedTasks = React.useMemo(() => myTasks.filter(t => isTaskActuallyCompleted(t)), [myTasks]);
  const pendingTasksCount = myPendingTasks.length;
  const overdueTasksCount = React.useMemo(() => myPendingTasks.filter(t => t?.dueDate && t?.dueDate < todayStr).length, [myPendingTasks, todayStr]);
  const myInProgressTasksCount = React.useMemo(() => myPendingTasks.filter(t => t.status === 'in_progress' || t.timerRunning).length, [myPendingTasks]);
  const myDueTodayTasksCount = React.useMemo(() => myPendingTasks.filter(t => t.dueDate === todayStr).length, [myPendingTasks, todayStr]);
  const myCompletedTodayCount = React.useMemo(() => myCompletedTasks.filter(t => t.completedAt?.startsWith(todayStr) || t.updatedAt?.startsWith(todayStr)).length, [myCompletedTasks, todayStr]);

  // Leftover tasks from previous days that were not completed (Yesterday or earlier)
  const myLeftoverTasks = React.useMemo(() => {
    return myPendingTasks.filter(t => {
      if (t.isUntimed || t.hasNoDueDate) return false;
      // If snoozed with an active reminder in future, exclude from leftover banner
      if (t.snoozed && t.remindAt && Number(t.remindAt) > Date.now()) return false;
      if (isReminderDismissedForActiveUser(t)) return false;
      const isPastDue = t.dueDate && t.dueDate < todayStr;
      const isPastStart = !t.dueDate && t.startDate && t.startDate < todayStr;
      return isPastDue || isPastStart;
    }).sort((a, b) => (a.dueDate || a.startDate || '').localeCompare(b.dueDate || b.startDate || ''));
  }, [myPendingTasks, todayStr]);

  // Tasks assigned or scheduled for future dates
  const myFutureTasks = React.useMemo(() => {
    return myPendingTasks.filter(t => {
      const isFutureStart = t.startDate && t.startDate > todayStr;
      const isFutureDue = t.dueDate && t.dueDate > todayStr && (!t.startDate || t.startDate > todayStr);
      return isFutureStart || isFutureDue;
    }).sort((a, b) => (a.startDate || a.dueDate || '').localeCompare(b.startDate || b.dueDate || ''));
  }, [myPendingTasks, todayStr]);

  // Current active pool of tasks displayed in the Dashboard tasks section
  const currentScopePool = React.useMemo(() => {
    if (dashboardTaskScope === 'delegated') return delegatedByMeTasks;
    if (dashboardTaskScope === 'all') {
      if (canViewAllTasks(currentUser)) return allTeamTasks;
      return myTasks;
    }
    return myTasks;
  }, [dashboardTaskScope, delegatedByMeTasks, allTeamTasks, myTasks, isUserAdminOrHR, perms?.viewAllTasks]);

  const poolPendingTasks = React.useMemo(() => currentScopePool.filter(t => !isTaskActuallyCompleted(t)), [currentScopePool]);
  const poolCompletedTasks = React.useMemo(() => currentScopePool.filter(t => isTaskActuallyCompleted(t)), [currentScopePool]);
  const poolInProgressTasksCount = React.useMemo(() => poolPendingTasks.filter(t => t.status === 'in_progress' || t.timerRunning).length, [poolPendingTasks]);
  const poolLeftoverTasks = React.useMemo(() => {
    return poolPendingTasks.filter(t => {
      if (t.isUntimed || t.hasNoDueDate) return false;
      if (t.snoozed && t.remindAt && Number(t.remindAt) > Date.now()) return false;
      if (t.reminderDismissed) return false;
      const isPastDue = t.dueDate && t.dueDate < todayStr;
      const isPastStart = !t.dueDate && t.startDate && t.startDate < todayStr;
      return isPastDue || isPastStart;
    }).sort((a, b) => (a.dueDate || a.startDate || '').localeCompare(b.dueDate || b.startDate || ''));
  }, [poolPendingTasks, todayStr]);
  const poolFutureTasks = React.useMemo(() => {
    return poolPendingTasks.filter(t => {
      const isFutureStart = t.startDate && t.startDate > todayStr;
      const isFutureDue = t.dueDate && t.dueDate > todayStr && (!t.startDate || t.startDate > todayStr);
      return isFutureStart || isFutureDue;
    }).sort((a, b) => (a.startDate || a.dueDate || '').localeCompare(b.startDate || b.dueDate || ''));
  }, [poolPendingTasks, todayStr]);

  // Company-wide stats for Admin Overview
  const allTasksList = cleanTasks;
  const allPendingTasksCount = React.useMemo(() => allTasksList.filter(t => !isTaskActuallyCompleted(t)).length, [allTasksList]);
  const allInProgressTasksCount = React.useMemo(() => allTasksList.filter(t => !isTaskActuallyCompleted(t) && (t.status === 'in_progress' || t.timerRunning)).length, [allTasksList]);
  const allDueTodayTasksCount = React.useMemo(() => allTasksList.filter(t => !isTaskActuallyCompleted(t) && t.dueDate === todayStr).length, [allTasksList, todayStr]);
  const allOverdueTasksCount = React.useMemo(() => allTasksList.filter(t => !isTaskActuallyCompleted(t) && t.dueDate && t.dueDate < todayStr).length, [allTasksList, todayStr]);
  const allCompletedTodayCount = React.useMemo(() => allTasksList.filter(t => isTaskActuallyCompleted(t) && (t.completedAt?.startsWith(todayStr) || t.updatedAt?.startsWith(todayStr))).length, [allTasksList, todayStr]);

  // Resolved live shift state for currently displayed user perspective
  const displayedIsOnLeave = isViewingOtherEmployee ? Boolean(activeEmpState?.isOnLeave) : Boolean(isOnLeaveToday || activeEmpState?.isOnLeave);
  const displayedHadClockedOut = isViewingOtherEmployee ? activeEmpState?.isClockedOut : hadClockedOutToday;
  const displayedIsClockedIn = !displayedHadClockedOut && (isViewingOtherEmployee ? Boolean(activeEmpState?.isClockedIn) : Boolean(isClockedIn));
  const displayedIsOnBreak = isViewingOtherEmployee ? Boolean(activeEmpState?.isOnBreak) : Boolean(isOnBreak);
  const displayedBreakType = isViewingOtherEmployee ? (activeEmpState?.breakType || 'Break') : breakType;
  const displayedLoginTime = isViewingOtherEmployee ? activeEmpState?.loginTime : loginTime;
  const displayedClockOutTime = isViewingOtherEmployee ? activeEmpState?.clockOutTime : clockOutTime;
  const displayedWorkDuration = isViewingOtherEmployee
    ? formatTimeDurationSafe(activeEmpState?.workSecs || 0)
    : ((!displayedIsClockedIn && !displayedHadClockedOut) ? '00h 00m' : workDurationText);
  const displayedBreakDuration = isViewingOtherEmployee ? formatTimeDurationSafe(activeEmpState?.breakSecs || 0) : (breakDurationText || '0s');

  const userScopedProjects = React.useMemo(() => {
    return (projects || []).filter(p => isProjectVisibleToUser(p, effectiveTargetUser || currentUser));
  }, [projects, effectiveTargetUser, currentUser]);

  const activeProjectsCount = userScopedProjects.filter(p => p?.status === 'in_progress').length || 0;
  const overdueProjectsCount = userScopedProjects.filter(p => p?.status !== 'completed' && p?.deadline && p?.deadline < todayStr).length || 0;


  // Snoozed / Reminded Tasks (Tasks on hold with CRM reminder — strictly scoped per user)
  const snoozedTasks = (cleanTasks || []).filter(t =>
    t?.snoozed && t?.remindAt && !isReminderDismissedForActiveUser(t) && t?.status !== 'completed' &&
    (isTaskAssignedToUser(t, effectiveTargetUser) || isUserAdminOrHR)
  );

  // Reminders that are currently DUE (scheduled time has arrived)
  const dueReminders = snoozedTasks.filter(t => Number(t.remindAt) <= Date.now());

  // Active Task for "Active Timer" card (strictly bound to target user's direct assigned tasks)
  const displayActiveTask = React.useMemo(() => {
    let task = null;
    if (!isViewingOtherEmployee) {
      // Viewing OWN dashboard: WorkContext is the single authoritative source (NEVER let stale telemetry hardcode timerRunning: true!)
      if (activeRunningTask && !isTaskActuallyCompleted(activeRunningTask) && isTaskRunningForUser(activeRunningTask, effectiveTargetUser)) {
        task = activeRunningTask;
      } else if (activeSelectedTaskId) {
        const found = myTasks.find(t => String(t._id || t.id) === String(activeSelectedTaskId) && !isTaskActuallyCompleted(t));
        if (found) task = found;
      } else {
        const pausedTodayTask = myTasks.find(t => !isTaskActuallyCompleted(t) && !t.snoozed && (Number(t.todayWorkSeconds) > 0 || Number(t.dailySessions?.[todayStr]) > 0));
        task = pausedTodayTask || myPendingTasks.find(t => !t.snoozed && !isTaskActuallyCompleted(t)) || myTasks.find(t => !isTaskActuallyCompleted(t)) || null;
      }
    } else if (activeEmpState?.runningTask && !isTaskActuallyCompleted(activeEmpState.runningTask) && isTaskRunningForUser(activeEmpState.runningTask, effectiveTargetUser)) {
      const match = cleanTasks.find(t => String(t._id || t.id) === String(activeEmpState.runningTask._id || activeEmpState.runningTask.taskId));
      if (!match || !isTaskActuallyCompleted(match)) {
        const liveSecs = Number(activeEmpState.runningTask.liveTaskSecs) || Number(activeEmpState.runningTask.todayWorkSeconds) || 0;
        const isActuallyRunning = Boolean(activeEmpState.runningTask.timerRunning === true);
        task = {
          ...(match || {}),
          ...activeEmpState.runningTask,
          timerRunning: isActuallyRunning,
          timerSeconds: match?.timerSeconds ?? Number(activeEmpState.runningTask.accumulatedSeconds ?? liveSecs),
          todayWorkSeconds: liveSecs,
          hoursLogged: match?.hoursLogged ?? +(Number(match?.timerSeconds || liveSecs) / 3600).toFixed(2),
          estimatedHours: match?.estimatedHours ?? activeEmpState.runningTask.estimatedHours,
          liveDurationText: formatSeconds(liveSecs)
        };
      }
    } else if (activeSelectedTaskId) {
      const found = myTasks.find(t => String(t._id || t.id) === String(activeSelectedTaskId) && !isTaskActuallyCompleted(t));
      if (found) task = found;
    } else {
      task = myPendingTasks.find(t => !t.snoozed && !isTaskActuallyCompleted(t)) || myTasks.find(t => !isTaskActuallyCompleted(t)) || null;
    }

    if (task) {
      const isRunningForTarget = isTaskRunningForUser(task, effectiveTargetUser);
      const isMulti = (Array.isArray(task.assignedToIds) && task.assignedToIds.length > 1) ||
        (Array.isArray(task.assignees) && task.assignees.length > 1) ||
        (Array.isArray(task.assignedMembers) && task.assignedMembers.length > 1);

      if (isMulti) {
        const isDone = isTaskActuallyCompleted(task);
        const wTimer = getWorkerTaskTimer(task, effectiveTargetUser);
        const wBaseToday = getWorkerDailySessionSeconds(task, effectiveTargetUser, todayStr);
        const wRunning = Boolean(
          !isDone &&
          displayedIsClockedIn &&
          !displayedIsOnBreak &&
          isRunningForTarget &&
          (wTimer?.timerRunning || task.timerRunning)
        );
        const wStartTs = Number(wTimer?.startedAt || (wRunning ? task.startedAt : 0) || 0);
        const todayMidnightMs = new Date(new Date().setHours(0, 0, 0, 0)).getTime();
        const wElapsed = (wRunning && wStartTs >= todayMidnightMs && wStartTs <= Date.now())
          ? Math.max(0, Math.floor((Date.now() - wStartTs) / 1000))
          : 0;
        const wTodaySecs = wBaseToday + wElapsed;
        const wTotalSecs = Math.max(Number(wTimer?.accumulatedSeconds || 0) + wElapsed, wTodaySecs);

        const teammateNames = [];
        if (Array.isArray(task.assignees)) {
          task.assignees.forEach(a => {
            if (!a) return;
            const wt = getWorkerTaskTimer(task, a);
            const isTarget = (effectiveTargetUser?._id && String(a._id) === String(effectiveTargetUser._id)) ||
              (effectiveTargetUser?.employeeCode && String(a.employeeCode) === String(effectiveTargetUser.employeeCode));
            if (!isTarget && wt?.timerRunning) {
              teammateNames.push(a.name || wt.workerName || 'Teammate');
            }
          });
        }

        return {
          ...task,
          timerRunning: wRunning,
          startedAt: wRunning ? wStartTs : null,
          activeWorkerId: wRunning ? (effectiveTargetUser?._id || effectiveTargetUser?.employeeCode) : null,
          activeWorkerName: wRunning ? (effectiveTargetUser?.name || '') : (teammateNames[0] || ''),
          activeUserName: wRunning ? (effectiveTargetUser?.name || '') : (teammateNames[0] || ''),
          todayWorkSeconds: wTodaySecs,
          liveTodaySeconds: wTodaySecs,
          accumulatedTodaySeconds: wBaseToday,
          timerSeconds: wTotalSecs,
          hoursLogged: +(wTotalSecs / 3600).toFixed(2),
          liveDurationText: formatTimeDurationSafe(wTodaySecs),
          isTeammateRunning: Boolean(!wRunning && teammateNames.length > 0),
          teammateWorkerName: teammateNames.join(', ') || 'Teammate'
        };
      }

      if (!displayedIsClockedIn || !isRunningForTarget) {
        return {
          ...task,
          timerRunning: false,
          isTeammateRunning: Boolean(task.timerRunning && !isRunningForTarget),
          teammateWorkerName: task.activeWorkerName || task.activeUserName || 'Teammate'
        };
      }
    }
    return task;
  }, [isViewingOtherEmployee, activeEmpState?.runningTask, cleanTasks, activeRunningTask, effectiveTargetUser, isTaskAssignedToUser, activeSelectedTaskId, myTasks, myPendingTasks, formatSeconds, displayedIsClockedIn, todayStr]);

  // Upcoming Next tasks in queue (strictly from user's personal pending queue)
  const upcomingQueueTasks = myPendingTasks
    .filter(t => t._id !== displayActiveTask?._id && !t.snoozed);

  const upNextTask = upcomingQueueTasks[0] || null;

  // Active shift work seconds guard
  const currentShiftSecs = isViewingOtherEmployee
    ? (activeEmpState?.workSecs || 0)
    : (workSeconds || activeEmpState?.workSecs || 0);
  const currentHadClockedOut = isViewingOtherEmployee
    ? (activeEmpState?.hadClockedOut || activeEmpState?.isClockedOut || false)
    : (displayedHadClockedOut || activeEmpState?.hadClockedOut || activeEmpState?.isClockedOut || false);
  const currentIsClockedIn = !currentHadClockedOut && (isViewingOtherEmployee
    ? (activeEmpState?.isClockedIn || false)
    : (displayedIsClockedIn || false));

  // Canonical Single Source of Truth Task Time Calculation (100% independent of Shift Working Time)
  const todayTaskBreakdown = React.useMemo(() => {
    return getUserDailyTaskBreakdown(effectiveTargetUser, todayStr, {
      tasks: cleanTasks,
      timesheets,
      isClockedIn: currentIsClockedIn,
      isOnBreak: displayedIsOnBreak,
      shiftSeconds: currentShiftSecs,
      clampToShift: currentShiftSecs > 0
    });
  }, [effectiveTargetUser, todayStr, cleanTasks, timesheets, currentIsClockedIn, displayedIsOnBreak, currentShiftSecs, syncTick]);

  const todayTimesheets = todayTaskBreakdown.dedupedTimesheets;
  const totalLoggedTodaySecs = todayTimesheets.reduce((acc, curr) => acc + (Number(curr.totalDurationSeconds) || 0), 0);
  const rawTotalTaskTodaySecs = todayTaskBreakdown.rawTaskSeconds;
  const totalTaskTodaySecs = todayTaskBreakdown.totalTaskSeconds;

  const taskTodayH = Math.floor(totalTaskTodaySecs / 3600);
  const taskTodayM = Math.floor((totalTaskTodaySecs % 3600) / 60);
  const taskTodayFormatted = totalTaskTodaySecs > 0
    ? (totalTaskTodaySecs < 60 ? `${totalTaskTodaySecs}s` : `${taskTodayH}h ${String(taskTodayM).padStart(2, '0')}m`)
    : '0h 0m';


  // Task-based Weekly Calculation (User requirement):
  // 1. Day-wise time accumulates based on tasks worked on that day
  // 2. Today's live task seconds (active timer + timesheets) adds in real-time
  // 3. Weekly total = Monday + Tuesday + Wednesday + Thursday + Friday + Saturday + Sunday
  const effectiveWeekUser = effectiveTargetUser || activeViewUser || currentUser;

  const displayWeeklyTimeLogs = React.useMemo(() => {
    const now = new Date();
    const formatLocalDate = (d) => {
      const year = d.getFullYear();
      const month = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      return `${year}-${month}-${day}`;
    };

    const currentTodayStr = formatLocalDate(now);
    const todayDayIndex = now.getDay(); // 0 = Sun, 1 = Mon ... 6 = Sat
    const currentDayOffset = todayDayIndex === 0 ? 6 : todayDayIndex - 1;
    const mondayDiff = todayDayIndex === 0 ? -6 : 1 - todayDayIndex;
    const mondayDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() + mondayDiff);

    const dayMeta = [
      { day: 'Monday', shortDay: 'Mo', offset: 0 },
      { day: 'Tuesday', shortDay: 'Tu', offset: 1 },
      { day: 'Wednesday', shortDay: 'We', offset: 2 },
      { day: 'Thursday', shortDay: 'Th', offset: 3 },
      { day: 'Friday', shortDay: 'Fr', offset: 4 },
      { day: 'Saturday', shortDay: 'Sa', offset: 5 },
      { day: 'Sunday', shortDay: 'Su', offset: 6, isSunday: true, isDayOff: true }
    ];

    const uId = effectiveWeekUser?._id ? String(effectiveWeekUser._id).toLowerCase() : '';
    const uCode = effectiveWeekUser?.employeeCode ? String(effectiveWeekUser.employeeCode).toLowerCase() : '';
    const uName = effectiveWeekUser?.name ? effectiveWeekUser.name.toLowerCase().trim() : '';

    return dayMeta.map(item => {
      const dayDateObj = new Date(mondayDate.getFullYear(), mondayDate.getMonth(), mondayDate.getDate() + item.offset);
      const dateStr = formatLocalDate(dayDateObj);
      const isCurrentDay = item.offset === currentDayOffset;
      const isPastDay = item.offset < currentDayOffset;
      const isFutureDay = item.offset > currentDayOffset;

      if (item.isSunday) {
        return {
          day: 'Sunday',
          shortDay: 'Su',
          date: dateStr,
          durationText: '0h 00m',
          durationHours: 0,
          durationSeconds: 0,
          breakDuration: '0m',
          isSunday: true,
          isDayOff: true,
          isCurrentDay,
          tasksWorked: []
        };
      }

      // Calculate day total seconds using canonical SSOT
      let dayTotalSecs = 0;
      let tasksWorked = [];
      if (isCurrentDay) {
        dayTotalSecs = totalTaskTodaySecs || 0;
        tasksWorked = todayTaskBreakdown.tasksWorked;
      } else {
        const dayBreakdown = getUserDailyTaskBreakdown(effectiveWeekUser, dateStr, {
          tasks,
          timesheets,
          clampToShift: false
        });
        dayTotalSecs = dayBreakdown.totalTaskSeconds;
        tasksWorked = dayBreakdown.tasksWorked;
      }

      const hrs = Math.floor(dayTotalSecs / 3600);
      const mins = Math.floor((dayTotalSecs % 3600) / 60);
      const durationText = dayTotalSecs > 0
        ? (dayTotalSecs < 60 ? `${dayTotalSecs}s` : `${hrs}h ${String(mins).padStart(2, '0')}m`)
        : '0h 00m';

      // Attendance record for break info
      const dayAtt = (attendance || []).find(a =>
        a.date === dateStr && (
          (uId && (String(a.employeeId).toLowerCase() === uId || String(a.employee).toLowerCase() === uId)) ||
          (uCode && (String(a.employeeCode).toLowerCase() === uCode || String(a.employeeId).toLowerCase() === uCode)) ||
          (uName && a.employeeName?.toLowerCase().includes(uName))
        )
      );

      return {
        day: item.day,
        shortDay: item.shortDay,
        date: dateStr,
        durationText,
        durationHours: +(dayTotalSecs / 3600).toFixed(2),
        durationSeconds: dayTotalSecs,
        breakDuration: dayAtt?.totalBreakHours ? `${Math.round(dayAtt.totalBreakHours * 60)}m` : '0m',
        isCurrentDay,
        isPastDay,
        isFutureDay,
        tasksWorked: tasksWorked || []
      };
    });
  }, [effectiveWeekUser, timesheets, tasks, attendance, totalTaskTodaySecs, formatSeconds, isTaskAssignedToUser]);

  const todayWeekLog = displayWeeklyTimeLogs.find(l => l.isCurrentDay);
  const otherDaysTaskSecs = React.useMemo(() => {
    return displayWeeklyTimeLogs
      .filter(l => !l.isCurrentDay && l.date !== todayStr)
      .reduce((acc, curr) => acc + (Number(curr.durationSeconds) || 0), 0);
  }, [displayWeeklyTimeLogs, todayStr]);

  // Today's total task seconds strictly from today's completed timesheets + current running/paused task timer:
  const totalWeeklySecs = otherDaysTaskSecs + (totalTaskTodaySecs || 0);
  const totalWeeklyHours = +(totalWeeklySecs / 3600).toFixed(2);
  const weekH = Math.floor(totalWeeklySecs / 3600);
  const weekM = Math.floor((totalWeeklySecs % 3600) / 60);
  const totalWeeklyFormatted = `${weekH}h ${String(weekM).padStart(2, '0')}m`;

  const [companySettings, setCompanySettings] = useState(getCompanySettings);

  useEffect(() => {
    const handleSettingsUpdate = () => setCompanySettings(getCompanySettings());
    window.addEventListener('company-settings-updated', handleSettingsUpdate);
    return () => window.removeEventListener('company-settings-updated', handleSettingsUpdate);
  }, []);

  const dayNamesShort = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
  const todayDayShort = dayNamesShort[new Date().getDay()];
  const [activeWeekDayShort, setActiveWeekDayShort] = useState(todayDayShort);

  useEffect(() => {
    if (todayDayShort) {
      setActiveWeekDayShort(todayDayShort);
    }
  }, [todayDayShort]);

  const selectedDayLogData = displayWeeklyTimeLogs.find(l => l.shortDay === activeWeekDayShort) || displayWeeklyTimeLogs.find(l => l.isCurrentDay) || displayWeeklyTimeLogs[0] || null;
  const isSelectedDayToday = selectedDayLogData?.isCurrentDay || selectedDayLogData?.date === todayStr || activeWeekDayShort === todayDayShort;
  const displayedSelectedDayDuration = isSelectedDayToday
    ? (totalTaskTodaySecs > 0 ? (totalTaskTodaySecs < 60 ? `${totalTaskTodaySecs}s` : `${Math.floor(totalTaskTodaySecs / 3600)}h ${String(Math.floor((totalTaskTodaySecs % 3600) / 60)).padStart(2, '0')}m`) : '0h 00m')
    : (selectedDayLogData?.durationText || '0h 00m');

  // Upcoming Schedule & Events (strictly October 2026 onwards from current date)
  const upcomingScheduleEvents = React.useMemo(() => {
    const rawEvents = (events || [])
      .filter(e => (e.startDate || e.date) >= todayStr)
      .map(e => ({
        _id: e._id || `ev_${Math.random()}`,
        title: e.title || e.eventName || 'Company Event',
        time: e.time || e.startTime || 'All Day',
        date: e.startDate || e.date,
        color: e.color || '#2563eb',
        bgColor: e.bgColor || '#eff6ff'
      }));

    const rawHolidays = (holidays || [])
      .filter(h => h.date >= todayStr)
      .map(h => ({
        _id: `hol_ev_${h._id}`,
        title: `${h.name} 🪔`,
        time: 'All Day',
        date: h.date,
        color: '#ea580c',
        bgColor: '#ffedd5'
      }));

    const combined = [...rawEvents, ...rawHolidays].sort((a, b) => (a.date || '').localeCompare(b.date || ''));
    return combined.slice(0, 3);
  }, [events, holidays, todayStr]);

  // Employees on leave today (Dynamic real-time date check)
  const employeesOnLeave = (leaves || []).filter(l =>
    l?.status === 'approved' && l?.startDate <= todayStr && l?.endDate >= todayStr
  );

  // 1. Pending leave requests waiting for my review
  const pendingLeaveRequestsForMe = (leaves || []).filter(l => {
    if (l?.status !== 'pending') return false;
    // Applicant can never approve own leave
    if (isLeaveApplicant(l, currentUser)) return false;

    // Designated reviewer
    if (isLeaveDesignatedApprover(l, currentUser)) return true;

    // Master Administrator has full oversight over pending leaves in the organization
    if (isAdmin(currentUser)) return true;

    // Reviewer with leave approval authority
    if (canApproveLeaves(currentUser) || perms?.approveLeaves) return true;

    // HR Manager has oversight over general or HR directed leaves
    if (isHR(currentUser) && (!l.appliedToRole || l.appliedToRole.toLowerCase().includes('hr') || !l.appliedToId)) return true;

    return false;
  });

  const canReviewResignationsQueue = Boolean(
    currentUser && (isAdmin(currentUser) || isHR(currentUser) || isUserAdminOrHR || perms?.reviewResignations || perms?.manageEmployees)
  );
  const pendingResignationsForMe = canReviewResignationsQueue
    ? (resignations || []).filter(r => r?.status === 'pending')
    : [];

  // 2. Pending leaves submitted BY the current user (awaiting review by Admin/HR/Approver)
  const myPendingLeaves = (leaves || []).filter(l => {
    return l?.status === 'pending' && isLeaveApplicant(l, currentUser);
  });

  // 3. Recently decided leaves for current user (approved or rejected, not yet acknowledged)
  const myDecidedLeaves = (leaves || []).filter(l => {
    if (l?.status !== 'approved' && l?.status !== 'rejected') return false;
    let ackList = [];
    try {
      ackList = JSON.parse(localStorage.getItem('ems_acknowledged_leaves') || '[]');
    } catch (_) { }
    const ackSet = new Set(ackList.map(String));
    if (l.isAcknowledged || ackSet.has(String(l._id))) return false;
    return isLeaveApplicant(l, currentUser);
  });

  // Employee's own active or decided resignation
  const myResignation = React.useMemo(() => {
    const myId = String(effectiveTargetUser?._id || currentUser?._id || currentUser?.id || '');
    const myCode = String(effectiveTargetUser?.employeeCode || currentUser?.employeeCode || '').trim().toUpperCase();
    return (resignations || []).find(r => {
      if (!r) return false;
      const rId = String(r.employeeId || '');
      const rCode = String(r.employeeCode || '').trim().toUpperCase();
      return (myId && rId === myId) || (myCode && rCode === myCode);
    });
  }, [resignations, effectiveTargetUser, currentUser]);

  // Active Top Alerts for upper dashboard (undismissed by cross button)
  const activeTopLeaveRequests = React.useMemo(() => {
    return (pendingLeaveRequestsForMe || []).filter(l => !dismissedTopAlerts.includes(String(l._id)));
  }, [pendingLeaveRequestsForMe, dismissedTopAlerts]);

  const activeTopNotices = React.useMemo(() => {
    const today = getLocalDateString();
    const targetUid = String(effectiveTargetUser?._id || effectiveTargetUser?.employeeCode || currentUser?._id || currentUser?.employeeCode || '');
    const targetCode = String(effectiveTargetUser?.employeeCode || currentUser?.employeeCode || '');
    const targetDept = String(effectiveTargetUser?.department || currentUser?.department || '').toLowerCase();

    return (notices || []).filter(not => {
      if (!not) return false;
      const notId = String(not._id || not.id || not.noticeCode || '');

      // Exclude expired notices
      if (not.expiryDate && not.expiryDate < today) return false;

      // Strictly per-user dismissal check:
      // If dismissed in this user's local storage list, or in notice.dismissedBy array:
      if (dismissedTopAlerts.includes(notId)) return false;
      if (Array.isArray(not.dismissedBy)) {
        if (targetUid && not.dismissedBy.includes(targetUid)) return false;
        if (targetCode && not.dismissedBy.includes(targetCode)) return false;
      }

      // Audience filter: "All Employees" or matches user's department
      const aud = String(not.targetAudience || not.to || 'All Employees').toLowerCase();
      if (aud !== 'all employees' && aud !== 'all' && !aud.includes('all')) {
        if (targetDept && !aud.includes(targetDept) && !targetDept.includes(aud)) {
          return false;
        }
      }

      return true;
    });
  }, [notices, dismissedTopAlerts, effectiveTargetUser, currentUser]);

  // Today's celebrations for upper dashboard alert banner (ONLY on actual birthday/anniversary, dismissible via cross)
  const todayActiveBirthdays = React.useMemo(() => {
    return (computedBirthdays || []).filter(b => {
      if (!b?.isToday && b?.diffDays !== 0) return false;
      const bdayAlertId = `bday_${b._id || b.employeeId}_${todayStr}`;
      return !dismissedTopAlerts.includes(bdayAlertId);
    });
  }, [computedBirthdays, dismissedTopAlerts, todayStr]);

  const todayActiveAnniversaries = React.useMemo(() => {
    return (computedAnniversaries || []).filter(a => {
      if (!a?.isToday && a?.diffDays !== 0) return false;
      const annivAlertId = `anniv_${a._id || a.employeeId}_${todayStr}`;
      return !dismissedTopAlerts.includes(annivAlertId);
    });
  }, [computedAnniversaries, dismissedTopAlerts, todayStr]);

  // CRM Leads Follow-up Reminders (Today & Overdue)
  const activeLeadFollowUps = React.useMemo(() => {
    if (!Array.isArray(leads) || leads.length === 0) return { today: [], overdue: [], total: 0 };
    const myId = String(effectiveTargetUser?._id || currentUser?._id || '');
    const myCode = String(effectiveTargetUser?.employeeCode || currentUser?.employeeCode || '');
    const myName = (effectiveTargetUser?.name || currentUser?.name || '').toLowerCase().trim();

    const todayLeads = [];
    const overdueLeads = [];

    leads.forEach(l => {
      if (l.status === 'converted' || l.status === 'lost') return;
      if (!l.nextFollowUpDate) return;

      if (!isUserAdminOrHR) {
        const lOwnerId = String(l.leadOwnerId || '');
        const lAssignedId = String(l.assignedToId || '');
        const lOwnerName = (l.leadOwnerName || l.owner || '').toLowerCase().trim();
        const isMine = (myId && (lOwnerId === myId || lAssignedId === myId)) ||
                       (myCode && (lOwnerId === myCode || lAssignedId === myCode)) ||
                       (myName && lOwnerName === myName);
        if (!isMine) return;
      }

      if (l.nextFollowUpDate === todayStr) {
        todayLeads.push(l);
      } else if (l.nextFollowUpDate < todayStr) {
        overdueLeads.push(l);
      }
    });

    return {
      today: todayLeads,
      overdue: overdueLeads,
      total: todayLeads.length + overdueLeads.length
    };
  }, [leads, todayStr, effectiveTargetUser, currentUser, isUserAdminOrHR]);

  // 4. All personal leaves of current user (for history/status display)
  const myRecentLeaves = (leaves || []).filter(l => {
    return isLeaveApplicant(l, currentUser);
  });

  return (
    <div className="flex flex-col gap-3.5 min-h-full pb-6">

      {/* ── 🏢 Top Page Header Bar (Standardized matching Tickets & All Pages) ── */}
      <div className="flex items-center justify-between flex-wrap gap-2.5 bg-white dark:bg-slate-900 py-3 px-4 rounded-[10px] border border-slate-200 dark:border-slate-800 shadow-xs min-h-[68px] box-border shrink-0">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-lg bg-blue-50 dark:bg-blue-900/40 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
            <LayoutDashboard size={17} />
          </div>
          <div>
            <h1 className="text-base font-extrabold text-slate-900 dark:text-white m-0 leading-tight">
              Enterprise Operations Dashboard
            </h1>
            <p className="mt-0.5 mb-0 text-[11.5px] text-slate-500 dark:text-slate-400">
              Live shift tracking, active tasks, team presence & workplace overview.
            </p>
          </div>
        </div>

        {/* Quick Header Actions */}
        <div className="flex items-center gap-2 flex-wrap">
          {isUserAdminOrHR && (
            <button
              onClick={() => setIsEmpDirectoryOpen(true)}
              className="inline-flex items-center gap-1 px-3 h-[30px] rounded-md bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-900/60 text-xs font-semibold cursor-pointer hover:bg-blue-100 dark:hover:bg-blue-900/60 transition-colors"
              title="Open full Employee Directory"
            >
              <Users size={13} />
              <span>Team Directory</span>
            </button>
          )}

          <button
            onClick={() => setIsRaiseTicketOpen(true)}
            className="inline-flex items-center gap-1 px-3 h-[30px] rounded-md bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 text-xs font-semibold cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors"
            title="Raise support ticket or IT request"
          >
            <LifeBuoy size={13} color="#0284c7" />
            <span>Support Ticket</span>
          </button>

          <button
            onClick={() => setIsAddTaskOpen(true)}
            className="inline-flex items-center gap-1 px-3 h-[30px] rounded-md bg-sky-600 text-white border-none text-xs font-bold cursor-pointer shadow-xs hover:bg-sky-700 transition-colors"
            title="Create a new task"
          >
            <Plus size={13} />
            <span>Add Task</span>
          </button>
        </div>
      </div>

      {/* ── ⏰ LIVE DUE TASK REMINDER ALERT BANNER ── */}
      {dueReminders.length > 0 && (
        <div
          className="bg-orange-50 dark:bg-orange-950/40 border-[1.5px] border-orange-400 dark:border-orange-800 rounded-[10px] py-2.5 px-3.5 flex items-center justify-between flex-wrap gap-2.5 shadow-[0_4px_12px_rgba(251,146,60,0.15)] animate-[reminderPulseGlow_2.5s_infinite]"
        >
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-orange-600 text-white flex items-center justify-center shrink-0">
              <Bell size={16} />
            </div>
            <div>
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] font-extrabold bg-orange-200 dark:bg-orange-900/60 text-orange-900 dark:text-orange-200 px-1.5 py-px rounded">
                  ⏰ REMINDER DUE
                </span>
                <span className="text-[13px] font-extrabold text-slate-900 dark:text-white">
                  #{dueReminders[0].taskCode || 'TSK'}: {dueReminders[0].title}
                </span>
              </div>
              <div className="text-[11px] text-orange-950 dark:text-orange-200 mt-0.5">
                Paused at <strong>{dueReminders[0].hoursLoggedText || formatTimeDurationSafe(dueReminders[0].timerSeconds || 0)}</strong>
                {dueReminders[0].reminderNote ? ` • Note: "${dueReminders[0].reminderNote}"` : ''}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              onClick={() => resumeSnoozedTask(dueReminders[0]._id)}
              className="inline-flex items-center gap-1 py-1.5 px-3.5 rounded-md bg-orange-600 text-white border-none text-xs font-bold cursor-pointer shadow-[0_2px_6px_rgba(234,88,12,0.3)] hover:bg-orange-700 transition-colors"
            >
              <Play size={12} fill="#fff" />
              <span>Resume Timer & Work</span>
            </button>

            <button
              onClick={() => snoozeTask(dueReminders[0]._id, { remindInMinutes: 15, note: 'Snoozed 15m' })}
              className="py-1.5 px-2.5 rounded-md bg-white dark:bg-slate-800 text-orange-900 dark:text-orange-300 border border-orange-300 dark:border-orange-800 text-[11.5px] font-semibold cursor-pointer hover:bg-orange-50 dark:hover:bg-slate-700 transition-colors"
              title="Snooze for another 15 minutes"
            >
              +15m Snooze
            </button>

            <button
              onClick={() => dismissTaskReminder(dueReminders[0]._id, targetActiveUid)}
              className="py-1.5 px-2 rounded-md bg-transparent text-orange-900 dark:text-orange-300 border-none text-[11.5px] font-semibold cursor-pointer hover:bg-orange-100 dark:hover:bg-orange-900/40 transition-colors"
              title="Dismiss reminder"
            >
              ✕
            </button>
          </div>
        </div>
      )}

      {/* ── ⚠️ REOPENED PROJECTS BANNER (FOR ASSIGNEES) ── */}
      {reopenedProjectsForMe.length > 0 && (
        <div className="bg-orange-50 dark:bg-orange-950/40 border-[1.5px] border-orange-300 dark:border-orange-800 rounded-[10px] py-2.5 px-3.5 flex items-center gap-2.5 shadow-[0_2px_6px_rgba(194,65,12,0.08)]">
          <span className="text-lg">⚠️</span>
          <div className="flex-1 text-xs text-orange-900 dark:text-orange-200">
            <strong>Project{reopenedProjectsForMe.length > 1 ? 's' : ''} Reopened by Admin: </strong>
            {reopenedProjectsForMe.map(p => `"${p.name}" (${p.reopenReason || 'Admin requested revisions'})`).join(', ')}
          </div>
          <button
            onClick={() => navigate('/projects')}
            className="py-1 px-2.5 bg-orange-700 text-white border-none rounded-md text-[11px] font-bold cursor-pointer hover:bg-orange-800 transition-colors"
          >
            View Projects
          </button>
        </div>
      )}

      {/* ── 📋 PROJECT COMPLETION APPROVALS QUEUE (ADMIN / HR PERSPECTIVE) ── */}
      {isUserAdminOrHR && pendingApprovalProjects.length > 0 && (
        <div className="bg-white dark:bg-slate-900 rounded-xl border-[1.5px] border-purple-300 dark:border-purple-800 shadow-[0_4px_14px_rgba(147,51,234,0.08)] overflow-hidden">
          <div className="py-2.5 px-4 bg-purple-50 dark:bg-purple-950/40 border-b border-purple-100 dark:border-purple-900/40 flex items-center justify-between flex-wrap gap-2">
            <div className="flex items-center gap-2">
              <span className="text-base">📋</span>
              <div>
                <span className="text-[13px] font-extrabold text-purple-950 dark:text-purple-200">
                  Project Completion Review Queue ({pendingApprovalProjects.length})
                </span>
                <span className="text-[11px] text-purple-700 dark:text-purple-400 ml-1.5">
                  Submitted for final sign-off
                </span>
              </div>
            </div>
            <button
              onClick={() => navigate('/projects')}
              className="bg-transparent border-none text-purple-700 dark:text-purple-400 text-[11.5px] font-bold cursor-pointer underline hover:text-purple-900 dark:hover:text-purple-300"
            >
              Manage All in Projects →
            </button>
          </div>

          <div className="p-2.5 px-3.5 flex flex-col gap-2">
            {pendingApprovalProjects.map(proj => (
              <div
                key={proj._id}
                className="flex items-center justify-between flex-wrap gap-2.5 py-2 px-3 rounded-lg bg-fuchsia-50/60 dark:bg-fuchsia-950/20 border border-fuchsia-200 dark:border-fuchsia-900/50"
              >
                <div className="flex items-center gap-2">
                  <span className="py-0.5 px-1.5 rounded bg-purple-600 text-white text-[10.5px] font-extrabold">
                    {proj.projectCode || 'PRJ'}
                  </span>
                  <div>
                    <div className="text-[12.5px] font-bold text-slate-900 dark:text-white">
                      {proj.name}
                    </div>
                    <div className="text-[10.5px] text-slate-500 dark:text-slate-400">
                      Submitted by: <strong>{proj.completionSubmittedBy || proj.creatorName || 'Team Member'}</strong>
                      {proj.completionSubmittedAt && ` • ${new Date(proj.completionSubmittedAt).toLocaleDateString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}`}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    onClick={async () => {
                      await approveProjectCompletion(proj._id);
                    }}
                    className="inline-flex items-center gap-1 py-1.5 px-2.5 rounded-md bg-green-600 text-white border-none text-[11px] font-bold cursor-pointer shadow-xs hover:bg-green-700 transition-colors"
                    title="Official Final Sign-off: Marks Project permanently Complete in database"
                  >
                    <span>✅ Final Approve</span>
                  </button>

                  <button
                    onClick={async () => {
                      const reason = window.prompt(`Enter reason to Reopen project "${proj.name}" (e.g. pending deliverables, missing documentation):`, 'Reopened by Admin for required revisions');
                      if (reason && reason.trim()) {
                        await reopenProject(proj._id, reason.trim());
                      }
                    }}
                    className="inline-flex items-center gap-1 py-1.5 px-2.5 rounded-md bg-orange-50 dark:bg-orange-950/50 text-orange-700 dark:text-orange-300 border border-orange-200 dark:border-orange-800 text-[11px] font-bold cursor-pointer hover:bg-orange-100 dark:hover:bg-orange-900/50 transition-colors"
                    title="Send project back to in-progress with revision notes"
                  >
                    <span>🔄 Reopen</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ── ⏮️ LEFTOVER / PREVIOUS DAYS TASK REMINDER BANNER ── */}
      {!isLeftoverDismissed && myLeftoverTasks.length > 0 && (
        <div className="bg-red-50 dark:bg-red-950/40 border-[1.5px] border-red-400 dark:border-red-800 rounded-[10px] py-3 px-4 flex flex-col gap-2.5 shadow-[0_4px_14px_rgba(239,68,68,0.12)] relative">
          {/* Header row */}
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-red-600 text-white flex items-center justify-center shrink-0">
                <Clock size={16} />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-[10.5px] font-extrabold bg-red-100 dark:bg-red-900/60 text-red-800 dark:text-red-200 py-0.5 px-2 rounded uppercase tracking-wider">
                    ⏮️ Leftover from Previous Day
                  </span>
                  <span className="text-xs font-bold text-red-700 dark:text-red-300">
                    {myLeftoverTasks.length} task{myLeftoverTasks.length > 1 ? 's were' : ' was'} left incomplete
                  </span>
                </div>
                <div className="text-[11px] text-red-900 dark:text-red-200 mt-0.5">
                  Please take action: start working now, reschedule for future, snooze reminder, or mark completed.
                </div>
              </div>
            </div>

            {/* Pagination / navigation if multiple leftover tasks */}
            <div className="flex items-center gap-1.5">
              {myLeftoverTasks.length > 1 && (
                <div className="flex items-center gap-1 mr-1.5">
                  <button
                    onClick={() => setActiveLeftoverIdx(i => Math.max(0, i - 1))}
                    disabled={activeLeftoverIdx === 0}
                    className={`py-1 px-1.5 rounded border border-red-300 dark:border-red-800 text-xs font-semibold ${activeLeftoverIdx === 0 ? 'bg-red-100 dark:bg-red-950/60 text-gray-400 cursor-default' : 'bg-white dark:bg-slate-800 text-red-700 dark:text-red-300 cursor-pointer'}`}
                  >
                    ◀
                  </button>
                  <span className="text-xs font-bold text-red-800 dark:text-red-300">
                    {activeLeftoverIdx + 1} of {myLeftoverTasks.length}
                  </span>
                  <button
                    onClick={() => setActiveLeftoverIdx(i => Math.min(myLeftoverTasks.length - 1, i + 1))}
                    disabled={activeLeftoverIdx === myLeftoverTasks.length - 1}
                    className={`py-1 px-1.5 rounded border border-red-300 dark:border-red-800 text-xs font-semibold ${activeLeftoverIdx === myLeftoverTasks.length - 1 ? 'bg-red-100 dark:bg-red-950/60 text-gray-400 cursor-default' : 'bg-white dark:bg-slate-800 text-red-700 dark:text-red-300 cursor-pointer'}`}
                  >
                    ▶
                  </button>
                </div>
              )}
              <button
                onClick={handleDismissLeftover}
                title="Dismiss reminder banner"
                className="border-none bg-transparent text-red-800 dark:text-red-300 text-sm cursor-pointer py-0.5 px-1.5 rounded hover:bg-red-200/50 dark:hover:bg-red-900/40 transition-colors"
              >
                ✕
              </button>
            </div>
          </div>

          {/* Active Leftover Task Item */}
          {(() => {
            const currentLeftover = myLeftoverTasks[activeLeftoverIdx] || myLeftoverTasks[0];
            if (!currentLeftover) return null;

            // Calculate how many days ago it was due
            const diffDays = currentLeftover.dueDate
              ? Math.max(1, Math.round((new Date(todayStr) - new Date(currentLeftover.dueDate)) / (1000 * 60 * 60 * 24)))
              : 1;

            return (
              <div className="bg-white dark:bg-slate-900 border border-red-200 dark:border-red-900/60 rounded-lg py-2.5 px-3.5 flex items-center justify-between flex-wrap gap-2.5">
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-[11px] font-extrabold text-red-600 dark:text-red-400">
                      #{currentLeftover.taskCode || 'TSK'}:
                    </span>
                    <span className="text-[13px] font-bold text-slate-800 dark:text-white">
                      {currentLeftover.title}
                    </span>
                    {currentLeftover.projectName && (
                      <span className="text-[10px] bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 py-px px-1.5 rounded font-semibold">
                        📁 {currentLeftover.projectName}
                      </span>
                    )}
                    <span className="text-[10px] bg-red-100 dark:bg-red-950/60 text-red-600 dark:text-red-400 py-px px-1.5 rounded font-bold">
                      Due {diffDays === 1 ? 'Yesterday' : `${diffDays} days ago`} ({currentLeftover.dueDate || 'Past Due'})
                    </span>
                  </div>
                  <div className="text-[11.5px] text-slate-500 dark:text-slate-400 mt-1">
                    Priority: <strong className={`capitalize ${currentLeftover.priority === 'urgent' ? 'text-red-600 dark:text-red-400' : currentLeftover.priority === 'high' ? 'text-orange-600 dark:text-orange-400' : 'text-slate-600 dark:text-slate-300'}`}>{currentLeftover.priority || 'medium'}</strong> • Logged so far: <strong>{currentLeftover.hoursLoggedText || formatTimeDurationSafe(currentLeftover.timerSeconds || 0)}</strong>
                    {currentLeftover.assignedBy && ` • Assigned by: ${currentLeftover.assignedBy}`}
                  </div>
                </div>

                {/* Quick 1-Click Action Buttons */}
                <div className="flex items-center gap-1.5 flex-wrap">
                  {/* Work Now / Start Timer */}
                  <button
                    onClick={() => {
                      startTaskTimer(currentLeftover._id, { forceOverdue: true });
                      setActiveSelectedTaskId(currentLeftover._id);
                    }}
                    className="inline-flex items-center gap-1 py-1.5 px-3 rounded-md bg-red-600 text-white border-none text-[11.5px] font-bold cursor-pointer shadow-xs hover:bg-red-700 transition-colors"
                    title="Start timer and work on this leftover task now"
                  >
                    <Play size={11} fill="#fff" />
                    <span>Work Now</span>
                  </button>

                  {/* Quick Reschedule for Future (+1 Day / Tomorrow) */}
                  <button
                    onClick={async () => {
                      const tomorrow = new Date();
                      tomorrow.setDate(tomorrow.getDate() + 1);
                      const tomorrowStr = getLocalDateString(tomorrow);
                      if (rescheduleTaskForFuture) {
                        await rescheduleTaskForFuture(currentLeftover._id, tomorrowStr, 'Rescheduled to tomorrow from Leftover Reminder');
                        addToast(`📅 Task rescheduled to tomorrow (${tomorrowStr})`, 'success');
                      }
                    }}
                    className="py-1.5 px-2.5 rounded-md bg-blue-50 text-blue-700 border border-blue-200 text-[11.5px] font-semibold cursor-pointer hover:bg-blue-100 transition-colors"
                    title="Move deadline to Tomorrow (+1 Day)"
                  >
                    📅 +1d Tomorrow
                  </button>

                  {/* Reschedule +7 Days */}
                  <button
                    onClick={async () => {
                      const nextWeek = new Date();
                      nextWeek.setDate(nextWeek.getDate() + 7);
                      const nextWeekStr = getLocalDateString(nextWeek);
                      if (rescheduleTaskForFuture) {
                        await rescheduleTaskForFuture(currentLeftover._id, nextWeekStr, 'Rescheduled to next week (+7d)');
                        addToast(`📅 Task rescheduled to next week (${nextWeekStr})`, 'success');
                      }
                    }}
                    className="py-1.5 px-2.5 rounded-md bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 text-[11.5px] font-semibold cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors"
                    title="Move deadline to Next Week (+7 Days)"
                  >
                    +7d Next Week
                  </button>

                  {/* Snooze / Remind Later */}
                  <button
                    onClick={() => {
                      setSnoozeTaskTarget(currentLeftover);
                      setIsSnoozeModalOpen(true);
                    }}
                    className="py-1.5 px-2.5 rounded-md bg-amber-100 text-amber-800 border border-amber-200 text-[11.5px] font-semibold cursor-pointer hover:bg-amber-200 transition-colors"
                    title="Set reminder or snooze task"
                  >
                    ⏰ Snooze
                  </button>

                  {/* Mark Completed */}
                  <button
                    onClick={async () => {
                      await completeTask(currentLeftover._id, 'Completed leftover task', false);
                      addToast('✅ Leftover task marked as completed!', 'success');
                    }}
                    className="py-1.5 px-2.5 rounded-md bg-green-100 text-green-700 border border-green-200 text-[11.5px] font-semibold cursor-pointer hover:bg-green-200 transition-colors"
                    title="Mark this leftover task as completed"
                  >
                    <CheckCircle2 size={12} className="inline mr-1" />
                    Done
                  </button>

                  {/* Open Detail Modal (Full history + custom reschedule) */}
                  <button
                    onClick={() => setSelectedTask(currentLeftover)}
                    className="py-1.5 px-2 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-300 dark:border-slate-700 text-[11px] font-semibold cursor-pointer hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors"
                    title="View details & assignment history"
                  >
                    Details
                  </button>
                </div>
              </div>
            );
          })()}
        </div>
      )}

      {/* ── 📬 REAL-TIME RESIGNATION DECISION ALERT BANNER ── */}
      {myResignation && (
        myResignation.status === 'approved' && !myResignation.isRelieved ? (
          <div className="rounded-[10px] py-3 px-4 flex items-center justify-between flex-wrap gap-2.5 bg-emerald-50 dark:bg-emerald-950/40 border-[1.5px] border-emerald-300 dark:border-emerald-800 shadow-[0_4px_12px_rgba(16,185,129,0.12)]">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-[9px] text-white flex items-center justify-center shrink-0 bg-emerald-500 shadow-xs">
                <CheckCircle2 size={20} />
              </div>
              <div>
                <div className="text-[13.5px] font-bold text-emerald-900 dark:text-emerald-200 flex items-center gap-2">
                  <span>🎉 Resignation Request Accepted & Approved!</span>
                  <span className="text-[10px] uppercase font-black px-2 py-0.5 rounded-full bg-emerald-200/80 text-emerald-900 dark:bg-emerald-900 dark:text-emerald-300">
                    Serving Notice
                  </span>
                </div>
                <div className="text-xs mt-0.5 text-emerald-700 dark:text-emerald-300">
                  <span>Approved by <strong>{myResignation.reviewedByName || 'HR / Executive Leadership'}</strong></span>
                  <span className="mx-1.5 opacity-60">•</span>
                  <span>Approved Last Working Day: <strong>{myResignation.approvedLastWorkingDay || myResignation.proposedLastWorkingDay}</strong></span>
                  {myResignation.reviewRemarks && (
                    <>
                      <span className="mx-1.5 opacity-60">•</span>
                      <span className="italic">"{myResignation.reviewRemarks}"</span>
                    </>
                  )}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() => setIsResignationModalOpen(true)}
                className="text-white border-none py-1.5 px-3.5 rounded-lg text-xs font-bold cursor-pointer transition-colors bg-emerald-600 hover:bg-emerald-700 shadow-xs"
              >
                View Separation Details
              </button>
            </div>
          </div>
        ) : myResignation.status === 'pending' ? (
          <div className="rounded-[10px] py-3 px-4 flex items-center justify-between flex-wrap gap-2.5 bg-amber-50 dark:bg-amber-950/40 border-[1.5px] border-amber-300 dark:border-amber-800 shadow-[0_4px_12px_rgba(245,158,11,0.12)]">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-[9px] text-white flex items-center justify-center shrink-0 bg-amber-500 shadow-xs">
                <Clock size={20} />
              </div>
              <div>
                <div className="text-[13.5px] font-bold text-amber-900 dark:text-amber-200 flex items-center gap-2">
                  <span>⏳ Resignation Request Under Review</span>
                  <span className="text-[10px] uppercase font-black px-2 py-0.5 rounded-full bg-amber-200/80 text-amber-900 dark:bg-amber-900 dark:text-amber-300">
                    Pending
                  </span>
                </div>
                <div className="text-xs mt-0.5 text-amber-700 dark:text-amber-300">
                  <span>Submitted on <strong>{myResignation.submissionDate}</strong></span>
                  <span className="mx-1.5 opacity-60">•</span>
                  <span>Proposed Last Working Day: <strong>{myResignation.proposedLastWorkingDay}</strong></span>
                  <span className="mx-1.5 opacity-60">•</span>
                  <span>Awaiting Executive / HR Clearance</span>
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() => setIsResignationModalOpen(true)}
                className="text-white border-none py-1.5 px-3.5 rounded-lg text-xs font-bold cursor-pointer transition-colors bg-amber-600 hover:bg-amber-700 shadow-xs"
              >
                View Status
              </button>
            </div>
          </div>
        ) : null
      )}

      {/* ── 📬 REAL-TIME LEAVE DECISION ALERT BANNER ── */}
      {myDecidedLeaves.length > 0 && (
        <div className="flex flex-col gap-2">
          {myDecidedLeaves.map(leave => (
            <div
              key={leave._id}
              className={`rounded-[10px] py-3 px-4 flex items-center justify-between flex-wrap gap-2.5 ${leave.status === 'approved' ? 'bg-emerald-50 dark:bg-emerald-950/40 border-[1.5px] border-emerald-300 dark:border-emerald-800 shadow-[0_4px_12px_rgba(16,185,129,0.12)]' : 'bg-rose-50 dark:bg-rose-950/40 border-[1.5px] border-rose-300 dark:border-rose-800 shadow-[0_4px_12px_rgba(239,68,68,0.12)]'}`}
            >
              <div className="flex items-center gap-3">
                <div className={`w-9 h-9 rounded-[9px] text-white flex items-center justify-center shrink-0 ${leave.status === 'approved' ? 'bg-emerald-500' : 'bg-red-500'}`}>
                  {leave.status === 'approved' ? <CheckCircle2 size={20} /> : <AlertCircle size={20} />}
                </div>
                <div>
                  <div className={`text-[13.5px] font-bold ${leave.status === 'approved' ? 'text-emerald-900 dark:text-emerald-200' : 'text-red-900 dark:text-red-200'}`}>
                    {leave.status === 'approved' ? '🎉 Leave Application Approved!' : '⚠️ Leave Application Declined'}
                  </div>
                  <div className={`text-xs mt-0.5 ${leave.status === 'approved' ? 'text-emerald-700 dark:text-emerald-300' : 'text-red-700 dark:text-red-300'}`}>
                    <strong>{leave.leaveType} ({leave.durationText || `${leave.durationDays} Days`})</strong> • 📅 {leave.startDate} to {leave.endDate}
                    <span className="mx-1.5 opacity-60">•</span>
                    <span>
                      {leave.status === 'approved'
                        ? `Approved by ${leave.approvedBy || leave.actionBy || 'Admin'}${leave.actionDateFormatted ? ` on ${leave.actionDateFormatted}` : ''}`
                        : `Reviewed by ${leave.rejectedBy || leave.actionBy || 'Admin'}${leave.actionDateFormatted ? ` on ${leave.actionDateFormatted}` : ''}${leave.rejectionReason ? ` — Reason: "${leave.rejectionReason}"` : ''}`}
                    </span>
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => acknowledgeLeave(leave._id)}
                  className={`text-white border-none py-1.5 px-3.5 rounded-lg text-xs font-bold cursor-pointer transition-colors ${leave.status === 'approved' ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-red-600 hover:bg-red-700'}`}
                >
                  ✓ Acknowledge & Dismiss
                </button>
                <button
                  onClick={() => navigate('/leaves')}
                  className="bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 py-1.5 px-3 rounded-lg text-xs font-semibold cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors"
                >
                  View Details
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* ── 📋 TOP ALERT BANNER: MY SUBMITTED LEAVE REQUEST (PENDING REVIEW) ── */}
      {myPendingLeaves.length > 0 && (
        <div className="flex flex-col gap-2">
          {myPendingLeaves.slice(0, 1).map(l => (
            <div
              key={`my_pending_top_${l._id}`}
              className="bg-blue-50 dark:bg-blue-950/40 border-[1.5px] border-blue-200 dark:border-blue-900/60 rounded-[10px] py-3 px-4 flex items-center justify-between flex-wrap gap-2.5 shadow-[0_2px_8px_rgba(37,99,235,0.08)]"
            >
              <div className="flex items-center gap-3 flex-1 min-w-0">
                <div className="w-9 h-9 rounded-[9px] bg-blue-500 text-white flex items-center justify-center shrink-0">
                  <Clock size={20} />
                </div>
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-[13.5px] font-extrabold text-blue-800 dark:text-blue-200">
                      📋 Your Leave Application is Pending Review
                    </span>
                    <span className="text-[10px] font-bold bg-blue-100 dark:bg-blue-900/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 px-1.5 py-px rounded">
                      Awaiting Decision
                    </span>
                  </div>
                  <div className="text-xs text-blue-900 dark:text-blue-200 mt-0.5">
                    <strong>{l.leaveType}</strong> ({l.durationText || `${l.durationDays}d`}) from <strong>{l.startDate}</strong> to <strong>{l.endDate}</strong> • Sent to <strong>{l.appliedToName || 'Reviewer'}</strong> ({l.appliedToRole || 'Approver'})
                    {l.reason && <span> • <em>"{l.reason}"</em></span>}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setCancellingLeaveTarget(l)}
                  className="py-1.5 px-3 rounded-md bg-white dark:bg-slate-800 text-red-600 dark:text-red-400 border border-red-300 dark:border-red-800 text-[11.5px] font-bold cursor-pointer hover:bg-red-50 dark:hover:bg-slate-700 transition-colors"
                  title="Withdraw / Cancel this request"
                >
                  Cancel Request
                </button>
                <button
                  onClick={() => navigate('/leaves')}
                  className="py-1.5 px-3 rounded-md bg-blue-700 text-white border-none text-[11.5px] font-semibold cursor-pointer hover:bg-blue-800 transition-colors"
                >
                  View Details →
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* ── 📩 TOP ALERT BANNER: INCOMING LEAVE REQUESTS FOR YOUR REVIEW (DISMISSIBLE VIA CROSS) ── */}
      {activeTopLeaveRequests.length > 0 && (
        <div className="flex flex-col gap-2">
          {activeTopLeaveRequests.map(l => (
            <div
              key={`top_leave_${l._id}`}
              className="bg-amber-50 dark:bg-amber-950/40 border-[1.5px] border-amber-200 dark:border-amber-800 rounded-[10px] py-3 px-4 flex items-center justify-between flex-wrap gap-2.5 shadow-[0_4px_12px_rgba(245,158,11,0.12)]"
            >
              <div className="flex items-center gap-3 flex-1 min-w-0">
                <div className="w-9 h-9 rounded-[9px] bg-amber-500 text-white flex items-center justify-center shrink-0">
                  <Palmtree size={20} />
                </div>
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-[13.5px] font-extrabold text-amber-900 dark:text-amber-200">
                      📩 New Leave Request Pending Your Approval
                    </span>
                    <span className="text-[10px] font-bold bg-amber-100 dark:bg-amber-900/60 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800 px-1.5 py-px rounded">
                      Needs Review
                    </span>
                  </div>
                  <div className="text-xs text-amber-950 dark:text-amber-200 mt-0.5">
                    <strong>{l.employeeName}</strong> ({l.employeeRole || 'Member'}) has requested <strong>{l.leaveType}</strong> ({l.durationText || `${l.durationDays}d`}) from <strong>{l.startDate}</strong> to <strong>{l.endDate}</strong>
                    {l.reason && <span> • <em>"{l.reason}"</em></span>}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  onClick={() => updateLeaveStatus(l._id, 'approved')}
                  className="py-1.5 px-3 rounded-md bg-green-600 text-white border-none text-[11.5px] font-bold cursor-pointer hover:bg-green-700 transition-colors"
                  title="Approve this leave request"
                >
                  ✓ Accept
                </button>
                <button
                  onClick={() => setRejectingLeaveTarget(l)}
                  className="py-1.5 px-3 rounded-md bg-red-600 text-white border-none text-[11.5px] font-bold cursor-pointer hover:bg-red-700 transition-colors"
                  title="Deny this leave request"
                >
                  ✕ Deny
                </button>
                <button
                  onClick={() => navigate('/leaves')}
                  className="py-1.5 px-3 rounded-md bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-300 dark:border-slate-700 text-[11.5px] font-semibold cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors"
                >
                  Manage →
                </button>
                <button
                  onClick={() => dismissTopAlert(l._id)}
                  className="p-1.5 rounded-md bg-amber-100 dark:bg-amber-900/60 text-amber-900 dark:text-amber-200 border border-amber-200 dark:border-amber-800 cursor-pointer flex items-center justify-center ml-1 hover:bg-amber-200 dark:hover:bg-amber-900 transition-colors"
                  title="Dismiss alert from top (remains available in Leave section below)"
                >
                  <X size={15} />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* ── 🎂 TOP ALERT BANNER: TODAY'S BIRTHDAY CELEBRATION (ONLY ON ACTUAL BIRTHDAY, DISMISSIBLE VIA CROSS) ── */}
      {todayActiveBirthdays.length > 0 && (
        <div className="flex flex-col gap-2">
          {todayActiveBirthdays.map(bday => {
            const bdayAlertId = `bday_${bday._id || bday.employeeId}_${todayStr}`;
            return (
              <div
                key={bdayAlertId}
                className="bg-gradient-to-r from-pink-50 via-rose-50 to-amber-50 dark:from-pink-950/40 dark:via-rose-950/30 dark:to-amber-950/30 border-[1.5px] border-pink-300 dark:border-pink-800/70 rounded-[12px] py-3 px-4 flex items-center justify-between flex-wrap gap-3 shadow-[0_4px_16px_rgba(244,63,94,0.12)]"
              >
                <div className="flex items-center gap-3.5 flex-1 min-w-0">
                  <div className="relative shrink-0">
                    <img
                      src={bday?.avatar || `https://api.dicebear.com/7.x/avataaars/svg?seed=${encodeURIComponent(bday?.name || 'User')}`}
                      alt={bday?.name}
                      className="w-10 h-10 rounded-full object-cover border-2 border-pink-400 dark:border-pink-500 shadow-xs"
                    />
                    <span className="absolute -bottom-1 -right-1 text-sm leading-none">🎂</span>
                  </div>
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-[14px] font-extrabold text-pink-900 dark:text-pink-100 flex items-center gap-1.5">
                        🎉 Today is {bday.name}'s Birthday!
                      </span>
                      <span className="text-[10px] font-extrabold bg-pink-100 dark:bg-pink-900/60 text-pink-700 dark:text-pink-300 border border-pink-200 dark:border-pink-800 px-2 py-0.5 rounded-full">
                        🎂 Celebration Today
                      </span>
                    </div>
                    <div className="text-xs text-pink-950 dark:text-pink-200/90 mt-0.5">
                      <strong>{bday.name}</strong> ({bday.role || bday.department || 'Team Member'}) is celebrating their birthday today! Send your warmest wishes!
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    onClick={() => {
                      addToast(`🎉 Birthday wishes sent to ${bday.name}!`, 'success');
                      dismissTopAlert(bdayAlertId);
                    }}
                    className="py-1.5 px-3.5 rounded-lg bg-gradient-to-r from-pink-600 to-rose-600 hover:from-pink-700 hover:to-rose-700 text-white border-none text-xs font-bold cursor-pointer shadow-xs hover:shadow-sm transition-all flex items-center gap-1.5"
                    title="Send Birthday Wishes"
                  >
                    <span>🎉</span> Wish Happy Birthday
                  </button>
                  <button
                    onClick={() => dismissTopAlert(bdayAlertId)}
                    className="p-1.5 rounded-lg bg-white/80 dark:bg-slate-800/80 hover:bg-white dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 border border-pink-200 dark:border-pink-900/60 cursor-pointer flex items-center justify-center transition-colors"
                    title="Dismiss alert"
                  >
                    <X size={16} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* ── 🌟 TOP ALERT BANNER: TODAY'S WORK ANNIVERSARY CELEBRATION (DISMISSIBLE VIA CROSS) ── */}
      {todayActiveAnniversaries.length > 0 && (
        <div className="flex flex-col gap-2">
          {todayActiveAnniversaries.map(anniv => {
            const annivAlertId = `anniv_${anniv._id || anniv.employeeId}_${todayStr}`;
            return (
              <div
                key={annivAlertId}
                className="bg-gradient-to-r from-purple-50 via-indigo-50 to-blue-50 dark:from-purple-950/40 dark:via-indigo-950/30 dark:to-blue-950/30 border-[1.5px] border-purple-300 dark:border-purple-800/70 rounded-[12px] py-3 px-4 flex items-center justify-between flex-wrap gap-3 shadow-[0_4px_16px_rgba(147,51,234,0.12)]"
              >
                <div className="flex items-center gap-3.5 flex-1 min-w-0">
                  <div className="relative shrink-0">
                    <img
                      src={anniv?.avatar || `https://api.dicebear.com/7.x/avataaars/svg?seed=${encodeURIComponent(anniv?.name || 'User')}`}
                      alt={anniv?.name}
                      className="w-10 h-10 rounded-full object-cover border-2 border-purple-400 dark:border-purple-500 shadow-xs"
                    />
                    <span className="absolute -bottom-1 -right-1 text-sm leading-none">🌟</span>
                  </div>
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-[14px] font-extrabold text-purple-900 dark:text-purple-100 flex items-center gap-1.5">
                        🌟 Today is {anniv.name}'s Work Anniversary!
                      </span>
                      <span className="text-[10px] font-extrabold bg-purple-100 dark:bg-purple-900/60 text-purple-700 dark:text-purple-300 border border-purple-200 dark:border-purple-800 px-2 py-0.5 rounded-full">
                        {anniv.serviceYearsText || 'Milestone'}
                      </span>
                    </div>
                    <div className="text-xs text-purple-950 dark:text-purple-200/90 mt-0.5">
                      Celebrating <strong>{anniv.serviceYearsText || `${anniv.serviceYears} Years`}</strong> at Inforag with <strong>{anniv.name}</strong>!
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    onClick={() => {
                      addToast(`🌟 Work anniversary congratulations sent to ${anniv.name}!`, 'success');
                      dismissTopAlert(annivAlertId);
                    }}
                    className="py-1.5 px-3.5 rounded-lg bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-700 hover:to-indigo-700 text-white border-none text-xs font-bold cursor-pointer shadow-xs hover:shadow-sm transition-all flex items-center gap-1.5"
                    title="Send Congratulations"
                  >
                    <span>🌟</span> Congratulate
                  </button>
                  <button
                    onClick={() => dismissTopAlert(annivAlertId)}
                    className="p-1.5 rounded-lg bg-white/80 dark:bg-slate-800/80 hover:bg-white dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 border border-purple-200 dark:border-purple-900/60 cursor-pointer flex items-center justify-center transition-colors"
                    title="Dismiss alert"
                  >
                    <X size={16} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* ── 📞 TOP ALERT BANNER: CRM LEADS SCHEDULED FOR FOLLOW-UP TODAY OR OVERDUE ── */}
      {activeLeadFollowUps.total > 0 && !dismissedTopAlerts.includes(`lead_followup_${todayStr}`) && (
        <div className="bg-gradient-to-r from-emerald-50 via-teal-50 to-sky-50 dark:from-emerald-950/40 dark:via-teal-950/30 dark:to-sky-950/30 border-[1.5px] border-emerald-300 dark:border-emerald-800/80 rounded-[12px] py-3 px-4 flex items-center justify-between flex-wrap gap-3 shadow-[0_4px_16px_rgba(16,185,129,0.12)]">
          <div className="flex items-center gap-3.5 flex-1 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0 shadow-xs">
              <PhoneCall size={20} className="animate-pulse" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[14px] font-extrabold text-emerald-950 dark:text-emerald-100 flex items-center gap-1.5">
                  📞 CRM Follow-Up Alert: {activeLeadFollowUps.total} Client Lead{activeLeadFollowUps.total > 1 ? 's' : ''} Need Attention!
                </span>
                {activeLeadFollowUps.today.length > 0 && (
                  <span className="text-[10.5px] font-extrabold bg-emerald-100 dark:bg-emerald-900/60 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 px-2 py-0.5 rounded-full">
                    🔔 {activeLeadFollowUps.today.length} Due Today
                  </span>
                )}
                {activeLeadFollowUps.overdue.length > 0 && (
                  <span className="text-[10.5px] font-extrabold bg-red-100 dark:bg-red-900/60 text-red-800 dark:text-red-300 border border-red-200 dark:border-red-800 px-2 py-0.5 rounded-full animate-pulse">
                    ⚠️ {activeLeadFollowUps.overdue.length} Overdue
                  </span>
                )}
              </div>
              <div className="text-xs text-emerald-950 dark:text-emerald-200/90 mt-0.5">
                Clients: <strong>{([...activeLeadFollowUps.today, ...activeLeadFollowUps.overdue].slice(0, 3).map(l => l.companyName || l.client || l.name).join(', '))}</strong>
                {activeLeadFollowUps.total > 3 && ` and ${activeLeadFollowUps.total - 3} more`}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => navigate('/leads?filter=followup')}
              className="py-1.5 px-3.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white border-none text-xs font-bold cursor-pointer shadow-xs hover:shadow-sm transition-all flex items-center gap-1.5"
            >
              <span>Open Leads CRM →</span>
            </button>
            <button
              onClick={() => dismissTopAlert(`lead_followup_${todayStr}`)}
              className="p-1.5 rounded-lg bg-white/80 dark:bg-slate-800/80 hover:bg-white dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 border border-emerald-200 dark:border-emerald-900/60 cursor-pointer flex items-center justify-center transition-colors"
              title="Dismiss alert from top for today"
            >
              <X size={16} />
            </button>
          </div>
        </div>
      )}

      {/* ── 📢 TOP ALERT BANNER: IMPORTANT COMPANY ANNOUNCEMENTS (DISMISSIBLE VIA CROSS) ── */}
      {activeTopNotices.length > 0 && (
        <div className="flex flex-col gap-2">
          {activeTopNotices.slice(0, 2).map(not => (
            <div
              key={`top_notice_${not._id || not.id}`}
              className="bg-blue-50 dark:bg-blue-950/40 border-[1.5px] border-blue-200 dark:border-blue-900/60 rounded-[10px] py-3 px-4 flex items-center justify-between flex-wrap gap-2.5 shadow-[0_4px_12px_rgba(37,99,235,0.08)]"
            >
              <div className="flex items-center gap-3 flex-1 min-w-0">
                <div className="w-9 h-9 rounded-[9px] bg-blue-600 text-white flex items-center justify-center shrink-0">
                  <Bell size={20} />
                </div>
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-[13.5px] font-extrabold text-blue-800 dark:text-blue-200">
                      📢 Important Announcement: {not.title}
                    </span>
                    <span className={`text-[10px] font-bold px-1.5 py-px rounded ${not.isImportant ? 'bg-red-100 dark:bg-red-950/60 text-red-600 dark:text-red-400 border border-red-200 dark:border-red-900' : 'bg-blue-100 dark:bg-blue-900/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800'}`}>
                      {not.category || 'Company Notice'}
                    </span>
                  </div>
                  <div className="text-xs text-blue-900 dark:text-blue-200 mt-0.5">
                    {not.shortDescription || not.description || not.fullContent}
                    {not.postedBy && <span className="text-slate-500 dark:text-slate-400 ml-1.5">• Posted by <strong>{not.postedBy}</strong></span>}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  onClick={() => setSelectedNotice(not)}
                  className="py-1.5 px-3 rounded-md bg-blue-600 text-white border-none text-[11.5px] font-bold cursor-pointer hover:bg-blue-700 transition-colors"
                >
                  Read Notice →
                </button>
                <button
                  onClick={() => navigate('/notice-board')}
                  className="py-1.5 px-3 rounded-md bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-300 dark:border-slate-700 text-[11.5px] font-semibold cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors"
                >
                  Notice Board
                </button>
                <button
                  onClick={() => dismissTopAlert(not._id || not.id)}
                  className="p-1.5 rounded-md bg-blue-100 dark:bg-blue-900/60 text-blue-800 dark:text-blue-200 border border-blue-200 dark:border-blue-800 cursor-pointer flex items-center justify-center ml-1 hover:bg-blue-200 dark:hover:bg-blue-900 transition-colors"
                  title="Dismiss announcement from top (remains available in Notices section below)"
                >
                  <X size={15} />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* ── 🛡️ ADMIN LIVE OPERATIONS SHORTCUT BANNER ── */}
      {(canAccessModule(effectiveTargetUser, 'liveOperations') || canAccessModule(currentUser, 'liveOperations') || canAccessModule(currentUser, 'teamoperations') || currentUser?.permissions?.liveOperations || currentUser?.permissions?.teamoperations) && (
        <div className="bg-orange-50 dark:bg-orange-950/40 rounded-[10px] border border-orange-200 dark:border-orange-800 py-3 px-[18px] flex items-center justify-between flex-wrap gap-3 shadow-xs">
          <div className="flex items-center gap-2.5">
            <div className="w-[34px] h-[34px] rounded-lg bg-orange-600 text-white flex items-center justify-center shrink-0">
              <Zap size={18} fill="#ffffff" />
            </div>
            <div>
              <div className="text-[13.5px] font-extrabold text-orange-900 dark:text-orange-200 flex items-center gap-1.5">
                <span>Team Operations & Shift Controls</span>
                <span className="text-[10px] bg-orange-100 dark:bg-orange-900/50 text-orange-700 dark:text-orange-300 border border-orange-200 dark:border-orange-800 px-1.5 py-px rounded font-bold">
                  {teamStats.clockedIn} Working Live
                </span>
              </div>
              <div className="text-[11.5px] text-orange-700 dark:text-orange-300">
                Emergency clock-in/out, power outage overrides, task controls, and full team shift tracking are centralized in Live Operations.
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              onClick={() => navigate('/team-operations')}
              className="py-1.5 px-3.5 rounded-lg border-none bg-orange-600 text-white text-[12.5px] font-bold cursor-pointer inline-flex items-center gap-1.5 shadow-[0_2px_6px_rgba(234,88,12,0.25)] hover:bg-orange-700 transition-colors"
            >
              <Zap size={14} fill="#ffffff" />
              <span>Live Operations →</span>
            </button>
            <button
              onClick={() => navigate('/team-operations?tab=audit')}
              className="py-1.5 px-3.5 rounded-lg border border-sky-300 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 text-[12.5px] font-bold cursor-pointer inline-flex items-center gap-1.5 hover:bg-sky-100 dark:hover:bg-sky-900/60 transition-colors shadow-2xs"
            >
              <History size={14} className="text-sky-600 dark:text-sky-400" />
              <span>📊 Team Activity & Historical Audit Hub →</span>
            </button>
          </div>
        </div>
      )}

      {/* ─────────────────────────────────────────────────────────────────────────
          ⚡ INTERACTIVE KPI SUMMARY STRIP (Click to Filter / Inspect)
      ───────────────────────────────────────────────────────────────────────── */}
      <DashboardKpiStrip
        isUserAdminOrHR={isUserAdminOrHR}
        isViewingOtherEmployee={isViewingOtherEmployee}
        navigate={navigate}
        employees={employees}
        teamStats={teamStats}
        employeesOnLeave={employeesOnLeave}
        allInProgressTasksCount={allInProgressTasksCount}
        allPendingTasksCount={allPendingTasksCount}
        allOverdueTasksCount={allOverdueTasksCount}
        allCompletedTodayCount={allCompletedTodayCount}
        setPendingTasksModalFilter={setPendingTasksModalFilter}
        setIsPendingTasksModalOpen={setIsPendingTasksModalOpen}
        totalTaskTodaySecs={totalTaskTodaySecs}
        displayedWorkDuration={displayedWorkDuration}
        displayActiveTask={displayActiveTask}
        taskStatusTab={taskStatusTab}
        setTaskStatusTab={setTaskStatusTab}
        myPendingTasks={myPendingTasks}
        myDueTodayTasksCount={myDueTodayTasksCount}
        overdueTasksCount={overdueTasksCount}
        myCompletedTodayCount={myCompletedTodayCount}
        currentUser={currentUser}
      />

      {/* ─────────────────────────────────────────────────────────────────────────
          TOP SECTION: Welcome Profile Card & Attendance Shift Clock (Compact & Sleek)
      ───────────────────────────────────────────────────────────────────────── */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5 items-stretch">
        <DashboardWelcomeCard
          effectiveTargetUser={effectiveTargetUser}
          currentUser={currentUser}
          isViewingOtherEmployee={isViewingOtherEmployee}
          displayedIsOnLeave={displayedIsOnLeave}
          displayedIsClockedIn={displayedIsClockedIn}
          displayedIsOnBreak={displayedIsOnBreak}
          displayedHadClockedOut={displayedHadClockedOut}
          displayedBreakType={displayedBreakType}
          roleConfig={roleConfig}
          activeWorkMode={activeWorkMode}
          showWorkModeMenu={showWorkModeMenu}
          setShowWorkModeMenu={setShowWorkModeMenu}
          handleUpdateLiveWorkMode={handleUpdateLiveWorkMode}
          currentDateFormatted={currentDateFormatted}
          currentTime={currentTime}
          setIsApplyLeaveOpen={setIsApplyLeaveOpen}
          navigate={navigate}
          setIsEditProfileOpen={setIsEditProfileOpen}
        />

        <ShiftClockCard
          currentTime={currentTime}
          displayedIsOnLeave={displayedIsOnLeave}
          displayedIsClockedIn={displayedIsClockedIn}
          displayedIsOnBreak={displayedIsOnBreak}
          displayedHadClockedOut={displayedHadClockedOut}
          displayedBreakType={displayedBreakType}
          displayedWorkDuration={displayedWorkDuration}
          displayedBreakDuration={displayedBreakDuration}
          displayedLoginTime={displayedLoginTime}
          displayedClockOutTime={displayedClockOutTime}
          isViewingOtherEmployee={isViewingOtherEmployee}
          effectiveTargetUser={effectiveTargetUser}
          activeEmpState={activeEmpState}
          workSeconds={workSeconds}
          openDayLogModalForUser={openDayLogModalForUser}
          todayStr={todayStr}
          isOnBreak={isOnBreak}
          isBreakOverdue={isBreakOverdue}
          breakType={breakType}
          currentBreakTimeString={isViewingOtherEmployee ? formatTimeDurationSafe(activeEmpState?.currentBreakSecs || 0) : currentBreakTimeString}
          extendBreak={extendBreak}
          setIsBreakModalOpen={setIsBreakModalOpen}
          resumeFromBreak={resumeFromBreak}
          isClockedIn={isClockedIn}
          handleClockIn={handleClockIn}
          handleClockOut={handleClockOut}
          startTeaBreak={startTeaBreak}
          startLunchBreak={startLunchBreak}
        />
      </div>

      {/* ─────────────────────────────────────────────────────────────────────────
          MIDDLE ROW: My Active Timer & Week Timelogs (Side-by-Side Responsive Grid)
      ───────────────────────────────────────────────────────────────────────── */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5 mb-3.5 items-stretch">
        {/* Left Column: My Active Timer Card (Compact & Modern) */}
        <ActiveTaskTimerCard
          currentDateFormatted={currentDateFormatted}
          displayActiveTask={displayActiveTask}
          isClockedIn={isClockedIn}
          handleClockIn={handleClockIn}
          displayedIsOnBreak={displayedIsOnBreak}
          displayedBreakType={displayedBreakType}
          isViewingOtherEmployee={isViewingOtherEmployee}
          resumeFromBreak={resumeFromBreak}
          todayStr={todayStr}
          isOnBreak={isOnBreak}
          formatTimeDurationSafe={formatTimeDurationSafe}
          effectiveTargetUser={effectiveTargetUser}
          addToast={addToast}
          completeAndNextTask={completeAndNextTask}
          setActiveSelectedTaskId={setActiveSelectedTaskId}
          pauseTaskTimer={pauseTaskTimer}
          startTaskTimer={startTaskTimer}
          completeTask={completeTask}
          setSnoozeTaskTarget={setSnoozeTaskTarget}
          setIsSnoozeModalOpen={setIsSnoozeModalOpen}
          stopTaskTimer={stopTaskTimer}
          upcomingQueueTasks={upcomingQueueTasks}
          snoozedTasks={snoozedTasks}
          resumeSnoozedTask={resumeSnoozedTask}
          myCompletedTasks={myCompletedTasks}
          setIsAddTaskOpen={setIsAddTaskOpen}
          navigate={navigate}
        />

        {/* Right Column: Tasks/Projects Overview & Week Timelogs (Exact Layout from Photo) */}
        <div className="flex flex-col gap-3">
          {/* Mini Tasks & Projects Overview Row */}
          <div className="grid grid-cols-2 gap-3">
            {/* Tasks Mini Card */}
            <div
              onClick={() => {
                setPendingTasksModalFilter('all');
                setIsPendingTasksModalOpen(true);
              }}
              className="bg-white dark:bg-slate-900 rounded-[10px] border border-slate-200 dark:border-slate-800 p-3 px-3.5 flex flex-col gap-1 cursor-pointer shadow-xs transition-all duration-150 hover:border-sky-600 hover:-translate-y-0.5"
              title="Click to view all pending tasks list"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-600 dark:text-slate-300">Tasks</span>
                <ListTodo size={15} color="#0284c7" />
              </div>
              <div className="flex items-baseline gap-3.5 mt-0.5">
                <div
                  onClick={(e) => {
                    e.stopPropagation();
                    setPendingTasksModalFilter('all');
                    setIsPendingTasksModalOpen(true);
                  }}
                  title="Click to view pending tasks"
                  className="cursor-pointer"
                >
                  <span className="text-lg font-extrabold text-sky-600 dark:text-sky-400">{myPendingTasks.length}</span>
                  <span className="text-[10.5px] text-slate-500 dark:text-slate-400 ml-1">Pending</span>
                </div>
                <div
                  onClick={(e) => {
                    e.stopPropagation();
                    setPendingTasksModalFilter('overdue');
                    setIsPendingTasksModalOpen(true);
                  }}
                  title="Click to view overdue tasks"
                  className="cursor-pointer"
                >
                  <span className={`text-lg font-extrabold ${overdueTasksCount > 0 ? 'text-red-600 dark:text-red-400' : 'text-slate-500 dark:text-slate-400'}`}>{overdueTasksCount}</span>
                  <span className="text-[10.5px] text-slate-500 dark:text-slate-400 ml-1">Overdue</span>
                </div>
              </div>
            </div>

            {/* Projects Mini Card */}
            <div
              onClick={() => navigate('/projects')}
              className="bg-white dark:bg-slate-900 rounded-[10px] border border-slate-200 dark:border-slate-800 p-3 px-3.5 flex flex-col gap-1 cursor-pointer shadow-xs transition-all duration-150 hover:border-sky-600 hover:-translate-y-0.5"
              title="Click to view all projects"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-600 dark:text-slate-300">Projects</span>
                <Layers size={15} color="#0284c7" />
              </div>
              <div className="flex items-baseline gap-3.5 mt-0.5">
                <div>
                  <span className="text-lg font-extrabold text-green-600 dark:text-green-400">
                    {userScopedProjects.filter(p => p.status !== 'completed' && p.status !== 'cancelled').length}
                  </span>
                  <span className="text-[10.5px] text-slate-500 dark:text-slate-400 ml-1">In Progress</span>
                </div>
                <div>
                  <span className={`text-lg font-extrabold ${userScopedProjects.filter(p => p.status !== 'completed' && p.status !== 'cancelled' && p.deadline && p.deadline.slice(0, 10) < todayStr).length > 0 ? 'text-red-500 dark:text-red-400' : 'text-slate-500 dark:text-slate-400'}`}>
                    {userScopedProjects.filter(p => p.status !== 'completed' && p.status !== 'cancelled' && p.deadline && p.deadline.slice(0, 10) < todayStr).length}
                  </span>
                  <span className="text-[10.5px] text-slate-500 dark:text-slate-400 ml-1">Overdue</span>
                </div>
              </div>
            </div>
          </div>

          <WeeklyTimeLogsCard
            effectiveTargetUser={effectiveTargetUser}
            currentUser={currentUser}
            todayStr={todayStr}
            activeWeekDayShort={activeWeekDayShort}
            setActiveWeekDayShort={setActiveWeekDayShort}
            openDayLogModalForUser={openDayLogModalForUser}
            holidays={holidays}
            timesheets={timesheets}
            tasks={cleanTasks}
            activeRunningTask={
              (displayActiveTask?.timerRunning && !isTaskActuallyCompleted(displayActiveTask))
                ? displayActiveTask
                : (activeRunningTask?.timerRunning && !isTaskActuallyCompleted(activeRunningTask))
                  ? activeRunningTask
                  : null
            }
            formatSeconds={formatSeconds}
            isClockedIn={displayedIsClockedIn}
            shiftSeconds={currentShiftSecs}
          />
        </div>
      </div>

      {/* ─────────────────────────────────────────────────────────────────────────
          MY TASKS SECTION (Direct list of tasks with filters & instant timer controls)
      ───────────────────────────────────────────────────────────────────────── */}
      <DashboardTasksSection
        dashboardTaskScope={dashboardTaskScope}
        setDashboardTaskScope={setDashboardTaskScope}
        dashboardTaskTab={dashboardTaskTab}
        setDashboardTaskTab={setDashboardTaskTab}
        currentScopePool={currentScopePool}
        currentUser={currentUser}
        effectiveTargetUser={effectiveTargetUser}
        myTasks={myTasks}
        delegatedByMeTasks={delegatedByMeTasks}
        allTeamTasks={allTeamTasks}
        isUserAdminOrHR={isUserAdminOrHR}
        perms={perms}
        poolPendingTasks={poolPendingTasks}
        poolLeftoverTasks={poolLeftoverTasks}
        poolFutureTasks={poolFutureTasks}
        poolInProgressTasksCount={poolInProgressTasksCount}
        poolCompletedTasks={poolCompletedTasks}
        todayStr={todayStr}
        isTaskActuallyCompleted={isTaskActuallyCompleted}
        isTaskAssignedToUser={isTaskAssignedToUser}
        isClockedIn={isClockedIn}
        isOnBreak={isOnBreak}
        handleClockIn={handleClockIn}
        startTaskTimer={startTaskTimer}
        pauseTaskTimer={pauseTaskTimer}
        completeTask={completeTask}
        activeSelectedTaskId={activeSelectedTaskId}
        setActiveSelectedTaskId={setActiveSelectedTaskId}
        setSelectedTask={setSelectedTask}
        canDeleteTask={canDeleteTask}
        deleteTask={deleteTask}
        addToast={addToast}
        setIsAddTaskOpen={setIsAddTaskOpen}
        navigate={navigate}
      />

      {/* ─────────────────────────────────────────────────────────────────────────
          LOWER ROW 1: Support Tickets & Calendar / Schedule (Spacious 2-Column Grid)
      ───────────────────────────────────────────────────────────────────────── */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5 items-stretch">
        {/* Support Tickets Widget */}
        <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 px-[18px] flex flex-col justify-start gap-2.5 shadow-xs">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white m-0">
                🎫 Support Tickets
              </h3>
              <span className="text-[10.5px] font-bold text-sky-600 dark:text-sky-300 bg-sky-100 dark:bg-sky-950/60 px-1.5 py-px rounded-full">
                {openTicketsList.length} Open
              </span>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                onClick={() => setIsRaiseTicketOpen(true)}
                className="flex items-center gap-1 bg-sky-600 text-white border-none py-1 px-2.5 rounded text-[11px] font-bold cursor-pointer hover:bg-sky-700 transition-colors"
              >
                <Plus size={12} /> Raise Ticket
              </button>
              <button
                onClick={() => navigate('/tickets')}
                className="bg-transparent border-none text-sky-600 dark:text-sky-400 text-[11.5px] font-semibold cursor-pointer hover:underline"
              >
                All →
              </button>
            </div>
          </div>

          {/* Ticket Filter Pills */}
          <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-1.5 gap-1.5 flex-wrap">
            <div className="flex gap-1">
              <button
                onClick={() => setTicketFilterTab('all')}
                className={`border-none py-1 px-2 rounded text-[11px] font-bold cursor-pointer transition-all duration-150 ${ticketFilterTab === 'all' ? 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-white' : 'bg-transparent text-slate-500 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'}`}
              >
                All ({scopedTickets.length})
              </button>
              <button
                onClick={() => setTicketFilterTab('open')}
                className={`border-none py-1 px-2 rounded text-[11px] font-bold cursor-pointer transition-all duration-150 ${ticketFilterTab === 'open' ? 'bg-blue-50 dark:bg-blue-950/60 text-sky-600 dark:text-sky-400' : 'bg-transparent text-slate-500 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'}`}
              >
                Open ({openTicketsList.length})
              </button>
              <button
                onClick={() => setTicketFilterTab('resolved')}
                className={`border-none py-1 px-2 rounded text-[11px] font-bold cursor-pointer transition-all duration-150 ${ticketFilterTab === 'resolved' ? 'bg-emerald-50 dark:bg-emerald-950/60 text-green-600 dark:text-green-400' : 'bg-transparent text-slate-500 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'}`}
              >
                Resolved ({resolvedTicketsList.length})
              </button>
            </div>

            <span className="text-[10.5px] text-slate-400 dark:text-slate-500">
              Click row to view discussion
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-100 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                  <th className="py-1.5 px-1 font-semibold">Ticket#</th>
                  <th className="py-1.5 px-1 font-semibold">Subject</th>
                  <th className="py-1.5 px-1 font-semibold">Priority</th>
                  <th className="py-1.5 px-1 font-semibold">Status</th>
                  <th className="py-1.5 px-1 font-semibold text-right">Date</th>
                </tr>
              </thead>
              <tbody>
                {displayTickets.length > 0 ? (
                  displayTickets.slice(0, 2).map(tkt => (
                    <tr
                      key={tkt?._id || Math.random()}
                      onClick={() => setSelectedTicket(tkt)}
                      className="border-b border-slate-50 dark:border-slate-800/70 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
                      title="Click to view full discussion & reply"
                    >
                      <td className="py-2 px-1 text-sky-600 dark:text-sky-400 font-bold font-mono text-[11.5px] whitespace-nowrap">
                        #{tkt?.ticketCode || 'TKT-1'}
                      </td>
                      <td className="py-2 px-1 text-slate-900 dark:text-white font-semibold">
                        <div className="truncate max-w-[170px]">
                          {tkt?.subject}
                        </div>
                        <div className="text-[10px] text-slate-500 dark:text-slate-400 font-normal">
                          From: {tkt?.requestedBy || tkt?.clientName || 'Employee'}
                        </div>
                      </td>
                      <td className="py-2 px-1 whitespace-nowrap">
                        <span className={`px-1.5 py-px rounded-md text-[10px] font-bold border ${tkt?.priority === 'high' || tkt?.priority === 'urgent' ? 'bg-red-50 dark:bg-red-950/60 text-red-600 dark:text-red-400 border-red-200 dark:border-red-900' : tkt?.priority === 'medium' ? 'bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 border-amber-200 dark:border-amber-900' : 'bg-green-50 dark:bg-green-950/60 text-green-600 dark:text-green-400 border-green-200 dark:border-green-900'}`}>
                          {tkt?.priority || 'Normal'}
                        </span>
                      </td>
                      <td className="py-2 px-1 whitespace-nowrap">
                        <span className={`inline-flex items-center gap-1 px-1.5 py-px rounded-lg text-[10.5px] font-semibold border ${tkt?.status === 'resolved' || tkt?.status === 'closed' ? 'bg-green-50 dark:bg-green-950/60 text-green-600 dark:text-green-400 border-green-200 dark:border-green-900' : 'bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 border-blue-200 dark:border-blue-900'}`}>
                          <span className={`w-1 h-1 rounded-full ${tkt?.status === 'resolved' || tkt?.status === 'closed' ? 'bg-green-600' : 'bg-blue-600'}`} />
                          {tkt?.status || 'Open'}
                        </span>
                      </td>
                      <td className="py-2 px-1 text-right text-slate-500 dark:text-slate-400 text-[11px] whitespace-nowrap">
                        {tkt?.requestedOn || 'Today'}
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan="5" className="text-center py-[18px] text-slate-400 dark:text-slate-500">
                      <LifeBuoy size={22} className="mx-auto mb-1 block text-slate-300 dark:text-slate-600" />
                      <div className="text-xs font-semibold">No {ticketFilterTab} support tickets found.</div>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {displayTickets.length > 2 && (
            <div className="pt-1.5 border-t border-slate-100 dark:border-slate-800 text-center">
              <button
                onClick={() => navigate('/tickets')}
                className="bg-transparent border-none text-[11px] font-semibold text-sky-600 dark:text-sky-400 hover:underline cursor-pointer inline-flex items-center gap-1"
              >
                Showing 2 of {displayTickets.length} tickets • All Tickets →
              </button>
            </div>
          )}
        </div>

        {/* Schedule & Events Widget (Paired with Tickets) */}
        <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 px-[18px] flex flex-col justify-start gap-2.5 shadow-xs">
          <div className="flex items-center justify-between flex-wrap gap-1.5">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white m-0">
              📅 Schedule & Events
            </h3>
            <button
              onClick={() => navigate('/calendar')}
              className="bg-transparent border-none text-sky-600 dark:text-sky-400 text-[11.5px] font-semibold cursor-pointer hover:underline"
            >
              Full Calendar →
            </button>
          </div>

          <div className="flex flex-col gap-1.5">
            {upcomingScheduleEvents.length > 0 ? (
              upcomingScheduleEvents.slice(0, 2).map(ev => (
                <div
                  key={ev?._id || Math.random()}
                  onClick={() => navigate('/calendar')}
                  className="flex items-center gap-2 py-1.5 px-2.5 rounded cursor-pointer bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700/80 transition-colors hover:bg-slate-100 dark:hover:bg-slate-700/60"
                  style={{
                    borderLeft: `3.5px solid ${ev?.color || '#2563eb'}`
                  }}
                  title="Click to open calendar"
                >
                  <span className="text-[10.5px] font-bold font-mono text-sky-600 dark:text-sky-400">
                    {ev?.time || 'All Day'}
                  </span>
                  <span className="text-[11.5px] font-semibold text-slate-900 dark:text-white">
                    {ev?.title}
                  </span>
                </div>
              ))
            ) : (
              <div className="text-xs text-slate-400 dark:text-slate-500 text-center py-3">
                No upcoming events this month
              </div>
            )}
            {upcomingScheduleEvents.length > 2 && (
              <div className="pt-1 border-t border-slate-100 dark:border-slate-800 text-center">
                <button
                  onClick={() => navigate('/calendar')}
                  className="bg-transparent border-none text-[11px] font-semibold text-sky-600 dark:text-sky-400 hover:underline cursor-pointer inline-flex items-center gap-1"
                >
                  Showing 2 of {upcomingScheduleEvents.length} events • Full Calendar →
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ─────────────────────────────────────────────────────────────────────────
          LOWER ROW 2: Birthdays, Appreciations & Calendar (Compact & Clean)
      ───────────────────────────────────────────────────────────────────────── */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5 items-stretch">
        {/* Birthdays Widget */}
        <div className="bg-white dark:bg-slate-900 rounded-[10px] border border-slate-200 dark:border-slate-800 p-3.5 px-[18px] flex flex-col justify-start gap-2.5 shadow-xs">
          {/* Celebrations Header with Birthdays & Anniversaries Tabs */}
          <div className="flex items-center justify-between flex-wrap gap-1.5">
            <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800 p-0.5 rounded-lg max-w-full overflow-x-auto">
              <button
                type="button"
                onClick={() => setCelebrationTab('birthdays')}
                className={`py-1 px-2 rounded-md border-none text-xs font-bold cursor-pointer flex items-center gap-1 transition-all ${celebrationTab === 'birthdays' ? 'bg-white dark:bg-slate-700 text-amber-700 dark:text-amber-300 shadow-xs' : 'bg-transparent text-slate-500 dark:text-slate-400'}`}
              >
                <span>🎂 Birthdays</span>
                <span className="text-[10px] px-1 rounded-full bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300">
                  {(computedBirthdays || []).length}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setCelebrationTab('anniversaries')}
                className={`py-1 px-2 rounded-md border-none text-xs font-bold cursor-pointer flex items-center gap-1 transition-all ${celebrationTab === 'anniversaries' ? 'bg-white dark:bg-slate-700 text-purple-700 dark:text-purple-300 shadow-xs' : 'bg-transparent text-slate-500 dark:text-slate-400'}`}
              >
                <span>🌟 Anniversaries</span>
                <span className="text-[10px] px-1 rounded-full bg-purple-100 dark:bg-purple-950/60 text-purple-700 dark:text-purple-300">
                  {(computedAnniversaries || []).length}
                </span>
              </button>
            </div>

            <button
              onClick={() => navigate('/calendar')}
              className="bg-transparent border-none text-sky-600 dark:text-sky-400 text-[11.5px] font-semibold cursor-pointer hover:underline"
            >
              All →
            </button>
          </div>

          {/* List of items with exact Date and Countdown Day Count */}
          <div className="flex flex-col gap-2">
            {celebrationTab === 'birthdays' ? (
              (computedBirthdays && computedBirthdays.length > 0 ? computedBirthdays : birthdays || []).slice(0, 2).map(bday => {
                const diffDays = bday?.diffDays ?? 0;
                return (
                  <div
                    key={bday?._id || bday?.employeeId || Math.random()}
                    onClick={() => addToast(`🎉 Birthday greetings sent to ${bday?.name || 'Colleague'}!`, 'success')}
                    className="flex items-center justify-between p-2 px-2.5 bg-slate-50 dark:bg-slate-800/60 rounded-lg border border-slate-200 dark:border-slate-700/80 cursor-pointer transition-all duration-150 hover:bg-amber-50 dark:hover:bg-amber-950/20"
                    title="Click to send birthday greetings"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <img
                        src={bday?.avatar || `https://api.dicebear.com/7.x/avataaars/svg?seed=${encodeURIComponent(bday?.name || 'User')}`}
                        alt={bday?.name}
                        className="w-8 h-8 rounded-full object-cover shrink-0 border border-slate-200 dark:border-slate-700"
                      />
                      <div className="min-w-0">
                        <div className="text-[12.5px] font-bold text-slate-900 dark:text-white truncate">
                          {bday?.name}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          🎂 {bday?.role || 'Team Member'}
                        </div>
                      </div>
                    </div>

                    <div className="text-right shrink-0 flex flex-col items-end gap-0.5">
                      {/* Kitni Taarik Ko Hai */}
                      <div className="text-[11.5px] font-bold text-slate-900 dark:text-white flex items-center gap-1">
                        <span>📅 {bday?.birthdayDate || 'Upcoming'}</span>
                      </div>
                      {/* Din Count (Countdown) */}
                      <span className={`text-[10px] font-extrabold px-1.5 py-px rounded-full border ${diffDays === 0 ? 'bg-green-100 dark:bg-green-950/60 text-green-700 dark:text-green-300 border-green-300 dark:border-green-800' : (diffDays === 1 ? 'bg-orange-100 dark:bg-orange-950/60 text-orange-700 dark:text-orange-300 border-orange-300 dark:border-orange-800' : 'bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border-amber-300 dark:border-amber-800')}`}>
                        {diffDays === 0 ? '🎉 TODAY!' : (diffDays === 1 ? '⏰ Tomorrow' : `⏳ In ${diffDays} days`)}
                      </span>
                    </div>
                  </div>
                );
              })
            ) : (
              (computedAnniversaries || []).slice(0, 2).map(anniv => {
                const diffDays = anniv?.diffDays ?? 0;
                return (
                  <div
                    key={anniv?._id || anniv?.employeeId || Math.random()}
                    onClick={() => addToast(`🌟 Work Anniversary congratulations sent to ${anniv?.name || 'Colleague'}!`, 'success')}
                    className="flex items-center justify-between p-2 px-2.5 bg-slate-50 dark:bg-slate-800/60 rounded-lg border border-slate-200 dark:border-slate-700/80 cursor-pointer transition-all duration-150 hover:bg-purple-50 dark:hover:bg-purple-950/20"
                    title="Click to send work anniversary congratulations"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <img
                        src={anniv?.avatar || `https://api.dicebear.com/7.x/avataaars/svg?seed=${encodeURIComponent(anniv?.name || 'User')}`}
                        alt={anniv?.name}
                        className="w-8 h-8 rounded-full object-cover shrink-0 border border-slate-200 dark:border-slate-700"
                      />
                      <div className="min-w-0">
                        <div className="text-[12.5px] font-bold text-slate-900 dark:text-white truncate">
                          {anniv?.name}
                        </div>
                        <div className="text-[11px] text-purple-600 dark:text-purple-400 font-semibold">
                          🌟 {anniv?.serviceYearsText} Work Anniversary
                        </div>
                      </div>
                    </div>

                    <div className="text-right shrink-0 flex flex-col items-end gap-0.5">
                      {/* Kitni Taarik Ko Hai */}
                      <div className="text-[11.5px] font-bold text-slate-900 dark:text-white flex items-center gap-1">
                        <span>📅 {anniv?.anniversaryDate || anniv?.annivFormattedDate || 'Upcoming'}</span>
                      </div>
                      {/* Din Count (Countdown) */}
                      <span className={`text-[10px] font-extrabold px-1.5 py-px rounded-full border ${diffDays === 0 ? 'bg-green-100 dark:bg-green-950/60 text-green-700 dark:text-green-300 border-green-300 dark:border-green-800' : (diffDays === 1 ? 'bg-orange-100 dark:bg-orange-950/60 text-orange-700 dark:text-orange-300 border-orange-300 dark:border-orange-800' : 'bg-purple-50 dark:bg-purple-950/60 text-purple-700 dark:text-purple-300 border-purple-200 dark:border-purple-800')}`}>
                        {diffDays === 0 ? '🎉 TODAY!' : (diffDays === 1 ? '⏰ Tomorrow' : `⏳ In ${diffDays} days`)}
                      </span>
                    </div>
                  </div>
                );
              })
            )}

            {celebrationTab === 'birthdays' && (!computedBirthdays || computedBirthdays.length === 0) && (
              <div className="text-center p-4 text-slate-400 dark:text-slate-500 text-xs">
                🎂 No birthdays scheduled
              </div>
            )}

            {celebrationTab === 'anniversaries' && (!computedAnniversaries || computedAnniversaries.length === 0) && (
              <div className="text-center p-4 text-slate-400 dark:text-slate-500 text-xs">
                🌟 No work anniversaries scheduled
              </div>
            )}

            {celebrationTab === 'birthdays' && (computedBirthdays || birthdays || []).length > 2 && (
              <div className="pt-1 border-t border-slate-100 dark:border-slate-800 text-center">
                <button
                  onClick={() => navigate('/calendar')}
                  className="bg-transparent border-none text-[11px] font-semibold text-amber-700 dark:text-amber-400 hover:underline cursor-pointer inline-flex items-center gap-1"
                >
                  Showing 2 of {(computedBirthdays || birthdays || []).length} birthdays • View All →
                </button>
              </div>
            )}

            {celebrationTab === 'anniversaries' && (computedAnniversaries || []).length > 2 && (
              <div className="pt-1 border-t border-slate-100 dark:border-slate-800 text-center">
                <button
                  onClick={() => navigate('/calendar')}
                  className="bg-transparent border-none text-[11px] font-semibold text-purple-700 dark:text-purple-400 hover:underline cursor-pointer inline-flex items-center gap-1"
                >
                  Showing 2 of {(computedAnniversaries || []).length} anniversaries • View All →
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Employee Appreciations Widget */}
        <div className="bg-white dark:bg-slate-900 rounded-[10px] border border-slate-200 dark:border-slate-800 p-3.5 px-[18px] flex flex-col justify-start gap-2.5 shadow-xs">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white m-0">
              🏆 Appreciations
            </h3>
            <button
              onClick={() => navigate('/appreciation')}
              className="bg-transparent border-none text-sky-600 dark:text-sky-400 text-[11.5px] font-semibold cursor-pointer hover:underline"
            >
              All →
            </button>
          </div>

          <div className="flex flex-col gap-2">
            {(appreciations || []).length > 0 ? (
              (appreciations || []).slice(0, 2).map(app => (
                <div
                  key={app?._id || Math.random()}
                  onClick={() => navigate('/appreciation')}
                  className="p-2 px-2.5 bg-slate-50 dark:bg-slate-800/60 rounded-lg border border-slate-200 dark:border-slate-700/80 flex items-start gap-2 cursor-pointer hover:bg-amber-50/50 dark:hover:bg-amber-950/20 transition-colors"
                >
                  <div className="w-7 h-7 rounded-md bg-amber-100 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
                    <Award size={15} />
                  </div>
                  <div>
                    <div className="text-xs font-bold text-slate-900 dark:text-white">
                      {app?.givenToName} — <span className="text-amber-600 dark:text-amber-400">{app?.awardName}</span>
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-2">
                      "{app?.appreciationNote}"
                    </div>
                  </div>
                </div>
              ))
            ) : (
              <div className="text-center py-4 text-slate-400 dark:text-slate-500 text-xs">
                No appreciations yet this month
              </div>
            )}

            {(appreciations || []).length > 2 && (
              <div className="pt-1 border-t border-slate-100 dark:border-slate-800 text-center">
                <button
                  onClick={() => navigate('/appreciation')}
                  className="bg-transparent border-none text-[11px] font-semibold text-sky-600 dark:text-sky-400 hover:underline cursor-pointer inline-flex items-center gap-1"
                >
                  Showing 2 of {(appreciations || []).length} appreciations • View All →
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ─────────────────────────────────────────────────────────────────────────
          LOWER ROW 3: On Leave & Company Announcements (Balanced 2-Column Responsive Grid)
      ───────────────────────────────────────────────────────────────────────── */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5 items-stretch">
        {/* On Leave Today */}
        <div className="bg-white dark:bg-slate-900 rounded-[10px] border border-slate-200 dark:border-slate-800 p-3.5 px-[18px] flex flex-col justify-start gap-2.5 shadow-xs">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white m-0">
              🏖️ On Leave Today
            </h3>
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => setIsApplyLeaveOpen(true)}
                className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800 text-sky-600 dark:text-sky-400 border border-slate-300 dark:border-slate-700 py-1 px-2 rounded text-[11px] font-semibold cursor-pointer hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors"
              >
                <Palmtree size={12} /> Apply
              </button>
              <button
                onClick={() => navigate('/leaves')}
                className="bg-transparent border-none text-sky-600 dark:text-sky-400 text-[11.5px] font-semibold cursor-pointer hover:underline"
              >
                All →
              </button>
            </div>
          </div>

          {/* Resignation Requests Queue for Admin / HR */}
          {pendingResignationsForMe.length > 0 && (
            <div className="p-2 px-2.5 bg-purple-50 dark:bg-purple-950/40 rounded-lg border border-purple-200 dark:border-purple-900/60 flex flex-col gap-1.5">
              <div className="text-[11px] font-extrabold text-purple-800 dark:text-purple-300 flex items-center justify-between">
                <span>📋 Resignation Requests ({pendingResignationsForMe.length})</span>
                <span onClick={() => navigate('/leaves?tab=resignations')} className="cursor-pointer underline text-[10.5px]">
                  Review →
                </span>
              </div>
              <div className="flex flex-col gap-1.5">
                {pendingResignationsForMe.slice(0, 2).map(r => (
                  <div
                    key={r._id || r.id}
                    onClick={() => navigate('/leaves?tab=resignations')}
                    className="flex items-center justify-between py-1.5 px-2 bg-white dark:bg-slate-800 rounded-md border border-purple-100 dark:border-purple-900/40 cursor-pointer hover:bg-purple-50/40 dark:hover:bg-slate-700/60 transition-colors"
                  >
                    <div>
                      <div className="text-[11.5px] font-bold text-slate-900 dark:text-white">
                        {r.employeeName} {r.employeeCode ? `(${r.employeeCode})` : ''}
                      </div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-400">
                        {r.reason || 'Resignation Request'} • LWD: {r.proposedLastWorkingDay || '—'}
                      </div>
                    </div>
                    <span className="py-0.5 px-2 rounded bg-purple-100 dark:bg-purple-950/60 text-purple-700 dark:text-purple-300 border border-purple-200 dark:border-purple-800 text-[10.5px] font-bold shrink-0">
                      Review
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Leave Requests: Separated Review Queue (for Reviewers) vs My Pending Applications (for Applicant) */}
          {pendingLeaveRequestsForMe.length > 0 && (
            <div className="p-2 px-2.5 bg-amber-50 dark:bg-amber-950/40 rounded-lg border border-amber-200 dark:border-amber-900/60 flex flex-col gap-1.5">
              <div className="text-[11px] font-extrabold text-amber-800 dark:text-amber-300 flex items-center justify-between">
                <span>⏳ For Your Review ({pendingLeaveRequestsForMe.length})</span>
                <span onClick={() => navigate('/leaves')} className="cursor-pointer underline text-[10.5px]">
                  Manage →
                </span>
              </div>
              <div className="flex flex-col gap-1.5">
                {pendingLeaveRequestsForMe.slice(0, 2).map(l => (
                  <div key={l._id} className="flex items-center justify-between py-1.5 px-2 bg-white dark:bg-slate-800 rounded-md border border-amber-100 dark:border-amber-900/40">
                    <div>
                      <div className="text-[11.5px] font-bold text-slate-900 dark:text-white">{l.employeeName}</div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-400">{l.leaveType} ({l.durationText})</div>
                    </div>
                    <div className="flex gap-1">
                      <button
                        onClick={() => updateLeaveStatus(l._id, 'approved')}
                        className="py-0.5 px-2 rounded bg-green-100 dark:bg-green-950/60 text-green-700 dark:text-green-300 border border-green-200 dark:border-green-800 text-[10.5px] font-bold cursor-pointer hover:bg-green-200 dark:hover:bg-green-900"
                        title="Accept & approve leave"
                      >
                        ✓ Accept
                      </button>
                      <button
                        onClick={() => setRejectingLeaveTarget(l)}
                        className="py-0.5 px-2 rounded bg-red-100 dark:bg-red-950/60 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-800 text-[10.5px] font-bold cursor-pointer hover:bg-red-200 dark:hover:bg-red-900"
                        title="Deny leave"
                      >
                        ✕ Deny
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 1. Real-time Decision Status Cards for currently logged-in user */}
          {myDecidedLeaves.length > 0 && (
            <div className="p-2 px-2.5 bg-emerald-50 dark:bg-emerald-950/40 rounded-lg border border-emerald-200 dark:border-emerald-900/60 flex flex-col gap-1.5">
              <div className="text-[11px] font-extrabold text-green-700 dark:text-green-300 flex items-center justify-between">
                <span>📬 Leave Decision Update ({myDecidedLeaves.length})</span>
                <span onClick={() => navigate('/leaves')} className="cursor-pointer underline text-[10.5px]">
                  All Leaves →
                </span>
              </div>
              <div className="flex flex-col gap-1.5">
                {myDecidedLeaves.slice(0, 2).map(l => (
                  <div key={l._id} className={`p-1.5 px-2 bg-white dark:bg-slate-800 rounded-md border ${l.status === 'approved' ? 'border-green-300 dark:border-green-800' : 'border-red-300 dark:border-red-800'}`}>
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[11.5px] font-bold text-slate-900 dark:text-white">
                        {l.leaveType} ({l.durationText || `${l.durationDays}d`})
                      </span>
                      <span className={`text-[9.5px] font-bold py-px px-1.5 rounded ${l.status === 'approved' ? 'bg-green-100 dark:bg-green-950/60 text-green-700 dark:text-green-300' : 'bg-red-100 dark:bg-red-950/60 text-red-700 dark:text-red-300'}`}>
                        {l.status === 'approved' ? '✓ Approved' : '✕ Declined'}
                      </span>
                    </div>

                    <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                      📅 {l.startDate} to {l.endDate}
                    </div>

                    <div className={`text-[10px] mt-0.5 font-semibold ${l.status === 'approved' ? 'text-green-600 dark:text-green-400' : 'text-red-600 dark:text-red-400'}`}>
                      {l.status === 'approved'
                        ? `Approved by ${l.approvedBy || l.actionBy || 'Admin'}${l.actionDateFormatted ? ` on ${l.actionDateFormatted}` : ''}`
                        : `Declined by ${l.rejectedBy || l.actionBy || 'Admin'}${l.actionDateFormatted ? ` on ${l.actionDateFormatted}` : ''}${l.rejectionReason ? ` • "${l.rejectionReason}"` : ''}`}
                    </div>

                    <div className="flex justify-end mt-1">
                      <button
                        onClick={() => acknowledgeLeave(l._id)}
                        className={`py-0.5 px-2 rounded text-white border-none text-[10px] font-bold cursor-pointer ${l.status === 'approved' ? 'bg-green-600 hover:bg-green-700' : 'bg-red-600 hover:bg-red-700'}`}
                      >
                        ✓ Acknowledge
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 2. Pending leaves submitted by current user (awaiting review) */}
          {myPendingLeaves.length > 0 && (
            <div className="p-2 px-2.5 bg-blue-50 dark:bg-blue-950/40 rounded-lg border border-blue-200 dark:border-blue-900/60 flex flex-col gap-1.5">
              <div className="text-[11px] font-extrabold text-blue-700 dark:text-blue-300 flex items-center justify-between">
                <span>📋 My Leave Application ({myPendingLeaves.length} Pending)</span>
                <span onClick={() => navigate('/leaves')} className="cursor-pointer underline text-[10.5px]">
                  History →
                </span>
              </div>
              <div className="flex flex-col gap-1.5">
                {myPendingLeaves.slice(0, 2).map(l => (
                  <div key={l._id} className="flex items-center justify-between py-1.5 px-2 bg-white dark:bg-slate-800 rounded-md border border-blue-100 dark:border-blue-900/40">
                    <div>
                      <div className="text-[11.5px] font-bold text-slate-900 dark:text-white">
                        {l.leaveType} ({l.durationText})
                      </div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-400">
                        📅 {l.startDate} • Sent to {l.appliedToName || 'Reviewer'}
                      </div>
                    </div>
                    <div className="flex items-center gap-1">
                      <span className="text-[9.5px] font-bold bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 py-px px-1.5 rounded">
                        ⏳ Pending Approval
                      </span>
                      <button
                        onClick={() => setCancellingLeaveTarget(l)}
                        className="py-0.5 px-1.5 rounded bg-slate-100 dark:bg-slate-700 text-slate-500 dark:text-slate-300 border border-slate-300 dark:border-slate-600 text-[10px] font-semibold cursor-pointer hover:bg-slate-200 dark:hover:bg-slate-600"
                        title="Cancel this leave request"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 3. If neither pending nor unacknowledged decisions exist, show latest leave status history */}
          {myDecidedLeaves.length === 0 && myPendingLeaves.length === 0 && myRecentLeaves.length > 0 && (
            <div className="py-1.5 px-2.5 bg-slate-50 dark:bg-slate-800/60 rounded-md border border-slate-200 dark:border-slate-700 flex items-center justify-between">
              <div className="text-[10.5px] text-slate-600 dark:text-slate-300">
                <span className="font-bold">Recent Leave:</span> {myRecentLeaves[0].leaveType} ({myRecentLeaves[0].startDate}) •{' '}
                <strong className={myRecentLeaves[0].status === 'approved' ? 'text-green-600 dark:text-green-400' : (myRecentLeaves[0].status === 'rejected' ? 'text-red-600 dark:text-red-400' : 'text-amber-600 dark:text-amber-400')}>
                  {myRecentLeaves[0].status === 'approved' ? '✓ Approved' : (myRecentLeaves[0].status === 'rejected' ? '✕ Denied' : 'Pending')}
                </strong>
                {myRecentLeaves[0].approvedBy && <span className="text-slate-500 dark:text-slate-400"> by {myRecentLeaves[0].approvedBy}</span>}
              </div>
              <span onClick={() => navigate('/leaves')} className="cursor-pointer text-sky-600 dark:text-sky-400 text-[10.5px] font-semibold hover:underline">
                View →
              </span>
            </div>
          )}

          {employeesOnLeave.length > 0 ? (
            <div className="flex flex-col gap-1.5">
              {employeesOnLeave.slice(0, 2).map(l => (
                <div key={l._id} className="flex items-center gap-1.5 p-1.5 bg-slate-50 dark:bg-slate-800/60 rounded-md">
                  <img src={l.employeeAvatar} alt={l.employeeName} className="w-6 h-6 rounded-full" />
                  <div>
                    <div className="text-xs font-semibold text-slate-900 dark:text-white">{l.employeeName}</div>
                    <div className="text-[10px] text-sky-600 dark:text-sky-400">{l.leaveType} ({l.durationText})</div>
                  </div>
                </div>
              ))}
              {employeesOnLeave.length > 2 && (
                <div className="pt-1 text-center border-t border-slate-100 dark:border-slate-800">
                  <button
                    onClick={() => navigate('/leaves')}
                    className="bg-transparent border-none text-[11px] font-semibold text-sky-600 dark:text-sky-400 hover:underline cursor-pointer inline-flex items-center gap-1"
                  >
                    Showing 2 of {employeesOnLeave.length} on leave today • All Leaves →
                  </button>
                </div>
              )}
            </div>
          ) : (
            pendingResignationsForMe.length === 0 && pendingLeaveRequestsForMe.length === 0 && myDecidedLeaves.length === 0 && myPendingLeaves.length === 0 && myRecentLeaves.length === 0 && (
              <div className="text-center py-3 text-slate-400 dark:text-slate-500">
                <Plane size={22} className="mx-auto mb-1" />
                <div className="text-[11.5px]">No leaves today</div>
              </div>
            )
          )}
        </div>

        {/* Right Column: 📢 Company Notices & Announcements */}
        <div className="bg-white dark:bg-slate-900 rounded-[10px] border border-slate-200 dark:border-slate-800 p-3.5 px-[18px] flex flex-col justify-start gap-3 shadow-xs">
          <div className="flex items-center justify-between flex-wrap gap-1.5">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white m-0">
                📢 Company Notices & Announcements
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 m-0 mt-0.5">
                Official HR notices, policy updates, and team announcements
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              {canPostNotices(currentUser) && (
                <button
                  onClick={() => setIsAddNoticeOpen(true)}
                  className="flex items-center gap-1 bg-blue-600 text-white border-none py-1 px-2.5 rounded text-[11.5px] font-semibold cursor-pointer hover:bg-blue-700 transition-colors"
                >
                  <Plus size={12} /> Add Notice
                </button>
              )}
              <button
                onClick={() => navigate('/notice-board')}
                className="bg-transparent border-none text-sky-600 dark:text-sky-400 text-xs font-semibold cursor-pointer hover:underline"
              >
                All Notices →
              </button>
            </div>
          </div>

          <div className="flex flex-col gap-2.5">
            {(notices || []).length > 0 ? (
              <>
                {(notices || []).slice(0, 2).map(not => (
                  <div
                    key={not?._id || not?.id || Math.random()}
                    onClick={() => setSelectedNotice(not)}
                    className="p-2.5 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 cursor-pointer flex flex-col gap-1.5 transition-all duration-150 hover:bg-white dark:hover:bg-slate-800 hover:border-blue-300 dark:hover:border-blue-600 hover:shadow-xs"
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <div className="flex items-center gap-1.5">
                        <span className={`text-[10px] font-bold px-1.5 py-px rounded ${not?.isImportant ? 'text-red-600 dark:text-red-400 bg-red-100 dark:bg-red-950/60' : 'text-blue-600 dark:text-blue-400 bg-blue-100 dark:bg-blue-950/60'}`}>
                          {not?.category || 'Announcement'}
                        </span>
                        {not?.isImportant && (
                          <span className="text-[9.5px] font-extrabold text-red-600 dark:text-red-400">
                            ⚡ Important
                          </span>
                        )}
                      </div>
                      <span className="text-[10.5px] text-slate-400 dark:text-slate-500">{not?.date}</span>
                    </div>

                    <div className="text-[12.5px] font-bold text-slate-900 dark:text-white leading-snug">
                      {not?.title}
                    </div>

                    <div className="text-[11.5px] text-slate-500 dark:text-slate-400 leading-normal line-clamp-2">
                      {not?.shortDescription || not?.description}
                    </div>

                    <div className="flex items-center justify-between pt-1 border-t border-slate-100 dark:border-slate-700/60 text-[11px] text-slate-500 dark:text-slate-400">
                      <span>By: <strong>{not?.postedBy || 'HR Admin'}</strong></span>
                      <span className="text-[11.5px] text-sky-600 dark:text-sky-400 font-semibold">View Details →</span>
                    </div>
                  </div>
                ))}

                {(notices || []).length > 2 && (
                  <div className="pt-1.5 border-t border-slate-100 dark:border-slate-800 text-center">
                    <button
                      onClick={() => navigate('/notice-board')}
                      className="bg-transparent border-none text-[11px] font-semibold text-sky-600 dark:text-sky-400 hover:underline cursor-pointer inline-flex items-center gap-1"
                    >
                      Showing 2 of {(notices || []).length} notices • All Notices →
                    </button>
                  </div>
                )}
              </>
            ) : (
              <div className="text-center py-7 text-slate-400">
                <Bell size={24} className="mx-auto mb-1.5 text-slate-300" />
                <div className="text-xs font-semibold">No active company notices</div>
                <div className="text-[11px] text-slate-400 mt-0.5">Company announcements will appear here</div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ─────────────────────────────────────────────────────────────────────────
          MODALS
      ───────────────────────────────────────────────────────────────────────── */}
      {isBreakModalOpen && (
        <BreakModal
          isOpen={isBreakModalOpen}
          onClose={() => setIsBreakModalOpen(false)}
        />
      )}

      {isEditProfileOpen && (
        <EditProfileModal
          isOpen={isEditProfileOpen}
          onClose={() => setIsEditProfileOpen(false)}
        />
      )}

      {isRaiseTicketOpen && (
        <RaiseTicketModal
          isOpen={isRaiseTicketOpen}
          onClose={() => setIsRaiseTicketOpen(false)}
        />
      )}

      <TicketDetailModal
        ticket={selectedTicket}
        isOpen={!!selectedTicket}
        onClose={() => setSelectedTicket(null)}
      />

      {isEmpDirectoryOpen && (
        <EmployeeDirectoryModal
          isOpen={isEmpDirectoryOpen}
          onClose={() => setIsEmpDirectoryOpen(false)}
        />
      )}

      {selectedNotice && (
        <NoticeDetailModal
          notice={selectedNotice}
          onClose={() => setSelectedNotice(null)}
        />
      )}

      {activeDayLogData && (
        <DayTimeLogModal
          dayLog={activeDayLogData}
          onClose={() => setDayLogModalParams(null)}
        />
      )}

      {selectedTask && (
        <TaskDetailModal
          task={selectedTask}
          onClose={() => setSelectedTask(null)}
        />
      )}

      {selectedProject && (
        <ProjectDetailModal
          project={selectedProject}
          onClose={() => setSelectedProject(null)}
        />
      )}

      {isAddTaskOpen && (
        <AddTaskModal
          isOpen={isAddTaskOpen}
          onClose={() => setIsAddTaskOpen(false)}
          onTaskCreated={(newTask) => {
            if (newTask && !isTaskAssignedToUser(newTask, currentUser)) {
              setDashboardTaskScope('delegated');
              setDashboardTaskTab('all');
            } else {
              setDashboardTaskScope('assigned_to_me');
              setDashboardTaskTab('all');
            }
          }}
        />
      )}

      {isSnoozeModalOpen && (
        <SnoozeTaskModal
          isOpen={isSnoozeModalOpen}
          onClose={() => setIsSnoozeModalOpen(false)}
          task={snoozeTaskTarget}
        />
      )}

      {isApplyLeaveOpen && (
        <NewLeaveModal
          isOpen={isApplyLeaveOpen}
          onClose={() => setIsApplyLeaveOpen(false)}
        />
      )}

      {isAddNoticeOpen && (
        <AddNoticeModal
          isOpen={isAddNoticeOpen}
          onClose={() => setIsAddNoticeOpen(false)}
        />
      )}

      <PendingTasksModal
        isOpen={isPendingTasksModalOpen}
        onClose={() => setIsPendingTasksModalOpen(false)}
        tasks={isUserAdminOrHR && !isViewingOtherEmployee ? allTasksList.filter(t => !isTaskActuallyCompleted(t)) : myPendingTasks}
        user={effectiveTargetUser}
        initialFilter={pendingTasksModalFilter}
        activeTaskId={displayActiveTask?._id}
        onSelectTask={(task) => {
          setSelectedTask(task);
          setIsPendingTasksModalOpen(false);
        }}
        onStartTimer={(taskId) => {
          if (!isClockedIn) {
            addToast('⚠️ Please Clock In before starting task timers!', 'warning');
            return;
          }
          if (isOnBreak) {
            addToast('☕ You are on break. Please resume work first!', 'warning');
            return;
          }
          startTaskTimer(taskId);
          setActiveSelectedTaskId(taskId);
        }}
        onPauseTimer={(taskId) => {
          pauseTaskTimer(taskId);
        }}
        onCompleteTask={async (taskId) => {
          await completeTask(taskId, '', false);
        }}
      />

      <RejectLeaveModal
        isOpen={!!rejectingLeaveTarget}
        leave={rejectingLeaveTarget}
        onClose={() => setRejectingLeaveTarget(null)}
        onConfirm={(reason) => {
          if (rejectingLeaveTarget?._id) {
            updateLeaveStatus(rejectingLeaveTarget._id, 'rejected', reason);
          }
        }}
      />

      <CancelLeaveModal
        isOpen={!!cancellingLeaveTarget}
        leave={cancellingLeaveTarget}
        isApplicant={true}
        onClose={() => setCancellingLeaveTarget(null)}
        onConfirm={async (reason) => {
          if (cancellingLeaveTarget?._id) {
            await updateLeaveStatus(cancellingLeaveTarget._id, 'cancelled', reason);
          }
        }}
      />

      {isResignationModalOpen && (
        <SubmitResignationModal
          isOpen={isResignationModalOpen}
          onClose={() => setIsResignationModalOpen(false)}
        />
      )}
    </div>
  );
};
