import React, { useState, useEffect } from 'react';
import { Modal } from '../common/Modal';
import { useHR } from '../../context/HRContext';
import { useAuth } from '../../../../shared/context/AuthContext';
import {
  User,
  Briefcase,
  Eye,
  EyeOff,
  ShieldCheck,
  Plus,
  Check,
  ChevronRight,
  ChevronLeft,
  Wallet,
  Upload
} from 'lucide-react';
import {
  getRoles,
  getCustomDepartments,
  addCustomDepartment,
  getCustomDesignations,
  addCustomDesignation
} from '../../../../shared/services/roleManagementService';
import { getCompanySettings } from '../../../../shared/services/companySettingsService';
import { KEYS } from '../../../../shared/services/storageService';
import { API_BASE, getAuthHeaders } from '../../../../shared/config/apiConfig';
import {
  GRANULAR_PERMISSIONS_LIST,
  DEFAULT_MODULE_PERMISSIONS,
  isAdmin as checkIsAdmin,
  canCreateTargetRole
} from '../../../../shared/utils/permissionUtils';
import { getLocalDateString } from '../../../../shared/utils/timerUtils';
import { useToast } from '../../../../shared/context/ToastContext';
import { EmployeeCredentialsModal } from './EmployeeCredentialsModal';

const DEFAULT_DEPARTMENTS = [
  'IT & Software Development',
  'Digital Marketing',
  'UI/UX & Creative Design',
  'Content & SEO',
  'Sales & Client Servicing',
  'Human Resources',
  'Finance & Accounts',
  'Operations & Customer Support',
  'Management & Administration'
];

const DEFAULT_ROLES = [
  'Full Stack Developer',
  'Frontend Developer (React)',
  'Backend Developer (Node/Python)',
  'Mobile App Developer (Flutter/React Native)',
  'UI/UX Product Designer',
  'QA Automation & Testing Engineer',
  'DevOps & Cloud Engineer',
  'Technical Lead / Project Manager',
  'Development Team Lead (Dev TL)',
  'Digital Marketing Specialist',
  'Digital Marketing Lead / Manager',
  'Digital Marketing Team Lead (DM TL)',
  'SEO Specialist (On-Page/Off-Page)',
  'Social Media Strategist (SMM)',
  'PPC & Performance Marketer (Google/Meta Ads)',
  'Content Writer & Copywriter',
  'Graphic Designer & Brand Creator',
  'Video Editor & Motion Designer',
  'Lead Generation Specialist',
  'Client Servicing & Account Manager',
  'HR Specialist & Talent Recruiter',
  'HR Operations Manager',
  'Accountant / Finance Executive',
  'Operations & IT Support Executive',
  'General Manager',
  'Administrator'
];

const STEPS = [
  { id: 1, title: 'Basic & Login', icon: User },
  { id: 2, title: 'Role & Access', icon: Briefcase },
  { id: 3, title: 'Salary & KYC Docs', icon: Wallet }
];

