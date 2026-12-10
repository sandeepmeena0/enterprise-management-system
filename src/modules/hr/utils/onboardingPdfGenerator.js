/**
 * @file onboardingPdfGenerator.js
 * @description Generates and immediately downloads a clean A4 Onboarding Welcome &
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
  const displayJoin = `${joiningDate || new Date().toISOString().slice(0, 10)} • ${workMode || 'Office / Remote'}`;

  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const pageWidth = 210;
  const margin = 16;
  const contentWidth = pageWidth - margin * 2;
  let y = 18;

  // ── Header ──
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.setTextColor(30, 58, 138);
  doc.text(String(companyName || 'Inforag Technology'), margin, y);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(71, 85, 105);
  doc.text('Employee Onboarding Pass & CRM Quick-Start Guide', margin, y + 6);

  // Employee Code Badge
  doc.setFillColor(239, 246, 255);
  doc.setDrawColor(191, 219, 254);
  doc.roundedRect(pageWidth - margin - 34, y - 5, 34, 9, 4, 4, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(29, 78, 216);
  doc.text(safeCode, pageWidth - margin - 17, y + 1, { align: 'center' });

  y += 11;
  doc.setDrawColor(37, 99, 235);
  doc.setLineWidth(0.7);
  doc.line(margin, y, pageWidth - margin, y);
  y += 8;

  // ── Welcome Banner ──
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.3);
  doc.roundedRect(margin, y, contentWidth, 18, 2.5, 2.5, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(15, 23, 42);
  doc.text(`Welcome, ${safeName}!`, margin + 5, y + 7);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(71, 85, 105);
  doc.text('Your CRM & HRMS workspace account is ready. Use the credentials and steps below to get started.', margin + 5, y + 13);
  y += 24;

  // ── Employee Details Grid ──
  const gridHeight = 36;
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(margin, y, contentWidth, gridHeight, 2.5, 2.5, 'FD');

  const drawField = (label, value, xPos, yPos) => {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(label.toUpperCase(), xPos, yPos);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(15, 23, 42);
    doc.text(String(value || '-').slice(0, 40), xPos, yPos + 4.5);
  };

  const col1 = margin + 5;
  const col2 = margin + contentWidth / 2 + 4;
  drawField('Employee Name', safeName, col1, y + 6);
  drawField('Employee ID', safeCode, col2, y + 6);
  drawField('Role / Designation', role, col1, y + 17);
  drawField('Department', department, col2, y + 17);
  drawField('Work Shift', shiftTiming, col1, y + 28);
  drawField('Joining Date & Mode', displayJoin, col2, y + 28);
  y += gridHeight + 7;

  // ── Login Credentials Box ──
  const credsRows = [
    ['Login Portal URL', String(loginUrl || '')],
    ['Work Email (Login ID)', String(email || '')],
    ['Employee ID (Alt Login)', safeCode],
    ['Login Password', displayPass]
  ];
  const credsBoxHeight = 14 + credsRows.length * 10.5;
  doc.setFillColor(239, 246, 255);
  doc.setDrawColor(147, 197, 253);
  doc.setLineWidth(0.5);
  doc.roundedRect(margin, y, contentWidth, credsBoxHeight, 2.5, 2.5, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(30, 58, 138);
  doc.text('Your CRM Login Credentials', margin + 5, y + 7.5);

  let cy = y + 12;
  credsRows.forEach(([k, v]) => {
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(219, 234, 254);
    doc.setLineWidth(0.3);
    doc.roundedRect(margin + 5, cy, contentWidth - 10, 8.5, 1.5, 1.5, 'FD');

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(71, 85, 105);
    doc.text(k, margin + 8, cy + 5.5);

    doc.setFont('courier', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(15, 23, 42);
    doc.text(String(v || '-'), pageWidth - margin - 8, cy + 5.5, { align: 'right' });
    cy += 10.2;
  });
  y += credsBoxHeight + 7;

  // ── Step-by-Step Onboarding Process ──
  const steps = isAdminAccount
    ? [
        `1. Sign In to CRM: Open ${loginUrl} and sign in using your Work Email or Employee ID with the password above.`,
        '2. Direct CRM Access: Administrator accounts enter the CRM workspace directly without KYC document verification.',
        '3. Change Password (Recommended): Go to Settings -> Security & Password to set your own personal password.',
        '4. Daily Shift & Task Tracking: Click Clock In when starting work, use Break for tea/lunch, start your assigned task timer while working, and click Clock Out at shift end.'
      ]
    : [
        `1. Sign In to CRM: Open ${loginUrl} and sign in using your Work Email or Employee ID with the password above.`,
        '2. Upload KYC Documents: On first login, upload Passport Size Photo, Aadhaar Card (Front & Back), PAN Card, and Graduation / Higher Qualification Marksheet (plus optional Resume & Bank Passbook), then click Submit Documents for Approval.',
        '3. Admin Verification: Once Admin/HR verifies your documents, your full CRM dashboard & modules unlock automatically.',
        '4. Change Password (Recommended): After entering the CRM, go to Settings -> Security & Password to set your own personal password.',
        '5. Daily Shift & Task Tracking: Click Clock In when starting work, use Break for tea/lunch, start your assigned task timer while working, and click Clock Out at the end of your shift.'
      ];

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.2);
  const wrappedSteps = steps.map(s => doc.splitTextToSize(s, contentWidth - 12));
  const totalStepLines = wrappedSteps.reduce((sum, lines) => sum + lines.length, 0);
  const stepsBoxHeight = 14 + totalStepLines * 4.6 + wrappedSteps.length * 2.4;

  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(margin, y, contentWidth, stepsBoxHeight, 2.5, 2.5, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  doc.text('Step-by-Step Onboarding Process', margin + 5, y + 7.5);

  let sy = y + 14;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.2);
  doc.setTextColor(51, 65, 85);
  wrappedSteps.forEach(lines => {
    doc.text(lines, margin + 6, sy);
    sy += lines.length * 4.6 + 2.4;
  });
  y += stepsBoxHeight + 7;

  // ── Security Note ──
  doc.setFillColor(255, 251, 235);
  doc.setDrawColor(253, 230, 138);
  doc.roundedRect(margin, y, contentWidth, 12, 2, 2, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(146, 64, 14);
  doc.text('Security Note: Keep this onboarding pass confidential and do not share your login password with anyone.', margin + 5, y + 7.3);

  // ── Footer ──
  doc.setDrawColor(226, 232, 240);
  doc.line(margin, 280, pageWidth - margin, 280);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text(`Generated by ${companyName} HRMS`, margin, 285);
  doc.text(new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }), pageWidth - margin, 285, { align: 'right' });

  doc.save(cleanFileName);
  return cleanFileName;
};
