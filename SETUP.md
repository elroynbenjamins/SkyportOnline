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

## 2. Turn on anonymous sign-in

Dashboard → **Authentication** → **Providers** → **Anonymous** → enable.

The client calls `signInAnonymously()` so a first-time player gets an
airline without making an account. Without this, the game will tell you it
could not sign in.

## 3. Open it

```bash
npm run dev     # http://localhost:5173
```

First load founds you an airline, gives you a Dornier 228 and €12,000, and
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
