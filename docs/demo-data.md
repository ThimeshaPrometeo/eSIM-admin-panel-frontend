# Demo data plan

The demo store (spec §4) runs fully offline. This file defines what is seeded, how it is generated and how
actions change it. Names of entities and fields follow the backend schema (`schema-tenant.md`).

## 1. Mechanics

| Item | Plan |
|---|---|
| Location | `lib/demo/` (`seed/*.ts` generators, `store.ts`, `persist.ts`, `rng.ts`, `networks.generated.ts`) |
| Determinism | One seeded PRNG (mulberry32, fixed seed `20261119`). Dates are generated **relative to "today"** in Asia/Colombo so the demo always looks current; given the same day, the data is identical |
| Network data | `scripts/build-networks.ts` (`pnpm build:networks`, output committed) turns the two CSVs in `docs/reference/` into `lib/demo/seed/catalogue.json`: 401 networks with operator, TADIGs, MCC-MNC, `costPerMb` (`null` when blank), 4G/5G/VoLTE, and the zones. The browser never parses CSV. Countries with at least one priced network: **172** (computed, e.g. for the sign-in page) |
| Store | Plain in-memory object of tables (`users`, `resellers`, `esims`, `packages`, `orders`, `renewals`, `wallets`, `creditEvents`, `ledger`, `topups`, `usage`, ...). Demo `lib/api/*.demo.ts` functions read/write it, apply the caller's **scope** and **permissions** exactly like the backend, and return the backend response shapes |
| Persistence | Whole store serialised to `localStorage` key `esim-demo:v<schemaVersion>` after each mutation (debounced). A schema version bump discards old data and reseeds. Current: **v25** (2026-12-02: credit notifications: `creditNotify` defaults, `resellerNotify` overrides and the reseller's extras, `sentNotifications` log, wallets' `notifiedAt` / `personalAlerted`; Low/Critical % moved from settings into the notification rules). v24 (2026-12-02: prepaid credit replaces holds; wallets carry credit, `outstanding` and `stoppedAt`, stop and resume events in `creditEvents`, new ledger type `usage_outstanding`, orders carry `expectedCost`). Earlier: v21 (2026-11-26: template lifecycle, priority, destination list, template-wide renewal pause, zones built in the demo kept in `builtZones`) |
| Reset | User menu → "Reset demo data" → confirm → reseed, keep the signed-in role |
| Latency | Random 150–600 ms per call (seeded per call so it's not jumpy); configurable to 0 in tests |
| Errors | Demo functions throw `ApiError` with the backend's codes (see §6) |
| Sign-in | Any password; 2FA accepts any 6 digits except `000000`, which shows the wrong-code state (or a recovery code of 8+ characters); 5 wrong codes lock the code step for 5 minutes. Forgot password answers the same for any input; for a known account the demo "email" is a toast with an "Open reset link" action (links last 1 hour, work once; 5 requests per 15 minutes). A known username or email signs in as that user (e.g. `nadeesha`, `amaya`, `sahan`, `dilini`), anything else as the admin. The demo user for each role is fixed (§3); the role switcher swaps the signed-in user |

## 2. Catalogue

### 2.1 Networks and prices (real)

- **401 networks in 174 countries** from `PriceList.csv`, with real operators, TADIGs, MCC-MNC, 4G/5G/VoLTE
  flags and `Data, €/MB` (min €0.000428, median €0.00224, max €0.146667 per MB).
- **5 networks with a blank price are unavailable** (never priced at 0): China Telecom, Movistar Colombia,
  Asia Cell (Iraq), Safaricom (Ethiopia), Altan Mexico.
- Voice/SMS columns are dropped.
- Two rows are **"Satellite Networks"** with ISO2 `--` (AeroMobile, Telenor Maritime): networks without a
  country. They are kept as networks but not listed as countries (no flag, not on the globe).
- One "current" price-list version, last synced ~2 hours ago; one earlier version with a handful of
  differences (for the sync history).

### 2.2 Zones and sponsors

The real zones from the supplier's zones export (`docs/reference/location_zones_list.csv`, all sponsor SP05),
built through the same interface the app uses for the zone commands or the CSV (`lib/platform/zones.ts`),
plus SP06's "Orange" zone, derived because the export only has SP05's zones. Zones with unpriced networks
**can** be used (Q-UNPRICED-ZONES): those networks show "No price", usage on them goes to the admin review
list and is never charged at €0. Network profiles: SP05 → `SP05_YESEN01`, SP06 → `SP06_YESEN01`.

| Zone | Supplier ID | Sponsor | Source | Countries | Networks | Templates | Status |
|---|---|---|---|---|---|---|---|
| Italy | 79313 | SP05 | real | 1 | 4 (Iliad €0.000428 … TIM €0.002584, ~6× spread) | Italy, Italy 5 months, Italy 50GB, Italy 2 months | In use |
| ENIGMA_LZ | 51012 | SP05 | real | 159 | 362 (4 without a price; 2 TADIGs not in the price list) | ENIGMA_PLAN, 6 months Cesare, Schede Spicce 6 mesi | In use |
| TEST_LZ | 50382 | SP05 | real | 173 | 401 (5 without a price) | none: its extra countries show as "Not in any template" to admins | **Unused** |
| Orange | 81640 (demo) | SP06 | **demo** (derived) | 135 | 336 (4 without a price) | Orange 50GB, Orange Spiccia, Orange 50GB 6 Months. ENIGMA_LZ's 135 countries with the cheapest priced network; "Demo zone" chip | In use |

**The Italy zone** (SP05 €/MB, today's price list):

| Operator | TADIG | MCC-MNC | €/MB | €/GB | Notes |
|---|---|---|---|---|---|
| Iliad Italy | ITAFM | 222-50 | 0.000428 | 0.44 | cheapest |
| Wind Italy | ITAWI | 222-88, 222-44 | 0.000648 | 0.66 | no VoLTE |
| Vodafone Italy | ITAOM | 222-10, 222-06 | 0.000762 | 0.78 | |
| TIM Italy | ITASI | 222-01 | 0.002584 | 2.65 | most expensive: about 6× the cheapest, so the zone shows the spread warning |

Italy's typical (median) supplier price is €0.000705/MB (between Wind and Vodafone), so a typical 30 GB
package costs us 30 × 1,024 × 0.000705 = **€21.66** (€27.08 at the default 25% markup). Without TIM (e.g. a
built "Italy no TIM" zone) the median is Wind's €0.000648/MB: the zone builder's "Typical cost of a 5 GB
package" (default markup) goes from about €4.51 to €4.15. Nothing is reserved (holds were removed on
2026-12-02); these are expected costs only.

Zones built in the demo ("Build a zone", "Build a new version") get ids `zb<n>` and supplier IDs from 82000,
are kept in the store (`builtZones`) and join the catalogue for every reader. Moving all templates off a zone
makes it **Unused**.

**Sponsor prices.** SP05 = the reference price list. SP06's real list hasn't arrived: in demo mode each
network's SP06 price is its SP05 price × a fixed factor between 0.88 and 1.12 (`sponsorFactor` in
`lib/demo/catalogue.ts`), shown as "SP06 (demo prices)". Rating, expected costs, the price list, coverage
and the simulator all use the template's sponsor. **Stock** is per sponsor: 41 SP05 + 16 SP06 = 57 free.

