# CHAPTER 4 — SYSTEM DESIGN AND SOFTWARE ENGINEERING DOCUMENTATION

**Project Title:** CivicConnect — A Multilingual Civic Technology Platform for Municipal Governance
**Project Type:** Web Application (Multilingual Civic Technology / Municipal Governance Platform)
**Technology Stack:** Next.js 16 · React 19 · TypeScript 5 · Tailwind CSS 4 · i18next · Leaflet / OpenStreetMap · Node.js · Express 5 · PostgreSQL + PostGIS

---

> **Note on Diagrams**
> All diagrams in this chapter are provided in Mermaid syntax and use a plain black-and-white (greyscale) academic style. Each diagram can be rendered to an image using any Mermaid renderer (for example, a live online Mermaid editor) and inserted into the report. Figure numbers and captions follow the numbering pattern required for the project report.

> **Note on Terminology**
> Throughout this chapter, the term **"Complaint"** is used for a record created by a citizen to report a civic issue. The phrase **"Civic Issue"** is used only to describe the underlying problem itself (for example, a pothole, a broken streetlight, or an overflowing garbage bin). These two terms are not used interchangeably. The database table that stores complaints is named `reports`, and the corresponding API is `/api/reports`; the user-facing and documentation-facing term is "Complaint".

---

## TABLE OF CONTENTS

| Section | Title | Figure |
|---------|-------|--------|
| 4.1 | Context Diagram | FIGURE 4.1 |
| 4.2 | System Architecture | FIGURE 4.2 |
| 4.3 | Activity Diagram | FIGURE 4.3 |
| 4.4.1 | Citizen Use Case Diagram | FIGURE 4.4.1 |
| 4.4.2 | Administrator Use Case Diagram | FIGURE 4.4.2 |
| 4.5 | Methodology Diagram | FIGURE 4.5.1 |
| 4.6 | Implementation Status Summary | — |

---

# 4.1 CONTEXT DIAGRAM

## 4.1.1 Diagram

```mermaid
graph LR
    classDef actor fill:#ffffff,stroke:#000000,stroke-width:1.5px,color:#000000
    classDef system fill:#f0f0f0,stroke:#000000,stroke-width:2.5px,color:#000000
    classDef ext fill:#ffffff,stroke:#000000,stroke-width:1.5px,stroke-dasharray:5 3,color:#000000

    CITE["<b>Citizen</b><br/>(External Entity)"]:::actor
    GOV["<b>Ward Officer /<br/>Municipal Government</b><br/>(External Entity)"]:::actor
    ADM["<b>Administrator</b><br/>(External Entity)"]:::actor
    OSM["<b>OpenStreetMap /<br/>Nominatim Service</b><br/>(External Service)"]:::ext
    JIT["<b>Jitsi Meet</b><br/>(External Service)"]:::ext

    CC["<b>CIVICCONNECT</b><br/>────────────────────────────────<br/>Multilingual Civic Complaint<br/>Management System<br/>────────────────────────────────<br/>• Complaint registration & tracking<br/>• 7-stage complaint workflow<br/>• Category, priority & status control<br/>• Department assignment<br/>• Location & geospatial search<br/>• In-app notifications<br/>• Budget transparency<br/>• Analytics & reporting<br/>• English / Kannada interface"]:::system

    CITE -->|"Complaint details, category, description,<br/>evidence image, location, address text,<br/>ward number, comments, support votes,<br/>forum posts, feedback ratings"| CC
    CC -->|"Complaint ID, complaint status,<br/>status history, department assignment,<br/>notifications, budget figures, civic alerts,<br/>analytics summaries"| CITE

    GOV -->|"Complaint list for assigned ward,<br/>status updates, priority updates,<br/>department assignment, resolution details,<br/>after-resolution photograph"| CC
    CC -->|"Complaint queue, citizen details,<br/>location coordinates, complaint history"| GOV

    ADM -->|"Complaint management actions,<br/>verification decisions, user management,<br/>civic alert publishing, analytics queries"| CC
    CC -->|"Complaint information, citizen information,<br/>support statistics, feedback records,<br/>dashboard and chart data"| ADM

    CC <-->|"Coordinate lookup (reverse geocoding)<br/>and address search (forward geocoding)"| OSM
    CC <-->|"Map tile requests and video meeting rooms"| JIT
```

**FIGURE 4.1 CONTEXT DIAGRAM**

## 4.1.2 Explanation of the Context Diagram

The Context Diagram of CivicConnect provides a high-level representation of how the system interacts with its users and with the external services it depends upon. It shows the system as a single central unit and identifies every actor and every outside service that sends data into the system or receives data from it. The internal modules of the system are not shown at this level because the Context Diagram describes only the boundary of the system.

### What the Context Diagram Represents

The diagram places **CivicConnect** at the centre. Everything drawn outside the central box is external to the system. This is important because it clarifies the system boundary. Any data stored or processed inside the box is the responsibility of the system, and any data crossing the box boundary is an input to or an output from the system.

### What CivicConnect Does

CivicConnect is a web application that allows citizens to report civic issues to a municipal authority, follow the progress of those complaints, participate in ward-level community discussion, and view civic information such as budget figures and public alerts. It also allows administrators and ward-level government officers to review complaints, verify them, assign them to a department, change their priority, advance them through a defined workflow, record the resolution of a complaint with photographic proof, and view analytical summaries of complaint data. The interface is available in English and Kannada.

### External Entity 1 — Citizen

The citizen is the primary user of the system. A citizen supplies the following information into the system:

- Registration data — full name, email address, mobile number, password
- Complaint data — category, title, description, optional photograph, and an optional priority suggestion
- Location data — latitude and longitude obtained from the device, a point selected on the map, a location description, and a ward number
- Participation data — comments on complaints, support votes on complaints, community forum posts and replies, and a satisfaction rating with a written comment after a complaint is resolved

The system returns the following information to the citizen:

- An account record and a session token after registration, login, or residency verification
- A complaint identifier and the current status of the complaint after submission
- The complete status history of the complaint, showing each old status, new status, remark, the role of the person who made the change, and the time of the change
- The department to which the complaint has been assigned
- In-application notifications for every important event on the complaint
- Department-wise budget figures, active civic alerts, and community forum content

### External Entity 2 — Ward Officer / Municipal Government

A ward officer is a government user who is associated with a specific ward number. This role is present in the actual implementation: the `users` table defines the roles `citizen`, `government`, and `admin`, and the login endpoint accepts a `roleType` value of `government` in which the officer signs in using the ward number instead of an email address.

The ward officer supplies the following information into the system:

- Requests to view the list of complaints
- Status changes that move a complaint forward through the workflow
- Priority changes
- Department assignment and the name of the person to whom the complaint is assigned
- Resolution details, including a description of the work carried out and a photograph taken after the work is completed

The system returns the complaint queue, the citizen details associated with each complaint, and the stored location coordinates.

### External Entity 3 — Administrator

The administrator is the platform-level municipal administrator. The system returns complaint information, citizen information, support statistics, feedback records, and dashboard data to this actor. The administrator supplies complaint management actions, verification decisions, user management actions, civic alert publishing actions, and analytics queries. All analytics endpoints on the server are restricted to this role.

### External Entity 4 — OpenStreetMap / Nominatim Service

This is an external service that the system genuinely uses. Two distinct interactions take place:

1. **Reverse geocoding** — after the browser reports the citizen's coordinates, the system calls the Nominatim reverse endpoint to convert the latitude and longitude into a human-readable address description.
2. **Forward geocoding (address search)** — when a citizen types a place name, the system calls the Nominatim search endpoint to convert the typed text into coordinates.

Map tiles for the interactive map are also requested from the OpenStreetMap tile server. These requests are made directly from the browser, not through the CivicConnect server, but the resulting coordinates and address text are stored by the system and are therefore shown as a two-way flow.

### External Entity 5 — Jitsi Meet

The administrator dashboard can open a video verification meeting with a citizen. The implementation does not contain any native video or audio calling code. Instead, the `/video-call` page constructs a Jitsi Meet room URL from a room identifier and embeds the meeting in an `iframe`. The system therefore depends on this external service for the video verification feature.

### Services That Are NOT External Entities

For accuracy, the following are **not** shown as external entities because they are inside the system boundary or are not yet connected:

- **PostgreSQL and PostGIS** — the database is a component of CivicConnect, not an external actor.
- **The in-application notification system** — notifications are generated and stored by CivicConnect itself. They are delivered inside the application's user interface and are not sent through an external email or messaging provider. Placeholder environment variables for Twilio and SendGrid exist in `backend/.env.example`, but no code in the repository calls either service.
- **A moderator role** — the `users.role` column permits the value `moderator`, but no route, middleware rule, or interface grants this role any permission. It is therefore a planned role and is documented as such in Section 4.6.

### Summary of Inputs and Outputs

| Direction | From / To | Data |
|-----------|-----------|------|
| Input | Citizen | Registration data, complaint data, location data, comments, support votes, forum posts, feedback ratings |
| Input | Ward Officer | Status updates, priority updates, department assignment, assignee name, resolution description, after-photo |
| Input | Administrator | Verification decisions, user management actions, alert publishing actions, analytics queries |
| Bidirectional | OpenStreetMap / Nominatim | Coordinate-to-address conversion, address-to-coordinate conversion, map tile requests |
| Bidirectional | Jitsi Meet | Video meeting room creation and embedding |
| Output | Citizen | Session token, complaint identifier, complaint status, status history, assigned department, in-app notifications, budget figures, civic alerts |
| Output | Ward Officer | Complaint queue, citizen details, complaint location coordinates |
| Output | Administrator | Complaint and citizen information, support statistics, feedback records, dashboard and chart data |

---

# 4.2 SYSTEM ARCHITECTURE

## 4.2.1 Architecture Overview

CivicConnect follows a **layered architecture**. Each layer performs one type of responsibility, and a layer may only request services from the layer directly below it. This separation keeps the user interface independent of the storage engine, and allows the complaint workflow rules to be written in one place instead of being repeated in the interface.

The architecture is **not** a microservice architecture. The backend is a single Node.js process that mounts seven Express routers on one port. There is no message broker, no service registry, and no container per business capability. Stating this explicitly avoids an inaccurate description of the system.

The system also does not use artificial intelligence or machine learning. The priority suggestion described in Section 4.2.4 is a fixed keyword-matching rule set written by the developer, not a learned model.

The system currently operates in a **dual data path** state, which is an important and deliberate characteristic of this build:

- A **client-side data layer** in `frontend/lib/api.ts` stores and operates on data in the browser's `localStorage`. It supports the majority of screens so that the interface can be demonstrated without a running server.
- A **server REST data layer** handles the newer modules — citizen support votes, citizen feedback, in-application notifications, and all analytics endpoints — by making real HTTP calls to the Express backend.

The Next.js configuration in `frontend/next.config.ts` defines a rewrite rule that forwards every request beginning with `/api/` to the backend base URL (`NEXT_PUBLIC_API_URL`, default `http://localhost:5000`). This allows the client to use relative paths and avoids cross-origin problems in the browser.

The backend itself also operates in a **dual storage mode**. `backend/src/models/db.js` opens a PostgreSQL connection pool at start-up. If the connection test fails, or if any later query returns a connection-related error, the module sets an in-memory flag and all routers transparently begin serving data from a JavaScript object store that is seeded with demonstration data. The `GET /health` endpoint reports which mode is active, so the current mode is always observable.

## 4.2.2 Architecture Diagram

