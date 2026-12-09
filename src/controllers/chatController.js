import { Message } from '../models/Message.js';
import { User } from '../models/User.js';
import { AppError } from '../utils/AppError.js';
import { isConversationParticipant, parseConversationParticipants } from '../utils/conversation.js';
import { createNotification } from '../services/notificationService.js';

async function validateConversationAccess(conversationId, currentUser) {
  if (!isConversationParticipant(conversationId, currentUser._id)) {
    throw new AppError('You are not authorized to access this conversation.', 403);
  }

  const participants = parseConversationParticipants(conversationId);
  const otherUserId = participants.find((id) => id !== currentUser._id.toString()) || participants[0];

  const peer = await User.findOne({
    _id: otherUserId,
    workspace: currentUser.workspace._id,
  }).select('_id name email role avatarColor isOnline lastSeenAt isActive');

  if (!peer) {
    throw new AppError('Conversation participant not found in your workspace.', 404);
  }

  return peer;
}

export async function getConversationMessages(req, res, next) {
  try {
    const { conversationId } = req.params;
    const peer = await validateConversationAccess(conversationId, req.user);

    const messages = await Message.find({
      conversationId,
      workspace: req.user.workspace._id,
    })
      .populate('sender', 'name email avatarColor role')
      .sort({ createdAt: 1 })
      .limit(200)
      .lean();

    await Message.updateMany(
      {
        conversationId,
        recipient: req.user._id,
        readBy: { $ne: req.user._id },
      },
      { $addToSet: { readBy: req.user._id } }
    );

    return res.status(200).json({
      success: true,
      conversationId,
      peer,
      messages,
    });
  } catch (error) {
    return next(error);
  }
}

export async function sendMessage(req, res, next) {
  try {
    const { conversationId } = req.params;
    const { content } = req.body;
    const peer = await validateConversationAccess(conversationId, req.user);

    if (!peer.isActive) {
      return next(new AppError('Cannot send messages to a deactivated user.', 400));
    }

    const message = await Message.create({
      conversationId,
      workspace: req.user.workspace._id,
      sender: req.user._id,
      recipient: peer._id,
      content,
      readBy: [req.user._id],
    });

    await message.populate('sender', 'name email avatarColor role');

    const io = req.app.get('io');
    if (io) {
      io.to(`conversation:${conversationId}`).emit('chat:message', message);
      io.to(`user:${peer._id.toString()}`).emit('chat:message', message);
    }

    if (peer._id.toString() !== req.user._id.toString()) {
      await createNotification({
        recipient: peer._id,
        actor: req.user._id,
        workspace: req.user.workspace._id,
        type: 'chat_message',
        title: `New message from ${req.user.name}`,
        message: content.slice(0, 120),
        link: `/chat?user=${req.user._id.toString()}`,
        io,
      });
    }

    return res.status(201).json({
      success: true,
      messageData: message,
    });
  } catch (error) {
    return next(error);
  }
}