Coverage (countries reachable by an **Available** template) = ENIGMA_LZ ∪ Italy ∪ Orange = **159 countries**.
Italy is reached by **8** Available templates (3 Italy, 3 ENIGMA_LZ, 2 Orange).

### 2.3 Package templates (10)

The account's real templates (OCS "Prepaid package templates"); no invented ones. Valid 31 days and renewing
monthly, as many packages as the name says (Italy: 7; the rest until stopped), except Italy 2 months (65 days,
one package). Throttling off, hotspot allowed, priority 1. Data amounts the names don't give are the demo's
choice. No template has a hold override any more (holds were removed on 2026-12-02); the list shows a
**Typical package** cost instead: the template's data × the zone's median supplier €/MB (sponsor prices, before
markup). Orange 50GB 6 Months is for Nomad Connect only.

Lifecycle for the demo: **Italy 50GB is a Draft** (never sold, created 12 days ago); **Orange 50GB is
Retired** (no new sales, hidden from resellers; its 14 live packages keep working and renewing); the rest are
**Available**.

| Template | Supplier ID | Sponsor | Zone | Data | Valid | Recurring | Typical package (supplier cost) | Status | Live packages |
|---|---|---|---|---|---|---|---|---|---|
| Italy | 1262510 | SP05 | Italy | 30 GB | 31 | Monthly x 7 | €21.66 | Available | 43 (43 series running, 4 owners) |
| Italy 5 months | 1262514 | SP05 | Italy | 10 GB | 31 | Monthly x 5 | €7.22 (Cost €45 stored, informational) | Available | 47 |
| Italy 50GB | 1262531 | SP05 | Italy | 50 GB | 31 | Monthly, until stopped | €36.10 | **Draft** | 0 |
| Italy 2 months | 1262517 | SP05 | Italy | 20 GB | 65 | - | €14.44 | Available | 38 |
| ENIGMA_PLAN | 1262502 | SP05 | ENIGMA_LZ | 10 GB | 31 | Monthly, until stopped | €18.23 | Available | 59 |
| 6 months Cesare | 1262505 | SP05 | ENIGMA_LZ | 20 GB | 31 | Monthly x 6 | €36.45 | Available | 76 |
| Schede Spicce 6 mesi | 1262508 | SP05 | ENIGMA_LZ | 5 GB | 31 | Monthly x 6 | €9.11 | Available | 47 |
| Orange 50GB | 1262522 | SP06 | Orange | 50 GB | 31 | Monthly, until stopped | €78.54; Atlas Mobile's eSIM that ran its credit out | **Retired** | 14 |
| Orange Spiccia | 1262520 | SP06 | Orange | 10 GB | 31 | Monthly, until stopped | €15.71 | Available | 42 |
| Orange 50GB 6 Months | 1262527 | SP06 | Orange | 50 GB | 31 | Monthly x 6 | €78.54; Nomad Connect only | Available | 2 |

