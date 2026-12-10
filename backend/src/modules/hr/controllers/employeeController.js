const mongoose = require('mongoose');
const Employee = require('../models/Employee');
const Document = require('../models/Document');
const asyncHandler = require('../../../shared/middleware/asyncHandler');
const { hashPassword, isPasswordHashed, encryptVaultSecret, decryptVaultSecret, sanitizeEmployeeForResponse } = require('../../../shared/utils/authCrypto');
const { getIstDateString } = require('../../../shared/utils/dateUtils');

// ─── GET /api/employees ───────────────────────────────────────────────────────
const getEmployees = asyncHandler(async (req, res) => {
  if (!req.user) {
    return res.status(401).json({ success: false, message: 'Authentication required to view employee directory.' });
  }
  const { status, department, search } = req.query;

  const query = {};
  if (status) query.status = status;
  if (department) query.department = department;
  if (search) {
    const safeSearch = String(search).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    query.$or = [
      { name: new RegExp(safeSearch, 'i') },
      { email: new RegExp(safeSearch, 'i') },
      { role: new RegExp(safeSearch, 'i') },
      { employeeCode: new RegExp(safeSearch, 'i') }
    ];
  }

  const employees = await Employee.find(query).select('-password -passwordHistory').sort({ createdAt: 1 });
  const todayStr = getIstDateString();

  // Auto-sync any approved resignations whose Last Working Day has passed
  const expiredEmps = employees.filter(e =>
    e.status !== 'resigned' &&
    e.status !== 'relieved' &&
    e.resignation?.status === 'approved' &&
    e.resignation?.approvedLastWorkingDay &&
    e.resignation.approvedLastWorkingDay < todayStr
  );
  if (expiredEmps.length > 0) {
    await Promise.all(expiredEmps.map(async (emp) => {
      try {
        const lwd = emp.resignation.approvedLastWorkingDay;
        await Employee.updateOne(
          { _id: emp._id },
          { $set: { status: 'resigned', relievedDate: lwd, 'resignation.isRelieved': true }, $inc: { tokenVersion: 1 } }
        );
        emp.status = 'resigned';
        emp.relievedDate = lwd;
        emp.resignation.isRelieved = true;
      } catch (_) {}
    }));
  }

  const sanitized = employees.map(e => sanitizeEmployeeForResponse(e, req.user));

  res.json({
    success: true,
    count: sanitized.length,
    data: sanitized
  });
});

// ─── GET /api/employees/current ───────────────────────────────────────────────
const getCurrentUser = asyncHandler(async (req, res) => {
  if (!req.user) {
    return res.status(401).json({ success: false, message: 'Not authenticated' });
  }
  let user = null;
  if (req.user?._id && mongoose.Types.ObjectId.isValid(req.user._id)) {
    user = await Employee.findById(req.user._id).select('-password -passwordHistory');
  }
  if (!user && req.user?.employeeCode) {
    user = await Employee.findOne({ employeeCode: req.user.employeeCode }).select('-password -passwordHistory');
  }
  if (!user) {
    return res.status(404).json({ success: false, message: 'No current user found in database' });
  }
  res.json({ success: true, data: sanitizeEmployeeForResponse(user, req.user) });
});

// ─── POST /api/employees/switch/:id ──────────────────────────────────────────
const switchCurrentUser = asyncHandler(async (req, res) => {
  if (!req.user || (!req.user.isAdmin && req.user.systemRole !== 'admin')) {
    return res.status(403).json({ success: false, message: 'Access denied: Only Administrators can switch user sessions.' });
  }
  const { id } = req.params;
  let target = null;
  if (id === 'admin') {
    target = await Employee.findOne({ $or: [{ employeeCode: 'ADM-001' }, { role: 'Administrator' }, { isAdmin: true }] });
  } else if (id === 'hr') {
    target = await Employee.findOne({ $or: [{ employeeCode: 'HR-001' }, { department: 'Human Resources' }] });
  } else if (id === 'employee' || id === 'team_member') {
    target = await Employee.findOne({ $or: [{ employeeCode: 'ENG-001' }, { department: 'Engineering' }] });
  } else if (mongoose.Types.ObjectId.isValid(id)) {
    target = await Employee.findById(id);
  } else {
    target = await Employee.findOne({ employeeCode: id.toUpperCase() });
  }

  if (!target) {
    return res.status(404).json({ success: false, message: `Target employee "${id}" not found in database` });
  }

  await Employee.updateMany({}, { isCurrentUser: false });
  target.isCurrentUser = true;
  await target.save();

  res.json({ success: true, data: sanitizeEmployeeForResponse(target, req.user) });
});

