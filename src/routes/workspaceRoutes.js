import express from 'express';
import { z } from 'zod';
import { Workspace } from '../models/Workspace.js';
import { protect } from '../middleware/auth.js';
import { requireRole } from '../middleware/rbac.js';
import { validate } from '../middleware/validate.js';

const router = express.Router();

const updateWorkspaceSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  description: z.string().trim().max(300).optional(),
  settings: z
    .object({
      allowMemberTaskCreation: z.boolean().optional(),
      allowMemberUploads: z.boolean().optional(),
    })
    .optional(),
});

router.use(protect);

router.get('/', async (req, res, next) => {
  try {
    const workspace = await Workspace.findById(req.user.workspace._id);
    return res.status(200).json({ success: true, workspace });
  } catch (error) {
    return next(error);
  }
});

router.patch('/', requireRole('admin'), validate(updateWorkspaceSchema), async (req, res, next) => {
  try {
    const workspace = await Workspace.findById(req.user.workspace._id);
    if (!workspace) {
      return res.status(404).json({ success: false, message: 'Workspace not found.' });
    }
    const { name, description, settings } = req.body;
    if (name !== undefined) workspace.name = name;
    if (description !== undefined) workspace.description = description;
    if (settings !== undefined) {
      workspace.settings = {
        ...workspace.settings?.toObject?.(),
        ...workspace.settings,
        ...settings,
      };
    }
    await workspace.save();
    return res.status(200).json({ success: true, workspace });
  } catch (error) {
    return next(error);
  }
});

export default router;