export const AddEmployeeModal = ({ isOpen, onClose }) => {
  const { addEmployee = () => { }, employees = [], currentUser: hrUser = null } = useHR() || {};
  const { currentUser: authUser = null } = useAuth() || {};
  const currentUser = hrUser || authUser;
  const { addToast } = useToast();
  const [availableRoles] = useState(getRoles());
  const [activeStep, setActiveStep] = useState(1);
  const [showPassword, setShowPassword] = useState(false);
  const [createdCredentialsEmp, setCreatedCredentialsEmp] = useState(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [customDepartments, setCustomDepartments] = useState(() => getCustomDepartments(DEFAULT_DEPARTMENTS));
  const [showNewDeptInput, setShowNewDeptInput] = useState(false);
  const [newDeptInput, setNewDeptInput] = useState('');

  const [customRoles, setCustomRoles] = useState(() => getCustomDesignations(DEFAULT_ROLES));
  const [showNewRoleInput, setShowNewRoleInput] = useState(false);
  const [newRoleInput, setNewRoleInput] = useState('');
  const [showRoleDropdown, setShowRoleDropdown] = useState(false);

  const [preUploadedDocs, setPreUploadedDocs] = useState([]);
  const step3EnteredAtRef = React.useRef(0);

  const companySettings = getCompanySettings();
  const companyDefaultShift = `${companySettings.shiftStartTime || '10:00 AM'} - ${companySettings.shiftEndTime || '07:00 PM'}`;

  const getPrefixForTrack = (role) => {
    if (String(role || '').toLowerCase() === 'admin') return 'ADM';
    return 'EMP';
  };

  const getNextAvailableCode = (role = 'team_member', department = 'IT & Software Development') => {
    const prefix = getPrefixForTrack(role, department);
    const existingCodes = (employees || [])
      .map(e => String(e.employeeCode || e.employeeId || '').trim())
      .filter(Boolean);
    const prefixRegex = new RegExp(`^${prefix}-(\\d+)$`, 'i');
    const nums = [];
    existingCodes.forEach(code => {
      const m = code.match(prefixRegex);
      if (m) {
        const num = parseInt(m[1], 10);
        if (!isNaN(num)) nums.push(num);
      }
    });
    const normalNums = prefix === 'EMP' ? nums.filter(n => n < 900) : nums;
    const pool = normalNums.length > 0 ? normalNums : nums;
    const maxNum = pool.length > 0 ? Math.max(...pool) : 0;
    let counter = maxNum + 1;
    let nextCode = `${prefix}-${String(counter).padStart(3, '0')}`;
    while (existingCodes.some(c => c.toLowerCase() === nextCode.toLowerCase())) {
      counter++;
      nextCode = `${prefix}-${String(counter).padStart(3, '0')}`;
    }
    return nextCode;
  };

  const generateRandomPassword = () => {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!@#$';
    let res = 'Emp@';
    for (let i = 0; i < 4; i++) {
      res += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return res;
  };

  const buildInitialForm = () => {
    const live = getCompanySettings();
    const defShift = `${live.shiftStartTime || '10:00 AM'} - ${live.shiftEndTime || '07:00 PM'}`;
    return {
      name: '',
      employeeCode: '',
      email: '',
      password: 'emp123',
      role: '',
      systemRole: 'team_member',
      department: 'IT & Software Development',
      reportingToId: '',
      reportingToName: '',
      workMode: 'Office',
      shiftTiming: defShift,
      status: 'active',
      joiningDate: getLocalDateString(),
      dob: '',
      phone: '',
      gender: 'Male',
      bloodGroup: 'O+',
      address: '',
      emergencyContactName: '',
      emergencyContactRelation: 'Parent',
      emergencyContactPhone: '',
      permissions: { ...(DEFAULT_MODULE_PERMISSIONS.team_member || {}) },
      leaveBalance: { casual: 12, sick: 12, earned: 15, maternity: 0 },
      salaryBasis: 'monthly',
      startingSalary: '',
      annualCTC: '',
      bankName: '',
      accountNumber: '',
      ifsc: '',
      pan: '',
      aadhaar: '',
      upiId: '',
      avatar: '',
      customFields: []
    };
  };

  const [formData, setFormData] = useState(buildInitialForm);

  useEffect(() => {
    if (isOpen) {
      setActiveStep(1);
      step3EnteredAtRef.current = 0;
      const live = getCompanySettings();
      const defShift = `${live.shiftStartTime || '10:00 AM'} - ${live.shiftEndTime || '07:00 PM'}`;
      setFormData(prev => ({
        ...prev,
        password: prev.password || 'emp123',
        shiftTiming: prev.shiftTiming || defShift
      }));
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const existingCodes = new Set(
      (employees || []).map(e => String(e.employeeCode || e.employeeId || '').trim().toLowerCase()).filter(Boolean)
    );
    setFormData(prev => {
      const prevCode = String(prev.employeeCode || '').trim();
      const shouldRegen = !prevCode || existingCodes.has(prevCode.toLowerCase());
      if (!shouldRegen) return prev;
      return {
        ...prev,
        employeeCode: getNextAvailableCode(prev.systemRole || 'team_member', prev.department)
      };
    });
  }, [isOpen, employees]);

  const handleSystemRoleChange = (newRole) => {
    const defaultPerms = DEFAULT_MODULE_PERMISSIONS[newRole] || DEFAULT_MODULE_PERMISSIONS.team_member;
    const nextCode = getNextAvailableCode(newRole, formData.department);
    const autoRoleBySystem = {
      admin: 'Administrator',
      hr: 'HR Manager',
      team_leader: 'Team Leader'
    };
    setFormData(prev => {
      const curCode = String(prev.employeeCode || '').trim();
      const isAutoPattern = !curCode || /^(EMP|ADM|DEV|DM|HR|SLS|FIN)-\d+$/i.test(curCode);
      const curRoleTrim = String(prev.role || '').trim();
      const isAutoFilledRole = !curRoleTrim || ['Administrator', 'HR Manager', 'Team Leader'].includes(curRoleTrim);
      const nextRoleLabel = newRole === 'admin'
        ? 'Administrator'
        : (isAutoFilledRole ? (autoRoleBySystem[newRole] || '') : prev.role);
      return {
        ...prev,
        systemRole: newRole,
        role: nextRoleLabel,
        department: newRole === 'admin' ? 'Management & Administration' : (prev.department === 'Management & Administration' ? 'IT & Software Development' : prev.department),
        employeeCode: isAutoPattern ? nextCode : prev.employeeCode,
        permissions: { ...defaultPerms }
      };
    });
  };

  const handleTrackSelect = (deptName, forceRole = null) => {
    const nextRole = forceRole || (formData.systemRole === 'admin' ? 'team_member' : formData.systemRole);
    const nextCode = getNextAvailableCode(nextRole, deptName);
    const defaultPerms = DEFAULT_MODULE_PERMISSIONS[nextRole] || DEFAULT_MODULE_PERMISSIONS.team_member;
    setFormData(prev => {
      const curCode = String(prev.employeeCode || '').trim();
      const isAutoPattern = !curCode || /^(EMP|ADM|DEV|DM|HR|SLS|FIN)-\d+$/i.test(curCode);
      return {
        ...prev,
        systemRole: nextRole,
        department: deptName,
        role: forceRole === 'admin' ? 'Administrator' : (prev.role === 'Administrator' ? 'Full Stack Developer' : prev.role),
        employeeCode: isAutoPattern ? nextCode : prev.employeeCode,
        permissions: forceRole || prev.systemRole === 'admin' ? { ...defaultPerms } : prev.permissions
      };
    });
  };

  const handlePermissionToggle = (key) => {
    setFormData(prev => ({
      ...prev,
      permissions: {
        ...prev.permissions,
        [key]: !prev.permissions?.[key]
      }
    }));
  };

  const handleAddDepartment = () => {
    const trimmed = newDeptInput.trim();
    if (!trimmed) return;
    const updated = addCustomDepartment(trimmed, DEFAULT_DEPARTMENTS);
    setCustomDepartments(updated);
    handleTrackSelect(trimmed);
    setNewDeptInput('');
    setShowNewDeptInput(false);
    addToast(`New department "${trimmed}" saved!`, 'success');
  };

  const handleAddRole = () => {
    const trimmed = newRoleInput.trim();
    if (!trimmed) return;
    const updated = addCustomDesignation(trimmed, DEFAULT_ROLES);
    setCustomRoles(updated);
    setFormData(prev => ({ ...prev, role: trimmed }));
    setNewRoleInput('');
    setShowNewRoleInput(false);
    addToast(`New designation "${trimmed}" saved!`, 'success');
  };

  const handlePreDocAttach = async (docType, file) => {
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      addToast('Document size must be under 5 MB', 'error');
      return;
    }
    try {
      const fileDataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(new Error('Failed to read file'));
        reader.readAsDataURL(file);
      });
      setPreUploadedDocs(prev => [
        ...prev.filter(d => d.docType !== docType),
        {
          docType,
          fileName: file.name,
          mimeType: file.type || 'application/octet-stream',
          fileSize: file.size >= 1024 * 1024
            ? `${(file.size / (1024 * 1024)).toFixed(2)} MB`
            : `${Math.max(1, Math.round(file.size / 1024))} KB`,
          fileSizeBytes: file.size,
          fileDataUrl
        }
      ]);
    } catch (_) {
      addToast('Could not read file', 'error');
    }
  };

  const duplicateEmployee = (employees || []).find(e =>
    e.employeeCode?.toLowerCase() === formData.employeeCode?.trim().toLowerCase() ||
    e._id === formData.employeeCode?.trim() ||
    e.employeeId?.toLowerCase() === formData.employeeCode?.trim().toLowerCase()
  );

  const duplicateEmail = (employees || []).find(e =>
    e.email?.toLowerCase() === formData.email?.trim().toLowerCase()
  );

  const isCodeDuplicate = Boolean(duplicateEmployee);
  const isEmailDuplicate = Boolean(duplicateEmail);

  const computeSalaryBreakdown = (grossVal) => {
    const gross = Math.max(0, Number(grossVal) || 0);
    return {
      monthlyGross: gross,
      annualCTC: gross * 12,
      basic: gross,
      hra: 0,
      allowances: 0,
      bonus: 0,
      pf: 0,
      pt: 0,
      tds: 0,
      totalDeductions: 0,
      netSalary: gross,
      isDirectSalary: true
    };
  };

  const validateStep1 = () => {
    if (!formData.name.trim()) {
      addToast('Please enter Full Name.', 'error');
      setActiveStep(1);
      return false;
    }
    if (!formData.employeeCode.trim()) {
      addToast('Please enter or generate an Employee ID.', 'error');
      setActiveStep(1);
      return false;
    }
    if (isCodeDuplicate) {
      addToast(`Employee ID "${formData.employeeCode}" is already taken by ${duplicateEmployee.name}.`, 'error');
      setActiveStep(1);
      return false;
    }
    if (!formData.email.trim() || !formData.email.includes('@')) {
      addToast('Please enter a valid Work Email.', 'error');
      setActiveStep(1);
      return false;
    }
    if (isEmailDuplicate) {
      addToast(`Email "${formData.email}" is already registered with ${duplicateEmail.name}.`, 'error');
      setActiveStep(1);
      return false;
    }
    if (!formData.password.trim() || formData.password.trim().length < 4) {
      addToast('Login password must be at least 4 characters.', 'error');
      setActiveStep(1);
      return false;
    }
    return true;
  };

  const validateStep2 = () => {
    const resolvedRole = formData.role.trim() || (formData.systemRole === 'admin' ? 'Administrator' : '');
    if (!resolvedRole) {
      addToast('Please select or type a Role / Designation.', 'error');
      setActiveStep(2);
      return false;
    }
    const isActorAdmin = checkIsAdmin(currentUser);
    if (!isActorAdmin && (formData.systemRole === 'admin' || formData.role.toLowerCase().includes('admin') || formData.permissions?.allAccess)) {
      addToast('Only Administrators can register Admin accounts or grant Full Access.', 'error');
      setActiveStep(2);
      return false;
    }
    if (!canCreateTargetRole(currentUser, formData.systemRole)) {
      addToast('You cannot create a role higher than your own unless Admin grants "Create Higher Role" permission.', 'error');
      setActiveStep(2);
      return false;
    }
    return true;
  };

  const validateAll = () => {
    if (!validateStep1()) return false;
    if (!validateStep2()) return false;
    return true;
  };

  const handleNextStep = () => {
    if (activeStep === 1 && !validateStep1()) return;
    if (activeStep === 2 && !validateStep2()) return;
    setActiveStep(s => {
      const next = Math.min(3, s + 1);
      if (next === 3) step3EnteredAtRef.current = Date.now();
      return next;
    });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (activeStep < 3) {
      handleNextStep();
      return;
    }
    if (step3EnteredAtRef.current && Date.now() - step3EnteredAtRef.current < 400) {
      return;
    }
    if (!validateAll()) return;

    try {
      setIsSubmitting(true);
      const liveCompany = getCompanySettings();
      const liveDefaultShift = `${liveCompany.shiftStartTime || '10:00 AM'} - ${liveCompany.shiftEndTime || '07:00 PM'}`;
      const empCode = formData.employeeCode.trim().toUpperCase();
      const currentGross = formData.salaryBasis === 'annual'
        ? (formData.annualCTC !== '' ? Math.round(Number(formData.annualCTC) / 12) : 0)
        : (formData.startingSalary !== '' ? Number(formData.startingSalary) : 0);
      const salaryDetails = computeSalaryBreakdown(currentGross);

      try {
        const savedMap = JSON.parse(localStorage.getItem('EMS_SALARY_MAP') || '{}');
        savedMap[empCode] = salaryDetails;
        localStorage.setItem('EMS_SALARY_MAP', JSON.stringify(savedMap));
      } catch (_) { }

      const hasPreDocs = preUploadedDocs.length > 0;
      const created = await addEmployee({
        ...formData,
        name: formData.name.trim(),
        email: formData.email.trim(),
        role: formData.role.trim() || (formData.systemRole === 'admin' ? 'Administrator' : ''),
        employeeCode: empCode,
        onboardingStatus: (formData.systemRole === 'admin' || hasPreDocs) ? 'approved' : 'pending_documents',
        shiftTiming: formData.shiftTiming || liveDefaultShift,
        joiningDate: formData.joiningDate || getLocalDateString(),
        emergencyContact: {
          name: formData.emergencyContactName || '',
          relation: formData.emergencyContactRelation || 'Parent',
          phone: formData.emergencyContactPhone || ''
        },
        startingSalary: salaryDetails.monthlyGross,
        salary: salaryDetails,
        bankDetails: {
          bankName: formData.bankName || '',
          accountNumber: formData.accountNumber || '',
          ifsc: formData.ifsc || '',
          pan: formData.pan || '',
          aadhaar: formData.aadhaar || '',
          upiId: formData.upiId || ''
        },
        password: formData.password || 'emp12345',
        isAdmin: formData.systemRole === 'admin',
        isSuperAdmin: false,
        avatar: formData.avatar || `https://api.dicebear.com/7.x/avataaars/svg?seed=${encodeURIComponent(formData.name.trim())}`
      });

      if (hasPreDocs && created) {
        await Promise.allSettled(
          preUploadedDocs.map(docItem =>
            fetch(`${API_BASE}/documents`, {
              method: 'POST',
              headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
              body: JSON.stringify({
                title: `${formData.name.trim()} - ${docItem.docType}`,
                docType: docItem.docType,
                employeeId: String(created?._id || ''),
                employeeCode: empCode,
                employeeName: formData.name.trim(),
                department: formData.department,
                fileName: docItem.fileName,
                mimeType: docItem.mimeType,
                fileSize: docItem.fileSize,
                fileSizeBytes: docItem.fileSizeBytes,
                fileDataUrl: docItem.fileDataUrl,
                status: 'verified',
                isOnboarding: false
              })
            })
          )
        );
        setPreUploadedDocs([]);
      }

      // Post welcome message to #general if available
      try {
        const rawConvs = localStorage.getItem(KEYS.CONVERSATIONS);
        if (rawConvs) {
          const convs = JSON.parse(rawConvs);
          const genIdx = convs.findIndex(c => c.id === 'channel_general' || c.channelName === '#general');
          if (genIdx !== -1) {
            const timeStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
            const orgShort = liveCompany.shortName || liveCompany.companyName || 'Company';
            const welcomeMsg = {
              id: `msg_welcome_${Date.now()}`,
              conversationId: convs[genIdx].id,
              senderId: 'ADM-001',
              senderName: `${orgShort} Onboarding Bot`,
              senderAvatar: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=100',
              senderRole: 'System Bot',
              text: `🎉 Welcome ${formData.name.trim()}! Joining as ${formData.role.trim()} in ${formData.department}.`,
              attachments: [],
              timestamp: timeStr,
              createdAt: Date.now(),
              readBy: ['ADM-001']
            };
            convs[genIdx].messages.push(welcomeMsg);
            convs[genIdx].lastMessage = `Welcome ${formData.name.trim()} to the team!`;
            convs[genIdx].lastMessageTime = timeStr;
            localStorage.setItem(KEYS.CONVERSATIONS, JSON.stringify(convs));
            window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: KEYS.CONVERSATIONS } }));
            fetch(`${API_BASE}/conversations/channel_general/messages`, {
              method: 'POST',
              headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
              body: JSON.stringify(welcomeMsg)
            }).catch(() => { });
          }
        }
      } catch (_) { }

      setCreatedCredentialsEmp({
        _id: created?._id,
        name: formData.name.trim(),
        employeeCode: empCode,
        email: formData.email.trim(),
        password: formData.password || 'emp12345',
        role: formData.role.trim() || 'Associate',
        systemRole: formData.systemRole || 'team_member',
        department: formData.department || 'General Operations',
        shiftTiming: formData.shiftTiming || liveDefaultShift,
        avatar: formData.avatar || `https://api.dicebear.com/7.x/avataaars/svg?seed=${encodeURIComponent(formData.name.trim())}`
      });

      setFormData(buildInitialForm());
      setActiveStep(1);
    } catch (err) {
      addToast(err?.message || 'Failed to register employee. Please check fields and try again.', 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  const currentGross = formData.salaryBasis === 'annual'
    ? (formData.annualCTC !== '' ? Math.round(Number(formData.annualCTC) / 12) : 0)
    : (formData.startingSalary !== '' ? Number(formData.startingSalary) : 0);
  const breakdown = computeSalaryBreakdown(currentGross);
  const annualAmount = currentGross * 12;

  return (
    <>
      <Modal
        isOpen={isOpen}
        onClose={onClose}
        title="Add New Employee"
        subtitle="3 simple steps to register employee, generate track ID & password, and configure access."
        maxWidth="760px"
      >
        {/* Clean 3-Step Navigation Bar */}
        <div className="grid grid-cols-3 gap-2 mb-4 bg-slate-100 dark:bg-slate-800/70 p-1.5 rounded-xl border border-slate-200 dark:border-slate-700">
          {STEPS.map((step) => {
            const Icon = step.icon;
            const isActive = activeStep === step.id;
            const isDone = activeStep > step.id;
            return (
              <button
                key={step.id}
                type="button"
                onClick={() => {
                  if (step.id > 1 && !validateStep1()) return;
                  if (step.id > 2 && !validateStep2()) return;
                  if (step.id === 3) step3EnteredAtRef.current = Date.now();
                  setActiveStep(step.id);
                }}
                className={`flex items-center justify-center gap-1.5 py-2 px-2 rounded-lg text-xs font-bold border-0 cursor-pointer transition-all ${isActive
                    ? 'bg-blue-600 text-white shadow-sm'
                    : isDone
                      ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                      : 'bg-transparent text-slate-600 dark:text-slate-300 hover:bg-white/60 dark:hover:bg-slate-800'
                  }`}
              >
                {isDone ? <Check size={13} /> : <Icon size={13} />}
                <span className="truncate">{step.id}. {step.title}</span>
              </button>
            );
          })}
        </div>

        <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4 max-h-[68vh] overflow-y-auto pr-1">
          {/* STEP 1: BASIC & LOGIN */}
          {activeStep === 1 && (
            <div className="flex flex-col gap-3.5">
              {checkIsAdmin(currentUser) && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    Account Type *
                  </label>
                  <div className="grid grid-cols-2 gap-2 bg-slate-100 dark:bg-slate-800/70 p-1 rounded-lg border border-slate-200 dark:border-slate-700">
                    <button
                      type="button"
                      onClick={() => handleTrackSelect(formData.department === 'Management & Administration' ? 'IT & Software Development' : formData.department, 'team_member')}
                      className={`py-2 px-3 rounded-md text-xs font-bold border-0 cursor-pointer transition-all ${
                        formData.systemRole !== 'admin'
                          ? 'bg-white dark:bg-slate-700 text-blue-600 dark:text-blue-400 shadow-sm'
                          : 'bg-transparent text-slate-600 dark:text-slate-300 hover:text-slate-900'
                      }`}
                    >
                      👤 Employee (EMP ID)
                    </button>
                    <button
                      type="button"
                      onClick={() => handleTrackSelect('Management & Administration', 'admin')}
                      className={`py-2 px-3 rounded-md text-xs font-bold border-0 cursor-pointer transition-all ${
                        formData.systemRole === 'admin'
                          ? 'bg-white dark:bg-slate-700 text-amber-600 dark:text-amber-400 shadow-sm'
                          : 'bg-transparent text-slate-600 dark:text-slate-300 hover:text-slate-900'
                      }`}
                    >
                      👑 Administrator (ADM ID)
                    </button>
                  </div>
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Full Name *
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. Aditi Rao"
                    value={formData.name}
                    onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                    className="filter-input w-full h-10 pl-3"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className={`text-xs font-semibold ${isCodeDuplicate ? 'text-red-600' : 'text-slate-700 dark:text-slate-300'}`}>
                      Employee ID *
                    </label>
                    <button
                      type="button"
                      onClick={() => setFormData(prev => ({ ...prev, employeeCode: getNextAvailableCode(prev.systemRole, prev.department) }))}
                      className="bg-transparent border-0 text-blue-600 text-[11px] font-bold cursor-pointer p-0"
                    >
                      ⚡ Auto ID
                    </button>
                  </div>
                  <input
                    type="text"
                    value={formData.employeeCode}
                    onChange={(e) => setFormData({ ...formData, employeeCode: e.target.value })}
                    className={`filter-input w-full h-10 pl-3 font-bold ${isCodeDuplicate ? 'bg-red-50 border-red-500 text-red-600' : ''}`}
                  />
                  {isCodeDuplicate && (
                    <div className="text-[11px] text-red-600 mt-1">Already assigned to {duplicateEmployee.name}</div>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className={`block text-xs font-semibold mb-1 ${isEmailDuplicate ? 'text-red-600' : 'text-slate-700 dark:text-slate-300'}`}>
                    Work Email (Login ID) *
                  </label>
                  <input
                    type="email"
                    placeholder="name@company.com"
                    value={formData.email}
                    onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                    className={`filter-input w-full h-10 pl-3 ${isEmailDuplicate ? 'border-red-500 bg-red-50' : ''}`}
                  />
                  {isEmailDuplicate && (
                    <div className="text-[11px] text-red-600 mt-1">Already used by {duplicateEmail.name}</div>
                  )}
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Login Password *
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        const p = generateRandomPassword();
                        setFormData(prev => ({ ...prev, password: p }));
                      }}
                      className="bg-transparent border-0 text-blue-600 text-[11px] font-bold cursor-pointer p-0"
                    >
                      🔄 Generate
                    </button>
                  </div>
                  <div className="relative">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      value={formData.password}
                      onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                      className="filter-input w-full h-10 pl-3 pr-9 font-semibold"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute right-2.5 top-[11px] bg-transparent border-0 cursor-pointer text-slate-400"
                    >
                      {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">Department *</label>
                    <button
                      type="button"
                      onClick={() => setShowNewDeptInput(!showNewDeptInput)}
                      className="bg-transparent border-0 text-blue-600 text-[11px] font-bold cursor-pointer p-0 flex items-center gap-0.5"
                    >
                      <Plus size={12} /> {showNewDeptInput ? 'Cancel' : 'New Dept'}
                    </button>
                  </div>
                  {showNewDeptInput ? (
                    <div className="flex gap-1.5">
                      <input
                        type="text"
                        placeholder="New department name"
                        value={newDeptInput}
                        onChange={(e) => setNewDeptInput(e.target.value)}
                        className="filter-input flex-1 h-10 pl-3"
                        autoFocus
                      />
                      <button type="button" onClick={handleAddDepartment} className="px-3 rounded-lg bg-blue-600 text-white border-0 text-xs font-bold cursor-pointer">
                        Add
                      </button>
                    </div>
                  ) : (
                    <select
                      value={formData.department}
                      onChange={(e) => handleTrackSelect(e.target.value)}
                      className="filter-select w-full h-10"
                    >
                      {customDepartments.map(d => <option key={d} value={d}>{d}</option>)}
                    </select>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Joining Date *
                  </label>
                  <input
                    type="date"
                    value={formData.joiningDate}
                    onChange={(e) => setFormData({ ...formData, joiningDate: e.target.value })}
                    className="filter-input w-full h-10 pl-3"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Work Mode</label>
                  <select value={formData.workMode} onChange={(e) => setFormData({ ...formData, workMode: e.target.value })} className="filter-select w-full h-10">
                    <option value="Office">🏢 Office</option>
                    <option value="Remote">🏡 Remote</option>
                    <option value="Hybrid">🔄 Hybrid</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Work Shift</label>
                  <select value={formData.shiftTiming || companyDefaultShift} onChange={(e) => setFormData({ ...formData, shiftTiming: e.target.value })} className="filter-select w-full h-10">
                    <option value={companyDefaultShift}>⭐ {companyDefaultShift} (Default)</option>
                    <option value="10:00 AM - 07:00 PM">10:00 AM - 07:00 PM</option>
                    <option value="09:00 AM - 06:00 PM">09:00 AM - 06:00 PM</option>
                    <option value="02:00 PM - 11:00 PM">02:00 PM - 11:00 PM</option>
                    <option value="08:00 PM - 05:00 AM">08:00 PM - 05:00 AM</option>
                    <option value="Flexible Shift">Flexible Hours</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Status</label>
                  <select value={formData.status} onChange={(e) => setFormData({ ...formData, status: e.target.value })} className="filter-select w-full h-10">
                    <option value="active">Active</option>
                    <option value="probation">Probation</option>
                    <option value="contract">Contract</option>
                  </select>
                </div>
              </div>
            </div>
          )}

          {/* STEP 2: ROLE & ACCESS */}
          {activeStep === 2 && (
            <div className="flex flex-col gap-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">Role / Designation *</label>
                    <button
                      type="button"
                      onClick={() => setShowNewRoleInput(!showNewRoleInput)}
                      className="bg-transparent border-0 text-blue-600 text-[11px] font-bold cursor-pointer p-0 flex items-center gap-0.5"
                    >
                      <Plus size={12} /> {showNewRoleInput ? 'Cancel' : 'New Role'}
                    </button>
                  </div>
                  {showNewRoleInput ? (
                    <div className="flex gap-1.5">
                      <input
                        type="text"
                        placeholder="e.g. SEO Executive"
                        value={newRoleInput}
                        onChange={(e) => setNewRoleInput(e.target.value)}
                        className="filter-input flex-1 h-10 pl-3"
                        autoFocus
                      />
                      <button type="button" onClick={handleAddRole} className="px-3 rounded-lg bg-blue-600 text-white border-0 text-xs font-bold cursor-pointer">
                        Add
                      </button>
                    </div>
                  ) : (
                    <div className="relative">
                      <div className="relative flex items-center">
                        <input
                          type="text"
                          placeholder="Select or type designation (e.g. Web Developer)"
                          value={formData.role}
                          onFocus={() => setShowRoleDropdown(true)}
                          onBlur={() => setTimeout(() => setShowRoleDropdown(false), 160)}
                          onChange={(e) => {
                            const val = e.target.value;
                            setShowRoleDropdown(true);
                            const lower = val.toLowerCase();
                            const isTlRole = lower.includes('team lead') || /\btl\b/.test(lower) || lower.includes('technical lead') || lower.includes('marketing lead');
                            setFormData(prev => {
                              const shouldPromoteToTL = isTlRole && prev.systemRole === 'team_member' && canCreateTargetRole(currentUser, 'team_leader');
                              return {
                                ...prev,
                                role: val,
                                ...(shouldPromoteToTL ? {
                                  systemRole: 'team_leader',
                                  permissions: { ...(DEFAULT_MODULE_PERMISSIONS.team_leader || {}) }
                                } : {})
                              };
                            });
                          }}
                          className="filter-input w-full h-10 pl-3 pr-8"
                        />
                        <button
                          type="button"
                          onMouseDown={(e) => {
                            e.preventDefault();
                            setShowRoleDropdown(prev => !prev);
                          }}
                          className="absolute right-2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 bg-transparent border-0 cursor-pointer text-xs px-1"
                          tabIndex={-1}
                          title="Toggle designations"
                        >
                          ▾
                        </button>
                      </div>
                      {showRoleDropdown && (() => {
                        const commonRoles = [
                          'Web Developer',
                          'Full Stack Developer',
                          'Frontend Developer',
                          'Backend Developer',
                          'UI/UX Designer',
                          'Digital Marketing Executive',
                          'SEO Executive',
                          'Content Writer',
                          'Sales Executive',
                          'Business Development',
                          'Team Leader',
                          'Project Manager',
                          'HR Executive',
                          'HR Manager',
                          'Administrator'
                        ];
                        const allOptions = Array.from(new Set([
                          ...customRoles,
                          ...commonRoles,
                          ...availableRoles.map(r => r.name)
                        ].filter(Boolean)));
                        const q = (formData.role || '').trim().toLowerCase();
                        const filtered = q ? allOptions.filter(r => r.toLowerCase().includes(q)) : allOptions;
                        const exactMatch = allOptions.some(r => r.toLowerCase() === q);

                        return (
                          <div className="absolute z-50 left-0 right-0 mt-1 max-h-52 overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 shadow-lg py-1">
                            {filtered.map((roleName) => (
                              <button
                                key={roleName}
                                type="button"
                                onMouseDown={(e) => {
                                  e.preventDefault();
                                  const lower = roleName.toLowerCase();
                                  const isTlRole = lower.includes('team lead') || /\btl\b/.test(lower) || lower.includes('technical lead') || lower.includes('marketing lead');
                                  setFormData(prev => {
                                    const shouldPromoteToTL = isTlRole && prev.systemRole === 'team_member' && canCreateTargetRole(currentUser, 'team_leader');
                                    return {
                                      ...prev,
                                      role: roleName,
                                      ...(shouldPromoteToTL ? {
                                        systemRole: 'team_leader',
                                        permissions: { ...(DEFAULT_MODULE_PERMISSIONS.team_leader || {}) }
                                      } : {})
                                    };
                                  });
                                  setShowRoleDropdown(false);
                                }}
                                className={`w-full text-left px-3 py-2 text-xs font-medium flex items-center justify-between border-0 cursor-pointer transition-colors ${
                                  formData.role === roleName
                                    ? 'bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 font-bold'
                                    : 'bg-transparent text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700/60'
                                }`}
                              >
                                <span>{roleName}</span>
                                {formData.role === roleName && <span className="text-blue-600 text-[11px]">✓</span>}
                              </button>
                            ))}
                            {q && !exactMatch && (
                              <button
                                type="button"
                                onMouseDown={(e) => {
                                  e.preventDefault();
                                  setShowRoleDropdown(false);
                                }}
                                className="w-full text-left px-3 py-2 text-xs font-semibold text-blue-600 dark:text-blue-400 bg-blue-50/50 dark:bg-blue-950/30 hover:bg-blue-100/70 border-0 border-t border-slate-100 dark:border-slate-700 cursor-pointer"
                              >
                                + Use custom role: &quot;{formData.role.trim()}&quot;
                              </button>
                            )}
                          </div>
                        );
                      })()}
                    </div>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    System Authority Level *
                  </label>
                  <select
                    value={formData.systemRole}
                    onChange={(e) => handleSystemRoleChange(e.target.value)}
                    className="filter-select w-full h-10 font-bold text-blue-600"
                  >
                    {canCreateTargetRole(currentUser, 'team_member') && (
                      <option value="team_member">👤 Team Member (Own Workspace & Tasks)</option>
                    )}
                    {canCreateTargetRole(currentUser, 'team_leader') && (
                      <option value="team_leader">🚀 Team Leader (Team Management & Delegation)</option>
                    )}
                    {canCreateTargetRole(currentUser, 'hr') && (
                      <option value="hr">💼 HR Manager (Workforce, Leaves & Attendance)</option>
                    )}
                    {canCreateTargetRole(currentUser, 'admin') && (
                      <option value="admin">👑 Administrator (Full Master Control)</option>
                    )}
                  </select>
                  {!checkIsAdmin(currentUser) && !currentUser?.permissions?.createHigherRole && (
                    <div className="text-[10.5px] text-slate-500 mt-1">
                      Higher roles than yours are locked unless Admin grants &quot;Create Higher Role&quot;.
                    </div>
                  )}
                </div>
              </div>

              {formData.systemRole !== 'admin' && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Reporting To (Team Lead / Manager)
                  </label>
                  <select
                    value={formData.reportingToId || ''}
                    onChange={(e) => {
                      const selId = e.target.value;
                      const leadEmp = (employees || []).find(emp => String(emp._id || emp.employeeCode) === String(selId));
                      setFormData(prev => ({
                        ...prev,
                        reportingToId: selId,
                        reportingToName: leadEmp ? leadEmp.name : ''
                      }));
                    }}
                    className="filter-select w-full h-10"
                  >
                    <option value="">🏢 Department Auto-Match / Admin Direct</option>
                    {(employees || [])
                      .filter(emp => {
                        const sr = String(emp.systemRole || '').toLowerCase();
                        const r = String(emp.role || '').toLowerCase();
                        return sr === 'team_leader' || sr === 'admin' || sr === 'hr' || r.includes('lead') || /\btl\b/.test(r);
                      })
                      .map(emp => (
                        <option key={emp._id || emp.employeeCode} value={emp._id || emp.employeeCode}>
                          {String(emp.systemRole || '').toLowerCase() === 'team_leader' ? '🚀' : '👤'} {emp.name} ({emp.role || emp.systemRole} • {emp.department || 'General'})
                        </option>
                      ))}
                  </select>
                  <div className="text-[10.5px] text-slate-500 mt-1">
                    Team Lead (Dev TL / DM TL) apne department ya direct reporting team ke tasks, live operations &amp; leaves manage kar sakte hain.
                  </div>
                </div>
              )}

              <div className="bg-slate-50 dark:bg-slate-800/60 border border-blue-200 dark:border-slate-700 rounded-xl p-3">
                <div className="flex items-center justify-between mb-2.5 flex-wrap gap-2">
                  <div className="flex items-center gap-2">
                    <ShieldCheck size={16} className="text-blue-600" />
                    <span className="text-xs font-extrabold text-slate-800 dark:text-slate-100">
                      Module Permissions ({Object.values(formData.permissions || {}).filter(Boolean).length} / {GRANULAR_PERMISSIONS_LIST.length})
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setFormData(prev => ({
                      ...prev,
                      permissions: { ...(DEFAULT_MODULE_PERMISSIONS[prev.systemRole] || DEFAULT_MODULE_PERMISSIONS.team_member) }
                    }))}
                    className="text-[11px] font-bold text-blue-600 bg-transparent border-0 cursor-pointer p-0"
                  >
                    Reset to Role Default
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                  {GRANULAR_PERMISSIONS_LIST.filter(perm => (
                    perm.adminOnlyToggle
                      ? (checkIsAdmin(currentUser) && formData.systemRole === 'admin')
                      : true
                  )).map((perm) => {
                    const isChecked = Boolean(formData.permissions?.[perm.key]);
                    return (
                      <div
                        key={perm.key}
                        onClick={() => handlePermissionToggle(perm.key)}
                        className={`flex items-center justify-between py-1.5 px-2.5 rounded-lg cursor-pointer select-none border text-[11.5px] font-semibold transition-colors ${isChecked
                            ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/40 text-blue-800 dark:text-blue-200'
                            : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                          }`}
                        title={perm.desc}
                      >
                        <span className="truncate">{perm.icon} {perm.label}</span>
                        <div className={`w-7 h-4 rounded-full relative transition-colors shrink-0 ml-1 ${isChecked ? 'bg-blue-600' : 'bg-slate-300'}`}>
                          <div className={`w-3 h-3 rounded-full bg-white absolute top-0.5 transition-[left] ${isChecked ? 'left-3.5' : 'left-0.5'}`} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* STEP 3: PERSONAL, SALARY & KYC DOCS (ALL OPTIONAL) */}
          {activeStep === 3 && (
            <div className="flex flex-col gap-3.5">
              {/* Onboarding Docs Upload */}
              <div className="bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 rounded-xl p-3">
                <div className="flex items-center justify-between flex-wrap gap-1 mb-2">
                  <span className="text-xs font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                    <Upload size={13} className="text-blue-600" />
                    Onboarding Documents (Optional)
                  </span>
                  <span className="text-[10.5px] text-slate-500">
                    {preUploadedDocs.length > 0
                      ? '✓ Docs attached — employee enters CRM directly on login'
                      : 'Skip to require document upload on first login'}
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {['Passport Size Photo', 'Aadhaar Card', 'PAN Card', 'Graduation / Higher Qualification Marksheet', 'Resume / CV'].map((docType) => {
                    const attached = preUploadedDocs.find(d => d.docType === docType);
                    return (
                      <label
                        key={docType}
                        className={`flex items-center justify-between gap-1.5 px-2.5 py-2 rounded-lg border text-[11px] font-semibold cursor-pointer transition-colors ${attached
                            ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-300 text-emerald-700'
                            : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50'
                          }`}
                      >
                        <span className="truncate">{attached ? `✓ ${attached.fileName}` : `+ ${docType}`}</span>
                        <input
                          type="file"
                          accept=".pdf,.png,.jpg,.jpeg,.webp"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) handlePreDocAttach(docType, f);
                            e.target.value = '';
                          }}
                        />
                      </label>
                    );
                  })}
                </div>
              </div>

              {/* Salary & Package */}
              <div className="bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 rounded-xl p-3 flex flex-col gap-2.5">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <span className="text-xs font-extrabold text-slate-800 dark:text-slate-100">💰 Salary Package (Optional)</span>
                  <div className="flex bg-slate-200 dark:bg-slate-700 rounded-lg p-0.5 gap-0.5">
                    <button
                      type="button"
                      onClick={() => setFormData(prev => ({ ...prev, salaryBasis: 'monthly' }))}
                      className={`py-1 px-2.5 rounded-md border-0 text-[11px] font-bold cursor-pointer ${formData.salaryBasis !== 'annual' ? 'bg-blue-600 text-white' : 'bg-transparent text-slate-600 dark:text-slate-300'}`}
                    >
                      Monthly
                    </button>
                    <button
                      type="button"
                      onClick={() => setFormData(prev => ({ ...prev, salaryBasis: 'annual' }))}
                      className={`py-1 px-2.5 rounded-md border-0 text-[11px] font-bold cursor-pointer ${formData.salaryBasis === 'annual' ? 'bg-blue-600 text-white' : 'bg-transparent text-slate-600 dark:text-slate-300'}`}
                    >
                      Annual CTC
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <input
                      type="number"
                      min="0"
                      placeholder={formData.salaryBasis === 'annual' ? 'Annual CTC (₹)' : 'Monthly Salary (₹)'}
                      value={formData.salaryBasis === 'annual' ? formData.annualCTC : formData.startingSalary}
                      onChange={(e) => {
                        const valStr = e.target.value;
                        const num = valStr === '' ? '' : Number(valStr);
                        if (formData.salaryBasis === 'annual') {
                          setFormData(prev => ({ ...prev, annualCTC: valStr, startingSalary: num !== '' ? Math.round(num / 12) : '' }));
                        } else {
                          setFormData(prev => ({ ...prev, startingSalary: valStr, annualCTC: num !== '' ? num * 12 : '' }));
                        }
                      }}
                      className="filter-input w-full h-10 pl-3 font-bold"
                    />
                  </div>
                  <div className="h-10 flex items-center justify-between px-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 text-xs font-bold text-emerald-800 dark:text-emerald-300">
                    <span>In-Hand: ₹{breakdown.netSalary.toLocaleString()}/mo</span>
                    <span>₹{annualAmount.toLocaleString()}/yr</span>
                  </div>
                </div>
              </div>

              {/* Personal & Contact (Optional) */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Phone</label>
                  <input type="tel" placeholder="+91 98765 43210" value={formData.phone} onChange={(e) => setFormData({ ...formData, phone: e.target.value })} className="filter-input w-full h-9 pl-3" />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Gender</label>
                  <select value={formData.gender} onChange={(e) => setFormData({ ...formData, gender: e.target.value })} className="filter-select w-full h-9">
                    <option value="Male">Male</option>
                    <option value="Female">Female</option>
                    <option value="Other">Other</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Date of Birth</label>
                  <input type="date" value={formData.dob} onChange={(e) => setFormData({ ...formData, dob: e.target.value })} className="filter-input w-full h-9 pl-3" />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Bank Name</label>
                  <input type="text" placeholder="e.g. HDFC Bank" value={formData.bankName} onChange={(e) => setFormData({ ...formData, bankName: e.target.value })} className="filter-input w-full h-9 pl-3" />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Account No.</label>
                  <input type="text" placeholder="Account number" value={formData.accountNumber} onChange={(e) => setFormData({ ...formData, accountNumber: e.target.value })} className="filter-input w-full h-9 pl-3" />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">IFSC / UPI</label>
                  <input type="text" placeholder="IFSC or UPI ID" value={formData.ifsc} onChange={(e) => setFormData({ ...formData, ifsc: e.target.value })} className="filter-input w-full h-9 pl-3" />
                </div>
              </div>
            </div>
          )}

          {/* Footer Navigation & Submit */}
          <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-700">
            <div>
              {activeStep > 1 ? (
                <button
                  type="button"
                  onClick={() => setActiveStep(s => Math.max(1, s - 1))}
                  className="btn btn-outline inline-flex items-center gap-1"
                  disabled={isSubmitting}
                >
                  <ChevronLeft size={14} /> Back
                </button>
              ) : (
                <button type="button" onClick={onClose} className="btn btn-outline" disabled={isSubmitting}>
                  Cancel
                </button>
              )}
            </div>

            <div className="flex items-center gap-2">
              {activeStep < 3 ? (
                <button
                  type="button"
                  onClick={handleNextStep}
                  className="btn btn-primary inline-flex items-center gap-1"
                  disabled={isSubmitting}
                >
                  Next <ChevronRight size={14} />
                </button>
              ) : (
                <button
                  type="submit"
                  className={`btn btn-primary ${isCodeDuplicate || isEmailDuplicate ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'}`}
                  disabled={isSubmitting || isCodeDuplicate || isEmailDuplicate}
                >
                  {isSubmitting ? 'Registering...' : 'Register Employee'}
                </button>
              )}
            </div>
          </div>
        </form>
      </Modal>

      {createdCredentialsEmp && (
        <EmployeeCredentialsModal
          isOpen={Boolean(createdCredentialsEmp)}
          employee={createdCredentialsEmp}
          onClose={() => {
            setCreatedCredentialsEmp(null);
            onClose();
          }}
        />
      )}
    </>
  );
};

export default AddEmployeeModal;
