# Decisions

Log of technical decisions made during implementation. (Entries 1–4 captured during planning & Module 01; additional decisions and any reversals will be recorded as later modules progress.)

## Decision 1 — Separate Repositories & Incremental Numbered Feature Branches

- **Chose:** Two independent Git repositories (`/backend` for `task-track-api` and `/frontend` for the React SPA) with sequential numbered branches (`01_api_setup`, `02_api_auth`, ..., `01_ui_setup`, ...) merged into `main` after each module's tests pass.
- **Rejected:** A single monorepo or committing everything directly to `main` in large batches.
- **Why:** Keeps deployment pipelines clean (Render for API, Vercel for SPA), mirrors real production separation, and produces a clear, auditable incremental git history showing the exact order features were built and verified.

## Decision 2 — Express 4 + TypeScript (`commonjs`) with Explicit `asyncHandler`

- **Chose:** Express `4.21.2` with TypeScript targeting `commonjs` (`tsconfig.json` + separate `tsconfig.build.json`) and a typed `asyncHandler` wrapper (`src/utils/asyncHandler.ts`).
- **Rejected:** Express 5 (newer wildcard routing changes and third-party `@types/*` friction) or plain JavaScript without compile-time checks.
- **Why:** Express 4 + `commonjs` works with zero friction across `ts-jest`, `supertest`, `helmet`, `compression`, `morgan`, and Mongoose 8 while `strict: true` catches type issues early.

## Decision 3 — Zod Startup Env Validation & Unified Error Envelope

- **Chose:** Parse and validate all environment variables at startup using Zod (`src/config/env.ts`) and funnel all operational, validation, Mongoose, and unexpected errors through `AppError` + `errorHandler` (`{ success: false, error: { message, code, details? } }`).
- **Rejected:** Reading `process.env.*` directly across files with silent `undefined` bugs and ad-hoc `res.status(...).json(...)` formatting per controller.
- **Why:** Failing fast on misconfigured `MONGODB_URI` or `PORT` prevents subtle runtime bugs, and a single error middleware guarantees consistent API error payloads for the frontend.

## Decision 4 — Decouple `createApp()` (`src/app.ts`) from Server Startup (`src/server.ts`)

- **Chose:** Export a pure Express `app` / `createApp()` from `src/app.ts` without calling `connectDB()` or `app.listen()`, keeping DB connection and port binding isolated in `src/server.ts`.
- **Rejected:** Connecting to MongoDB and calling `app.listen()` directly inside `app.ts`.
- **Why:** Allows `supertest(app)` in Jest (`tests/health.test.ts`) to run HTTP middleware and route tests without port collisions or requiring a live MongoDB daemon during non-DB unit/smoke tests.

## Decision 5 — Restrict Public Registration to `member` & Dual-Secret Access/Refresh JWTs

- **Chose:** Restricting `POST /api/auth/register` to the `member` role (rejecting `role: "manager"` with `403 Forbidden`), issuing separate access and refresh JWTs signed with distinct secrets (`JWT_SECRET` vs `JWT_REFRESH_SECRET`) and explicit `type: "access" | "refresh"` claims, and querying `User.findById` inside `authenticate`.
- **Rejected:** Allowing clients to self-select `role: "manager"` on signup, sharing one JWT secret across token types, or trusting stateless JWT role claims without verifying user existence in MongoDB.
- **Why:** Prevents privilege escalation during self-registration, stops refresh tokens from being replayed as Bearer access tokens, and ensures deleted accounts or role updates are enforced immediately on the server.

## Decision 6 — `bcryptjs` + `mongodb-memory-server` for Portable Hashing and Real-DB Integration Tests

- **Chose:** Pure-JavaScript `bcryptjs` for password hashing and `mongodb-memory-server` in Jest for running auth/model integration tests against a real in-memory MongoDB engine.
- **Rejected:** Native `bcrypt` (which can fail compilation on Windows without C++ build tools) and mocking Mongoose `Model` methods for auth integration tests.
- **Why:** Guarantees zero native build friction across Windows development and Render Linux deployment while verifying actual Mongoose pre-save hooks, `select: false` password hiding, and unique email constraints in automated tests.

## Decision 7 — Keep `Project.owner` Separate from `ProjectMember` Roster

