import { Task } from '../models/Task.js';
import { AppError } from '../utils/AppError.js';
import { canAccessTask } from '../middleware/rbac.js';
import { answerFromAuthorizedDocuments, summarizeTaskContent } from '../services/aiService.js';

export async function summarizeTask(req, res, next) {
  try {
    const { taskId } = req.body;
    const task = await Task.findById(taskId);
    if (!task) {
      return next(new AppError('Task not found.', 404));
    }

    if (!canAccessTask(task, req.user)) {
      return next(new AppError('You do not have permission to summarize this task.', 403));
    }

    const result = await summarizeTaskContent({
      title: task.title,
      description: task.description,
      priority: task.priority,
      status: task.status,
      dueDate: task.dueDate,
    });

    task.aiSummary = {
      text: result.text,
      generatedAt: new Date(),
      provider: result.provider,
      model: result.model,
    };
    await task.save();

    return res.status(200).json({
      success: true,
      summary: task.aiSummary,
    });
  } catch (error) {
    return next(error);
  }
}

export async function askDocuments(req, res, next) {
  try {
    const { taskId, question } = req.body;
    const task = await Task.findById(taskId).select('+attachments.extractedText');
    if (!task) {
      return next(new AppError('Task not found.', 404));
    }

    if (!canAccessTask(task, req.user)) {
      return next(new AppError('You do not have permission to query documents for this task.', 403));
    }

    const response = await answerFromAuthorizedDocuments({
      taskTitle: task.title,
      documents: task.attachments || [],
      question,
    });

    return res.status(200).json({
      success: true,
      ...response,
    });
  } catch (error) {
    return next(error);
  }
}
