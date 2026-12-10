import React, { useState, useEffect, useCallback } from 'react';
import {
  Upload,
  CheckCircle2,
  XCircle,
  Clock,
  LogOut,
  FileText,
  RefreshCw,
  ShieldCheck,
  AlertTriangle
} from 'lucide-react';
import { API_BASE, getAuthHeaders } from '../../../../shared/config/apiConfig';
import { useAuth } from '../../../../shared/context/AuthContext';
import { useToast } from '../../../../shared/context/ToastContext';
import { getSocket, registerSocketUser, resumeSocketConnection } from '../../../../shared/services/socketService';

const REQUIRED_DOCS = [
  { docType: 'Passport Size Photo', label: 'Passport Size Photo', required: true, accept: '.jpg,.jpeg,.png,.webp' },
  { docType: 'Aadhaar Card', label: 'Aadhaar Card (Front & Back)', required: true },
  { docType: 'PAN Card', label: 'PAN Card', required: true },
  { docType: 'Graduation / Higher Qualification Marksheet', label: 'Graduation / Higher Qualification Marksheet', required: true },
  { docType: 'Resume / CV', label: 'Resume / CV', required: false },
  { docType: 'Bank Passbook', label: 'Bank Passbook / Cancelled Cheque', required: false }
];

export const OnboardingVerificationGate = ({ user }) => {
  const { logout } = useAuth();
  const { addToast } = useToast();
  const docsCacheKey = `ems_onboarding_docs_${String(user?._id || user?.id || user?.employeeCode || 'me').toUpperCase()}`;

  const [docs, setDocs] = useState(() => {
    try {
      const cached = localStorage.getItem(docsCacheKey);
      const parsed = cached ? JSON.parse(cached) : null;
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });
  const [loading, setLoading] = useState(() => {
    try {
      return !localStorage.getItem(docsCacheKey);
    } catch {
      return true;
    }
  });
  const [uploadingType, setUploadingType] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [status, setStatus] = useState(user?.onboardingStatus || 'pending_documents');
  const [rejectionNote, setRejectionNote] = useState(user?.onboardingRejectionReason || '');

  useEffect(() => {
    if (user?.onboardingStatus) {
      setStatus(user.onboardingStatus);
    }
    if (user?.onboardingRejectionReason !== undefined) {
      setRejectionNote(user.onboardingRejectionReason || '');
    }
  }, [user?.onboardingStatus, user?.onboardingRejectionReason]);

  const syncFromServer = useCallback(async () => {
    try {
      const docsPromise = fetch(`${API_BASE}/documents`, { headers: getAuthHeaders(), cache: 'no-store' })
        .then(async (docsRes) => {
          if (docsRes.ok) {
            const dJson = await docsRes.json();
            const myId = String(user?._id || user?.id || '');
            const list = (Array.isArray(dJson?.data) ? dJson.data : []).filter((d) => {
              const docEmpId = String(d?.employeeId || '').trim();
              if (myId && docEmpId) return docEmpId === myId;
              return true;
            });
            setDocs(list);
            try { localStorage.setItem(docsCacheKey, JSON.stringify(list)); } catch (_) {}
            setLoading(false);
          }
        })
        .catch(() => {});

      const empPromise = fetch(`${API_BASE}/employees/${encodeURIComponent(user?._id || user?.id || user?.employeeCode || '')}`, {
        headers: getAuthHeaders(),
        cache: 'no-store'
      })
        .then(async (empRes) => {
          if (empRes.ok) {
            const eJson = await empRes.json();
            const emp = eJson?.data;
            if (emp) {
              const nextStatus = emp.onboardingStatus || 'approved';
              setStatus(nextStatus);
              setRejectionNote(emp.onboardingRejectionReason || '');
              try {
                const raw = localStorage.getItem('ems_auth_session');
                if (raw) {
                  const parsed = JSON.parse(raw);
                  if (parsed.onboardingStatus !== nextStatus || parsed.onboardingRejectionReason !== (emp.onboardingRejectionReason || '')) {
                    localStorage.setItem('ems_auth_session', JSON.stringify({
                      ...parsed,
                      onboardingStatus: nextStatus,
                      onboardingRejectionReason: emp.onboardingRejectionReason || ''
                    }));
                  }
                }
              } catch (_) {}

              if (nextStatus === 'approved') {
                addToast('Documents approved! Entering CRM...', 'success');
                window.location.reload();
              }
            }
          }
        })
        .catch(() => {});

      await Promise.all([docsPromise, empPromise]);
    } catch (_) {
    } finally {
      setLoading(false);
    }
  }, [user, addToast, docsCacheKey]);

  useEffect(() => {
    try {
      getSocket();
      resumeSocketConnection();
      if (user) registerSocketUser(user);
    } catch (_) {}

    syncFromServer();

    const myId = String(user?._id || user?.id || '');
    const myCode = String(user?.employeeCode || '').toUpperCase();

    const handleEmployeeUpdate = (e) => {
      const d = e?.detail;
      if (d && (
        (myId && (String(d._id || '') === myId || String(d.employeeId || '') === myId)) ||
        (myCode && String(d.employeeCode || '').toUpperCase() === myCode)
      )) {
        if (d.onboardingStatus) setStatus(d.onboardingStatus);
        if (d.onboardingRejectionReason !== undefined) setRejectionNote(d.onboardingRejectionReason || '');
        if (d.onboardingStatus === 'approved') {
          try {
            const raw = localStorage.getItem('ems_auth_session');
            if (raw) {
              const parsed = JSON.parse(raw);
              localStorage.setItem('ems_auth_session', JSON.stringify({ ...parsed, onboardingStatus: 'approved', onboardingRejectionReason: '' }));
            }
          } catch (_) {}
          addToast('Documents approved! Entering CRM...', 'success');
          window.location.reload();
          return;
        }
      }
      syncFromServer();
    };

    const handleDocumentUpdate = (e) => {
      const item = e?.detail?.item;
      const itemEmpId = String(item?.employeeId || '').trim();
      if (item && (
        (myId && itemEmpId === myId) ||
        (!itemEmpId && myCode && String(item.employeeCode || '').toUpperCase() === myCode)
      )) {
        setDocs(prev => {
          const idStr = String(item._id || item.id || '');
          const next = [item, ...(prev || []).filter(d => String(d._id || d.id || '') !== idStr && d.docType !== item.docType)];
          try { localStorage.setItem(docsCacheKey, JSON.stringify(next)); } catch (_) {}
          return next;
        });
        if (item.status === 'rejected') {
          setStatus('rejected');
          if (item.rejectionReason) {
            setRejectionNote(`${item.docType}: ${item.rejectionReason}`);
          }
        }
      }
      syncFromServer();
    };

    const handleUpdate = () => syncFromServer();
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') syncFromServer();
    };
    window.addEventListener('ems_documents_updated', handleDocumentUpdate);
    window.addEventListener('ems_employees_updated', handleEmployeeUpdate);
    window.addEventListener('ems_socket_reconnected', handleUpdate);
    window.addEventListener('focus', handleUpdate);
    document.addEventListener('visibilitychange', handleVisibility);
    const timer = setInterval(() => {
      if (status !== 'approved') syncFromServer();
    }, 3000);
    return () => {
      clearInterval(timer);
      window.removeEventListener('ems_documents_updated', handleDocumentUpdate);
      window.removeEventListener('ems_employees_updated', handleEmployeeUpdate);
      window.removeEventListener('ems_socket_reconnected', handleUpdate);
      window.removeEventListener('focus', handleUpdate);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [syncFromServer, status, user, addToast, docsCacheKey]);

  const handleFileUpload = async (docType, file) => {
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      addToast('File size must be under 5 MB', 'error');
      return;
    }

    setUploadingType(docType);
    try {
      const fileDataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(new Error('Failed to read file'));
        reader.readAsDataURL(file);
      });

      const payload = {
        title: `${user?.name || 'Employee'} - ${docType}`,
        docType,
        employeeId: String(user?._id || user?.id || ''),
        employeeCode: String(user?.employeeCode || '').toUpperCase(),
        employeeName: user?.name || '',
        department: user?.department || '',
        fileName: file.name,
        mimeType: file.type || 'application/octet-stream',
        fileSize: file.size >= 1024 * 1024
          ? `${(file.size / (1024 * 1024)).toFixed(2)} MB`
          : `${Math.max(1, Math.round(file.size / 1024))} KB`,
        fileSizeBytes: file.size,
        fileDataUrl,
        isOnboarding: true,
        status: 'pending'
      };

      const res = await fetch(`${API_BASE}/documents`, {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(payload)
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(json?.message || 'Upload failed');
      }

      addToast(`${docType} uploaded successfully`, 'success');
      await syncFromServer();
    } catch (err) {
      addToast(err?.message || 'Failed to upload document', 'error');
    } finally {
      setUploadingType('');
    }
  };

  const handleSubmitForApproval = async () => {
    const missingRequired = REQUIRED_DOCS.filter(r => r.required).filter(req => {
      const uploaded = docs.find(d => d.docType === req.docType && d.status !== 'rejected');
      return !uploaded;
    });

    if (missingRequired.length > 0) {
      addToast(`Please upload required documents: ${missingRequired.map(m => m.docType).join(', ')}`, 'error');
      return;
    }

    const stillRejected = docs.filter(d => d.status === 'rejected');
    if (stillRejected.length > 0) {
      addToast(`Please re-upload rejected document(s) first: ${stillRejected.map(d => d.docType).join(', ')}`, 'error');
      return;
    }

    setSubmitting(true);
    try {
      let res = await fetch(`${API_BASE}/documents/onboarding-submit`, {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' })
      });
      if (res.status === 404 && (user?._id || user?.employeeCode)) {
        res = await fetch(`${API_BASE}/employees/${encodeURIComponent(user._id || user.employeeCode)}`, {
          method: 'PUT',
          headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            onboardingStatus: 'pending_review',
            onboardingRejectionReason: ''
          })
        });
      }
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(json?.message || 'Submission failed');
      }
      setStatus('pending_review');
      setRejectionNote('');
      try {
        const raw = localStorage.getItem('ems_auth_session');
        if (raw) {
          const parsed = JSON.parse(raw);
          localStorage.setItem('ems_auth_session', JSON.stringify({
            ...parsed,
            onboardingStatus: 'pending_review',
            onboardingRejectionReason: ''
          }));
        }
      } catch (_) {}
      addToast('Documents submitted for TL / HR approval!', 'success');
    } catch (err) {
      addToast(err?.message || 'Failed to submit documents', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const getLatestDocForType = (docType) => {
    return docs.find(d => d.docType === docType) || null;
  };

  const isElevatedRole = ['hr', 'team_leader', 'admin'].includes(String(user?.systemRole || '').toLowerCase()) ||
    String(user?.role || '').toLowerCase().includes('lead') ||
    String(user?.role || '').toLowerCase().includes('hr');
  const approverLabel = isElevatedRole ? 'Admin' : 'TL / HR / Admin';

  return (
    <div className="min-h-screen bg-slate-100 dark:bg-slate-950 flex items-center justify-center p-4">
      <div className="w-full max-w-[640px] bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-lg overflow-hidden">
        {/* Top Bar */}
        <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400 flex items-center justify-center">
              <ShieldCheck size={20} />
            </div>
            <div>
              <h1 className="text-[16px] font-bold text-slate-900 dark:text-slate-100 m-0">
                First-Time Onboarding Verification
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 m-0">
                {user?.name} • <span className="font-semibold">{user?.employeeCode}</span> • {user?.department}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={logout}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-xs font-semibold cursor-pointer hover:bg-slate-50"
          >
            <LogOut size={13} />
            <span>Logout</span>
          </button>
        </div>

        {/* Body */}
        <div className="p-5 flex flex-col gap-4">
          {(() => {
            const rejectedDocsList = docs.filter(d => d.status === 'rejected');
            const hasRejectedDocs = rejectedDocsList.length > 0;
            const showRejectionBanner = status === 'rejected' || hasRejectedDocs;
            const showWaitingView = status === 'pending_review' && !hasRejectedDocs;
            const fallbackRejectedText = rejectedDocsList.map(d => `${d.docType}${d.rejectionReason ? ` (${d.rejectionReason})` : ''}`).join(', ');
            return (
              <>
          {showRejectionBanner && (
            <div className="bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-800/60 rounded-lg p-3 flex items-start gap-2.5 text-xs text-red-800 dark:text-red-200">
              <AlertTriangle size={16} className="text-red-600 shrink-0 mt-0.5" />
              <div>
                <div className="font-bold">Document Verification Rejected</div>
                <div className="mt-0.5">
                  {rejectionNote || (fallbackRejectedText ? `Rejected: ${fallbackRejectedText}. Please re-upload clearly and submit again.` : 'One or more documents were rejected. Please re-upload clearly and submit again.')}
                </div>
              </div>
            </div>
          )}

          {showWaitingView ? (
            <div className="bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 rounded-lg p-5 text-center flex flex-col items-center gap-2.5">
              <Clock size={28} className="text-amber-600" />
              <div className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Documents Submitted — Waiting for {approverLabel} Approval
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 m-0 max-w-md">
                Once {approverLabel} verifies and approves your documents, you will automatically enter the CRM. This is a one-time process.
              </p>
              <button
                type="button"
                onClick={syncFromServer}
                className="mt-2 inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold border-0 cursor-pointer"
              >
                <RefreshCw size={13} />
                <span>Check Approval Status</span>
              </button>
            </div>
          ) : (
            <>
              <div className="text-xs text-slate-600 dark:text-slate-400">
                Upload your KYC documents below. After approval from {approverLabel}, your CRM access will be unlocked permanently.
              </div>

              <div className="flex flex-col gap-2.5">
                {REQUIRED_DOCS.map((item) => {
                  const latest = getLatestDocForType(item.docType);
                  const isUploading = uploadingType === item.docType;
                  const isRejected = latest?.status === 'rejected';
                  const isVerified = latest?.status === 'verified';
                  const isPending = latest?.status === 'pending';

                  return (
                    <div
                      key={item.docType}
                      className={`p-3 rounded-lg border flex items-center justify-between gap-3 flex-wrap ${
                        isRejected
                          ? 'bg-red-50/50 dark:bg-red-950/20 border-red-200 dark:border-red-800/60'
                          : 'bg-slate-50/70 dark:bg-slate-800/50 border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <FileText size={16} className="text-slate-400 shrink-0" />
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                            <span>{item.label}</span>
                            {item.required && <span className="text-red-500">*</span>}
                          </div>
                          {latest ? (
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 flex items-center gap-1.5 flex-wrap">
                              <span className="truncate max-w-[200px]">{latest.fileName}</span>
                              {isVerified && (
                                <span className="text-emerald-600 font-semibold inline-flex items-center gap-0.5">
                                  <CheckCircle2 size={11} /> Verified
                                </span>
                              )}
                              {isPending && (
                                <span className={`font-semibold ${latest?.isReuploaded ? 'text-indigo-600' : 'text-amber-600'}`}>
                                  {latest?.isReuploaded ? 'Re-uploaded (Pending)' : 'Uploaded (Pending)'}
                                </span>
                              )}
                              {isRejected && (
                                <span className="text-red-600 font-semibold inline-flex items-center gap-0.5">
                                  <XCircle size={11} /> Rejected{latest.rejectionReason ? `: ${latest.rejectionReason}` : ''}
                                </span>
                              )}
                            </div>
                          ) : (
                            <div className="text-[11px] text-slate-400 mt-0.5">
                              PDF, JPG, PNG (max 5MB)
                            </div>
                          )}
                        </div>
                      </div>

                      <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer hover:bg-slate-50 shrink-0">
                        <Upload size={12} />
                        <span>{isUploading ? 'Uploading...' : (latest ? 'Re-upload' : 'Upload')}</span>
                        <input
                          type="file"
                          accept={item.accept || '.pdf,.png,.jpg,.jpeg,.webp'}
                          disabled={isUploading || loading}
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) handleFileUpload(item.docType, f);
                            e.target.value = '';
                          }}
                        />
                      </label>
                    </div>
                  );
                })}
              </div>

              <div className="pt-2 flex justify-end">
                <button
                  type="button"
                  disabled={submitting || loading}
                  onClick={handleSubmitForApproval}
                  className="px-5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold border-0 cursor-pointer disabled:opacity-50"
                >
                  {submitting ? 'Submitting...' : 'Submit Documents for Approval'}
                </button>
              </div>
            </>
          )}
              </>
            );
          })()}
        </div>
      </div>
    </div>
  );
};

export default OnboardingVerificationGate;
