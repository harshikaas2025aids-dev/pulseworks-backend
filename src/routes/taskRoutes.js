import express from 'express';
import {
  assignTask,
  createTask,
  deleteTask,
  getTaskById,
  getTasks,
  updateTask,
} from '../controllers/taskController.js';
import { protect } from '../middleware/auth.js';
import { requireRole } from '../middleware/rbac.js';
import { validate } from '../middleware/validate.js';
import {
  assignTaskSchema,
  createTaskSchema,
  updateTaskSchema,
} from '../utils/validationSchemas.js';

const router = express.Router();

router.use(protect);

router.post('/', validate(createTaskSchema), createTask);
router.get('/', getTasks);
router.get('/:id', getTaskById);
router.put('/:id', validate(updateTaskSchema), updateTask);
router.delete('/:id', deleteTask);
router.post('/:id/assign', requireRole('admin'), validate(assignTaskSchema), assignTask);

export default router;
