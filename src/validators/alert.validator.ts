import { z } from 'zod';
import { objectIdSchema } from '../middleware/validate';

export const alertIdParamSchema = z.object({
  id: objectIdSchema,
});