```mermaid
graph TD
    classDef layer fill:#fafafa,stroke:#000000,stroke-width:1.5px,color:#000000
    classDef sub fill:#ffffff,stroke:#666666,stroke-width:1px,color:#000000
    classDef ext fill:#ffffff,stroke:#000000,stroke-width:1.5px,stroke-dasharray:5 3,color:#000000
    classDef store fill:#f0f0f0,stroke:#000000,stroke-width:2px,color:#000000

    EXT["<b>EXTERNAL SERVICES</b>"]:::ext
    EXT1["OpenStreetMap<br/>Tile Server"]:::sub
    EXT2["Nominatim<br/>Reverse / Forward Geocoding"]:::sub
    EXT3["Jitsi Meet<br/>Video Verification Rooms"]:::sub

    P["<b>LAYER 1 — PRESENTATION LAYER</b><br/>Next.js 16 · React 19 · TypeScript 5 · Tailwind CSS 4"]:::layer
    P1["Citizen Interface<br/>(Home, Report, Complaints,<br/>Budget, Forum, Alerts, Hub)"]:::sub
    P2["Administrative Dashboard<br/>(KPI cards, charts, complaint<br/>management, user management)"]:::sub
    P3["Authentication Pages<br/>(Login, Register, OTP Verify,<br/>Profile Setup)"]:::sub
    P4["Complaint Submission<br/>Interface with Map"]:::sub
    P5["Complaint Tracking Interface<br/>(Status timeline, Feedback Form)"]:::sub
    P6["Map / Location Interface<br/>(Leaflet, Device Location,<br/>Nominatim address search)"]:::sub
    P7["Multilingual Interface<br/>(Language Switcher, i18next)"]:::sub
    P8["Notification Interface<br/>(Notification Dropdown)"]:::sub

    A["<b>LAYER 2 — CLIENT DATA ACCESS LAYER</b><br/>frontend/lib/api.ts"]:::layer
    A1["Prototype Data Layer<br/>(browser localStorage store,<br/>seeded demonstration data)"]:::sub
    A2["REST Data Layer<br/>(fetch + Bearer token,<br/>/api/* relative paths)"]:::sub
    A3["Next.js Rewrite Proxy<br/>(next.config.ts → backend:5000)"]:::sub

    B["<b>LAYER 3 — APPLICATION / BUSINESS LOGIC LAYER</b><br/>Node.js · Express 5 REST API"]:::layer
    B1["Authentication &<br/>Role Management<br/>(auth.js, authMiddleware.js)"]:::sub
    B2["Complaint Management<br/>(reports.js)"]:::sub
    B3["Category Management<br/>(fixed validated vocabulary)"]:::sub
    B4["Priority Management<br/>(rule-based suggestion +<br/>officer override)"]:::sub
    B5["Status Management<br/>(7-state workflow +<br/>transition matrix)"]:::sub
    B6["Department Assignment<br/>(category-to-department map<br/>+ manual override)"]:::sub
    B7["Notification Management<br/>(notificationService.js,<br/>notifications.js)"]:::sub
    B8["Analytics & Reporting<br/>(analytics.js — admin only)"]:::sub
    B9["Budget Transparency<br/>(budget.js)"]:::sub
    B10["Community Forum<br/>(forum.js)"]:::sub
    B11["Civic Alerts<br/>(alerts.js)"]:::sub

    G["<b>LAYER 4 — LOCATION / GEOSPATIAL LAYER</b>"]:::layer
    G1["Coordinate Capture<br/>(Device Geolocation API,<br/>map pin, manual entry)"]:::sub
    G2["Coordinate Validation<br/>(range and pairing checks)"]:::sub
    G3["Address Resolution<br/>(Nominatim reverse + search)"]:::sub
    G4["Spatial Storage<br/>(PostGIS GEOGRAPHY(POINT,4326)<br/>+ plain DECIMAL columns)"]:::sub
    G5["Proximity Search<br/>(Haversine in JS; ST_DWithin<br/>and trigonometric SQL in PostgreSQL)"]:::sub

    D["<b>LAYER 5 — DATA STORAGE LAYER</b>"]:::layer
    D1["<b>PostgreSQL + PostGIS</b><br/>Connection pool (pg)<br/>UUID primary keys · CHECK constraints<br/>B-tree and GIST indexes · updated_at triggers"]:::store
    D2["User & Role Data<br/>(users)"]:::sub
    D3["Complaint Data<br/>(reports)"]:::sub
    D4["Complaint Audit Data<br/>(report_status_history)"]:::sub
    D5["Participation Data<br/>(report_comments, report_likes)"]:::sub
    D6["Residency Data<br/>(residency_verifications)"]:::sub
    D7["Notification Data<br/>(notifications)"]:::sub
    D8["Feedback Data<br/>(feedback)"]:::sub
    D9["Civic Data<br/>(budget_items, forum_posts, alerts)"]:::sub
    D10["In-Memory Fallback Store<br/>(seeded when PostgreSQL is<br/>unavailable)"]:::sub

    EXT1 -.-> P6
    EXT2 <--> P6
    EXT3 <--> P2

    P1 --> A
    P2 --> A
    P3 --> A
    P4 --> A
    P5 --> A
    P6 --> A
    P7 --> P1
    P8 --> A

    A --> A1
    A --> A2
    A2 --> A3
    A3 -->|"HTTP · JSON over REST<br/>Port 5000"| B

    B --> G
    G --> D1
    B --> D1
    D1 -.->|"Fallback when the pool<br/>is unreachable"| D10
```

**FIGURE 4.2 SYSTEM ARCHITECTURE DIAGRAM**

## 4.2.3 Communication Between Layers

### How the Frontend Communicates with the Backend

The frontend and the backend communicate using **REST** over HTTP, with request and response bodies encoded in **JSON**. There is no GraphQL layer, no message queue, and no remote procedure call framework.

The chain of a server call is as follows:

1. A React component calls a function exported from `frontend/lib/api.ts`.
2. The function issues a `fetch` request to a **relative** path such as `/api/analytics/all` or `/api/reports/{id}/support`, attaching an `Authorization: Bearer <token>` header.
3. The Next.js server applies the rewrite rule declared in `frontend/next.config.ts` and forwards the request to `http://localhost:5000/api/...` (or to `NEXT_PUBLIC_API_URL` when it is set).
4. Express receives the request, runs it through the security middleware and the authentication middleware, and dispatches it to the matching router.
5. The router validates the request, applies the business rules, performs the database operation, and returns a JSON response.
6. The `fetch` call resolves, and the component updates the interface.

### How the Backend Communicates with the Database

The backend uses the `pg` (node-postgres) driver. `backend/src/models/db.js` creates a connection pool with a maximum of ten connections, a 30-second idle timeout, and a three-second connection timeout. Every route file does not create its own connection; all routes import the single shared `db` module and call `db.query(sqlText, parameters)`.

All SQL statements use **parameterised placeholders** (`$1`, `$2`, …), so user-supplied values are never concatenated into a SQL string. This prevents SQL injection.

The same `db.query` function is used in both storage modes. In PostgreSQL mode it forwards the statement to the pool. In in-memory mode it returns an empty result and the route applies the equivalent operation to the JavaScript store. This is why every route handler contains two parallel code paths.

### Cross-Origin and Security Controls

The backend enables the following middleware in `backend/src/index.js`:

| Middleware | Purpose |
|------------|---------|
| `helmet` | Sets standard security response headers |
| `cors` | Allows only the origin in `FRONTEND_URL` (default `http://localhost:3000`) and permits credentials |
| `express.json({ limit: '10mb' })` | Parses JSON bodies, with a 10 MB limit to allow base64 image evidence |
| `express.urlencoded` | Parses form-encoded bodies |
| `morgan('dev')` | Writes an HTTP request log to the console |
| Rate limiter on `POST /api/auth/request-otp` | Allows 3 requests per 15 minutes per IP address |
| 404 handler | Returns a JSON error for unknown routes |
| Global error handler | Returns a generic message in production and the real message in development |

## 4.2.4 Layer 1 — Presentation Layer

The presentation layer is the part of the system that the user sees and interacts with. It is built with Next.js 16, React 19, TypeScript 5, and Tailwind CSS 4. Every page is a client component, because the application is highly interactive and all data loading happens in the browser.

**Citizen Interface**
The citizen-facing screens cover the main citizen journey. The landing page (`app/page.tsx`) changes its content depending on whether the visitor is logged out, a citizen, a ward officer, or an administrator. Additional citizen screens exist for reporting an issue (`app/report/page.tsx`), tracking personal complaints (`app/complaints/page.tsx`), viewing budget transparency (`app/budget/page.tsx`), participating in the community forum (`app/forum/page.tsx`), reading civic alerts (`app/alerts/page.tsx`), and the citizen hub (`app/hub/page.tsx`).

**Administrative Dashboard**
The `AdminDashboard` component inside `app/page.tsx` is the administration module. It loads analytical data from the server, displays key performance indicator cards, renders complaint charts, lists all complaints in a table, opens a workflow dialog for an individual complaint, manages users, and can launch a video verification meeting.

**Authentication Pages**
`app/login/page.tsx` and `components/LoginForm.tsx` provide three sign-in paths, because the system recognises three working roles:

| Sign-in option | Identifier entered | Role resolved |
|----------------|-------------------|--------------|
| Citizen | Email address | `citizen` |
| Ward Officer | Ward number | `government` |
| Administrator | Email address | `admin` |

`components/ProfileSetup.tsx` collects the citizen's full name and default neighbourhood. The residency verification step is presented in the same authentication area.

**Complaint Submission Interface**
`components/ReportIssue.tsx` is the complaint form. It collects category, title, description, an evidence photograph, a map location, an address description, and a ward number. It also renders a list of the citizen's own recent complaints with their status and photographs.

**Complaint Tracking Interface**
`app/complaints/page.tsx` shows only the complaints belonging to the signed-in citizen. It provides a status filter tab group, a priority filter, a free-text search box that matches title, category, location, or complaint reference, a sort control for date or priority, per-status count badges, and a visual seven-step workflow timeline. The page re-reads the complaint list every twelve seconds so that status changes made by an officer appear without a manual refresh. `components/FeedbackForm.tsx` is displayed when a complaint reaches the RESOLVED state.

**Map / Location Interface**
The same component uses Leaflet with React-Leaflet, loaded dynamically with server-side rendering disabled so that the browser-only map library is never evaluated on the server. The map uses OpenStreetMap raster tiles. It renders markers for existing complaints and a draggable marker for the new complaint location.

**Multilingual Interface**
`components/LanguageSwitcher.tsx` allows the user to change the language at any time. `lib/i18n.ts` configures i18next with bundled English and Kannada resources, English as the default and fallback language, and only `en` and `kn` as supported languages. The active runtime resource set contains 12 namespaces and approximately 130 keys, and the English and Kannada key counts are identical, so no interface string is left untranslated.

**Notification Interface**
`components/NotificationDropdown.tsx` displays the unread count badge, the notification list with relative timestamps such as "5m ago", a mark-as-read action, a mark-all-as-read action, and a load-more control. The list is fetched when the dropdown first mounts and each time it is opened; the component does not run a background polling timer.

## 4.2.5 Layer 2 — Client Data Access Layer

This layer is the boundary between the interface and the data. It contains two distinct channels, and it is important to describe both honestly.

**Prototype Data Layer**
`frontend/lib/api.ts` opens with the statement that it replaces backend API calls with localStorage-based operations. It maintains a versioned in-browser store using keys of the form `cc_store_{name}`, seeds that store with demonstration users, complaints, status history, forum posts, alerts, and budget items on first load, and increments a stored counter to generate new identifiers. It provides asynchronous functions for login, registration, user listing and deletion, complaint listing, complaint creation, complaint detail retrieval, status history retrieval, nearby-complaint search, status update, priority update, complaint verification, comments, support votes, budget retrieval, forum posts, alerts, one-time-password actions, and citizen hub records for elections and volunteer programmes. Its session token is a Base64-encoded JSON payload rather than a cryptographically signed token, and its password comparison is plain-text because the seeded demonstration records store plain-text passwords. This channel exists so that the user interface can be demonstrated independently, and it is described in this report as prototype-stage data handling, not as the production security design.

**REST Data Layer**
A second group of functions in the same file performs genuine HTTP requests to the server. These are:

| Function | Endpoint | Method |
|----------|----------|--------|
| `likeIssueApi` | `/api/reports/{id}/support` | POST |
| `unsupportIssueApi` | `/api/reports/{id}/support` | DELETE |
| `getSupportInfo` | `/api/reports/{id}/support` | GET |
| `getFeedback` | `/api/reports/{id}/feedback` | GET |
| `submitFeedback` | `/api/reports/{id}/feedback` | POST |
| `getAllFeedback` | `/api/feedback` | GET |
| `getNotifications` | `/api/notifications` | GET |
| `getUnreadNotificationCount` | `/api/notifications/unread-count` | GET |
| `markNotificationAsRead` | `/api/notifications/{id}/read` | PATCH |
| `markAllNotificationsAsRead` | `/api/notifications/read-all` | PATCH |
| `getAnalyticsSummary` | `/api/analytics/summary` | GET |
| `getAnalyticsByCategory` | `/api/analytics/by-category` | GET |
| `getAnalyticsByStatus` | `/api/analytics/by-status` | GET |
| `getAnalyticsByPriority` | `/api/analytics/by-priority` | GET |
| `getAnalyticsByDepartment` | `/api/analytics/by-department` | GET |
| `getAnalyticsOverTime` | `/api/analytics/over-time` | GET |
| `getAnalyticsDashboardData` | `/api/analytics/all` | GET |

The frontend calls `GET /api/feedback` for the administrator's feedback list, but the backend does not implement a `/api/feedback` router. This is a known gap and is recorded in Section 4.6.

**Next.js Rewrite Proxy**
`frontend/next.config.ts` declares one rewrite: the source pattern `/api/:path*` is mapped to `{backendUrl}/api/:path*`. Without this rule a relative `/api/...` request would be handled by the Next.js server, which has no such route handlers, and every server call would return 404. The proxy also means the browser only ever talks to one origin.

## 4.2.6 Layer 3 — Application / Business Logic Layer

This layer is the Express 5 application. It contains the rules of the system. Each rule is written once, in JavaScript, and is therefore applied consistently regardless of which screen requests it.

**Authentication and Role Management**
`routes/auth.js` provides registration and login. Registration requires a full name, email address, mobile number, and password; it hashes the password with bcrypt using a cost factor of 12 and returns a signed JWT. Login accepts an `identifier`, a `password`, and a `roleType`. The role type decides both the query and the identifier meaning: a citizen is found by email with role `citizen`, a ward officer is found by ward number with role `government`, and an administrator is found by email with role `admin`. The returned token carries the user identifier, the role, and the verification flag. Duplicate email or mobile numbers are rejected with status 409.

