import { Router } from 'express';
import { getMyTasks, listUsers } from '../controllers/user.controller';
import { authenticate } from '../middleware/auth';
import { validateQuery } from '../middleware/validate';
import { myTasksQuerySchema } from '../validators/task.validator';

const router = Router();

router.use(authenticate);

router.get('/', listUsers);
router.get('/me/tasks', validateQuery(myTasksQuerySchema), getMyTasks);

export default router;
