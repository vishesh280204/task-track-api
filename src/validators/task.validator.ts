import { z } from 'zod';
import { objectIdSchema } from '../middleware/validate';
import { TaskPriority, TaskStatus } from '../types/task.types';

const TASK_PRIORITIES = ['Low', 'Medium', 'High', 'Critical'] as const;
const TASK_STATUSES = ['Backlog', 'InProgress', 'InReview', 'Done', 'Blocked'] as const;

const priorityEnum = z.enum(TASK_PRIORITIES);
const statusEnum = z.enum(TASK_STATUSES);

function parseCommaSeparatedEnum<T extends string>(
  allowed: readonly T[],
  fieldName: string
) {
  return z
    .string()
    .trim()
    .transform((value) =>
      value
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean)
    )
    .refine(
      (items) =>
        items.length > 0 && items.every((item) => allowed.includes(item as T)),
      { message: `Invalid ${fieldName} filter value` }
    )
    .transform((items) => items as T[]);
}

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

export const listTasksQuerySchema = z.object({
  search: z.string().trim().max(200).optional(),
  project: objectIdSchema.optional(),
  status: parseCommaSeparatedEnum<TaskStatus>(TASK_STATUSES, 'status').optional(),
  assignee: objectIdSchema.optional(),
  priority: parseCommaSeparatedEnum<TaskPriority>(TASK_PRIORITIES, 'priority').optional(),
  overdue: z.enum(['true', 'false']).optional(),
  includeArchived: z.enum(['true', 'false']).optional().default('false'),
  sortBy: z.enum(['dueDate', 'priority', 'updatedAt']).optional().default('updatedAt'),
  sortOrder: z.enum(['asc', 'desc']).optional().default('desc'),
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(100).optional().default(20),
});

export const exportTasksQuerySchema = listTasksQuerySchema;

const bulkTaskIdsSchema = z
  .array(objectIdSchema, { required_error: 'taskIds is required' })
  .min(1, 'At least one taskId is required')
  .max(100, 'Cannot process more than 100 tasks in a single batch')
  .transform((ids) => Array.from(new Set(ids)));

export const bulkTasksSchema = z.discriminatedUnion('action', [
  z.object({
    taskIds: bulkTaskIdsSchema,
    action: z.literal('status'),
    value: statusEnum,
  }),
  z.object({
    taskIds: bulkTaskIdsSchema,
    action: z.literal('assign'),
    value: objectIdSchema,
  }),
  z.object({
    taskIds: bulkTaskIdsSchema,
    action: z.literal('unassign'),
    value: objectIdSchema,
  }),
  z.object({
    taskIds: bulkTaskIdsSchema,
    action: z.literal('dueDate'),
    value: dueDateSchema,
  }),
]);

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
export type ListTasksQuery = z.infer<typeof listTasksQuerySchema>;
export type BulkTasksInput = z.infer<typeof bulkTasksSchema>;