`middleware/authMiddleware.js` provides four guards:

| Middleware | Function |
|------------|----------|
| `authMiddleware` | Requires an `Authorization: Bearer` header, verifies the JWT signature, and places the decoded payload in `req.user`. If signature verification fails, it attempts a Base64 decode and accepts the payload only if it contains both an identifier and a role. This fallback exists so that the prototype token is understood by the server. |
| `requireVerified` | Rejects the request unless `is_verified` is true. It is applied to forum post creation. |
| `requireAdmin` | Rejects the request unless the role is exactly `admin`. It is applied to alert creation and alert deletion. |
| `requireRole(roles)` | Rejects the request unless the role is in the supplied list. It is applied to the whole analytics router with `['admin']`, and to the complaint status, priority, and resolution endpoints with `['admin', 'government']`. |

The same file also provides the residency verification endpoints. `POST /api/auth/request-otp` generates a six-digit code, stores only its bcrypt hash together with a ten-minute expiry in `residency_verifications`, and is rate limited to three requests per fifteen minutes. `POST /api/auth/verify-otp` compares the submitted code against the stored hash, sets `users.is_verified` to true, marks the verification record as approved, and issues a fresh token. In the current build the generated code is written to the server console; no SMS gateway is called, so OTP delivery is complete in its logic but not in its delivery channel.

**Complaint Management**
`routes/reports.js` is the largest module. It implements complaint listing with filters, complaint detail retrieval, complaint creation, status update, priority update, resolution, comment listing and creation, citizen feedback, and citizen support votes.

**Category Management**
CivicConnect does not use a categories lookup table. Instead, the category vocabulary is a closed set of six values — `pothole`, `streetlight`, `water`, `sewage`, `garbage`, and `other` — and the system enforces it in three independent places:

1. A `CHECK` constraint on `reports.category` in the database schema.
2. A `VALID_CATEGORIES` array in `routes/analytics.js` used to initialise the analytics response with zero values.
3. A select list of six options in `components/ReportIssue.tsx`.

The consequence is that an administrator cannot add a new category through the user interface, because no create, update, or delete category endpoint exists. This is stated plainly here rather than described as a working category management screen.

**Priority Management**
Four priority levels are supported: `LOW`, `MEDIUM`, `HIGH`, and `CRITICAL`. The system computes a **rule-based default priority** at complaint creation time by examining the category, the title, and the description in lower case and matching them against three ordered groups of keywords:

| Order | Result | Example matching keywords |
|-------|--------|---------------------------|
| 1 | `CRITICAL` | emergency, life threatening, public safety, gas leak, live wire, open manhole, collapse, fatal |
| 2 | `HIGH` | major leak, pipe burst, pipeline burst, dangerous, accident, deep pothole, flooding, cave-in, severe; also any `sewage` complaint |
| 3 | `LOW` | minor, beautification, park bench, paint, gardening, cosmetic |
| 4 | `HIGH` | a `water` complaint whose text contains "leak" or "no water" |
| 5 | `MEDIUM` | default, when no rule matches |

A citizen cannot choose a priority. A user whose role is `admin` or `government` may supply a priority at creation time, and may change the priority of any complaint at a later point through `PATCH /api/reports/{id}/priority`. Every priority change is validated against the four permitted values, writes an audit entry into `report_status_history` with a remark of the form "Priority changed from X to Y", and raises a `PRIORITY_CHANGED` notification to the citizen.

This is a deterministic keyword rule set written by the developer. It is not a machine-learning classifier and the system makes no accuracy claim about it.

**Status Management**
A complaint moves through seven statuses. The system stores an explicit transition matrix in both `routes/reports.js` and `lib/api.ts`, and rejects any change that is not listed:

| Current status | Permitted next status |
|----------------|-----------------------|
| `SUBMITTED` | `UNDER_REVIEW` |
| `UNDER_REVIEW` | `VERIFIED`, `REJECTED` |
| `VERIFIED` | `ASSIGNED` |
| `ASSIGNED` | `IN_PROGRESS` |
| `IN_PROGRESS` | `RESOLVED` |
| `RESOLVED` | `UNDER_REVIEW`, `IN_PROGRESS` (reopening when the problem persists) |
| `REJECTED` | `UNDER_REVIEW` (appeal or administrative correction) |

Two additional rules apply when a complaint is moved to `RESOLVED`: an after-photograph URL is mandatory and must use the `http` or `https` protocol, and a resolution description of at most 2000 characters is accepted, with script tags rejected. The status description is stored in a dedicated `resolution_description` column, separate from the audit remarks, and `resolved_at` and `resolved_by` are stamped automatically.

A normalisation helper maps the legacy value `PENDING` to `SUBMITTED` and upper-cases all status values, so older records continue to work after the workflow was upgraded from four states to seven by migration `001_advanced_complaint_workflow.sql`.

**Department Assignment**
CivicConnect recognises ten municipal departments: Roads & Infrastructure, Waste Management, Water Supply, Drainage & Sewage, Electricity, Public Health, Parks & Recreation, Public Safety, Traffic Management, and Other.

At complaint creation the system proposes a department from a category-to-department map:

| Complaint category | Proposed department |
|--------------------|---------------------|
| `pothole` | Roads & Infrastructure |
| `streetlight` | Electricity |
| `water` | Water Supply |
| `sewage` | Drainage & Sewage |
| `garbage` | Waste Management |
| `other` | Other |

An administrator or ward officer may override the proposed value at any later point by sending a `department` value with the status update. The value is validated against the list of ten permitted departments, and an empty value is accepted so that the field remains optional. Because the automatic map covers only six of the ten departments, the remaining four — Public Health, Parks & Recreation, Public Safety, and Traffic Management — can only be selected by manual assignment. Complaints with no department are shown as "Unassigned" in the analytics endpoint.

**Notification Management**
`services/notificationService.js` generates in-application notifications. Ten notification types are defined and are enforced by a `CHECK` constraint on the `notifications` table:

| Type | Triggered when |
|------|----------------|
| `COMPLAINT_SUBMITTED` | A citizen successfully submits a complaint |
| `COMPLAINT_VERIFIED` | The workflow moves from `UNDER_REVIEW` to `VERIFIED` |
| `COMPLAINT_REJECTED` | The workflow moves from `UNDER_REVIEW` to `REJECTED` |
| `DEPARTMENT_ASSIGNED` | A department is set while moving to `ASSIGNED` |
| `PRIORITY_CHANGED` | An officer changes the priority |
| `STATUS_CHANGED` | Any other valid status change |
| `IN_PROGRESS` | The workflow moves from `ASSIGNED` to `IN_PROGRESS` |
| `COMPLAINT_RESOLVED` | The complaint is resolved |
| `ADMIN_REMARK` | An officer supplies a remark with a status change |
| `FEEDBACK_SUBMITTED` | A citizen rates a resolved complaint |

The service applies two safeguards. First, it performs a **duplicate check** that refuses to create a second notification of the same type for the same complaint and the same citizen within a five-minute window. Second, it **never throws**; a failure is logged and the main complaint operation still succeeds, so a notification fault cannot cause a complaint to be lost. Message text is generated from a title-and-message template pair and refers to the complaint using the reference form `CC{id}`.

`routes/notifications.js` serves the citizen's own notifications only. It supports pagination, an unread-only filter, a separate unread count endpoint, mark-one-as-read, and mark-all-as-read. Every query is scoped by the authenticated user identifier, so one citizen cannot read another citizen's notifications.

**Analytics and Reporting**
`routes/analytics.js` is mounted behind `authMiddleware` and `requireRole(['admin'])`, so every route in the file rejects anonymous callers with 401 and non-admin callers with 403. It provides:

| Endpoint | Returns |
|----------|---------|
| `/summary` | Total, active, resolved, rejected and critical complaint counts; resolution rate percentage; average resolution time in hours; total support votes; number of complaints with at least one vote; average feedback rating; feedback count |
| `/by-category` | Complaint counts grouped by the six categories, pre-initialised to zero |
| `/by-status` | Complaint counts grouped by the seven statuses |
| `/by-priority` | Complaint counts grouped by the four priorities |
| `/by-department` | Complaint counts grouped by department, sorted descending, with `Unassigned` used for empty values |
| `/over-time` | Complaint counts over time, with the granularity chosen automatically from the data span — daily up to 14 days, weekly up to 90 days, monthly beyond that — or overridden by a query parameter |
| `/top-supported` | The most-supported complaints, limited to between 1 and 50 |
| `/feedback` | Feedback count, average rating, percentage of citizens who confirmed resolution, and a rating distribution from 1 to 5 |
| `/all` | All of the above in a single response, using parallel queries, to reduce round trips |

In PostgreSQL mode the aggregates are computed by the database using `GROUP BY`, `COUNT(*) FILTER`, and `AVG`, so the server never transfers the full complaint table to the application. `DATE_TRUNC` and `TO_CHAR` produce the time-series buckets. In in-memory mode the same values are computed in JavaScript.

**Budget Transparency**
`routes/budget.js` exposes read-only endpoints: `GET /api/budget` filtered by fiscal year and optionally by department, `GET /api/budget/summary` which groups by department and returns a utilisation percentage with `NULLIF` guarding against division by zero, and `GET /api/budget/years` which lists the available fiscal years. The server implements no create, update, or delete operation for budget items.

**Community Forum**
`routes/forum.js` returns top-level posts filtered by ward, ordered with pinned posts first and including a reply count computed by a correlated subquery. It returns the replies of a post, creates a new post or reply — which requires both authentication and verified residency — and increments the upvote count of a post. No endpoint exists to delete a post or to pin one, so the pinned flag can only be set directly in the database.

**Civic Alerts**
`routes/alerts.js` returns active, unexpired alerts, optionally filtered by ward, ordered by severity. An administrator may create an alert with English and Kannada titles and bodies, an alert type, a severity, an array of target ward numbers, and an expiry timestamp. Deleting an alert performs a soft deactivation by setting `is_active` to false.

## 4.2.7 Layer 4 — Location / Geospatial Layer

**Coordinate Capture**
Three methods are implemented, and all three feed the same two fields.

1. **Current location detection** — the browser Geolocation API is called through `navigator.geolocation.getCurrentPosition`. If the browser does not support it, or if permission is refused, the interface displays a message asking the citizen to select a point on the map instead.
2. **Map-based selection** — the citizen clicks on the Leaflet map, and a marker is placed at the clicked coordinate. A `useMapEvents` hook registers the click handler.
3. **Manual entry** — the citizen types a location description and selects a ward number. Coordinates are then optional, and the backend accepts a complaint with no coordinates at all.

**Coordinate Validation**
`validateCoordinates` in `routes/reports.js` applies four checks: latitude and longitude must be supplied together, both must parse as finite numbers, latitude must fall between −90 and 90, and longitude must fall between −180 and 180. Missing coordinates are treated as valid because location is an optional field. The same ranges are re-enforced by `CHECK` constraints on the database columns, so validation exists at both the API boundary and the storage boundary.

**Address Resolution**
Two Nominatim calls are made from the browser. Reverse geocoding converts the device coordinates into a readable address string. Forward geocoding converts a typed place name into coordinates, which allows a citizen who cannot use the device location to search for a location by name. Both calls pass a contact email as the `email` parameter, which is the identifier the OpenStreetMap project requests from applications.

**Spatial Storage**
Location is stored in two independent forms so that the application can run with or without the PostGIS extension:

| Column | Type | Purpose |
|--------|------|---------|
| `location` | `GEOGRAPHY(POINT, 4326)` | The PostGIS spatial point, with a GIST index for spatial queries |
| `latitude` | `DECIMAL(10, 7)` | Plain numeric latitude, with a range `CHECK` and part of a composite B-tree index |
| `longitude` | `DECIMAL(10, 7)` | Plain numeric longitude |
| `address_text` | `VARCHAR(500)` | The human-readable location description |

Both column pairs are always written together when coordinates are supplied. If the PostGIS insert fails because the extension is absent, the route catches the error and retries the insert using only the plain columns. Read queries follow the same pattern: they prefer `latitude` and `longitude` and fall back to deriving the values from the PostGIS column with `ST_Y` and `ST_X`. Migration `003_location_plain_columns.sql` also backfills the plain columns from the PostGIS column when the extension is detected, and silently skips the backfill when it is not.

**Proximity Search**
`GET /api/reports/nearby` accepts a latitude, a longitude, and a radius in metres that defaults to 2000, and returns at most 50 complaints ordered by distance. In in-memory mode the Haversine great-circle formula is evaluated in JavaScript with an Earth radius of 6 371 000 metres. In PostgreSQL mode the distance is computed with the standard spherical trigonometric expression when the plain columns are present, and with `ST_Distance` against a point built by `ST_GeogFromText` when only the PostGIS column is present; the `WHERE` clause combines a numeric radius test with `ST_DWithin`. Results are returned with a `distance_m` value for each complaint. The route is public, but signed-out visitors receive an approximate location only: coordinates rounded to 3 decimals (about 110 metres) and no address text. For them the distance and the radius test are both measured to the rounded point (in PostgreSQL a `rounded_point` built from `ROUND(ST_Y(...), 3)` and `ROUND(ST_X(...), 3)`), so repeated queries cannot be used to work out the exact position. Signed-in users receive exact coordinates and the address. The same rule applies to `GET /api/reports` and `GET /api/reports/:id`, which add `location_approximate: true` to what a signed-out visitor receives. `GET /api/reports/stats` is not public: it requires the `analytics.view` permission.

