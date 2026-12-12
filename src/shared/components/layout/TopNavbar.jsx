import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  Search,
  Bell,
  Power,
  ChevronDown,
  Play,
  Pause,
  Square,
  Calendar,
  Clock,
  User,
  Edit3,
  Coffee,
  X,
  ListTodo,
  FolderGit2,
  Users2,
  Ticket,
  Palmtree,
  CheckCircle2,
  AlertCircle,
  UserCheck,
  Key,
  Sun,
  Moon,
  MessageSquare,
  LayoutDashboard,
  FileText,
  Menu
} from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useTimer } from '../../context/TimerContext';
import { useHR } from '../../../modules/hr/context/HRContext';
import { useCRM } from '../../context/CRMContext';
import { useWork } from '../../../modules/work/context/WorkContext';
import { useToast } from '../../context/ToastContext';
import { useAuth } from '../../context/AuthContext';
import { getWorkerTaskTimer, getWorkerDailySessionSeconds, isTaskRunningForUser, getLocalDateString, getLiveNetShiftSeconds } from '../../utils/timerUtils';
import { getActiveEmployees } from '../../utils/permissionUtils';

// Modals
import { EditProfileModal } from '../modals/EditProfileModal';
import { BreakModal } from '../modals/BreakModal';
import { AddTaskModal } from '../../../modules/work/components/tasks/AddTaskModal';
import { AddProjectModal } from '../../../modules/work/components/projects/AddProjectModal';
import { RaiseTicketModal } from '../modals/RaiseTicketModal';
import { NewLeaveModal } from '../../../modules/hr/components/leaves/NewLeaveModal';
import { AddLeadModal } from '../../../modules/crm/components/leads/AddLeadModal';
import { SubmitResignationModal } from '../../../modules/hr/components/resignations/SubmitResignationModal';
import { ChangePasswordModal } from '../modals/ChangePasswordModal';
import { LogoutConfirmModal } from '../modals/LogoutConfirmModal';
import { DashboardOverviewModal } from '../modals/DashboardOverviewModal';

