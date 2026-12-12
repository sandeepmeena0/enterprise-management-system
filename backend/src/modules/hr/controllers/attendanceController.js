const mongoose = require('mongoose');
const Attendance = require('../models/Attendance');
const AttendanceAudit = require('../models/AttendanceAudit');
const Task = require('../../work/models/Task');
const asyncHandler = require('../../../shared/middleware/asyncHandler');
const { getIstDateString, getIstTimeString } = require('../../../shared/utils/dateUtils');

// In-memory cache of live telemetry for sub-millisecond response to Live Operations dashboard
const liveTelemetryCache = new Map();

// ⏱️ Auto-close past-day unclosed shifts (runs daily at midnight IST or upon request)
const parseTimeStrToSecs = (str) => {
  if (!str) return null;
  const s = String(str).trim().toUpperCase();
  const m = s.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?$/);
  if (!m) return null;
  let hh = parseInt(m[1], 10);
  const mm = parseInt(m[2], 10);
  const ss = m[3] ? parseInt(m[3], 10) : 0;
  const mer = m[4];
  if (mer === 'PM' && hh < 12) hh += 12;
  if (mer === 'AM' && hh === 12) hh = 0;
  return hh * 3600 + mm * 60 + ss;
};

const autoClosePastDayShifts = async () => {
  try {
    const todayStr = getIstDateString();
    const openRecords = await Attendance.find({
      date: { $lt: todayStr },
      isClockedIn: true,
      clockOutTime: null
    });
    if (!openRecords || openRecords.length === 0) return;

    let cfg = null;
    try {
      const CompanySettings = require('../../settings/models/CompanySettings');
      cfg = await CompanySettings.findOne().lean();
    } catch (_) {}
    const shiftEnd = cfg?.shiftEndTime || '07:00 PM';
    const stdHours = cfg?.standardWorkHours !== undefined ? Number(cfg.standardWorkHours) : 9;
    const stdSecs = Math.round(stdHours * 3600);
    const endSecs = parseTimeStrToSecs(shiftEnd);

    await Promise.all(openRecords.map(async (rec) => {
      const startSecs = parseTimeStrToSecs(rec.clockInTime || rec.clockIn);
      const breakSecs = Number(rec.breakSeconds) || 0;
      let actualWorkSecs = Number(rec.workSeconds) || 0;

      if (startSecs !== null && endSecs !== null && endSecs > startSecs) {
        const spanSecs = Math.max(0, endSecs - startSecs - breakSecs);
        actualWorkSecs = Math.min(spanSecs, stdSecs);
      } else if (actualWorkSecs <= 0) {
        actualWorkSecs = stdSecs;
      }

      const actualHours = +(actualWorkSecs / 3600).toFixed(2);
      await Attendance.updateOne(
        { _id: rec._id },
        {
          $set: {
            isClockedIn: false,
            isOnBreak: false,
            clockOutTime: shiftEnd,
            clockOut: shiftEnd,
            workSeconds: actualWorkSecs,
            totalWorkingHours: actualHours,
            notes: `Auto-closed at midnight (${shiftEnd} company shift end)`
          }
        }
      );
    }));
  } catch (err) {
    console.warn('[attendanceController] Auto-close past day shifts error:', err.message);
  }
};

// ─── GET /api/attendance ─────────────────────────────────────────────────────
// Query: ?month=9&year=2026&employeeId=...
const getMonthlyAttendance = asyncHandler(async (req, res) => {
  const mongoose = require('mongoose');
  if (mongoose.connection.readyState !== 1) {
    const start = Date.now();
    while (mongoose.connection.readyState !== 1 && Date.now() - start < 2000) {
      await new Promise(r => setTimeout(r, 100));
    }
    if (mongoose.connection.readyState !== 1) {
      return res.status(503).json({ success: false, message: 'Database connecting, standby', data: [] });
    }
  }

  // Auto-close any unclosed shifts from previous calendar days
  await autoClosePastDayShifts();

  const { month, year, employeeId } = req.query;

  const query = {};
  if (month && year) {
    const monthStr = `${year}-${String(month).padStart(2, '0')}`;
    query.date = new RegExp(`^${monthStr}`);
  }

  // Tenant scoping: non-admin can only see own attendance
  const isPrivileged = req.user?.isAdmin || req.user?.isDelegatedAdmin || req.user?.role === 'admin' || req.user?.role === 'hr' || req.user?.systemRole === 'admin' || req.user?.systemRole === 'hr' || req.user?.permissions?.viewAllAttendance || req.user?.permissions?.allAccess || req.user?.permissions?.liveOperations || req.user?.permissions?.teamoperations;

  if (!isPrivileged) {
    const myId = req.user?.id || req.user?._id;
    const myCode = req.user?.employeeCode;
    const matchConditions = [];
    if (myId && mongoose.Types.ObjectId.isValid(myId)) matchConditions.push({ employee: myId });
    if (myCode) matchConditions.push({ employeeCode: myCode });
    if (myId) matchConditions.push({ employeeId: String(myId) });

    if (matchConditions.length === 0 && employeeId && employeeId !== 'all') {
      if (mongoose.Types.ObjectId.isValid(employeeId)) matchConditions.push({ employee: employeeId });
      matchConditions.push({ employeeCode: String(employeeId).toUpperCase() });
      matchConditions.push({ employeeId: String(employeeId) });
    }

    if (matchConditions.length > 0) {
      query.$or = matchConditions;
    }
  } else if (employeeId && employeeId !== 'all') {
    const matchConditions = [];
    if (mongoose.Types.ObjectId.isValid(employeeId)) matchConditions.push({ employee: employeeId });
    matchConditions.push({ employeeCode: String(employeeId).toUpperCase() });
    matchConditions.push({ employeeId: String(employeeId) });
    query.$or = matchConditions;
  }

  const records = await Attendance.find(query).sort(month && year ? { date: 1, employee: 1 } : { date: -1, employee: 1 });
  const formattedRecords = records.map(r => {
    const obj = r.toObject ? r.toObject() : { ...r };
    if (!obj.employeeId && obj.employee) {
      obj.employeeId = String(obj.employee);
    }
    // Auto-repair clockOutTime and punchSessions if timestamps exist to guarantee canonical IST time
    const repairs = {};
    if (obj.clockOutTimestamp && (!obj.clockOutTime || obj.clockOutTime !== getIstTimeString(new Date(Number(obj.clockOutTimestamp))))) {
      obj.clockOutTime = getIstTimeString(new Date(Number(obj.clockOutTimestamp)));
      repairs.clockOutTime = obj.clockOutTime;
    }
    if (Array.isArray(obj.punchSessions)) {
      let sessionsChanged = false;
      obj.punchSessions = obj.punchSessions.map(sess => {
        if (sess.outTimestamp && sess.outTime !== getIstTimeString(new Date(Number(sess.outTimestamp)))) {
          sessionsChanged = true;
          return { ...sess, outTime: getIstTimeString(new Date(Number(sess.outTimestamp))) };
        }
        return sess;
      });
      if (sessionsChanged) repairs.punchSessions = obj.punchSessions;
    }
    if (Object.keys(repairs).length > 0) {
      Attendance.updateOne({ _id: r._id }, { $set: repairs }).catch(() => {});
    }
    return obj;
  });

  res.json({ success: true, count: formattedRecords.length, data: formattedRecords });
});

// ─── GET /api/attendance/summary ──────────────────────────────────────────────
// Returns aggregate counts for a given month/year/employee
const getAttendanceSummary = asyncHandler(async (req, res) => {
  const { month, year, employeeId } = req.query;
  const monthStr = `${year}-${String(month).padStart(2, '0')}`;

  const matchStage = { date: new RegExp(`^${monthStr}`) };
  const mongoose = require('mongoose');

  // Tenant scoping: non-admin can only see own attendance summary
  const isPrivileged = req.user?.isAdmin || req.user?.role === 'admin' || req.user?.role === 'hr' || req.user?.systemRole === 'admin' || req.user?.systemRole === 'hr' || req.user?.permissions?.viewAllAttendance || req.user?.permissions?.liveOperations || req.user?.permissions?.teamoperations || req.user?.permissions?.allAccess;
  if (!isPrivileged) {
    const myId = req.user?.id || req.user?._id;
    const myCode = req.user?.employeeCode;
    const matchConditions = [];
    if (myId && mongoose.Types.ObjectId.isValid(myId)) matchConditions.push({ employee: new mongoose.Types.ObjectId(myId) });
    if (myCode) matchConditions.push({ employeeCode: myCode });
    if (myId) matchConditions.push({ employeeId: String(myId) });
    if (matchConditions.length > 0) {
      matchStage.$or = matchConditions;
    }
  } else if (employeeId && employeeId !== 'all') {
    if (mongoose.Types.ObjectId.isValid(employeeId)) {
      matchStage.employee = new mongoose.Types.ObjectId(employeeId);
    } else {
      matchStage.employeeCode = String(employeeId).toUpperCase();
    }
  }

  const summary = await Attendance.aggregate([
    { $match: matchStage },
    { $group: { _id: '$status', count: { $sum: 1 } } }
  ]);

  const result = {
    present: 0, late: 0, absent: 0,
    half_day: 0, holiday: 0, day_off: 0, on_leave: 0
  };
  summary.forEach(s => {
    if (result[s._id] !== undefined) result[s._id] = s.count;
  });

  res.json({ success: true, data: result });
});

