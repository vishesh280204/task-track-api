import { z } from 'zod';
import { objectIdSchema } from '../middleware/validate';

export const dashboardQuerySchema = z.object({
  project: objectIdSchema.optional(),
  includeArchived: z.enum(['true', 'false']).optional().default('false'),
});

export type DashboardQuery = z.infer<typeof dashboardQuerySchema>;
