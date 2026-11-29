import { PreBlockedStatus, TaskBlockerSummary, TaskStatus } from '../types/task.types';
import { AppError } from '../utils/AppError';

export const ALLOWED_TRANSITIONS_MAP: Record<
  Exclude<TaskStatus, 'Blocked'>,
  TaskStatus[]
> = {
  Backlog: ['InProgress'],
  InProgress: ['InReview', 'Blocked'],
  InReview: ['Done', 'Blocked'],
  Done: ['Backlog'],
};

export interface TransitionOutcome {
  nextStatus: TaskStatus;
  nextPreBlockedStatus: PreBlockedStatus | null;
  nextCompletedAt: Date | null;
}

/**
 * Returns the list of currently legal target statuses for a task, accounting
 * for its preBlockedStatus and whether any blocking tasks remain unfinished.
 */
export function getAllowedTransitions(
  status: TaskStatus,
  preBlockedStatus: PreBlockedStatus | null,
  hasUnfinishedBlockers = false
): TaskStatus[] {
  if (status === 'Blocked') {
    return preBlockedStatus ? [preBlockedStatus] : [];
  }

  const transitions = ALLOWED_TRANSITIONS_MAP[status];
  if (status === 'InReview' && hasUnfinishedBlockers) {
    return transitions.filter((target) => target !== 'Done');
  }

  return [...transitions];
}

/**
 * Validates a status transition against the lifecycle state machine and
 * blocking dependencies, throwing a descriptive AppError when illegal.
 */
export function validateStatusTransition(
  currentStatus: TaskStatus,
  targetStatus: TaskStatus,
  preBlockedStatus: PreBlockedStatus | null,
  unfinishedBlockers: TaskBlockerSummary[],
  currentCompletedAt: Date | null = null
): TransitionOutcome {
  if (currentStatus === targetStatus) {
    throw AppError.badRequest(
      `Task is already in ${currentStatus} status`,
      { currentStatus, targetStatus },
      'ILLEGAL_TRANSITION'
    );
  }

  if (currentStatus === 'Blocked') {
    if (!preBlockedStatus) {
      throw AppError.badRequest(
        'Cannot unblock task because its pre-blocked status is missing',
        { currentStatus, targetStatus },
        'ILLEGAL_TRANSITION'
      );
    }

    if (targetStatus !== preBlockedStatus) {
      throw AppError.badRequest(
        `Task is currently Blocked (was ${preBlockedStatus}). Unblocking can only return it to ${preBlockedStatus}, not ${targetStatus}.`,
        {
          currentStatus,
          targetStatus,
          preBlockedStatus,
          allowedTransitions: [preBlockedStatus],
        },
        'ILLEGAL_TRANSITION'
      );
    }

    return {
      nextStatus: preBlockedStatus,
      nextPreBlockedStatus: null,
      nextCompletedAt: currentCompletedAt,
    };
  }

  const stateAllowed = ALLOWED_TRANSITIONS_MAP[currentStatus];
  if (!stateAllowed.includes(targetStatus)) {
    const message =
      currentStatus === 'Done'
        ? `Illegal status transition from Done to ${targetStatus}. A finished task can only be reopened to Backlog.`
        : `Illegal status transition from ${currentStatus} to ${targetStatus}. Allowed moves from ${currentStatus}: ${stateAllowed.join(', ')}.`;

    throw AppError.badRequest(
      message,
      {
        currentStatus,
        targetStatus,
        allowedTransitions: getAllowedTransitions(
          currentStatus,
          preBlockedStatus,
          unfinishedBlockers.length > 0
        ),
      },
      'ILLEGAL_TRANSITION'
    );
  }

  if (targetStatus === 'Done' && unfinishedBlockers.length > 0) {
    const blockerList = unfinishedBlockers
      .map((blocker) => `"${blocker.title}" (${blocker.status})`)
      .join(', ');

    throw AppError.badRequest(
      `Cannot move task to Done while blocked by unfinished task(s): ${blockerList}`,
      {
        currentStatus,
        targetStatus,
        unfinishedBlockers,
      },
      'BLOCKED_BY_DEPENDENCY'
    );
  }

  if (targetStatus === 'Blocked') {
    return {
      nextStatus: 'Blocked',
      nextPreBlockedStatus: currentStatus as PreBlockedStatus,
      nextCompletedAt: currentCompletedAt,
    };
  }

  if (targetStatus === 'Done') {
    return {
      nextStatus: 'Done',
      nextPreBlockedStatus: null,
      nextCompletedAt: new Date(),
    };
  }

  return {
    nextStatus: targetStatus,
    nextPreBlockedStatus: null,
    nextCompletedAt: targetStatus === 'Backlog' ? null : currentCompletedAt,
  };
}
