/**
 * @file companySettingsController.js
 * @description Controller for Company Settings, Foundation Anniversary & Shift Policy in MongoDB Atlas.
 */

const CompanySettings = require('../models/CompanySettings');
const Employee = require('../../hr/models/Employee');
const Attendance = require('../../hr/models/Attendance');
const { getIstDateString } = require('../../../shared/utils/dateUtils');

const getShiftPolicyForDate = (settings, dateStr) => {
  const fallback = {
    shiftStartTime: settings?.shiftStartTime || '10:00 AM',
    shiftEndTime: settings?.shiftEndTime || '07:00 PM',
    standardWorkHours: settings?.standardWorkHours !== undefined ? Number(settings.standardWorkHours) : 9,
    gracePeriodMinutes: settings?.gracePeriodMinutes !== undefined ? Number(settings.gracePeriodMinutes) : 15,
    halfDayThresholdHours: settings?.halfDayThresholdHours !== undefined ? Number(settings.halfDayThresholdHours) : 4.5,
    minOvertimeMinutes: settings?.minOvertimeMinutes !== undefined ? Number(settings.minOvertimeMinutes) : 0
  };
  const history = Array.isArray(settings?.shiftHistory) ? settings.shiftHistory : [];
  if (history.length === 0 || !dateStr) return fallback;

  const sorted = [...history]
    .filter(h => h && h.effectiveFrom)
    .sort((a, b) => String(a.effectiveFrom).localeCompare(String(b.effectiveFrom)));

  let matched = null;
  for (const entry of sorted) {
    if (String(entry.effectiveFrom) <= String(dateStr)) {
      matched = entry;
    }
  }
  if (!matched) return fallback;
  return {
    shiftStartTime: matched.shiftStartTime || fallback.shiftStartTime,
    shiftEndTime: matched.shiftEndTime || fallback.shiftEndTime,
    standardWorkHours: matched.standardWorkHours !== undefined ? Number(matched.standardWorkHours) : fallback.standardWorkHours,
    gracePeriodMinutes: matched.gracePeriodMinutes !== undefined ? Number(matched.gracePeriodMinutes) : fallback.gracePeriodMinutes,
    halfDayThresholdHours: matched.halfDayThresholdHours !== undefined ? Number(matched.halfDayThresholdHours) : fallback.halfDayThresholdHours,
    minOvertimeMinutes: matched.minOvertimeMinutes !== undefined ? Number(matched.minOvertimeMinutes) : fallback.minOvertimeMinutes,
    effectiveFrom: matched.effectiveFrom
  };
};
exports.getShiftPolicyForDate = getShiftPolicyForDate;

const parseTimeStrToSeconds = (timeStr) => {
  if (!timeStr) return 0;
  const cleaned = String(timeStr).trim();
  const isPM = cleaned.toUpperCase().includes('PM');
  const isAM = cleaned.toUpperCase().includes('AM');
  const timePart = cleaned.replace(/AM|PM/gi, '').trim();
  const parts = timePart.split(':').map(Number);
  let h = parts[0] || 0;
  const m = parts[1] || 0;
  const s = parts[2] || 0;
  if (isPM && h < 12) h += 12;
  if (isAM && h === 12) h = 0;
  return h * 3600 + m * 60 + s;
};

