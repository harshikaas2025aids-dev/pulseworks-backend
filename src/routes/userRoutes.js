import express from 'express';
import {
  getAllUsers,
  getUserById,
  getWorkspaceMembers,
  updateUser,
  updateUserStatus,
} from '../controllers/userController.js';
import { protect } from '../middleware/auth.js';
import { requireRole } from '../middleware/rbac.js';
import { validate } from '../middleware/validate.js';
import { updateUserSchema, updateUserStatusSchema } from '../utils/validationSchemas.js';

const router = express.Router();

router.use(protect);

router.get('/members', getWorkspaceMembers);
router.get('/', requireRole('admin'), getAllUsers);
router.get('/:id', getUserById);
router.patch('/:id', validate(updateUserSchema), updateUser);
router.patch('/:id/status', requireRole('admin'), validate(updateUserStatusSchema), updateUserStatus);

export default router;
