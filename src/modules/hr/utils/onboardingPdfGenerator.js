/**
 * @file onboardingPdfGenerator.js
 * @description Generates and immediately downloads a crisp, modern A4 Onboarding Welcome
 * & Credentials PDF using modern web typography (Inter / Segoe UI) with automatic filename.
 */

import html2canvas from 'html2canvas';
import { jsPDF } from 'jspdf';

const escapeHtml = (val) => String(val ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

export const downloadOnboardingPdf = async ({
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
  const displayJoin = `${joiningDate || new Date().toISOString().slice(0, 10)}  •  ${workMode || 'Office / Remote'}`;
  const issuedDate = new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });

  const steps = isAdminAccount
    ? [
        ['01', 'Sign In to Portal', `Open <strong>${escapeHtml(loginUrl)}</strong> and sign in with your Work Email or Employee ID.`],
        ['02', 'Direct Workspace Access', 'Administrator accounts enter the CRM workspace directly without KYC verification.'],
        ['03', 'Update Your Password', 'Go to <strong>Settings &rarr; Security &amp; Password</strong> to set your personal password.'],
        ['04', 'Daily Attendance &amp; Tasks', 'Use Clock In / Break / Clock Out for shifts and run task timers while working.']
      ]
    : [
        ['01', 'Sign In to Portal', `Open <strong>${escapeHtml(loginUrl)}</strong> and log in using your Work Email or Employee ID.`],
        ['02', 'Upload KYC Documents', 'On first login, upload Passport Size Photo, Aadhaar Card (Front &amp; Back), PAN Card, and Graduation / Higher Qualification Marksheet, then submit for approval.'],
        ['03', 'Admin Verification', 'Once Admin/HR verifies your documents, your full CRM dashboard unlocks automatically.'],
        ['04', 'Update Your Password', 'Go to <strong>Settings &rarr; Security &amp; Password</strong> to change your initial password.'],
        ['05', 'Daily Shift &amp; Tasks', 'Click Clock In at shift start, use Break when away, run task timers, and Clock Out at shift end.']
      ];

  const stepsHtml = steps.map(([num, title, desc]) => `
    <div style="display:flex;align-items:flex-start;gap:14px;margin-bottom:14px;">
      <div style="width:26px;height:22px;border-radius:6px;background:#eff6ff;color:#1d4ed8;font-size:11px;font-weight:700;display:flex;align-items:center;justify-content:center;flex-shrink:0;margin-top:2px;">${num}</div>
      <div>
        <div style="font-size:13px;font-weight:700;color:#0f172a;margin-bottom:2px;">${title}</div>
        <div style="font-size:12px;color:#475569;line-height:1.55;">${desc}</div>
      </div>
    </div>
  `).join('');

  const container = document.createElement('div');
  container.style.position = 'fixed';
  container.style.left = '-10000px';
  container.style.top = '0';
  container.style.width = '794px';
  container.style.minHeight = '1123px';
  container.style.background = '#ffffff';
  container.style.color = '#0f172a';
  container.style.fontFamily = "'Inter', 'Segoe UI', -apple-system, BlinkMacSystemFont, Roboto, sans-serif";
  container.style.display = 'flex';
  container.style.flexDirection = 'column';
  container.style.justifyContent = 'space-between';

  container.innerHTML = `
    <div>
      <div style="height:10px;background:linear-gradient(90deg,#1e3a8a 0%,#2563eb 100%);width:100%;"></div>
      <div style="padding:40px 48px 28px;">
        <!-- Header -->
        <div style="display:flex;justify-content:space-between;align-items:flex-start;padding-bottom:18px;border-bottom:1px solid #e2e8f0;margin-bottom:26px;">
          <div>
            <div style="font-size:24px;font-weight:800;color:#0f172a;letter-spacing:-0.02em;">${escapeHtml(safeCompany)}</div>
            <div style="font-size:11px;font-weight:700;color:#2563eb;letter-spacing:0.08em;margin-top:4px;text-transform:uppercase;">Employee Onboarding &amp; Access Pass</div>
          </div>
          <div style="text-align:right;">
            <div style="display:inline-block;background:#eff6ff;color:#1e40af;border:1px solid #bfdbfe;font-size:12px;font-weight:700;padding:4px 12px;border-radius:999px;">${escapeHtml(safeCode)}</div>
            <div style="font-size:11px;color:#64748b;margin-top:6px;">Issued: ${escapeHtml(issuedDate)}</div>
          </div>
        </div>

        <!-- Welcome -->
        <div style="margin-bottom:24px;">
          <div style="font-size:17px;font-weight:700;color:#0f172a;margin-bottom:6px;">Welcome to ${escapeHtml(safeCompany)}, ${escapeHtml(safeName)}</div>
          <div style="font-size:12.5px;color:#475569;line-height:1.6;">Your official CRM &amp; HRMS workspace account has been created. Review your profile details, login credentials, and onboarding steps below to get started.</div>
        </div>

        <!-- Profile Table -->
        <div style="border:1px solid #e2e8f0;border-radius:10px;overflow:hidden;margin-bottom:24px;">
          <div style="background:#f8fafc;padding:9px 16px;border-bottom:1px solid #e2e8f0;font-size:11px;font-weight:700;color:#475569;letter-spacing:0.06em;text-transform:uppercase;">Employee Profile</div>
          <div style="display:grid;grid-template-columns:1fr 1fr;background:#ffffff;">
            <div style="padding:12px 16px;border-bottom:1px solid #f1f5f9;border-right:1px solid #f1f5f9;">
              <div style="font-size:10.5px;color:#64748b;font-weight:600;">Full Name</div>
              <div style="font-size:13px;color:#0f172a;font-weight:700;margin-top:2px;">${escapeHtml(safeName)}</div>
            </div>
            <div style="padding:12px 16px;border-bottom:1px solid #f1f5f9;">
              <div style="font-size:10.5px;color:#64748b;font-weight:600;">Employee ID</div>
              <div style="font-size:13px;color:#0f172a;font-weight:700;margin-top:2px;">${escapeHtml(safeCode)}</div>
            </div>
            <div style="padding:12px 16px;border-bottom:1px solid #f1f5f9;border-right:1px solid #f1f5f9;">
              <div style="font-size:10.5px;color:#64748b;font-weight:600;">Role / Designation</div>
              <div style="font-size:13px;color:#0f172a;font-weight:700;margin-top:2px;">${escapeHtml(role)}</div>
            </div>
            <div style="padding:12px 16px;border-bottom:1px solid #f1f5f9;">
              <div style="font-size:10.5px;color:#64748b;font-weight:600;">Department</div>
              <div style="font-size:13px;color:#0f172a;font-weight:700;margin-top:2px;">${escapeHtml(department)}</div>
            </div>
            <div style="padding:12px 16px;border-right:1px solid #f1f5f9;">
              <div style="font-size:10.5px;color:#64748b;font-weight:600;">Work Shift</div>
              <div style="font-size:13px;color:#0f172a;font-weight:700;margin-top:2px;">${escapeHtml(shiftTiming)}</div>
            </div>
            <div style="padding:12px 16px;">
              <div style="font-size:10.5px;color:#64748b;font-weight:600;">Joining &amp; Work Mode</div>
              <div style="font-size:13px;color:#0f172a;font-weight:700;margin-top:2px;">${escapeHtml(displayJoin)}</div>
            </div>
          </div>
        </div>

        <!-- Credentials Card -->
        <div style="border:1px solid #cbd5e1;border-left:5px solid #2563eb;border-radius:10px;background:#f8fafc;padding:18px 20px;margin-bottom:28px;">
          <div style="font-size:11.5px;font-weight:800;color:#1e3a8a;letter-spacing:0.06em;text-transform:uppercase;margin-bottom:12px;">Portal Access Credentials</div>
          <div style="display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-bottom:1px solid #e2e8f0;">
            <span style="font-size:12.5px;color:#475569;font-weight:500;">Portal URL</span>
            <span style="font-size:12.5px;color:#0f172a;font-weight:700;">${escapeHtml(loginUrl)}</span>
          </div>
          <div style="display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-bottom:1px solid #e2e8f0;">
            <span style="font-size:12.5px;color:#475569;font-weight:500;">Work Email</span>
            <span style="font-size:12.5px;color:#0f172a;font-weight:700;">${escapeHtml(email)}</span>
          </div>
          <div style="display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-bottom:1px solid #e2e8f0;">
            <span style="font-size:12.5px;color:#475569;font-weight:500;">Employee ID</span>
            <span style="font-size:12.5px;color:#0f172a;font-weight:700;">${escapeHtml(safeCode)}</span>
          </div>
          <div style="display:flex;justify-content:space-between;align-items:center;padding:8px 0 2px;">
            <span style="font-size:12.5px;color:#475569;font-weight:500;">Initial Password</span>
            <span style="font-size:13px;color:#1e40af;font-weight:800;background:#eff6ff;padding:3px 10px;border-radius:6px;border:1px solid #bfdbfe;">${escapeHtml(displayPass)}</span>
          </div>
        </div>

        <!-- Checklist -->
        <div style="margin-bottom:22px;">
          <div style="font-size:12px;font-weight:800;color:#0f172a;letter-spacing:0.06em;text-transform:uppercase;margin-bottom:14px;">Onboarding Checklist</div>
          ${stepsHtml}
        </div>

        <!-- Confidentiality -->
        <div style="background:#fefce8;border:1px solid #fde047;border-radius:8px;padding:10px 14px;font-size:11.5px;color:#713f12;">
          <strong>Confidential:</strong> Please keep your login credentials private and update your password after your first login.
        </div>
      </div>
    </div>

    <div>
      <div style="padding:0 48px 18px;display:flex;justify-content:space-between;font-size:11px;color:#94a3b8;border-top:1px solid #e2e8f0;padding-top:14px;margin:0 48px;">
        <span>Issued by HR &amp; Administration &bull; ${escapeHtml(safeCompany)}</span>
        <span>Ref: ${escapeHtml(safeCode)}</span>
      </div>
      <div style="height:8px;background:linear-gradient(90deg,#1e3a8a 0%,#2563eb 100%);width:100%;"></div>
    </div>
  `;

  document.body.appendChild(container);
  try {
    const canvas = await html2canvas(container, {
      scale: 2,
      backgroundColor: '#ffffff',
      useCORS: true,
      logging: false
    });
    const imgData = canvas.toDataURL('image/png');
    const doc = new jsPDF({ unit: 'mm', format: 'a4' });
    doc.addImage(imgData, 'PNG', 0, 0, 210, 297, undefined, 'FAST');
    doc.save(cleanFileName);
    return cleanFileName;
  } finally {
    if (container.parentNode) container.parentNode.removeChild(container);
  }
};