exports.getCompanySettings = async (req, res) => {
  try {
    let settings = await CompanySettings.findOne();
    if (!settings) {
      settings = new CompanySettings();
      await settings.save();
    }
    res.json({
      success: true,
      data: settings
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

exports.updateCompanySettings = async (req, res) => {
  try {
    const u = req.user;
    const rawData = { ...(req.body || {}) };
    delete rawData._id;
    delete rawData.__v;
    delete rawData.createdAt;
    delete rawData.updatedAt;

    const payloadKeys = Object.keys(rawData);
    const isPayrollDisbursementOnly = payloadKeys.length === 1 && payloadKeys[0] === 'disbursedPayrollMonths';
    const HR_META_KEYS = new Set(['customDesignations', 'customDepartments', 'promotionHistory']);
    const isHrMetaOnly = payloadKeys.length > 0 && payloadKeys.every(k => HR_META_KEYS.has(k));
    const isRolesOnly = payloadKeys.length > 0 && payloadKeys.every(k => k === 'customRoles' || HR_META_KEYS.has(k));

    const canEditSettings = Boolean(u && (u.isAdmin || u.systemRole === 'admin' || u.isDelegatedAdmin || u.permissions?.manageSettings || u.permissions?.allAccess));
    const canDisbursePayroll = Boolean(canEditSettings || (u && (u.systemRole === 'hr' || u.permissions?.managePayroll)));
    const canManageHrMeta = Boolean(canEditSettings || (u && (u.systemRole === 'hr' || u.permissions?.manageEmployees)));
    const canManageRoles = Boolean(canEditSettings || (u && u.permissions?.grantPermissions));

    if (!(
      canEditSettings ||
      (isPayrollDisbursementOnly && canDisbursePayroll) ||
      (isHrMetaOnly && canManageHrMeta) ||
      (isRolesOnly && canManageRoles)
    )) {
      return res.status(403).json({ success: false, message: 'Access denied: Insufficient permissions to update company settings.' });
    }

    if (Array.isArray(rawData.disbursedPayrollMonths)) {
      rawData.disbursedPayrollMonths = [...new Set(rawData.disbursedPayrollMonths.map(m => String(m || '').trim()).filter(Boolean))];
    }
    if (Array.isArray(rawData.customDesignations)) {
      rawData.customDesignations = [...new Set(rawData.customDesignations.map(v => String(v || '').trim()).filter(Boolean))];
    }
    if (Array.isArray(rawData.customDepartments)) {
      rawData.customDepartments = [...new Set(rawData.customDepartments.map(v => String(v || '').trim()).filter(Boolean))];
    }

    if (typeof rawData.companyLogo === 'string' && rawData.companyLogo.length > 600000) {
      return res.status(400).json({ success: false, message: 'Company logo is too large. Please upload an image under 400KB.' });
    }
    if (Array.isArray(rawData.weeklyOffDays)) {
      rawData.weeklyOffDays = [...new Set(rawData.weeklyOffDays.map(Number).filter(n => Number.isInteger(n) && n >= 0 && n <= 6))].sort((a, b) => a - b);
    }

    if (u) {
      const actorLabel = u.employeeCode ? `${u.name || 'Admin'} (${u.employeeCode})` : (u.name || 'Admin');
      rawData.lastUpdatedBy = actorLabel;
      rawData.lastUpdatedById = String(u._id || '');
      rawData.lastUpdatedByCode = u.employeeCode || '';
      rawData.lastUpdatedAt = new Date().toISOString();
    }

    let settings = await CompanySettings.findOne();
    const isShiftUpdate = Boolean(
      rawData.shiftStartTime !== undefined ||
      rawData.shiftEndTime !== undefined ||
      rawData.shiftEffectiveFrom !== undefined
    );

    if (!settings) {
      settings = new CompanySettings(rawData);
    } else {
      if (isShiftUpdate && !rawData.shiftHistory) {
        const prevHistory = Array.isArray(settings.shiftHistory) ? [...settings.shiftHistory] : [];
        const effectiveFrom = String(rawData.shiftEffectiveFrom || getIstDateString()).trim();

        // Snapshot previous baseline policy before first date-based change so past dates stay 100% intact
        if (prevHistory.length === 0) {
          prevHistory.push({
            effectiveFrom: '1970-01-01',
            shiftStartTime: settings.shiftStartTime || '10:00 AM',
            shiftEndTime: settings.shiftEndTime || '07:00 PM',
            standardWorkHours: settings.standardWorkHours ?? 9,
            gracePeriodMinutes: settings.gracePeriodMinutes ?? 15,
            halfDayThresholdHours: settings.halfDayThresholdHours ?? 4.5,
            minOvertimeMinutes: settings.minOvertimeMinutes ?? 0,
            updatedAt: settings.lastUpdatedAt || new Date().toISOString(),
            updatedBy: settings.lastUpdatedBy || 'System Baseline'
          });
        }

        const newEntry = {
          effectiveFrom,
          shiftStartTime: rawData.shiftStartTime || settings.shiftStartTime || '10:00 AM',
          shiftEndTime: rawData.shiftEndTime || settings.shiftEndTime || '07:00 PM',
          standardWorkHours: rawData.standardWorkHours !== undefined ? Number(rawData.standardWorkHours) : (settings.standardWorkHours ?? 9),
          gracePeriodMinutes: rawData.gracePeriodMinutes !== undefined ? Number(rawData.gracePeriodMinutes) : (settings.gracePeriodMinutes ?? 15),
          halfDayThresholdHours: rawData.halfDayThresholdHours !== undefined ? Number(rawData.halfDayThresholdHours) : (settings.halfDayThresholdHours ?? 4.5),
          minOvertimeMinutes: rawData.minOvertimeMinutes !== undefined ? Number(rawData.minOvertimeMinutes) : (settings.minOvertimeMinutes ?? 0),
          updatedAt: new Date().toISOString(),
          updatedBy: rawData.lastUpdatedBy || 'Admin'
        };

        const filtered = prevHistory.filter(h => h && h.effectiveFrom !== effectiveFrom);
        filtered.push(newEntry);
        filtered.sort((a, b) => String(a.effectiveFrom).localeCompare(String(b.effectiveFrom)));
        rawData.shiftHistory = filtered;
        rawData.shiftEffectiveFrom = effectiveFrom;
      }
      Object.assign(settings, rawData);
    }
    await settings.save();
    const plainSettings = settings.toObject ? settings.toObject() : settings;
    try {
      const { emitToAll } = require('../../../shared/socket/socketManager');
      emitToAll('settings:updated', { settings: plainSettings });
    } catch (_) {}
    res.json({
      success: true,
      data: plainSettings,
      message: 'Company settings updated successfully in database'
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

exports.applyShiftPolicyToOrg = async (req, res) => {
  try {
    const u = req.user;
    const canEdit = Boolean(u && (u.isAdmin || u.systemRole === 'admin' || u.isDelegatedAdmin || u.permissions?.manageSettings || u.permissions?.allAccess));
    if (!canEdit) {
      return res.status(403).json({ success: false, message: 'Access denied: Only Administrators can apply shift policy.' });
    }

    let settings = await CompanySettings.findOne().lean();
    if (!settings) settings = new CompanySettings().toObject();

    const shiftStartTime = settings.shiftStartTime || '10:00 AM';
    const shiftEndTime = settings.shiftEndTime || '07:00 PM';
    const graceMins = settings.gracePeriodMinutes !== undefined ? Number(settings.gracePeriodMinutes) : 15;
    const standardWorkHours = settings.standardWorkHours !== undefined ? Number(settings.standardWorkHours) : 9;
    const halfDayThresholdHours = settings.halfDayThresholdHours !== undefined ? Number(settings.halfDayThresholdHours) : 4.5;
    const minOvertimeMinutes = settings.minOvertimeMinutes !== undefined ? Number(settings.minOvertimeMinutes) : 0;
    const shiftWindowLabel = `${shiftStartTime} - ${shiftEndTime}`;

    const { syncEmployeeShifts = true, recalculateScope = 'today' } = req.body || {};

    let updatedEmployeesCount = 0;
    if (syncEmployeeShifts) {
      const empRes = await Employee.updateMany(
        { status: { $ne: 'inactive' } },
        { $set: { shiftTiming: shiftWindowLabel } }
      );
      updatedEmployeesCount = empRes.modifiedCount || 0;
    }

    let recalculatedAttendanceCount = 0;
    const effectiveFrom = String(settings.shiftEffectiveFrom || '').trim();
    if (recalculateScope === 'today' || recalculateScope === 'month' || recalculateScope === 'from_effective_date') {
      const todayStr = getIstDateString();
      let dateFilter = null;

      if (recalculateScope === 'from_effective_date') {
        dateFilter = { date: { $gte: effectiveFrom || todayStr } };
      } else if (recalculateScope === 'month') {
        const monthPrefix = todayStr.slice(0, 7);
        const minDate = effectiveFrom && effectiveFrom > `${monthPrefix}-01` ? effectiveFrom : `${monthPrefix}-01`;
        dateFilter = { date: { $gte: minDate, $lte: `${monthPrefix}-31` } };
      } else {
        // today scope: only recalculate today if today >= effectiveFrom
        if (!effectiveFrom || todayStr >= effectiveFrom) {
          dateFilter = { date: todayStr };
        }
      }

      const records = dateFilter ? await Attendance.find({
        ...dateFilter,
        status: { $in: ['present', 'late', 'half_day'] }
      }) : [];

      for (const rec of records) {
        const policy = getShiftPolicyForDate(settings, rec.date);
        const recShiftStartSecs = parseTimeStrToSeconds(policy.shiftStartTime);
        const recGraceLimitSecs = recShiftStartSecs + (policy.gracePeriodMinutes * 60);
        const recWindowLabel = `${policy.shiftStartTime} - ${policy.shiftEndTime}`;

        let nextStatus = rec.status;
        let isLate = false;
        let lateByMinutes = 0;

        if (rec.clockInTime) {
          const inSecs = parseTimeStrToSeconds(rec.clockInTime);
          if (inSecs > recGraceLimitSecs) {
            isLate = true;
            lateByMinutes = Math.floor((inSecs - recShiftStartSecs) / 60);
            nextStatus = 'half_day';
          } else {
            nextStatus = 'present';
          }
        }

        const effectiveWorkHours = (rec.workSeconds && Number(rec.workSeconds) > 0)
          ? +(Number(rec.workSeconds) / 3600).toFixed(2)
          : (Number(rec.totalWorkingHours) || 0);

        if (rec.clockOutTime && effectiveWorkHours > 0 && effectiveWorkHours < policy.halfDayThresholdHours) {
          nextStatus = 'half_day';
        }

        const rawOtMins = Math.max(0, Math.round((effectiveWorkHours - policy.standardWorkHours) * 60));
        const qualifiedOtHours = rawOtMins >= policy.minOvertimeMinutes && rawOtMins > 0 ? +(rawOtMins / 60).toFixed(2) : 0;
        const qualifiedOtSecs = Math.round(qualifiedOtHours * 3600);

        if (
          rec.status !== nextStatus ||
          Boolean(rec.isLate) !== isLate ||
          Number(rec.lateByMinutes || 0) !== lateByMinutes ||
          Number(rec.overtimeSeconds || 0) !== qualifiedOtSecs
        ) {
          rec.status = nextStatus;
          rec.isLate = isLate;
          rec.lateByMinutes = lateByMinutes;
          rec.overtimeHours = qualifiedOtHours;
          rec.overtimeSeconds = qualifiedOtSecs;
          if (qualifiedOtSecs > 0) {
            rec.overtimeStatus = 'auto_recorded';
            rec.overtimeReason = `Auto-tracked (outside ${recWindowLabel} shift)`;
          }
          await rec.save();
          recalculatedAttendanceCount++;
        }
      }
    }

    try {
      const { emitToAll } = require('../../../shared/socket/socketManager');
      emitToAll('settings:updated', { settings });
      if (updatedEmployeesCount > 0) emitToAll('employees:updated', { reason: 'shift_policy_sync' });
      if (recalculatedAttendanceCount > 0) emitToAll('attendance:updated', { reason: 'shift_policy_recalc' });
    } catch (_) {}

    res.json({
      success: true,
      data: {
        shiftWindow: shiftWindowLabel,
        updatedEmployeesCount,
        recalculatedAttendanceCount
      },
      message: `Shift policy (${shiftWindowLabel}) applied: ${updatedEmployeesCount} employee schedules synced, ${recalculatedAttendanceCount} attendance record(s) recalculated.`
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