- **Chose:** Keeping `Project.owner` (accountable lead metadata) distinct from the `ProjectMember` join collection, while granting managers portfolio-wide visibility and restricting regular members to projects where they hold a `ProjectMember` record.
- **Rejected:** Automatically adding every project's `owner` into `ProjectMember` upon project creation.
- **Why:** A manager creating multiple client projects for administrative oversight should not automatically appear as an active project member/task assignee on every project unless explicitly added. Keeping the two concepts separate keeps project membership rosters explicit and predictable.

## Decision 8 — Separate `TaskDependency` Collection & Strict Same-Project / No-Direct-Cycle Guards

- **Chose:** Modeling blocking task links in a dedicated `TaskDependency` collection (`{ task, blockedBy }`), mounting project-scoped creation/listing via Express `mergeParams` (`/:projectId/tasks`) alongside `/api/tasks/:id`, and enforcing same-project checks, self-block rejection, and direct 2-node reverse-cycle rejection in `task.service.ts`.
- **Rejected:** Embedding `blockedBy: ObjectId[]` directly inside the `Task` schema without reverse-lookup indexing.
- **Why:** A dedicated collection makes both directions (`blockedBy` and `blocking`) clean to query and index, simplifies cleanup when a task is deleted, and isolates `status` changes from `PUT /api/tasks/:id` so Module 05's lifecycle state machine cannot be bypassed.

## Decision 9 — Server-Computed `allowedTransitions` & Dedicated Lifecycle State Machine

- **Chose:** Isolating transition validation in a pure state-machine service (`src/services/taskLifecycle.service.ts`) that rejects illegal transitions and unfinished-blocker `Done` attempts with explicit explanations, while serializing `allowedTransitions: TaskStatus[]` directly on every `TaskDTO`.
- **Rejected:** Duplicating transition rules only on the frontend or returning generic `400 Bad Request` messages without explaining why a move is disallowed.
- **Why:** Single-source-of-truth enforcement guarantees Module 08 bulk status updates share identical rules with single-task updates, and `allowedTransitions` lets the React UI offer only legal moves without hardcoding workflow logic.

## Decision 10 — Strict `ProjectMember` Enforcement on Task Assignment & Member-Removal Cascade

- **Chose:** Requiring every task assignee (including managers) to hold an explicit `ProjectMember` record in that task's project (`400 NOT_PROJECT_MEMBER` otherwise), cascading `TaskAssignment` deletions in `project.service.ts#removeProjectMember`, and hydrating `assignees` via batch queries (`serializeTasksBatch`) while excluding archived projects by default in `/api/users/me/tasks`.
- **Rejected:** Allowing managers to be assigned to tasks in projects they are not members of, or keeping stale `TaskAssignment` documents hidden only on read.
- **Why:** Enforces Goal 5 cleanly without orphan assignment records, keeps `/api/users/me/tasks` accurate across project membership changes and project archiving, and reuses `serializeTasksBatch` + `assignUserToTaskDocument` directly for Modules 07 and 08.

## Decision 11 — MongoDB Aggregation `$facet` with Semantic Priority & Nulls-Last Due-Date Sorting

- **Chose:** Implementing `GET /api/tasks` via a shared MongoDB aggregation builder (`src/services/taskQuery.service.ts`) using `$facet` (single-query paginated slice + total count), `$switch` priority ranking (`Critical=4 > High=3 > Medium=2 > Low=1`), and `hasDueDate` sorting so `dueDate: null` tasks appear last even in ascending order.
- **Rejected:** Plain Mongoose `.find().sort({ priority, dueDate })` (which sorts priority alphabetically and puts `null` due dates before real dates) or fetching all tasks to filter/sort in JavaScript.
- **Why:** Guarantees accurate server-side sorting, exact total counts, project-visibility isolation, and direct pipeline reuse for Module 08's CSV export (`queryAllFilteredTasks`) without loading full task sets into memory.

## Decision 12 — Independent Per-Task Bulk Processing & Formula-Safe Streaming CSV

- **Chose:** Validating `PATCH /api/tasks/bulk` with a Zod discriminated union on `action` (`status | assign | unassign | dueDate`), isolating each `taskId` inside its own `try/catch` calling existing single-task domain guards (`assertProjectAccess`, `applyTaskStatusTransition`, `assignUserToTaskDocument`), and streaming CSV rows (`src/utils/csv.ts`) with spreadsheet formula-prefix quoting (`=`, `+`, `-`, `@`).
- **Rejected:** Wrapping the batch in an all-or-nothing transaction/validation check that aborts the entire request when one task fails, or returning raw unescaped CSV values.
- **Why:** Directly fulfills Goal 7's requirement to report per-task successes and failure reasons without aborting legal changes, guarantees bulk mutations obey the exact same lifecycle and membership rules as single-task endpoints, and prevents CSV formula injection in spreadsheet clients.

