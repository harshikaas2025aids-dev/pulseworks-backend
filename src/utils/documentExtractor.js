import pdfParse from 'pdf-parse';
import { logger } from '../config/logger.js';

export async function extractDocumentText(buffer, mimeType, originalName) {
  try {
    if (mimeType === 'application/pdf') {
      const parsed = await pdfParse(buffer);
      const cleaned = (parsed.text || '').replace(/\s+/g, ' ').trim();
      return cleaned.slice(0, 20000);
    }

    if (mimeType.startsWith('image/')) {
      return `[Image file attached: ${originalName} (${mimeType})]`;
    }

    return '';
  } catch (error) {
    logger.warn('Document text extraction failed', { originalName, mimeType, error: error.message });
    return '';
  }
}
