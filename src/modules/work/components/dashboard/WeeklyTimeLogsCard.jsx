import React, { useMemo, useState, useEffect } from 'react';
import { Clock, Eye } from 'lucide-react';
import { getCollection, saveCollection, KEYS } from '../../../../shared/services/storageService';
import { getUserDailyTaskBreakdown, readTimerStorage, isTaskAssignedToUser } from '../../../../shared/utils/timerUtils';

export const WeeklyTimeLogsCard = ({
    effectiveTargetUser,
    currentUser,
    todayStr,
    activeWeekDayShort,
    setActiveWeekDayShort,
    openDayLogModalForUser,
    holidays = [],
    timesheets = [],
    tasks = [],
    activeRunningTask = null,
    isClockedIn = undefined,
    shiftSeconds = undefined,
    formatSeconds = (s) => `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`
}) => {
    // 1-Second Live Ticker to keep Week Timelogs counting live in real time
    const [liveTick, setLiveTick] = useState(0);
    useEffect(() => {
        const interval = setInterval(() => setLiveTick(t => t + 1), 1000);
        return () => clearInterval(interval);
    }, []);

    const effectiveUser = effectiveTargetUser || currentUser;
    const uId = effectiveUser?._id ? String(effectiveUser._id).toLowerCase() : '';
    const uCode = effectiveUser?.employeeCode ? String(effectiveUser.employeeCode).toLowerCase() : '';
    const uName = effectiveUser?.name ? effectiveUser.name.toLowerCase().trim() : '';

    const empKey = effectiveUser?.employeeCode || effectiveUser?._id || '';
    const storedClockedIn = Boolean(
        localStorage.getItem(`ems_timer_${empKey}_is_clocked_in`) === 'true' ||
        localStorage.getItem(`hrms_clocked_in_${empKey}`) === 'true'
    );
    const isEffectiveClockedIn = isClockedIn !== undefined ? Boolean(isClockedIn) : storedClockedIn;
    const storedWorkSecs = Number(readTimerStorage(effectiveUser, 'work_seconds')) || 0;
    const effectiveShiftSeconds = shiftSeconds !== undefined ? (Number(shiftSeconds) || 0) : storedWorkSecs;

    // Helper: check if a timesheet record belongs to the effective user
    const isMyTimesheet = (ts) => {
        if (!effectiveUser) return true;
        const tsId = ts.employeeId ? String(ts.employeeId).toLowerCase() : (ts.employee ? String(ts.employee._id || ts.employee).toLowerCase() : '');
        const tsCode = ts.employeeCode ? String(ts.employeeCode).toLowerCase() : '';
        const tsName = ts.employeeName ? ts.employeeName.toLowerCase().trim() : '';

        // Disallow mismatched employee names
        if (tsName && uName && tsName !== uName && !tsName.includes(uName) && !uName.includes(tsName)) {
            return false;
        }

        const matchesUser = Boolean(
            (uId && (tsId === uId || String(ts.employee) === uId)) ||
            (uCode && (tsId === uCode || tsCode === uCode)) ||
            (uName && tsName && (tsName === uName || tsName.includes(uName) || uName.includes(tsName)))
        );
        if (!matchesUser) return false;

        // Cross-verification: If timesheet references a known task, ensure it is assigned to effectiveUser
        if (ts.taskId || ts.taskCode) {
            const allTasksList = (tasks && tasks.length > 0) ? tasks : (getCollection(KEYS.TASKS) || []);
            const refTask = allTasksList.find(t =>
                (ts.taskId && String(t._id || t.id) === String(ts.taskId)) ||
                (ts.taskCode && t.taskCode && String(t.taskCode).trim().toLowerCase() === String(ts.taskCode).trim().toLowerCase())
            );
            if (refTask && !isMyTask(refTask)) {
                return false;
            }
        }
        return true;
    };

    // Helper: check if task is assigned to effective user
    const isMyTask = (t) => {
        if (!effectiveUser || !t) return false;
        if (typeof isTaskAssignedToUser === 'function' && isTaskAssignedToUser(t, effectiveUser)) return true;
        const tAssignedId = t.assignedToId || (typeof t.assignedTo === 'string' ? t.assignedTo : t.assignedTo?._id);
        const tAssignedCode = t.assignedToCode || '';
        const tAssignedName = t.assignedToName || (typeof t.assignedTo === 'object' ? t.assignedTo?.name : null);

        if (uId && String(tAssignedId).toLowerCase() === uId) return true;
        if (uCode && String(tAssignedCode).toLowerCase() === uCode) return true;
        if (uName && tAssignedName && (tAssignedName.toLowerCase().trim() === uName || tAssignedName.toLowerCase().includes(uName) || uName.includes(tAssignedName.toLowerCase().trim()))) return true;

        if (Array.isArray(t.assignedToIds) && uId && t.assignedToIds.some(id => String(id).toLowerCase() === uId)) return true;
        if (Array.isArray(t.assignees) && t.assignees.some(a => (uId && String(a._id).toLowerCase() === uId) || (uCode && String(a.employeeCode).toLowerCase() === uCode) || (uName && a.name && (a.name.toLowerCase().trim() === uName || a.name.toLowerCase().includes(uName) || uName.includes(a.name.toLowerCase().trim()))))) return true;
        return false;
    };

    // Helper: format local date YYYY-MM-DD
    const formatLocalDate = (d) => {
        const year = d.getFullYear();
        const month = String(d.getMonth() + 1).padStart(2, '0');
        const day = String(d.getDate()).padStart(2, '0');
        return `${year}-${month}-${day}`;
    };

    // ── Compute Strictly Isolated Day-by-Day Logs for Monday to Sunday ──
    const weeklyTimeLogs = useMemo(() => {
        const now = new Date();
        const currentTodayStr = formatLocalDate(now);
        const todayDayIndex = now.getDay(); // 0 = Sun, 1 = Mon ... 6 = Sat
        const currentDayOffset = todayDayIndex === 0 ? 6 : todayDayIndex - 1;

        // Current week's Monday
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

        let attendanceList = [];
        try {
            const rawAtt = localStorage.getItem('hrms_attendance');
            if (rawAtt) attendanceList = JSON.parse(rawAtt) || [];
        } catch (_) {}

        const logs = dayMeta.map(item => {
            const dayDateObj = new Date(mondayDate.getFullYear(), mondayDate.getMonth(), mondayDate.getDate() + item.offset);
            const dateStr = formatLocalDate(dayDateObj);
            const isCurrentDay = item.offset === currentDayOffset;
            const isPastDay = item.offset < currentDayOffset;
            const isFutureDay = item.offset > currentDayOffset;

            // Compute break seconds from attendance records & storage
            const attRec = attendanceList.find(a => {
                if (a.date !== dateStr) return false;
                const aId = String(a.employeeId || (typeof a.employee === 'object' ? a.employee?._id : a.employee) || '').toLowerCase();
                const aCode = String(a.employeeCode || '').toLowerCase();
                const aName = String(a.employeeName || '').toLowerCase().trim();
                if (uId && aId === uId) return true;
                if (uCode && (aId === uCode || aCode === uCode)) return true;
                if (uName && aName && aName === uName) return true;
                return false;
            });

            let dayBreakSecs = 0;
            if (isCurrentDay) {
                const storedBreak = Number(readTimerStorage(effectiveUser, 'break_seconds')) || 0;
                const attBreak = Number(attRec?.breakSeconds) || (Array.isArray(attRec?.breakHistory) ? attRec.breakHistory.filter(b => b.date === dateStr).reduce((acc, b) => acc + (Number(b.durationSeconds) || 0), 0) : 0);
                dayBreakSecs = Math.max(storedBreak, attBreak);
            } else if (attRec) {
                dayBreakSecs = Number(attRec.breakSeconds) || (Array.isArray(attRec?.breakHistory) ? attRec.breakHistory.filter(b => b.date === dateStr).reduce((acc, b) => acc + (Number(b.durationSeconds) || 0), 0) : 0);
            }

            const bHrs = Math.floor(dayBreakSecs / 3600);
            const bMins = Math.floor((dayBreakSecs % 3600) / 60);
            const bSecs = dayBreakSecs % 60;
            const breakDuration = dayBreakSecs > 0
                ? (bHrs > 0 ? `${bHrs}h ${bMins}m` : (bMins > 0 ? `${bMins}m ${bSecs}s` : `${bSecs}s`))
                : '0s';

            const pastAttShiftSecs = attRec
                ? (Number(attRec.workSeconds) || (Number(attRec.totalHours) ? Math.round(Number(attRec.totalHours) * 3600) : 0))
                : 0;
            const dayShiftSecs = isCurrentDay ? effectiveShiftSeconds : pastAttShiftSecs;

            // Canonical SSOT calculation for this day (strictly pure task time — NEVER copies shift working time!)
            const breakdown = getUserDailyTaskBreakdown(effectiveUser, dateStr, {
                tasks,
                timesheets,
                activeTimer: isCurrentDay ? activeRunningTask : null,
                isClockedIn: isCurrentDay ? isEffectiveClockedIn : false,
                isOnBreak: false,
                shiftSeconds: dayShiftSecs,
                clampToShift: dayShiftSecs > 0
            });
            const dayTotalSecs = breakdown.totalTaskSeconds;
            const tasksWorked = breakdown.tasksWorked;

            const hrs = Math.floor(dayTotalSecs / 3600);
            const mins = Math.floor((dayTotalSecs % 3600) / 60);
            const durationText = dayTotalSecs > 0
                ? (dayTotalSecs < 60 ? `${dayTotalSecs}s` : `${hrs}h ${String(mins).padStart(2, '0')}m`)
                : '0h 00m';

            // Sunday is scheduled Day Off (unless employee actually worked on tasks on Sunday)
            if (item.isSunday && dayTotalSecs === 0) {
                return {
                    day: 'Sunday',
                    shortDay: 'Su',
                    date: dateStr,
                    durationText: '0h 00m',
                    durationHours: 0,
                    durationSeconds: 0,
                    breakDuration,
                    isSunday: true,
                    isDayOff: true,
                    isCurrentDay,
                    isPastDay,
                    isFutureDay,
                    tasksWorked: []
                };
            }

            return {
                day: item.day,
                shortDay: item.shortDay,
                date: dateStr,
                durationText,
                durationHours: +(dayTotalSecs / 3600).toFixed(2),
                durationSeconds: dayTotalSecs,
                breakDuration,
                isSunday: Boolean(item.isSunday),
                isDayOff: Boolean(item.isSunday && dayTotalSecs === 0),
                isCurrentDay,
                isPastDay,
                isFutureDay,
                tasksWorked
            };
        });

        // Save compiled day logs to KEYS.WEEKLY_TIMELOGS silently for cross-modal consistency
        try {
            localStorage.setItem(KEYS.WEEKLY_TIMELOGS, JSON.stringify(logs));
        } catch (e) { }

        return logs;
    }, [timesheets, tasks, activeRunningTask, effectiveUser, uId, uCode, uName, formatSeconds, isEffectiveClockedIn, liveTick, empKey, todayStr]);

    // Total weekly duration is strictly the sum of all 7 days of the current week
    const totalWeeklySecs = useMemo(() => {
        return weeklyTimeLogs.reduce((acc, curr) => acc + (Number(curr.durationSeconds) || 0), 0);
    }, [weeklyTimeLogs]);

    const totalWeeklyHours = +(totalWeeklySecs / 3600).toFixed(2);
    const weekH = Math.floor(totalWeeklySecs / 3600);
    const weekM = Math.floor((totalWeeklySecs % 3600) / 60);
    const totalWeeklyFormatted = `${weekH}h ${String(weekM).padStart(2, '0')}m`;

    // Selected Day Data
    const selectedDayLogData = useMemo(() => {
        return weeklyTimeLogs.find(l => l.shortDay === activeWeekDayShort) ||
            weeklyTimeLogs.find(l => l.isCurrentDay) ||
            weeklyTimeLogs[0] || null;
    }, [weeklyTimeLogs, activeWeekDayShort]);

    const isSelectedDayToday = selectedDayLogData?.isCurrentDay || selectedDayLogData?.date === todayStr;

    // Strict Live indicator: ONLY pulse/display "Live" if a task is legitimately running right now!
    const isAnyTaskRunningToday = Boolean(
        isEffectiveClockedIn &&
        (
            (activeRunningTask && activeRunningTask.timerRunning && activeRunningTask.status !== 'completed' && !activeRunningTask.completedAt) ||
            (selectedDayLogData?.tasksWorked && selectedDayLogData.tasksWorked.some(t => t.timerRunning && t.status !== 'completed' && !t.isCompleted))
        )
    );

    return (
        <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 sm:px-4.5 flex-1 flex flex-col justify-between gap-3 shadow-xs">
            {/* Header: Title + Pill Badge */}
            <div className="flex items-center justify-between flex-wrap gap-2">
                <div className="flex items-center gap-1.5">
                    <Clock size={15} className="text-sky-600 dark:text-sky-400" />
                    <h3 className="text-sm font-extrabold text-slate-900 dark:text-white m-0">
                        Week Timelogs
                    </h3>
                </div>

                {/* Pill Badge: XXh YYm This Week */}
                <div className="bg-gradient-to-r from-sky-600 to-blue-600 text-white px-3 py-1 rounded-full text-[11px] font-extrabold tracking-tight shadow-sm shadow-sky-600/30 inline-flex items-center gap-1 font-mono tabular-nums">
                    <span>{totalWeeklyFormatted} This Week</span>
                </div>
            </div>

            {/* Weekdays Row: Mo, Tu, We, Th, Fr, Sa, Su */}
            <div className="flex items-center justify-between gap-1 py-1">
                {weeklyTimeLogs.map(dayLog => {
                    const isSelected = dayLog.shortDay === activeWeekDayShort;
                    const isCurrent = dayLog.isCurrentDay;
                    const isHoliday = Boolean(dayLog.date) &&
                        (holidays || []).some(h => Boolean(h.date) && h.date === dayLog.date && (h.isConfirmed !== false && h.isGazetted !== false && h.status !== 'cancelled' && !h.isCancelled));

                    const dayHrs = dayLog.durationSeconds > 0
                        ? (dayLog.durationSeconds < 60 ? `${dayLog.durationSeconds}s` : `${Math.floor(dayLog.durationSeconds / 3600)}h${Math.floor((dayLog.durationSeconds % 3600) / 60) > 0 ? ` ${Math.floor((dayLog.durationSeconds % 3600) / 60)}m` : ''}`)
                        : (isHoliday ? '🏖️ Off' : (dayLog.isSunday ? 'Off' : '0h'));

                    return (
                        <button
                            key={dayLog.shortDay}
                            onClick={() => setActiveWeekDayShort(dayLog.shortDay)}
                            className="border-none bg-transparent p-0 cursor-pointer flex flex-col items-center gap-1 flex-1 group"
                            title={dayLog.durationSeconds > 0 ? `Click to view ${dayLog.day}'s timelog: ${dayHrs} worked${isHoliday ? ' (Holiday Overtime)' : ''}` : (isHoliday ? `${dayLog.day}: Company / Public Holiday (Off)` : (dayLog.isSunday ? `${dayLog.day}: Weekend Off` : `Click to view ${dayLog.day}'s timelog: 0h worked`))}
                        >
                            {/* Circle badge for selected day, holiday, or plain letter */}
                            <div className={`w-7 h-7 sm:w-8 sm:h-8 rounded-full flex items-center justify-center text-[11px] sm:text-xs transition-all ${isSelected
                                ? (isHoliday ? 'bg-red-600 text-white shadow-md shadow-red-600/35 font-extrabold' : 'bg-sky-600 text-white shadow-md shadow-sky-600/35 font-extrabold')
                                : isHoliday
                                    ? 'bg-red-100 dark:bg-red-950/60 text-red-600 dark:text-red-400 border-[1.5px] border-red-400 font-extrabold'
                                    : isCurrent
                                        ? 'bg-blue-50 dark:bg-blue-950/60 text-sky-600 dark:text-sky-400 border-[1.5px] border-blue-200 dark:border-blue-800 font-extrabold'
                                        : 'text-slate-600 dark:text-slate-400 font-semibold group-hover:bg-slate-100 dark:group-hover:bg-slate-800'
                                }`}>
                                {dayLog.shortDay}
                            </div>

                            {/* Hour tag below each day */}
                            <span className={`text-[9.5px] font-mono tabular-nums ${isSelected || isHoliday
                                ? 'font-extrabold'
                                : 'font-semibold'
                                } ${isHoliday
                                    ? 'text-red-600 dark:text-red-400'
                                    : isSelected
                                        ? 'text-sky-600 dark:text-sky-400'
                                        : dayHrs !== '0h'
                                            ? 'text-slate-900 dark:text-white'
                                            : 'text-slate-400'
                                }`}>
                                {dayHrs}
                            </span>
                        </button>
                    );
                })}
            </div>

            {/* Blue Progress Bar */}
            <div className="w-full h-1.5 bg-slate-200 dark:bg-slate-700 rounded-full overflow-hidden mt-0.5">
                <div
                    className="h-full rounded-full bg-gradient-to-r from-sky-600 to-blue-600 transition-all duration-500"
                    style={{ width: `${Math.min(100, Math.max(12, ((totalWeeklyHours || 0) / 40) * 100))}%` }}
                />
            </div>

            {/* Subtitle Footer Row: Duration: Xh Ym | Break: 0s | Day Log 👁️ */}
            <div className="flex items-center justify-between text-[11.5px] text-slate-500 dark:text-slate-400 mt-0.5 flex-wrap gap-1.5">
                <div>
                    <span>Duration: </span>
                    <strong className="text-slate-900 dark:text-white font-extrabold font-mono tabular-nums">
                        {selectedDayLogData?.durationText || '0h 00m'}
                    </strong>
                    {isSelectedDayToday && isAnyTaskRunningToday && (
                        <span className="ml-1 text-[10px] text-green-600 dark:text-green-400 font-bold animate-pulse">
                            ● Live
                        </span>
                    )}
                </div>

                <div className="flex items-center gap-2">
                    <div>
                        <span>Break: </span>
                        <strong className="text-slate-600 dark:text-slate-300 font-semibold font-mono tabular-nums">
                            {selectedDayLogData?.breakDuration || '0s'}
                        </strong>
                    </div>

                    <button
                        onClick={() => openDayLogModalForUser(effectiveTargetUser, selectedDayLogData?.date || todayStr)}
                        className="inline-flex items-center gap-1 bg-sky-50 dark:bg-sky-950/60 hover:bg-sky-100 dark:hover:bg-sky-900/60 text-sky-600 dark:text-sky-400 border border-blue-200 dark:border-blue-800 rounded px-2 py-0.5 text-[10.5px] font-bold cursor-pointer transition-colors"
                        title={`View all tasks worked on ${selectedDayLogData?.day || 'selected day'}`}
                    >
                        <Eye size={11} className="text-sky-600 dark:text-sky-400" />
                        <span>Day Log 👁️</span>
                    </button>
                </div>
            </div>
        </div>
    );
};
