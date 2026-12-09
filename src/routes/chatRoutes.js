import express from 'express';
import { getConversationMessages, sendMessage } from '../controllers/chatController.js';
import { protect } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { sendMessageSchema } from '../utils/validationSchemas.js';

const router = express.Router();

router.use(protect);

router.get('/:conversationId/messages', getConversationMessages);
router.post('/:conversationId/messages', validate(sendMessageSchema), sendMessage);

export default router;
