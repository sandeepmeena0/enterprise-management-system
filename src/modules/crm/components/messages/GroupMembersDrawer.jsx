import React, { useState, useMemo } from 'react';
import { X, Users, UserPlus, Search, Trash2, ShieldCheck } from 'lucide-react';
import { API_BASE, getAuthHeaders } from '../../../../shared/config/apiConfig';
import {
  canCreateChannels,
  isAdmin,
  isHRorAdmin,
  isTeamLeader,
  isEmployeeArchived
} from '../../../../shared/utils/permissionUtils';
import { useToast } from '../../../../shared/context/ToastContext';
import { useCRM } from '../../../../shared/context/CRMContext';

export const GroupMembersDrawer = ({
  isOpen,
  onClose,
  activeConv,
  employees = [],
  currentUser,
  onConversationUpdated
}) => {
  const { addToast } = useToast();
  const { deleteChannel } = useCRM();
  const [search, setSearch] = useState('');
  const [showAddPicker, setShowAddPicker] = useState(false);
  const [addSearch, setAddSearch] = useState('');
  const [busyId, setBusyId] = useState('');
  const [confirmDeleteGroup, setConfirmDeleteGroup] = useState(false);
  const [deletingGroup, setDeletingGroup] = useState(false);

  const isChannel = activeConv?.type === 'channel';
  const canDeleteGroup = Boolean(isChannel && isAdmin(currentUser) && activeConv?.id !== 'channel_general');

  const canManage = useMemo(() => {
    if (!currentUser || !activeConv) return false;
    if (canCreateChannels(currentUser) || isHRorAdmin(currentUser) || isTeamLeader(currentUser)) {
      return true;
    }
    const uId = String(currentUser._id || currentUser.id || '').toLowerCase();
    const uCode = String(currentUser.employeeCode || '').toLowerCase();
    return Boolean(
      (uId && String(activeConv.createdBy || '').toLowerCase() === uId) ||
      (uCode && String(activeConv.creatorCode || '').toLowerCase() === uCode)
    );
  }, [currentUser, activeConv]);

  // Use server-resolved members if available, always filtering out archived/ex-employees
  const groupMembers = useMemo(() => {
    if (!activeConv || !isChannel) return [];
    const empByKey = new Map();
    (employees || []).forEach(e => {
      if (e._id) empByKey.set(String(e._id).toLowerCase(), e);
      if (e.employeeCode) empByKey.set(String(e.employeeCode).toLowerCase(), e);
    });

    if (Array.isArray(activeConv.resolvedMembers) && activeConv.resolvedMembers.length > 0) {
      return activeConv.resolvedMembers.filter(m => {
        const matched = empByKey.get(String(m._id || '').toLowerCase()) || empByKey.get(String(m.employeeCode || '').toLowerCase());
        if (matched && isEmployeeArchived(matched)) return false;
        if (isEmployeeArchived(m)) return false;
        return true;
      });
    }
    const rawMembers = (activeConv.members || []).map(m => String(m).toLowerCase());
    const excluded = new Set((activeConv.excludedMembers || []).map(m => String(m).toLowerCase()));
    const isAll = activeConv.id === 'channel_general' || activeConv.id === 'channel_announcements' || rawMembers.includes('all');
    const isIt = activeConv.id === 'channel_it_dev' || rawMembers.includes('all_it');
    const isMkt = activeConv.id === 'channel_marketing' || rawMembers.includes('all_marketing');

    return (employees || []).filter(emp => {
      if (isEmployeeArchived(emp)) return false;
      const keys = [emp._id, emp.id, emp.employeeCode, emp.email].filter(Boolean).map(v => String(v).toLowerCase());
      if (keys.some(k => excluded.has(k))) return false;
      if (keys.some(k => rawMembers.includes(k))) return true;
      if (isAll) return true;
      const sys = String(emp.systemRole || '').toLowerCase();
      const role = String(emp.role || '').toLowerCase();
      const isLead = emp.isAdmin || sys === 'admin' || sys === 'hr' || sys === 'team_leader' || role.includes('lead');
      if (isIt) {
        const code = String(emp.employeeCode || '').toUpperCase();
        const dept = String(emp.department || '').toLowerCase();
        return isLead || code.startsWith('DEV-') || dept.includes('development') || dept.includes('software') || dept.includes('tech');
      }
      if (isMkt) {
        const code = String(emp.employeeCode || '').toUpperCase();
        const dept = String(emp.department || '').toLowerCase();
        return isLead || code.startsWith('DM-') || dept.includes('marketing') || dept.includes('seo') || dept.includes('content');
      }
      return false;
    });
  }, [activeConv, isChannel, employees]);

  const memberKeySet = useMemo(() => {
    const s = new Set();
    groupMembers.forEach(m => {
      if (m._id) s.add(String(m._id).toLowerCase());
      if (m.employeeCode) s.add(String(m.employeeCode).toLowerCase());
    });
    return s;
  }, [groupMembers]);

  const filteredMembers = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return groupMembers;
    return groupMembers.filter(m =>
      (m.name || '').toLowerCase().includes(q) ||
      (m.employeeCode || '').toLowerCase().includes(q) ||
      (m.department || '').toLowerCase().includes(q) ||
      (m.role || '').toLowerCase().includes(q)
    );
  }, [groupMembers, search]);

  const addCandidates = useMemo(() => {
    const q = addSearch.trim().toLowerCase();
    return (employees || []).filter(emp => {
      if (isEmployeeArchived(emp)) return false;
      const eId = String(emp._id || '').toLowerCase();
      const eCode = String(emp.employeeCode || '').toLowerCase();
      if ((eId && memberKeySet.has(eId)) || (eCode && memberKeySet.has(eCode))) return false;
      if (!q) return true;
      return (
        (emp.name || '').toLowerCase().includes(q) ||
        (emp.employeeCode || '').toLowerCase().includes(q) ||
        (emp.department || '').toLowerCase().includes(q)
      );
    });
  }, [employees, memberKeySet, addSearch]);

  if (!isOpen || !isChannel || !activeConv) return null;

  const handleMemberAction = async (action, targetEmp) => {
    const targetId = String(targetEmp._id || targetEmp.employeeCode || '');
    if (!targetId) return;
    setBusyId(targetId);
    try {
      const res = await fetch(`${API_BASE}/conversations/${encodeURIComponent(activeConv.id)}/members`, {
        method: 'PATCH',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          action,
          memberIds: [targetEmp._id, targetEmp.employeeCode].filter(Boolean)
        })
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(json?.message || 'Failed to update group members');
      }
      if (json?.data && typeof onConversationUpdated === 'function') {
        onConversationUpdated(json.data);
      }
      addToast(
        action === 'add'
          ? `${targetEmp.name} added to ${activeConv.channelName || activeConv.name}`
          : `${targetEmp.name} removed from ${activeConv.channelName || activeConv.name}`,
        'success'
      );
    } catch (err) {
      addToast(err?.message || 'Could not update members', 'error');
    } finally {
      setBusyId('');
    }
  };

  return (
    <div className="border-l border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#0f1930] flex flex-col h-full min-h-0 overflow-hidden">
      {/* Header */}
      <div className="p-3 px-3.5 border-b border-slate-200/80 dark:border-slate-800 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <Users size={15} className="text-blue-600 dark:text-sky-400 shrink-0" />
          <div className="min-w-0">
            <h3 className="m-0 text-xs font-extrabold text-slate-900 dark:text-slate-100 truncate">
              Group Members ({groupMembers.length})
            </h3>
            <p className="m-0 text-[10.5px] text-slate-500 truncate">
              {activeConv.channelName || activeConv.name}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 border-0 cursor-pointer"
          title="Close members panel"
        >
          <X size={14} />
        </button>
      </div>

      {/* Add Member Trigger (Admin / HR / TL / Creator) */}
      {canManage && (
        <div className="p-2.5 border-b border-slate-100 dark:border-slate-800 shrink-0">
          <button
            type="button"
            onClick={() => setShowAddPicker(p => !p)}
            className="w-full py-1.5 px-2.5 rounded-lg bg-blue-50 dark:bg-blue-950/50 hover:bg-blue-100 text-blue-700 dark:text-sky-300 border border-blue-200 dark:border-blue-800 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <UserPlus size={13} />
            <span>{showAddPicker ? 'Done Adding Members' : 'Add Member to Group'}</span>
          </button>

          {showAddPicker && (
            <div className="mt-2 p-2 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 flex flex-col gap-1.5 max-h-48 overflow-y-auto">
              <input
                type="text"
                placeholder="Search employee to add..."
                value={addSearch}
                onChange={e => setAddSearch(e.target.value)}
                className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-[11px] outline-none"
              />
              {addCandidates.length === 0 ? (
                <div className="text-[11px] text-slate-400 text-center py-2">
                  All active employees are already in this group.
                </div>
              ) : (
                addCandidates.map(emp => {
                  const eKey = String(emp._id || emp.employeeCode);
                  return (
                    <div key={eKey} className="flex items-center justify-between gap-2 py-1 px-1.5 rounded hover:bg-white dark:hover:bg-slate-900 text-[11px]">
                      <div className="min-w-0">
                        <div className="font-bold text-slate-800 dark:text-slate-100 truncate">{emp.name}</div>
                        <div className="text-[10px] text-slate-500 truncate">{emp.employeeCode} • {emp.department}</div>
                      </div>
                      <button
                        type="button"
                        disabled={busyId === eKey}
                        onClick={() => handleMemberAction('add', emp)}
                        className="px-2 py-0.5 rounded bg-blue-600 hover:bg-blue-700 text-white text-[10.5px] font-bold border-0 cursor-pointer shrink-0 disabled:opacity-50"
                      >
                        {busyId === eKey ? '...' : '+ Add'}
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>
      )}

      {/* Search Members */}
      <div className="p-2.5 border-b border-slate-100 dark:border-slate-800 shrink-0">
        <div className="flex items-center gap-1.5 px-2 h-7 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800">
          <Search size={12} className="text-slate-400 shrink-0" />
          <input
            type="text"
            placeholder="Filter members..."
            value={search}
            onChange={e => setSearch(e.target.value)}
            className="border-0 bg-transparent outline-none text-[11px] w-full text-slate-800 dark:text-slate-100"
          />
        </div>
      </div>

      {/* Members List */}
      <div className="flex-1 min-h-0 overflow-y-auto p-2 flex flex-col gap-1">
        {filteredMembers.length === 0 ? (
          <div className="text-center text-xs text-slate-400 py-8">No members match.</div>
        ) : (
          filteredMembers.map(member => {
            const mKey = String(member._id || member.employeeCode);
            const isSelf = (currentUser?._id && String(member._id) === String(currentUser._id)) ||
              (currentUser?.employeeCode && String(member.employeeCode).toUpperCase() === String(currentUser.employeeCode).toUpperCase());
            const isLeadOrAdmin = ['admin', 'hr', 'team_leader'].includes(String(member.systemRole || '').toLowerCase());

            return (
              <div
                key={mKey}
                className="flex items-center justify-between gap-2 p-1.5 px-2 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <img
                    src={member.avatar || 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=100'}
                    alt={member.name}
                    className="w-7 h-7 rounded-full object-cover shrink-0 border border-slate-200 dark:border-slate-700"
                  />
                  <div className="min-w-0">
                    <div className="text-[11.5px] font-bold text-slate-900 dark:text-slate-100 truncate flex items-center gap-1">
                      <span className="truncate">{member.name}{isSelf ? ' (You)' : ''}</span>
                      {isLeadOrAdmin && (
                        <ShieldCheck size={11} className="text-blue-600 shrink-0" title={member.systemRole} />
                      )}
                    </div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                      {member.employeeCode ? `${member.employeeCode} • ` : ''}{member.department || member.role}
                    </div>
                  </div>
                </div>

                {canManage && !isSelf && String(member.employeeCode || '').toUpperCase() !== 'ADM-001' && (
                  <button
                    type="button"
                    disabled={busyId === mKey}
                    onClick={() => handleMemberAction('remove', member)}
                    className="p-1 rounded text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 bg-transparent border-0 cursor-pointer shrink-0 disabled:opacity-50"
                    title={`Remove ${member.name} from group`}
                  >
                    <Trash2 size={12} />
                  </button>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Admin-Only Delete Group Footer */}
      {canDeleteGroup && (
        <div className="p-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/80 shrink-0">
          {!confirmDeleteGroup ? (
            <button
              type="button"
              onClick={() => setConfirmDeleteGroup(true)}
              className="w-full py-1.5 px-3 rounded-lg bg-red-50 hover:bg-red-100 dark:bg-red-950/40 dark:hover:bg-red-950/70 text-red-600 dark:text-red-400 border border-red-200 dark:border-red-900 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
            >
              <Trash2 size={13} />
              <span>Delete Group</span>
            </button>
          ) : (
            <div className="flex flex-col gap-2">
              <div className="text-[11px] font-semibold text-red-600 dark:text-red-400 text-center">
                Delete {activeConv.channelName || activeConv.name}? All messages will be removed.
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={deletingGroup}
                  onClick={() => setConfirmDeleteGroup(false)}
                  className="flex-1 py-1.5 px-2 rounded-lg bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 text-xs font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={deletingGroup}
                  onClick={async () => {
                    setDeletingGroup(true);
                    const ok = await deleteChannel(activeConv.id);
                    setDeletingGroup(false);
                    setConfirmDeleteGroup(false);
                    if (ok && onClose) onClose();
                  }}
                  className="flex-1 py-1.5 px-2 rounded-lg bg-red-600 hover:bg-red-700 text-white border-0 text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  {deletingGroup ? 'Deleting...' : 'Confirm Delete'}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default GroupMembersDrawer;
