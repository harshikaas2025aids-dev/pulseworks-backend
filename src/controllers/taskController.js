import { Task } from '../models/Task.js';
import { User } from '../models/User.js';
import { AppError } from '../utils/AppError.js';
import { canAccessTask, canDeleteTask, canModifyTask } from '../middleware/rbac.js';
import { recordActivity } from '../services/activityService.js';
import { createNotification } from '../services/notificationService.js';
import { deleteFromCloudinary } from '../services/cloudinaryService.js';

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const PRIORITY_RANK = { High: 3, Medium: 2, Low: 1 };

async function validateAssigneeInWorkspace(assigneeId, workspaceId) {
  if (!assigneeId) return null;
  const assignee = await User.findOne({
    _id: assigneeId,
    workspace: workspaceId,
    isActive: true,
  });
  if (!assignee) {
    throw new AppError('Assigned user not found or inactive in this workspace.', 400);
  }
  return assignee;
}

export async function createTask(req, res, next) {
  try {
    const workspaceId = req.user.workspace._id;

    if (
      req.user.role !== 'admin' &&
      req.user.workspace?.settings?.allowMemberTaskCreation === false
    ) {
      return next(new AppError('Task creation is currently restricted to administrators.', 403));
    }

    const { title, description, status, priority, dueDate, assignedTo } = req.body;
    const normalizedAssignee = assignedTo || null;

    if (
      req.user.role !== 'admin' &&
      normalizedAssignee &&
      normalizedAssignee !== req.user._id.toString()
    ) {
      return next(
        new AppError('Only administrators can assign tasks to other team members.', 403)
      );
    }

    const assignee = await validateAssigneeInWorkspace(normalizedAssignee, workspaceId);

    const task = await Task.create({
      title,
      description,
      status,
      priority,
      dueDate,
      assignedTo: assignee ? assignee._id : null,
      createdBy: req.user._id,
      workspace: workspaceId,
    });

    await task.populate([
      { path: 'createdBy', select: 'name email role avatarColor' },
      { path: 'assignedTo', select: 'name email role avatarColor' },
    ]);

    const io = req.app.get('io');
    if (io) {
      io.to(`workspace:${workspaceId.toString()}`).emit('task:created', task);
    }

    await recordActivity({
      workspace: workspaceId,
      actor: req.user._id,
      action: 'task_created',
      summary: `${req.user.name} created task "${task.title}"`,
      targetTask: task._id,
      io,
    });

    if (assignee && assignee._id.toString() !== req.user._id.toString()) {
      await createNotification({
        recipient: assignee._id,
        actor: req.user._id,
        workspace: workspaceId,
        type: 'task_assigned',
        title: 'New task assigned',
        message: `${req.user.name} assigned you "${task.title}" (${task.priority} priority).`,
        link: `/tasks/${task._id}`,
        task: task._id,
        io,
      });
    }

    return res.status(201).json({
      success: true,
      message: 'Task created successfully.',
      task,
    });
  } catch (error) {
    return next(error);
  }
}

