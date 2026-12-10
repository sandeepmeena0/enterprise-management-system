/**
 * @file onboardingPdfGenerator.js
 * @description Generates and immediately downloads a corporate-grade A4 Onboarding Welcome
 * & Credentials PDF with an automatic employee-specific filename.
 */

import { jsPDF } from 'jspdf';

export const downloadOnboardingPdf = ({
  companyName = 'Inforag Technology',
  name = 'Team Member',
  empCode = 'EMP-001',
  email = '',
  password = '',
  hasRealPassword = false,
  role = 'Team Member',
  department = 'General Operations',
  shiftTiming = '10:00 AM - 07:00 PM',
  joiningDate = '',
  workMode = '',
  loginUrl = '',
  isAdminAccount = false
}) => {
  const safeCode = String(empCode || 'EMP').trim();
  const safeName = String(name || 'Employee').trim();
  const safeCompany = String(companyName || 'Inforag Technology').trim();
  const cleanFileName = `${safeCode.replace(/[^a-zA-Z0-9_-]+/g, '_')}_${safeName.replace(/[^a-zA-Z0-9_-]+/g, '_')}_Onboarding_Guide.pdf`;
  const displayPass = hasRealPassword ? String(password) : 'Ask Admin / Use Reset Password';
  const displayJoin = `${joiningDate || new Date().toISOString().slice(0, 10)}  |  ${workMode || 'Office / Remote'}`;
  const issuedDate = new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });

  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const pageWidth = 210;
  const margin = 18;
  const contentWidth = pageWidth - margin * 2;

  // ── 1. Top Corporate Accent Bar ──
  doc.setFillColor(30, 58, 138);
  doc.rect(0, 0, pageWidth, 4, 'F');

  let y = 18;

  // ── 2. Letterhead Header ──
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(17);
  doc.setTextColor(15, 23, 42);
  doc.text(safeCompany, margin, y);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(37, 99, 235);
  doc.text('EMPLOYEE ONBOARDING & ACCESS PASS', margin, y + 5.5);

  // Right side metadata
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(30, 58, 138);
  doc.text(safeCode, pageWidth - margin, y, { align: 'right' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text(`Issued: ${issuedDate}`, pageWidth - margin, y + 5.5, { align: 'right' });

  y += 10;
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.35);
  doc.line(margin, y, pageWidth - margin, y);
  y += 9;

  // ── 3. Formal Welcome Salutation ──
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11.5);
  doc.setTextColor(15, 23, 42);
  doc.text(`Welcome to ${safeCompany}, ${safeName}`, margin, y);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(71, 85, 105);
  const introText = doc.splitTextToSize(
    'Your official CRM & HRMS account has been provisioned. Please review your profile details, login credentials, and onboarding checklist below to begin.',
    contentWidth
  );
  doc.text(introText, margin, y + 5.5);
  y += 5.5 + introText.length * 4.5 + 5;

  // ── 4. Employee Profile Table ──
  doc.setFillColor(241, 245, 249);
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.3);
  doc.rect(margin, y, contentWidth, 7.5, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.8);
  doc.setTextColor(51, 65, 85);
  doc.text('EMPLOYEE PROFILE', margin + 4, y + 5);

  y += 7.5;
  const profileHeight = 31;
  doc.setFillColor(255, 255, 255);
  doc.rect(margin, y, contentWidth, profileHeight, 'FD');

  // Subtle center divider
  const midX = margin + contentWidth / 2;
  doc.setDrawColor(226, 232, 240);
  doc.line(midX, y, midX, y + profileHeight);

  const drawCell = (label, val, x, cy) => {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(label, x, cy);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(15, 23, 42);
    doc.text(String(val || '-').slice(0, 38), x, cy + 4.3);
  };

  drawCell('Full Name', safeName, margin + 4, y + 5.5);
  drawCell('Employee ID', safeCode, midX + 4, y + 5.5);
  drawCell('Role / Designation', role, margin + 4, y + 15.5);
  drawCell('Department', department, midX + 4, y + 15.5);
  drawCell('Work Shift', shiftTiming, margin + 4, y + 25.5);
  drawCell('Joining & Work Mode', displayJoin, midX + 4, y + 25.5);

  y += profileHeight + 9;

  // ── 5. Portal Access Credentials (Left Accent Bar Card) ──
  const credsRows = [
    ['Portal URL', String(loginUrl || '')],
    ['Work Email', String(email || '')],
    ['Employee ID', safeCode],
    ['Initial Password', displayPass]
  ];
  const credsBoxH = 12 + credsRows.length * 9.5;

  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.3);
  doc.rect(margin, y, contentWidth, credsBoxH, 'FD');

  // Left blue accent stripe
  doc.setFillColor(37, 99, 235);
  doc.rect(margin, y, 1.8, credsBoxH, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.2);
  doc.setTextColor(30, 58, 138);
  doc.text('PORTAL ACCESS CREDENTIALS', margin + 6, y + 6.5);

  let cy = y + 13;
  credsRows.forEach(([k, v], idx) => {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(100, 116, 139);
    doc.text(k, margin + 6, cy);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(15, 23, 42);
    doc.text(String(v || '-'), pageWidth - margin - 5, cy, { align: 'right' });

    if (idx < credsRows.length - 1) {
      doc.setDrawColor(226, 232, 240);
      doc.setLineWidth(0.2);
      doc.line(margin + 6, cy + 2.8, pageWidth - margin - 5, cy + 2.8);
    }
    cy += 9.5;
  });

  y += credsBoxH + 11;

  // ── 6. Numbered Onboarding Checklist ──
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.text('ONBOARDING CHECKLIST', margin, y);
  y += 6.5;

  const steps = isAdminAccount
    ? [
        ['01', 'Sign In to Portal', `Open ${loginUrl} and sign in with your Work Email or Employee ID.`],
        ['02', 'Direct Workspace Access', 'Administrator accounts enter the CRM workspace directly without KYC verification.'],
        ['03', 'Update Your Password', 'Go to Settings -> Security & Password to set your personal password.'],
        ['04', 'Daily Attendance & Tasks', 'Use Clock In / Break / Clock Out for shifts and run task timers while working.']
      ]
    : [
        ['01', 'Sign In to Portal', `Open ${loginUrl} and log in using your Work Email or Employee ID.`],
        ['02', 'Upload KYC Documents', 'On first login, upload Passport Photo, Aadhaar Card, PAN Card, and Marksheet, then submit for approval.'],
        ['03', 'Admin Verification', 'Once Admin/HR verifies your documents, your full CRM dashboard unlocks automatically.'],
        ['04', 'Update Your Password', 'Go to Settings -> Security & Password to change your initial password.'],
        ['05', 'Daily Shift & Tasks', 'Click Clock In at shift start, use Break when away, run task timers, and Clock Out at shift end.']
      ];

  steps.forEach(([num, title, desc]) => {
    // Number badge
    doc.setFillColor(239, 246, 255);
    doc.roundedRect(margin, y - 3.6, 7.5, 5.5, 1, 1, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.8);
    doc.setTextColor(29, 78, 216);
    doc.text(num, margin + 3.75, y + 0.2, { align: 'center' });

    // Step title + body
    const textX = margin + 10.5;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.8);
    doc.setTextColor(15, 23, 42);
    doc.text(title, textX, y);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(71, 85, 105);
    const wrapped = doc.splitTextToSize(desc, contentWidth - 10.5);
    doc.text(wrapped, textX, y + 4.3);

    y += 4.3 + wrapped.length * 4.2 + 3.8;
  });

  // ── 7. Confidentiality Notice & Sign-Off Footer ──
  const noticeY = Math.max(y + 4, 252);
  doc.setFillColor(254, 252, 232);
  doc.setDrawColor(253, 224, 71);
  doc.setLineWidth(0.25);
  doc.rect(margin, noticeY, contentWidth, 10, 'FD');
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.8);
  doc.setTextColor(113, 63, 18);
  doc.text('CONFIDENTIAL: Keep your login credentials private and change your password after first login.', margin + 4, noticeY + 6.2);

  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.3);
  doc.line(margin, 276, pageWidth - margin, 276);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.8);
  doc.setTextColor(148, 163, 184);
  doc.text(`Issued by HR & Administration  •  ${safeCompany}`, margin, 282);
  doc.text(`Ref: ${safeCode}`, pageWidth - margin, 282, { align: 'right' });

  // Bottom accent line
  doc.setFillColor(30, 58, 138);
  doc.rect(0, 294, pageWidth, 3, 'F');

  doc.save(cleanFileName);
  return cleanFileName;
};
