# Architecture

## Moving Pieces and How They Talk

1. **Frontend SPA (`/frontend`, planned):** React 18 + Vite + TypeScript single-page application using Tailwind CSS, shadcn/ui, TanStack Query, and Zustand. Communicates with the backend exclusively via HTTPS REST JSON endpoints under `/api/*` using `Authorization: Bearer <token>` headers (added in Module 02).
2. **Backend REST API (`/backend`, `task-track-api` — Module 01 implemented):** Node.js + Express + TypeScript server structured in layers:
   - `config/`: Zod environment variable validation (`env.ts`) and Mongoose connection management (`db.ts`)
   - `routes/` & `controllers/`: HTTP routing and request/response handling
   - `middleware/`: Security headers (`helmet`), CORS (`cors`), gzip compression (`compression`), HTTP logging (`morgan`), 404 forwarding (`notFoundHandler`), and unified error formatting (`errorHandler`)
   - `services/` & `models/`: Business logic and Mongoose schemas (to be populated in Modules 02–11)
   - `utils/`: `AppError` operational error class and `asyncHandler` promise wrapper
3. **Database (MongoDB):** Managed via Mongoose ODM (`maxPoolSize: 10`, `serverSelectionTimeoutMS: 5000`). All state persistence, indexing, and aggregations run against MongoDB collections.

## Where Each Piece Runs

- **Development:** Local Node.js (`tsx watch src/server.ts`) for the API, Vite dev server for the React SPA, and local MongoDB or MongoDB Atlas. Integration tests run via Jest + Supertest against `createApp()` without binding fixed ports.
- **Production (target free-tier topology):**
  - Frontend static bundle on **Vercel**
  - Backend Express service on **Render**
  - Database on **MongoDB Atlas**

## Representative Request Path (End to End)

### Currently Implemented — `GET /api/health`
1. Client sends `GET /api/health`.
2. Express middleware chain runs in order: `helmet()` -> `cors()` -> `compression()` -> `morgan()` (non-test) -> `express.json()` -> `express.urlencoded()`.
3. `/api` router delegates `/health` to `healthRoutes` -> `health.controller.ts#getHealth`.
4. `getHealth` reads `env.NODE_ENV`, `process.uptime()`, and `getDatabaseStatus()` (mapping `mongoose.connection.readyState` 0–3 to `disconnected | connected | connecting | disconnecting`).
5. Controller responds `200 OK` with `{ success: true, data: { status: "ok", timestamp, uptime, environment, database: { status } } }`.
6. Unknown paths fall through to `notFoundHandler`, which constructs `AppError.notFound(...)` and passes it to `errorHandler`, returning `404` `{ success: false, error: { message, code: "NOT_FOUND" } }`.

### Target Domain Request Path (Planned — Module 05: Move Task to Done)
1. User clicks "Move to Done" -> React sends `PATCH /api/tasks/:id/status` with `{ status: "Done" }`.
2. Express validates JWT (`auth` middleware) and project membership (`roleGuard`).
3. Task lifecycle service verifies the current state is `InReview` and checks `TaskDependency` records to ensure no blocking task is unfinished.
4. On valid transition, MongoDB updates the task status and inserts an immutable `HistoryEntry`; on invalid move, `AppError.badRequest` returns `400` explaining why.

## What We Decided Not to Build (and Why)

| Feature | Reason Excluded |
|---------|----------------|
| Real-time WebSockets | Not required by the 10 core goals; adds stateful connection complexity on free-tier hosting |
| Email overdue digest | Optional stretch goal; core requirement is in-app overdue alerts with badge and dismiss/reappear behavior |
| Drag-and-drop Kanban board | Optional stretch goal; structured list + legal-transition actions satisfy lifecycle rules faster and more reliably |
| Time tracking & custom fields | Optional stretch goals outside the 12-hour core scope |
| File attachments & OAuth | Outside specification (email/password login and text/metadata tasks specified) |
