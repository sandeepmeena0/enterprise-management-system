import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  Users,
  Plus,
  Search,
  Award,
  User,
  ShieldCheck,
  Shield,
  Building,
  Mail,
  Calendar,
  Layers,
  Sparkles,
  Trash2,
  Lock,
  ArrowRight,
  TrendingUp,
  TrendingDown,
  ArrowUpDown,
  Filter,
  Key,
  ArrowRightLeft,
  MoreVertical
} from 'lucide-react';
import { useHR } from '../context/HRContext';
import { useToast } from '../../../shared/context/ToastContext';
import { useConfirm } from '../../../shared/context/ConfirmContext';
import { useNavigate } from 'react-router-dom';
import { AddEmployeeModal } from '../components/employees/AddEmployeeModal';
import { PromoteEmployeeModal } from '../components/employees/PromoteEmployeeModal';
import { EditProfileModal } from '../../../shared/components/modals/EditProfileModal';
import { SalaryIncrementModal } from '../../finance/components/SalaryIncrementModal';
import { ManagePermissionsModal } from '../components/employees/ManagePermissionsModal';
import { EmployeeCredentialsModal } from '../components/employees/EmployeeCredentialsModal';
import { EmployeeHandoverModal } from '../components/resignations/EmployeeHandoverModal';
import { getRoles } from '../../../shared/services/roleManagementService';
import { getLocalDateString } from '../../../shared/utils/timerUtils';
import {
  isAdmin,
  isHRorAdmin,
  canAccessModule,
  canDeleteEmployee,
  canManageEmployees,
  canViewEmployeeDetails,
  canManageCredentials,
  canUserGrantPermissions,
  canManagePayroll,
  isEmployeeArchived as checkIsEmployeeArchived,
  getEmployeeLeftDate
} from '../../../shared/utils/permissionUtils';
import { matchesFilter, matchesSearch } from '../../../shared/utils/filterUtils';
import { Pagination } from '../../../shared/components/common/Pagination';

