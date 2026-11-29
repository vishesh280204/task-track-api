# Schema

> **Implementation status (Module 11):** Database connection pooling (`src/config/db.ts`), Mongoose error mapping (`src/middleware/errorHandler.ts`), and all 8 core domain collections — `users` (`User`), `projects` (`Project`), `projectmembers` (`ProjectMember`), `tasks` (`Task`), `taskassignments` (`TaskAssignment`), `taskdependencies` (`TaskDependency`), immutable `historyentries` (`HistoryEntry`), and `alerts` (`Alert`) — are implemented.

## Collections & Fields

### 1. `users` (`User`) — ✅ Implemented (Module 02)
- `_id`: `ObjectId` (PK)
- `name`: `String` (required, trimmed, min 2, max 80)
- `email`: `String` (required, unique index, lowercase, trimmed)
- `passwordHash`: `String` (required, `select: false`, hashed via `bcryptjs` pre-save hook)
- `role`: `String` (`"manager" | "member"`, default `"member"`)
- `createdAt`, `updatedAt`: `Date` (Mongoose `timestamps: true`)

### 2. `projects` (`Project`) — ✅ Implemented (Module 03)
- `_id`: `ObjectId` (PK)
- `key`: `String` (required, unique index, uppercase trimmed, `/^[A-Z][A-Z0-9]{1,9}$/`)
- `name`: `String` (required, trimmed, min 2, max 120)
- `description`: `String` (default `""`, trimmed, max 2000)
- `owner`: `ObjectId` (FK -> `User`, required)
- `archived`: `Boolean` (default `false`, indexed `{ archived: 1 }`)
- `createdAt`, `updatedAt`: `Date` (Mongoose `timestamps: true`)

### 3. `projectmembers` (`ProjectMember`) — ✅ Implemented (Module 03)
- `_id`: `ObjectId` (PK)
- `project`: `ObjectId` (FK -> `Project`, required)
- `user`: `ObjectId` (FK -> `User`, required)
- `joinedAt`: `Date` (default `Date.now`)
- Indexes: compound unique `{ project: 1, user: 1 }`, plus `{ user: 1 }`

### 4. `tasks` (`Task`) — ✅ Implemented (Modules 04–05)
- `_id`: `ObjectId` (PK)
- `project`: `ObjectId` (FK -> `Project`, required)
- `title`: `String` (required, trimmed, min 2, max 200)
- `description`: `String` (default `""`, trimmed, max 5000)
- `status`: `String` (`"Backlog" | "InProgress" | "InReview" | "Done" | "Blocked"`, default `"Backlog"`)
- `preBlockedStatus`: `String | null` (`"InProgress" | "InReview" | null`, default `null`)
- `priority`: `String` (`"Low" | "Medium" | "High" | "Critical"`, default `"Medium"`)
- `dueDate`: `Date | null` (default `null`)
- `completedAt`: `Date | null` (default `null`; set when entering `Done`, cleared on reopen to `Backlog`)
- `position`: `Number` (default `0`)
- `createdAt`, `updatedAt`: `Date` (Mongoose `timestamps: true`)
- Indexes: `{ project: 1, status: 1 }`, `{ dueDate: 1, status: 1 }`, `{ project: 1, position: 1, createdAt: -1 }`, `{ project: 1, updatedAt: -1 }`

### 5. `taskassignments` (`TaskAssignment`) — ✅ Implemented (Module 06)
- `_id`: `ObjectId` (PK)
- `task`: `ObjectId` (FK -> `Task`, required)
- `user`: `ObjectId` (FK -> `User`, required)
- `assignedAt`: `Date` (default `Date.now`)
- Indexes: compound unique `{ task: 1, user: 1 }`, plus `{ user: 1 }`

### 6. `taskdependencies` (`TaskDependency`) — ✅ Implemented (Module 04)
- `_id`: `ObjectId` (PK)
- `task`: `ObjectId` (FK -> `Task`, the blocked task, required)
- `blockedBy`: `ObjectId` (FK -> `Task`, the blocking task, required)
- Indexes: compound unique `{ task: 1, blockedBy: 1 }`, plus `{ blockedBy: 1 }`

