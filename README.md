# Lawaan NHS Lost & Found System

```
backend/    Node + Express + SQLite (the API)
frontend/   the website (html / css / js / assets)
```

The database is **SQLite**: one file, nothing to install besides Node.js.

## First-time setup

1. Install **Node.js 22 or newer** (https://nodejs.org).
2. In a terminal:
   ```
   cd backend
   npm install
   copy .env.example .env        (Mac/Linux: cp .env.example .env)
   ```
3. Open `.env` and set `JWT_SECRET` (any long random text).
   Also set `ADMIN_EMAIL` and `ADMIN_PASSWORD`, then create the admin account:
   ```
   npm run seed:admin
   ```
4. Start the server:
   ```
   npm run dev
   ```
5. Open **http://localhost:5000** — the backend serves the website too.
   (Live Server also works: open `frontend/index.html`, keep the backend running, and put your
   Live Server address in `CORS_ORIGIN`.)

The database file is created automatically at `backend/data/lost_found.db`.
- **Look inside it:** open the file with the free "DB Browser for SQLite".
- **Start fresh:** stop the server and delete `backend/data/lost_found.db` (then run `npm run seed:admin` again).
- **Back it up:** copy that file.
- **See everyone who registered / delete an account:** see "Managing accounts" below.
- Data from the old MongoDB version is not moved over.

## Managing accounts

**In the admin panel:** scroll to **Registered Accounts**.
- **Edit** turns the row into boxes so you can fix a typo in the name, email, role or LRN. Press **Save**
  (or Enter), or **Cancel** (or Esc). Passwords are never shown or changed here. Admin accounts can't be edited.
- **Delete** removes the account (see below).

Every table in the admin panel and on My Reports shows **5 rows per page** with **Previous** and **Next Page** buttons.

**In the terminal** (stop nothing, the server can keep running):
```
npm run list-users
npm run delete-user someone@email.com
npm run delete-user someone@email.com -- --yes      (skip the question)
```
(Options such as `--yes` or `--force` need the extra `--` before them.)

What deleting an account does:
- the account and **all of its lost and found reports and photos** are removed;
- a report from someone else that was matched with one of them goes back to *pending*,
  so it can be matched again instead of getting stuck;
- if that person is still logged in somewhere, their next click sends them to the login page.

Admin accounts can't be deleted from the panel. Each person's own account can't be deleted by themselves.
In the terminal an admin needs `--force`, and the last remaining admin can never be deleted.

## Tables

| Table | Holds |
|---|---|
| `users` | name, email, LRN (students), password hash, role |
| `lost_items` | what was lost, category, keywords, date, place, photo, status |
| `found_items` | the same for found items, plus the lost item it was matched with and the score |

Status is `pending`, then `matched`, then `returned`.

## How matching works

When someone reports a lost **or** found item, the server looks for the best waiting item of the
other kind in the same category.

| Clue | Points |
|---|---|
| Same category | 40 |
| Shared keywords (the lost item's name counts too) | 10 each, up to 30 |
| Same place (or one inside the other) | 30 (15) |
| Dates within 5 days | 20 |

An item is linked automatically at **60 or more** (change `MATCH_THRESHOLD` in `.env`), so the
same category alone is not enough. The admin then looks at the two photos and either approves the match with **Approve & Return**, or presses
**Decline** when the reports are not really the same item or one of them looks false. A declined pair goes
back to **Unmatched Items**, where the admin can press **Delete** on a false report (its photo is removed too).
Only waiting (unmatched) reports can be deleted that way.
Returned items are kept, not deleted, so My Reports shows the history.

## API

| Method | Address | Who |
|---|---|---|
| POST | `/api/auth/register`, `/api/auth/login` | everyone |
| GET | `/api/auth/me` | logged in |
| POST | `/api/lost`, `/api/found` (form-data, photo field is `photo`) | logged in |
| GET | `/api/lost/my`, `/api/found/my` | logged in |
| GET | `/api/admin/matches`, `/api/admin/unmatched`, `/api/admin/users` | admin |
| PUT | `/api/admin/approve/:foundId`, `/api/admin/decline/:foundId` | admin |
| DELETE | `/api/admin/unmatched/:type/:id` (type = `lost` or `found`) | admin |
| PUT | `/api/admin/users/:id` (name, email, role, lrn) | admin |
| DELETE | `/api/admin/users/:id` | admin |
| GET | `/api/health` | everyone |

## Checks

```
npm run test:api      # runs the whole backend on a throw-away database
npm run test:logic    # the matching rules
```

The optional approval email needs `EMAIL_USER` and `EMAIL_PASS` (a Gmail "app password") in `.env`.

## Putting it online (Railway, free plan)

1. Sign in at https://railway.com with GitHub. Choose **New Project**, then **Deploy from GitHub repo**, then `LNHS-Lost-Found`.
2. Add a **Volume** to the service with mount path **`/data`**. The database and photos live there, so they survive restarts.
3. In the service's **Variables** tab, add:
   ```
   JWT_SECRET=<a new long random text, not the one from your own .env>
   DB_PATH=/data/lost_found.db
   UPLOADS_DIR=/data/uploads
   ADMIN_EMAIL=<the admin's email>
   ADMIN_PASSWORD=<the admin's password, 6+ characters>
   ```
   Leave out `PORT` (Railway sets it) and `CORS_ORIGIN` (the site and the API share one address).
   Leave out `EMAIL_USER` / `EMAIL_PASS`: Railway's free plan blocks Gmail's mail ports, so the approval email stays off.
4. In **Settings, Networking**, choose **Generate Domain**. That `https://….up.railway.app` address is the website.
5. In **Settings**, turn on **Serverless** so the app sleeps when nobody is using it and the free monthly credit lasts.

Every start runs `seed:admin`, so the admin account from the variables always exists.
After the first deploy you may delete `ADMIN_PASSWORD` (keep `ADMIN_EMAIL`); otherwise each restart
sets the admin password back to that value.
Each `git push` to `main` redeploys the site automatically.
