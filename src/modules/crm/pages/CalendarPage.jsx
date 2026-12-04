/**
 * @file CalendarPage.jsx
 * @description Interactive Company Events & Calendar page with Google Calendar festivals,
 * Admin holiday approval, and user-isolated private date memories.
 */

import React, { useState, useMemo, useEffect } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Plus,
  Clock,
  MapPin,
  Users,
  Search,
  Calendar as CalendarIcon,
  Sparkles,
  Trash2,
  Tag,
  CheckCircle2,
  X,
  Repeat,
  Bell,
  Heart,
  Award,
  Lock,
  Check,
  User
} from 'lucide-react';
import { useCRM } from '../../../shared/context/CRMContext';
import { useHR } from '../../hr/context/HRContext';
import { useWork } from '../../work/context/WorkContext';
import { useToast } from '../../../shared/context/ToastContext';
import { useConfirm } from '../../../shared/context/ConfirmContext';
import { AddEventModal } from '../../../shared/components/modals/AddEventModal';
import { DateMemoryModal } from '../components/calendar/DateMemoryModal';
import { getLocalDateString } from '../../../shared/utils/timerUtils';
import { dateMemoryService } from '../services/dateMemoryService';
import { holidaySyncService } from '../../hr/services/holidaySyncService';
import { getCompanySettings } from '../../../shared/services/companySettingsService';
import { isProjectVisibleToUser, isTaskVisibleToUser, canManageEvents, isHRorAdmin, getActiveEmployees } from '../../../shared/utils/permissionUtils';