// Helper: Robust AM/PM and 24-hr time parser to seconds
const parseTimeStringToSeconds = (str) => {
  if (!str) return 0;
  const m = String(str).match(/(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?/i);
  if (!m) return 0;
  let h = parseInt(m[1], 10);
  const min = parseInt(m[2], 10);
  const sec = parseInt(m[3] || '0', 10);
  const ampm = (m[4] || '').toUpperCase();
  if (ampm === 'PM' && h < 12) h += 12;
  if (ampm === 'AM' && h === 12) h = 0;
  return h * 3600 + min * 60 + sec;
};

// ─── POST /api/attendance/mark ────────────────────────────────────────────────
const markAttendance = asyncHandler(async (req, res) => {
  const rawEmp = req.body.employee || req.body.employeeId || req.body.employeeCode;
  const {
    date,
    status,
    clockInTime,
    clockOutTime,
    clockInTimestamp,
    clockOutTimestamp,
    workSeconds,
    breakSeconds,
    isOnBreak,
    breakType,
    breakHistory,
    isClockedIn,
    notes,
    markedBy,
    auditNote,
    isAdminOverride
  } = req.body;

  if (!rawEmp || !date || !status) {
    return res.status(400).json({ success: false, message: 'employee, date, and status are required' });
  }

  const todayStr = getIstDateString();
  if (date > todayStr && ['present', 'late', 'half_day', 'absent'].includes(status)) {
    return res.status(400).json({
      success: false,
      message: `Cannot mark attendance as '${status}' for a future date (${date}). Attendance can only be recorded for today or past dates.`
    });
  }

  const Employee = require('../models/Employee');
  const mongoose = require('mongoose');

  let empDoc = null;
  if (mongoose.Types.ObjectId.isValid(rawEmp)) {
    empDoc = await Employee.findById(rawEmp);
  }
  if (!empDoc) {
    empDoc = await Employee.findOne({
      $or: [
        { employeeCode: String(rawEmp).toUpperCase() },
        { email: String(rawEmp).toLowerCase() },
        { name: new RegExp(`^${String(req.body.employeeName || rawEmp)}$`, 'i') }
      ]
    });
  }
  if (!empDoc && req.user) {
    empDoc = await Employee.findOne({
      $or: [
        { employeeCode: req.user.employeeCode },
        { email: req.user.email }
      ]
    });
  }

  const targetEmpId = empDoc ? empDoc._id : (mongoose.Types.ObjectId.isValid(rawEmp) ? rawEmp : new mongoose.Types.ObjectId());
  const targetEmpName = empDoc ? empDoc.name : (req.body.employeeName || 'Employee');
  const targetEmpCode = empDoc ? empDoc.employeeCode : (req.body.employeeCode || String(rawEmp));
  const targetEmpRole = empDoc ? empDoc.role : (req.body.employeeRole || 'Team Member');
  const targetEmpAvatar = empDoc ? empDoc.avatar : (req.body.employeeAvatar || '');

  const isPrivileged = req.user?.isAdmin || req.user?.isDelegatedAdmin || req.user?.role === 'admin' || req.user?.role === 'hr' || req.user?.systemRole === 'admin' || req.user?.systemRole === 'hr' || req.user?.permissions?.editAttendance || req.user?.permissions?.allAccess;
  if (!isPrivileged && req.user) {
    const myId = String(req.user.id || req.user._id || '');
    const myCode = String(req.user.employeeCode || '').toUpperCase();
    const isSelfTarget =
      (myId && String(targetEmpId) === myId) ||
      (myCode && String(targetEmpCode || '').toUpperCase() === myCode);
    if (!isSelfTarget || isAdminOverride) {
      return res.status(403).json({
        success: false,
        message: 'Access denied: You can only mark your own attendance.'
      });
    }
  }
  const adminActorId = req.user?.id || req.user?._id || markedBy || 'ADMIN';
  const adminActorCode = req.user?.employeeCode || '';
  const rawAdminName = req.user?.name || markedBy || 'HR Administrator';
  const adminActorName = adminActorCode ? `${rawAdminName} (${adminActorCode})` : rawAdminName;

  // Dynamically load CompanySettings for shift timing, grace period & half-day threshold
  const CompanySettings = require('../../settings/models/CompanySettings');
  let companySettings = null;
  try {
    companySettings = await CompanySettings.findOne().lean();
  } catch (err) {
    console.warn('[attendanceController] Could not fetch CompanySettings, using defaults:', err.message);
  }

  const { getShiftPolicyForDate } = require('../../settings/controllers/companySettingsController');
  const policy = getShiftPolicyForDate(companySettings, date);
  const shiftStartTime = policy.shiftStartTime;
  const shiftEndTime = policy.shiftEndTime;
  const shiftWindowLabel = `${shiftStartTime} - ${shiftEndTime}`;
  const graceMins = policy.gracePeriodMinutes;
  const standardWorkHours = policy.standardWorkHours;
  const halfDayThresholdHours = policy.halfDayThresholdHours;
  const minOvertimeMinutes = policy.minOvertimeMinutes;

  const shiftStartSecs = parseTimeStringToSeconds(shiftStartTime);
  const graceLimitSecs = shiftStartSecs + (graceMins * 60);

  // Compute working hours and late calculation dynamically based on company policy
  let totalWorkingHours = 0;
  let isLate = status === 'late';
  let lateByMinutes = 0;
  let calculatedStatus = status;

  if (!isAdminOverride && clockInTime) {
    const inSecs = parseTimeStringToSeconds(clockInTime);
    if (inSecs > graceLimitSecs) {
      isLate = true;
      lateByMinutes = Math.floor((inSecs - shiftStartSecs) / 60);
      // Corporate Policy: Check-in past grace period (e.g. > 10:15 AM) is directly marked Half Day
      if (calculatedStatus === 'present' || calculatedStatus === 'late') {
        calculatedStatus = 'half_day';
      }
    }
  } else if (isAdminOverride && calculatedStatus === 'present') {
    // Admin explicitly regularizing or marking Present (Waiving late penalty)
    isLate = false;
    lateByMinutes = 0;
  }

  if (clockInTime && clockOutTime) {
    const inSecs = parseTimeStringToSeconds(clockInTime);
    const outSecs = parseTimeStringToSeconds(clockOutTime);
    const diffSecs = Math.max(0, outSecs - inSecs);
    totalWorkingHours = +(diffSecs / 3600).toFixed(2);
  }

  const effectiveWorkHours = (workSeconds !== undefined && Number(workSeconds) > 0)
    ? +(Number(workSeconds) / 3600).toFixed(2)
    : totalWorkingHours;

  // Evaluate half-day if employee worked fewer hours than company half-day threshold
  if (!isAdminOverride && clockOutTime && effectiveWorkHours > 0 && effectiveWorkHours < halfDayThresholdHours && !['on_leave', 'holiday', 'day_off'].includes(calculatedStatus)) {
    calculatedStatus = 'half_day';
  }

  // Calculate Overtime if employee worked beyond standard work hours & meets minOvertimeMinutes
  let overtimeHours = 0;
  let overtimeSeconds = 0;
  const rawOtMins = Math.max(0, Math.round((effectiveWorkHours - standardWorkHours) * 60));
  if (rawOtMins > 0 && rawOtMins >= minOvertimeMinutes) {
    overtimeHours = +(rawOtMins / 60).toFixed(2);
    overtimeSeconds = Math.round(overtimeHours * 3600);
  }

  // Upsert: update existing or create new
  const updateFields = {
    employee: targetEmpId,
    employeeName: targetEmpName,
    employeeCode: targetEmpCode,
    employeeRole: targetEmpRole,
    employeeAvatar: targetEmpAvatar,
    date,
    status: calculatedStatus,
    notes: notes || (auditNote ? `Adjusted by ${adminActorName}: ${auditNote}` : ''),
    markedBy: adminActorName,
    overtimeHours,
    overtimeSeconds
  };

  // Check for existing record to preserve immutable first clock-in of the day
  const existingRecord = await Attendance.findOne({
    date,
    $or: [
      { employee: targetEmpId },
      { employeeCode: targetEmpCode }
    ]
  });

  if (existingRecord && existingRecord.clockInTime && !isAdminOverride) {
    // Preserve initial first clock-in of the day across re-clock-ins
    updateFields.clockInTime = existingRecord.clockInTime;
    if (existingRecord.clockInTimestamp) {
      updateFields.clockInTimestamp = existingRecord.clockInTimestamp;
    }
  } else if (clockInTime !== undefined) {
    updateFields.clockInTime = clockInTime;
    if (clockInTimestamp !== undefined) updateFields.clockInTimestamp = clockInTimestamp;
  }
  if ('clockOutTime' in req.body) updateFields.clockOutTime = clockOutTime;
  if ('clockOutTimestamp' in req.body) updateFields.clockOutTimestamp = clockOutTimestamp;
  if (req.body.clockInLocation !== undefined) updateFields.clockInLocation = req.body.clockInLocation;
  if (req.body.clockInSelfie !== undefined) updateFields.clockInSelfie = req.body.clockInSelfie;
  if (req.body.clockOutLocation !== undefined) updateFields.clockOutLocation = req.body.clockOutLocation;
  if (req.body.clockOutSelfie !== undefined) updateFields.clockOutSelfie = req.body.clockOutSelfie;
  if (req.body.punchProof && typeof req.body.punchProof === 'object') {
    const existingProofs = Array.isArray(existingRecord?.punchProofs) ? existingRecord.punchProofs : [];
    updateFields.punchProofs = [...existingProofs, req.body.punchProof].slice(-20);
  }
  if (req.body.isPaidLeave !== undefined) updateFields.isPaidLeave = Boolean(req.body.isPaidLeave);
  if (req.body.leavePayType !== undefined) updateFields.leavePayType = req.body.leavePayType;
  if (workSeconds !== undefined) updateFields.workSeconds = Number(workSeconds) || 0;
  if (breakSeconds !== undefined) updateFields.breakSeconds = Number(breakSeconds) || 0;
  if (isOnBreak !== undefined) updateFields.isOnBreak = Boolean(isOnBreak);
  if (breakType !== undefined) updateFields.breakType = breakType;
  if (breakHistory !== undefined) updateFields.breakHistory = breakHistory;
  if ('punchSessions' in req.body) updateFields.punchSessions = req.body.punchSessions;
  if (req.body.currentSessionStartTimestamp !== undefined) updateFields.currentSessionStartTimestamp = Number(req.body.currentSessionStartTimestamp) || null;
  if (req.body.breakStartTimestamp !== undefined) updateFields.breakStartTimestamp = Number(req.body.breakStartTimestamp) || null;
  if ('activeTask' in req.body) updateFields.activeTask = req.body.activeTask;
  if (req.body.overtimeSeconds !== undefined) {
    const rawOtSecs = Math.max(0, Number(req.body.overtimeSeconds) || 0);
    const otSecs = rawOtSecs >= (minOvertimeMinutes * 60) ? rawOtSecs : 0;
    updateFields.overtimeSeconds = otSecs;
    updateFields.overtimeHours = +(otSecs / 3600).toFixed(2);
    if (otSecs > 0) {
      updateFields.overtimeStatus = 'auto_recorded';
      if (!updateFields.overtimeReason) updateFields.overtimeReason = `Auto-tracked (outside ${shiftWindowLabel} shift)`;
    }
  }
  updateFields.lastHeartbeatAt = Date.now();

  if (isClockedIn !== undefined) {
    updateFields.isClockedIn = Boolean(isClockedIn);
  } else if (clockInTime && !clockOutTime) {
    updateFields.isClockedIn = true;
  } else if (clockOutTime) {
    updateFields.isClockedIn = false;
  }

  if (workSeconds !== undefined && Number(workSeconds) > 0) {
    updateFields.totalWorkingHours = +(Number(workSeconds) / 3600).toFixed(2);
  } else if (totalWorkingHours > 0) {
    updateFields.totalWorkingHours = totalWorkingHours;
  }
  updateFields.isLate = isLate;
  updateFields.lateByMinutes = lateByMinutes;

  const record = await Attendance.findOneAndUpdate(
    {
      date,
      $or: [
        { employee: targetEmpId },
        { employeeCode: targetEmpCode }
      ]
    },
    updateFields,
    { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true }
  );

  // ⏱️ Auto-cleanup: Ensure Timesheets collection never stores synthetic shift syncs so shift duration is never counted as a task
  try {
    const Timesheet = require('../../work/models/Timesheet');
    const orEmpMatch = [];
    if (targetEmpId && mongoose.Types.ObjectId.isValid(targetEmpId)) orEmpMatch.push({ employee: targetEmpId });
    if (targetEmpCode) orEmpMatch.push({ employeeCode: targetEmpCode });

    if (orEmpMatch.length > 0) {
      await Timesheet.deleteMany({
        date,
        $or: orEmpMatch,
        $and: [{
          $or: [
            { isShiftSync: true },
            { taskTitle: 'Daily Shift / Office Work' },
            { memo: /synced from attendance/i }
          ]
        }]
      });
    }
  } catch (tsErr) {
    console.warn('[attendanceController] Auto-cleanup of timesheet shift sync failed:', tsErr.message);
  }

  // Mandatory Audit Trail for Admin manual modifications
  if (auditNote || isAdminOverride || isPrivileged) {
    try {
      await AttendanceAudit.create({
        employee: targetEmpId,
        employeeId: String(targetEmpId),
        employeeName: record.employeeName || 'Employee',
        employeeCode: record.employeeCode || '',
        date,
        timeFormatted: getIstTimeString(),
        type: 'admin_shift_adjustment',
        action: 'Admin Shift Hour Adjustment',
        durationSeconds: (record.totalWorkingHours || 0) * 3600,
        durationText: `${record.totalWorkingHours || 0}h`,
        actor: 'admin',
        actorId: String(adminActorId),
        actorName: adminActorName,
        isAdminOverride: true,
        adminId: String(adminActorId),
        adminName: adminActorName,
        auditNote: auditNote || 'Manual administrative attendance adjustment',
        details: `Shift manually adjusted by Admin ${adminActorName} (ID: ${adminActorId}). Status: ${status}, In: ${clockInTime || '—'}, Out: ${clockOutTime || '—'}. Reason: "${auditNote || 'Administrative review'}"`
      });
    } catch (auditErr) {
      console.warn('Failed to record admin shift adjustment audit:', auditErr);
    }
  }

  const resObj = record.toObject ? record.toObject() : { ...record };
  resObj.employeeId = String(resObj.employee || targetEmpId);

  // Keep in-memory liveTelemetryCache strictly aligned with authoritative DB clock-in / clock-out records
  const todayIst = new Date(Date.now() + 330 * 60000).toISOString().split('T')[0];
  if (date === todayStr || date === todayIst) {
    try {
      const normCode = String(resObj.employeeCode || targetEmpCode || '').trim().toUpperCase();
      const normId = String(resObj.employee || targetEmpId || '');
      const telemEntry = {
        employeeId: normId,
        employeeCode: normCode,
        employeeName: resObj.employeeName || targetEmpName || '',
        date,
        status: resObj.status,
        isClockedIn: Boolean(resObj.isClockedIn && !resObj.clockOutTime),
        isClockedOut: Boolean(resObj.clockOutTime || resObj.clockOut),
        clockInTime: resObj.clockInTime || resObj.clockIn || null,
        clockInTimestamp: resObj.clockInTimestamp ? Number(resObj.clockInTimestamp) : null,
        currentSessionStartTimestamp: resObj.currentSessionStartTimestamp ? Number(resObj.currentSessionStartTimestamp) : (resObj.clockInTimestamp ? Number(resObj.clockInTimestamp) : null),
        clockOutTime: resObj.clockOutTimestamp ? getIstTimeString(new Date(resObj.clockOutTimestamp)) : (resObj.clockOutTime || resObj.clockOut || null),
        clockOutTimestamp: resObj.clockOutTimestamp ? Number(resObj.clockOutTimestamp) : null,
        workSeconds: Number(resObj.workSeconds) || 0,
        overtimeSeconds: Number(resObj.overtimeSeconds) || 0,
        overtimeHours: Number(resObj.overtimeHours) || +((Number(resObj.overtimeSeconds) || 0) / 3600).toFixed(2),
        overtimeStatus: resObj.overtimeStatus || (Number(resObj.overtimeSeconds) > 0 ? 'auto_recorded' : 'none'),
        isOnBreak: Boolean(resObj.isOnBreak),
        breakType: resObj.breakType || null,
        breakStartTimestamp: resObj.breakStartTimestamp ? Number(resObj.breakStartTimestamp) : null,
        activeTask: resObj.activeTask || null,
        lastHeartbeatAt: Date.now()
      };
      if (normId) liveTelemetryCache.set(normId, telemEntry);
      if (normCode) {
        liveTelemetryCache.set(normCode, telemEntry);
        liveTelemetryCache.set(normCode.toLowerCase(), telemEntry);
      }
      if (telemEntry.employeeName) {
        liveTelemetryCache.set(`name_${String(telemEntry.employeeName).trim().toLowerCase()}`, telemEntry);
      }
    } catch (_) {}
  }

  try {
    const { emitToAll, emitToUser } = require('../../../shared/socket/socketManager');
    emitToAll('attendance:update', resObj);
    emitToUser(String(resObj.employee || targetEmpId), 'attendance:update', resObj);
    if (resObj.employeeCode) emitToUser(String(resObj.employeeCode), 'attendance:update', resObj);
  } catch (_) {}
  res.status(200).json({ success: true, data: resObj });
});

// ─── GET /api/attendance/daily ───────────────────────────────────────────────
const getAttendanceByDate = asyncHandler(async (req, res) => {
  const { date } = req.query;
  const targetDate = date || getIstDateString();
  const mongoose = require('mongoose');

  const query = { date: targetDate };
  const isPrivileged = req.user?.isAdmin || req.user?.isDelegatedAdmin || req.user?.role === 'admin' || req.user?.role === 'hr' || req.user?.systemRole === 'admin' || req.user?.systemRole === 'hr' || req.user?.permissions?.viewAllAttendance || req.user?.permissions?.liveOperations || req.user?.permissions?.teamoperations || req.user?.permissions?.allAccess;
  if (!isPrivileged) {
    const myId = req.user?.id || req.user?._id;
    const myCode = req.user?.employeeCode;
    const matchConditions = [];
    if (myId && mongoose.Types.ObjectId.isValid(myId)) matchConditions.push({ employee: myId });
    if (myCode) matchConditions.push({ employeeCode: myCode });
    if (myId) matchConditions.push({ employeeId: String(myId) });
    if (matchConditions.length > 0) {
      query.$or = matchConditions;
    }
  }

  const records = await Attendance.find(query).sort({ employeeName: 1 });
  const formattedRecords = records.map(r => {
    const obj = r.toObject ? r.toObject() : { ...r };
    if (!obj.employeeId && obj.employee) {
      obj.employeeId = String(obj.employee);
    }
    // Auto-repair clockOutTime and punchSessions if timestamps exist to guarantee canonical IST time
    const repairs = {};
    if (obj.clockOutTimestamp && (!obj.clockOutTime || obj.clockOutTime !== getIstTimeString(new Date(Number(obj.clockOutTimestamp))))) {
      obj.clockOutTime = getIstTimeString(new Date(Number(obj.clockOutTimestamp)));
      repairs.clockOutTime = obj.clockOutTime;
    }
    if (Array.isArray(obj.punchSessions)) {
      let sessionsChanged = false;
      obj.punchSessions = obj.punchSessions.map(sess => {
        if (sess.outTimestamp && sess.outTime !== getIstTimeString(new Date(Number(sess.outTimestamp)))) {
          sessionsChanged = true;
          return { ...sess, outTime: getIstTimeString(new Date(Number(sess.outTimestamp))) };
        }
        return sess;
      });
      if (sessionsChanged) repairs.punchSessions = obj.punchSessions;
    }
    if (Object.keys(repairs).length > 0) {
      Attendance.updateOne({ _id: r._id }, { $set: repairs }).catch(() => {});
    }
    return obj;
  });
  res.json({ success: true, count: formattedRecords.length, date: targetDate, data: formattedRecords });
});

// ─── POST /api/attendance/bulk ───────────────────────────────────────────────
const bulkMarkAttendance = asyncHandler(async (req, res) => {
  const { records } = req.body;
  if (!records || !Array.isArray(records)) {
    return res.status(400).json({ success: false, message: 'records array is required' });
  }

  const operations = records.map(r => ({
    updateOne: {
      filter: { employee: r.employee, date: r.date },
      update: { $set: r },
      upsert: true
    }
  }));

  const result = await Attendance.bulkWrite(operations);
  res.status(200).json({ success: true, message: 'Bulk attendance recorded', data: result });
});

// ─── DELETE /api/attendance/:id ───────────────────────────────────────────────
const deleteAttendanceRecord = asyncHandler(async (req, res) => {
  const u = req.user;
  const isPrivileged = Boolean(u && (u.isAdmin || u.systemRole === 'admin' || u.systemRole === 'hr' || u.permissions?.editAttendance || u.permissions?.allAccess));
  if (!isPrivileged) {
    return res.status(403).json({ success: false, message: 'Access denied: Admin or HR authority required to delete attendance records.' });
  }
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
    return res.status(404).json({ success: false, message: 'Attendance record not found' });
  }
  const record = await Attendance.findByIdAndDelete(req.params.id);
  if (!record) return res.status(404).json({ success: false, message: 'Attendance record not found' });
  try {
    const { emitToAll } = require('../../../shared/socket/socketManager');
    emitToAll('attendance:deleted', {
      id: String(record._id),
      employeeId: String(record.employee || record.employeeId || ''),
      employeeCode: record.employeeCode,
      date: record.date
    });
  } catch (_) {}
  res.json({ success: true, message: 'Record deleted', data: {} });
});