// ─── GET /api/employees/:id ───────────────────────────────────────────────────
const getEmployeeById = asyncHandler(async (req, res) => {
  if (!req.user) {
    return res.status(401).json({ success: false, message: 'Authentication required' });
  }
  const { id } = req.params;
  const query = mongoose.Types.ObjectId.isValid(id)
    ? { _id: id }
    : { $or: [{ employeeCode: id.trim().toUpperCase() }, { email: id.trim().toLowerCase() }] };

  const employee = await Employee.findOne(query).select('-password -passwordHistory');
  if (!employee) {
    return res.status(404).json({ success: false, message: 'Employee not found' });
  }
  res.json({ success: true, data: sanitizeEmployeeForResponse(employee, req.user) });
});

// ─── POST /api/employees ──────────────────────────────────────────────────────
const createEmployee = asyncHandler(async (req, res) => {
  const u = req.user;
  const canCreate = Boolean(u && (u.isAdmin || u.systemRole === 'admin' || u.systemRole === 'hr' || u.isDelegatedAdmin || u.permissions?.manageEmployees || u.permissions?.allAccess));
  if (!canCreate) {
    return res.status(403).json({ success: false, message: 'Access denied: You do not have permission to add employees.' });
  }

  // Strict Privilege Escalation Guard: Only Admin / Co-Admin can create Admin accounts or grant Full Access
  const isActorAdmin = Boolean(u.isAdmin || u.systemRole === 'admin' || u.isDelegatedAdmin || u.permissions?.allAccess);
  const requestedAdmin = Boolean(
    req.body?.isAdmin ||
    req.body?.isSuperAdmin ||
    req.body?.isDelegatedAdmin ||
    String(req.body?.systemRole || '').toLowerCase() === 'admin' ||
    String(req.body?.role || '').toLowerCase().includes('admin') ||
    req.body?.permissions?.allAccess === true
  );
  if (!isActorAdmin && requestedAdmin) {
    return res.status(403).json({
      success: false,
      message: 'Security Rule: Only Administrators can create Admin accounts or grant Full Access.'
    });
  }

  // Role Hierarchy Guard: Non-admins cannot create a role higher than their own unless Admin granted createHigherRole
  const ROLE_RANK = { team_member: 1, team_leader: 2, hr: 3, admin: 4 };
  const actorRoleKey = isActorAdmin ? 'admin' : String(u.systemRole || 'team_member').toLowerCase();
  const targetRoleKey = String(req.body?.systemRole || 'team_member').toLowerCase();
  const canCreateHigher = Boolean(isActorAdmin || u.permissions?.createHigherRole === true);
  if (!canCreateHigher && (ROLE_RANK[targetRoleKey] || 1) > (ROLE_RANK[actorRoleKey] || 1)) {
    return res.status(403).json({
      success: false,
      message: `Security Rule: You cannot create a "${targetRoleKey.replace('_', ' ')}" account (higher than your role) unless Admin enables "Create Higher Role".`
    });
  }

  const { employeeCode, email } = req.body;
  const cleanCode = employeeCode ? employeeCode.trim().toUpperCase() : undefined;
  const cleanEmail = email ? email.trim().toLowerCase() : undefined;

  if (cleanCode) {
    const existingCode = await Employee.findOne({ employeeCode: cleanCode });
    if (existingCode) {
      return res.status(409).json({
        success: false,
        message: `Employee ID "${cleanCode}" is already assigned to ${existingCode.name}`
      });
    }
  }

  if (cleanEmail) {
    const existingEmail = await Employee.findOne({ email: cleanEmail });
    if (existingEmail) {
      return res.status(409).json({
        success: false,
        message: `Email address "${cleanEmail}" is already registered with ${existingEmail.name}`
      });
    }
  }

  // Strip non-ObjectId _id if provided by client to avoid Mongo CastError
  const payload = { ...req.body };
  if (payload._id && !mongoose.Types.ObjectId.isValid(payload._id)) {
    delete payload._id;
  }

  // Non-admins without grantPermissions cannot set elevated admin/delegation flags
  if (!isActorAdmin) {
    payload.isAdmin = false;
    payload.isSuperAdmin = false;
    payload.isDelegatedAdmin = false;
    payload.delegationExpiresAt = null;
    if (payload.permissions && typeof payload.permissions === 'object') {
      delete payload.permissions.allAccess;
      delete payload.permissions.grantPermissions;
    }
  }

  // Admins bypass document verification and enter CRM directly
  if (payload.systemRole === 'admin' || payload.isAdmin === true) {
    payload.isAdmin = true;
    payload.onboardingStatus = 'approved';
  }

  // Hash initial password securely using salted scrypt and store encrypted Admin Vault copy
  const rawInitialPass = (payload.password && String(payload.password).trim()) || 'emp12345';
  const alreadyHashed = isPasswordHashed(rawInitialPass) || /^\$2[aby]\$\d{2}\$/.test(rawInitialPass);
  payload.password = alreadyHashed ? rawInitialPass : hashPassword(rawInitialPass);
  if (!alreadyHashed) {
    payload.adminVaultPassword = encryptVaultSecret(rawInitialPass);
  }

  // Inherit default Company Shift Policy if shiftTiming not explicitly provided
  if (!payload.shiftTiming || !String(payload.shiftTiming).trim()) {
    try {
      const CompanySettings = require('../../settings/models/CompanySettings');
      const cfg = await CompanySettings.findOne().lean();
      if (cfg?.shiftStartTime && cfg?.shiftEndTime) {
        payload.shiftTiming = `${cfg.shiftStartTime} - ${cfg.shiftEndTime}`;
      }
    } catch (_) {}
  }

  const employee = new Employee({
    ...payload,
    employeeCode: cleanCode,
    email: cleanEmail
  });
  await employee.save();
  const safeEmp = sanitizeEmployeeForResponse(employee, req.user);
  try {
    const { emitToAll } = require('../../../shared/socket/socketManager');
    emitToAll('employee:updated', { action: 'create', item: sanitizeEmployeeForResponse(employee, null) });
  } catch (_) {}
  res.status(201).json({ success: true, data: safeEmp });
});

