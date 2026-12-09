import { User } from '../models/User.js';
import { Task } from '../models/Task.js';
import { AppError } from '../utils/AppError.js';
import { recordActivity } from '../services/activityService.js';
import { createNotification } from '../services/notificationService.js';

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export async function getAllUsers(req, res, next) {
  try {
    const { search, role, isActive } = req.query;
    const filter = { workspace: req.user.workspace._id };

    if (role && ['admin', 'member'].includes(role)) {
      filter.role = role;
    }
    if (isActive === 'true' || isActive === 'false') {
      filter.isActive = isActive === 'true';
    }
    if (search && typeof search === 'string' && search.trim()) {
      const regex = new RegExp(escapeRegex(search.trim()), 'i');
      filter.$or = [{ name: regex }, { email: regex }, { jobTitle: regex }];
    }

    const users = await User.find(filter).sort({ createdAt: -1 }).lean();

    const taskCounts = await Task.aggregate([
      { $match: { workspace: req.user.workspace._id, assignedTo: { $ne: null } } },
      {
        $group: {
          _id: '$assignedTo',
          totalAssigned: { $sum: 1 },
          completedAssigned: {
            $sum: { $cond: [{ $eq: ['$status', 'Completed'] }, 1, 0] },
          },
        },
      },
    ]);

    const countMap = new Map(taskCounts.map((item) => [item._id.toString(), item]));

    const enrichedUsers = users.map((u) => {
      const counts = countMap.get(u._id.toString());
      return {
        ...u,
        taskStats: {
          assigned: counts?.totalAssigned || 0,
          completed: counts?.completedAssigned || 0,
        },
      };
    });

    return res.status(200).json({
      success: true,
      users: enrichedUsers,
    });
  } catch (error) {
    return next(error);
  }
}

export async function getWorkspaceMembers(req, res, next) {
  try {
    const members = await User.find({
      workspace: req.user.workspace._id,
      isActive: true,
    })
      .select('_id name email role jobTitle avatarColor isOnline lastSeenAt')
      .sort({ name: 1 })
      .lean();

    return res.status(200).json({
      success: true,
      members,
    });
  } catch (error) {
    return next(error);
  }
}

export async function getUserById(req, res, next) {
  try {
    const targetId = req.params.id;
    const isSelf = targetId === req.user._id.toString();

    if (req.user.role !== 'admin' && !isSelf) {
      return next(new AppError('You do not have permission to view this user profile.', 403));
    }

    const user = await User.findOne({
      _id: targetId,
      workspace: req.user.workspace._id,
    }).populate('workspace', 'name slug');

    if (!user) {
      return next(new AppError('User not found in this workspace.', 404));
    }

    const assignedTasks = await Task.find({
      workspace: req.user.workspace._id,
      assignedTo: user._id,
    })
      .select('title status priority dueDate createdAt')
      .sort({ dueDate: 1 })
      .limit(25)
      .lean();

    return res.status(200).json({
      success: true,
      user,
      assignedTasks,
    });
  } catch (error) {
    return next(error);
  }
}

export async function updateUser(req, res, next) {
  try {
    const targetId = req.params.id;
    const isSelf = targetId === req.user._id.toString();
    const isAdmin = req.user.role === 'admin';

    if (!isAdmin && !isSelf) {
      return next(new AppError('You can only update your own profile.', 403));
    }

    if (!isAdmin && req.body.role !== undefined) {
      return next(new AppError('Only administrators can modify user roles.', 403));
    }

    const targetUser = await User.findOne({
      _id: targetId,
      workspace: req.user.workspace._id,
    });

    if (!targetUser) {
      return next(new AppError('User not found in this workspace.', 404));
    }

    const previousRole = targetUser.role;
    const { name, jobTitle, bio, avatarColor, role, preferences } = req.body;

    if (role !== undefined && role !== previousRole) {
      if (isSelf && role !== 'admin') {
        const otherActiveAdmins = await User.countDocuments({
          workspace: req.user.workspace._id,
          role: 'admin',
          isActive: true,
          _id: { $ne: targetUser._id },
        });
        if (otherActiveAdmins === 0) {
          return next(
            new AppError('Cannot demote the only active administrator in the workspace.', 400)
          );
        }
      }
      targetUser.role = role;
    }

    if (name !== undefined) targetUser.name = name;
    if (jobTitle !== undefined) targetUser.jobTitle = jobTitle;
    if (bio !== undefined) targetUser.bio = bio;
    if (avatarColor !== undefined) targetUser.avatarColor = avatarColor;
    if (preferences !== undefined) {
      targetUser.preferences = {
        ...targetUser.preferences?.toObject?.(),
        ...targetUser.preferences,
        ...preferences,
      };
    }

    await targetUser.save();
    await targetUser.populate('workspace', 'name slug settings');

    const io = req.app.get('io');
    if (role !== undefined && role !== previousRole) {
      await recordActivity({
        workspace: req.user.workspace._id,
        actor: req.user._id,
        action: 'user_role_changed',
        summary: `${req.user.name} changed ${targetUser.name}'s role to ${targetUser.role}`,
        targetUser: targetUser._id,
        io,
      });

      if (!isSelf) {
        await createNotification({
          recipient: targetUser._id,
          actor: req.user._id,
          workspace: req.user.workspace._id,
          type: 'role_updated',
          title: 'Workspace role updated',
          message: `Your role was updated to ${targetUser.role.toUpperCase()} by ${req.user.name}.`,
          link: '/profile',
          io,
        });
      }
    }

    return res.status(200).json({
      success: true,
      message: 'User updated successfully.',
      user: targetUser,
    });
  } catch (error) {
    return next(error);
  }
}

export async function updateUserStatus(req, res, next) {
  try {
    const targetId = req.params.id;
    const { isActive } = req.body;

    if (targetId === req.user._id.toString() && !isActive) {
      return next(new AppError('Administrators cannot deactivate their own account.', 400));
    }

    const targetUser = await User.findOne({
      _id: targetId,
      workspace: req.user.workspace._id,
    });

    if (!targetUser) {
      return next(new AppError('User not found in this workspace.', 404));
    }

    targetUser.isActive = isActive;
    if (!isActive) {
      targetUser.isOnline = false;
    }
    await targetUser.save();

    const io = req.app.get('io');
    await recordActivity({
      workspace: req.user.workspace._id,
      actor: req.user._id,
      action: 'user_status_changed',
      summary: `${req.user.name} ${isActive ? 'activated' : 'deactivated'} ${targetUser.name}'s account`,
      targetUser: targetUser._id,
      io,
    });

    return res.status(200).json({
      success: true,
      message: `User account ${isActive ? 'activated' : 'deactivated'} successfully.`,
      user: targetUser,
    });
  } catch (error) {
    return next(error);
  }
}
