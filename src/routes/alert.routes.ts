import { Router } from 'express';
import {
  dismissAlert,
  getAlertsCount,
  listAlerts,
} from '../controllers/alert.controller';
import { authenticate } from '../middleware/auth';
import { validateParams } from '../middleware/validate';
import { alertIdParamSchema } from '../validators/alert.validator';

const router = Router();

router.use(authenticate);

router.get('/', listAlerts);
router.get('/count', getAlertsCount);
router.patch('/:id/dismiss', validateParams(alertIdParamSchema), dismissAlert);

export default router;
