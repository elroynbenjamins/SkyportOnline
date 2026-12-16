# Connecting the backend

The repo is already pointed at `rwjlpyeslvdzonfvavva.supabase.co`. Three
steps and it is multiplayer.

## 1. Create the schema

Dashboard → **SQL Editor** → New query → paste all of
[`supabase/ALL_IN_ONE.sql`](supabase/ALL_IN_ONE.sql) → **Run**.

That one file is every migration concatenated, verified to apply cleanly to
an empty database. It creates 108 airports, 7 aircraft types, the world
generator, the RPCs and the row level security.

If you prefer the CLI:

```bash
supabase link --project-ref rwjlpyeslvdzonfvavva
supabase db push
```

## 2. Set up sign-in

The sign-in gate reads `/auth/v1/settings` and offers only the methods your
project actually has switched on, so you never show a player a button that
leads to an error page. Enable one and it appears; no code change.

### Guest play

Dashboard → **Authentication** → **Providers** → **Anonymous** → enable.

A guest gets a real account, just an anonymous one, so `found_airline` ties
the airline to it exactly as it would to an email account. Turn this off and
the "Play as guest" button disappears.

### Email and password

Enabled by default. One decision to make, under **Authentication** →
**Providers** → **Email**:

| Confirm email | What happens | What it needs |
|---|---|---|
| **off** | Signing up returns a session immediately and play starts | nothing |
| **on** | A confirmation email is sent and must be clicked first | your own SMTP |

A free project's built-in email sender allows only **a couple of messages an
hour** and is meant for testing, so leaving confirmation on without custom
SMTP will lock real players out with "email rate limit exceeded". Either turn
confirmation off, or set up SMTP under **Project Settings** → **Authentication**
→ **SMTP Settings** before you share the link. The gate warns about the
confirmation step when it detects this setting is on.

This also affects **claiming a guest airline by email**, which sends the same
kind of confirmation.

### Google and Discord

Create the OAuth app with the provider, then paste the client ID and secret
into Dashboard → **Authentication** → **Providers**. The callback URL to give
the provider is shown on that same page and looks like:

```
https://YOUR-REF.supabase.co/auth/v1/callback
```

### URLs — do not skip this

Dashboard → **Authentication** → **URL Configuration**:

- **Site URL** — where the game is served, e.g.
  `https://yourname.github.io/YourRepo/`
- **Redirect URLs** — add the same URL, plus any other place you run it,
  e.g. `http://127.0.0.1:5173/`

OAuth and confirmation links come back to these. If the game's URL is not
listed, a player will be bounced somewhere else after signing in and will
appear not to be signed in at all.

## 3. Open it

```bash
npm run dev     # http://localhost:5173
```

First load founds you an airline, gives you a Dornier 228 and €100,000, and
puts you on the shared board. Open it in a second browser profile to watch
two carriers race for the same slot.

## Check it worked

In the SQL editor:

```sql
select count(*) from aerovia.airports;        -- 108
select * from public.aerovia_board() limit 5; -- the live slot board
select * from public.aerovia_leaderboard;     -- carriers, once any exist
```

To prove a client cannot cheat, run
[`supabase/tests/security.sql`](supabase/tests/security.sql). Every block
should print `blocked`.

## About the keys

- **Publishable** (`sb_publishable_…`) belongs in the browser. It is in
  `index.html` on purpose. On its own it can only do what row level
  security permits, and this schema gives clients no write grants at all.
- **Secret** (`sb_secret_…`) must never reach the browser or the repo. The
  game does not need it: there is no custom backend, so nothing server-side
  ever runs outside Postgres. If a secret key has been pasted anywhere
  public, rotate it under Settings → API Keys.

## Falling back

Delete or comment out `window.AEROVIA_CONFIG` in `index.html` and the game
runs entirely in the browser against `localStorage`, with no backend.
