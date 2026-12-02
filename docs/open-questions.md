# Open questions (frontend)

Found in Phase 0 by comparing `FRONTEND_BUILD_SPEC.md` with the backend docs (`endpoints.md`,
`permissions.md`, `billing.md`, `schema-tenant.md`, `decisions.md`). Each has the **assumption we build on**
until it is answered. When answered, record the answer here (or in the spec) and update the affected docs.

**Blocks** says what can't be finished without an answer. "Demo" = needed before the client demo.

For every question still open: **build on the stated assumption** (product, 2026-11-20).

## 0. Answered (2026-11-20)

| # | Answer |
|---|---|
| Q-SIP | The SIP panel is in `reference/sip-panel/` (git-ignored). Use it for architecture, structure and interaction patterns only (shell, navigation, tables, dialogs). Visuals follow spec §7 |
| Q-ORDERS | Follow the backend: Orders visible with `sell_esim:view` or `transactions:view`; no separate Orders toggle. A separate `orders` module is requested in [backend-backlog.md](backend-backlog.md) BB-1 |
| Q-PLANSTATE | The proposed mapping is approved, including the extra **Blocked by admin** state (CONVENTIONS §7). "Return one derived plan state" is BB-2 |
| Q-STAFFWRITE-1…7 | Follow the backend's admin-only rules (table in §2) |
| Q-EUROZONE | Invented zones built only from priced networks are fine; they are marked as **demo zones** in the data. *Superseded 2026-11-26:* the demo uses the real zones (TEST_LZ, ENIGMA_LZ, Italy) and one demo zone derived from ENIGMA_LZ (ORANGE_LZ); see Q-UNPRICED-ZONES |
| Q-API-CASE | The backend returns camelCase on `/api/v1`; `lib/api` maps types and shapes, not casing (CONVENTIONS §3) |
| Missing endpoints | Timeline, eSIM CSV export, email QR, PDF watermark and its settings are faked in demo mode; suggested endpoints in [backend-backlog.md](backend-backlog.md) |

### Decided (2026-12-02, billing: prepaid credit, no reserves)

From the business analyst. **Replaces holds (reserves), the funding queue, "Awaiting funds", "Blocked: no
funds" and "Blocked: hold used up"** everywhere (spec 2.1). Earlier answers that mention holds are superseded
where they say so below.

| # | Answer |
|---|---|
| Q-CREDIT | **No reserves.** Each reseller's wallet is **prepaid credit**: whatever they pay becomes credit and all their eSIMs use data from it. Usage charges (estimated, then final overnight) are **taken from the credit** as they are reported; the credit never goes below €0. The wallet shows **Credit (€)** with "about N days left at current usage" (the average daily usage charge of the last 7 days). Top-ups (request + admin approval, or an admin's manual credit) add credit. Selling reserves nothing; the order records the package's **expected cost** (data at the typical price) |
| Q-CREDIT-STOP | **Stop at the threshold.** When credit ≤ the **stop threshold** (setting, default €0) **all** of that wallet's eSIMs stop: running packages show **"Stopped: no credit"**, recurring renewals **pause**, new sales and new packages are refused (`409 NO_CREDIT`, with "Request top-up"). Usage reported **after the stop** (reporting delay), or the part of a charge the credit couldn't cover, becomes an **outstanding amount**, taken first from the next top-up. When a top-up brings the credit above the threshold with nothing outstanding, **everything resumes automatically**. Each stop and resume is in the eSIM activity, the reseller's history and the audit log. Backend: [backend-backlog.md](backend-backlog.md) BB-57 to BB-60 |
| Q-CREDIT-DIRECT | **Direct sales:** the house wallet follows the same rule: when it runs out, direct-sale eSIMs stop and direct sales are blocked until an admin adds credit; the same alerts go to admins |
| Q-CREDIT-ALERTS | **Credit alerts:** status OK / Low / Critical / Stopped. **Low at 25%** and **Critical at 10% of the last top-up** (settings), Stopped at the stop threshold. Each level alerts the reseller (in the app and by email) and the admins once; recovering resolves them. Reseller dashboard: a banner when Low, Critical or Stopped. Admin "Needs attention": "Resellers with low credit", "Resellers stopped: no credit". Reseller management gets a **Credit alerts** tab (credit, last top-up, days left, status, filters, approve their pending top-up) |
| Q-CREDIT-PRICING | **Provisional pricing** (unchanged from 2026-12-01, now the only estimate): estimated charges use the eSIM's last known network price, else the zone's **median** price per GB, **never** the most expensive network. Per-MB pricing, markup, discounts, statements and profit are unchanged. Backend: BB-61 |
| Q-CREDIT-SUPERSEDES | Superseded by the above: the hold parts of Q-EFFECTIVE, Q-RECURRING-RULES and Q-ZONES-BUILD; Q-RENEWAL-FUNDING (a renewal is charged from the credit and pauses while stopped); Q-CANCELWAIT's "Cancel plan" (nothing waits for funds any more; "Cancel request" on top-ups stays); the holds in Q-DIRECT, Q-TRANSFER-PENDING, Q-BULK-WALLET and Q-SELL-STAFF; "Awaiting funds" in Q-TOP-STATUS (now "Stopped: no credit"); `low_wallet`, `house_wallet_low` and `plan_waiting_funds` in Q-ALERTTYPES (now `credit_low`, `credit_critical`, `credit_stopped`); the unfunded-plan cancel days and low wallet threshold in Q-SETTINGS (now the stop threshold and the Low / Critical percentages) |

