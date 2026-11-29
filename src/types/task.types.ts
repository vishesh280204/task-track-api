import { PublicUser } from './auth.types';

export type TaskStatus = 'Backlog' | 'InProgress' | 'InReview' | 'Done' | 'Blocked';
export type PreBlockedStatus = 'InProgress' | 'InReview';
export type TaskPriority = 'Low' | 'Medium' | 'High' | 'Critical';

export interface TaskProjectSummary {
  id: string;
  key: string;
  name: string;
  archived: boolean;
}

export interface TaskBlockerSummary {
  id: string;
  title: string;
  status: TaskStatus;
  priority: TaskPriority;
}

export interface TaskDTO {
  id: string;
  projectId: string;
  project?: TaskProjectSummary;
  title: string;
  description: string;
  status: TaskStatus;
  preBlockedStatus: PreBlockedStatus | null;
  priority: TaskPriority;
  dueDate: Date | null;
  completedAt: Date | null;
  position: number;
  allowedTransitions: TaskStatus[];
  blockedBy: TaskBlockerSummary[];
  assignees: PublicUser[];
  createdAt: Date;
  updatedAt: Date;
}

export interface TaskDetailDTO extends TaskDTO {
  blocking: TaskBlockerSummary[];
}

export interface TaskDependencyDTO {
  id: string;
  taskId: string;
  blockedBy: TaskBlockerSummary;
}

export interface TaskAssigneeDTO {
  user: PublicUser;
  assignedAt: Date;
}

export type TaskSortField = 'dueDate' | 'priority' | 'updatedAt';
export type SortOrder = 'asc' | 'desc';

export interface PaginatedTasksResult {
  tasks: TaskDTO[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export type BulkTaskAction = 'status' | 'assign' | 'unassign' | 'dueDate';

export interface BulkTaskResultItem {
  taskId: string;
  success: boolean;
  error?: string;
}

export interface BulkTaskResponse {
  results: BulkTaskResultItem[];
  summary: {
    total: number;
    succeeded: number;
    failed: number;
  };
}
