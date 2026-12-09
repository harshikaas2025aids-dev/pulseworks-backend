import { Notification } from '../models/Notification.js';
import { logger } from '../config/logger.js';

export async function createNotification({
  recipient,
  actor = null,
  workspace,
  type = 'system',
  title,
  message,
  link = '',
  task = null,
  io = null,
}) {
  try {
    if (!recipient) return null;

    const notification = await Notification.create({
      recipient,
      actor,
      workspace,
      type,
      title,
      message,
      link,
      task,
    });

    const populated = await notification.populate('actor', 'name email avatarColor');

    if (io) {
      io.to(`user:${recipient.toString()}`).emit('notification:new', populated);
    }

    return populated;
  } catch (error) {
    logger.warn('Failed to create notification', { type, error: error.message });
    return null;
  }
}