## 4.2.8 Layer 5 — Data Storage Layer

The storage layer is PostgreSQL with the PostGIS and `uuid-ossp` extensions. Every table uses a UUID primary key generated by `uuid_generate_v4()`, so identifiers are never sequential and cannot be guessed. The schema is defined in `database/schema.sql` and extended by eight numbered migration files.

### Table Inventory

| Table | Purpose | Used by the application? |
|-------|---------|------------------------|
| `users` | Citizen, ward officer, and administrator accounts, with role, ward number, preferred language, and verification flag | Yes |
| `reports` | The complaint records themselves, with category, title, description, location, status, priority, department, votes, and resolution fields | Yes |
| `report_status_history` | The audit trail of every status change, including priority changes, with old status, new status, remark, the person who made the change, their role, and the time | Yes |
| `report_comments` | Comments posted by users on a complaint | Yes |
| `report_likes` | One support vote per citizen per complaint, enforced by a composite primary key | Yes |
| `notifications` | In-application notifications with type, title, message, and read state | Yes |
| `feedback` | Citizen satisfaction rating, comment, and resolution confirmation, one per citizen per complaint, enforced by a unique constraint | Yes |
| `residency_verifications` | OTP hash, method, expiry, document URL, and review status for residency verification | Yes |
| `budget_items` | Department and category-wise allocation and expenditure per fiscal year | Yes |
| `forum_posts` | Community forum posts and their replies through a self-referencing `parent_id` | Yes |
| `alerts` | Bilingual civic alerts with type, severity, target wards, and expiry | Yes |
| `government_entities` | Government departments with their jurisdiction type and value | **No** — the table is created by the schema but no route reads or writes it |

### Data Integrity Rules

- **Category** — restricted to six values by a `CHECK` constraint.
- **Status** — restricted to seven values by a `CHECK` constraint.
- **Priority** — restricted to four values by a `CHECK` constraint, with `MEDIUM` as the default.
- **Role** — restricted to `citizen`, `admin`, `moderator`, or `government` by a `CHECK` constraint.
- **Preferred language** — restricted to `en` or `kn` by a `CHECK` constraint.
- **Coordinates** — range-checked on both the spatial and the plain columns.
- **Rating** — restricted to the range 1 to 5.
- **Support vote** — a citizen can support a complaint only once, enforced by the primary key and by an `ON CONFLICT DO NOTHING` insert that returns no row on a duplicate.
- **Feedback** — a citizen can rate a complaint only once, enforced by a unique constraint; feedback is accepted only from the complainant and only after the complaint is `RESOLVED`.
- **Referential actions** — deleting a complaint cascades to its status history, comments, support votes, and feedback; deleting a user cascades to their notifications and support votes but sets the complaint author to null so that complaint records are not lost.

### Indexes and Performance

| Index | Table and columns | Reason |
|-------|-------------------|--------|
| `idx_reports_location` | `reports` using GIST on `location` | Fast spatial and proximity queries |
| `idx_reports_lat_lng` | `reports (latitude, longitude)` | Bounding-box queries where PostGIS is unavailable |
| `idx_reports_status`, `idx_reports_priority`, `idx_reports_category`, `idx_reports_ward` | `reports` | Every list screen filters on these columns |
| `idx_status_history_report`, `idx_status_history_changed_at` | `report_status_history` | Timeline retrieval for one complaint, and newest-first audit queries |
| `idx_feedback_report`, `idx_feedback_user`, `idx_feedback_created_at` | `feedback` | Citizen's own feedback and analytics aggregation |
| `idx_notifications_user`, `idx_notifications_report`, `idx_notifications_user_read` | `notifications` | Notification list, unread badge, and per-complaint lookup |
| `idx_forum_ward`, `idx_forum_parent` | `forum_posts` | Ward filtering and reply threads |
| `idx_budget_year` | `budget_items` | Fiscal-year filtering |

A `BEFORE UPDATE` trigger on `users`, `reports`, and `forum_posts` sets `updated_at` to the current time, so the application never has to set that column by hand.

### In-Memory Fallback Store

`backend/src/models/db.js` contains a complete JavaScript seed: three demonstration accounts (a citizen, a ward officer for ward 73, and an administrator), six seeded complaints, seven status history entries, six budget rows, and two civic alerts with Kannada text. If the PostgreSQL pool cannot be reached at start-up, or if a query later fails with a connection error such as `ECONNREFUSED`, `ENOTFOUND`, or `57P03`, the module switches to this store and every route begins serving from it. This guarantees that the application is demonstrable without a database, and the active mode is reported by `GET /health`. Because it is demonstration data, the persistence guarantees of the production configuration apply only in PostgreSQL mode.

## 4.2.9 External Services Summary

| Service | Purpose | Integration method | Status |
|---------|---------|--------------------|--------|
| OpenStreetMap tile server | Renders the background map tiles of the Leaflet map | Direct tile requests from the browser | Implemented |
| Nominatim (OpenStreetMap) | Reverse geocoding of coordinates to an address; forward search of an address to coordinates | HTTPS `fetch` from the browser | Implemented |
| Jitsi Meet | Video verification meeting between an administrator and a citizen | Room URL embedded in an `iframe` | Implemented |
| Browser Geolocation API | Detects the citizen's current coordinates | W3C standard browser API | Implemented |
| Twilio (SMS) | Intended delivery channel for residency OTP codes | Environment variables only; no code calls the service | **Planned** |
| SendGrid (email) | Intended delivery channel for email notifications | Environment variables only; no code calls the service | **Planned** |

---

# 4.3 ACTIVITY DIAGRAM

## 4.3.1 Diagram

```mermaid
graph TD
    classDef start fill:#000000,stroke:#000000,color:#ffffff,stroke-width:1.5px
    classDef proc fill:#ffffff,stroke:#000000,stroke-width:1.5px,color:#000000
    classDef dec fill:#f0f0f0,stroke:#000000,stroke-width:1.5px,color:#000000
    classDef data fill:#ffffff,stroke:#000000,stroke-width:1.5px,stroke-dasharray:4 2,color:#000000
    classDef admin fill:#f5f5f5,stroke:#000000,stroke-width:1.5px,color:#000000

    S([START]):::start
    OPEN["Open the CivicConnect<br/>web application"]:::proc
    HAVE{Existing<br/>account?}:::dec
    REG["Register as a Citizen<br/>(name, email, mobile,<br/>password, ward)"]:::proc
    OTP["Request OTP and<br/>verify residency"]:::proc
    VER{Residency<br/>verified?}:::dec
    LOGIN["Sign in — Citizen by email,<br/>Ward Officer by ward number,<br/>Administrator by email"]:::proc
    AUTH{Token valid<br/>and role<br/>identified?}:::dec
    ROLE{Role<br/>identified}:::dec
    REJECT(["Return an error message:<br/>invalid credentials or<br/>access not permitted"]):::start

    CDASH["Citizen Dashboard<br/>(complaint counts, quick links,<br/>notification badge)"]:::proc
    CHOICE{Submit a new<br/>complaint or<br/>view own complaints?}:::dec
    FORM["Select complaint category from<br/>six permitted categories and<br/>enter title and description"]:::proc
    LOC{Method of<br/>location entry}:::dec
    L1["Detect current location using<br/>the device, then reverse-geocode<br/>the coordinates to an address"]:::proc
    L2["Click on the map to place<br/>a pin, or search for a place<br/>name using forward geocoding"]:::proc
    L3["Type a location description<br/>and select a ward number<br/>(coordinates optional)"]:::proc
    VAL["Validate category, coordinates range,<br/>ward, and required text fields"]:::data
    SUBMIT["Submit the complaint"]:::proc
    PRIO["Compute rule-based default priority<br/>and propose a department from<br/>the category"]:::data
    SAVE[("INSERT into reports, INSERT into<br/>report_status_history,<br/>generate complaint identifier")]:::data
    NOTIF1["Create COMPLAINT_SUBMITTED<br/>notification for the citizen"]:::data
    CONFIRM["Display the complaint identifier<br/>and the SUBMITTED status"]:::proc
    TRACK["Track complaint status and<br/>view the status history timeline"]:::proc
    FILTER["Filter by status, priority,<br/>or search by text"]:::proc
    UPVOTE["Add or remove a support vote<br/>(once per citizen, allowed only from<br/>the VERIFIED stage onwards)"]:::proc
    COMMENT["Post a comment on<br/>the complaint"]:::proc
    RESOLVED{Complaint status<br/>is RESOLVED?}:::dec
    RATE["Rate the resolution from 1 to 5,<br/>confirm resolution, and add<br/>an optional written comment"]:::proc
    CLOGOUT["Sign out"]:::proc

    ADASH["Administrator / Ward Officer Dashboard<br/>(KPI cards, charts, complaint table,<br/>user list)"]:::admin
    AVIEW["View and search the complaint list;<br/>filter by status, priority,<br/>department, ward, or support"]:::admin
    ADETAIL["Open one complaint and review<br/>its details, location, history,<br/>and citizen information"]:::admin
    AACT{Action to<br/>perform}:::dec
    AVER["Verify the complaint<br/>(VERIFIED or REJECTED)"]:::admin
    AASSIGN["Assign a department from the ten<br/>permitted departments and<br/>name the assigned officer"]:::admin
    APRIO["Change the priority<br/>(LOW / MEDIUM / HIGH / CRITICAL)"]:::admin
    ASTATUS["Move the complaint to the next<br/>permitted status with a remark"]:::admin
    ARESOLVE["Record the resolution:<br/>after-photograph URL and<br/>resolution description"]:::admin
    AHIST[("Write the audit entry into<br/>report_status_history")]:::data
    ANOTIF["Create the matching notification<br/>for the complainant"]:::data
    AUSER["Manage user accounts"]:::admin
    AALERT["Publish or deactivate<br/>a bilingual civic alert"]:::admin
    AANALYTICS["Review analytical summaries,<br/>charts, and feedback statistics"]:::admin
    ALOGOUT["Sign out"]:::proc

    E([END]):::start

    S --> OPEN --> HAVE
    HAVE -- "No" --> REG --> OTP --> VER
    VER -- "No" --> REJECT
    VER -- "Yes" --> ROLE
    HAVE -- "Yes" --> LOGIN --> AUTH
    AUTH -- "No" --> REJECT
    AUTH -- "Yes" --> ROLE
    ROLE -- "Rejected or expired" --> REJECT
    ROLE -- "Citizen" --> CDASH --> CHOICE
    ROLE -- "Administrator or Ward Officer" --> ADASH

    CHOICE -- "Submit a new complaint" --> FORM --> LOC
    CHOICE -- "View my complaints" --> TRACK
    LOC -- "Current location" --> L1 --> VAL
    LOC -- "Map or place search" --> L2 --> VAL
    LOC -- "Manual description" --> L3 --> VAL
    VAL -- "Invalid" --> FORM
    VAL -- "Valid" --> SUBMIT --> PRIO --> SAVE --> NOTIF1 --> CONFIRM --> TRACK
    TRACK --> FILTER --> UPVOTE --> COMMENT --> RESOLVED
    RESOLVED -- "Yes" --> RATE --> CLOGOUT
    RESOLVED -- "No" --> CLOGOUT
    CLOGOUT --> E

    ADASH --> AVIEW --> ADETAIL --> AACT
    AACT -- "Verify or reject" --> AVER
    AACT -- "Assign department" --> AASSIGN
    AACT -- "Change priority" --> APRIO
    AACT -- "Update status" --> ASTATUS
    AACT -- "Record resolution" --> ARESOLVE
    AVER --> AHIST
    AASSIGN --> AHIST
    APRIO --> AHIST
    ASTATUS --> AHIST
    ARESOLVE --> AHIST
    AHIST --> ANOTIF --> ADASH
    ADASH --> AUSER --> ADASH
    ADASH --> AALERT --> ADASH
    ADASH --> AANALYTICS --> ALOGOUT --> E
```

**FIGURE 4.3 ACTIVITY DIAGRAM**

## 4.3.2 Explanation of the Activity Diagram

The Activity Diagram represents the complete workflow of CivicConnect from the moment a user opens the application until the session ends. The workflow begins with a common entry path and then separates into two branches according to the role of the authenticated user. This separation is necessary because a citizen and an administrator perform entirely different activities after signing in.

### Step 1: Start

The process begins when a user opens the CivicConnect web application in a browser. No server communication is required at this point; the Next.js front end is served and the interface is rendered.

### Step 2: Open CivicConnect