// ═════════════════════════════════════════════════════════════════════════════
// 📋 AUDIT TRAIL & ADMIN OVERRIDE CONTROLLERS
// ═════════════════════════════════════════════════════════════════════════════

// ─── GET /api/attendance/audit ───────────────────────────────────────────────
const getAuditLogs = asyncHandler(async (req, res) => {
  const { employeeId, date, month, year, type, onlyOverrides } = req.query;
  const isPrivileged = req.user?.isAdmin || req.user?.role === 'admin' || req.user?.role === 'hr' || req.user?.systemRole === 'admin' || req.user?.systemRole === 'hr' || req.user?.permissions?.viewAllAttendance || req.user?.permissions?.viewAuditTrail || req.user?.permissions?.liveOperations || req.user?.permissions?.teamoperations || req.user?.permissions?.allAccess;

  const query = {};

  // Strict Tenant Scoping: non-privileged users only see their own audit events
  if (!isPrivileged) {
    const myId = req.user?.id || req.user?._id;
    const myCode = req.user?.employeeCode;
    query.$or = [
      { employeeId: String(myId) },
      { employee: myId },
      ...(myCode ? [{ employeeCode: myCode }, { employeeId: myCode }] : [])
    ];
  } else if (employeeId && employeeId !== 'all') {
    query.$or = [
      { employeeId: String(employeeId) },
      { employee: employeeId },
      { employeeCode: employeeId }
    ];
  }

  if (date) query.date = date;
  if (month && year) {
    const monthStr = `${year}-${String(month).padStart(2, '0')}`;
    query.date = new RegExp(`^${monthStr}`);
  }
  if (type && type !== 'all') query.type = type;
  if (onlyOverrides === 'true' || onlyOverrides === true) query.isAdminOverride = true;

  const logs = await AttendanceAudit.find(query).sort({ timestamp: -1 }).limit(500);
  res.json({ success: true, count: logs.length, data: logs });
});

