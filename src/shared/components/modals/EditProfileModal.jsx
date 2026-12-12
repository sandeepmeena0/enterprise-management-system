import React, { useState, useEffect } from 'react';
import {
  X,
  User,
  Mail,
  Briefcase,
  Phone,
  Building,
  Camera,
  Check,
  Sparkles,
  ShieldCheck,
  Lock,
  Award,
  Key,
  Plus,
  Trash2
} from 'lucide-react';
import { useHR } from '../../../modules/hr/context/HRContext';
import { useAuth } from '../../context/AuthContext';
import { useCRM } from '../../context/CRMContext';
import { useToast } from '../../context/ToastContext';
import { getRoles, getCustomDesignations, canUserAssignRole, recordPromotion } from '../../services/roleManagementService';
import { getCompanySettings } from '../../services/companySettingsService';
import { getLocalDateString } from '../../utils/timerUtils';
import { fileToCompressedDataUrl } from '../../utils/imageCompression';
import { ChangePasswordModal } from './ChangePasswordModal';
import { useModalUX } from '../../hooks/useModalUX';
import { DEFAULT_MODULE_PERMISSIONS } from '../../utils/permissionUtils';

const PRESET_AVATARS = [
  'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=100&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=100&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=100&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1500648767791-00dcc994a43e?w=100&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1517841905240-472988babdf9?w=100&auto=format&fit=crop&q=80'
];

