/**
 * @file hrService.js
 * @description Centralized Enterprise Data Layer for HRMS & Employee Management.
 * 
 * ARCHITECTURAL DESIGN:
 * 1. Hybrid Backend Engine: Calls real Express/MongoDB `/api/*` endpoints when server is online.
 * 2. High-Availability Fallback: Automatically falls back to LocalStorage engine if backend is offline.
 * 3. Dynamic Scalability: Adding new employees or modifying records instantly updates all HR modules
 *    (Dashboard, Leaves, Attendance Matrix, Holidays, Appreciations) via reactive state.
 */

import { getCollection, saveCollection, KEYS, initStorage } from '../../../shared/services/storageService';
import { API_BASE, getAuthHeaders as buildJwtAuthHeaders } from '../../../shared/config/apiConfig';
import { holidaySyncService } from './holidaySyncService';
import { getCompanySettings, getShiftPolicyForDate } from '../../../shared/services/companySettingsService';
import { getLocalDateString, getIstTimeString } from '../../../shared/utils/dateUtils';

// Ensure storage is initialized
initStorage();

const getAuthUser = () => {
  try {
    const s = localStorage.getItem('ems_auth_session');
    if (!s) return null;
    const parsed = JSON.parse(s);
    const u = parsed?.user || parsed;
    if (u) {
      try {
        const rawMap = localStorage.getItem('EMS_USER_PERMISSIONS');
        const pMap = rawMap ? JSON.parse(rawMap) : {};
        const uKey = u._id || u.id || u.employeeCode || u.email;
        const freshPerms = (u._id && pMap[String(u._id)]) || (u.employeeCode && pMap[String(u.employeeCode)]) || (u.email && pMap[String(u.email).toLowerCase()]) || (uKey && pMap[uKey]);
        if (freshPerms) {
          return {
            ...u,
            permissions: { ...(u.permissions || {}), ...freshPerms },
            isDelegatedAdmin: freshPerms.isDelegatedAdmin !== undefined ? Boolean(freshPerms.isDelegatedAdmin) : Boolean(u.isDelegatedAdmin),
            delegationExpiresAt: freshPerms.delegationExpiresAt !== undefined ? freshPerms.delegationExpiresAt : u.delegationExpiresAt
          };
        }
      } catch (_) {}
    }
    return u;
  } catch (e) {
    return null;
  }
};

const getAuthHeaders = () => {
  return buildJwtAuthHeaders();
};

let hrBackendOnline = null;
let lastHrCheckTime = 0;
const HR_CACHE_TTL = 25000;
let healthCheckPromise = null;

async function checkHrBackendOnline() {
  const now = Date.now();
  if (hrBackendOnline !== null && (now - lastHrCheckTime < HR_CACHE_TTL)) {
    return hrBackendOnline;
  }
  if (healthCheckPromise) {
    return await healthCheckPromise;
  }

  healthCheckPromise = (async () => {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 2500);
      const res = await fetch(`${API_BASE}/health`, { signal: controller.signal });
      clearTimeout(timeoutId);
      const ct = res.headers.get('content-type') || '';
      if (res.ok && ct.includes('application/json')) {
        const json = await res.json().catch(() => null);
        hrBackendOnline = !!(json && (json.status === 'online' || json.status === 'ok' || json.success));
      } else {
        hrBackendOnline = false;
      }
    } catch {
      hrBackendOnline = false;
    }
    lastHrCheckTime = Date.now();
    healthCheckPromise = null;
    return hrBackendOnline;
  })();

  return await healthCheckPromise;
}

const inFlightGetRequests = new Map();
const recentClientHeartbeats = new Map();

/**
 * Safe fetch helper that attempts backend API first, falling back to local storage
 */
async function fetchWithFallback(url, options, fallbackFn) {
  const method = (options?.method || 'GET').toUpperCase();
  const isReadOp = method === 'GET';

  // Fast Circuit Breaker: If backend is known to be offline, return local fallback immediately
  // to avoid flooding console with 20 CORS preflight errors
  if (isReadOp && hrBackendOnline === false && (Date.now() - lastHrCheckTime < HR_CACHE_TTL)) {
    try {
      return await fallbackFn();
    } catch (fbErr) {
      console.warn('Fallback error in fetchWithFallback:', fbErr);
      return [];
    }
  }

  // Coalesce identical concurrent GET requests in the same browser tab
  if (isReadOp && inFlightGetRequests.has(url)) {
    return inFlightGetRequests.get(url);
  }

  const execPromise = (async () => {
    try {
      const controller = new AbortController();
      const timeoutMs = isReadOp ? 8000 : 15000;
      const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

      const res = await fetch(url, {
        ...options,
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeaders(),
          ...(options?.headers || {})
        },
        signal: controller.signal
      });
      clearTimeout(timeoutId);

      const ct = res.headers.get('content-type') || '';
      const isJson = ct.includes('application/json');

      if (res.ok && isJson) {
        hrBackendOnline = true;
        lastHrCheckTime = Date.now();
        const json = await res.json().catch(() => null);
        if (json !== null) {
          return json.data !== undefined ? json.data : json;
        }
      } else {
        const errJson = isJson ? await res.json().catch(() => null) : null;
        // For mutation requests (POST/PUT/DELETE), propagate auth/validation/conflict errors to user
        if (!isReadOp && errJson?.message) {
          if ([400, 401, 403, 409, 422].includes(res.status)) {
            throw new Error(errJson.message);
          }
        }
        if (res.status !== 429) {
          hrBackendOnline = false;
          lastHrCheckTime = Date.now();
        }
      }
    } catch (err) {
      // Only rethrow validation/conflict errors on explicit write operations (POST/PUT/DELETE)
      if (!isReadOp && err?.message && !err.message.includes('fetch') && !err.message.includes('abort') && !err.message.includes('network') && !err.message.includes('Failed to fetch')) {
        throw err;
      }
      hrBackendOnline = false;
      lastHrCheckTime = Date.now();
    }

    try {
      return await fallbackFn();
    } catch (fbErr) {
      console.warn('Fallback error in fetchWithFallback:', fbErr);
      return [];
    }
  })();

  if (isReadOp) {
    inFlightGetRequests.set(url, execPromise);
    execPromise.finally(() => {
      if (inFlightGetRequests.get(url) === execPromise) {
        inFlightGetRequests.delete(url);
      }
    });
  }

  return execPromise;
}

