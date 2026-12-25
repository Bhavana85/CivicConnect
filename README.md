# CivicConnect — ನಾಗರಿಕ ಸಂಪರ್ಕ

A civic web application for Bagalkot City, Karnataka, in English and Kannada. Citizens report problems on a map and follow them to resolution. Government officers verify, prioritise, assign and resolve them.

It has two sections, **Citizen** and **Government**. Administrator functions are part of Government.

> All sample data is made up and marked "Sample". There is no official Bagalkot ward, department or budget data in this repository.

## What works

| Who | Can do |
|---|---|
| Visitor | See public complaints (approximate locations), budget and alerts |
| Citizen | Sign up with an emailed code, report an issue with a map pin and photo, follow its status, support and comment, send feedback on a resolved complaint, change password and ward or sector, reset a forgotten password |
| Officer | Move complaints through the workflow, set priority and department, publish and remove alerts, update budget spending, read feedback, see analytics |
| Administrator | Everything an officer can, plus add and edit budget items and deactivate or reactivate accounts |

Switched off or not built: Citizen Hub (elections, volunteers), video calls, phone OTP, in-app notifications, ward and settings management, report export.

## Requirements

- Node.js 20.9 or newer, npm
- PostgreSQL with PostGIS: either Docker, or a local database already set up
- Ports 3000 (site), 5000 (API) and 5432 (database)

## Start

### 1. Install

```bash
git clone https://github.com/Bhavana85/CivicConnect.git
cd CivicConnect
cd backend
npm ci
cd ../frontend
npm ci
cd ..
```

Run `npm ci` again after pulling changes. Stop both servers first.

### 2. Database

**If you already have the `civicconnect_demo` database**, keep it and go to step 3. To check that it has everything the API needs (read-only):

```bash
psql -U civicconnect_demo_app -d civicconnect_demo -f database/maintenance/check_demo_schema.sql
```

**For a new database with Docker** (stop any local PostgreSQL on port 5432 first):

```bash
export POSTGRES_PASSWORD='<choose-a-password>'     # PowerShell: $env:POSTGRES_PASSWORD='<choose-a-password>'
docker compose up -d db
```

The first start of an empty volume loads the schema, the sample data and migrations 001–016 (003 is not used).

### 3. Settings

```bash
cp backend/.env.example backend/.env               # PowerShell: Copy-Item backend/.env.example backend/.env
```

In `backend/.env` set:

| Name | Value |
|---|---|
| `DEMO_DATABASE_URL` | `postgresql://civicconnect_demo_app:<password>@localhost:5432/civicconnect_demo` |
| `JWT_SECRET` | output of `node -e "console.log(require('crypto').randomBytes(64).toString('hex'))"` |
| `FRONTEND_URL` | `http://localhost:3000` |
| `EMAILJS_*`, `EMAIL_CODE_SECRET` | needed for sign-up and "Forgot password" (see below) |

The API refuses to start with a weak `JWT_SECRET` or any database other than `civicconnect_demo` with user `civicconnect_demo_app`.

The frontend needs no settings file. `frontend/.env.example` lists the optional ones.

### 4. Run

Terminal 1:

```bash
cd backend
npm run dev
```

Terminal 2:

```bash
cd frontend
npm run dev -- -H localhost
```

Open <http://localhost:3000>. The API health check is <http://localhost:5000/health>. `-H localhost` keeps the development server off your network. If Next.js picks another port because 3000 is busy, free port 3000, or the API will refuse the site's requests.

### 5. Accounts (new database only)

Officers and administrators cannot sign up on the site. Add them in `psql` (`docker compose exec db psql -U civicconnect_demo_app -d civicconnect_demo`). The `!` is not a usable password.

```sql
INSERT INTO users (full_name, email, phone, password_hash, role, email_verified_at, is_verified) VALUES
  ('Demo Senior Officer', 'admin@civicconnect.example',   '0000000001', '!', 'admin',      now(), true),
  ('Demo Officer',        'officer@civicconnect.example', '0000000002', '!', 'government', now(), true),
  ('Demo Citizen',        'citizen@civicconnect.example', '0000000003', '!', 'government', now(), false);
```

