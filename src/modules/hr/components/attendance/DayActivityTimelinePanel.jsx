import React, { useMemo } from 'react';
import {
  Clock,
  Coffee,
  LogIn,
  LogOut,
  CheckCircle2,
  Play,
  ShieldAlert,
  Briefcase,
  History,
  Flame
} from 'lucide-react';
import { getCollection, KEYS } from '../../../../shared/services/storageService';
import { getCompanySettings } from '../../../../shared/services/companySettingsService';
import { getLocalDateString, getUserDailyTaskBreakdown, calculateAutoOvertimeSeconds, readTimerStorage } from '../../../../shared/utils/timerUtils';

const formatDurationHMS = (totalSecs) => {
  const s = Math.max(0, Math.floor(Number(totalSecs) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) return `${h}h ${m}m ${rem}s`;
  if (m > 0) return `${m}m ${rem}s`;
  return `${rem}s`;
};

const parseTimeToMinutes = (str) => {
  if (!str) return null;
  const s = String(str).trim();
  const m = s.match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)?$/i);
  if (!m) return null;
  let h = parseInt(m[1], 10);
  const min = parseInt(m[2], 10);
  const mer = (m[3] || '').toUpperCase();
  if (mer === 'PM' && h < 12) h += 12;
  if (mer === 'AM' && h === 12) h = 0;
  return h * 60 + min;
};

const formatClock12 = (timeStr, fallbackDateObj = null) => {
  if (timeStr && typeof timeStr === 'string') {
    const trimmed = timeStr.trim();
    if (/^\d{1,2}:\d{2}\s*(AM|PM)$/i.test(trimmed)) return trimmed;
    const match24 = trimmed.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
    if (match24) {
      let h = Number(match24[1]);
      const m = match24[2];
      const ampm = h >= 12 ? 'PM' : 'AM';
      h = h % 12 || 12;
      return `${String(h).padStart(2, '0')}:${m} ${ampm}`;
    }
    return trimmed;
  }
  if (fallbackDateObj && !Number.isNaN(fallbackDateObj.getTime())) {
    return fallbackDateObj.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true });
  }
  return '—';
};