## Decision 13 — UTC ISO-8601 Weekly Buckets & Project-Member Zero-Fill in Dashboard Aggregations

- **Chose:** Aligning JS UTC ISO-week window calculations (`getIsoWeekStart`, `formatIsoWeekKey`, `buildLastWeekBuckets`) with MongoDB `$dateToString: { format: '%G-W%V', date: '$completedAt' }` across an 8-week UTC window, and combining `TaskAssignment.aggregate` with `ProjectMember.distinct('user')` across `resolveVisibleProjectIds` to populate `byAssignee`.
- **Rejected:** Grouping completions in application memory over all task documents or returning only assignees with non-zero task counts from `TaskAssignment`.
- **Why:** Ensures headline metrics (`openTasks`, `overdueTasks`, `dueThisWeek`, `completedThisWeek`) and `weeklyCompletions` execute in MongoDB aggregations while preserving exact UTC ISO-8601 week alignment across year boundaries (e.g., `2025-12-29` -> `2026-W01`) and showing idle project members with `0` counts without leaking non-members.

## Decision 14 — Append-Only `HistoryEntry` Model, Shared Mutation Helpers & Unchanged-Field Filtering

- **Chose:** Implementing `history.service.ts` as an acyclic leaf service called by `project.service.ts` (for cascade unassignments) and `task.service.ts` (via shared `applyTaskFieldUpdates`, `applyTaskStatusTransition`, `assignUserToTaskDocument`, and `unassignUserFromTaskDocument` reused by `taskBulk.service.ts`), backed by schema-level immutability pre-hooks (`save`, `update*`, `findOneAnd*`, `delete*`, `replaceOne`) in addition to exposing zero update/delete HTTP routes.
- **Rejected:** Duplicating history logging logic inside `taskBulk.service.ts` or relying solely on controller-level hooks that would miss project-member removal cascades or direct Mongoose writes, and emitting no-op `field_change` entries when identical field values are re-submitted.
- **Why:** Guarantees single-task edits, bulk actions, blocking dependency updates, and member-removal cascades obey identical audit rules without circular module imports, keeps timelines accurate by skipping unchanged values, and enforces Goal 9 immutability across both the API and ODM layers.

## Decision 15 — Atomic Upsert Alert Sync & Due-Date Snapshot Invalidation

- **Chose:** Synchronizing overdue alerts on demand via `Alert.bulkWrite` (`$setOnInsert` on unique `{ task: 1, user: 1 }`) across active non-archived projects, paired with `Alert.deleteMany({ task })` inside `applyTaskFieldUpdates` when `dueDate` changes (plus `dueDateSnapshot` mismatch fallback during sync) and cleanup hooks on unassign/member-removal/task-delete.
- **Rejected:** Polling background cron jobs on free-tier instances or plain `Alert.create()` loops during request handling.
- **Why:** Concurrent `GET /api/alerts` and `GET /api/alerts/count` requests from the navbar badge and alerts view remain duplicate-safe without background workers, archived/completed tasks immediately stay hidden, and any single or bulk `dueDate` edit cleanly re-triggers previously dismissed alerts.

## Decision 16 — Idempotent Seed Script with Native Reset & Relative ISO-Week Offsets

- **Chose:** Exporting `seedDatabase({ reset })` from `src/seed.ts` with default idempotency (skipping if demo emails already exist), opt-in `--reset` clearing `HistoryEntry.collection.deleteMany({})` at the driver level while keeping Mongoose ODM immutability guards intact, and computing task `completedAt`/`dueDate` relative to `getIsoWeekStart(new Date())`.
- **Rejected:** Hardcoding calendar dates that go stale across weeks, blindly wiping existing data on default `npm run seed`, or weakening `HistoryEntry` schema guards for seed resets.
- **Why:** Re-running `npm run seed` on deploy restarts never duplicates users/projects, demo dashboards always display live `dueThisWeek`, `completedThisWeek`, and 8-week completion trend data regardless of when seeded, and `seedDatabase()` stays directly testable in Jest.
