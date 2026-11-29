import { TaskPriority, TaskProjectSummary, TaskStatus } from './task.types';

export interface AlertTaskSummary {
  id: string;
  projectId: string;
  project?: TaskProjectSummary;
  title: string;
  status: TaskStatus;
  priority: TaskPriority;
  dueDate: Date | null;
}

export interface AlertDTO {
  id: string;
  taskId: string;
  task: AlertTaskSummary;
  userId: string;
  dismissed: boolean;
  dueDateSnapshot: Date;
  createdAt: Date;
}

export interface AlertListResponse {
  alerts: AlertDTO[];
  count: number;
}

export interface AlertCountResponse {
  count: number;
}