// ─── PUT /api/employees/:id ───────────────────────────────────────────────────
const updateEmployee = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const payload = { ...req.body };
  delete payload._id; // Prevent modifying immutable _id

  // Multi-key query: id as ObjectId, id as employeeCode (with hyphen/underscore conversion), id as email, or payload identifiers
  const orConditions = [];
  if (mongoose.Types.ObjectId.isValid(id)) {
    orConditions.push({ _id: id });
  }
  const cleanId = String(id).trim();
  orConditions.push({ employeeCode: cleanId.toUpperCase() });
  orConditions.push({ employeeCode: cleanId.toUpperCase().replace(/_/g, '-') });
  orConditions.push({ employeeCode: cleanId.toUpperCase().replace(/-/g, '_') });
  orConditions.push({ email: cleanId.toLowerCase() });

  if (payload.email) {
    orConditions.push({ email: String(payload.email).trim().toLowerCase() });
  }

  // Explicitly ensure permissions object and delegation flags are preserved
  if (payload.permissions !== undefined) {
    payload.permissions = typeof payload.permissions === 'object' ? payload.permissions : {};
  }
  if (payload.isDelegatedAdmin !== undefined) {
    payload.isDelegatedAdmin = Boolean(payload.isDelegatedAdmin);
  }
  if (payload.delegationExpiresAt !== undefined) {
    payload.delegationExpiresAt = payload.delegationExpiresAt || null;
  }

  const existingEmployee = await Employee.findOne({ $or: orConditions });
  if (!existingEmployee) {
    return res.status(404).json({ success: false, message: 'Employee not found' });
  }

  // Normalize & check duplicate employeeCode when Admin changes EMP- -> DEV-/DM-/HR-/ADM-
  const oldEmployeeCode = String(existingEmployee.employeeCode || '').trim().toUpperCase();
  const nextEmployeeCode = payload.employeeCode ? String(payload.employeeCode).trim().toUpperCase() : oldEmployeeCode;
  if (payload.employeeCode) {
    payload.employeeCode = nextEmployeeCode;
    if (nextEmployeeCode && nextEmployeeCode !== oldEmployeeCode) {
      const conflictEmp = await Employee.findOne({
        employeeCode: nextEmployeeCode,
        _id: { $ne: existingEmployee._id }
      }).select('name employeeCode').lean();
      if (conflictEmp) {
        return res.status(409).json({
          success: false,
          message: `Employee ID "${nextEmployeeCode}" is already assigned to ${conflictEmp.name}`
        });
      }
    }
  }

  // Strict authorization: non-privileged users can ONLY edit their own non-privileged profile fields
  const actor = req.user;
  if (!actor) {
    return res.status(401).json({ success: false, message: 'Authentication required' });
  }
  const isSelfUpdate = String(actor._id) === String(existingEmployee._id) ||
    (actor.employeeCode && existingEmployee.employeeCode && String(actor.employeeCode).toUpperCase() === String(existingEmployee.employeeCode).toUpperCase());
  const canManageEmps = Boolean(actor.isAdmin || actor.systemRole === 'admin' || actor.systemRole === 'hr' || actor.isDelegatedAdmin || actor.permissions?.manageEmployees || actor.permissions?.allAccess);
  const canGrantPerms = Boolean(actor.isAdmin || actor.systemRole === 'admin' || actor.isDelegatedAdmin || actor.permissions?.grantPermissions || actor.permissions?.allAccess);
  const canManageCreds = Boolean(actor.isAdmin || actor.systemRole === 'admin' || actor.isDelegatedAdmin || actor.permissions?.manageCredentials || actor.permissions?.allAccess);

  if (!isSelfUpdate && !canManageEmps && !canGrantPerms && !canManageCreds) {
    return res.status(403).json({ success: false, message: 'Access denied: You can only update your own profile.' });
  }

  // If actor ONLY has manageCredentials (not self/manageEmployees/grantPermissions), restrict update to password fields only
  if (!isSelfUpdate && !canManageEmps && !canGrantPerms && canManageCreds) {
    const allowedCredKeys = new Set(['password', 'passwordHistory', 'passwordUpdatedAt']);
    Object.keys(payload).forEach(k => {
      if (!allowedCredKeys.has(k)) delete payload[k];
    });
  }

  // Prevent privilege escalation by non-admin users (even on their own profile!)
  if (!canGrantPerms) {
    delete payload.permissions;
    delete payload.isAdmin;
    delete payload.isSuperAdmin;
    delete payload.isDelegatedAdmin;
    delete payload.delegationExpiresAt;
    delete payload.systemRole;
  }
  if (!canManageEmps) {
    delete payload.salary;
    delete payload.annualCTC;
    delete payload.startingSalary;
    delete payload.salaryBasis;
    delete payload.employeeCode;
    delete payload.status;
  }

  // Promoted Admins bypass onboarding document verification
  if (canGrantPerms && (payload.systemRole === 'admin' || payload.isAdmin === true)) {
    payload.isAdmin = true;
    payload.onboardingStatus = 'approved';
  }

  // Hash new password securely and maintain AES-256-GCM encrypted Super Admin Vault + history
  if (payload.password && String(payload.password).trim() && payload.password !== existingEmployee.password) {
    const newPassRaw = String(payload.password).trim();
    const alreadyHashed = isPasswordHashed(newPassRaw) || /^\$2[aby]\$\d{2}\$/.test(newPassRaw);
    const hashedNew = alreadyHashed ? newPassRaw : hashPassword(newPassRaw);

    const prevVaultSecret = existingEmployee.adminVaultPassword ||
      (!isPasswordHashed(existingEmployee.password) && !/^\$2[aby]\$\d{2}\$/.test(String(existingEmployee.password || '')) && existingEmployee.password
        ? encryptVaultSecret(existingEmployee.password)
        : '');

    const historyEntry = {
      vaultSecret: prevVaultSecret,
      changedAt: new Date().toISOString(),
      changedBy: req.user?.name || req.user?.email || 'User'
    };
    const prevHistory = Array.isArray(existingEmployee.passwordHistory)
      ? existingEmployee.passwordHistory.map(h => ({
          vaultSecret: h.vaultSecret || (h.password && !isPasswordHashed(h.password) && !/^\$2[aby]\$\d{2}\$/.test(String(h.password)) ? encryptVaultSecret(h.password) : ''),
          changedAt: h.changedAt,
          changedBy: h.changedBy
        }))
      : [];
    payload.password = hashedNew;
    if (!alreadyHashed) {
      payload.adminVaultPassword = encryptVaultSecret(newPassRaw);
    }
    payload.passwordHistory = [historyEntry, ...prevHistory.slice(0, 9)];
    payload.passwordUpdatedAt = new Date().toISOString();
  } else {
    delete payload.password;
    delete payload.adminVaultPassword;
    delete payload.passwordHistory;
  }

  if (payload.status && ['relieved', 'resigned', 'inactive', 'terminated', 'suspended', 'archived'].includes(String(payload.status).toLowerCase())) {
    payload.tokenVersion = (existingEmployee.tokenVersion || 1) + 1;
  }

  const employee = await Employee.findByIdAndUpdate(
    existingEmployee._id,
    { $set: payload },
    { new: true, runValidators: false }
  );
  if (!employee) {
    return res.status(404).json({ success: false, message: 'Employee not found' });
  }

  // Cascade-migrate historical records when employeeCode changes (e.g. EMP-005 -> ADM-002 / DEV-003)
  if (oldEmployeeCode && nextEmployeeCode && oldEmployeeCode !== nextEmployeeCode) {
    try {
      const Attendance = require('../models/Attendance');
      const Leave = require('../models/Leave');
      const Document = require('../models/Document');
      const Timesheet = require('../../work/models/Timesheet');
      const Task = require('../../work/models/Task');
      const Conversation = require('../../crm/models/Conversation');

      await Promise.allSettled([
        Attendance.updateMany({ employeeCode: oldEmployeeCode }, { $set: { employeeCode: nextEmployeeCode } }),
        Leave.updateMany({ employeeCode: oldEmployeeCode }, { $set: { employeeCode: nextEmployeeCode } }),
        Document.updateMany({ employeeCode: oldEmployeeCode }, { $set: { employeeCode: nextEmployeeCode } }),
        Timesheet.updateMany({ employeeCode: oldEmployeeCode }, { $set: { employeeCode: nextEmployeeCode } }),
        Task.updateMany(
          { assignedToIds: oldEmployeeCode },
          { $set: { 'assignedToIds.$[el]': nextEmployeeCode } },
          { arrayFilters: [{ el: oldEmployeeCode }] }
        ),
        Task.updateMany(
          { 'assignees.employeeCode': oldEmployeeCode },
          { $set: { 'assignees.$[el].employeeCode': nextEmployeeCode } },
          { arrayFilters: [{ 'el.employeeCode': oldEmployeeCode }] }
        ),
        Conversation.updateMany(
          { participants: oldEmployeeCode },
          { $set: { 'participants.$[el]': nextEmployeeCode } },
          { arrayFilters: [{ el: oldEmployeeCode }] }
        ),
        Conversation.updateMany(
          { members: oldEmployeeCode },
          { $set: { 'members.$[el]': nextEmployeeCode } },
          { arrayFilters: [{ el: oldEmployeeCode }] }
        )
      ]);
    } catch (cascadeErr) {
      console.warn('[EmployeeUpdate] Non-fatal code cascade warning:', cascadeErr.message);
    }
  }

  // 🔒 Force Logout on all devices if account was relieved, resigned, or deactivated
  if (payload.status && ['relieved', 'resigned', 'inactive', 'terminated', 'suspended', 'archived'].includes(String(payload.status).toLowerCase())) {
    try {
      const { emitToAll, emitToUser } = require('../../../shared/socket/socketManager');
      const empIdStr = employee._id.toString();
      const forceLogoutPayload = {
        employeeId: empIdStr,
        employeeCode: employee.employeeCode,
        status: payload.status,
        reason: 'Account relieved or deactivated by HR/Administrator'
      };
      emitToAll('user:force_logout', forceLogoutPayload);
      emitToUser(empIdStr, 'user:force_logout', forceLogoutPayload);
      if (employee.employeeCode) emitToUser(employee.employeeCode, 'user:force_logout', forceLogoutPayload);
      if (employee.email) emitToUser(employee.email.toLowerCase(), 'user:force_logout', forceLogoutPayload);
    } catch (_) {}
  }

  // 📡 Real-Time Socket Broadcast on permission or role changes
  if (payload.permissions !== undefined || payload.isDelegatedAdmin !== undefined || payload.systemRole !== undefined) {
    try {
      const { emitToAll, emitToUser } = require('../../../shared/socket/socketManager');
      const empIdStr = employee._id.toString();
      const socketPayload = {
        employeeId: empIdStr,
        employeeCode: employee.employeeCode,
        email: employee.email,
        permissions: employee.permissions || {},
        isDelegatedAdmin: Boolean(employee.isDelegatedAdmin),
        delegationExpiresAt: employee.delegationExpiresAt || null,
        systemRole: employee.systemRole,
        role: employee.role
      };
      emitToAll('employee:permissions:updated', socketPayload);
      emitToUser(empIdStr, 'employee:permissions:updated', socketPayload);
      if (employee.employeeCode) emitToUser(employee.employeeCode, 'employee:permissions:updated', socketPayload);
      if (employee.email) emitToUser(employee.email.toLowerCase(), 'employee:permissions:updated', socketPayload);
    } catch (_) {}
  }

  try {
    const { emitToAll } = require('../../../shared/socket/socketManager');
    emitToAll('employee:updated', { action: 'update', item: sanitizeEmployeeForResponse(employee, null) });
  } catch (_) {}

  res.json({ success: true, data: sanitizeEmployeeForResponse(employee, req.user) });
});

