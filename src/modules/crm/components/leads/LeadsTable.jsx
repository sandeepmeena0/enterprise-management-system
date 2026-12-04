/**
 * @file LeadsTable.jsx
 * @description Clean, responsive table component for Leads Management matching the CRM design & screenshot.
 */

import React, { useState, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  MoreVertical,
  Eye,
  Edit2,
  Trash2,
  CheckCircle2,
  Phone,
  Mail,
  Building,
  User,
  ExternalLink,
  Copy,
  Check,
  Flame,
  Clock,
  Sparkles,
  ArrowUpDown
} from 'lucide-react';
import { useCRM } from '../../../../shared/context/CRMContext';
import { useToast } from '../../../../shared/context/ToastContext';
import { useConfirm } from '../../../../shared/context/ConfirmContext';
import { useAuth } from '../../../../shared/context/AuthContext';
import { canDeleteLead, canEditLeads } from '../../../../shared/utils/permissionUtils';
import { Pagination } from '../../../../shared/components/common/Pagination';
import { getLocalDateString } from '../../../../shared/utils/timerUtils';

export const LeadsTable = ({
  leads = [],
  selectedIds = [],
  onSelectAll,
  onSelectRow,
  onViewLead,
  onEditLead
}) => {
  const { updateLeadStatus, deleteLead } = useCRM();
  const { addToast } = useToast();
  const { confirm } = useConfirm();
  const { currentUser } = useAuth();
  const [activeMenuLead, setActiveMenuLead] = useState(null);
  const [menuCoords, setMenuCoords] = useState(null);
  const [copiedField, setCopiedField] = useState(null);
  const [sortField, setSortField] = useState('idNumber');
  const [sortOrder, setSortOrder] = useState('desc'); // 'asc' | 'desc'
  const menuRef = useRef(null);

  // Pagination State
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  useEffect(() => {
    setCurrentPage(1);
  }, [leads]);

  // Toggle action menu with smart viewport positioning
  const handleToggleMenu = (e, lead) => {
    e.stopPropagation();
    if (activeMenuLead?._id === lead._id) {
      setActiveMenuLead(null);
      setMenuCoords(null);
      return;
    }

    const rect = e.currentTarget.getBoundingClientRect();
    const dropdownHeight = 210; // menu height with padding
    const spaceBelow = window.innerHeight - rect.bottom;
    const openUpwards = spaceBelow < dropdownHeight && rect.top > dropdownHeight;

    setActiveMenuLead(lead);
    setMenuCoords({
      openUpwards,
      top: openUpwards ? undefined : rect.bottom + 5,
      bottom: openUpwards ? window.innerHeight - rect.top + 5 : undefined,
      right: Math.max(16, window.innerWidth - rect.right)
    });
  };

  // Close dropdown on outside click, window resize, or scroll
  useEffect(() => {
    if (!activeMenuLead) return;

    const handleClickOutside = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) {
        setActiveMenuLead(null);
        setMenuCoords(null);
      }
    };

    const handleScrollOrResize = (e) => {
      if (menuRef.current && menuRef.current.contains(e.target)) return;
      setActiveMenuLead(null);
      setMenuCoords(null);
    };

    document.addEventListener('pointerdown', handleClickOutside);
    window.addEventListener('scroll', handleScrollOrResize, true);
    window.addEventListener('resize', handleScrollOrResize);

    return () => {
      document.removeEventListener('pointerdown', handleClickOutside);
      window.removeEventListener('scroll', handleScrollOrResize, true);
      window.removeEventListener('resize', handleScrollOrResize);
    };
  }, [activeMenuLead]);

  const handleCopy = (text, fieldKey) => {
    navigator.clipboard.writeText(text);
    setCopiedField(fieldKey);
    addToast(`Copied "${text}" to clipboard`, 'info');
    setTimeout(() => setCopiedField(null), 2000);
  };

  const handleSort = (field) => {
    if (sortField === field) {
      setSortOrder(prev => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortOrder('desc');
    }
  };

  const sortedLeads = [...leads].sort((a, b) => {
    let valA = a[sortField];
    let valB = b[sortField];
    if (typeof valA === 'string') valA = valA.toLowerCase();
    if (typeof valB === 'string') valB = valB.toLowerCase();
    if (valA < valB) return sortOrder === 'asc' ? -1 : 1;
    if (valA > valB) return sortOrder === 'asc' ? 1 : -1;
    return 0;
  });

  const totalEntries = sortedLeads.length;
  const totalPages = Math.ceil(totalEntries / pageSize) || 1;
  const startIndex = (currentPage - 1) * pageSize;
  const paginatedLeads = sortedLeads.slice(startIndex, startIndex + pageSize);

  const getStatusBadge = (status) => {
    const s = String(status || '').toLowerCase().trim();
    const normalized = s === 'contacted' ? 'active' : s === 'qualified' ? 'in_progress' : s === 'proposal' ? 'negotiation' : s === 'won' ? 'converted' : s;
    const map = {
      new: { label: 'New Inquiry', className: 'bg-sky-100 text-sky-700 border-sky-200 dark:bg-sky-950 dark:text-sky-300 dark:border-sky-800' },
      active: { label: 'Active', className: 'bg-amber-100 text-amber-700 border-amber-200 dark:bg-amber-950 dark:text-amber-300 dark:border-amber-800' },
      in_progress: { label: 'In Progress', className: 'bg-purple-100 text-purple-700 border-purple-200 dark:bg-purple-950 dark:text-purple-300 dark:border-purple-800' },
      negotiation: { label: 'In Negotiation', className: 'bg-fuchsia-100 text-fuchsia-700 border-fuchsia-200 dark:bg-fuchsia-950 dark:text-fuchsia-300 dark:border-fuchsia-800' },
      converted: { label: 'Converted (Won)', className: 'bg-green-100 text-green-700 border-green-200 dark:bg-green-950 dark:text-green-300 dark:border-green-800' },
      lost: { label: 'Lost', className: 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700' }
    };
    return map[normalized] || { label: status, className: 'bg-slate-50 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700' };
  };

  const getPriorityBadge = (priority) => {
    const map = {
      urgent: { label: 'Urgent', className: 'bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300' },
      high: { label: 'High', className: 'bg-orange-100 text-orange-700 dark:bg-orange-950 dark:text-orange-300' },
      medium: { label: 'Medium', className: 'bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300' },
      low: { label: 'Low', className: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400' }
    };
    return map[priority] || { label: priority, className: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400' };
  };

  return (
    <div className="bg-white dark:bg-slate-900 rounded-[10px] border border-slate-200 dark:border-slate-800 overflow-hidden shadow-xs">
      <div className="overflow-x-auto min-h-[260px] max-h-[680px] relative">
        <table className="w-full border-collapse text-left">
          <thead>
            <tr className="bg-slate-50 dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 text-[11px] font-bold uppercase tracking-wider whitespace-nowrap">
              <th className="w-9 py-2 px-2.5 text-center">
                <input
                  type="checkbox"
                  checked={sortedLeads.length > 0 && selectedIds.length === sortedLeads.length}
                  onChange={onSelectAll}
                  className="w-3.5 h-3.5 cursor-pointer"
                />
              </th>
              <th className="w-[50px] py-2 px-2.5 cursor-pointer" onClick={() => handleSort('idNumber')}>
                <div className="flex items-center gap-1">
                  Id <ArrowUpDown size={11} />
                </div>
              </th>
              <th className="min-w-[180px] py-2 px-2.5 cursor-pointer" onClick={() => handleSort('name')}>
                <div className="flex items-center gap-1">
                  Contact Name <ArrowUpDown size={11} />
                </div>
              </th>
              <th className="min-w-[160px] py-2 px-2.5">Email</th>
              <th className="min-w-[120px] py-2 px-2.5">Phone Number</th>
              <th className="min-w-[150px] py-2 px-2.5">Lead Owner</th>
              <th className="min-w-[150px] py-2 px-2.5">Added By</th>
              <th className="min-w-[120px] py-2 px-2.5 cursor-pointer" onClick={() => handleSort('status')}>
                <div className="flex items-center gap-1">
                  Status <ArrowUpDown size={11} />
                </div>
              </th>
              <th className="w-20 py-2 px-2.5">Priority</th>
              <th className="w-[100px] py-2 px-2.5 cursor-pointer" onClick={() => handleSort('createdAt')}>
                <div className="flex items-center gap-1">
                  Created <ArrowUpDown size={11} />
                </div>
              </th>
              <th className="w-[50px] py-2 px-2.5 text-center sticky right-0 z-10 bg-slate-50 dark:bg-slate-800 shadow-[-4px_0_6px_-2px_rgba(0,0,0,0.06)] dark:shadow-[-4px_0_6px_-2px_rgba(0,0,0,0.25)]">Action</th>
            </tr>
          </thead>
          <tbody>
            {paginatedLeads.length > 0 ? (
              paginatedLeads.map((lead, lIdx) => {
                const isSelected = selectedIds.includes(lead._id);
                const statusBadge = getStatusBadge(lead.status);
                const priorityBadge = getPriorityBadge(lead.priority);
                const isMenuOpen = activeMenuLead?._id === lead._id;

                return (
                  <tr
                    key={lead._id ? `${lead._id}_${lIdx}` : (lead.id ? `${lead.id}_${lIdx}` : `lead_${lIdx}`)}
                    className={`group border-b border-slate-100 dark:border-slate-800 transition-colors ${
                      isSelected
                        ? 'bg-blue-50/70 dark:bg-blue-900/30'
                        : 'bg-white dark:bg-slate-900 hover:bg-slate-50/80 dark:hover:bg-slate-800/60'
                    }`}
                  >
                    {/* Checkbox */}
                    <td className="py-[7px] px-2.5 text-center whitespace-nowrap">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => onSelectRow(lead._id)}
                        className="w-3.5 h-3.5 cursor-pointer"
                      />
                    </td>

                    {/* Numeric Id */}
                    <td className="py-[7px] px-2.5 text-slate-500 dark:text-slate-400 font-bold text-[11.5px] whitespace-nowrap">
                      {lead.idNumber || lead.leadCode?.replace('LEAD-', '') || '—'}
                    </td>

                    {/* Contact Name & Company */}
                    <td className="py-2 px-2.5 whitespace-nowrap">
                      <div className="flex items-center gap-1.5">
                        <span
                          onClick={() => onViewLead(lead)}
                          className="font-semibold text-slate-900 dark:text-slate-100 cursor-pointer text-xs hover:text-blue-600 dark:hover:text-blue-400 hover:underline"
                        >
                          {lead.name}
                        </span>
                        {lead.companyName && (
                          <span className="text-[11px] text-slate-400 dark:text-slate-500 truncate max-w-[140px]">
                            • {lead.companyName}
                          </span>
                        )}
                        {lead.nextFollowUpDate && lead.status !== 'converted' && lead.status !== 'lost' && (() => {
                          const todayStr = getLocalDateString();
                          const isOverdue = lead.nextFollowUpDate < todayStr;
                          const isDueToday = lead.nextFollowUpDate === todayStr;
                          if (!isOverdue && !isDueToday) return null;
                          return (
                            <span
                              className={`w-1.5 h-1.5 rounded-full shrink-0 ${isOverdue ? 'bg-red-500' : 'bg-amber-500'}`}
                              title={isOverdue ? `Follow-up overdue (${lead.nextFollowUpDate})` : 'Follow-up due today'}
                            />
                          );
                        })()}
                      </div>
                    </td>

                    {/* Email */}
                    <td className="py-2 px-2.5 whitespace-nowrap">
                      {lead.email ? (
                        <div className="flex items-center gap-1">
                          <a
                            href={`mailto:${lead.email}`}
                            className="text-slate-700 dark:text-slate-300 no-underline text-xs hover:text-blue-600 hover:underline"
                            title="Send email"
                          >
                            {lead.email}
                          </a>
                          <button
                            onClick={() => handleCopy(lead.email, `email_${lead._id}`)}
                            className="bg-transparent border-none cursor-pointer text-slate-400 hover:text-slate-600 p-0.5 flex opacity-0 group-hover:opacity-100 transition-opacity"
                            title="Copy email"
                          >
                            {copiedField === `email_${lead._id}` ? <Check size={11} className="text-green-600" /> : <Copy size={11} />}
                          </button>
                        </div>
                      ) : (
                        <span className="text-slate-300 dark:text-slate-600">—</span>
                      )}
                    </td>

                    {/* Phone Number & Quick Actions */}
                    <td className="py-2 px-2.5 whitespace-nowrap">
                      {lead.phone ? (
                        <div className="flex items-center gap-1">
                          <a
                            href={`tel:${lead.phone}`}
                            className="text-slate-700 dark:text-slate-300 no-underline text-xs hover:underline"
                            title="Direct phone call"
                          >
                            {lead.phone}
                          </a>
                          <a
                            href={`https://wa.me/${lead.phone.replace(/[^0-9]/g, '')}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-emerald-600 dark:text-emerald-400 text-[11px] no-underline opacity-0 group-hover:opacity-100 transition-opacity ml-0.5"
                            title="Chat on WhatsApp"
                          >
                            💬
                          </a>
                          <button
                            onClick={() => handleCopy(lead.phone, `phone_${lead._id}`)}
                            className="bg-transparent border-none cursor-pointer text-slate-400 hover:text-slate-600 p-0.5 flex opacity-0 group-hover:opacity-100 transition-opacity"
                            title="Copy phone"
                          >
                            {copiedField === `phone_${lead._id}` ? <Check size={11} className="text-green-600" /> : <Copy size={11} />}
                          </button>
                        </div>
                      ) : (
                        <span className="text-slate-300 dark:text-slate-600">—</span>
                      )}
                    </td>

                    {/* Lead Owner */}
                    <td className="py-2 px-2.5 whitespace-nowrap text-xs text-slate-700 dark:text-slate-300">
                      {lead.leadOwnerName || '—'}
                    </td>

                    {/* Added By / Created By */}
                    <td className="py-2 px-2.5 whitespace-nowrap text-xs text-slate-600 dark:text-slate-400">
                      {lead.createdByName || '—'}
                    </td>

                    {/* Status with Quick Toggle Dropdown */}
                    <td
                      className="py-2 px-2.5 whitespace-nowrap"
                      title={
                        lead.status === 'converted' && lead.convertedBy
                          ? `Converted by ${lead.convertedBy}`
                          : lead.lastActionBy
                          ? `Updated via ${lead.lastActionBy}`
                          : undefined
                      }
                    >
                      {canEditLeads(currentUser, lead) ? (
                        <select
                          value={lead.status}
                          onChange={(e) => updateLeadStatus(lead._id, e.target.value)}
                          className={`text-[10.5px] font-semibold py-0.5 px-1.5 rounded cursor-pointer outline-none border ${statusBadge.className}`}
                        >
                          <option value="new">New Inquiry</option>
                          <option value="active">Active</option>
                          <option value="in_progress">In Progress</option>
                          <option value="negotiation">In Negotiation</option>
                          <option value="converted">Converted (Won)</option>
                          <option value="lost">Lost</option>
                        </select>
                      ) : (
                        <span className={`text-[10.5px] font-semibold py-0.5 px-1.5 rounded inline-block border ${statusBadge.className}`}>
                          {statusBadge.label}
                        </span>
                      )}
                    </td>

                    {/* Priority */}
                    <td className="py-[7px] px-2.5 whitespace-nowrap">
                      <span className={`text-[10px] font-bold py-0.5 px-[5px] rounded inline-block ${priorityBadge.className}`}>
                        {priorityBadge.label}
                      </span>
                    </td>

                    {/* Created Date */}
                    <td className="py-[7px] px-2.5 text-slate-500 dark:text-slate-400 text-[11.5px] whitespace-nowrap">
                      {lead.createdDate || lead.createdAt?.split('T')[0] || '09-12-2026'}
                    </td>

                    {/* Actions Menu */}
                    <td className={`py-[7px] px-2.5 text-center relative whitespace-nowrap sticky right-0 z-10 shadow-[-4px_0_6px_-2px_rgba(0,0,0,0.06)] dark:shadow-[-4px_0_6px_-2px_rgba(0,0,0,0.25)] ${
                      isSelected
                        ? 'bg-blue-50/70 dark:bg-blue-900/30'
                        : 'bg-white dark:bg-slate-900 group-hover:bg-slate-50/80 dark:group-hover:bg-slate-800/60'
                    }`}>
                      <button
                        onClick={(e) => handleToggleMenu(e, lead)}
                        className={`border-none rounded w-6 h-6 flex items-center justify-center cursor-pointer mx-auto transition-colors ${
                          isMenuOpen
                            ? 'bg-blue-100 dark:bg-blue-900/60 text-blue-700 dark:text-blue-300 ring-1 ring-blue-400/40'
                            : 'bg-transparent text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                        title="Actions"
                      >
                        <MoreVertical size={14} />
                      </button>
                    </td>
                  </tr>
                );
              })
            ) : (
              <tr>
                <td colSpan="11" className="py-12 px-6 text-center text-slate-500 dark:text-slate-400">
                  <div className="text-3xl mb-2">📂</div>
                  <div className="font-bold text-[15px] text-slate-900 dark:text-slate-100">No Leads Found</div>
                  <p className="text-[13px] text-slate-500 dark:text-slate-400 mt-1">
                    Try adjusting your filters or click "+ Add Lead" to create a new prospect.
                  </p>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {/* Universal Pagination */}
      <Pagination
        currentPage={currentPage}
        totalPages={totalPages}
        pageSize={pageSize}
        totalEntries={totalEntries}
        onPageChange={setCurrentPage}
        onPageSizeChange={setPageSize}
      />

      {/* Floating Action Menu rendered in Portal to prevent clipping from table overflow */}
      {activeMenuLead && menuCoords && typeof document !== 'undefined' && createPortal(
        <div
          ref={menuRef}
          style={{
            position: 'fixed',
            top: menuCoords.top !== undefined ? `${menuCoords.top}px` : 'auto',
            bottom: menuCoords.bottom !== undefined ? `${menuCoords.bottom}px` : 'auto',
            right: `${menuCoords.right}px`,
            zIndex: 99999
          }}
          className="w-[195px] bg-white dark:bg-slate-800 rounded-[10px] shadow-2xl border border-slate-200 dark:border-slate-700 p-1.5 text-left select-none animate-in fade-in zoom-in-95 duration-100"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="px-2.5 py-1 text-[10px] font-bold text-slate-400 dark:text-slate-500 uppercase tracking-wider border-b border-slate-100 dark:border-slate-700/60 mb-1">
            Lead Actions
          </div>

          <button
            onClick={() => {
              const lead = activeMenuLead;
              setActiveMenuLead(null);
              setMenuCoords(null);
              onViewLead(lead);
            }}
            className={actionItemClass}
          >
            <Eye size={14} className="text-blue-600 dark:text-blue-400" />
            <span>View Details</span>
          </button>

          {canEditLeads(currentUser, activeMenuLead) && (
            <>
              <button
                onClick={() => {
                  const lead = activeMenuLead;
                  setActiveMenuLead(null);
                  setMenuCoords(null);
                  onEditLead(lead);
                }}
                className={actionItemClass}
              >
                <Edit2 size={14} className="text-sky-600 dark:text-sky-400" />
                <span>Edit Lead</span>
              </button>

              {activeMenuLead.status !== 'converted' && (
                <button
                  onClick={() => {
                    const lead = activeMenuLead;
                    setActiveMenuLead(null);
                    setMenuCoords(null);
                    updateLeadStatus(lead._id, 'converted');
                    addToast(`Lead "${lead.name}" marked as Converted (Won)!`, 'success');
                  }}
                  className={`${actionItemClass} text-green-600 dark:text-green-400`}
                >
                  <CheckCircle2 size={14} className="text-green-600 dark:text-green-400" />
                  <span>Convert to Won</span>
                </button>
              )}

              {activeMenuLead.status !== 'lost' && activeMenuLead.status !== 'converted' && (
                <button
                  onClick={() => {
                    const lead = activeMenuLead;
                    setActiveMenuLead(null);
                    setMenuCoords(null);
                    updateLeadStatus(lead._id, 'lost');
                    addToast(`Lead "${lead.name}" marked as Lost`, 'info');
                  }}
                  className={`${actionItemClass} text-slate-600 dark:text-slate-400`}
                >
                  <span className="text-[12px] leading-none">❌</span>
                  <span>Mark as Lost</span>
                </button>
              )}
            </>
          )}

          {canDeleteLead(currentUser, activeMenuLead) && (
            <>
              <div className="h-px bg-slate-100 dark:bg-slate-700 my-1" />

              <button
                onClick={async () => {
                  const lead = activeMenuLead;
                  setActiveMenuLead(null);
                  setMenuCoords(null);
                  const ok = await confirm({
                    title: 'Delete Lead',
                    message: `Are you sure you want to delete lead "${lead.name}"? This action cannot be undone.`,
                    confirmText: 'Delete Lead',
                    variant: 'danger'
                  });
                  if (ok) {
                    deleteLead(lead._id);
                  }
                }}
                className={`${actionItemClass} text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/30`}
              >
                <Trash2 size={14} className="text-red-600 dark:text-red-400" />
                <span>Delete Lead</span>
              </button>
            </>
          )}
        </div>,
        document.body
      )}
    </div>
  );
};

const actionItemClass = "flex items-center gap-2 w-full py-2 px-2.5 border-none bg-transparent text-[12.5px] font-medium text-slate-700 dark:text-slate-200 rounded-md cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors";
