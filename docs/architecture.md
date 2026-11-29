# Architecture

## Moving Pieces and How They Talk

1. **Frontend SPA (`/frontend`, planned):** React 18 + Vite + TypeScript single-page application using Tailwind CSS, shadcn/ui, TanStack Query, and Zustand. Communicates with the backend exclusively via HTTPS REST JSON endpoints under `/api/*` using `Authorization: Bearer <token>` headers.
2. **Backend REST API (`/backend`, `task-track-api` — Modules 01–12 implemented, Backend Complete):** Node.js + Express + TypeScript server structured in layers:
   - `config/`: Zod environment variable validation (`env.ts`, including DB, CORS, and JWT secrets) and Mongoose connection management (`db.ts`)
   - `routes/`, `validators/`, & `controllers/`: HTTP routing, Zod request validation (`validateBody`, `validateParams`, `validateQuery`), and request/response handling (`/api/health`, `/api/auth/*`, `/api/alerts/*`, `/api/dashboard`, `/api/projects/*`, `/api/tasks/*`, `/api/users/*`)
   - `middleware/`: Security headers (`helmet`), CORS (`cors`), gzip compression (`compression`), HTTP logging (`morgan`), JWT authentication (`authenticate`), role enforcement (`requireRole`), 404 forwarding (`notFoundHandler`), and unified error formatting (`errorHandler`)
   - `services/` & `models/`: Business logic (`auth.service.ts`, `token.service.ts`, `project.service.ts`, `task.service.ts`, `taskLifecycle.service.ts`, `taskQuery.service.ts`, `taskBulk.service.ts`, `dashboard.service.ts`, `history.service.ts`, `alert.service.ts`), Mongoose schemas (`User.ts`, `Project.ts`, `ProjectMember.ts`, `Task.ts`, `TaskDependency.ts`, `TaskAssignment.ts`, `HistoryEntry.ts`, `Alert.ts`), and idempotent database seeder (`seed.ts`)
   - `utils/`: `AppError` operational error class, `asyncHandler` promise wrapper, and CSV serialization/escaping (`csv.ts`), plus Render blueprint (`render.yaml`)
3. **Database (MongoDB):** Managed via Mongoose ODM (`maxPoolSize: 10`, `serverSelectionTimeoutMS: 5000`). All state persistence, indexing, and aggregations run against MongoDB collections.

## Where Each Piece Runs

- **Development:** Local Node.js (`tsx watch src/server.ts`) for the API, Vite dev server for the React SPA, and local MongoDB or MongoDB Atlas. Integration tests run via Jest + Supertest against `createApp()` without binding fixed ports.
- **Production (target free-tier topology):**
  - Frontend static bundle on **Vercel**
  - Backend Express service on **Render**
  - Database on **MongoDB Atlas**

## Representative Request Path (End to End)

### Currently Implemented — `GET /api/auth/me` (Authenticated Profile Lookup)
1. Client sends `GET /api/auth/me` with `Authorization: Bearer <accessToken>`.
2. Express runs security/parsing middleware (`helmet`, `cors`, `compression`, `express.json`).
3. `authRoutes` executes `authenticate` (`src/middleware/auth.ts`), which extracts the Bearer token, calls `verifyAccessToken()` (`src/services/token.service.ts`) verifying signature and `type === 'access'`, and loads the live user record from MongoDB via `User.findById(payload.sub)`.
4. `authenticate` attaches `{ id, name, email, role }` to `req.user` (and downstream routes using `requireRole('manager')` reject non-managers with `403 FORBIDDEN`).
5. `auth.controller.ts#getMe` calls `authService.getCurrentUser(req.user.id)` and returns `200 OK` with `{ success: true, data: { user } }` (never exposing `passwordHash`).

### Currently Implemented — `PATCH /api/tasks/:id/status` (Move Task to Done)
1. Client sends `PATCH /api/tasks/:id/status` with `{ status: "Done" }` and `Authorization: Bearer <accessToken>`.
2. Express runs security/parsing middleware (`helmet`, `cors`, `compression`, `express.json`), then `authenticate`, `validateParams(taskIdParamSchema)`, and `validateBody(updateTaskStatusSchema)`.
3. `task.controller.ts#updateTaskStatus` invokes `taskService.transitionTaskStatus`, which verifies the caller belongs to the task's project (or is a manager) via `assertProjectAccess`.
4. `applyTaskStatusTransition` fetches `TaskDependency` blockers and calls `validateStatusTransition` (`src/services/taskLifecycle.service.ts`), verifying the task is in `InReview` and all blockers are `Done`.
5. On a legal move, MongoDB updates `status`, `preBlockedStatus`, and `completedAt` and appends an immutable `status_change` `HistoryEntry` via `recordHistoryEntry`, returning `200 OK` with updated `allowedTransitions` (`["Backlog"]`); on an illegal move or unfinished blocker, `AppError.badRequest` returns `400` explaining why without writing history.

## What We Decided Not to Build (and Why)

| Feature | Reason Excluded |
|---------|----------------|
| Real-time WebSockets | Not required by the 10 core goals; adds stateful connection complexity on free-tier hosting |
| Email overdue digest | Optional stretch goal; core requirement is in-app overdue alerts with badge and dismiss/reappear behavior |
| Drag-and-drop Kanban board | Optional stretch goal; structured list + legal-transition actions satisfy lifecycle rules faster and more reliably |
| Time tracking & custom fields | Optional stretch goals outside the 12-hour core scope |
| File attachments & OAuth | Outside specification (email/password login and text/metadata tasks specified) |