// ─── PUT /api/employees/:id/permissions ─────────────────────────────────────
const updateEmployeePermissions = asyncHandler(async (req, res) => {
  const u = req.user;
  const canGrant = Boolean(u && (u.isAdmin || u.systemRole === 'admin' || u.isDelegatedAdmin || u.permissions?.grantPermissions || u.permissions?.allAccess));
  if (!canGrant) {
    return res.status(403).json({ success: false, message: 'Access denied: Only Administrators can modify employee permissions.' });
  }

  const { id } = req.params;
  const query = mongoose.Types.ObjectId.isValid(id)
    ? { _id: id }
    : { $or: [{ employeeCode: id.trim().toUpperCase() }, { email: id.trim().toLowerCase() }] };

  const existingTarget = await Employee.findOne(query);
  if (!existingTarget) {
    return res.status(404).json({ success: false, message: 'Employee not found' });
  }

  const isPrimaryAdminTarget =
    existingTarget.employeeCode === 'ADM-001' ||
    existingTarget.isSuperAdmin === true ||
    String(existingTarget.email || '').toLowerCase() === 'admin@inforag.com';

  if (isPrimaryAdminTarget) {
    return res.status(403).json({
      success: false,
      message: 'Primary Administrator permissions are permanently protected and cannot be modified.'
    });
  }

  const { permissions, isDelegatedAdmin, delegationExpiresAt, systemRole } = req.body;

  const updateFields = {};
  if (permissions !== undefined) updateFields.permissions = permissions;
  if (isDelegatedAdmin !== undefined) updateFields.isDelegatedAdmin = Boolean(isDelegatedAdmin);
  if (delegationExpiresAt !== undefined) updateFields.delegationExpiresAt = delegationExpiresAt || null;
  if (systemRole) {
    updateFields.systemRole = systemRole;
    updateFields.isAdmin = systemRole === 'admin';
  } else if (isDelegatedAdmin !== undefined && !isDelegatedAdmin && existingTarget.isAdmin) {
    updateFields.isAdmin = false;
  }

  const employee = await Employee.findOneAndUpdate(
    { _id: existingTarget._id },
    { $set: updateFields },
    { new: true, runValidators: false }
  );

  // 📡 Real-Time Multi-Device Socket Broadcast to immediately apply new/revoked permissions
  try {
    const { emitToAll, emitToUser } = require('../../../shared/socket/socketManager');
    const empIdStr = employee._id.toString();
    const socketPayload = {
      employeeId: empIdStr,
      employeeCode: employee.employeeCode,
      email: employee.email,
      permissions: employee.permissions || {},
      isDelegatedAdmin: Boolean(employee.isDelegatedAdmin),
      delegationExpiresAt: employee.delegationExpiresAt || null,
      systemRole: employee.systemRole,
      role: employee.role
    };
    emitToAll('employee:permissions:updated', socketPayload);
    emitToUser(empIdStr, 'employee:permissions:updated', socketPayload);
    if (employee.employeeCode) emitToUser(employee.employeeCode, 'employee:permissions:updated', socketPayload);
    if (employee.email) emitToUser(employee.email.toLowerCase(), 'employee:permissions:updated', socketPayload);
  } catch (socketErr) {
    console.warn('[employeeController] Socket broadcast error:', socketErr.message);
  }

  res.json({
    success: true,
    message: 'Permissions updated successfully in database',
    data: sanitizeEmployeeForResponse(employee, req.user)
  });
});

