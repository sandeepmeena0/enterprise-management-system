import React, { createContext, useContext, useState, useEffect, useCallback, useMemo } from 'react';
import { hrService } from '../services/hrService';
import { useToast } from '../../../shared/context/ToastContext';
import { getCollection, saveCollection, KEYS } from '../../../shared/services/storageService';
import {
  canGiveAppreciation,
  canDeleteAppreciation,
  canDeleteEmployee,
  canViewAllAttendance
} from '../../../shared/utils/permissionUtils';

const defaultHRContext = {
  loading: false,
  employees: [],
  currentUser: null,
  leaves: [],
  attendance: [],
  auditLogs: [],
  holidays: [],
  appreciations: [],
  resignations: [],
  selectedMonth: new Date().getMonth() + 1,
  selectedYear: new Date().getFullYear(),
  selectedEmployeeId: 'all',
  searchQuery: '',
  dateRange: { startDate: '', endDate: '' },
  setSelectedMonth: () => {},
  setSelectedYear: () => {},
  setSelectedEmployeeId: () => {},
  setSearchQuery: () => {},
  setDateRange: () => {},
  loadData: async () => {},
  loadHRData: async () => {},
  addEmployee: async () => {},
  updateEmployee: async () => {},
  updateEmployeePermissions: async () => {},
  deleteEmployee: async () => {},
  applyLeave: async () => {},
  updateLeaveStatus: async () => {},
  acknowledgeLeave: async () => {},
  deleteLeave: async () => {},
  markAttendanceRecord: async () => {},
  adminForceClockOut: async () => {},
  addHoliday: async () => {},
  deleteHoliday: async () => {},
  toggleHolidayConfirmation: async () => {},
  bulkConfirmGazetted: async () => {},
  resetHolidayConfirmations: async () => {},
  addAppreciation: async () => {},
  deleteAppreciation: async () => {},
  submitResignation: async () => {},
  reviewResignation: async () => {}
};

const HRContext = createContext(defaultHRContext);

