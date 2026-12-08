import React, { useState, useMemo, useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import {
  Plus,
  Download,
  Filter,
  Search,
  List,
  Calendar as CalendarIcon,
  User,
  ChevronRight,
  Eye,
  CheckCircle2,
  XCircle,
  Clock,
  Palmtree,
  FileSpreadsheet,
  AlertCircle,
  Check,
  X,
  Trash2,
  FileText
} from 'lucide-react';
import { useHR } from '../context/HRContext';
import { useAuth } from '../../../shared/context/AuthContext';
import { useToast } from '../../../shared/context/ToastContext';
import { DateRangePicker } from '../components/common/DateRangePicker';
import { NewLeaveModal } from '../components/leaves/NewLeaveModal';
import { LeaveDetailModal } from '../components/leaves/LeaveDetailModal';
import { RejectLeaveModal } from '../../../shared/components/modals/RejectLeaveModal';
import { CancelLeaveModal } from '../../../shared/components/modals/CancelLeaveModal';
import { ResignationsListPanel } from '../components/resignations/ResignationsListPanel';
import { canApproveLeaves, canViewAllLeaves, isHRorAdmin, isAdmin, isTeamLeader, isEmployeeInLeaderTeam, canReviewResignations, getUserModulePermissions, canCancelLeave, canReviewLeave, isLeaveApplicant, isLeaveDesignatedApprover, canExportData, getActiveEmployees } from '../../../shared/utils/permissionUtils';
import { matchesFilter, matchesSearch } from '../../../shared/utils/filterUtils';
import { Pagination } from '../../../shared/components/common/Pagination';
import { getLocalDateString } from '../../../shared/utils/timerUtils';
import { exportToCSV } from '../../../shared/utils/exportUtils';

export const LeavesPage = () => {
  const { currentUser: authUser } = useAuth();
  const { addToast } = useToast();
  const {
    leaves,
    employees,
    currentUser: hrUser,
    searchQuery,
    setSearchQuery,
    updateLeaveStatus,
    acknowledgeLeave,
    deleteLeave,
    resignations
  } = useHR();
  const currentUser = authUser || hrUser;

  const location = useLocation();
  const [pageTab, setPageTab] = useState(() => {
    const params = new URLSearchParams(location.search);
    return params.get('tab') === 'resignations' ? 'resignations' : 'leaves';
  }); // 'leaves' | 'resignations'
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (params.get('tab') === 'resignations') {
      setPageTab('resignations');
    }
  }, [location.search]);
  const canSeeAllResignations = isHRorAdmin(currentUser) || isAdmin(currentUser) || canReviewResignations(currentUser);
  const pendingResignationsCount = (resignations || []).filter(r => {
    if (r.status !== 'pending') return false;
    if (canSeeAllResignations) return true;
    const myId = String(currentUser?._id || currentUser?.id || '');
    const myCode = String(currentUser?.employeeCode || '').toUpperCase();
    return (r.employeeId && String(r.employeeId) === myId) || (r.employeeCode && String(r.employeeCode).toUpperCase() === myCode);
  }).length;

  const [isNewLeaveOpen, setIsNewLeaveOpen] = useState(false);
  const [selectedLeave, setSelectedLeave] = useState(null);
  const [rejectingLeave, setRejectingLeave] = useState(null);
  const [cancellingLeave, setCancellingLeave] = useState(null);
  const [viewMode, setViewMode] = useState('list'); // 'list', 'calendar', 'card'
  const [pageSize, setPageSize] = useState(25);
  const [currentPage, setCurrentPage] = useState(1);
  const [selectedRows, setSelectedRows] = useState([]);
  const [filterEmployee, setFilterEmployee] = useState('all');
  const [filterType, setFilterType] = useState('all');
  const [filterStatus, setFilterStatus] = useState('all');
  const [showFilterDrawer, setShowFilterDrawer] = useState(false);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, filterEmployee, filterType, filterStatus, pageTab]);

  // Dynamic Today reference for active leaves (local IST calendar date)
  const todayStr = getLocalDateString();

  // Dynamic calculation for Current Month Leaves Calendar
  const currentMonthCalendar = useMemo(() => {
    const now = new Date();
    const monthTitle = now.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
    const year = now.getFullYear();
    const month = now.getMonth();
    const daysInCurrentMonth = new Date(year, month + 1, 0).getDate();
    const days = Array.from({ length: daysInCurrentMonth }, (_, i) => {
      const dayNum = i + 1;
      const dayStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;
      return { dayNum, dayStr };
    });
    return { monthTitle, days };
  }, []);

  const perms = useMemo(() => getUserModulePermissions(currentUser), [currentUser]);
  const isFullLeaveAdmin = isHRorAdmin(currentUser) || isAdmin(currentUser) || canViewAllLeaves(currentUser);
  const isTLScoped = useMemo(() => !isFullLeaveAdmin && isTeamLeader(currentUser), [isFullLeaveAdmin, currentUser]);
  const isPrivileged = isFullLeaveAdmin || canApproveLeaves(currentUser);

  // Scoped leaves strictly based on user role (Tenant & Team isolation)
  const scopedLeaves = useMemo(() => {
    if (isFullLeaveAdmin) return leaves;
    if (isTLScoped) {
      return leaves.filter(l => {
        if (isLeaveApplicant(l, currentUser) || isLeaveDesignatedApprover(l, currentUser)) return true;
        const applicantEmp = (employees || []).find(emp =>
          (l.employeeId && emp._id && String(l.employeeId) === String(emp._id)) ||
          (l.employee && emp._id && String(l.employee) === String(emp._id)) ||
          (l.employeeCode && emp.employeeCode && String(l.employeeCode).toUpperCase() === String(emp.employeeCode).toUpperCase()) ||
          (l.employeeName && emp.name && l.employeeName.trim().toLowerCase() === emp.name.trim().toLowerCase())
        ) || {
          _id: l.employeeId || l.employee,
          employeeCode: l.employeeCode,
          name: l.employeeName,
          department: l.department
        };
        return isEmployeeInLeaderTeam(currentUser, applicantEmp);
      });
    }
    if (canApproveLeaves(currentUser)) return leaves;
    return leaves.filter(l =>
      (l.employeeId && currentUser?._id && String(l.employeeId) === String(currentUser._id)) ||
      (l.employee && currentUser?._id && String(l.employee) === String(currentUser._id)) ||
      (l.employeeCode && currentUser?.employeeCode && String(l.employeeCode) === String(currentUser.employeeCode)) ||
      (l.employeeName && currentUser?.name && l.employeeName.trim().toLowerCase() === currentUser.name.trim().toLowerCase()) ||
      isLeaveDesignatedApprover(l, currentUser)
    );
  }, [leaves, employees, currentUser, isFullLeaveAdmin, isTLScoped]);

  // 1. Exact mathematical calculations: Leaves taken, balance, pending, approved, rejected
  const normStatus = (s) => String(s || '').toLowerCase().trim();
  const approvedLeaves = scopedLeaves.filter(l => normStatus(l.status) === 'approved');
  const pendingLeaves = scopedLeaves.filter(l => normStatus(l.status) === 'pending');
  const rejectedLeaves = scopedLeaves.filter(l => normStatus(l.status) === 'rejected');

  // Real-time unacknowledged decisions for the current logged-in employee
  const myRecentDecisions = useMemo(() => {
    let ackList = [];
    try {
      ackList = JSON.parse(localStorage.getItem('ems_acknowledged_leaves') || '[]');
    } catch (_) {}
    const ackSet = new Set(ackList.map(String));

    return scopedLeaves.filter(l => {
      if (l.status !== 'approved' && l.status !== 'rejected') return false;
      if (l.isAcknowledged || ackSet.has(String(l._id))) return false;
      const isApplicant = (l.employeeId && currentUser?._id && String(l.employeeId) === String(currentUser._id)) ||
        (l.employeeName && currentUser?.name && l.employeeName.trim().toLowerCase() === currentUser.name.trim().toLowerCase());
      return isApplicant;
    });
  }, [scopedLeaves, currentUser]);

  const totalDaysTaken = approvedLeaves.reduce((acc, curr) => acc + (Number(curr.durationDays) || 1), 0);

  // Employees currently on leave today (exact date range check)
  const employeesCurrentlyOnLeave = (isPrivileged ? leaves : scopedLeaves).filter(l =>
    l.status === 'approved' && l.startDate <= todayStr && l.endDate >= todayStr
  );

  // Selected Employee / Current user leave balance
  const activeEmployeeObj = (isPrivileged && filterEmployee !== 'all')
    ? employees.find(e => e._id === filterEmployee)
    : ((employees || []).find(e =>
        (currentUser?._id && String(e._id) === String(currentUser._id)) ||
        (currentUser?.employeeCode && String(e.employeeCode) === String(currentUser.employeeCode)) ||
        (currentUser?.email && e.email?.toLowerCase() === currentUser.email.toLowerCase())
      ) || currentUser || employees[0]);

  const activeBalance = activeEmployeeObj?.leaveBalance || { casual: 8, sick: 6, earned: 12, maternity: 0 };
  const totalBalanceDays = Object.values(activeBalance).reduce((a, b) => (Number(a) || 0) + (Number(b) || 0), 0);

  // Filtered leaves
  const filteredLeaves = useMemo(() => {
    return scopedLeaves.filter(leave => {
      if (isPrivileged && filterEmployee !== 'all') {
        const matchEmp =
          matchesFilter(leave.employeeId, filterEmployee) ||
          matchesFilter(leave.employee, filterEmployee) ||
          matchesFilter(leave.employeeCode, filterEmployee) ||
          matchesFilter(leave.employeeName, filterEmployee);
        if (!matchEmp) return false;
      }
      if (filterType !== 'all') {
        if (!matchesFilter(leave.leaveType, filterType)) return false;
      }
      if (filterStatus !== 'all') {
        if (!matchesFilter(leave.status, filterStatus)) return false;
      }
      if (searchQuery && searchQuery.trim()) {
        if (!matchesSearch(leave, searchQuery, ['employeeName', 'employeeRole', 'leaveType', 'reason', 'employeeCode'])) {
          return false;
        }
      }
      return true;
    });
  }, [scopedLeaves, isPrivileged, filterEmployee, filterType, filterStatus, searchQuery]);

  // Pagination
  const totalEntries = filteredLeaves.length;
  const totalPages = Math.ceil(totalEntries / pageSize) || 1;
  const startIndex = (currentPage - 1) * pageSize;
  const paginatedLeaves = filteredLeaves.slice(startIndex, startIndex + pageSize);

  // Export CSV
  const canExport = useMemo(() => canExportData(currentUser, 'leaves') || isHRorAdmin(currentUser), [currentUser]);

  const handleExportCSV = () => {
    if (filteredLeaves.length === 0) {
      addToast('No leave records to export.', 'info');
      return;
    }
    const headers = ['ID', 'Employee Name', 'Role', 'Leave Type', 'Start Date', 'End Date', 'Duration', 'Status', 'Paid', 'Reason'];
    const rows = filteredLeaves.map(l => [
      l._id,
      l.employeeName || '',
      l.employeeRole || '',
      l.leaveType || '',
      l.startDate || '',
      l.endDate || '',
      l.durationText || '',
      l.status || '',
      l.isPaid ? 'Yes' : 'No',
      l.reason || ''
    ]);

    exportToCSV(`Leaves_Report_${getLocalDateString()}`, headers, rows);
  };

  const handleSelectAll = (e) => {
    if (e.target.checked) {
      setSelectedRows(paginatedLeaves.map(l => l._id));
    } else {
      setSelectedRows([]);
    }
  };

  const handleSelectRow = (id) => {
    if (selectedRows.includes(id)) {
      setSelectedRows(selectedRows.filter(rId => rId !== id));
    } else {
      setSelectedRows([...selectedRows, id]);
    }
  };

  return (
    <div className="flex flex-col gap-3.5 min-h-full pb-6">
      {/* Header Bar */}
      <div className="flex items-center justify-between flex-wrap gap-2.5 py-1">
        <h1 className="text-[19px] font-extrabold text-slate-900 dark:text-slate-100 m-0 tracking-tight">
          Leaves & Offboarding
        </h1>

        <div className="flex items-center gap-2 flex-wrap">
          {pageTab === 'leaves' && (
            <button
              onClick={() => setIsNewLeaveOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 h-[32px] rounded-md bg-emerald-600 text-white border-none text-xs font-bold cursor-pointer hover:bg-emerald-700 transition-colors"
              title="Apply for a new leave"
            >
              <Plus size={13} />
              <span>Apply Leave</span>
            </button>
          )}
        </div>
      </div>

      {/* Tab Switcher: Leaves & Time-off vs Resignations & Offboarding */}
      <div className="flex items-center gap-4 border-b border-slate-200 dark:border-slate-800">
        <button
          type="button"
          onClick={() => setPageTab('leaves')}
          className={`flex items-center gap-1.5 pb-2 text-xs font-bold border-b-2 transition-colors cursor-pointer bg-transparent ${
            pageTab === 'leaves'
              ? 'border-emerald-600 text-emerald-600 dark:text-emerald-400'
              : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
          }`}
        >
          <Palmtree size={13} />
          <span>Leaves & Time-Off</span>
        </button>

        <button
          type="button"
          onClick={() => setPageTab('resignations')}
          className={`flex items-center gap-1.5 pb-2 text-xs font-bold border-b-2 transition-colors cursor-pointer bg-transparent ${
            pageTab === 'resignations'
              ? 'border-purple-600 text-purple-600 dark:text-purple-400'
              : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
          }`}
        >
          <FileText size={13} />
          <span>Resignations & Offboarding</span>
          {pendingResignationsCount > 0 && (
            <span className="px-1.5 py-px rounded-full text-[10px] bg-amber-500 text-white font-bold">
              {pendingResignationsCount}
            </span>
          )}
        </button>
      </div>

      {pageTab === 'resignations' ? (
        <ResignationsListPanel />
      ) : (
        <>
          {/* Compact Leave Decision Notification Strip */}
          {myRecentDecisions.length > 0 && (
            <div className="flex flex-col gap-1.5">
              {myRecentDecisions.map(dec => (
                <div
                  key={dec._id}
                  className={`rounded-lg py-2 px-3 flex items-center justify-between flex-wrap gap-2 border text-xs ${
                    dec.status === 'approved'
                      ? 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/60 text-emerald-900 dark:text-emerald-200'
                      : 'bg-rose-50/70 dark:bg-rose-950/30 border-red-200 dark:border-red-800/60 text-red-900 dark:text-red-200'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0 flex-wrap">
                    {dec.status === 'approved' ? (
                      <CheckCircle2 size={14} className="text-emerald-600 shrink-0" />
                    ) : (
                      <AlertCircle size={14} className="text-red-600 shrink-0" />
                    )}
                    <span className="font-bold">
                      {dec.status === 'approved' ? 'Leave Approved:' : 'Leave Declined:'}
                    </span>
                    <span>
                      {dec.leaveType} ({dec.durationText}) • {dec.startDate} to {dec.endDate}
                    </span>
                    <span className="opacity-75">
                      ({dec.status === 'approved'
                        ? `by ${dec.approvedBy || dec.actionBy || 'Admin'}`
                        : `by ${dec.rejectedBy || dec.actionBy || 'Admin'}${dec.rejectionReason ? ` — "${dec.rejectionReason}"` : ''}`})
                    </span>
                  </div>
                  <button
                    onClick={() => acknowledgeLeave(dec._id)}
                    className={`text-white border-none py-1 px-2.5 rounded text-[11px] font-bold cursor-pointer ${
                      dec.status === 'approved' ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-red-600 hover:bg-red-700'
                    }`}
                  >
                    Dismiss
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Compact 1-Line Summary Strip (All KPIs + Balance + Status Filter) */}
          <div className="bg-white dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800 px-3.5 py-2 flex items-center justify-between flex-wrap gap-x-5 gap-y-1.5 text-xs">
            <div className="flex items-center gap-4 flex-wrap">
              <div className="flex items-center gap-1.5">
                <span className="text-slate-500 dark:text-slate-400">Taken:</span>
                <span className="font-bold text-slate-900 dark:text-slate-100">{totalDaysTaken}d</span>
              </div>
              <span className="text-slate-200 dark:text-slate-700">|</span>
              <div className="flex items-center gap-1.5">
                <span className="text-slate-500 dark:text-slate-400">On Leave Today:</span>
                <span className="font-bold text-sky-600 dark:text-sky-400">{employeesCurrentlyOnLeave.length}</span>
              </div>
              <span className="text-slate-200 dark:text-slate-700">|</span>
              <div className="flex items-center gap-1.5" title="Casual Leave • Sick Leave • Earned Leave">
                <span className="text-slate-500 dark:text-slate-400">Balance:</span>
                <span className="font-bold text-blue-600 dark:text-blue-400">{totalBalanceDays}d</span>
                <span className="text-[11px] text-slate-400">
                  (CL:{activeBalance.casual} SL:{activeBalance.sick} EL:{activeBalance.earned})
                </span>
              </div>
            </div>

            <div className="flex items-center gap-1.5 text-[11px]">
              {[
                { key: 'all', label: `All (${pendingLeaves.length + approvedLeaves.length + rejectedLeaves.length})`, activeClass: 'bg-slate-800 dark:bg-slate-100 text-white dark:text-slate-900' },
                { key: 'pending', label: `Pending (${pendingLeaves.length})`, activeClass: 'bg-amber-600 text-white' },
                { key: 'approved', label: `Approved (${approvedLeaves.length})`, activeClass: 'bg-emerald-600 text-white' },
                { key: 'rejected', label: `Rejected (${rejectedLeaves.length})`, activeClass: 'bg-red-600 text-white' }
              ].map(tab => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setFilterStatus(tab.key)}
                  className={`py-1 px-2 rounded-md font-semibold cursor-pointer transition-colors ${
                    filterStatus === tab.key
                      ? tab.activeClass
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {/* Slim On-Leave Today Strip */}
          {employeesCurrentlyOnLeave.length > 0 && (
            <div className="bg-sky-50/70 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800/60 rounded-lg py-1.5 px-3 flex items-center gap-2 text-xs text-sky-900 dark:text-sky-200 flex-wrap">
              <span className="font-bold shrink-0">🏖️ On Leave Today:</span>
              <span className="text-sky-700 dark:text-sky-300">
                {employeesCurrentlyOnLeave.map(l => `${l.employeeName} (${l.leaveType} till ${l.endDate})`).join(' • ')}
              </span>
            </div>
          )}

          {/* Compact Filter & Action Bar */}
          <div className="bg-white dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800 px-3 py-2 flex items-center justify-between flex-wrap gap-2.5">
            <div className="flex items-center gap-2.5 flex-wrap flex-1 min-w-0">
              <div className="flex items-center gap-1.5 text-xs text-slate-500">
                <span>Duration</span>
                <DateRangePicker />
              </div>

              <div className="relative w-full sm:w-[220px] flex items-center">
                <Search size={13} className="absolute left-2.5 text-slate-400 pointer-events-none" />
                <input
                  type="text"
                  className="w-full py-1 pl-7 pr-2.5 rounded-md border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-slate-100 bg-white dark:bg-slate-800 outline-none focus:border-emerald-500"
                  placeholder="Search employee, reason, type..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
              </div>

              <button
                onClick={() => setShowFilterDrawer(!showFilterDrawer)}
                className={`inline-flex items-center gap-1 py-1 px-2.5 rounded-md border text-xs font-semibold cursor-pointer transition-colors ${
                  showFilterDrawer
                    ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                    : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50'
                }`}
              >
                <Filter size={12} />
                <span>Filters</span>
              </button>
            </div>

            <div className="flex items-center gap-2">
              {canExport && (
                <button
                  onClick={handleExportCSV}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 text-xs font-semibold cursor-pointer hover:bg-slate-50"
                >
                  <Download size={13} />
                  <span>Export</span>
                </button>
              )}

              <div className="view-switch-group">
                <button
                  onClick={() => setViewMode('list')}
                  className={`view-switch-btn ${viewMode === 'list' ? 'active' : ''}`}
                  title="Table View"
                >
                  <List size={15} />
                </button>
                <button
                  onClick={() => setViewMode('calendar')}
                  className={`view-switch-btn ${viewMode === 'calendar' ? 'active' : ''}`}
                  title="Calendar Schedule"
                >
                  <CalendarIcon size={15} />
                </button>
                <button
                  onClick={() => setViewMode('card')}
                  className={`view-switch-btn ${viewMode === 'card' ? 'active' : ''}`}
                  title="Card Grid"
                >
                  <User size={15} />
                </button>
              </div>
            </div>
          </div>

      {/* Filter Drawer */}
      {showFilterDrawer && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 px-5 mb-5 flex gap-4 items-center flex-wrap shadow-sm">
          <div>
            <label className="text-xs font-semibold text-slate-500 dark:text-slate-400 block mb-1">
              Employee
            </label>
            <select
              value={filterEmployee}
              onChange={(e) => setFilterEmployee(e.target.value)}
              className="filter-select dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700"
            >
              <option value="all">All Employees</option>
              {getActiveEmployees(employees).map(emp => (
                <option key={emp._id} value={emp._id}>{emp.name}</option>
              ))}
            </select>
          </div>

          <div>
            <label className="text-xs font-semibold text-slate-500 dark:text-slate-400 block mb-1">
              Leave Type
            </label>
            <select
              value={filterType}
              onChange={(e) => setFilterType(e.target.value)}
              className="filter-select dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700"
            >
              <option value="all">All Types</option>
              <option value="Casual Leave">Casual Leave</option>
              <option value="Sick Leave">Sick Leave</option>
              <option value="Earned Leave">Earned Leave</option>
              <option value="Maternity/Paternity">Maternity/Paternity</option>
              <option value="Unpaid Leave">Unpaid Leave</option>
            </select>
          </div>

          <div>
            <label className="text-xs font-semibold text-slate-500 dark:text-slate-400 block mb-1">
              Status
            </label>
            <select
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value)}
              className="filter-select dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700"
            >
              <option value="all">All Status</option>
              <option value="approved">Approved</option>
              <option value="pending">Pending</option>
              <option value="rejected">Rejected</option>
            </select>
          </div>

          <button
            onClick={() => {
              setFilterEmployee('all');
              setFilterType('all');
              setFilterStatus('all');
              setSearchQuery('');
            }}
            className="btn btn-outline self-end h-9"
          >
            Reset Filters
          </button>
        </div>
      )}

      {/* Main Leave History Table (Matching Screenshot 1) */}
      {viewMode === 'list' && (
        <div className="table-card">
          <div className="table-responsive">
            <table className="crm-table">
              <thead>
                <tr>
                  <th className="w-10">
                    <input
                      type="checkbox"
                      checked={selectedRows.length === paginatedLeaves.length && paginatedLeaves.length > 0}
                      onChange={handleSelectAll}
                    />
                  </th>
                  <th>Employee</th>
                  <th>Leave Dates</th>
                  <th>Duration</th>
                  <th>Leave Status</th>
                  <th>Leave Type</th>
                  <th>Reviewer / Approver</th>
                  <th>Paid</th>
                  <th>Reason</th>
                  <th className="text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {paginatedLeaves.length > 0 ? (
                  paginatedLeaves.map((leave) => (
                    <tr
                      key={leave._id}
                      onClick={() => setSelectedLeave(leave)}
                      className="cursor-pointer hover:bg-slate-50 transition-colors"
                    >
                      <td onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          checked={selectedRows.includes(leave._id)}
                          onChange={() => handleSelectRow(leave._id)}
                        />
                      </td>

                      {/* Employee Cell */}
                      <td>
                        <div className="employee-cell">
                          <div className="employee-avatar">
                            {leave.employeeAvatar ? (
                              <img src={leave.employeeAvatar} alt={leave.employeeName} />
                            ) : (
                              leave.employeeName?.charAt(0) || 'E'
                            )}
                          </div>
                          <div className="employee-name-group">
                            <span className="employee-name">
                              {leave.employeeName}
                              {(leave.employeeName === currentUser?.name || leave.employeeId === currentUser?._id) && (
                                <span className="its-you-pill">It's You</span>
                              )}
                            </span>
                            <span className="employee-role">{leave.employeeRole}</span>
                          </div>
                        </div>
                      </td>

                      {/* Leave Dates */}
                      <td className="font-semibold text-slate-800">
                        {leave.startDate}
                        {leave.endDate !== leave.startDate && ` to ${leave.endDate}`}
                      </td>

                      {/* Duration */}
                      <td>
                        <span className="text-xs text-slate-600 bg-slate-100 py-[3px] px-2 rounded-md font-semibold">
                          {leave.durationText}
                        </span>
                      </td>

                      {/* Leave Status */}
                      <td>
                        <span className={`badge badge-${leave.status}`}>
                          {leave.status === 'approved' ? '✓ Approved' : (leave.status === 'rejected' ? '✕ Denied' : '⏳ Pending')}
                        </span>
                      </td>

                      {/* Leave Type */}
                      <td className="font-medium text-slate-700">
                        {leave.leaveType}
                      </td>

                      {/* Reviewer / Approver */}
                      <td
                        className="text-xs text-slate-600 dark:text-slate-300"
                        title={
                          leave.status === 'rejected' && leave.rejectionReason
                            ? `Denied by ${leave.rejectedBy || leave.actionBy || 'Admin'} — "${leave.rejectionReason}"`
                            : leave.actionDateFormatted
                            ? `${leave.actionDateFormatted}`
                            : undefined
                        }
                      >
                        {leave.status === 'approved' ? (
                          <span className="text-green-600 dark:text-green-400 font-medium">
                            ✓ {leave.approvedBy || leave.actionBy || 'Admin'}
                          </span>
                        ) : leave.status === 'rejected' ? (
                          <span className="text-red-600 dark:text-red-400 font-medium">
                            ✕ {leave.rejectedBy || leave.actionBy || 'Admin'}
                          </span>
                        ) : (
                          <span>{leave.appliedToName || 'HR Admin'}</span>
                        )}
                      </td>

                      {/* Paid */}
                      <td>
                        <span className={`font-semibold text-xs ${leave.isPaid ? 'text-green-600' : 'text-slate-500'}`}>
                          {leave.isPaid ? 'Yes' : 'No'}
                        </span>
                      </td>

                      {/* Reason */}
                      <td className="max-w-[200px] overflow-hidden text-ellipsis whitespace-nowrap text-slate-500 text-[12.5px]" title={leave.reason}>
                        {leave.reason || '—'}
                      </td>

                      {/* Actions */}
                      <td className="text-right" onClick={(e) => e.stopPropagation()}>
                        <div className="inline-flex items-center gap-1.5">
                          {(() => {
                            const isApplicant = isLeaveApplicant(leave, currentUser);
                            const canReview = canReviewLeave(leave, currentUser);
                            const canCancel = canCancelLeave(leave, currentUser);

                            const isPending = normStatus(leave.status) === 'pending';
                            if (isPending && canReview) {
                              return (
                                <div className="inline-flex gap-1">
                                  <button
                                    onClick={() => updateLeaveStatus(leave._id, 'approved')}
                                    className="inline-flex items-center gap-0.5 py-1 px-2 rounded-md bg-green-100 text-green-700 border border-green-200 text-[11.5px] font-bold cursor-pointer hover:bg-green-200 transition-colors"
                                    title="Accept / Approve Leave"
                                  >
                                    <Check size={13} /> Accept
                                  </button>
                                  <button
                                    onClick={() => setRejectingLeave(leave)}
                                    className="inline-flex items-center gap-0.5 py-1 px-2 rounded-md bg-red-100 text-red-600 border border-red-200 text-[11.5px] font-bold cursor-pointer hover:bg-red-200 transition-colors"
                                    title="Deny / Reject Leave"
                                  >
                                    <X size={13} /> Deny
                                  </button>
                                </div>
                              );
                            }

                            if (isPending && isApplicant) {
                              return (
                                <div className="inline-flex items-center gap-1.5">
                                  <span className="text-[11px] text-amber-600 bg-amber-100 border border-amber-200 py-0.5 px-[7px] rounded-[5px] font-bold">
                                    ⏳ Awaiting Review
                                  </span>
                                  <button
                                    onClick={() => setCancellingLeave(leave)}
                                    className="inline-flex items-center gap-0.5 py-[3px] px-[7px] rounded-[5px] bg-red-100 text-red-600 border border-red-200 text-[11px] font-bold cursor-pointer hover:bg-red-200 transition-colors"
                                    title="Cancel Leave Request"
                                  >
                                    <Trash2 size={12} /> Cancel
                                  </button>
                                </div>
                              );
                            }

                            if (leave.status === 'approved' && canCancel) {
                              return (
                                <button
                                  onClick={() => setCancellingLeave(leave)}
                                  className="inline-flex items-center gap-0.5 py-1 px-2 rounded-md bg-red-100 text-red-600 border border-red-200 text-[11px] font-bold cursor-pointer hover:bg-red-200 transition-colors"
                                  title="Cancel / Revoke Approved Leave"
                                >
                                  <XCircle size={12} /> Cancel Leave
                                </button>
                              );
                            }

                            return null;
                          })()}
                          <button
                            onClick={() => setSelectedLeave(leave)}
                            className="btn-icon-only w-7 h-7"
                            title="View Full Details"
                          >
                            <Eye size={14} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan="9">
                      <div className="table-empty-state">
                        <FileSpreadsheet className="table-empty-icon" />
                        <div className="font-semibold text-[15px] text-slate-800">
                          No leave applications found
                        </div>
                        <p className="text-[13px] text-slate-500 mt-1">
                          Click on "+ New Leave" button above to submit a leave request.
                        </p>
                      </div>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {/* Universal Pagination */}
          <Pagination
            currentPage={currentPage}
            totalPages={totalPages}
            pageSize={pageSize}
            totalEntries={totalEntries}
            onPageChange={setCurrentPage}
            onPageSizeChange={setPageSize}
          />
        </div>
      )}

      {/* Card Grid View */}
      {viewMode === 'card' && (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(320px,1fr))] gap-4 items-start mb-6">
          {filteredLeaves.map(leave => (
            <div
              key={leave._id}
              onClick={() => setSelectedLeave(leave)}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-[18px] shadow-sm cursor-pointer transition-all hover:shadow-md"
            >
              <div className="flex justify-between items-start mb-3">
                <div className="employee-cell">
                  <div className="employee-avatar">
                    {leave.employeeAvatar ? <img src={leave.employeeAvatar} alt={leave.employeeName} /> : leave.employeeName.charAt(0)}
                  </div>
                  <div className="employee-name-group">
                    <span className="employee-name">{leave.employeeName}</span>
                    <span className="employee-role">{leave.employeeRole}</span>
                  </div>
                </div>
                <span className={`badge badge-${leave.status}`}>{leave.status}</span>
              </div>

              <div className="text-[13px] text-slate-700 dark:text-slate-200 font-semibold mb-1.5">{leave.leaveType} ({leave.durationText})</div>
              <div className="text-[12.5px] text-slate-500 dark:text-slate-400 mb-2.5">📅 {leave.startDate} to {leave.endDate}</div>
              <p className="text-xs text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/80 p-2 px-2.5 rounded-md">"{leave.reason}"</p>

              {(() => {
                const isApplicant = isLeaveApplicant(leave, currentUser);
                const canReview = canReviewLeave(leave, currentUser);
                const canCancel = canCancelLeave(leave, currentUser);

                if (leave.status === 'pending' && canReview) {
                  return (
                    <div className="flex justify-end gap-2 mt-3" onClick={(e) => e.stopPropagation()}>
                      <button
                        onClick={() => setRejectingLeave(leave)}
                        className="btn btn-outline h-7 px-2.5 text-[11.5px] text-red-500 border-red-200 hover:bg-red-50"
                      >
                        Reject
                      </button>
                      <button
                        onClick={() => updateLeaveStatus(leave._id, 'approved')}
                        className="btn btn-primary h-7 px-3 text-[11.5px] bg-green-600 border-green-600 hover:bg-green-700"
                      >
                        Approve
                      </button>
                    </div>
                  );
                }

                if (leave.status === 'pending' && isApplicant) {
                  return (
                    <div className="flex justify-between items-center mt-3 border-t border-slate-100 pt-2" onClick={(e) => e.stopPropagation()}>
                      <span className="text-[11px] text-amber-600 font-bold">
                        ⏳ Pending Approval
                      </span>
                      <button
                        onClick={() => setCancellingLeave(leave)}
                        className="btn btn-outline h-[26px] px-2.5 text-[11px] text-red-600 border-red-300 bg-red-50 hover:bg-red-100"
                      >
                        Cancel Request
                      </button>
                    </div>
                  );
                }

                if (leave.status === 'approved') {
                  return (
                    <div className="flex items-center justify-between mt-3 border-t border-slate-100 pt-2" onClick={(e) => e.stopPropagation()}>
                      <div className="text-[11.5px] text-green-600 font-semibold">
                        ✓ Approved by {leave.approvedBy || leave.actionBy || 'Admin'}{leave.actionDateFormatted ? ` on ${leave.actionDateFormatted}` : ''}
                      </div>
                      {canCancel && (
                        <button
                          onClick={() => setCancellingLeave(leave)}
                          className="inline-flex items-center gap-0.5 py-[3px] px-2 rounded-[5px] bg-red-100 text-red-600 border border-red-200 text-[11px] font-bold cursor-pointer hover:bg-red-200 transition-colors"
                          title="Cancel this approved leave"
                        >
                          <XCircle size={12} /> Cancel
                        </button>
                      )}
                    </div>
                  );
                }

                if (leave.status === 'rejected') {
                  return (
                    <div className="mt-3 border-t border-slate-100 pt-2 text-[11.5px] text-red-600">
                      <div className="font-semibold">✕ Denied by {leave.rejectedBy || leave.actionBy || 'Admin'}{leave.actionDateFormatted ? ` on ${leave.actionDateFormatted}` : ''}</div>
                      {leave.rejectionReason && <div className="text-red-800 italic mt-0.5 text-[11px]">"{leave.rejectionReason}"</div>}
                    </div>
                  );
                }

                return null;
              })()}
            </div>
          ))}
        </div>
      )}

      {/* Calendar Schedule View */}
      {viewMode === 'calendar' && (
        <div className="table-card p-4 sm:p-6">
          <h3 className="text-base font-bold mb-4">{currentMonthCalendar.monthTitle} Leaves Calendar</h3>
          <div className="overflow-x-auto -mx-2 sm:mx-0 px-2 sm:px-0 pb-2">
            <div className="min-w-[650px] md:min-w-0">
              <div className="grid grid-cols-7 gap-2">
                {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(day => (
                  <div key={day} className="text-center font-semibold text-slate-500 text-xs pb-2">{day}</div>
                ))}
                {currentMonthCalendar.days.map(({ dayNum, dayStr }) => {
                  const dayLeaves = leaves.filter(l => l.startDate <= dayStr && l.endDate >= dayStr);
                  return (
                    <div
                      key={dayNum}
                      className={`min-h-[80px] border border-slate-100 dark:border-slate-800 rounded-lg p-1.5 ${dayLeaves.length > 0 ? 'bg-blue-50 dark:bg-blue-950/40' : 'bg-white dark:bg-slate-900'}`}
                    >
                      <div className="text-[11px] font-bold text-slate-500">{dayNum}</div>
                      {dayLeaves.map(dl => (
                        <div
                          key={dl._id}
                          onClick={() => setSelectedLeave(dl)}
                          className={`text-[10.5px] font-semibold py-0.5 px-1 rounded mt-1 cursor-pointer whitespace-nowrap overflow-hidden text-ellipsis ${dl.status === 'approved' ? 'text-sky-700 dark:text-sky-300 bg-sky-100 dark:bg-sky-950/60' : 'text-amber-800 dark:text-amber-300 bg-amber-100 dark:bg-amber-950/60'}`}
                          title={`${dl.employeeName} - ${dl.leaveType} (${dl.status})`}
                        >
                          {dl.employeeName} ({dl.leaveType})
                        </div>
                      ))}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}
      </>
      )}

      {/* Modals */}
      <NewLeaveModal
        isOpen={isNewLeaveOpen}
        onClose={() => setIsNewLeaveOpen(false)}
      />

      <LeaveDetailModal
        leave={selectedLeave}
        isOpen={!!selectedLeave}
        onClose={() => setSelectedLeave(null)}
      />

      <RejectLeaveModal
        isOpen={!!rejectingLeave}
        leave={rejectingLeave}
        onClose={() => setRejectingLeave(null)}
        onConfirm={(reason) => {
          if (rejectingLeave?._id) {
            updateLeaveStatus(rejectingLeave._id, 'rejected', reason);
          }
        }}
      />

      <CancelLeaveModal
        isOpen={!!cancellingLeave}
        leave={cancellingLeave}
        isApplicant={(cancellingLeave?.employeeId && currentUser?._id && cancellingLeave.employeeId === currentUser._id) ||
          (cancellingLeave?.employeeName && currentUser?.name && cancellingLeave.employeeName.trim().toLowerCase() === currentUser.name.trim().toLowerCase())}
        onClose={() => setCancellingLeave(null)}
        onConfirm={async (reason) => {
          if (cancellingLeave?._id) {
            await updateLeaveStatus(cancellingLeave._id, 'cancelled', reason);
          }
        }}
      />
    </div>
  );
};
