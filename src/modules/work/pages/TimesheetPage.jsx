/**
 * @file TimesheetPage.jsx
 * @description Main Timesheet and Time Tracking page with active timers, logs, filters, and manual logging modal.
 */

import React, { useState } from 'react';
import {
  Plus,
  Search,
  Filter,
  Clock,
  Zap,
  Calendar,
  Layers,
  User,
  CheckCircle2,
  TrendingUp,
  Download
} from 'lucide-react';
import { useWork } from '../context/WorkContext';
import { useAuth } from '../../../shared/context/AuthContext';
import { isHRorAdmin, isTeamLeader, isEmployeeInLeaderTeam, canExportData, canViewAllTimesheets } from '../../../shared/utils/permissionUtils';
import { matchesFilter, matchesProject, matchesDateRange, matchesSearch } from '../../../shared/utils/filterUtils';
import { TimesheetTable } from '../components/timesheet/TimesheetTable';
import { LogTimeModal } from '../components/timesheet/LogTimeModal';
import { TaskDetailModal } from '../components/tasks/TaskDetailModal';
import { getLocalDateString, formatSecondsToDigital } from '../../../shared/utils/timerUtils';
import { exportToCSV } from '../../../shared/utils/exportUtils';

export const TimesheetPage = () => {
  const {
    timesheets,
    timesheetFilter,
    setTimesheetFilter,
    projects,
    tasks,
    employees,
    activeRunningTask,
    pauseTaskTimer
  } = useWork();
  const { currentUser } = useAuth();
  const isPrivileged = React.useMemo(() => isHRorAdmin(currentUser) || canViewAllTimesheets(currentUser), [currentUser]);
  const isTLScoped = React.useMemo(() => !isPrivileged && isTeamLeader(currentUser), [isPrivileged, currentUser]);
  const canExport = React.useMemo(() => canExportData(currentUser, 'tasks') || isPrivileged || isTLScoped, [currentUser, isPrivileged, isTLScoped]);

  const [isLogModalOpen, setIsLogModalOpen] = useState(false);
  const [selectedTask, setSelectedTask] = useState(null);
  const [liveTick, setLiveTick] = useState(0);

  const hasAnyActiveTask = React.useMemo(() => {
    const todayStr = getLocalDateString();
    const mid = new Date();
    mid.setHours(0, 0, 0, 0);
    const midMs = mid.getTime();
    return (tasks || []).some(t => {
      if (!t || t.status === 'completed' || t.completedAt) return false;
      if (t.assigneeTimers && typeof t.assigneeTimers === 'object') {
        const anyWorkerRun = Object.values(t.assigneeTimers).some(wt =>
          wt?.timerRunning && (!wt.sessionDate || wt.sessionDate === todayStr) && (!wt.startedAt || Number(wt.startedAt) >= midMs)
        );
        if (anyWorkerRun) return true;
      }
      return Boolean(t.timerRunning && (!t.startedAt || Number(t.startedAt) >= midMs));
    });
  }, [tasks]);

  React.useEffect(() => {
    if (!hasAnyActiveTask) return;
    const iv = setInterval(() => setLiveTick(t => t + 1), 1000);
    return () => clearInterval(iv);
  }, [hasAnyActiveTask]);

  // Strictly scoped timesheets for privacy (regular employees only see own; TL sees own team; Admin/HR see all)
  // Also merges per-worker task sessions (assigneeSessions / assigneeTimers) so shared/live task work ALWAYS appears in Timesheets!
  const displayTimesheets = React.useMemo(() => {
    const resolveCanonicalEmp = (rawId, rawCode, rawName) => {
      const idStr = rawId ? String(rawId).trim() : '';
      const codeStr = rawCode ? String(rawCode).trim() : '';
      const nameStr = rawName ? String(rawName).trim() : '';
      const matched = (employees || []).find(e =>
        (idStr && (String(e._id) === idStr || String(e.id) === idStr || String(e.employeeCode).toUpperCase() === idStr.toUpperCase())) ||
        (codeStr && (String(e.employeeCode).toUpperCase() === codeStr.toUpperCase() || String(e._id) === codeStr)) ||
        (nameStr && e.name && e.name.trim().toLowerCase() === nameStr.toLowerCase())
      );
      if (matched) {
        return {
          canonicalKey: String(matched._id || matched.employeeCode).toLowerCase(),
          employeeId: String(matched._id || matched.employeeCode),
          employeeCode: matched.employeeCode || '',
          employeeName: matched.name || nameStr || 'Employee',
          department: matched.department || ''
        };
      }
      const fallbackKey = String(idStr || codeStr || nameStr || 'unknown').toLowerCase();
      return {
        canonicalKey: fallbackKey,
        employeeId: idStr || codeStr || '',
        employeeCode: codeStr || '',
        employeeName: nameStr || 'Employee',
        department: ''
      };
    };

    const todayStr = getLocalDateString();
    const nowMs = Date.now();
    const todayMidnight = new Date(nowMs);
    todayMidnight.setHours(0, 0, 0, 0);
    const todayMidnightMs = todayMidnight.getTime();

    const syntheticEntries = [];
    (tasks || []).forEach(t => {
      if (!t) return;
      const tId = String(t._id || t.id || '');
      if (!tId) return;
      const isDone = t.status === 'completed' || Boolean(t.completedAt);
      const isMulti = (Array.isArray(t.assignedToIds) && t.assignedToIds.length > 1) ||
        (Array.isArray(t.assignees) && t.assignees.length > 1);

      const perWorkerDates = new Map(); // canonicalKey -> Map<dateStr, { secs, isRunning, timerTs, hasTimerState, empMeta }>
      const addWorkerDay = (rawKey, dateStr, secs, isRunning = false, timerTs = 0, fromTimer = false) => {
        if (!dateStr || (secs <= 0 && !isRunning)) return;
        const empMeta = resolveCanonicalEmp(rawKey, rawKey, '');
        if (!perWorkerDates.has(empMeta.canonicalKey)) {
          perWorkerDates.set(empMeta.canonicalKey, new Map());
        }
        const dMap = perWorkerDates.get(empMeta.canonicalKey);
        const prev = dMap.get(dateStr);
        let nextRunning = prev?.isRunning || false;
        let nextTimerTs = prev?.timerTs || 0;
        let nextHasTimer = prev?.hasTimerState || false;

        if (fromTimer) {
          if (!prev?.hasTimerState || timerTs >= (prev?.timerTs || 0)) {
            nextRunning = isRunning;
            nextTimerTs = timerTs;
            nextHasTimer = true;
          }
        } else if (!prev?.hasTimerState) {
          nextRunning = isRunning;
        }

        dMap.set(dateStr, {
          secs: Math.max(prev?.secs || 0, Math.round(secs)),
          isRunning: nextRunning,
          timerTs: nextTimerTs,
          hasTimerState: nextHasTimer,
          empMeta
        });
      };

      if (t.assigneeSessions && typeof t.assigneeSessions === 'object') {
        Object.entries(t.assigneeSessions).forEach(([wKey, dateObj]) => {
          if (!dateObj || typeof dateObj !== 'object') return;
          Object.entries(dateObj).forEach(([dStr, val]) => {
            addWorkerDay(wKey, dStr, Number(val) || 0, false, 0, false);
          });
        });
      }

      if (t.assigneeTimers && typeof t.assigneeTimers === 'object') {
        Object.entries(t.assigneeTimers).forEach(([wKey, wt]) => {
          if (!wt || typeof wt !== 'object') return;
          const wtDate = wt.sessionDate || todayStr;
          const startTs = Number(wt.startedAt || 0);
          const wtUpdatedTs = Number(wt.updatedAt || wt.pausedAt || wt.startedAt || 0);
          const isWTActiveToday = Boolean(!isDone && wt.timerRunning && wtDate === todayStr && startTs >= todayMidnightMs && startTs <= nowMs);
          const liveElapsed = isWTActiveToday ? Math.max(0, Math.floor((nowMs - startTs) / 1000)) : 0;
          const baseToday = wtDate === todayStr ? (Number(wt.todayWorkSeconds) || 0) : (Number(wt.todayWorkSeconds) || 0);
          addWorkerDay(wt.workerId || wKey, wtDate, baseToday + liveElapsed, isWTActiveToday, wtUpdatedTs, true);
        });
      }

      // Single-assignee fallback via dailySessions when no assigneeSessions/assigneeTimers exist
      if (!isMulti && perWorkerDates.size === 0 && t.dailySessions && typeof t.dailySessions === 'object') {
        const ownerKey = t.assignedToId || (typeof t.assignedTo === 'object' ? (t.assignedTo?._id || t.assignedTo?.employeeCode) : t.assignedTo) || t.assignedToCode || t.assignedToName;
        if (ownerKey) {
          Object.entries(t.dailySessions).forEach(([dStr, val]) => {
            const isActiveDay = Boolean(!isDone && t.timerRunning && dStr === todayStr && Number(t.startedAt || 0) >= todayMidnightMs);
            const liveExtra = isActiveDay ? Math.max(0, Math.floor((nowMs - Number(t.startedAt)) / 1000)) : 0;
            addWorkerDay(ownerKey, dStr, (Number(val) || 0) + liveExtra, isActiveDay);
          });
        }
      }

      perWorkerDates.forEach((dMap) => {
        dMap.forEach((info, dStr) => {
          syntheticEntries.push({
            _id: `synth_${dStr}_${tId}_${info.empMeta.canonicalKey}`,
            isSynthesizedFromTask: true,
            taskId: tId,
            taskCode: t.taskCode || 'TSK',
            taskTitle: t.title || 'Assigned Work',
            projectId: t.projectId || t.project?._id || '',
            projectName: t.projectName || 'General Work',
            employeeId: info.empMeta.employeeId,
            employeeCode: info.empMeta.employeeCode,
            employeeName: info.empMeta.employeeName,
            department: info.empMeta.department,
            date: dStr,
            totalDurationSeconds: info.secs,
            totalDurationText: formatSecondsToDigital(info.secs),
            status: info.isRunning ? 'active' : 'stopped',
            memo: info.isRunning ? 'Active Timer Running' : 'Tracked task session'
          });
        });
      });
    });

    let list = [...(timesheets || []), ...syntheticEntries];

    // 1. Role-based privacy scoping
    if (isTLScoped && currentUser) {
      list = list.filter(ts => {
        const matchedEmp = (employees || []).find(emp =>
          (ts.employeeId && emp._id && String(ts.employeeId) === String(emp._id)) ||
          (ts.employee && emp._id && String(ts.employee) === String(emp._id)) ||
          (ts.employeeCode && emp.employeeCode && String(ts.employeeCode).toUpperCase() === String(emp.employeeCode).toUpperCase()) ||
          (ts.employeeName && emp.name && ts.employeeName.trim().toLowerCase() === emp.name.trim().toLowerCase())
        ) || {
          _id: ts.employeeId || ts.employee,
          employeeCode: ts.employeeCode,
          name: ts.employeeName,
          department: ts.department
        };
        return isEmployeeInLeaderTeam(currentUser, matchedEmp);
      });
      if (timesheetFilter.employeeId && timesheetFilter.employeeId !== 'all') {
        list = list.filter(ts =>
          matchesFilter(ts.employeeId, timesheetFilter.employeeId) ||
          matchesFilter(ts.employee, timesheetFilter.employeeId) ||
          matchesFilter(ts.employeeCode, timesheetFilter.employeeId) ||
          matchesFilter(ts.employeeName, timesheetFilter.employeeId)
        );
      }
    } else if (!isPrivileged && currentUser) {
      list = list.filter(ts =>
        ts.employeeId === currentUser._id ||
        ts.employee === currentUser._id ||
        ts.employeeId === currentUser.employeeCode ||
        ts.employee === currentUser.employeeCode ||
        (ts.employeeName && currentUser.name && ts.employeeName.toLowerCase() === currentUser.name.toLowerCase())
      );
    } else if (timesheetFilter.employeeId && timesheetFilter.employeeId !== 'all') {
      // Admin/HR employee filter
      list = list.filter(ts =>
        matchesFilter(ts.employeeId, timesheetFilter.employeeId) ||
        matchesFilter(ts.employee, timesheetFilter.employeeId) ||
        matchesFilter(ts.employeeCode, timesheetFilter.employeeId) ||
        matchesFilter(ts.employeeName, timesheetFilter.employeeId)
      );
    }

    // 2. Project Filter
    if (timesheetFilter.projectId && timesheetFilter.projectId !== 'all') {
      list = list.filter(ts => matchesProject(ts, timesheetFilter.projectId));
    }

    // 3. Status Filter (active vs stopped/logged)
    if (timesheetFilter.status && timesheetFilter.status !== 'all') {
      list = list.filter(ts => matchesFilter(ts.status, timesheetFilter.status));
    }

    // 4. Date Filter
    if (timesheetFilter.date) {
      list = list.filter(ts => matchesDateRange(ts.date, timesheetFilter.date, timesheetFilter.date));
    }

    // 5. Search Filter
    if (timesheetFilter.search && timesheetFilter.search.trim()) {
      list = list.filter(ts => matchesSearch(ts, timesheetFilter.search, [
        'taskCode', 'taskTitle', 'projectName', 'employeeName', 'memo', 'projectCode'
      ]));
    }

    // Deduplicate timesheets by date + task + canonical employee
    const dedupeMap = new Map();
    list.forEach(ts => {
      const dateStr = ts.date || (ts.createdAt ? ts.createdAt.split('T')[0] : '');
      let taskKey = null;
      if (ts.taskCode && String(ts.taskCode).trim()) {
        taskKey = `code_${String(ts.taskCode).trim().toLowerCase()}`;
      } else if (ts.taskId && String(ts.taskId).trim()) {
        taskKey = `id_${String(ts.taskId).trim().toLowerCase()}`;
      } else if (ts.taskTitle && String(ts.taskTitle).trim()) {
        taskKey = `title_${String(ts.taskTitle).trim().toLowerCase()}`;
      } else {
        taskKey = `raw_${ts._id || Math.random()}`;
      }
      const empMeta = resolveCanonicalEmp(ts.employeeId || ts.employee, ts.employeeCode, ts.employeeName);
      const key = `${dateStr}_${taskKey}_${empMeta.canonicalKey}`;
      const dur = Number(ts.totalDurationSeconds) || 0;
      const existing = dedupeMap.get(key);
      if (!existing) {
        dedupeMap.set(key, ts);
      } else {
        const exDur = Number(existing.totalDurationSeconds) || 0;
        // Prefer formal DB timesheet record metadata, while keeping the highest duration & live active status
        const bestMeta = existing.isSynthesizedFromTask && !ts.isSynthesizedFromTask ? ts : existing;
        const maxDur = Math.max(exDur, dur);
        dedupeMap.set(key, {
          ...bestMeta,
          totalDurationSeconds: maxDur,
          totalDurationText: formatSecondsToDigital(maxDur),
          status: (existing.status === 'active' || ts.status === 'active') ? 'active' : bestMeta.status
        });
      }
    });

    const rawDeduped = Array.from(dedupeMap.values());
    // Industry-standard 1-worker = max 1 active task rule: if any employee has >1 active row (stale ghost), keep ONLY the newest started/updated active row
    const latestActiveByEmp = new Map();
    rawDeduped.forEach(ts => {
      if (ts.status !== 'active') return;
      const empMeta = resolveCanonicalEmp(ts.employeeId || ts.employee, ts.employeeCode, ts.employeeName);
      const tsTime = Number(ts.updatedAt || ts.startedAt || 0);
      const prev = latestActiveByEmp.get(empMeta.canonicalKey);
      if (!prev || tsTime >= prev.tsTime) {
        latestActiveByEmp.set(empMeta.canonicalKey, { id: ts._id, tsTime });
      }
    });

    return rawDeduped
      .map(ts => {
        if (ts.status !== 'active') return ts;
        const empMeta = resolveCanonicalEmp(ts.employeeId || ts.employee, ts.employeeCode, ts.employeeName);
        const winner = latestActiveByEmp.get(empMeta.canonicalKey);
        if (winner && winner.id !== ts._id) {
          return { ...ts, status: 'stopped', memo: ts.memo === 'Active Timer Running' ? 'Paused task session' : ts.memo };
        }
        return ts;
      })
      .sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  }, [timesheets, tasks, employees, isPrivileged, isTLScoped, currentUser, timesheetFilter, liveTick]);

  // Live Active Team Workers: exact real-time view of WHO is working on WHICH task right now
  const liveActiveWorkers = React.useMemo(() => {
    return displayTimesheets.filter(ts => ts.status === 'active');
  }, [displayTimesheets]);

  // Statistics calculation strictly scoped to user view
  const totalSeconds = displayTimesheets.reduce((acc, curr) => acc + (curr.totalDurationSeconds || 0), 0);
  const totalHoursLogged = (totalSeconds / 3600).toFixed(1);
  const activeSessionsCount = React.useMemo(() => {
    if (isPrivileged || isTLScoped) {
      return liveActiveWorkers.length;
    }
    return activeRunningTask ? 1 : 0;
  }, [isPrivileged, isTLScoped, liveActiveWorkers, activeRunningTask]);
  const uniqueEmployees = new Set(displayTimesheets.map(t => t.employeeId || t.employeeName)).size;

  // Export CSV strictly from scoped timesheets
  const handleExportCSV = () => {
    if (!displayTimesheets.length) return;
    const headers = ['Task Code', 'Task Title', 'Project', 'Employee', 'Date', 'Start Time', 'End Time', 'Duration', 'Status', 'Memo'];
    const rows = displayTimesheets.map(ts => [
      ts.taskCode || '',
      ts.taskTitle || '',
      ts.projectName || '',
      ts.employeeName || '',
      ts.date || '',
      ts.startTime || '',
      ts.endTime || '',
      ts.totalDurationText || '',
      ts.status || '',
      ts.memo || ''
    ]);

    exportToCSV(`EMS_Timesheets_${getLocalDateString()}`, headers, rows);
  };

  return (
    <div className="flex flex-col gap-3.5 min-h-full pb-6">
      {/* Header Bar */}
      <div className="flex items-center justify-between flex-wrap gap-2.5 py-1">
        <h1 className="text-[19px] font-extrabold text-slate-900 dark:text-white m-0 tracking-tight">
          Timesheets
        </h1>

        <div className="flex items-center gap-2 flex-wrap">
          {canExport && (
            <button
              onClick={handleExportCSV}
              className="inline-flex items-center justify-center gap-1.5 px-3 h-[32px] rounded-md bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 text-xs font-semibold cursor-pointer transition-colors"
              title="Export timesheets to CSV"
            >
              <Download size={13} />
              <span>Export</span>
            </button>
          )}

          <button
            onClick={() => setIsLogModalOpen(true)}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 h-[32px] rounded-md bg-sky-600 hover:bg-sky-700 text-white border-none text-xs font-bold cursor-pointer transition-colors"
            title="Manually log time"
          >
            <Plus size={13} />
            <span>Log Time</span>
          </button>
        </div>
      </div>

      {/* KPI Stats Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2.5">
        <div className="bg-white dark:bg-slate-900 rounded-xl p-2.5 px-3.5 border border-slate-200 dark:border-slate-800 flex items-center gap-2.5 shadow-xs">
          <div className="w-8 h-8 rounded-lg bg-blue-50 dark:bg-blue-900/40 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
            <Clock size={16} />
          </div>
          <div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 font-medium">Total Hours Logged</div>
            <div className="text-lg font-extrabold text-slate-900 dark:text-white leading-tight">
              {totalHoursLogged} hrs
            </div>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 rounded-xl p-2.5 px-3.5 border border-slate-200 dark:border-slate-800 flex items-center gap-2.5 shadow-xs">
          <div className="w-8 h-8 rounded-lg bg-green-50 dark:bg-green-950/40 text-green-600 dark:text-green-400 flex items-center justify-center shrink-0">
            <Zap size={16} />
          </div>
          <div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 font-medium">Active Live Timers</div>
            <div className="text-lg font-extrabold text-green-600 dark:text-green-400 leading-tight">
              {activeSessionsCount}
            </div>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 rounded-xl p-2.5 px-3.5 border border-slate-200 dark:border-slate-800 flex items-center gap-2.5 shadow-xs">
          <div className="w-8 h-8 rounded-lg bg-slate-50 dark:bg-slate-800 text-slate-500 dark:text-slate-400 flex items-center justify-center shrink-0">
            <Layers size={16} />
          </div>
          <div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 font-medium">Tracked Sessions</div>
            <div className="text-lg font-extrabold text-slate-900 dark:text-white leading-tight">
              {displayTimesheets.length}
            </div>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 rounded-xl p-2.5 px-3.5 border border-slate-200 dark:border-slate-800 flex items-center gap-2.5 shadow-xs">
          <div className="w-8 h-8 rounded-lg bg-purple-50 dark:bg-purple-950/40 text-purple-600 dark:text-purple-400 flex items-center justify-center shrink-0">
            <User size={16} />
          </div>
          <div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 font-medium">Active Team Members</div>
            <div className="text-lg font-extrabold text-purple-600 dark:text-purple-400 leading-tight">
              {uniqueEmployees}
            </div>
          </div>
        </div>
      </div>

      {/* Live Team Activity Strip: Exact 1:1 view of who is working on which task right now */}
      {liveActiveWorkers.length > 0 && (
        <div className="bg-white dark:bg-slate-900 rounded-xl px-4 py-2.5 border border-emerald-200 dark:border-emerald-900/60 flex items-center gap-2.5 flex-wrap shadow-2xs">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400 shrink-0">
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
            Live Now ({liveActiveWorkers.length}):
          </span>
          <div className="flex items-center gap-2 flex-wrap">
            {liveActiveWorkers.map(w => (
              <div
                key={w._id}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11.5px] font-semibold bg-emerald-50 dark:bg-emerald-950/50 text-slate-800 dark:text-slate-100 border border-emerald-200/80 dark:border-emerald-800/70"
              >
                <button
                  type="button"
                  onClick={() => {
                    const matched = (tasks || []).find(t => String(t._id || t.id) === String(w.taskId) || (w.taskCode && t.taskCode === w.taskCode));
                    if (matched) setSelectedTask(matched);
                  }}
                  className="inline-flex items-center gap-1.5 bg-transparent border-none p-0 text-inherit font-inherit cursor-pointer hover:underline"
                >
                  <span className="font-bold text-emerald-700 dark:text-emerald-300">{w.employeeName}</span>
                  <span className="text-slate-400">→</span>
                  <span className="font-mono text-[10.5px] px-1 py-0.2 rounded bg-sky-100 dark:bg-sky-900/50 text-sky-700 dark:text-sky-300 font-bold">
                    {w.taskCode || 'TSK'}
                  </span>
                  <span className="truncate max-w-[140px]">{w.taskTitle}</span>
                  <span className="font-mono font-bold text-sky-600 dark:text-sky-400 tabular-nums">
                    {w.totalDurationText}
                  </span>
                </button>
                {(isPrivileged || isTLScoped) && (
                  <button
                    type="button"
                    onClick={() => {
                      const matchedEmp = (employees || []).find(e =>
                        (w.employeeId && String(e._id) === String(w.employeeId)) ||
                        (w.employeeCode && String(e.employeeCode).toUpperCase() === String(w.employeeCode).toUpperCase())
                      ) || { _id: w.employeeId, employeeCode: w.employeeCode, name: w.employeeName };
                      pauseTaskTimer(w.taskId, { targetEmployee: matchedEmp });
                    }}
                    title={`Pause ${w.taskCode || 'task'} for ${w.employeeName}`}
                    className="ml-0.5 px-1.5 py-0.5 rounded-full bg-amber-100 hover:bg-amber-200 dark:bg-amber-900/60 dark:hover:bg-amber-800/80 text-amber-800 dark:text-amber-200 border border-amber-300/70 dark:border-amber-700 text-[10px] font-bold cursor-pointer"
                  >
                    ⏸
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Filters Bar */}
      <div className="bg-white dark:bg-slate-900 rounded-xl p-3.5 sm:p-4 px-4 sm:px-5 border border-slate-200 dark:border-slate-800 flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
        <div className="flex items-center gap-2 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg py-1.5 px-3 w-full sm:min-w-[200px] flex-1">
          <Search size={15} className="text-slate-400" />
          <input
            type="text"
            placeholder="Search timesheet logs by task, project, employee..."
            value={timesheetFilter.search}
            onChange={e => setTimesheetFilter(prev => ({ ...prev, search: e.target.value }))}
            className="border-none bg-transparent outline-none text-[13px] w-full text-slate-900 dark:text-white"
          />
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          {/* Employee Filter (Admin/HR Only for Privacy) */}
          {isPrivileged && (
            <select
              value={timesheetFilter.employeeId}
              onChange={e => setTimesheetFilter(prev => ({ ...prev, employeeId: e.target.value }))}
              className="py-1.5 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-[13px] text-slate-700 dark:text-slate-300 outline-none bg-white dark:bg-slate-800 cursor-pointer"
            >
              <option value="all">All Employees</option>
              {employees.map(e => (
                <option key={e._id} value={e._id}>{e.name}</option>
              ))}
            </select>
          )}

          {/* Project Filter */}
          <select
            value={timesheetFilter.projectId}
            onChange={e => setTimesheetFilter(prev => ({ ...prev, projectId: e.target.value }))}
            className="py-1.5 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-[13px] text-slate-700 dark:text-slate-300 outline-none bg-white dark:bg-slate-800 cursor-pointer"
          >
            <option value="all">All Projects</option>
            {projects.map(p => (
              <option key={p._id} value={p._id}>[{p.projectCode}] {p.name}</option>
            ))}
          </select>

          {/* Status Filter */}
          <select
            value={timesheetFilter.status}
            onChange={e => setTimesheetFilter(prev => ({ ...prev, status: e.target.value }))}
            className="py-1.5 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-[13px] text-slate-700 dark:text-slate-300 outline-none bg-white dark:bg-slate-800 cursor-pointer"
          >
            <option value="all">All Status</option>
            <option value="active">Active (Running)</option>
            <option value="stopped">Logged</option>
            <option value="approved">Approved</option>
          </select>
        </div>
      </div>

      {/* Timesheet Table */}
      <TimesheetTable timesheets={displayTimesheets} />

      {/* Log Time Modal */}
      <LogTimeModal
        isOpen={isLogModalOpen}
        onClose={() => setIsLogModalOpen(false)}
      />

      {/* Task Detail Modal */}
      {selectedTask && (
        <TaskDetailModal
          task={selectedTask}
          onClose={() => setSelectedTask(null)}
        />
      )}
    </div>
  );
};
