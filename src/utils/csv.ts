import { TaskDTO } from '../types/task.types';

const FORMULA_PREFIX_REGEX = /^[=+\-@\t\r]/;

/**
 * Escapes a single CSV field value, protecting against delimiter/quote breaking
 * and spreadsheet formula injection when opened in Excel or Google Sheets.
 */
export function escapeCsvCell(rawValue: unknown): string {
  if (rawValue === null || rawValue === undefined) {
    return '';
  }

  let str = rawValue instanceof Date ? rawValue.toISOString() : String(rawValue);

  if (FORMULA_PREFIX_REGEX.test(str)) {
    str = `'${str}`;
  }

  if (str.includes('"') || str.includes(',') || str.includes('\n') || str.includes('\r')) {
    return `"${str.replace(/"/g, '""')}"`;
  }

  return str;
}

export function formatCsvRow(values: unknown[]): string {
  return `${values.map(escapeCsvCell).join(',')}\r\n`;
}

export const TASK_CSV_HEADERS = [
  'ID',
  'Project Key',
  'Project Name',
  'Title',
  'Description',
  'Status',
  'Priority',
  'Assignees',
  'Due Date',
  'Completed At',
  'Blocked By',
  'Updated At',
  'Created At',
];

/**
 * Converts a TaskDTO into a CSV row aligned with TASK_CSV_HEADERS.
 */
export function taskToCsvRow(task: TaskDTO): string {
  const assignees = task.assignees
    .map((assignee) => `${assignee.name} <${assignee.email}>`)
    .join('; ');
  const blockedBy = task.blockedBy.map((blocker) => blocker.title).join('; ');

  return formatCsvRow([
    task.id,
    task.project?.key ?? '',
    task.project?.name ?? '',
    task.title,
    task.description,
    task.status,
    task.priority,
    assignees,
    task.dueDate ? new Date(task.dueDate).toISOString() : '',
    task.completedAt ? new Date(task.completedAt).toISOString() : '',
    blockedBy,
    new Date(task.updatedAt).toISOString(),
    new Date(task.createdAt).toISOString(),
  ]);
}
