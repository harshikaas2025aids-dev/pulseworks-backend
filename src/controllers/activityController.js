import { Activity } from '../models/Activity.js';

export async function getWorkspaceActivities(req, res, next) {
  try {
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 20));
    const activities = await Activity.find({ workspace: req.user.workspace._id })
      .populate('actor', 'name email role avatarColor')
      .sort({ createdAt: -1 })
      .limit(limit)
      .lean();

    return res.status(200).json({
      success: true,
      activities,
    });
  } catch (error) {
    return next(error);
  }
}