### Open since 2026-12-02 (prepaid credit), building on the assumption

| # | Question | Assumption |
|---|---|---|
| Q-CREDIT-LASTTOPUP | "Last top-up" for Low / Critical: does an admin's manual credit count, and what if the last top-up was tiny (a €10 credit makes €3 look healthy)? | Any credit counts (top-up, deposit, admin credit). The thresholds follow the most recent one, even when small |
| Q-CREDIT-PARTIAL | A top-up that pays the outstanding amount but leaves the credit at or below the threshold | The wallet stays stopped until a later top-up lifts it above the threshold |
| Q-CREDIT-DAYS | "About N days left": which days count, and with no recent usage? | Credit above the stop threshold ÷ the average daily usage charge (taken or outstanding) of the last 7 full days; "No usage in the last 7 days" when there was none |
| Q-CREDIT-EXPECTED | Is the expected cost on the order and the sell flow only informational? | Yes. Nothing is reserved or charged at sale time; it helps the seller judge the credit needed |

### Decided (2026-11-26, package templates)

| # | Answer |
|---|---|
| Q-TERMS | Use the supplier's terms: our "plans" are the supplier's **prepaid package templates** ("Package templates"; resellers: "My package templates"); a sold item on an eSIM is a **package** ("Assign package", not "Add plan"). Code and API keep `plan` / `planId` (the backend's names) |
| Q-RECURRING | **Scope change:** recurring packages are now **in scope** (they were out of scope in spec §12). Backend: [backend-backlog.md](backend-backlog.md) BB-38 |
| Q-SPONSORS | Several eSIM sponsors (SP05, SP06): each template, eSIM and network price belongs to one; price list and Coverage get a sponsor filter (default all); stock counts are per sponsor. Until SP06's real price list arrives, the demo derives SP06 prices from SP05's (each network × a fixed 0.88–1.12) and marks them as demo |
| Q-TEMPLATES-DEMO | Demo templates mirror the account's real ones: Italy, Italy 5 months, Italy 50GB, Italy 2 months (zone Italy, SP05); Orange 50GB, Orange Spiccia, Orange 50GB 6 Months (zone Orange, SP06); ENIGMA_PLAN, 6 months Cesare, Schede Spicce 6 mesi (ENIGMA_LZ, SP05). Valid 31 days, renewing monthly (as many packages as the name says; Italy: 7; the rest until stopped), except Italy 2 months (65 days, no renewal); throttling off; hotspot allowed. Italy is supplier ID 1262510, 30 GB, priority 1, destination list Italy. For the demo, Italy 50GB is a **Draft** and Orange 50GB is **Retired**. No invented templates |
| Q-TEMPLATE-LIFECYCLE | Our lifecycle of a template (not the supplier's): **Draft** (being prepared, not sellable), **Available** (resellers allowed to sell it can assign it), **Retired** (no new sales, hidden from resellers; packages already assigned keep working and keep renewing). Draft → Available; Available ↔ Retired; back to Draft only while no package was ever assigned; a Draft is never Retired. Changed from the header's Status control with a confirmation explaining the effect. **No delete anywhere**: deleting exists only in the supplier portal (BB-43). Changes are made in place on the detail page's cards, each showing its impact before saving; no action menus. Backend: BB-44 |
| Q-ZONES-BUILD | Location zones (admin/staff): a zone is never edited, renamed or deleted here. To change one, admins **build a new zone** ("Build a zone", or "Build a new version" pre-filled with a zone's networks), then **move templates** to it, seeing each template's price-range change first (hold change: superseded 2026-12-02, Q-CREDIT). The old zone shows **Unused** once no template is on it (unused zones can be hidden). Whether the supplier lets our token create zones is BB-40; whether a zone switch reaches packages already sold is BB-41 (demo: new packages only) |

### Decided (2026-11-26, coverage model)

| # | Answer |
|---|---|
| Q-UNPRICED-ZONES | **Rule change** (reverses the earlier rule that zones with unpriced networks can't be used): zones that contain networks without a price **can** be used for plans, as the supplier's real plans do (ENIGMA_LZ has 4 such networks). Those networks show a **"No price"** badge; usage on them goes to the admin review list (alert `unpriced_network_usage`) and is **never charged at €0**. The plan form warns "N networks in this zone have no price". The backend reverses its decision too: [backend-backlog.md](backend-backlog.md) BB-33 |
| Q-ZONES-DEMO | The demo mirrors the real account: zones TEST_LZ, ENIGMA_LZ and Italy from `docs/reference/location_zones_list.csv` (the invented Europe 30, Asia travel and Worldwide zones are gone); plans named like the real templates (ENIGMA_PLAN, Cesare 6 Months Final, 5GB Italy, Enigma No Hotspot, Orange 50GB, …). No real zone has the ~135 countries of Orange 50GB, so ORANGE_LZ is derived from ENIGMA_LZ (its 135 countries with the cheapest priced network) and marked as a demo zone |
| Q-COVERAGE-MODEL | Coverage = plan → zone → networks: countries reachable by at least one active plan; admin/staff also see priced countries in no plan's zone ("Not in any plan"); zones are admin/staff only (spec 8.12). Zones load from the zone commands or the portal's zones export behind one interface (`lib/platform/zones.ts`, BB-34) |

### Answered (2026-11-23, review of phases 2–4)

| # | Answer |
|---|---|
| Q-ONESCREEN | Keep the one-screen desktop layouts (CONVENTIONS §9.2a) |
| Q-ROUTE2FA | The 2FA set-up screen is built after the demo, together with Profile and security |
| Q-DEMOPASSKEY | Demo passkey sign-in as the admin is fine for the demo |
| Q-EXPORTLIBS | `jspdf` and `write-excel-file` approved (bundled, loaded on export only, no network calls) |

### Decided (2026-11-23, review of phases 5–8)

| # | Decision | Where |
|---|---|---|
| Q-EFFECTIVE | Markup and discount changes take effect **from the moment they're saved**: all usage priced after the save uses the new values, including plans already running; usage before it keeps the earlier values. (Superseded 2026-12-02: there are no holds; usage is taken from the credit, Q-CREDIT.) Markup history shows "effective from <date time>". | Spec 8.32; CONVENTIONS §6; `lib/demo/rating.ts` splits a day at the moment of a change |
| Q-RESELLERALERTS | Resellers and assistants get an **Alerts** tab: read only, alerts on their own eSIMs only, no rule editing. | Spec 5.4, 8.9 |
| Q-WEBHOOKS | Webhook URLs follow the backend's design: `/webhooks/yesim/<tenant>/<secret>/usage` and `/webhooks/yesim/<tenant>/<secret>/esim-status`; the secret is masked (demo mode shows the masked form only, no copy). | Spec 8.27; BB-25 |
| Q-STAFFINVITE | **No admin-chosen passwords.** Creating any user (staff, a reseller's first user, an assistant) sends an invitation link, valid 72 hours, to set a password and then set up 2FA (not skippable on that path). Invited accounts can't sign in; the invitation can be sent again (the old link stops working). Demo mode shows "Invitation sent" and an "Open invitation" button. | Spec 8.15, 8.17, 8.24, 8.31; route `/invite`; BB-26 |
| Q-MFARESET | Resetting two-factor removes all second factors (authenticator app, recovery codes and passkeys); the user sets them up again at next sign-in. Reason required, audit-logged. | Spec 8.24 |

## 1. Still open, building on the assumption

| # | Question | Assumption until answered | Blocks |
|---|---|---|---|
| Q-API-BASE | Spec says the frontend calls `/api/*`; the backend's prefix is `/api/v1`. | `apiFetch("/v1/esims")` → `/api/v1/esims`; proxy forwards `/api/*` unchanged to `BACKEND_URL` | — |
| Q-RECURRING-RULES | How do recurring packages behave at the supplier, and how do we fund them? | A recurring template creates a new package each period up to N times; **N counts every package, the first included** ("6 months Cesare" = 6 monthly packages, "Month 2 of 6"). Each renewal needs a **new hold** with the same funding rules (blocked / awaiting funds if not covered, funding-queue order). eSIM detail shows "Month n of N" and the next renewal date; **admins and the owning reseller** can stop or resume future renewals (staff and assistants can't). Assigning shows the total commitment ("7 x 30 GB = 210 GB over about 7 months"; until stopped: "30 GB a month until stopped") and the first hold; eSIM detail also shows the series timeline and the renewals left. A "month" is the template's validity (31 days). Admins can also pause renewals for **every package of a template** (template detail, "Renewals: running / paused", reason required, showing how many eSIMs and resellers it affects); while paused, an eSIM's own resume is refused. Carry-over is stored but not modelled in the demo's usage. Demo: Italy is monthly x 7 | Demo |
| Q-RENEWAL-FUNDING | A renewal not covered by the wallet: does the supplier still create it (and we block it), or does it wait? | Like an assigned package: it waits as **Awaiting funds** in the funding queue and starts when funded | — |
| Q-ORANGE-ZONE | The real "Orange" zone (SP06, ~135 countries) isn't in our zones export, which only has SP05's zones | Demo derives it from ENIGMA_LZ (its 135 countries with the cheapest priced network) and marks it as a demo zone. Send the SP06 zones export to replace it | — |
| Q-COUNTS | The brief gives ENIGMA_LZ 157 countries and the Italy templates TIM Italy only; the zones export gives ENIGMA_LZ 159 countries (364 TADIGs) and zone Italy 4 operators (TIM, Vodafone, WindTre, Iliad) | The demo follows the export (159 countries, 4 Italian operators). If the OCS portal shows different membership, a fresh zones export fixes the demo | — |
| Q-TEMPLATE-WRITE | Can our token create and edit prepaid package templates through the supplier API? | Both are supported behind a setting (Settings → Pricing → "Package templates are created"): through the API, or by hand in the OCS portal with the values shown by the wizard, then "Sync from OCS" (BB-37) | — |
| Q-THROTTLE-RENEWALS | Do throttling thresholds and "number of renewals" have supplier limits beyond the form? | Up to 4 rising thresholds from the supplier's speed list; renewals 1–120 (empty = until stopped, monthly only) | — |

## 2. Spec vs backend permissions (role rules)

The backend adds `@Roles(...)` on top of module levels in several places, so staff with `manage` still can't
do some actions. **Answered: follow the backend** (hide the action for roles it refuses).

| # | Action | Spec | Backend | Assumption |
|---|---|---|---|---|
| Q-STAFFWRITE-1 | Create/edit/activate plans | staff `plans: M` | admin only | Staff see Plans read-only |
| Q-STAFFWRITE-2 | Create/edit discounts | "admin manage" | admin only | as spec |
| Q-STAFFWRITE-3 | Wallet manual credit/adjustment | wallets M for staff | admin only | Staff see wallets read-only |
| Q-STAFFWRITE-4 | Resolve "Being verified" order | admin/staff | **resolve: admin only**; "check with supplier" admin/staff | Staff get "Check now", admins get "Resolve" |
| Q-STAFFWRITE-5 | Reset a user's 2FA | users manage | admin only, never yourself | Admin only |
| Q-STAFFWRITE-6 | Price list sync, run jobs ("Sync now") | price_lists / yesim_connection M | admin only | Admin only |
| Q-STAFFWRITE-7 | Alert rule "Auto-suspend" | admin/staff set rules | `notify_and_suspend` admin only | Staff can create Notify rules only |
| Q-MARKUP | Markup column in the reseller list | "admins only" | staff see markup **read-only** (permissions.md §7) | Show to staff read-only (backend). Confirm with product |
| Q-MYPLANS | Admins/staff on My plans | not in admin nav | `reseller_plans: V` (see all, read-only) | No admin tab; reseller plans shown on the reseller detail page instead |
| Q-RDISC | Resellers have `discounts: V` but the reseller nav has no Discounts tab | — | own discounts readable | No tab (discount is already in their prices). Add a "Your discounts" card on the Price list page? |

## 3. Missing in the backend (the UI needs it)

| # | UI need | Spec | Assumption / proposal |
|---|---|---|---|
| Q-TIMELINE | eSIM activity timeline (orders, status, install changes, alerts) | 8.3 | Propose `GET /esims/:id/activity`; demo builds it from orders, audit entries and alerts |
| Q-EXPORT | eSIM list CSV, profit CSV/PDF | 8.2, 8.23 | Propose `GET /esims/export.csv`; profit uses `/reports/yesim-cost/export` until a profit export exists |
| Q-EMAILQR | "Email QR" button | 8.3, 8.5 | Propose `POST /esims/:id/qr/email {email}`; demo shows a toast |
| Q-USAGE-NET | Per-eSIM usage by country/network table | 8.3 | Use `GET /usage/charges?esimId=` lines (per network); confirm the filter exists |
| Q-WATERMARK | PDF watermark "Downloaded by …" at download time, per-document-type on/off in Settings, downloads audit-logged | 8.22, 8.26, §10 | Backend serves stored PDFs (drafts watermarked DRAFT) and has no watermark setting. Needs backend design (stamping at download keeps the stored PDF's hash valid). Demo stamps client-side |
| Q-SETTINGS | Full list of setting keys | 8.26 | Known: `default_reseller_markup_percent`, `retail_markup_percent`, `zone_price_spread_warning_ratio`, `house_wallet_low_balance_threshold`, `usage_rating_finalise_days`, `usage_rating_alert_days`, `yesim_reconciliation_tolerance`, tax wording. Missing from the backend docs: unfunded-plan cancel days (env `WAITING_PLAN_CANCEL_DAYS` today), low wallet threshold, low-stock threshold, watermark flags, time zone |
| Q-NOTIFPREFS | Reseller Settings → Notifications tab | 5.4 | No preferences endpoint. Assumption: the tab shows the notification list/settings placeholder; confirm what "Notifications" settings means |
| Q-SESSIONS | "Sessions: sign out everywhere" | 8.30 | Only `POST /auth/logout-all` exists (no session list). UI shows just the button |
| Q-ALERTTYPES | Alert `type` is a free string in the schema | 8.9 | Use the types named in backend docs: `usage_threshold`, `low_stock`, `low_wallet`, `house_wallet_low`, `order_needs_check`, `unpriced_network_usage`, `usage_rating_late`, `plan_held_by_daily_limit`, `outstanding_balance`, `price_list_changed`, `zone_unpriced_networks`, `plan_waiting_funds`; ask for the definitive list |
| Q-LOCKOUT | Lockout message after 10 failures | 8.31 | Backend login returns a generic 401 by design. Does it return a distinct code for a locked account? Assumption: show the generic message plus "after 10 failed attempts the account locks for 15 minutes" |
| Q-INSTALL | Install status labels | 8.3 | Spec lists "Downloaded, Installed, Enable, Disable" (Yesim raw strings); backend normalises to `downloaded/installed/enabled/disabled/...` and keeps `installStatusRaw`. UI shows the normalised label, the raw value when `unknown` |
| Q-ESIMSTATUS | eSIM statuses beyond the spec's four | 8.3 | Backend also has INACTIVE, DISCONNECTED, UNKNOWN and `suspendedBy = rule`. UI labels them (CONVENTIONS §7) |

## 4. Product / behaviour

| # | Question | Assumption until answered |
|---|---|---|
| Q-DIRECT | Direct sales: the backend charges the **house wallet at Yesim cost**, while D79 adds a **retail markup** for direct sales. Which price does an admin see in the sell flow, and what hold? And should the sell flow ask for the optional `retailAmount` (what the customer paid outside the platform)? | Admin sees retail prices (cost × retail markup) as "customer price" and the cost-based hold on the house wallet; optional "Amount paid by the customer" field on the confirm step for admin/staff |
| Q-SETDATE | "On a set date": the backend activation `date` maps to Yesim `activePeriod {start, end}`. Does the UI pick only a start? Max distance ahead? | Start only (end = start + validity); max 365 days (backend A-ACT) |
| Q-CANCELWAIT | The backend lets the owner **cancel** a waiting plan (`POST /orders/:id/cancel`) and **cancel** a pending top-up request. The spec doesn't mention either | Show "Cancel plan" on Awaiting funds / Blocked: no funds plans and "Cancel request" on pending top-ups |
| Q-NOTIFY-MANAGE | Credit notifications (8.15a): "assistants with wallet manage permission" may change the reseller's notification settings, but the assistant matrix only has **Wallet: view**. Who counts as managing the wallet? | An assistant with **Wallet view and Top-up requests: Request** (manage). Other assistants with wallet access see the settings read only; without wallet access, the inbox only. Server side the same rule (BB-62) |
| Q-NOTIFY-LEVELS | Do the notification conditions (amount, days left) also change the wallet's credit status, or only the emails? | They set the status too: one rule for status, alerts, banners and emails, so they never disagree. The Low/Critical % in Settings moved to Notification settings (Settings links there; the API keeps `creditLowPercent`/`creditCriticalPercent` as the % part) |
| Q-NOTIFY-JUMP | A wallet that drops from OK straight to Critical (or a top-up that leaves it Critical after Stopped): which notifications? | Only the level reached (Critical); leaving Stopped sends Resumed only, even if the credit is still Critical (the Resumed email states the credit) |
| Q-NOTIFY-LANG | Which language does each recipient's email use? | The reseller's email language (their Notifications settings, English default) for their people and extra addresses; our admins get English. In-app texts stay in English like every in-app message |
| Q-CREDITNOTE | Credit notes exist in the backend (admin, reason); the spec's documents page doesn't mention them | List them in Invoices (read-only); creating them is after the demo |
| Q-ALERTACK | Alert status has `acknowledged` too; spec says open/resolved | Show three states; resellers/assistants can't change status (backend A-ALERT) |
| Q-DAILYLIMIT | Demo daily sale limit and cap | Demo uses 50/day and a cap of 500 so the demo can't hit the real live-test values (3/15) by accident |
| Q-ROUTE2FA | 2FA set-up prompt needs a screen | New route `/login/setup-2fa`, skippable until go-live |
| Q-ALERTTYPES2 | The ten alert types in spec 8.9 | UI uses the backend names from Q-ALERTTYPES (`unpriced_network_usage`, `usage_rating_late`, `plan_held_by_daily_limit`, …); `zone_unpriced_networks` and `plan_waiting_funds` get labels once the definitive list arrives (BB-11) |
| Q-2FASKIP | The 2FA prompt's "Remind me next time" | Lasts for the browser session; not offered after accepting an invitation; removed at go-live when 2FA becomes required (Q-ROUTE2FA) |
| Q-PRICEFOR | Price list "Price for" a reseller: which discount, and what do the summary averages average? | The reseller-wide discount (as the simulator); a plan-specific discount can lower a reseller's price on that plan and is said so under the table. Averages are plain means over the priced networks with a country (not weighted by usage) |
| Q-PRICEIMPORT | Supplier price list by CSV (BB-31): from when do imported prices apply, and who may import? | From the day of the import (like a sync); earlier days keep their prices. Admin only, the same rule as "Sync now". Which of the two shows is a setting (Settings → Pricing → Price list updates) |

## 4a. eSIM management (2026-11-30)

| # | Question | Assumption |
|---|---|---|
| Q-TRANSFER-PENDING | Can an eSIM be transferred while a package hasn't started yet ("Pending first use")? The request lists active, awaiting funds, blocked and renewing | **No**: its hold sits in the current owner's wallet, so it blocks the transfer like the others (the dialog says why). Easy to relax if the hold should move |
| Q-BULK-WALLET | Bulk "Assign package" by an admin on reseller eSIMs: whose wallet pays? | The same as the single Assign package today: the caller's wallet (house wallet for admin/staff). The preview names the reserve and how many will wait for funds |
| Q-DEVICE-ROLES | Who may reveal the full EID and IMEI? | Anyone who can see the eSIM (like PIN/PUK); every reveal is audit-logged |
| Q-SELL-STAFF | Sell step: what may staff see, given "nobody below admin sees supplier cost"? | Prices at the direct-sale customer price (retail markup). The reserve is still the house wallet's real reserve, which is data × the zone's dearest supplier price; a staff member could work out that one number from it |

## 4b. Dashboard Top eSIMs and estimates (2026-12-01)

| # | Question | Assumption |
|---|---|---|
| Q-LAST-NETWORK | "Last known network" for the provisional price: from where, and what if it isn't in the template's zone? | The eSIM's most recent network (the supplier's location update; the same network "Last seen" shows). When it isn't in the template's zone or has no price that day, the zone's median price is used. Backend: BB-56 |
| Q-UNUSUAL-SCOPE | Which eSIMs make up "the median for eSIMs on the same template"? | Every eSIM that used the template in the same period, scope and filters as the card (a reseller's own eSIMs for resellers). At least 3 of them, else no badge. Only data on that template counts; an eSIM on several templates keeps its most unusual one |
| Q-TOP-TEMPLATE | An eSIM used several templates in the period: which does the row show? | The one that carried most of its data in the period |
| Q-TOP-STATUS | The status dot when an eSIM has packages in several states | Suspended eSIM first; else Active if any package can carry data (active or pending first use); else Blocked, then Awaiting funds; grey "No package running" otherwise (e.g. an eSIM whose package expired this week) |
| Q-TOP-COST | Staff without `profit_reports`: what does the Cost switch show? | Nothing: the switch is hidden and the list ranks by data, like the other money figures on their dashboard |

## 5. Repository

| # | Question | Assumption |
|---|---|---|
| Q-DOCS | Spec §1 lists `docs/backend/*.md` in this repo; they live in the backend repo. Copy a snapshot here, or link? | Link to the backend repo (avoids two copies drifting). The two reference CSVs **were copied** to `docs/reference/` because the demo build reads them |