export const HRProvider = ({ children }) => {
  const { addToast } = useToast();

  const [employees, setEmployees] = useState(() => getCollection(KEYS.EMPLOYEES) || []);
  const [currentUser, setCurrentUser] = useState(() => {
    try {
      const s = localStorage.getItem('ems_auth_session');
      if (s) {
        const parsed = JSON.parse(s);
        return parsed?.user || parsed;
      }
    } catch {}
    return null;
  });
  const [leaves, setLeaves] = useState(() => getCollection(KEYS.LEAVES) || []);
  const [attendance, setAttendance] = useState(() => getCollection(KEYS.ATTENDANCE) || []);
  const [holidays, setHolidays] = useState(() => getCollection(KEYS.HOLIDAYS) || []);
  const [appreciations, setAppreciations] = useState(() => getCollection(KEYS.APPRECIATIONS) || []);
  const [auditLogs, setAuditLogs] = useState(() => getCollection(KEYS.ATTENDANCE_AUDIT) || []);
  const [resignations, setResignations] = useState(() => getCollection(KEYS.RESIGNATIONS) || []);

  const [selectedMonth, setSelectedMonth] = useState(new Date().getMonth() + 1);
  const [selectedYear, setSelectedYear] = useState(new Date().getFullYear());
  const [selectedEmployeeId, setSelectedEmployeeId] = useState(() => {
    try {
      const s = localStorage.getItem('ems_auth_session');
      if (s) {
        const parsed = JSON.parse(s);
        const u = parsed?.user || parsed;
        const isPriv = u?.isAdmin ||
          ['admin', 'hr'].includes(u?.role?.toLowerCase()) ||
          ['admin', 'hr'].includes(u?.systemRole?.toLowerCase()) ||
          canViewAllAttendance(u) ||
          u?.permissions?.viewAllAttendance ||
          u?.permissions?.viewAllLeaves ||
          u?.permissions?.liveOperations ||
          u?.permissions?.teamoperations ||
          u?.permissions?.allAccess;
        if (!isPriv && u) {
          return u._id || u.employeeCode || 'self';
        }
      }
    } catch (_) {}
    return 'all';
  });
  const [searchQuery, setSearchQuery] = useState('');
  const [dateRange, setDateRange] = useState({ startDate: '', endDate: '' });

  const [loading, setLoading] = useState(false);
  const isFetchingRef = React.useRef(false);
  const debounceTimerRef = React.useRef(null);

  // Load all initial data from MongoDB Atlas / LocalStorage fallback
  const loadData = useCallback(async () => {
    const authUserObj = currentUser || (() => {
      try {
        const s = localStorage.getItem('ems_auth_session');
        if (s) {
          const parsed = JSON.parse(s);
          return parsed?.user || parsed;
        }
      } catch (_) {}
      return null;
    })();
    if (!authUserObj) return; // Skip protected API calls while logged out (/login)

    if (isFetchingRef.current) return;
    isFetchingRef.current = true;
    try {
      setLoading(true);

      const isPrivileged = authUserObj?.isAdmin ||
        ['admin', 'hr'].includes(authUserObj?.role?.toLowerCase()) ||
        ['admin', 'hr'].includes(authUserObj?.systemRole?.toLowerCase()) ||
        canViewAllAttendance(authUserObj) ||
        authUserObj?.permissions?.liveOperations ||
        authUserObj?.permissions?.teamoperations ||
        authUserObj?.permissions?.viewAllAttendance ||
        authUserObj?.permissions?.viewAllLeaves ||
        authUserObj?.permissions?.approveLeaves ||
        authUserObj?.permissions?.allAccess;
      const effectiveEmpId = isPrivileged ? (selectedEmployeeId === 'self' ? 'all' : selectedEmployeeId) : (authUserObj?._id || authUserObj?.employeeCode || 'self');

      const results = await Promise.allSettled([
        hrService.getEmployees(),
        hrService.getCurrentUser(),
        hrService.getLeaves({
          employeeId: effectiveEmpId,
          search: searchQuery,
          startDate: dateRange.startDate,
          endDate: dateRange.endDate
        }),
        hrService.getMonthlyAttendance(selectedMonth, selectedYear, effectiveEmpId),
        hrService.getHolidays(selectedYear, searchQuery),
        hrService.getAppreciations({ employeeId: effectiveEmpId, search: searchQuery }),
        hrService.getAttendanceAuditLogs({ employeeId: effectiveEmpId, month: selectedMonth, year: selectedYear }),
        hrService.getResignations()
      ]);

      const [empsRes, currRes, lvsRes, attsRes, holsRes, appsRes, audsRes, resgRes] = results;

      const emps = empsRes.status === 'fulfilled' && empsRes.value ? empsRes.value : (getCollection(KEYS.EMPLOYEES) || []);
      const curr = currRes.status === 'fulfilled' ? currRes.value : null;
      const lvs = lvsRes.status === 'fulfilled' && lvsRes.value ? lvsRes.value : (getCollection(KEYS.LEAVES) || []);
      const atts = attsRes.status === 'fulfilled' && attsRes.value ? attsRes.value : (getCollection(KEYS.ATTENDANCE) || []);
      const hols = holsRes.status === 'fulfilled' && holsRes.value ? holsRes.value : (getCollection(KEYS.HOLIDAYS) || []);
      const apps = appsRes.status === 'fulfilled' && appsRes.value ? appsRes.value : (getCollection(KEYS.APPRECIATIONS) || []);
      const auds = audsRes.status === 'fulfilled' && audsRes.value ? audsRes.value : (getCollection(KEYS.ATTENDANCE_AUDIT) || []);
      const resgRaw = resgRes.status === 'fulfilled' && resgRes.value ? resgRes.value : (getCollection(KEYS.RESIGNATIONS) || []);
      const resg = Array.isArray(resgRaw?.data) ? resgRaw.data : (Array.isArray(resgRaw) ? resgRaw : []);
      setResignations(resg);
      saveCollection(KEYS.RESIGNATIONS, resg, { broadcast: false });

      // Smart Merging: preserve any local leaves created recently or pending sync
      const localLeaves = getCollection(KEYS.LEAVES) || [];
      const serverLeaves = Array.isArray(lvs) ? lvs : [];
      const serverIds = new Set(serverLeaves.map(l => String(l._id || l.id)));

      // Keep any local leaves that were created recently (last 90s) or have temporary IDs (e.g. leave_...)
      const unSyncedLocalLeaves = localLeaves.filter(l => {
        const id = String(l._id || l.id || '');
        if (!id) return false;
        if (serverIds.has(id)) return false; // already on server
        const isLocalTemporary = id.startsWith('leave_');
        const createdAtTime = l.createdAt ? new Date(l.createdAt).getTime() : (l.appliedOn ? new Date(l.appliedOn).getTime() : 0);
        const isRecent = (Date.now() - createdAtTime) < 90000;
        return isLocalTemporary || isRecent;
      });

      const effectiveLeaves = [...unSyncedLocalLeaves, ...serverLeaves];

      setEmployees(emps || []);
      if (curr) setCurrentUser(curr);
      setLeaves(effectiveLeaves);

      // Persist to localStorage
      try {
        localStorage.setItem(KEYS.LEAVES, JSON.stringify(effectiveLeaves));
      } catch (_) {}

      // Background Sync: If there are temporary un-synced local leaves and backend is online, sync them to backend
      if (unSyncedLocalLeaves.length > 0) {
        unSyncedLocalLeaves.forEach(async (unsynced) => {
          if (String(unsynced._id || '').startsWith('leave_')) {
            try {
              const { _id, ...leavePayload } = unsynced;
              const res = await hrService.createLeave(leavePayload);
              if (res && res._id && !String(res._id).startsWith('leave_')) {
                let cur = getCollection(KEYS.LEAVES) || [];
                cur = cur.map(item => String(item._id) === String(_id) ? res : item);
                saveCollection(KEYS.LEAVES, cur);
                window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: KEYS.LEAVES } }));
              }
            } catch (syncErr) {
              console.warn('Background sync for leave failed:', syncErr);
            }
          }
        });
      }
      // Non-destructive merge of remote attendance into local attendance cache
      try {
        const existing = getCollection(KEYS.ATTENDANCE) || [];
        const attMap = new Map();
        existing.forEach(a => {
          if (!a) return;
          const empId = a.employeeId || a.employeeCode || (typeof a.employee === 'object' ? a.employee?._id : a.employee) || '';
          const k = `${empId}_${a.date}`;
          if (k) attMap.set(k, a);
        });
        if (Array.isArray(atts) && atts.length > 0) {
          atts.forEach(a => {
            if (!a) return;
            const empId = a.employeeId || a.employeeCode || (typeof a.employee === 'object' ? a.employee?._id : a.employee) || '';
            const k = `${empId}_${a.date}`;
            if (k) attMap.set(k, { ...(attMap.get(k) || {}), ...a });
          });
        }
        const mergedAtts = Array.from(attMap.values());
        // For component state: show records for the selected month/year (or full atts if array provided)
        const monthPrefix = `${selectedYear}-${String(selectedMonth).padStart(2, '0')}`;
        const scopedAtts = mergedAtts.filter(a => a.date && a.date.startsWith(monthPrefix));
        setAttendance(scopedAtts.length > 0 ? scopedAtts : (atts || []));
        // Save silently without triggering storage change event (avoids infinite fetch loop)
        localStorage.setItem(KEYS.ATTENDANCE, JSON.stringify(mergedAtts));
      } catch (_) {
        setAttendance(atts || []);
      }
      setHolidays(hols || []);
      setAppreciations(apps || []);
      setAuditLogs(auds || []);
    } catch (err) {
      console.warn('Graceful sync fallback in loadData:', err);
    } finally {
      isFetchingRef.current = false;
      setLoading(false);
    }
  }, [selectedEmployeeId, searchQuery, dateRange, selectedMonth, selectedYear]);

  useEffect(() => {
    loadData();

    const scheduleDebouncedLoad = () => {
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
      // Stagger reloads with jitter to avoid simultaneous team-wide GET bursts after socket broadcasts
      const delayMs = 500 + Math.floor(Math.random() * 800);
      debounceTimerRef.current = setTimeout(() => {
        loadData();
      }, delayMs);
    };

    // Listen for storage events across tabs, remote socket updates, or reconnects
    const hrKeys = ['ems_auth_session', 'EMS_USER_PERMISSIONS', 'hrms_employees', 'ems_employees', 'hrms_leaves', 'ems_leaves', 'hrms_attendance', 'ems_attendance', 'hrms_holidays', 'hrms_holiday_confirmations', 'hrms_appreciations', 'ems_attendance_audit_logs', 'hrms_resignations', 'all'];
    const syncAuthSessionUser = () => {
      try {
        const s = localStorage.getItem('ems_auth_session');
        if (!s) {
          setCurrentUser(null);
        } else {
          const parsed = JSON.parse(s);
          const u = parsed?.user || parsed || null;
          setCurrentUser(u);
          if (u) {
            const hasTeamView = u.isAdmin ||
              ['admin', 'hr'].includes(u.role?.toLowerCase()) ||
              ['admin', 'hr'].includes(u.systemRole?.toLowerCase()) ||
              canViewAllAttendance(u) ||
              u.permissions?.viewAllAttendance ||
              u.permissions?.viewAllLeaves ||
              u.permissions?.approveLeaves ||
              u.permissions?.liveOperations ||
              u.permissions?.teamoperations ||
              u.permissions?.allAccess;
            if (hasTeamView) {
              const myId = u._id || u.employeeCode;
              setSelectedEmployeeId(prev => (prev === myId || prev === 'self') ? 'all' : prev);
            }
          }
        }
      } catch (_) {
        setCurrentUser(null);
      }
    };
    const hydrateFromLocalKey = (key) => {
      if (key === KEYS.EMPLOYEES || key === 'ems_employees') setEmployees(getCollection(KEYS.EMPLOYEES) || []);
      else if (key === KEYS.LEAVES || key === 'ems_leaves') setLeaves(getCollection(KEYS.LEAVES) || []);
      else if (key === KEYS.HOLIDAYS) setHolidays(getCollection(KEYS.HOLIDAYS) || []);
      else if (key === KEYS.APPRECIATIONS) setAppreciations(getCollection(KEYS.APPRECIATIONS) || []);
      else if (key === KEYS.RESIGNATIONS) setResignations(getCollection(KEYS.RESIGNATIONS) || []);
      else if (key === KEYS.ATTENDANCE || key === 'ems_attendance') setAttendance(getCollection(KEYS.ATTENDANCE) || []);
    };
    const handleStorageUpdate = (e) => {
      if (e.detail?.key === 'ems_auth_session' || e.detail?.key === 'EMS_USER_PERMISSIONS') {
        syncAuthSessionUser();
      }
      if (e.detail?.fromSocketMutation && e.detail?.key) {
        hydrateFromLocalKey(e.detail.key);
        return;
      }
      if (isFetchingRef.current) return;
      if (e.detail?.key && hrKeys.includes(e.detail.key)) {
        scheduleDebouncedLoad();
      }
    };
    const handlePermissionsLive = () => {
      syncAuthSessionUser();
      scheduleDebouncedLoad();
    };
    const handleRemoteSync = (e) => {
      if (isFetchingRef.current) return;
      if (!e.detail?.key || hrKeys.includes(e.detail.key)) {
        scheduleDebouncedLoad();
      }
    };
    const handleNativeStorage = (e) => {
      if (e.key === 'ems_auth_session') {
        syncAuthSessionUser();
      }
      if (isFetchingRef.current) return;
      if (e.key && hrKeys.includes(e.key)) {
        scheduleDebouncedLoad();
      }
    };
    window.addEventListener('hrms_storage_change', handleStorageUpdate);
    window.addEventListener('ems_permissions_updated', handlePermissionsLive);
    window.addEventListener('ems_remote_sync', handleRemoteSync);
    window.addEventListener('ems_socket_reconnected', scheduleDebouncedLoad);
    window.addEventListener('storage', handleNativeStorage);
    return () => {
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
      window.removeEventListener('hrms_storage_change', handleStorageUpdate);
      window.removeEventListener('ems_permissions_updated', handlePermissionsLive);
      window.removeEventListener('ems_remote_sync', handleRemoteSync);
      window.removeEventListener('ems_socket_reconnected', scheduleDebouncedLoad);
      window.removeEventListener('storage', handleNativeStorage);
    };
  }, [loadData]);

  // ================= EMPLOYEES =================
  const addEmployee = async (empData) => {
    try {
      const created = await hrService.createEmployee(empData);
      setEmployees(prev => [...prev, created]);
      addToast(`Employee "${created.name}" added to database!`, 'success');
      window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: KEYS.EMPLOYEES } }));
      window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: 'ems_employees' } }));
      await loadData();
      return created;
    } catch (err) {
      addToast(err?.message || 'Failed to add employee', 'error');
      throw err;
    }
  };

  const updateEmployee = async (employeeId, updateData) => {
    try {
      const updated = await hrService.updateEmployee(employeeId, updateData);
      
      // Instant React memory sync ONLY if the edited employee IS the currently logged-in user
      setCurrentUser(prev => {
        if (!prev) return prev;
        const isMatch = (prev._id && String(prev._id) === String(employeeId)) ||
          (prev.employeeCode && String(prev.employeeCode).toUpperCase() === String(employeeId).toUpperCase());
        if (isMatch) {
          const merged = { ...prev, ...updated, ...updateData };
          try {
            localStorage.setItem('ems_auth_session', JSON.stringify(merged));
            window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: 'ems_auth_session' } }));
          } catch (_) {}
          return merged;
        }
        return prev;
      });

      setEmployees(prev => prev.map(e => {
        const isMatch = (e._id && String(e._id) === String(employeeId)) ||
          (e.employeeCode && String(e.employeeCode).toUpperCase() === String(employeeId).toUpperCase());
        return isMatch ? { ...e, ...updated, ...updateData } : e;
      }));

      addToast('Profile & employee details updated successfully!', 'success');
      window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: KEYS.EMPLOYEES } }));
      window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: 'ems_employees' } }));
      await loadData();
      return updated;
    } catch (err) {
      addToast(err?.message || 'Failed to update employee', 'error');
      throw err;
    }
  };

  const updateEmployeePermissions = async (employeeId, payload) => {
    try {
      const updated = await hrService.updateEmployeePermissions(employeeId, payload);
      setCurrentUser(prev => {
        if (!prev) return prev;
        const isSelf = (prev._id && String(prev._id) === String(employeeId)) ||
          (prev.employeeCode && String(prev.employeeCode).toUpperCase() === String(employeeId).toUpperCase());
        if (isSelf) {
          return { ...prev, ...updated };
        }
        return prev;
      });
      setEmployees(prev => prev.map(e => (
        (e._id && String(e._id) === String(employeeId)) ||
        (e.employeeCode && String(e.employeeCode).toUpperCase() === String(employeeId).toUpperCase())
          ? { ...e, ...updated }
          : e
      )));
      return updated;
    } catch (err) {
      console.error('Failed to update employee permissions:', err);
      throw err;
    }
  };

  const deleteEmployee = async (employeeId) => {
    try {
      if (!canDeleteEmployee(currentUser)) {
        addToast('Access Denied: Only Administrators can delete employee accounts.', 'error');
        return;
      }

      const target = (employees || []).find(e =>
        String(e._id) === String(employeeId) ||
        String(e.id) === String(employeeId) ||
        String(e.employeeCode) === String(employeeId)
      );

      const isTargetAdmin = target?.isAdmin === true ||
                            target?.isSuperAdmin === true ||
                            String(target?.systemRole || '').toLowerCase() === 'admin' ||
                            String(target?.role || '').toLowerCase() === 'admin' ||
                            String(target?.role || '').toLowerCase().includes('administrator') ||
                            String(target?.employeeCode || '').toUpperCase() === 'ADM-001' ||
                            String(target?.email || '').toLowerCase() === 'avinash@inforag.com';

      if (isTargetAdmin) {
        addToast('🛡️ Security Protection: Administrator accounts are permanently protected and cannot be deleted.', 'error');
        return;
      }

      if (currentUser && (String(currentUser._id) === String(employeeId) || String(currentUser.id) === String(employeeId))) {
        addToast('You cannot delete your own active administrator account!', 'warning');
        return;
      }

      await hrService.deleteEmployee(employeeId);
      setEmployees(prev => prev.filter(e => e._id !== employeeId && e.id !== employeeId));
      addToast('Employee removed from roster', 'info');
      window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: 'ems_employees' } }));
      await loadData();
    } catch (err) {
      addToast(err?.message || 'Failed to delete employee', 'error');
      throw err;
    }
  };

  // ================= LEAVES =================
  const applyLeave = async (leaveData) => {
    try {
      const created = await hrService.createLeave(leaveData);
      // Instant React state update
      setLeaves(prev => [created, ...(prev || [])]);
      const reviewer = leaveData.appliedToName || 'reviewer';
      addToast(`Leave request submitted successfully! Sent to ${reviewer} for review.`, 'success');
      window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: KEYS.LEAVES } }));
      window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: 'ems_leaves' } }));
      window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: KEYS.EMPLOYEES } }));
      window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: 'ems_employees' } }));
      window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: 'ems_auth_session' } }));
      await loadData();
      return created;
    } catch (err) {
      addToast(err?.message || 'Failed to submit leave request', 'error');
      throw err;
    }
  };

  const updateLeaveStatus = async (leaveId, status, rejectionReason = '') => {
    try {
      const approverName = currentUser?.name || 'Administrator';
      const approverCode = currentUser?.employeeCode || '';
      const approver = approverCode ? `${approverName} (${approverCode})` : approverName;
      const actionDateFormatted = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

      // ⚡ 1. Instant React memory update with audit logs (0ms delay!)
      setLeaves(prev => (prev || []).map(l => {
        if (l._id === leaveId || l.id === leaveId) {
          return {
            ...l,
            status,
            approvedBy: status === 'approved' ? approver : null,
            approvedByCode: status === 'approved' ? approverCode : null,
            approvedById: status === 'approved' ? (currentUser?._id || currentUser?.id) : null,
            rejectedBy: status === 'rejected' ? approver : null,
            rejectedByCode: status === 'rejected' ? approverCode : null,
            rejectedById: status === 'rejected' ? (currentUser?._id || currentUser?.id) : null,
            cancelledBy: status === 'cancelled' ? approver : null,
            cancelledByCode: status === 'cancelled' ? approverCode : null,
            cancelledById: status === 'cancelled' ? (currentUser?._id || currentUser?.id) : null,
            actionBy: approver,
            actionByCode: approverCode,
            actionById: currentUser?._id || currentUser?.id,
            actionDate: new Date().toISOString(),
            actionDateFormatted,
            rejectionReason: status === 'rejected' ? (rejectionReason || 'Declined by reviewer') : null,
            cancellationReason: status === 'cancelled' ? (rejectionReason || 'Cancelled by reviewer') : null,
            isAcknowledged: false,
            updatedAt: new Date().toISOString()
          };
        }
        return l;
      }));

      // ⚡ 2. Instant local and backend sync
      await hrService.updateLeaveStatus(leaveId, status, approver, rejectionReason);

      addToast(
        status === 'approved'
          ? `🎉 Leave request approved successfully!`
          : status === 'cancelled'
          ? `Leave request has been cancelled.`
          : `Leave request has been denied.`,
        status === 'approved' ? 'success' : 'info'
      );
      window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: KEYS.LEAVES } }));
      window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: 'ems_leaves' } }));
      window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: KEYS.ATTENDANCE } }));
      window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: KEYS.EMPLOYEES } }));
      window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: 'ems_employees' } }));
      window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: 'ems_auth_session' } }));
      window.dispatchEvent(new CustomEvent('ems_leaves_updated', { detail: { leaveId, status, approver } }));
      await loadData();
    } catch (err) {
      addToast(err?.message || 'Failed to update leave status', 'error');
    }
  };

  const acknowledgeLeave = async (leaveId) => {
    try {
      try {
        const stored = JSON.parse(localStorage.getItem('ems_acknowledged_leaves') || '[]');
        if (!stored.includes(String(leaveId))) {
          stored.push(String(leaveId));
          localStorage.setItem('ems_acknowledged_leaves', JSON.stringify(stored));
        }
      } catch (_) {}
      setLeaves(prev => (prev || []).map(l => String(l._id) === String(leaveId) ? { ...l, isAcknowledged: true } : l));
      await hrService.acknowledgeLeave(leaveId);
    } catch (e) {
      console.warn('Acknowledge leave error:', e);
    }
  };

  const deleteLeave = async (leaveId) => {
    try {
      await hrService.deleteLeave(leaveId);
      setLeaves(prev => (prev || []).filter(l => String(l._id || l.id) !== String(leaveId)));
      // Update local storage
      const leaves = getCollection(KEYS.LEAVES) || [];
      const remaining = leaves.filter(l => String(l._id || l.id) !== String(leaveId));
      localStorage.setItem(KEYS.LEAVES, JSON.stringify(remaining));
      addToast('Leave request deleted successfully', 'info');
      window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: KEYS.LEAVES } }));
      window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: KEYS.EMPLOYEES } }));
      window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: 'ems_auth_session' } }));
      window.dispatchEvent(new CustomEvent('ems_leaves_updated', { detail: { leaveId, status: 'deleted' } }));
      await loadData();
    } catch (err) {
      console.error('Failed to delete leave:', err);
      addToast('Failed to delete leave', 'error');
    }
  };

  // ================= ATTENDANCE & AUDIT =================
  const markAttendanceRecord = async (data) => {
    try {
      await hrService.markAttendance(data);
      addToast('Attendance marked successfully!', 'success');
      await loadData();
    } catch (err) {
      addToast('Failed to record attendance', 'error');
    }
  };

  const adminForceClockOut = async (employeeId, auditNote) => {
    try {
      await hrService.adminForceClockOut(employeeId, auditNote);
      addToast('Employee shift forcefully clocked out with audit note', 'success');
      await loadData();
    } catch (err) {
      addToast(err?.message || 'Failed to force clock out', 'error');
    }
  };

  // ================= HOLIDAYS =================
  const addHoliday = async (data) => {
    try {
      await hrService.createHoliday(data);
      addToast('New holiday added to company calendar!', 'success');
      await loadData();
    } catch (err) {
      addToast('Failed to create holiday', 'error');
    }
  };

  const deleteHoliday = async (holidayId) => {
    // 0ms Optimistic local update so UI switches from red/off to regular working day immediately
    setHolidays(prev => (prev || []).filter(h => 
      h._id !== holidayId && 
      h.code !== holidayId && 
      h.date !== holidayId &&
      h.name !== holidayId
    ));
    try {
      await hrService.deleteHoliday(holidayId);
      addToast('Holiday removed from calendar', 'info');
      await loadData();
    } catch (err) {
      addToast('Failed to delete holiday', 'error');
    }
  };

  const toggleHolidayConfirmation = async (holidayId, isConfirmed) => {
    try {
      await hrService.toggleHolidayConfirmation(holidayId, isConfirmed, currentUser);
      addToast(isConfirmed ? 'Holiday declared as Official Paid Holiday! ✅' : 'Holiday set to Optional / Working Day 🏢', 'success');
      await loadData();
    } catch (err) {
      addToast('Failed to update holiday status', 'error');
    }
  };

  const bulkConfirmGazetted = async (year) => {
    try {
      await hrService.bulkConfirmGazetted(year, holidays, currentUser);
      addToast(`All Gazetted Holidays for ${year} confirmed as Official Paid Offs! 🏛️`, 'success');
      await loadData();
    } catch (err) {
      addToast('Failed to confirm gazetted holidays', 'error');
    }
  };

  const resetHolidayConfirmations = async (year) => {
    try {
      await hrService.resetHolidayConfirmations(year);
      addToast(`Holiday confirmations for ${year} reset to default policy.`, 'info');
      await loadData();
    } catch (err) {
      addToast('Failed to reset holiday confirmations', 'error');
    }
  };

  // ================= APPRECIATIONS =================
  const addAppreciation = async (data) => {
    try {
      if (!canGiveAppreciation(currentUser)) {
        addToast('Access Denied: You do not have permission to give appreciation awards.', 'error');
        return;
      }

      await hrService.createAppreciation(data);
      addToast('Appreciation award presented successfully! 🎉', 'success');
      await loadData();
    } catch (err) {
      addToast('Failed to add appreciation', 'error');
    }
  };

  const deleteAppreciation = async (appreciationId) => {
    try {
      if (!canDeleteAppreciation(currentUser)) {
        addToast('Access Denied: Only Administrators can delete appreciation records.', 'error');
        return;
      }

      await hrService.deleteAppreciation(appreciationId);
      addToast('Appreciation record removed', 'info');
      await loadData();
    } catch (err) {
      addToast('Failed to delete appreciation', 'error');
    }
  };

  const submitResignation = async (data) => {
    try {
      const res = await hrService.submitResignation(data);
      addToast('Resignation request submitted for higher authority approval', 'info');
      await loadData();
      return res;
    } catch (err) {
      addToast(err.message || 'Failed to submit resignation', 'error');
      throw err;
    }
  };

  const reviewResignation = async (resignationId, reviewData) => {
    try {
      const res = await hrService.reviewResignation(resignationId, reviewData);
      const updatedRec = res?.data || res;
      if (updatedRec && (updatedRec.id || updatedRec._id)) {
        setResignations(prev => prev.map(r =>
          (String(r.id) === String(resignationId) || String(r._id) === String(resignationId))
            ? { ...r, ...updatedRec }
            : r
        ));
      }
      addToast(`Resignation ${reviewData.status || 'reviewed'} successfully`, 'success');
      await loadData();
      return res;
    } catch (err) {
      addToast(err.message || 'Failed to review resignation', 'error');
      throw err;
    }
  };

  const hrContextValue = useMemo(() => ({
    loading,
    employees,
    currentUser,
    leaves,
    attendance,
    auditLogs,
    holidays,
    appreciations,
    selectedMonth,
    setSelectedMonth,
    selectedYear,
    setSelectedYear,
    selectedEmployeeId,
    setSelectedEmployeeId,
    searchQuery,
    setSearchQuery,
    dateRange,
    setDateRange,
    loadData,
    loadHRData: loadData,
    addEmployee,
    updateEmployee,
    updateEmployeePermissions,
    deleteEmployee,
    applyLeave,
    updateLeaveStatus,
    acknowledgeLeave,
    deleteLeave,
    markAttendanceRecord,
    adminForceClockOut,
    addHoliday,
    deleteHoliday,
    toggleHolidayConfirmation,
    bulkConfirmGazetted,
    resetHolidayConfirmations,
    addAppreciation,
    deleteAppreciation,
    resignations,
    submitResignation,
    reviewResignation
  }), [
    loading, employees, currentUser, leaves, attendance, auditLogs,
    holidays, appreciations, selectedMonth, selectedYear,
    selectedEmployeeId, searchQuery, dateRange, loadData,
    addEmployee, updateEmployee, updateEmployeePermissions, deleteEmployee, applyLeave,
    updateLeaveStatus, acknowledgeLeave, deleteLeave,
    markAttendanceRecord, adminForceClockOut, addHoliday,
    deleteHoliday, toggleHolidayConfirmation, bulkConfirmGazetted, resetHolidayConfirmations, addAppreciation, deleteAppreciation,
    resignations, submitResignation, reviewResignation
  ]);

  return (
    <HRContext.Provider value={hrContextValue}>
      {children}
    </HRContext.Provider>
  );
};

export const useHR = () => {
  const context = useContext(HRContext);
  return context || defaultHRContext;
};