// ─── DELETE /api/employees/:id ───────────────────────────────────────────────
const deleteEmployee = asyncHandler(async (req, res) => {
  const u = req.user;
  const canDelete = Boolean(u && (u.isAdmin || u.systemRole === 'admin' || u.isDelegatedAdmin || u.permissions?.deleteEmployees || u.permissions?.allAccess));
  if (!canDelete) {
    return res.status(403).json({ success: false, message: 'Access denied: Only Administrators can delete employees.' });
  }

  const { id } = req.params;
  const query = mongoose.Types.ObjectId.isValid(id)
    ? { _id: id }
    : { $or: [{ employeeCode: id.trim().toUpperCase() }, { email: id.trim().toLowerCase() }] };

  const employee = await Employee.findOne(query);
  if (!employee) {
    return res.status(404).json({ success: false, message: 'Employee not found' });
  }

  // Security Policy: Never allow deletion of any Administrator account
  const isTargetAdmin = employee.isAdmin === true ||
                        employee.isSuperAdmin === true ||
                        String(employee.systemRole || '').toLowerCase() === 'admin' ||
                        String(employee.role || '').toLowerCase() === 'admin' ||
                        String(employee.role || '').toLowerCase().includes('administrator') ||
                        String(employee.employeeCode || '').toUpperCase() === 'ADM-001' ||
                        String(employee.email || '').toLowerCase() === 'avinash@inforag.com';

  if (isTargetAdmin) {
    return res.status(403).json({
      success: false,
      message: 'Security Protection: Administrator accounts are permanently protected and cannot be deleted.'
    });
  }

  // Prevent deleting your own active account if user is attached to request
  if (req.user && String(req.user._id) === String(employee._id)) {
    return res.status(400).json({
      success: false,
      message: 'You cannot delete your own active administrator account.'
    });
  }

  await Employee.deleteOne({ _id: employee._id });
  try {
    const empIdStr = String(employee._id);
    const docOr = [{ employeeId: empIdStr }, { uploadedById: empIdStr }];
    if (employee.employeeCode) {
      docOr.push({ employeeCode: String(employee.employeeCode).toUpperCase(), employeeId: { $in: [null, ''] } });
    }
    await Document.deleteMany({
      docType: { $nin: ['Company Policy', 'Handbook'] },
      $or: docOr
    });
  } catch (_) {}
  try {
    const { emitToAll, emitToUser } = require('../../../shared/socket/socketManager');
    emitToAll('employee:updated', { action: 'delete', id: String(employee._id), employeeCode: employee.employeeCode });
    const forceLogoutPayload = {
      employeeId: String(employee._id),
      employeeCode: employee.employeeCode,
      status: 'deleted',
      reason: 'Employee account removed'
    };
    emitToAll('user:force_logout', forceLogoutPayload);
    emitToUser(String(employee._id), 'user:force_logout', forceLogoutPayload);
    if (employee.employeeCode) emitToUser(employee.employeeCode, 'user:force_logout', forceLogoutPayload);
  } catch (_) {}
  res.json({ success: true, message: 'Employee removed', data: {} });
});