export const hrService = {
  isBackendOnline() {
    return hrBackendOnline === true;
  },
  markBackendOnline(status = true) {
    hrBackendOnline = Boolean(status);
    lastHrCheckTime = Date.now();
  },
  // =========================================================================
  // 👥 EMPLOYEES & WORKFORCE MANAGEMENT
  // =========================================================================
  
  async getEmployees(params = {}) {
    const result = await fetchWithFallback(`${API_BASE}/employees`, { method: 'GET' }, async () => {
      return getCollection(KEYS.EMPLOYEES);
    });

    const backendList = Array.isArray(result) ? result : (result?.data || []);
    const localList = getCollection(KEYS.EMPLOYEES) || [];

    // Prioritize authoritative MongoDB Atlas database records
    let finalEmployees = backendList.length > 0 ? backendList : localList;
    if (backendList.length > 0) {
      try {
        localStorage.setItem(KEYS.EMPLOYEES, JSON.stringify(backendList));
        // Hydrate EMS_USER_PERMISSIONS cache from authoritative database records
        const rawMap = localStorage.getItem('EMS_USER_PERMISSIONS');
        const parsedMap = rawMap ? JSON.parse(rawMap) : {};
        backendList.forEach(emp => {
          if (emp.permissions && typeof emp.permissions === 'object') {
            if (emp._id) parsedMap[String(emp._id)] = emp.permissions;
            if (emp.employeeCode) parsedMap[String(emp.employeeCode)] = emp.permissions;
            if (emp.email) parsedMap[String(emp.email).toLowerCase()] = emp.permissions;
          }
        });
        localStorage.setItem('EMS_USER_PERMISSIONS', JSON.stringify(parsedMap));
      } catch (_) {}
    }

    let filtered = finalEmployees;
    if (params.department && params.department !== 'all') {
      filtered = filtered.filter(e => e.department === params.department);
    }
    if (params.search) {
      const q = params.search.toLowerCase();
      filtered = filtered.filter(e =>
        e.name?.toLowerCase().includes(q) ||
        e.email?.toLowerCase().includes(q) ||
        e.role?.toLowerCase().includes(q) ||
        e.employeeCode?.toLowerCase().includes(q)
      );
    }
    return filtered;
  },

  async getCurrentUser() {
    const authUser = getAuthUser();
    if (authUser) {
      const employees = getCollection(KEYS.EMPLOYEES) || [];
      const matched = employees.find(e =>
        (authUser._id && String(e._id) === String(authUser._id)) ||
        (authUser.employeeCode && String(e.employeeCode) === String(authUser.employeeCode)) ||
        (authUser.email && e.email?.toLowerCase() === authUser.email?.toLowerCase())
      );
      if (matched) return { ...authUser, ...matched, isCurrentUser: true };
      return authUser;
    }

    return fetchWithFallback(`${API_BASE}/employees/current`, { method: 'GET' }, async () => {
      try {
        const savedAuth = localStorage.getItem('ems_auth_session');
        if (savedAuth) {
          const parsedAuth = JSON.parse(savedAuth);
          const employees = getCollection(KEYS.EMPLOYEES) || [];
          const matched = employees.find(e => e._id === parsedAuth._id || e.id === parsedAuth._id || e.email?.toLowerCase() === parsedAuth.email?.toLowerCase());
          if (matched) return { ...parsedAuth, ...matched, isCurrentUser: true };
          return parsedAuth;
        }
      } catch (e) {}
      return null;
    });
  },

  async createEmployee(employeeData) {
    const empCode = (employeeData.employeeCode || `EMP-${Date.now().toString().slice(-3)}`).toUpperCase();
    const systemRole = employeeData.systemRole || (employeeData.role?.toLowerCase().includes('admin') ? 'admin' : (employeeData.role?.toLowerCase().includes('hr') ? 'hr' : 'team_member'));
    const password = employeeData.password || 'emp12345';
    const permissions = employeeData.permissions || {};

    const fullEmpData = {
      ...employeeData,
      employeeCode: empCode,
      systemRole,
      password,
      permissions
    };

    // MongoDB-authoritative creation: never silently create a fake local-only employee that cannot log in on other devices
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 15000);
    let result = null;
    try {
      const res = await fetch(`${API_BASE}/employees`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeaders()
        },
        body: JSON.stringify(fullEmpData),
        signal: controller.signal
      });
      clearTimeout(timeoutId);

      const ct = res.headers.get('content-type') || '';
      const json = ct.includes('application/json') ? await res.json().catch(() => null) : null;

      if (!res.ok) {
        const serverMsg = json?.message || `Server returned error ${res.status} while registering employee. Please try again.`;
        throw new Error(serverMsg);
      }

      hrBackendOnline = true;
      lastHrCheckTime = Date.now();
      result = json?.data !== undefined ? json.data : json;
    } catch (err) {
      clearTimeout(timeoutId);
      if (err?.name === 'AbortError') {
        throw new Error('Server is waking up or slow right now. Please wait 5 seconds and click Create Employee again.');
      }
      throw new Error(err?.message || 'Could not reach database server to register employee. Please try again.');
    }

    // Update local cache WITHOUT storing plaintext password in localStorage
    try {
      const localEmps = getCollection(KEYS.EMPLOYEES) || [];
      const idx = localEmps.findIndex(e => e._id === result?._id || e.employeeCode === empCode || e.email === employeeData.email);
      const { password: _stripPass, ...safeFullEmpData } = fullEmpData;
      const finalized = { ...safeFullEmpData, ...(result || {}), systemRole, permissions };
      delete finalized.password;
      if (idx >= 0) {
        localEmps[idx] = finalized;
      } else {
        localEmps.push(finalized);
      }
      saveCollection(KEYS.EMPLOYEES, localEmps);

      if (permissions && Object.keys(permissions).length > 0) {
        const rawMap = localStorage.getItem('EMS_USER_PERMISSIONS');
        const parsed = rawMap ? JSON.parse(rawMap) : {};
        parsed[empCode] = permissions;
        if (result?._id) parsed[result._id] = permissions;
        localStorage.setItem('EMS_USER_PERMISSIONS', JSON.stringify(parsed));
      }

      window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: KEYS.EMPLOYEES } }));
      return finalized;
    } catch (e) {
      console.warn('Error syncing created employee to storage:', e);
      return result;
    }
  },

  async updateEmployee(employeeId, updateData) {
    const result = await fetchWithFallback(`${API_BASE}/employees/${employeeId}`, {
      method: 'PUT',
      body: JSON.stringify(updateData)
    }, async () => {
      const employees = getCollection(KEYS.EMPLOYEES);
      let index = employees.findIndex(e => 
        e._id === employeeId || 
        e.employeeCode === employeeId || 
        (updateData.email && e.email?.toLowerCase() === updateData.email?.toLowerCase()) || 
        (e.isCurrentUser && updateData.isCurrentUser) ||
        ((employeeId === 'emp_admin' || updateData.systemRole === 'admin') && (e.systemRole === 'admin' || e.isAdmin))
      );
      if (index === -1) {
        const currIdx = employees.findIndex(e => e.isCurrentUser || e.systemRole === 'admin' || e.isAdmin);
        if (currIdx !== -1) {
          employees[currIdx] = { ...employees[currIdx], ...updateData, updatedAt: new Date().toISOString() };
          saveCollection(KEYS.EMPLOYEES, employees);
          return employees[currIdx];
        }
        // If still not found, create new record
        const newRecord = { _id: employeeId || `emp_${Date.now()}`, ...updateData, updatedAt: new Date().toISOString() };
        employees.push(newRecord);
        saveCollection(KEYS.EMPLOYEES, employees);
        return newRecord;
      }

      let updatedHistory = updateData.passwordHistory || employees[index].passwordHistory || [];
      if (updateData.password && employees[index].password && employees[index].password !== updateData.password) {
        const historyEntry = {
          password: employees[index].password,
          changedAt: new Date().toISOString(),
          changedBy: 'User/Admin'
        };
        updatedHistory = [historyEntry, ...(Array.isArray(updatedHistory) ? updatedHistory : [])];
      }

      employees[index] = {
        ...employees[index],
        ...updateData,
        passwordHistory: updatedHistory,
        passwordUpdatedAt: updateData.password ? new Date().toISOString() : employees[index].passwordUpdatedAt,
        updatedAt: new Date().toISOString()
      };
      saveCollection(KEYS.EMPLOYEES, employees);
      return employees[index];
    });

    try {
      const localEmps = getCollection(KEYS.EMPLOYEES) || [];
      const idx = localEmps.findIndex(e => 
        e._id === employeeId || 
        e.employeeCode === employeeId || 
        (updateData.email && e.email?.toLowerCase() === updateData.email?.toLowerCase()) || 
        (e.isCurrentUser && updateData.isCurrentUser) ||
        ((employeeId === 'emp_admin' || updateData.systemRole === 'admin') && (e.systemRole === 'admin' || e.isAdmin))
      );
      if (idx >= 0) {
        let localHistory = updateData.passwordHistory || localEmps[idx].passwordHistory || [];
        if (updateData.password && localEmps[idx].password && localEmps[idx].password !== updateData.password) {
          const entry = {
            password: localEmps[idx].password,
            changedAt: new Date().toISOString(),
            changedBy: 'User/Admin'
          };
          localHistory = [entry, ...(Array.isArray(localHistory) ? localHistory : [])];
        }
        localEmps[idx] = {
          ...localEmps[idx],
          ...updateData,
          ...(result || {}),
          passwordHistory: result?.passwordHistory || localHistory,
          passwordUpdatedAt: updateData.password ? new Date().toISOString() : localEmps[idx].passwordUpdatedAt
        };
        saveCollection(KEYS.EMPLOYEES, localEmps);
      }
      if (updateData.permissions) {
        const rawMap = localStorage.getItem('EMS_USER_PERMISSIONS');
        const parsed = rawMap ? JSON.parse(rawMap) : {};
        parsed[employeeId] = updateData.permissions;
        if (localEmps[idx]?.employeeCode) parsed[localEmps[idx].employeeCode] = updateData.permissions;
        localStorage.setItem('EMS_USER_PERMISSIONS', JSON.stringify(parsed));
      }
      window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: KEYS.EMPLOYEES } }));
    } catch (e) {}

    return result;
  },

  async updateEmployeePermissions(employeeId, { permissions, isDelegatedAdmin, delegationExpiresAt, systemRole }) {
    const payload = { permissions, isDelegatedAdmin, delegationExpiresAt, systemRole };
    const result = await fetchWithFallback(API_BASE + '/employees/' + employeeId + '/permissions', {
      method: 'PUT',
      body: JSON.stringify(payload)
    }, async () => {
      const employees = getCollection(KEYS.EMPLOYEES) || [];
      let index = employees.findIndex(e => 
        e._id === employeeId || 
        e.employeeCode === employeeId
      );
      if (index !== -1) {
        employees[index] = { 
          ...employees[index], 
          ...(permissions !== undefined ? { permissions } : {}),
          ...(isDelegatedAdmin !== undefined ? { isDelegatedAdmin: Boolean(isDelegatedAdmin) } : {}),
          ...(delegationExpiresAt !== undefined ? { delegationExpiresAt } : {}),
          ...(systemRole ? { systemRole } : {}),
          updatedAt: new Date().toISOString() 
        };
        saveCollection(KEYS.EMPLOYEES, employees);
        return employees[index];
      }
      return null;
    });

    const updatedEmp = result?.data || result?.employee || result;

    try {
      const localEmps = getCollection(KEYS.EMPLOYEES) || [];
      const idx = localEmps.findIndex(e => 
        e._id === employeeId || 
        e.employeeCode === employeeId
      );
      if (idx >= 0 && updatedEmp) {
        localEmps[idx] = { ...localEmps[idx], ...updatedEmp };
        saveCollection(KEYS.EMPLOYEES, localEmps);
      }
      if (permissions) {
        const rawMap = localStorage.getItem('EMS_USER_PERMISSIONS');
        const parsed = rawMap ? JSON.parse(rawMap) : {};
        if (employeeId) parsed[String(employeeId)] = permissions;
        if (updatedEmp?.employeeCode) parsed[String(updatedEmp.employeeCode)] = permissions;
        if (updatedEmp?._id) parsed[String(updatedEmp._id)] = permissions;
        if (updatedEmp?.email) parsed[String(updatedEmp.email).toLowerCase()] = permissions;
        localStorage.setItem('EMS_USER_PERMISSIONS', JSON.stringify(parsed));
      }
      window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: KEYS.EMPLOYEES } }));
      window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: 'EMS_USER_PERMISSIONS' } }));
      window.dispatchEvent(new CustomEvent('ems_permissions_updated', {
        detail: {
          employeeId: updatedEmp?._id || employeeId,
          employeeCode: updatedEmp?.employeeCode,
          email: updatedEmp?.email,
          permissions,
          isDelegatedAdmin,
          delegationExpiresAt,
          systemRole
        }
      }));
    } catch (e) {
      console.warn('Error caching updated employee permissions:', e);
    }

    return updatedEmp;
  },

  async deleteEmployee(employeeId) {
    const res = await fetchWithFallback(`${API_BASE}/employees/${employeeId}`, {
      method: 'DELETE'
    }, async () => {
      let employees = getCollection(KEYS.EMPLOYEES);
      employees = employees.filter(e => String(e._id || e.id) !== String(employeeId) && e.employeeCode !== employeeId);
      saveCollection(KEYS.EMPLOYEES, employees);
      return { success: true };
    });

    try {
      const employees = (getCollection(KEYS.EMPLOYEES) || []).filter(
        e => String(e._id || e.id) !== String(employeeId) && e.employeeCode !== employeeId
      );
      saveCollection(KEYS.EMPLOYEES, employees);
      window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: KEYS.EMPLOYEES } }));
    } catch (_) {}

    return res;
  },

  // =========================================================================
  // 🌴 LEAVES MANAGEMENT
  // =========================================================================

  async getLeaves(filters = {}) {
    const query = new URLSearchParams();
    if (filters.employeeId && filters.employeeId !== 'all') query.append('employeeId', filters.employeeId);
    if (filters.status && filters.status !== 'all') query.append('status', filters.status);
    if (filters.leaveType && filters.leaveType !== 'all') query.append('leaveType', filters.leaveType);
    if (filters.search) query.append('search', filters.search);

    const result = await fetchWithFallback(`${API_BASE}/leaves?${query.toString()}`, { method: 'GET' }, async () => {
      let leaves = getCollection(KEYS.LEAVES);
      const authUser = getAuthUser();
      const isPrivileged = authUser && (authUser.isAdmin || authUser.systemRole === 'admin' || authUser.systemRole === 'hr' || authUser.role === 'Administrator' || authUser.role === 'HR Manager' || authUser.permissions?.approveLeaves || authUser.permissions?.allAccess);

      // Scoping: Non-privileged users view leaves where they are either applicant or designated reviewer
      if (!isPrivileged && authUser) {
        const uId = String(authUser._id || authUser.id || '').trim();
        const uCode = String(authUser.employeeCode || '').trim();
        const uName = String(authUser.name || '').trim().toLowerCase();
        const uEmail = String(authUser.email || '').trim().toLowerCase();

        leaves = leaves.filter(l => {
          const isApplicant =
            (uId && (l.employeeId === uId || l.employee === uId)) ||
            (uCode && (l.employeeCode === uCode || l.employeeId === uCode)) ||
            (uName && l.employeeName && l.employeeName.toLowerCase() === uName) ||
            (uEmail && l.employeeEmail && l.employeeEmail.toLowerCase() === uEmail);

          const lAppId = String(l.appliedToId || l.approverId || '').trim();
          const lAppCode = String(l.appliedToCode || '').trim();
          const lAppName = String(l.appliedToName || l.approverName || '').trim().toLowerCase();
          const lAppEmail = String(l.appliedToEmail || l.approverEmail || '').trim().toLowerCase();

          const isApprover =
            (uId && lAppId && (uId === lAppId || uId.toLowerCase() === lAppId.toLowerCase())) ||
            (uCode && lAppId && (uCode === lAppId || uCode.toLowerCase() === lAppId.toLowerCase())) ||
            (uCode && lAppCode && (uCode === lAppCode || uCode.toLowerCase() === lAppCode.toLowerCase())) ||
            (uName && lAppName && uName === lAppName) ||
            (uEmail && lAppEmail && uEmail === lAppEmail);

          return isApplicant || isApprover;
        });
      } else if (filters.employeeId && filters.employeeId !== 'all') {
        leaves = leaves.filter(l => l.employeeId === filters.employeeId || l.employee === filters.employeeId || l.employeeCode === filters.employeeId);
      }

      if (filters.status && filters.status !== 'all') {
        leaves = leaves.filter(l => l.status.toLowerCase() === filters.status.toLowerCase());
      }
      if (filters.leaveType && filters.leaveType !== 'all') {
        leaves = leaves.filter(l => l.leaveType === filters.leaveType);
      }
      if (filters.search) {
        const q = filters.search.toLowerCase();
        leaves = leaves.filter(l => 
          l.employeeName?.toLowerCase().includes(q) ||
          l.leaveType?.toLowerCase().includes(q) ||
          l.reason?.toLowerCase().includes(q)
        );
      }
      if (filters.startDate && filters.endDate) {
        leaves = leaves.filter(l => l.startDate >= filters.startDate && l.endDate <= filters.endDate);
      }

      return leaves;
    });

    let ackList = [];
    try {
      ackList = JSON.parse(localStorage.getItem('ems_acknowledged_leaves') || '[]');
    } catch (_) {}
    const ackSet = new Set(ackList.map(String));

    const finalLeaves = (Array.isArray(result) ? result : (result?.data || [])).map(l => ({
      ...l,
      isAcknowledged: Boolean(l.isAcknowledged || ackSet.has(String(l._id)))
    }));

    return finalLeaves;
  },

  async createLeave(leaveData) {
    const authUser = getAuthUser();
    const enriched = {
      ...leaveData,
      employeeId: leaveData.employeeId || authUser?._id || authUser?.employeeCode || '',
      employeeName: leaveData.employeeName || authUser?.name || 'Employee',
      employeeCode: leaveData.employeeCode || authUser?.employeeCode || '',
      employeeRole: leaveData.employeeRole || authUser?.role || 'Team Member',
      appliedToId: leaveData.appliedToId || '',
      appliedToCode: leaveData.appliedToCode || '',
      appliedToEmail: leaveData.appliedToEmail || '',
      appliedToName: leaveData.appliedToName || 'Reviewer',
      appliedToRole: leaveData.appliedToRole || 'Approver',
      appliedToAvatar: leaveData.appliedToAvatar || ''
    };
    const createdLeave = await fetchWithFallback(`${API_BASE}/leaves`, {
      method: 'POST',
      body: JSON.stringify(enriched)
    }, async () => {
      const leaves = getCollection(KEYS.LEAVES) || [];
      const empKey = enriched.employeeId || enriched.employee || enriched.employeeCode;
      const finalStart = enriched.startDate;
      const finalEnd = enriched.endDate || enriched.startDate;

      const overlap = leaves.find(l => {
        if (l.status !== 'pending' && l.status !== 'approved') return false;
        const matchesEmp = String(l.employeeId || l.employee?._id || l.employee) === String(empKey) ||
          (enriched.employeeCode && String(l.employeeCode || '').toUpperCase() === String(enriched.employeeCode).toUpperCase());
        if (!matchesEmp) return false;
        const exStart = l.startDate;
        const exEnd = l.endDate || l.startDate;
        if (!exStart || !exEnd) return false;
        return finalStart <= exEnd && finalEnd >= exStart;
      });

      if (overlap) {
        throw new Error(`Cannot apply: An active leave application (${overlap.status.toUpperCase()}) already exists from ${overlap.startDate} to ${overlap.endDate || overlap.startDate}.`);
      }

      const newLeave = {
        _id: `leave_${Date.now()}`,
        ...enriched,
        status: 'pending',
        appliedOn: new Date().toISOString()
      };
      leaves.unshift(newLeave);
      saveCollection(KEYS.LEAVES, leaves);
      window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: KEYS.LEAVES } }));
      return newLeave;
    });

    if (createdLeave) {
      const leaves = getCollection(KEYS.LEAVES) || [];
      const idx = leaves.findIndex(l => String(l._id || l.id) === String(createdLeave._id || createdLeave.id));
      if (idx === -1) {
        leaves.unshift(createdLeave);
      } else {
        leaves[idx] = createdLeave;
      }
      saveCollection(KEYS.LEAVES, leaves);
      window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: KEYS.LEAVES } }));

      // Deduct employee leave balance upon leave application
      if (createdLeave.isPaid !== false && createdLeave.leaveType !== 'Unpaid Leave') {
        let employees = getCollection(KEYS.EMPLOYEES) || [];
        const targetEmpKey = createdLeave.employeeId || createdLeave.employee || createdLeave.employeeCode;
        const empIdx = employees.findIndex(e =>
          String(e._id) === String(targetEmpKey) ||
          (e.employeeCode && (e.employeeCode === targetEmpKey || e.employeeCode === createdLeave.employeeCode)) ||
          (e.name && createdLeave.employeeName && e.name.toLowerCase() === createdLeave.employeeName.toLowerCase())
        );

        if (empIdx >= 0) {
          const emp = employees[empIdx];
          const balance = { ...(emp.leaveBalance || { casual: 10, sick: 8, earned: 15, maternity: 0 }) };
          const days = Number(createdLeave.durationDays) || 1;
          const lt = (createdLeave.leaveType || '').toLowerCase();

          if (lt.includes('cas') || lt === 'cl') balance.casual = Math.max(0, (balance.casual || 10) - days);
          else if (lt.includes('sic') || lt === 'sl') balance.sick = Math.max(0, (balance.sick || 8) - days);
          else if (lt.includes('earn') || lt.includes('ann') || lt.includes('paid') || lt === 'el') balance.earned = Math.max(0, (balance.earned || 15) - days);
          else if (lt.includes('mat') || lt.includes('pat')) balance.maternity = Math.max(0, (balance.maternity || 0) - days);
          else {
            if ((balance.casual || 0) >= days) balance.casual -= days;
            else balance.earned = Math.max(0, (balance.earned || 0) - days);
          }

          emp.leaveBalance = balance;
          employees[empIdx] = emp;
          saveCollection(KEYS.EMPLOYEES, employees);
          window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: KEYS.EMPLOYEES } }));

          const authRaw = localStorage.getItem('ems_auth_session') || localStorage.getItem('hrms_current_user');
          if (authRaw) {
            try {
              const authObj = JSON.parse(authRaw);
              if (authObj && (String(authObj._id) === String(emp._id) || authObj.employeeCode === emp.employeeCode)) {
                const updatedAuth = { ...authObj, leaveBalance: balance };
                localStorage.setItem('ems_auth_session', JSON.stringify(updatedAuth));
                localStorage.setItem('hrms_current_user', JSON.stringify(updatedAuth));
                window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: 'ems_auth_session' } }));
              }
            } catch (_) {}
          }
        }
      }
    }
    return createdLeave;
  },

  async updateLeaveStatus(leaveId, status, approverName = 'HR Admin', rejectionReason = '') {
    let approverCode = '';
    const codeMatch = approverName.match(/\(([^)]+)\)/);
    if (codeMatch) approverCode = codeMatch[1].trim();

    const updateLocalState = (targetLeave, updatedEmployeeBalance = null) => {
      const leaves = getCollection(KEYS.LEAVES) || [];
      const index = leaves.findIndex(l => String(l._id || l.id) === String(leaveId));
      const previousStatus = index !== -1 ? leaves[index].status : targetLeave.status;

      if (index !== -1) {
        leaves[index] = {
          ...leaves[index],
          ...targetLeave,
          status,
          approvedBy: status === 'approved' ? approverName : null,
          approvedByCode: status === 'approved' ? approverCode : null,
          rejectedBy: status === 'rejected' ? approverName : null,
          rejectedByCode: status === 'rejected' ? approverCode : null,
          cancelledBy: status === 'cancelled' ? approverName : null,
          cancelledByCode: status === 'cancelled' ? approverCode : null,
          rejectionReason: status === 'rejected' ? (rejectionReason || 'Declined by reviewer') : null,
          cancellationReason: status === 'cancelled' ? (rejectionReason || 'Cancelled by reviewer') : null,
          actionBy: approverName,
          actionByCode: approverCode,
          actionDate: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        };
        saveCollection(KEYS.LEAVES, leaves);
      }

      // Update employee leave balance in local collection
      let employees = getCollection(KEYS.EMPLOYEES) || [];
      const targetEmpKey = targetLeave.employeeId || targetLeave.employee || targetLeave.employeeCode;
      const empIdx = employees.findIndex(e =>
        String(e._id) === String(targetEmpKey) ||
        (e.employeeCode && (e.employeeCode === targetEmpKey || e.employeeCode === targetLeave.employeeCode)) ||
        (e.name && targetLeave.employeeName && e.name.toLowerCase() === targetLeave.employeeName.toLowerCase())
      );

      if (empIdx >= 0) {
        const emp = employees[empIdx];
        let balance = updatedEmployeeBalance || { ...(emp.leaveBalance || { casual: 10, sick: 8, earned: 15, maternity: 0 }) };
        const days = Number(targetLeave.durationDays) || 1;
        const lt = (targetLeave.leaveType || '').toLowerCase();

        if (!updatedEmployeeBalance) {
          // If previous was pending, it was already deducted on apply; only deduct if previously cancelled or rejected
          if (status === 'approved' && previousStatus !== 'approved' && previousStatus !== 'pending') {
            // Deduct on approval
            if (lt.includes('cas') || lt === 'cl') balance.casual = Math.max(0, (balance.casual || 10) - days);
            else if (lt.includes('sic') || lt === 'sl') balance.sick = Math.max(0, (balance.sick || 8) - days);
            else if (lt.includes('earn') || lt.includes('ann') || lt.includes('paid') || lt === 'el') balance.earned = Math.max(0, (balance.earned || 15) - days);
            else if (lt.includes('mat') || lt.includes('pat')) balance.maternity = Math.max(0, (balance.maternity || 0) - days);
            else {
              if ((balance.casual || 0) >= days) balance.casual -= days;
              else balance.earned = Math.max(0, (balance.earned || 0) - days);
            }
          } else if ((previousStatus === 'approved' || previousStatus === 'pending') && (status === 'cancelled' || status === 'rejected')) {
            // Restore on cancellation/rejection
            if (lt.includes('cas') || lt === 'cl') balance.casual = (balance.casual || 0) + days;
            else if (lt.includes('sic') || lt === 'sl') balance.sick = (balance.sick || 0) + days;
            else if (lt.includes('earn') || lt.includes('ann') || lt.includes('paid') || lt === 'el') balance.earned = (balance.earned || 0) + days;
            else if (lt.includes('mat') || lt.includes('pat')) balance.maternity = (balance.maternity || 0) + days;
            else balance.casual = (balance.casual || 0) + days;
          }
        }

        emp.leaveBalance = balance;
        employees[empIdx] = emp;
        saveCollection(KEYS.EMPLOYEES, employees);
        window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: KEYS.EMPLOYEES } }));

        // If this is currentUser, update auth session too
        const authRaw = localStorage.getItem('ems_auth_session') || localStorage.getItem('hrms_current_user');
        if (authRaw) {
          try {
            const authObj = JSON.parse(authRaw);
            if (authObj && (String(authObj._id) === String(emp._id) || (authObj.employeeCode && emp.employeeCode && authObj.employeeCode === emp.employeeCode) || (authObj.name && emp.name && authObj.name.toLowerCase() === emp.name.toLowerCase()))) {
              const updatedAuth = { ...authObj, leaveBalance: balance };
              localStorage.setItem('ems_auth_session', JSON.stringify(updatedAuth));
              localStorage.setItem('hrms_current_user', JSON.stringify(updatedAuth));
              window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: 'ems_auth_session' } }));
            }
          } catch (_) {}
        }
      }

      // Synchronize Attendance Matrix in local mirror
      try {
        const todayStr = getLocalDateString();
        let attendance = getCollection(KEYS.ATTENDANCE) || [];
        const start = new Date(`${String(targetLeave.startDate).slice(0, 10)}T00:00:00`);
        const end = new Date(`${String(targetLeave.endDate || targetLeave.startDate).slice(0, 10)}T00:00:00`);
        const cur = new Date(start);

        if (status === 'approved') {
          while (cur <= end) {
            const dStr = getLocalDateString(cur);
            const existingIdx = attendance.findIndex(a =>
              a.date === dStr && (
                String(a.employeeId) === String(targetEmpKey) ||
                String(a.employee) === String(targetEmpKey) ||
                (a.employeeCode && (a.employeeCode === targetEmpKey || a.employeeCode === targetLeave.employeeCode))
              )
            );
            const onLeaveRec = {
              employee: targetEmpKey,
              employeeId: targetEmpKey,
              employeeName: targetLeave.employeeName,
              employeeCode: targetLeave.employeeCode,
              employeeRole: targetLeave.employeeRole,
              date: dStr,
              status: 'on_leave',
              notes: `Approved ${targetLeave.leaveType} (${targetLeave.durationDays}d)`
            };
            if (existingIdx >= 0) attendance[existingIdx] = { ...attendance[existingIdx], ...onLeaveRec };
            else attendance.push(onLeaveRec);
            cur.setDate(cur.getDate() + 1);
          }
        } else if (status === 'cancelled' || status === 'rejected') {
          while (cur <= end) {
            const dStr = getLocalDateString(cur);
            attendance = attendance.filter(a => {
              const matchesEmp = String(a.employeeId) === String(targetEmpKey) ||
                String(a.employee) === String(targetEmpKey) ||
                (a.employeeCode && (a.employeeCode === targetEmpKey || a.employeeCode === targetLeave.employeeCode));
              if (!matchesEmp || a.date !== dStr) return true;
              if (dStr > todayStr) return false; // Delete future attendance
              if (a.status === 'on_leave') return false; // Delete on_leave
              return true;
            });
            cur.setDate(cur.getDate() + 1);
          }
        }
        saveCollection(KEYS.ATTENDANCE, attendance);
        window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: KEYS.ATTENDANCE } }));
      } catch (attErr) {
        console.warn('Local attendance sync for leave failed:', attErr);
      }

      window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: KEYS.LEAVES } }));
      window.dispatchEvent(new CustomEvent('ems_leaves_updated', { detail: { leaveId, status, approverName } }));
    };

    let existingTarget = null;
    const leaves = getCollection(KEYS.LEAVES) || [];
    existingTarget = leaves.find(l => String(l._id || l.id) === String(leaveId)) || {};

    // ⚡ Optimistic local state and attendance update immediately (0ms delay!)
    const targetLeave = { ...existingTarget, status };
    updateLocalState(targetLeave);

    const resData = await fetchWithFallback(`${API_BASE}/leaves/${leaveId}/status`, {
      method: 'PUT',
      body: JSON.stringify({ status, approverName, approvedBy: approverName, approverCode, rejectionReason, cancellationReason: rejectionReason })
    }, async () => {
      return targetLeave;
    });

    const leaveData = (resData && resData.data) ? resData.data : resData;
    const updatedEmpBal = (resData && resData.updatedEmployee && resData.updatedEmployee.leaveBalance)
      ? resData.updatedEmployee.leaveBalance
      : null;

    if (updatedEmpBal || (leaveData && leaveData._id)) {
      updateLocalState(leaveData || targetLeave, updatedEmpBal);
    }
    return leaveData || targetLeave;
  },

  async acknowledgeLeave(leaveId) {
    if (!leaveId) return null;
    try {
      const stored = JSON.parse(localStorage.getItem('ems_acknowledged_leaves') || '[]');
      if (!stored.includes(String(leaveId))) {
        stored.push(String(leaveId));
        localStorage.setItem('ems_acknowledged_leaves', JSON.stringify(stored));
      }
    } catch (_) {}

    // Update in localStorage collection
    const leaves = getCollection(KEYS.LEAVES);
    const index = leaves.findIndex(l => String(l._id) === String(leaveId));
    if (index >= 0) {
      leaves[index].isAcknowledged = true;
      saveCollection(KEYS.LEAVES, leaves);
    }

    // Call backend API if online
    try {
      await fetchWithFallback(`${API_BASE}/leaves/${leaveId}/acknowledge`, {
        method: 'PATCH'
      }, async () => ({ success: true, _id: leaveId, isAcknowledged: true }));
    } catch (_) {}

    window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: KEYS.LEAVES } }));
    return index >= 0 ? leaves[index] : { _id: leaveId, isAcknowledged: true };
  },

  async deleteLeave(leaveId) {
    if (!leaveId) return false;

    const restoreLocalBalanceAndAttendance = (targetLeave, updatedBalance = null) => {
      if (!targetLeave) return;
      const days = Number(targetLeave.durationDays) || 1;
      const targetEmpKey = targetLeave.employeeId || targetLeave.employee || targetLeave.employeeCode;

      // 1. Restore employee leave balance if leave was paid and was pending or approved
      if (targetLeave.isPaid !== false && targetLeave.leaveType !== 'Unpaid Leave' && (targetLeave.status === 'pending' || targetLeave.status === 'approved')) {
        let employees = getCollection(KEYS.EMPLOYEES) || [];
        const empIdx = employees.findIndex(e =>
          String(e._id) === String(targetEmpKey) ||
          (e.employeeCode && (e.employeeCode === targetEmpKey || e.employeeCode === targetLeave.employeeCode)) ||
          (e.name && targetLeave.employeeName && e.name.toLowerCase() === targetLeave.employeeName.toLowerCase())
        );

        if (empIdx >= 0) {
          const emp = employees[empIdx];
          let balance = updatedBalance || { ...(emp.leaveBalance || { casual: 10, sick: 8, earned: 15, maternity: 0 }) };
          if (!updatedBalance) {
            const lt = (targetLeave.leaveType || '').toLowerCase();
            if (lt.includes('cas') || lt === 'cl') balance.casual = (balance.casual || 0) + days;
            else if (lt.includes('sic') || lt === 'sl') balance.sick = (balance.sick || 0) + days;
            else if (lt.includes('earn') || lt.includes('ann') || lt.includes('paid') || lt === 'el') balance.earned = (balance.earned || 0) + days;
            else if (lt.includes('mat') || lt.includes('pat')) balance.maternity = (balance.maternity || 0) + days;
            else balance.casual = (balance.casual || 0) + days;
          }

          emp.leaveBalance = balance;
          employees[empIdx] = emp;
          saveCollection(KEYS.EMPLOYEES, employees);
          window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: KEYS.EMPLOYEES } }));

          // Update active auth session if current user
          const authRaw = localStorage.getItem('ems_auth_session') || localStorage.getItem('hrms_current_user');
          if (authRaw) {
            try {
              const authObj = JSON.parse(authRaw);
              if (authObj && (String(authObj._id) === String(emp._id) || authObj.employeeCode === emp.employeeCode || (authObj.name && emp.name && authObj.name.toLowerCase() === emp.name.toLowerCase()))) {
                const updatedAuth = { ...authObj, leaveBalance: balance };
                localStorage.setItem('ems_auth_session', JSON.stringify(updatedAuth));
                localStorage.setItem('hrms_current_user', JSON.stringify(updatedAuth));
                window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: 'ems_auth_session' } }));
              }
            } catch (_) {}
          }
        }
      }

      // 2. Clean up attendance matrix if leave was approved
      if (targetLeave.status === 'approved') {
        const todayStr = getLocalDateString();
        let attendance = getCollection(KEYS.ATTENDANCE) || [];
        const start = new Date(`${String(targetLeave.startDate).slice(0, 10)}T00:00:00`);
        const end = new Date(`${String(targetLeave.endDate || targetLeave.startDate).slice(0, 10)}T00:00:00`);
        const cur = new Date(start);
        while (cur <= end) {
          const dStr = getLocalDateString(cur);
          attendance = attendance.filter(a => {
            const matchesEmp = String(a.employeeId) === String(targetEmpKey) ||
              String(a.employee) === String(targetEmpKey) ||
              (a.employeeCode && (a.employeeCode === targetEmpKey || a.employeeCode === targetLeave.employeeCode));
            if (!matchesEmp || a.date !== dStr) return true;
            if (dStr > todayStr) return false;
            if (a.status === 'on_leave') return false;
            return true;
          });
          cur.setDate(cur.getDate() + 1);
        }
        saveCollection(KEYS.ATTENDANCE, attendance);
        window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: KEYS.ATTENDANCE } }));
      }
    };

    const leaves = getCollection(KEYS.LEAVES) || [];
    const targetLeave = leaves.find(l => String(l._id || l.id) === String(leaveId));

    const res = await fetchWithFallback(`${API_BASE}/leaves/${leaveId}`, {
      method: 'DELETE'
    }, async () => {
      let remaining = leaves.filter(l => String(l._id || l.id) !== String(leaveId));
      saveCollection(KEYS.LEAVES, remaining);
      restoreLocalBalanceAndAttendance(targetLeave);
      return { success: true };
    });

    let remainingLeaves = (getCollection(KEYS.LEAVES) || []).filter(l => String(l._id || l.id) !== String(leaveId));
    saveCollection(KEYS.LEAVES, remainingLeaves);

    const updatedBal = (res && res.updatedEmployee && res.updatedEmployee.leaveBalance) ? res.updatedEmployee.leaveBalance : null;
    restoreLocalBalanceAndAttendance(targetLeave, updatedBal);

    window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: KEYS.LEAVES } }));
    window.dispatchEvent(new CustomEvent('ems_leaves_updated', { detail: { leaveId, status: 'deleted' } }));
    return res;
  },

  // =========================================================================
  // 📅 ATTENDANCE MATRIX & TIME LOGS
  // =========================================================================

  async getMonthlyAttendance(month = 9, year = 2026, employeeId = 'all') {
    const authUser = getAuthUser();
    const isPrivileged = authUser?.isAdmin || authUser?.systemRole === 'admin' || authUser?.role === 'admin' || authUser?.role === 'hr' || authUser?.department === 'Human Resources' || authUser?.permissions?.viewAllAttendance || authUser?.permissions?.liveOperations || authUser?.permissions?.teamoperations || authUser?.permissions?.allAccess;
    const effectiveEmpId = (!isPrivileged && authUser)
      ? (authUser._id || authUser.id || authUser.employeeCode || 'self')
      : employeeId;

    const query = new URLSearchParams({ month: String(month), year: String(year) });
    if (effectiveEmpId && effectiveEmpId !== 'all') query.append('employeeId', effectiveEmpId);

    return fetchWithFallback(`${API_BASE}/attendance/monthly?${query.toString()}`, { method: 'GET' }, async () => {
      let attendance = getCollection(KEYS.ATTENDANCE) || [];
      const monthStr = `${year}-${String(month).padStart(2, '0')}`;

      attendance = attendance.filter(a => a.date && a.date.startsWith(monthStr));

      // Tenant Scoping fallback: non-privileged users strictly see only their own attendance
      if (!isPrivileged && authUser) {
        const myId = String(authUser._id || authUser.id || authUser.employeeCode || '').toLowerCase();
        const myCode = authUser.employeeCode ? String(authUser.employeeCode).toLowerCase() : '';
        const myName = (authUser.name || '').trim().toLowerCase();

        return attendance.filter(a => {
          const aId = String(a.employeeId || a.employee?._id || a.employee || '').toLowerCase();
          const aCode = String(a.employeeCode || '').toLowerCase();
          const aName = (a.employeeName || '').trim().toLowerCase();

          if (myId && (aId === myId || aCode === myId)) return true;
          if (myCode && (aCode === myCode || aId === myCode)) return true;
          if (myName && aName === myName) return true;
          return false;
        });
      }

      if (effectiveEmpId && effectiveEmpId !== 'all') {
        const employees = getCollection(KEYS.EMPLOYEES) || [];
        const targetEmp = employees.find(e => e._id === effectiveEmpId || e.employeeCode === effectiveEmpId);
        attendance = attendance.filter(a => {
          if (a.employeeId === effectiveEmpId || a.employeeCode === effectiveEmpId) return true;
          if (targetEmp) {
            if (a.employeeId === targetEmp._id || a.employeeId === targetEmp.employeeCode || a.employeeCode === targetEmp.employeeCode) return true;
            if (a.employeeName && targetEmp.name && a.employeeName.trim().toLowerCase() === targetEmp.name.trim().toLowerCase()) return true;
          }
          return false;
        });
      }

      return attendance;
    });
  },

  async getDailyAttendance(date = null) {
    const authUser = getAuthUser();
    const isPrivileged = authUser?.isAdmin || authUser?.systemRole === 'admin' || authUser?.role === 'admin' || authUser?.role === 'hr' || authUser?.department === 'Human Resources' || authUser?.permissions?.viewAllAttendance || authUser?.permissions?.liveOperations || authUser?.permissions?.teamoperations || authUser?.permissions?.allAccess;
    const targetDate = date || getLocalDateString();
    const query = new URLSearchParams({ date: targetDate });

    return fetchWithFallback(`${API_BASE}/attendance/daily?${query.toString()}`, { method: 'GET' }, async () => {
      let attendance = getCollection(KEYS.ATTENDANCE) || [];
      attendance = attendance.filter(a => a.date === targetDate);

      if (!isPrivileged && authUser) {
        const myId = String(authUser._id || authUser.id || authUser.employeeCode || '').toLowerCase();
        const myCode = authUser.employeeCode ? String(authUser.employeeCode).toLowerCase() : '';
        const myName = (authUser.name || '').trim().toLowerCase();

        return attendance.filter(a => {
          const aId = String(a.employeeId || a.employee?._id || a.employee || '').toLowerCase();
          const aCode = String(a.employeeCode || '').toLowerCase();
          const aName = (a.employeeName || '').trim().toLowerCase();

          if (myId && (aId === myId || aCode === myId)) return true;
          if (myCode && (aCode === myCode || aId === myCode)) return true;
          if (myName && aName === myName) return true;
          return false;
        });
      }

      return attendance;
    });
  },

  async syncPendingAttendance() {
    try {
      const raw = localStorage.getItem('ems_pending_attendance_sync');
      if (!raw) return;
      const data = JSON.parse(raw);
      const today = getLocalDateString();
      if (data.date !== today) {
        localStorage.removeItem('ems_pending_attendance_sync');
        return;
      }
      const res = await fetch(`${API_BASE}/attendance/mark`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeaders()
        },
        body: JSON.stringify(data)
      });
      if (res.ok) {
        localStorage.removeItem('ems_pending_attendance_sync');
        hrBackendOnline = true;
      }
    } catch (_) {}
  },

  async markAttendance(attendanceData) {
    try {
      localStorage.setItem('ems_pending_attendance_sync', JSON.stringify(attendanceData));
    } catch (_) {}

    const result = await fetchWithFallback(`${API_BASE}/attendance/mark`, {
      method: 'POST',
      body: JSON.stringify(attendanceData)
    }, async () => {
      let attendance = getCollection(KEYS.ATTENDANCE) || [];
      const { employeeId, date, status, clockInTime, clockOutTime, notes } = attendanceData;

      const employees = getCollection(KEYS.EMPLOYEES) || [];
      const targetEmp = employees.find(e =>
        e._id === employeeId ||
        e.employeeCode === employeeId ||
        (attendanceData.employeeName && e.name?.toLowerCase() === attendanceData.employeeName.toLowerCase())
      );

      const existingIndex = attendance.findIndex(a =>
        a.date === date && (
          a.employeeId === employeeId ||
          a.employeeCode === employeeId ||
          (targetEmp && (a.employeeId === targetEmp._id || a.employeeId === targetEmp.employeeCode || a.employeeCode === targetEmp.employeeCode)) ||
          (targetEmp?.name && a.employeeName && a.employeeName.trim().toLowerCase() === targetEmp.name.trim().toLowerCase())
        )
      );

      // Exact mathematical calculation for totalWorkingHours and late detection
      let computedHours = 0;
      let isLateCalc = status === 'late';
      let lateByMinutes = 0;
      let effectiveStatus = status || 'present';

      const effectiveClockIn = clockInTime || attendanceData.clockIn;
      const effectiveClockOut = clockOutTime || attendanceData.clockOut;

      if (['present', 'late', 'half_day'].includes(effectiveStatus) && effectiveClockIn) {
        try {
          const parseToSecs = (str) => {
            if (!str) return 0;
            const m = str.match(/(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?/i);
            if (!m) return 0;
            let h = parseInt(m[1], 10);
            const min = parseInt(m[2], 10);
            const sec = parseInt(m[3] || '0', 10);
            const ampm = (m[4] || '').toUpperCase();
            if (ampm === 'PM' && h < 12) h += 12;
            if (ampm === 'AM' && h === 12) h = 0;
            return h * 3600 + min * 60 + sec;
          };

          const inSecs = parseToSecs(effectiveClockIn);
          const companySettings = getCompanySettings();
          const datePolicy = getShiftPolicyForDate(companySettings, date);
          const shiftStartTime = datePolicy.shiftStartTime || '10:00 AM';
          const graceMins = datePolicy.gracePeriodMinutes !== undefined ? Number(datePolicy.gracePeriodMinutes) : 15;
          const shiftStartSecs = parseToSecs(shiftStartTime);
          const graceLimitSecs = shiftStartSecs + (graceMins * 60);

          if (inSecs > graceLimitSecs) {
            if (attendanceData.isAdminOverride || attendanceData.waiveLatePenalty) {
              if (attendanceData.status === 'present') {
                isLateCalc = false;
                lateByMinutes = 0;
                effectiveStatus = 'present';
              } else {
                isLateCalc = true;
                lateByMinutes = Math.floor((inSecs - shiftStartSecs) / 60);
              }
            } else {
              isLateCalc = true;
              lateByMinutes = Math.floor((inSecs - shiftStartSecs) / 60);
              // Corporate Policy: Late check-in past grace period is directly marked half_day
              if (effectiveStatus === 'present' || effectiveStatus === 'late') {
                effectiveStatus = 'half_day';
              }
            }
          }

          if (effectiveClockOut) {
            const outSecs = parseToSecs(effectiveClockOut);
            const diffSecs = Math.max(0, outSecs - inSecs);
            computedHours = +(diffSecs / 3600).toFixed(2);
            const halfDayThreshold = datePolicy.halfDayThresholdHours !== undefined ? Number(datePolicy.halfDayThresholdHours) : 4.5;
            if (!attendanceData.isAdminOverride && !attendanceData.waiveLatePenalty && computedHours > 0 && computedHours < halfDayThreshold && effectiveStatus === 'present') {
              effectiveStatus = 'half_day';
            }
          }
        } catch {}
      } else if (effectiveStatus === 'half_day') {
        computedHours = 4.0;
      }

      const finalClockIn = effectiveClockIn || null;
      const finalClockOut = effectiveClockOut || null;

      const record = {
        _id: existingIndex >= 0 ? attendance[existingIndex]._id : `att_${targetEmp?._id || employeeId}_${Date.now()}`,
        employeeId: targetEmp?._id || employeeId,
        employeeCode: targetEmp?.employeeCode || attendanceData.employeeCode || '',
        employeeName: targetEmp?.name || attendanceData.employeeName || 'Employee',
        date,
        status: effectiveStatus,
        clockInTime: finalClockIn,
        clockIn: finalClockIn,
        clockOutTime: finalClockOut,
        totalWorkingHours: (attendanceData.workSeconds ? +(Number(attendanceData.workSeconds) / 3600).toFixed(2) : (computedHours || (attendanceData.totalWorkingHours ? parseFloat(attendanceData.totalWorkingHours) : 0))),
        isLate: isLateCalc,
        lateByMinutes,
        notes: notes || '',
        clockInTimestamp: attendanceData.clockInTimestamp !== undefined ? attendanceData.clockInTimestamp : (existingIndex >= 0 ? attendance[existingIndex].clockInTimestamp : undefined),
        clockOutTimestamp: attendanceData.clockOutTimestamp !== undefined ? attendanceData.clockOutTimestamp : (existingIndex >= 0 ? attendance[existingIndex].clockOutTimestamp : undefined),
        workSeconds: attendanceData.workSeconds !== undefined ? attendanceData.workSeconds : (existingIndex >= 0 ? attendance[existingIndex].workSeconds : 0),
        breakSeconds: attendanceData.breakSeconds !== undefined ? attendanceData.breakSeconds : (existingIndex >= 0 ? attendance[existingIndex].breakSeconds : 0),
        isOnBreak: attendanceData.isOnBreak !== undefined ? attendanceData.isOnBreak : false,
        breakType: attendanceData.breakType !== undefined ? attendanceData.breakType : null,
        breakHistory: attendanceData.breakHistory !== undefined ? attendanceData.breakHistory : (existingIndex >= 0 ? attendance[existingIndex].breakHistory : []),
        punchSessions: attendanceData.punchSessions !== undefined ? attendanceData.punchSessions : (existingIndex >= 0 ? attendance[existingIndex].punchSessions : []),
        isClockedIn: attendanceData.isClockedIn !== undefined ? attendanceData.isClockedIn : (Boolean(finalClockIn) && !finalClockOut),
        isPaidLeave: attendanceData.isPaidLeave !== undefined ? Boolean(attendanceData.isPaidLeave) : (attendanceData.leavePayType ? attendanceData.leavePayType === 'paid' : (existingIndex >= 0 && attendance[existingIndex].isPaidLeave !== undefined ? attendance[existingIndex].isPaidLeave : true)),
        leavePayType: attendanceData.leavePayType || (attendanceData.isPaidLeave === false ? 'unpaid' : 'paid'),
        updatedAt: new Date().toISOString()
      };

      if (existingIndex >= 0) {
        attendance[existingIndex] = { ...attendance[existingIndex], ...record };
      } else {
        attendance.unshift(record);
      }

      saveCollection(KEYS.ATTENDANCE, attendance);
      window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: KEYS.ATTENDANCE } }));

      // Mandatory Audit Trail for Admin manual modifications in local fallback
      if (attendanceData.isAdminOverride || attendanceData.auditNote) {
        try {
          const auditLogs = getCollection(KEYS.ATTENDANCE_AUDIT) || [];
          const auditEntry = {
            _id: `audit_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`,
            timestamp: new Date().toISOString(),
            date,
            timeFormatted: getIstTimeString(),
            employeeId: targetEmp?._id || employeeId,
            employeeCode: targetEmp?.employeeCode || attendanceData.employeeCode || '',
            employeeName: targetEmp?.name || attendanceData.employeeName || 'Employee',
            type: 'admin_shift_adjustment',
            action: 'Admin Shift Hour Adjustment',
            durationSeconds: (record.totalWorkingHours || 0) * 3600,
            durationText: `${record.totalWorkingHours || 0}h`,
            actor: 'admin',
            actorId: String(attendanceData.adminId || 'ADM-001'),
            actorName: attendanceData.adminName || 'Administrator',
            isAdminOverride: true,
            adminId: String(attendanceData.adminId || 'ADM-001'),
            adminName: attendanceData.adminName || 'Administrator',
            auditNote: attendanceData.auditNote || 'Manual administrative attendance adjustment',
            details: `Shift manually adjusted by Admin ${attendanceData.adminName || 'Administrator'} (ID: ${attendanceData.adminId || 'ADM'}). Status: ${effectiveStatus}, In: ${finalClockIn || '—'}, Out: ${finalClockOut || '—'}. Reason: "${attendanceData.auditNote || 'Administrative review'}"`
          };
          auditLogs.unshift(auditEntry);
          saveCollection(KEYS.ATTENDANCE_AUDIT, auditLogs);
          window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: KEYS.ATTENDANCE_AUDIT } }));
        } catch (_) {}
      }

      // ⏱️ Clean up any legacy dummy shift sync entries from timesheets so shift time is never counted as a task
      try {
        const allTimesheets = getCollection(KEYS.TIMESHEETS) || [];
        const cleaned = allTimesheets.filter(ts => !ts.isShiftSync && ts.taskTitle !== 'Daily Shift / Office Work');
        if (cleaned.length !== allTimesheets.length) {
          saveCollection(KEYS.TIMESHEETS, cleaned);
          window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: KEYS.TIMESHEETS } }));
        }
      } catch (_) {}

      return record;
    });

    if (result && typeof result === 'object') {
      try {
        localStorage.removeItem('ems_pending_attendance_sync');
      } catch (_) {}
      try {
        let attendance = getCollection(KEYS.ATTENDANCE) || [];
        const savedEmpId = String(result.employee?._id || result.employeeId || result.employee || attendanceData.employeeId || attendanceData.employee || '');
        const savedEmpCode = String(result.employeeCode || attendanceData.employeeCode || '');
        const savedDate = result.date || attendanceData.date;

        const idx = attendance.findIndex(a =>
          a.date === savedDate && (
            (result._id && String(a._id) === String(result._id)) ||
            (savedEmpId && (String(a.employeeId) === savedEmpId || String(a.employee) === savedEmpId || String(a.employeeCode) === savedEmpId)) ||
            (savedEmpCode && (String(a.employeeCode) === savedEmpCode || String(a.employeeId) === savedEmpCode))
          )
        );

        if (idx >= 0) {
          attendance[idx] = { ...attendance[idx], ...result };
        } else {
          attendance.unshift(result);
        }
        saveCollection(KEYS.ATTENDANCE, attendance);
        window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: KEYS.ATTENDANCE } }));

        // ⏱️ Clean up any legacy dummy shift sync entries from timesheets so shift time is never counted as a task
        try {
          const allTimesheets = getCollection(KEYS.TIMESHEETS) || [];
          const cleaned = allTimesheets.filter(ts => !ts.isShiftSync && ts.taskTitle !== 'Daily Shift / Office Work');
          if (cleaned.length !== allTimesheets.length) {
            saveCollection(KEYS.TIMESHEETS, cleaned);
            window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: KEYS.TIMESHEETS } }));
          }
        } catch (_) {}
      } catch (_) {}
    }

    return result;
  },

  // ─── Real-Time Live Telemetry & Heartbeat Engine ───────────────────────────
  async sendHeartbeat(telemetryData) {
    if (!telemetryData) return;
    this.syncPendingAttendance().catch(() => {});
    const authUser = getAuthUser();
    const today = telemetryData.date || getLocalDateString();

    const payload = {
      ...telemetryData,
      employeeId: telemetryData.employeeId || authUser?._id || authUser?.id,
      employeeCode: telemetryData.employeeCode || authUser?.employeeCode,
      employeeName: telemetryData.employeeName || authUser?.name,
      date: today
    };

    // Fast local mirror update
    try {
      const cacheKey = `ems_live_telemetry_${payload.employeeCode || payload.employeeId}`;
      localStorage.setItem(cacheKey, JSON.stringify({ ...payload, timestamp: Date.now() }));
    } catch (_) {}

    // Client-side coalesce: avoid firing identical back-to-back heartbeats within 1.2s
    const hbKey = String(payload.employeeCode || payload.employeeId || 'self').toLowerCase();
    const hbSig = `${Boolean(payload.isClockedIn)}|${Boolean(payload.isOnBreak)}|${payload.breakType || ''}|${payload.activeTask?.taskId || ''}|${Boolean(payload.activeTask?.timerRunning)}`;
    const prevHb = recentClientHeartbeats.get(hbKey);
    const nowHb = Date.now();
    if (prevHb && prevHb.sig === hbSig && (nowHb - prevHb.ts) < 1200) {
      return { success: true, coalesced: true };
    }
    recentClientHeartbeats.set(hbKey, { ts: nowHb, sig: hbSig });

    // Transmit to backend
    return fetchWithFallback(`${API_BASE}/attendance/heartbeat`, {
      method: 'POST',
      body: JSON.stringify(payload)
    }, async () => {
      return { success: true, localOnly: true };
    }).catch(() => ({ success: false }));
  },

  async getLiveTelemetry(dateStr) {
    const today = dateStr || getLocalDateString();
    return fetchWithFallback(`${API_BASE}/attendance/live-telemetry?date=${today}`, {
      method: 'GET'
    }, async () => {
      // LocalStorage fallback for offline / mock
      const telemetryMap = {};
      const attendance = getCollection(KEYS.ATTENDANCE) || [];
      const todayRecords = attendance.filter(a => a.date === today);

      todayRecords.forEach(r => {
        const code = String(r.employeeCode || '').trim().toUpperCase();
        const id = String(r.employeeId || r.employee?._id || r.employee || r._id);
        const key = code || id;
        telemetryMap[key] = {
          employeeId: id,
          employeeCode: code,
          employeeName: r.employeeName,
          date: r.date,
          status: r.status,
          isClockedIn: Boolean(r.isClockedIn && !r.clockOutTime),
          isClockedOut: Boolean(r.clockOutTime || r.clockOut),
          isOnBreak: Boolean(r.isOnBreak),
          breakType: r.breakType || null,
          clockInTime: r.clockInTime || r.clockIn || null,
          clockInTimestamp: r.clockInTimestamp || null,
          clockOutTime: r.clockOutTime || r.clockOut || null,
          clockOutTimestamp: r.clockOutTimestamp || null,
          workSeconds: Number(r.workSeconds) || 0,
          totalWorkingHours: Number(r.totalWorkingHours) || 0,
          activeTask: r.activeTask || null
        };
        if (code) telemetryMap[code] = telemetryMap[key];
        if (id) telemetryMap[id] = telemetryMap[key];
      });

      return { success: true, data: telemetryMap };
    });
  },

  async flushAndRefreshTelemetry(dateStr) {
    await this.flushPendingAttendance().catch(() => {});
    return this.getLiveTelemetry(dateStr);
  },

  // 📋 ATTENDANCE AUDIT TRAIL & ADMIN OVERRIDES
  // =========================================================================

  async getAttendanceAuditLogs(filters = {}) {
    const { employeeId, date, month, year, type, onlyOverrides } = filters;
    const query = new URLSearchParams();
    if (employeeId && employeeId !== 'all') query.append('employeeId', employeeId);
    if (date) query.append('date', date);
    if (month) query.append('month', String(month));
    if (year) query.append('year', String(year));
    if (type && type !== 'all') query.append('type', type);
    if (onlyOverrides) query.append('onlyOverrides', 'true');

    return fetchWithFallback(`${API_BASE}/attendance/audit?${query.toString()}`, {
      method: 'GET',
      headers: getAuthHeaders()
    }, async () => {
      let logs = getCollection(KEYS.ATTENDANCE_AUDIT);
      const authUser = getAuthUser();
      const isPrivileged = authUser?.isAdmin || authUser?.systemRole === 'admin' || authUser?.department === 'Human Resources' || authUser?.permissions?.viewAuditTrail || authUser?.permissions?.allAccess;

      // Tenant Scoping fallback
      if (!isPrivileged && authUser) {
        const myId = authUser._id || authUser.id;
        const myCode = authUser.employeeCode;
        logs = logs.filter(l => l.employeeId === myId || l.employeeId === myCode || l.actorId === myId || l.actorId === myCode);
      } else if (employeeId && employeeId !== 'all') {
        logs = logs.filter(l => l.employeeId === employeeId || l.employeeCode === employeeId);
      }

      if (date) logs = logs.filter(l => l.date === date);
      if (month && year) {
        const prefix = `${year}-${String(month).padStart(2, '0')}`;
        logs = logs.filter(l => l.date.startsWith(prefix));
      }
      if (type && type !== 'all') logs = logs.filter(l => l.type === type);
      if (onlyOverrides) logs = logs.filter(l => l.isAdminOverride);

      return logs.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
    });
  },

  async createAttendanceAuditLog(auditData = {}) {
    const authUser = getAuthUser();
    const type = auditData.type || auditData.action || 'system';
    const action = auditData.action || auditData.type || 'audit';
    const employeeId = auditData.employeeId || auditData.employeeCode || authUser?._id || authUser?.employeeCode || 'SYS';

    const enriched = {
      _id: `audit_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`,
      timestamp: new Date().toISOString(),
      date: auditData.date || getLocalDateString(),
      timeFormatted: auditData.timeFormatted || getIstTimeString(),
      actor: auditData.actor || (authUser?.isAdmin ? 'admin' : 'employee'),
      actorId: auditData.actorId || authUser?._id || authUser?.employeeCode || 'unknown',
      actorName: auditData.actorName || authUser?.name || 'User',
      ...auditData,
      employeeId,
      type,
      action
    };

    const { _id, ...backendPayload } = enriched;

    return fetchWithFallback(`${API_BASE}/attendance/audit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify(backendPayload)
    }, async () => {
      const logs = getCollection(KEYS.ATTENDANCE_AUDIT);
      logs.unshift(enriched);
      saveCollection(KEYS.ATTENDANCE_AUDIT, logs);
      window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: KEYS.ATTENDANCE_AUDIT } }));
      return enriched;
    }).catch(err => {
      console.warn('Attendance audit log backend sync notice:', err);
      return enriched;
    });
  },

  async adminForceClockOut(employeeId, auditNote, targetDate = null, clockOutTime = null, clockOutTimestamp = null) {
    const authUser = getAuthUser();
    const nowTs = clockOutTimestamp ? Number(clockOutTimestamp) : Date.now();
    const timeStr = clockOutTime || getIstTimeString(new Date(nowTs));
    const payload = {
      employeeId,
      date: targetDate || getLocalDateString(),
      auditNote,
      clockOutTime: timeStr,
      clockOutTimestamp: nowTs
    };

    const result = await fetchWithFallback(`${API_BASE}/attendance/force-clock-out`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify(payload)
    }, async () => {
      const today = targetDate || getLocalDateString();
      const nowStr = timeStr;
      const adminCode = authUser?.employeeCode || '';
      const rawAdminName = authUser?.name || 'Administrator';
      const adminName = adminCode ? `${rawAdminName} (${adminCode})` : rawAdminName;
      const adminId = adminCode || authUser?._id || 'ADMIN';

      // 1. Update Attendance
      let attendance = getCollection(KEYS.ATTENDANCE) || [];
      const employees = getCollection(KEYS.EMPLOYEES) || [];
      const targetEmp = employees.find(e => e._id === employeeId || e.employeeCode === employeeId);

      const existingIdx = attendance.findIndex(a =>
        a.date === today && (
          a.employeeId === employeeId ||
          a.employeeCode === employeeId ||
          (targetEmp && (a.employeeId === targetEmp._id || a.employeeId === targetEmp.employeeCode || a.employeeCode === targetEmp.employeeCode)) ||
          (targetEmp?.name && a.employeeName && a.employeeName.trim().toLowerCase() === targetEmp.name.trim().toLowerCase())
        )
      );

      if (existingIdx >= 0) {
        attendance[existingIdx].clockOutTime = nowStr;
        attendance[existingIdx].clockOut = nowStr;
        attendance[existingIdx].notes = `Forced clock-out by Admin ${adminName}: "${auditNote}"`;
        attendance[existingIdx].markedBy = adminName;
        attendance[existingIdx].clockOutBy = adminName;
        attendance[existingIdx].lastActionBy = adminName;
        attendance[existingIdx].updatedAt = new Date().toISOString();
      } else {
        attendance.unshift({
          _id: `att_${targetEmp?._id || employeeId}_${Date.now()}`,
          employeeId: targetEmp?._id || employeeId,
          employeeCode: targetEmp?.employeeCode || '',
          employeeName: targetEmp?.name || 'Employee',
          date: today,
          status: 'present',
          clockInTime: nowStr,
          clockIn: nowStr,
          workSeconds: 0,
          totalWorkingHours: 0,
          clockOutTime: nowStr,
          clockOut: nowStr,
          
          notes: `Forced clock-out by Admin ${adminName}: "${auditNote}"`,
          markedBy: adminName,
          clockOutBy: adminName,
          lastActionBy: adminName,
          updatedAt: new Date().toISOString()
        });
      }
      saveCollection(KEYS.ATTENDANCE, attendance);
      window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: KEYS.ATTENDANCE } }));

      // 2. Add Audit Log

      const auditEntry = {
        _id: `audit_force_${Date.now()}`,
        employeeId: String(employeeId),
        employeeName: targetEmp?.name || 'Employee',
        employeeCode: targetEmp?.employeeCode || '',
        date: today,
        timestamp: new Date().toISOString(),
        timeFormatted: nowStr,
        type: 'admin_force_clock_out',
        action: 'Admin Force Clock-Out',
        actor: 'admin',
        actorId: String(adminId),
        actorCode: adminCode,
        actorName: adminName,
        isAdminOverride: true,
        adminId: String(adminId),
        adminName,
        auditNote: auditNote.trim(),
        details: `Administrator ${adminName} manually forced shift clock-out. Reason: "${auditNote.trim()}"`
      };

      const logs = getCollection(KEYS.ATTENDANCE_AUDIT);
      logs.unshift(auditEntry);
      saveCollection(KEYS.ATTENDANCE_AUDIT, logs);

      // 3. Dispatch global force clock-out event for multi-tab sync
      window.dispatchEvent(new CustomEvent('ems_force_clock_out', {
        detail: { employeeId, adminId, adminName, auditNote }
      }));
      window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: KEYS.ATTENDANCE } }));

      return { attendance: attendance[existingIdx], audit: auditEntry };
    });

    if (result?.attendance) {
      try {
        let attendance = getCollection(KEYS.ATTENDANCE) || [];
        const attRec = result.attendance;
        const idx = attendance.findIndex(a =>
          a.date === attRec.date && (
            (attRec._id && String(a._id) === String(attRec._id)) ||
            (attRec.employee && (String(a.employee) === String(attRec.employee) || String(a.employeeId) === String(attRec.employee))) ||
            (attRec.employeeId && (String(a.employeeId) === String(attRec.employeeId) || String(a.employee) === String(attRec.employeeId))) ||
            (attRec.employeeCode && String(a.employeeCode) === String(attRec.employeeCode))
          )
        );
        if (idx >= 0) {
          attendance[idx] = { ...attendance[idx], ...attRec };
        } else {
          attendance.unshift(attRec);
        }
        saveCollection(KEYS.ATTENDANCE, attendance);
        window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: KEYS.ATTENDANCE } }));
      } catch (_) {}
    }

    return result;
  },

  // =========================================================================
  // ⏱️ OVERTIME REQUESTS & APPROVALS
  // =========================================================================

  async getOvertimeRequests() {
    return fetchWithFallback(`${API_BASE}/attendance/overtime`, {
      method: 'GET',
      headers: getAuthHeaders()
    }, async () => {
      let overtimes = getCollection(KEYS.ATTENDANCE_OVERTIME) || [];
      return overtimes;
    });
  },

  async requestOvertime(overtimeData) {
    const finalOtSecs = Number(overtimeData.overtimeSeconds) || Math.round((Number(overtimeData.overtimeHours) || 0) * 3600);
    const enriched = {
      _id: `ot_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`,
      createdAt: new Date().toISOString(),
      ...overtimeData,
      overtimeSeconds: finalOtSecs,
      overtimeHours: +(finalOtSecs / 3600).toFixed(2),
      status: 'auto_recorded'
    };

    return fetchWithFallback(`${API_BASE}/attendance/overtime`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify(enriched)
    }, async () => {
      let overtimes = getCollection(KEYS.ATTENDANCE_OVERTIME) || [];
      overtimes.unshift(enriched);
      saveCollection(KEYS.ATTENDANCE_OVERTIME, overtimes);

      // Also update attendance collection record for that day
      let attendance = getCollection(KEYS.ATTENDANCE) || [];
      const targetDate = enriched.date || getLocalDateString();
      const idx = attendance.findIndex(a => a.date === targetDate && (
        String(a.employeeId) === String(enriched.employeeId) ||
        (a.employeeCode && a.employeeCode === enriched.employeeCode)
      ));
      if (idx >= 0) {
        attendance[idx] = {
          ...attendance[idx],
          overtimeHours: enriched.overtimeHours,
          overtimeSeconds: enriched.overtimeSeconds,
          overtimeStatus: 'auto_recorded',
          overtimeReason: enriched.overtimeReason,
          overtimeTasks: enriched.overtimeTasks
        };
        saveCollection(KEYS.ATTENDANCE, attendance);
      }

      window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: KEYS.ATTENDANCE_OVERTIME } }));
      window.dispatchEvent(new CustomEvent('ems_overtime_updated', { detail: enriched }));
      return enriched;
    });
  },

  async updateOvertimeStatus() {
    return { success: true, message: 'Overtime is directly added without approval' };
  },

  // =========================================================================
  // 🗓️ COMPANY HOLIDAYS
  // =========================================================================

  async getHolidays(year = 2026, search = '') {
    // 1. First ensure full 12-month national festival and gazetted dataset is synced
    try {
      holidaySyncService.autoUpgradeStaleHolidays(year);
    } catch (_) {}

    const cancelledDates = holidaySyncService.getCancelledHolidayDates?.() || [];

    const query = new URLSearchParams();
    if (year) query.append('year', String(year));
    if (search) query.append('search', search);

    const res = await fetchWithFallback(`${API_BASE}/holidays?${query.toString()}`, { method: 'GET' }, async () => {
      let holidays = getCollection(KEYS.HOLIDAYS) || [];
      if (year) {
        holidays = holidays.filter(h => h.date && h.date.startsWith(String(year)));
      }
      if (cancelledDates.length > 0) {
        holidays = holidays.filter(h => !cancelledDates.includes(h.date));
      }
      if (search) {
        const q = search.toLowerCase();
        holidays = holidays.filter(h => 
          h.name?.toLowerCase().includes(q) ||
          h.type?.toLowerCase().includes(q) ||
          h.description?.toLowerCase().includes(q)
        );
      }
      return holidays.sort((a, b) => (a.date || '').localeCompare(b.date || ''));
    });

    if (Array.isArray(res)) {
      try {
        // MongoDB is authoritative: never merge stale local holidays back in after deletion
        const authoritative = res
          .filter(item => !cancelledDates.includes(item.date))
          .sort((a, b) => (a.date || '').localeCompare(b.date || ''));
        saveCollection(KEYS.HOLIDAYS, authoritative);
        return authoritative;
      } catch (_) {}
    }

    let finalHols = Array.isArray(res) && res.length > 0 ? res : (getCollection(KEYS.HOLIDAYS) || []);
    if (cancelledDates.length > 0) {
      finalHols = finalHols.filter(h => !cancelledDates.includes(h.date));
    }
    return finalHols;
  },

  async createHoliday(holidayData) {
    let result = null;
    try {
      const res = await fetch(`${API_BASE}/holidays`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        body: JSON.stringify(holidayData)
      });
      if (res.ok) {
        const json = await res.json();
        result = json.data || json;
      }
    } catch (_) {}

    const holidays = getCollection(KEYS.HOLIDAYS) || [];
    const newHoliday = result || {
      _id: `hol_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`,
      createdAt: new Date().toISOString(),
      ...holidayData
    };

    const filtered = holidays.filter(h => h._id !== newHoliday._id && !(h.date === newHoliday.date && h.name === newHoliday.name));
    filtered.push(newHoliday);
    filtered.sort((a, b) => (a.date || '').localeCompare(b.date || ''));
    saveCollection(KEYS.HOLIDAYS, filtered);

    window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: KEYS.HOLIDAYS } }));
    window.dispatchEvent(new CustomEvent('ems_holidays_updated', { detail: { holiday: newHoliday } }));
    return newHoliday;
  },

  async deleteHoliday(holidayId) {
    return holidaySyncService.cancelOrDeleteHoliday(holidayId);
  },

  async cancelHoliday(holidayId, adminUser) {
    return holidaySyncService.cancelOrDeleteHoliday(holidayId, adminUser);
  },

  async toggleHolidayConfirmation(holidayId, isConfirmed, adminUser) {
    if (!isConfirmed) {
      return holidaySyncService.cancelOrDeleteHoliday(holidayId, adminUser);
    }
    const holidays = getCollection(KEYS.HOLIDAYS) || [];
    const hol = holidays.find(h => h._id === holidayId || h.code === holidayId || h.date === holidayId);
    if (hol) {
      return holidaySyncService.confirmHolidayAsCompanyOff(hol, adminUser);
    }
    return { success: true };
  },

  async bulkConfirmGazetted(year, allHolidays, adminUser) {
    return holidaySyncService.confirmAllSuggestedHolidays(year, adminUser);
  },

  async resetHolidayConfirmations(year) {
    const holidays = getCollection(KEYS.HOLIDAYS) || [];
    const filtered = holidays.filter(h => !h.date || !h.date.startsWith(String(year)));
    saveCollection(KEYS.HOLIDAYS, filtered);
    window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: KEYS.HOLIDAYS } }));
    window.dispatchEvent(new CustomEvent('ems_holidays_updated'));
    return { success: true };
  },

  // =========================================================================
  // 🏆 EMPLOYEE APPRECIATIONS & AWARDS
  // =========================================================================

  async getAppreciations(filters = {}) {
    const query = new URLSearchParams();
    if (filters.employeeId && filters.employeeId !== 'all') query.append('employeeId', filters.employeeId);
    if (filters.search) query.append('search', filters.search);

    const res = await fetchWithFallback(`${API_BASE}/appreciations?${query.toString()}`, { method: 'GET' }, async () => {
      let appreciations = getCollection(KEYS.APPRECIATIONS) || [];

      if (filters.search) {
        const q = filters.search.toLowerCase();
        appreciations = appreciations.filter(a => 
          a.givenToName?.toLowerCase().includes(q) ||
          a.awardName?.toLowerCase().includes(q) ||
          a.appreciationNote?.toLowerCase().includes(q)
        );
      }
      if (filters.employeeId && filters.employeeId !== 'all') {
        appreciations = appreciations.filter(a => a.givenToId === filters.employeeId || a.givenTo === filters.employeeId);
      }

      return appreciations.sort((a, b) => (b.givenOn || '').localeCompare(a.givenOn || ''));
    });

    if (Array.isArray(res) && !filters.employeeId && !filters.search) {
      try {
        saveCollection(KEYS.APPRECIATIONS, res);
      } catch (_) {}
    }
    return res;
  },

  async createAppreciation(appreciationData) {
    const res = await fetchWithFallback(`${API_BASE}/appreciations`, {
      method: 'POST',
      body: JSON.stringify(appreciationData)
    }, async () => {
      const appreciations = getCollection(KEYS.APPRECIATIONS) || [];
      const newAppreciation = {
        _id: `app_${Date.now()}`,
        createdAt: new Date().toISOString(),
        ...appreciationData
      };
      appreciations.unshift(newAppreciation);
      saveCollection(KEYS.APPRECIATIONS, appreciations);
      return newAppreciation;
    });

    if (res) {
      try {
        const local = getCollection(KEYS.APPRECIATIONS) || [];
        const exists = local.some(a => String(a._id) === String(res._id));
        if (!exists) {
          local.unshift(res);
          saveCollection(KEYS.APPRECIATIONS, local);
        }
        window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: KEYS.APPRECIATIONS } }));
      } catch (_) {}
    }
    return res;
  },

  async deleteAppreciation(appreciationId) {
    const res = await fetchWithFallback(`${API_BASE}/appreciations/${appreciationId}`, {
      method: 'DELETE'
    }, async () => {
      let appreciations = getCollection(KEYS.APPRECIATIONS) || [];
      appreciations = appreciations.filter(a => a._id !== appreciationId);
      saveCollection(KEYS.APPRECIATIONS, appreciations);
      return { success: true };
    });

    try {
      let appreciations = getCollection(KEYS.APPRECIATIONS) || [];
      appreciations = appreciations.filter(a => String(a._id) !== String(appreciationId));
      saveCollection(KEYS.APPRECIATIONS, appreciations);
      window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: KEYS.APPRECIATIONS } }));
    } catch (_) {}

    return res;
  },

  // ─── RESIGNATIONS & EX-EMPLOYEE WORKFLOW ───
  async getResignations() {
    return await fetchWithFallback(`${API_BASE}/resignations`, {
      method: 'GET'
    }, async () => {
      return getCollection(KEYS.RESIGNATIONS) || [];
    });
  },

  async submitResignation(resignationData) {
    const res = await fetchWithFallback(`${API_BASE}/resignations`, {
      method: 'POST',
      body: JSON.stringify(resignationData)
    }, async () => {
      const resignations = getCollection(KEYS.RESIGNATIONS) || [];
      const newRes = {
        id: `res_${Date.now()}`,
        status: 'pending',
        submissionDate: getLocalDateString(),
        ...resignationData
      };
      resignations.unshift(newRes);
      saveCollection(KEYS.RESIGNATIONS, resignations);
      return newRes;
    });

    try {
      const resignations = getCollection(KEYS.RESIGNATIONS) || [];
      const rec = (res && res.data) ? res.data : res;
      if (rec && rec.id) {
        const idx = resignations.findIndex(r => r.id === rec.id);
        if (idx >= 0) {
          resignations[idx] = rec;
        } else {
          resignations.unshift(rec);
        }
        saveCollection(KEYS.RESIGNATIONS, resignations);
        window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: KEYS.RESIGNATIONS } }));
      }
    } catch (_) {}

    return res;
  },

  async reviewResignation(resignationId, reviewData) {
    const res = await fetchWithFallback(`${API_BASE}/resignations/${resignationId}/review`, {
      method: 'PUT',
      body: JSON.stringify(reviewData)
    }, async () => {
      const resignations = getCollection(KEYS.RESIGNATIONS) || [];
      const idx = resignations.findIndex(r => String(r.id) === String(resignationId) || String(r._id) === String(resignationId));
      if (idx >= 0) {
        resignations[idx] = {
          ...resignations[idx],
          ...reviewData,
          status: reviewData.status || resignations[idx].status,
          reviewedAt: new Date().toISOString()
        };
        saveCollection(KEYS.RESIGNATIONS, resignations);
      }
      return { success: true, data: resignations[idx] };
    });

    try {
      const resignations = getCollection(KEYS.RESIGNATIONS) || [];
      const idx = resignations.findIndex(r => String(r.id) === String(resignationId) || String(r._id) === String(resignationId));
      if (idx >= 0) {
        const backendRecord = (res && res.data && typeof res.data === 'object') ? res.data : {};
        resignations[idx] = {
          ...resignations[idx],
          ...reviewData,
          ...backendRecord,
          status: reviewData.status || backendRecord.status || resignations[idx].status,
          isRelieved: reviewData.isRelieved || backendRecord.isRelieved || resignations[idx].isRelieved
        };
        saveCollection(KEYS.RESIGNATIONS, resignations);
        window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: KEYS.RESIGNATIONS } }));
      }

      // If relieved, update employee status to 'resigned' in local storage cache
      if (reviewData.isRelieved || reviewData.status === 'relieved') {
        const emps = getCollection(KEYS.EMPLOYEES) || [];
        const empIdx = emps.findIndex(e =>
          (reviewData.employeeId && (e._id === reviewData.employeeId || e.id === reviewData.employeeId)) ||
          (reviewData.employeeCode && e.employeeCode === reviewData.employeeCode)
        );
        if (empIdx >= 0) {
          emps[empIdx] = {
            ...emps[empIdx],
            status: 'resigned',
            relievedDate: getLocalDateString()
          };
          saveCollection(KEYS.EMPLOYEES, emps);
          window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: KEYS.EMPLOYEES } }));
        }
      }
    } catch (_) {}

    return res;
  }
};
