import express from 'express';
import { deleteAttachment, uploadAttachment } from '../controllers/uploadController.js';
import { protect } from '../middleware/auth.js';
import { uploadSingleAttachment } from '../middleware/upload.js';

const router = express.Router();

router.use(protect);

router.post('/', uploadSingleAttachment, uploadAttachment);
router.delete('/:taskId/:attachmentId', deleteAttachment);

export default router;
