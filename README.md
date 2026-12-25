<div align="center">

# 🏛️ CivicConnect — ನಾಗರಿಕ ಸಂಪರ್ಕ

### Your Voice. Your City. | ನಿಮ್ಮ ಧ್ವನಿ. ನಿಮ್ಮ ನಗರ.

A **multilingual civic technology platform** for transparent municipal governance — built for the citizens of Bagalkot City, Karnataka.

Report civic issues, track government budgets, engage in community forums, and receive real-time local alerts — all in **English** and **ಕನ್ನಡ**.

[![Next.js](https://img.shields.io/badge/Next.js-16-black?logo=next.js)](https://nextjs.org/)
[![Express](https://img.shields.io/badge/Express-5.x-000000?logo=express)](https://expressjs.com/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-15-4169E1?logo=postgresql&logoColor=white)](https://www.postgresql.org/)
[![PostGIS](https://img.shields.io/badge/PostGIS-3.4-5CAE58)](https://postgis.net/)
[![Docker](https://img.shields.io/badge/Docker-Compose-2496ED?logo=docker&logoColor=white)](https://docs.docker.com/compose/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)


</div>

---

## 📑 Table of Contents

- [✨ Features](#-features)
- [🏗️ Architecture](#️-architecture)
- [🛠️ Tech Stack](#️-tech-stack)
- [📋 Prerequisites](#-prerequisites)
- [🚀 Getting Started](#-getting-started)
- [📁 Project Structure](#-project-structure)
- [🔌 API Endpoints](#-api-endpoints)
- [🗄️ Database Schema](#️-database-schema)
- [🌐 Internationalization (i18n)](#-internationalization-i18n)
- [👥 User Roles](#-user-roles)
- [🤝 Contributing](#-contributing)

---

## ✨ Features

### 📍 Issue Reporting & Tracking
- **Geo-pinned Reports** — Pin civic issues (potholes, broken streetlights, garbage, water/sewage problems) directly on an interactive Leaflet map.
- **Photo Evidence** — Attach photos for better documentation of civic problems.
- **Real-time Status Tracking** — Track issue status from `pending` → `in_progress` → `resolved`.
- **Community Upvoting** — Citizens can upvote issues to increase priority and visibility.
- **Comments & Discussions** — Threaded comments on each report for public discourse.

### 💰 Budget Transparency Dashboard
- **Department-wise Allocation** — View budget allocations for Roads, Water Supply, Waste Management, Street Lighting, Parks, and Health departments.
- **Interactive Charts** — Visualize spending vs allocation with Chart.js-powered doughnut and bar charts.
- **Utilization Tracking** — See real-time budget utilization rates per department and category.

### 💬 Community Forum
- **Ward-level Discussions** — Participate in discussions specific to your ward.
- **Threaded Replies** — Nested comment threads for organized conversations.
- **Post Upvoting** — Community-driven prioritization of topics.
- **Pinned Posts** — Important announcements pinned by moderators.

### 🔔 Local Alerts & Advisories
- **Real-time Notifications** — Road closures, weather warnings, water supply disruptions, and emergency alerts.
- **Bilingual Alerts** — All alerts available in English and Kannada.
- **Severity Levels** — Color-coded severity indicators (`info`, `warning`, `critical`).
- **Ward-specific Targeting** — Alerts targeted to specific wards for relevance.

### 🏠 Citizen Hub
- **Account details** — Name, contact details and ward or sector are given at sign-up. The profile page (`/profile`) shows name, email and phone; citizens can add or change their ward or sector there, and anyone signed in can change their password, which signs out their other sessions. Name, email and phone cannot be changed in the app.
- **Residency Verification** — Verify your residency via OTP or address documentation.
- **One-stop Dashboard** — Access all government services from a single portal.

### 🛡️ Admin Dashboard
- **User Management** — View, manage, and remove users engaging in misinformation.
- **Issue Verification** — Approve or reject reported issues with configurable approval thresholds.
- **Video calls** — Switched off (`frontend/lib/features.ts`): the old calls used public meeting rooms that anyone could join.

### 🌐 Multilingual Support
- Full **English** and **ಕನ್ನಡ (Kannada)** support with real-time language switching via `i18next`.

---

## 🏗️ Architecture

```
┌──────────────────────────────────────────────────────────────┐
│                        FRONTEND                              │
│            Next.js 16 (React 19) + TypeScript                │
│      Leaflet Maps · Chart.js · GSAP Animations · i18next     │
│                    Port: 3000                                │
└──────────────────────┬───────────────────────────────────────┘
                       │ REST API (Axios)
                       ▼
┌──────────────────────────────────────────────────────────────┐
│                        BACKEND                               │
│              Express 5 (Node.js) REST API                    │
│    JWT Auth · Helmet · CORS · Rate Limiting · Morgan         │
│                    Port: 5000                                │
└──────────────────────┬───────────────────────────────────────┘
                       │ pg (node-postgres)
                       ▼
┌──────────────────────────────────────────────────────────────┐
│                       DATABASE                               │
│           PostgreSQL 15 + PostGIS 3.4                        │
│      Spatial Queries · UUID Primary Keys · Triggers          │
│                    Port: 5432                                │
└──────────────────────────────────────────────────────────────┘
```

---

## 🛠️ Tech Stack

### Frontend
| Technology | Purpose |
|---|---|
| **Next.js 16** | React framework with App Router |
| **React 19** | UI component library |
| **TypeScript** | Type safety |
| **Tailwind CSS 4** | Utility-first styling |
| **Leaflet / React-Leaflet** | Interactive maps with geo-pinning |
| **Chart.js / react-chartjs-2** | Budget visualization charts |
| **GSAP** | Scroll-triggered parallax animations |
| **i18next** | Internationalization (EN / KN) |
| **Lucide React** | Icon library |
| **Axios** | HTTP client for API calls |
| **React Hot Toast** | Toast notifications |

### Backend
| Technology | Purpose |
|---|---|
| **Express 5** | Web framework |
| **PostgreSQL 15** | Relational database |
| **PostGIS 3.4** | Geospatial queries & indexing |
| **JWT (jsonwebtoken)** | Authentication & authorization |
| **bcryptjs** | Password hashing |
| **Helmet** | HTTP security headers |
| **express-rate-limit** | API rate limiting |
| **Morgan** | HTTP request logging |
| **dotenv** | Environment variable management |

### Infrastructure
| Technology | Purpose |
|---|---|
| **Docker Compose** | Container orchestration |
| **PostGIS Docker Image** | Database with spatial extensions |

---

## 📋 Prerequisites

- **Node.js** ≥ 18.x
- **npm** ≥ 9.x
- **Docker** & **Docker Compose** (for the database)
- **Git**

---

## 🚀 Getting Started

### 1. Clone the Repository

```bash
git clone https://github.com/Bhavana85/CivicConnect.git
cd CivicConnect
```

### 2. Start the Database (Docker)

```bash
# choose any password; reuse the same one in backend/.env below
export POSTGRES_PASSWORD='<choose-a-password>'      # PowerShell: $env:POSTGRES_PASSWORD='<choose-a-password>'
docker-compose up -d db
```

This starts a **PostgreSQL 15 + PostGIS 3.4** container with the database `civicconnect_demo` and the role `civicconnect_demo_app`. These are the only names the API server accepts. On the first start of an empty volume it runs `database/schema.sql`, `database/seed.sql` and migrations 001–012 (except 003, which the API does not use).

> **Sample data is made up.** `database/seed.sql` loads budget items, alerts and complaints marked "Sample", placed in Bagalkot. None of it is official. A database seeded earlier with the Bengaluru rows can be updated with `database/maintenance/replace_sample_data_demo.ps1`, which backs up first, previews, and changes nothing if a seed row has been used. Bagalkot ward and department data has not been added yet, and no Bagalkot ward list is included in this repository.

### 3. Configure Backend Environment

```bash
cp backend/.env.example backend/.env
```

Edit `backend/.env` with your credentials:

```env
PORT=5000
NODE_ENV=development
DEMO_DATABASE_URL=postgresql://civicconnect_demo_app:<password>@localhost:5432/civicconnect_demo
JWT_SECRET=<random value, see backend/.env.example>
JWT_EXPIRES_IN=12h
FRONTEND_URL=http://localhost:3000
```

The server refuses to start if `JWT_SECRET` is missing or weak, or if `DEMO_DATABASE_URL` does not point at `civicconnect_demo` as `civicconnect_demo_app`. `DATABASE_URL` is used only by the `migrate` and `set-password` scripts, which accept only the `civicconnect_test` database.

**Staff password reset.** From `backend/`, `npm run reset-staff-password -- officer@example.com` sets a new password for an officer or administrator on `civicconnect_demo`, using `DEMO_DATABASE_URL`. It asks you to type the database name, reads the password twice at a hidden prompt and ends that account's sessions. Citizen accounts are refused.

#### Email verification (EmailJS)

Citizens must confirm their email with a 6-digit code before they can report issues, comment, support or post in the forum. The backend sends the code through the EmailJS REST API (no extra package). Put these four values **only in `backend/.env`**; they are never sent to the browser and must not get a `NEXT_PUBLIC_` name:

```env
EMAILJS_SERVICE_ID=
EMAILJS_TEMPLATE_ID=
EMAILJS_PUBLIC_KEY=
EMAILJS_PRIVATE_KEY=
EMAIL_CODE_SECRET=
# EMAIL_DAILY_CAP=6
```

`EMAIL_CODE_SECRET` keys the hash of each emailed code and is separate from `JWT_SECRET`. Generate your own (at least 32 characters; if it is empty the site treats email as not set up):

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

In EmailJS, connect the sending Gmail account as the email service (its address is not stored in this code). Make a template whose recipient ("To Email") is `{{to_email}}` and whose body is just `{{message}}`: the backend builds the full text of every email and sends only those two values. Switch on *Account → Security → Allow EmailJS API for non-browser applications*.

Sign-up never signs anyone in. The new account must be confirmed with the emailed code **and its password** on `/verify-email`. Signing up again with the email of an account that was never verified replaces that account (old codes cancelled, old sessions ended); an existing, verified, government or admin account is never changed, and its owner gets a notice email instead. EmailJS allows 1 request per second (the backend queues sends) and the free plan allows 200 emails a month, so the site sends at most `EMAIL_DAILY_CAP` (default 6) a day. If EmailJS is not set up or a send fails, citizens see a clear error and stay unverified; verification is never skipped. Migration `012_email_verification.sql` must be applied before starting this version of the API on an existing database.

**Forgot password** (`/forgot-password`, linked from the citizen sign-in). It uses the same emailed-code system with its own purpose, so it needs migration `013_password_reset_codes.sql` on an existing database. The reply to "send code" is identical for every address, so it cannot be used to find out who has an account. Only active, confirmed citizen accounts are emailed a code (valid 10 minutes, usable once, 5 guesses): officer and administrator accounts, deactivated accounts and sign-ups that never confirmed their email get the same reply and no email. A successful reset signs out every old session, marks the email verified, sends a "your password was changed" email (best effort) and does not sign the person in. Reset emails have their own cap, `EMAIL_RESET_DAILY_CAP` (default 10 a day, site-wide, also counted in `EMAIL_DAILY_CAP`), and at most 3 per account per day. Send failures are never shown to the person asking; they are logged with an error code only. `database/maintenance/apply_013_demo.ps1` applies 013 to an existing database one reviewed step at a time.

**Ward or sector at sign-up.** A new citizen chooses "Ward" or "Sector" and enters its number; the server requires both (a whole number from 1 to 999, a technical limit set only in `backend/src/config/limits.js`, not an official range). It is stored in `users.ward_number` and `users.area_type`, shown to nobody else, and restricts nothing. Existing accounts keep working without it; citizens can add or change it on the profile page. An existing database needs migration `014_user_area_type.sql` **before** this version of the API is started, or nobody can sign in; `database/maintenance/apply_014_demo.ps1` applies it one reviewed step at a time.

**Change records (migration 015).** `015_change_records.sql` adds two history tables: who added or edited a budget item, and who deactivated or reactivated an account. An existing database needs it, with the backend role's new privileges, **before** this version of the API is started; `database/maintenance/apply_015_demo.ps1` does both in one transaction and refuses to run without a verified 015 backup made in the last hour.

**Existing demo database.** `database/maintenance/check_demo_schema.sql` is a read-only check that lists any table, column, extension or privilege the backend needs but the database lacks (`psql -U civicconnect_demo_app -d civicconnect_demo -f database/maintenance/check_demo_schema.sql`). `database/maintenance/apply_012_demo.ps1` applies 012 one reviewed step at a time (backup, check the backup, apply, grants, mark demo citizens verified, check, rollback); read its header first. It prompts for the postgres password and never stores it.

### 4. Install Dependencies & Start Backend

```bash
cd backend
npm install
npm run dev
```

The API will be available at `http://localhost:5000`.
Health check: `http://localhost:5000/health`

### 5. Install Dependencies & Start Frontend

```bash
cd frontend
npm install
cp .env.example .env.local   # optional; PowerShell: Copy-Item .env.example .env.local
npm run dev
```

The app will be available at `http://localhost:3000`.

`NEXT_PUBLIC_CONTACT_EMAIL` in `frontend/.env.local` is optional. When set, it is sent to OpenStreetMap as the contact address on address lookups; when empty, no email is sent. `.env.local` is ignored by git.

### 6. Docker Compose

Docker Compose currently runs only the database. The `backend` service is commented out in `docker-compose.yml` because the repository has no `backend/Dockerfile`. Start the API and the frontend with `npm run dev` as shown above.

---

## 📁 Project Structure

```
CivicConnect/
├── docker-compose.yml          # Container orchestration
│
├── frontend/                   # Next.js 16 frontend
│   ├── app/
│   │   ├── layout.tsx          # Root layout with i18n & meta
│   │   ├── page.tsx            # Landing page / Dashboard / Admin
│   │   ├── globals.css         # Global styles & design tokens
│   │   ├── login/              # Authentication page
│   │   ├── report/             # Issue reporting with map
│   │   ├── budget/             # Budget transparency dashboard
│   │   ├── forum/              # Community forum
│   │   ├── alerts/             # Local alerts & advisories
│   │   ├── hub/                # Citizen hub & profile
│   │   ├── complaints/         # Complaints management
│   │   └── video-call/         # Video call for verification
│   ├── components/
│   │   ├── Navbar.tsx          # Navigation bar
│   │   ├── LoginForm.tsx       # Auth form component
│   │   ├── ReportIssue.tsx     # Issue reporting form with map
│   │   ├── IssueCard.tsx       # Issue display card
│   │   ├── BudgetDashboard.tsx # Budget charts & tables
│   │   ├── LanguageSwitcher.tsx# EN/KN language toggle
│   │   └── I18nProvider.tsx    # i18n context provider
│   ├── lib/
│   │   ├── api.ts              # Axios API client & endpoints
│   │   └── i18n.ts             # i18next configuration
│   └── public/
│       ├── locales/
│       │   ├── en/             # English translations
│       │   └── kn/             # Kannada translations
│       ├── videos/             # Background videos
│       └── hero-bg.jpeg        # Hero section background
│
├── backend/                    # Express 5 REST API
│   ├── src/
│   │   ├── index.js            # App entry point & middleware
│   │   ├── routes/
│   │   │   ├── auth.js         # Registration, login, JWT
│   │   │   ├── reports.js      # CRUD for civic issue reports
│   │   │   ├── budget.js       # Budget data endpoints
│   │   │   ├── forum.js        # Forum posts & threads
│   │   │   └── alerts.js       # Alerts & advisories
│   │   ├── models/
│   │   │   └── db.js           # PostgreSQL connection pool
│   │   └── middleware/         # Auth & validation middleware
│   ├── .env.example            # Environment template
│   └── package.json
│
└── database/
    ├── schema.sql              # Full database schema (PostGIS)
    └── seed.sql                # Sample data for development
```

---

## 🔌 API Endpoints

### Authentication (`/api/auth`)
| Method | Endpoint | Description |
|--------|----------|-------------|
| `POST` | `/api/auth/register` | Register a new citizen |
| `POST` | `/api/auth/login` | Login & receive JWT |
| `POST` | `/api/auth/email/send-code` | Email a verification code to the signed-in citizen |
| `POST` | `/api/auth/email/verify` | Confirm the emailed 6-digit code |
| `POST` | `/api/auth/password/forgot` | Forgot password: emails a reset code (same answer for every address) |
| `POST` | `/api/auth/password/reset` | Set a new password with the emailed code; signs out every old session |
| `GET` | `/api/users` | List and search accounts (needs `users.manage`) |
| `POST` | `/api/users/:id/deactivate`, `/reactivate` | Block or restore sign-in; recorded. Not your own or an administrator's account |

### Issue Reports (`/api/reports`)
| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/reports` | Get all reports (with filters) |
| `POST` | `/api/reports` | Create a new issue report |
| `PATCH` | `/api/reports/:id` | Update report status |
| `POST` | `/api/reports/:id/comments` | Add a comment |
| `PATCH` | `/api/reports/:id/verify` | Verify/reject a report (admin) |

### Budget (`/api/budget`)
| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/budget`, `/summary`, `/years` | Public, read-only |
| `GET` | `/api/budget/manage` | Items with who last changed them (needs `budget.update_spent`) |
| `POST` | `/api/budget` | Add an item (needs `budget.manage`: senior officers) |
| `PATCH` | `/api/budget/:id` | Change an item (`budget.manage`; `budget.update_spent` may change the spent amount only) |

### Feedback (`/api/feedback`)
| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/feedback` | List and filter citizen feedback (needs `feedback.review`) |
| `GET` | `/api/feedback/mine/:reportId` | A citizen's own feedback on their complaint |
| `POST` | `/api/feedback/:reportId` | One rating and comment (up to 1000 characters) on your own resolved complaint; 10 an hour |

### Community Forum (`/api/forum`)
| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/forum` | Get forum posts |
| `POST` | `/api/forum` | Create a new post |
| `POST` | `/api/forum/:id/reply` | Reply to a post |
| `POST` | `/api/forum/:id/upvote` | Upvote a post |

### Alerts (`/api/alerts`)
| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/alerts` | Get active alerts |
| `POST` | `/api/alerts` | Publish an alert in English and Kannada (needs `alerts.manage`) |
| `DELETE` | `/api/alerts/:id` | Delete an alert; the row is kept, marked inactive (needs `alerts.manage`) |

### Health Check
| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/health` | API health & mode status |

---

## 🗄️ Database Schema

The database uses **PostgreSQL 15** with the **PostGIS** extension for geospatial queries and **uuid-ossp** for UUID primary keys.

### Tables Overview

| Table | Description |
|-------|-------------|
| `users` | Citizens, admins, moderators, government officials |
| `government_entities` | Government departments with jurisdiction |
| `residency_verifications` | OTP/document-based residency verification |
| `reports` | Geo-tagged civic issue reports (PostGIS `GEOGRAPHY` column) |
| `report_comments` | Threaded comments on issue reports |
| `report_likes` | Upvote tracking (unique per user per report) |
| `budget_items` | Department-wise budget allocations & expenditures |
| `forum_posts` | Community forum with threaded replies |
| `alerts` | Bilingual alerts with severity levels and ward targeting |

### Spatial Indexing

Reports use PostGIS `GEOGRAPHY(POINT, 4326)` for location data with a **GIST index** for efficient proximity queries.

---

## 🌐 Internationalization (i18n)

CivicConnect supports two languages with real-time switching:

| Language | Code | Font |
|----------|------|------|
| English | `en` | Inter |
| ಕನ್ನಡ (Kannada) | `kn` | Noto Sans Kannada |

Translation files are located at:
- `frontend/public/locales/en/` — English
- `frontend/public/locales/kn/` — Kannada

The language preference is persisted and auto-detected via `i18next-browser-languagedetector`.

---

## 👥 User Roles

| Role | Permissions |
|------|-------------|
| **Citizen** | Report issues, comment, upvote, view budgets, participate in forums |
| **Government** | Manage budgets, update issue statuses, post alerts |
| **Moderator** | Pin/delete forum posts, manage community discussions |
| **Admin** | Full access — user management, issue verification, platform settings |

---

## 🖼️ Screenshots

> _Coming Soon — Screenshots of the landing page, dashboard, issue reporting map, budget charts, and admin panel._

---

## 🤝 Contributing

Contributions are welcome! To get started:

1. **Fork** the repository
2. **Create** a feature branch (`git checkout -b feature/amazing-feature`)
3. **Commit** your changes (`git commit -m 'Add amazing feature'`)
4. **Push** to the branch (`git push origin feature/amazing-feature`)
5. **Open** a Pull Request

Please ensure your code follows the existing code style and includes appropriate comments.

---

<div align="center">

**Built with ❤️ for Bagalkot City | ಬಾಗಲಕೋಟೆಗಾಗಿ ❤️ ಯಿಂದ ನಿರ್ಮಿಸಲಾಗಿದೆ**

🏛️ CivicConnect — Empowering citizens through technology

</div>