// ─── POST /api/attendance/audit ──────────────────────────────────────────────
const createAuditLog = asyncHandler(async (req, res) => {
  const auditData = { ...(req.body || {}) };
  // Remove client-generated custom string _id so MongoDB creates a valid ObjectId
  delete auditData._id;

  const employeeId = String(auditData.employeeId || auditData.employeeCode || req.user?.id || req.user?._id || '');
  const type = auditData.type || auditData.action || 'system';
  const action = auditData.action || auditData.type || 'audit';

  if (!employeeId) {
    return res.status(400).json({ success: false, message: 'employeeId is required' });
  }

  const isPrivileged = req.user?.isAdmin || req.user?.isDelegatedAdmin || req.user?.role === 'admin' || req.user?.role === 'hr' || req.user?.systemRole === 'admin' || req.user?.systemRole === 'hr' || req.user?.permissions?.editAttendance || req.user?.permissions?.allAccess;
  if (!isPrivileged && req.user) {
    const myId = String(req.user.id || req.user._id || '');
    const myCode = String(req.user.employeeCode || '').toUpperCase();
    const isSelfTarget =
      (myId && String(targetEmpId) === myId) ||
      (myCode && String(targetEmpCode || '').toUpperCase() === myCode);
    if (!isSelfTarget || isAdminOverride) {
      return res.status(403).json({
        success: false,
        message: 'Access denied: You can only mark your own attendance.'
      });
    }
  }
  const isAdminOverride = !!auditData.isAdminOverride || (isPrivileged && auditData.actor === 'admin');

  // Sanitize employee field - must be valid Mongo ObjectId or omitted
  const mongoose = require('mongoose');
  let validEmployeeObjId = undefined;
  if (auditData.employee && mongoose.Types.ObjectId.isValid(auditData.employee)) {
    validEmployeeObjId = auditData.employee;
  }
  delete auditData.employee;

  let actor = auditData.actor || (isPrivileged ? 'admin' : 'employee');
  if (!['employee', 'admin', 'system'].includes(actor)) {
    actor = isPrivileged ? 'admin' : 'employee';
  }

  const employeeName = auditData.employeeName || req.user?.name || 'Employee';

  const record = new AttendanceAudit({
    ...auditData,
    employee: validEmployeeObjId,
    employeeId,
    employeeName,
    type,
    action,
    date: auditData.date || getIstDateString(),
    timeFormatted: auditData.timeFormatted || getIstTimeString(),
    actor,
    actorId: auditData.actorId || req.user?.id || req.user?._id || 'unknown',
    actorName: auditData.actorName || req.user?.name || 'User',
    isAdminOverride,
    adminId: isAdminOverride ? (auditData.adminId || req.user?.id || req.user?._id) : null,
    adminName: isAdminOverride ? (auditData.adminName || req.user?.name) : null,
    auditNote: auditData.auditNote || null
  });

  await record.save();
  try {
    const { emitToAll } = require('../../../shared/socket/socketManager');
    emitToAll('attendance:audit:created', record);
  } catch (_) {}
  res.status(201).json({ success: true, data: record });
});

