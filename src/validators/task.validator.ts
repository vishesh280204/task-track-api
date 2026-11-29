import { z } from 'zod';
import { objectIdSchema } from '../middleware/validate';

const priorityEnum = z.enum(['Low', 'Medium', 'High', 'Critical']);
const statusEnum = z.enum(['Backlog', 'InProgress', 'InReview', 'Done', 'Blocked']);

const dueDateSchema = z
  .union([
    z
      .string()
      .trim()
      .min(1, 'dueDate cannot be empty')
      .refine((value) => !Number.isNaN(Date.parse(value)), {
        message: 'Invalid dueDate format; expected an ISO date string',
      }),
    z.date(),
    z.null(),
  ])
  .transform((value) => {
    if (value === null) {
      return null;
    }
    return value instanceof Date ? value : new Date(value);
  });

export const projectTasksParamSchema = z.object({
  projectId: objectIdSchema,
});

export const taskIdParamSchema = z.object({
  id: objectIdSchema,
});

export const taskDependencyParamsSchema = z.object({
  id: objectIdSchema,
  blockerId: objectIdSchema,
});

export const taskAssigneeParamsSchema = z.object({
  id: objectIdSchema,
  userId: objectIdSchema,
});

export const assignTaskUserSchema = z.object({
  userId: objectIdSchema,
});

export const myTasksQuerySchema = z.object({
  includeArchived: z.enum(['true', 'false']).optional(),
});

export const createTaskSchema = z.object({
  title: z
    .string({ required_error: 'Task title is required' })
    .trim()
    .min(2, 'Task title must be at least 2 characters')
    .max(200, 'Task title cannot exceed 200 characters'),
  description: z
    .string()
    .trim()
    .max(5000, 'Task description cannot exceed 5000 characters')
    .optional()
    .default(''),
  priority: priorityEnum.optional().default('Medium'),
  dueDate: dueDateSchema.optional().default(null),
  blockedByIds: z.array(objectIdSchema).optional(),
});

export const updateTaskSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(2, 'Task title must be at least 2 characters')
      .max(200, 'Task title cannot exceed 200 characters')
      .optional(),
    description: z
      .string()
      .trim()
      .max(5000, 'Task description cannot exceed 5000 characters')
      .optional(),
    priority: priorityEnum.optional(),
    dueDate: dueDateSchema.optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided to update',
  });

export const addDependencySchema = z.object({
  blockedById: objectIdSchema,
});

export const updateTaskStatusSchema = z.object({
  status: statusEnum,
});

export type CreateTaskInput = z.infer<typeof createTaskSchema>;
export type UpdateTaskInput = z.infer<typeof updateTaskSchema>;
export type AddDependencyInput = z.infer<typeof addDependencySchema>;
export type UpdateTaskStatusInput = z.infer<typeof updateTaskStatusSchema>;
export type AssignTaskUserInput = z.infer<typeof assignTaskUserSchema>;
export type MyTasksQuery = z.infer<typeof myTasksQuerySchema>;
