# AI Prompts

Chronological log of prompts used, outputs produced, and corrections/adjustments made during development.

## 1. Master Project Planning & Repository Breakdown

### Prompt
Requested a full breakdown plan for a MERN Project & Task Tracking assignment across separate `/frontend` and `/backend` repositories using incremental numbered branches (`01_api_feature`, `01_ui_feature`), including app architecture, MongoDB schema, module-by-module implementation plans, a progress tracker, and `SKILL.md` / `AGENT.md` helper files.

### What you got
- Complete master plan (`project-plan.md`) covering tech stack, architecture diagram, 8-collection MongoDB ER diagram and indexes, 12 backend modules, 11 frontend modules, pipeline, scope cuts, and risk register.
- Progress tracker (`progress.md`) with goal coverage matrix and session log.
- `SKILL.md` and `AGENT.md` configuration files in workspace root.

### What you corrected
- Confirmed `/backend` already existed as an initialized Git repo (`task-track-api`) on `main` with a `README.md`, and aligned Module 01 branching (`01_api_setup`) onto the existing repository rather than re-initializing.

## 2. Module 01 Backend — `01_api_setup`

### Prompt
`Start Module 01 Backend`

### What you got
- Created branch `01_api_setup` from `main` in `/backend`.
- Scaffolded `package.json`, `tsconfig.json`, `tsconfig.build.json`, `jest.config.js`, `.gitignore`, and `.env.example`.
- Implemented `src/config/env.ts` (Zod env validation), `src/config/db.ts` (Mongoose connection pooling & status helper), `src/utils/AppError.ts`, `src/utils/asyncHandler.ts`, `src/middleware/errorHandler.ts` (404 + AppError + Zod + Mongoose + JSON error mapping), `src/controllers/health.controller.ts`, `src/routes/health.routes.ts`, `src/routes/index.ts`, `src/app.ts`, and `src/server.ts`.
- Added 4 test suites (`tests/health.test.ts`, `tests/errorHandler.test.ts`, `tests/env.test.ts`, `tests/db.test.ts`) with 18 total tests.

### What you corrected
- **Shell chaining on Windows PowerShell:** Initial verification command used `&&`, which threw a parser error in Windows PowerShell 5.1; replaced with `; if ($LASTEXITCODE -eq 0) { ... }`.
- **Sandbox network/socket constraints:** `npm install` (network access) and `supertest` integration tests in `tests/health.test.ts` (ephemeral loopback socket binding returning `connect EACCES 127.0.0.1:...`) could not execute inside the isolated sandbox; ran `typecheck` and `build` in the sandbox and executed `npm install` and `jest` outside the sandbox (`4 passed suites, 18/18 tests passing`).

## 3. Module 02 Backend — `02_api_auth`

### Prompt
`Start Module 02 Backend`

### What you got
- Created branch `02_api_auth` from `main` in `/backend`.
- Installed `bcryptjs`, `jsonwebtoken`, `@types/bcryptjs`, `@types/jsonwebtoken`, and `mongodb-memory-server`.
- Added Zod JWT config validation in `src/config/env.ts`, `User` model (`src/models/User.ts`), `token.service.ts`, `auth.service.ts`, `auth.validator.ts`, `validate.ts`, `auth.ts` (`authenticate`, `requireRole`), `auth.controller.ts`, and `auth.routes.ts` mounted at `/api/auth`.
- Added `tests/helpers/dbMemory.ts`, `tests/auth.test.ts`, and `tests/authMiddleware.test.ts`, expanding the suite to 6 test suites / 38 tests.

### What you corrected
- **`mongodb-memory-server` first-run download timeout:** Because `npm install` skipped the package `postinstall` script, the first `jest --runInBand` run had to download the ~77.5 MB `mongod` Windows binary during `beforeAll`, exceeding Jest's 60s timeout and stalling. Verified the binary finished caching into `%USERPROFILE%\.cache\mongodb-binaries\mongod-x64-win32-8.2.6.exe`, cancelled the stuck run, and re-ran Jest — all 6 suites (38/38 tests) passed in 23.56s.

## 4. Module 03 Backend — `03_api_projects`

### Prompt
`Start Module 03 Backend`

