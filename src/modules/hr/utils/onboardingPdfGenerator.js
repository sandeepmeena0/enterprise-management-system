/**
 * @file onboardingPdfGenerator.js
 * @description Generates a clean, printable A4 Onboarding Welcome & Credentials PDF/Pass
 * containing login details and the step-by-step first-time CRM onboarding guide.
 */

const escapeHtml = (val) => String(val ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

export const openOnboardingPdfWindow = ({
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
  const safeCompany = escapeHtml(companyName);
  const safeName = escapeHtml(name);
  const safeCode = escapeHtml(empCode);
  const safeEmail = escapeHtml(email);
  const safePass = escapeHtml(hasRealPassword ? password : 'Ask Admin / Use Reset Password');
  const safeRole = escapeHtml(role);
  const safeDept = escapeHtml(department);
  const safeShift = escapeHtml(shiftTiming);
  const safeJoin = escapeHtml(joiningDate || new Date().toISOString().slice(0, 10));
  const safeMode = escapeHtml(workMode || 'Office / Remote');
  const safeUrl = escapeHtml(loginUrl);
  const cleanFileName = `${String(empCode || 'EMP').replace(/[^a-zA-Z0-9_-]+/g, '_')}_${String(name || 'Employee').trim().replace(/[^a-zA-Z0-9_-]+/g, '_')}_Onboarding_Guide`;
  const docTitle = escapeHtml(cleanFileName);

  const kycStepHtml = isAdminAccount
    ? `<li><strong>Direct CRM Access:</strong> Administrator accounts enter the CRM workspace directly without KYC document verification.</li>`
    : `<li><strong>Upload KYC Documents:</strong> On your first login, upload <em>Passport Size Photo</em>, <em>Aadhaar Card (Front &amp; Back)</em>, <em>PAN Card</em>, and <em>Graduation / Higher Qualification Marksheet</em> (plus optional Resume &amp; Bank Passbook), then click <strong>Submit Documents for Approval</strong>.</li>
       <li><strong>Admin Verification:</strong> Once Admin/HR verifies your documents, your full CRM dashboard &amp; modules unlock automatically.</li>`;

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>${docTitle}</title>
  <style>
    @page { size: A4; margin: 14mm; }
    * { box-sizing: border-box; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif;
      color: #0f172a;
      margin: 0;
      padding: 0;
      background: #ffffff;
      font-size: 12.5px;
      line-height: 1.5;
    }
    .page {
      max-width: 740px;
      margin: 0 auto;
      padding: 8px 4px;
    }
    .header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      border-bottom: 2px solid #2563eb;
      padding-bottom: 12px;
      margin-bottom: 16px;
    }
    .brand { font-size: 20px; font-weight: 800; color: #1e3a8a; margin: 0; }
    .subtitle { font-size: 12px; color: #475569; margin: 2px 0 0; }
    .badge {
      background: #eff6ff;
      color: #1d4ed8;
      border: 1px solid #bfdbfe;
      font-weight: 700;
      font-size: 11px;
      padding: 4px 10px;
      border-radius: 999px;
      white-space: nowrap;
    }
    .welcome {
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 10px;
      padding: 12px 14px;
      margin-bottom: 16px;
    }
    .welcome h2 { margin: 0 0 4px; font-size: 15px; color: #0f172a; }
    .welcome p { margin: 0; color: #475569; font-size: 12px; }
    .grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 8px 16px;
      background: #ffffff;
      border: 1px solid #e2e8f0;
      border-radius: 10px;
      padding: 12px 14px;
      margin-bottom: 16px;
    }
    .kv-label { font-size: 10.5px; text-transform: uppercase; letter-spacing: 0.04em; color: #64748b; font-weight: 700; }
    .kv-val { font-size: 12.5px; font-weight: 700; color: #0f172a; margin-top: 1px; }
    .creds-box {
      background: #eff6ff;
      border: 1.5px solid #93c5fd;
      border-radius: 10px;
      padding: 14px;
      margin-bottom: 16px;
    }
    .creds-title {
      font-size: 13px;
      font-weight: 800;
      color: #1e3a8a;
      margin: 0 0 10px;
    }
    .cred-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      background: #ffffff;
      border: 1px solid #dbeafe;
      border-radius: 7px;
      padding: 7px 10px;
      margin-bottom: 7px;
    }
    .cred-row:last-child { margin-bottom: 0; }
    .cred-key { font-size: 11.5px; font-weight: 600; color: #475569; }
    .cred-val {
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 12.5px;
      font-weight: 800;
      color: #0f172a;
      word-break: break-all;
      text-align: right;
    }
    .steps-box {
      border: 1px solid #e2e8f0;
      border-radius: 10px;
      padding: 14px 16px;
      margin-bottom: 16px;
    }
    .steps-box h3 {
      margin: 0 0 10px;
      font-size: 13.5px;
      font-weight: 800;
      color: #0f172a;
    }
    .steps-box ol {
      margin: 0;
      padding-left: 18px;
    }
    .steps-box li {
      margin-bottom: 8px;
      color: #334155;
      font-size: 12px;
    }
    .steps-box li:last-child { margin-bottom: 0; }
    .note {
      background: #fffbeb;
      border: 1px solid #fde68a;
      border-radius: 8px;
      padding: 10px 12px;
      font-size: 11.5px;
      color: #92400e;
      margin-bottom: 14px;
    }
    .footer {
      border-top: 1px solid #e2e8f0;
      padding-top: 10px;
      display: flex;
      justify-content: space-between;
      font-size: 10.5px;
      color: #64748b;
    }
    .no-print {
      display: flex;
      justify-content: flex-end;
      gap: 8px;
      margin-bottom: 12px;
    }
    .btn {
      background: #2563eb;
      color: #fff;
      border: none;
      border-radius: 8px;
      padding: 8px 14px;
      font-size: 12px;
      font-weight: 700;
      cursor: pointer;
    }
    @media print {
      .no-print { display: none !important; }
    }
  </style>
</head>
<body>
  <div class="page">
    <div class="no-print">
      <button class="btn" onclick="window.print()">Save as PDF / Print</button>
    </div>

    <div class="header">
      <div>
        <h1 class="brand">${safeCompany}</h1>
        <p class="subtitle">Employee Onboarding Pass &amp; CRM Quick-Start Guide</p>
      </div>
      <span class="badge">${safeCode}</span>
    </div>

    <div class="welcome">
      <h2>Welcome, ${safeName}!</h2>
      <p>Your CRM &amp; HRMS workspace account has been created. Use the login credentials and onboarding steps below to get started.</p>
    </div>

    <div class="grid">
      <div>
        <div class="kv-label">Employee Name</div>
        <div class="kv-val">${safeName}</div>
      </div>
      <div>
        <div class="kv-label">Employee ID</div>
        <div class="kv-val">${safeCode}</div>
      </div>
      <div>
        <div class="kv-label">Role / Designation</div>
        <div class="kv-val">${safeRole}</div>
      </div>
      <div>
        <div class="kv-label">Department</div>
        <div class="kv-val">${safeDept}</div>
      </div>
      <div>
        <div class="kv-label">Work Shift</div>
        <div class="kv-val">${safeShift}</div>
      </div>
      <div>
        <div class="kv-label">Joining Date &amp; Mode</div>
        <div class="kv-val">${safeJoin} • ${safeMode}</div>
      </div>
    </div>

    <div class="creds-box">
      <div class="creds-title">Your CRM Login Credentials</div>
      <div class="cred-row">
        <span class="cred-key">Login Portal URL</span>
        <span class="cred-val">${safeUrl}</span>
      </div>
      <div class="cred-row">
        <span class="cred-key">Work Email (Login ID)</span>
        <span class="cred-val">${safeEmail}</span>
      </div>
      <div class="cred-row">
        <span class="cred-key">Employee ID (Alt Login)</span>
        <span class="cred-val">${safeCode}</span>
      </div>
      <div class="cred-row">
        <span class="cred-key">Login Password</span>
        <span class="cred-val">${safePass}</span>
      </div>
    </div>

    <div class="steps-box">
      <h3>Step-by-Step Onboarding Process</h3>
      <ol>
        <li><strong>Sign In to CRM:</strong> Open <code>${safeUrl}</code> and sign in using your <strong>Work Email</strong> or <strong>Employee ID</strong> and the password above.</li>
        ${kycStepHtml}
        <li><strong>Change Password (Recommended):</strong> After entering the CRM, go to <strong>Settings &rarr; Security &amp; Password</strong> to set your own personal password.</li>
        <li><strong>Daily Shift &amp; Task Tracking:</strong> Click <strong>Clock In</strong> when starting work, use <strong>Break</strong> for tea/lunch, start your assigned task timer while working, and click <strong>Clock Out</strong> at the end of your shift.</li>
      </ol>
    </div>

    <div class="note">
      <strong>Security Note:</strong> Please keep this onboarding pass confidential and do not share your login password with anyone.
    </div>

    <div class="footer">
      <span>Generated by ${safeCompany} HRMS</span>
      <span>${new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}</span>
    </div>
  </div>
  <script>
    window.addEventListener('load', function() {
      setTimeout(function() { window.print(); }, 250);
    });
  </script>
</body>
</html>`;

  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const blobUrl = URL.createObjectURL(blob);
  const win = window.open(blobUrl, '_blank', 'width=840,height=920');
  if (!win) {
    URL.revokeObjectURL(blobUrl);
    return false;
  }
  setTimeout(() => {
    try { URL.revokeObjectURL(blobUrl); } catch (_) {}
  }, 60000);
  return true;
};