// ─── POST /api/attendance/force-clock-out ─────────────────────────────────────
// Admin Override: Forcefully clock out an active employee with mandatory audit note
const forceClockOut = asyncHandler(async (req, res) => {
  const isPrimaryAdminUser = req.user?.isSuperAdmin || String(req.user?.employeeCode || '').toUpperCase() === 'ADM-001';
  const isFullAdminActor = Boolean(isPrimaryAdminUser || req.user?.isDelegatedAdmin || req.user?.permissions?.allAccess === true);
  const explicitlyDenied = !isFullAdminActor && req.user?.permissions?.forceClockOut === false;
  const isPrivileged = !explicitlyDenied && (
    isPrimaryAdminUser ||
    req.user?.isAdmin ||
    req.user?.role === 'admin' ||
    req.user?.role === 'hr' ||
    req.user?.systemRole === 'admin' ||
    req.user?.permissions?.forceClockOut === true ||
    req.user?.permissions?.allAccess === true
  );
  if (!isPrivileged) {
    return res.status(403).json({ success: false, message: 'Unauthorized. Force Clock-Out permission is required.' });
  }

  const { employeeId, date, auditNote, clockOutTime, clockOutTimestamp } = req.body;
  const targetDate = date || getIstDateString();

  if (!employeeId) {
    return res.status(400).json({ success: false, message: 'employeeId is required' });
  }

  const noteText = (auditNote && auditNote.trim()) ? auditNote.trim() : 'Manual clock out by administrator';
  const nowTs = clockOutTimestamp ? Number(clockOutTimestamp) : Date.now();
  const nowStr = clockOutTime || getIstTimeString(new Date(nowTs));
  const adminId = req.user?.id || req.user?._id || 'ADMIN';
  const adminName = req.user?.name || 'Administrator';
  const Employee = require('../models/Employee');
  const mongoose = require('mongoose');

  // Safely resolve employee document
  let empDoc = null;
  if (mongoose.Types.ObjectId.isValid(employeeId)) {
    empDoc = await Employee.findById(employeeId);
  }
  if (!empDoc) {
    empDoc = await Employee.findOne({
      $or: [
        { employeeCode: String(employeeId).toUpperCase() },
        { email: String(employeeId).toLowerCase() },
        { name: new RegExp(`^${String(employeeId)}$`, 'i') }
      ]
    });
  }

  const targetEmpId = empDoc ? empDoc._id : (mongoose.Types.ObjectId.isValid(employeeId) ? employeeId : null);
  const targetEmpCode = empDoc ? empDoc.employeeCode : String(employeeId);
  const targetEmpName = empDoc ? empDoc.name : 'Employee';

  // Build match query for Attendance record without invalid ObjectId casting
  const matchOr = [
    { employeeId: String(targetEmpCode) },
    { employeeId: String(employeeId) },
    { employeeCode: String(targetEmpCode) }
  ];
  if (targetEmpId) {
    matchOr.unshift({ employee: targetEmpId });
  }

  let attRecord = await Attendance.findOne({
    $or: matchOr,
    date: targetDate
  });

  if (attRecord) {
    const todayMidnight = new Date();
    todayMidnight.setHours(0, 0, 0, 0);
    const todayMidnightMs = todayMidnight.getTime();

    let updatedSessions = Array.isArray(attRecord.punchSessions) ? [...attRecord.punchSessions] : [];
    const lastSessionOut = updatedSessions.length > 0
      ? Math.max(...updatedSessions.map(s => Number(s.outTimestamp || s.inTimestamp || 0)))
      : 0;

    let sessStartTs = Number(attRecord.currentSessionStartTimestamp);
    if (!sessStartTs || sessStartTs < todayMidnightMs) {
      if (lastSessionOut > 0) {
        sessStartTs = lastSessionOut;
      } else {
        sessStartTs = Number(attRecord.clockInTimestamp) || (todayMidnightMs + parseTimeStringToSeconds(attRecord.clockInTime || nowStr) * 1000);
      }
    }
    if (lastSessionOut > 0 && sessStartTs < lastSessionOut) {
      sessStartTs = lastSessionOut;
    }
    sessStartTs = Math.max(sessStartTs, todayMidnightMs);

    const grossSessionSecs = Math.max(0, Math.floor((nowTs - sessStartTs) / 1000));
    if (grossSessionSecs > 0 && sessStartTs < nowTs) {
      const sessInStr = attRecord.clockInTime || nowStr;
      const newSession = {
        id: `sess_${nowTs}`,
        sessionNumber: updatedSessions.length + 1,
        inTime: sessInStr,
        outTime: nowStr,
        inTimestamp: sessStartTs,
        outTimestamp: nowTs,
        durationSeconds: grossSessionSecs,
        durationText: `${Math.floor(grossSessionSecs / 3600)}h ${Math.floor((grossSessionSecs % 3600) / 60)}m`
      };
      updatedSessions.push(newSession);
    }

    const sessionsSum = updatedSessions.reduce((acc, s) => acc + (Number(s.durationSeconds) || 0), 0);
    const finalWorkSecs = Math.max(Number(attRecord.workSeconds) || 0, sessionsSum);
    const finalWorkHours = +(finalWorkSecs / 3600).toFixed(2);

    attRecord.clockOutTime = nowStr;
    attRecord.clockOutTimestamp = nowTs;
    attRecord.isClockedIn = false;
    attRecord.isOnBreak = false;
    attRecord.workSeconds = finalWorkSecs;
    attRecord.totalWorkingHours = finalWorkHours;
    attRecord.punchSessions = updatedSessions;
    let policyCfg = null;
    try {
      const CompanySettings = require('../../settings/models/CompanySettings');
      policyCfg = await CompanySettings.findOne().lean();
    } catch (_) {}
    const halfDayThreshold = policyCfg?.halfDayThresholdHours !== undefined ? Number(policyCfg.halfDayThresholdHours) : 4.5;
    const standardWorkHours = policyCfg?.standardWorkHours !== undefined ? Number(policyCfg.standardWorkHours) : 9;
    const minOtMins = policyCfg?.minOvertimeMinutes !== undefined ? Number(policyCfg.minOvertimeMinutes) : 0;

    if (finalWorkHours > 0 && finalWorkHours < halfDayThreshold && !['on_leave', 'holiday', 'day_off'].includes(attRecord.status)) {
      attRecord.status = 'half_day';
    } else if (finalWorkHours >= halfDayThreshold && attRecord.status === 'half_day') {
      // If employee arrived late after grace period, half_day status is preserved
      if (!attRecord.isLate) {
        attRecord.status = 'present';
      }
    }
    const rawOtMins = Math.max(0, Math.round((finalWorkHours - standardWorkHours) * 60));
    if (rawOtMins > 0 && rawOtMins >= minOtMins) {
      attRecord.overtimeHours = +(rawOtMins / 60).toFixed(2);
      attRecord.overtimeSeconds = Math.round(attRecord.overtimeHours * 3600);
    }
    attRecord.notes = `Manual Clock-Out by Admin ${adminName}: "${noteText}"`;
    attRecord.markedBy = adminName;
    await attRecord.save();
  } else {
    attRecord = await Attendance.create({
      employee: targetEmpId || new mongoose.Types.ObjectId(),
      employeeName: targetEmpName,
      employeeCode: targetEmpCode,
      employeeRole: empDoc ? empDoc.role : 'Team Member',
      date: targetDate,
      status: 'present',
      clockInTime: nowStr,
      workSeconds: 0,
      totalWorkingHours: 0,
      clockOutTime: nowStr,
      clockOutTimestamp: nowTs,
      isClockedIn: false,
      isOnBreak: false,
      markedBy: adminName,
      notes: `Manual Clock-Out by Admin ${adminName}: "${noteText}"`
    });
  }

  // Create official Audit Trail record
  const auditEntry = new AttendanceAudit({
    employeeId: String(targetEmpCode || employeeId),
    employeeName: targetEmpName,
    employeeCode: targetEmpCode,
    date: targetDate,
    timeFormatted: nowStr,
    type: 'admin_force_clock_out',
    action: 'Admin Force Clock-Out',
    actor: 'admin',
    actorId: String(adminId),
    actorName: adminName,
    isAdminOverride: true,
    adminId: String(adminId),
    adminName,
    auditNote: noteText,
    details: `Administrator ${adminName} [ID: ${adminId}] manually forced shift clock-out. Reason: "${noteText}"`
  });

  // Automatically pause any running task in MongoDB for this employee
  try {
    const taskMatch = [
      { assignedToId: String(employeeId) },
      { assignedToId: String(targetEmpCode) },
      { assignedToIds: String(employeeId) },
      { assignedToIds: String(targetEmpCode) },
      { activeUserId: String(employeeId) },
      { activeUserId: String(targetEmpCode) }
    ];
    if (targetEmpId) {
      taskMatch.push({ assignedTo: targetEmpId });
    }
    const runningTasks = await Task.find({
      timerRunning: true,
      $or: taskMatch
    });
    for (const rt of runningTasks) {
      let currentSecs = (rt.accumulatedSeconds !== undefined && rt.accumulatedSeconds !== null)
        ? Number(rt.accumulatedSeconds)
        : (Number(rt.timerSeconds) || 0);
      if (rt.startedAt) {
        currentSecs += Math.max(0, Math.floor((Date.now() - Number(rt.startedAt)) / 1000));
      }
      rt.timerRunning = false;
      rt.startedAt = null;
      rt.accumulatedSeconds = currentSecs;
      rt.timerSeconds = currentSecs;
      await rt.save();
    }
  } catch (taskErr) {
    console.warn('Failed to auto-pause tasks during force clock-out:', taskErr);
  }

  try {
    await auditEntry.save();
  } catch (auditErr) {
    console.warn('Could not save auditEntry in forceClockOut:', auditErr);
  }

  // Update live telemetry cache immediately so Live Operations reflects clock-out with 0ms delay
  try {
    const outPayload = {
      employeeId: String(targetEmpId),
      employeeCode: String(targetEmpCode || '').toUpperCase(),
      employeeName: targetEmpName,
      date: targetDate,
      isClockedIn: false,
      isClockedOut: true,
      isOnBreak: false,
      clockInTime: attRecord?.clockInTime || null,
      clockOutTime: nowStr,
      clockOutTimestamp: nowTs,
      workSeconds: Number(attRecord?.workSeconds) || 0,
      activeTask: null,
      lastHeartbeatAt: Date.now()
    };
    if (targetEmpId) liveTelemetryCache.set(String(targetEmpId), outPayload);
    if (targetEmpCode) {
      liveTelemetryCache.set(String(targetEmpCode).toUpperCase(), outPayload);
      liveTelemetryCache.set(String(targetEmpCode).toLowerCase(), outPayload);
    }
    if (targetEmpName) liveTelemetryCache.set(`name_${String(targetEmpName).trim().toLowerCase()}`, outPayload);
  } catch (_) {}

  try {
    const { emitToAll, emitToUser } = require('../../../shared/socket/socketManager');
    emitToAll('attendance:force_clock_out', { employeeId: String(targetEmpId), employeeCode: targetEmpCode, adminName, clockOutTime: nowStr, clockOutTimestamp: nowTs, workSeconds: Number(attRecord?.workSeconds) || 0 });
    emitToUser(String(targetEmpId), 'attendance:force_clock_out', { employeeId: String(targetEmpId), employeeCode: targetEmpCode, adminName, clockOutTime: nowStr, clockOutTimestamp: nowTs, workSeconds: Number(attRecord?.workSeconds) || 0 });
    if (targetEmpCode) emitToUser(String(targetEmpCode), 'attendance:force_clock_out', { employeeId: String(targetEmpId), employeeCode: targetEmpCode, adminName, clockOutTime: nowStr, clockOutTimestamp: nowTs, workSeconds: Number(attRecord?.workSeconds) || 0 });
    emitToAll('attendance:audit:created', auditEntry);
  } catch (_) {}

  res.status(200).json({
    success: true,
    message: `Shift forcefully clocked out by Admin ${adminName}`,
    data: { attendance: attRecord, audit: auditEntry }
  });
});

// ─── GET /api/attendance/overtime ─────────────────────────────────────────────
const getOvertimeRequests = asyncHandler(async (req, res) => {
  const otFilter = {
    $or: [
      { overtimeSeconds: { $gt: 0 } },
      { overtimeHours: { $gt: 0 } },
      { overtimeStatus: 'auto_recorded' }
    ]
  };

  // Strict server-side scoping: non-privileged employees ONLY see their own overtime records
  const u = req.user;
  const canViewAll = Boolean(
    u && (
      u.isAdmin ||
      u.isDelegatedAdmin ||
      u.role === 'admin' ||
      u.role === 'hr' ||
      u.systemRole === 'admin' ||
      u.permissions?.allAccess ||
      u.permissions?.viewAllAttendance ||
      u.permissions?.liveOperations ||
      u.permissions?.teamoperations
    )
  );

  let query = otFilter;
  if (!canViewAll && u) {
    const myId = u.id || u._id;
    const myCode = u.employeeCode ? String(u.employeeCode).toUpperCase() : '';
    const selfConditions = [];
    if (myId && mongoose.Types.ObjectId.isValid(myId)) selfConditions.push({ employee: myId });
    if (myId) selfConditions.push({ employeeId: String(myId) });
    if (myCode) selfConditions.push({ employeeCode: myCode });
    if (selfConditions.length > 0) {
      query = { $and: [otFilter, { $or: selfConditions }] };
    }
  }

  const records = await Attendance.find(query).sort({ date: -1, updatedAt: -1 });
  res.json({ success: true, count: records.length, data: records });
});

// ─── POST /api/attendance/overtime ────────────────────────────────────────────
// Directly record / add overtime without any approval required
const requestOvertime = asyncHandler(async (req, res) => {
  const { employeeId, employeeCode, employeeName, date, overtimeHours, overtimeSeconds, overtimeReason, overtimeTasks } = req.body;
  const targetDate = date || getIstDateString();

  const mongoose = require('mongoose');
  let attRecord = await Attendance.findOne({
    date: targetDate,
    $or: [
      { employeeCode: employeeCode ? String(employeeCode).toUpperCase() : undefined },
      { employeeId: String(employeeId) },
      mongoose.Types.ObjectId.isValid(employeeId) ? { employee: employeeId } : null
    ].filter(Boolean)
  });

  const finalOtSecs = Number(overtimeSeconds) || Math.round((Number(overtimeHours) || 0) * 3600);
  const finalOtHrs = +(finalOtSecs / 3600).toFixed(2);

  if (attRecord) {
    attRecord.overtimeHours = finalOtHrs;
    attRecord.overtimeSeconds = finalOtSecs;
    attRecord.overtimeStatus = 'auto_recorded';
    attRecord.overtimeReason = overtimeReason || 'Directly logged overtime';
    attRecord.overtimeTasks = overtimeTasks || [];
    await attRecord.save();
  }

  // Create audit log
  try {
    const auditEntry = new AttendanceAudit({
      employee: attRecord?.employee || employeeId,
      employeeName: employeeName || 'Employee',
      employeeCode: employeeCode || '',
      type: 'overtime_recorded',
      action: 'overtime_auto_added',
      date: targetDate,
      time: getIstTimeString(),
      performedBy: employeeName || req.user?.name || 'User',
      note: `Overtime of ${finalOtHrs}h directly added: ${overtimeReason || 'Worked outside shift hours'}`
    });
    await auditEntry.save();
  } catch (_) {}

  res.json({ success: true, message: 'Overtime directly added', data: attRecord });
});

