const mongoose = require('mongoose');
const Document = require('../models/Document');
const Employee = require('../models/Employee');
const asyncHandler = require('../../../shared/middleware/asyncHandler');
const { getIstDateString } = require('../../../shared/utils/dateUtils');
const { emitToAll } = require('../../../shared/socket/socketManager');

const isReviewerAdmin = (u) => Boolean(
  u && (
    u.isAdmin ||
    u.isSuperAdmin ||
    u.isDelegatedAdmin ||
    u.systemRole === 'admin' ||
    u.permissions?.allAccess
  )
);

const isElevatedOnboardingTarget = (emp) => {
  if (!emp) return false;
  const sysRole = String(emp.systemRole || '').toLowerCase();
  const roleTitle = String(emp.role || '').toLowerCase();
  return (
    sysRole === 'admin' ||
    sysRole === 'hr' ||
    sysRole === 'team_leader' ||
    roleTitle.includes('lead') ||
    roleTitle.includes('hr') ||
    roleTitle.includes('manager')
  );
};

const canReviewOnboardingDocs = (u) => Boolean(
  u && (
    isReviewerAdmin(u) ||
    u.systemRole === 'hr' ||
    u.systemRole === 'team_leader' ||
    String(u.role || '').toLowerCase().includes('lead') ||
    u.permissions?.manageDocuments ||
    u.permissions?.manageEmployees ||
    u.permissions?.documentation
  )
);

const canManageDocs = (u) => Boolean(
  u && (
    canReviewOnboardingDocs(u)
  )
);

const isDocAccessibleToUser = (doc, u) => {
  if (!doc || !u) return false;
  if (canManageDocs(u)) return true;
  if (['Company Policy', 'Handbook'].includes(doc.docType)) return true;
  const myId = String(u._id || u.id || '');
  const myCode = String(u.employeeCode || '').toUpperCase();
  const docEmpId = String(doc.employeeId || '').trim();
  const docUploaderId = String(doc.uploadedById || '').trim();
  if (docEmpId || docUploaderId) {
    return Boolean(myId && (docEmpId === myId || docUploaderId === myId));
  }
  return Boolean(myCode && String(doc.employeeCode || '').toUpperCase() === myCode);
};

// ─── GET /api/documents ──────────────────────────────────────────────────────
exports.getDocuments = asyncHandler(async (req, res) => {
  const u = req.user;
  let filter = {};
  if (!canManageDocs(u) && u) {
    const myId = String(u._id || u.id || '');
    const myCode = String(u.employeeCode || '').toUpperCase();
    const orClauses = [
      { docType: { $in: ['Company Policy', 'Handbook'] } }
    ];
    if (myId) orClauses.push({ employeeId: myId }, { uploadedById: myId });
    if (myCode) orClauses.push({ employeeCode: myCode, employeeId: { $in: [null, ''] } });
    filter = { $or: orClauses };
  }

  // Exclude heavy fileDataUrl from list response for blazing-fast loads
  const docs = await Document.find(filter)
    .select('-fileDataUrl')
    .sort({ createdAt: -1 })
    .lean();

  const formatted = docs.map(d => ({
    ...d,
    id: String(d._id),
    hasFile: Number(d.fileSizeBytes || 0) > 0
  }));

  res.json({ success: true, count: formatted.length, data: formatted });
});

// ─── GET /api/documents/:id/download ─────────────────────────────────────────
exports.downloadDocument = asyncHandler(async (req, res) => {
  const u = req.user;
  const { id } = req.params;
  if (!mongoose.Types.ObjectId.isValid(id)) {
    return res.status(400).json({ success: false, message: 'Invalid document ID' });
  }
  const doc = await Document.findById(id).lean();
  if (!doc) {
    return res.status(404).json({ success: false, message: 'Document not found' });
  }

  // Enforce approval hierarchy: HR / TL onboarding docs can ONLY be reviewed by Admin
  if (doc.employeeId || doc.employeeCode) {
    const targetEmp = await Employee.findOne({
      $or: [
        ...(doc.employeeId && mongoose.Types.ObjectId.isValid(String(doc.employeeId)) ? [{ _id: doc.employeeId }] : []),
        ...(doc.employeeCode ? [{ employeeCode: String(doc.employeeCode).toUpperCase() }] : [])
      ]
    }).lean();
    if (targetEmp) {
      if (u && String(targetEmp._id) !== String(u._id) && doc.isOnboarding && isElevatedOnboardingTarget(targetEmp) && !isReviewerAdmin(u)) {
        return res.status(403).json({ success: false, message: 'Only Admin can approve or reject HR / Team Leader documents.' });
      }
    }
  }
  if (!isDocAccessibleToUser(doc, req.user)) {
    return res.status(403).json({ success: false, message: 'Access denied to this document' });
  }

  res.set('Cache-Control', 'private, max-age=86400');
  res.json({
    success: true,
    data: {
      _id: String(doc._id),
      title: doc.title,
      fileName: doc.fileName,
      mimeType: doc.mimeType,
      fileSize: doc.fileSize,
      fileDataUrl: doc.fileDataUrl || ''
    }
  });
});