The application displays its landing page. If no session token is present, the page renders a public landing page that introduces the platform and provides links to the reporting, budget, forum, and alerts screens. If a valid session token is present, the page renders the dashboard for the recorded role.

### Step 3: Login / Register

A new user selects the registration option and supplies a full name, email address, mobile number, password, and ward number. An existing user selects one of three sign-in options, because CivicConnect recognises three working roles: a citizen signs in with an email address, a ward officer signs in with a ward number, and an administrator signs in with an email address.

### Step 4: Validate User

The system validates the submitted details. The password is compared against the stored hash using bcrypt. Registration rejects a duplicate email address or mobile number with a conflict response. Login rejects an unknown identifier or an incorrect password with an unauthorised response. For a citizen, the system also offers a residency verification step in which a six-digit code is requested for the registered mobile number, stored only as a bcrypt hash with a ten-minute expiry, and then compared against the submitted code. The OTP endpoint is rate limited to three requests per fifteen minutes per IP address to prevent abuse.

### Step 5: Identify Role

On successful validation the system issues a session token that carries the user identifier, the role, and the verification flag. Every later request carries this token in the `Authorization: Bearer` header. The role stored in the token is what the server uses to decide which operations are permitted, so the role is identified once and reused for the whole session. If the token is missing, malformed, or expired, or if the role is not permitted to perform the requested operation, the system stops the workflow and displays an error message.

### Step 6: Citizen Dashboard

The citizen branch begins. The dashboard presents the citizen's own complaint summary, quick links to the reporting, tracking, budget, forum, and alerts screens, and the unread notification count.

### Step 7: Submit Complaint / View Complaints

The citizen chooses between two activities. The tracking path is described first in the diagram, and the submission path is described in the following steps.

### Step 8: Select Category

The citizen selects one of the six permitted complaint categories: Pothole, Broken Streetlight, Water Supply Issue, Sewage / Drainage, Garbage / Waste, or Other. The list is fixed by the system; no administrator screen adds or removes a category.

### Step 9: Set Complaint Details

The citizen enters a short title and a longer description of the civic issue. The description is used for two purposes: it is displayed to the department that receives the complaint, and it is examined by the priority rule set described in Step 10.

### Step 10: Set Priority

Priority is not chosen directly by the citizen. The system examines the category, the title, and the description against an ordered set of keyword rules and assigns `CRITICAL`, `HIGH`, `MEDIUM`, or `LOW` as a default. Only a user whose role is `admin` or `government` may override this value, either at creation time or later through the priority update endpoint. Every override writes an audit entry and raises a notification for the citizen.

### Step 11: Add Location

The citizen supplies the location of the civic issue using one of three methods. **Current location** asks the browser for the device coordinates and then converts them into a readable address by calling the Nominatim reverse geocoding service. **Map selection** places a pin at the point the citizen clicks on the Leaflet map, and the citizen may alternatively type a place name which is converted into coordinates by the Nominatim search service. **Manual entry** allows the citizen to type a location description and choose a ward number, in which case coordinates may be left empty.

### Step 12: Validate Details

The system validates the submission before storing it. The category must be one of the six permitted values. If coordinates are supplied, latitude and longitude must both be present, both must be numeric, latitude must be between −90 and 90, and longitude must be between −180 and 180. A title and a category are mandatory. If validation fails, the citizen is returned to the form with an error message.

### Step 13: Submit Complaint

The citizen confirms the submission. The interface sends a single `POST` request to `/api/reports`.

### Step 14: Generate Complaint ID

The database generates a UUID primary key for the complaint, which becomes the complaint identifier used throughout the system. In demonstration mode the identifier is a sequential integer drawn from a stored counter. Notification messages refer to the complaint using the short reference form `CC{id}`.

### Step 15: Complaint Stored in Database

The system writes the complaint into the `reports` table with status `SUBMITTED`. When coordinates were supplied, both the plain `latitude` and `longitude` columns and the PostGIS `location` column are written; if PostGIS is unavailable the insert is retried using only the plain columns. The system also writes a first entry into `report_status_history` recording the initial status, the remark "Complaint submitted by citizen", the citizen's name, and the role `citizen`. Finally, the system proposes a department from the category-to-department map, which an officer may later override.

### Step 16: Receive Updates

The system creates a `COMPLAINT_SUBMITTED` notification for the citizen. Subsequently, every status change, department assignment, priority change, officer remark, and resolution creates its own notification. Duplicate notifications of the same type for the same complaint are suppressed within a five-minute window, and a notification failure never prevents the underlying complaint operation from completing. The citizen sees these notifications in the notification dropdown, which refreshes when it is opened.

### Step 17: Track Complaint Status

The complaint tracking screen shows only the complaints belonging to the signed-in citizen. It displays the current status as a coloured badge, the full status history as a timeline, the assigned department, the priority, the support count, the location with a map, and the evidence and after-photographs. The citizen can filter by status and by priority, search by title, category, location, or complaint reference, and sort by date or by priority. The screen re-reads the list every twelve seconds so that an officer's update appears without manual action.

### Step 18: Participation and Feedback

A citizen may add a support vote to a complaint, provided the complaint has reached at least the `VERIFIED` stage. One citizen may support a complaint only once; the vote is recorded in `report_likes`, whose composite primary key prevents duplication, and a matching counter on the complaint is incremented. A citizen may post comments on a complaint. When a complaint reaches `RESOLVED`, the reporting citizen alone is offered the feedback form, in which a rating from 1 to 5, a confirmation of whether the problem was actually resolved, and an optional written comment are recorded. The system rejects feedback for a complaint that is not resolved, feedback from anyone other than the complainant, and a second submission for the same complaint.

### Step 19: Logout (Citizen)

The citizen signs out. The session token is removed from browser storage and the public landing page is displayed again.

### Step 20: Admin Dashboard

The administrative branch begins. The dashboard loads its analytical data from the server and displays key performance indicator cards for total complaints, active complaints, resolved complaints, critical complaints, resolution rate, and average resolution time. It renders charts for complaints by category, by status, by priority, by department, and over time.

### Step 21: View Complaints

The administrator sees all complaints in a single table that includes the category, the title, the status, the priority, the assigned department, the citizen support count, and the reporter name. The table can be filtered by support state — all, supported, unverified, or most supported — and can be sorted by priority or by support count.

### Step 22: Filter / Search Complaints

The complaint list can be narrowed by status, by priority, by department, by ward, and by free-text search. The same filters are supported on the server through the query string of `GET /api/reports`, and the nearest-complaints view can be filtered by a radius around a chosen point.

### Step 23: View Complaint Details

Opening a complaint displays the full description, the location with a map marker, the evidence photograph, the complete status history with remarks and roles, the support count, and the feedback that the citizen submitted.

### Step 24: Assign Department

The administrator opens the workflow dialog and chooses a department from the list of ten permitted departments and optionally names the officer to whom the complaint is assigned. The value is validated against the permitted list. The system also records the citizen support status of the complaint, and can launch a Jitsi Meet video room when a video verification call with the complainant is required.

### Step 25: Update Status

The administrator moves the complaint to the next status. The system checks the requested change against the transition matrix and refuses any change that is not permitted from the current status, returning an error that lists the permitted alternatives. A rejected complaint can be returned to `UNDER_REVIEW` to allow an appeal, and a resolved complaint can be reopened to `UNDER_REVIEW` or `IN_PROGRESS` when the problem persists.

### Step 26: Record Resolution

Moving a complaint to `RESOLVED` requires an after-photograph URL that uses the `http` or `https` protocol, and accepts a resolution description of at most 2000 characters with script tags rejected. The system stamps the resolution time and the resolving user automatically.

### Step 27: Audit and Notify

Every one of the verification, assignment, priority, status, and resolution actions writes an entry into `report_status_history` that records the previous status, the new status, the remark, the name and role of the officer, and the time. The matching notification is then created for the complainant, and the administrator returns to the complaint list.

### Step 28: Administrative Management

Beyond complaint handling, the administrator can manage user accounts, publish bilingual civic alerts with a type, a severity, target wards, and an expiry, and review aggregated analytical summaries and feedback statistics. Every analytics endpoint is restricted to this role and rejects anonymous and non-admin callers.

### Step 29: Logout (Administrator)

The administrator signs out and the public landing page is displayed.

### Step 30: End

The workflow ends and the user returns to the unauthenticated state.

---

# 4.4 USE CASE DIAGRAMS

Use case diagrams are drawn separately for each role so that no single diagram becomes crowded. Each oval represents one use case, and each straight line represents an association between an actor and a use case. Only use cases that are present in the actual implementation are included. Items that are planned but not implemented are excluded from the diagrams and are listed in Section 4.6 instead.

## 4.4.1 Citizen Use Case Diagram

### Diagram

```mermaid
graph TD
    classDef actor fill:#ffffff,stroke:#000000,stroke-width:2px,color:#000000
    classDef uc fill:#ffffff,stroke:#000000,stroke-width:1.2px,color:#000000

    ACTOR["<b>CITIZEN</b>"]:::actor

    UC1(("Register<br/>Account")):::uc
    UC2(("Login")):::uc
    UC3(("Verify Residency<br/>by OTP")):::uc
    UC4(("Complete<br/>Profile")):::uc
    UC5(("View Citizen<br/>Dashboard")):::uc
    UC6(("Submit<br/>Complaint")):::uc
    UC7(("Select Complaint<br/>Category")):::uc
    UC8(("Add Complaint<br/>Title and<br/>Description")):::uc
    UC9(("Upload Complaint<br/>Evidence Image")):::uc
    UC10(("Add Location")):::uc
    UC11(("Use Current<br/>Location")):::uc
    UC12(("Select Location<br/>on Map")):::uc
    UC13(("Enter Manual<br/>Location and Ward")):::uc
    UC14(("Track Complaint<br/>Status")):::uc
    UC15(("View Complaint<br/>History")):::uc
    UC16(("Filter and Search<br/>Own Complaints")):::uc
    UC17(("Support a<br/>Complaint")):::uc
    UC18(("Comment on a<br/>Complaint")):::uc
    UC19(("Submit Resolution<br/>Feedback and Rating")):::uc
    UC20(("Receive<br/>Notifications")):::uc
    UC21(("Mark Notification<br/>as Read")):::uc
    UC22(("Participate in<br/>Community Forum")):::uc
    UC23(("View Budget<br/>Transparency")):::uc
    UC24(("View Civic<br/>Alerts")):::uc
    UC25(("Change<br/>Language")):::uc
    UC26(("Logout")):::uc

    ACTOR --- UC1
    ACTOR --- UC2
    ACTOR --- UC3
    ACTOR --- UC4
    ACTOR --- UC5
    ACTOR --- UC6
    ACTOR --- UC7
    ACTOR --- UC8
    ACTOR --- UC9
    ACTOR --- UC10
    ACTOR --- UC11
    ACTOR --- UC12
    ACTOR --- UC13
    ACTOR --- UC14
    ACTOR --- UC15
    ACTOR --- UC16
    ACTOR --- UC17
    ACTOR --- UC18
    ACTOR --- UC19
    ACTOR --- UC20
    ACTOR --- UC21
    ACTOR --- UC22
    ACTOR --- UC23
    ACTOR --- UC24
    ACTOR --- UC25
    ACTOR --- UC26

    UC6 -.->|"includes"| UC7
    UC6 -.->|"includes"| UC8
    UC6 -.->|"includes"| UC9
    UC6 -.->|"includes"| UC10
    UC10 -.->|"includes"| UC11
    UC10 -.->|"includes"| UC12
    UC10 -.->|"includes"| UC13
    UC14 -.->|"includes"| UC15
    UC14 -.->|"extends"| UC16
    UC14 -.->|"extends"| UC17
    UC14 -.->|"includes"| UC18
    UC14 -.->|"extends"| UC19
    UC20 -.->|"includes"| UC21
    UC1 -.->|"includes"| UC3
```

**FIGURE 4.4.1 CITIZEN USE CASE DIAGRAM**

### Explanation of the Citizen Use Case Diagram

The Citizen Use Case Diagram describes everything a citizen can do with CivicConnect. The single actor is the citizen, who must be authenticated for all activities except registration, login, and browsing the public information screens.

**Register Account**
Allows the citizen to create an account by supplying a full name, an email address, a mobile number, a password, an optional ward number, and a preferred language. The system hashes the password with bcrypt, rejects a duplicate email address or mobile number, stores the new account with the role `citizen` and the verification flag set to false, and returns the account record together with a session token.

**Login**
Allows the citizen to securely access the system using an email address and a password. The system looks up the account by email and role, compares the password against the stored hash, and issues a session token. Invalid credentials are rejected without revealing whether the email or the password was incorrect.

**Verify Residency by OTP**
Allows the citizen to confirm that the registered mobile number belongs to them. The citizen requests a six-digit code, which the system generates, hashes with bcrypt, and stores with a ten-minute expiry. The citizen then submits the code. A matching code sets the verification flag to true and issues a refreshed token. The request is rate limited to three attempts per fifteen minutes. In the current build the code is written to the server console and is not delivered by SMS.

