/**
 * @file channelMembership.js
 * @description Resolves dynamic channel/group membership (auto-join rules + manual overrides).
 */

const SPECIAL_TOKENS = new Set(['all', 'all_it', 'all_marketing']);

const getTodayIst = () => {
  const d = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
  return d.toISOString().slice(0, 10);
};

const isEmployeeArchivedServer = (emp, todayStr = null) => {
  if (!emp) return false;
  const status = String(emp.status || '').toLowerCase().trim();
  if (['resigned', 'relieved', 'inactive', 'terminated', 'suspended', 'resigned_archived', 'ex_employee'].includes(status)) {
    return true;
  }
  if (emp.isActive === false || emp.isArchived === true) return true;
  if (emp.resignation?.isRelieved) return true;
  if (emp.resignation?.status === 'approved') {
    const lwd = emp.resignation.approvedLastWorkingDay || emp.resignation.requestedLastWorkingDay;
    if (lwd) {
      const today = todayStr || getTodayIst();
      if (String(lwd).slice(0, 10) < today) return true;
    }
  }
  return false;
};

const isPrivilegedOversight = (emp) => {
  if (!emp) return false;
  const sys = String(emp.systemRole || '').toLowerCase();
  const role = String(emp.role || '').toLowerCase();
  return Boolean(
    emp.isAdmin ||
    emp.isSuperAdmin ||
    emp.isDelegatedAdmin ||
    sys === 'admin' ||
    sys === 'hr' ||
    sys === 'team_leader' ||
    role.includes('lead') ||
    role.includes('hr') ||
    role.includes('manager')
  );
};

const isEmployeeInTrack = (emp, track) => {
  if (!emp) return false;
  const code = String(emp.employeeCode || '').toUpperCase().trim();
  const dept = String(emp.department || '').toLowerCase();
  if (track === 'it') {
    return (
      code.startsWith('DEV-') ||
      dept.includes('development') ||
      dept.includes('software') ||
      dept.includes('engineering') ||
      dept.includes('qa') ||
      dept.includes('devops') ||
      dept.includes('ui/ux') ||
      dept.includes('tech')
    );
  }
  if (track === 'marketing') {
    return (
      code.startsWith('DM-') ||
      dept.includes('marketing') ||
      dept.includes('seo') ||
      dept.includes('content') ||
      dept.includes('social') ||
      dept.includes('growth')
    );
  }
  return false;
};

const matchEmployeeByKeys = (emp, keySet) => {
  if (!emp || !keySet || keySet.size === 0) return false;
  const keys = [emp._id, emp.id, emp.employeeCode, emp.email]
    .filter(Boolean)
    .map(v => String(v).trim().toLowerCase());
  return keys.some(k => keySet.has(k));
};

/**
 * Resolves the effective members list for a channel/group conversation.
 */
const resolveChannelMembers = (conv, activeEmployees = []) => {
  const rawMembers = [
    ...(Array.isArray(conv?.members) ? conv.members : []),
    ...(Array.isArray(conv?.participants) ? conv.participants : [])
  ].filter(Boolean).map(v => String(v).trim());

  const excludedSet = new Set(
    (Array.isArray(conv?.excludedMembers) ? conv.excludedMembers : [])
      .filter(Boolean)
      .map(v => String(v).trim().toLowerCase())
  );

  const explicitSet = new Set(
    rawMembers
      .filter(v => !SPECIAL_TOKENS.has(v.toLowerCase()))
      .map(v => v.toLowerCase())
  );

  // Always include creator if present and not explicitly excluded
  [conv?.createdBy, conv?.creatorCode]
    .filter(Boolean)
    .map(v => String(v).trim().toLowerCase())
    .forEach(k => {
      if (!excludedSet.has(k)) explicitSet.add(k);
    });

  const convId = String(conv?.id || '').toLowerCase();
  const isAllChannel = convId === 'channel_general' || convId === 'channel_announcements' || rawMembers.some(m => m.toLowerCase() === 'all');
  const isItChannel = convId === 'channel_it_dev' || rawMembers.some(m => m.toLowerCase() === 'all_it');
  const isMarketingChannel = convId === 'channel_marketing' || rawMembers.some(m => m.toLowerCase() === 'all_marketing');

  const resolvedMembers = [];
  const memberIds = new Set();

  (activeEmployees || []).forEach(emp => {
    if (!emp) return;
    if (isEmployeeArchivedServer(emp)) return;
    if (matchEmployeeByKeys(emp, excludedSet)) return;

    let included = matchEmployeeByKeys(emp, explicitSet);
    if (!included && isAllChannel) {
      included = true;
    } else if (!included && isItChannel) {
      included = isPrivilegedOversight(emp) || isEmployeeInTrack(emp, 'it') || isEmployeeInTrack(emp, 'marketing');
    } else if (!included && isMarketingChannel) {
      included = isPrivilegedOversight(emp) || isEmployeeInTrack(emp, 'marketing') || isEmployeeInTrack(emp, 'it');
    }

    if (included) {
      resolvedMembers.push({
        _id: String(emp._id || ''),
        employeeCode: emp.employeeCode || '',
        name: emp.name || 'Teammate',
        avatar: emp.avatar || '',
        role: emp.role || 'Team Member',
        systemRole: emp.systemRole || 'team_member',
        department: emp.department || ''
      });
      if (emp._id) memberIds.add(String(emp._id));
      if (emp.employeeCode) memberIds.add(String(emp.employeeCode).toUpperCase());
    }
  });

  return {
    memberIds: Array.from(memberIds),
    resolvedMembers,
    isAutoChannel: isAllChannel || isItChannel || isMarketingChannel
  };
};

const canUserAccessChannel = (conv, user, resolvedMembers = []) => {
  if (!user) return true;
  if (user.isAdmin || user.isSuperAdmin || user.systemRole === 'admin' || user.permissions?.allAccess) {
    return true;
  }
  const uId = user._id ? String(user._id).trim().toLowerCase() : '';
  const uCode = user.employeeCode ? String(user.employeeCode).trim().toLowerCase() : '';
  const uEmail = user.email ? String(user.email).trim().toLowerCase() : '';

  const inResolved = (resolvedMembers || []).some(m =>
    (uId && String(m._id || '').toLowerCase() === uId) ||
    (uCode && String(m.employeeCode || '').toLowerCase() === uCode)
  );
  if (inResolved) return true;

  const rawIds = [
    ...(Array.isArray(conv?.members) ? conv.members : []),
    ...(Array.isArray(conv?.participants) ? conv.participants : []),
    conv?.createdBy,
    conv?.creatorCode
  ].filter(Boolean).map(v => String(v).trim().toLowerCase());

  if (rawIds.includes('all')) return true;
  if (uId && rawIds.includes(uId)) return true;
  if (uCode && rawIds.includes(uCode)) return true;
  if (uEmail && rawIds.includes(uEmail)) return true;
  return false;
};

module.exports = {
  isPrivilegedOversight,
  isEmployeeInTrack,
  isEmployeeArchivedServer,
  resolveChannelMembers,
  canUserAccessChannel
};
