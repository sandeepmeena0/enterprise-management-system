/**
 * @file TicketDetailModal.jsx
 * @description Interactive ticket details drawer/modal with instant Admin & Employee discussion thread, status switcher, internal notes, and team assignment.
 */

import React, { useState } from 'react';
import {
  X,
  Send,
  User,
  Clock,
  CheckCircle2,
  AlertCircle,
  Tag,
  ShieldAlert,
  Lock,
  MessageSquare,
  FileText,
  UserCheck,
  ChevronDown,
  Trash2,
  Paperclip,
  Download
} from 'lucide-react';
import { useCRM } from '../../../../shared/context/CRMContext';
import { useHR } from '../../../hr/context/HRContext';
import { useConfirm } from '../../../../shared/context/ConfirmContext';
import { isHRorAdmin, canDeleteTicket } from '../../../../shared/utils/permissionUtils';
import { useModalUX } from '../../../../shared/hooks/useModalUX';

const parseTicketDate = (dateVal) => {
  if (!dateVal) return Date.now() - 3600000;
  if (typeof dateVal === 'number') return dateVal;
  const str = String(dateVal).trim();
  const dmyMatch = str.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
  if (dmyMatch) {
    const [, day, month, year] = dmyMatch;
    const parsed = new Date(`${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}T00:00:00`);
    if (!isNaN(parsed.getTime())) return parsed.getTime();
  }
  const parsed = new Date(str);
  return !isNaN(parsed.getTime()) ? parsed.getTime() : Date.now() - 3600000;
};

