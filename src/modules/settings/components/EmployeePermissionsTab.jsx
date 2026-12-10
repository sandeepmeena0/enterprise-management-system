/**
 * @file EmployeePermissionsTab.jsx
 * @description Enterprise Role-Based Access Control (RBAC) & Granular Permissions Management.
 * Features:
 *  1. 1-Click Base Role Presets (Team Member, Team / Project Lead, HR Specialist).
 *  2. Categorized Granular Capabilities Matrix (26+ Individual Toggles across 5 Modules).
 *  3. Category-level Quick Actions ("Enable All" & "Disable All" in 1 click).
 *  4. Instant Keyword Search Filter to find any permission instantly.
 *  5. Executive Co-Admin Delegation with optional expiry date.
 *  6. Spreadsheet & CSV Data Export Authority Controls.
 *  7. Full Cloud Database Persistence (MongoDB Atlas + Real-Time Sync across all devices/laptops).
 *  8. Primary Administrator Permanent Account Protection.
 */

import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  ShieldCheck,
  Check,
  RotateCcw,
  Crown,
  Clock,
  ChevronDown,
  ChevronUp,
  Shield,
  Layers,
  Search,
  Lock
} from 'lucide-react';
import { useHR } from '../../hr/context/HRContext';
import { broadcastSyncEvent } from '../../../shared/services/realtimeSyncService';
import { useAuth } from '../../../shared/context/AuthContext';
import { useToast } from '../../../shared/context/ToastContext';
import {
  DEFAULT_MODULE_PERMISSIONS,
  getUserModulePermissions,
  GRANULAR_PERMISSIONS_LIST,
  PERMISSION_CATEGORIES,
  PERMISSION_DEPENDENCIES,
  getDependentChildPermissions,
  sanitizePermissionDependencies,
  canUserGrantPermissions,
  isAdmin,
  getActiveEmployees
} from '../../../shared/utils/permissionUtils';

const SPREADSHEET_EXPORTS_LIST = [
  { key: 'export_attendance', emoji: '📑', label: 'Export Attendance Reports', desc: 'Download monthly timesheets, daily punch logs, and overtime CSV/Excel' },
  { key: 'export_payroll', emoji: '📊', label: 'Export Payroll & Salary Data', desc: 'Download monthly salary registers and compensation summaries' },
  { key: 'export_leads', emoji: '📤', label: 'Export CRM Client Leads', desc: 'Export sales pipeline contacts and CRM lead sheets' }
];