// ─── PUT /api/attendance/overtime/:id/status ──────────────────────────────────
// Overtime does not require approval; auto-confirmed directly
const updateOvertimeStatus = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const attRecord = await Attendance.findById(id);
  if (!attRecord) {
    return res.status(404).json({ success: false, message: 'Attendance record not found' });
  }

  attRecord.overtimeStatus = 'auto_recorded';
  await attRecord.save();
  res.json({ success: true, message: 'Overtime directly added and confirmed', data: attRecord });
});

// ─── POST /api/attendance/heartbeat ──────────────────────────────────────────
// Lightweight telemetry pulse sent by employee client while shift or task is active
const updateLiveHeartbeat = asyncHandler(async (req, res) => {
  const {
    employeeId,
    employeeCode,
    isClockedIn,
    clockInTime,
    clockInTimestamp,
    currentSessionStartTimestamp,
    workSeconds,
    breakSeconds,
    isOnBreak,
    breakType,
    breakStartTimestamp,
    activeTask,
    taskOnly
  } = req.body;

  const mongoose = require('mongoose');
  const Employee = require('../models/Employee');

  const rawId = String(employeeId || req.user?.id || req.user?._id || '').trim();
  const rawCode = String(employeeCode || '').trim();
  const today = req.body.date || getIstDateString();

  if (!rawId && !rawCode) {
    return res.status(400).json({ success: false, message: 'employeeId or employeeCode is required' });
  }

  // Always resolve canonical Employee document so we never write an ObjectId as employeeCode
  // or write the actor's name onto another employee's attendance record!
  let empDoc = null;
  try {
    if (rawId && mongoose.Types.ObjectId.isValid(rawId)) {
      empDoc = await Employee.findById(rawId).select('_id employeeCode name').lean();
    }
    if (!empDoc && rawCode && !mongoose.Types.ObjectId.isValid(rawCode)) {
      empDoc = await Employee.findOne({ employeeCode: rawCode.toUpperCase() }).select('_id employeeCode name').lean();
    }
    if (!empDoc && rawId && !mongoose.Types.ObjectId.isValid(rawId)) {
      empDoc = await Employee.findOne({ employeeCode: rawId.toUpperCase() }).select('_id employeeCode name').lean();
    }
  } catch (_) {}

  const targetId = empDoc ? String(empDoc._id) : rawId;
  const targetCode = empDoc
    ? String(empDoc.employeeCode || '').trim().toUpperCase()
    : (rawCode && !mongoose.Types.ObjectId.isValid(rawCode) ? rawCode.toUpperCase() : String(req.user?.employeeCode || '').trim().toUpperCase());
  const targetName = empDoc
    ? empDoc.name
    : (req.body.employeeName || req.user?.name || '');

  // Look up existing telemetry / attendance so partial updates (like task start/pause) NEVER wipe workSeconds to 0!
  let existing = (targetCode && liveTelemetryCache.get(targetCode)) ||
    (targetId && liveTelemetryCache.get(targetId)) ||
    null;

  if (!existing || existing.date !== today) {
    try {
      const orLookup = [];
      if (targetId && mongoose.Types.ObjectId.isValid(targetId)) orLookup.push({ employee: targetId });
      if (targetCode) orLookup.push({ employeeCode: targetCode });
      if (orLookup.length > 0) {
        const dbAtt = await Attendance.findOne({ date: today, $or: orLookup }).lean();
        if (dbAtt) {
          existing = {
            employeeId: targetId,
            employeeCode: targetCode || String(dbAtt.employeeCode || '').toUpperCase(),
            employeeName: targetName || dbAtt.employeeName || '',
            date: today,
            isClockedIn: Boolean(dbAtt.isClockedIn && !dbAtt.clockOutTime),
            clockInTime: dbAtt.clockInTime || dbAtt.clockIn || null,
            clockInTimestamp: dbAtt.clockInTimestamp ? Number(dbAtt.clockInTimestamp) : null,
            currentSessionStartTimestamp: dbAtt.currentSessionStartTimestamp ? Number(dbAtt.currentSessionStartTimestamp) : null,
            workSeconds: Number(dbAtt.workSeconds) || 0,
            overtimeSeconds: Number(dbAtt.overtimeSeconds) || 0,
            isOnBreak: Boolean(dbAtt.isOnBreak),
            breakType: dbAtt.breakType || null,
            breakStartTimestamp: dbAtt.breakStartTimestamp ? Number(dbAtt.breakStartTimestamp) : null,
            activeTask: dbAtt.activeTask || null,
            lastHeartbeatAt: dbAtt.lastHeartbeatAt || Date.now()
          };
        }
      }
    } catch (_) {}
  }

  // STRICT GUARD: If no today record exists in cache or DB, but the client explicitly sends
  // an active clock-in with valid timestamp/time, auto-heal and persist to MongoDB Atlas!
  const hasExistingTodayRecord = Boolean(existing && existing.date === today && (existing.clockInTime || existing.clockInTimestamp));
  if (!hasExistingTodayRecord) {
    const isExplicitlyWorking = req.body.isClockedIn && (req.body.clockInTime || req.body.clockInTimestamp);
    if (isExplicitlyWorking) {
      const inStr = req.body.clockInTime || getIstTimeString();
      const inTs = req.body.clockInTimestamp ? Number(req.body.clockInTimestamp) : Date.now();
      const sessStart = req.body.currentSessionStartTimestamp ? Number(req.body.currentSessionStartTimestamp) : inTs;
      const initialWork = Number(req.body.workSeconds) || 0;

      try {
        const orUpsert = [];
        if (targetId && mongoose.Types.ObjectId.isValid(targetId)) orUpsert.push({ employee: targetId });
        if (targetCode) orUpsert.push({ employeeCode: targetCode });

        if (orUpsert.length > 0) {
          let initialStatus = 'present';
          let initialIsLate = false;
          let initialLateMins = 0;
          try {
            const CompanySettings = require('../../settings/models/CompanySettings');
            const cCfg = await CompanySettings.findOne().lean();
            const sStart = cCfg?.shiftStartTime || '10:00 AM';
            const gMins = cCfg?.gracePeriodMinutes !== undefined ? Number(cCfg.gracePeriodMinutes) : 15;
            const startSecs = parseTimeStringToSeconds(sStart);
            const graceSecs = startSecs + (gMins * 60);
            const inSecs = parseTimeStringToSeconds(inStr);
            if (inSecs > graceSecs) {
              initialIsLate = true;
              initialLateMins = Math.floor((inSecs - startSecs) / 60);
              initialStatus = 'half_day';
            }
          } catch (_) {}

          const autoHealed = await Attendance.findOneAndUpdate(
            { date: today, $or: orUpsert },
            {
              $setOnInsert: {
                employee: targetId,
                employeeName: targetName,
                employeeCode: targetCode,
                date: today,
                status: initialStatus,
                clockInTime: inStr,
                clockInTimestamp: inTs,
                currentSessionStartTimestamp: sessStart,
                totalWorkingHours: +(initialWork / 3600).toFixed(2),
                isLate: initialIsLate,
                lateByMinutes: initialLateMins
              },
              $set: {
                isClockedIn: true,
                clockOutTime: null,
                clockOutTimestamp: null,
                workSeconds: initialWork,
                isOnBreak: Boolean(req.body.isOnBreak),
                breakType: req.body.breakType || null,
                lastHeartbeatAt: Date.now()
              }
            },
            { new: true, upsert: true, runValidators: true }
          );

          existing = {
            employeeId: targetId,
            employeeCode: targetCode,
            employeeName: targetName,
            date: today,
            status: 'present',
            isClockedIn: true,
            clockInTime: inStr,
            clockInTimestamp: inTs,
            currentSessionStartTimestamp: sessStart,
            workSeconds: initialWork,
            isOnBreak: Boolean(req.body.isOnBreak),
            breakType: req.body.breakType || null,
            lastHeartbeatAt: Date.now()
          };

          try {
            const { emitToAll } = require('../../../shared/socket/socketManager');
            emitToAll('attendance:update', autoHealed);
          } catch (_) {}
        }
      } catch (autoErr) {
        console.warn('Auto-healing clock-in in heartbeat error:', autoErr.message);
      }
    } else {
      return res.json({ success: true, ignored: true, reason: 'No active clock-in record for today', timestamp: Date.now() });
    }
  }

  // If cached/DB record shows employee already clocked out, verify DB before accepting any stale isClockedIn: true pulse
  const hasExplicitClockIn = 'isClockedIn' in req.body && isClockedIn !== undefined && !taskOnly;
  if (!existing.isClockedIn && existing.clockOutTime && hasExplicitClockIn && Boolean(isClockedIn)) {
    try {
      const orCheck = [];
      if (targetId && mongoose.Types.ObjectId.isValid(targetId)) orCheck.push({ employee: targetId });
      if (targetCode) orCheck.push({ employeeCode: targetCode });
      const freshDb = orCheck.length > 0 ? await Attendance.findOne({ date: today, $or: orCheck }).lean() : null;
      if (!freshDb || !freshDb.isClockedIn || freshDb.clockOutTime) {
        return res.json({ success: true, ignored: true, reason: 'Shift already clocked out', timestamp: Date.now() });
      }
      existing.isClockedIn = true;
      existing.clockOutTime = null;
    } catch (_) {
      return res.json({ success: true, ignored: true, reason: 'Shift already clocked out', timestamp: Date.now() });
    }
  }

  const hasExplicitWorkSecs = 'workSeconds' in req.body && workSeconds !== undefined && workSeconds !== null;
  const hasExplicitBreak = 'isOnBreak' in req.body && isOnBreak !== undefined;
  const hasExplicitActiveTask = 'activeTask' in req.body;

  const resolvedClockedIn = hasExplicitClockIn
    ? Boolean(isClockedIn)
    : Boolean(existing?.isClockedIn);

  // If taskOnly heartbeat arrives for an employee who is NOT clocked in today, NEVER ghost-clock-in!
  const existingWorkSecs = Number(existing?.workSeconds) || 0;
  let resolvedWorkSecs = existingWorkSecs;
  if (hasExplicitWorkSecs) {
    const incomingSecs = Math.max(0, Number(workSeconds) || 0);
    // When actively clocked in across multiple browsers, NEVER let a lagging tab pull workSeconds backwards!
    resolvedWorkSecs = resolvedClockedIn
      ? Math.max(existingWorkSecs, incomingSecs)
      : incomingSecs;
  } else if (resolvedClockedIn && !existing?.isOnBreak && existing?.lastHeartbeatAt) {
    // Advance cached workSeconds smoothly while receiving a task-only pulse so working time never drops to 00:00
    const delta = Math.min(120, Math.max(0, Math.floor((Date.now() - Number(existing.lastHeartbeatAt)) / 1000)));
    resolvedWorkSecs = existingWorkSecs + delta;
  }

  const hasExplicitOvertime = 'overtimeSeconds' in req.body && req.body.overtimeSeconds !== undefined && req.body.overtimeSeconds !== null;
  const existingOvertimeSecs = Number(existing?.overtimeSeconds) || 0;
  const resolvedOvertimeSecs = hasExplicitOvertime
    ? Math.max(existingOvertimeSecs, Math.max(0, Number(req.body.overtimeSeconds) || 0))
    : existingOvertimeSecs;

  const hasExplicitBreakSecs = 'breakSeconds' in req.body && breakSeconds !== undefined && breakSeconds !== null;
  const resolvedBreakSecs = hasExplicitBreakSecs
    ? Number(breakSeconds) || 0
    : (existing?.breakSeconds ? Number(existing.breakSeconds) : 0);

  const todayMidnight = new Date();
  todayMidnight.setHours(0, 0, 0, 0);
  const todayMidnightMs = todayMidnight.getTime();

  // Immutable Earliest First Clock-In: ALWAYS preserve the earliest valid clockInTimestamp and clockInTime!
  const candInTs = [
    existing?.clockInTimestamp ? Number(existing.clockInTimestamp) : 0,
    clockInTimestamp ? Number(clockInTimestamp) : 0
  ].filter(ts => ts >= todayMidnightMs);
  const resolvedClockInTs = candInTs.length > 0 ? Math.min(...candInTs) : (existing?.clockInTimestamp || (clockInTimestamp ? Number(clockInTimestamp) : null));

  let resolvedClockInTime = existing?.clockInTime || clockInTime || null;
  if (existing?.clockInTime && clockInTime && existing.clockInTime !== clockInTime) {
    const exSec = parseTimeStringToSeconds(existing.clockInTime);
    const reqSec = parseTimeStringToSeconds(clockInTime);
    if (reqSec > 0 && (exSec === 0 || reqSec < exSec)) {
      resolvedClockInTime = clockInTime;
    }
  }

  const payload = {
    employeeId: targetId,
    employeeCode: targetCode,
    employeeName: targetName || existing?.employeeName || '',
    date: today,
    isClockedIn: resolvedClockedIn,
    clockInTime: resolvedClockInTime,
    clockInTimestamp: resolvedClockInTs,
    currentSessionStartTimestamp: currentSessionStartTimestamp ? Number(currentSessionStartTimestamp) : (existing?.currentSessionStartTimestamp || null),
    workSeconds: resolvedWorkSecs,
    breakSeconds: resolvedBreakSecs,
    overtimeSeconds: resolvedOvertimeSecs,
    overtimeHours: +(resolvedOvertimeSecs / 3600).toFixed(2),
    overtimeStatus: resolvedOvertimeSecs > 0 ? 'auto_recorded' : (existing?.overtimeStatus || 'none'),
    isOnBreak: hasExplicitBreak ? Boolean(isOnBreak) : Boolean(existing?.isOnBreak),
    breakType: breakType !== undefined ? (breakType || null) : (existing?.breakType || null),
    breakStartTimestamp: hasExplicitBreak && !isOnBreak
      ? null
      : (breakStartTimestamp ? Number(breakStartTimestamp) : (existing?.breakStartTimestamp || null)),
    activeTask: hasExplicitActiveTask ? (activeTask || null) : (existing?.activeTask || null),
    clockOutTime: resolvedClockedIn ? null : (req.body.clockOutTime || existing?.clockOutTime || null),
    lastHeartbeatAt: Date.now()
  };

  // Update in-memory telemetry cache across canonical keys
  const cacheKey = targetCode || targetId;
  liveTelemetryCache.set(cacheKey, payload);
  if (targetId) liveTelemetryCache.set(String(targetId), payload);
  if (targetCode) {
    liveTelemetryCache.set(String(targetCode).toUpperCase(), payload);
    liveTelemetryCache.set(String(targetCode).toLowerCase(), payload);
  }
  if (payload.employeeName) {
    liveTelemetryCache.set(`name_${String(payload.employeeName).trim().toLowerCase()}`, payload);
  }

  // Background persist in MongoDB Atlas (STRICTLY upsert: false — heartbeats NEVER create new attendance docs!)
  try {
    const updateObj = {
      lastHeartbeatAt: payload.lastHeartbeatAt
    };
    if (hasExplicitClockIn) updateObj.isClockedIn = payload.isClockedIn;
    if (hasExplicitWorkSecs || resolvedWorkSecs > 0) {
      updateObj.workSeconds = payload.workSeconds;
      updateObj.totalWorkingHours = +(payload.workSeconds / 3600).toFixed(2);
    }
    if (resolvedOvertimeSecs > 0) {
      updateObj.overtimeSeconds = resolvedOvertimeSecs;
      updateObj.overtimeHours = +(resolvedOvertimeSecs / 3600).toFixed(2);
      updateObj.overtimeStatus = 'auto_recorded';
      updateObj.overtimeReason = 'Auto-tracked (outside company shift hours)';
    }
    if (hasExplicitBreak) {
      updateObj.isOnBreak = payload.isOnBreak;
      if (!payload.isOnBreak) {
        updateObj.breakStartTimestamp = null;
      }
    }
    if (breakType !== undefined) updateObj.breakType = payload.breakType;
    if (hasExplicitBreakSecs || resolvedBreakSecs > 0) updateObj.breakSeconds = resolvedBreakSecs;
    if (hasExplicitActiveTask) updateObj.activeTask = payload.activeTask;
    if (payload.currentSessionStartTimestamp) updateObj.currentSessionStartTimestamp = payload.currentSessionStartTimestamp;
    if (payload.breakStartTimestamp) updateObj.breakStartTimestamp = payload.breakStartTimestamp;
    if (targetCode) updateObj.employeeCode = targetCode;
    if (targetName) updateObj.employeeName = targetName;

    const orClauses = [];
    if (targetId && mongoose.Types.ObjectId.isValid(targetId)) orClauses.push({ employee: targetId });
    if (targetCode) orClauses.push({ employeeCode: targetCode });

    if (orClauses.length > 0) {
      Attendance.findOneAndUpdate(
        { date: today, $or: orClauses },
        { $set: updateObj },
        { new: true, upsert: false }
      ).catch(e => console.warn('[heartbeat] DB update notice:', e.message));
    }

    // Instant Socket.IO broadcast of complete telemetry to all connected Live Operations dashboards
    try {
      const { emitToAll } = require('../../../shared/socket/socketManager');
      emitToAll('attendance:telemetry', payload);
    } catch (_) {}
  } catch (_) {}

  res.json({ success: true, timestamp: Date.now() });
});

