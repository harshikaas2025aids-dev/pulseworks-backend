import { AppError } from '../utils/AppError.js';

export function requireRole(...roles) {
  return (req, _res, next) => {
    if (!req.user) {
      return next(new AppError('Authentication required.', 401));
    }
    if (!roles.includes(req.user.role)) {
      return next(new AppError('You do not have permission to perform this action.', 403));
    }
    return next();
  };
}

function getId(ref) {
  if (!ref) return null;
  return ref._id ? ref._id.toString() : ref.toString();
}

export function canAccessTask(task, user) {
  if (!task || !user) return false;
  const userWorkspaceId = getId(user.workspace);
  const taskWorkspaceId = getId(task.workspace);
  if (userWorkspaceId !== taskWorkspaceId) return false;

  if (user.role === 'admin') return true;

  const userId = user._id.toString();
  return getId(task.createdBy) === userId || getId(task.assignedTo) === userId;
}

export function canModifyTask(task, user) {
  if (!canAccessTask(task, user)) return false;
  if (user.role === 'admin') return true;
  const userId = user._id.toString();
  return getId(task.createdBy) === userId || getId(task.assignedTo) === userId;
}

export function canDeleteTask(task, user) {
  if (!canAccessTask(task, user)) return false;
  if (user.role === 'admin') return true;
  return getId(task.createdBy) === user._id.toString();
}