export const EmployeePermissionsTab = () => {
  const { employees, updateEmployee, updateEmployeePermissions } = useHR();
  const { currentUser } = useAuth();
  const { addToast } = useToast();

  const activeEmployees = useMemo(() => getActiveEmployees(employees || []), [employees]);
  const canEdit = isAdmin(currentUser) || canUserGrantPermissions(currentUser);

  const [selectedEmpId, setSelectedEmpId] = useState(() => {
    const activeList = getActiveEmployees(employees || []);
    const nonAdmin = activeList.find(e => !e.isAdmin && e.role?.toLowerCase() !== 'admin');
    return nonAdmin?._id || activeList[0]?._id || 'EMP-002';
  });

  const selectedEmp = useMemo(() => {
    return activeEmployees.find(e => e._id === selectedEmpId || e.employeeCode === selectedEmpId) || activeEmployees[0];
  }, [activeEmployees, selectedEmpId]);

  const isSelectedEmpPrimaryAdmin = useMemo(() => {
    if (!selectedEmp) return false;
    return (
      selectedEmp.employeeCode === 'ADM-001' ||
      selectedEmp.isSuperAdmin ||
      selectedEmp.email === 'avinash@inforag.com' ||
      selectedEmp.email === 'admin@inforag.com' ||
      (selectedEmp.isAdmin && (selectedEmp.role || '').toLowerCase() === 'admin')
    );
  }, [selectedEmp]);

  const [permissions, setPermissions] = useState(() => {
    return getUserModulePermissions(selectedEmp);
  });
  const [isDelegatedAdmin, setIsDelegatedAdmin] = useState(false);
  const [delegationExpiresAt, setDelegationExpiresAt] = useState('');
  const [isSaved, setIsSaved] = useState(true);
  const [isSaving, setIsSaving] = useState(false);

  // UI state for search & filtering
  const [activeCategoryTab, setActiveCategoryTab] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [showExportsSection, setShowExportsSection] = useState(false);

  // Ref to track last explicitly loaded employee ID
  const lastLoadedEmpIdRef = useRef(null);

  // Sync state ONLY when user explicitly selects a different employee in dropdown
  useEffect(() => {
    if (!selectedEmp) return;
    if (lastLoadedEmpIdRef.current !== selectedEmpId) {
      lastLoadedEmpIdRef.current = selectedEmpId;
      const loaded = getUserModulePermissions(selectedEmp);
      setPermissions(loaded || {});
      setIsDelegatedAdmin(Boolean(selectedEmp?.isDelegatedAdmin || selectedEmp?.isAdmin || selectedEmp?.role?.toLowerCase() === 'admin'));

      let exp = selectedEmp?.delegationExpiresAt || '';
      try {
        const rawMap = localStorage.getItem('EMS_USER_PERMISSIONS');
        if (rawMap) {
          const parsed = JSON.parse(rawMap);
          const userKey = selectedEmp._id || selectedEmp.employeeCode || selectedEmp.email;
          if (userKey && parsed[userKey]?.delegationExpiresAt) {
            exp = parsed[userKey].delegationExpiresAt;
          }
        }
      } catch (_) {}
      setDelegationExpiresAt(exp);
      setIsSaved(true);
    }
  }, [selectedEmpId, selectedEmp]);

  // Reset permissions to basic defaults without changing the employee's Role/Designation
  const handleResetAccess = () => {
    if (isSelectedEmpPrimaryAdmin) {
      addToast('Primary Administrator privileges are permanently active and cannot be altered.', 'warning');
      return;
    }
    if (!canEdit) {
      addToast('Unauthorized: Only Admin or authorized Accessers can modify permissions', 'error');
      return;
    }

    setIsDelegatedAdmin(false);
    setDelegationExpiresAt('');
    setPermissions({ ...(DEFAULT_MODULE_PERMISSIONS.team_member || {}) });
    setIsSaved(false);
    addToast('Access reset to basic defaults (Role unchanged). Click Save Changes to apply.', 'info');
  };

  // Toggle single permission key with Bi-Directional Dependency Cascading
  const handleTogglePermission = (key) => {
    if (isSelectedEmpPrimaryAdmin) {
      addToast('🔒 Primary Administrator privileges are permanently active.', 'warning');
      return;
    }
    if (!canEdit) {
      addToast('Unauthorized: Only Admin or authorized Accessers can modify permissions', 'error');
      return;
    }

    setPermissions(prev => {
      const nextVal = !prev[key];
      const updated = { ...prev, [key]: nextVal };

      if (nextVal) {
        // ── 1. FORWARD CASCADE (Auto-Enable Parent Prerequisite) ──
        // If enabling a child capability, automatically enable its required prerequisite parent!
        let curr = key;
        while (PERMISSION_DEPENDENCIES[curr]) {
          const parentKey = PERMISSION_DEPENDENCIES[curr].parentKey;
          if (!updated[parentKey]) {
            updated[parentKey] = true;
            const parentDep = PERMISSION_DEPENDENCIES[curr];
            const itemObj = GRANULAR_PERMISSIONS_LIST.find(p => p.key === key) || SPREADSHEET_EXPORTS_LIST.find(p => p.key === key);
            addToast(`✓ Auto-enabled "${parentDep.parentLabel}" (required for ${itemObj?.label || key})`, 'info');
          }
          curr = parentKey;
        }

        // Automatic elevation: if turning on a capability, ensure parent module view is enabled
        if (key === 'manageEmployees' || key === 'deleteEmployees' || key === 'viewEmployeeDetails' || key === 'reviewResignations') updated.employees = true;
        if (key === 'manageSalaries' || key === 'export_payroll' || key === 'accessFinance' || key === 'approveExpenses') {
          updated.payroll = true;
          updated.finance = true;
        }
        if (key === 'accessCRM' || key === 'createLeads' || key === 'editLeads' || key === 'viewAllLeads' || key === 'deleteLeads' || key === 'export_leads' || key === 'createChannels') {
          updated.accessCRM = true;
          updated.leads = true;
        }
        if (key === 'viewAllAttendance' || key === 'editAttendance' || key === 'forceClockOut' || key === 'approveOvertime' || key === 'export_attendance') {
          updated.attendance = true;
        }
        if (key === 'liveOperations' || key === 'forceClockOut') updated.teamoperations = true;
        if (key === 'approveLeaves' || key === 'viewAllLeaves' || key === 'cancelLeaves') updated.leaves = true;
        if (key === 'manageProjects' || key === 'createProjects' || key === 'deleteProjects' || key === 'viewAllProjects') updated.projects = true;
        if (key === 'createTasks' || key === 'viewAllTasks' || key === 'deleteTasks' || key === 'editAnyTask') updated.tasks = true;
        if (key === 'manageTickets' || key === 'deleteTickets') updated.tickets = true;
        if (key === 'postNotices' || key === 'deleteNotices') updated.notices = true;
        if (key === 'giveAppreciation' || key === 'deleteAppreciations') updated.appreciation = true;
        if (key === 'documentation') updated.documents = true;
        if (key === 'reports') updated.viewReports = true;
      } else {
        // ── 2. REVERSE CASCADE (Auto-Disable Dependent Child Capabilities) ──
        // If turning off a parent prerequisite, automatically turn off all dependent child capabilities!
        const dependentChildren = getDependentChildPermissions(key);
        let disabledChildCount = 0;
        const disabledLabels = [];
        dependentChildren.forEach(childKey => {
          if (updated[childKey]) {
            updated[childKey] = false;
            disabledChildCount++;
            const item = GRANULAR_PERMISSIONS_LIST.find(p => p.key === childKey) || SPREADSHEET_EXPORTS_LIST.find(p => p.key === childKey);
            if (item) disabledLabels.push(item.label);
          }
        });

        // Synchronize parent module mirrors when parent is disabled
        if (key === 'accessCRM') {
          updated.leads = false;
        }
        if (key === 'viewAllAttendance') {
          updated.editAttendance = false;
          updated.approveOvertime = false;
          updated.export_attendance = false;
        }
        if (key === 'manageEmployees') {
          updated.viewEmployeeDetails = false;
          updated.deleteEmployees = false;
          updated.reviewResignations = false;
        }
        if (key === 'manageSalaries') {
          updated.export_payroll = false;
        }

        if (disabledChildCount > 0) {
          const parentItem = GRANULAR_PERMISSIONS_LIST.find(p => p.key === key) || SPREADSHEET_EXPORTS_LIST.find(p => p.key === key) || { label: key };
          addToast(`ℹ️ Auto-disabled ${disabledChildCount} dependent action(s) [${disabledLabels.slice(0, 2).join(', ')}${disabledLabels.length > 2 ? '...' : ''}] because "${parentItem.label}" was turned off`, 'info');
        }
      }

      if (key === 'allAccess') {
        setIsDelegatedAdmin(nextVal);
        if (nextVal) {
          return {
            ...DEFAULT_MODULE_PERMISSIONS.admin,
            allAccess: true,
            isDelegatedAdmin: true,
            export_attendance: true,
            export_payroll: true,
            export_leads: true
          };
        }
      }

      return updated;
    });

    setIsSaved(false);
  };

  // Quick action: Grant / Revoke all in a specific category with dependency handling
  const handleToggleCategory = (categoryId, grantAll) => {
    if (isSelectedEmpPrimaryAdmin) {
      addToast('🔒 Primary Administrator privileges are permanently active.', 'warning');
      return;
    }
    if (!canEdit) {
      addToast('Unauthorized: Only Admin or authorized Accessers can modify permissions', 'error');
      return;
    }

    const items = GRANULAR_PERMISSIONS_LIST.filter(p => p.category === categoryId);
    setPermissions(prev => {
      let updated = { ...prev };
      items.forEach(item => {
        updated[item.key] = grantAll;
      });

      if (grantAll) {
        if (categoryId === 'shift_attendance') {
          updated.attendance = true;
          updated.teamoperations = true;
          updated.viewAllAttendance = true;
          updated.liveOperations = true;
        } else if (categoryId === 'tasks_projects') {
          updated.tasks = true;
          updated.projects = true;
          updated.createTasks = true;
          updated.viewAllTasks = true;
          updated.manageProjects = true;
        } else if (categoryId === 'workforce_hr') {
          updated.employees = true;
          updated.leaves = true;
          updated.manageEmployees = true;
          updated.approveLeaves = true;
          updated.giveAppreciation = true;
        } else if (categoryId === 'crm_comms') {
          updated.accessCRM = true;
          updated.leads = true;
          updated.tickets = true;
          updated.manageTickets = true;
          updated.postNotices = true;
        } else if (categoryId === 'finance_admin') {
          updated.payroll = true;
          updated.finance = true;
          updated.accessFinance = true;
          updated.manageSalaries = true;
        }
      } else {
        if (categoryId === 'shift_attendance') {
          updated.attendance = false;
          updated.teamoperations = false;
          updated.viewAllAttendance = false;
          updated.liveOperations = false;
          updated.editAttendance = false;
          updated.forceClockOut = false;
        } else if (categoryId === 'tasks_projects') {
          updated.projects = false;
          updated.manageProjects = false;
          updated.viewAllProjects = false;
          updated.deleteProjects = false;
        } else if (categoryId === 'workforce_hr') {
          updated.employees = false;
          updated.leaves = false;
          updated.manageEmployees = false;
          updated.viewEmployeeDetails = false;
          updated.deleteEmployees = false;
          updated.approveLeaves = false;
          updated.cancelLeaves = false;
          updated.giveAppreciation = false;
          updated.deleteAppreciations = false;
        } else if (categoryId === 'crm_comms') {
          updated.accessCRM = false;
          updated.leads = false;
          updated.createLeads = false;
          updated.editLeads = false;
          updated.deleteLeads = false;
          updated.tickets = false;
          updated.manageTickets = false;
          updated.deleteTickets = false;
          updated.postNotices = false;
        } else if (categoryId === 'finance_admin') {
          updated.payroll = false;
          updated.finance = false;
          updated.accessFinance = false;
          updated.manageSalaries = false;
          updated.approveExpenses = false;
          updated.documentation = false;
          updated.documents = false;
          updated.reports = false;
          updated.viewReports = false;
        }
        // Run dependency sanitizer to cascade off any dependent actions
        updated = sanitizePermissionDependencies(updated);
      }

      return updated;
    });

    setIsSaved(false);
    addToast(`${grantAll ? '✓ Granted' : '✕ Revoked'} all capabilities in ${categoryId.replace('_', ' ')}`, 'info');
  };

  // Co-Admin Delegation Switch
  const handleToggleDelegatedAdmin = () => {
    if (isSelectedEmpPrimaryAdmin) {
      addToast('🔒 Primary Administrator privileges are permanently active.', 'warning');
      return;
    }
    if (!canEdit) {
      addToast('Unauthorized: Only Admin can grant full Co-Admin powers', 'error');
      return;
    }

    const nextVal = !isDelegatedAdmin;
    setIsDelegatedAdmin(nextVal);
    if (nextVal) {
      // Grant 100% identical capabilities as Administrator across EVERY module & export
      setPermissions({
        ...DEFAULT_MODULE_PERMISSIONS.admin,
        allAccess: true,
        isDelegatedAdmin: true,
        export_attendance: true,
        export_payroll: true,
        export_leads: true
      });
    } else {
      setPermissions(prev => ({
        ...prev,
        allAccess: false,
        isDelegatedAdmin: false
      }));
    }
    setIsSaved(false);
  };

  // Save everything to MongoDB Atlas DB
  const handleSave = async () => {
    if (isSelectedEmpPrimaryAdmin) {
      addToast('Primary Administrator settings cannot be altered', 'info');
      return;
    }
    if (!canEdit) {
      addToast('Unauthorized: You do not have permission to alter access rights', 'error');
      return;
    }

    setIsSaving(true);
    try {
      const userKey = selectedEmp.employeeCode || selectedEmp._id;
      const isFullAdminGrant = Boolean(isDelegatedAdmin || permissions?.allAccess);
      const safePerms = isFullAdminGrant
        ? {
            ...DEFAULT_MODULE_PERMISSIONS.admin,
            ...permissions,
            allAccess: true,
            isDelegatedAdmin: true,
            forceClockOut: true,
            manageSettings: true,
            manageCredentials: true,
            grantPermissions: true,
            export_attendance: true,
            export_payroll: true,
            export_leads: true
          }
        : sanitizePermissionDependencies({ ...permissions });

      if (!isFullAdminGrant) {
        delete safePerms.allAccess;
        delete safePerms.isDelegatedAdmin;
      }

      if (delegationExpiresAt) {
        safePerms.delegationExpiresAt = delegationExpiresAt;
      } else {
        delete safePerms.delegationExpiresAt;
      }

      // 1. Authoritative Save directly to MongoDB Atlas Cloud Database (never overwrite systemRole here)
      if (updateEmployeePermissions) {
        await updateEmployeePermissions(selectedEmp._id, {
          permissions: safePerms,
          isDelegatedAdmin: Boolean(isDelegatedAdmin),
          delegationExpiresAt: delegationExpiresAt || null
        });
      } else if (updateEmployee) {
        await updateEmployee(selectedEmp._id, {
          isDelegatedAdmin: Boolean(isDelegatedAdmin),
          delegationExpiresAt: delegationExpiresAt || null,
          permissions: safePerms
        });
      }

      // 2. Synchronize Local Cache (EMS_USER_PERMISSIONS)
      const rawMap = localStorage.getItem('EMS_USER_PERMISSIONS');
      const map = rawMap ? JSON.parse(rawMap) : {};
      map[userKey] = safePerms;
      if (selectedEmp._id) map[String(selectedEmp._id)] = safePerms;
      if (selectedEmp.employeeCode) map[String(selectedEmp.employeeCode)] = safePerms;
      if (selectedEmp.email) map[String(selectedEmp.email).toLowerCase()] = safePerms;
      localStorage.setItem('EMS_USER_PERMISSIONS', JSON.stringify(map));

      // 3. Dispatch Live Browser & Cross-Device Broadcast Sync Events
      const syncPayload = {
        userKey,
        employeeId: selectedEmp._id,
        employeeCode: selectedEmp.employeeCode,
        email: selectedEmp.email,
        permissions: safePerms,
        isDelegatedAdmin: Boolean(isDelegatedAdmin),
        delegationExpiresAt: delegationExpiresAt || null,
        systemRole: selectedEmp.systemRole
      };
      window.dispatchEvent(new CustomEvent('ems_permissions_updated', { detail: syncPayload }));
      broadcastSyncEvent('PERMISSIONS_UPDATED', syncPayload);
      window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: 'EMS_USER_PERMISSIONS' } }));

      setIsSaved(true);
      addToast(`✅ Permissions saved to Database for ${selectedEmp?.name || 'Employee'}!`, 'success');
    } catch (e) {
      console.error('Failed to save permissions to database:', e);
      addToast(`Failed to save permissions: ${e?.message || 'Network error'}`, 'error');
    } finally {
      setIsSaving(false);
    }
  };

  // Filtered permissions list based on active category tab & search query
  const filteredCategories = useMemo(() => {
    return PERMISSION_CATEGORIES.filter(cat => {
      if (activeCategoryTab !== 'all' && cat.id !== activeCategoryTab) return false;
      if (!searchQuery.trim()) return true;
      const q = searchQuery.toLowerCase().trim();
      const items = GRANULAR_PERMISSIONS_LIST.filter(p => p.category === cat.id && (!p.adminOnlyToggle || isAdmin(currentUser)));
      return (
        cat.label.toLowerCase().includes(q) ||
        items.some(p => p.label.toLowerCase().includes(q) || p.desc.toLowerCase().includes(q))
      );
    });
  }, [activeCategoryTab, searchQuery]);

  return (
    <div className="flex flex-col gap-4 py-1 select-none">

      {/* ── TOP HEADER & ACTIONS ── */}
      <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 flex items-center justify-between flex-wrap gap-3">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400 flex items-center justify-center border border-blue-200 dark:border-blue-900/50 shrink-0">
            <ShieldCheck size={20} />
          </div>
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100 m-0">
              Employee Access & Permissions
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 m-0">
              Admin controls all access toggles below. Employee role/designation stays unchanged.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleResetAccess}
            disabled={isSelectedEmpPrimaryAdmin || !canEdit}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700/60 text-slate-700 dark:text-slate-300 text-xs font-semibold cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <RotateCcw size={13} />
            <span>Reset</span>
          </button>

          <button
            type="button"
            onClick={handleSave}
            disabled={isSaving || isSelectedEmpPrimaryAdmin || !canEdit}
            className={`inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg border-0 text-white text-xs font-bold cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
              isSaving
                ? 'bg-blue-400 cursor-wait'
                : isSaved
                  ? 'bg-emerald-600 hover:bg-emerald-700'
                  : 'bg-blue-600 hover:bg-blue-700'
            }`}
          >
            {isSaving ? (
              <>
                <span className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                <span>Saving...</span>
              </>
            ) : (
              <>
                <Check size={14} />
                <span>{isSaved ? 'Saved' : 'Save Changes'}</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* ── EMPLOYEE SELECTOR BAR ── */}
      <div className="bg-slate-50 dark:bg-slate-900/60 rounded-xl border border-slate-200 dark:border-slate-800 p-3 flex items-center justify-between flex-wrap gap-3">
        <div className="flex items-center gap-2.5 flex-1 min-w-0 w-full sm:w-auto flex-wrap sm:flex-nowrap">
          <span className="text-xs font-semibold text-slate-700 dark:text-slate-300 whitespace-nowrap">
            Employee:
          </span>
          <select
            value={selectedEmpId}
            onChange={(e) => setSelectedEmpId(e.target.value)}
            className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-slate-100 font-semibold cursor-pointer flex-1 w-full sm:max-w-[340px] outline-none focus:border-blue-500"
          >
            {activeEmployees.map(emp => (
              <option key={emp._id} value={emp._id}>
                {emp.name} ({emp.employeeCode || 'EMP'}) — {emp.role || 'Member'}
              </option>
            ))}
          </select>
        </div>

        {selectedEmp && (
          <div className="flex items-center gap-2.5 bg-white dark:bg-slate-800 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700">
            {selectedEmp.avatar ? (
              <img
                src={selectedEmp.avatar}
                alt={selectedEmp.name}
                className="w-6 h-6 rounded-full object-cover border border-slate-200 dark:border-slate-700"
              />
            ) : (
              <div className="w-6 h-6 rounded-full bg-blue-600 text-white font-bold flex items-center justify-center text-[11px]">
                {selectedEmp.name?.charAt(0) || 'U'}
              </div>
            )}
            <div className="leading-tight">
              <div className="text-xs font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                <span>{selectedEmp.name}</span>
                <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300">
                  {selectedEmp.role || 'Employee'}
                </span>
                {isSelectedEmpPrimaryAdmin && (
                  <span className="inline-flex items-center gap-0.5 text-[10px] font-bold px-1.5 py-0.5 bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 rounded">
                    <Shield size={10} /> Protected
                  </span>
                )}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                #{selectedEmp.employeeCode || 'EMP'} • {selectedEmp.department || 'General'}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* ── ADMIN PROTECTED NOTICE ── */}
      {isSelectedEmpPrimaryAdmin && (
        <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800/80 rounded-xl p-3 flex items-center gap-2.5 text-amber-900 dark:text-amber-200 text-xs">
          <Shield className="text-amber-600 shrink-0" size={16} />
          <span>Primary Administrator account has permanent full access and cannot be modified.</span>
        </div>
      )}

      {/* ── CO-ADMIN DELEGATION ── */}
      <div className={`rounded-xl p-3.5 flex flex-col gap-2.5 border ${
        isDelegatedAdmin
          ? 'bg-blue-50/60 dark:bg-blue-950/30 border-blue-300 dark:border-blue-800'
          : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
      }`}>
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className={`w-8 h-8 rounded-lg flex items-center justify-center text-white shrink-0 ${
              isDelegatedAdmin ? 'bg-blue-600' : 'bg-slate-400 dark:bg-slate-700'
            }`}>
              <Crown size={16} />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs font-bold text-slate-900 dark:text-slate-100">
                  Full Admin Access (Co-Admin)
                </span>
                {isDelegatedAdmin && (
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-blue-600 text-white">
                    Active
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 m-0">
                Temporarily or permanently give full Admin powers without changing their Role/Designation.
              </p>
            </div>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={isDelegatedAdmin}
            disabled={isSelectedEmpPrimaryAdmin || !canEdit}
            onClick={handleToggleDelegatedAdmin}
            className={`relative inline-flex items-center w-10 h-5.5 rounded-full transition-colors border-2 border-transparent focus:outline-none cursor-pointer shrink-0 ${
              isDelegatedAdmin ? 'bg-blue-600' : 'bg-slate-300 dark:bg-slate-700'
            } ${isSelectedEmpPrimaryAdmin || !canEdit ? 'opacity-50 cursor-not-allowed' : ''}`}
          >
            <span
              aria-hidden="true"
              className={`pointer-events-none inline-block h-4.5 w-4.5 rounded-full bg-white shadow transform transition ${
                isDelegatedAdmin ? 'translate-x-4.5' : 'translate-x-0'
              }`}
            />
          </button>
        </div>

        {isDelegatedAdmin && (
          <div className="pt-2.5 border-t border-blue-200/70 dark:border-blue-900/50 flex items-center justify-between flex-wrap gap-2 text-xs">
            <div className="flex items-center gap-1.5 text-slate-700 dark:text-slate-300 font-medium">
              <Clock size={13} className="text-blue-600" />
              <span>Expiry Date (Optional):</span>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="date"
                value={delegationExpiresAt}
                onChange={(e) => {
                  setDelegationExpiresAt(e.target.value);
                  setIsSaved(false);
                }}
                className="px-2.5 py-1 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 outline-none focus:border-blue-500"
              />
              {delegationExpiresAt && (
                <button
                  type="button"
                  onClick={() => {
                    setDelegationExpiresAt('');
                    setIsSaved(false);
                  }}
                  className="px-2 py-1 text-[11px] rounded bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-300 font-semibold cursor-pointer border-0"
                >
                  Clear
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* ── MODULE PERMISSIONS ── */}
      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between flex-wrap gap-2.5">
          <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
            Module Permissions
          </span>

          <div className="relative w-full sm:w-auto sm:min-w-[220px]">
            <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search permissions..."
              className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 outline-none focus:border-blue-500"
            />
          </div>
        </div>

        {/* Category Filter Tabs */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          <button
            type="button"
            onClick={() => setActiveCategoryTab('all')}
            className={`px-3 py-1 rounded-lg text-xs font-semibold transition-colors border-0 cursor-pointer whitespace-nowrap ${
              activeCategoryTab === 'all'
                ? 'bg-blue-600 text-white'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-200'
            }`}
          >
            All ({GRANULAR_PERMISSIONS_LIST.length})
          </button>
          {PERMISSION_CATEGORIES.map(cat => (
            <button
              key={cat.id}
              type="button"
              onClick={() => setActiveCategoryTab(cat.id)}
              className={`px-3 py-1 rounded-lg text-xs font-semibold transition-colors border-0 cursor-pointer whitespace-nowrap ${
                activeCategoryTab === cat.id
                  ? 'bg-blue-600 text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-200'
              }`}
            >
              {cat.label}
            </button>
          ))}
        </div>

        {/* Categories & Toggles */}
        <div className="flex flex-col gap-3">
          {filteredCategories.map(cat => {
            const items = GRANULAR_PERMISSIONS_LIST.filter(p => {
              if (p.category !== cat.id) return false;
              if (p.adminOnlyToggle && !isAdmin(currentUser)) return false;
              if (!searchQuery.trim()) return true;
              const q = searchQuery.toLowerCase().trim();
              return p.label.toLowerCase().includes(q) || p.desc.toLowerCase().includes(q);
            });

            if (items.length === 0) return null;

            const enabledCount = items.filter(p => Boolean(permissions[p.key] || isDelegatedAdmin)).length;

            return (
              <div
                key={cat.id}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 sm:p-4 flex flex-col gap-3"
              >
                <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800 flex-wrap gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-slate-900 dark:text-slate-100">
                      {cat.label}
                    </span>
                    <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                      {enabledCount} / {items.length}
                    </span>
                  </div>

                  {canEdit && !isSelectedEmpPrimaryAdmin && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleToggleCategory(cat.id, true)}
                        className="text-[11px] font-semibold text-blue-600 dark:text-sky-400 hover:underline bg-transparent border-0 cursor-pointer p-0"
                      >
                        Enable All
                      </button>
                      <span className="text-slate-300 dark:text-slate-700">•</span>
                      <button
                        type="button"
                        onClick={() => handleToggleCategory(cat.id, false)}
                        className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 hover:text-red-600 hover:underline bg-transparent border-0 cursor-pointer p-0"
                      >
                        Disable All
                      </button>
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  {items.map(item => {
                    const isChecked = Boolean(permissions[item.key] || isDelegatedAdmin);
                    const canToggleSingle = canEdit && !isSelectedEmpPrimaryAdmin && !isDelegatedAdmin;
                    const dep = PERMISSION_DEPENDENCIES[item.key];
                    const isPrereqActive = dep ? Boolean(permissions[dep.parentKey] || isDelegatedAdmin) : true;

                    return (
                      <div
                        key={item.key}
                        onClick={() => canToggleSingle && handleTogglePermission(item.key)}
                        className={`rounded-lg p-3 border transition-colors flex items-start justify-between gap-3 select-none ${
                          canToggleSingle ? 'cursor-pointer' : 'cursor-default'
                        } ${
                          isChecked
                            ? 'bg-blue-50/40 dark:bg-blue-950/20 border-blue-200 dark:border-blue-800'
                            : 'bg-slate-50/50 dark:bg-slate-800/30 border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="text-sm shrink-0">{item.icon}</span>
                            <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 leading-snug">
                              {item.label}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 m-0 leading-snug">
                            {item.desc}
                          </p>
                          {dep && !isPrereqActive && (
                            <span className="mt-1.5 inline-flex items-center gap-1 text-[10px] font-medium text-amber-700 dark:text-amber-300">
                              <Lock size={10} className="shrink-0" />
                              Requires: {dep.parentLabel}
                            </span>
                          )}
                        </div>

                        <button
                          type="button"
                          role="switch"
                          aria-checked={isChecked}
                          disabled={!canToggleSingle}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleTogglePermission(item.key);
                          }}
                          className={`relative inline-flex items-center w-9 h-5 rounded-full transition-colors border-2 border-transparent focus:outline-none cursor-pointer shrink-0 mt-0.5 ${
                            isChecked ? 'bg-blue-600' : 'bg-slate-300 dark:bg-slate-700'
                          } ${!canToggleSingle ? 'opacity-60 cursor-not-allowed' : ''}`}
                        >
                          <span
                            aria-hidden="true"
                            className={`pointer-events-none inline-block h-4 w-4 rounded-full bg-white shadow transform transition ${
                              isChecked ? 'translate-x-4' : 'translate-x-0'
                            }`}
                          />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* ── DATA EXPORTS ── */}
      <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
        <button
          type="button"
          onClick={() => setShowExportsSection(prev => !prev)}
          className="w-full px-4 py-3 flex items-center justify-between bg-slate-50 dark:bg-slate-800/60 hover:bg-slate-100 dark:hover:bg-slate-800 text-left cursor-pointer border-0 transition-colors"
        >
          <div className="flex items-center gap-2">
            <Layers size={15} className="text-slate-500 dark:text-slate-400" />
            <span className="text-xs font-bold text-slate-900 dark:text-slate-100">
              Data Export Permissions (CSV / Excel)
            </span>
          </div>
          <div className="flex items-center gap-1 text-xs font-semibold text-slate-500 dark:text-slate-400">
            <span>{showExportsSection ? 'Hide' : 'Show'}</span>
            {showExportsSection ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          </div>
        </button>

        {showExportsSection && (
          <div className="p-3.5 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 md:grid-cols-3 gap-2.5">
            {SPREADSHEET_EXPORTS_LIST.map(item => {
              const isEnabled = Boolean(permissions[item.key] || isDelegatedAdmin);
              const canToggleSingle = canEdit && !isSelectedEmpPrimaryAdmin && !isDelegatedAdmin;
              const dep = PERMISSION_DEPENDENCIES[item.key];
              const isPrereqActive = dep ? Boolean(permissions[dep.parentKey] || isDelegatedAdmin) : true;

              return (
                <div
                  key={item.key}
                  onClick={() => canToggleSingle && handleTogglePermission(item.key)}
                  className={`p-3 rounded-lg border flex items-start justify-between gap-2.5 select-none ${
                    canToggleSingle ? 'cursor-pointer' : 'cursor-default'
                  } ${
                    isEnabled
                      ? 'bg-blue-50/40 dark:bg-blue-950/20 border-blue-200 dark:border-blue-800'
                      : 'border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30'
                  }`}
                >
                  <div className="flex-1 min-w-0">
                    <div className="text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                      <span>{item.emoji}</span>
                      <span>{item.label}</span>
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
                      {item.desc}
                    </div>
                    {dep && !isPrereqActive && (
                      <div className="mt-1 inline-flex items-center gap-1 text-[10px] font-medium text-amber-700 dark:text-amber-300">
                        <Lock size={9} className="shrink-0" />
                        <span>Requires: {dep.parentLabel}</span>
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={isEnabled}
                    disabled={!canToggleSingle}
                    onClick={(e) => {
                      e.stopPropagation();
                      handleTogglePermission(item.key);
                    }}
                    className={`relative inline-flex items-center w-9 h-5 rounded-full transition-colors border-2 border-transparent focus:outline-none cursor-pointer shrink-0 mt-0.5 ${
                      isEnabled ? 'bg-blue-600' : 'bg-slate-300 dark:bg-slate-700'
                    } ${!canToggleSingle ? 'opacity-50 cursor-not-allowed' : ''}`}
                  >
                    <span
                      aria-hidden="true"
                      className={`pointer-events-none inline-block h-4 w-4 rounded-full bg-white shadow transform transition ${
                        isEnabled ? 'translate-x-4' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

    </div>
  );
};