Italy only: destination list "Italy" (read only, preserved on edit). Italy's estimate (one eSIM, 7 packages, all
data on the typical network €0.000705/MB, default markup): revenue €189.50, Yesim cost €151.60, profit
€37.90.

**Recurring series.** An eSIM on a recurring template carries a series (`renewals`): one package per month,
contiguous, each with its own order (`new_esim`, then `renewal`) carrying its expected cost; packages before
the 90-day window aren't kept but still count ("Month 4 of 7"). About 620 series: ~330 running (next renewal date shown), ~90
finished, ~200 stopped. Lanka Roam has a renewal created today that hasn't started (Italy 5 months, month 3 of
5, pending first use). Atlas Mobile's Orange 50GB series is **paused** while its wallet is stopped (template
detail counts it under "Paused: no credit"); it proceeds by itself after a top-up.
No template has its renewals paused at seed time ("Renewals: paused" is a demo action, with a reason).

Reseller templates (My package templates): 2–3 per active reseller, e.g. "Rome season" on Italy 5 months
with an informational selling price; Nomad Connect's "Nomad anywhere" is on Orange 50GB 6 Months.

## 3. People

Tenant: the company (tenant 1), EUR, Asia/Colombo.

| Who | Role | Demo user (role switcher) | Notes |
|---|---|---|---|
| Nadeesha Perera | admin | yes (Admin) | |
| Kasun Silva | staff, role **Support** | yes (Staff) | Support: eSIMs manage, sell, orders, usage, alerts, customers, coverage, price list view, resellers view, assistants view, transactions view, audit log view. No profit, no settings, no wallets manage |
| Dilini Fernando | staff, role **Finance** | no | Finance: wallets, transactions, top-up requests, invoices manage, profit view, resellers view. **New colleague:** no 2FA yet and a forced password change at first sign-in (username `dilini`) |
| 6 resellers, one user each | reseller | first one (Reseller) | see §4 |
| 3 assistants (all under reseller 1) | assistant | first one (Assistant) | different toggle sets (§4.1) |