**Complete Profile**
Allows the citizen to supply a full name and a default neighbourhood, and to record the current location as that default. This information is used to present locally relevant content.

**View Citizen Dashboard**
Allows the citizen to see a summary of their own civic activity, including complaint counts and quick access to the reporting, tracking, budget, forum, and alerts screens.

**Submit Complaint**
Allows the citizen to report a civic issue to the municipal authority. Submission includes the four component use cases below, after which the system assigns an identifier, stores the record with status `SUBMITTED`, writes the first audit entry, and returns the identifier and status to the citizen.

**Select Complaint Category**
Included by Submit Complaint. Allows the citizen to classify the civic issue as one of six permitted categories: Pothole, Broken Streetlight, Water Supply Issue, Sewage / Drainage, Garbage / Waste, or Other. The category also determines the department that the system proposes.

**Add Complaint Title and Description**
Included by Submit Complaint. Allows the citizen to give a short title and a detailed description. The description is displayed to the handling department and is examined by the priority rule set.

**Upload Complaint Evidence Image**
Included by Submit Complaint. Allows the citizen to attach a photograph of the civic issue, either by selecting a file or by supplying an image URL. Selected files are read in the browser and held as a Base64 data value, and files larger than 5 MB are rejected. The system also accepts an after-photograph on the resolution record, which is supplied by the officer rather than the citizen.

**Add Location**
Included by Submit Complaint. Allows the citizen to indicate where the civic issue is. Location is optional; when it is omitted the complaint is still accepted.

**Use Current Location**
Included by Add Location. Allows the citizen to ask the browser for the device coordinates and then have them converted into a readable address by the reverse geocoding service. If the browser does not support location or permission is refused, the interface asks the citizen to select a point on the map instead.

**Select Location on Map**
Included by Add Location. Allows the citizen to click on the interactive map to place a pin at the exact point. The citizen may also type a place name, which the search service converts into coordinates.

**Enter Manual Location and Ward**
Included by Add Location. Allows the citizen to type a location description and select a ward number. This is the fallback when neither device location nor map selection is available.

**Track Complaint Status**
Allows the citizen to follow the progress of a complaint. The tracking screen shows the current status badge, the seven-stage workflow timeline, the assigned department, the priority, the support count, the location map, and the photographs. The screen refreshes automatically every twelve seconds so that an officer's update becomes visible without manual action.

**View Complaint History**
Included by Track Complaint Status. Allows the citizen to see the complete audit trail of the complaint: each previous status, the new status, the remark, the role of the person who made the change, and the time of the change. This gives the citizen an accountable record of how the complaint was handled.

**Filter and Search Own Complaints**
Extends Track Complaint Status. Allows the citizen to narrow the tracking list by status and by priority, to search by title, category, location, or complaint reference, and to sort by date or by priority. The screen shows a count badge for each status so the citizen can see the distribution at a glance.

**Support a Complaint**
Extends Track Complaint Status. Allows a citizen to add a support vote to a complaint so that it gains visibility. A vote is accepted only from the `VERIFIED` stage onwards, and only once per citizen, which is enforced by a composite primary key in the database. The citizen can also remove their own support.

**Comment on a Complaint**
Included by Track Complaint Status. Allows any authenticated user to post a written comment on a complaint, which supports public discussion of the civic issue.

**Submit Resolution Feedback and Rating**
Extends Track Complaint Status. Allows the citizen who reported the complaint to rate the resolution from one to five, to confirm or deny that the problem was actually resolved, and to add an optional written comment. The system accepts this only after the complaint is `RESOLVED`, only from the complainant, and only once per complaint. The responses are aggregated into the administrator's feedback statistics.

**Receive Notifications**
Allows the citizen to be informed of every important event on their complaints without refreshing the page manually. The citizen receives notifications when a complaint is submitted, verified, rejected, assigned to a department, given a changed priority, moved to another status, work has started, resolved, or when an officer adds a remark.

**Mark Notification as Read**
Included by Receive Notifications. Allows the citizen to dismiss an individual notification or to mark all notifications as read at once. The unread badge count updates immediately.

**Participate in Community Forum**
Allows the citizen to read ward-level discussion threads, create a new post or a reply, and upvote a post. Creating a post requires verified residency; an unverified citizen is shown a notice and a link to the verification step.

**View Budget Transparency**
Allows the citizen to view department-wise budget allocation and expenditure for a chosen fiscal year, together with a utilisation percentage, a departmental breakdown, and a comparison chart. This is a read-only capability.

**View Civic Alerts**
Allows the citizen to read active civic alerts such as road closures, weather advisories, events, and emergency notices, filtered by ward and shown with a severity level and an expiry date. Every alert is available in both English and Kannada.

**Change Language**
Allows the citizen to switch the entire interface between English and Kannada at any time without signing out. Both language resource sets are complete, so no label is left untranslated.

**Logout**
Allows the citizen to end the session and clear the stored session token.

## 4.4.2 Administrator Use Case Diagram

### Diagram

```mermaid
graph TD
    classDef actor fill:#ffffff,stroke:#000000,stroke-width:2px,color:#000000
    classDef uc fill:#ffffff,stroke:#000000,stroke-width:1.2px,color:#000000

    ACTOR["<b>ADMINISTRATOR /<br/>MUNICIPAL AUTHORITY</b>"]:::actor
    GOV["<b>WARD OFFICER<br/>(GOVERNMENT ROLE)</b>"]:::actor

    UC1(("Login")):::uc
    UC2(("View Admin<br/>Dashboard")):::uc
    UC3(("View Complaint<br/>List")):::uc
    UC4(("Search and<br/>Filter Complaints")):::uc
    UC5(("View Complaint<br/>Details")):::uc
    UC6(("View Complaint<br/>Location on Map")):::uc
    UC7(("Verify Complaint")):::uc
    UC8(("Reject Complaint")):::uc
    UC9(("Assign<br/>Department")):::uc
    UC10(("Name Assigned<br/>Officer")):::uc
    UC11(("Update Complaint<br/>Status")):::uc
    UC12(("Change Complaint<br/>Priority")):::uc
    UC13(("Record Resolution<br/>and After-Photo")):::uc
    UC14(("Add Administrative<br/>Remark")):::uc
    UC15(("Reopen Resolved<br/>Complaint")):::uc
    UC16(("View Citizen<br/>Support Counts")):::uc
    UC17(("View Reports<br/>and Analytics")):::uc
    UC18(("View Feedback<br/>Statistics")):::uc
    UC19(("Manage User<br/>Accounts")):::uc
    UC20(("Manage Civic<br/>Alerts")):::uc
    UC21(("View Budget<br/>Information")):::uc
    UC22(("Launch Video<br/>Verification Call")):::uc
    UC23(("Monitor Complaints<br/>by Radius")):::uc
    UC24(("Logout")):::uc

    ACTOR --- UC1
    ACTOR --- UC2
    ACTOR --- UC3
    ACTOR --- UC4
    ACTOR --- UC5
    ACTOR --- UC6
    ACTOR --- UC7
    ACTOR --- UC8
    ACTOR --- UC9
    ACTOR --- UC10
    ACTOR --- UC11
    ACTOR --- UC12
    ACTOR --- UC13
    ACTOR --- UC14
    ACTOR --- UC15
    ACTOR --- UC16
    ACTOR --- UC17
    ACTOR --- UC18
    ACTOR --- UC19
    ACTOR --- UC20
    ACTOR --- UC21
    ACTOR --- UC22
    ACTOR --- UC23
    ACTOR --- UC24

    GOV --- UC1
    GOV --- UC3
    GOV --- UC5
    GOV --- UC9
    GOV --- UC11
    GOV --- UC12
    GOV --- UC13
    GOV --- UC14

    UC3 -.->|"includes"| UC4
    UC3 -.->|"includes"| UC5
    UC3 -.->|"includes"| UC16
    UC5 -.->|"includes"| UC6
    UC11 -.->|"includes"| UC7
    UC11 -.->|"includes"| UC8
    UC11 -.->|"includes"| UC9
    UC11 -.->|"includes"| UC14
    UC13 -.->|"extends"| UC15
    UC2 -.->|"includes"| UC17
    UC2 -.->|"includes"| UC18
    UC20 -.->|"includes"| UC21
```

**FIGURE 4.4.2 ADMINISTRATOR USE CASE DIAGRAM**

### Explanation of the Admin Use Case Diagram

The Admin Use Case Diagram describes the activities available to the municipal authority side of the system. Two actors are shown because the implementation genuinely distinguishes them, even though they share most of the complaint-handling use cases.

The **Administrator** is the platform-level municipal administrator. The **Ward Officer** is a government user bound to a specific ward, who signs in with the ward number. The difference between the two is enforced in code: the analytics router requires the role `admin` exactly, while the complaint status, priority, and resolution endpoints permit both `admin` and `government`. It is therefore accurate to present the two actors with a shared core of complaint-management use cases and an administrator-only set of platform use cases.

**Login**
Allows the administrator or ward officer to securely access the administration module. An administrator signs in with an email address; a ward officer signs in with the ward number. On success the system issues a session token carrying the role, and every subsequent request is authorised from that role.

**View Admin Dashboard**
Allows the administrator to open the administration module. The dashboard loads analytical data from the server and presents key performance indicator cards for total complaints, active complaints, resolved complaints, rejected complaints, critical complaints, resolution rate, and average resolution time in hours or days.

**View Complaint List**
Allows the administrator to view every complaint submitted by citizens, in one table showing the category, the title, the status, the priority, the assigned department, the citizen support count, and the reporter name. The ward officer sees the same list capability scoped by the role the system recognises.

**Search and Filter Complaints**
Included by View Complaint List. Allows the administrator to narrow the list by support state — all, supported, unverified, or most supported — and to sort by priority or by support count. The same filtering is available on the server through the status, category, priority, department, and ward query parameters of `GET /api/reports`.

**View Complaint Details**
Included by View Complaint List. Allows the administrator to open a single complaint and read its full description, its evidence photograph, its complete status history with remarks and officer roles, the reporter's information, and any feedback the citizen submitted.

**View Complaint Location on Map**
Included by View Complaint Details. Allows the administrator to see precisely where the civic issue is located, using the stored coordinates plotted on the interactive map. This is how an officer decides whether the reported location is plausible.

**Verify Complaint**
Included by Update Complaint Status. Allows the administrator to confirm, after inspection, that the reported civic issue is genuine, moving the complaint from `UNDER_REVIEW` to `VERIFIED`. The system records who verified it, when, and with what remark, and notifies the citizen.

**Reject Complaint**
Included by Update Complaint Status. Allows the administrator to reject a complaint that is invalid, duplicated, or outside municipal jurisdiction, moving it from `UNDER_REVIEW` to `REJECTED` and recording the reason. The citizen receives a rejection notification that includes the reason, and the complaint can later be returned to `UNDER_REVIEW` to allow an appeal.

**Assign Department**
Included by Update Complaint Status. Allows the administrator to assign a complaint to the appropriate municipal department from the list of ten permitted departments. The system proposes a department automatically from the complaint category when the complaint is created, and the administrator may override that proposal at any time. An assignment is recorded in the audit trail and raises a `DEPARTMENT_ASSIGNED` notification naming the department.

**Name Assigned Officer**
Included by Update Complaint Status. Allows the administrator to record the name of the person to whom the complaint has been assigned, so that accountability for the work is clear both to the system and to the complainant.

**Update Complaint Status**
Allows the administrator or ward officer to move a complaint to the next stage of the workflow. The system checks the change against the permitted transition matrix and refuses any change that is not allowed, returning an error that lists the permitted alternatives. This rule prevents a complaint from being marked resolved without passing through verification and assignment.

**Change Complaint Priority**
Allows the administrator or ward officer to change a complaint's priority to `LOW`, `MEDIUM`, `HIGH`, or `CRITICAL`. This overrides the automatic rule-based default. The change writes an audit remark of the form "Priority changed from X to Y" and raises a `PRIORITY_CHANGED` notification for the citizen.

**Record Resolution and After-Photo**
Allows the administrator or ward officer to close a complaint as resolved. The system requires an after-photograph URL that uses the `http` or `https` protocol, accepts a resolution description of at most 2000 characters with script tags rejected, and automatically stamps the resolution time and the resolving user. A `COMPLAINT_RESOLVED` notification is sent to the citizen, who is then invited to rate the outcome.

**Add Administrative Remark**
Included by Update Complaint Status. Allows the administrator to attach a written remark to any status change. The remark is stored permanently in the audit trail and, when supplied, a separate `ADMIN_REMARK` notification is created so the citizen sees both the status update and the explanation.

**Reopen Resolved Complaint**
Extends Record Resolution and After-Photo. Allows the administrator to return a resolved complaint to `UNDER_REVIEW` or `IN_PROGRESS` when the problem has not actually been fixed or has reappeared. This is one of the two backward transitions that the workflow matrix deliberately permits.

**View Citizen Support Counts**
Included by View Complaint List. Allows the administrator to see how many citizens have supported each complaint and to sort the list by that count, so that complaints with the widest public backing are visible first.

