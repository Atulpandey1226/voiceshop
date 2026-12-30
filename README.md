# VoiceShop

**Billing, udhaar and stock for a small Indian kirana shop — worked by speaking, not typing.**

A shopkeeper with four customers at the counter cannot type. So VoiceShop listens instead. The shopkeeper
says the sale out loud, in Hindi, English or whatever mixture comes naturally, and the bill is made:

> *"do kilo atta, half litre doodh, teen maggi, sawa kilo cheeni … done"*

| | | |
|---|---|---|
| `do kilo atta` | 2 kg × ₹40 | ₹80 |
| `half litre doodh` | 500 ml × ₹66/l | ₹33 |
| `teen maggi` | 3 × ₹14 | ₹42 |
| `sawa kilo cheeni` | 1.25 kg × ₹46 | ₹57.50 |
| | **Total** | **₹212.50** |

It also understands `sau rupay ka tel` (bill backwards from the amount), `dedh kilo`, `paune do`,
`ek peti Pepsi`, `aadha dozen`, and plenty of other ways a shop actually speaks. Nothing is read from a
barcode and nothing needs a keyboard.

This repository is the **web edition (phase 1)**. The Android app is phase 2 and will reuse
`packages/core` — the parser, the money maths, the permission rules — without changes.

---

## Contents

