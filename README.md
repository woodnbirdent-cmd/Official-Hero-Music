# Official #Hero Music

Fan hub for **#Hero** (Christopher James Killion) — Christian hip-hop / Yahfamilia — at [officialheromusic.com](https://officialheromusic.com).

Dark black/white graffiti aesthetic. Next.js App Router + TypeScript + Tailwind.

## Local run

```bash
cd Official-Hero-Music
cp .env.example .env.local   # optional for now
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

```bash
npm run build
npm start
```

## Environment

See `.env.example`:

| Variable | Purpose |
|----------|---------|
| `NEXT_PUBLIC_SITE_URL` | Canonical site URL |
| `DATABASE_URL` | Neon Postgres connection string (pooled). New account. |
| `BETTER_AUTH_SECRET` | Session secret. `openssl rand -base64 32` |
| `BETTER_AUTH_URL` | Production site URL, e.g. `https://officialheromusic.com`. Leave unset on Preview. |
| `STRIPE_SECRET_KEY` | Stripe server key. Already set in Vercel. |
| `STRIPE_WEBHOOK_SECRET` | Signing secret for `POST /api/stripe/webhook` |
| `SHIPPO_API_TOKEN` | Live merch rates and paid-order sync. Already set in Vercel. VIP checkout skips live rates. |
| `BLOB_READ_WRITE_TOKEN` | Private Vercel Blob for unreleased audio. Set by connecting a **private** Blob store. `BLOB_STORE_ID` also works on Vercel via OIDC. |
| `ADMIN_EMAILS` | Comma-separated emails allowed to open `/admin`. Set to `woodnbirdent@gmail.com,hero@officialheromusic.com`. Everyone else is denied. |
| `RESEND_API_KEY` | Sends admin magic-link sign-in email, ticket emails, and sponsorship receipts. |
| `ADMIN_EMAIL_FROM` | From address for those emails. The domain must be verified in Resend. |
| `TICKETS_ON_SALE` | Set to `1` to open SET APART checkout. Unset keeps sales off, including in production. |
| `TICKET_TAX_MODE` | `added` (default) adds Eldon, MO sales tax (9.625%) as its own Checkout line. `included` treats the listed price as the amount charged. |
| `TICKET_CAPACITY` | Sellable SET APART tickets. Blank uses 350. The room holds 250–350, and a higher number is clamped to 350. |
| `TICKET_CHECKIN_PASSWORD` | Password for the door page at `/checkin`. |
| `OWNER_NOTIFY_EMAIL` | Sponsorship and volunteer notices. Defaults to `woodnbirdent@gmail.com` (Lee / Woodnbird). |
| `BOOKING_NOTIFY_EMAILS` | Book #Hero notices. Defaults to `woodnbirdent@gmail.com,hero@officialheromusic.com`. Reply-to is the requester. |

Membership tables are created on the first account request. `mailing_list` is created the same way (`CREATE TABLE IF NOT EXISTS`) the first time someone uses Join or the merch waitlist, an admin loads the email audience, or someone opens an unsubscribe link. No migration command has to run before merge. Paid plans use inline Stripe prices ($7 and $15 monthly), so no Price IDs are required. Enable the Stripe customer portal once in the Dashboard so “Manage billing” can open.

Unreleased songs live in `unreleased_tracks` (created on first use with `CREATE TABLE IF NOT EXISTS`) and are listed on `/members/early-access`. The first run copies Listen and Still There into that table once; removing a song later does not put it back. Audio stays in the private Blob store, up to 80 MB per MP3. Supporter and VIP stream a song from `GET /api/stream/[trackId]`. A signed-in `ADMIN_EMAILS` admin adds, replaces, hides, reorders, and removes songs at `/admin/unreleased`. That route re-checks the allowlist on every request, including Range seeks. Hidden songs stay off the member page; an admin can still preview them. The MP3s are not in git. There is no public URL and no download button. Free members see the list and an upgrade link to `/join`. Signed-out requests to the stream route get 401. Free requests get 403 unless the session is an allowlisted admin.

`/admin` is limited to `ADMIN_EMAILS`, checked on the server against the database email for every admin page, export, and action. Sign in at `/admin/sign-in`. Magic links expire in 5 minutes, are single-use, and are stored hashed. Password sign-in uses the same generic error for every failure. Admin sessions must be newer than 8 hours. A password is optional. After signing in, each admin can set or change their own password at `/admin/password`. Setting or changing it requires that same 8-hour session (sign in again with an email link when it is older), a same-origin request, and at least 12 characters. Changing a password also requires the current one. Common passwords are rejected, and breached passwords are rejected when the Have I Been Pwned range check answers. Other sessions are revoked after a successful change. Canceling a Stripe subscription or deleting a Stripe customer requires a sign-in from the last 15 minutes plus a typed confirmation, and neither happens unless that confirmation is present. `/admin` sends `noindex`, `no-store`, and is omitted from `robots.txt` and the sitemap.