export const TicketDetailModal = ({ ticket, isOpen, onClose }) => {
  const { handleBackdropClick, handleCardClick } = useModalUX({ onClose, isOpen: Boolean(isOpen && ticket) });
  const { replyToTicket = async () => {}, updateTicketStatus = async () => {}, addTicketInternalNote = async () => {}, assignTicket = async () => {}, deleteTicket = async () => {} } = useCRM() || {};
  const { currentUser = null, employees = [] } = useHR() || {};
  const { confirm = async () => true } = useConfirm() || {};

  const isPrivileged = isHRorAdmin(currentUser);

  const [replyText, setReplyText] = useState('');
  const [internalNoteText, setInternalNoteText] = useState('');
  const [activeTab, setActiveTab] = useState('conversation'); // 'conversation' | 'internal_notes'

  if (!isOpen || !ticket) return null;

  const getTicketSla = () => {
    const p = String(ticket.priority || 'medium').toLowerCase();
    const slaHours = p === 'urgent' ? 12 : p === 'high' ? 24 : p === 'medium' ? 48 : 72;
    const createdAtMs = parseTicketDate(ticket.createdAt || ticket.requestedOn);
    const deadlineMs = createdAtMs + slaHours * 3600000;
    const nowMs = Date.now();
    const isClosed = ticket.status === 'resolved' || ticket.status === 'closed';

    if (isClosed) {
      return {
        label: `✅ Resolved (SLA: ${slaHours}h)`,
        className: 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-300 dark:border-emerald-800'
      };
    }

    if (nowMs > deadlineMs) {
      const breachedHours = Math.max(1, Math.round((nowMs - deadlineMs) / 3600000)) || 1;
      return {
        label: `⚠️ SLA Overdue (+${breachedHours}h)`,
        className: 'bg-rose-100 dark:bg-rose-950/80 text-rose-700 dark:text-rose-300 border-rose-300 dark:border-rose-800 animate-pulse'
      };
    }

    const remainingHours = Math.max(1, Math.round((deadlineMs - nowMs) / 3600000)) || 1;
    return {
      label: `⏱️ SLA: ${remainingHours}h left`,
      className: 'bg-amber-100 dark:bg-amber-950/80 text-amber-700 dark:text-amber-300 border-amber-300 dark:border-amber-800'
    };
  };

  const slaInfo = getTicketSla();

  const handleSendReply = (e) => {
    e.preventDefault();
    if (!replyText.trim()) return;
    replyToTicket(ticket._id, replyText);
    setReplyText('');
  };

  const handleAddNote = (e) => {
    e.preventDefault();
    if (!internalNoteText.trim()) return;
    addTicketInternalNote(ticket._id, internalNoteText);
    setInternalNoteText('');
  };

  const handleStatusChange = (status) => {
    updateTicketStatus(ticket._id, status);
  };

  const handleAssign = (empId) => {
    assignTicket(ticket._id, empId);
  };

  const canDelete = canDeleteTicket(currentUser, ticket);

  const handleDeleteClick = async () => {
    const ok = await confirm({
      title: 'Delete Support Ticket?',
      message: `Are you sure you want to permanently delete "${ticket.ticketCode}: ${ticket.subject}"? This action cannot be undone.`,
      confirmText: 'Yes, Delete Ticket',
      cancelText: 'Keep Ticket',
      variant: 'danger'
    });
    if (!ok) return;

    try {
      await deleteTicket(ticket._id || ticket.ticketCode);
      onClose();
    } catch {
      // Handled
    }
  };

  return (
    <div className="fixed inset-0 bg-slate-900/45 backdrop-blur-[2px] flex items-center justify-center z-[1000] p-3 sm:p-5 animate-fade-in" onClick={handleBackdropClick}>
      <div className="popup-spring bg-white dark:bg-slate-900 rounded-2xl w-full max-w-[720px] max-h-[92vh] sm:max-h-[88vh] overflow-hidden shadow-lg border border-slate-200/80 dark:border-slate-800 flex flex-col" onClick={handleCardClick}>
        {/* Header */}
        <div className="shrink-0 px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between bg-white dark:bg-slate-900 rounded-t-2xl">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[11px] font-bold py-[3px] px-2 rounded-md bg-blue-50 dark:bg-blue-900/40 text-blue-600 dark:text-blue-300">
                {ticket.ticketCode}
              </span>
              <span className={`text-[11px] font-bold py-[3px] px-2 rounded-md uppercase ${
                ticket.priority === 'urgent'
                  ? 'bg-red-100 dark:bg-red-950 text-red-700 dark:text-red-300'
                  : ticket.priority === 'high'
                  ? 'bg-orange-100 dark:bg-orange-950 text-orange-700 dark:text-orange-300'
                  : 'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300'
              }`}>
                {ticket.priority}
              </span>
              <span className={`text-[11px] font-bold py-[3px] px-2 rounded-md border ${slaInfo.className}`}>
                {slaInfo.label}
              </span>
            </div>
            <h2 className="text-lg font-extrabold text-slate-900 dark:text-slate-50 m-0 mt-1.5">
              {ticket.subject}
            </h2>
          </div>

          <div className="flex items-center gap-2">
            {canDelete && (
              <button
                onClick={handleDeleteClick}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-red-200 dark:border-red-900/50 bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-400 text-xs font-bold hover:bg-red-100 transition-colors cursor-pointer"
                title="Delete this ticket permanently"
              >
                <Trash2 size={13} />
                <span>Delete Ticket</span>
              </button>
            )}
            <button
              onClick={onClose}
              className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg w-8 h-8 flex items-center justify-center text-slate-500 hover:text-slate-700 dark:hover:text-slate-300 cursor-pointer transition-colors"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Content Body */}
        <div className="p-4 sm:p-6 flex-1 overflow-y-auto flex flex-col gap-5">
          
          {/* Metadata Grid */}
          <div className="grid grid-cols-[repeat(auto-fit,minmax(160px,1fr))] gap-3 bg-slate-50 dark:bg-slate-800/60 p-3.5 rounded-xl border border-slate-200 dark:border-slate-700">
            {/* Requester */}
            <div>
              <span className="text-[11px] text-slate-500 dark:text-slate-400 font-semibold">Requester</span>
              <div className="flex items-center gap-1.5 mt-1">
                <img
                  src={ticket.requestedByAvatar || 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=100'}
                  alt={ticket.requestedByName}
                  className="w-[22px] h-[22px] rounded-full object-cover"
                />
                <span className="text-[12.5px] font-bold text-slate-900 dark:text-slate-100">
                  {ticket.requestedByName}
                </span>
              </div>
            </div>

            {/* Requested On */}
            <div>
              <span className="text-[11px] text-slate-500 dark:text-slate-400 font-semibold">Requested On</span>
              <div className="text-[12.5px] font-semibold text-slate-700 dark:text-slate-200 mt-1">
                {ticket.requestedOn}
              </div>
            </div>

            {/* Category */}
            <div>
              <span className="text-[11px] text-slate-500 dark:text-slate-400 font-semibold">Category</span>
              <div className="text-[12.5px] font-semibold text-slate-700 dark:text-slate-200 mt-1">
                {ticket.category || 'General Support'}
              </div>
            </div>

            {/* Status */}
            <div>
              <span className="text-[11px] text-slate-500 dark:text-slate-400 font-semibold">Status</span>
              {isPrivileged ? (
                <select
                  value={ticket.status}
                  onChange={e => handleStatusChange(e.target.value)}
                  className={`block mt-1 py-1 px-2 rounded-md border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-xs font-bold outline-none cursor-pointer ${
                    ticket.status === 'resolved' || ticket.status === 'closed' ? 'text-green-600' : 'text-blue-600'
                  }`}
                >
                  <option value="open">Open</option>
                  <option value="in_progress">In Progress</option>
                  <option value="pending">Pending</option>
                  <option value="resolved">Resolved</option>
                  <option value="closed">Closed</option>
                </select>
              ) : (
                <div className={`mt-1 inline-flex items-center gap-1 py-1 px-2.5 rounded-md text-xs font-bold uppercase tracking-wider ${
                  ticket.status === 'resolved' || ticket.status === 'closed'
                    ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                    : 'bg-blue-100 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                }`}>
                  {ticket.status?.replace('_', ' ')}
                </div>
              )}
            </div>

            {/* Assigned To */}
            <div>
              <span className="text-[11px] text-slate-500 dark:text-slate-400 font-semibold">Assigned Support</span>
              {isPrivileged ? (
                <select
                  value={ticket.assignedToId || ''}
                  onChange={e => handleAssign(e.target.value)}
                  className="block mt-1 py-1 px-2 rounded-md border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-slate-100 outline-none cursor-pointer max-w-[160px]"
                >
                  {employees.map(emp => (
                    <option key={emp._id || emp.id || emp.employeeCode} value={emp._id || emp.id}>
                      {emp.name} ({emp.role?.split(' ')[0]})
                    </option>
                  ))}
                </select>
              ) : (
                <div className="text-[12.5px] font-bold text-slate-700 dark:text-slate-200 mt-1 truncate">
                  {ticket.assignedToName || 'Admin / IT Support'}
                </div>
              )}
            </div>
          </div>

          {/* Multi-Admin Action Audit Trail */}
          {(ticket.resolvedBy || ticket.closedBy || ticket.assignedBy || ticket.lastActionBy) && (
            <div className="flex items-center gap-2 px-3.5 py-2 rounded-lg bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300">
              <UserCheck size={14} className="text-blue-500 shrink-0" />
              <div className="flex items-center gap-2 flex-wrap">
                {(ticket.status === 'resolved' && ticket.resolvedBy) && (
                  <span>
                    Resolved by <strong className="text-slate-800 dark:text-slate-100">{ticket.resolvedBy}</strong>
                    {ticket.resolvedAt && <span className="text-slate-400 text-[11px] ml-1">({new Date(ticket.resolvedAt).toLocaleDateString()})</span>}
                  </span>
                )}
                {(ticket.status === 'closed' && ticket.closedBy) && (
                  <span>
                    Closed by <strong className="text-slate-800 dark:text-slate-100">{ticket.closedBy}</strong>
                    {ticket.closedAt && <span className="text-slate-400 text-[11px] ml-1">({new Date(ticket.closedAt).toLocaleDateString()})</span>}
                  </span>
                )}
                {ticket.assignedBy && (
                  <span>
                    • Assigned by <strong className="text-slate-800 dark:text-slate-100">{ticket.assignedBy}</strong>
                  </span>
                )}
                {!ticket.resolvedBy && !ticket.closedBy && ticket.lastActionBy && (
                  <span>
                    Last action by <strong className="text-slate-800 dark:text-slate-100">{ticket.lastActionBy}</strong>
                  </span>
                )}
              </div>
            </div>
          )}

          {/* Description Card */}
          <div>
            <span className="text-xs font-bold text-slate-600 dark:text-slate-300">Ticket Problem Description</span>
            <div className="mt-1.5 p-3.5 px-4 rounded-[10px] bg-white dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-[13px] text-slate-800 dark:text-slate-200 leading-relaxed">
              {ticket.description || 'No detailed description provided.'}
            </div>
          </div>

          {/* Optional Attachment Card */}
          {(ticket.attachment || ticket.fileName) && (
            <div>
              <span className="text-xs font-bold text-slate-600 dark:text-slate-300">Attached File / Evidence</span>
              <div className="mt-1.5 p-3 px-3.5 rounded-[10px] bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-lg bg-blue-100 dark:bg-blue-900/50 text-blue-600 dark:text-blue-300 flex items-center justify-center shrink-0">
                    <Paperclip size={16} />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[12.5px] font-bold text-slate-900 dark:text-slate-100 truncate">
                      {ticket.fileName || (typeof ticket.attachment === 'string' ? ticket.attachment.split('/').pop() : 'Attachment File')}
                    </div>
                    <span className="text-[10.5px] text-slate-500 dark:text-slate-400">Attached with support ticket</span>
                  </div>
                </div>

                {ticket.attachment && (
                  <a
                    href={ticket.attachment}
                    download={ticket.fileName || 'ticket_attachment'}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white dark:bg-slate-700 hover:bg-slate-100 dark:hover:bg-slate-600 border border-slate-300 dark:border-slate-600 text-xs font-bold text-slate-700 dark:text-slate-200 no-underline shadow-xs shrink-0 cursor-pointer"
                  >
                    <Download size={13} />
                    <span>Download</span>
                  </a>
                )}
              </div>
            </div>
          )}

          {/* Discussion Tabs (Discussion Thread vs Admin Internal Notes) */}
          <div>
            <div className="flex gap-3 border-b border-slate-200 dark:border-slate-700 pb-2">
              <button
                type="button"
                onClick={() => setActiveTab('conversation')}
                className={`bg-transparent border-none py-1.5 px-3 text-[13px] font-bold cursor-pointer flex items-center gap-1.5 transition-colors ${
                  activeTab === 'conversation'
                    ? 'text-blue-600 border-b-2 border-blue-600'
                    : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                <MessageSquare size={15} />
                Conversation Stream ({ticket.replies?.length || 0})
              </button>

              {isPrivileged && (
                <button
                  type="button"
                  onClick={() => setActiveTab('internal_notes')}
                  className={`bg-transparent border-none py-1.5 px-3 text-[13px] font-bold cursor-pointer flex items-center gap-1.5 transition-colors ${
                    activeTab === 'internal_notes'
                      ? 'text-blue-600 border-b-2 border-blue-600'
                      : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  <Lock size={14} />
                  Admin Internal Notes ({ticket.internalNotes?.length || 0})
                </button>
              )}
            </div>

            {/* Conversation Tab Body */}
            {(activeTab === 'conversation' || !isPrivileged) && (
              <div className="mt-3.5 flex flex-col gap-3">
                <div className="max-h-[260px] overflow-y-auto flex flex-col gap-2.5 p-3 bg-slate-50 dark:bg-slate-800/40 rounded-[10px] border border-slate-200 dark:border-slate-700">
                  {(!ticket.replies || ticket.replies.length === 0) ? (
                    <div className="text-center py-6 text-slate-400 text-[13px]">
                      No replies yet. Admin can reply below to initiate conversation with employee.
                    </div>
                  ) : (
                    ticket.replies.map((rep, rIdx) => (
                      <div
                        key={rep.id ? `${rep.id}_${rIdx}` : (rep._id ? `${rep._id}_${rIdx}` : `rep_${rIdx}`)}
                        className={`flex flex-col max-w-[85%] ${rep.isAdminReply ? 'self-end' : 'self-start'}`}
                      >
                        <div className={`flex items-center gap-1.5 mb-1 ${rep.isAdminReply ? 'self-end' : 'self-start'}`}>
                          <img
                            src={rep.senderAvatar || 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=100'}
                            alt={rep.senderName}
                            className="w-[18px] h-[18px] rounded-full"
                          />
                          <span className="text-[11px] font-bold text-slate-600 dark:text-slate-300">
                            {rep.senderName}
                          </span>
                          <span className="text-[10.5px] text-slate-400">
                            {new Date(rep.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                          </span>
                        </div>

                        <div className={`p-2.5 px-3.5 rounded-[10px] text-[13px] leading-relaxed shadow-xs ${
                          rep.isAdminReply
                            ? 'bg-blue-600 text-white'
                            : 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-50 border border-slate-200 dark:border-slate-700'
                        }`}>
                          {rep.message}
                        </div>
                      </div>
                    ))
                  )}
                </div>

                {/* Canned Quick Replies */}
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1 pt-1">
                  <span className="text-[11px] font-bold text-slate-400 shrink-0">Quick Reply:</span>
                  {[
                    '⚡ Looking into this right away.',
                    '🔍 Please share error screenshot or details.',
                    '🔄 Fix has been deployed, please verify.',
                    '✅ Resolved. Closing ticket now. Thank you!'
                  ].map((canned, cIdx) => (
                    <button
                      key={cIdx}
                      type="button"
                      onClick={() => setReplyText(canned)}
                      className="px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 hover:bg-blue-50 dark:hover:bg-blue-950/60 hover:text-blue-600 dark:hover:text-sky-300 border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-600 dark:text-slate-300 cursor-pointer whitespace-nowrap transition-colors shrink-0"
                    >
                      {canned}
                    </button>
                  ))}
                </div>

                {/* Reply Input Bar */}
                <form onSubmit={handleSendReply} className="flex gap-2">
                  <input
                    type="text"
                    placeholder="Type your response to the employee / admin..."
                    value={replyText}
                    onChange={e => setReplyText(e.target.value)}
                    className="flex-1 py-2.5 px-3.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-[13px] text-slate-900 dark:text-slate-100 outline-none focus:border-blue-500"
                  />
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1.5 py-2.5 px-[18px] rounded-lg border-none bg-blue-600 hover:bg-blue-700 text-white text-[13px] font-bold cursor-pointer transition-colors"
                  >
                    <Send size={15} />
                    Send Reply
                  </button>
                </form>
              </div>
            )}

            {/* Internal Notes Tab Body */}
            {activeTab === 'internal_notes' && isPrivileged && (
              <div className="mt-3.5 flex flex-col gap-3">
                <div className="max-h-[220px] overflow-y-auto flex flex-col gap-2 p-3 bg-amber-50 dark:bg-amber-950/30 rounded-[10px] border border-amber-200 dark:border-amber-900/50">
                  {(!ticket.internalNotes || ticket.internalNotes.length === 0) ? (
                    <div className="text-center py-[18px] text-amber-700 dark:text-amber-400 text-[12.5px]">
                      No internal notes recorded. Internal notes are only visible to Admins/Managers.
                    </div>
                  ) : (
                    ticket.internalNotes.map((n, nIdx) => (
                      <div key={n.id ? `${n.id}_${nIdx}` : (n._id ? `${n._id}_${nIdx}` : `note_${nIdx}`)} className="bg-white dark:bg-slate-800 p-2.5 px-3 rounded-md border border-amber-200 dark:border-amber-900/40">
                        <div className="flex justify-between text-[11px] text-amber-700 dark:text-amber-400 font-bold">
                          <span>🔒 Note by {n.author}</span>
                          <span>{new Date(n.date).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                        </div>
                        <p className="m-0 mt-1 text-[12.5px] text-amber-950 dark:text-amber-200">{n.text}</p>
                      </div>
                    ))
                  )}
                </div>

                <form onSubmit={handleAddNote} className="flex gap-2">
                  <input
                    type="text"
                    placeholder="Add private internal admin note..."
                    value={internalNoteText}
                    onChange={e => setInternalNoteText(e.target.value)}
                    className="flex-1 py-2.5 px-3.5 rounded-lg border border-amber-300 dark:border-amber-900/60 bg-amber-50/50 dark:bg-amber-950/40 text-[13px] text-amber-900 dark:text-amber-200 outline-none focus:border-amber-500"
                  />
                  <button
                    type="submit"
                    className="py-2.5 px-4 rounded-lg border-none bg-amber-600 hover:bg-amber-700 text-white text-[13px] font-bold cursor-pointer transition-colors"
                  >
                    Attach Note
                  </button>
                </form>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