- [Why it is built this way](#why-it-is-built-this-way)
- [Quick start](#quick-start)
- [What it does](#what-it-does)
- [How it is built](#how-it-is-built)
- [The API](#the-api)
- [Data model](#data-model)
- [Tests](#tests)
- [Running it for real](#running-it-for-real)
- [Still to do](#still-to-do)
- [Known limits](#known-limits)

---

## Why it is built this way

Most billing apps assume a desk, a keyboard and a person free to use them. A kirana counter has none of
those. Four decisions follow from that, and they shape nearly every file in the repo:

**1. Speech is the input, not a feature bolted on.** The parser is a pure function in `packages/core`
with no network and no AI in its path. It has to work when the data pack has run out, so AI is an
optional second opinion (below), never the thing standing between a sentence and a bill.

**2. The shopkeeper's judgement wins.** The app suggests; it never quietly changes. A suggested selling
price appears beside an item and waits to be tapped. A count read by AI is checked against the app's own
rules before anything is saved. Where the two disagree, a check sheet opens instead of a guess being
written down.

**3. Money is never a floating-point number.** Every amount is an integer of paise (₹12.50 = `1250`) and
every quantity an integer of thousandths of a unit (1.5 kg = `1500`). A shop's books cannot drift by a
paisa because of binary fractions, so the type system is not allowed to let them.

**4. History is written once.** Bills, bill lines, the khata ledger, stock movements, expenses and the
audit log are append-only — enforced by database triggers and by withholding `UPDATE`/`DELETE` from the
API's own role. A mistake is corrected by a *new* entry (a void, a return, an adjustment), never by
editing yesterday's. This is what makes the books defensible months later, and it is why re-pricing an
item today cannot rewrite last month's profit.

---

## Quick start

### You need

| | |
|---|---|
| **Node.js 24** | Same version CI uses. Older majors are not tested |
| **Google Chrome** | For voice. The Web Speech API is Chrome-only today; everything else works in any modern browser |
| **Linux / macOS / WSL** | Development is done on WSL2; the embedded PostgreSQL ships Linux and macOS binaries |

No PostgreSQL install is needed for development — `npm run db:start` brings up its own.

### Install and run

```bash
npm install
(cd node_modules/@embedded-postgres/linux-x64 && node scripts/hydrate-symlinks.js)   # once, after install

npm run db:start     # terminal 1: PostgreSQL on 54329 + roles + migrations, writes apps/server/.env
npm run dev:server   # terminal 2: API on http://127.0.0.1:8080. Login codes are printed here
npm run dev:web      # terminal 3: open http://localhost:5173 in Chrome
```

Open **`localhost:5173`**, not `127.0.0.1:5173`. The two are different origins, so the second counts as a
new device and starts the new-device wait all over again.

`npm run db:start` is also how you apply new migrations: run it again after every `git pull`.

### Your first five minutes in the app

1. Enter any phone number. The 6-digit code is printed in the **server** terminal — copy it from there.
2. Tick **"Main dukaan ka malik hoon"** (I am the shop owner) at login, or a new device waits 24 hours for approval.
3. Name the shop, pick **Kirana**, then Saman → **"Ready list se items jodo"** to import 225 everyday items with prices,
   spellings and pack sizes already filled in.
4. Go to **Bill**, hold the mic and say *"do kilo atta aur teen maggi"*. Chrome will ask for the
   microphone once.
5. Not in a position to talk? Type the same sentence in the box beside the mic. It goes through the exact
   same parser, which is also how the browser tests drive the app.

### Commands

| Command | Does |
|---|---|
| `npm run db:start` | Start the development database, create roles, apply migrations, write `.env` |
| `npm run dev:server` | API with reload on save |
| `npm run dev:web` | Web app with reload on save |
| `npm test` | Core + server tests. Each server run starts its own throwaway database |
| `npm run test:e2e -w @voiceshop/web` | Browser tests (builds the app first — see [Tests](#tests)) |
| `npm run typecheck` | TypeScript across all three packages |
| `npm run build -w @voiceshop/web` | Production build into `apps/web/dist` |
| `npm run sms:test` | Local receiver that prints OTPs when `SMS_PROVIDER=webhook` points at it |

### Optional settings

Development needs none of these; `npm run db:start` writes a working `apps/server/.env` with fresh random
secrets. Add them when you want the extras:

| Setting | Gives you | Guide |
|---|---|---|
| `SMS_PROVIDER=console` (default) · `gchat` · `webhook` | Where login codes go: the server log, a Google Chat space, or your own SMS webhook | [docs/sms.md](docs/sms.md) |
| `PIN_LOGIN=true` | Sign up and log in with number + PIN, no OTP. **Testing only** — the server refuses to start with it in production | |
| `AI_PROVIDER=groq` · `gemini` + `AI_API_KEY=` | AI help. The owner must also switch it on in More → Dukaan settings | [docs/ai.md](docs/ai.md) |

> **Never commit keys or webhook URLs.** They belong only in `apps/server/.env`, which Git ignores; only
> the blank [`.env.example`](apps/server/.env.example) is shared. If a key is ever pushed, treat it as
> burnt and replace it at the provider — rewriting history is not enough.

---

## What it does

### Billing

- **By voice or by typing**, both through the same parser. Several items in one sentence; list mode (say
  everything, then *"done"*).
- **The ways a shop counts:** `sawa` / `saadhe` / `paune` / `dedh` / `dhai`, half and quarter, ml and
  grams against a litre or kilo item, packs — `peti`, `bora`, `box`, `packet`, `dozen`.
- **Backwards from money:** `sau rupay ka tel` works out the quantity from the price.
- **Mistakes are cheap:** undo, hold up to 5 bills at once and come back to them, and a draft that
  survives a reload or a dead battery.
- **Payment:** cash with change calculated, a UPI QR for the exact amount, card, or udhaar against the
  customer's credit limit. Returns and voids need a reason, and a void needs the owner's PIN.
- **Ready lists:** 332 starter items in one tap — kirana (225), medical (31), hardware (39),
  stationery (37) — with aliases and pack sizes, oil and milk sellable by either kg or litre.

### Khata (udhaar)

Customers, the opening balance carried over from the paper khata (once per customer, enforced by the
database), payments received, per-customer ledger, credit limits, and erase-on-request — which keeps the
amounts for the books but removes the name and number.

### Stock

The full list with search and total value, stock in by unit or by peti with a running average cost,
counting a shelf by screen or by voice, per-item movement history, damage / expiry / count adjustments,
low-stock alerts, and pack sizes per item.

### Money: profit, trend, reports

| | |
|---|---|
| **Profit per item** | Purchase price, selling price and profit for everything sold, with the margin each came to. Cost is read from the bill line as it stood **at the moment of sale**, so re-pricing today never rewrites last month's figures |
| **Missing purchase prices** | Items sold before anyone wrote down a cost are kept *out* of the total rather than silently valued at zero, and listed separately with a one-screen way to fill them in, busiest item first |
| **Suggested prices** | The shop's margin (CP + 10% by default, editable) suggests a selling price — offered only where the shelf price currently earns *less* than that, since suggesting a cut would talk the shop out of its own profit. A price only changes when the shopkeeper taps it |
| **At a loss** | Anything selling at or below cost is flagged |
| **Day, week, month** | The same shop by day (14), week (8, Monday start) or month (6): sales, bills, profit after expenses, and each bucket against the one before it in percent, with the best one named. Quiet days are zero buckets, not gaps, and the bucket still in progress is marked so it is not read as a collapse |
| **Reports** | Sales, payment split, top items, sales by hour, udhaar outstanding, staff voids and returns, expenses |
| **Records** | Hash-chained audit log with a verify endpoint, and CSV export |

### Voice beyond the bill

**Every tab listens** — one shared mic component, one mic on at a time. On **Stock** it collects a shelf
count and saves it in one go; on the other four tabs it answers and acts straight away: take goods in or out,
set a low-stock limit, record a purchase price, rename or remove an item, ask what is left, what something
earns or what to charge, open a customer's khata, pay a wholesaler, or just say which screen to go to. A bill
sentence spoken away from the Bill tab is never guessed at — it says where to go instead.
[Every command is listed here.](docs/voice.md#spoken-words-the-shopkeeper-should-know)

### Who hears the shop — Chrome, or this phone

Two recognisers sit behind one `listen()`, chosen in **More → "Aawaz (mic) settings"**:

| | Browser (Chrome) | This phone (offline) |
|---|---|---|
| Needs the internet | yes, every phrase | only the first download |
| Where the audio goes | Google's servers | nowhere; it stays on the device |
| Cost per phrase | — | — |
| First use | — | ~32 MB (Hindi, Marathi, Urdu), then cached |

The offline engine is [TinyASR](https://github.com/dkaraush/tinyasr) (Telegram's INT4 Zipformer, Apache 2.0)
running on WebAssembly. It uses the `hi` pack rather than `hi-Deva` on purpose: it writes Devanagari but
keeps English words as English, which is how a shop speaks — *"do kilo Maggi"*, *"Parle G ka rate"*.

**It is off by default, and not yet recommended for daily use.** Hindi accuracy is good (five test clips came
back word-perfect), but on a low-end laptop the *streaming* path measured **0.93× realtime** — it cannot keep
up with continuous speech. The full-context path over a finished recording runs at **3×**, so push-to-talk is
the shape that fits; that is the next step before this becomes the default.

### AI help — optional, off by default

When a key is configured *and* the owner switches it on, AI reads spoken bills and stock counts first and
the app's own rules then check it. Agreement means the items are added straight away; disagreement opens
a check sheet. If AI is off, slow, or out of quota, the rules carry on alone — it is never in the
critical path. It also answers report questions in plain Hindi and reads a photographed wholesaler bill
into stock lines for approval. Limits and provider notes: [docs/ai.md](docs/ai.md).

### WhatsApp — click to send

The server builds a `wa.me` link and the shopkeeper taps send: bill receipt, udhaar reminder with the UPI
ID, payment received, and the owner's daily summary. Nothing is ever sent automatically.

### People and safety

Owner, manager and staff with 29 named permissions the owner can adjust. Some are owner-only whatever the
overrides say; some demand a fresh owner PIN every time (voiding a bill, changing UPI details, exporting
data). Staff can never void a bill, change a price, or see what anything cost.
Full design: [docs/security.md](docs/security.md).

---

## How it is built

```
A sentence ──▶ packages/core (pure, no I/O)  ──▶ apps/server (Fastify + PostgreSQL)
               parse · match · price · check       recompute · authorise · append
                                                           │
               apps/web (React) ◀──────────────────────────┘
               mic · screens · one spoken-command module shared by both mics
```

The browser's total is only a preview. The server recomputes every bill with the same `packages/core`
code, and the database checks the arithmetic again at commit (`total = subtotal − discount + round_off`,
and the lines must sum to the subtotal).

### Repo map

```
packages/core/            Shared logic. No I/O, no framework — reused unchanged by the Android app.
  src/parser.ts             sentence → commands (the spine)
  src/normalize.ts          Hindi/English/Devanagari spellings → one form
  src/numbers.ts            do, dhai, sawa, half, dozen → integers
  src/match.ts              a spoken name → an item in this shop's catalogue
  src/resolve.ts            quantity + unit + pack → thousandths of the item's unit
  src/bill.ts               totals, discounts, round-off, returns
  src/money.ts              integer paise, safe division, percentage change
  src/profit.ts             CP / SP / profit, and the price a margin suggests
  src/trend.ts              naming day / week / month buckets and the change between them
  src/manage.ts             stock, khata, wholesaler and "open that screen" sentences
  src/permissions.ts        owner / manager / staff, and what needs the owner's PIN
  src/schemas.ts            every API request and response shape (zod)
  src/starter.ts            the four ready-made catalogues
  src/spoken-list.ts        pauses and partial transcripts while someone is still talking
  test/voice-corpus/        609 shop sentences the parser is scored against, + a fixture catalogue

apps/server/              API: Fastify + PostgreSQL. 82 endpoints.
  src/routes/               one file per area: auth, shops, items, customers, billing, stock,
                            expenses, reports, whatsapp, supplier-bills, ai
  src/context.ts            inShop · require (permissions) · idempotent · audit
  src/lib/                  crypto, tokens, rate limits, SMS, AI client, WhatsApp text
  migrations/               schema in order — add a file, never edit an applied one

apps/web/                 React + Vite. Six tabs: Bill · Saman · Khata · Stock · Hisaab · More
  src/screens/              Billing (own folder), Items, Khata, Stock, Reports, Profit, Trend, More
  src/ShopMic.tsx           the mic all six tabs share, and the one that answers on four of them
  src/shop-commands.ts      what each spoken command does — shared by all three mic handlers
  src/voice/                microphone and speech, one folder per engine
    browser.ts              the browser's own recogniser (default)
    tinyasr.ts              TinyASR on WebAssembly: offline, opt-in
    assets.ts               the language model, fetched once and cached
  src/api.ts                API calls, login tokens, retries
  e2e/                      Playwright tests + e2e/server.ts, the test server they run against

docs/                     architecture.md · voice.md · security.md · ai.md · sms.md
```

Start with [docs/architecture.md](docs/architecture.md) for how a request travels through the layers.
To teach the parser a new word, [docs/voice.md](docs/voice.md#teaching-it-a-new-word) is a step-by-step.

### Rules the code relies on

These are not style preferences. Breaking one breaks the books.

- **Integer paise and integer thousandths.** No floats anywhere near money or quantity.
- **The server recomputes every bill.** Never trust a total the browser sent.
- **History is append-only.** Triggers and grants enforce it; correct by adding, never by editing.
- **The shop id comes from the signed token, never from the request.** Every shop table has
  `FORCE ROW LEVEL SECURITY` and the API connects as a role that is not the owner and cannot bypass it —
  so a route that forgets a `where shop_id =` still cannot leak another shop's data. Tests attempt a
  cross-shop read and write on every table.
- **Every write that moves money or stock carries a `client_id`.** A retry returns the stored result; the
  same id with a different body is a conflict, not a second bill. A double tap can never charge twice.

### Conventions when changing things

| Change | How |
|---|---|
| Database schema | A new file in `apps/server/migrations/`. Never edit one that has been applied |
| A new endpoint | Add it to the inventory list in `apps/server/test/routes.test.ts` — CI fails on an unclassified route, which is deliberate |
| A new voice intent | Add it to the `Command` union *and* to `INTENT_RISK`; the union makes TypeScript insist |
| A new shop setting | Add it to `ShopSettings` in `schemas.ts` with a default. Settings are read through the schema, so no migration is needed |
| New money maths | It goes in `packages/core` with a property-based test, not in a route |

---

## The API

All endpoints live under `/v1`. Access tokens are Ed25519 JWTs kept in memory only (15 minutes); the
refresh token is an `httpOnly; SameSite=Strict` cookie scoped to `/v1/auth` with reuse detection that
kills the whole session family. Requests are validated against strict schemas — unknown fields are
rejected, not ignored.

| Area | Endpoints |
|---|---|
| Health, login | `GET /health` · `POST /auth/otp/request` · `POST /auth/otp/verify` · `GET /auth/options` · `POST /auth/pin/login` · `POST /auth/pin/signup` · `POST /auth/token/refresh` · `POST /auth/logout` |
| Account, devices | `GET /me` · `POST /shops` · `POST /auth/pin` · `POST /auth/pin/verify` · `GET /auth/devices` · `POST /auth/devices/:id/approve` · `POST /auth/devices/:id/revoke` · `POST /auth/approve` |
| Shop, staff | `GET /shops/current` · `PATCH /shops/current` · `PUT /shops/current/payment-settings` · `DELETE /shops/current/example-data` · `GET /members` · `POST /members` · `PATCH /members/:userId` · `DELETE /members/:userId` |
| Items | `GET /items` · `POST /items` · `GET /items/:id` · `PATCH /items/:id` · `POST /items/:id/archive` · `POST /items/:id/aliases` · `DELETE /items/:id/aliases/:aliasId` · `GET /items/:id/movements` · `GET /items/without-cost` · `POST /items/costs` |
| Catalogue | `GET /catalogue/starter` · `POST /catalogue/starter/import` |
| Billing | `POST /bills` · `GET /bills` · `GET /bills/:id` · `POST /bills/:id/void` · `POST /bills/:id/returns` · `GET /payments/pending` · `POST /payments/:id/confirm` |
| Customers, khata | `GET /customers` · `POST /customers` · `GET /customers/:id` · `PATCH /customers/:id` · `GET /customers/:id/ledger` · `POST /customers/:id/payments` · `POST /customers/:id/opening` · `POST /customers/:id/erase` |
| Stock | `POST /stock/in` · `POST /stock/adjust` · `POST /stock/changes` · `GET /stock/update` |
| Wholesaler bills | `POST /supplier-bills` · `GET /supplier-bills` · `GET /supplier-bills/:id` · `GET /supplier-bills/:id/image` · `POST /supplier-bills/:id/save` · `POST /supplier-bills/:id/paid` · `POST /supplier-bills/pay` · `DELETE /supplier-bills/:id` |
| Money out | `POST /expenses` · `GET /expenses` |
| Reports | `GET /reports/summary` · `GET /reports/profit` · `GET /reports/trend` · `GET /audit` · `GET /audit/verify` · `GET /exports/:entity` |
| WhatsApp links | `GET /whatsapp/bills/:id` · `GET /whatsapp/customers/:id/reminder` · `GET /whatsapp/customers/:id/payments/:paymentId` · `GET /whatsapp/daily-summary` |
| AI (optional) | `GET /ai/status` · `POST /ai/voice` · `POST /ai/count` · `POST /ai/ask` · `POST /ai/supplier-bills/:id/read` |
| Privacy | `POST /privacy/delete-account` · `DELETE /privacy/delete-account` |

`GET /reports/trend?group=day|week|month` is the day/week/month breakdown; `GET /reports/profit?period=`
is profit per item. Both need `report.full`, and every cost or profit figure in them additionally needs
`cost.view` — without it the response carries no cost field at all, rather than a blanked-out one.

---

## Data model

28 tables across 6 migrations. The shapes worth knowing before reading the code:

| Group | Tables | Note |
|---|---|---|
| People and access | `users` `devices` `refresh_tokens` `used_tokens` `otp_codes` `shop_members` | Phone numbers are encrypted (AES-256-GCM, per-shop keys) and looked up by a keyed HMAC, so the same customer cannot be linked across two shops |
| The shop | `shops` `number_series` `device_series` | Bill numbers come from a per-shop series, with a per-device series so two phones never collide |
| Catalogue | `items` `item_aliases` `item_units` `item_price_history` | Aliases are what makes voice work: *aata*, *gehun atta* and *atta* all find one item |
| Stock | `stock_movements` `item_stock` `purchases` | Movements are the truth and append-only; `item_stock` is the running total kept in step with them |
| Selling | `bills` `bill_lines` `payments` | A line stores the cost **as it was at the moment of sale**, which is what makes historical profit stable. A credit note is a bill with negative quantities, so returns net off both sales and cost with no special case |
| Khata | `customers` `customer_ledger` | Append-only; the opening balance is capped at one per customer by a unique index |
| Money out | `expenses` `supplier_bills` `supplier_bill_images` | A wholesaler bill keeps the photo, the lines read from it, and what is still owed |
| Safety net | `applied_ops` `audit_log` `data_requests` `ai_usage` | `applied_ops` is the idempotency store; `audit_log` is hash-chained; `ai_usage` holds one row per day for the whole server and no shop data |

---

## Tests

| Suite | Count | Covers |
|---|---|---|
| `packages/core` | **792** | The voice parser against a corpus of shop sentences (incl. Devanagari), money / bill / profit / trend maths — the arithmetic property-based — units, permissions |
| `apps/server` | **182** | Every one of the 82 endpoints, permissions, cross-shop isolation under row-level security, append-only enforcement, login and PIN security |
| `apps/web/e2e` | **121** | The real built app in Chromium at phone size, against the real API and a throwaway database |

```bash
npm test                              # core + server
npm run test:e2e -w @voiceshop/web    # browser tests (builds first — see the warning below)
```

The browser tests drive the app the way a shopkeeper would: OTP login and PIN, billing by typing and by
voice (a fake microphone, Hinglish and Devanagari, list mode, saying *"haan"*), cash / UPI / card /
udhaar with a credit limit and the owner's PIN, hold and resume, undo, khata payments and opening
balances, items and pack sizes, Ready list import, stock counts and damage, a wholesaler bill read by AI,
returns and voids, staff permissions, reports, profit per item with its suggested price, filling in
missing purchase prices, the day/week/month breakdown, app lock, CSV export, and that a double tap never
saves anything twice. AI answers are scripted, so no key is needed. Security is checked too: HTML in a
customer's name never runs, login tokens cannot be read by page scripts, and the Content-Security-Policy
blocks an outside script.

**Playwright tests the built `dist`, not your dev server.** `npm run test:e2e` builds first; bare
`npx playwright test` does not — run it after changing a screen and you are testing the previous build.
Run it from `apps/web`, too: from the repo root Playwright picks up the vitest files as well.

First time only: `npx playwright install --with-deps chromium` (the `--with-deps` system libraries need
sudo on Linux).

| Problem | Fix |
|---|---|
| `libnspr4.so: cannot open shared object file` | The libraries Playwright downloaded are not on the loader path. Prefix the run with `LD_LIBRARY_PATH="$HOME/.cache/ms-playwright/libs/root/usr/lib/x86_64-linux-gnu:$LD_LIBRARY_PATH"` |
| A test fails and you want to see why | `apps/web/test-results/` holds a screenshot and a trace per failure: `npx playwright show-trace <trace.zip>` |

CI runs typecheck, all three suites and `npm audit` on every push.

---

## Running it for real

The web app is a static build, but the API needs a Node process and a PostgreSQL database — static-only
hosting such as Amplify is not enough. Set the variables in
[`apps/server/.env.example`](apps/server/.env.example) (three database roles, four secrets, the SMS
webhook) and work through the checklist in
[docs/security.md](docs/security.md#before-going-live) before any real shop logs in. The server refuses
to start in production with the console SMS provider or with `PIN_LOGIN=true`.

## Still to do

| When | What |
|---|---|
| **Next** | Connect the SMS webhook to a DLT-registered gateway — needed before any real shop can receive a login code ([docs/sms.md](docs/sms.md)) |
| **Then** | Hosting on AWS Mumbai (server + PostgreSQL) · a pilot with 10–20 shops · grow the voice corpus from what those shops actually say |
| **Phase 2+** | The Android app with offline sync · GST invoices · thermal printer · automatic WhatsApp through the Business API |

The web edition's features are complete. Everything above needs an account, a server or a real
shopkeeper — not more code.

## Known limits

- **No offline mode** for the shop's data. The web app needs the internet; offline-first arrives with the
  Android app. *Speech* can already run offline (see above), but the rest of the app cannot.
- **The voice corpus was written by us**, not recorded in shops. Treat the accuracy figure as provisional
  until the pilot replaces those sentences with real ones.
- **Voice is Chrome-only** today, and on the default engine the audio may be processed by Google's
  servers — the app says so on the sign-in screen. The offline engine keeps it on the device, but is
  opt-in and still too slow for continuous listening on cheap hardware.
- **Ready-list prices and the kg/litre factors are rough starting values**, meant to be corrected by the
  shop on day one.
- **Whoever can receive the owner's OTP can sign in as the owner.** Ticking the owner box at login skips
  the new-device wait by design; see the SIM-swap row in [docs/security.md](docs/security.md).