The Stripe webhook at `POST /api/stripe/webhook` needs `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `checkout.session.completed`, `checkout.session.async_payment_succeeded`, and `checkout.session.expired`.

SET APART sponsorships, volunteers, tickets, and check-in use the same Neon Postgres database. Tables `show_orders` and `show_tickets` are created on first use (`CREATE TABLE IF NOT EXISTS` / `ADD COLUMN IF NOT EXISTS`). There is no separate ticketing vendor. The public page is `/set-apart` (linked in the nav and on Tour; `/tickets` redirects there). It lists ticket tiers near the top, then sponsorships and volunteer sign-ups. Ticket tiers (name, price, perks, and whether a shirt size is collected) stay in `src/lib/show-config.ts` only. Checkout stays off until `TICKETS_ON_SALE` is `1`. While it is off, the page still shows the tiers, prices, and a Tickets on sale soon state. The sellable cap defaults to 350. A paid Checkout is recorded from the Stripe webhook and again when the buyer lands on the success page, which emails one QR code per ticket through Resend. The confirmation includes the shirt size and the sales-tax amount. Volunteer sign-ups are free, stored in `show_orders`, and emailed to the volunteer and to Lee. `/checkin` redeems each code once and flags meet & greet and shirt size from the perks stored on that ticket. Older tickets can still show an early-access flag. Business sponsorship packages are Presenting ($1,500, 1 slot), Gold ($750, 2–3 slots), and Silver ($350, 4–6 slots). Community Sponsor is $10, $25, $50, $100, or a custom amount, with no extra deliverables. Copy says sponsorship, never donation. Preview deploys need test Stripe keys (`sk_test_...`); show checkout refuses a live key when `VERCEL_ENV` is not `production`. The public flyer is `public/show/set-apart-poster.jpg` (story crop: `set-apart-story.jpg`).

Forms (Join, Booking, Prayer, Merch list) use server actions and show lasting success UI. Join and the merch list save the address in `mailing_list` (lowercased, one row per email, source `join` or `waitlist`). That table is the Mailing list group on `/admin/email`. Account sign-up at `/sign-up` is separate and stays in the member groups. Booking requests are saved in `booking_requests` (created on first use), listed at `/admin/bookings`, and emailed from `ADMIN_EMAIL_FROM` with reply-to set to the requester. Prayer requests are logged server-side only.

## Pages / routes

| Route | Page |
|-------|------|
| `/` | Home |
| `/set-apart` | SET APART tickets, sponsorships, and volunteers (`/tickets` redirects here) |
| `/music` | Spotify + Apple embeds |
| `/videos` | YouTube embeds |
| `/merch` | Shop, plus an email list for new gear |
| `/community` | Give-back / testimony / prayer form |
| `/join` | Membership tiers and mailing list (`/support` redirects here) |
| `/members` | Member updates, early access, VIP downloads |
| `/account` | Current plan and billing |
| `/admin` | Private dashboard for `ADMIN_EMAILS` |
| `/booking` | Booking form |

PWA: `manifest.webmanifest` + icons in `/public`.

## Deploy on Vercel

1. Push this project to a **private** GitHub repo (do not use Adobe Portfolio).
2. Import the repo in [Vercel](https://vercel.com) → Framework Preset: Next.js.
3. Add env vars from `.env.example` as needed.
4. Deploy. Note the `*.vercel.app` URL.

### Point officialheromusic.com DNS to Vercel

In Vercel: Project → Settings → Domains → add `officialheromusic.com` and `www.officialheromusic.com`.

At your DNS provider:

| Type | Name | Value |
|------|------|-------|
| **A** | `@` | `76.76.21.21` |
| **CNAME** | `www` | `cname.vercel-dns.com` |

Wait for DNS propagation, then verify both domains in Vercel.

## Brand

Assets live in `public/` (logo-hero, logo-mark, logo-full, site-logo, og, favicon, photo-1, photo-2).

Artist: **#Hero** / Christopher James Killion · Jefferson City, MO · Yahfamilia.

## License

All rights reserved. Music and likeness © #Hero / YahFamilia Music.
