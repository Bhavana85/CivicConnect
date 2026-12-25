# CivicConnect: 5-minute demo

## Before you start

1. Stop old servers, then run `npm ci` in `backend/` and `frontend/`.
2. Start both servers (README, step 4) and open <http://localhost:3000> in English.
3. Run the sample-data replacement script if the database still shows Bengaluru rows.
4. Have three accounts ready and tried once: **Citizen** (email already verified), **Officer**, **Administrator**.
5. Keep a small photo (PNG or JPG) on the desktop.
6. Use two browser windows: a normal one for the citizen and a private one for staff. Then you sign in only once for each.

Do not demonstrate sign-up or "Forgot password" unless you have tested EmailJS that day (6 emails a day by default).

## Script

| Time | Account | Do | Say |
|---|---|---|---|
| 0:00 | Not signed in | Home page. Open **Budget**: show the totals and one department filter. Open **Alerts**. Switch to **ಕನ್ನಡ** on the Alerts page, then back. | Public information needs no account. The rows marked "Sample" are examples. |
| 0:50 | Citizen | Sign in. **Report Issue**: click the map near the centre, choose *Water Supply Issue*, type a title and description, drag the photo onto the photo box, **Submit Report**. Open **My Complaints**. | The complaint carries its location and photo. Hidden photo data is removed. |
| 1:50 | Officer | Sign in on the **Government** tab. Find the complaint, **Update Status**, *Transition to: Under Review*, **Apply Status Transition**. Repeat for *Verified*. | Status moves only in allowed steps, and each step is recorded. |
| 2:30 | Officer | **Update Status** again: choose priority *Critical*, **Save Priority**; choose a department, **Save Department**; show the audit trail. Then apply *Assigned*, *In Progress*, *Resolved*, one at a time, with a short remark on the last. | Officers triage and assign; the history shows who did what. |
| 3:40 | Citizen | Refresh **My Complaints**, open the complaint: it shows *Resolved*. Give a rating and a comment, send. | The citizen closes the loop. |
| 4:10 | Administrator | Sign in on the **Government** tab. Show the feedback just sent. In **Manage budget items**, edit one spent amount. Show the account list with deactivate and reactivate. | Only administrators change budget items and accounts. The server checks every permission. |
| 4:50 | — | Switch the dashboard to **ಕನ್ನಡ**. | The interface is in English and Kannada. |

## If something goes wrong

- *The site cannot reach the server*: check <http://localhost:5000/health>, and that the site is on port 3000.
- *Sign-in is refused*: officers and administrators use the **Government** tab. After several wrong passwords the account is locked for a while.
- *A citizen cannot report*: the account's email is not verified.
- Do not open the Kannada version of **My Complaints** or the home page during the demo: parts of them are still in English.