// ─── POST /api/documents ─────────────────────────────────────────────────────
exports.uploadDocument = asyncHandler(async (req, res) => {
  const u = req.user;
  const payload = { ...(req.body || {}) };
  delete payload._id;
  delete payload.id;

  if (!payload.title || !payload.fileName) {
    return res.status(400).json({ success: false, message: 'Document title and file name are required.' });
  }
  if (typeof payload.fileDataUrl === 'string' && payload.fileDataUrl.length > 8 * 1024 * 1024) {
    return res.status(413).json({ success: false, message: 'File is too large. Maximum allowed file size is 5 MB.' });
  }

  // Non-managers can only upload documents for themselves
  if (!canManageDocs(u) && u) {
    payload.employeeId = String(u._id || u.id || '');
    payload.employeeCode = String(u.employeeCode || '').toUpperCase();
    payload.employeeName = u.name || payload.employeeName || '';
    payload.department = u.department || payload.department || '';
    if (['Company Policy', 'Handbook'].includes(payload.docType)) {
      return res.status(403).json({ success: false, message: 'Only Admin/HR can upload Company Policy documents.' });
    }
  }

  const actorName = u ? (u.name || u.email || 'Admin') : 'Admin';
  const actorLabel = u?.employeeCode ? `${actorName} (${u.employeeCode})` : actorName;
  const normalizedDocType = String(payload.docType || 'Aadhaar Card').trim();
  const normalizedEmpCode = payload.employeeCode ? String(payload.employeeCode).toUpperCase().trim() : '';
  const normalizedEmpId = payload.employeeId ? String(payload.employeeId).trim() : '';

  // Enforce 1 document per docType per employee (replace existing instead of creating duplicates)
  let doc = null;
  const isSingleSlotEmployeeDoc = Boolean(
    (normalizedEmpId || normalizedEmpCode) &&
    !['Company Policy', 'Handbook'].includes(normalizedDocType)
  );

  if (isSingleSlotEmployeeDoc) {
    const empMatchClauses = [];
    if (normalizedEmpId) empMatchClauses.push({ employeeId: normalizedEmpId });
    if (normalizedEmpCode) empMatchClauses.push({ employeeCode: normalizedEmpCode });

    const existingDocs = await Document.find({
      docType: normalizedDocType,
      $or: empMatchClauses
    }).sort({ updatedAt: -1, createdAt: -1 });

    if (existingDocs.length > 0) {
      doc = existingDocs[0];
      const wasRejected = doc.status === 'rejected';
      doc.title = String(payload.title).trim();
      doc.employeeId = normalizedEmpId || doc.employeeId;
      doc.employeeCode = normalizedEmpCode || doc.employeeCode;
      doc.employeeName = payload.employeeName || doc.employeeName;
      doc.employeeAvatar = payload.employeeAvatar || doc.employeeAvatar;
      doc.department = payload.department || doc.department;
      doc.fileName = String(payload.fileName).trim();
      doc.mimeType = payload.mimeType || 'application/octet-stream';
      doc.fileSize = payload.fileSize || '0 KB';
      doc.fileSizeBytes = Number(payload.fileSizeBytes) || 0;
      doc.fileDataUrl = payload.fileDataUrl || '';
      doc.uploadDate = payload.uploadDate || getIstDateString();
      doc.uploadedBy = payload.uploadedBy || actorLabel;
      doc.uploadedById = String(u?._id || u?.id || payload.uploadedById || '');
      doc.uploadedByCode = u?.employeeCode || payload.uploadedByCode || '';
      doc.status = payload.isOnboarding ? 'pending' : (payload.status || 'verified');
      doc.isOnboarding = Boolean(payload.isOnboarding);
      doc.rejectionReason = '';
      doc.isReuploaded = wasRejected;
      if (wasRejected) {
        doc.reuploadedAt = new Date();
      }
      await doc.save();

      // Remove any older duplicate records for the same docType & employee
      if (existingDocs.length > 1) {
        const extraIds = existingDocs.slice(1).map(d => d._id);
        await Document.deleteMany({ _id: { $in: extraIds } });
      }
    }
  }

  if (!doc) {
    doc = await Document.create({
      title: String(payload.title).trim(),
      docType: normalizedDocType,
      employeeId: normalizedEmpId,
      employeeCode: normalizedEmpCode,
      employeeName: payload.employeeName || '',
      employeeAvatar: payload.employeeAvatar || '',
      department: payload.department || '',
      fileName: String(payload.fileName).trim(),
      mimeType: payload.mimeType || 'application/octet-stream',
      fileSize: payload.fileSize || '0 KB',
      fileSizeBytes: Number(payload.fileSizeBytes) || 0,
      fileDataUrl: payload.fileDataUrl || '',
      uploadDate: payload.uploadDate || getIstDateString(),
      uploadedBy: payload.uploadedBy || actorLabel,
      uploadedById: String(u?._id || u?.id || payload.uploadedById || ''),
      uploadedByCode: u?.employeeCode || payload.uploadedByCode || '',
      status: payload.isOnboarding ? 'pending' : (payload.status || 'verified'),
      isOnboarding: Boolean(payload.isOnboarding),
      isReuploaded: false,
      rejectionReason: ''
    });
  }

  const safeDoc = doc.toObject();
  delete safeDoc.fileDataUrl;
  safeDoc.id = String(safeDoc._id);
  safeDoc.hasFile = Number(safeDoc.fileSizeBytes || 0) > 0;

  try {
    emitToAll('document:updated', { action: 'create', item: safeDoc });
  } catch (_) {}

  res.status(201).json({ success: true, data: safeDoc });
});