**View Reports and Analytics**
Included by View Admin Dashboard. Allows the administrator to view aggregated complaint information: totals by category, by status, by priority, and by department; a time series of complaint volume with an automatically selected daily, weekly, or monthly granularity; the most-supported complaints; the resolution rate; and the average resolution time. These are computed by the database rather than in the browser, and every one of these endpoints is restricted to the `admin` role and rejects anonymous and non-admin callers.

**View Feedback Statistics**
Included by View Admin Dashboard. Allows the administrator to review citizen satisfaction: the number of feedback records, the average rating, the percentage of citizens who confirmed that the problem was resolved, and the distribution of ratings from one to five.

**Manage User Accounts**
Allows the administrator to list the registered users with their role and verification state, and to remove a user account. Only the `admin` role is permitted to perform this action.

**Manage Civic Alerts**
Allows the administrator to publish a civic alert with a type, an English and a Kannada title and body, a severity level, an array of target ward numbers, and an expiry timestamp, and to deactivate an alert. A deactivated alert is hidden from citizens but its record is retained. Reading budget information is a related read-only use case, because no endpoint exists for an administrator to create or edit a budget item on the server.

**Launch Video Verification Call**
Allows the administrator to open a video meeting room with a citizen when a complaint needs direct confirmation. The system constructs a meeting room identifier and opens the room in a new tab. The meeting itself is hosted by an external video service embedded in the page, so CivicConnect does not process audio or video itself.

**Monitor Complaints by Radius**
Allows the administrator to list the complaints within a chosen radius of a given point, ordered by distance. The system computes the distance using the Haversine formula or a PostGIS spatial function, and returns a distance value with each complaint.

**Logout**
Allows the administrator or ward officer to end the session and clear the stored session token.

---

# 4.5 EXPLANATION OF METHODOLOGY DIAGRAM

## 4.5.1 Diagram

```mermaid
graph TD
    classDef term fill:#000000,stroke:#000000,color:#ffffff,stroke-width:1.5px
    classDef stage fill:#ffffff,stroke:#000000,stroke-width:1.5px,color:#000000
    classDef note fill:#f7f7f7,stroke:#666666,stroke-width:1px,stroke-dasharray:4 2,color:#000000

    S([START]):::term
    S --> S1["<b>1.</b> Requirement Analysis"]:::stage
    S1 --> S2["<b>2.</b> System Design"]:::stage
    S2 --> S3["<b>3.</b> Database Design<br/>and Setup"]:::stage
    S3 --> S4["<b>4.</b> Backend Development<br/>(Node.js · Express 5 REST API)"]:::stage
    S4 --> S5["<b>5.</b> Frontend Development<br/>(Next.js 16 · React 19 · Tailwind CSS 4)"]:::stage
    S5 --> S6["<b>6.</b> Location and Map<br/>Integration"]:::stage
    S6 --> S7["<b>7.</b> Multilingual<br/>Integration (i18next)"]:::stage
    S7 --> S8["<b>8.</b> Feature Integration<br/>and Workflow Wiring"]:::stage
    S8 --> S9["<b>9.</b> Testing<br/>and Debugging"]:::stage
    S9 --> S10["<b>10.</b> Deployment and<br/>Configuration"]:::stage
    S10 --> S11["<b>11.</b> Documentation and<br/>Report Preparation"]:::stage
    S11 --> S12["<b>12.</b> Maintenance and<br/>Future Enhancement"]:::stage
    S12 --> E([END]):::term

    S4 -.-> N1["Seven routers implemented:<br/>auth · reports · budget · forum<br/>alerts · notifications · analytics"]:::note
    S8 -.-> N2["Dual data path established:<br/>server REST for support votes,<br/>feedback, notifications, analytics;<br/>client store for remaining modules"]:::note
```

**FIGURE 4.5.1 METHODOLOGY DIAGRAM**

## 4.5.2 Explanation of the Methodology Diagram

The Methodology Diagram shows the order in which the CivicConnect system was developed. The development followed a staged approach: each stage produced a verifiable result before the next stage began. The twelve stages below describe the process that the project actually followed, as evidenced by the structure of the repository, the numbering of the migration files, and the comment history embedded in the source code.

### 1. Start

Development began by identifying the civic problem the system was intended to address. Citizens who observe a civic issue — a pothole, a broken streetlight, an overflowing drain — have no structured way to report it to the municipal authority, and no way to find out what happened after they report it. Existing informal channels, such as telephone calls or social media posts, leave no record that can be tracked, searched, or audited. The objective of the project was defined as providing a single web platform on which a complaint can be recorded with its location, followed through a defined workflow by a municipal department, and closed only with recorded proof of the work done.

### 2. Requirement Analysis

Requirements were collected separately for each group of users, because the needs of a citizen and the needs of a municipal officer are different.

**Citizen requirements.** A citizen must be able to register and sign in, report a civic issue with enough detail for the authority to understand it, indicate where the issue is, follow the progress of the complaint, and know when it has been resolved. A citizen who does not read English must be able to use the same system, so bilingual support was treated as a core requirement rather than an optional addition.

**Administrator requirements.** An officer must be able to see a queue of complaints, verify which complaints are genuine, assign each complaint to the correct department, record progress, and close a complaint only with photographic proof of the work. An administrator must additionally be able to see how many complaints exist, how they are distributed by category, ward, and status, and how quickly they are being resolved.

**Complaint management requirements.** It was decided that a complaint must move through an ordered workflow rather than a single open-or-closed state, so that accountability exists at every stage. The seven statuses and the permitted transitions between them were defined at this stage and are recorded in Section 4.2.6.

**Location requirements.** Because a civic issue is only actionable if the authority knows where it is, location capture was made a first-class requirement with three input methods, so that the feature remains usable on a desktop, on a mobile device, and where the device location service is unavailable.

**Multilingual requirements.** English and Kannada were selected as the two languages, and it was decided that the translation resources must be complete and symmetric, so that no label appears in one language only.

**Non-functional requirements.** Passwords must be hashed, sessions must be verified on every protected request, role-based access control must prevent a citizen from performing an administrative action, coordinates must be validated before storage, and the system must remain demonstrable even when the database is unavailable.

### 3. System Design

The system was designed as a layered architecture before any code was written, so that each responsibility would have one clear home.

**Architecture design.** Five layers were defined: a presentation layer, a client data access layer, an application and business logic layer, a location and geospatial layer, and a data storage layer. The decision to keep every business rule on the server meant that the same rule is applied regardless of which screen requests the data.

**API design.** A REST interface was chosen, with resource-named paths grouped into seven routers: `/api/auth`, `/api/reports`, `/api/budget`, `/api/forum`, `/api/alerts`, `/api/notifications`, and `/api/analytics`, plus a `/health` endpoint. The HTTP method was chosen to match the meaning of each operation — `GET` to read, `POST` to create, `PATCH` to modify a partial record, and `DELETE` to remove.

**Database design.** The entities were identified before the tables were created: users, complaints, complaint status history, complaint comments, complaint support votes, notifications, feedback, residency verifications, budget items, forum posts, alerts, and government entities. Relationships were defined with explicit referential actions, so that deleting a complaint cleans up its history, comments, votes, and feedback, while deleting a user does not delete the complaints that the user reported.

**Modelling decisions worth recording.** The status vocabulary, the priority vocabulary, and the category vocabulary were each defined as a closed set enforced by a database `CHECK` constraint, which prevents invalid data from ever being stored. Every primary key is a UUID, so identifiers cannot be guessed or enumerated. Location was deliberately modelled twice, once as a PostGIS point and once as plain decimal columns, so that the system can run on a PostgreSQL installation that does not have the PostGIS extension available.

**UML design.** A context diagram, an architecture diagram, an activity diagram, two use case diagrams, and this methodology diagram were prepared to describe the design before and alongside implementation. The activity diagram was used as the working specification for the complaint workflow, and the transition matrix was implemented directly from it.

### 4. Database Design and Setup

The database was created as a single reference schema file, `database/schema.sql`, followed by eight numbered migration files. Using migrations rather than editing one large file means that every later change to the structure is recorded separately and can be applied in order, and it preserves existing data.

The migrations record the actual growth of the design:

| Migration | Change |
|-----------|--------|
| 001 | Upgraded the complaint status from four values to the seven-value workflow and created the `report_status_history` table, backfilling an initial history row for every existing complaint |
| 002 | Added the `priority` column with its four-value constraint, its index, and a backfill rule |
| 003 | Added the plain `latitude` and `longitude` columns with range checks and a composite index, and backfilled them from the PostGIS column when the extension was detected |
| 004 | Added the `department` column and backfilled it from the category-to-department map |
| 005 | Created the `notifications` table with the notification type constraint and three supporting indexes |
| 006 | Added the `resolution_description` column, separating the resolution text from audit remarks |
| 007 | Created the `feedback` table with the rating range check and a unique constraint preventing a second rating |
| 008 | Widened the notification type constraint to permit `FEEDBACK_SUBMITTED`, which the notification service emits but the earlier constraint would have rejected |

A seed script provides realistic demonstration data: budget rows for six departments, two bilingual civic alerts, and complaints at Bagalkot coordinates, all marked as samples. The schema also defines a trigger function that sets `updated_at` automatically on every update to `users`, `reports`, and `forum_posts`, so the application never has to manage that column.

### 5. Backend Development

The backend was built with Node.js and Express 5. It was organised into an entry point, a routes directory, a middleware directory, a models directory, and a services directory.

The entry point configures the security and parsing middleware, registers the seven routers, and installs a not-found handler and a global error handler. The health endpoint reports the service name, version, current time, and — importantly — whether the system is running in PostgreSQL mode or in-memory mode.

The authentication router implements registration, login, OTP request, and OTP verification. Passwords are hashed with bcrypt using a cost factor of twelve. Login is role-aware, because the identifier a person uses depends on their role. The OTP implementation stores only the hash of the code with an expiry, so the plaintext code is never written to the database.

The authentication middleware provides four separate guards, which is a deliberate design choice: a request must be authenticated, and separately must satisfy whichever of the role or verification conditions the specific route requires.

The complaints router is the core of the system and implements the following operations: list with filters, statistics, detail, status history, creation, priority update, status update, resolution, comments, feedback, and support votes. Three design decisions in this router are worth noting.

First, **the transition matrix is data, not code paths.** The permitted next statuses are held in a lookup object, and a status change is validated by looking up the current status. Adding a stage to the workflow therefore requires changing one object rather than editing many condition statements.

Second, **every status change writes an audit row** containing the previous status, the new status, the remark, the officer's name, the officer's role, and the time. This makes the complaint history a complete and independent record.

Third, **the module runs in two storage modes.** Each handler contains a PostgreSQL path and an in-memory path, and `db.query` transparently redirects. This is why the module is long, and it is the reason the system can be demonstrated without a database.

A notification service was then written to raise the ten notification types, to suppress duplicates created within a five-minute window, and never to throw an error that could interrupt the complaint operation that triggered it.

The analytics router was written last among the backend modules, with `authMiddleware` and `requireRole(['admin'])` applied to the whole router so that no individual route can be accidentally left unprotected. Aggregates are computed in SQL with `GROUP BY` and `COUNT(*) FILTER`, and the time-series granularity is chosen automatically from the actual span of the data.

### 6. Frontend Development

The frontend was built with Next.js 16, React 19, TypeScript 5, and Tailwind CSS 4. Pages were created under the App Router for the landing and dashboard page, the report page, the complaints page, the budget page, the forum page, the alerts page, the hub page, the login page, and the video-call page.

The main page is role-routed. It renders a public landing page when nobody is signed in, the citizen dashboard for a citizen, a restricted ward-officer view, and the administrative dashboard for an administrator. This keeps one entry point while providing four distinct experiences.

The complaint submission component was built as the most complex form in the system, because it combines six category options, free-text fields, image handling, and a map. The map components are loaded dynamically with server-side rendering disabled, so that the browser-only Leaflet library is never evaluated during server rendering.

The complaint tracking page was built to show only the signed-in citizen's complaints, with a status filter tab group, a priority filter, a search box, a sort control, per-status count badges, and a seven-step workflow timeline. It re-reads the list on a twelve-second interval so that officer updates appear without manual refresh, and it hosts the feedback form for resolved complaints.

The administrative dashboard was built to load its analytical data from the server, render the indicator cards and the Chart.js charts, list all complaints, and open a workflow dialog in which an officer can assign a department, name an assignee, change the priority, advance the status with a remark, and record a resolution with an after-photograph.

### 7. Location and Map Integration

Location was integrated using the browser Geolocation API for current-location detection, Leaflet with React-Leaflet and OpenStreetMap raster tiles for map display and click-to-pin selection, and the Nominatim service for both reverse geocoding and forward address search. All three map components are imported dynamically to avoid server-side rendering problems.

On the server side, coordinate validation was implemented as a single reusable function that enforces the pairing rule and the legal ranges, and the same ranges were re-enforced as `CHECK` constraints on the database columns. Spatial storage was implemented in the dual form described in Section 4.2.7, including the fallback insert that retries without the PostGIS column when the extension is unavailable. A proximity endpoint was implemented that returns the complaints within a radius, using the Haversine formula in JavaScript for the in-memory path and both a trigonometric expression and `ST_DWithin` for the PostgreSQL path.

