import { Server } from 'socket.io';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { User } from '../models/User.js';
import { AUTH_COOKIE_NAME, verifyAuthToken } from '../utils/jwt.js';
import { isConversationParticipant, parseConversationParticipants } from '../utils/conversation.js';

function parseCookies(cookieHeader = '') {
  const result = {};
  cookieHeader.split(';').forEach((part) => {
    const idx = part.indexOf('=');
    if (idx > 0) {
      const key = part.slice(0, idx).trim();
      const val = part.slice(idx + 1).trim();
      result[key] = decodeURIComponent(val);
    }
  });
  return result;
}

const activeUserSockets = new Map(); // userId -> Set<socketId>

export function initSocketServer(httpServer) {
  const io = new Server(httpServer, {
    cors: {
      origin: env.clientUrl,
      credentials: true,
    },
  });

  io.use(async (socket, next) => {
    try {
      const cookies = parseCookies(socket.handshake.headers?.cookie || '');
      const token = cookies[AUTH_COOKIE_NAME] || socket.handshake.auth?.token;

      if (!token) {
        return next(new Error('Unauthorized: Authentication token missing'));
      }

      const decoded = verifyAuthToken(token);
      const user = await User.findById(decoded.sub).select(
        '_id name email role workspace isActive avatarColor'
      );

      if (!user || !user.isActive) {
        return next(new Error('Unauthorized: User inactive or not found'));
      }

      socket.user = user;
      return next();
    } catch {
      return next(new Error('Unauthorized: Invalid or expired token'));
    }
  });

  io.on('connection', async (socket) => {
    const userId = socket.user._id.toString();
    const workspaceId = socket.user.workspace.toString();

    socket.join(`user:${userId}`);
    socket.join(`workspace:${workspaceId}`);

    if (!activeUserSockets.has(userId)) {
      activeUserSockets.set(userId, new Set());
    }
    activeUserSockets.get(userId).add(socket.id);

    await User.findByIdAndUpdate(userId, { isOnline: true, lastSeenAt: new Date() }).catch(
      () => {}
    );

    io.to(`workspace:${workspaceId}`).emit('presence:update', {
      userId,
      isOnline: true,
      lastSeenAt: new Date().toISOString(),
    });

    logger.debug(`Socket connected: ${socket.user.email} (${socket.id})`);

    socket.on('chat:join', async ({ conversationId }, callback) => {
      try {
        if (!isConversationParticipant(conversationId, userId)) {
          if (callback) callback({ ok: false, message: 'Forbidden conversation' });
          return;
        }
        const participants = parseConversationParticipants(conversationId);
        const peerId = participants.find((id) => id !== userId) || userId;
        const peer = await User.findOne({ _id: peerId, workspace: workspaceId }).select('_id');
        if (!peer) {
          if (callback) callback({ ok: false, message: 'Peer not in workspace' });
          return;
        }
        socket.join(`conversation:${conversationId}`);
        if (callback) callback({ ok: true });
      } catch {
        if (callback) callback({ ok: false, message: 'Failed to join conversation' });
      }
    });

    socket.on('chat:typing', ({ conversationId, isTyping }) => {
      if (!isConversationParticipant(conversationId, userId)) return;
      socket.to(`conversation:${conversationId}`).emit('chat:typing', {
        conversationId,
        userId,
        name: socket.user.name,
        isTyping: Boolean(isTyping),
      });
    });

    socket.on('disconnect', async () => {
      const userSockets = activeUserSockets.get(userId);
      if (userSockets) {
        userSockets.delete(socket.id);
        if (userSockets.size === 0) {
          activeUserSockets.delete(userId);
          const now = new Date();
          await User.findByIdAndUpdate(userId, { isOnline: false, lastSeenAt: now }).catch(
            () => {}
          );
          io.to(`workspace:${workspaceId}`).emit('presence:update', {
            userId,
            isOnline: false,
            lastSeenAt: now.toISOString(),
          });
        }
      }
      logger.debug(`Socket disconnected: ${socket.user.email} (${socket.id})`);
    });
  });

  return io;
}