// ─── DELETE /api/documents/:id ───────────────────────────────────────────────
exports.deleteDocument = asyncHandler(async (req, res) => {
  const u = req.user;
  const { id } = req.params;
  if (!mongoose.Types.ObjectId.isValid(id)) {
    return res.status(400).json({ success: false, message: 'Invalid document ID' });
  }
  const doc = await Document.findById(id);
  if (!doc) {
    return res.status(404).json({ success: false, message: 'Document not found' });
  }

  // Enforce approval hierarchy: HR / TL onboarding docs can ONLY be reviewed by Admin
  if (doc.employeeId || doc.employeeCode) {
    const targetEmp = await Employee.findOne({
      $or: [
        ...(doc.employeeId && mongoose.Types.ObjectId.isValid(String(doc.employeeId)) ? [{ _id: doc.employeeId }] : []),
        ...(doc.employeeCode ? [{ employeeCode: String(doc.employeeCode).toUpperCase() }] : [])
      ]
    }).lean();
    if (targetEmp) {
      if (u && String(targetEmp._id) !== String(u._id) && doc.isOnboarding && isElevatedOnboardingTarget(targetEmp) && !isReviewerAdmin(u)) {
        return res.status(403).json({ success: false, message: 'Only Admin can approve or reject HR / Team Leader documents.' });
      }
    }
  }

  const isOwner = Boolean(u && (
    (doc.uploadedById && String(doc.uploadedById) === String(u._id || u.id)) ||
    (doc.employeeCode && u.employeeCode && String(doc.employeeCode).toUpperCase() === String(u.employeeCode).toUpperCase())
  ));
  if (!canManageDocs(u) && !isOwner) {
    return res.status(403).json({ success: false, message: 'Access denied: You do not have permission to delete this document.' });
  }

  await doc.deleteOne();
  try {
    emitToAll('document:updated', { action: 'delete', id: String(doc._id) });
  } catch (_) {}

  res.json({ success: true, message: 'Document removed', data: { id: String(doc._id) } });
});