export const DayActivityTimelinePanel = ({ employee, date, attendanceRecords = [] }) => {
  const todayStr = getLocalDateString();
  const isToday = date === todayStr;

  const { summary, timeline, tasksList } = useMemo(() => {
    if (!employee || !date) {
      return { summary: {}, timeline: [], tasksList: [] };
    }

    const empId = String(employee._id || employee.id || '');
    const empCode = String(employee.employeeCode || '').toUpperCase();
    const empName = String(employee.name || '').toLowerCase().trim();

    const matchesEmp = (recEmpId, recEmpCode, recEmpName) => {
      if (empId && recEmpId && String(recEmpId) === empId) return true;
      if (empCode && recEmpCode && String(recEmpCode).toUpperCase() === empCode) return true;
      if (empCode && recEmpId && String(recEmpId).toUpperCase() === empCode) return true;
      if (empName && recEmpName && String(recEmpName).toLowerCase().trim() === empName) return true;
      return false;
    };

    const allAtt = attendanceRecords.length > 0 ? attendanceRecords : (getCollection(KEYS.ATTENDANCE) || []);
    const attRecord = allAtt.find(r =>
      r.date === date && matchesEmp(r.employeeId || r.employee, r.employeeCode, r.employeeName)
    );

    const allTasks = getCollection(KEYS.TASKS) || [];
    const allTimesheets = getCollection(KEYS.TIMESHEETS) || [];
    const allAudits = getCollection(KEYS.ATTENDANCE_AUDIT) || [];

    // Canonical task breakdown for this user + date
    const breakdown = getUserDailyTaskBreakdown(employee, date, {
      tasks: allTasks,
      timesheets: allTimesheets
    });

    // Match timesheet rows for exact startTime / endTime windows
    const dayTimesheets = allTimesheets.filter(ts =>
      ts.date === date && matchesEmp(ts.employeeId || ts.employee, ts.employeeCode, ts.employeeName)
    );

    const events = [];

    // 1. Punch sessions (Clock In / Clock Out)
    const punchSessions = Array.isArray(attRecord?.punchSessions) ? attRecord.punchSessions : [];
    if (punchSessions.length > 0) {
      punchSessions.forEach((sess, idx) => {
        if (sess.inTime) {
          events.push({
            id: `in_${idx}`,
            kind: 'clock_in',
            timeLabel: formatClock12(sess.inTime),
            sortMins: parseTimeToMinutes(sess.inTime) ?? (600 + idx),
            title: punchSessions.length > 1 ? `Shift Clock In (Session ${idx + 1})` : 'Shift Clock In',
            subtitle: attRecord?.workingMode ? `Mode: ${attRecord.workingMode}` : 'Shift started'
          });
        }
        if (sess.outTime) {
          events.push({
            id: `out_${idx}`,
            kind: 'clock_out',
            timeLabel: formatClock12(sess.outTime),
            sortMins: parseTimeToMinutes(sess.outTime) ?? (1100 + idx),
            title: punchSessions.length > 1 ? `Shift Clock Out (Session ${idx + 1})` : 'Shift Clock Out',
            subtitle: sess.durationText ? `Session duration: ${sess.durationText}` : 'Shift ended'
          });
        }
      });
    } else {
      const inStr = attRecord?.clockInTime || attRecord?.clockIn;
      const outStr = attRecord?.clockOutTime || attRecord?.clockOut;
      if (inStr) {
        events.push({
          id: 'in_single',
          kind: 'clock_in',
          timeLabel: formatClock12(inStr),
          sortMins: parseTimeToMinutes(inStr) ?? 600,
          title: 'Shift Clock In',
          subtitle: attRecord?.isLate ? 'Marked Late' : 'On-time shift start'
        });
      }
      if (outStr) {
        events.push({
          id: 'out_single',
          kind: 'clock_out',
          timeLabel: formatClock12(outStr),
          sortMins: parseTimeToMinutes(outStr) ?? 1140,
          title: 'Shift Clock Out',
          subtitle: attRecord?.totalWorkingHours ? `Total shift: ${attRecord.totalWorkingHours} hrs` : 'Shift ended'
        });
      }
    }

    // 2. Breaks
    const breaks = Array.isArray(attRecord?.breaks) ? attRecord.breaks : (Array.isArray(attRecord?.breakLogs) ? attRecord.breakLogs : []);
    breaks.forEach((b, idx) => {
      const bStart = b.startTime || b.start;
      const bEnd = b.endTime || b.end;
      const bDur = b.durationSeconds ? formatDurationHMS(b.durationSeconds) : (b.durationText || '');
      events.push({
        id: `brk_${idx}`,
        kind: 'break',
        timeLabel: bStart ? `${formatClock12(bStart)}${bEnd ? ` → ${formatClock12(bEnd)}` : ''}` : 'Break',
        sortMins: parseTimeToMinutes(bStart) ?? 800,
        title: `${b.type || 'Tea/Lunch'} Break`,
        subtitle: bDur ? `Duration: ${bDur}` : 'Break logged'
      });
    });

    // 3. Tasks worked (enrich with startTime & endTime from timesheets or task timestamps)
    const enrichedTasks = (breakdown?.tasksWorked || []).map((t, idx) => {
      const resolvedTitle = t.taskTitle || t.title || 'Task Session';
      const matchedTs = dayTimesheets.find(ts =>
        (t.taskCode && ts.taskCode && String(ts.taskCode).toLowerCase() === String(t.taskCode).toLowerCase()) ||
        (t.taskId && ts.taskId && String(ts.taskId) === String(t.taskId)) ||
        (resolvedTitle && ts.taskTitle && ts.taskTitle.toLowerCase().trim() === resolvedTitle.toLowerCase().trim())
      );

      let startLabel = null;
      let endLabel = null;
      if (matchedTs) {
        const endObj = matchedTs.updatedAt ? new Date(matchedTs.updatedAt) : (matchedTs.createdAt ? new Date(matchedTs.createdAt) : null);
        const validEnd = endObj && !Number.isNaN(endObj.getTime()) ? endObj : null;
        const fallbackStart = validEnd ? new Date(validEnd.getTime() - (Number(matchedTs.totalDurationSeconds || t.durationSeconds) || 0) * 1000) : null;
        startLabel = formatClock12(matchedTs.startTime, fallbackStart);
        endLabel = matchedTs.status === 'active' && !matchedTs.endTime ? 'Running' : formatClock12(matchedTs.endTime, validEnd);
      } else if (t.isRunning && isToday) {
        const taskObj = allTasks.find(x => String(x._id || x.id) === String(t.taskId));
        if (taskObj?.startedAt) {
          startLabel = formatClock12(null, new Date(Number(taskObj.startedAt)));
          endLabel = 'Live Now';
        }
      }

      const sortMins = (startLabel && startLabel !== '—' ? parseTimeToMinutes(startLabel) : null) ?? (615 + idx * 10);
      const timeRange = startLabel && startLabel !== '—'
        ? `${startLabel} → ${endLabel || '—'}`
        : 'Logged on date';

      events.push({
        id: `task_${t.taskId || idx}`,
        kind: 'task',
        timeLabel: timeRange,
        sortMins,
        title: `${t.taskCode ? `#${t.taskCode} • ` : ''}${t.taskTitle || t.title || matchedTs?.taskTitle || 'Task Session'}`,
        subtitle: `${t.projectName || 'General Work'}${matchedTs?.memo ? ` • ${matchedTs.memo}` : ''}`,
        durationText: t.durationText || formatDurationHMS(t.durationSeconds || 0),
        isRunning: Boolean(t.isRunning),
        status: t.status
      });

      return {
        ...t,
        timeRange,
        memo: matchedTs?.memo || ''
      };
    });

    // 4. Audit / Admin Override logs
    const dayAudits = allAudits.filter(a =>
      a.date === date && matchesEmp(a.employeeId, a.employeeCode, a.employeeName)
    );
    dayAudits.forEach((a, idx) => {
      const dt = a.timestamp ? new Date(a.timestamp) : null;
      const tLabel = dt && !Number.isNaN(dt.getTime()) ? formatClock12(null, dt) : 'Audit';
      events.push({
        id: `aud_${idx}`,
        kind: 'audit',
        timeLabel: tLabel,
        sortMins: dt && !Number.isNaN(dt.getTime()) ? (dt.getHours() * 60 + dt.getMinutes()) : 1200,
        title: a.action || 'Attendance / Activity Audit',
        subtitle: a.details || a.reason || `By ${a.actorName || a.actor || 'Admin'}`
      });
    });

    events.sort((a, b) => a.sortMins - b.sortMins);

    const firstIn = attRecord?.clockInTime || attRecord?.clockIn || punchSessions[0]?.inTime || '';
    const lastOut = attRecord?.clockOutTime || attRecord?.clockOut || punchSessions[punchSessions.length - 1]?.outTime || '';
    const shiftHoursText = attRecord?.totalWorkingHours
      ? `${attRecord.totalWorkingHours} hrs`
      : (attRecord?.workSeconds ? formatDurationHMS(attRecord.workSeconds) : '—');

    // Compute Overtime worked (outside company shift window)
    const cfg = getCompanySettings();
    const shiftStart = cfg?.shiftStartTime || '10:00 AM';
    const shiftEnd = cfg?.shiftEndTime || '07:00 PM';
    const empStorageKey = employee.employeeCode || employee._id || employee.id;
    const storedLiveOt = isToday && empStorageKey ? (Number(readTimerStorage(empStorageKey, 'overtime_seconds')) || 0) : 0;
    const isCurrentlyClockedIn = isToday && empStorageKey && readTimerStorage(empStorageKey, 'is_clocked_in') === 'true';
    const autoOt = calculateAutoOvertimeSeconds({
      punchSessions,
      isClockedIn: Boolean(isCurrentlyClockedIn || (isToday && attRecord?.status === 'present' && !lastOut)),
      clockInTime: firstIn || null,
      clockOutTime: lastOut || null,
      clockInTimestamp: Number(attRecord?.clockInTimestamp) || 0,
      clockOutTimestamp: Number(attRecord?.clockOutTimestamp) || 0,
      nowMs: isToday ? Date.now() : (attRecord?.clockOutTimestamp ? Number(attRecord.clockOutTimestamp) : 0),
      shiftStartTime: shiftStart,
      shiftEndTime: shiftEnd,
      minOvertimeMinutes: Number(cfg?.minOvertimeMinutes) || 0
    });
    const recordOtSecs = Number(attRecord?.overtimeSeconds) || (attRecord?.overtimeHours ? Math.round(Number(attRecord.overtimeHours) * 3600) : 0);
    const overtimeSecs = Math.max(recordOtSecs, storedLiveOt, autoOt);

    if (overtimeSecs > 0) {
      events.push({
        id: 'overtime_summary',
        kind: 'overtime',
        timeLabel: `After ${shiftEnd}`,
        sortMins: parseTimeToMinutes(shiftEnd) ?? 1140,
        title: 'Overtime Worked',
        durationText: formatDurationHMS(overtimeSecs),
        subtitle: `Outside standard shift (${shiftStart} – ${shiftEnd})${attRecord?.overtimeStatus ? ` • ${attRecord.overtimeStatus}` : ''}`
      });
      events.sort((a, b) => a.sortMins - b.sortMins);
    }

    return {
      summary: {
        status: attRecord?.status || 'not_marked',
        clockIn: firstIn ? formatClock12(firstIn) : '—',
        clockOut: lastOut ? formatClock12(lastOut) : (attRecord?.status === 'present' && isToday ? '🟢 Active' : '—'),
        shiftDuration: shiftHoursText,
        overtimeDuration: overtimeSecs > 0 ? formatDurationHMS(overtimeSecs) : '0m',
        hasOvertime: overtimeSecs > 0,
        taskDuration: breakdown?.totalTaskDurationText || '0m',
        taskCount: enrichedTasks.length,
        breakCount: breaks.length
      },
      timeline: events,
      tasksList: enrichedTasks
    };
  }, [employee, date, attendanceRecords, isToday]);

  if (!employee) {
    return (
      <div className="p-6 text-center text-xs text-slate-400">
        Select an employee and date to view full day activity.
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3.5">
      {/* Top 5 Summary Pills */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
        <div className="p-2.5 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/80 dark:border-emerald-800/50">
          <div className="text-[10px] font-bold uppercase text-emerald-700 dark:text-emerald-400 flex items-center gap-1">
            <LogIn size={11} /> Clock In
          </div>
          <div className="text-xs font-extrabold text-slate-900 dark:text-slate-100 mt-0.5 font-mono">
            {summary.clockIn}
          </div>
        </div>

        <div className="p-2.5 rounded-xl bg-rose-50/70 dark:bg-rose-950/30 border border-rose-200/80 dark:border-rose-800/50">
          <div className="text-[10px] font-bold uppercase text-rose-700 dark:text-rose-400 flex items-center gap-1">
            <LogOut size={11} /> Clock Out
          </div>
          <div className="text-xs font-extrabold text-slate-900 dark:text-slate-100 mt-0.5 font-mono">
            {summary.clockOut}
          </div>
        </div>

        <div className="p-2.5 rounded-xl bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200/80 dark:border-blue-800/50">
          <div className="text-[10px] font-bold uppercase text-blue-700 dark:text-blue-400 flex items-center gap-1">
            <Clock size={11} /> Shift Hours
          </div>
          <div className="text-xs font-extrabold text-slate-900 dark:text-slate-100 mt-0.5">
            {summary.shiftDuration}
          </div>
        </div>

        <div className="p-2.5 rounded-xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200/80 dark:border-amber-800/50">
          <div className="text-[10px] font-bold uppercase text-amber-700 dark:text-amber-400 flex items-center gap-1">
            <Flame size={11} /> Overtime
          </div>
          <div className={`text-xs font-extrabold mt-0.5 font-mono ${summary.hasOvertime ? 'text-amber-700 dark:text-amber-300' : 'text-slate-500 dark:text-slate-400'}`}>
            {summary.hasOvertime ? `+${summary.overtimeDuration}` : '0m'}
          </div>
        </div>

        <div className="p-2.5 rounded-xl bg-purple-50/70 dark:bg-purple-950/30 border border-purple-200/80 dark:border-purple-800/50">
          <div className="text-[10px] font-bold uppercase text-purple-700 dark:text-purple-400 flex items-center gap-1">
            <Briefcase size={11} /> Tasks ({summary.taskCount})
          </div>
          <div className="text-xs font-extrabold text-slate-900 dark:text-slate-100 mt-0.5">
            {summary.taskDuration}
          </div>
        </div>
      </div>

      {/* Chronological Full-Day Timeline */}
      <div className="bg-slate-50/80 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 max-h-[340px] overflow-y-auto">
        <div className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-3 flex items-center gap-1.5">
          <History size={13} className="text-blue-600 dark:text-sky-400" />
          <span>Chronological Day Activity ({date})</span>
        </div>

        {timeline.length === 0 ? (
          <div className="text-center py-6 text-xs text-slate-400 dark:text-slate-500">
            No clock punches, breaks, or task sessions recorded for {employee.name} on {date}.
          </div>
        ) : (
          <div className="relative pl-5 border-l-2 border-slate-200 dark:border-slate-700 flex flex-col gap-3">
            {timeline.map((ev) => {
              const dotColor =
                ev.kind === 'clock_in' ? 'bg-emerald-500' :
                ev.kind === 'clock_out' ? 'bg-rose-500' :
                ev.kind === 'break' ? 'bg-amber-500' :
                ev.kind === 'overtime' ? 'bg-orange-500' :
                ev.kind === 'audit' ? 'bg-purple-500' :
                ev.isRunning ? 'bg-sky-500 animate-pulse' : 'bg-blue-600';

              return (
                <div key={ev.id} className="relative">
                  <span className={`absolute -left-[25px] top-1 w-3 h-3 rounded-full ring-2 ring-white dark:ring-slate-900 ${dotColor}`} />
                  <div className="bg-white dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700/80 rounded-lg p-2.5 px-3 shadow-2xs">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="text-xs font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                        {ev.kind === 'task' && (ev.isRunning ? <Play size={12} className="text-sky-500" /> : <CheckCircle2 size={12} className="text-blue-600" />)}
                        {ev.kind === 'break' && <Coffee size={12} className="text-amber-500" />}
                        {ev.kind === 'overtime' && <Flame size={12} className="text-orange-500" />}
                        {ev.kind === 'audit' && <ShieldAlert size={12} className="text-purple-500" />}
                        <span>{ev.title}</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        {ev.durationText && (
                          <span className="text-[10.5px] font-mono font-extrabold px-1.5 py-0.5 rounded bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-sky-300 border border-blue-200/70 dark:border-blue-800/60">
                            {ev.durationText}
                          </span>
                        )}
                        <span className="text-[10.5px] font-mono font-semibold text-slate-500 dark:text-slate-400">
                          {ev.timeLabel}
                        </span>
                      </div>
                    </div>
                    {ev.subtitle && (
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                        {ev.subtitle}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Tasks Summary Table if tasks exist */}
      {tasksList.length > 0 && (
        <div className="text-[11px] text-slate-500 dark:text-slate-400 px-1 flex items-center justify-between">
          <span>Total tasks worked: <strong className="text-slate-800 dark:text-slate-200">{tasksList.length}</strong></span>
          <span>Cumulative task time: <strong className="text-blue-600 dark:text-sky-400">{summary.taskDuration}</strong></span>
        </div>
      )}
    </div>
  );
};
