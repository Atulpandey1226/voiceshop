# VoiceShop

Voice-first billing, khata (udhaar) and stock for small Indian kirana shops. The shopkeeper says
*"do kilo atta, half litre doodh, teen maggi … done"* in Hindi, English or Hinglish, and the bill is made.

This repository is the **web edition** (phase 1). The Android app comes next and will reuse `packages/core` unchanged.

## Run it on your computer

Needs Node.js 24 (same as CI) and Chrome (for voice).

```bash
npm install
(cd node_modules/@embedded-postgres/linux-x64 && node scripts/hydrate-symlinks.js)   # once, after install

npm run db:start     # terminal 1: local PostgreSQL, creates apps/server/.env, runs migrations
npm run dev:server   # terminal 2: API on http://127.0.0.1:8080. Login OTPs are printed here (by default)
npm run dev:web      # terminal 3: open http://localhost:5173
```

Always open `localhost:5173` (not `127.0.0.1`). A different address counts as a new device.

### Optional settings (`apps/server/.env`)

| Setting | Gives you | Guide |
|---|---|---|
| `SMS_PROVIDER=console` (default), `gchat` or `webhook` | Where login codes go: server log, a Google Chat space (testing only), or your SMS webhook | [docs/sms.md](docs/sms.md) |
| `PIN_LOGIN=true` | Sign up and log in with number + PIN; OTP is off. Testing only: the server refuses to start with it in production | |
| `AI_PROVIDER=groq` or `gemini`, `AI_API_KEY=` | AI help; the owner also switches it on under More → Dukaan settings | [docs/ai.md](docs/ai.md) |

**Never commit keys or webhook URLs.** They belong only in `apps/server/.env`, which Git ignores. Only the blank [`.env.example`](apps/server/.env.example) is shared. If a key is ever exposed, replace it at the provider.

After pulling new code, run `npm run db:start` again: it applies new database migrations.