// ─── PATCH /api/documents/:id/review ─────────────────────────────────────────
exports.reviewDocument = asyncHandler(async (req, res) => {
  const u = req.user;
  if (!canReviewOnboardingDocs(u)) {
    return res.status(403).json({ success: false, message: 'Access denied: Only TL, HR, or Admin can review documents.' });
  }
  const { id } = req.params;
  if (!mongoose.Types.ObjectId.isValid(id)) {
    return res.status(400).json({ success: false, message: 'Invalid document ID' });
  }
  const doc = await Document.findById(id);
  if (!doc) {
    return res.status(404).json({ success: false, message: 'Document not found' });
  }

  // Enforce approval hierarchy: HR / TL onboarding docs can ONLY be reviewed by Admin
  if (doc.employeeId || doc.employeeCode) {
    const targetEmp = await Employee.findOne({
      $or: [
        ...(doc.employeeId && mongoose.Types.ObjectId.isValid(String(doc.employeeId)) ? [{ _id: doc.employeeId }] : []),
        ...(doc.employeeCode ? [{ employeeCode: String(doc.employeeCode).toUpperCase() }] : [])
      ]
    }).lean();
    if (targetEmp) {
      if (u && String(targetEmp._id) !== String(u._id) && doc.isOnboarding && isElevatedOnboardingTarget(targetEmp) && !isReviewerAdmin(u)) {
        return res.status(403).json({ success: false, message: 'Only Admin can approve or reject HR / Team Leader documents.' });
      }
    }
  }

  const { action, rejectionReason = '' } = req.body || {};
  const reviewerLabel = u?.employeeCode ? `${u.name || 'Reviewer'} (${u.employeeCode})` : (u?.name || 'Reviewer');

  if (action === 'approve') {
    doc.status = 'verified';
    doc.rejectionReason = '';
    doc.isReuploaded = false;
    doc.verifiedBy = reviewerLabel;
    doc.verifiedById = String(u?._id || '');
    doc.verifiedByCode = u?.employeeCode || '';
    doc.verifiedAt = new Date();
  } else if (action === 'reject') {
    doc.status = 'rejected';
    doc.isReuploaded = false;
    doc.rejectionReason = String(rejectionReason || 'Document rejected by reviewer. Please re-upload clearly.').trim();
    doc.verifiedBy = reviewerLabel;
    doc.verifiedById = String(u?._id || '');
    doc.verifiedByCode = u?.employeeCode || '';
    doc.verifiedAt = new Date();
  } else {
    return res.status(400).json({ success: false, message: 'Invalid action. Use approve or reject.' });
  }

  await doc.save();

  // When an employee's document is rejected, send the employee back to the onboarding re-upload gate
  if (action === 'reject' && (doc.employeeId || doc.employeeCode)) {
    const emp = await Employee.findOne({
      $or: [
        ...(doc.employeeId && mongoose.Types.ObjectId.isValid(String(doc.employeeId)) ? [{ _id: doc.employeeId }] : []),
        ...(doc.employeeCode ? [{ employeeCode: String(doc.employeeCode).toUpperCase() }] : [])
      ]
    });
    if (emp && String(emp._id) !== String(u?._id || '')) {
      emp.onboardingStatus = 'rejected';
      emp.onboardingRejectionReason = `${doc.docType}: ${doc.rejectionReason}`;
      emp.onboardingReviewedBy = reviewerLabel;
      emp.onboardingReviewedAt = new Date();
      await emp.save();
      try {
        emitToAll('employee:updated', {
          action: 'onboarding_decision',
          _id: String(emp._id),
          employeeId: String(emp._id),
          employeeCode: emp.employeeCode,
          onboardingStatus: 'rejected',
          onboardingRejectionReason: emp.onboardingRejectionReason || ''
        });
      } catch (_) {}
    }
  }
  const safeDoc = doc.toObject();
  delete safeDoc.fileDataUrl;
  safeDoc.id = String(safeDoc._id);

  try {
    emitToAll('document:updated', { action: 'review', item: safeDoc });
  } catch (_) {}

  res.json({ success: true, data: safeDoc });
});

// ─── POST /api/documents/onboarding-submit ───────────────────────────────────
exports.submitOnboardingDocuments = asyncHandler(async (req, res) => {
  const u = req.user;
  if (!u) {
    return res.status(401).json({ success: false, message: 'Authentication required' });
  }
  const emp = await Employee.findOne({
    $or: [
      ...(mongoose.Types.ObjectId.isValid(String(u._id || '')) ? [{ _id: u._id }] : []),
      ...(u.employeeCode ? [{ employeeCode: String(u.employeeCode).toUpperCase() }] : [])
    ]
  });
  if (!emp) {
    return res.status(404).json({ success: false, message: 'Employee record not found' });
  }
  if (emp.onboardingStatus === 'approved') {
    return res.json({ success: true, data: { onboardingStatus: 'approved' } });
  }

  emp.onboardingStatus = 'pending_review';
  emp.onboardingRejectionReason = '';
  await emp.save();

  try {
    emitToAll('employee:updated', {
      action: 'onboarding_submit',
      _id: String(emp._id),
      employeeId: String(emp._id),
      employeeCode: emp.employeeCode,
      onboardingStatus: 'pending_review',
      onboardingRejectionReason: ''
    });
  } catch (_) {}

  res.json({
    success: true,
    data: { onboardingStatus: emp.onboardingStatus },
    message: 'Documents submitted for TL / HR approval.'
  });
});