### What you got
- Created branch `03_api_projects` from `main` in `/backend`.
- Added `Project` and `ProjectMember` Mongoose models (`src/models/Project.ts`, `src/models/ProjectMember.ts`) with uppercase key normalization, `archived` index, and compound unique `(project, user)` membership index.
- Extended `src/middleware/validate.ts` with `validateParams`, `validateQuery`, and `objectIdSchema`.
- Implemented `src/types/project.types.ts`, `src/validators/project.validator.ts`, `src/services/project.service.ts` (including `assertProjectAccess`, `getMemberProjectIds`, `isProjectMember`, and a task-unassignment cascade hook stub for Module 06), `src/controllers/project.controller.ts`, `src/routes/project.routes.ts`, plus `GET /api/users` (`src/controllers/user.controller.ts`, `src/routes/user.routes.ts`).
- Added comprehensive integration tests in `tests/projects.test.ts`; `typecheck`, `build`, and all 7 Jest suites (48/48 tests) passed cleanly inside the sandbox using the cached MongoDB binary.

### What you corrected
- Verified in initial design that auto-adding `Project.owner` into `ProjectMember` would pollute member rosters when managers create projects they only oversee; kept `Project.owner` separate from `ProjectMember` and added `GET /api/users` so frontend pickers have a ready user lookup endpoint.

## 5. Module 04 Backend — `04_api_tasks_crud`

### Prompt
`Start Module 04 Backend`

### What you got
- Created branch `04_api_tasks_crud` from `main` in `/backend`.
- Added `Task` and `TaskDependency` Mongoose models (`src/models/Task.ts`, `src/models/TaskDependency.ts`), `src/types/task.types.ts`, and `src/validators/task.validator.ts`.
- Implemented `src/services/task.service.ts`, `src/controllers/task.controller.ts`, and `src/routes/task.routes.ts` (exporting `projectTaskRoutes` with `mergeParams: true` mounted under `/api/projects/:projectId/tasks`, plus `/api/tasks/:id` CRUD, manager-only deletion, and same-project dependency management).
- Added integration tests in `tests/tasks.test.ts` covering creation defaults, project-scoping, archived-project task preservation, field updates without lifecycle bypass, manager-only delete with dependency cleanup, and blocking dependency rules.
- Ran `typecheck`, `build`, and `jest --runInBand` cleanly in sandbox: all 8 suites (57/57 tests) passed.

### What you corrected
- Verified test run logs carefully (`tests/tasks.test.ts` added 9 tests bringing total from 48 to 57 across 8 suites) and ensured `PUT /api/tasks/:id` strips/ignores `status` so Module 05's lifecycle transitions remain the sole state-transition path.

## 6. Module 05 Backend — `05_api_task_lifecycle`

### Prompt
`Start Module 05 Backend`

### What you got
- Created branch `05_api_task_lifecycle` from `main` in `/backend`.
- Added `completedAt` to `Task` model/DTO and `allowedTransitions` to `TaskDTO` (`src/models/Task.ts`, `src/types/task.types.ts`).
- Implemented pure lifecycle state machine `src/services/taskLifecycle.service.ts` (`ALLOWED_TRANSITIONS_MAP`, `getAllowedTransitions`, `validateStatusTransition`) and wired `applyTaskStatusTransition` / `transitionTaskStatus` into `src/services/task.service.ts`, `src/validators/task.validator.ts`, `src/controllers/task.controller.ts`, and `PATCH /api/tasks/:id/status` in `src/routes/task.routes.ts`.
- Added exhaustive unit tests for every illegal state transition and HTTP integration tests for full workflow, block/unblock round-trips, blocker-`Done` enforcement, and auth/project access in `tests/taskLifecycle.test.ts` (9 suites, 65/65 tests passing).

### What you corrected
- Ensured `allowedTransitions` omits `Done` while a task in `InReview` has unfinished blockers so the UI only offers currently legal moves, while direct `PATCH /api/tasks/:id/status` calls with `{ status: "Done" }` still return an explicit `400 BLOCKED_BY_DEPENDENCY` message naming the unfinished blocking task(s).

## 7. Module 06 Backend — `06_api_assignments`

### Prompt
`"Start Module 06 Backend"`

### What you got
- Created branch `06_api_assignments` from `main` in `/backend`.
- Added `TaskAssignment` model (`src/models/TaskAssignment.ts`) with compound unique `(task, user)` and `{ user: 1 }` indexes.
- Wired `cascadeUnassignFromProjectTasks` in `src/services/project.service.ts` to delete `TaskAssignment` documents for that project's tasks when removing a project member, and updated `deleteTask` in `src/services/task.service.ts` to clean up assignments.
- Added batch hydration `serializeTasksBatch`, `assignUserToTaskDocument`, `assignUserToTask`, `unassignUserFromTask`, `listTaskAssignees`, and `listMyAssignedTasks` in `src/services/task.service.ts`, plus endpoints `/api/tasks/:id/assignees` (`GET`, `POST`, `DELETE`) and `GET /api/users/me/tasks`.
- Added comprehensive integration tests in `tests/assignments.test.ts`; `typecheck`, `build`, and all 10 Jest suites (72/72 tests) passed.

