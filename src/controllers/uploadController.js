import { Task } from '../models/Task.js';
import { AppError } from '../utils/AppError.js';
import { canModifyTask } from '../middleware/rbac.js';
import { extractDocumentText } from '../utils/documentExtractor.js';
import { deleteFromCloudinary, uploadBufferToCloudinary } from '../services/cloudinaryService.js';
import { recordActivity } from '../services/activityService.js';
import { createNotification } from '../services/notificationService.js';

export async function uploadAttachment(req, res, next) {
  try {
    const { taskId } = req.body;
    if (!taskId || !/^[a-f\d]{24}$/i.test(taskId)) {
      return next(new AppError('A valid taskId is required to upload an attachment.', 400));
    }

    if (!req.file) {
      return next(new AppError('Please choose a PNG, JPG, JPEG, or PDF file to upload.', 400));
    }

    const task = await Task.findById(taskId);
    if (!task) {
      return next(new AppError('Task not found.', 404));
    }

    if (!canModifyTask(task, req.user)) {
      return next(new AppError('You do not have permission to attach files to this task.', 403));
    }

    if (
      req.user.role !== 'admin' &&
      req.user.workspace?.settings?.allowMemberUploads === false
    ) {
      return next(new AppError('Attachment uploads are restricted to administrators.', 403));
    }

    const extractedText = await extractDocumentText(
      req.file.buffer,
      req.file.mimetype,
      req.file.originalname
    );

    const cloudResult = await uploadBufferToCloudinary(req.file.buffer, {
      originalName: req.file.originalname,
      mimeType: req.file.mimetype,
      folder: `pulseworks-ai/${req.user.workspace._id.toString()}/tasks`,
    });

    const attachment = {
      url: cloudResult.url,
      publicId: cloudResult.publicId,
      resourceType: cloudResult.resourceType,
      originalName: req.file.originalname,
      mimeType: req.file.mimetype,
      size: req.file.size,
      extractedText,
      uploadedBy: req.user._id,
      uploadedAt: new Date(),
    };

    task.attachments.push(attachment);
    await task.save();

    await task.populate([
      { path: 'createdBy', select: 'name email role avatarColor' },
      { path: 'assignedTo', select: 'name email role avatarColor' },
      { path: 'attachments.uploadedBy', select: 'name email' },
    ]);

    const savedAttachment = task.attachments[task.attachments.length - 1];
    const io = req.app.get('io');

    if (io) {
      io.to(`workspace:${req.user.workspace._id.toString()}`).emit('task:updated', task);
    }

    await recordActivity({
      workspace: req.user.workspace._id,
      actor: req.user._id,
      action: 'attachment_added',
      summary: `${req.user.name} attached "${req.file.originalname}" to "${task.title}"`,
      targetTask: task._id,
      io,
    });

    const notifyTargets = new Set();
    if (task.createdBy?._id && task.createdBy._id.toString() !== req.user._id.toString()) {
      notifyTargets.add(task.createdBy._id.toString());
    }
    if (task.assignedTo?._id && task.assignedTo._id.toString() !== req.user._id.toString()) {
      notifyTargets.add(task.assignedTo._id.toString());
    }

    await Promise.all(
      Array.from(notifyTargets).map((recipientId) =>
        createNotification({
          recipient: recipientId,
          actor: req.user._id,
          workspace: req.user.workspace._id,
          type: 'attachment_uploaded',
          title: 'New attachment uploaded',
          message: `${req.user.name} uploaded "${req.file.originalname}" to "${task.title}".`,
          link: `/tasks/${task._id}`,
          task: task._id,
          io,
        })
      )
    );

    return res.status(201).json({
      success: true,
      message: 'Attachment uploaded successfully.',
      attachment: savedAttachment,
      task,
    });
  } catch (error) {
    return next(error);
  }
}

export async function deleteAttachment(req, res, next) {
  try {
    const { taskId, attachmentId } = req.params;
    const task = await Task.findById(taskId);
    if (!task) {
      return next(new AppError('Task not found.', 404));
    }

    if (!canModifyTask(task, req.user)) {
      return next(new AppError('You do not have permission to modify attachments on this task.', 403));
    }

    const attachment = task.attachments.id(attachmentId);
    if (!attachment) {
      return next(new AppError('Attachment not found.', 404));
    }

    const isUploader = attachment.uploadedBy?.toString() === req.user._id.toString();
    if (req.user.role !== 'admin' && !isUploader) {
      return next(new AppError('Only the uploader or an administrator can remove this attachment.', 403));
    }

    const removedName = attachment.originalName;
    await deleteFromCloudinary(attachment.publicId, attachment.resourceType);
    attachment.deleteOne();
    await task.save();

    await task.populate([
      { path: 'createdBy', select: 'name email role avatarColor' },
      { path: 'assignedTo', select: 'name email role avatarColor' },
      { path: 'attachments.uploadedBy', select: 'name email' },
    ]);

    const io = req.app.get('io');
    if (io) {
      io.to(`workspace:${req.user.workspace._id.toString()}`).emit('task:updated', task);
    }

    await recordActivity({
      workspace: req.user.workspace._id,
      actor: req.user._id,
      action: 'attachment_removed',
      summary: `${req.user.name} removed attachment "${removedName}" from "${task.title}"`,
      targetTask: task._id,
      io,
    });

    return res.status(200).json({
      success: true,
      message: 'Attachment removed successfully.',
      task,
    });
  } catch (error) {
    return next(error);
  }
}