const DAYS_OF_WEEK = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export const CalendarPage = () => {
  const { addToast } = useToast();
  const { confirm } = useConfirm();
  const { events, loadEvents, deleteEvent, computedBirthdays, computedAnniversaries, darkMode } = useCRM();
  const isDark = !!darkMode;
  const { holidays, currentUser, employees, leaves } = useHR();
  const { tasks, projects } = useWork();

  const isPrivileged = currentUser?.isAdmin || currentUser?.systemRole === 'admin' || currentUser?.systemRole === 'hr' || currentUser?.role === 'admin' || currentUser?.role === 'hr' || currentUser?.role === 'manager';
  const canAddPublicEvent = useMemo(() => canManageEvents(currentUser), [currentUser]);

  const [currentDate, setCurrentDate] = useState(new Date()); // Dynamic live current date
  const [currentView, setCurrentView] = useState('month'); // 'month' | 'week' | 'day' | 'list'
  const [isAddEventOpen, setIsAddEventOpen] = useState(false);
  const [selectedEventDate, setSelectedEventDate] = useState('');
  const [selectedEvent, setSelectedEvent] = useState(null);

  // Private Date Memory Modal State
  const [isDateMemoryOpen, setIsDateMemoryOpen] = useState(false);
  const [selectedMemoryDate, setSelectedMemoryDate] = useState('');
  const [userMemories, setUserMemories] = useState([]);
  const [suggestedHolidays, setSuggestedHolidays] = useState([]);

  // Category and View Filters
  const [eventTypeFilter, setEventTypeFilter] = useState('all'); // 'all' | 'project' | 'holiday' | 'festival' | 'memory' | 'birthday' | 'anniversary' | 'leave' | 'task' | 'meeting'
  const [showShifts, setShowShifts] = useState(false);

  // Filters
  const [selectedEmployeeId, setSelectedEmployeeId] = useState(() => currentUser?._id || '');

  useEffect(() => {
    if (currentUser?._id && (!selectedEmployeeId || !isPrivileged)) {
      setSelectedEmployeeId(currentUser._id);
    }
  }, [isPrivileged, currentUser?._id, selectedEmployeeId]);

  const [clientFilter, setClientFilter] = useState('all');
  const [search, setSearch] = useState('');

  const year = currentDate.getFullYear();
  const month = currentDate.getMonth();

  const monthNames = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'
  ];

  // Load User's Private Memories (strictly isolated) & Suggested Festivals
  const loadUserMemories = () => {
    if (currentUser) {
      setUserMemories(dateMemoryService.getUserMemories(currentUser));
    }
  };

  const loadFestivals = async () => {
    try {
      const list = await holidaySyncService.getSuggestedHolidays(year);
      if (list && list.length > 0) {
        setSuggestedHolidays(list);
      } else {
        const fallback = holidaySyncService.getMasterHolidaysForYear(year);
        setSuggestedHolidays(fallback || []);
      }
    } catch {
      const fallback = holidaySyncService.getMasterHolidaysForYear(year);
      setSuggestedHolidays(fallback || []);
    }
  };

  useEffect(() => {
    loadUserMemories();
    loadFestivals();
    if (typeof loadEvents === 'function') {
      loadEvents();
    }

    const handleSync = () => {
      loadUserMemories();
      loadFestivals();
      if (typeof loadEvents === 'function') {
        loadEvents();
      }
    };

    window.addEventListener('ems_user_memories_updated', handleSync);
    window.addEventListener('ems_holidays_updated', handleSync);
    window.addEventListener('hrms_storage_change', handleSync);
    return () => {
      window.removeEventListener('ems_user_memories_updated', handleSync);
      window.removeEventListener('ems_holidays_updated', handleSync);
      window.removeEventListener('hrms_storage_change', handleSync);
    };
  }, [currentUser?._id, year]);

  // ── Safe Holiday Cancellation from Calendar Modal ──
  const handleCancelSelectedHoliday = async () => {
    if (!selectedEvent) return;
    const holTitle = selectedEvent.title.replace(/^[🏖️🪔📌🕒🚀🌟🎂🏢]+\s*/u, '').trim();
    const ok = await confirm({
      title: 'Cancel Company Holiday?',
      message: `Are you sure you want to cancel "${holTitle}" on ${selectedEvent.date}? This will immediately restore regular working day status for all employees across the company.`,
      confirmText: 'Yes, Cancel Holiday',
      cancelText: 'Keep Holiday',
      variant: 'danger'
    });
    if (!ok) return;

    try {
      const delId = selectedEvent._id?.replace('hol_cal_', '') || selectedEvent.date;
      await holidaySyncService.cancelOrDeleteHoliday(delId, currentUser);
      addToast(`Cancelled "${holTitle}". Restored regular working day.`, 'info');
      setSelectedEvent(null);
    } catch (err) {
      console.error('Failed to cancel holiday:', err);
      addToast('Failed to cancel holiday.', 'error');
    }
  };

  // =========================================================================
  // COMBINE ALL EVENTS + DYNAMIC LEAVES + SHIFT SCHEDULES + BIRTHDAYS + HOLIDAYS + TASKS + MEMORIES + FESTIVALS
  // =========================================================================
  const allEvents = useMemo(() => {
    // 1. Base User & Company Events (Scoped: Personal Reminders visible only to creator!)
    const baseEvents = (events || [])
      .filter(e => {
        const isPersonal = e.isPersonal === true || e.eventType === 'Personal Reminder' || e.type === 'Personal Reminder';
        if (isPersonal) {
          const isMine = (e.createdBy && (String(e.createdBy) === String(currentUser?._id) || String(e.createdBy) === String(currentUser?.employeeCode))) ||
                         (e.createdByName && currentUser?.name && e.createdByName.trim().toLowerCase() === currentUser.name.trim().toLowerCase());
          return isMine;
        }

        // Deduplicate: If an event in `events` is a manual duplicate of an auto-computed Birthday or Anniversary on the same date
        const t = (e.eventType || e.type || e.title || '').toLowerCase();
        const evDate = String(e.startDate || e.date || '').slice(0, 10);
        if (t.includes('birthday') && (computedBirthdays || []).some(b => String(b.eventDate).slice(0, 10) === evDate && (e.title || '').toLowerCase().includes((b.name || '').toLowerCase()))) {
          return false;
        }
        if (t.includes('anniversary') && (computedAnniversaries || []).some(a => String(a.eventDate).slice(0, 10) === evDate && (e.title || '').toLowerCase().includes((a.name || '').toLowerCase()))) {
          return false;
        }

        return true;
      })
      .map(e => ({
        _id: e._id || `ev_${Math.random()}`,
        title: e.eventName || e.title || 'Company Event',
        date: String(e.startDate || e.date || new Date().toISOString()).split('T')[0],
        endDate: String(e.endDate || e.startDate || e.date || new Date().toISOString()).split('T')[0],
        time: e.startTime || e.time || 'All Day',
        type: e.eventType || e.type || 'Company Event',
        location: e.location || 'Headquarters / Main Office',
        description: e.description || 'Company scheduled event and meeting.',
        isRecurring: !!e.isRecurring,
        color: e.color || '#2563eb',
        bgColor: e.bgColor || '#eff6ff'
      }));

    // 2. Dynamic Automatic Birthdays calculated from Employee Profiles (DOB)
    const dynamicBirthdayEvents = [];
    const seenBdays = new Set();
    (computedBirthdays || []).forEach(b => {
      const bDate = String(b.eventDate || new Date().toISOString()).split('T')[0];
      const key = `${b.employeeId || b.name}_${bDate}`;
      if (!seenBdays.has(key)) {
        seenBdays.add(key);
        dynamicBirthdayEvents.push({
          _id: `bday_cal_${b.employeeId || Math.random()}`,
          title: `🎂 Birthday: ${b.name || 'Team Member'}`,
          date: bDate,
          endDate: bDate,
          time: 'All Day',
          type: 'Birthday',
          employeeName: b.name,
          employeeAvatar: b.avatar,
          employeeRole: b.role,
          location: 'Company Wide Celebration',
          description: `🎂 Happy Birthday to ${b.name || 'Team Member'} (${b.role || 'Colleague'})! Wishing continued joy and success. 🎉`,
          isRecurring: true,
          color: '#d97706',
          bgColor: '#fef3c7'
        });
      }
    });

    // 3. Dynamic Automatic Work Anniversaries calculated from Employee Joining Date
    const dynamicAnniversaryEvents = [];
    const seenAnnivs = new Set();
    (computedAnniversaries || []).forEach(a => {
      const aDate = String(a.eventDate || new Date().toISOString()).split('T')[0];
      const key = `${a.employeeId || a.name}_${aDate}`;
      if (!seenAnnivs.has(key)) {
        seenAnnivs.add(key);
        dynamicAnniversaryEvents.push({
          _id: `anniv_cal_${a.employeeId || Math.random()}`,
          title: `🌟 ${a.serviceYearsText} Work Anniversary: ${a.name || 'Team Member'}`,
          date: aDate,
          endDate: aDate,
          time: 'All Day',
          type: 'Work Anniversary',
          employeeName: a.name,
          employeeAvatar: a.avatar,
          employeeRole: a.role,
          serviceYearsText: a.serviceYearsText,
          serviceYears: a.serviceYears,
          location: 'Corporate Milestone',
          description: `🌟 Milestone Celebration: ${a.name} (${a.role}) completes ${a.serviceYearsText} year${a.serviceYears > 1 ? 's' : ''} of dedicated service! Thank you for being a vital pillar of our success. 💼🎉`,
          isRecurring: true,
          color: '#7c3aed',
          bgColor: '#f5f3ff'
        });
      }
    });

    // 4. Official Public & Company Holidays (Highlighted Red)
    const holidayEvents = (holidays || [])
      .filter(h => !(h.date === '2026-10-15' && (h.name?.toLowerCase().includes('foundation') || h.title?.toLowerCase().includes('foundation'))))
      .filter(h => h.status !== 'cancelled' && !h.isCancelled && h.isConfirmed !== false)
      .map(h => ({
      _id: `hol_cal_${h._id || Math.random()}`,
      title: `🏖️ ${h.name || h.holidayName || h.title || 'Public Holiday'}`,
      date: String(h.date || h.holidayDate || new Date().toISOString()).split('T')[0],
      endDate: String(h.date || h.holidayDate || new Date().toISOString()).split('T')[0],
      time: 'All Day',
      type: h.type || 'Company Holiday',
      location: h.type === 'Company Holiday' ? 'Company Declared Holiday' : 'National / Gazetted Holiday',
      description: h.description || `${h.name || 'Holiday'} - Official Holiday across all offices.`,
      isRecurring: !!h.isRecurringYearly,
      isHoliday: true,
      color: '#dc2626',
      bgColor: '#fee2e2'
    }));

    // 5. Dynamic Approved Leaves from Database
    const approvedLeaveEvents = [];
    const isPrivilegedUser = currentUser?.isAdmin || currentUser?.systemRole === 'admin' || currentUser?.systemRole === 'hr';
    (leaves || []).filter(l => l.status === 'approved').forEach(l => {
      const isMine = (l.employeeId && currentUser?._id && String(l.employeeId) === String(currentUser._id)) ||
                     (l.employee && currentUser?._id && String(l.employee) === String(currentUser._id)) ||
                     (l.employeeCode && currentUser?.employeeCode && String(l.employeeCode) === String(currentUser.employeeCode)) ||
                     (l.employeeName && currentUser?.name && l.employeeName.trim().toLowerCase() === currentUser.name.trim().toLowerCase());

      if (!isPrivilegedUser && !isMine) return;

      const start = new Date(`${String(l.startDate).slice(0, 10)}T00:00:00`);
      const end = new Date(`${String(l.endDate).slice(0, 10)}T00:00:00`);
      const cur = new Date(start);

      while (cur <= end) {
        const dStr = getLocalDateString(cur);
        approvedLeaveEvents.push({
          _id: `leave_cal_${l._id}_${dStr}`,
          title: `🌴 ${l.leaveType || 'Leave'}: ${l.employeeName || 'Team Member'}`,
          date: dStr,
          endDate: l.endDate,
          time: 'All Day',
          type: 'Approved Leave',
          leaveType: l.leaveType,
          employeeId: l.employeeId || l.employee || l.employeeCode,
          employeeCode: l.employeeCode,
          employeeName: l.employeeName,
          employeeAvatar: l.employeeAvatar,
          employeeRole: l.employeeRole,
          durationDays: l.durationDays,
          location: 'Approved Time Off',
          description: `🌴 Approved ${l.leaveType} for ${l.employeeName} (${l.durationDays} day${l.durationDays > 1 ? 's' : ''}). Reason: ${l.reason || 'Personal Leave'}`,
          color: '#0d9488',
          bgColor: '#f0fdfa'
        });
        cur.setDate(cur.getDate() + 1);
      }
    });

    // 6. Dynamic Tasks Due Dates (Scoped by user role & personal task isolation)
    const todayStr = getLocalDateString();
    const taskEvents = (tasks || [])
      .filter(t => t?.dueDate && isTaskVisibleToUser(t, currentUser))
      .map(t => {
        const isOverdue = t.isOverdue || (t.dueDate < todayStr && t.status !== 'completed');
        return {
          _id: `tsk_cal_${t._id || Math.random()}`,
          title: `📌 ${isOverdue ? '⚠️ Overdue' : 'Due'}: #${t.taskCode || 'TSK'} ${t.title || 'Task'}`,
          date: t.dueDate,
          endDate: t.dueDate,
          time: '06:00 PM',
          type: isOverdue ? 'Overdue Task' : 'Task Deadline',
          location: t.projectName || 'Work Module',
          description: `Task: ${t.title}. Priority: ${t.priority || 'Medium'}. Status: ${t.status || 'Pending'}. Assigned to: ${t.assignedToName || 'Team'}.`,
          isTask: true,
          assignedToId: t.assignedToId || t.assignedTo,
          assignedToIds: t.assignedToIds || [],
          client: t.client || t.clientName || t.projectName || '',
          color: isOverdue ? '#dc2626' : '#2563eb',
          bgColor: isOverdue ? '#fee2e2' : '#eff6ff'
        };
      });

    // 7. Dynamic Project Delivery Deadlines (Scoped to assigned members / public projects)
    const projectDeadlineEvents = (projects || [])
      .filter(p => p?.deadline && isProjectVisibleToUser(p, currentUser))
      .map(p => {
        const isOverdue = p.deadline < todayStr;
        return {
          _id: `prj_dead_${p._id || p.id || Math.random()}`,
          title: `🚀 Project Deadline: ${p.name || 'Project'}`,
          date: p.deadline,
          endDate: p.deadline,
          time: '11:59 PM',
          type: 'Project Deadline',
          isProject: true,
          client: p.client || '',
          location: p.client ? `Client: ${p.client}` : (p.department ? `Dept: ${p.department}` : 'All Teams'),
          description: `🚀 Project delivery deadline for "${p.name}". Category: ${p.category || 'General'}.`,
          color: isOverdue ? '#dc2626' : '#7c3aed',
          bgColor: isOverdue ? '#fee2e2' : '#f5f3ff'
        };
      });

    // 8. Dynamic Work Shift Schedules (from Company Settings)
    const companySettings = getCompanySettings();
    const shiftStart = companySettings.shiftStartTime || '10:00 AM';
    const shiftEnd = companySettings.shiftEndTime || '07:00 PM';

    const shiftEvents = [];
    const curYear = currentDate.getFullYear();
    const curMonth = currentDate.getMonth();
    const daysInMonth = new Date(curYear, curMonth + 1, 0).getDate();

    for (let day = 1; day <= daysInMonth; day++) {
      const dayDate = new Date(curYear, curMonth, day);
      const dayOfWeek = dayDate.getDay();
      if (dayOfWeek !== 0) { // Exclude Sundays
        const dStr = `${curYear}-${String(curMonth + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        const hasHoliday = (holidays || []).some(h => h.date === dStr);
        if (!hasHoliday) {
          shiftEvents.push({
            _id: `shift_${dStr}`,
            title: `🕒 Shift: ${shiftStart} - ${shiftEnd}`,
            date: dStr,
            endDate: dStr,
            time: `${shiftStart} - ${shiftEnd}`,
            type: 'Shift Schedule',
            location: 'Office / Remote Hybrid',
            description: `Scheduled standard working shift ${shiftStart} to ${shiftEnd} for ${currentUser?.name || 'Employee'}.`,
            color: '#475569',
            bgColor: '#f8fafc'
          });
        }
      }
    }

    // 9. Personal Date Memories & Daily Notes (Strictly isolated to currentUser)
    const privateMemoryEvents = (userMemories || []).map(m => ({
      _id: m._id,
      title: `${m.isCompleted ? '✅' : '📌'} ${m.time && m.time !== 'All Day' ? `[${m.time}] ` : ''}${m.title}`,
      rawTitle: m.title,
      date: m.date,
      endDate: m.date,
      time: m.time || 'All Day',
      type: 'Private Memory',
      tag: m.tag,
      isCompleted: m.isCompleted,
      isPrivateMemory: true,
      description: m.description || 'Personal date memory & note.',
      color: m.isCompleted ? '#64748b' : '#7c3aed',
      bgColor: m.isCompleted ? '#f1f5f9' : '#f5f3ff'
    }));

    // 10. Major Indian Cultural Festivals & Observances (Google Calendar / Master List)
    const festivalEvents = (suggestedHolidays || [])
      .filter(s => !s.isConfirmed)
      .map(s => ({
        _id: `fest_${s.code}`,
        title: `${s.icon || '🪔'} ${s.name}`,
        date: s.date,
        endDate: s.date,
        time: 'All Day',
        type: 'Major Festival',
        isFestival: true,
        description: s.description || 'Major cultural celebration.',
        color: '#d97706',
        bgColor: '#fef3c7'
      }));

    return [
      ...holidayEvents,
      ...festivalEvents,
      ...privateMemoryEvents,
      ...dynamicBirthdayEvents,
      ...dynamicAnniversaryEvents,
      ...baseEvents,
      ...approvedLeaveEvents,
      ...taskEvents,
      ...projectDeadlineEvents,
      ...shiftEvents
    ];
  }, [events, computedBirthdays, computedAnniversaries, holidays, leaves, tasks, projects, currentUser, currentDate, userMemories, suggestedHolidays]);

  // 30-Day Upcoming Birthdays & Anniversaries Advance Alerts
  const upcomingCelebrations = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const celebrations = [];

    (computedBirthdays || []).forEach(b => {
      if (!b.eventDate) return;
      const bDate = new Date(b.eventDate);
      bDate.setHours(0, 0, 0, 0);
      const diffTime = bDate.getTime() - today.getTime();
      const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
      if (diffDays >= 0 && diffDays <= 30) {
        celebrations.push({
          id: `bday_${b.employeeId || b.name}`,
          type: 'birthday',
          name: b.name,
          avatar: b.avatar,
          role: b.role,
          date: b.eventDate,
          diffDays,
          badge: diffDays === 0 ? 'Today! 🎂' : (diffDays === 1 ? 'Tomorrow' : `In ${diffDays} days`)
        });
      }
    });

    (computedAnniversaries || []).forEach(a => {
      if (!a.eventDate) return;
      const aDate = new Date(a.eventDate);
      aDate.setHours(0, 0, 0, 0);
      const diffTime = aDate.getTime() - today.getTime();
      const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
      if (diffDays >= 0 && diffDays <= 30) {
        celebrations.push({
          id: `anniv_${a.employeeId || a.name}`,
          type: 'anniversary',
          name: a.name,
          avatar: a.avatar,
          role: a.role,
          yearsText: a.serviceYearsText,
          date: a.eventDate,
          diffDays,
          badge: diffDays === 0 ? 'Today! 🌟' : (diffDays === 1 ? 'Tomorrow' : `In ${diffDays} days`)
        });
      }
    });

    return celebrations.sort((a, b) => a.diffDays - b.diffDays);
  }, [computedBirthdays, computedAnniversaries]);

  // Next Upcoming Major Festival or Holiday Countdown
  const todayStr = getLocalDateString();
  const nextFestivalOrHoliday = useMemo(() => {
    const combined = [
      ...(suggestedHolidays || []),
      ...(holidays || []).map(h => ({
        code: h._id,
        name: h.name,
        date: h.date,
        icon: h.icon || '🏖️',
        isConfirmed: true,
        dayOfWeek: h.dayOfWeek
      }))
    ];

    const upcoming = combined
      .filter(item => item.date >= todayStr)
      .sort((a, b) => a.date.localeCompare(b.date));

    if (upcoming.length === 0) return null;
    const next = upcoming[0];
    const diffDays = Math.max(0, Math.ceil((new Date(next.date + 'T00:00:00') - new Date(todayStr + 'T00:00:00')) / (1000 * 60 * 60 * 24)));
    return { ...next, diffDays };
  }, [suggestedHolidays, holidays, todayStr]);

  // Filter events by search, category pill, shift visibility, selected employee, and client filter
  const filteredEvents = useMemo(() => {
    return allEvents.filter(ev => {
      // 1. Shift schedule visibility
      if (ev.type === 'Shift Schedule' && !showShifts && eventTypeFilter !== 'shift') {
        return false;
      }

      // 2. Employee filter (if not 'all')
      if (selectedEmployeeId && selectedEmployeeId !== 'all') {
        const empStr = String(selectedEmployeeId);
        const selectedEmp = (employees || []).find(e =>
          String(e._id) === empStr ||
          String(e.id) === empStr ||
          String(e.employeeCode) === empStr
        );
        const validEmpIds = Array.from(new Set(
          [empStr, selectedEmp?._id, selectedEmp?.id, selectedEmp?.employeeCode]
            .filter(Boolean)
            .map(String)
        ));

        if (ev.type === 'Approved Leave') {
          const match = validEmpIds.some(id =>
            (ev.employeeId && String(ev.employeeId) === id) ||
            (ev.employeeCode && String(ev.employeeCode) === id)
          );
          if (!match) return false;
        } else if (ev.isTask) {
          const taskAssigneeMatch = validEmpIds.some(id =>
            (ev.assignedToId && String(ev.assignedToId) === id) ||
            (Array.isArray(ev.assignedToIds) && ev.assignedToIds.some(tId => String(tId) === id))
          );
          if (!taskAssigneeMatch) return false;
        } else if (ev.type === 'Shift Schedule') {
          const shiftMatch = validEmpIds.some(id => ev.employeeId && String(ev.employeeId) === id);
          if (!shiftMatch) return false;
        }
      }

      // 3. Client filter (if not 'all')
      if (clientFilter && clientFilter !== 'all') {
        if (clientFilter === 'enterprise') {
          const hasClient = Boolean(ev.client && ev.client.trim() && !ev.client.toLowerCase().includes('internal'));
          const isEnterpriseEvent = ev.location?.toLowerCase().includes('client') || ev.title?.toLowerCase().includes('client');
          if (ev.isProject || ev.isTask) {
            if (!hasClient) return false;
          } else if (!isEnterpriseEvent && !ev.isHoliday && !ev.isFestival) {
            return false;
          }
        } else if (clientFilter === 'internal') {
          if (ev.isProject && ev.client && !ev.client.toLowerCase().includes('internal')) {
            return false;
          }
          if (ev.isTask && ev.client && !ev.client.toLowerCase().includes('internal')) {
            return false;
          }
        }
      }

      // 4. Category pill filter
      if (eventTypeFilter === 'holiday') {
        const isHol = ev.isHoliday || ev.type?.toLowerCase().includes('holiday') || ev._id?.startsWith('hol_');
        if (!isHol) return false;
      } else if (eventTypeFilter === 'festival') {
        if (!ev.isFestival && !ev.isHoliday) return false;
      } else if (eventTypeFilter === 'memory') {
        if (!ev.isPrivateMemory) return false;
      } else if (eventTypeFilter === 'birthday') {
        if (ev.type !== 'Birthday') return false;
      } else if (eventTypeFilter === 'anniversary') {
        if (ev.type !== 'Work Anniversary') return false;
      } else if (eventTypeFilter === 'leave') {
        if (ev.type !== 'Approved Leave') return false;
      } else if (eventTypeFilter === 'project') {
        if (ev.type !== 'Project Deadline') return false;
      } else if (eventTypeFilter === 'task') {
        if (!ev.type?.toLowerCase().includes('task')) return false;
      } else if (eventTypeFilter === 'meeting') {
        if (
          ev.type === 'Birthday' ||
          ev.type === 'Work Anniversary' ||
          ev.isHoliday ||
          ev.isFestival ||
          ev.isPrivateMemory ||
          ev.type === 'Approved Leave' ||
          ev.type?.toLowerCase().includes('task') ||
          ev.type === 'Project Deadline' ||
          ev.type === 'Shift Schedule'
        ) return false;
      }

      // 5. Search query
      const q = search.toLowerCase();
      const matchesSearch = !search ||
        (ev.title || '').toLowerCase().includes(q) ||
        (ev.description || '').toLowerCase().includes(q) ||
        (ev.type || '').toLowerCase().includes(q);

      return matchesSearch;
    });
  }, [allEvents, search, eventTypeFilter, showShifts, selectedEmployeeId, clientFilter, employees]);

  // Navigation handlers
  const handlePrevMonth = () => {
    setCurrentDate(new Date(year, month - 1, 1));
  };

  const handleNextMonth = () => {
    setCurrentDate(new Date(year, month + 1, 1));
  };

  const handleToday = () => {
    setCurrentDate(new Date());
  };

  // Open Date Memory Modal on Date Click
  const handleOpenDateMemory = (dateString) => {
    setSelectedMemoryDate(dateString);
    setIsDateMemoryOpen(true);
  };

  // Calendar days generation
  const calendarDays = useMemo(() => {
    const firstDayIndex = new Date(year, month, 1).getDay(); // 0 is Sun
    const adjustedFirstDay = firstDayIndex === 0 ? 6 : firstDayIndex - 1; // 0 is Mon

    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const daysInPrevMonth = new Date(year, month, 0).getDate();

    const days = [];

    // Prev month overflow
    for (let i = adjustedFirstDay - 1; i >= 0; i--) {
      const dayNum = daysInPrevMonth - i;
      const prevM = month === 0 ? 12 : month;
      const prevY = month === 0 ? year - 1 : year;
      const dateStr = `${prevY}-${String(prevM).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;
      const dayEvs = filteredEvents.filter(e => e.date === dateStr);
      dayEvs.sort((a, b) => (b.isHoliday || b.isFestival ? 1 : 0) - (a.isHoliday || a.isFestival ? 1 : 0));
      days.push({
        dayNum,
        dateStr,
        isCurrentMonth: false,
        events: dayEvs
      });
    }

    // Current month days
    for (let i = 1; i <= daysInMonth; i++) {
      const dateStr = `${year}-${(month + 1).toString().padStart(2, '0')}-${i.toString().padStart(2, '0')}`;
      const dayEvs = filteredEvents.filter(e => e.date === dateStr);
      dayEvs.sort((a, b) => (b.isHoliday || b.isFestival ? 1 : 0) - (a.isHoliday || a.isFestival ? 1 : 0));
      days.push({
        dayNum: i,
        dateStr,
        isCurrentMonth: true,
        events: dayEvs
      });
    }

    // Next month overflow
    const totalSlots = Math.ceil(days.length / 7) * 7;
    let nextDay = 1;
    while (days.length < totalSlots) {
      const nextM = month === 11 ? 1 : month + 2;
      const nextY = month === 11 ? year + 1 : year;
      const dateStr = `${nextY}-${String(nextM).padStart(2, '0')}-${String(nextDay).padStart(2, '0')}`;
      const dayEvs = filteredEvents.filter(e => e.date === dateStr);
      dayEvs.sort((a, b) => (b.isHoliday || b.isFestival ? 1 : 0) - (a.isHoliday || a.isFestival ? 1 : 0));
      days.push({
        dayNum: nextDay,
        dateStr,
        isCurrentMonth: false,
        events: dayEvs
      });
      nextDay++;
    }

    return days;
  }, [year, month, filteredEvents]);

  const selectedEmployee = employees.find(e => e._id === selectedEmployeeId) || currentUser;

  return (
    <div className="flex flex-col gap-3 animate-fade-in">
      
      {/* Header Bar */}
      <div className="flex items-center justify-between flex-wrap gap-2.5 py-1">
        <div className="flex items-center gap-2">
          <h1 className="m-0 text-[19px] font-extrabold text-slate-900 dark:text-slate-100 tracking-tight">Company Calendar & Daily Planner</h1>
          <span className="text-[11px] px-2 py-0.5 rounded-full bg-blue-50 dark:bg-blue-950 text-blue-600 dark:text-blue-300 font-semibold">
            {filteredEvents.length} Items & Milestones
          </span>
        </div>

        <div className="flex items-center gap-2 flex-wrap w-full sm:w-auto justify-start sm:justify-end">
          {/* Quick Add Private Note Button */}
          <button
            onClick={() => handleOpenDateMemory(todayStr)}
            className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-3 h-[32px] rounded-md bg-purple-600 hover:bg-purple-700 text-white border-0 text-xs font-bold cursor-pointer shadow-sm transition-colors"
            title="Add a private memory or task for today or any date"
          >
            <Lock size={12} />
            <span>+ Private Note</span>
          </button>

          {/* Add Public Event Button */}
          {canAddPublicEvent && (
            <button
              onClick={() => setIsAddEventOpen(true)}
              className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-3 h-[32px] rounded-md bg-blue-600 hover:bg-blue-700 text-white border-0 text-xs font-bold cursor-pointer shadow-[0_1px_3px_rgba(37,99,235,0.2)] transition-colors"
            >
              <Plus size={14} />
              <span>Add Event</span>
            </button>
          )}
        </div>
      </div>

      {/* Compact Next Celebration Strip */}
      {nextFestivalOrHoliday && (
        <div className="bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 rounded-lg py-1.5 px-3 flex items-center justify-between flex-wrap gap-2 text-xs">
          <div className="flex items-center gap-2 flex-wrap">
            <span>{nextFestivalOrHoliday.icon || '🪔'}</span>
            <span className="font-bold text-amber-950 dark:text-amber-200">
              Next: {nextFestivalOrHoliday.name}
            </span>
            <span className="text-slate-600 dark:text-slate-400">
              ({nextFestivalOrHoliday.date})
            </span>
            <span className="font-semibold text-amber-800 dark:text-amber-300 bg-amber-100 dark:bg-amber-950/70 px-2 py-0.5 rounded text-[10.5px]">
              {nextFestivalOrHoliday.diffDays === 0 ? 'Today' : nextFestivalOrHoliday.diffDays === 1 ? 'Tomorrow' : `In ${nextFestivalOrHoliday.diffDays}d`}
            </span>
          </div>
          {isPrivileged && !nextFestivalOrHoliday.isConfirmed && (
            <button
              onClick={() => {
                holidaySyncService.confirmHolidayAsCompanyOff(nextFestivalOrHoliday, currentUser);
                addToast(`Confirmed "${nextFestivalOrHoliday.name}" as official paid company holiday!`, 'success');
              }}
              className="text-[11px] font-bold text-white bg-amber-600 hover:bg-amber-700 px-2 py-0.5 rounded cursor-pointer transition-colors"
            >
              Confirm as Off
            </button>
          )}
        </div>
      )}

      {/* Filter & Category Bar */}
      <div className="bg-white dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800 px-3 py-2 flex flex-col gap-2">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-2 flex-wrap flex-1 min-w-0">
            {/* Employee Filter */}
            <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
              <span className="font-medium shrink-0">Employee:</span>
              <select
                value={selectedEmployeeId}
                onChange={e => setSelectedEmployeeId(e.target.value)}
                disabled={!isPrivileged}
                title={!isPrivileged ? "Calendar schedule is scoped to your personal profile" : "Select employee schedule"}
                className={`h-[30px] px-2 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium outline-none ${
                  !isPrivileged ? 'text-slate-400 cursor-not-allowed' : 'text-slate-900 dark:text-slate-100 cursor-pointer'
                }`}
              >
                {isPrivileged ? (
                  <>
                    <option value="all">All Employees</option>
                    {getActiveEmployees(employees).map(emp => (
                      <option key={emp._id || emp.id || emp.employeeCode} value={emp._id || emp.id}>
                        {emp.name} {emp._id === currentUser?._id || emp.id === currentUser?._id ? "(You)" : ''}
                      </option>
                    ))}
                  </>
                ) : (
                  <option value={currentUser?._id || selectedEmployeeId}>
                    {currentUser?.name || 'My Schedule'} (You)
                  </option>
                )}
              </select>
            </div>

            {/* Client Filter */}
            <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
              <span className="font-medium shrink-0">Client:</span>
              <select
                value={clientFilter}
                onChange={e => setClientFilter(e.target.value)}
                className="h-[30px] px-2 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-slate-100 outline-none cursor-pointer"
              >
                <option value="all">All Clients</option>
                <option value="enterprise">Enterprise Clients</option>
                <option value="internal">Internal Team</option>
              </select>
            </div>

            {/* Search Input */}
            <div className="relative w-full sm:w-[210px] flex items-center">
              <Search size={13} className="absolute left-2.5 text-slate-400 pointer-events-none" />
              <input
                type="text"
                placeholder="Search events, notes..."
                value={search}
                onChange={e => setSearch(e.target.value)}
                className="w-full h-[30px] pl-7 pr-2.5 rounded-md border border-slate-200 dark:border-slate-700 text-xs bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 outline-none focus:border-blue-500"
              />
            </div>
          </div>

          <label className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer shrink-0">
            <input
              type="checkbox"
              checked={showShifts}
              onChange={e => setShowShifts(e.target.checked)}
              className="cursor-pointer"
            />
            <span className="font-medium">Show Daily Shifts</span>
          </label>
        </div>

        {/* Compact Category Filter Pills */}
        <div className="flex items-center gap-1.5 flex-wrap pt-1.5 border-t border-slate-100 dark:border-slate-800">
          {[
            { id: 'all', label: 'All' },
            { id: 'memory', label: 'Private Notes', count: (userMemories || []).length },
            { id: 'holiday', label: 'Holidays', count: (holidays || []).length },
            { id: 'festival', label: 'Festivals' },
            { id: 'project', label: 'Projects Due', count: (projects || []).filter(p => p.deadline && p.status !== 'completed').length },
            { id: 'birthday', label: 'Birthdays', count: (computedBirthdays || []).length },
            { id: 'anniversary', label: 'Anniversaries', count: (computedAnniversaries || []).length },
            { id: 'leave', label: 'Leaves' },
            { id: 'task', label: 'Tasks Due' },
            { id: 'meeting', label: 'Events' }
          ].map(tab => {
            const isActive = eventTypeFilter === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setEventTypeFilter(tab.id)}
                className={`py-1 px-2 rounded-md text-[11px] transition-colors cursor-pointer flex items-center gap-1 ${
                  isActive
                    ? 'bg-blue-600 text-white font-bold'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-medium hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                <span>{tab.label}</span>
                {tab.count !== undefined && tab.count > 0 && (
                  <span className={`text-[10px] font-bold ${isActive ? 'text-blue-100' : 'text-slate-400'}`}>
                    ({tab.count})
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Slim Upcoming Celebrations & Inline Legend */}
      {upcomingCelebrations.length > 0 && (
        <div className="bg-orange-50/60 dark:bg-orange-950/20 border border-orange-200 dark:border-orange-900/50 rounded-lg py-1.5 px-3 flex items-center gap-2 flex-wrap text-xs">
          <span className="font-bold text-orange-900 dark:text-orange-300 shrink-0">
            🎉 Upcoming ({upcomingCelebrations.length}):
          </span>
          <span className="text-slate-700 dark:text-slate-300">
            {upcomingCelebrations.slice(0, 4).map(c => `${c.type === 'birthday' ? '🎂' : '🌟'} ${c.name} (${c.badge})`).join(' • ')}
            {upcomingCelebrations.length > 4 ? ` +${upcomingCelebrations.length - 4} more` : ''}
          </span>
        </div>
      )}

      <div className="flex items-center gap-4 px-1 text-[11px] text-slate-500 dark:text-slate-400 flex-wrap">
        <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-red-500" /> Holiday</span>
        <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-amber-500" /> Festival</span>
        <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-blue-500" /> Event</span>
        <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-purple-500" /> Private Note</span>
        <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-orange-500" /> Celebration</span>
      </div>

      {/* Calendar Viewport */}
      <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-[18px] shadow-sm dark:shadow-md">
        
        {/* Calendar Nav Bar (< > today, Month Year, month/week/day/list switcher) */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between mb-4 gap-3">
          {/* Top/Left Row: Navigation Controls & Month Year Display */}
          <div className="flex items-center justify-between sm:justify-start gap-2 flex-wrap">
            <div className="flex rounded-lg border border-slate-300 dark:border-slate-700 overflow-hidden bg-white dark:bg-slate-800">
              <button
                onClick={handlePrevMonth}
                className="py-1.5 px-3 bg-white dark:bg-slate-800 border-none border-r border-slate-300 dark:border-slate-700 cursor-pointer text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors"
                title="Previous Month"
              >
                <ChevronLeft size={16} />
              </button>
              <button
                onClick={handleNextMonth}
                className="py-1.5 px-3 bg-white dark:bg-slate-800 border-none cursor-pointer text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors"
                title="Next Month"
              >
                <ChevronRight size={16} />
              </button>
            </div>

            <button
              onClick={handleToday}
              className="py-1.5 px-3 sm:px-3.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-xs sm:text-[13px] font-semibold cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors"
            >
              Today
            </button>

            {/* Current Month & Year Display */}
            <div className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-slate-100 ml-auto sm:ml-3">
              {monthNames[month]} {year}
            </div>
          </div>

          {/* View Switcher (month, week, day, list) */}
          <div className="flex bg-slate-100 dark:bg-slate-800 p-0.5 rounded-lg border border-slate-200 dark:border-slate-700 w-full sm:w-auto">
            {['month', 'week', 'day', 'list'].map(view => (
              <button
                key={view}
                onClick={() => setCurrentView(view)}
                className={`flex-1 sm:flex-initial py-1 px-3 sm:px-3.5 rounded-md border-none text-[12px] sm:text-[12.5px] font-bold cursor-pointer transition-all capitalize text-center ${
                  currentView === view
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                {view}
              </button>
            ))}
          </div>
        </div>

        {/* Responsive Horizontal Container for Month and Week Views */}
        {(currentView === 'month' || currentView === 'week') && (
          <div className="flex flex-col gap-1">
            <div className="xl:hidden px-1 pt-1 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
              <span>👉 Swipe horizontally for all 7 days</span>
              <button
                type="button"
                onClick={() => setCurrentView('list')}
                className="text-blue-600 dark:text-blue-400 font-bold underline bg-transparent border-none cursor-pointer p-0"
              >
                Switch to List View
              </button>
            </div>
            <div className="overflow-x-auto -mx-3 sm:mx-0 px-3 sm:px-0 pb-2">
              <div className="min-w-[720px] xl:min-w-0">
                {/* Days of Week Header */}
                <div className="grid grid-cols-7 border-b border-slate-200 dark:border-slate-800 pb-2 text-center text-[13px] font-bold text-slate-600 dark:text-slate-300">
                  {DAYS_OF_WEEK.map(day => (
                    <div key={day}>{day}</div>
                  ))}
                </div>

        {/* Month Calendar Grid */}
        {currentView === 'month' && (
          <div className="grid grid-cols-7 border-l border-t border-slate-100 dark:border-slate-800">
            {calendarDays.map((day, idx) => {
              const isHolidayDay = day.events?.some(ev => 
                ev.isHoliday ||
                ev.type?.toLowerCase().includes('holiday') || 
                ev.title?.toLowerCase().includes('holiday') ||
                ev._id?.startsWith('hol_')
              );
              const isToday = day.dateStr === todayStr;
              const privateNotesCount = day.events.filter(e => e.isPrivateMemory).length;

              return (
                <div
                  key={idx}
                  onClick={() => handleOpenDateMemory(day.dateStr)}
                  className={`min-h-[105px] p-1.5 px-2 relative transition-all cursor-pointer group hover:bg-blue-50/25 dark:hover:bg-blue-900/10 ${
                    isHolidayDay
                      ? 'border-r-[1.5px] border-b-[1.5px] border-red-300 dark:border-red-900/60 bg-red-50/50 dark:bg-red-950/20'
                      : `border-r border-b border-slate-100 dark:border-slate-800 ${
                          day.isCurrentMonth
                            ? 'bg-white dark:bg-slate-900'
                            : 'bg-slate-50/60 dark:bg-slate-950/60'
                        }`
                  }`}
                  title="Click on any date to write private memory / view daily schedule"
                >
                  {/* Day Number, Tags & Quick Add Pin */}
                  <div className="flex items-center justify-between mb-1">
                    <div className="flex items-center gap-1 flex-wrap">
                      {isHolidayDay && (
                        <span className="text-[9px] font-extrabold text-red-500 bg-red-100 dark:bg-[#451a1a] py-0.5 px-1.5 rounded tracking-wide">
                          🏖️ OFF
                        </span>
                      )}
                      {isToday && (
                        <span className="text-[9px] font-extrabold text-blue-700 dark:text-blue-300 bg-blue-100 dark:bg-blue-900/60 py-0.5 px-1.5 rounded tracking-wide">
                          TODAY
                        </span>
                      )}
                      {privateNotesCount > 0 && (
                        <span className="text-[9px] font-extrabold text-purple-700 dark:text-purple-300 bg-purple-100 dark:bg-purple-900/50 py-0.5 px-1.5 rounded tracking-wide flex items-center gap-0.5">
                          📌 {privateNotesCount}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1">
                      {/* Hover Quick Add Indicators */}
                      <div className="opacity-0 group-hover:opacity-100 flex items-center gap-1 transition-opacity">
                        {canAddPublicEvent && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedEventDate(day.dateStr);
                              setIsAddEventOpen(true);
                            }}
                            className="text-[9.5px] font-bold text-blue-600 dark:text-sky-300 bg-blue-50 dark:bg-blue-950/80 hover:bg-blue-100 px-1 py-0.5 rounded border border-blue-200 dark:border-blue-900 cursor-pointer"
                            title={`Schedule public event for ${day.dateStr}`}
                          >
                            +Event
                          </button>
                        )}
                        <span className="text-[9.5px] font-bold text-purple-600 dark:text-purple-300 bg-purple-50 dark:bg-purple-950/80 px-1 py-0.5 rounded border border-purple-200 dark:border-purple-900">
                          +Note
                        </span>
                      </div>
                      <span className={`text-[12.5px] font-bold flex items-center justify-center rounded-full ${
                        isToday
                          ? 'w-[22px] h-[22px] text-blue-400 bg-blue-50 dark:bg-blue-900/40 border border-blue-300 dark:border-blue-500'
                          : isHolidayDay
                          ? 'text-red-400'
                          : day.isCurrentMonth
                          ? 'text-slate-900 dark:text-slate-50'
                          : 'text-slate-300 dark:text-slate-600'
                      }`}>
                        {day.dayNum}
                      </span>
                    </div>
                  </div>

                  {/* Event & Note Pills */}
                  <div className="flex flex-col gap-0.5">
                    {day.events.slice(0, 3).map((ev, evIdx) => {
                      const isEvHoliday = ev.isHoliday || ev.type?.toLowerCase().includes('holiday') || ev.title?.toLowerCase().includes('holiday') || ev._id?.startsWith('hol_');
                      const isEvPrivate = ev.isPrivateMemory;

                      return (
                        <div
                          key={ev._id ? `${ev._id}_${evIdx}` : `cal_ev_${evIdx}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (isEvPrivate) {
                              handleOpenDateMemory(ev.date);
                            } else {
                              setSelectedEvent(ev);
                            }
                          }}
                          className={`py-0.5 px-1.5 rounded text-[11px] font-bold cursor-pointer truncate shadow-2xs dark:shadow-[0_1px_3px_rgba(0,0,0,0.3)] transition-all ${
                            isEvHoliday
                              ? 'bg-red-100/90 dark:bg-[#451a1a] text-red-700 dark:text-red-300 border-l-[3px] border-red-600 font-extrabold'
                              : ev.isFestival
                              ? 'bg-amber-100/90 dark:bg-[#45301a] text-amber-800 dark:text-amber-200 border-l-[3px] border-amber-600 font-extrabold'
                              : isEvPrivate
                              ? 'bg-purple-100/80 dark:bg-purple-950/40 text-purple-800 dark:text-purple-300 border-l-[3px] border-purple-500'
                              : 'dark:bg-slate-800 dark:text-slate-100'
                          }`}
                          style={(!isEvHoliday && !ev.isFestival && !isEvPrivate) ? {
                            backgroundColor: isDark ? undefined : (ev.bgColor || '#eff6ff'),
                            color: isDark ? undefined : (ev.color || '#2563eb'),
                            borderLeft: `3px solid ${ev.color || '#2563eb'}`
                          } : undefined}
                          title={`${ev.title} (${ev.time || 'All Day'})`}
                        >
                          {ev.title}
                        </div>
                      );
                    })}
                    {day.events.length > 3 && (
                      <div
                        onClick={(e) => {
                          e.stopPropagation();
                          setCurrentDate(new Date(day.dateStr));
                          setCurrentView('day');
                        }}
                        className="text-[10px] text-blue-600 dark:text-blue-400 font-bold cursor-pointer py-0.5 px-1 rounded bg-blue-50 dark:bg-blue-950/60 text-center hover:bg-blue-100 dark:hover:bg-blue-900/40"
                        title="Click to view all events for this day"
                      >
                        +{day.events.length - 3} more...
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Week View */}
        {currentView === 'week' && (
          <div className="grid grid-cols-7 border-l border-t border-slate-100 dark:border-slate-800 mt-3">
            {calendarDays.slice(0, 7).map((day, idx) => (
              <div
                key={idx}
                onClick={() => handleOpenDateMemory(day.dateStr)}
                className="min-h-[260px] border-r border-b border-slate-100 dark:border-slate-800 p-2.5 bg-white dark:bg-slate-900 cursor-pointer hover:bg-slate-50/50 dark:hover:bg-slate-800/40 transition-colors"
              >
                <div className="flex items-center justify-between mb-2">
                  <div className="text-[13px] font-extrabold text-slate-900 dark:text-slate-100">
                    {DAYS_OF_WEEK[idx]} ({day.dateStr})
                  </div>
                  <span className="text-[10px] text-blue-600 dark:text-blue-400 font-bold bg-blue-50 dark:bg-slate-800 px-1 rounded">
                    +Note
                  </span>
                </div>
                <div className="flex flex-col gap-1.5">
                  {day.events.map((ev, evIdx) => (
                    <div
                      key={ev._id ? `${ev._id}_${evIdx}` : `week_ev_${evIdx}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (ev.isPrivateMemory) {
                          handleOpenDateMemory(ev.date);
                        } else {
                          setSelectedEvent(ev);
                        }
                      }}
                      className="p-1.5 px-2 rounded-md text-[11.5px] font-bold cursor-pointer shadow-xs dark:bg-slate-800 dark:text-slate-100"
                      style={isDark ? {
                        borderLeft: `3px solid ${ev.color || '#3b82f6'}`
                      } : {
                        backgroundColor: ev.bgColor,
                        color: ev.color,
                        borderLeft: `3px solid ${ev.color}`
                      }}
                    >
                      <div>{ev.title}</div>
                      <div className="text-[10.5px] opacity-80 mt-0.5">{ev.time}</div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
              </div>
            </div>
          </div>
        )}

        {/* Day View */}
        {currentView === 'day' && (
          <div className="mt-4 flex flex-col gap-3">
            <div className="p-3.5 px-[18px] bg-slate-50 dark:bg-slate-800/60 rounded-lg border border-slate-200 dark:border-slate-700 flex items-center justify-between flex-wrap gap-2">
              <div className="font-bold text-sm text-slate-900 dark:text-slate-100">
                Events for {currentDate.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}
              </div>
              <button
                onClick={() => handleOpenDateMemory(getLocalDateString(currentDate))}
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded bg-purple-600 text-white text-xs font-bold cursor-pointer hover:bg-purple-700 transition-colors"
              >
                <Lock size={11} />
                <span>+ Add Note for this Day</span>
              </button>
            </div>
            {filteredEvents.filter(e => e.date === getLocalDateString(currentDate) || e.isRecurring).length > 0 ? (
              filteredEvents.filter(e => e.date === getLocalDateString(currentDate) || e.isRecurring).map((ev, evIdx) => (
                <div
                  key={ev._id ? `${ev._id}_${evIdx}` : `day_ev_${evIdx}`}
                  onClick={() => {
                    if (ev.isPrivateMemory) {
                      handleOpenDateMemory(ev.date);
                    } else {
                      setSelectedEvent(ev);
                    }
                  }}
                  className="p-3.5 sm:p-4 rounded-[10px] border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col sm:flex-row sm:items-center justify-between gap-3 cursor-pointer hover:border-blue-400 dark:hover:border-blue-500 transition-colors"
                >
                  <div className="flex items-center gap-3.5">
                    <div
                      className="py-2 px-3 rounded-lg font-extrabold text-[13px] dark:bg-slate-800 dark:text-slate-100"
                      style={!isDark ? {
                        backgroundColor: ev.bgColor,
                        color: ev.color
                      } : undefined}
                    >
                      {ev.time}
                    </div>
                    <div>
                      <div className="text-[15px] font-bold text-slate-900 dark:text-slate-100">{ev.title}</div>
                      <div className="text-[12.5px] text-slate-500 dark:text-slate-400 mt-0.5">
                        {ev.type} • {ev.location || 'Personal Planner'}
                      </div>
                    </div>
                  </div>
                  <span
                    className="py-1 px-2.5 rounded-md text-xs font-bold dark:bg-slate-800 dark:text-slate-200"
                    style={!isDark ? {
                      backgroundColor: ev.bgColor,
                      color: ev.color
                    } : undefined}
                  >
                    {ev.type}
                  </span>
                </div>
              ))
            ) : (
              <div className="text-center py-10 text-slate-400">
                <CalendarIcon size={32} className="mx-auto mb-2 opacity-50" />
                <div className="text-[13.5px]">No events scheduled for this day</div>
                <button
                  onClick={() => handleOpenDateMemory(getLocalDateString(currentDate))}
                  className="mt-3 px-3.5 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-bold cursor-pointer hover:bg-blue-700"
                >
                  + Add First Note / Task
                </button>
              </div>
            )}
          </div>
        )}

        {/* List View */}
        {currentView === 'list' && (
          <div className="mt-4 flex flex-col gap-2.5">
            {filteredEvents.map((ev, evIdx) => (
              <div
                key={ev._id ? `${ev._id}_${evIdx}` : `list_ev_${evIdx}`}
                onClick={() => {
                  if (ev.isPrivateMemory) {
                    handleOpenDateMemory(ev.date);
                  } else {
                    setSelectedEvent(ev);
                  }
                }}
                className="py-3 px-3.5 sm:px-4 rounded-[10px] border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 cursor-pointer hover:border-blue-400 dark:hover:border-blue-500 transition-colors"
              >
                <div className="flex items-center gap-3">
                  <div
                    className="py-2 px-3 rounded-lg font-extrabold text-xs text-center min-w-[90px] dark:bg-slate-800 dark:text-slate-100"
                    style={!isDark ? {
                      backgroundColor: ev.bgColor,
                      color: ev.color
                    } : undefined}
                  >
                    {ev.date}
                  </div>
                  <div>
                    <div className="text-sm font-bold text-slate-900 dark:text-slate-100">
                      {ev.title}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      {ev.time} • {ev.type} • {ev.location || 'Calendar Record'}
                    </div>
                  </div>
                </div>

                <span
                  className="py-1 px-2.5 rounded-md text-[11.5px] font-bold dark:bg-slate-800 dark:text-slate-200"
                  style={!isDark ? {
                    backgroundColor: ev.bgColor,
                    color: ev.color
                  } : undefined}
                >
                  {ev.type}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Add Public Event Modal */}
      <AddEventModal
        isOpen={isAddEventOpen}
        initialDate={selectedEventDate}
        onClose={() => {
          setIsAddEventOpen(false);
          setSelectedEventDate('');
        }}
      />

      {/* Private Date Memory Modal (User Isolated) */}
      <DateMemoryModal
        isOpen={isDateMemoryOpen}
        onClose={() => setIsDateMemoryOpen(false)}
        selectedDate={selectedMemoryDate}
        currentUser={currentUser}
        dayEvents={filteredEvents.filter(e => e.date === selectedMemoryDate)}
      />

      {/* Event Detail Modal */}
      {selectedEvent && (
        <div className="fixed inset-0 bg-slate-900/65 backdrop-blur-xs flex items-center justify-center z-[1000] p-4 sm:p-5">
          <div className="bg-white dark:bg-slate-900 rounded-2xl w-full max-w-[480px] p-4 sm:p-6 shadow-2xl dark:shadow-[0_25px_50px_-12px_rgba(0,0,0,0.7)] border border-slate-200 dark:border-slate-800">
            <div className="flex items-center justify-between mb-4">
              <span
                className="py-1 px-2.5 rounded-md text-xs font-bold"
                style={{
                  backgroundColor: isDark ? '#1e293b' : selectedEvent.bgColor,
                  color: isDark ? '#38bdf8' : selectedEvent.color
                }}
              >
                {selectedEvent.type}
              </span>
              <button
                onClick={() => setSelectedEvent(null)}
                className="bg-transparent border-none text-slate-500 dark:text-slate-300 hover:text-slate-700 dark:hover:text-slate-100 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <h3 className="text-lg font-extrabold text-slate-900 dark:text-slate-100 mb-3">
              {selectedEvent.title}
            </h3>

            {/* Employee Profile Preview for Birthdays & Anniversaries */}
            {(selectedEvent.type === 'Birthday' || selectedEvent.type === 'Work Anniversary') && selectedEvent.employeeName && (
              <div
                className="flex items-center gap-3 p-3 px-3.5 rounded-[10px] mb-4 border border-slate-200 dark:border-slate-700"
                style={{
                  backgroundColor: isDark ? '#1e293b' : selectedEvent.bgColor,
                  borderColor: isDark ? '#334155' : `${selectedEvent.color}30`
                }}
              >
                <img
                  src={selectedEvent.employeeAvatar || 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=100'}
                  alt={selectedEvent.employeeName}
                  className="w-[42px] h-[42px] rounded-full object-cover"
                  style={{ border: `2px solid ${selectedEvent.color}` }}
                />
                <div className="flex-1">
                  <div className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    {selectedEvent.employeeName}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    {selectedEvent.employeeRole || 'Colleague'}
                  </div>
                </div>
                <span
                  className="text-[11.5px] font-bold bg-white dark:bg-slate-900 py-1 px-2 rounded-md shadow-xs"
                  style={{ color: isDark ? '#38bdf8' : selectedEvent.color }}
                >
                  {selectedEvent.type === 'Work Anniversary' ? `${selectedEvent.serviceYearsText || '1st'} Year Milestone` : 'Birthday'}
                </span>
              </div>
            )}

            <div className="flex flex-col gap-2 text-[13px] text-slate-600 dark:text-slate-300 mb-4">
              <div className="flex items-center gap-2">
                <CalendarIcon size={16} className="text-sky-400" />
                <span>Date: <strong className="text-slate-900 dark:text-white">{selectedEvent.date}</strong></span>
              </div>
              <div className="flex items-center gap-2">
                <Clock size={16} className="text-sky-400" />
                <span>Time: {selectedEvent.time}</span>
              </div>
              <div className="flex items-center gap-2">
                <MapPin size={16} className="text-sky-400" />
                <span>Location: {selectedEvent.location}</span>
              </div>
              {(selectedEvent.createdByName || selectedEvent.createdBy) && (
                <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <User size={15} className="text-sky-400 shrink-0" />
                  <span>Created by: <strong className="text-slate-700 dark:text-slate-200">{selectedEvent.createdByName || selectedEvent.createdBy}</strong></span>
                </div>
              )}
              {selectedEvent.lastUpdatedBy && (
                <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <Clock size={15} className="text-amber-400 shrink-0" />
                  <span>Last updated by: <strong className="text-slate-700 dark:text-slate-200">{selectedEvent.lastUpdatedBy}</strong></span>
                </div>
              )}
              {selectedEvent.isRecurring && (
                <div className="flex items-center gap-2 text-green-400 font-semibold">
                  <Repeat size={15} />
                  <span>Annual Recurring Event (Automatically repeats every year)</span>
                </div>
              )}
            </div>

            {selectedEvent.description && (
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800 text-[13px] text-slate-700 dark:text-slate-300 leading-relaxed mb-[18px]">
                {selectedEvent.description}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 flex-wrap">
              {(!selectedEvent.isHoliday && !selectedEvent.type?.toLowerCase().includes('holiday') && selectedEvent.type !== 'Birthday' && selectedEvent.type !== 'Work Anniversary') && (isPrivileged || (currentUser && (selectedEvent.createdById === currentUser._id || selectedEvent.createdBy === currentUser._id || selectedEvent.createdBy === currentUser.employeeCode || selectedEvent.createdByName === currentUser.name))) && (
                <button
                  onClick={async () => {
                    const ok = await confirm({
                      title: 'Delete Company Event',
                      message: `Are you sure you want to permanently delete event "${selectedEvent.title || selectedEvent.eventName}"?`,
                      confirmText: 'Delete Event',
                      variant: 'danger'
                    });
                    if (ok) {
                      await deleteEvent(selectedEvent._id || selectedEvent.id);
                      setSelectedEvent(null);
                    }
                  }}
                  className="py-2 px-3.5 rounded-lg border border-red-300 dark:border-red-800 bg-red-50 hover:bg-red-100 dark:bg-red-950/40 text-red-600 dark:text-red-300 text-[12.5px] font-bold cursor-pointer flex items-center gap-1.5 transition-colors"
                >
                  <Trash2 size={14} /> Delete Event
                </button>
              )}
              {isPrivileged && (selectedEvent.isHoliday || selectedEvent.type?.toLowerCase().includes('holiday')) && (
                <button
                  onClick={handleCancelSelectedHoliday}
                  className="py-2 px-3.5 rounded-lg border border-red-300 dark:border-red-800 bg-red-50 hover:bg-red-100 dark:bg-red-950/40 text-red-600 dark:text-red-300 text-[12.5px] font-bold cursor-pointer flex items-center gap-1.5 transition-colors"
                >
                  <Trash2 size={14} /> Cancel Holiday (Revert Off)
                </button>
              )}
              {selectedEvent.type === 'Work Anniversary' && (
                <button
                  onClick={() => {
                    addToast(`🎉 Work Anniversary congratulations sent to ${selectedEvent.employeeName || 'Colleague'}!`, 'success');
                    setSelectedEvent(null);
                  }}
                  className="py-2 px-4 rounded-lg border-none bg-purple-600 hover:bg-purple-700 text-white text-[12.5px] font-bold cursor-pointer flex items-center gap-1.5 transition-colors"
                >
                  <Award size={14} /> Send Congratulations 🌟
                </button>
              )}
              {selectedEvent.type === 'Birthday' && (
                <button
                  onClick={() => {
                    addToast(`🎂 Birthday wishes sent to ${selectedEvent.employeeName || 'Colleague'}!`, 'success');
                    setSelectedEvent(null);
                  }}
                  className="py-2 px-4 rounded-lg border-none bg-amber-600 hover:bg-amber-700 text-white text-[12.5px] font-bold cursor-pointer flex items-center gap-1.5 transition-colors"
                >
                  <Heart size={14} /> Send Birthday Wishes 🎉
                </button>
              )}
              <button
                onClick={() => setSelectedEvent(null)}
                className="py-2 px-4 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-[12.5px] font-semibold cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-700"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
