import { z } from 'zod';

export const addTaskCommentSchema = z.object({
  comment: z
    .string({ required_error: 'Comment is required' })
    .trim()
    .min(1, 'Comment cannot be empty')
    .max(2000, 'Comment cannot exceed 2000 characters'),
});

export type AddTaskCommentInput = z.infer<typeof addTaskCommentSchema>;
