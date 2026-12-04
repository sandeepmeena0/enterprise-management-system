/**
 * @file LeadsKPIOverview.jsx
 * @description Top KPI Summary Cards for the Leads Module (Total Leads, New, Active, Converted, Lost, Overdue).
 */

import React from 'react';
import { getLocalDateString } from '../../../../shared/utils/timerUtils';
import {
  Users,
  Sparkles,
  Flame,
  CheckCircle2,
  XCircle,
  Clock,
  TrendingUp,
  DollarSign,
  ArrowUpRight,
  PieChart
} from 'lucide-react';

export const LeadsKPIOverview = ({ leads = [], onSelectFollowUpFilter }) => {
  const totalLeads = leads.length;
  const newLeads = leads.filter(l => l.status === 'new').length;
  const activeLeads = leads.filter(l => l.status === 'active' || l.status === 'in_progress').length;
  const negotiationLeads = leads.filter(l => l.status === 'negotiation').length;
  const convertedLeads = leads.filter(l => l.status === 'converted').length;
  const lostLeads = leads.filter(l => l.status === 'lost').length;

  const todayStr = getLocalDateString();
  const overdueFollowUps = leads.filter(l => l.status !== 'converted' && l.status !== 'lost' && l.nextFollowUpDate && l.nextFollowUpDate < todayStr).length;
  const dueTodayFollowUps = leads.filter(l => l.status !== 'converted' && l.status !== 'lost' && l.nextFollowUpDate === todayStr).length;
  const totalFollowUpsDue = overdueFollowUps + dueTodayFollowUps;

  const totalPipelineValue = leads.reduce((sum, l) => sum + (Number(l.dealValue) || 0), 0);
  const convertedValue = leads.filter(l => l.status === 'converted').reduce((sum, l) => sum + (Number(l.dealValue) || 0), 0);
  const conversionRate = totalLeads > 0 ? ((convertedLeads / totalLeads) * 100).toFixed(1) : '0';

  const formatCurrency = (amount) => {
    if (amount >= 10000000) return `₹${(amount / 10000000).toFixed(2)} Cr`;
    if (amount >= 100000) return `₹${(amount / 100000).toFixed(1)} L`;
    if (amount >= 1000) return `₹${(amount / 1000).toFixed(0)} K`;
    return `₹${amount.toLocaleString('en-IN')}`;
  };

  const kpis = [
    {
      title: 'Total Leads',
      value: totalLeads,
      subtext: `Pipeline: ${formatCurrency(totalPipelineValue)}`,
      icon: Users,
      color: '#2563eb',
      bgColor: '#eff6ff',
      borderColor: '#bfdbfe'
    },
    {
      title: 'New Inquiries',
      value: newLeads,
      subtext: 'Awaiting outreach',
      icon: Sparkles,
      color: '#0284c7',
      bgColor: '#e0f2fe',
      borderColor: '#bae6fd'
    },
    {
      title: 'Active Pipeline',
      value: activeLeads + negotiationLeads,
      subtext: `${negotiationLeads} in negotiation`,
      icon: Flame,
      color: '#d97706',
      bgColor: '#fef3c7',
      borderColor: '#fde68a'
    },
    {
      title: 'Converted (Won)',
      value: convertedLeads,
      subtext: `${conversionRate}% win rate • ${formatCurrency(convertedValue)}`,
      icon: CheckCircle2,
      color: '#16a34a',
      bgColor: '#dcfce7',
      borderColor: '#bbf7d0'
    },
    {
      title: 'Lost Leads',
      value: lostLeads,
      subtext: 'Budget / Dropped',
      icon: XCircle,
      color: '#64748b',
      bgColor: '#f1f5f9',
      borderColor: '#e2e8f0'
    },
    {
      title: 'Follow-ups Due',
      value: totalFollowUpsDue,
      subtext: overdueFollowUps > 0
        ? `${overdueFollowUps} overdue • ${dueTodayFollowUps} today`
        : dueTodayFollowUps > 0
        ? `${dueTodayFollowUps} due today`
        : 'All up to date',
      icon: Clock,
      color: overdueFollowUps > 0 ? '#dc2626' : dueTodayFollowUps > 0 ? '#d97706' : '#16a34a',
      bgColor: overdueFollowUps > 0 ? '#fee2e2' : dueTodayFollowUps > 0 ? '#fef3c7' : '#f0fdf4',
      borderColor: overdueFollowUps > 0 ? '#fecaca' : dueTodayFollowUps > 0 ? '#fde68a' : '#bbf7d0',
      clickable: typeof onSelectFollowUpFilter === 'function',
      onClick: () => onSelectFollowUpFilter && onSelectFollowUpFilter(overdueFollowUps > 0 ? 'overdue' : 'due_today')
    }
  ];

  return (
    <div className="bg-white dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800 px-3.5 py-2 flex items-center justify-between flex-wrap gap-x-5 gap-y-1.5 text-xs">
      <div className="flex items-center gap-4 flex-wrap">
        <div className="flex items-center gap-1.5">
          <span className="text-slate-500 dark:text-slate-400">Total:</span>
          <span className="font-bold text-slate-900 dark:text-slate-100">{totalLeads}</span>
          <span className="text-[11px] text-slate-400">({formatCurrency(totalPipelineValue)})</span>
        </div>
        <span className="text-slate-200 dark:text-slate-700">|</span>
        <div className="flex items-center gap-1.5">
          <span className="text-slate-500 dark:text-slate-400">New:</span>
          <span className="font-bold text-sky-600 dark:text-sky-400">{newLeads}</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="text-slate-500 dark:text-slate-400">Active:</span>
          <span className="font-bold text-amber-600 dark:text-amber-400">{activeLeads + negotiationLeads}</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="text-slate-500 dark:text-slate-400">Won:</span>
          <span className="font-bold text-emerald-600 dark:text-emerald-400">{convertedLeads}</span>
          <span className="text-[11px] text-slate-400">({conversionRate}%)</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="text-slate-500 dark:text-slate-400">Lost:</span>
          <span className="font-semibold text-slate-600 dark:text-slate-300">{lostLeads}</span>
        </div>
      </div>

      <button
        type="button"
        onClick={() => onSelectFollowUpFilter && onSelectFollowUpFilter(overdueFollowUps > 0 ? 'overdue' : 'due_today')}
        className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11px] font-semibold border transition-colors cursor-pointer ${
          overdueFollowUps > 0
            ? 'bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 border-red-200 dark:border-red-800/60 hover:bg-red-100'
            : dueTodayFollowUps > 0
            ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800/60 hover:bg-amber-100'
            : 'bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
        }`}
      >
        <Clock size={12} />
        <span>
          Follow-ups: {totalFollowUpsDue}
          {overdueFollowUps > 0 ? ` (${overdueFollowUps} overdue)` : dueTodayFollowUps > 0 ? ` (${dueTodayFollowUps} today)` : ''}
        </span>
      </button>
    </div>
  );
};
