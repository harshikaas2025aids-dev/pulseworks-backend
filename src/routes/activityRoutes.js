import express from 'express';
import { getWorkspaceActivities } from '../controllers/activityController.js';
import { protect } from '../middleware/auth.js';

const router = express.Router();

router.use(protect);

router.get('/', getWorkspaceActivities);

export default router;