// ─── GET /api/employees/:id/credentials (Admin-Only Credential Vault) ─────────
const getEmployeeCredentials = asyncHandler(async (req, res) => {
  const actor = req.user;
  const canViewCreds = Boolean(actor && (actor.isAdmin || actor.systemRole === 'admin' || actor.isDelegatedAdmin || actor.permissions?.manageCredentials === true || actor.permissions?.allAccess === true));
  if (!canViewCreds) {
    return res.status(403).json({
      success: false,
      message: 'Access denied: Only Administrators can view employee login credentials.'
    });
  }

  const { id } = req.params;
  const query = mongoose.Types.ObjectId.isValid(id)
    ? { _id: id }
    : { $or: [{ employeeCode: id.trim().toUpperCase() }, { email: id.trim().toLowerCase() }] };

  const employee = await Employee.findOne(query).lean();
  if (!employee) {
    return res.status(404).json({ success: false, message: 'Employee not found' });
  }

  let activePassword = decryptVaultSecret(employee.adminVaultPassword);
  if (!activePassword && employee.password) {
    const raw = String(employee.password);
    if (!isPasswordHashed(raw) && !/^\$2[aby]\$\d{2}\$/.test(raw)) {
      activePassword = raw;
    }
  }

  const history = Array.isArray(employee.passwordHistory)
    ? employee.passwordHistory
        .map(h => ({
          password: h.vaultSecret
            ? decryptVaultSecret(h.vaultSecret)
            : (h.password && !isPasswordHashed(h.password) && !/^\$2[aby]\$\d{2}\$/.test(String(h.password)) ? String(h.password) : null),
          changedAt: h.changedAt || null,
          changedBy: h.changedBy || 'User'
        }))
        .filter(h => h.password)
    : [];

  res.json({
    success: true,
    data: {
      employeeId: String(employee._id),
      employeeCode: employee.employeeCode,
      email: employee.email,
      password: activePassword || null,
      isEncryptedOnly: !activePassword,
      passwordHistory: history,
      passwordUpdatedAt: employee.passwordUpdatedAt || null
    }
  });
});