### 7. `historyentries` (`HistoryEntry`) — ✅ Implemented (Module 10)
- `_id`: `ObjectId` (PK)
- `task`: `ObjectId` (FK -> `Task`, required, immutable)
- `user`: `ObjectId` (FK -> `User`, actor, required, immutable)
- `action`: `String` (`"created" | "status_change" | "field_change" | "assigned" | "unassigned" | "comment"`, immutable)
- `field`: `String | null` (immutable, default `null`)
- `oldValue`: `Mixed | null` (immutable, default `null`)
- `newValue`: `Mixed | null` (immutable, default `null`)
- `comment`: `String | null` (trimmed, max 2000, immutable, default `null`)
- `createdAt`: `Date` (immutable, no `updatedAt`)
- Index: `{ task: 1, createdAt: 1 }` plus schema `pre` hooks blocking non-new `save`, `update*`, `replaceOne`, `delete*`, and `findOneAnd*`

### 8. `alerts` (`Alert`) — ✅ Implemented (Module 11)
- `_id`: `ObjectId` (PK)
- `task`: `ObjectId` (FK -> `Task`, required)
- `user`: `ObjectId` (FK -> `User`, required)
- `dismissed`: `Boolean` (default `false`)
- `dueDateSnapshot`: `Date` (due date when alert was generated, required)
- `createdAt`: `Date` (default `Date.now`)
- Indexes: compound unique `{ task: 1, user: 1 }`, plus `{ user: 1, dismissed: 1 }`

## One-to-Many vs Many-to-Many Relationships

- **One-to-Many:**
  - `Project` -> `Task` (each task belongs to exactly one project)
  - `User` -> `Project` (project owner)
  - `Task` -> `HistoryEntry` (chronological immutable audit log)
  - `Task` -> `Alert` & `User` -> `Alert`
- **Many-to-Many (modeled via explicit join collections):**
  - `Project` <-> `User` via `ProjectMember`
  - `Task` <-> `User` via `TaskAssignment`
  - `Task` <-> `Task` (self-referential blocking graph) via `TaskDependency`

## Database Constraints vs Application Constraints

- **Enforced by MongoDB (indexes & schema):**
  - Unique `User.email`, unique `Project.key`, compound unique `(project, user)` on `ProjectMember`, `(task, user)` on `TaskAssignment`, `(task, blockedBy)` on `TaskDependency`, required fields and enum values. These must be atomic to prevent race-condition duplicates.
- **Enforced by Application Code (Express services):**
  - Legal status transition state machine (`Backlog -> InProgress -> InReview -> Done`, plus `Blocked` / `Done -> Backlog`).
  - Blocking check before moving a task to `Done` (cross-document lookup on `TaskDependency`).
  - Membership check when assigning users to tasks & cascading unassignment when removing a project member.
  - History immutability (no update or delete routes/service methods exposed).

## Deliberate Denormalisation

- `Task.preBlockedStatus`: Stored directly on `Task` rather than querying `HistoryEntry` on every unblock operation so unblocking is an O(1) atomic read/write.
- `Alert.dueDateSnapshot`: Copied onto the `Alert` document so due-date changes reliably invalidate prior dismissals.

## What Would Break First at 100x Data?

1. **Unbounded `HistoryEntry` growth:** Loading a long-lived task's complete timeline without pagination would slow down task detail reads; cursor pagination and archival would be needed.
2. **Global task search (`$regex` on title/description):** Regex scans degrade at 100x tasks without MongoDB text indexes or a dedicated search engine (e.g., Atlas Search).
3. **Inline dashboard aggregations:** Computing 8-week completion charts and assignee counts on every page load would benefit from cached or pre-aggregated rollups.
4. **On-demand alert generation:** Checking overdue tasks inline per request would need to shift to scheduled background workers.