### What you corrected
- Verified `GET /api/users/me/tasks` filters out tasks inside archived projects by default (with `?includeArchived=true` opt-in) so archived projects stay hidden from default views while preserving underlying assignments if a project is later restored.

## 8. Module 07 Backend — `07_api_search_filter`

### Prompt
`"Start Module 07 Backend`

### What you got
- Created branch `07_api_search_filter` from `main` in `/backend`.
- Added `PaginatedTasksResult` types, `listTasksQuerySchema` (supporting comma-separated `status`/`priority`, escaped regex `search`, `project`, `assignee`, `overdue`, `includeArchived`, `sortBy`, `sortOrder`, `page`, `limit`), and `{ project: 1, updatedAt: -1 }` index on `Task`.
- Implemented `src/services/taskQuery.service.ts` (`queryTasks`, `queryAllFilteredTasks` for Module 08 CSV export), `listTasks` controller, and `GET /api/tasks` route.
- Added integration tests in `tests/taskSearch.test.ts`; `typecheck`, `build`, and all 11 Jest suites (79/79 tests) passed.

### What you corrected
- Caught two classic MongoDB sort pitfalls during design: alphabetical string sorting on `priority` and `null` sorting ahead of real dates on ascending `dueDate`. Used computed `$switch` (`priorityRank`) and `hasDueDate` fields in the aggregation pipeline so both sorts behave semantically.

## 9. Module 08 Backend — `08_api_bulk_ops`

### Prompt
`Start Module 08 Backend`

### What you got
- Created branch `08_api_bulk_ops` from `main` in `/backend`.
- Added `BulkTaskResultItem` / `BulkTaskResponse` types, Zod discriminated-union `bulkTasksSchema` (`status`, `assign`, `unassign`, `dueDate` with `taskIds` deduplication), and `exportTasksQuerySchema`.
- Implemented `src/services/taskBulk.service.ts` (`bulkUpdateTasks`), `src/utils/csv.ts` (`escapeCsvCell`, `formatCsvRow`, `taskToCsvRow`), and controller/routes for `PATCH /api/tasks/bulk` and `GET /api/tasks/export` (mounted prior to `/:id` in `src/routes/task.routes.ts`).
- Added unit and integration tests in `tests/taskBulk.test.ts`; `typecheck`, `build`, and all 12 Jest suites (86/86 tests) passed.

### What you corrected
- Mounted `/export` and `/bulk` before `/:id` in `src/routes/task.routes.ts` so Express does not match `"export"` or `"bulk"` against `validateParams(taskIdParamSchema)`, and escaped spreadsheet formula prefixes (`=`, `+`, `-`, `@`) in `escapeCsvCell`.

---

## 10. Module 09 Backend — `09_api_dashboard`

### Prompt given
> Start Module 09 Backend

### What we built
- Created branch `09_api_dashboard` from `main` in `/backend`.
- Reused and exported `resolveVisibleProjectIds` from `src/services/taskQuery.service.ts` to enforce manager/member visibility, default archived-project exclusion, `?includeArchived=true`, and optional `?project=<id>` scoping.
- Added `DashboardStatsDTO` types (`src/types/dashboard.types.ts`) and Zod `dashboardQuerySchema` (`src/validators/dashboard.validator.ts`).
- Implemented `src/services/dashboard.service.ts` (`getDashboardStats`, plus pure UTC ISO-week helpers `getIsoWeekStart`, `formatIsoWeekKey`, `buildLastWeekBuckets`) using `Task.aggregate` `$facet` (headline counts, `byStatus`, `weeklyCompletions`) and `TaskAssignment.aggregate` combined with `ProjectMember.distinct('user')` (zero-filled `byAssignee`).
- Added `src/controllers/dashboard.controller.ts` and `src/routes/dashboard.routes.ts` (`GET /api/dashboard`), mounted in `src/routes/index.ts`.
- Added unit and integration tests in `tests/dashboard.test.ts`; `typecheck`, `build`, and all 13 Jest suites (90/90 tests) passed.

### What you corrected
- Zero-filled all 5 workflow statuses in `byStatus`, all 8 UTC ISO weeks (`YYYY-Www`) in `weeklyCompletions`, and idle `ProjectMember` users in `byAssignee` cleanly when no tasks or assignments match.

---

## 11. Module 10 Backend — `10_api_history`