// ─── POST /api/employees/handover ─────────────────────────────────────────────
const handoverEmployeeWork = asyncHandler(async (req, res) => {
  const {
    sourceEmployeeId,
    sourceEmployeeCode,
    targetEmployeeId,
    selections = { tasks: true, leads: true, projects: true, tickets: true },
    handoverNotes
  } = req.body;

  if (!sourceEmployeeId || !targetEmployeeId) {
    return res.status(400).json({ success: false, message: 'Source and target employee IDs are required' });
  }

  const targetEmp = await Employee.findById(targetEmployeeId);
  if (!targetEmp) {
    return res.status(404).json({ success: false, message: 'Target successor employee not found' });
  }

  const { emitToAll } = require('../../../shared/socket/socketManager');
  const results = { tasks: 0, leads: 0, projects: 0, tickets: 0 };

  // 1. Reassign Tasks
  if (selections.tasks) {
    try {
      const Task = require('../../work/models/Task');
      const taskFilter = {
        status: { $ne: 'completed' },
        $or: [
          { assignedToId: String(sourceEmployeeId) },
          { assignedToIds: String(sourceEmployeeId) }
        ]
      };
      if (sourceEmployeeCode) {
        taskFilter.$or.push({ assignedToCode: String(sourceEmployeeCode).toUpperCase() });
      }

      const tasksToUpdate = await Task.find(taskFilter);
      for (const t of tasksToUpdate) {
        let newIds = (t.assignedToIds || []).filter(id => String(id) !== String(sourceEmployeeId));
        if (!newIds.includes(String(targetEmp._id))) newIds.push(String(targetEmp._id));

        let newAssignees = (t.assignees || []).filter(a => String(a._id || a.id) !== String(sourceEmployeeId));
        newAssignees.push({
          _id: String(targetEmp._id),
          id: String(targetEmp._id),
          name: targetEmp.name,
          role: targetEmp.role,
          avatar: targetEmp.avatar,
          email: targetEmp.email,
          employeeCode: targetEmp.employeeCode
        });

        t.assignedToId = String(targetEmp._id);
        t.assignedToName = targetEmp.name;
        t.assignedToRole = targetEmp.role;
        t.assignedToAvatar = targetEmp.avatar;
        t.assignedToEmail = targetEmp.email;
        t.assignedToIds = newIds;
        t.assignees = newAssignees;
        await t.save();
        results.tasks++;
        try { emitToAll('task:updated', { action: 'update', item: t.toObject() }); } catch (_) {}
      }
    } catch (e) {
      console.warn('Backend task handover warning:', e);
    }
  }

  // 2. Reassign Leads
  if (selections.leads) {
    try {
      const Lead = require('../../crm/models/Lead');
      const leadFilter = {
        status: { $nin: ['converted', 'lost'] },
        $or: [
          { leadOwnerId: String(sourceEmployeeId) },
          { assignedToId: String(sourceEmployeeId) }
        ]
      };
      const leadsToUpdate = await Lead.find(leadFilter);
      for (const l of leadsToUpdate) {
        l.leadOwnerId = String(targetEmp._id);
        l.leadOwnerName = targetEmp.name;
        l.leadOwnerRole = targetEmp.role;
        l.leadOwnerAvatar = targetEmp.avatar;
        l.leadOwnerEmail = targetEmp.email;
        l.assignedToId = String(targetEmp._id);
        l.assignedToName = targetEmp.name;
        await l.save();
        results.leads++;
        try { emitToAll('lead:updated', { action: 'update', item: l.toObject() }); } catch (_) {}
      }
    } catch (e) {
      console.warn('Backend lead handover warning:', e);
    }
  }

  // 3. Reassign Projects
  if (selections.projects) {
    try {
      const Project = require('../../work/models/Project');
      const projFilter = {
        status: { $ne: 'completed' },
        $or: [
          { projectManagerId: String(sourceEmployeeId) },
          { 'teamMembers.employeeId': String(sourceEmployeeId) },
          { teamMemberIds: String(sourceEmployeeId) }
        ]
      };
      const projectsToUpdate = await Project.find(projFilter);
      for (const p of projectsToUpdate) {
        if (String(p.projectManagerId) === String(sourceEmployeeId)) {
          p.projectManagerId = String(targetEmp._id);
          p.projectManager = targetEmp.name;
          p.projectManagerName = targetEmp.name;
          p.projectManagerAvatar = targetEmp.avatar;
        }
        let members = (p.teamMembers || []).filter(m => String(m.employeeId || m._id) !== String(sourceEmployeeId));
        if (!members.some(m => String(m.employeeId || m._id) === String(targetEmp._id))) {
          members.push({
            employeeId: String(targetEmp._id),
            _id: String(targetEmp._id),
            name: targetEmp.name,
            role: targetEmp.role,
            avatar: targetEmp.avatar
          });
        }
        p.teamMembers = members;
        await p.save();
        results.projects++;
        try { emitToAll('project:updated', { action: 'update', item: p.toObject() }); } catch (_) {}
      }
    } catch (e) {
      console.warn('Backend project handover warning:', e);
    }
  }

  // 4. Reassign Tickets
  if (selections.tickets) {
    try {
      const Ticket = require('../../tickets/models/Ticket');
      const ticketFilter = {
        status: { $nin: ['closed', 'resolved'] },
        assignedToId: String(sourceEmployeeId)
      };
      const ticketsToUpdate = await Ticket.find(ticketFilter);
      for (const t of ticketsToUpdate) {
        t.assignedToId = String(targetEmp._id);
        t.assignedToName = targetEmp.name;
        t.assignedToRole = targetEmp.role;
        t.assignedToAvatar = targetEmp.avatar;
        await t.save();
        results.tickets++;
        try { emitToAll('ticket:updated', { action: 'update', item: t.toObject() }); } catch (_) {}
      }
    } catch (e) {
      console.warn('Backend ticket handover warning:', e);
    }
  }

  res.json({
    success: true,
    data: results,
    message: `Handover complete: ${results.tasks} tasks, ${results.leads} leads, ${results.projects} projects, ${results.tickets} tickets reassigned to ${targetEmp.name}`
  });
});

module.exports = {
  getEmployees,
  getCurrentUser,
  switchCurrentUser,
  getEmployeeById,
  getEmployeeCredentials,
  createEmployee,
  updateEmployee,
  updateEmployeePermissions,
  deleteEmployee,
  handoverEmployeeWork
};