export const TopNavbar = ({ onToggleMobileMenu = () => { } }) => {
  const location = useLocation();
  const navigate = useNavigate();
  const { addToast } = useToast();
  const [isChangePassOpen, setIsChangePassOpen] = useState(false);
  const [isLogoutModalOpen, setIsLogoutModalOpen] = useState(false);

  const {
    timeString,
    workSeconds,
    isRunning,
    isClockedIn,
    hadClockedOutToday,
    isOnBreak,
    breakType,
    currentBreakTimeString,
    togglePauseResume,
    handleClockIn,
    handleClockOut
  } = useTimer();

  const { currentUser: authUser, logout: authLogout } = useAuth();
  const { currentUser: hrUser, leaves, employees, resignations, updateEmployee } = useHR();
  const currentUser = authUser || hrUser;

  const currentSystemRole = (currentUser?.isAdmin || currentUser?.systemRole === 'admin' || currentUser?.role?.toLowerCase().includes('admin'))
    ? 'admin'
    : (currentUser?.systemRole === 'hr' || currentUser?.role?.toLowerCase().includes('hr') ? 'hr' : 'employee');

  const { darkMode, toggleDarkMode, tickets, computedBirthdays, computedAnniversaries, totalUnreadMessagesCount = 0 } = useCRM();
  const theme = darkMode ? 'dark' : 'light';
  const { tasks, projects, activeRunningTask, formatSeconds } = useWork();

  // Authoritative SSOT active running task strictly from WorkContext
  const effectiveRunningTask = useMemo(() => {
    if (!currentUser || !isClockedIn || isOnBreak) return null;
    if (activeRunningTask && activeRunningTask.status !== 'completed' && !activeRunningTask.completedAt && isTaskRunningForUser(activeRunningTask, currentUser)) {
      return activeRunningTask;
    }
    return null;
  }, [activeRunningTask, currentUser, isClockedIn, isOnBreak]);

  // Active Task Live Ticker strictly scoped to running task
  const [taskTick, setTaskTick] = useState(0);
  const isEffectiveTaskRunning = Boolean(
    effectiveRunningTask && (isTaskRunningForUser(effectiveRunningTask, currentUser) || effectiveRunningTask.timerRunning)
  );
  useEffect(() => {
    if (!isEffectiveTaskRunning || !isClockedIn || isOnBreak) return;
    const interval = setInterval(() => setTaskTick(t => t + 1), 1000);
    return () => clearInterval(interval);
  }, [isEffectiveTaskRunning, effectiveRunningTask?._id, isClockedIn, isOnBreak]);

  const { liveTaskSecs, lifetimeTaskSecs } = useMemo(() => {
    if (!effectiveRunningTask) return { liveTaskSecs: 0, lifetimeTaskSecs: 0 };
    const isMulti = (Array.isArray(effectiveRunningTask.assignedToIds) && effectiveRunningTask.assignedToIds.length > 1) ||
      (Array.isArray(effectiveRunningTask.assignees) && effectiveRunningTask.assignees.length > 1) ||
      (Array.isArray(effectiveRunningTask.assignedMembers) && effectiveRunningTask.assignedMembers.length > 1);
    const workerTimer = currentUser ? getWorkerTaskTimer(effectiveRunningTask, currentUser) : null;
    const startedAt = Number(workerTimer?.startedAt || effectiveRunningTask.startedAt || 0);
    const todayMidnightMs = new Date(new Date().setHours(0, 0, 0, 0)).getTime();
    const isLive = Boolean(isEffectiveTaskRunning && isClockedIn && !isOnBreak && startedAt >= todayMidnightMs && startedAt <= Date.now());
    const elapsed = isLive ? Math.max(0, Math.floor((Date.now() - startedAt) / 1000)) : 0;

    const todayStr = getLocalDateString();
    const baseToday = isMulti && currentUser
      ? getWorkerDailySessionSeconds(effectiveRunningTask, currentUser, todayStr)
      : Number(effectiveRunningTask.accumulatedTodaySeconds ?? effectiveRunningTask.todayWorkSeconds ?? 0);
    const rawTodaySecs = baseToday + elapsed;
    const netShiftSecs = currentUser ? getLiveNetShiftSeconds(currentUser) : 0;
    const todaySecs = netShiftSecs > 0 ? Math.min(rawTodaySecs, netShiftSecs) : rawTodaySecs;
    const cappedElapsed = Math.max(0, todaySecs - baseToday);

    const baseLifetime = isMulti && workerTimer
      ? Math.max(Number(workerTimer.accumulatedSeconds || 0), baseToday)
      : Number(effectiveRunningTask.accumulatedSeconds ?? effectiveRunningTask.timerSeconds ?? todaySecs);
    const lifetimeSecs = baseLifetime + cappedElapsed;

    return {
      liveTaskSecs: todaySecs,
      lifetimeTaskSecs: Math.max(lifetimeSecs, todaySecs)
    };
  }, [effectiveRunningTask, isEffectiveTaskRunning, currentUser, isClockedIn, isOnBreak, taskTick]);

  // Dropdown States
  const [showNotifications, setShowNotifications] = useState(false);
  const [showProfileMenu, setShowProfileMenu] = useState(false);
  const [showSearchModal, setShowSearchModal] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  // Modals
  const [isEditProfileOpen, setIsEditProfileOpen] = useState(false);
  const [isBreakModalOpen, setIsBreakModalOpen] = useState(false);
  const [isAddTaskOpen, setIsAddTaskOpen] = useState(false);
  const [isAddProjectOpen, setIsAddProjectOpen] = useState(false);
  const [isRaiseTicketOpen, setIsRaiseTicketOpen] = useState(false);
  const [isApplyLeaveOpen, setIsApplyLeaveOpen] = useState(false);
  const [isAddLeadOpen, setIsAddLeadOpen] = useState(false);
  const [isOverviewOpen, setIsOverviewOpen] = useState(false);
  const [isResignationOpen, setIsResignationOpen] = useState(false);

  const notifRef = useRef(null);
  const profileRef = useRef(null);

  // Close dropdowns on outside click or tap
  useEffect(() => {
    const handleClickOutside = (e) => {
      if (notifRef.current && !notifRef.current.contains(e.target)) {
        setShowNotifications(false);
      }
      if (profileRef.current && !profileRef.current.contains(e.target)) {
        setShowProfileMenu(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('touchstart', handleClickOutside);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('touchstart', handleClickOutside);
    };
  }, []);

  // Keyboard shortcut Ctrl+K to open search
  useEffect(() => {
    const handleKeyDown = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setShowSearchModal(true);
      }
      if (e.key === 'Escape') {
        setShowSearchModal(false);
        setShowNotifications(false);
        setShowProfileMenu(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // Compute Page Title & Breadcrumb matching screenshots
  const getBreadcrumbInfo = (pathname) => {
    if (pathname.startsWith('/leaves')) return { title: 'Leaves', breadcrumb: 'Home • Leaves' };
    if (pathname.startsWith('/attendance')) return { title: 'Attendance', breadcrumb: 'Home • Attendance' };
    if (pathname.startsWith('/holiday')) return { title: 'Holidays', breadcrumb: 'Home • Holidays' };
    if (pathname.startsWith('/appreciation')) return { title: 'Appreciation', breadcrumb: 'Home • Appreciation' };
    if (pathname.startsWith('/documents')) return { title: 'Documents', breadcrumb: 'Home • Documents' };
    if (pathname.startsWith('/projects')) return { title: 'Projects', breadcrumb: 'Home • Projects' };
    if (pathname.startsWith('/tasks')) return { title: 'Tasks', breadcrumb: 'Home • Tasks' };
    if (pathname.startsWith('/timesheet')) return { title: 'Timesheet', breadcrumb: 'Home • Timesheet' };
    if (pathname.startsWith('/expenses') || pathname.startsWith('/finance')) return { title: 'Expenses', breadcrumb: 'Home • Expenses' };
    if (pathname.startsWith('/payroll')) return { title: 'Salary & Payslips', breadcrumb: 'Home • Salary & Payslips' };
    if (pathname.startsWith('/leads') || pathname.startsWith('/lead-contact')) return { title: 'Lead Contacts', breadcrumb: 'Home • Lead Contacts' };
    if (pathname.startsWith('/tickets')) return { title: 'Tickets', breadcrumb: 'Home • Tickets' };
    if (pathname.startsWith('/events')) return { title: 'Events', breadcrumb: 'Home • Events' };
    if (pathname.startsWith('/messages')) return { title: 'Messages', breadcrumb: 'Home • Messages' };
    if (pathname.startsWith('/notice-board')) return { title: 'Notice Board', breadcrumb: 'Home • Notice Board' };
    if (pathname.startsWith('/settings')) return { title: 'Settings', breadcrumb: 'Home • Settings' };
    if (pathname.startsWith('/employees')) return { title: 'Employees', breadcrumb: 'Home • Employees' };
    return { title: 'Dashboard', breadcrumb: 'Home • Dashboard' };
  };

  const { title: pageTitle, breadcrumb: pageBreadcrumb } = getBreadcrumbInfo(location.pathname);

  // Notifications calculation
  const myPendingTasks = (tasks || []).filter(t => (t?.assignedToId === currentUser?._id || t?.assignedToName === currentUser?.name) && t?.status !== 'completed');
  const openTicketsList = (tickets || []).filter(t => t?.status === 'open' || t?.status === 'pending');
  const todayBirthdaysList = (computedBirthdays || []).filter(b => b?.diffDays === 0 || b?.isToday);
  const upcomingBirthdaysList = (computedBirthdays || []).filter(b => b?.isUpcoming30Days && !b?.isToday);
  const todayAnnivList = (computedAnniversaries || []).filter(a => a?.diffDays === 0 || a?.isToday);
  const upcomingAnnivList = (computedAnniversaries || []).filter(a => a?.isUpcoming30Days && !a?.isToday);
  const canSeeResignationAlerts = Boolean(
    currentSystemRole === 'admin' || currentSystemRole === 'hr' || currentUser?.permissions?.reviewResignations || currentUser?.permissions?.manageEmployees
  );
  const pendingResignationsList = canSeeResignationAlerts
    ? (resignations || []).filter(r => r?.status === 'pending')
    : [];
  const pendingKycList = (currentSystemRole === 'admin' || currentSystemRole === 'hr')
    ? (employees || []).filter(e => ['pending_review', 'pending_approval', 'pending_documents'].includes(e?.onboardingStatus))
    : [];

  const myResignation = useMemo(() => {
    const myId = String(currentUser?._id || currentUser?.id || '');
    const myCode = String(currentUser?.employeeCode || '').trim().toUpperCase();
    return (resignations || []).find(r => {
      if (!r) return false;
      const rId = String(r.employeeId || '');
      const rCode = String(r.employeeCode || '').trim().toUpperCase();
      return (myId && rId === myId) || (myCode && rCode === myCode);
    });
  }, [resignations, currentUser]);
  const hasMyResignationAlert = Boolean(myResignation && (myResignation.status === 'approved' || myResignation.status === 'rejected'));

  const totalNotifications = pendingKycList.length + pendingResignationsList.length + (hasMyResignationAlert ? 1 : 0) + myPendingTasks.length + openTicketsList.length + todayBirthdaysList.length + upcomingBirthdaysList.length + todayAnnivList.length + upcomingAnnivList.length;


  // Search Results
  const filteredTasks = (tasks || []).filter(t => (t.title || '').toLowerCase().includes(searchQuery.toLowerCase())).slice(0, 3);
  const filteredProjects = (projects || []).filter(p => (p.name || '').toLowerCase().includes(searchQuery.toLowerCase())).slice(0, 3);
  const filteredEmployees = getActiveEmployees(employees).filter(e => (e.name || '').toLowerCase().includes(searchQuery.toLowerCase())).slice(0, 3);

  const [workingMode, setWorkingMode] = useState(() => {
    return currentUser?.workMode || currentUser?.workingMode || localStorage.getItem('ems_working_mode') || 'Office';
  });

  useEffect(() => {
    const handleModeUpdate = (e) => {
      const mode = e.detail?.mode || localStorage.getItem('ems_working_mode') || 'Office';
      setWorkingMode(mode);
    };
    window.addEventListener('ems_working_mode_changed', handleModeUpdate);
    window.addEventListener('hrms_storage_change', handleModeUpdate);
    return () => {
      window.removeEventListener('ems_working_mode_changed', handleModeUpdate);
      window.removeEventListener('hrms_storage_change', handleModeUpdate);
    };
  }, []);

  const handleWorkingModeChange = (newMode) => {
    setWorkingMode(newMode);
    localStorage.setItem('ems_working_mode', newMode);
    try {
      const authSession = JSON.parse(localStorage.getItem('ems_auth_session') || '{}');
      if (authSession) {
        localStorage.setItem('ems_auth_session', JSON.stringify({ ...authSession, workingMode: newMode, workMode: newMode }));
      }
    } catch { }
    if (currentUser?._id && updateEmployee) {
      updateEmployee(currentUser._id, { ...currentUser, workingMode: newMode, workMode: newMode });
    }
    window.dispatchEvent(new CustomEvent('ems_working_mode_changed', { detail: { mode: newMode } }));
    window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: 'ems_working_mode' } }));
    addToast(`Working mode set to: ${newMode}`, 'success');
  };

  const handleLogout = () => {
    setIsLogoutModalOpen(true);
  };

  const handleConfirmLogout = () => {
    setIsLogoutModalOpen(false);
    authLogout();
    addToast('Logged out successfully', 'info');
    navigate('/login');
  };

  return (
    <header className="top-navbar-container h-16 min-h-16 max-h-16 shrink-0 box-border bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between px-3 sm:px-6 sticky top-0 z-[90] shadow-xs dark:shadow-md transition-colors duration-200">
      {/* ── LEFT: Hamburger Menu (Mobile/Tablet) + Clean Page Title ── */}
      <div className="flex items-center gap-1 sm:gap-2 shrink-0 min-w-0">
        <button
          onClick={onToggleMobileMenu}
          className="lg:hidden p-1.5 -ml-1 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer border-none bg-transparent"
          title="Open Menu"
        >
          <Menu size={20} />
        </button>
        <h1 className="text-sm sm:text-base font-bold text-slate-800 dark:text-slate-100 m-0 leading-none tracking-tight transition-colors duration-200 truncate max-w-[100px] xs:max-w-[140px] sm:max-w-[220px] md:max-w-none">
          {pageTitle}
        </h1>
      </div>

      {/* ── RIGHT: Authentic Novainfinity Header Controls ── */}
      <div className="flex items-center gap-1 sm:gap-2 shrink-0">

        {/* ── Active Task Timer Pill (Visible on sm+ screens when task is running) ── */}
        {effectiveRunningTask && (
          <div
            onClick={() => navigate('/tasks')}
            className="hidden sm:flex items-center gap-1.5 sm:gap-2 bg-blue-50/90 dark:bg-blue-950/70 border border-blue-200 dark:border-blue-800 rounded-lg py-1 px-2 sm:px-2.5 h-[34px] cursor-pointer hover:bg-blue-100/80 dark:hover:bg-blue-900/60 transition-all select-none"
            title={`Active Task: ${effectiveRunningTask.title || effectiveRunningTask.taskCode} (Today: ${formatSeconds ? formatSeconds(liveTaskSecs) : '00:00:00'}${lifetimeTaskSecs > liveTaskSecs ? ` | Lifetime: ${formatSeconds ? formatSeconds(lifetimeTaskSecs) : '00:00:00'}` : ''} - Click to open Tasks)`}
          >
            <ListTodo size={14} className="text-blue-600 dark:text-blue-400 animate-pulse" />
            <span className="text-[11px] font-bold text-blue-700 dark:text-blue-300">
              Task: {effectiveRunningTask.taskCode || 'Active'}
            </span>
            <span className="font-mono text-[12.5px] font-extrabold text-blue-950 dark:text-blue-100 tracking-wide">
              {formatSeconds ? formatSeconds(liveTaskSecs) : '00:00:00'}
            </span>
            <span className="w-1.5 h-1.5 rounded-full bg-blue-500 animate-ping" />
          </div>
        )}

        {/* ── Working Shift Timer Widget (Visible on md+ screens) ── */}
        <div className="hidden md:flex items-center gap-1.5 sm:gap-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg py-1 px-2 sm:px-2.5 h-[34px] transition-colors duration-200">
          <Clock size={13} className="text-slate-400 dark:text-slate-500" />
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            {isOnBreak ? 'Break:' : 'Shift:'}
          </span>
          <span className="font-mono text-[13.5px] font-bold text-slate-800 dark:text-slate-100 tracking-wide transition-colors duration-200">
            {isOnBreak
              ? (currentBreakTimeString || '00:00:00')
              : ((!isClockedIn && !hadClockedOutToday) ? '00:00:00' : (timeString || '00:00:00'))}
          </span>

          <span
            className={`w-2 h-2 rounded-full ${isRunning ? 'bg-emerald-500 shadow-[0_0_6px_#10b981]' : isOnBreak ? 'bg-amber-500 shadow-[0_0_6px_#f59e0b]' : 'bg-slate-400'
              }`}
            title={isRunning ? 'Shift Active' : isOnBreak ? `On Break (${breakType || 'Break'})` : hadClockedOutToday ? 'Shift Ended' : 'Not Clocked In'}
          />

          {/* Pause / Resume Shift Button */}
          <button
            onClick={() => {
              if (!isClockedIn || hadClockedOutToday) return;
              if (isOnBreak) {
                resumeFromBreak();
              } else {
                setIsBreakModalOpen(true);
              }
            }}
            disabled={!isClockedIn || hadClockedOutToday}
            className={`w-[18px] h-[18px] rounded-full border-none text-white flex items-center justify-center p-0 transition-opacity ${(!isClockedIn || hadClockedOutToday) ? 'opacity-30 cursor-not-allowed bg-slate-400' : (isOnBreak ? 'cursor-pointer bg-emerald-500 hover:bg-emerald-600' : 'cursor-pointer bg-amber-500 hover:bg-amber-600')}`}
            title={(!isClockedIn || hadClockedOutToday) ? 'Clock in first to run shift timer' : (isOnBreak ? 'Resume Shift (End Break)' : 'Take Shift Break (Tea / Lunch)')}
          >
            {isOnBreak ? <Play size={9} fill="#fff" /> : <Pause size={9} fill="#fff" />}
          </button>

          {/* Stop / Clock-out Button */}
          <button
            onClick={handleClockOut}
            disabled={!isClockedIn || hadClockedOutToday}
            className={`w-[18px] h-[18px] rounded-full border-none text-white flex items-center justify-center p-0 transition-opacity ${(!isClockedIn || hadClockedOutToday) ? 'opacity-30 cursor-not-allowed bg-slate-400' : 'cursor-pointer bg-red-500 hover:bg-red-600'}`}
            title={(!isClockedIn || hadClockedOutToday) ? 'Already clocked out' : 'Stop Shift / Clock Out'}
          >
            <Square size={8} fill="#fff" />
          </button>
        </div>


        {/* ── 🔍 Quick Search Icon ── */}
        <button
          onClick={() => setShowSearchModal(true)}
          className="hidden lg:flex w-8 h-8 rounded-md border-none bg-transparent items-center justify-center cursor-pointer transition-colors relative hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500"
          title="Quick Search (Ctrl+K)"
        >
          <Search size={18} />
        </button>

        {/* ── 📅 Calendar / Events Icon ── */}
        <button
          onClick={() => navigate('/events')}
          className="hidden lg:flex w-8 h-8 rounded-md border-none bg-transparent items-center justify-center cursor-pointer transition-colors relative hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500"
          title="Events & Calendar"
        >
          <Calendar size={18} />
        </button>

        {/* ── 📊 Workspace Quick Overview HUD ── */}
        <button
          onClick={() => setIsOverviewOpen(true)}
          className="hidden lg:flex w-8 h-8 rounded-md border-none bg-transparent items-center justify-center cursor-pointer transition-colors relative hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500"
          title="Quick Overview & Module Switcher"
        >
          <LayoutDashboard size={18} />
        </button>

        {/* ── 💬 Team Chat / Messages Quick Launch Icon with Badge ── */}
        <button
          onClick={() => navigate('/messages')}
          className={`w-8 h-8 rounded-md border-none flex items-center justify-center cursor-pointer transition-colors relative ${location.pathname === '/messages'
            ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-sky-400'
            : 'bg-transparent text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          title="Team Chat & Messages"
        >
          <MessageSquare size={18} />
          {totalUnreadMessagesCount > 0 && (
            <span className="absolute -top-1 -right-1 bg-rose-600 text-white text-[10px] font-extrabold rounded-full min-w-4 h-4 flex items-center justify-center px-1 border-2 border-white dark:border-slate-900 animate-pulse shadow-xs">
              {totalUnreadMessagesCount > 99 ? '99+' : totalUnreadMessagesCount}
            </span>
          )}
        </button>

        {/* ── 🔔 Notification Bell Icon with Badge ── */}
        <div className="relative" ref={notifRef}>
          <button
            onClick={() => {
              setShowNotifications(!showNotifications);
              setShowProfileMenu(false);
            }}
            className={`w-8 h-8 rounded-md border-none flex items-center justify-center cursor-pointer transition-colors relative ${showNotifications ? 'bg-blue-50 text-blue-600' : 'bg-transparent text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800'}`}
            title="Notifications"
          >
            <Bell size={18} />
            {totalNotifications > 0 && (
              <span className="absolute -top-0.5 -right-0.5 bg-blue-600 text-white text-[10px] font-bold rounded-full min-w-4 h-4 flex items-center justify-center px-1 border-2 border-white">
                {totalNotifications}
              </span>
            )}
          </button>

          {/* Notifications Dropdown (Fully responsive on mobile & desktop) */}
          {showNotifications && (
            <>
              {/* Mobile backdrop for 1-tap dismiss */}
              <div
                className="fixed inset-0 z-[299] sm:hidden bg-slate-900/30 backdrop-blur-[2px]"
                onClick={() => setShowNotifications(false)}
              />
              <div className="fixed sm:absolute top-16 sm:top-[42px] left-2 right-2 sm:left-auto sm:right-0 w-auto sm:w-80 max-w-[calc(100vw-1rem)] sm:max-w-none bg-white dark:bg-slate-900 rounded-xl shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden z-[300] animate-fade-in">
                <div className="py-2.5 sm:py-3 px-3.5 sm:px-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between bg-slate-50 dark:bg-slate-800/80">
                  <div className="flex items-center gap-1.5">
                    <Bell size={14} className="text-blue-600 dark:text-blue-400" />
                    <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
                      Notifications
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-[10.5px] font-semibold text-slate-500 dark:text-slate-400 bg-slate-200/60 dark:bg-slate-700/60 px-1.5 py-0.5 rounded">
                      {totalNotifications} New
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setShowNotifications(false);
                      }}
                      className="sm:hidden p-1 -mr-1 rounded-md text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 border-none bg-transparent cursor-pointer flex items-center justify-center"
                      title="Close Notifications"
                    >
                      <X size={15} />
                    </button>
                  </div>
                </div>

                <div className="max-h-[65vh] sm:max-h-[300px] overflow-y-auto p-1.5 divide-y divide-slate-100 dark:divide-slate-800">
                  {pendingKycList.length > 0 && (
                    <div className="p-2">
                      <div className="text-[11px] font-bold text-indigo-600 dark:text-indigo-400 mb-1">
                        📄 PENDING KYC VERIFICATION ({pendingKycList.length})
                      </div>
                      {pendingKycList.slice(0, 3).map(emp => (
                        <div
                          key={emp._id || emp.employeeCode}
                          onClick={() => { setShowNotifications(false); navigate('/documentation'); }}
                          className="p-1.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors truncate"
                          title={`Review KYC for ${emp.name}`}
                        >
                          🪪 {emp.name} ({emp.employeeCode || 'New'}) — Verify Docs
                        </div>
                      ))}
                    </div>
                  )}

                  {myPendingTasks.length > 0 && (
                    <div className="p-2">
                      <div className="text-[11px] font-bold text-sky-500 mb-1">
                        ASSIGNED TASKS ({myPendingTasks.length})
                      </div>
                      {myPendingTasks.slice(0, 3).map(task => (
                        <div
                          key={task._id}
                          onClick={() => { setShowNotifications(false); navigate('/tasks'); }}
                          className="p-1.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors truncate"
                          title={task.title}
                        >
                          📌 {task.title}
                        </div>
                      ))}
                    </div>
                  )}

                  {todayBirthdaysList.length > 0 && (
                    <div className="p-2">
                      <div className="text-[11px] font-bold text-pink-500 mb-1">
                        🎂 TODAY'S BIRTHDAYS
                      </div>
                      {todayBirthdaysList.map(b => (
                        <div key={b.name} className="text-xs text-slate-700 dark:text-slate-300 p-1 truncate">
                          🎉 Wish {b.name} a Happy Birthday!
                        </div>
                      ))}
                    </div>
                  )}

                  {upcomingBirthdaysList.length > 0 && (
                    <div className="p-2">
                      <div className="text-[11px] font-bold text-orange-500 mb-1">
                        🎂 UPCOMING BIRTHDAYS (30-DAY ADVANCE)
                      </div>
                      {upcomingBirthdaysList.slice(0, 3).map(b => (
                        <div key={b.name} className="text-xs text-slate-700 dark:text-slate-300 p-1 flex items-center justify-between gap-1">
                          <span className="truncate">🎂 {b.name}</span>
                          <span className="text-[10px] text-orange-500 font-semibold shrink-0">📅 {b.birthdayDate} (⏳ {b.diffDays}d)</span>
                        </div>
                      ))}
                    </div>
                  )}

                  {todayAnnivList.length > 0 && (
                    <div className="p-2">
                      <div className="text-[11px] font-bold text-purple-400 mb-1">
                        🌟 TODAY'S WORK ANNIVERSARIES
                      </div>
                      {todayAnnivList.map(a => (
                        <div key={a._id || a.name} className="text-xs text-slate-700 dark:text-slate-300 p-1 flex items-center justify-between gap-1">
                          <span className="truncate">🌟 {a.name} ({a.serviceYearsText})</span>
                          <span className="text-[10px] text-purple-400 font-bold shrink-0">🎉 TODAY!</span>
                        </div>
                      ))}
                    </div>
                  )}

                  {upcomingAnnivList.length > 0 && (
                    <div className="p-2">
                      <div className="text-[11px] font-bold text-purple-400 mb-1">
                        🌟 UPCOMING ANNIVERSARIES (30-DAY ADVANCE)
                      </div>
                      {upcomingAnnivList.slice(0, 3).map(a => (
                        <div key={a._id || a.name} className="text-xs text-slate-700 dark:text-slate-300 p-1 flex items-center justify-between gap-1">
                          <span className="truncate">🌟 {a.name} ({a.serviceYearsText})</span>
                          <span className="text-[10px] text-purple-400 font-semibold shrink-0">📅 {a.anniversaryDate || a.annivFormattedDate} (⏳ {a.diffDays}d)</span>
                        </div>
                      ))}
                    </div>
                  )}

                  {pendingResignationsList.length > 0 && (
                    <div className="p-2 border-b border-slate-100 dark:border-slate-800">
                      <div className="text-[11px] font-bold text-purple-600 dark:text-purple-400 mb-1">
                        RESIGNATION REQUESTS ({pendingResignationsList.length})
                      </div>
                      {pendingResignationsList.slice(0, 3).map(r => (
                        <div
                          key={r._id || r.id}
                          onClick={() => { setShowNotifications(false); navigate('/leaves?tab=resignations'); }}
                          className="p-1.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors truncate"
                          title={`${r.employeeName} - ${r.reason}`}
                        >
                          📋 {r.employeeName} ({r.employeeCode || 'EMP'}) • LWD: {r.proposedLastWorkingDay || '—'}
                        </div>
                      ))}
                    </div>
                  )}

                  {myResignation && (myResignation.status === 'approved' || myResignation.status === 'rejected') && (
                    <div className="p-2 border-b border-slate-100 dark:border-slate-800">
                      <div className={`text-[11px] font-bold mb-1 ${myResignation.status === 'approved' ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                        {myResignation.status === 'approved' ? 'RESIGNATION APPROVED' : 'RESIGNATION STATUS UPDATE'}
                      </div>
                      <div
                        onClick={() => { setShowNotifications(false); setIsResignationOpen(true); }}
                        className="p-1.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                      >
                        {myResignation.status === 'approved'
                          ? `🎉 Your resignation is approved. LWD: ${myResignation.approvedLastWorkingDay || myResignation.proposedLastWorkingDay}`
                          : `Resignation request ${myResignation.status}. Click to view details.`}
                      </div>
                    </div>
                  )}

                  {openTicketsList.length > 0 && (
                    <div className="p-2">
                      <div className="text-[11px] font-bold text-amber-600 mb-1">
                        OPEN TICKETS ({openTicketsList.length})
                      </div>
                      {openTicketsList.slice(0, 3).map(t => (
                        <div
                          key={t._id}
                          onClick={() => { setShowNotifications(false); navigate('/tickets'); }}
                          className="p-1.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors truncate"
                          title={t.subject}
                        >
                          🎫 #{t.ticketCode || 'TCK'}: {t.subject}
                        </div>
                      ))}
                    </div>
                  )}

                  {totalNotifications === 0 && (
                    <div className="p-6 text-center text-xs text-slate-400">
                      No new notifications
                    </div>
                  )}
                </div>
              </div>
            </>
          )}
        </div>

        {/* ── ☕ Break Status or Take Break Controls in Header (Hidden on mobile phones, visible on laptop/desktop) ── */}
        {isOnBreak ? (
          <button
            onClick={() => setIsBreakModalOpen(true)}
            className="hidden md:flex h-8 px-2 sm:px-2.5 rounded-md text-xs font-bold cursor-pointer items-center justify-center gap-1 sm:gap-1.5 bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-700 hover:bg-amber-100 transition-all duration-150 animate-pulse shadow-xs shrink-0"
            title={`Currently on ${breakType || 'Break'}. Click to manage or resume work.`}
          >
            <Coffee size={15} className="text-amber-600 dark:text-amber-400" />
            <span className="hidden md:inline">☕ {breakType || 'Break'}</span>
            <span className="font-mono text-xs font-extrabold bg-amber-200 dark:bg-amber-900 text-amber-900 dark:text-amber-100 px-1.5 py-0.5 rounded">
              {currentBreakTimeString || '00:00'}
            </span>
          </button>
        ) : (
          isClockedIn && (
            <button
              onClick={() => setIsBreakModalOpen(true)}
              className="hidden md:flex h-8 px-2 sm:px-2.5 rounded-md text-xs font-semibold cursor-pointer items-center justify-center gap-1 sm:gap-1.5 bg-amber-50 dark:bg-amber-950/30 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800 hover:bg-amber-100 dark:hover:bg-amber-900/40 transition-all duration-150 shadow-xs shrink-0"
              title="Take a break (Tea/Coffee, Lunch, etc.)"
            >
              <Coffee size={15} className="text-amber-600 dark:text-amber-400" />
              <span className="hidden md:inline">Break</span>
            </button>
          )
        )}

        {/* ── ⏱️ Clock-in / Clock-out Shift Button (Hidden on mobile phones, visible on laptop/desktop) ── */}
        {!isOnBreak && (
          <button
            onClick={isClockedIn ? handleClockOut : handleClockIn}
            className={`hidden md:flex h-8 px-2 sm:px-2.5 rounded-md text-xs font-semibold cursor-pointer items-center justify-center gap-1 sm:gap-1.5 transition-all duration-150 shrink-0 ${isClockedIn ? 'bg-emerald-50 text-green-600 border border-emerald-200 hover:bg-emerald-100 dark:bg-emerald-950/40 dark:text-emerald-400 dark:border-emerald-900' : 'bg-blue-50 text-blue-600 border border-blue-200 hover:bg-blue-100 dark:bg-blue-950/40 dark:text-blue-400 dark:border-blue-900'}`}
            title={isClockedIn ? 'Click to Clock Out shift' : 'Click to Clock In shift'}
          >
            <Clock size={15} className={isClockedIn ? 'text-green-600 dark:text-green-400' : 'text-blue-600 dark:text-blue-400'} />
            <span className="hidden md:inline">{isClockedIn ? 'Clocked In' : 'Clock In'}</span>
          </button>
        )}

        {/* ── ☀️ / 🌙 Dark/Light Theme Toggle ── */}
        <button
          onClick={toggleDarkMode}
          className="w-8 h-8 rounded-lg border flex items-center justify-center cursor-pointer transition-colors relative bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-500 dark:text-amber-400 shadow-xs shrink-0"
          title={darkMode ? 'Switch to Light Mode ☀️' : 'Switch to Dark Mode 🌙'}
        >
          {darkMode ? (
            <Sun size={17} className="transition-transform duration-200" />
          ) : (
            <Moon size={17} className="transition-transform duration-200" />
          )}
        </button>

        {/* ── 👤 User Avatar Pill (Matching 'A Work' in Novainfinity Screenshot) ── */}
        <div className="relative shrink-0" ref={profileRef}>
          <div
            onClick={() => {
              setShowProfileMenu(!showProfileMenu);
              setShowNotifications(false);
            }}
            className="flex items-center gap-1.5 cursor-pointer select-none py-0.5 px-0.5 sm:px-1 rounded-full hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
            title="Profile details & Working mode"
          >
            {currentUser?.avatar ? (
              <img
                src={currentUser.avatar}
                alt={currentUser.name}
                className="w-8 h-8 rounded-full object-cover border border-slate-200 dark:border-slate-700 shrink-0"
              />
            ) : (
              <div className="w-8 h-8 rounded-full bg-amber-600 text-white text-sm font-bold flex items-center justify-center shrink-0">
                {currentUser?.name?.charAt(0) || 'A'}
              </div>
            )}
            <span className="hidden sm:inline text-xs font-semibold text-slate-700 dark:text-slate-200">
              {currentUser?.name?.split(' ')[0] || 'User'}
            </span>
          </div>

          {/* Profile Dropdown */}
          {showProfileMenu && (
            <>
              {/* Mobile backdrop for 1-tap dismiss */}
              <div
                className="fixed inset-0 z-[299] sm:hidden bg-slate-900/30 backdrop-blur-[2px]"
                onClick={() => setShowProfileMenu(false)}
              />
              <div className="fixed sm:absolute top-16 sm:top-[42px] right-2 sm:right-0 w-[calc(100vw-1rem)] sm:w-[260px] max-w-[280px] bg-white dark:bg-slate-900 rounded-xl shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden z-[300] p-3 animate-fade-in">
                {/* Profile Card Header */}
                <div className="flex items-center gap-2.5 pb-3 border-b border-slate-100 dark:border-slate-800">
                  <div className="w-10 h-10 rounded-lg bg-amber-600 text-white text-base font-bold flex items-center justify-center shrink-0">
                    {currentUser?.name?.charAt(0) || 'U'}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-[13.5px] font-bold text-slate-900 dark:text-slate-100 truncate">
                      {currentUser?.name || 'Employee'}
                    </div>
                    <div className="text-[11.5px] text-slate-500 dark:text-slate-400">
                      {currentUser?.role || 'UI/UX Designer'}
                    </div>
                    <div className="text-[10.5px] text-slate-400 dark:text-slate-500 mt-0.5">
                      ID: #{currentUser?.employeeCode || 'EMP-001'}
                    </div>
                  </div>
                </div>

                {/* Working Mode Selector */}
                <div className="py-2.5 border-b border-slate-100 dark:border-slate-800">
                  <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1.5">
                    WORKING MODE
                  </div>
                  <div className="grid grid-cols-3 gap-1">
                    {['Office', 'Remote', 'Hybrid'].map(mode => (
                      <button
                        key={mode}
                        onClick={() => handleWorkingModeChange(mode)}
                        className={`p-1.5 text-xs font-semibold rounded-md border cursor-pointer transition-colors ${workingMode === mode ? 'border-blue-600 bg-blue-50 text-blue-700 dark:bg-blue-950 dark:text-blue-300' : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-50'}`}
                      >
                        {mode}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Menu Actions */}
                <div className="pt-2 flex flex-col gap-1">
                  <button
                    onClick={() => {
                      setShowProfileMenu(false);
                      setIsEditProfileOpen(true);
                    }}
                    className="flex items-center gap-2 py-2 px-2.5 rounded-md border-none bg-transparent text-slate-700 dark:text-slate-300 text-xs font-medium cursor-pointer text-left hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                  >
                    <Edit3 size={14} className="text-slate-500" />
                    <span>Edit Profile</span>
                  </button>

                  <button
                    onClick={() => {
                      setShowProfileMenu(false);
                      setIsChangePassOpen(true);
                    }}
                    className="flex items-center gap-2 py-2 px-2.5 rounded-md border-none bg-transparent text-slate-700 dark:text-slate-300 text-xs font-medium cursor-pointer text-left hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                  >
                    <Key size={14} className="text-sky-400" />
                    <span>Change Password</span>
                  </button>

                  <button
                    onClick={() => {
                      setShowProfileMenu(false);
                      navigate('/attendance');
                    }}
                    className="flex items-center gap-2 py-2 px-2.5 rounded-md border-none bg-transparent text-slate-700 dark:text-slate-300 text-xs font-medium cursor-pointer text-left hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                  >
                    <Clock size={14} className="text-slate-500" />
                    <span>My Attendance</span>
                  </button>

                  <button
                    onClick={() => {
                      setShowProfileMenu(false);
                      setIsResignationOpen(true);
                    }}
                    className={`flex items-center justify-between w-full py-2 px-2.5 rounded-md border-none bg-transparent text-xs font-medium cursor-pointer text-left transition-colors ${myResignation?.status === 'approved' && !myResignation?.isRelieved
                      ? 'text-emerald-600 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40'
                      : myResignation?.status === 'pending'
                        ? 'text-amber-600 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/40'
                        : myResignation?.isRelieved
                          ? 'text-purple-600 dark:text-purple-400 hover:bg-purple-50 dark:hover:bg-purple-950/40'
                          : 'text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40'
                      }`}
                  >
                    <div className="flex items-center gap-2">
                      {myResignation?.status === 'approved' && !myResignation?.isRelieved ? (
                        <CheckCircle2 size={14} className="text-emerald-500" />
                      ) : myResignation?.status === 'pending' ? (
                        <Clock size={14} className="text-amber-500" />
                      ) : myResignation?.isRelieved ? (
                        <UserCheck size={14} className="text-purple-500" />
                      ) : (
                        <FileText size={14} className="text-rose-500" />
                      )}
                      <span>
                        {myResignation?.status === 'approved' && !myResignation?.isRelieved
                          ? 'Resignation Status'
                          : myResignation?.status === 'pending'
                            ? 'Resignation Status'
                            : myResignation?.isRelieved
                              ? 'Resignation Status'
                              : 'Submit Resignation'}
                      </span>
                    </div>
                    {myResignation && (
                      <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full uppercase ${myResignation.isRelieved
                        ? 'bg-purple-100 text-purple-700 dark:bg-purple-950/60 dark:text-purple-300'
                        : myResignation.status === 'approved'
                          ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                          : myResignation.status === 'rejected'
                            ? 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300'
                            : 'bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
                        }`}>
                        {myResignation.isRelieved ? 'Relieved' : myResignation.status === 'approved' ? 'Approved' : myResignation.status}
                      </span>
                    )}
                  </button>
                </div>
              </div>
            </>
          )}
        </div>

        {/* ── ⏻ Power / Logout Icon (Matching Red Power button in Screenshot) ── */}
        <button
          onClick={handleLogout}
          className="w-8 h-8 rounded-md border-none bg-transparent flex items-center justify-center cursor-pointer transition-colors relative text-slate-500 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30"
          title="Log Out Account"
        >
          <Power size={18} />
        </button>
      </div>

      {/* ── Quick Search Modal (Ctrl+K) ── */}
      {showSearchModal && (
        <div
          className="fixed inset-0 bg-slate-950/50 backdrop-blur-xs flex items-start justify-center pt-20 z-[1000] p-4 animate-fade-in"
          onClick={() => setShowSearchModal(false)}
        >
          <div
            onClick={e => e.stopPropagation()}
            className="bg-white dark:bg-slate-900 rounded-xl w-full max-w-[540px] shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden"
          >
            <div className="flex items-center px-4 py-3.5 border-b border-slate-200 dark:border-slate-800 gap-2.5">
              <Search size={18} className="text-slate-400 dark:text-sky-400 shrink-0" />
              <input
                autoFocus
                type="text"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder="Search tasks, projects, employees, tickets..."
                className="border-none outline-none w-full text-sm bg-transparent text-slate-800 dark:text-slate-100 placeholder:text-slate-400"
              />
              <span className="text-[11px] text-slate-400 bg-slate-100 dark:bg-slate-800 border border-transparent dark:border-slate-700 px-1.5 py-0.5 rounded font-mono">
                ESC
              </span>
            </div>

            <div className="max-h-[340px] overflow-y-auto p-2">
              {filteredTasks.length > 0 && (
                <div className="mb-2">
                  <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400 px-2 py-1">
                    TASKS
                  </div>
                  {filteredTasks.map(t => (
                    <div
                      key={t._id}
                      onClick={() => { setShowSearchModal(false); navigate('/tasks'); }}
                      className="px-2.5 py-2 rounded-md cursor-pointer text-[13px] flex items-center gap-2 text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                    >
                      <ListTodo size={14} className="text-sky-500 shrink-0" />
                      <span className="truncate">{t.title}</span>
                    </div>
                  ))}
                </div>
              )}

              {filteredProjects.length > 0 && (
                <div className="mb-2">
                  <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400 px-2 py-1">
                    PROJECTS
                  </div>
                  {filteredProjects.map(p => (
                    <div
                      key={p._id}
                      onClick={() => { setShowSearchModal(false); navigate('/projects'); }}
                      className="px-2.5 py-2 rounded-md cursor-pointer text-[13px] flex items-center gap-2 text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                    >
                      <FolderGit2 size={14} className="text-sky-500 shrink-0" />
                      <span className="truncate">{p.name}</span>
                    </div>
                  ))}
                </div>
              )}

              {filteredEmployees.length > 0 && (
                <div>
                  <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400 px-2 py-1">
                    TEAMMATES
                  </div>
                  {filteredEmployees.map(e => (
                    <div
                      key={e._id}
                      onClick={() => { setShowSearchModal(false); navigate('/employees'); }}
                      className="px-2.5 py-2 rounded-md cursor-pointer text-[13px] flex items-center gap-2 text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                    >
                      <Users2 size={14} className="text-green-500 shrink-0" />
                      <span className="truncate">{e.name} ({e.role})</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ── Modals ── */}
      {isEditProfileOpen && (
        <EditProfileModal
          isOpen={isEditProfileOpen}
          onClose={() => setIsEditProfileOpen(false)}
        />
      )}

      {isBreakModalOpen && (
        <BreakModal
          isOpen={isBreakModalOpen}
          onClose={() => setIsBreakModalOpen(false)}
        />
      )}

      {isAddTaskOpen && (
        <AddTaskModal
          isOpen={isAddTaskOpen}
          onClose={() => setIsAddTaskOpen(false)}
        />
      )}

      {isAddProjectOpen && (
        <AddProjectModal
          isOpen={isAddProjectOpen}
          onClose={() => setIsAddProjectOpen(false)}
        />
      )}

      {isRaiseTicketOpen && (
        <RaiseTicketModal
          isOpen={isRaiseTicketOpen}
          onClose={() => setIsRaiseTicketOpen(false)}
        />
      )}

      {isApplyLeaveOpen && (
        <NewLeaveModal
          isOpen={isApplyLeaveOpen}
          onClose={() => setIsApplyLeaveOpen(false)}
        />
      )}

      {isAddLeadOpen && (
        <AddLeadModal
          isOpen={isAddLeadOpen}
          onClose={() => setIsAddLeadOpen(false)}
        />
      )}

      {isChangePassOpen && (
        <ChangePasswordModal
          isOpen={isChangePassOpen}
          onClose={() => setIsChangePassOpen(false)}
        />
      )}

      <LogoutConfirmModal
        isOpen={isLogoutModalOpen}
        onClose={() => setIsLogoutModalOpen(false)}
        onConfirm={handleConfirmLogout}
        user={currentUser}
        isShiftActive={isClockedIn}
      />

      {isOverviewOpen && (
        <DashboardOverviewModal
          isOpen={isOverviewOpen}
          onClose={() => setIsOverviewOpen(false)}
        />
      )}

      {isResignationOpen && (
        <SubmitResignationModal
          isOpen={isResignationOpen}
          onClose={() => setIsResignationOpen(false)}
        />
      )}
    </header>
  );
};

const iconButtonStyle = {
  width: '32px',
  height: '32px',
  borderRadius: '6px',
  border: 'none',
  backgroundColor: 'transparent',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  cursor: 'pointer',
  transition: 'background-color 0.15s ease',
  position: 'relative'
};