### 8. Multilingual Integration

Multilingual support was implemented with i18next and `react-i18next`. The English and Kannada resource sets are bundled directly in the configuration module, so no network request is needed to switch language. Twelve namespaces were defined — navigation, home, report, budget, hub, forum, alerts, authentication, common, status, notifications, and profile setup. The key counts of the two languages were compared during development and are identical, which guarantees that no interface string is missing in Kannada. The language switcher in the navigation bar changes the language for the whole interface without a page reload, and the user table also stores a `preferred_lang` column so that the preference can be persisted per account.

The bilingual requirement also applied to server-held civic content rather than only to interface labels, and the `alerts` table therefore stores a separate Kannada title and Kannada body alongside the English text.

### 9. Feature Integration

Feature integration is the stage in which the separate modules were connected so that the system worked as one application.

**Authentication integration.** The token issued at login is written to browser storage and attached to every subsequent request. The role in the token drives which dashboard is rendered, and the server re-checks the role independently on every protected route, so the interface and the server cannot disagree about permissions.

**Complaint workflow integration.** The transition matrix, the notification service, the audit trail, and the tracking interface were wired together so that a single status change produces an audit row, a notification, a new visible timeline entry, and an updated badge on the citizen's tracking screen.

**Location integration.** The coordinates captured in the browser are validated, stored in both the plain and the spatial columns, and then read back and plotted on the map in both the citizen view and the administrative view.

**Feature migration to the server.** The project currently runs in a dual data-path state, and this was a deliberate and incremental decision rather than an oversight. The first build used a client-side localStorage store so that the interface could be developed and demonstrated without a running server. As features were completed, each was moved to genuine server REST calls, beginning with citizen support votes, then citizen feedback, then in-application notifications, and finally the whole analytics module. The Next.js rewrite rule was added at this point so that relative `/api` paths would be proxied to the Express backend. The modules that remain on the client-side store are listed in Section 4.6.

### 10. Testing and Debugging

Testing was carried out at three levels using the Node.js built-in test runner.

**Module and unit testing.** Four frontend test suites exercise the pure functions that hold the display and sorting logic: the administrator access-control rules, the indicator-card formatting including the empty-database and API-failure cases, the chart dataset mapping for all five analytics charts including the zero-count categories and the "Unassigned" department, and the citizen-support filtering and sorting helpers. These tests need no server and no browser.

**API and access-control testing.** Three backend test suites mount the real routers on an ephemeral local port and exercise the real authentication middleware, so that access control is genuinely tested rather than assumed. The support-flow suite verifies duplicate prevention, counter accuracy, ownership, authentication, and the complaint-status rules in both storage modes, using a stubbed database module so that each branch runs deterministically without a live PostgreSQL instance. The administrator access-control suite verifies that the administrative support view refuses anonymous and non-admin callers and accepts an authorised administrator token. The analytics suite verifies that anonymous callers receive 401, non-admin callers receive 403, and that an authorised administrator receives correct calculated values from all eight analytics endpoints.

**Integration and manual testing.** Frontend and backend were tested together by exercising the complete citizen journey and the complete administrative journey in the browser: register, verify, report, track, support, comment, rate; then verify, assign, update the status, change the priority, and resolve. Location was tested in all three input modes and with deliberately invalid coordinates, to confirm that the range validation and the pairing validation both reject bad input. Security was tested by confirming that a citizen token is refused on an administrative route, that a missing token is refused, and that OTP requests are rate limited.

### 11. Deployment

The project provides a Docker Compose file that defines the database service using the official `postgis/postgis:15-3.4` image, mounts `schema.sql` and `seed.sql` so that the schema and the demonstration data are created automatically on first start, defines a persistent named volume for the database data directory, and includes a health check based on `pg_isready` so that dependent services wait until the database is genuinely ready. The file also defines an API service, but no Dockerfile is present in the repository for the backend or the frontend, so in the current state only the database service is fully runnable from the Compose file.

In the normal development workflow the application is run directly on the host. The backend is started with `npm run dev`, which runs `node src/index.js` and listens on port 5000, or on the port given in the `.env` file. The frontend is started with `npm run dev`, which runs `next dev --webpack` and listens on port 3000. The backend environment file holds the port, the node environment, the `DATABASE_URL` connection string, the JWT secret and expiry, and the frontend origin used for CORS. Because the frontend uses relative `/api` paths and Next.js proxies them, no API base URL has to be hard-coded in the browser.

It is recorded honestly that production deployment — a managed database, TLS termination, environment-specific secrets, and a build pipeline — has not been implemented, and is listed as a future enhancement.

### 12. Maintenance and Future Enhancement

Maintenance of CivicConnect is understood in two directions. The first is keeping the delivered system working: applying further migrations as the structure changes, replacing the demonstration seed data with real municipal data, replacing the prototype session token with a fully signed JWT across the client data path, and rotating the JWT secret and database credentials before any real deployment.

The second direction is the enhancement of the system. The following items are recorded as planned work because they are not present in the current implementation:

- Completing the migration of the remaining client-side data modules to the server REST path, so that the application has a single source of truth
- Implementing the server-side administrator feedback listing endpoint that the interface already calls
- Delivering the OTP through an SMS gateway, which is the one step that would make residency verification usable outside a development machine
- Adding email delivery for notifications in addition to the in-application notification list
- Adding create, update, and delete operations for budget items, civic alert administration, and category administration, so that a municipal authority can maintain its own reference data
- Adding a moderator role with forum moderation functions, since the schema already permits the role but no functionality uses it
- Storing photographic evidence in an object storage service instead of holding Base64 values in the database
- Adding automated notification delivery, scheduled jobs, and multi-ward officer scoping for larger municipal areas

### 13. End

The planned development lifecycle is complete. The delivered system provides citizen complaint submission with location capture, a seven-stage complaint workflow with an enforced transition matrix, rule-based priority with officer override, department assignment from a fixed list of ten municipal departments, a complete audit trail, in-application notifications, citizen support votes, community discussion, budget transparency, bilingual civic alerts, administrative analytics, and a full English and Kannada interface. Items that are not yet implemented are recorded in Section 4.6 rather than presented as delivered features.

---

# 4.6 IMPLEMENTATION STATUS SUMMARY

This section records, for completeness and for the accuracy of the preceding sections, which capabilities are fully implemented, which are partially implemented, and which are planned. The distinction is maintained deliberately so that the report does not describe a feature as working when it is not.

## 4.6.1 Fully Implemented

| Capability | Evidence in the implementation |
|------------|-------------------------------|
| Citizen registration and login | `POST /api/auth/register`, `POST /api/auth/login`; bcrypt hashing at cost 12 |
| Ward officer and administrator sign-in | Role-aware `roleType` in `auth.js`; citizen by email, government by ward number, admin by email |
| Role-based access control | `authMiddleware`, `requireVerified`, `requireAdmin`, `requireRole` in `authMiddleware.js` |
| Session token | JWT signed with the configured secret and expiry; `Authorization: Bearer` on protected routes |
| Complaint submission | `POST /api/reports` with validation of category, title, and coordinates |
| Complaint categories | Six values enforced by a `CHECK` constraint, a server constant, and a select list |
| Complaint priority | Four levels, rule-based default, officer override at creation and via `PATCH /:id/priority`, with audit and notification |
| Complaint status workflow | Seven statuses with a transition matrix validated on every change |
| Complaint identifier | UUID primary key, surfaced in notifications as `CC{id}` |
| Complaint database storage | `reports` table with UUID primary key, geo-representation, workflow, assignment, vote, and resolution columns, six indexes, and an `updated_at` trigger |
| Complaint history / audit trail | `report_status_history` written on every status, priority, verification, and resolution action |
| Complaint tracking interface | `app/complaints/page.tsx` with status and priority filters, search, sort, counts, and a seven-step timeline |
| Department assignment | Automatic category-to-department proposal plus manual override, validated against ten permitted departments |
| Department filtering | `department` query parameter on `GET /api/reports` and a department selector in the administrative view |
| Location capture | Three methods: browser Geolocation API, Leaflet click-to-pin, and manual description with ward |
| Map integration | Leaflet and React-Leaflet with OpenStreetMap tiles, loaded dynamically |
| Latitude and longitude storage | `DECIMAL(10,7)` columns with range `CHECK` constraints and a composite index |
| PostGIS | `GEOGRAPHY(POINT, 4326)` column with a GIST index, `ST_GeogFromText`, `ST_X`/`ST_Y`, `ST_Distance`, `ST_DWithin`, with a plain-column fallback when the extension is absent |
| Reverse and forward geocoding | Nominatim reverse and search endpoints called from `ReportIssue.tsx` |
| Proximity search | `GET /api/reports/nearby` with Haversine and PostGIS distance paths, returning `distance_m` |
| English and Kannada interface | i18next with two complete, symmetric resource sets of twelve namespaces; switchable at runtime |
| In-application notifications | Ten types, `CHECK`-constrained, with five-minute duplicate suppression, non-throwing delivery, and a dropdown with unread count and read actions |
| Citizen support votes | Add, remove, and query, once per citizen, permitted only from the `VERIFIED` stage, enforced by a composite primary key |
| Comments | List and create on any complaint |
| Citizen feedback | One rating from 1 to 5 per complainant per resolved complaint, with a resolution confirmation and an optional comment |
| Reports and analytics | Eight admin-only endpoints covering summary, category, status, priority, department, time series with automatic granularity, most-supported, and feedback statistics |
| Administrative dashboard | Indicator cards, five Chart.js charts, full complaint table, workflow dialog, user list, and video-call launch |
| User management | List users and remove an account, restricted to the `admin` role |
| Civic alerts | Read by citizens, created and deactivated by administrators, stored in both English and Kannada with severity, ward targeting, and expiry |
| Budget transparency | Read-only endpoints for budget items, departmental summary with utilisation percentage, and available fiscal years; Chart.js doughnut and bar visualisation |
| Community forum | Ward-filtered thread list with pinned-first ordering and reply counts, replies, verified-residency-gated posting, and post upvoting |
| Database dual mode | PostgreSQL pool with a transparent in-memory fallback, reported by `GET /health` |
| Automated tests | Seven suites using the Node.js test runner, three of which exercise the real routers and the real authentication middleware |
| Rate limiting | Three OTP requests per fifteen minutes per IP address |
| Security headers and CORS | `helmet`, a CORS allowlist from `FRONTEND_URL`, a 10 MB body limit, and a production-safe error handler |

## 4.6.2 Partially Implemented

| Capability | What is complete | What is missing |
|------------|------------------|-----------------|
| Residency verification by OTP | Code generation, bcrypt hashing, ten-minute expiry, verification record, rate limiting, and verification of the submitted code | Delivery of the code. The code is written to the server console; the Twilio credentials in the environment file are not used by any code |
| Complaint evidence images | File selection with drag and drop, a 5 MB size limit, in-browser Base64 reading, preview, removal, and a URL alternative | Storage in an object storage service. Images are held as Base64 values inside the complaint record |
| Video verification | Room generation, a dedicated page, and Jitsi Meet embedding | In-application calling. All media handling is performed by the external service |
| Cross-origin API access | Next.js rewrite proxying `/api/*` to the backend, and a CORS allowlist | A production reverse proxy with TLS; not implemented |
| Budget management | Complete read-only presentation with charts and utilisation percentages | No create, update, or delete endpoint on the server. Budget editing exists only in the client-side prototype store |
| Mobile-device data path | Support votes, feedback, notifications, and all analytics call the real server | The remaining modules — authentication, complaint creation and updates, comments, forum, alerts, budget, and the citizen hub — still operate on the browser localStorage store |

## 4.6.3 Planned and Not Implemented

| Capability | Status |
|------------|--------|
| Administrator feedback listing | The interface calls `GET /api/feedback`, but no such backend router exists |
| Moderator role | Permitted by the `users.role` constraint, but granted no permission by any route, guard, or interface; there is no forum delete or pin endpoint |
| Category administration | No create, update, or delete operation; the six categories are fixed in code and in the database constraint |
| Status and priority administration | No create, update, or delete operation; both vocabularies are fixed |
| Department administration | The ten departments are a constant in the server and are not stored in a reference table, so they cannot be edited |
| Email notifications | SendGrid credentials exist in the environment file; no code calls the service |
| SMS delivery of OTP | Twilio credentials exist in the environment file; no code calls the service |
| Docker images for the API and frontend | The Compose file references a backend build context, but no Dockerfile is present |
| Production deployment | No managed database, no TLS, no environment-specific secrets, and no build pipeline |
| Internationalisation beyond two languages | Kannada is the only regional language; the alert table also has a single non-English column pair, so a third language would require a structural change |
| Machine-learning priority classification | The current priority logic is a fixed keyword rule set written by the developer; it is not a learned model and the system makes no accuracy claim about it |
| Microservice decomposition | The backend is a single Node.js process with seven routers; it is not a distributed service architecture |

---

*End of Chapter 4 — System Design and Software Engineering Documentation*
