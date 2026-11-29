import { Router } from 'express';
import { getDashboard } from '../controllers/dashboard.controller';
import { authenticate } from '../middleware/auth';
import { validateQuery } from '../middleware/validate';
import { dashboardQuerySchema } from '../validators/dashboard.validator';

const router = Router();

router.use(authenticate);
router.get('/', validateQuery(dashboardQuerySchema), getDashboard);

export default router;