| Command | Does |
|---|---|
| `npm test` | All tests (core + server; each run starts its own throwaway database) |
| `npm run test:e2e -w @voiceshop/web` | Browser tests (see [Tests](#tests)) |
| `npm run sms:test` | Local receiver that prints OTPs when `SMS_PROVIDER=webhook` points at it |
| `npm run typecheck` | TypeScript check of all three parts |
| `npm run build -w @voiceshop/web` | Production build of the web app into `apps/web/dist` |

To run it on a server, see the settings in [`apps/server/.env.example`](apps/server/.env.example) and [docs/security.md](docs/security.md#before-going-live).

## What's where

```
packages/core/     Shared logic, no I/O: voice parser, money and bill maths, units, permissions, input schemas
  src/parser.ts      sentence → commands        src/bill.ts         totals, discounts, returns
  src/normalize.ts   Hindi/English spellings    src/permissions.ts  owner / manager / staff rules
  src/spoken-list.ts pauses, transcripts        src/starter.ts      ready-made item lists
  src/manage.ts      stock, khata, wholesaler and "open screen" sentences
  src/profit.ts      CP / SP / profit, and the price a margin suggests
  src/trend.ts       naming day / week / month buckets and the change between them
  test/voice-corpus/ sample shop sentences the parser is measured against

apps/server/       API (Fastify + PostgreSQL)
  src/routes/        one file per area: auth, shops, items, customers, billing, stock, expenses, reports, whatsapp,
                     supplier-bills, ai
  src/lib/           crypto, tokens, rate limits, SMS, AI client, WhatsApp message text
  migrations/        database schema, in order (add a new file; never edit an applied one)

apps/web/          React web app
  src/screens/       Billing (own folder), Items, Khata, Stock, Reports, Profit, Trend, More
  src/voice.ts       microphone and speech        src/api.ts   API calls and login tokens
  src/shop-commands.ts  what the spoken shop commands do (shared by both mics)
  e2e/               browser tests (Playwright) + e2e/server.ts, the test server they run against

docs/              architecture.md · voice.md · security.md · ai.md · sms.md
```

Start with [docs/architecture.md](docs/architecture.md) for how the parts fit together. To teach the voice parser a new word, see [docs/voice.md](docs/voice.md).

## What it does today

- **Login:** phone OTP, PIN, owner box at login (skips the new-device wait), device approval for staff, owner PIN for risky actions.
- **Billing:** by voice or typing. Several items in one sentence, amount-based ("100 rs ka tel"), sawa/saadhe/paune/dedh/dhai, half/quarter, ml/g, peti/bora/dozen packs. List mode (say everything, then "done"). Hold up to 5 bills, undo. The draft survives a reload.
- **Ready list:** kirana (225 items), medical, hardware, stationery, imported in one tap; oil and milk by kg or litre.
- **AI help (optional, off by default):** reads spoken bills and stock counts first, and the app's own rules check it. When both agree, bill items are added straight away; when they differ, a check sheet opens first. If the AI is off, slow or out of quota, the rules work alone. It also answers report questions and reads wholesaler bills. Details and limits: [docs/ai.md](docs/ai.md).
- **Payment:** cash with change, UPI QR for the exact amount, card, udhaar with a credit limit. Returns, voids (reason + owner PIN).
- **Khata:** customers, opening udhaar from the paper khata, payments received, edit customer, erase on request.
- **Stock:** full list with search and value, stock in (by unit or peti) with average cost, count by screen or voice, history per item, damage/expiry/count adjustments, low-stock alerts, pack sizes.
- **Voice for the whole shop:** a mic on the Stock tab too: count a shelf aloud and save it once, goods in, reduce stock, low-stock limit, purchase price, rename or remove items, stock questions, open a khata, pay a wholesaler, open any screen. [All commands](docs/voice.md#spoken-words-the-shopkeeper-should-know).
- **Wholesaler bills:** photo stored, AI reads it, checked lines add stock and cost once, amount owed per wholesaler.
- **WhatsApp (click-to-send):** bill receipt, udhaar reminder with UPI ID, payment received, owner's daily summary.
- **Reports:** sales, payment split, top items, sales by hour, udhaar, staff voids/returns, expenses. Audit log, CSV export.
- **Day, week, month:** the same shop broken down by day (14), week (8) or month (6) — sales, bills, profit after expenses, and
  each bucket against the one before it in percent, with the best one named. Quiet days are zero buckets, not gaps, and the
  bucket still in progress is marked so it is not read as a fall. Weeks start on Monday; every bucket is an IST calendar day.
- **Profit:** purchase price (CP), selling price (SP) and profit for every item sold, with the margin each came to.
  Cost is taken from the bill, as it stood when the item was sold, so re-pricing today never rewrites last month's profit.
  Items sold before anyone filled in a purchase price are kept out of the total and listed instead, with a one-screen way to
  fill them in (busiest first). The shop's margin (CP + 10% by default) gives each item a **suggested** price, offered only
  where the shelf price earns less than that — a price never changes until the shopkeeper taps it. Items selling at or below
  cost are flagged.
- **Staff:** managers and staff with fixed permissions the owner can adjust.

## Tests

| Suite | Count | Covers |
|---|---|---|
| `packages/core` | 495 | Voice parser (incl. a corpus of shop sentences, Devanagari), money, bill, profit and trend maths (property-based), units, permissions |
| `apps/server` | 182 | Every API endpoint, permissions, cross-shop isolation (row-level security), append-only history, login and PIN security |
| `apps/web/e2e` | 115 | The real web app in Chromium at phone size, against the real API and a throwaway database |

The browser tests drive the app like a shopkeeper: OTP login and PIN, billing by typing and by voice (a fake microphone, Hinglish
and Devanagari, list mode, "haan" by voice), cash / UPI / card / udhaar with credit limit and owner PIN, hold and resume, undo,
khata payments and opening udhaar, items and pack sizes, Ready list import, stock counts and damage, wholesaler bills read by AI,
returns and voids, staff permissions, reports, profit per item with the price its margin suggests, filling in missing purchase
prices, the day / week / month breakdown, app lock, CSV export, and that a double tap never saves anything twice.
AI answers are scripted, so no key is needed. Security checks: HTML in names never runs, login tokens are not readable by page
scripts, and the Content-Security-Policy blocks outside scripts.

First time only: `npx playwright install --with-deps chromium` (Linux needs the `--with-deps` system libraries, which need sudo).
If Chromium then fails to start with `libnspr4.so: cannot open shared object file`, the libraries Playwright downloaded are not on
the loader path; prefix the run with
`LD_LIBRARY_PATH="$HOME/.cache/ms-playwright/libs/root/usr/lib/x86_64-linux-gnu:$LD_LIBRARY_PATH"`.
On failure, `apps/web/test-results/` has a screenshot and a trace per test (`npx playwright show-trace <trace.zip>`).
CI runs all three suites on every push.

## Still to do

| | |
|---|---|
| Next | Connect the SMS webhook to a DLT gateway ([docs/sms.md](docs/sms.md); needed before any real shop can log in) |
| Then | Hosting (AWS Mumbai; needs a server and PostgreSQL, so static hosting such as Amplify is not enough) · pilot with 10–20 shops · grow the voice corpus with real shop sentences |
| Later (phase 2+) | Android app with offline sync · GST invoices · printer · automatic WhatsApp (Business API) |

The web edition's features are complete: everything left needs an account, a server or a real shop, not more code.

Known limits: the web app needs the internet (no offline mode until Android); the voice corpus was written by us, not recorded in shops; Ready list prices and kg/litre factors are rough starting values.
