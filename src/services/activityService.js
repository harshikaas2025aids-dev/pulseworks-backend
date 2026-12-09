import { Activity } from '../models/Activity.js';
import { logger } from '../config/logger.js';

export async function recordActivity({
  workspace,
  actor,
  action,
  summary,
  targetTask = null,
  targetUser = null,
  metadata = {},
  io = null,
}) {
  try {
    const activity = await Activity.create({
      workspace,
      actor,
      action,
      summary,
      targetTask,
      targetUser,
      metadata,
    });

    const populated = await activity.populate('actor', 'name email role avatarColor');

    if (io) {
      io.to(`workspace:${workspace.toString()}`).emit('activity:new', populated);
    }

    return populated;
  } catch (error) {
    logger.warn('Failed to record activity', { action, error: error.message });
    return null;
  }
}
