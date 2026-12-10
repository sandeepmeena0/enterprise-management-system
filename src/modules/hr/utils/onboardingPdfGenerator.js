/**
 * @file onboardingPdfGenerator.js
 * @description Generates and immediately downloads a clean, airy A4 Onboarding Welcome &
 * Credentials PDF file with an automatic employee-specific filename.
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
  const cleanFileName = `${safeCode.replace(/[^a-zA-Z0-9_-]+/g, '_')}_${safeName.replace(/[^a-zA-Z0-9_-]+/g, '_')}_Onboarding_Guide.pdf`;
  const displayPass = hasRealPassword ? String(password) : 'Ask Admin / Use Reset Password';
  const displayJoin = `${joiningDate || new Date().toISOString().slice(0, 10)}  •  ${workMode || 'Office / Remote'}`;

  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const pageWidth = 210;
  const margin = 20;
  const contentWidth = pageWidth - margin * 2;
  let y = 22;

  // ── Clean Header ──
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.setTextColor(30, 64, 175);
  doc.text(String(companyName || 'Inforag Technology'), margin, y);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(100, 116, 139);
  doc.text('Employee Onboarding Pass & Quick-Start Guide', margin, y + 5.5);

  // Subtle ID pill
  doc.setFillColor(241, 245, 249);
  doc.roundedRect(pageWidth - margin - 28, y - 4.5, 28, 7.5, 3, 3, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(51, 65, 85);
  doc.text(safeCode, pageWidth - margin - 14, y + 0.5, { align: 'center' });

  y += 10;
  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.4);
  doc.line(margin, y, pageWidth - margin, y);
  y += 10;

  // ── Welcome Intro (Clean, No Heavy Box) ──
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(15, 23, 42);
  doc.text(`Welcome, ${safeName}`, margin, y);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(100, 116, 139);
  doc.text('Your CRM workspace account is ready. Below are your login credentials and onboarding steps.', margin, y + 5.5);
  y += 14;

  // ── Employee Details (Minimalist 2-Col Card) ──
  doc.setFillColor(248, 250, 252);
  doc.roundedRect(margin, y, contentWidth, 34, 2.5, 2.5, 'F');

  const drawField = (label, value, xPos, yPos) => {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(label, xPos, yPos);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(30, 41, 59);
    doc.text(String(value || '-').slice(0, 38), xPos, yPos + 4.5);
  };

  const col1 = margin + 6;
  const col2 = margin + contentWidth / 2 + 4;
  drawField('Full Name', safeName, col1, y + 6.5);
  drawField('Employee ID', safeCode, col2, y + 6.5);
  drawField('Role / Designation', role, col1, y + 17);
  drawField('Department', department, col2, y + 17);
  drawField('Work Shift', shiftTiming, col1, y + 27.5);
  drawField('Joining & Mode', displayJoin, col2, y + 27.5);
  y += 44;

  // ── Login Credentials (Clean Key-Value Rows, No Nested Boxes) ──
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(30, 64, 175);
  doc.text('Login Credentials', margin, y);
  y += 4;

  const credsRows = [
    ['Portal URL', String(loginUrl || '')],
    ['Work Email', String(email || '')],
    ['Employee ID', safeCode],
    ['Password', displayPass]
  ];

  const credsHeight = credsRows.length * 10 + 4;
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(219, 234, 254);
  doc.setLineWidth(0.4);
  doc.roundedRect(margin, y, contentWidth, credsHeight, 2.5, 2.5, 'FD');

  let cy = y + 7.5;
  credsRows.forEach(([k, v], idx) => {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(100, 116, 139);
    doc.text(k, margin + 6, cy);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(15, 23, 42);
    doc.text(String(v || '-'), pageWidth - margin - 6, cy, { align: 'right' });

    if (idx < credsRows.length - 1) {
      doc.setDrawColor(226, 232, 240);
      doc.setLineWidth(0.2);
      doc.line(margin + 6, cy + 3, pageWidth - margin - 6, cy + 3);
    }
    cy += 10;
  });
  y += credsHeight + 12;

  // ── Step-by-Step Onboarding Process (Clean Airy Typography) ──
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(15, 23, 42);
  doc.text('Onboarding Steps', margin, y);
  y += 7;

  const steps = isAdminAccount
    ? [
        ['1. Sign In:', `Open ${loginUrl} and sign in with your Work Email or Employee ID.`],
        ['2. Direct Access:', 'Administrator accounts enter the CRM workspace directly without KYC verification.'],
        ['3. Update Password:', 'Go to Settings -> Security & Password to set your personal password.'],
        ['4. Daily Workflow:', 'Use Clock In / Break / Clock Out for shifts and start task timers when working.']
      ]
    : [
        ['1. Sign In:', `Open ${loginUrl} and log in using your Work Email or Employee ID.`],
        ['2. Upload KYC Docs:', 'On first login, upload Passport Photo, Aadhaar, PAN, and Marksheet, then submit for approval.'],
        ['3. Admin Verification:', 'Once Admin/HR verifies your documents, your full CRM dashboard unlocks automatically.'],
        ['4. Update Password:', 'Go to Settings -> Security & Password to set your own personal password.'],
        ['5. Daily Workflow:', 'Click Clock In at shift start, use Break when away, run task timers, and Clock Out at shift end.']
      ];

  steps.forEach(([title, body]) => {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.8);
    doc.setTextColor(30, 41, 59);
    doc.text(title, margin, y);

    const titleWidth = doc.getTextWidth(title) + 2;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.8);
    doc.setTextColor(71, 85, 105);
    const wrapped = doc.splitTextToSize(body, contentWidth - titleWidth);
    doc.text(wrapped, margin + titleWidth, y);
    y += wrapped.length * 4.8 + 3.5;
  });

  y += 6;

  // ── Subtle Security Note ──
  doc.setFillColor(255, 251, 235);
  doc.roundedRect(margin, y, contentWidth, 10, 2, 2, 'F');
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(146, 64, 14);
  doc.text('Note: Please keep your login credentials private and do not share your password with anyone.', margin + 5, y + 6.2);

  // ── Footer ──
  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.25);
  doc.line(margin, 278, pageWidth - margin, 278);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(148, 163, 184);
  doc.text(`${companyName} • Internal Onboarding Document`, margin, 284);
  doc.text(new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }), pageWidth - margin, 284, { align: 'right' });

  doc.save(cleanFileName);
  return cleanFileName;
};
