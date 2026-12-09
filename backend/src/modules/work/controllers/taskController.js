/**
 * @file taskController.js
 * @description Controller for Tasks in EMS Work Module.
 */

const mongoose = require('mongoose');
const Task = require('../models/Task');
const { getIstDateString } = require('../../../shared/utils/dateUtils');
const Timesheet = require('../models/Timesheet');

// @desc    Get all tasks with filters
// @route   GET /api/tasks
exports.getTasks = async (req, res, next) => {
  try {
    if (mongoose.connection.readyState !== 1) {
      const start = Date.now();
      while (mongoose.connection.readyState !== 1 && Date.now() - start < 2000) {
        await new Promise(r => setTimeout(r, 100));
      }
      if (mongoose.connection.readyState !== 1) {
        return res.status(503).json({ success: false, message: 'Database connecting, standby' });
      }
    }
    const { projectId, status, priority, assignedTo, search, hideCompleted } = req.query;
    let query = {};

    const user = req.user;
    const isPrivileged = user && (
      user.isAdmin ||
      user.systemRole === 'admin' ||
      user.systemRole === 'hr' ||
      user.role === 'Administrator' ||
      user.role === 'HR Manager' ||
      user.permissions?.liveOperations === true ||
      user.permissions?.teamoperations === true ||
      user.permissions?.viewAllTasks === true ||
      user.permissions?.allAccess === true
    );

    if (projectId && projectId !== 'all') {
      const isValid = mongoose.Types.ObjectId.isValid(projectId);
      query.$or = isValid ? [{ project: projectId }, { projectId }] : [{ projectId }];
    }
    if (status && status !== 'all') {
      query.status = status;
    } else if (hideCompleted === 'true' || hideCompleted === true) {
      query.status = { $ne: 'completed' };
    }
    if (priority && priority !== 'all') {
      query.priority = priority;
    }

    // Role-based tenant isolation: Regular employees can strictly access tasks assigned to them (single or multi-assignee) OR created by them
    if (!isPrivileged && user) {
      const userObjId = mongoose.Types.ObjectId.isValid(user._id) ? user._id : null;
      const userAssignedFilter = [
        ...(userObjId ? [{ assignedTo: userObjId }] : []),
        { assignedToId: String(user._id) },
        { assignedToId: String(user.employeeCode) },
        { assignedToIds: String(user._id) },
        { assignedToIds: String(user.employeeCode) },
        { 'assignees._id': user._id },
        { 'assignees.employeeCode': user.employeeCode },
        // Creator / Assigner can always view tasks they delegated
        { assignedById: String(user._id) },
        { assignedById: String(user.employeeCode) }
      ];
      if (user.name) {
        const escapedName = String(user.name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        userAssignedFilter.push({ assignedToName: new RegExp(`^${escapedName}$`, 'i') });
        userAssignedFilter.push({ assignedToName: new RegExp(escapedName, 'i') });
        userAssignedFilter.push({ assignedBy: new RegExp(`^${escapedName}$`, 'i') });
        userAssignedFilter.push({ assignedBy: new RegExp(escapedName, 'i') });
        userAssignedFilter.push({ 'assignees.name': new RegExp(`^${escapedName}$`, 'i') });
        userAssignedFilter.push({ 'assignees.name': new RegExp(escapedName, 'i') });

        const parts = String(user.name).trim().split(/\s+/).filter(p => p.length >= 3);
        for (const p of parts) {
          const escP = p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          userAssignedFilter.push({ assignedToName: new RegExp(escP, 'i') });
          userAssignedFilter.push({ 'assignees.name': new RegExp(escP, 'i') });
        }
      }
      if (user.email) {
        const escEmail = String(user.email).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        userAssignedFilter.push({ assignedToEmail: new RegExp(`^${escEmail}$`, 'i') });
        userAssignedFilter.push({ 'assignees.email': new RegExp(`^${escEmail}$`, 'i') });
      }

      if (query.$or) {
        query.$and = (query.$and || []).concat([{ $or: query.$or }, { $or: userAssignedFilter }]);
        delete query.$or;
      } else {
        query.$or = userAssignedFilter;
      }
    } else if (assignedTo && assignedTo !== 'all') {
      const isValid = mongoose.Types.ObjectId.isValid(assignedTo);
      const assignedFilter = [
        ...(isValid ? [{ assignedTo: assignedTo }] : []),
        { assignedToId: assignedTo },
        { assignedToIds: assignedTo },
        { 'assignees._id': assignedTo },
        { 'assignees.employeeCode': assignedTo }
      ];
      if (query.$or) {
        query.$and = (query.$and || []).concat([{ $or: query.$or }, { $or: assignedFilter }]);
        delete query.$or;
      } else {
        query.$or = assignedFilter;
      }
    }

    if (search) {
      const escapedSearch = String(search).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const searchOr = [
        { title: { $regex: escapedSearch, $options: 'i' } },
        { taskCode: { $regex: escapedSearch, $options: 'i' } },
        { projectName: { $regex: escapedSearch, $options: 'i' } },
        { assignedToName: { $regex: escapedSearch, $options: 'i' } }
      ];
      if (query.$or) {
        query.$and = (query.$and || []).concat([{ $or: query.$or }, { $or: searchOr }]);
        delete query.$or;
      } else {
        query.$or = searchOr;
      }
    }

    const tasks = await Task.find(query).sort({ createdAt: -1 });
    const todayStr = getIstDateString();

    const mappedTasks = tasks.map(t => {
      const doc = t.toObject ? t.toObject() : { ...t };
      const isOverdue = !!(doc.dueDate && !doc.hasNoDueDate && doc.dueDate < todayStr && doc.status !== 'completed');
      return {
        ...doc,
        isOverdue
      };
    });

    res.status(200).json({
      success: true,
      count: mappedTasks.length,
      data: mappedTasks
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Get single task
// @route   GET /api/tasks/:id
exports.getTaskById = async (req, res, next) => {
  try {
    let task = null;
    if (mongoose.Types.ObjectId.isValid(req.params.id)) {
      task = await Task.findById(req.params.id);
    } else {
      task = await Task.findOne({ taskCode: req.params.id });
    }
    if (!task) {
      return res.status(404).json({ success: false, message: 'Task not found' });
    }
    res.status(200).json({ success: true, data: task });
  } catch (error) {
    next(error);
  }
};

// @desc    Create new task
// @route   POST /api/tasks
exports.createTask = async (req, res, next) => {
  try {
    let nextTaskCode = req.body.taskCode;
    if (!nextTaskCode) {
      const existingCodes = await Task.find({ taskCode: /^TSK-\d+$/i }).select('taskCode').lean();
      let maxNum = 0;
      for (const doc of existingCodes) {
        const m = String(doc.taskCode || '').match(/^TSK-(\d+)$/i);
        if (m) {
          const n = parseInt(m[1], 10);
          if (n > maxNum) maxNum = n;
        }
      }
      nextTaskCode = `TSK-${maxNum + 1}`;
    }
    const taskData = {
      ...req.body,
      taskCode: nextTaskCode
    };

    // Sanitize ObjectId fields while preserving string IDs
    const rawAssignedTo = taskData.assignedTo;
    if (!taskData.assignedTo || !mongoose.Types.ObjectId.isValid(taskData.assignedTo)) {
      taskData.assignedToId = taskData.assignedToId || (rawAssignedTo ? String(rawAssignedTo) : '');
      taskData.assignedTo = null;
    }
    if (!taskData.assignedToIds || !Array.isArray(taskData.assignedToIds) || taskData.assignedToIds.length === 0) {
      if (taskData.assignedToId) {
        taskData.assignedToIds = [taskData.assignedToId];
      }
    }
    if (!taskData.project || !mongoose.Types.ObjectId.isValid(taskData.project)) {
      taskData.project = null;
    }

    if (!taskData.history || !Array.isArray(taskData.history) || taskData.history.length === 0) {
      taskData.history = [{
        id: `hist_${Date.now()}_create`,
        action: 'created',
        title: 'Task Created & Assigned',
        timestamp: new Date().toISOString(),
        performedBy: taskData.assignedBy || 'Administrator',
        performedById: taskData.assignedById || 'admin',
        assignedTo: taskData.assignedToName || 'Team Members',
        details: `Task #${taskData.taskCode} created and assigned to ${taskData.assignedToName || 'team'} by ${taskData.assignedBy || 'Administrator'}. (Due: ${taskData.hasNoDueDate ? 'No Due Date' : (taskData.dueDate || 'Open')})`,
        metadata: {
          priority: taskData.priority || 'medium',
          category: taskData.category || 'General',
          projectName: taskData.projectName || 'General Work'
        }
      }];
    }

    const task = await Task.create(taskData);
    try {
      const { emitToAll } = require('../../../shared/socket/socketManager');
      emitToAll('task:updated', task);
    } catch (_) {}
    res.status(201).json({
      success: true,
      message: 'Task created successfully',
      data: task
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Update task
// @route   PUT /api/tasks/:id
exports.updateTask = async (req, res, next) => {
  try {
    const { assigneeTimerUpdate, assigneeSessionUpdate, assigneeStatusUpdate, ...restBody } = req.body;
    const updateData = { ...restBody };
    if (updateData.assignedTo !== undefined && (!updateData.assignedTo || !mongoose.Types.ObjectId.isValid(updateData.assignedTo))) {
      updateData.assignedToId = updateData.assignedToId || (updateData.assignedTo ? String(updateData.assignedTo) : '');
      updateData.assignedTo = null;
    }
    if (!updateData.assignedToIds || !Array.isArray(updateData.assignedToIds) || updateData.assignedToIds.length === 0) {
      if (updateData.assignedToId) {
        updateData.assignedToIds = [updateData.assignedToId];
      }
    }
    if (updateData.project !== undefined && (!updateData.project || !mongoose.Types.ObjectId.isValid(updateData.project))) {
      updateData.project = null;
    }

    // Atomically merge per-assignee timer & session state so simultaneous workers never overwrite each other
    const setOps = { ...updateData };
    if (assigneeTimerUpdate && assigneeTimerUpdate.workerId && assigneeTimerUpdate.timerState) {
      const wId = String(assigneeTimerUpdate.workerId).trim();
      if (wId) setOps[`assigneeTimers.${wId}`] = assigneeTimerUpdate.timerState;
      const wCode = assigneeTimerUpdate.workerCode ? String(assigneeTimerUpdate.workerCode).trim() : '';
      if (wCode && wCode !== wId) setOps[`assigneeTimers.${wCode}`] = assigneeTimerUpdate.timerState;
    }
    if (assigneeSessionUpdate && assigneeSessionUpdate.workerId && assigneeSessionUpdate.date) {
      const wId = String(assigneeSessionUpdate.workerId).trim();
      const dStr = String(assigneeSessionUpdate.date).trim();
      if (wId && dStr) setOps[`assigneeSessions.${wId}.${dStr}`] = Number(assigneeSessionUpdate.seconds) || 0;
    }
    if (assigneeStatusUpdate && assigneeStatusUpdate.workerId && assigneeStatusUpdate.statusState) {
      const wId = String(assigneeStatusUpdate.workerId).trim();
      if (wId) setOps[`assigneeStatuses.${wId}`] = assigneeStatusUpdate.statusState;
      const wCode = assigneeStatusUpdate.workerCode ? String(assigneeStatusUpdate.workerCode).trim() : '';
      if (wCode && wCode !== wId) setOps[`assigneeStatuses.${wCode}`] = assigneeStatusUpdate.statusState;
    }

    let task = null;
    if (mongoose.Types.ObjectId.isValid(req.params.id)) {
      task = await Task.findByIdAndUpdate(req.params.id, { $set: setOps }, {
        new: true,
        runValidators: true
      });
    }
    if (!task) {
      task = await Task.findOneAndUpdate({ taskCode: req.params.id }, { $set: setOps }, {
        new: true,
        runValidators: true
      });
    }

    if (!task) {
      return res.status(404).json({ success: false, message: 'Task not found' });
    }

    // Ensure no stale alias keys (e.g., _id vs employeeCode) remain timerRunning: true when this worker paused
    if (assigneeTimerUpdate?.timerState?.timerRunning === false && task.assigneeTimers && typeof task.assigneeTimers === 'object') {
      const wIdLow = String(assigneeTimerUpdate.workerId || '').trim().toLowerCase();
      const wCodeLow = String(assigneeTimerUpdate.workerCode || '').trim().toLowerCase();
      const extraClearOps = {};
      let anyOtherTeammateRunning = false;
      for (const [k, v] of Object.entries(task.assigneeTimers)) {
        if (!v || typeof v !== 'object' || !v.timerRunning) continue;
        const kLow = String(k).trim().toLowerCase();
        const vIdLow = String(v.workerId || '').trim().toLowerCase();
        if ((wIdLow && (kLow === wIdLow || vIdLow === wIdLow)) || (wCodeLow && (kLow === wCodeLow || vIdLow === wCodeLow))) {
          extraClearOps[`assigneeTimers.${k}.timerRunning`] = false;
          extraClearOps[`assigneeTimers.${k}.startedAt`] = null;
          extraClearOps[`assigneeTimers.${k}.pausedAt`] = assigneeTimerUpdate.timerState.pausedAt || Date.now();
          extraClearOps[`assigneeTimers.${k}.updatedAt`] = Date.now();
        } else {
          anyOtherTeammateRunning = true;
        }
      }
      if (anyOtherTeammateRunning && task.timerRunning === false) {
        extraClearOps.timerRunning = true;
      }
      if (Object.keys(extraClearOps).length > 0) {
        task = await Task.findByIdAndUpdate(task._id, { $set: extraClearOps }, { new: true });
      }
    }

    // Industry-standard 1 worker = max 1 active task: auto-pause any other running task for this worker in MongoDB
    if (assigneeTimerUpdate?.timerState?.timerRunning === true && assigneeTimerUpdate.workerId) {
      try {
        const wId = String(assigneeTimerUpdate.workerId).trim();
        const wCode = assigneeTimerUpdate.workerCode ? String(assigneeTimerUpdate.workerCode).trim() : '';
        const orClauses = [{ [`assigneeTimers.${wId}.timerRunning`]: true }];
        if (wCode && wCode !== wId) orClauses.push({ [`assigneeTimers.${wCode}.timerRunning`]: true });
        const otherRunningTasks = await Task.find({ _id: { $ne: task._id }, $or: orClauses });
        const nowPause = Date.now();
        for (const ot of otherRunningTasks) {
          const otOps = {};
          let otherWorkerStillOnOt = false;
          if (ot.assigneeTimers && typeof ot.assigneeTimers === 'object') {
            for (const [k, v] of Object.entries(ot.assigneeTimers)) {
              if (!v || typeof v !== 'object' || !v.timerRunning) continue;
              const kLow = String(k).trim().toLowerCase();
              const vIdLow = String(v.workerId || '').trim().toLowerCase();
              if (kLow === wId.toLowerCase() || vIdLow === wId.toLowerCase() || (wCode && (kLow === wCode.toLowerCase() || vIdLow === wCode.toLowerCase()))) {
                otOps[`assigneeTimers.${k}.timerRunning`] = false;
                otOps[`assigneeTimers.${k}.startedAt`] = null;
                otOps[`assigneeTimers.${k}.pausedAt`] = nowPause;
                otOps[`assigneeTimers.${k}.updatedAt`] = nowPause;
              } else {
                otherWorkerStillOnOt = true;
              }
            }
          }
          if (!otherWorkerStillOnOt && ot.timerRunning) {
            otOps.timerRunning = false;
            otOps.startedAt = null;
          }
          if (Object.keys(otOps).length > 0) {
            const updatedOt = await Task.findByIdAndUpdate(ot._id, { $set: otOps }, { new: true });
            try {
              const { emitToAll } = require('../../../shared/socket/socketManager');
              if (updatedOt) emitToAll('task:updated', updatedOt);
            } catch (_) {}
          }
        }
      } catch (autoPauseErr) {
        console.warn('Auto-pause other worker tasks notice:', autoPauseErr.message);
      }
    }

    try {
      const { emitToAll } = require('../../../shared/socket/socketManager');
      emitToAll('task:updated', task);
    } catch (_) {}
    res.status(200).json({
      success: true,
      message: 'Task updated successfully',
      data: task
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Update task status
// @route   PATCH /api/tasks/:id/status
exports.updateTaskStatus = async (req, res, next) => {
  try {
    const { status } = req.body;
    const update = { status };
    if (status === 'completed') {
      update.completedOn = getIstDateString();
      update.completedAt = new Date().toISOString();
      update.timerRunning = false;
      update.startedAt = null;
      update.activeWorkerId = null;
      update.activeWorkerName = null;
      update.activeWorkerAvatar = null;
      update.activeWorkerRole = null;
      update.activeUserId = null;
      update.activeUserName = null;
      const u = req.user;
      if (req.body.completedBy !== undefined) {
        update.completedBy = req.body.completedBy;
      } else if (u) {
        update.completedBy = u.employeeCode ? `${u.name || 'User'} (${u.employeeCode})` : (u.name || 'User');
      }
      if (req.body.completedById !== undefined) {
        update.completedById = req.body.completedById;
      } else if (u) {
        update.completedById = u._id || u.id;
      }
      if (req.body.completedByCode !== undefined) {
        update.completedByCode = req.body.completedByCode;
      } else if (u) {
        update.completedByCode = u.employeeCode || '';
      }
      if (req.body.timerSeconds !== undefined) update.timerSeconds = req.body.timerSeconds;
      if (req.body.durationSeconds !== undefined) update.durationSeconds = req.body.durationSeconds;
      if (req.body.hoursLogged !== undefined) update.hoursLogged = req.body.hoursLogged;
      if (req.body.hoursLoggedText !== undefined) update.hoursLoggedText = req.body.hoursLoggedText;
      if (req.body.todayWorkSeconds !== undefined) update.todayWorkSeconds = req.body.todayWorkSeconds;
      if (req.body.accumulatedTodaySeconds !== undefined) update.accumulatedTodaySeconds = req.body.accumulatedTodaySeconds;
      if (req.body.accumulatedSeconds !== undefined) update.accumulatedSeconds = req.body.accumulatedSeconds;
      if (req.body.dailySessions !== undefined) update.dailySessions = req.body.dailySessions;
      if (req.body.assigneeTimers !== undefined) update.assigneeTimers = req.body.assigneeTimers;
      if (req.body.assigneeSessions !== undefined) update.assigneeSessions = req.body.assigneeSessions;
      if (req.body.assigneeHours !== undefined) update.assigneeHours = req.body.assigneeHours;
    } else {
      update.completedOn = null;
      update.completedAt = null;
      update.completedBy = null;
      update.completedById = null;
      update.completedByCode = null;
      if (req.user) {
        const u = req.user;
        const actorLabel = u.employeeCode ? `${u.name || 'User'} (${u.employeeCode})` : (u.name || 'User');
        update.lastActionBy = actorLabel;
        update.lastActionById = u._id || u.id;
        update.lastActionByCode = u.employeeCode || '';
      }
    }

    let task = null;
    if (mongoose.Types.ObjectId.isValid(req.params.id)) {
      task = await Task.findByIdAndUpdate(req.params.id, update, { new: true });
    } else {
      task = await Task.findOneAndUpdate({ $or: [{ taskCode: req.params.id }, { _id: req.params.id }] }, update, { new: true });
    }

    if (!task) {
      return res.status(404).json({ success: false, message: 'Task not found' });
    }
    try {
      const { emitToAll } = require('../../../shared/socket/socketManager');
      emitToAll('task:updated', task);
    } catch (_) {}
    res.status(200).json({
      success: true,
      message: `Task status updated to ${status}`,
      data: task
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Delete task
// @route   DELETE /api/tasks/:id
exports.deleteTask = async (req, res, next) => {
  try {
    if (req.user) {
      const roleLower = String(req.user.role || '').trim().toLowerCase();
      const empCodeUpper = String(req.user.employeeCode || '').trim().toUpperCase();
      const del = req.user.delegatedAdmin;
      const isDelegated = Boolean(
        del?.enabled &&
        (!del.expiresAt || new Date(del.expiresAt).getTime() >= Date.now())
      );
      const isUserAdmin =
        req.user.isAdmin ||
        req.user.systemRole === 'admin' ||
        roleLower === 'administrator' ||
        roleLower === 'admin' ||
        roleLower === 'super admin' ||
        empCodeUpper === 'ADM-001' ||
        isDelegated;
      if (!isUserAdmin) {
        const perms = req.user.permissions || {};
        if (!perms.deleteTasks && !perms.canDeleteTasks && !perms.allAccess) {
          return res.status(403).json({ success: false, message: 'Access Denied: Missing deleteTasks authority' });
        }
      }
    }

    let task = null;
    if (mongoose.Types.ObjectId.isValid(req.params.id)) {
      task = await Task.findByIdAndDelete(req.params.id);
    } else {
      task = await Task.findOneAndDelete({ taskCode: req.params.id });
    }

    if (!task) {
      return res.status(404).json({ success: false, message: 'Task not found' });
    }
    try {
      const { emitToAll } = require('../../../shared/socket/socketManager');
      emitToAll('task:deleted', { _id: String(task._id), id: String(task._id), taskCode: task.taskCode });
    } catch (_) {}
    res.status(200).json({
      success: true,
      message: 'Task deleted successfully'
    });
  } catch (error) {
    next(error);
  }
};