export const EmployeesPage = () => {
  const navigate = useNavigate();
  const { employees, resignations = [], deleteEmployee, currentUser } = useHR();
  const { addToast } = useToast();
  const { confirm } = useConfirm();

  const [search, setSearch] = useState('');
  const [selectedDept, setSelectedDept] = useState('all');
  const [selectedRoleFilter, setSelectedRoleFilter] = useState('all');
  const [viewMode, setViewMode] = useState('table'); // 'table' | 'cards'
  const [activeTab, setActiveTab] = useState('active'); // 'active' | 'archived'

  const [isAddOpen, setIsAddOpen] = useState(false);
  const [selectedPromoteEmp, setSelectedPromoteEmp] = useState(null);
  const [selectedProfileEmp, setSelectedProfileEmp] = useState(null);
  const [selectedSalaryEmp, setSelectedSalaryEmp] = useState(null);
  const [selectedPermsEmp, setSelectedPermsEmp] = useState(null);
  const [selectedCredentialsEmp, setSelectedCredentialsEmp] = useState(null);
  const [selectedHandoverEmp, setSelectedHandoverEmp] = useState(null);

  // Pagination State
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [actionMenuEmp, setActionMenuEmp] = useState(null);
  const [menuCoords, setMenuCoords] = useState(null);
  const menuRef = useRef(null);

  const handleToggleActionMenu = (e, emp) => {
    e.stopPropagation();
    if (actionMenuEmp?._id === emp._id) {
      setActionMenuEmp(null);
      setMenuCoords(null);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const dropdownHeight = 260;
    const spaceBelow = window.innerHeight - rect.bottom;
    const openUpwards = spaceBelow < dropdownHeight && rect.top > dropdownHeight;
    setActionMenuEmp(emp);
    setMenuCoords({
      top: openUpwards ? undefined : rect.bottom + 4,
      bottom: openUpwards ? window.innerHeight - rect.top + 4 : undefined,
      right: Math.max(16, window.innerWidth - rect.right)
    });
  };

  useEffect(() => {
    if (!actionMenuEmp) return;
    const handleOutside = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) {
        setActionMenuEmp(null);
        setMenuCoords(null);
      }
    };
    const handleScrollOrResize = (e) => {
      if (menuRef.current && menuRef.current.contains(e.target)) return;
      setActionMenuEmp(null);
      setMenuCoords(null);
    };
    document.addEventListener('pointerdown', handleOutside);
    window.addEventListener('scroll', handleScrollOrResize, true);
    window.addEventListener('resize', handleScrollOrResize);
    return () => {
      document.removeEventListener('pointerdown', handleOutside);
      window.removeEventListener('scroll', handleScrollOrResize, true);
      window.removeEventListener('resize', handleScrollOrResize);
    };
  }, [actionMenuEmp]);

  useEffect(() => {
    setCurrentPage(1);
  }, [search, selectedDept, selectedRoleFilter, activeTab]);

  // Salary map from localStorage for quick lookup
  const [salaryMap, setSalaryMap] = useState(() => {
    try {
      const saved = localStorage.getItem('EMS_SALARY_MAP');
      return saved ? JSON.parse(saved) : {};
    } catch (e) {
      return {};
    }
  });

  useEffect(() => {
    const handleSalaryUpdate = () => {
      try {
        const saved = localStorage.getItem('EMS_SALARY_MAP');
        if (saved) setSalaryMap(JSON.parse(saved));
      } catch (e) { }
    };
    window.addEventListener('hrms_salary_update', handleSalaryUpdate);
    return () => window.removeEventListener('hrms_salary_update', handleSalaryUpdate);
  }, []);

  const handleSalaryUpdated = (empCode, updatedSalary) => {
    const updated = { ...salaryMap, [empCode]: updatedSalary };
    setSalaryMap(updated);
    localStorage.setItem('EMS_SALARY_MAP', JSON.stringify(updated));
  };

  const isEmployeeSelf = (emp) => {
    if (!currentUser || !emp) return false;
    return String(emp._id || emp.id) === String(currentUser._id || currentUser.id) ||
      (emp.employeeCode && currentUser.employeeCode && String(emp.employeeCode).toUpperCase() === String(currentUser.employeeCode).toUpperCase()) ||
      (emp.email && currentUser.email && emp.email.toLowerCase() === currentUser.email.toLowerCase());
  };

  const canAccessEmployees = canAccessModule(currentUser, 'employees');

  const canManage = canManageEmployees(currentUser);
  const canViewSensitive = canViewEmployeeDetails(currentUser);
  const canGrantPerms = canUserGrantPermissions(currentUser) || isAdmin(currentUser);
  const canManageSalaries = canManagePayroll(currentUser);

  if (!canAccessEmployees) {
    return (
        <div className="p-10 px-5 text-center bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 my-10 mx-auto max-w-[600px] shadow-[0_2px_8px_rgba(0,0,0,0.04)]">
          <div className="text-4xl mb-3">🔒</div>
          <h2 className="text-lg font-extrabold text-slate-900 dark:text-white mb-1.5">Access Restricted</h2>
          <p className="text-[13px] text-slate-500 dark:text-slate-400 mb-4">The Employees & Roles directory and management features are strictly reserved for Administrators and HR personnel.</p>
          <button
            onClick={() => navigate('/dashboard')}
            className="py-2 px-[18px] rounded-lg bg-blue-600 text-white border-none font-bold text-[12.5px] cursor-pointer hover:bg-blue-700 transition-colors"
          >
            Return to My Workspace
          </button>
        </div>
        );
  }

  const departments = Array.from(new Set((employees || []).map(e => e.department).filter(Boolean)));
  const systemRoles = getRoles();

  const todayStr = getLocalDateString();
  const isEmployeeArchived = (e) => checkIsEmployeeArchived(e, todayStr);
  const activeCount = (employees || []).filter(e => !isEmployeeArchived(e)).length;
  const archivedCount = (employees || []).filter(e => isEmployeeArchived(e)).length;

  const filteredEmployees = (employees || []).filter(e => {
    const isArchived = isEmployeeArchived(e);
    if (activeTab === 'active' && isArchived) return false;
    if (activeTab === 'archived' && !isArchived) return false;

    if (selectedDept !== 'all' && !matchesFilter(e.department, selectedDept)) return false;
    if (selectedRoleFilter !== 'all') {
      const matchRole =
        matchesFilter(e.role, selectedRoleFilter) ||
        matchesFilter(e.systemRole, selectedRoleFilter) ||
        matchesFilter(e.designation, selectedRoleFilter);
      if (!matchRole) return false;
    }
    if (search && search.trim()) {
      if (!matchesSearch(e, search, ['name', 'role', 'email', 'employeeCode', 'department', 'designation'])) {
        return false;
      }
    }
    return true;
  });

  const totalEntries = filteredEmployees.length;
  const totalPages = Math.ceil(totalEntries / pageSize) || 1;
  const startIndex = (currentPage - 1) * pageSize;
  const paginatedEmployees = filteredEmployees.slice(startIndex, startIndex + pageSize);

  const getRoleBadgeStyle = (roleName = '') => {
    const r = roleName.toLowerCase();
        if (r.includes('super admin') || r.includes('admin')) {
      return {bg: '#eff6ff', border: '#bfdbfe', color: '#1d4ed8', icon: '👑' };
    }
        if (r.includes('hr') || r.includes('human resources')) {
      return {bg: '#fdf2f8', border: '#fbcfe8', color: '#be185d', icon: '💼' };
    }
        if (r.includes('leader') || r.includes('lead') || r.includes('manager')) {
      return {bg: '#fffbeb', border: '#fde68a', color: '#b45309', icon: '⚡' };
    }
        if (r.includes('senior')) {
      return {bg: '#f0fdf4', border: '#bbf7d0', color: '#15803d', icon: '🌟' };
    }
        return {bg: '#f8fafc', border: '#e2e8f0', color: '#475569', icon: '👤' };
  };

        return (
        <div className="flex flex-col gap-3.5 pb-6">

          {/* ── Page Header Bar ── */}
            <div className="flex items-center justify-between flex-wrap gap-2.5 py-1">
              <div className="flex items-center gap-2.5">
                <h1 className="text-[19px] font-extrabold text-slate-900 dark:text-white m-0 tracking-tight">
                  Employees & Roles
                </h1>
                <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                  {activeCount} Active
                </span>
              </div>

              {/* Header Action Buttons */}
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  onClick={() => navigate('/settings')}
                  className="inline-flex items-center justify-center gap-1.5 py-1.5 px-3 rounded-md bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 text-xs font-semibold cursor-pointer h-[32px] hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors"
                  title="Configure RBAC Roles & Custom Designations"
                >
                  <ShieldCheck size={14} color="#2563eb" />
                  <span>Roles & RBAC</span>
                </button>

                {canManage && (
                  <button
                    onClick={() => setIsAddOpen(true)}
                    className="inline-flex items-center justify-center gap-1.5 py-1.5 px-3.5 rounded-md bg-sky-600 text-white border-none text-xs font-bold cursor-pointer h-[32px] hover:bg-sky-700 transition-colors"
                  >
                    <Plus size={14} />
                    <span>Add Employee</span>
                  </button>
                )}
              </div>
            </div>

            {/* ── Workforce Status Filter: Active vs Archived Ex-Employees ── */}
            <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-1">
              <button
                type="button"
                onClick={() => setActiveTab('active')}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                  activeTab === 'active'
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                <Users size={13} />
                <span>Active Workforce ({activeCount})</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('archived')}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                  activeTab === 'archived'
                    ? 'bg-purple-600 text-white shadow-xs'
                    : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                <ShieldCheck size={13} />
                <span>Ex-Employees / Archived ({archivedCount})</span>
              </button>
            </div>

            {/* ── Filters & Search Bar (Compact & Responsive) ── */}
            <div className="bg-white dark:bg-slate-900 p-2.5 px-3.5 rounded-[10px] border border-slate-200 dark:border-slate-800 flex flex-col md:flex-row items-stretch md:items-center justify-between gap-2.5">
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 flex-1">
                <div className="relative flex-1 flex items-center">
                  <Search size={14} className="absolute left-2.5 text-slate-400" />
                  <input
                    type="text"
                    placeholder="Search by name, role, email, employee ID..."
                    value={search}
                    onChange={e => setSearch(e.target.value)}
                    className="w-full h-[32px] pl-[30px] pr-2.5 rounded-md border border-slate-300 dark:border-slate-700 text-xs outline-none bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500"
                  />
                </div>

                <div className="flex items-center gap-2">
                  <select
                    value={selectedDept}
                    onChange={e => setSelectedDept(e.target.value)}
                    className="flex-1 sm:flex-initial h-[32px] px-2 rounded-md border border-slate-300 dark:border-slate-700 text-xs bg-white dark:bg-slate-800 text-slate-900 dark:text-white outline-none"
                  >
                    <option value="all" className="bg-white dark:bg-slate-800 text-slate-900 dark:text-white">All Departments ({departments.length})</option>
                    {departments.map(d => (
                      <option key={d} value={d} className="bg-white dark:bg-slate-800 text-slate-900 dark:text-white">{d}</option>
                    ))}
                  </select>

                  <select
                    value={selectedRoleFilter}
                    onChange={e => setSelectedRoleFilter(e.target.value)}
                    className="flex-1 sm:flex-initial h-[32px] px-2 rounded-md border border-slate-300 dark:border-slate-700 text-xs bg-white dark:bg-slate-800 text-slate-900 dark:text-white outline-none"
                  >
                    <option value="all" className="bg-white dark:bg-slate-800 text-slate-900 dark:text-white">All Roles & Posts</option>
                    {systemRoles.map(r => (
                      <option key={r.id} value={r.name} className="bg-white dark:bg-slate-800 text-slate-900 dark:text-white">{r.name}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex items-center justify-between sm:justify-end gap-1.5">
                <span className="text-[11px] text-slate-500 dark:text-slate-400 font-semibold">
                  Showing {filteredEmployees.length} of {employees.length} employees
                </span>
              </div>
            </div>

                              {/* ── Employee Directory Table (Compact Rows & Zero Wrapping) ── */}
                                <div className="bg-white dark:bg-slate-900 rounded-[10px] border border-slate-200 dark:border-slate-800 overflow-hidden shadow-[0_1px_2px_rgba(0,0,0,0.02)]">
                                  <div className="overflow-x-auto">
                                    <table className="w-full border-collapse text-left">
                                      <thead>
                                          <tr className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800">
                                            <th className="p-2 px-2.5 text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider whitespace-nowrap">Employee</th>
                                            <th className="p-2 px-2 text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider whitespace-nowrap">ID</th>
                                            <th className="p-2 px-2 text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider whitespace-nowrap">Role</th>
                                            <th className="p-2 px-2 text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider whitespace-nowrap">Department</th>
                                            <th className="p-2 px-2 text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider whitespace-nowrap">Joining</th>
                                            <th className="p-2 px-2.5 text-right text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider whitespace-nowrap">Actions</th>
                                          </tr>
                                      </thead>
                                      <tbody>
                                        {paginatedEmployees.length === 0 ? (
                                          <tr>
                                              <td colSpan={6} className="text-center p-7 text-slate-500 dark:text-slate-400 text-xs">
                                                No employees matching search criteria.
                                              </td>
                                          </tr>
                                        ) : (
                                          paginatedEmployees.map(emp => {
                                            const badge = getRoleBadgeStyle(emp.role);
                                            return (
                                              <tr
                                                key={emp._id}
                                                className="border-b border-slate-100 dark:border-slate-800/60 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                                              >
                                                <td className="p-2 px-2.5 whitespace-nowrap max-w-[210px]">
                                                  <div className="flex items-center gap-2 min-w-0">
                                                    <img
                                                      src={emp.avatar || `https://api.dicebear.com/7.x/avataaars/svg?seed=${encodeURIComponent(emp.name)}`}
                                                      alt={emp.name}
                                                      className="w-[26px] h-[26px] rounded-full object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                                                    />
                                                    <div className="min-w-0">
                                                        <div className="font-bold text-slate-900 dark:text-white text-xs flex items-center gap-1 leading-tight">
                                                          <span className="truncate">{emp.name}</span>
                                                          {isEmployeeSelf(emp) && (
                                                            <span className="text-[9px] py-px px-1 rounded bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 font-bold shrink-0">
                                                              You
                                                            </span>
                                                          )}
                                                          {activeTab === 'active' && (!emp.bankAccount && !emp.bankDetails?.accountNumber || !emp.pan && !emp.bankDetails?.pan) && (
                                                            <span
                                                              className="text-[10px] text-amber-600 dark:text-amber-400 shrink-0"
                                                              title="Incomplete Profile: Missing Bank Account or PAN for Payroll"
                                                            >
                                                              ⚠️
                                                            </span>
                                                          )}
                                                        </div>
                            <div className="text-[10.5px] text-slate-500 dark:text-slate-400 truncate">
                              {emp.email}
                            </div>
                          </div>
                        </div>
                                                      </td>

                                                        <td className="p-2 px-2 font-bold text-slate-800 dark:text-slate-200 text-[11.5px] whitespace-nowrap">
                                                          {emp.employeeCode || '—'}
                                                        </td>

                                                        {/* Current Role with distinct badge */}
                                                        <td className="p-2 px-2 whitespace-nowrap max-w-[165px]">
                                                          <span
                                                            className="inline-flex items-center gap-1 py-0.5 px-1.5 rounded-[5px] border text-[11px] font-bold max-w-full"
                                                            style={{
                                                              backgroundColor: badge.bg,
                                                              borderColor: badge.border,
                                                              color: badge.color
                                                            }}
                                                            title={emp.role || 'Junior Associate'}
                                                          >
                                                            <span className="shrink-0">{badge.icon}</span>
                                                            <span className="truncate">{emp.role || 'Junior Associate'}</span>
                                                          </span>
                                                        </td>

                                                        <td className="p-2 px-2 whitespace-nowrap max-w-[140px]">
                                                            <span
                                                              className="bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 py-0.5 px-1.5 rounded text-[11px] font-semibold inline-block max-w-full truncate align-middle"
                                                              title={emp.department || 'IT & Software Development'}
                                                            >
                                                              {emp.department || 'IT & Software Development'}
                                                            </span>
                                                        </td>

                                                          <td className="p-2 px-2.5 text-[11.5px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
                                                            {isEmployeeArchived(emp) ? (() => {
                                                              const resRec = (resignations || []).find(r =>
                                                                (emp._id && r.employeeId && String(r.employeeId) === String(emp._id)) ||
                                                                (emp.employeeCode && r.employeeCode && String(r.employeeCode).toUpperCase() === String(emp.employeeCode).toUpperCase())
                                                              );
                                                              const resignedOn = emp.resignation?.submittedAt || resRec?.submissionDate || '';
                                                              const leftOn = getEmployeeLeftDate(emp) || resRec?.approvedLastWorkingDay || resRec?.relievedDate || 'Archived';
                                                              const approvedBy = emp.resignation?.approvedBy || resRec?.reviewedByName || '';
                                                              return (
                                                                <div
                                                                  className="flex flex-col gap-0.5 text-[11px]"
                                                                  title={`Joined: ${emp.joiningDate || '—'}${resignedOn ? `\nResigned On: ${resignedOn}` : ''}\nLeft Company: ${leftOn}${approvedBy ? `\nApproved By: ${approvedBy}` : ''}`}
                                                                >
                                                                  <span className="text-[10.5px] font-semibold text-slate-700 dark:text-slate-300">
                                                                    Joined: {emp.joiningDate || '—'}
                                                                  </span>
                                                                  {resignedOn && (
                                                                    <span className="text-[10px] text-amber-700 dark:text-amber-400 font-medium">
                                                                      Resigned: {resignedOn}
                                                                    </span>
                                                                  )}
                                                                  <span className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400 font-bold text-[10.5px]">
                                                                    Left: {leftOn}
                                                                  </span>
                                                                </div>
                                                              );
                                                            })() : (
                                                              emp.joiningDate || '—'
                                                            )}
                                                          </td>

                                                          {/* Actions: Edit + Labeled Dropdown Menu */}
                                                          <td className="p-2 px-2.5 text-right whitespace-nowrap">
                                                            <div className="inline-flex items-center gap-1.5">
                                                              {canManage && (
                                                                <button
                                                                  onClick={() => setSelectedProfileEmp(emp)}
                                                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 text-[11px] font-semibold cursor-pointer h-6 transition-colors"
                                                                  title="Edit Profile & Designation"
                                                                >
                                                                  <User size={11} className="text-blue-600 dark:text-blue-400" />
                                                                  <span>Edit</span>
                                                                </button>
                                                              )}
                                                              <button
                                                                onClick={(e) => handleToggleActionMenu(e, emp)}
                                                                className={`w-6 h-6 inline-flex items-center justify-center rounded-md border cursor-pointer transition-colors ${
                                                                  actionMenuEmp?._id === emp._id
                                                                    ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-300 border-blue-300 dark:border-blue-700'
                                                                    : 'bg-white dark:bg-slate-800 text-slate-500 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700'
                                                                }`}
                                                                title="More Actions"
                                                              >
                                                                <MoreVertical size={13} />
                                                              </button>
                                                            </div>
                                                          </td>
                                                        </tr>
                                                        );
                })
              )}
                                                      </tbody>
                                                    </table>
                                                  </div>
                                                  <Pagination
                                                    currentPage={currentPage}
                                                    totalPages={totalPages}
                                                    pageSize={pageSize}
                                                    totalEntries={totalEntries}
                                                    onPageChange={setCurrentPage}
                                                    onPageSizeChange={setPageSize}
                                                  />
                                                </div>

                                                {/* ── Modals ── */}
                                                <AddEmployeeModal
                                                  isOpen={isAddOpen}
                                                  onClose={() => setIsAddOpen(false)}
                                                />

                                                <PromoteEmployeeModal
                                                  isOpen={!!selectedPromoteEmp}
                                                  onClose={() => setSelectedPromoteEmp(null)}
                                                  employee={selectedPromoteEmp}
                                                />

                                                <EditProfileModal
                                                  isOpen={!!selectedProfileEmp}
                                                  onClose={() => setSelectedProfileEmp(null)}
                                                  employee={selectedProfileEmp}
                                                />

                                                <SalaryIncrementModal
                                                  isOpen={!!selectedSalaryEmp}
                                                  onClose={() => setSelectedSalaryEmp(null)}
                                                  employee={selectedSalaryEmp}
                                                  currentSalaryData={selectedSalaryEmp ? salaryMap[selectedSalaryEmp.employeeCode] : null}
                                                  onSalaryUpdated={handleSalaryUpdated}
                                                />

                                                <ManagePermissionsModal
                                                  isOpen={!!selectedPermsEmp}
                                                  onClose={() => setSelectedPermsEmp(null)}
                                                  employee={selectedPermsEmp}
                                                />

                                                <EmployeeCredentialsModal
                                                  isOpen={!!selectedCredentialsEmp}
                                                  onClose={() => setSelectedCredentialsEmp(null)}
                                                  employee={selectedCredentialsEmp}
                                                />

                                                {/* Smart Handover Wizard Modal */}
                                                {selectedHandoverEmp && (
                                                  <EmployeeHandoverModal
                                                    isOpen={!!selectedHandoverEmp}
                                                    onClose={() => setSelectedHandoverEmp(null)}
                                                    sourceEmployee={selectedHandoverEmp}
                                                  />
                                                )}

                                                {/* Labeled Row Actions Portal Menu */}
                                                {actionMenuEmp && menuCoords && createPortal(
                                                  <div
                                                    ref={menuRef}
                                                    style={{
                                                      position: 'fixed',
                                                      top: menuCoords.top,
                                                      bottom: menuCoords.bottom,
                                                      right: menuCoords.right,
                                                      zIndex: 9999
                                                    }}
                                                    className="w-48 bg-white dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-700 shadow-xl py-1.5 text-xs"
                                                  >
                                                    {canManageSalaries && (
                                                      <button
                                                        onClick={() => { setSelectedSalaryEmp(actionMenuEmp); setActionMenuEmp(null); }}
                                                        className="w-full px-3 py-1.5 text-left flex items-center gap-2 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer bg-transparent border-0"
                                                      >
                                                        <ArrowUpDown size={13} className="text-green-600" />
                                                        <span>Revise Salary</span>
                                                      </button>
                                                    )}
                                                    {canManage && (
                                                      <button
                                                        onClick={() => { setSelectedPromoteEmp(actionMenuEmp); setActionMenuEmp(null); }}
                                                        className="w-full px-3 py-1.5 text-left flex items-center gap-2 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer bg-transparent border-0"
                                                      >
                                                        <Award size={13} className="text-blue-600" />
                                                        <span>Change Role / Promote</span>
                                                      </button>
                                                    )}
                                                    {canGrantPerms && (
                                                      <button
                                                        onClick={() => { setSelectedPermsEmp(actionMenuEmp); setActionMenuEmp(null); }}
                                                        className="w-full px-3 py-1.5 text-left flex items-center gap-2 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer bg-transparent border-0"
                                                      >
                                                        <ShieldCheck size={13} className="text-purple-600" />
                                                        <span>Manage Access</span>
                                                      </button>
                                                    )}
                                                    {canManage && (
                                                      <button
                                                        onClick={() => { setSelectedHandoverEmp(actionMenuEmp); setActionMenuEmp(null); }}
                                                        className="w-full px-3 py-1.5 text-left flex items-center gap-2 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer bg-transparent border-0"
                                                      >
                                                        <ArrowRightLeft size={13} className="text-emerald-600" />
                                                        <span>Work Handover</span>
                                                      </button>
                                                    )}
                                                    {canManageCredentials(currentUser) && (
                                                      <button
                                                        onClick={() => { setSelectedCredentialsEmp(actionMenuEmp); setActionMenuEmp(null); }}
                                                        className="w-full px-3 py-1.5 text-left flex items-center gap-2 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer bg-transparent border-0"
                                                      >
                                                        <Key size={13} className="text-amber-600" />
                                                        <span>Login Credentials</span>
                                                      </button>
                                                    )}
                                                    {(() => {
                                                      const emp = actionMenuEmp;
                                                      const isEmpAdmin = emp.isAdmin === true ||
                                                        emp.isSuperAdmin === true ||
                                                        String(emp.systemRole || '').toLowerCase() === 'admin' ||
                                                        String(emp.role || '').toLowerCase() === 'admin' ||
                                                        String(emp.role || '').toLowerCase().includes('administrator') ||
                                                        String(emp.employeeCode || '').toUpperCase() === 'ADM-001' ||
                                                        String(emp.email || '').toLowerCase() === 'avinash@inforag.com';
                                                      if (isEmpAdmin) {
                                                        return (
                                                          <div className="px-3 py-1.5 flex items-center gap-2 text-amber-600 dark:text-amber-400 border-t border-slate-100 dark:border-slate-800 mt-1 pt-1.5">
                                                            <Shield size={13} />
                                                            <span>Admin Protected</span>
                                                          </div>
                                                        );
                                                      }
                                                      if (!isEmployeeSelf(emp) && canDeleteEmployee(currentUser)) {
                                                        return (
                                                          <button
                                                            onClick={async () => {
                                                              const target = actionMenuEmp;
                                                              setActionMenuEmp(null);
                                                              const ok = await confirm({
                                                                title: 'Remove Employee',
                                                                message: `Are you sure you want to remove employee "${target.name}" (${target.employeeCode || target.designation})? This will deactivate their account.`,
                                                                confirmText: 'Remove Employee',
                                                                variant: 'danger'
                                                              });
                                                              if (ok) {
                                                                deleteEmployee(target._id);
                                                              }
                                                            }}
                                                            className="w-full px-3 py-1.5 text-left flex items-center gap-2 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer bg-transparent border-0 border-t border-slate-100 dark:border-slate-800 mt-1 pt-1.5"
                                                          >
                                                            <Trash2 size={13} />
                                                            <span>Remove Employee</span>
                                                          </button>
                                                        );
                                                      }
                                                      return null;
                                                    })()}
                                                  </div>,
                                                  document.body
                                                )}

                                              </div>
                                            );
                                          };
