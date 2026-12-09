import { Task } from '../models/Task.js';
import { Activity } from '../models/Activity.js';
import { User } from '../models/User.js';

export async function getDashboardAnalytics(req, res, next) {
  try {
    const workspaceId = req.user.workspace._id;
    const isAdmin = req.user.role === 'admin';

    const matchScope = { workspace: workspaceId };
    if (!isAdmin) {
      matchScope.$or = [{ createdBy: req.user._id }, { assignedTo: req.user._id }];
    }

    const now = new Date();

    const [statusAgg, priorityAgg, assigneeAgg, overdueTasks, recentActivities, memberCount] =
      await Promise.all([
        Task.aggregate([
          { $match: matchScope },
          { $group: { _id: '$status', count: { $sum: 1 } } },
        ]),
        Task.aggregate([
          { $match: matchScope },
          { $group: { _id: '$priority', count: { $sum: 1 } } },
        ]),
        Task.aggregate([
          { $match: matchScope },
          {
            $group: {
              _id: '$assignedTo',
              total: { $sum: 1 },
              completed: { $sum: { $cond: [{ $eq: ['$status', 'Completed'] }, 1, 0] } },
              inProgress: { $sum: { $cond: [{ $eq: ['$status', 'In Progress'] }, 1, 0] } },
              pending: { $sum: { $cond: [{ $eq: ['$status', 'Pending'] }, 1, 0] } },
            },
          },
          {
            $lookup: {
              from: 'users',
              localField: '_id',
              foreignField: '_id',
              as: 'user',
            },
          },
          { $unwind: { path: '$user', preserveNullAndEmptyArrays: true } },
          {
            $project: {
              _id: 1,
              name: { $ifNull: ['$user.name', 'Unassigned'] },
              email: '$user.email',
              total: 1,
              completed: 1,
              inProgress: 1,
              pending: 1,
            },
          },
          { $sort: { total: -1 } },
        ]),
        Task.find({
          ...matchScope,
          status: { $ne: 'Completed' },
          dueDate: { $lt: now },
        })
          .populate('assignedTo', 'name email avatarColor')
          .select('title priority status dueDate assignedTo')
          .sort({ dueDate: 1 })
          .limit(10)
          .lean(),
        Activity.find({ workspace: workspaceId })
          .populate('actor', 'name email role avatarColor')
          .sort({ createdAt: -1 })
          .limit(12)
          .lean(),
        isAdmin ? User.countDocuments({ workspace: workspaceId, isActive: true }) : Promise.resolve(1),
      ]);

    const statusMap = { Pending: 0, 'In Progress': 0, Completed: 0 };
    statusAgg.forEach((item) => {
      if (item._id in statusMap) statusMap[item._id] = item.count;
    });

    const priorityMap = { Low: 0, Medium: 0, High: 0 };
    priorityAgg.forEach((item) => {
      if (item._id in priorityMap) priorityMap[item._id] = item.count;
    });

    const totalTasks = statusMap.Pending + statusMap['In Progress'] + statusMap.Completed;

    return res.status(200).json({
      success: true,
      scope: isAdmin ? 'workspace' : 'personal',
      summary: {
        totalTasks,
        pendingTasks: statusMap.Pending,
        inProgressTasks: statusMap['In Progress'],
        completedTasks: statusMap.Completed,
        overdueCount: overdueTasks.length,
        activeMembers: memberCount,
        completionRate: totalTasks > 0 ? Math.round((statusMap.Completed / totalTasks) * 100) : 0,
      },
      tasksByStatus: [
        { name: 'Pending', count: statusMap.Pending },
        { name: 'In Progress', count: statusMap['In Progress'] },
        { name: 'Completed', count: statusMap.Completed },
      ],
      tasksByPriority: [
        { name: 'Low', count: priorityMap.Low },
        { name: 'Medium', count: priorityMap.Medium },
        { name: 'High', count: priorityMap.High },
      ],
      tasksByMember: assigneeAgg,
      overdueTasks,
      recentActivity: recentActivities,
    });
  } catch (error) {
    return next(error);
  }
}