### Prompt given
> Start Module 10 Backend

### What we built
- Created branch `10_api_history` from `main` in `/backend`.
- Added `src/types/history.types.ts`, `src/models/HistoryEntry.ts` (immutable `createdAt`, `{ task: 1, createdAt: 1 }` index, Mongoose `pre` hooks blocking non-new `save`, `update*`, `replaceOne`, `delete*`, and `findOneAnd*`), `src/validators/history.validator.ts` (`addTaskCommentSchema`), and `src/services/history.service.ts`.
- Integrated history recording across `createTask` (`created`), `applyTaskFieldUpdates` / `updateTask` / bulk `dueDate` (`field_change`), `addTaskDependency` / `removeTaskDependency` (`field_change` on `blockedBy`), `applyTaskStatusTransition` (`status_change`), `assignUserToTaskDocument` (`assigned`), `unassignUserFromTaskDocument` (`unassigned`), and `project.service.ts#cascadeUnassignFromProjectTasks` (`unassigned` when removing a project member).
- Added `GET /api/tasks/:id/history` and `POST /api/tasks/:id/comments` in `src/controllers/task.controller.ts` and `src/routes/task.routes.ts` (with zero PUT/PATCH/DELETE history/comment endpoints).
- Added integration and immutability tests in `tests/history.test.ts`; `typecheck`, `build`, and all 14 Jest suites (95/95 tests) passed.

### What you corrected
- Caught initial `tsc --noEmit` mismatches (`AppError.forbidden` single-argument signature and missing `updatedAt` in the `PublicUser` fallback) and structured `history.service.ts` as a leaf service so `project.service.ts` and `task.service.ts` avoid circular imports.

---

## 12. Module 11 Backend — `11_api_alerts`

### Prompt given
> Start Module 11 Backend

### What we built
- Created branch `11_api_alerts` from `main` in `/backend`.
- Added `src/types/alert.types.ts`, `src/models/Alert.ts` (`{ task: 1, user: 1 }` unique and `{ user: 1, dismissed: 1 }` indexes, `dueDateSnapshot`), `src/validators/alert.validator.ts`, and `src/services/alert.service.ts` (`listUserAlerts`, `getUserAlertCount`, `dismissAlert`).
- Added `src/controllers/alert.controller.ts` and `src/routes/alert.routes.ts` (`GET /api/alerts`, `GET /api/alerts/count`, `PATCH /api/alerts/:id/dismiss`) mounted under `/api/alerts` in `src/routes/index.ts`.
- Wired `Alert.deleteMany` into `task.service.ts#applyTaskFieldUpdates` (re-triggering dismissed alerts when `dueDate` changes via single or bulk edits), `deleteTask`, `unassignUserFromTaskDocument`, and `project.service.ts#cascadeUnassignFromProjectTasks`.
- Added integration tests in `tests/alerts.test.ts`; `typecheck`, `build`, and all 15 Jest suites (98/98 tests) passed.

### What you corrected
- Switched `applyTaskFieldUpdates` from `input.dueDate!` to `input.dueDate ?? null` for nullable `dueDate` clearing and used atomic `Alert.bulkWrite` `$setOnInsert` upserts so concurrent `/api/alerts` + `/api/alerts/count` requests never collide on the `{ task, user }` unique index.

---

## 13. Module 12 Backend — `12_api_seed_deploy`

### Prompt given
> Start Module 12 Backend

### What we built
- Created branch `12_api_seed_deploy` from `main` in `/backend`.
- Implemented `src/seed.ts` exporting `seedDatabase`, `DEMO_USERS`, and `DEMO_PASSWORD` (`2` managers, `3` members, `5` projects including `1` archived `LEG`, `24` tasks across all statuses/priorities/ISO-week buckets, blocking dependencies, assignments, chronological history/comments, and overdue/dismissed alerts), plus CLI support (`npm run seed`, `seed:reset`, `seed:prod`).
- Added Render blueprint (`render.yaml`) configured for `npm ci && npm run build`, `npm start`, `GET /api/health`, and required env vars, documented all environment variables and seed commands in `README.md`, and populated demo credentials/stack in `documents/SUBMISSION.md`.
- Added integration tests in `tests/seed.test.ts`; `typecheck`, `build`, and all 16 Jest suites (100/100 tests) passed.

### What you corrected
- Used `HistoryEntry.collection.deleteMany({})` inside explicit `--reset` cleanup rather than bypassing or weakening the Schema-level immutability hooks added in Module 10, and computed dashboard dates relative to `getIsoWeekStart(now)` so seeded metrics never go stale.