export const EditProfileModal = ({ isOpen, onClose, employee = null }) => {
  const { handleBackdropClick, handleCardClick } = useModalUX({ onClose, isOpen });

  const { currentUser: authUser = null, setCurrentUser: setAuthCurrentUser = () => { } } = useAuth() || {};
  const { currentUser: hrUser = null, updateEmployee = () => { }, employees = [] } = useHR() || {};
  const currentUser = authUser || hrUser;
  const { updateUserProfile = async () => { } } = useCRM() || {};
  const { addToast = () => { } } = useToast() || {};

  const targetEmp = employee || currentUser;
  const isEditingOther = employee && employee._id !== currentUser?._id;

  const companySettings = getCompanySettings();
  const companyDefaultShift = `${companySettings.shiftStartTime || '10:00 AM'} - ${companySettings.shiftEndTime || '07:00 PM'}`;

  const [availableRoles, setAvailableRoles] = useState(getRoles());
  const [showRoleDropdown, setShowRoleDropdown] = useState(false);
  const [formData, setFormData] = useState({
    name: '',
    role: '',
    department: '',
    reportingTo: '',
    reportingToName: '',
    email: '',
    phone: '',
    dob: '',
    joiningDate: '',
    avatar: '',
    bio: '',
    workingMode: 'Office',
    employeeCode: 'EMP-001',
    systemRole: 'team_member',
    address: '',
    bloodGroup: '',
    shiftTiming: companyDefaultShift,
    emergencyContactName: '',
    emergencyContactRelation: 'Parent',
    emergencyContactPhone: '',
    bankName: '',
    accountNumber: '',
    ifsc: '',
    pan: '',
    aadhaar: '',
    upiId: '',
    customFields: []
  });

  const [submitting, setSubmitting] = useState(false);
  const [customAvatarUrl, setCustomAvatarUrl] = useState('');
  const [showUrlInput, setShowUrlInput] = useState(false);
  const [isChangePassOpen, setIsChangePassOpen] = useState(false);

  // Custom Fields state for dynamic properties
  const [newFieldKey, setNewFieldKey] = useState('');
  const [newFieldValue, setNewFieldValue] = useState('');
  const [showAddField, setShowAddField] = useState(false);

  // Employee Credential Change Request State (Requires Admin Approval)
  const [showRequestModal, setShowRequestModal] = useState(false);
  const [requestField, setRequestField] = useState('email'); // 'email' | 'name'
  const [requestedValue, setRequestedValue] = useState('');
  const [requestReason, setRequestReason] = useState('');
  const [isSubmittingRequest, setIsSubmittingRequest] = useState(false);

  // Determine Actor Privileges
  const actorRole = (currentUser?.role || '').toLowerCase();
  const isActorAdmin = currentUser?.isAdmin || actorRole.includes('admin') || currentUser?.systemRole === 'admin';
  const isActorHR = actorRole.includes('hr') || actorRole.includes('human resources') || currentUser?.systemRole === 'hr';
  const canEditRole = isActorAdmin || isActorHR;

  const handleSendCredentialRequest = (e) => {
    e.preventDefault();
    if (!requestedValue.trim()) {
      addToast?.('Please enter the requested new value.', 'error');
      return;
    }
    setIsSubmittingRequest(true);
    try {
      const existing = JSON.parse(localStorage.getItem('EMS_PROFILE_UPDATE_REQUESTS') || '[]');
      const newReq = {
        id: `req_${Date.now()}`,
        employeeId: targetEmp?._id || currentUser?._id,
        employeeCode: targetEmp?.employeeCode || currentUser?.employeeCode || 'EMP-001',
        employeeName: targetEmp?.name || currentUser?.name,
        field: requestField,
        currentValue: requestField === 'email' ? (targetEmp?.email || currentUser?.email) : (targetEmp?.name || currentUser?.name),
        requestedValue: requestedValue.trim(),
        reason: requestReason.trim() || 'Official credential update request',
        status: 'pending',
        requestedAt: new Date().toISOString()
      };
      existing.unshift(newReq);
      localStorage.setItem('EMS_PROFILE_UPDATE_REQUESTS', JSON.stringify(existing));
      window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: 'ems_profile_requests' } }));
      addToast?.('Credential update request submitted to Admin for approval! 📬', 'success');
      setShowRequestModal(false);
      setRequestedValue('');
      setRequestReason('');
    } catch (err) {
      console.error(err);
      addToast?.('Failed to submit request', 'error');
    } finally {
      setIsSubmittingRequest(false);
    }
  };

  // Sync form data whenever targetEmp or modal open state changes
  useEffect(() => {
    if (targetEmp) {
      const settings = getCompanySettings();
      const defaultShift = `${settings.shiftStartTime || '10:00 AM'} - ${settings.shiftEndTime || '07:00 PM'}`;
      setFormData({
        name: targetEmp.name || 'Employee',
        role: targetEmp.role || 'Senior Specialist',
        department: targetEmp.department || 'IT & Software Development',
        reportingTo: targetEmp.reportingTo || '',
        reportingToName: targetEmp.reportingToName || '',
        email: targetEmp.email || 'employee@company.com',
        phone: targetEmp.phone || '',
        dob: targetEmp.dob || '',
        joiningDate: targetEmp.joiningDate || '',
        avatar: targetEmp.avatar || PRESET_AVATARS[0],
        bio: targetEmp.bio || 'Core member contributing across sprint deliveries.',
        workingMode: targetEmp.workingMode || localStorage.getItem('ems_working_mode') || 'Office',
        employeeCode: targetEmp.employeeCode || targetEmp._id || 'EMP-001',
        systemRole: targetEmp.systemRole || (targetEmp.isAdmin ? 'admin' : 'team_member'),
        address: targetEmp.address || '',
        bloodGroup: targetEmp.bloodGroup || '',
        shiftTiming: targetEmp.shiftTiming || defaultShift,
        emergencyContactName: targetEmp.emergencyContact?.name || targetEmp.emergencyContactName || '',
        emergencyContactRelation: targetEmp.emergencyContact?.relation || targetEmp.emergencyContactRelation || 'Parent',
        emergencyContactPhone: targetEmp.emergencyContact?.phone || targetEmp.emergencyContactPhone || '',
        bankName: targetEmp.bankDetails?.bankName || targetEmp.bankName || '',
        accountNumber: targetEmp.bankDetails?.accountNumber || targetEmp.accountNumber || '',
        ifsc: targetEmp.bankDetails?.ifsc || targetEmp.ifsc || '',
        pan: targetEmp.bankDetails?.pan || targetEmp.pan || '',
        aadhaar: targetEmp.bankDetails?.aadhaar || targetEmp.aadhaar || '',
        upiId: targetEmp.bankDetails?.upiId || targetEmp.upiId || '',
        customFields: targetEmp.customFields || []
      });
      setCustomAvatarUrl(targetEmp.avatar || '');
      setAvailableRoles(getRoles());
    }
  }, [targetEmp, isOpen]);

  if (!isOpen) return null;

  const handleChange = (field, value) => {
    setFormData(prev => ({ ...prev, [field]: value }));
  };

  const handleAddCustomField = () => {
    if (!newFieldKey.trim()) return;
    const updated = [...(formData.customFields || []), { key: newFieldKey.trim(), value: newFieldValue.trim() }];
    setFormData(prev => ({ ...prev, customFields: updated }));
    setNewFieldKey('');
    setNewFieldValue('');
    setShowAddField(false);
  };

  const handleRemoveCustomField = (index) => {
    const updated = (formData.customFields || []).filter((_, i) => i !== index);
    setFormData(prev => ({ ...prev, customFields: updated }));
  };

  const handleCustomFieldChange = (index, val) => {
    const updated = [...(formData.customFields || [])];
    updated[index] = { ...updated[index], value: val };
    setFormData(prev => ({ ...prev, customFields: updated }));
  };

  // Handle local image file upload (Base64) with auto-compression
  const handleFileUpload = async (e) => {
    const file = e.target.files?.[0];
    if (file) {
      if (file.size > 5 * 1024 * 1024) {
        addToast?.('File size exceeds 5MB limit. Please choose a smaller image.', 'error');
        return;
      }
      try {
        const base64Data = await fileToCompressedDataUrl(file, { maxWidth: 240, maxHeight: 240, quality: 0.75 });
        handleChange('avatar', base64Data);
      } catch (err) {
        console.warn('Avatar compression failed, falling back to FileReader:', err);
        const reader = new FileReader();
        reader.onloadend = () => {
          const base64Data = reader.result;
          handleChange('avatar', base64Data);
        };
        reader.readAsDataURL(file);
      }
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();

    // Security Check: HR cannot promote/assign Admin
    if (canEditRole && !isActorAdmin && formData.role.toLowerCase().includes('admin')) {
      addToast('Security Restriction: HR Managers cannot create or assign Admin accounts. Only Super Admin has this privilege.', 'error');
      return;
    }

    setSubmitting(true);
    try {
      const isRoleChanged = (targetEmp?.role && targetEmp.role !== formData.role) || (targetEmp?.systemRole && targetEmp.systemRole !== formData.systemRole);
      let derivedSystemRole = isActorAdmin ? (formData.systemRole || targetEmp?.systemRole || 'team_member') : (targetEmp?.systemRole || 'team_member');
      if (!isActorAdmin && isRoleChanged && formData.role) {
        const lower = formData.role.toLowerCase();
        if (lower.includes('hr') || lower.includes('human resource')) derivedSystemRole = 'hr';
        else if (lower.includes('leader') || lower.includes('lead') || lower.includes('manager')) derivedSystemRole = 'team_leader';
      }
      const nextIsAdmin = derivedSystemRole === 'admin';
      const updatedPermissions = (isActorAdmin && derivedSystemRole !== targetEmp?.systemRole)
        ? {
            ...(DEFAULT_MODULE_PERMISSIONS[derivedSystemRole] || DEFAULT_MODULE_PERMISSIONS.team_member),
            auditMessages: Boolean(targetEmp?.permissions?.auditMessages)
          }
        : targetEmp?.permissions;
      const payload = {
        ...(targetEmp || {}),
        ...formData,
        employeeCode: String(formData.employeeCode || targetEmp?.employeeCode || '').trim().toUpperCase(),
        isAdmin: nextIsAdmin,
        ...(nextIsAdmin ? { onboardingStatus: 'approved' } : {}),
        ...(updatedPermissions ? { permissions: updatedPermissions } : {}),
        emergencyContact: {
          name: formData.emergencyContactName || '',
          relation: formData.emergencyContactRelation || 'Parent',
          phone: formData.emergencyContactPhone || ''
        },
        bankDetails: {
          bankName: formData.bankName || '',
          accountNumber: formData.accountNumber || '',
          ifsc: formData.ifsc || '',
          pan: formData.pan || '',
          aadhaar: formData.aadhaar || '',
          upiId: formData.upiId || ''
        },
        aadhaar: formData.aadhaar || '',
        upiId: formData.upiId || '',
        systemRole: derivedSystemRole
      };

      if (targetEmp?._id) {
        const oldCode = String(targetEmp.employeeCode || '').trim().toUpperCase();
        const newCode = String(payload.employeeCode || '').trim().toUpperCase();
        if (oldCode && newCode && oldCode !== newCode && typeof localStorage !== 'undefined') {
          try {
            const salaryMap = JSON.parse(localStorage.getItem('EMS_SALARY_MAP') || '{}');
            if (salaryMap[oldCode] && !salaryMap[newCode]) {
              salaryMap[newCode] = salaryMap[oldCode];
              delete salaryMap[oldCode];
              localStorage.setItem('EMS_SALARY_MAP', JSON.stringify(salaryMap));
            }
          } catch (_) {}
        }
        await updateEmployee(targetEmp._id, payload);
      } else {
        await updateUserProfile(payload);
      }

      // If user is editing their own active profile, sync Auth session immediately
      if (!employee || employee._id === currentUser?._id || targetEmp?.isCurrentUser || targetEmp?._id === authUser?._id) {
        const updatedAuthUser = { ...(authUser || currentUser), ...payload, isCurrentUser: true };
        setAuthCurrentUser?.(updatedAuthUser);
        localStorage.setItem('ems_auth_session', JSON.stringify(updatedAuthUser));
        window.dispatchEvent(new CustomEvent('hrms_storage_change', { detail: { key: 'ems_auth_session' } }));
      }

      // If role was modified by Admin/HR, log into official Promotion history
      if (isRoleChanged && targetEmp) {
        recordPromotion({
          employeeId: targetEmp._id,
          employeeName: formData.name,
          employeeCode: targetEmp.employeeCode || 'EMP',
          employeeAvatar: formData.avatar,
          previousRole: targetEmp.role,
          newRole: formData.role,
          previousDepartment: targetEmp.department,
          newDepartment: formData.department,
          effectiveDate: getLocalDateString(),
          promotedBy: currentUser?.employeeCode
            ? `${currentUser.name || 'Admin'} (${currentUser.employeeCode})`
            : (currentUser?.name || (isActorAdmin ? 'Administrator' : 'HR Manager')),
          promotedById: currentUser?._id ? String(currentUser._id) : '',
          promotedByCode: currentUser?.employeeCode || '',
          reason: 'Role Updated via Profile Management'
        });
      }

      addToast?.(
        `Profile & designation for ${formData.name} (${formData.role}) updated successfully! 🎉`,
        'success'
      );

      onClose();
    } catch (err) {
      console.error(err);
      addToast?.('Failed to save profile', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-slate-950/65 backdrop-blur-xs flex items-center justify-center z-[1000] p-3 sm:p-5 animate-fade-in" onClick={handleBackdropClick}>
      <div className="popup-spring bg-white dark:bg-slate-900 rounded-2xl w-full max-w-[560px] max-h-[92vh] sm:max-h-[88vh] overflow-hidden shadow-2xl border border-slate-200 dark:border-slate-800 flex flex-col" onClick={handleCardClick}>
        {/* Header */}
        <div className="shrink-0 px-6 py-5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between bg-slate-50 dark:bg-slate-800/60 rounded-t-2xl">
          <div>
            <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100 m-0">
              Edit Employee Profile
            </h2>
            <p className="text-[12.5px] text-slate-500 dark:text-slate-400 m-0 mt-1">
              Update your photo, designation, and bio — updates immediately across all screens!
            </p>
          </div>
          <button
            onClick={onClose}
            className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg w-8 h-8 flex items-center justify-center text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer transition-colors"
          >
            <X size={16} />
          </button>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} className="p-6 flex-1 overflow-y-auto flex flex-col gap-[18px]">
          {/* Avatar selection */}
          <div className="bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80 rounded-xl p-4">
            <label className="block text-[13px] font-bold text-slate-800 dark:text-slate-200 mb-2.5">
              📸 Profile Picture & Avatar
            </label>

            <div className="flex items-center gap-4 flex-wrap">
              <div className="relative">
                <img
                  src={formData.avatar || PRESET_AVATARS[0]}
                  alt="Selected Avatar"
                  className="w-16 h-16 rounded-[14px] object-cover border-[3px] border-blue-600 shadow-md shadow-blue-600/20"
                />
              </div>

              <div className="flex flex-col gap-2 flex-1 min-w-[200px]">
                {/* File Upload Button */}
                <div className="flex gap-2 items-center">
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-[7px] text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer shadow-xs hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors">
                    <Camera size={14} className="text-blue-600 dark:text-blue-400" />
                    Upload from Device
                    <input
                      type="file"
                      accept="image/*"
                      onChange={handleFileUpload}
                      className="hidden"
                    />
                  </label>

                  <button
                    type="button"
                    onClick={() => setShowUrlInput(!showUrlInput)}
                    className="bg-transparent border-0 text-blue-600 dark:text-blue-400 text-xs font-semibold cursor-pointer hover:underline"
                  >
                    {showUrlInput ? 'Hide URL' : 'Paste URL'}
                  </button>
                </div>

                {showUrlInput && (
                  <div className="flex gap-1.5">
                    <input
                      type="url"
                      placeholder="https://example.com/photo.jpg"
                      value={customAvatarUrl}
                      onChange={(e) => setCustomAvatarUrl(e.target.value)}
                      className="flex-1 px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-slate-100 outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        if (customAvatarUrl) handleChange('avatar', customAvatarUrl);
                      }}
                      className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white border-0 rounded-md text-xs font-semibold cursor-pointer transition-colors"
                    >
                      Apply
                    </button>
                  </div>
                )}

                {/* Preset Avatars */}
                <div className="flex items-center gap-2">
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">Presets:</span>
                  <div className="flex gap-1.5">
                    {PRESET_AVATARS.map((av, idx) => (
                      <img
                        key={idx}
                        src={av}
                        alt={`Avatar ${idx}`}
                        onClick={() => handleChange('avatar', av)}
                        className={`w-[30px] h-[30px] rounded-lg object-cover cursor-pointer transition-all ${formData.avatar === av
                            ? 'border-2 border-blue-600 opacity-100 scale-110'
                            : 'border border-transparent opacity-65 scale-100 hover:opacity-100'
                          }`}
                      />
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Name & Designation */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-[13px] font-semibold text-slate-700 dark:text-slate-300">
                  Full Name *
                </label>
                {!isActorAdmin && (
                  <button
                    type="button"
                    onClick={() => {
                      setRequestField('name');
                      setRequestedValue('');
                      setRequestReason('');
                      setShowRequestModal(true);
                    }}
                    className="bg-transparent border-0 text-blue-600 dark:text-blue-400 text-[11px] font-bold cursor-pointer p-0 hover:underline"
                  >
                    ✏️ Request Change
                  </button>
                )}
              </div>
              <input
                type="text"
                required
                disabled={!isActorAdmin}
                value={formData.name}
                onChange={e => handleChange('name', e.target.value)}
                className={`w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-[13.5px] outline-none font-semibold ${isActorAdmin
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:border-blue-600'
                    : 'bg-slate-50 dark:bg-slate-800/50 text-slate-500 dark:text-slate-400 cursor-not-allowed'
                  }`}
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-[13px] font-semibold text-slate-700 dark:text-slate-300">
                  Designation / Role *
                </label>
                {!canEditRole && (
                  <span className="text-[10.5px] text-slate-500 dark:text-slate-400 font-semibold">
                    🔒 Read-only
                  </span>
                )}
              </div>

              {canEditRole ? (
                <div className="relative">
                  <div className="relative flex items-center">
                    <input
                      type="text"
                      required
                      value={formData.role}
                      onFocus={() => setShowRoleDropdown(true)}
                      onBlur={() => setTimeout(() => setShowRoleDropdown(false), 160)}
                      onChange={e => {
                        handleChange('role', e.target.value);
                        setShowRoleDropdown(true);
                      }}
                      placeholder="Select or type designation"
                      className="w-full px-3 pr-8 py-2 rounded-lg border border-blue-500 bg-white dark:bg-slate-800 text-[13.5px] outline-none font-semibold text-slate-900 dark:text-slate-100 focus:ring-1 focus:ring-blue-500"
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
                      ...getCustomDesignations(),
                      ...commonRoles,
                      ...availableRoles
                        .filter(r => isActorAdmin || !r.id.toLowerCase().includes('admin'))
                        .map(r => r.name)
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
                              handleChange('role', roleName);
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
              ) : (
                <input
                  type="text"
                  disabled
                  value={formData.role}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-[13.5px] bg-slate-100 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400 font-semibold cursor-not-allowed"
                />
              )}
            </div>
          </div>

          {/* Admin-Only System Authority Level Switcher (Promote/Convert to Admin/HR/TL/Member + Auto ADM- ID) */}
          {isActorAdmin && String(targetEmp?.employeeCode || '').toUpperCase() !== 'ADM-001' && (
            <div className="bg-amber-50/70 dark:bg-amber-950/25 border border-amber-200 dark:border-amber-800/60 rounded-xl p-3 flex flex-col gap-2">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <label className="text-xs font-extrabold text-amber-900 dark:text-amber-200 flex items-center gap-1.5">
                  <ShieldCheck size={14} className="text-amber-600" />
                  <span>System Authority Role (Admin Control)</span>
                </label>
                <span className="text-[10.5px] font-semibold text-amber-700 dark:text-amber-300">
                  Admin role bypasses document verification
                </span>
              </div>
              <select
                value={formData.systemRole || 'team_member'}
                onChange={(e) => {
                  const nextSys = e.target.value;
                  const targetPrefix = nextSys === 'admin' ? 'ADM' : 'EMP';
                  const curCode = String(formData.employeeCode || '').trim().toUpperCase();
                  let suggestedCode = formData.employeeCode;
                  if (!curCode || !curCode.startsWith(`${targetPrefix}-`)) {
                    let maxNum = 0;
                    (employees || []).forEach(emp => {
                      const code = String(emp.employeeCode || '').trim().toUpperCase();
                      if (code.startsWith(`${targetPrefix}-`)) {
                        const num = parseInt(code.split('-')[1], 10);
                        if (!Number.isNaN(num) && num > maxNum) maxNum = num;
                      }
                    });
                    suggestedCode = `${targetPrefix}-${String(maxNum + 1).padStart(3, '0')}`;
                  }
                  setFormData(prev => ({
                    ...prev,
                    systemRole: nextSys,
                    department: nextSys === 'admin' ? 'Management & Administration' : prev.department,
                    role: nextSys === 'admin' ? 'Administrator' : prev.role,
                    employeeCode: suggestedCode
                  }));
                }}
                className="w-full px-3 py-2 rounded-lg border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-800 text-[13px] font-bold text-slate-900 dark:text-slate-100 outline-none cursor-pointer"
              >
                <option value="team_member">👤 Team Member (EMP-)</option>
                <option value="team_leader">🚀 Team Leader (EMP-)</option>
                <option value="hr">💼 HR Manager (EMP-)</option>
                <option value="admin">👑 Administrator (ADM- • Direct CRM Access)</option>
              </select>
            </div>
          )}

          {/* Department & Email */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-[13px] font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                Department
              </label>
              <input
                type="text"
                value={formData.department}
                onChange={e => handleChange('department', e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-[13.5px] text-slate-900 dark:text-slate-100 outline-none focus:border-blue-600"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-[13px] font-semibold text-slate-700 dark:text-slate-300">
                  Email Address *
                </label>
                {!isActorAdmin && (
                  <button
                    type="button"
                    onClick={() => {
                      setRequestField('email');
                      setRequestedValue('');
                      setRequestReason('');
                      setShowRequestModal(true);
                    }}
                    className="bg-transparent border-0 text-blue-600 dark:text-blue-400 text-[11px] font-bold cursor-pointer p-0 hover:underline"
                  >
                    ✏️ Request Change
                  </button>
                )}
              </div>
              <input
                type="email"
                disabled={!isActorAdmin}
                value={formData.email}
                onChange={e => handleChange('email', e.target.value)}
                className={`w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-[13.5px] outline-none font-semibold ${isActorAdmin
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:border-blue-600'
                    : 'bg-slate-50 dark:bg-slate-800/50 text-slate-500 dark:text-slate-400 cursor-not-allowed'
                  }`}
              />
            </div>
          </div>

          {/* Reporting To (Team Lead / Manager) */}
          {canEditRole && (
            <div>
              <label className="block text-[13px] font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                Reporting To (Team Lead / Manager)
              </label>
              <select
                value={formData.reportingTo || ''}
                onChange={(e) => {
                  const selectedId = e.target.value;
                  const manager = (employees || []).find(
                    (emp) => String(emp._id) === selectedId || String(emp.employeeCode) === selectedId
                  );
                  setFormData((prev) => ({
                    ...prev,
                    reportingTo: selectedId,
                    reportingToName: manager ? manager.name : ''
                  }));
                }}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-[13.5px] text-slate-900 dark:text-slate-100 outline-none focus:border-blue-600 font-medium"
              >
                <option value="">Auto-Match by Department (Default)</option>
                {(employees || [])
                  .filter((emp) => {
                    if (String(emp._id) === String(targetEmp?._id)) return false;
                    const r = String(emp.role || '').toLowerCase();
                    const sr = String(emp.systemRole || '').toLowerCase();
                    return sr === 'admin' || sr === 'team_lead' || sr === 'hr' || emp.isAdmin || r.includes('lead') || r.includes('tl') || r.includes('manager') || r.includes('head');
                  })
                  .map((emp) => (
                    <option key={emp._id || emp.employeeCode} value={emp._id || emp.employeeCode}>
                      {emp.name} — {emp.role || 'Team Lead'} ({emp.department || 'General'})
                    </option>
                  ))}
              </select>
            </div>
          )}

          {/* Phone Number & Date of Birth (Auto Birthday Events Engine) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-[13px] font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                Phone Number
              </label>
              <input
                type="tel"
                value={formData.phone}
                onChange={e => handleChange('phone', e.target.value)}
                placeholder="+91 98765 43210"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-[13.5px] text-slate-900 dark:text-slate-100 outline-none focus:border-blue-600"
              />
            </div>

            <div>
              <label className="block text-[13px] font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                🎂 Date of Birth (Auto-creates Birthday Event)
              </label>
              <input
                type="date"
                value={formData.dob}
                onChange={e => handleChange('dob', e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-[13.5px] text-slate-900 dark:text-slate-100 outline-none focus:border-blue-600"
              />
            </div>
          </div>

          {/* Blood Group & Shift Timings */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-[13px] font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                🩸 Blood Group
              </label>
              <select
                value={formData.bloodGroup || ''}
                onChange={e => handleChange('bloodGroup', e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-[13.5px] text-slate-900 dark:text-slate-100 outline-none focus:border-blue-600 font-semibold"
              >
                <option value="">Select Blood Group</option>
                <option value="O+">O+ (Universal Donor)</option>
                <option value="O-">O-</option>
                <option value="A+">A+</option>
                <option value="A-">A-</option>
                <option value="B+">B+</option>
                <option value="B-">B-</option>
                <option value="AB+">AB+ (Universal Acceptor)</option>
                <option value="AB-">AB-</option>
              </select>
            </div>

            <div>
              <label className="block text-[13px] font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                ⏰ Work Shift
              </label>
              <select
                value={formData.shiftTiming || companyDefaultShift}
                onChange={e => handleChange('shiftTiming', e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-[13.5px] text-slate-900 dark:text-slate-100 outline-none focus:border-blue-600 font-medium"
              >
                <option value={companyDefaultShift}>
                  ⭐ {companyDefaultShift} (Company Primary Shift - Admin Decided)
                </option>
                <option value="10:00 AM - 07:00 PM">Day Shift (10:00 AM - 07:00 PM)</option>
                <option value="09:00 AM - 06:00 PM">Early Shift (09:00 AM - 06:00 PM)</option>
                <option value="02:00 PM - 11:00 PM">Evening Shift (02:00 PM - 11:00 PM)</option>
                <option value="08:00 PM - 05:00 AM">Night Shift (08:00 PM - 05:00 AM)</option>
                <option value="Flexible Shift">Flexible Hours</option>
              </select>
            </div>
          </div>

          {/* Residential Address */}
          <div>
            <label className="block text-[13px] font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              🏠 Residential / Permanent Address
            </label>
            <input
              type="text"
              value={formData.address || ''}
              onChange={e => handleChange('address', e.target.value)}
              placeholder="e.g. Flat 402, Royal Palms, MG Road, Jaipur, Rajasthan - 302001"
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-[13.5px] text-slate-900 dark:text-slate-100 outline-none focus:border-blue-600"
            />
          </div>

          {/* Emergency Contact Section */}
          <div className="bg-slate-50 dark:bg-slate-800/60 rounded-xl border border-slate-200 dark:border-slate-700/80 p-3.5 flex flex-col gap-2.5">
            <span className="text-[12.5px] font-bold text-slate-900 dark:text-slate-100">
              🚨 Emergency Contact Details
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  Contact Person Name
                </label>
                <input
                  type="text"
                  placeholder="e.g. Ramesh Kumar"
                  value={formData.emergencyContactName}
                  onChange={e => handleChange('emergencyContactName', e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-slate-100 outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  Relationship
                </label>
                <select
                  value={formData.emergencyContactRelation || 'Parent'}
                  onChange={e => handleChange('emergencyContactRelation', e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-slate-100 outline-none"
                >
                  <option value="Parent">Parent (Father / Mother)</option>
                  <option value="Spouse">Spouse (Husband / Wife)</option>
                  <option value="Sibling">Sibling (Brother / Sister)</option>
                  <option value="Child">Child</option>
                  <option value="Guardian">Guardian</option>
                  <option value="Friend">Friend / Colleague</option>
                  <option value="Other">Other</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  Emergency Phone
                </label>
                <input
                  type="tel"
                  placeholder="+91 98765 00000"
                  value={formData.emergencyContactPhone}
                  onChange={e => handleChange('emergencyContactPhone', e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-slate-100 outline-none"
                />
              </div>
            </div>
          </div>

          {/* Bank Account & Statutory KYC Section */}
          <div className="bg-slate-50 dark:bg-slate-800/60 rounded-xl border border-slate-200 dark:border-slate-700/80 p-3.5 flex flex-col gap-2.5">
            <span className="text-[12.5px] font-bold text-slate-900 dark:text-slate-100">
              🏦 Bank Account & Statutory KYC Identity
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  Bank Name
                </label>
                <input
                  type="text"
                  placeholder="e.g. HDFC Bank"
                  value={formData.bankName}
                  onChange={e => handleChange('bankName', e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-slate-100 outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  Account Number
                </label>
                <input
                  type="text"
                  placeholder="A/C Number"
                  value={formData.accountNumber}
                  onChange={e => handleChange('accountNumber', e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-slate-100 outline-none font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  IFSC Code
                </label>
                <input
                  type="text"
                  placeholder="HDFC0001234"
                  value={formData.ifsc}
                  onChange={e => handleChange('ifsc', e.target.value.toUpperCase())}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-slate-100 outline-none font-mono uppercase"
                />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  PAN Number
                </label>
                <input
                  type="text"
                  placeholder="ABCDE1234F"
                  value={formData.pan}
                  onChange={e => handleChange('pan', e.target.value.toUpperCase())}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-slate-100 outline-none font-mono uppercase"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  Aadhaar Card No. (12 Digits)
                </label>
                <input
                  type="text"
                  maxLength={14}
                  placeholder="XXXX XXXX XXXX"
                  value={formData.aadhaar}
                  onChange={e => {
                    const raw = e.target.value.replace(/\D/g, '').slice(0, 12);
                    const formatted = raw.replace(/(\d{4})(?=\d)/g, '$1 ');
                    handleChange('aadhaar', formatted);
                  }}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-slate-100 outline-none font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  UPI ID
                </label>
                <input
                  type="text"
                  placeholder="name@okhdfcbank"
                  value={formData.upiId}
                  onChange={e => handleChange('upiId', e.target.value.toLowerCase())}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-slate-100 outline-none font-mono"
                />
              </div>
            </div>
          </div>

          {/* Work Anniversary / Joining Date */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-[13px] font-semibold text-slate-700 dark:text-slate-300">
                ⭐ Joining Date (Automatic Work Anniversary Celebration)
              </label>
              {canEditRole ? (
                <span className="text-[10px] text-purple-700 dark:text-purple-300 font-bold bg-purple-100 dark:bg-purple-950/60 px-1.5 py-0.5 rounded">
                  👑 Admin/HR Direct Edit
                </span>
              ) : (
                <span className="text-[10.5px] text-slate-500 dark:text-slate-400 font-semibold">
                  🔒 Company Record
                </span>
              )}
            </div>
            <input
              type="date"
              disabled={!canEditRole}
              value={formData.joiningDate || ''}
              onChange={e => handleChange('joiningDate', e.target.value)}
              className={`w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-[13.5px] outline-none font-semibold ${canEditRole
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:border-purple-600'
                  : 'bg-slate-50 dark:bg-slate-800/50 text-slate-500 dark:text-slate-400 cursor-not-allowed'
                }`}
            />
          </div>

          {/* Employee ID / Code */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-[13px] font-semibold text-slate-700 dark:text-slate-300">
                🆔 Employee ID / Code
              </label>
              {isActorAdmin ? (
                <button
                  type="button"
                  onClick={() => {
                    const sys = formData.systemRole || 'team_member';
                    const targetPrefix = sys === 'admin' ? 'ADM' : 'EMP';
                    let maxNum = 0;
                    (employees || []).forEach(emp => {
                      const code = String(emp.employeeCode || '').trim().toUpperCase();
                      if (code.startsWith(`${targetPrefix}-`)) {
                        const num = parseInt(code.split('-')[1], 10);
                        if (!Number.isNaN(num) && num > maxNum) maxNum = num;
                      }
                    });
                    handleChange('employeeCode', `${targetPrefix}-${String(maxNum + 1).padStart(3, '0')}`);
                  }}
                  className="text-[11px] font-bold text-blue-600 dark:text-sky-400 bg-transparent border-0 cursor-pointer p-0 hover:underline"
                >
                  ✨ Auto-Generate Prefix ID
                </button>
              ) : (
                <span className="text-[10.5px] text-slate-500 dark:text-slate-400 font-semibold">
                  🔒 Fixed
                </span>
              )}
            </div>
            <input
              type="text"
              disabled={!isActorAdmin}
              value={formData.employeeCode}
              onChange={e => handleChange('employeeCode', e.target.value)}
              placeholder="EMP-001"
              className={`w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-[13.5px] outline-none font-semibold ${isActorAdmin
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:border-blue-600'
                  : 'bg-slate-50 dark:bg-slate-800/50 text-slate-500 dark:text-slate-400 cursor-not-allowed'
                }`}
            />
          </div>

          {/* Bio */}
          <div>
            <label className="block text-[13px] font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              About / Bio
            </label>
            <textarea
              rows={3}
              value={formData.bio}
              onChange={e => handleChange('bio', e.target.value)}
              className="w-full p-2.5 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-[13px] text-slate-900 dark:text-slate-100 outline-none resize-y font-inherit focus:border-blue-600"
            />
          </div>

          {/* Custom Fields & Dynamic Attributes */}
          <div className="bg-slate-50 dark:bg-slate-800/60 rounded-xl border border-slate-200 dark:border-slate-700/80 p-3.5 px-4 flex flex-col gap-2.5">
            <div className="flex items-center justify-between">
              <div>
                <label className="text-[13px] font-bold text-slate-900 dark:text-slate-100 m-0">
                  ⚙️ Custom Employee Fields & Attributes
                </label>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 m-0 mt-0.5">
                  Industry-specific fields (e.g. Blood Group, Location, Emergency Contact, License, Skills).
                </p>
              </div>
              {canEditRole && (
                <button
                  type="button"
                  onClick={() => setShowAddField(!showAddField)}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11.5px] font-bold cursor-pointer transition-colors ${showAddField
                      ? 'bg-slate-100 dark:bg-slate-800 text-slate-600 border border-slate-300 dark:border-slate-700'
                      : 'bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400 border border-blue-200 dark:border-blue-800'
                    }`}
                >
                  <Plus size={13} />
                  <span>{showAddField ? 'Cancel' : 'Add Field'}</span>
                </button>
              )}
            </div>

            {/* Add New Field Form */}
            {showAddField && (
              <div className="grid grid-cols-[1fr_1fr_auto] gap-2 p-2.5 bg-white dark:bg-slate-800 border border-blue-200 dark:border-blue-800 rounded-lg items-center">
                <input
                  type="text"
                  placeholder="Field Name (e.g. Blood Group)"
                  value={newFieldKey}
                  onChange={e => setNewFieldKey(e.target.value)}
                  className="px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-slate-100 outline-none"
                />
                <input
                  type="text"
                  placeholder="Value (e.g. O+)"
                  value={newFieldValue}
                  onChange={e => setNewFieldValue(e.target.value)}
                  className="px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-slate-100 outline-none"
                />
                <button
                  type="button"
                  onClick={handleAddCustomField}
                  className="px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white border-0 rounded-md text-xs font-bold cursor-pointer transition-colors"
                >
                  Save Field
                </button>
              </div>
            )}

            {/* Rendered Custom Fields */}
            {(formData.customFields || []).length > 0 ? (
              <div className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-2">
                {(formData.customFields || []).map((field, idx) => (
                  <div
                    key={idx}
                    className="flex items-center justify-between p-2 px-2.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg gap-2"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="text-[10.5px] text-slate-500 dark:text-slate-400 font-bold uppercase">
                        {field.key}
                      </div>
                      {canEditRole ? (
                        <input
                          type="text"
                          value={field.value}
                          onChange={e => handleCustomFieldChange(idx, e.target.value)}
                          className="w-full border-0 border-b border-dashed border-slate-300 dark:border-slate-600 text-[12.5px] font-semibold text-slate-900 dark:text-slate-100 outline-none py-0.5 bg-transparent"
                        />
                      ) : (
                        <div className="text-[12.5px] font-semibold text-slate-900 dark:text-slate-100">
                          {field.value || '—'}
                        </div>
                      )}
                    </div>
                    {canEditRole && (
                      <button
                        type="button"
                        onClick={() => handleRemoveCustomField(idx)}
                        className="border-0 bg-transparent text-slate-400 hover:text-red-500 cursor-pointer p-1 transition-colors"
                        title="Remove field"
                      >
                        <Trash2 size={13} />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-[11.5px] text-slate-400 italic py-1">
                No custom fields defined yet for this employee.
              </div>
            )}
          </div>

          {/* Account Security & Password Section */}
          <div className="bg-slate-50 dark:bg-slate-800/60 rounded-[10px] border border-slate-200 dark:border-slate-700/80 p-3 px-4 flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-lg bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
                <Lock size={16} />
              </div>
              <div>
                <div className="text-[13px] font-bold text-slate-900 dark:text-slate-100">
                  Account Password & Security
                </div>
                <div className="text-[11.5px] text-slate-500 dark:text-slate-400">
                  {isEditingOther ? 'Admin override: Set a new password for this employee.' : 'Update your login password (current password required).'}
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setIsChangePassOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[7px] bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 border border-blue-200 dark:border-blue-800 text-xs font-bold cursor-pointer shadow-xs hover:bg-blue-50 dark:hover:bg-slate-700 transition-colors"
            >
              <Key size={13} />
              <span>Change Password</span>
            </button>
          </div>

          {/* Action buttons */}
          <div className="shrink-0 flex items-center gap-2.5 pt-3.5 border-t border-slate-100 dark:border-slate-800 sticky bottom-0 bg-white dark:bg-slate-900 z-10 pb-1">
            <button
              type="submit"
              disabled={submitting}
              className="flex items-center gap-2 bg-sky-600 hover:bg-sky-700 text-white border-0 py-2.5 px-[22px] rounded-lg text-[13.5px] font-semibold cursor-pointer shadow-sm shadow-sky-600/30 transition-all disabled:opacity-70"
            >
              <Check size={16} />
              {submitting ? 'Saving...' : 'Save Profile'}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-300 dark:border-slate-700 py-2.5 px-[18px] rounded-lg text-[13.5px] font-medium cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors"
            >
              Cancel
            </button>
          </div>
        </form>
      </div>

      <ChangePasswordModal
        isOpen={isChangePassOpen}
        onClose={() => setIsChangePassOpen(false)}
        targetUser={targetEmp}
      />

      {/* Official Credential Change Request Modal (Employee -> Admin Approval) */}
      {showRequestModal && (
        <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center z-[1100] p-4 animate-fade-in">
          <div className="bg-white dark:bg-slate-900 rounded-[14px] w-full max-w-[460px] p-6 shadow-2xl border border-slate-200 dark:border-slate-800">
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2">
                <ShieldCheck size={20} className="text-blue-600 dark:text-blue-400" />
                <h3 className="text-base font-extrabold text-slate-900 dark:text-slate-100 m-0">
                  Request Credential Update
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowRequestModal(false)}
                className="bg-transparent border-0 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer p-1"
              >
                <X size={18} />
              </button>
            </div>

            <p className="text-[12.5px] text-slate-500 dark:text-slate-400 leading-relaxed m-0 mb-4">
              Official identifiers (Full Name, Work Email) require Super Admin review and approval before updating across system records.
            </p>

            <form onSubmit={handleSendCredentialRequest} className="flex flex-col gap-3.5">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Field to Update
                </label>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setRequestField('name')}
                    className={`flex-1 p-2 rounded-md font-bold text-xs cursor-pointer border transition-all ${requestField === 'name'
                        ? 'border-2 border-blue-600 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
                        : 'border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                      }`}
                  >
                    Full Name
                  </button>
                  <button
                    type="button"
                    onClick={() => setRequestField('email')}
                    className={`flex-1 p-2 rounded-md font-bold text-xs cursor-pointer border transition-all ${requestField === 'email'
                        ? 'border-2 border-blue-600 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
                        : 'border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                      }`}
                  >
                    Work Email
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Current Value
                </label>
                <div className="p-2 px-2.5 bg-slate-100 dark:bg-slate-800 rounded-md text-[12.5px] text-slate-700 dark:text-slate-300 font-semibold">
                  {requestField === 'email' ? (targetEmp?.email || currentUser?.email) : (targetEmp?.name || currentUser?.name)}
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Requested New Value *
                </label>
                <input
                  type={requestField === 'email' ? 'email' : 'text'}
                  required
                  placeholder={requestField === 'email' ? 'e.g. new.email@company.com' : 'e.g. Corrected Full Name'}
                  value={requestedValue}
                  onChange={e => setRequestedValue(e.target.value)}
                  className="w-full h-[38px] px-2.5 rounded-md border border-blue-600 bg-white dark:bg-slate-800 text-[13px] text-slate-900 dark:text-slate-100 outline-none focus:ring-1 focus:ring-blue-600 box-border"
                  autoFocus
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Reason for Request *
                </label>
                <textarea
                  rows={2}
                  required
                  placeholder="Explain why this credential should be changed (e.g. Name spelling correction, New email domain)..."
                  value={requestReason}
                  onChange={e => setRequestReason(e.target.value)}
                  className="w-full p-2 px-2.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-slate-100 outline-none resize-none font-inherit box-border focus:border-blue-600"
                />
              </div>

              <div className="flex justify-end gap-2 mt-1.5">
                <button
                  type="button"
                  onClick={() => setShowRequestModal(false)}
                  className="px-3.5 py-2 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-xs font-semibold cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingRequest}
                  className="px-[18px] py-2 rounded-md border-0 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold cursor-pointer shadow-sm transition-colors disabled:opacity-70"
                >
                  {isSubmittingRequest ? 'Submitting...' : 'Submit Request to Admin'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