export async function getTasks(req, res, next) {
  try {
    const workspaceId = req.user.workspace._id;
    const {
      search = '',
      status,
      priority,
      assignedTo,
      sortBy = 'createdAt',
      sortOrder = 'desc',
      page = '1',
      limit = '12',
    } = req.query;

    const baseScope = { workspace: workspaceId };
    if (req.user.role !== 'admin') {
      baseScope.$or = [{ createdBy: req.user._id }, { assignedTo: req.user._id }];
    }

    const filter = { ...baseScope };

    if (status && ['Pending', 'In Progress', 'Completed'].includes(status)) {
      filter.status = status;
    }
    if (priority && ['Low', 'Medium', 'High'].includes(priority)) {
      filter.priority = priority;
    }
    if (assignedTo && /^[a-f\d]{24}$/i.test(assignedTo)) {
      filter.assignedTo = assignedTo;
    }
    if (search && typeof search === 'string' && search.trim()) {
      const regex = new RegExp(escapeRegex(search.trim()), 'i');
      filter.$and = [{ $or: [{ title: regex }, { description: regex }] }];
    }

    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10) || 12));
    const skip = (pageNum - 1) * limitNum;
    const direction = sortOrder === 'asc' ? 1 : -1;

    let tasks;
    let totalFiltered;

    if (sortBy === 'priority') {
      const allMatching = await Task.find(filter)
        .populate('createdBy', 'name email role avatarColor')
        .populate('assignedTo', 'name email role avatarColor');

      allMatching.sort((a, b) => {
        const diff = (PRIORITY_RANK[a.priority] || 0) - (PRIORITY_RANK[b.priority] || 0);
        if (diff !== 0) return diff * direction;
        return new Date(b.createdAt) - new Date(a.createdAt);
      });

      totalFiltered = allMatching.length;
      tasks = allMatching.slice(skip, skip + limitNum);
    } else {
      const allowedSortFields = new Set(['createdAt', 'updatedAt', 'dueDate', 'title', 'status']);
      const sortField = allowedSortFields.has(sortBy) ? sortBy : 'createdAt';

      [tasks, totalFiltered] = await Promise.all([
        Task.find(filter)
          .populate('createdBy', 'name email role avatarColor')
          .populate('assignedTo', 'name email role avatarColor')
          .sort({ [sortField]: direction, _id: -1 })
          .skip(skip)
          .limit(limitNum),
        Task.countDocuments(filter),
      ]);
    }

    const [totalCount, pendingCount, inProgressCount, completedCount] = await Promise.all([
      Task.countDocuments(baseScope),
      Task.countDocuments({ ...baseScope, status: 'Pending' }),
      Task.countDocuments({ ...baseScope, status: 'In Progress' }),
      Task.countDocuments({ ...baseScope, status: 'Completed' }),
    ]);

    return res.status(200).json({
      success: true,
      tasks,
      pagination: {
        page: pageNum,
        limit: limitNum,
        total: totalFiltered,
        totalPages: Math.max(1, Math.ceil(totalFiltered / limitNum)),
      },
      stats: {
        total: totalCount,
        pending: pendingCount,
        inProgress: inProgressCount,
        completed: completedCount,
      },
    });
  } catch (error) {
    return next(error);
  }
}

export async function getTaskById(req, res, next) {
  try {
    const task = await Task.findById(req.params.id)
      .populate('createdBy', 'name email role avatarColor')
      .populate('assignedTo', 'name email role avatarColor')
      .populate('attachments.uploadedBy', 'name email');

    if (!task) {
      return next(new AppError('Task not found.', 404));
    }

    if (!canAccessTask(task, req.user)) {
      return next(new AppError('You do not have permission to view this task.', 403));
    }

    return res.status(200).json({
      success: true,
      task,
    });
  } catch (error) {
    return next(error);
  }
}

export async function updateTask(req, res, next) {
  try {
    const task = await Task.findById(req.params.id);
    if (!task) {
      return next(new AppError('Task not found.', 404));
    }

    if (!canModifyTask(task, req.user)) {
      return next(new AppError('You do not have permission to update this task.', 403));
    }

    const { title, description, status, priority, dueDate, assignedTo } = req.body;
    const previousAssigneeId = task.assignedTo ? task.assignedTo.toString() : null;
    const previousStatus = task.status;

    if (assignedTo !== undefined) {
      const normalizedAssignee = assignedTo || null;
      if (normalizedAssignee !== previousAssigneeId) {
        if (
          req.user.role !== 'admin' &&
          normalizedAssignee &&
          normalizedAssignee !== req.user._id.toString()
        ) {
          return next(
            new AppError('Only administrators can assign tasks to other team members.', 403)
          );
        }
        await validateAssigneeInWorkspace(normalizedAssignee, req.user.workspace._id);
        task.assignedTo = normalizedAssignee;
      }
    }

    if (title !== undefined) task.title = title;
    if (description !== undefined) task.description = description;
    if (status !== undefined) task.status = status;
    if (priority !== undefined) task.priority = priority;
    if (dueDate !== undefined) task.dueDate = dueDate;

    await task.save();
    await task.populate([
      { path: 'createdBy', select: 'name email role avatarColor' },
      { path: 'assignedTo', select: 'name email role avatarColor' },
    ]);

    const io = req.app.get('io');
    const workspaceId = req.user.workspace._id;

    if (io) {
      io.to(`workspace:${workspaceId.toString()}`).emit('task:updated', task);
    }

    const statusChanged = status && status !== previousStatus;
    const summaryText = statusChanged
      ? `${req.user.name} moved "${task.title}" to ${task.status}`
      : `${req.user.name} updated task "${task.title}"`;

    await recordActivity({
      workspace: workspaceId,
      actor: req.user._id,
      action: 'task_updated',
      summary: summaryText,
      targetTask: task._id,
      io,
    });

    const notifyTargets = new Set();
    if (task.createdBy?._id && task.createdBy._id.toString() !== req.user._id.toString()) {
      notifyTargets.add(task.createdBy._id.toString());
    }
    if (task.assignedTo?._id && task.assignedTo._id.toString() !== req.user._id.toString()) {
      notifyTargets.add(task.assignedTo._id.toString());
    }

    await Promise.all(
      Array.from(notifyTargets).map((recipientId) =>
        createNotification({
          recipient: recipientId,
          actor: req.user._id,
          workspace: workspaceId,
          type: 'task_updated',
          title: 'Task updated',
          message: summaryText,
          link: `/tasks/${task._id}`,
          task: task._id,
          io,
        })
      )
    );

    return res.status(200).json({
      success: true,
      message: 'Task updated successfully.',
      task,
    });
  } catch (error) {
    return next(error);
  }
}