// ─── POST /api/documents/onboarding-decision ─────────────────────────────────
exports.decideEmployeeOnboarding = asyncHandler(async (req, res) => {
  const u = req.user;
  if (!canReviewOnboardingDocs(u)) {
    return res.status(403).json({ success: false, message: 'Access denied: Only TL, HR, or Admin can approve or reject onboarding.' });
  }
  const { employeeId, employeeCode, action, rejectionReason = '' } = req.body || {};
  const emp = await Employee.findOne({
    $or: [
      ...(employeeId && mongoose.Types.ObjectId.isValid(String(employeeId)) ? [{ _id: employeeId }] : []),
      ...(employeeCode ? [{ employeeCode: String(employeeCode).toUpperCase() }] : [])
    ]
  });
  if (!emp) {
    return res.status(404).json({ success: false, message: 'Employee not found' });
  }
  if (String(emp._id) === String(u._id)) {
    return res.status(403).json({ success: false, message: 'You cannot approve or reject your own onboarding.' });
  }
  if (isElevatedOnboardingTarget(emp) && !isReviewerAdmin(u)) {
    return res.status(403).json({
      success: false,
      message: 'Only Admin can approve or reject onboarding for HR or Team Leaders.'
    });
  }

  const reviewerLabel = u?.employeeCode ? `${u.name || 'Reviewer'} (${u.employeeCode})` : (u?.name || 'Reviewer');

  if (action === 'approve') {
    const rejectedDocs = await Document.find({
      $or: [{ employeeId: String(emp._id) }, { employeeCode: emp.employeeCode }],
      status: 'rejected'
    }).select('docType').lean();
    if (rejectedDocs.length > 0) {
      return res.status(400).json({
        success: false,
        message: `Cannot unlock CRM: ${rejectedDocs.map(d => d.docType).join(', ')} rejected and must be re-uploaded first.`
      });
    }

    emp.onboardingStatus = 'approved';
    emp.onboardingRejectionReason = '';
    emp.onboardingReviewedBy = reviewerLabel;
    emp.onboardingReviewedAt = new Date();
    await emp.save();

    await Document.updateMany(
      {
        $or: [{ employeeId: String(emp._id) }, { employeeCode: emp.employeeCode, employeeId: { $in: [null, ''] } }],
        status: 'pending'
      },
      {
        $set: {
          status: 'verified',
          rejectionReason: '',
          isReuploaded: false,
          verifiedBy: reviewerLabel,
          verifiedById: String(u?._id || ''),
          verifiedByCode: u?.employeeCode || '',
          verifiedAt: new Date()
        }
      }
    );
  } else if (action === 'reject') {
    emp.onboardingStatus = 'rejected';
    emp.onboardingRejectionReason = String(rejectionReason || 'Please re-upload rejected document(s) clearly.').trim();
    emp.onboardingReviewedBy = reviewerLabel;
    emp.onboardingReviewedAt = new Date();
    await emp.save();
  } else {
    return res.status(400).json({ success: false, message: 'Invalid action. Use approve or reject.' });
  }

  try {
    emitToAll('employee:updated', {
      action: 'onboarding_decision',
      _id: String(emp._id),
      employeeId: String(emp._id),
      employeeCode: emp.employeeCode,
      onboardingStatus: emp.onboardingStatus,
      onboardingRejectionReason: emp.onboardingRejectionReason || ''
    });
    emitToAll('document:updated', { action: 'onboarding_decision', employeeId: String(emp._id) });
  } catch (_) {}

  res.json({
    success: true,
    data: {
      employeeId: String(emp._id),
      employeeCode: emp.employeeCode,
      onboardingStatus: emp.onboardingStatus,
      onboardingRejectionReason: emp.onboardingRejectionReason
    },
    message: action === 'approve' ? `Onboarding approved for ${emp.name}` : `Onboarding rejected for ${emp.name}`
  });
});