Then set each password, from `backend/`. It is typed at a hidden prompt.

```bash
npm run reset-staff-password -- admin@civicconnect.example
npm run reset-staff-password -- officer@civicconnect.example
npm run reset-staff-password -- citizen@civicconnect.example
```

Last, turn the third account into a citizen:

```sql
UPDATE users SET role = 'citizen' WHERE email = 'citizen@civicconnect.example';
```

This creates a demo citizen without email. Real citizens sign up on the site.

## Email (sign-up and forgot password)

Codes are sent through [EmailJS](https://www.emailjs.com/) from the backend only. In `backend/.env`:

```env
EMAILJS_SERVICE_ID=
EMAILJS_TEMPLATE_ID=
EMAILJS_PUBLIC_KEY=
EMAILJS_PRIVATE_KEY=
EMAIL_CODE_SECRET=
# EMAIL_DAILY_CAP=6
# EMAIL_RESET_DAILY_CAP=10
```

`EMAIL_CODE_SECRET` is your own random value of at least 32 characters. The EmailJS template's "To Email" is `{{to_email}}` and its body is `{{message}}`. Turn on *Account → Security → Allow EmailJS API for non-browser applications*. The site sends at most `EMAIL_DAILY_CAP` emails a day. Without these settings, sign-up and password reset show an error; verification is never skipped.

## Maintenance

All from the repository root unless noted. Read a script's header before running it.

| Task | Command |
|---|---|
| Reset an officer's or administrator's password | `npm run reset-staff-password -- <email>` in `backend/` |
| Replace old Bengaluru sample rows | `database/maintenance/replace_sample_data_demo.ps1` |
| Upgrade an older database | `database/maintenance/apply_012_demo.ps1` to `apply_016_demo.ps1`, in order |

## Tests

```bash
cd backend
npm test                      # in-memory, no database needed
npm run test:integration      # needs TEST_DATABASE_URL for a database named civicconnect_test
cd ../frontend
npm run build
```

`npm run lint` in `frontend/` still reports errors, and the old `frontend/lib/*.test.ts` files are partly out of date.

## Layout

```
backend/    Express 5 API        src/routes, src/services, src/middleware; scripts/; test/
frontend/   Next.js 16 site      app/, components/, lib/ (translations in lib/i18n.ts)
database/   schema.sql, seed.sql, migrations/, maintenance/
docs/       design documents and DEMO_SCRIPT.md (the documents may describe unbuilt features)
```

## API

| Area | Routes (under `/api`) |
|---|---|
| Accounts | `POST /auth/register`, `/login`, `/logout`; `GET /auth/me`; `PATCH /auth/profile/area`; `POST /auth/password/change`, `/password/forgot`, `/password/reset`; `POST /auth/email/send-code`, `/verify` |
| Complaints | `GET /reports`, `/nearby`, `/mine`, `/:id`, `/:id/history`, `/:id/comments`, `/:id/support`; `POST /reports`, `/:id/comments`, `/:id/support`; `DELETE /reports/:id/support` |
| Complaint work (staff) | `PATCH /reports/:id/status`, `/priority`, `/department`, `/resolve`; `GET /reports/departments`, `/stats`; `GET /analytics/...` |
| Budget | `GET /budget`, `/summary`, `/years`, `/manage`; `POST /budget`; `PATCH /budget/:id` |
| Alerts | `GET /alerts`; `POST /alerts`; `DELETE /alerts/:id` |
| Feedback | `POST /feedback/:reportId`; `GET /feedback/mine/:reportId`, `/feedback` |
| Forum | `GET /forum`, `/:id/replies`; `POST /forum`, `/:id/upvote` |
| Users (administrator) | `GET /users`; `POST /users/:id/deactivate`, `/reactivate` |

Sessions use an HttpOnly cookie; requests that change data need the `X-CC-CSRF: 1` header. Every permission is checked on the server.
