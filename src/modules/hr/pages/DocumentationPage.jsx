import React, { useState, useEffect, useCallback } from 'react';
import {
  FolderLock,
  Upload,
  Search,
  FileText,
  ShieldCheck,
  Download,
  Trash2,
  CheckCircle,
  Clock,
  XCircle,
  Eye,
  X,
  ZoomIn,
  ZoomOut,
  RotateCw,
  ChevronDown,
  ChevronRight,
  RefreshCw
} from 'lucide-react';
import { useHR } from '../context/HRContext';
import { useAuth } from '../../../shared/context/AuthContext';
import { useToast } from '../../../shared/context/ToastContext';
import { canAccessModule, canManageDocumentation, isTeamLeader, isAdmin } from '../../../shared/utils/permissionUtils';
import { getCollection, saveCollection, KEYS } from '../../../shared/services/storageService';
import { API_BASE, getAuthHeaders } from '../../../shared/config/apiConfig';
import { UploadDocumentModal } from '../components/documents/UploadDocumentModal';

const formatTotalBytes = (bytes = 0) => {
  if (!bytes || bytes <= 0) return '0 KB';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
};

export const DocumentationPage = () => {
  const { employees = [], loadData: refreshData } = useHR();
  const { currentUser } = useAuth();
  const { addToast } = useToast();

  const canManage = canManageDocumentation(currentUser);
  const canReviewOnboarding = canManage || isTeamLeader(currentUser);
  const canAccessDocs = canAccessModule(currentUser, 'documentation') || canReviewOnboarding;

  const [isUploadOpen, setIsUploadOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('all');
  const [loadingDocs, setLoadingDocs] = useState(true);
  const [downloadingId, setDownloadingId] = useState(null);
  const [previewDoc, setPreviewDoc] = useState(null);
  const [loadingPreviewId, setLoadingPreviewId] = useState(null);
  const [previewZoom, setPreviewZoom] = useState(1);
  const [previewRotation, setPreviewRotation] = useState(0);
  const [expandedEmpKeys, setExpandedEmpKeys] = useState({});
  const [rejectModal, setRejectModal] = useState(null); // { type: 'doc' | 'onboarding', docId?, emp?, title, subtitle }
  const [rejectReasonText, setRejectReasonText] = useState('');
  const [submittingReject, setSubmittingReject] = useState(false);

  const [documents, setDocuments] = useState(() => getCollection(KEYS.DOCUMENTS) || []);

  const fetchDocumentsFromDB = useCallback(async () => {
    try {
      const res = await fetch(`${API_BASE}/documents`, {
        headers: getAuthHeaders()
      });
      if (res.ok) {
        const json = await res.json();
        const list = Array.isArray(json?.data) ? json.data : [];
        setDocuments(list);
        saveCollection(KEYS.DOCUMENTS, list, { broadcast: false });
      }
    } catch (err) {
      console.warn('[DocumentationPage] Using cached documents:', err);
    } finally {
      setLoadingDocs(false);
    }
  }, []);

  useEffect(() => {
    if (!canAccessDocs) return;
    fetchDocumentsFromDB();
    const handleRemoteUpdate = () => {
      fetchDocumentsFromDB();
      if (typeof refreshData === 'function') refreshData();
    };
    window.addEventListener('ems_documents_updated', handleRemoteUpdate);
    window.addEventListener('ems_employees_updated', handleRemoteUpdate);
    window.addEventListener('ems_socket_reconnected', handleRemoteUpdate);
    return () => {
      window.removeEventListener('ems_documents_updated', handleRemoteUpdate);
      window.removeEventListener('ems_employees_updated', handleRemoteUpdate);
      window.removeEventListener('ems_socket_reconnected', handleRemoteUpdate);
    };
  }, [canAccessDocs, fetchDocumentsFromDB, refreshData]);

  const handleDocumentUploaded = async (newDocPayload) => {
    const res = await fetch(`${API_BASE}/documents`, {
      method: 'POST',
      headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(newDocPayload)
    });
    const json = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(json?.message || `Failed to upload document (${res.status})`);
    }
    const created = json?.data;
    if (created) {
      setDocuments(prev => {
        const updated = [created, ...(prev || []).filter(d => String(d._id || d.id) !== String(created._id || created.id))];
        saveCollection(KEYS.DOCUMENTS, updated, { broadcast: false });
        return updated;
      });
    } else {
      await fetchDocumentsFromDB();
    }
  };

  const fetchDocumentFileData = async (doc) => {
    const docId = doc._id || doc.id;
    let fileDataUrl = doc.fileDataUrl || '';
    let fileName = doc.fileName || `${doc.title || 'document'}`;
    let mimeType = doc.mimeType || '';

    if (!fileDataUrl && docId && /^[a-fA-F0-9]{24}$/.test(String(docId))) {
      const res = await fetch(`${API_BASE}/documents/${docId}/download`, {
        headers: getAuthHeaders()
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(json?.message || `Failed to fetch document (${res.status})`);
      }
      if (json?.data?.fileDataUrl) fileDataUrl = json.data.fileDataUrl;
      if (json?.data?.fileName) fileName = json.data.fileName;
      if (json?.data?.mimeType) mimeType = json.data.mimeType;
    }

    if (!fileDataUrl && (doc.hasFile || Number(doc.fileSizeBytes || 0) > 0)) {
      throw new Error('Document file data is missing on the server. Please ask the employee to re-upload.');
    }

    return { fileDataUrl, fileName, mimeType };
  };

  const handlePreview = async (doc) => {
    const docId = doc._id || doc.id;
    setLoadingPreviewId(docId);
    try {
      const { fileDataUrl, fileName, mimeType } = await fetchDocumentFileData(doc);
      if (!fileDataUrl) {
        addToast({
          title: 'No Preview Available',
          message: 'This older record has no attached photo or PDF file.',
          type: 'info'
        });
        return;
      }
      setPreviewZoom(1);
      setPreviewRotation(0);
      setPreviewDoc({
        ...doc,
        fileDataUrl,
        fileName,
        mimeType: mimeType || (fileDataUrl.startsWith('data:image/') ? 'image/*' : fileDataUrl.startsWith('data:application/pdf') ? 'application/pdf' : '')
      });
    } catch (err) {
      addToast({
        title: 'Preview Failed',
        message: err?.message || 'Could not load document preview.',
        type: 'error'
      });
    } finally {
      setLoadingPreviewId(null);
    }
  };

  const handleDownload = async (doc) => {
    const docId = doc._id || doc.id;
    setDownloadingId(docId);
    try {
      let { fileDataUrl, fileName } = await fetchDocumentFileData(doc);

      if (!fileDataUrl) {
        // Fallback summary only when an older metadata-only record had no binary file attached
        const fallbackName = fileName.replace(/\.[^/.]+$/, '') + '_summary.txt';
        fileDataUrl = `data:text/plain;charset=utf-8,Official Employee Document Record%0A-----------------------------------%0ATitle: ${encodeURIComponent(doc.title || '')}%0AEmployee: ${encodeURIComponent(doc.employeeName || '')} (${doc.employeeCode || ''})%0ACategory: ${encodeURIComponent(doc.docType || '')}%0AUpload Date: ${doc.uploadDate || ''}%0AStatus: Verified Record%0A`;
        fileName = fallbackName;
      }

      const link = document.createElement('a');
      link.href = fileDataUrl;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);

      addToast({
        title: 'Document Downloaded 📥',
        message: `${fileName} downloaded successfully.`,
        type: 'success'
      });
    } catch (err) {
      addToast({
        title: 'Download Failed',
        message: err?.message || 'Could not download this document.',
        type: 'error'
      });
    } finally {
      setDownloadingId(null);
    }
  };

  const handleDelete = async (doc) => {
    const docId = doc._id || doc.id;
    try {
      if (docId && /^[a-fA-F0-9]{24}$/.test(String(docId))) {
        const res = await fetch(`${API_BASE}/documents/${docId}`, {
          method: 'DELETE',
          headers: getAuthHeaders()
        });
        if (!res.ok) {
          const errJson = await res.json().catch(() => null);
          throw new Error(errJson?.message || `Failed to delete document (${res.status})`);
        }
      }
      setDocuments(prev => {
        const updated = (prev || []).filter(d => String(d._id || d.id) !== String(docId));
        saveCollection(KEYS.DOCUMENTS, updated, { broadcast: false });
        return updated;
      });
      addToast({
        title: 'Document Removed 🗑️',
        message: 'Employee document permanently removed from MongoDB cloud storage.',
        type: 'success'
      });
    } catch (err) {
      addToast({
        title: 'Delete Failed',
        message: err?.message || 'Could not remove document.',
        type: 'error'
      });
    }
  };

  const submitDocReview = async (docId, action, rejectionReason = '') => {
    try {
      const res = await fetch(`${API_BASE}/documents/${docId}/review`, {
        method: 'PATCH',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ action, rejectionReason })
      });
      if (!res.ok) throw new Error('Failed to review document');
      addToast(action === 'approve' ? 'Document verified' : 'Document rejected', 'success');
      if (previewDoc && String(previewDoc._id || previewDoc.id) === String(docId)) {
        setPreviewDoc(prev => prev ? { ...prev, status: action === 'approve' ? 'verified' : 'rejected', rejectionReason } : null);
      }
      await fetchDocumentsFromDB();
      if (typeof refreshData === 'function') {
        await refreshData();
      }
    } catch (err) {
      addToast(err?.message || 'Review failed', 'error');
    }
  };

  const handleDocReview = async (docId, action) => {
    if (action === 'reject') {
      setRejectReasonText('');
      setRejectModal({
        type: 'doc',
        docId,
        title: 'Reject Document',
        subtitle: 'Provide a clear reason so the employee knows what to re-upload.'
      });
      return;
    }
    await submitDocReview(docId, action, '');
  };

  if (!canAccessDocs) {
    return (
      <div className="flex flex-col items-center justify-center p-[60px_20px] text-center bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 my-6 mx-auto max-w-[540px]">
        <div className="w-14 h-14 rounded-[14px] bg-red-50 border border-red-100 flex items-center justify-center text-red-600 mb-4">
          <FolderLock size={28} />
        </div>
        <h3 className="text-lg font-extrabold text-slate-900 dark:text-slate-100 m-0 mb-2">
          Documentation Access Restricted
        </h3>
        <p className="text-[13.5px] text-slate-500 dark:text-slate-400 leading-normal m-0 mb-4">
          Company documents and KYC records are restricted to HR & Administrators by default. Please contact your administrator if you require documentation access.
        </p>
      </div>
    );
  }

  const filteredDocs = (documents || []).filter(doc => {
    // Regular employees without management access only see company policies or documents assigned to them
    if (!canManage) {
      const isPublicPolicy = doc.docType === 'Company Policy' || doc.docType === 'Handbook';
      const isMyDoc = doc.employeeCode === currentUser?.employeeCode || doc.employeeName?.toLowerCase() === currentUser?.name?.toLowerCase();
      if (!isPublicPolicy && !isMyDoc) return false;
    }

    const matchesSearch =
      (doc.title || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
      (doc.employeeName || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
      (doc.docType || '').toLowerCase().includes(searchTerm.toLowerCase());

    const matchesCat = selectedCategory === 'all' || doc.docType === selectedCategory;
    return matchesSearch && matchesCat;
  });

  return (
    <div className="flex flex-col gap-5 min-h-full">
      {/* Header Bar */}
      <div className="flex items-center justify-between flex-wrap gap-2.5 py-1">
        <div className="flex items-center gap-2">
          <h1 className="m-0 text-[19px] font-extrabold text-slate-900 dark:text-slate-100 tracking-tight">Documents & KYC</h1>
          <span className="text-[11px] py-0.5 px-2 rounded-full bg-green-100 dark:bg-green-950/50 text-green-700 dark:text-green-400 font-semibold">
            Verified Cloud
          </span>
        </div>

        <button
          onClick={() => setIsUploadOpen(true)}
          className="inline-flex items-center justify-center gap-1.5 px-3 h-[32px] rounded-md bg-blue-600 text-white border-none text-xs font-bold cursor-pointer shadow-sm hover:bg-blue-700 transition-colors w-full sm:w-auto"
        >
          <Upload size={14} />
          Upload Document
        </button>
      </div>

      {/* Pending Onboarding Document Verifications (Admin reviews HR/TL + Members; TL/HR reviews Members) */}
      {canReviewOnboarding && (() => {
        const reviewerIsAdmin = isAdmin(currentUser);
        const onboardingEmps = (employees || []).filter(e => {
          if (!['pending_review', 'rejected', 'pending_documents'].includes(e.onboardingStatus)) return false;
          if (String(e._id) === String(currentUser?._id)) return false;
          const sysRole = String(e.systemRole || '').toLowerCase();
          const roleTitle = String(e.role || '').toLowerCase();
          const isElevated = sysRole === 'admin' || sysRole === 'hr' || sysRole === 'team_leader' || roleTitle.includes('lead') || roleTitle.includes('hr');
          if (isElevated && !reviewerIsAdmin) return false;
          return true;
        });
        if (onboardingEmps.length === 0) return null;

        const submitOnboardingDecision = async (emp, action, rejectionReason = '') => {
          try {
            const res = await fetch(`${API_BASE}/documents/onboarding-decision`, {
              method: 'POST',
              headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
              body: JSON.stringify({
                employeeId: emp._id,
                employeeCode: emp.employeeCode,
                action,
                rejectionReason
              })
            });
            const json = await res.json().catch(() => null);
            if (!res.ok) throw new Error(json?.message || 'Action failed');
            addToast(json?.message || 'Updated onboarding status', 'success');
            if (typeof refreshData === 'function') refreshData();
            await fetchDocumentsFromDB();
          } catch (err) {
            addToast(err?.message || 'Failed to update onboarding', 'error');
          }
        };

        const handleOnboardingDecision = async (emp, action) => {
          if (action === 'reject') {
            setRejectReasonText('');
            setRejectModal({
              type: 'onboarding',
              emp,
              title: `Reject ${emp.name}'s Onboarding`,
              subtitle: 'Explain what needs to be corrected or re-uploaded.'
            });
            return;
          }
          await submitOnboardingDecision(emp, action, '');
        };

        return (
          <div className="bg-white dark:bg-slate-900 rounded-xl border border-amber-200 dark:border-amber-800/60 p-4 flex flex-col gap-3">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div className="flex items-center gap-2">
                <ShieldCheck size={16} className="text-amber-600" />
                <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100 m-0">
                  Pending Onboarding Approvals ({onboardingEmps.length})
                </h2>
              </div>
              <span className="text-[11px] text-slate-500">
                First-time document verification before CRM entry
              </span>
            </div>

            <div className="flex flex-col gap-2.5">
              {onboardingEmps.map(emp => {
                const empDocs = (documents || []).filter(d =>
                  (emp.employeeCode && String(d.employeeCode || '').toUpperCase() === String(emp.employeeCode).toUpperCase()) ||
                  (emp._id && String(d.employeeId) === String(emp._id))
                );
                const hasRejectedDocs = empDocs.some(d => d.status === 'rejected');
                return (
                  <div key={emp._id || emp.employeeCode} className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 flex flex-col gap-2">
                    <div className="flex items-center justify-between flex-wrap gap-2">
                      <div className="text-xs">
                        <strong className="text-slate-900 dark:text-slate-100">{emp.name}</strong>{' '}
                        <span className="text-slate-500">({emp.employeeCode} • {emp.department})</span>
                        <span className={`ml-2 px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          emp.onboardingStatus === 'pending_review'
                            ? 'bg-amber-100 text-amber-800'
                            : emp.onboardingStatus === 'rejected'
                            ? 'bg-red-100 text-red-700'
                            : 'bg-slate-200 text-slate-700'
                        }`}>
                          {emp.onboardingStatus === 'pending_review' ? 'Ready for Review' : emp.onboardingStatus === 'rejected' ? 'Rejected (Re-upload)' : 'Awaiting Upload'}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={hasRejectedDocs}
                          title={hasRejectedDocs ? 'Cannot unlock CRM while rejected documents are pending re-upload' : 'Approve all documents and unlock CRM'}
                          onClick={() => handleOnboardingDecision(emp, 'approve')}
                          className={`px-2.5 py-1 rounded text-white text-[11px] font-bold border-0 ${
                            hasRejectedDocs
                              ? 'bg-slate-400 cursor-not-allowed opacity-70'
                              : 'bg-emerald-600 hover:bg-emerald-700 cursor-pointer'
                          }`}
                        >
                          Approve & Unlock CRM
                        </button>
                        <button
                          type="button"
                          onClick={() => handleOnboardingDecision(emp, 'reject')}
                          className="px-2.5 py-1 rounded bg-red-600 hover:bg-red-700 text-white text-[11px] font-bold border-0 cursor-pointer"
                        >
                          Reject
                        </button>
                      </div>
                    </div>

                    {empDocs.length > 0 ? (
                      <div className="flex flex-wrap gap-2">
                        {empDocs.map(doc => (
                          <div key={doc._id || doc.id} className="flex items-center gap-1.5 px-2 py-1 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px]">
                            <button
                              type="button"
                              onClick={() => handlePreview(doc)}
                              disabled={loadingPreviewId === (doc._id || doc.id)}
                              className="text-blue-600 hover:underline font-semibold bg-transparent border-0 p-0 cursor-pointer disabled:opacity-50"
                              title="Preview document photo / PDF"
                            >
                              {loadingPreviewId === (doc._id || doc.id) ? 'Loading...' : doc.docType}
                            </button>
                            <span className={`text-[10px] font-bold ${
                              doc.status === 'verified'
                                ? 'text-emerald-600'
                                : doc.status === 'rejected'
                                ? 'text-red-600'
                                : doc.isReuploaded
                                ? 'text-indigo-600'
                                : 'text-amber-600'
                            }`}>
                              ({doc.status === 'pending' && doc.isReuploaded ? 'Re-uploaded' : doc.status})
                            </span>
                            {doc.status !== 'verified' && (
                              <button
                                type="button"
                                onClick={() => handleDocReview(doc._id || doc.id, 'approve')}
                                className="text-emerald-600 font-bold bg-transparent border-0 p-0 cursor-pointer"
                                title="Approve document"
                              >
                                ✓
                              </button>
                            )}
                            {doc.status !== 'rejected' && (
                              <button
                                type="button"
                                onClick={() => handleDocReview(doc._id || doc.id, 'reject')}
                                className="text-red-600 font-bold bg-transparent border-0 p-0 cursor-pointer"
                                title="Reject document"
                              >
                                ✕
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="text-[11px] text-slate-400">No documents uploaded yet.</div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        );
      })()}

      {/* Metric Cards - Compact High-Density Grid */}
      {(() => {
        const totalBytes = (documents || []).reduce((sum, d) => sum + (Number(d.fileSizeBytes) || 0), 0);
        const activeEmps = (employees || []).filter(e => !['resigned', 'inactive', 'terminated', 'suspended', 'archived'].includes(String(e?.status || 'active').toLowerCase()));
        const uniqueCoveredCodes = new Set((documents || []).map(d => String(d.employeeCode || '').toUpperCase()).filter(c => c && c !== 'COMPANY'));
        return (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div className="bg-white dark:bg-slate-900 rounded-[10px] p-[10px_14px] border border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Total KYC Documents</span>
                <div className="text-lg font-extrabold text-slate-900 dark:text-slate-100 mt-0.5">
                  {filteredDocs.length} <span className="text-xs font-semibold text-slate-500">Files</span>
                </div>
                <span className="text-[10.5px] text-green-600 font-bold">● Synced with MongoDB Cloud</span>
              </div>
              <div className="w-8 h-8 rounded-lg bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center">
                <FileText size={16} />
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 rounded-[10px] p-[10px_14px] border border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Employees with Docs</span>
                <div className="text-lg font-extrabold text-green-600 dark:text-green-400 mt-0.5">
                  {Math.min(uniqueCoveredCodes.size, activeEmps.length)} / {activeEmps.length} <span className="text-xs font-semibold text-slate-500">Active</span>
                </div>
                <span className="text-[10.5px] text-slate-500 dark:text-slate-400">Live onboarding KYC coverage</span>
              </div>
              <div className="w-8 h-8 rounded-lg bg-green-100 dark:bg-green-950/60 text-green-600 dark:text-green-400 flex items-center justify-center">
                <ShieldCheck size={16} />
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 rounded-[10px] p-[10px_14px] border border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Cloud Storage Used</span>
                <div className="text-lg font-extrabold text-blue-600 dark:text-blue-400 mt-0.5">
                  {formatTotalBytes(totalBytes)}
                </div>
                <span className="text-[10.5px] text-slate-500 dark:text-slate-400">MongoDB Atlas Active</span>
              </div>
              <div className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center">
                <FolderLock size={16} />
              </div>
            </div>
          </div>
        );
      })()}

      {/* Main Table Card */}
      <div className="bg-white dark:bg-slate-900 rounded-[10px] border border-slate-200 dark:border-slate-800 overflow-hidden shadow-[0_1px_2px_rgba(0,0,0,0.02)]">
        {/* Filter / Search Bar */}
        <div className="p-2 px-3 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2.5 flex-wrap">
          <div className="flex items-center gap-1.5 px-2.5 h-[30px] rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 w-full sm:w-60 min-w-0 flex-1">
            <Search size={13} color="#94a3b8" />
            <input
              type="text"
              placeholder="Search document or employee..."
              value={searchTerm}
              onChange={e => setSearchTerm(e.target.value)}
              className="border-none bg-transparent outline-none text-xs w-full text-slate-900 dark:text-slate-100"
            />
          </div>

          <select
            value={selectedCategory}
            onChange={e => setSelectedCategory(e.target.value)}
            className="h-[30px] px-2.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-slate-100 outline-none w-full sm:w-auto"
          >
            <option value="all">All Document Types</option>
            <option value="Aadhaar Card">Aadhaar Card</option>
            <option value="PAN Card">PAN Card</option>
            <option value="Offer Letter">Offer Letter</option>
            <option value="Appointment Letter">Appointment Letter</option>
            <option value="Relieving / Experience Letter">Relieving Letter</option>
            <option value="Bank Passbook / Cheque">Bank Passbook / Cheque</option>
            <option value="Educational Certificates">Educational Certificates</option>
            <option value="Company Policy">Company Policy</option>
            <option value="Handbook">Employee Handbook</option>
          </select>
        </div>

        {/* Employee-Grouped Documents List */}
        <div className="divide-y divide-slate-100 dark:divide-slate-800">
          {loadingDocs ? (
            <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
              Loading documents from cloud storage...
            </div>
          ) : filteredDocs.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
              No documents uploaded yet. Click &quot;Upload Document&quot; to store Aadhaar, PAN, Offer Letters or Policies in MongoDB Cloud.
            </div>
          ) : (() => {
            const groupsMap = new Map();
            filteredDocs.forEach(doc => {
              const isCompanyWide = !doc.employeeCode && !doc.employeeId && !doc.employeeName;
              const groupKey = isCompanyWide
                ? '__company__'
                : String(doc.employeeCode || doc.employeeId || doc.employeeName).trim().toUpperCase();
              if (!groupsMap.has(groupKey)) {
                groupsMap.set(groupKey, {
                  key: groupKey,
                  name: isCompanyWide ? 'Company-Wide Policies & Handbooks' : (doc.employeeName || doc.employeeCode || 'Employee'),
                  code: doc.employeeCode || '',
                  department: doc.department || '',
                  avatar: doc.employeeAvatar || '',
                  isCompanyWide,
                  docs: [],
                  totalBytes: 0,
                  latestDate: doc.uploadDate || ''
                });
              }
              const grp = groupsMap.get(groupKey);
              grp.docs.push(doc);
              grp.totalBytes += Number(doc.fileSizeBytes) || 0;
              if (!grp.avatar && doc.employeeAvatar) grp.avatar = doc.employeeAvatar;
              if (doc.uploadDate && (!grp.latestDate || doc.uploadDate > grp.latestDate)) {
                grp.latestDate = doc.uploadDate;
              }
            });

            const groups = Array.from(groupsMap.values());
            const isFiltering = Boolean(searchTerm.trim() || selectedCategory !== 'all');

            return groups.map(grp => {
              const isExpanded = isFiltering || !canManage || Boolean(expandedEmpKeys[grp.key]);
              const verifiedCount = grp.docs.filter(d => !d.status || d.status === 'verified').length;
              const reuploadedCount = grp.docs.filter(d => d.status === 'pending' && d.isReuploaded).length;
              const pendingCount = grp.docs.filter(d => d.status === 'pending' && !d.isReuploaded).length;
              const rejectedCount = grp.docs.filter(d => d.status === 'rejected').length;
              const latestVerifier = grp.docs.find(d => d.verifiedBy)?.verifiedBy || '';

              return (
                <div key={grp.key} className="bg-white dark:bg-slate-900">
                  {/* Clickable Employee Summary Row */}
                  <button
                    type="button"
                    onClick={() => setExpandedEmpKeys(prev => ({ ...prev, [grp.key]: !isExpanded }))}
                    className="w-full text-left px-3.5 py-2.5 flex items-center justify-between flex-wrap gap-2 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors bg-transparent border-0 cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="text-slate-400 shrink-0">
                        {isExpanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                      </span>
                      {grp.avatar ? (
                        <img
                          src={grp.avatar}
                          alt={grp.name}
                          className="w-7 h-7 rounded-full object-cover shrink-0"
                        />
                      ) : (
                        <div className="w-7 h-7 rounded-full bg-blue-100 dark:bg-blue-900/60 text-blue-700 dark:text-blue-300 text-xs font-bold flex items-center justify-center shrink-0">
                          {grp.isCompanyWide ? 'C' : grp.name.charAt(0).toUpperCase()}
                        </div>
                      )}
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                          {grp.name}
                          {grp.code && <span className="ml-1.5 font-semibold text-slate-500">({grp.code})</span>}
                        </div>
                        <div className="text-[10.5px] text-slate-500 dark:text-slate-400 truncate">
                          {grp.department || (grp.isCompanyWide ? 'Organization Documents' : 'Employee')} • {grp.docs.length} {grp.docs.length === 1 ? 'document' : 'documents'} • {formatTotalBytes(grp.totalBytes)}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 flex-wrap">
                      {verifiedCount > 0 && (
                        <span className="inline-flex items-center gap-1 py-0.5 px-2 rounded-full bg-green-100 dark:bg-green-950/60 text-green-700 dark:text-green-400 text-[10.5px] font-bold">
                          <CheckCircle size={11} />
                          {verifiedCount} Verified
                        </span>
                      )}
                      {reuploadedCount > 0 && (
                        <span className="inline-flex items-center gap-1 py-0.5 px-2 rounded-full bg-indigo-100 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 text-[10.5px] font-bold">
                          <RefreshCw size={11} />
                          {reuploadedCount} Re-uploaded
                        </span>
                      )}
                      {pendingCount > 0 && (
                        <span className="inline-flex items-center gap-1 py-0.5 px-2 rounded-full bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-400 text-[10.5px] font-bold">
                          <Clock size={11} />
                          {pendingCount} Pending
                        </span>
                      )}
                      {rejectedCount > 0 && (
                        <span className="inline-flex items-center gap-1 py-0.5 px-2 rounded-full bg-red-100 dark:bg-red-950/60 text-red-700 dark:text-red-400 text-[10.5px] font-bold">
                          <XCircle size={11} />
                          {rejectedCount} Rejected
                        </span>
                      )}
                      {latestVerifier && (
                        <span className="text-[10.5px] text-emerald-700 dark:text-emerald-400 font-semibold hidden md:inline">
                          Checked by {latestVerifier}
                        </span>
                      )}
                      {grp.latestDate && (
                        <span className="text-[10.5px] text-slate-400 hidden sm:inline">
                          Updated {grp.latestDate}
                        </span>
                      )}
                    </div>
                  </button>

                  {/* Expanded Employee Documents Table */}
                  {isExpanded && (
                    <div className="overflow-x-auto border-t border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/30">
                      <table className="w-full border-collapse text-left text-xs">
                        <thead>
                          <tr className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 font-bold text-[10.5px] uppercase tracking-wider">
                            <th className="py-1.5 px-3 pl-10 whitespace-nowrap">Document Name</th>
                            <th className="py-1.5 px-3 whitespace-nowrap">Type</th>
                            <th className="py-1.5 px-3 whitespace-nowrap">Size</th>
                            <th className="py-1.5 px-3 whitespace-nowrap">Upload Date</th>
                            <th className="py-1.5 px-3 whitespace-nowrap">Status</th>
                            <th className="py-1.5 px-3 text-right whitespace-nowrap">Actions</th>
                          </tr>
                        </thead>
                        <tbody>
                          {grp.docs.map(doc => {
                            const rowId = doc._id || doc.id;
                            const canDeleteDoc = canManage || (currentUser?.employeeCode && String(doc.employeeCode || '').toUpperCase() === String(currentUser.employeeCode).toUpperCase());
                            return (
                              <tr
                                key={rowId}
                                className="border-b border-slate-100 dark:border-slate-800/80 last:border-b-0 hover:bg-white dark:hover:bg-slate-800/40 transition-colors"
                              >
                                <td className="py-1.5 px-3 pl-10 whitespace-nowrap">
                                  <div className="flex items-center gap-2">
                                    <div className="w-[24px] h-[24px] rounded-md bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
                                      <FileText size={13} />
                                    </div>
                                    <div>
                                      <div className="font-bold text-slate-900 dark:text-slate-100">{doc.title}</div>
                                      <div className="text-[10.5px] text-slate-500 dark:text-slate-400">{doc.fileName}</div>
                                    </div>
                                  </div>
                                </td>
                                <td className="py-1.5 px-3 text-slate-700 dark:text-slate-300 whitespace-nowrap">{doc.docType}</td>
                                <td className="py-1.5 px-3 text-slate-500 dark:text-slate-400 whitespace-nowrap">{doc.fileSize}</td>
                                <td className="py-1.5 px-3 whitespace-nowrap">
                                  <div className="text-slate-600 dark:text-slate-300 font-medium">{doc.uploadDate}</div>
                                  {doc.uploadedBy && (
                                    <div className="text-[10px] text-slate-400">by {doc.uploadedBy}</div>
                                  )}
                                </td>
                                <td className="py-1.5 px-3 whitespace-nowrap">
                                  {doc.status === 'pending' && doc.isReuploaded ? (
                                    <span className="inline-flex items-center gap-1 py-0.5 px-[7px] rounded-[10px] bg-indigo-100 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 text-[10.5px] font-bold">
                                      <RefreshCw size={11} />
                                      Re-uploaded
                                    </span>
                                  ) : doc.status === 'pending' ? (
                                    <span className="inline-flex items-center gap-1 py-0.5 px-[7px] rounded-[10px] bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-400 text-[10.5px] font-bold">
                                      <Clock size={11} />
                                      Pending
                                    </span>
                                  ) : doc.status === 'rejected' ? (
                                    <div className="flex flex-col">
                                      <span
                                        title={doc.rejectionReason || 'Rejected'}
                                        className="inline-flex items-center gap-1 py-0.5 px-[7px] rounded-[10px] bg-red-100 dark:bg-red-950/60 text-red-700 dark:text-red-400 text-[10.5px] font-bold w-fit"
                                      >
                                        <XCircle size={11} />
                                        Rejected
                                      </span>
                                      {doc.verifiedBy && (
                                        <span className="text-[10px] text-slate-400 mt-0.5">by {doc.verifiedBy}</span>
                                      )}
                                    </div>
                                  ) : (
                                    <div className="flex flex-col">
                                      <span className="inline-flex items-center gap-1 py-0.5 px-[7px] rounded-[10px] bg-green-100 dark:bg-green-950/60 text-green-700 dark:text-green-400 text-[10.5px] font-bold w-fit">
                                        <CheckCircle size={11} />
                                        Verified
                                      </span>
                                      {doc.verifiedBy && (
                                        <span className="text-[10px] text-slate-400 mt-0.5">by {doc.verifiedBy}</span>
                                      )}
                                    </div>
                                  )}
                                </td>
                                <td className="py-1.5 px-3 text-right whitespace-nowrap">
                                  <div className="inline-flex items-center gap-1">
                                    <button
                                      onClick={() => handlePreview(doc)}
                                      disabled={loadingPreviewId === rowId}
                                      className="bg-slate-100 dark:bg-slate-800 border-none text-indigo-600 dark:text-indigo-400 w-6 h-6 rounded-[5px] inline-flex items-center justify-center cursor-pointer hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors disabled:opacity-50"
                                      title="Preview Document"
                                    >
                                      <Eye size={13} />
                                    </button>
                                    <button
                                      onClick={() => handleDownload(doc)}
                                      disabled={downloadingId === rowId}
                                      className="bg-slate-100 dark:bg-slate-800 border-none text-blue-600 dark:text-blue-400 w-6 h-6 rounded-[5px] inline-flex items-center justify-center cursor-pointer hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors disabled:opacity-50"
                                      title="Download Document"
                                    >
                                      <Download size={13} />
                                    </button>
                                    {canDeleteDoc && (
                                      <button
                                        onClick={() => handleDelete(doc)}
                                        className="bg-red-100 dark:bg-red-950/60 border-none text-red-600 dark:text-red-400 w-6 h-6 rounded-[5px] inline-flex items-center justify-center cursor-pointer hover:bg-red-200 dark:hover:bg-red-900/60 transition-colors"
                                        title="Delete Document"
                                      >
                                        <Trash2 size={13} />
                                      </button>
                                    )}
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              );
            });
          })()}
        </div>
      </div>

      <UploadDocumentModal
        isOpen={isUploadOpen}
        onClose={() => setIsUploadOpen(false)}
        onDocumentUploaded={handleDocumentUploaded}
      />

      {/* Document Photo / PDF Preview Modal */}
      {previewDoc && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
          onClick={() => setPreviewDoc(null)}
        >
          <div
            className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-700 max-w-4xl w-full max-h-[92vh] flex flex-col overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between flex-wrap gap-2 px-4 py-3 border-b border-slate-200 dark:border-slate-700">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h3 className="m-0 text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                    {previewDoc.title || previewDoc.docType}
                  </h3>
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                    previewDoc.status === 'verified'
                      ? 'bg-emerald-100 text-emerald-700'
                      : previewDoc.status === 'rejected'
                      ? 'bg-red-100 text-red-700'
                      : 'bg-amber-100 text-amber-800'
                  }`}>
                    {previewDoc.status === 'verified' ? 'Verified' : previewDoc.status === 'rejected' ? 'Rejected' : 'Pending'}
                  </span>
                </div>
                <p className="m-0 text-[11px] text-slate-500 truncate">
                  {previewDoc.employeeName} {previewDoc.employeeCode ? `(${previewDoc.employeeCode})` : ''} • {previewDoc.fileName}
                  {previewDoc.verifiedBy ? ` • ${previewDoc.status === 'rejected' ? 'Rejected' : 'Verified'} by ${previewDoc.verifiedBy}` : ''}
                </p>
              </div>
              <div className="flex items-center gap-1.5 flex-wrap">
                {(previewDoc.fileDataUrl?.startsWith('data:image/') || String(previewDoc.mimeType || '').startsWith('image/')) && (
                  <div className="inline-flex items-center gap-1 bg-slate-100 dark:bg-slate-800 px-1.5 py-1 rounded-lg mr-1">
                    <button
                      type="button"
                      onClick={() => setPreviewZoom(z => Math.max(0.5, +(z - 0.25).toFixed(2)))}
                      className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 bg-transparent border-0 cursor-pointer"
                      title="Zoom Out"
                    >
                      <ZoomOut size={14} />
                    </button>
                    <button
                      type="button"
                      onClick={() => { setPreviewZoom(1); setPreviewRotation(0); }}
                      className="px-1.5 py-0.5 rounded hover:bg-slate-200 dark:hover:bg-slate-700 text-[11px] font-bold text-slate-700 dark:text-slate-200 bg-transparent border-0 cursor-pointer min-w-[44px]"
                      title="Reset Zoom (100%)"
                    >
                      {Math.round(previewZoom * 100)}%
                    </button>
                    <button
                      type="button"
                      onClick={() => setPreviewZoom(z => Math.min(4, +(z + 0.25).toFixed(2)))}
                      className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 bg-transparent border-0 cursor-pointer"
                      title="Zoom In"
                    >
                      <ZoomIn size={14} />
                    </button>
                    <button
                      type="button"
                      onClick={() => setPreviewRotation(r => (r + 90) % 360)}
                      className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 bg-transparent border-0 cursor-pointer"
                      title="Rotate 90°"
                    >
                      <RotateCw size={14} />
                    </button>
                  </div>
                )}
                {canReviewOnboarding && previewDoc.status !== 'verified' && (
                  <button
                    type="button"
                    onClick={() => handleDocReview(previewDoc._id || previewDoc.id, 'approve')}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold border-0 cursor-pointer"
                  >
                    <CheckCircle size={13} />
                    Verify
                  </button>
                )}
                {canReviewOnboarding && previewDoc.status !== 'rejected' && (
                  <button
                    type="button"
                    onClick={() => handleDocReview(previewDoc._id || previewDoc.id, 'reject')}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold border-0 cursor-pointer"
                  >
                    <XCircle size={13} />
                    Reject
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleDownload(previewDoc)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold border-0 cursor-pointer"
                >
                  <Download size={13} />
                  Download
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewDoc(null)}
                  className="p-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 border-0 cursor-pointer"
                  title="Close"
                >
                  <X size={15} />
                </button>
              </div>
            </div>
            <div
              className="p-4 overflow-auto flex-1 flex items-center justify-center bg-slate-100 dark:bg-slate-950 min-h-[360px]"
              onWheel={(e) => {
                if (previewDoc.fileDataUrl?.startsWith('data:image/') || String(previewDoc.mimeType || '').startsWith('image/')) {
                  if (e.ctrlKey || e.deltaY !== 0) {
                    e.preventDefault();
                    setPreviewZoom(z => {
                      const step = e.deltaY < 0 ? 0.15 : -0.15;
                      return Math.min(4, Math.max(0.5, +(z + step).toFixed(2)));
                    });
                  }
                }
              }}
            >
              {previewDoc.fileDataUrl?.startsWith('data:image/') || String(previewDoc.mimeType || '').startsWith('image/') ? (
                <div className="flex items-center justify-center p-2">
                  <img
                    src={previewDoc.fileDataUrl}
                    alt={previewDoc.fileName || previewDoc.docType}
                    onClick={() => setPreviewZoom(z => (z >= 2 ? 1 : +(z + 0.5).toFixed(2)))}
                    style={{
                      transform: `scale(${previewZoom}) rotate(${previewRotation}deg)`,
                      transformOrigin: 'center center'
                    }}
                    className="max-w-full max-h-[70vh] rounded-lg object-contain shadow transition-transform duration-150 cursor-zoom-in"
                    title="Click or scroll to zoom"
                  />
                </div>
              ) : previewDoc.fileDataUrl?.startsWith('data:application/pdf') || String(previewDoc.mimeType || '').includes('pdf') ? (
                <iframe
                  src={previewDoc.fileDataUrl}
                  title={previewDoc.fileName || previewDoc.docType}
                  className="w-full h-[72vh] rounded-lg border border-slate-200 dark:border-slate-700"
                />
              ) : (
                <div className="text-center py-8 text-xs text-slate-500">
                  <p className="mb-3">Inline preview is not supported for this file type ({previewDoc.mimeType || 'file'}).</p>
                  <button
                    type="button"
                    onClick={() => handleDownload(previewDoc)}
                    className="px-3 py-1.5 rounded-lg bg-blue-600 text-white font-semibold border-0 cursor-pointer"
                  >
                    Download {previewDoc.fileName}
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Clean In-App Rejection Reason Modal (replaces browser window.prompt) */}
      {rejectModal && (
        <div className="fixed inset-0 z-[1070] bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-4 animate-fadeIn">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-2xl w-full max-w-md overflow-hidden">
            <div className="p-4 px-5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between bg-rose-50/60 dark:bg-rose-950/20">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-rose-100 dark:bg-rose-900/60 text-rose-600 dark:text-rose-400 flex items-center justify-center">
                  <XCircle size={17} />
                </div>
                <div>
                  <h3 className="text-sm font-extrabold text-slate-900 dark:text-slate-100 m-0">{rejectModal.title}</h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 m-0">{rejectModal.subtitle}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => !submittingReject && setRejectModal(null)}
                className="w-7 h-7 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-500 hover:text-slate-700 cursor-pointer"
              >
                <X size={14} />
              </button>
            </div>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!rejectReasonText.trim() || submittingReject) return;
                setSubmittingReject(true);
                try {
                  if (rejectModal.type === 'doc') {
                    await submitDocReview(rejectModal.docId, 'reject', rejectReasonText.trim());
                  } else if (rejectModal.type === 'onboarding' && rejectModal.emp) {
                    const res = await fetch(`${API_BASE}/documents/onboarding-decision`, {
                      method: 'POST',
                      headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
                      body: JSON.stringify({
                        employeeId: rejectModal.emp._id,
                        employeeCode: rejectModal.emp.employeeCode,
                        action: 'reject',
                        rejectionReason: rejectReasonText.trim()
                      })
                    });
                    const json = await res.json().catch(() => null);
                    if (!res.ok) throw new Error(json?.message || 'Action failed');
                    addToast(json?.message || 'Updated onboarding status', 'success');
                    if (typeof refreshData === 'function') refreshData();
                    await fetchDocumentsFromDB();
                  }
                  setRejectModal(null);
                  setRejectReasonText('');
                } catch (err) {
                  addToast(err?.message || 'Failed to reject', 'error');
                } finally {
                  setSubmittingReject(false);
                }
              }}
              className="p-4 px-5 flex flex-col gap-3"
            >
              <div className="flex flex-wrap gap-1.5">
                {['Blurry / unreadable image', 'Wrong document uploaded', 'Expired or incomplete document', 'Name / details mismatch'].map(preset => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setRejectReasonText(preset)}
                    className="px-2.5 py-1 rounded-full bg-slate-100 dark:bg-slate-800 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-slate-600 dark:text-slate-300 hover:text-rose-700 dark:hover:text-rose-300 border border-slate-200 dark:border-slate-700 text-[11px] font-semibold cursor-pointer transition-colors"
                  >
                    {preset}
                  </button>
                ))}
              </div>

              <textarea
                rows={3}
                value={rejectReasonText}
                onChange={(e) => setRejectReasonText(e.target.value)}
                placeholder="Enter rejection reason..."
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 p-2.5 text-xs text-slate-900 dark:text-slate-100 outline-none focus:border-rose-500 resize-none"
                required
                autoFocus
              />

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setRejectModal(null)}
                  disabled={submittingReject}
                  className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-xs font-bold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!rejectReasonText.trim() || submittingReject}
                  className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer border-0 disabled:opacity-50"
                >
                  {submittingReject ? 'Rejecting...' : 'Confirm Reject'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
