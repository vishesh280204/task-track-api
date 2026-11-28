import { z } from 'zod';
import { objectIdSchema } from '../middleware/validate';

const projectKeySchema = z
  .string({ required_error: 'Project key is required' })
  .trim()
  .toUpperCase()
  .regex(
    /^[A-Z][A-Z0-9]{1,9}$/,
    'Project key must be 2-10 uppercase letters or numbers starting with a letter'
  );

export const projectIdParamSchema = z.object({
  id: objectIdSchema,
});

export const projectMemberParamsSchema = z.object({
  id: objectIdSchema,
  userId: objectIdSchema,
});

export const createProjectSchema = z.object({
  key: projectKeySchema,
  name: z
    .string({ required_error: 'Project name is required' })
    .trim()
    .min(2, 'Project name must be at least 2 characters')
    .max(120, 'Project name cannot exceed 120 characters'),
  description: z
    .string()
    .trim()
    .max(2000, 'Project description cannot exceed 2000 characters')
    .optional()
    .default(''),
  ownerId: objectIdSchema.optional(),
});

export const updateProjectSchema = z
  .object({
    key: projectKeySchema.optional(),
    name: z
      .string()
      .trim()
      .min(2, 'Project name must be at least 2 characters')
      .max(120, 'Project name cannot exceed 120 characters')
      .optional(),
    description: z
      .string()
      .trim()
      .max(2000, 'Project description cannot exceed 2000 characters')
      .optional(),
    ownerId: objectIdSchema.optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided to update',
  });

export const addMemberSchema = z.object({
  userId: objectIdSchema,
});

export const listProjectsQuerySchema = z.object({
  archived: z.enum(['true', 'false']).optional(),
  includeArchived: z.enum(['true', 'false']).optional(),
});

export type CreateProjectInput = z.infer<typeof createProjectSchema>;
export type UpdateProjectInput = z.infer<typeof updateProjectSchema>;
export type AddMemberInput = z.infer<typeof addMemberSchema>;
export type ListProjectsQuery = z.infer<typeof listProjectsQuerySchema>;
