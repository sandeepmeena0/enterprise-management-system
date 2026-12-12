/**
 * @file FirstLoginPasswordModal.jsx
 * @description Prompts newly onboarded employees to set their own personal password
 * on first entry into the CRM (when passwordUpdatedAt is not set yet).
 */

import React, { useState } from 'react';
import { KeyRound, Eye, EyeOff, CheckCircle2, X } from 'lucide-react';
import { API_BASE, getAuthHeaders } from '../../config/apiConfig';
import { useToast } from '../../context/ToastContext';

export const FirstLoginPasswordModal = ({ user, onSuccess, onDismiss }) => {
  const { addToast } = useToast();
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [saving, setSaving] = useState(false);

  if (!user) return null;

  const handleSave = async (e) => {
    e.preventDefault();
    const pwd = newPassword.trim();
    if (pwd.length < 4) {
      addToast('Password must be at least 4 characters.', 'warning');
      return;
    }
    if (pwd !== confirmPassword.trim()) {
      addToast('Passwords do not match.', 'error');
      return;
    }
    setSaving(true);
    try {
      const targetId = user._id || user.id || user.employeeCode;
      const res = await fetch(`${API_BASE}/employees/${encodeURIComponent(targetId)}`, {
        method: 'PUT',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ password: pwd })
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(json?.message || 'Failed to update password');
      }
      const updatedAt = new Date().toISOString();
      try {
        const raw = localStorage.getItem('ems_auth_session');
        if (raw) {
          const parsed = JSON.parse(raw);
          localStorage.setItem('ems_auth_session', JSON.stringify({ ...parsed, passwordUpdatedAt: updatedAt }));
        }
      } catch (_) {}
      addToast('Password updated successfully!', 'success');
      if (typeof onSuccess === 'function') onSuccess(updatedAt);
    } catch (err) {
      addToast(err?.message || 'Could not update password', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[1250] bg-slate-900/65 backdrop-blur-xs flex items-center justify-center p-4">
      <form
        onSubmit={handleSave}
        className="bg-white dark:bg-slate-900 rounded-2xl w-full max-w-[420px] border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between bg-slate-50 dark:bg-slate-800/60">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-blue-600 text-white flex items-center justify-center">
              <KeyRound size={16} />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 m-0">
                Set Your Personal Password
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 m-0">
                First-time security setup
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onDismiss}
            className="w-7 h-7 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-500 cursor-pointer"
          >
            <X size={14} />
          </button>
        </div>

        <div className="p-5 flex flex-col gap-3.5">
          <p className="text-xs text-slate-600 dark:text-slate-300 m-0 leading-relaxed">
            Welcome <strong>{user.name}</strong>! Please change your temporary login password to a personal password.
          </p>

          <div>
            <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
              New Password
            </label>
            <div className="relative">
              <input
                type={showPass ? 'text' : 'password'}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Enter new password"
                className="w-full px-3 py-2 pr-9 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-slate-100 outline-none focus:border-blue-500"
                required
              />
              <button
                type="button"
                onClick={() => setShowPass(!showPass)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 bg-transparent border-0 cursor-pointer p-0"
              >
                {showPass ? <EyeOff size={14} /> : <Eye size={14} />}
              </button>
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
              Confirm Password
            </label>
            <input
              type={showPass ? 'text' : 'password'}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Re-enter new password"
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-slate-100 outline-none focus:border-blue-500"
              required
            />
          </div>
        </div>

        <div className="px-5 py-3.5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-end gap-2 bg-slate-50/60 dark:bg-slate-800/40">
          <button
            type="button"
            onClick={onDismiss}
            className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-xs font-semibold cursor-pointer"
          >
            Skip for Now
          </button>
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2 rounded-lg border-0 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold cursor-pointer inline-flex items-center gap-1.5 disabled:opacity-50"
          >
            <CheckCircle2 size={14} />
            <span>{saving ? 'Saving...' : 'Save Password'}</span>
          </button>
        </div>
      </form>
    </div>
  );
};

export default FirstLoginPasswordModal;
