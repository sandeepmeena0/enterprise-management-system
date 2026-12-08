/**
 * @file ExpenseKPIOverview.jsx
 * @description KPI summary cards for Expenses (Total, Approved, Pending, Rejected, Monthly).
 */

import React from 'react';
import {
  DollarSign,
  TrendingUp,
  CheckCircle2,
  Clock,
  XCircle,
  PieChart,
  ArrowUpRight
} from 'lucide-react';

export const ExpenseKPIOverview = ({ expenses = [] }) => {
  const totalAmount = expenses.reduce((sum, e) => sum + (Number(e.price || e.amount) || 0), 0);
  const approvedAmount = expenses.filter(e => e.status === 'approved').reduce((sum, e) => sum + (Number(e.price || e.amount) || 0), 0);
  const pendingAmount = expenses.filter(e => e.status === 'pending').reduce((sum, e) => sum + (Number(e.price || e.amount) || 0), 0);
  const rejectedAmount = expenses.filter(e => e.status === 'rejected').reduce((sum, e) => sum + (Number(e.price || e.amount) || 0), 0);

  const pendingCount = expenses.filter(e => e.status === 'pending').length;
  const approvedCount = expenses.filter(e => e.status === 'approved').length;

  return (
    <div className="bg-white dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800 px-3.5 py-2 flex items-center gap-4 flex-wrap text-xs mb-2.5">
      <span>
        Total: <strong className="text-slate-900 dark:text-slate-100">₹{totalAmount.toLocaleString('en-IN')}</strong>{' '}
        <span className="text-[11px] text-slate-400">({expenses.length})</span>
      </span>
      <span className="text-slate-200 dark:text-slate-700">|</span>
      <span>
        Approved: <strong className="text-emerald-600 dark:text-emerald-400">₹{approvedAmount.toLocaleString('en-IN')}</strong>{' '}
        <span className="text-[11px] text-slate-400">({approvedCount})</span>
      </span>
      <span>
        Pending: <strong className="text-amber-600 dark:text-amber-400">₹{pendingAmount.toLocaleString('en-IN')}</strong>{' '}
        <span className="text-[11px] text-slate-400">({pendingCount})</span>
      </span>
      <span>
        Rejected: <strong className="text-red-600 dark:text-red-400">₹{rejectedAmount.toLocaleString('en-IN')}</strong>
      </span>
    </div>
  );
};