export async function deleteTask(req, res, next) {
  try {
    const task = await Task.findById(req.params.id);
    if (!task) {
      return next(new AppError('Task not found.', 404));
    }

    if (!canDeleteTask(task, req.user)) {
      return next(new AppError('You do not have permission to delete this task.', 403));
    }

    const workspaceId = req.user.workspace._id;
    const taskTitle = task.title;
    const taskId = task._id;

    if (task.attachments?.length) {
      await Promise.all(
        task.attachments.map((att) => deleteFromCloudinary(att.publicId, att.resourceType))
      );
    }

    await task.deleteOne();

    const io = req.app.get('io');
    if (io) {
      io.to(`workspace:${workspaceId.toString()}`).emit('task:deleted', { taskId });
    }

    await recordActivity({
      workspace: workspaceId,
      actor: req.user._id,
      action: 'task_deleted',
      summary: `${req.user.name} deleted task "${taskTitle}"`,
      io,
    });

    return res.status(200).json({
      success: true,
      message: 'Task deleted successfully.',
    });
  } catch (error) {
    return next(error);
  }
}

export async function assignTask(req, res, next) {
  try {
    const task = await Task.findById(req.params.id);
    if (!task) {
      return next(new AppError('Task not found.', 404));
    }

    if (task.workspace.toString() !== req.user.workspace._id.toString()) {
      return next(new AppError('Task does not belong to your workspace.', 403));
    }

    const assigneeId = req.body.assignedTo || null;
    const assignee = await validateAssigneeInWorkspace(assigneeId, req.user.workspace._id);

    task.assignedTo = assignee ? assignee._id : null;
    await task.save();
    await task.populate([
      { path: 'createdBy', select: 'name email role avatarColor' },
      { path: 'assignedTo', select: 'name email role avatarColor' },
    ]);

    const io = req.app.get('io');
    const summaryText = assignee
      ? `${req.user.name} assigned "${task.title}" to ${assignee.name}`
      : `${req.user.name} unassigned "${task.title}"`;

    if (io) {
      io.to(`workspace:${req.user.workspace._id.toString()}`).emit('task:updated', task);
    }

    await recordActivity({
      workspace: req.user.workspace._id,
      actor: req.user._id,
      action: 'task_assigned',
      summary: summaryText,
      targetTask: task._id,
      targetUser: assignee ? assignee._id : null,
      io,
    });

    if (assignee && assignee._id.toString() !== req.user._id.toString()) {
      await createNotification({
        recipient: assignee._id,
        actor: req.user._id,
        workspace: req.user.workspace._id,
        type: 'task_assigned',
        title: 'Task assigned to you',
        message: `${req.user.name} assigned "${task.title}" to you.`,
        link: `/tasks/${task._id}`,
        task: task._id,
        io,
      });
    }

    return res.status(200).json({
      success: true,
      message: assignee ? `Task assigned to ${assignee.name}.` : 'Task unassigned.',
      task,
    });
  } catch (error) {
    return next(error);
  }
}