Users also include statuses for the Users page: one disabled user, one locked user, one without 2FA.
All names are fictional.

## 4. Resellers

| # | Company | Markup | Discount | Status | Wallet story (credit on the day of seeding) |
|---|---|---|---|---|---|
| 1 | Lanka Roam Travels | 25% | 5% (reseller) + 10% on 3GB Italy | active | **Critical**: credit about 6% of its last top-up (about €49 of €817), less than a day left at current usage. Can still sell; a renewal created today (Italy 5 months, month 3 of 5) and a new eSIM sold yesterday (Italy 2 months, not installed) are ordinary packages that haven't started. The **demo reseller** |
| 2 | Blue Horizon Tours | 15% | — | active | **OK**: credit **€1,240**, most eSIMs (about 15 days left) |
| 3 | Nomad Connect | 22% | 8% (reseller) | active | **Low**: credit about 18% of its last top-up (about €83 of €462), about a day and a half left → `credit_low` alert; ran out once about three weeks ago and resumed the next morning |
| 4 | Coral Bay Holidays | 18% | — | active | **OK**: credit **€120**, almost no recent usage |
| 5 | Atlas Mobile Partners | 20% | 3% on Enigma No Hotspot | active | **Stopped**: credit €0 since 3 days ago (a heavy Orange 50GB eSIM on an expensive network ran it out), **€14.40 outstanding**; that eSIM shows "Stopped: no credit", its series is paused, new sales are refused (`409 NO_CREDIT`). Pending top-up `t-pending-r5` (€400): approving it pays the €14.40 first and resumes everything. Demo user `pradeep` |
| 6 | Sunset Trails | 24% | — | **suspended** | Frozen activity; credit **€85**, OK |

House wallet (direct sales): credit **€2,480**, OK; it follows the same stop rule. Credit settings: stop
threshold €0; Low at 25% of the last top-up, €50 or 3 days left, Critical at 10%, €20 or 1 day left (any one is
enough; Credit alerts › Notification settings).

Nomad Connect ran out once about three weeks ago: that top-up was a little short, the wallet stopped at 23:50 with
part of the day's usage outstanding, and the next morning's top-up paid it and resumed everything (stop and resume
events, audit entries and notifications).

**Credit notifications** (spec 8.15a): defaults (admins on Critical and Stopped; reminders and the daily summary
off). **Coral Bay Holidays** has an override (Low at 30% / €100 / 5 days, Critical at 15% / €40 / 2 days; Kasun
from support also gets Low). **Lanka Roam Travels** set two extra addresses (`accounts@lankaroam.example`, and
`finance@lankaroam.exmaple`, mistyped, so its emails show **Bounced**), its own alert at €150, and Ishara (wallet
access, requests top-ups) reads Low in the app only. The sent log covers the last five weeks: replayed from the
ledger with the same rules (`replayCreditHistory`), so every Low, Critical, Stopped, Resumed and own alert matches
the credit at that moment; in-app ones older than a day are read.

Default markup for new resellers (setting): 25%. Retail markup for direct sales: 25%. Every markup in the demo is at most 25%.

### 4.1 Assistants of reseller 1

| Assistant | Toggles | Result |
|---|---|---|
| Sahan (front desk) — **demo assistant** | Dashboard, Sell eSIM, My eSIMs (manage), Customers (manage), Coverage, Price list | "6 of 14 areas enabled"; no Finance section |
| Ishara (accounts) | Dashboard, Wallet, Transactions, Invoices, Top-up requests | Finance only |
| Ruwan (disabled) | — | status disabled |

## 5. Operational data

