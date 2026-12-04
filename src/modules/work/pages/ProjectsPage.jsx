/**
 * @file ProjectsPage.jsx
 * @description Main Projects Management Page with overview stats, filters, table view, and modals.
 */

import React, { useState } from 'react';
import {
  Plus,
  Search,
  Filter,
  Layers,
  FolderGit2,
  CheckCircle2,
  Clock,
  AlertCircle,
  Briefcase
} from 'lucide-react';
import { useWork } from '../context/WorkContext';
import { useAuth } from '../../../shared/context/AuthContext';
import { isHRorAdmin, getUserModulePermissions, canManageProjects, canViewAllProjects as checkCanViewAllProjects, isProjectVisibleToUser } from '../../../shared/utils/permissionUtils';
import { matchesFilter, matchesSearch } from '../../../shared/utils/filterUtils';
import { ProjectsTable } from '../components/projects/ProjectsTable';
import { AddProjectModal } from '../components/projects/AddProjectModal';
import { ProjectDetailModal } from '../components/projects/ProjectDetailModal';
import { ExtendDeadlineModal } from '../components/projects/ExtendDeadlineModal';

export const ProjectsPage = () => {
  const { projects, projectFilter, setProjectFilter, loading, approveProjectCompletion, reopenProject, submitProjectForCompletion } = useWork();
  const { currentUser } = useAuth();

  const perms = React.useMemo(() => getUserModulePermissions(currentUser), [currentUser]);
  const canAddProject = React.useMemo(() => canManageProjects(currentUser), [currentUser]);
  const canViewAllProjects = React.useMemo(() => checkCanViewAllProjects(currentUser), [currentUser]);

  const canManageApprovals = React.useMemo(() => {
    if (!currentUser) return false;
    return !!(
      currentUser.isAdmin ||
      currentUser.isSuperAdmin ||
      currentUser.systemRole === 'admin' ||
      currentUser.systemRole === 'hr' ||
      currentUser.role === 'Administrator' ||
      currentUser.role === 'HR Manager' ||
      currentUser.permissions?.canApproveProjects ||
      currentUser.permissions?.manageProjects
    );
  }, [currentUser]);

  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [selectedProject, setSelectedProject] = useState(null);
  const [extendModalProject, setExtendModalProject] = useState(null);

  const pendingApprovalProjects = React.useMemo(() => {
    return (projects || []).filter(p =>
      p.status === 'under_review' ||
      (p.status === 'completed' && !p.finalApproved && p.completionSubmittedBy)
    );
  }, [projects]);

  const reopenedProjectsForMe = React.useMemo(() => {
    if (!currentUser) return [];
    return (projects || []).filter(p =>
      p.reopened && !p.finalApproved && isProjectVisibleToUser(p, currentUser)
    );
  }, [projects, currentUser]);

  // Scoped projects based on permissions & creator visibility
  const displayProjects = React.useMemo(() => {
    let list = projects || [];
    if (!canViewAllProjects && currentUser) {
      list = list.filter(p => isProjectVisibleToUser(p, currentUser));
    }

    if (projectFilter.status && projectFilter.status !== 'all') {
      list = list.filter(p => matchesFilter(p.status, projectFilter.status));
    }
    if (projectFilter.department && projectFilter.department !== 'all') {
      list = list.filter(p => matchesFilter(p.department, projectFilter.department));
    }
    if (projectFilter.search && projectFilter.search.trim()) {
      list = list.filter(p => matchesSearch(p, projectFilter.search, [
        'name', 'projectCode', 'client', 'department', 'description'
      ]));
    }
    return list;
  }, [projects, canViewAllProjects, currentUser, projectFilter]);

  // Unique departments for filter dropdown
  const availableDepartments = React.useMemo(() => {
    const set = new Set(['IT & Software Development', 'Digital Marketing', 'UI/UX & Creative Design', 'Content & SEO', 'Sales & Client Servicing', 'Human Resources', 'Finance & Accounts']);
    (projects || []).forEach(p => {
      if (p.department) set.add(p.department);
    });
    return Array.from(set);
  }, [projects]);

  // Statistics
  const totalProjects = displayProjects.length;
  const inProgressCount = displayProjects.filter(p => p.status === 'in_progress').length;
  const completedCount = displayProjects.filter(p => p.status === 'completed').length;
  const reviewCount = displayProjects.filter(p => p.status === 'under_review' || p.status === 'on_hold').length;

  return (
    <div className="flex flex-col gap-3">
      {/* Header Bar */}
      <div className="flex items-center justify-between flex-wrap gap-2.5 py-1">
        <div className="flex items-center gap-2.5">
          <h1 className="text-[19px] font-extrabold text-slate-900 dark:text-slate-50 m-0 tracking-tight">
            Projects
          </h1>
          <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
            {totalProjects}
          </span>
        </div>

        {canAddProject && (
          <button
            id="btn-add-project"
            onClick={() => setIsAddModalOpen(true)}
            className="inline-flex items-center gap-1.5 bg-sky-600 hover:bg-sky-700 text-white border-none px-3.5 rounded-md text-xs font-bold cursor-pointer h-[32px] transition-colors"
          >
            <Plus size={14} />
            <span>Add Project</span>
          </button>
        )}
      </div>

      {/* KPI Stats Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-2 md:grid-cols-4 gap-2.5">
        <div className="bg-white dark:bg-slate-900 rounded-lg p-2.5 px-3.5 border border-slate-200 dark:border-slate-800 flex items-center gap-2.5 shadow-xs">
          <div className="w-8 h-8 rounded-md bg-blue-50 dark:bg-blue-900/40 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
            <FolderGit2 size={16} />
          </div>
          <div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 font-medium">Total Projects</div>
            <div className="text-lg font-extrabold text-slate-900 dark:text-slate-50 leading-tight">
              {totalProjects}
            </div>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 rounded-lg p-2.5 px-3.5 border border-slate-200 dark:border-slate-800 flex items-center gap-2.5 shadow-xs">
          <div className="w-8 h-8 rounded-md bg-green-50 dark:bg-green-950 text-green-600 dark:text-green-400 flex items-center justify-center shrink-0">
            <CheckCircle2 size={16} />
          </div>
          <div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 font-medium">In Progress</div>
            <div className="text-lg font-extrabold text-green-600 dark:text-green-400 leading-tight">
              {inProgressCount}
            </div>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 rounded-lg p-2.5 px-3.5 border border-slate-200 dark:border-slate-800 flex items-center gap-2.5 shadow-xs">
          <div className="w-8 h-8 rounded-md bg-blue-50 dark:bg-blue-900/40 text-blue-500 flex items-center justify-center shrink-0">
            <Clock size={16} />
          </div>
          <div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 font-medium">Completed</div>
            <div className="text-lg font-extrabold text-blue-600 dark:text-blue-400 leading-tight">
              {completedCount}
            </div>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 rounded-lg p-2.5 px-3.5 border border-slate-200 dark:border-slate-800 flex items-center gap-2.5 shadow-xs">
          <div className="w-8 h-8 rounded-md bg-amber-50 dark:bg-amber-950 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
            <AlertCircle size={16} />
          </div>
          <div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 font-medium">Under Review / Hold</div>
            <div className="text-lg font-extrabold text-amber-600 dark:text-amber-400 leading-tight">
              {reviewCount}
            </div>
          </div>
        </div>
      </div>

      {/* Filter & Search Bar */}
      <div className="bg-white dark:bg-slate-900 rounded-lg p-2 px-3.5 border border-slate-200 dark:border-slate-800 flex items-center justify-between flex-wrap gap-2.5 shadow-xs">
        <div className="flex items-center gap-2 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-md py-1 px-2.5 w-full sm:min-w-[200px] flex-1 h-[32px]">
          <Search size={14} className="text-slate-500 dark:text-slate-400" />
          <input
            type="text"
            placeholder="Search projects by name, code, client..."
            value={projectFilter.search}
            onChange={e => setProjectFilter(prev => ({ ...prev, search: e.target.value }))}
            className="border-none bg-transparent outline-none text-xs w-full text-slate-900 dark:text-slate-100 placeholder-slate-400"
          />
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {/* Status Filter */}
          <select
            value={projectFilter.status}
            onChange={e => setProjectFilter(prev => ({ ...prev, status: e.target.value }))}
            className="py-1 px-2 rounded-md border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-xs text-slate-700 dark:text-slate-200 outline-none h-[30px] cursor-pointer"
          >
            <option value="all">All Status</option>
            <option value="in_progress">In Progress</option>
            <option value="not_started">Not Started</option>
            <option value="on_hold">On Hold</option>
            <option value="completed">Completed</option>
            <option value="under_review">Under Review</option>
          </select>

          {/* Department Filter */}
          <select
            value={projectFilter.department}
            onChange={e => setProjectFilter(prev => ({ ...prev, department: e.target.value }))}
            className="py-1 px-2 rounded-md border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-xs text-slate-700 dark:text-slate-200 outline-none h-[30px] cursor-pointer"
          >
            <option value="all">All Departments</option>
            {availableDepartments.map(dept => (
              <option key={dept} value={dept}>{dept}</option>
            ))}
          </select>
        </div>
      </div>

      {/* Reopened Projects Alert Bar (Compact) */}
      {reopenedProjectsForMe.length > 0 && (
        <div className="bg-orange-50 dark:bg-orange-950/30 border border-orange-200 dark:border-orange-800 rounded-lg py-2 px-3 flex items-center gap-2 text-xs text-orange-900 dark:text-orange-200">
          <AlertCircle size={14} className="text-orange-600 shrink-0" />
          <div className="flex-1 truncate">
            <strong>Reopened ({reopenedProjectsForMe.length}):</strong>{' '}
            {reopenedProjectsForMe.map(p => `${p.name} (${p.reopenReason || 'Revisions needed'})`).join(', ')}
          </div>
        </div>
      )}

      {/* Project Completion Review Queue (Compact) */}
      {canManageApprovals && pendingApprovalProjects.length > 0 && (
        <div className="bg-purple-50/70 dark:bg-purple-950/30 rounded-lg border border-purple-200 dark:border-purple-800 py-2 px-3 flex flex-col gap-1.5 text-xs">
          {pendingApprovalProjects.map(proj => (
            <div key={proj._id} className="flex items-center justify-between flex-wrap gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="py-0.5 px-1.5 rounded bg-purple-600 text-white text-[10px] font-bold">{proj.projectCode || 'PRJ'}</span>
                <span className="font-bold text-slate-900 dark:text-white truncate">{proj.name}</span>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">• Submitted by {proj.completionSubmittedBy || proj.creatorName || 'Member'}</span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  onClick={async () => { await approveProjectCompletion(proj._id); }}
                  className="inline-flex items-center gap-1 py-1 px-2.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white border-none text-[11px] font-bold cursor-pointer"
                >
                  <CheckCircle2 size={12} /> Approve
                </button>
                <button
                  onClick={async () => {
                    const reason = window.prompt(`Enter reason to Reopen project "${proj.name}":`, 'Reopened by Admin for required revisions');
                    if (reason && reason.trim()) await reopenProject(proj._id, reason.trim());
                  }}
                  className="py-1 px-2 rounded bg-white dark:bg-slate-800 text-orange-700 dark:text-orange-300 border border-orange-200 dark:border-orange-800 text-[11px] font-semibold cursor-pointer"
                >
                  Reopen
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Projects Table */}
      <ProjectsTable
        projects={displayProjects}
        onSelectProject={(proj) => setSelectedProject(proj)}
        onExtendDeadline={(proj) => setExtendModalProject(proj)}
      />

      {/* Add Project Modal */}
      <AddProjectModal
        isOpen={isAddModalOpen}
        onClose={() => setIsAddModalOpen(false)}
      />

      {/* Project Detail Modal */}
      <ProjectDetailModal
        project={selectedProject}
        onClose={() => setSelectedProject(null)}
        onExtendDeadline={(proj) => setExtendModalProject(proj)}
      />

      {/* Extend Deadline Modal */}
      <ExtendDeadlineModal
        isOpen={!!extendModalProject}
        project={extendModalProject}
        onClose={() => setExtendModalProject(null)}
        onSuccess={(updated) => {
          if (selectedProject && (selectedProject._id === updated._id || selectedProject.id === updated.id)) {
            setSelectedProject(updated);
          }
        }}
      />
    </div>
  );
};