// ─── GET /api/attendance/live-telemetry ────────────────────────────────────────
// Returns live status of all active employees for Live Operations & Admin Dashboard
const getLiveTelemetry = asyncHandler(async (req, res) => {
  const today = req.query.date || getIstDateString();
  const now = Date.now();

  // Load all today's attendance records from MongoDB
  const query = { date: today };
  const records = await Attendance.find(query).lean();

  const telemetryMap = {};

  records.forEach(r => {
    const code = String(r.employeeCode || '').trim().toUpperCase();
    const id = String(r.employee?._id || r.employee || r._id);
    const key = code || id;

    const inTs = Number(r.clockInTimestamp || 0);
    const sessStart = Number(r.currentSessionStartTimestamp || inTs);
    const isClockedIn = Boolean(r.isClockedIn && !r.clockOutTime);
    const isClockedOut = Boolean(r.clockOutTime || r.clockOut);
    const isOnBreak = Boolean(r.isOnBreak);

    let liveWorkSecs = Number(r.workSeconds) || 0;
    const effectiveStartTs = sessStart > 0 ? sessStart : inTs;
    const breakSecs = Number(r.breakSeconds) || 0;
    const pastSessionsSecs = Array.isArray(r.punchSessions)
      ? r.punchSessions.reduce((sum, s) => sum + (Number(s?.durationSeconds) || 0), 0)
      : 0;
    if (isClockedIn && !isOnBreak) {
      const maxPossibleGross = inTs > 0 ? Math.max(0, Math.floor((now - inTs) / 1000)) : 14 * 3600;
      // Wall-clock SSOT: compute exact elapsed time since shift/session start minus breaks so stale/throttled heartbeats NEVER fall behind Header!
      let wallClockSecs = 0;
      if (inTs > 0 && inTs <= now) {
        wallClockSecs = Math.max(0, Math.floor((now - inTs) / 1000) - breakSecs);
      } else if (effectiveStartTs > 0 && effectiveStartTs <= now) {
        wallClockSecs = pastSessionsSecs + Math.max(0, Math.floor((now - effectiveStartTs) / 1000) - breakSecs);
      }
      if (r.lastHeartbeatAt && Number(r.lastHeartbeatAt) <= now && liveWorkSecs > 0) {
        const elapsedSinceHeartbeat = Math.max(0, Math.floor((now - Number(r.lastHeartbeatAt)) / 1000));
        liveWorkSecs = Math.min(Math.max(liveWorkSecs + elapsedSinceHeartbeat, wallClockSecs), maxPossibleGross);
      } else {
        liveWorkSecs = Math.min(Math.max(liveWorkSecs, wallClockSecs), maxPossibleGross);
      }
    }

    let runningTask = r.activeTask || null;
    if (runningTask && runningTask.timerRunning === true && runningTask.startedAt && isClockedIn && !isOnBreak) {
      const taskStart = Number(runningTask.startedAt);
      const elapsedTask = Math.max(0, Math.floor((now - taskStart) / 1000));
      const accum = Number(runningTask.accumulatedTodaySeconds ?? runningTask.todayWorkSeconds ?? 0);
      runningTask = {
        ...runningTask,
        accumulatedTodaySeconds: accum,
        liveTaskSecs: Math.min(accum + elapsedTask, 14 * 3600),
        timerRunning: true
      };
    } else if (runningTask && runningTask.timerRunning === false) {
      const frozenToday = Number(runningTask.accumulatedTodaySeconds ?? runningTask.todayWorkSeconds ?? 0);
      runningTask = {
        ...runningTask,
        startedAt: null,
        accumulatedTodaySeconds: frozenToday,
        todayWorkSeconds: frozenToday,
        liveTaskSecs: frozenToday,
        timerRunning: false
      };
    }

    // Shift working time can NEVER be lower than actual task work performed today!
    const taskFloorSecs = Number(runningTask?.liveTaskSecs || runningTask?.accumulatedTodaySeconds || 0);
    if (taskFloorSecs > 0 && isClockedIn && !isOnBreak) {
      liveWorkSecs = Math.max(liveWorkSecs, taskFloorSecs);
    }

    const state = {
      employeeId: id,
      employeeCode: code,
      employeeName: r.employeeName,
      date: r.date,
      status: r.status,
      isClockedIn,
      isClockedOut,
      isOnBreak,
      breakType: r.breakType || null,
      breakStartTimestamp: r.breakStartTimestamp ? Number(r.breakStartTimestamp) : null,
      currentBreakSeconds: (isOnBreak && r.breakStartTimestamp && Number(r.breakStartTimestamp) <= now)
        ? Math.max(0, Math.floor((now - Number(r.breakStartTimestamp)) / 1000))
        : 0,
      clockInTime: r.clockInTime || r.clockIn || null,
      clockInTimestamp: inTs,
      clockOutTime: r.clockOutTimestamp ? getIstTimeString(new Date(Number(r.clockOutTimestamp))) : (r.clockOutTime || r.clockOut || null),
      clockOutTimestamp: r.clockOutTimestamp ? Number(r.clockOutTimestamp) : null,
      currentSessionStartTimestamp: sessStart,
      breakSeconds: breakSecs,
      punchSessions: Array.isArray(r.punchSessions) ? r.punchSessions : [],
      workSeconds: liveWorkSecs,
      totalWorkingHours: +(liveWorkSecs / 3600).toFixed(2),
      overtimeSeconds: Number(r.overtimeSeconds) || 0,
      overtimeHours: Number(r.overtimeHours) || +((Number(r.overtimeSeconds) || 0) / 3600).toFixed(2),
      overtimeStatus: r.overtimeStatus || 'none',
      activeTask: runningTask,
      lastHeartbeatAt: r.lastHeartbeatAt || now
    };

    telemetryMap[key] = state;
    if (code) {
      telemetryMap[code] = state;
      telemetryMap[code.toLowerCase()] = state;
    }
    if (id) telemetryMap[id] = state;
    if (r.employeeName) {
      telemetryMap[`name_${String(r.employeeName).trim().toLowerCase()}`] = state;
    }
  });

  // Merge in-memory live telemetry cache (captures real-time updates from active browsers)
  for (const [cKey, cVal] of liveTelemetryCache.entries()) {
    if (cVal && cVal.date === today) {
      const cCode = String(cVal.employeeCode || '').trim().toUpperCase();
      const cId = String(cVal.employeeId || '');
      const existing = telemetryMap[cCode] || telemetryMap[cId] || telemetryMap[cKey];

      let taskMerged = ('activeTask' in cVal) ? cVal.activeTask : (existing?.activeTask || null);
      if (taskMerged && taskMerged.timerRunning === true && taskMerged.startedAt && cVal.isClockedIn && !cVal.isOnBreak) {
        const taskStart = Number(taskMerged.startedAt);
        const elapsedTask = Math.max(0, Math.floor((now - taskStart) / 1000));
        const accum = Number(taskMerged.accumulatedTodaySeconds ?? taskMerged.todayWorkSeconds ?? 0);
        taskMerged = {
          ...taskMerged,
          accumulatedTodaySeconds: accum,
          liveTaskSecs: Math.min(accum + elapsedTask, 14 * 3600),
          timerRunning: true
        };
      } else if (taskMerged && taskMerged.timerRunning === false) {
        const frozenToday = Number(taskMerged.accumulatedTodaySeconds ?? taskMerged.todayWorkSeconds ?? 0);
        taskMerged = {
          ...taskMerged,
          startedAt: null,
          accumulatedTodaySeconds: frozenToday,
          todayWorkSeconds: frozenToday,
          liveTaskSecs: frozenToday,
          timerRunning: false
        };
      }

      const mergedClockInTs = Number(cVal.clockInTimestamp || existing?.clockInTimestamp || 0);
      const mergedSessStartTs = Number(cVal.currentSessionStartTimestamp || existing?.currentSessionStartTimestamp || mergedClockInTs || 0);
      const dbExplicitlyClockedOut = Boolean(existing && (!existing.isClockedIn || existing.clockOutTime));
      const cacheHasNewerClockIn = Boolean(
        cVal.isClockedIn &&
        cVal.clockInTimestamp &&
        existing?.clockOutTimestamp &&
        Number(cVal.clockInTimestamp) > Number(existing.clockOutTimestamp)
      );
      const mergedIsClockedIn = (dbExplicitlyClockedOut && !cacheHasNewerClockIn)
        ? false
        : Boolean(cVal.isClockedIn);
      if (!mergedIsClockedIn) {
        taskMerged = null;
      }
      const mergedIsOnBreak = mergedIsClockedIn ? Boolean(cVal.isOnBreak) : false;
      const cachedWork = Number(cVal.workSeconds) || 0;
      const dbWork = Number(existing?.workSeconds) || 0;
      const mergedBreakSecs = Math.max(Number(cVal.breakSeconds) || 0, Number(existing?.breakSeconds) || 0);
      const mergedPunchSessions = Array.isArray(existing?.punchSessions) ? existing.punchSessions : [];
      const mergedPastSessionsSecs = mergedPunchSessions.reduce((sum, s) => sum + (Number(s?.durationSeconds) || 0), 0);
      let mergedWorkSecs = mergedIsClockedIn ? Math.max(cachedWork, dbWork) : (cachedWork || dbWork);
      if (mergedIsClockedIn && !mergedIsOnBreak) {
        const maxPossibleGross = mergedClockInTs > 0 ? Math.max(0, Math.floor((now - mergedClockInTs) / 1000)) : 14 * 3600;
        const wallClockMerged = (mergedSessStartTs > 0 && mergedSessStartTs <= now)
          ? mergedPastSessionsSecs + Math.max(0, Math.floor((now - mergedSessStartTs) / 1000) - mergedBreakSecs)
          : 0;
        if (cachedWork >= dbWork && cVal.lastHeartbeatAt && Number(cVal.lastHeartbeatAt) <= now) {
          const elapsedCache = Math.max(0, Math.floor((now - Number(cVal.lastHeartbeatAt)) / 1000));
          mergedWorkSecs = Math.min(Math.max(cachedWork + elapsedCache, wallClockMerged), maxPossibleGross);
        } else {
          mergedWorkSecs = Math.min(Math.max(mergedWorkSecs, wallClockMerged), maxPossibleGross);
        }
      }

      const mergedState = {
        ...(existing || {}),
        employeeId: cId || existing?.employeeId,
        employeeCode: cCode || existing?.employeeCode,
        employeeName: cVal.employeeName || existing?.employeeName,
        date: today,
        status: existing?.status || 'present',
        isClockedIn: mergedIsClockedIn,
        isClockedOut: Boolean(!mergedIsClockedIn && (cVal.clockOutTime || existing?.clockOutTime)),
        isOnBreak: mergedIsOnBreak,
        breakType: cVal.breakType || existing?.breakType || null,
        breakStartTimestamp: mergedIsOnBreak
          ? (cVal.breakStartTimestamp ? Number(cVal.breakStartTimestamp) : (existing?.breakStartTimestamp ? Number(existing.breakStartTimestamp) : null))
          : null,
        currentBreakSeconds: mergedIsOnBreak
          ? Math.max(0, Math.floor((now - Number(cVal.breakStartTimestamp || existing?.breakStartTimestamp || now)) / 1000))
          : 0,
        breakSeconds: mergedBreakSecs,
        clockInTime: cVal.clockInTime || existing?.clockInTime,
        clockInTimestamp: mergedClockInTs || null,
        clockOutTime: cVal.clockOutTime || existing?.clockOutTime,
        clockOutTimestamp: cVal.clockOutTimestamp || existing?.clockOutTimestamp,
        currentSessionStartTimestamp: mergedSessStartTs || null,
        workSeconds: mergedWorkSecs,
        totalWorkingHours: +(mergedWorkSecs / 3600).toFixed(2),
        overtimeSeconds: Math.max(Number(cVal.overtimeSeconds) || 0, Number(existing?.overtimeSeconds) || 0),
        overtimeHours: +(Math.max(Number(cVal.overtimeSeconds) || 0, Number(existing?.overtimeSeconds) || 0) / 3600).toFixed(2),
        overtimeStatus: Math.max(Number(cVal.overtimeSeconds) || 0, Number(existing?.overtimeSeconds) || 0) > 0 ? 'auto_recorded' : (existing?.overtimeStatus || 'none'),
        activeTask: taskMerged,
        lastHeartbeatAt: now
      };

      if (cKey) telemetryMap[cKey] = mergedState;
      if (cCode) {
        telemetryMap[cCode] = mergedState;
        telemetryMap[cCode.toLowerCase()] = mergedState;
      }
      if (cId) telemetryMap[cId] = mergedState;
      const cEmpName = mergedState.employeeName;
      if (cEmpName) {
        telemetryMap[`name_${String(cEmpName).trim().toLowerCase()}`] = mergedState;
      }
    }
  }

  res.json({
    success: true,
    date: today,
    timestamp: now,
    count: Object.keys(telemetryMap).length,
    data: telemetryMap
  });
});

module.exports = {
  autoClosePastDayShifts,
  getMonthlyAttendance,
  getAttendanceSummary,
  getAttendanceByDate,
  markAttendance,
  bulkMarkAttendance,
  deleteAttendance: deleteAttendanceRecord,
  deleteAttendanceRecord,
  getAuditLogs,
  createAuditLog,
  forceClockOut,
  getOvertimeRequests,
  requestOvertime,
  updateOvertimeStatus,
  updateLiveHeartbeat,
  getLiveTelemetry
};