| Data | Amount and shape |
|---|---|
| eSIMs | ~690 (576 SP05, 111 SP06) with ~1,310 packages in 90 days, ~890 of them monthly renewals (about 950–1,150 GB and €1,000–1,400 Yesim cost a week on final days). Owners: 16 **direct** (house wallet), the rest on resellers (#2 290, #1 237, #3 125; #4–#6 a handful, none sold by #6 in the last 30 days). Statuses: mostly ACTIVE; 5 SUSPENDED by reseller, 3 by admin, 1 by rule; 2 END_OF_LIFE; 1 INACTIVE |
| Install status | not installed, downloaded, installed, enabled, disabled, and **one raw unknown value** (`"Pending-Download-Retry"`) |
| Plans on eSIMs | 1–4 per eSIM; every state present: stopped: no credit (Atlas Mobile's Orange 50GB eSIM), blocked by admin (one Blue Horizon package), pending first use, active, expired, ended |
| Install details | Realistic activation code, SM-DP+ address, LPA string per eSIM; ICCIDs `8937204016…` style (19–20 digits, fake) |
| PIN/PUK | Generated on reveal (deterministic per eSIM), never stored in the snapshot; each reveal writes an audit entry |
| Customers | ~60 (≈20 direct), names/emails/phones fictional |
| Where data is used | A long tail: ~70 countries and ~155 priced networks (only networks with a price in the list). Each template has a destination mix (seed `PLAN_MIX`, `OPERATOR_MIX`): the Italy templates on Iliad, Vodafone, Wind and a little TIM; ENIGMA_PLAN, 6 months Cesare and Schede Spicce mostly Italy and Spain (Movistar, Orange, Vodafone), Cesare also Morocco (Maroc Telecom); the Orange templates mostly the UAE (DU, Etisalat) and Thailand (AIS, DTAC, True); a traveller's typical day stays under ~600 MB even on a 50 GB template; the rest is spread thinly over cheap networks (≤ €4/GB, cheapest first). Italy, Spain, UAE, Thailand and Morocco carry 60–72% of the data (Italy's 30 GB template raised it); by revenue Italy, Morocco, UAE and Spain lead, then Panama (the r5 overrun on the Orange zone's dearest network) and Thailand. About a third of regional trips cross 2–3 countries (`legs` on the package, e.g. Italy → France → Spain). One Nomad Connect eSIM labelled **Hotspot** uses about 2.2 GB a day for three weeks in the UAE on Orange 50GB 6 Months, about 3.5× that template's median: the dashboard's Top eSIMs marks it **Unusual** (Settings default 3×). Shape checked by tests |
| Usage | 90 days, per plan per day per network (bytes). Yesterday's and today's charges **Estimated**; earlier **Final**; one day 3 days ago for reseller 2 still **Estimated** (late report) with a `usage_rating_late` alert. Estimated days are priced provisionally at the **eSIM's last known network** (the network "Last seen" shows) when it's in the template's zone, otherwise at the **zone's median price**; final days at the network's own price (`provisionalCost` / `costAt` in `lib/demo/rating.ts`). Estimated days cost about what final days cost per GB (no worst-case spikes); nothing is ever priced at the zone's most expensive network unless the eSIM really used it |
| Usage charges | One per package per day, per-network lines with Yesim cost, markup, discount, price (admin view). Taken from the wallet's credit; the ledger keeps one total per wallet per day and the transactions list shows it per eSIM per day (`lib/api/wallets.demo.ts`, from the same rated lines, so they add up to the cent) |
| Wallets | 6 reseller wallets + **house wallet**: prepaid credit, `outstanding`, `stoppedAt`; one Low, one Critical, one Stopped, the rest OK (§4). Built by walking each wallet's days with the credit rules: top-ups every 10–12 days, usage taken from the credit, a stop at the threshold, outstanding usage after it (invariants checked by a test) |
| Ledger | Seeded: `topup`, `deposit` (house wallet), `usage_charge` (per wallet per day), `usage_outstanding` (one: Atlas Mobile's usage after the stop). Actions add `adjustment`, `outstanding_recovery` (a top-up paying the outstanding amount) and `usage_reprice` |
| Credit events | One stop (Atlas Mobile, 3 days ago, its one live eSIM); stops and resumes from actions are added here, to the eSIM activity and to the audit log (`wallet.credit_stopped`, `wallet.credit_resumed`) |
| Top-up requests | pending (`t-pending-r5`, Atlas Mobile, €400), approved (with receipts), rejected (Nomad Connect, with a note), cancelled (Lanka Roam) |
| Orders | One per package, each with its `expectedCost`: mostly completed, a few failed (nothing charged), one **Being verified** (`needs_check`), two cancelled |
| Alerts | Every type, built from the data: 80% on a plan really at 80–99%; 100% on the eSIM the rule suspended (its plan used all its data); credit critical (Lanka Roam), credit low (Nomad Connect), credit stopped and outstanding amount (Atlas Mobile); order being verified; late report (Blue Horizon, 3 days ago); low stock (the day before delivery STOCK-2026-04, 17 free); daily sale limit and unpriced network (resolved); price list v14 (acknowledged) |
| Alert rules | 80% notify, 100% auto-suspend (admin) |
| Notifications | ~15 per demo user, some unread. Credit: admins get Credit critical (Lanka Roam), Credit low (Nomad Connect), Stopped: no credit (Atlas Mobile) and Atlas Mobile's top-up request; the resellers get their own (`amaya` Credit critical, `rehan` Credit low, `pradeep` "Your eSIMs are stopped: no credit") |
| Audit log | Built from the data: every user's last sign-in plus daily ones for our team, the Ishara lock-out, every sale and added plan, top-up decisions, markup changes and discounts with before/after, price list versions, assistant disabled, reseller suspended, PIN/PUK reveal; IPs from the documentation ranges (203.0.113.x our team, 198.51.100.x resellers) |
| Inventory | Free = 57 today (about 3–4 days of stock at the last 30 days' sales, the same pace as the Inventory page, so the dashboard shows it amber); going back, free = 57 + new eSIMs sold since − deliveries since. Two deliveries (STOCK-2026-03, STOCK-2026-04) sized so stock went below the warning (20) only once, the day the low-stock alert reports |
| Documents | Monthly statements per reseller for 3 months, top-up receipts, direct-sale invoices; sequential numbers per type and year (e.g. `ST-2026-0007`) |
| Yesim connection | Status OK, reseller B2B_ENIGMA, sponsor SP05, network profile SP05_YESEN01, writes shown as disabled (read only), daily sale limit 50 (12 used today), total cap 500 (183 used); jobs derived from the clock (usage meter every 15 min, credit control 5 min, order reconcile 10 min, nightly re-pricing 02:00, catalogue 03:00, price list every 6 h); "Sync now" records a run; latest notifications from recent eSIM activity; the balance check uses the same figures as Profit → Reconciliation |

### 5.1 Financial data (spec 8.32)

| Data | Shape |
|---|---|
| Yesim price versions | v12 (−130 days, starting prices), v13 (−74 days: Vodafone Italy −4%, one Greek network +6%), v14 (−32 days: TIM Italy +12%, Vodafone Spain −8%, Etisalat UAE +18%, NTT Docomo −6%, Orange France −5%, True Thailand +10%, Dialog Sri Lanka +7%, O2 Germany −9%). Today's catalogue price is v14; older prices are derived from it |
| Markup history | Every reseller's starting markup from their sign-up day; Blue Horizon 12% → 15% (−50 days, 16:40), Nomad Connect 20% → 22% (−20 days, 16:40); each takes effect at the moment it was saved, so that day's usage is split; retail markup 25% for direct sales |
| Usage lines | Per plan, day and network: about a third of days split 20–70% onto a second network in the same country, so a day can have two rates |
| Supplier account | Four deposits (−95, −62, −30, −8 days), each covering the Yesim cost until the next one in round €500s, the last sized so the balance is about €5,000–5,500 (about a month of runway); the balance Yesim reports is €3.82 below what our records imply (tolerance €5) |
| One formula | Dashboard, Profit and costs, wallets and statements all book money from the same rated lines (`lib/demo/booked.ts`): revenue = the cent-rounded reseller charge per package-day (retail for direct sales), split over that day's network lines; tests check the dashboard equals Profit and costs and the reseller's spend equals their ledger |
| Statements | Last three full months per reseller; opening + top-ups − usage = closing, to the cent |

### 5.2 Accounts

| Account | State |
|---|---|
| Nadeesha (admin) | Authenticator app, 8 recovery codes left, one passkey (MacBook Touch ID) |
| Dilini (staff, Finance) | Invited two days ago, link valid one more day: can't sign in until she opens it (Users → her row → Resend invitation → Open invitation) |
| Ishara (assistant) | Locked after 10 failed sign-ins (unlock in Users, or wait 15 minutes, or reset the password) |
| Ruwan (assistant) | Disabled by Lanka Roam Travels 15 days ago |

## 6. Actions that change the store (spec §4.1)

| Action | Effect in the demo store |
|---|---|
| Sell eSIM / Add plan | New eSIM (or package) + order `completed` with its expected cost; nothing is reserved or charged at sale time, the credit only moves as usage is charged |
| Sell or add a package while stopped | `ApiError 409 NO_CREDIT` (credit ≤ stop threshold or an outstanding amount), with "Request top-up" |
| Usage charge (`chargeUsage`) | Taken from the credit (`usage_charge`); the part the credit can't cover, or usage while stopped, is `usage_outstanding`; reaching the threshold stops the wallet (running packages "Stopped: no credit", renewals paused), credit alert sent once per level |
| Sell over daily limit | `ApiError 429` (demo daily limit is 50, so in practice only through the "Simulate supplier result" switch) |
| Sell "being verified" / "failed" | Demo-only switch in the confirm step (visible in demo mode only, e.g. "Simulate supplier result") to show all outcomes |
| Approve top-up | Ledger `topup`, the outstanding amount paid first (`outstanding_recovery`), receipt created; above the stop threshold with nothing outstanding the wallet resumes (credit event, eSIM activity, audit `wallet.credit_resumed`), credit alerts resolved, notifications |
| Reject top-up | Status rejected with reason |
| Suspend / reactivate eSIM | Status + `suspendedBy`; reseller can't lift admin suspensions (`ApiError 403`) |
| Change markup | Reseller markup updated; a markup-history entry effective from the moment of saving (usage before it keeps the old markup); audit entry |
| Change or end a discount | The old discount ends at the moment of saving (end time kept), the new one applies from then |
| Change settings | A new stop threshold stops or resumes wallets at once (`applyStopThreshold`); Low / Critical percentages change the credit status; retail markup change adds a "house" markup-history entry effective from the save; watermark switches apply to the next PDF |
| Assistant toggles | Grants updated; switching to that assistant shows the new navigation |
| Manual adjustment | Ledger `adjustment`. A credit works like a top-up (pays outstanding first, may resume); a debit can't take the credit below zero (`409 INSUFFICIENT_CREDIT`) and stops the wallet at the threshold |
| End of life | Status `END_OF_LIFE`, plans ended; further status changes `409 END_OF_LIFE_FINAL` |

## 7. Tests on the seed

- Wallet invariants: credit = the sum of the wallet's ledger rows except `usage_outstanding` (outstanding usage
  moves nothing); outstanding = `usage_outstanding` − `outstanding_recovery`; credit and outstanding never
  negative. Credit stories: r1 Critical, r3 Low, r5 Stopped with €14.40 outstanding.
- Rating (`rating.test.ts`, `finance.test.ts`): every line follows the formula with that day's rates; ledgers,
  credit, statements and the profit report equal the rated charges to the cent; the waterfall closes; the
  simulator and the price breakdown agree; resellers never receive cost or markup; no markup applies before
  it was set.
- Every price = cost × (1 + markup) × (1 − discount), most specific discount wins; unpriced networks never
  priced.
- Every state listed in §5 occurs at least once.
- Scope: reseller sees only their rows; assistant ≤ reseller.
