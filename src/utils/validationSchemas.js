import { z } from 'zod';

const objectIdRegex = /^[a-f\d]{24}$/i;

export const registerSchema = z
  .object({
    name: z.string().trim().min(2, 'Name must be at least 2 characters').max(80),
    email: z.string().trim().email('Please enter a valid email address').toLowerCase(),
    password: z
      .string()
      .min(8, 'Password must be at least 8 characters')
      .max(100, 'Password cannot exceed 100 characters'),
    confirmPassword: z.string(),
    workspaceName: z
      .string()
      .trim()
      .max(80, 'Workspace name cannot exceed 80 characters')
      .optional()
      .default(''),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  });

export const loginSchema = z.object({
  email: z.string().trim().email('Please enter a valid email address').toLowerCase(),
  password: z.string().min(1, 'Password is required'),
});

export const createTaskSchema = z.object({
  title: z
    .string()
    .trim()
    .min(3, 'Task title must be between 3 and 120 characters')
    .max(120, 'Task title must be between 3 and 120 characters'),
  description: z
    .string()
    .trim()
    .max(5000, 'Description cannot exceed 5000 characters')
    .optional()
    .default(''),
  status: z.enum(['Pending', 'In Progress', 'Completed']).default('Pending'),
  priority: z.enum(['Low', 'Medium', 'High']).default('Medium'),
  dueDate: z.coerce.date({ invalid_type_error: 'Please provide a valid due date' }),
  assignedTo: z
    .string()
    .regex(objectIdRegex, 'Invalid assignee ID')
    .nullable()
    .optional()
    .or(z.literal('')),
});

export const updateTaskSchema = z.object({
  title: z
    .string()
    .trim()
    .min(3, 'Task title must be between 3 and 120 characters')
    .max(120, 'Task title must be between 3 and 120 characters')
    .optional(),
  description: z
    .string()
    .trim()
    .max(5000, 'Description cannot exceed 5000 characters')
    .optional(),
  status: z.enum(['Pending', 'In Progress', 'Completed']).optional(),
  priority: z.enum(['Low', 'Medium', 'High']).optional(),
  dueDate: z.coerce.date({ invalid_type_error: 'Please provide a valid due date' }).optional(),
  assignedTo: z
    .string()
    .regex(objectIdRegex, 'Invalid assignee ID')
    .nullable()
    .optional()
    .or(z.literal('')),
});

export const assignTaskSchema = z.object({
  assignedTo: z
    .string()
    .regex(objectIdRegex, 'Invalid assignee ID')
    .nullable()
    .or(z.literal('')),
});

export const updateUserSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  jobTitle: z.string().trim().max(80).optional(),
  bio: z.string().trim().max(300).optional(),
  avatarColor: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, 'Invalid color hex code')
    .optional(),
  role: z.enum(['admin', 'member']).optional(),
  preferences: z
    .object({
      emailNotifications: z.boolean().optional(),
      realtimeAlerts: z.boolean().optional(),
      compactMode: z.boolean().optional(),
    })
    .optional(),
});

export const updateUserStatusSchema = z.object({
  isActive: z.boolean(),
});

export const summarizeSchema = z.object({
  taskId: z.string().regex(objectIdRegex, 'Valid taskId is required'),
});

export const askDocumentsSchema = z.object({
  taskId: z.string().regex(objectIdRegex, 'Valid taskId is required'),
  question: z
    .string()
    .trim()
    .min(3, 'Please enter a question (at least 3 characters)')
    .max(1000, 'Question cannot exceed 1000 characters'),
});

export const sendMessageSchema = z.object({
  content: z
    .string()
    .trim()
    .min(1, 'Message cannot be empty')
    .max(2000, 'Message cannot exceed 2000 characters'),
  recipientId: z.string().regex(objectIdRegex, 'Valid recipientId is required').optional(),
});
