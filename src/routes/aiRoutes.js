import express from 'express';
import { askDocuments, summarizeTask } from '../controllers/aiController.js';
import { protect } from '../middleware/auth.js';
import { aiLimiter } from '../middleware/rateLimiter.js';
import { validate } from '../middleware/validate.js';
import { askDocumentsSchema, summarizeSchema } from '../utils/validationSchemas.js';

const router = express.Router();

router.use(protect, aiLimiter);

router.post('/summarize', validate(summarizeSchema), summarizeTask);
router.post('/ask-documents', validate(askDocumentsSchema), askDocuments);

export default router;
