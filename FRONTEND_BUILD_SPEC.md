# eSIM Management Platform: Frontend Build Spec (v1, demo first)

This document specifies the complete frontend of the eSIM Management Platform. It replaces any earlier
frontend spec. The first goal is a **client demo within one week** that runs entirely on built-in demo
data; the same code then switches to the real backend screen by screen, with no redesign.

Work is split into the phases in section 16. **Each phase ends with a review checkpoint: summarise what
was built, list assumptions, include screenshots of every new screen in light and dark mode (desktop and
mobile), then pause until the phase is approved.** Phases are done in order.

---

## 1. Reference material in this repository

| Path | What it is |
|---|---|
| `FRONTEND_BUILD_SPEC.md` | This document. The source of truth for the frontend. |
| `docs/backend/endpoints.md` | Backend API routes, request and response shapes, permission modules. Frontend types mirror these. |
| `docs/backend/schema-tenant.md`, `docs/backend/schema-platform.md` | Backend data model. Use the same names for domain types. |
| `docs/backend/decisions.md` | Backend decision log. Business rules there apply to the UI as well. |
| `docs/reference/PriceList.csv` | Real Yesim price list: one row per network (country, ISO2, operator, TADIGs, MCC-MNC, `Data, €/MB`, voice/SMS columns that are ignored, 4G/5G/VoLTE flags). 401 networks, 174 countries. |
| `docs/reference/location_zones_list.csv` | Real Yesim zones: TEST_LZ, ENIGMA_LZ and Italy with their networks (TADIG). Reseller B2B_ENIGMA, sponsor SP05. |
| `reference/sip-panel/` | Our previous SIP account panel (read only, git-ignored). Reuse its architecture, shell and navigation patterns, dialogs and component structure. Do not reuse its colours, fonts or surfaces. Never import from `reference/`; copy and adapt. |

If something the UI needs is missing from `docs/backend/`, do not invent backend behaviour: list it as an
open question and design the demo data around the most likely shape.

---

## 2. What the product is

- The company (tenant 1, "Prometeo") buys eSIMs in bulk from **Yesim** and sells them to **resellers** and
  directly to its own **end customers** (direct sales). Later the platform is sold as SaaS to network
  providers (more tenants). v1 has one tenant; data types must not assume there will only ever be one.
- Yesim does all eSIM work (stock, packages on eSIMs, usage metering, QR codes). The backend talks to Yesim;
  the frontend **only ever talks to our backend** (`/api/*`), never to Yesim.
- **One Yesim account holds everything.** Yesim gives each B2B client one account; sub-resellers inside Yesim
  can only be created manually by Yesim, so we don't use them. **Our resellers, assistants, customers, wallets,
  markups and permissions exist only in our platform**, and our data records which reseller and customer owns
  each eSIM. Creating a reseller in the UI never involves Yesim. Per-reseller reports, alerts and balances are
  computed by our platform; Yesim only sees the single account (B2B_ENIGMA). A future tenant using Yesim would
  get its own Yesim account from Yesim (manual setup), connected by the platform owner; no UI for that in v1.
- v1 sells **data-only travel eSIMs**. No phone numbers, calls, SMS plans or VoIP anywhere in the UI.
- All money is in **EUR**. Data amounts arrive as **bytes**; 1 MB = 1,048,576 bytes.
- Reference products: our SIP panel (layout, working style) and DROAM SIM management software (features,
  charts-only dashboard).

### 2.1 How billing works (the UI must make this clear)

- **Pay per MB used, charged after usage.** Yesim charges us per MB per network; resellers are charged per
  MB per network at their own price.
- **Reseller price per MB on a network** = Yesim €/MB × (1 + reseller markup %) × (1 − discount %).
  Markup is per reseller (set by admins only). Discounts are separate, per reseller, optionally per package template; the
  most specific discount wins. Direct sales use a tenant-level retail markup.
- A package's real cost **depends on the network the phone uses**, so package templates show a **price range plus a typical
  (median) price**, always in the viewer's own prices.
- **Prepaid credit, no reserves (decided 2026-12-02, replaces holds).** Each reseller's wallet is **prepaid
  credit**: whatever they pay becomes credit, and **all their eSIMs use data from it**. Nothing is reserved when
  a package is sold or renewed. The wallet shows one main number, **Credit (€)**, with **"about N days left at
  current usage"** (credit above the stop threshold ÷ the average daily usage charge of the last 7 days).
  Top-ups (reseller request → admin approval, or an admin's manual credit) add credit.
- **Usage charges** (estimated, then final overnight) are **taken from the credit** as they are reported. The
  transaction list shows **usage charges per eSIM per day** (Estimated / Final), top-ups and adjustments. The
  credit never goes below €0.
- **When the credit runs out** (credit ≤ the **stop threshold**, a setting, default **€0**):
  - **all** of that wallet's eSIMs stop using data: their running packages show **"Stopped: no credit"**, and
    recurring renewals of their eSIMs **pause**;
  - **new sales and new packages are blocked** with a clear message and a **"Request top-up"** link;
  - usage the supplier reports **after the stop** (reporting delay), or the part of a charge the credit could
    not cover, is recorded as an **outstanding amount** and is **taken first from the next top-up**;
  - once a top-up (or an admin credit) brings the credit back **above the threshold** with nothing
    outstanding, **everything resumes automatically**: stopped packages continue and paused renewals proceed.
  - Each stop and resume appears in the **eSIM activity**, the **reseller's history** and the **audit log**.
- **Credit alerts.** Status per wallet: **OK / Low / Critical / Stopped**. **Low** and **Critical** are reached
  when **any** of their conditions is: a % of the last top-up (defaults **25%** / **10%**), a fixed amount
  (defaults **€50** / **€20**) or estimated days left (defaults **3** / **1**); each condition is optional
  (updated 2026-12-02, 8.15a). **Stopped** at the stop threshold. Each level is notified **once** (email and
  in-app) to the people and channels of the credit notification settings (8.15a: by default the reseller, their
  assistants with wallet access and their extra addresses on every level, our admins on Critical and Stopped),
  and **Resumed** when a top-up brings the credit back above the threshold; recovering resolves the alerts. The reseller's dashboard
  shows a banner when Low, Critical or Stopped; the admin's "Needs attention" shows **"Resellers with low
  credit"** and **"Resellers stopped: no credit"**; Reseller management has a **Credit alerts** tab (8.15).
- **Direct sales: the house wallet** follows the same rule: when it runs out, direct-sale eSIMs stop and direct
  sales are blocked until an admin adds credit; the same alerts go to admins.
- **Expected cost.** A package's expected cost is its data at the viewer's **typical (median)** price in the
  zone (or in the chosen destination). It is shown when selling and recorded on the order; it is not reserved.
- **Estimated, then final.** Every 15 minutes usage is charged provisionally (**Estimated**). Each night the
  supplier's per-network report re-prices the previous day exactly (**Final**). If the report is late, charges
  stay Estimated; admins are alerted after 2 days.
- **Provisional price (2026-12-01).** Estimated usage is priced at the **eSIM's last known network** (its most
  recent network, as "Last seen" shows) when that network is in the template's zone and priced; otherwise at
  the **zone's median price per GB**. It is **never** the zone's most expensive network. So estimated days cost
  about what final days cost, with no single-day spikes. "How was this charged?" says which of the two priced
  each estimated line.
- **No refunds.** A failed or unclear sale charges nothing; no money moved.
- **"Top-up" means topping up a reseller's wallet.**
- **Supplier terms (2026-11-26).** What the code and the API call "plans" are the supplier's **prepaid package
  templates**: the UI says **"Package templates"** (resellers: **"My package templates"**). What runs on an
  eSIM is a **package**; adding one to an existing eSIM is **"Assign package"**. An eSIM can carry many
  packages. Template fields use the supplier's names: Template name, Sponsor (eSIM sponsor), Location zone,
  Countries, Operators, Data, Valid (days), Hotspot, Throttling, Recurring, Priority, Cost (€). Our lifecycle
  status is Draft / Available / Retired (8.10); nothing is deleted.
- **Sponsors.** Each template, eSIM and network price belongs to an eSIM sponsor (SP05, SP06). A package must
  come from a template of the eSIM's sponsor; a new eSIM takes free stock of the template's sponsor.
- **Price changes** apply from the moment they take effect, including to packages already running.

---

## 3. Tech stack and conventions

- **Next.js 16 App Router, React 19, TypeScript (strict), Tailwind CSS v4**, shadcn/Radix primitives.
- Charts: the same library as the SIP panel's `dashboard-charts` (Recharts if none), styled per section 7.
- 3D and motion: `three`, `@react-three/fiber`, `@react-three/drei`, `gsap` (with ScrollTrigger); fonts from the `geist` package. All from npm, bundled; no CDN (section 7.10).
- Each route's `page.tsx` is a thin server file rendering a `*-client.tsx` client component wrapped in
  `<AppShell>`.
- One React context (`PlatformProvider`, `usePlatform()`): signed-in user, role, effective permissions,
  theme, data mode, demo role switcher, unread notification count, wallet summary, `signIn`, `signOut`,
  `refresh`.
- All server calls go through `lib/api/client.ts` (`apiFetch`, `apiFetchBlob`) to `/api/*` with
  `credentials: "include"`; `proxy.ts` forwards `/api/*` to `BACKEND_URL`. Backend port 4000; frontend dev
  server port 3000.
- `lib/api/*` maps backend snake_case to camelCase types in `lib/platform/types.ts`. Components never see raw
  backend shapes.
- Folder and naming conventions match the SIP panel. No tool names in committed files or commit messages.

### 3.1 Folder structure

```
app/                         one folder per URL (section 6)
  layout.tsx, providers.tsx, error.tsx, not-found.tsx, forbidden/
components/
  ui/                        shadcn/Radix primitives
  platform/                  app-specific components
    app-shell, primary-rail, secondary-column, mobile-bottom-nav, mobile-secondary-nav
    route-guard, permission-gate (hides/disables by module + level)
    primitives (PageHeader, StatBlock, EmptyState, SectionCard)
    data-table (pagination, sorting, filters, column visibility)
    status-chip, period-select, unit-select (MB/GB/TB), money, data-amount, date-time
    charts/ (all dashboard and usage charts)
    esim-card (signature SIM-card visual), qr-card, usage-ring, usage-bar
    permission-matrix (assistants and staff roles)
    country-filter-list, coverage-panel, network-badges (4G/5G/VoLTE)
    three/ (globe, shader-background, scene helpers; client-only, lazy-loaded)
    motion/ (reveal, count-up, magnetic/glow button helpers)
    price-range, credit-banner, credit-alerts-table
    confirm-dialog (type-to-confirm), reason-dialog (required reason)
    *-view.tsx (large page bodies), *-dialogs.tsx (create/edit/suspend/extend/top-up...)
contexts/platform-context.tsx
lib/
  api/                       one file per backend resource; demo and api implementations
  demo/                      demo data generators, CSV-derived network data, in-memory store
  platform/                  types.ts, nav-config.ts, permissions.ts, status.ts, period.ts,
                             units.ts, money.ts, dates.ts, pricing.ts (display helpers only)
hooks/                       use-mobile, use-period, use-paginated, use-permission
styles/globals.css           design tokens (section 7)
proxy.ts
```

---

## 4. Data layer: demo mode and API mode

- `NEXT_PUBLIC_DATA_MODE=demo|api`, default **demo** for now.
- Every `lib/api/<resource>.ts` exports the same functions and types in both modes; the mode only selects the
  implementation. **Pages never branch on the mode.** Switching a resource to `api` later needs no page
  changes.
- Function names, parameters and returned types follow `docs/backend/endpoints.md`.

### 4.1 Demo mode behaviour

- Works fully offline: no backend, no Yesim.
- Responses have small random delays (150–600 ms) so loading states are visible.
- An **in-memory store** seeded at startup and persisted to `localStorage`, so a demo survives a page
  refresh, with a **"Reset demo data"** action in the user menu.
- Actions really change the demo store: selling an eSIM creates it, approving a top-up changes the wallet
  and funds waiting packages, editing an assistant's toggles changes their navigation, suspending an eSIM
  changes its status.
- A visible **"Demo data"** badge in the top bar.
- A **role switcher** in the user menu: Admin, Staff (Support role), Reseller, Assistant. Switching applies
  exactly the same permission logic as the real system (section 5), so navigation, buttons and data scope
  change accordingly.
- Demo sign-in accepts any username and password; the 2FA step accepts any 6 digits.

### 4.2 Demo data (realistic, deterministic, seeded)

- **Networks, zones and Yesim prices** from `docs/reference/PriceList.csv` and `location_zones_list.csv`:
  real countries, operators, TADIGs, 4G/5G/VoLTE flags and `Data, €/MB`. Networks with a blank price are
  **unavailable** (never priced at 0).
- Tenant "Prometeo", currency EUR, time zone Asia/Colombo.
- Users: 1 admin, 2 staff (roles Support and Finance), 6 resellers (each with a user), 3 assistants with
  different permission sets.
- Resellers with different markups (15–40%) and some discounts (per reseller and per package template); their
  credit shows every status: one **Low**, one **Critical**, one **Stopped** (credit ran out, usage after the stop
  outstanding, a pending top-up that resumes it), the rest OK; one suspended reseller. Nomad Connect ran out once
  about three weeks ago (stopped in the evening, resumed by the next morning's top-up).
- Credit notifications: the defaults; **Coral Bay** with overridden levels and Kasun (staff) on Low; **Lanka Roam**
  with two extra addresses (one mistyped, so its emails bounce), its own alert at €150 and Ishara reading Low
  in-app only; five weeks of sent notifications replayed from the ledger with the same rules (every level,
  including Resumed and own alerts).
- The account's 10 real package templates on its real zones (Italy, ENIGMA_LZ, and Orange for SP06), one Draft
  and one Retired, several recurring, the Italy zone with a large price spread
  (docs/demo-data.md).
- About 120 eSIMs: active, suspended (by admin and by reseller), end of life; packages in every state (stopped: no
  credit, blocked by admin, pending first use, active, expired, ended); install
  statuses (not installed, Downloaded, Installed, Enable, Disable, and one unknown raw value).
- 25 eSIMs belonging to **direct customers** (house wallet).
- 90 days of daily usage per package and network: estimated charges for the last day, final before that, one
  day marked late.
- Wallets with prepaid credit, ledger entries of every type (usage per eSIM per day, usage recorded as
  outstanding after a stop, top-ups, adjustments), top-up requests (pending, approved, rejected), receipts
  and monthly statements.
- Alerts of every type, notifications, audit log entries, orders including one **Being verified**.
- Inventory: free and assigned counts with 90-day history.
- Prices always computed as Yesim €/MB × (1 + markup) × (1 − discount).

---

## 5. Roles, permissions and navigation

### 5.1 Roles

| Role | Who | Data scope |
|---|---|---|
| Admin | Company managers | Everything in the tenant |
| Staff | Our team (e.g. Support, Finance) | Tenant data, limited by their staff role's grants |
| Reseller | A business buying from us | Only their own eSIMs, customers, package templates, wallet, documents |
| Assistant | A person created by a reseller | Only their reseller's data, only the features switched on |

### 5.2 How access is decided

- **Effective access = tenant envelope ∩ role envelope ∩ grants**, per module, with levels `none`, `view`,
  `manage` (`manage` implies `view`).
- **Tenant envelope:** features the tenant has (all on for tenant 1).
- **Role envelope:** the maximum a role can ever have (table below).
- **Grants:** staff role toggles, or the assistant's toggles set by their reseller.
- The backend decides on every request. The frontend uses the same rules only to show or hide things;
  `lib/platform/permissions.ts` implements `can(user, module, level)`.
- The token only identifies the user; permissions are never stored in the token or in localStorage
  (except in the demo store).

### 5.3 Modules and role envelopes

M = manage, V = view, `-` = none. Staff and assistant columns are upper limits.

| Module | Admin | Staff | Reseller | Assistant | Notes |
|---|---|---|---|---|---|
| dashboard | V | V | V | V | Revenue/profit charts need `profit_reports` |
| sell_esim | M | M | M | M | Admin/staff sales are direct sales |
| esims | M | M | M | M | Reseller actions limited (section 8.4) |
| usage | V | V | V | V | |
| orders | M | M | V | V | Resolving "being verified" is admin/staff only |
| inventory | M | M | - | - | |
| alerts | M | M | V | V | Only admin/staff set rules |
| plans | M | M | - | - | Package templates and location zones (the supplier's) |
| reseller_plans | V | V | M | M | Reseller's own named plans |
| coverage | V | V | V | V | |
| price_lists | M | M | V | V | |
| discounts | M | M | V | V | Resellers see only their own |
| resellers | M | M | - | - | Markup editable by admin only |
| customers | M | M | M | M | |
| assistants | V | V | - | - | Admin overview; admin can disable in an emergency |
| team | - | - | M | - | Reseller manages own assistants |
| wallets | M | M | V | V | |
| transactions | V | V | V | V | |
| topup_requests | M | M | M | M | Manage = approve (admin/staff) or create (reseller/assistant) |
| invoices | M | M | V | V | Documents |
| profit_reports | M | V | - | - | Revenue, supplier cost, profit, reconciliation |
| users | M | M | - | - | Username change admin only |
| staff_roles | M | V | - | - | |
| settings | M | V | - | - | |
| yesim_connection | M | V | - | - | |
| audit_log | V | V | - | - | |

Assistants can never exceed their reseller, can never create assistants and never see Team management.

### 5.4 Navigation (sections with tabs)

Labels in sentence case. Desktop: primary rail (sections) + secondary column (tabs). Mobile: top bar,
bottom navigation (sections), secondary navigation (tabs). A tab shows only if the user can `view` its
module; a section with no visible tabs is hidden. Direct URL access without permission shows the
access-denied page. Buttons that change data are hidden when the user only has `view`.

**Admin and staff**

| Section | Tabs |
|---|---|
| Overview | Dashboard |
| eSIM management | All eSIMs, Sell eSIM, Orders, Usage, Inventory, Alerts and rules |
| Product management | Package templates, Location zones (admin/staff), Coverage, Price list, Discounts |
| Reseller management | Resellers, Customers, Assistants |
| Finance | Wallets, Transactions, Top-up requests, Invoices, Profit and costs |
| User management | Users, Staff roles |
| System | Settings, Yesim connection, Audit log |

**Reseller**

| Section | Tabs |
|---|---|
| Overview | Dashboard |
| Sales | Sell eSIM, My package templates, Coverage, Price list |
| eSIM management | My eSIMs, Orders, Usage, Alerts (view only) |
| Customer management | Customers |
| Finance | Wallet, Transactions, Invoices |
| Team management | Assistants |
| Settings | Profile, Security, Notifications |

**Assistant:** the reseller navigation without Team management, filtered by their toggles.

Every user also has Notifications (bell with unread count), Profile and security (user menu) and Sign out.

---

## 6. Routes

Workspace routes live under `app/esim/`. One route serves several roles where possible; the data scope and
available actions adapt to the role.

| Route | Module | Section |
|---|---|---|
| `/` | public | Sign in (8.31) |
| `/login/2fa` | public, after password | 2FA step (8.31) |
| `/login/change-password` | signed in, forced | Password change when flagged (8.31) |
| `/invite` | public, `?token=` | Accept an invitation: set a password, then 2FA (8.24, 8.31) |
| `/login/setup-2fa` | signed in | 2FA set-up prompt (8.31) |
| `/forgot-password`, `/reset-password` | public | Password recovery |
| `/esim/dashboard` | dashboard | 8.1 |
| `/esim/esims`, `/esim/esims/[id]` | esims | 8.2, 8.3 |
| `/esim/sell` | sell_esim | 8.5 |
| `/esim/orders`, `/esim/orders/[id]` | orders | 8.6 |
| `/esim/usage` | usage | 8.7 |
| `/esim/inventory` | inventory | 8.8 |
| `/esim/alerts` | alerts | 8.9 |
| `/esim/plans`, `/esim/plans/[id]` | plans | 8.10 |
| `/esim/zones`, `/esim/zones/[id]` | plans (admin/staff) | 8.10b |
| `/esim/zones/new` (`?from=<zoneId>` = new version) | plans (admin manage) | 8.10b |
| `/esim/my-plans` | reseller_plans | 8.11 |
| `/esim/my-plans/templates/[id]` | reseller_plans | 8.10 (reseller view of a template) |
| `/esim/coverage` | coverage | 8.12 |
| `/esim/price-list` | price_lists | 8.13 |
| `/esim/discounts` | discounts | 8.14 |
| `/esim/resellers`, `/esim/resellers/[id]` | resellers | 8.15 |
| `/esim/customers`, `/esim/customers/[id]` | customers | 8.16 |
| `/esim/assistants` | assistants (admin) / team (reseller) | 8.17 |
| `/esim/wallets`, `/esim/wallets/[id]` | wallets (admin/staff) | 8.18 |
| `/esim/wallet` | wallets (reseller/assistant) | 8.19 |
| `/esim/transactions` | transactions | 8.20 |
| `/esim/topup-requests` | topup_requests (admin/staff) | 8.21 |
| `/esim/invoices` | invoices | 8.22 |
| `/esim/profit` | profit_reports | 8.23 |
| `/esim/users` | users | 8.24 |
| `/esim/staff-roles` | staff_roles | 8.25 |
| `/esim/settings` | settings | 8.26 |
| `/esim/yesim` | yesim_connection | 8.27 |
| `/esim/audit-log` | audit_log | 8.28 |
| `/notifications` | everyone | 8.29 |
| `/profile` | everyone | 8.30 |
| `/design-system` | development only, hidden | 7.7 |

---

## 7. Visual design: ultra-premium, dark first

### 7.1 Goal

Ultra-premium and modern, at the level of polish of Linear or Apple: a rich **dark-first** interface with
subtle ambient lighting, glassmorphic cards with thin borders, generous whitespace, live graphics (an
interactive 3D hero and fluid shader backgrounds that react subtly to the mouse), smooth scroll reveals and
tactile micro-interactions. It must look and feel clearly more premium and more graphical than the SIP
panel, while every working page stays fast, calm and easy to read. Subject: global connectivity: networks,
countries, signal, light travelling across the planet.

Dark mode is the primary design. Light mode is supported as a secondary theme with the same accents.

### 7.2 Palette (semantic tokens in `styles/globals.css`; no hard-coded colours in components)

| Token | Dark (primary) | Light | Role |
|---|---|---|---|
| `--bg` | Midnight Ink `#050A14` | `#F5F8FC` | App background |
| `--surface-1` | `#0A1322` | `#FFFFFF` | Base panels |
| `--surface-2` | `#0F1B2E` | `#F0F4FA` | Raised panels, popovers |
| `--surface-3` | `#15243B` | `#E6EDF7` | Highest elevation, hover |
| `--glass` | `rgba(255,255,255,0.04)` + blur 20px | `rgba(255,255,255,0.7)` + blur 20px | Glassmorphic cards |
| `--border` | `rgba(255,255,255,0.08)` (1px) | `rgba(5,10,20,0.08)` | Thin borders |
| `--highlight` | `rgba(255,255,255,0.12)` top edge | `rgba(255,255,255,0.9)` | 1px inner top highlight on glass |
| `--text` | `#EAF2FF` | `#050A14` | Primary text |
| `--text-2` | `#8A9BB5` | `#4A5A72` | Secondary text |
| `--text-3` | `#5B6B84` | `#7A8AA0` | Tertiary, placeholders |
| `--primary` | Azure Blue `#0080FF` | `#0066E0` | Primary actions, links, focus, active nav, main chart series |
| `--primary-glow` | `rgba(0,128,255,0.35)` | `rgba(0,102,224,0.18)` | Glows and ambient light |
| `--accent` | Bioluminescent Emerald `#00E5A0` | `#00A877` | Live, active, success, positive deltas, "online" signals, second chart series |
| `--accent-glow` | `rgba(0,229,160,0.30)` | `rgba(0,168,119,0.16)` | Bioluminescent glows |
| `--warning` | `#FFB547` | `#B7791F` | Warnings, estimated amounts, 80% usage, low balance |
| `--danger` | `#FF4D6A` | `#D92D4A` | Suspended, blocked, errors, destructive |
| `--neutral` | `#64748B` | `#64748B` | Expired, ended, inactive, in stock |

- **Signature gradient:** Azure → Emerald (135°), used sparingly: primary hero accents, active chart lines,
  the eSIM card edge light, progress and usage rings.
- Azure is the action colour; Emerald means "alive / healthy / positive". Warning and danger colours are only
  for status.
- Contrast: WCAG AA for all text in both themes (Emerald and Azure are not used for body text on light).

### 7.3 Typography

- **Geist Sans** for UI and **Geist Mono** for ICCIDs, IDs, codes and tabular data, installed from the
  `geist` npm package and served locally (no font CDN).
- Scale: display 40/44 (hero numbers), page title 28/34 semibold with tight tracking (-0.02em), section title
  18/26 semibold, body 14/22, small 12/18.
- Tabular figures for all numbers that align. Key numbers are large; labels small and quiet. No all-caps
  labels.

### 7.4 Surfaces, light and depth

- **Ambient lighting:** two or three very soft, slowly drifting radial light sources behind the content (Azure
  top-left, Emerald bottom-right, low opacity), implemented in CSS on ordinary pages; never distracting.
- **Glass cards:** `--glass` fill, backdrop blur, 1px `--border`, 1px top `--highlight`, radius 16px; a faint
  glow on hover/focus only for interactive cards.
- Radii: shell panels 24px, cards 16px, inputs/buttons 12px, chips fully rounded.
- Generous whitespace: 32px gaps between major blocks on desktop, 24px card padding (16px on mobile).
- Dark mode uses light and glow for depth, never heavy drop shadows. Light mode uses very soft cool shadows.

### 7.5 Live graphics and 3D

All built with **Three.js via @react-three/fiber and @react-three/drei, GLSL shaders and GSAP**, installed
from npm and bundled with the app. Spline or any hosted scene is not allowed (no external URLs).

1. **3D globe (signature element):** a dark glass globe made of fine dots (world geometry from a bundled
   local TopoJSON/GeoJSON file), covered countries lit in Emerald, Azure light arcs travelling between
   countries, a soft atmospheric rim glow.
   - **Sign-in page:** the hero; rotates slowly and tilts subtly towards the mouse with weighted inertia.
   - **Coverage page:** interactive; drag to rotate, scroll/pinch to zoom, hovering a country highlights it,
     clicking selects it in the country list (and selecting in the list rotates the globe to it).
   - **Dashboard header:** a small, quieter version with live arcs from recent usage countries.
2. **Fluid shader background:** a subtle, slow, dark fluid/noise shader in Azure and Emerald tones behind
   the sign-in page and the dashboard header, reacting gently to mouse position. Low resolution render
   target, cheap noise; never behind tables or forms.
3. **The eSIM card:** a SIM-shaped card (cut corner, fine-line chip contour) in dark glass with an
   Azure→Emerald edge light, QR code, ICCID in Geist Mono and a usage ring; it **tilts in 3D towards the
   cursor** with a moving specular highlight (CSS 3D transforms, no WebGL needed). Used on the sell result and
   eSIM detail.
4. **Charts:** glowing Azure lines with soft gradient fills, Emerald for the second series and positive
   values, faint grid, rounded bar ends, glass tooltips; draw-in animation once on first view.

### 7.6 Motion: weighted and silky

- Easing: `cubic-bezier(0.22, 1, 0.36, 1)` for entrances, `cubic-bezier(0.65, 0, 0.35, 1)` for movement.
  Durations 400–700ms for layout and reveals, 150–200ms for hovers. **No bouncy springs, no overshoot, nothing
  fast or jittery.**
- Scroll: content sections fade and rise 12–16px with a short stagger as they enter the viewport (GSAP
  ScrollTrigger or IntersectionObserver), once per page view.
- Numbers count up once on the dashboard; charts draw in once.
- Micro-interactions: buttons press to scale 0.98 with an inner glow; primary buttons have a soft light that
  follows the cursor across their surface; toggles slide with weight; the active-nav indicator glides between
  tabs; dialogs and drawers open with a blur-in backdrop.
- Mouse-reactive elements move with inertia (lerped), never 1:1.
- `prefers-reduced-motion`: no 3D animation (static render), no shader animation, no scroll reveals; instant
  state changes.

### 7.7 Performance budget (must hold)

- 60 fps on a mid-range laptop; 3D and shaders never block input.
- 3D code is loaded only on pages that use it (dynamic import, client only); no Three.js in other pages'
  bundles.
- Device pixel ratio capped at 1.5 for WebGL; render loop pauses when the canvas is off screen or the tab is
  hidden; demand-based rendering when idle.
- WebGL unavailable or low-power device: a static pre-rendered globe image/SVG and a CSS gradient instead.
- Tables, forms and lists never sit on top of animated WebGL; they use the CSS ambient background only.

### 7.8 Components

- shadcn/ui components (copied into `components/ui`, as shadcn intends) restyled to these tokens: glass
  surfaces, thin borders, 12px radius, Azure focus rings with a soft glow.
- Icons: lucide (npm), one stroke width (1.5).
- Empty states: a small glowing line illustration (SIM card, globe, signal) and one clear action.
- Loading: skeletons in `--surface-2` with a slow shimmer; no centred spinners.
- Tables: comfortable rows, sticky glass header, row hover in `--surface-3`, status chips with a small glowing
  dot.
- Copy: sentence case, plain verbs; a button and its toast use the same verb.

### 7.9 Design system page

`/design-system` (development only) shows every token, the type scale, all component states, every chart, the
eSIM card (with tilt), the globe, the shader background, glass cards, dialogs and toasts, **dark and light side
by side**, plus a frame-rate meter. It is approved before any feature page is built and becomes the visual
target for every page. There are no external design files: the design is created in code from this section.

### 7.10 No external URLs

The running app loads nothing from outside its own origin: no CDNs, no hosted fonts, no remote images, no
hosted 3D scenes, no analytics. All code, fonts, icons, geometry data and images live in this repository and
are bundled. A Content-Security-Policy with `default-src 'self'` (plus what Next.js needs) enforces this.
npm packages are fine because they are installed into the project and bundled.

## 8. Pages

Every list page: search, filters, sortable columns, pagination, column visibility, loading/empty/error
states, and export where stated. Every mutation shows a toast. Destructive and money actions ask for
confirmation; some require a reason (stored in the audit log).

### 8.1 Dashboard (charts only)

- Toolbar: period (today, 7 days, 30 days, this month, this year, custom range) with grouping day/month/year;
  unit select MB/GB/TB for all usage charts; admins and staff also filter by reseller.
- Stat row: total eSIMs, active eSIMs, data used in the period; resellers/assistants: **Credit** with "about N
  days left"; admins: revenue in the period.
- **Credit banner (resellers/assistants):** when their credit is Low, Critical or Stopped, a one-line banner
  above the tiles says so, with "Request top-up" (2.1).
- **Needs attention (admins/staff)** includes **"Resellers with low credit"** (Low or Critical) and **"Resellers
  stopped: no credit"**, each opening Reseller management › Credit alerts filtered.
- Charts: daily data usage (area); monthly usage (bar); eSIM status (donut: active, suspended, expired, plus
  in stock for admins); package templates sold; transactions over time (credits vs debits); top 10 eSIMs by usage
  (horizontal bar, click opens the eSIM); usage by country (bar); revenue and profit (needs
  `profit_reports`).
- Every chart shows only data in the viewer's scope; estimated amounts are visibly marked.
- **Top eSIMs (2026-12-01).** The bottom-right card has two tabs: **Top eSIMs** (default) and **Package mix**
  (unchanged); it takes the bottom row's wide column. Top eSIMs:
  - Switch **Data | Cost** (resellers/assistants: **Data | Spend**; staff without `profit_reports`: Data only).
    Follows the dashboard period and filters (reseller, country, network, template) and ranks the **top 10**;
    about 6 rows show at 1440×900 and the rest scroll inside the card. **View all** opens Usage with the same
    period and filters, sorted the same way (`?sort=data|cost|charge`).
  - Each row: rank; status dot (Active, Blocked, Suspended as a ring, Stopped: no credit; grey when nothing runs);
    display name ("Customer · label", else "eSIM ••• <last 4>"); a second line with the last 4 ICCID digits
    (when a name is shown), the reseller (admin/staff only) and the template that carried most of its data;
    last network with flag, network name and relative time; data used in the period with a small bar; cost
    (admin/staff: **Yesim cost**, with revenue and profit in a tooltip; resellers/assistants: **their spend**).
    The whole row opens the eSIM page.
  - **Unusual** badge when the eSIM's data in the period is **more than 3×** (Settings → Dashboard → "Unusual
    usage above") the **median of eSIMs on the same template** in the same period and filters, counted only
    when at least 3 eSIMs used that template. The tooltip gives the multiple, the template, the median and how
    many eSIMs it was taken from.
  - Resellers and assistants see only their own eSIMs and never Yesim cost or profit (not in the response
    either). Backend: [backend-backlog.md](docs/backend-backlog.md) BB-55.

### 8.2 eSIM list

- Columns: ICCID, status, install status, current package(s), data used/limit bar, expiry, customer, reseller
  (admin/staff only), last activity.
- Filters: search (ICCID, customer), status, install status, package state (active, pending first use,
  stopped: no credit, blocked by admin, expired), package template, country, reseller (admin/staff), customer.
- Export CSV.

### 8.3 eSIM detail

- Header: the **eSIM card** (QR, ICCID, package, usage ring), status (Active, Suspended by admin, Suspended by
  reseller, End of life), install status (the supplier's raw value shown as is when not recognised),
  reseller and customer.
- **Install details:** QR code (show, download, email), activation code, SM-DP+ address, full LPA string,
  each with copy buttons.
- **PIN and PUK:** hidden behind "Show PIN and PUK"; loaded on request (read live by the backend, never
  stored); every reveal is audit-logged; available to every role that can view the eSIM.
- **Packages on this eSIM** (an eSIM can have many): name, state (Pending first use, Active, Stopped: no
  credit, Blocked by admin, Expired, Ended), activation type, start, expiry, data used/limit, charged so far
  (estimated vs final), paid from the owner's credit.
- **Usage chart** for this eSIM with period and unit selects, plus a usage by country/network table.
- **Activity timeline:** orders (with the expected cost), status changes, install status changes, alerts, and
  each **"Stopped: no credit"** / **"Resumed: credit restored"** of the owner's wallet.
- Actions per section 8.4.

### 8.4 eSIM actions and rules

| Action | Who | Rules |
|---|---|---|
| Assign package | sell_esim manage | Opens the sell flow for this eSIM (8.5), templates of its sponsor only |
| Suspend / reactivate eSIM | esims manage | Resellers and assistants can only reactivate eSIMs **they** suspended; an admin suspension can only be lifted by admin/staff |
| Extend package expiry | admin/staff only | Reason required |
| Change package data (add data) | admin/staff only | Reason required; shows the new total |
| Block / unblock package | admin/staff only | Reason required |
| Set end of life | admin only | Type the eSIM's ICCID to confirm, plus a reason; warns that only the supplier can reverse it |
| Delete package / remove all packages | admin only | Type-to-confirm and a reason |
| Show PIN and PUK | esims view | Audit-logged |
| Download usage | usage view | CSV and PDF (watermarked) |

### 8.5 Sell eSIM / Assign package

A stepper. The same flow sells a new eSIM or assigns a package to an existing eSIM (then step 1 shows that
eSIM, and only templates of its sponsor). Only **Available** templates are offered.

1. **Choose a package template.** Search by country or browse. Each card: name, zone and sponsor, recurring
   ("Monthly x 7"), data, validity days, countries ("Works in 30 countries", expandable with flags), **price
   range + typical price per GB in the viewer's prices**, and the **expected cost** of one package (data at the
   typical price in the chosen destination or the zone). Resellers can pick their own named templates (My
   package templates). A recurring template shows the **total commitment** ("7 x 30 GB = 210 GB over about 7
   months"); each renewal is charged per MB from the credit like any package.
   The page header shows **"Credit: €X · about N days left"** for the wallet the sale uses (the reseller's, or
   the house wallet for a direct sale), with the credit banner when Low, Critical or Stopped.
2. **Customer** (optional): pick an existing one or create inline (name, email, phone).
3. **Activation:** Activate now / On first use (default) / On a set date (date-time picker).
4. **Confirm:** price range, **expected cost**, the credit and "about N days left". Nothing is reserved. Then:
   - credit above the stop threshold → "Sell eSIM" or "Assign package";
   - credit at or below the stop threshold (Stopped) → selling is **blocked**: "Your credit has run out. New
     sales and packages are blocked until a top-up is approved." (with any outstanding amount) and a
     **"Request top-up"** link (direct sales: "Add credit", for admins); the API answers `409 NO_CREDIT`;
   - daily sale limit reached → clear message.
5. **Result:** Completed → the **eSIM card** with QR, activation code, SM-DP+ address, LPA string, and
   buttons to download the QR, email the QR and open the eSIM. **Being verified** (the supplier didn't
   answer) → "Don't sell again; we're checking with the supplier", with a link to the order. **Failed** →
   the reason, and "Nothing was charged."

Generate an idempotency key per attempt and reuse it on retry; the confirm button is disabled while sending.

### 8.6 Orders

- List: type (new eSIM, assign package, renewal), eSIM, package template, reseller, user, expected cost, status
  (Pending, Completed, Being verified, Failed, Cancelled), created.
- Admin/staff resolve **Being verified** orders by entering the ICCID, which is checked against the supplier
  before the order completes.

### 8.7 Usage

- Usage per eSIM (per subscriber): table and chart; filters period (day/month/year/custom), reseller
  (admin/staff), package template, country; unit MB/GB/TB; columns include data, cost to the viewer (estimated/final),
  country, network.
- Export **CSV and PDF** (PDF watermarked).

### 8.8 Inventory (admin/staff)

- Free vs assigned eSIM counts, 90-day trend, low-stock threshold (from settings) with a warning.

### 8.9 Alerts and rules

- **Rules** (admin/staff manage): usage threshold % (e.g. 80, 100) with action Notify or Auto-suspend.
- **Alert inbox:** usage thresholds, low stock, credit low, credit critical, stopped: no credit (resellers and
  the house wallet), outstanding amount, orders being verified, usage on
  a network with no price, late usage report, daily sale limit reached. Open/resolved. Resellers and
  assistants see alerts for their own eSIMs only, read only, in their own Alerts tab (decided 2026-11-23);
  they never edit rules.

### 8.10 Package templates (admin/staff)

The supplier's **prepaid package templates** (OCS). Changed 2026-11-26. Supplier field names throughout:
Template name, eSIM sponsor, Location zone, Countries, Operators, Data, Valid (days), Hotspot, Throttling,
Recurring, Priority, Cost (€). A sold item on an eSIM is a **package** ("Assign package").

- **Status is our lifecycle** (not the supplier's): **Draft** (being prepared, not sellable), **Available**
  (resellers allowed to sell it can assign it), **Retired** (no new sales, hidden from resellers; packages
  already assigned keep working and keep renewing). Draft → Available; Available ↔ Retired; back to Draft only
  while no package was ever assigned; a Draft is never Retired. **No delete anywhere** (deleting exists only in
  the supplier portal, backlog BB-43).
- **No action menus:** every change is made in place, with its impact shown before saving.
- **List**, grouped by location zone (collapsible): Template name, eSIM sponsor, Location zone (links to the
  zone page), Countries (count, list on hover), Data, Valid (days), Recurring ("Monthly x 7"; "-" if not),
  Throttling (rules on hover), Supplier cost per GB (range, admins only), Typical package (data at the median network), Status, Active packages. No
  TADIG / MCC-MNC columns by default. Optional columns, off by default under **Columns**: Operators, TADIGs,
  MCC-MNC (count, full list on hover); the full lists are always on the template's Coverage tab and the zone
  page. Filters: status, sponsor, zone. **Search** finds templates by name and by any network in the
  template's zone (country, operator, TADIG or MCC-MNC); such rows show a note, e.g. "matches: Vodafone Italy
  (ITAOM, 222-10)". **"Sync from OCS"** with the last sync time; **"Create template"**.
- **Create template wizard**, modelled on the supplier's OCS form: step-by-step by default, or **"Show all
  fields"** (one form); the same validation in both.
  1. General: Template name (required), eSIM sponsor (required: SP05/SP06), Location zone (required;
     filtered by sponsor; shows countries and networks; warns "N networks in this zone have no price" — such
     zones **can** be used, Q-UNPRICED-ZONES), Priority (number, default 1, tooltip "When an eSIM has several
     packages, this decides which is used first"; meaning to confirm, BB-42), Cost (€) (optional,
     informational only; billing uses per-MB network prices). The supplier's reseller account is filled
     automatically and hidden; the Destination list is not shown (data-only v1).
  2. Traffic: Hotspot (Allowed / Blocked, default Allowed), Valid (days) (required), Data in GB (sent as
     bytes, 1 GB = 1,073,741,824 bytes). Calls and SMS (MOC, MTC, MO-SMS, MT-SMS) are not shown (sent empty).
  3. Throttling: a switch; up to 4 thresholds, each "% of data used" with a speed limit from 128, 256, 384,
     512, 1024, 3072, 5120, 7680, 10240, 20480, 51200, 102400 kbit/s (shown as "512 kbit/s", "1 Mbit/s"), in
     rising order, each % with its limit and vice versa; "If the limit can't be applied": keep using without
     limit / block the package (required when on).
  4. Recurring: a switch; period (daily / weekly / monthly), every N periods, number of renewals (empty =
     until stopped, monthly only), "Carry over unused data". Plain summary, e.g. "Renews monthly, 7 times;
     unused data is not carried over."
  5. Review: all values, the typical supplier cost per package (median network; nothing is reserved), the
     price range per GB for retail and each reseller, the status (Draft or Available) and which resellers may sell it. "Create
     template".
  - Saving goes through the supplier API when our token may (BB-40); otherwise (a setting) the wizard ends with
    a guide: "Create the template in the OCS portal (Prepaid package management) with these values, then press
    Sync from OCS", showing the values to copy.
- **Detail page** (no action menu):
  - Header: name, supplier template ID with copy, chips (Status, "Monthly x 7", Hotspot, Throttling, sponsor,
    zone), a **Status control** (Draft / Available / Retired, with a confirmation explaining the effect; options
    the rules don't allow are disabled with the reason), **"Create similar"** (the wizard pre-filled, as a new
    Draft) and **"Sync from OCS"**.
  - Tabs: Overview, Coverage, Pricing, Packages, Settings.
  - **Overview cards**, each with its own Edit button (edit in place, Save / Cancel on the card):
    General (name; location zone, linking to the zone page — changing it opens a zone picker showing each
    zone's price-range difference; eSIM sponsor, read only; destination list, read only and only when
    set, preserved on edit; priority; cost); Traffic (validity, data, hotspot; calls/SMS only when set);
    Throttling (thresholds as in the wizard); Recurring (when recurring: the summary sentence, a timeline of the
    N packages, the total commitment "7 x 30 GB = 210 GB over about 7 months", live counts — active, ended,
    paused: no credit — a **Simulate** control (start date → each renewal's date and expected cost), and a **"Renewals:
    running / paused"** switch for every package of this template, showing "affects 42 eSIMs across 3
    resellers" and requiring a reason); Pricing summary (admin/staff: supplier cost range per GB, typical
    cost per renewal, price range per reseller, and the expected revenue / Yesim cost / profit for the full commitment,
    labelled **estimate**: one eSIM, all data used at the typical network, default markup).
  - **Before every save, the impact is shown**: "Applies to new packages only", "Hotspot change applies to 42
    active packages at their next charging cycle", "Turning recurring off stops future renewals for 42 eSIMs
    across 3 resellers". Whether a zone switch reaches packages already sold is BB-41 (assumed: new only).
  - Coverage tab: countries → networks grouped by country, with TADIG and MCC-MNC. Pricing tab: supplier cost per
    network and each reseller's price; the simulator pre-filled. Packages tab: assigned packages by state
    (active, renewing, stopped: no credit, ended); revenue and profit for admins. Settings tab: which resellers
    may sell it.
  - **Resellers and assistants** open a template they may assign from My package templates
    (`/esim/my-plans/templates/[id]`): the same page without supplier cost, markup, profit, IDs, settings or
    edit controls, in their own prices and with their own packages only.

### 8.10a Recurring packages (in scope, 2026-11-26)

Assumed until confirmed (open-questions Q-RECURRING-RULES): a recurring template creates a new package each
period, up to N times (N counts every package, the first included); each renewal is charged per MB from the
owner's credit like any package, and **renewals pause while the owner's credit is stopped** (shown "Paused: no
credit"), proceeding by themselves after a top-up. eSIM detail shows the
series timeline with "Month 2 of 7", the next renewal date and the renewals left ("5 renewals left" or "renews
until stopped"); admins and the owning reseller can stop or resume future renewals for one eSIM. Admins can
pause renewals for every package of a template (8.10, reason required); while paused, an eSIM's own resume is
refused. The assign-package flow shows the total commitment ("7 x 30 GB = 210 GB over about 7 months") and the
expected cost. Orders show renewals as their own type.

### 8.10b Location zones (admin/staff)

Added 2026-11-26. A tab **"Location zones"** under Product management (admin/staff only; resellers never see
zones).

- **List:** name, supplier zone ID, eSIM sponsor, network profile, countries, networks, networks without
  price, price range per GB, templates using it (linked), status **In use / Unused**. Filters: sponsor,
  search, and unused zones can be hidden. "Build a zone" (admin).
- **Zone page:** header (name, ID with copy, chips: sponsor, network profile, N countries, M networks, "K
  without price"); summary cards: price range min / median / max per GB with a spread warning (removed
  2026-12-02: the "Reserve per package" card, since nothing is reserved); templates using this zone (linked). A small map of its
  countries. The networks table grouped by country (collapsible; a single-country zone starts expanded): flag,
  country, country code, operator, TADIG, MCC-MNC ("+N" reveals all), supplier €/MB and €/GB, a **"Price for"**
  column (retail or one reseller), 4G/5G/VoLTE badges, the cheapest and most expensive network marked per
  country, a "No price" badge. Voice/SMS prices hidden by default (Columns; data-only v1). Export CSV, Excel and
  PDF (watermarked).
- **Changing a zone = building a new one** (zones are never renamed, edited or deleted here, BB-43): "Build a
  zone" from the list and **"Build a new version"** from a zone page (pre-filled with its networks). Pick
  countries and networks with their prices visible; filters: sponsor, region search, technology (4G/5G),
  "exclude networks above €X/GB", "exclude networks without price". A live summary while choosing: countries,
  networks, price range, the typical cost of a sample package (e.g. 5 GB, median network, default markup). Saving creates the zone (if our
  token may, BB-40), then offers **"Move templates to this zone"**: pick templates on the old zone, see each
  one's price-range change, confirm. The old zone shows as **Unused** once no template uses it.
- **Links everywhere:** zone names (templates list, template detail, coverage) open the zone page; template
  names on a zone page open the template.

### 8.11 My package templates (resellers)

- Resellers create named versions of package templates: base template, own name, selling price to their
  customers (informational only; billing always uses per-MB charging). "Based on <template>" opens the template
  in their own prices (8.10). Only Available templates can be used; a retired base shows "no longer offered".

### 8.12 Coverage

- Coverage follows the supplier's structure **package template → zone → networks** (2026-11-26): the
  countries are those reachable by at least one template available to sell (the union of their zones).
  Admin/staff also see countries that have a priced network but are in no template's zone, marked **"Not in
  any template"** (filterable); resellers and assistants never see them. A **sponsor filter** (default: all
  sponsors) limits templates and prices to one sponsor.
- Hero: the interactive 3D globe (section 7.5) with covered countries lit; selecting a country in the list rotates the globe to it, and clicking the globe selects the country.
- Left: **filterable country list** (no continent grouping): search, filters for 4G/5G and package template; admin/staff
  also zone, "Prices for" (supplier cost or a reseller) and in a template / not in any template.
- Right (selected country): **Package templates that work here** as the main section; networks (from the zones' data)
  with 4G/5G/VoLTE badges and the viewer's price per GB, a **"No price"** badge where the supplier has none;
  for admin/staff a **Zones** section, each zone with its size and use (e.g. "ENIGMA_LZ · 159 countries · used
  by 4 templates"), linking to the zone page (8.10b). Zones are hidden for resellers and assistants.
- Usage on a network with no price is never charged at €0: it goes to the admin review list (alert
  `unpriced_network_usage`) until the price list has a price.
- Mobile: list, then a detail screen.

### 8.13 Price list

- Per country and network: the viewer's price per MB and per GB, 4G/5G/VoLTE; admins also see supplier €/MB
  and each reseller's resulting price. Last synced time. Filters: country, network, zone, **sponsor** (default:
  all sponsors; network prices belong to a sponsor, so "all" shows a row per network and sponsor). Until SP06's
  real price list arrives, its prices are derived from SP05's in demo mode and marked as demo.
- Export **Excel and PDF** (PDF watermarked). Resellers export their own prices only.

### 8.14 Discounts (admin manage; others view their own)

- Per reseller %, optionally per package template; the most specific wins; a live preview of the resulting price per GB
  on a sample network.

### 8.15 Resellers (admin/staff)

- Tabs **Resellers** and **Credit alerts** (`?tab=credit`, `&status=low|critical|stopped|ok`). Credit alerts has
  three views: **Credit levels** (the list below), **Notification settings** (`&view=settings`, 8.15a) and **Sent
  notifications** (`&view=sent`, every reseller).
- Resellers list: company, status, markup (admins only), discount, credit, credit status, outstanding, eSIM
  count, assistants count.
- **Credit alerts** (added 2026-12-02): every reseller with credit (and any outstanding amount), last top-up
  (amount and date), "about N days left" (with the average daily usage), status **OK / Low / Critical /
  Stopped** (worst first), running eSIMs, and their pending top-up request with **"Approve €X"** (admins and
  staff with top-up rights; a confirmation says the outstanding amount is paid first and a stopped reseller
  resumes). Filters: search, credit status. A row opens the wallet. Low and Critical are set in Notification
  settings (8.15a); the stop threshold in Settings (8.26).
- Detail: credit, credit status and "about N days left" in the header, with the credit banner when Low, Critical
  or Stopped. Tabs: Overview (stats, usage chart), eSIMs, Customers, Wallet and transactions, **Credit alerts**
  (8.15a: this reseller's overrides, what the reseller set, their sent notifications; `?tab=credit`), Pricing,
  Discounts, Assistants, Documents, Audit trail (includes each stop and resume).
- Actions: create reseller (company, contact, first user, markup from the settings default; created only in
  our platform, nothing is created at Yesim; the first user gets an invitation, see 8.24), edit, suspend,
  **change markup (admins only, audit-logged, applies from save)**, add credit (pays any outstanding amount
  first; resumes a stopped reseller once above the threshold).
- Resellers never see the supplier's cost, any markup % (their own included) or other resellers' prices.

### 8.15a Credit notifications (added 2026-12-02)

Emails and in-app notifications about a wallet's credit, building on Credit alerts.

- **Levels.** **Low** and **Critical**: reached when **any** ticked condition is: credit at or below a **% of the
  last top-up** (defaults 25% / 10%), at or below a **fixed amount** (€50 / €20), or **estimated days left** at
  or below N (3 / 1; credit above the stop threshold ÷ average daily usage of the last 7 days). Each condition is
  optional; each Critical condition must be below the same Low one. **Stopped**: the credit is at the stop
  threshold. **Resumed**: a top-up brings it back above. The same rules set each wallet's credit status, so the
  status, the alerts and the emails always agree. A jump (OK → Critical) sends Critical only.
- **Admin defaults:** Reseller management › Credit alerts › **Notification settings** (admins edit, staff see):
  - the Low / Critical conditions;
  - **recipients per level**: reseller owner (on), assistants with wallet access (on), extra addresses set by the
    reseller (on), our admins and staff chosen by name (default: the admins on Critical and Stopped);
  - **channels per level**: email, in-app;
  - **frequency**: each level once when reached, nothing while it stays there; optional **reminder every N hours**
    while Critical or Stopped (default off, 24 h); optional **daily summary** (08:00) for admins and staff instead
    of individual emails (in-app stays immediate);
  - **emails per level and language** (English default, Italian): subject and body with `{reseller}`, `{credit}`,
    `{days_left}`, `{topup_link}`, `{stop_threshold}`; insert buttons, unknown-placeholder warning, **live preview**
    with sample values and **"Send test email"** (demo: shown in a dialog with a toast; the API sends it to the
    admin). An empty Italian email uses the English one.
- **Per-reseller overrides** (reseller page › Credit alerts; admins edit, staff see): override the levels and/or
  the recipients for that reseller (channels follow the defaults), **"Reset to defaults"** (confirm). Shows what
  the reseller set themselves and that reseller's sent log.
- **Reseller side:** Settings › **Notifications** gets tabs **Inbox**, **Credit alerts**, **Sent** for the reseller
  and assistants with wallet access. The reseller and assistants who manage the wallet (wallet view + request
  top-ups) can: add up to **5 extra email addresses**; set **one personal threshold** (credit at or below € or
  days left at or below N; sent once to their own people, re-armed when the credit goes back above it); choose the
  **email language**; choose **email / in-app per person and level** for their own users (only narrowing what the
  admin allows). **The owner's Critical and Stopped emails can't be turned off.** Other assistants with wallet
  access see it read only; assistants without wallet access see the inbox only.
- **Sent notifications** log: time, level (Low, Critical, Stopped, Resumed, own alert, daily summary; "Reminder"
  marked), recipients, channel, **delivery status** (Queued, Sending, Delivered, Read for in-app, Bounced, Failed;
  a row shows its worst recipient). A row opens the message as sent and each recipient's status and error.
  Filters: search, level, channel, delivery. Admins: all resellers (Credit alerts › Sent notifications) and per
  reseller (reseller page); the reseller side: its own rows, never our admins' addresses.
- The house wallet uses the defaults and goes to admins and staff only.
- Backend: backlog BB-62 (settings API), BB-63 (email sending and delivery tracking), BB-64 (the notification job).

### 8.16 Customers

- End customers (resellers see their own; admins see all, including direct customers): name, email, phone,
  reseller, eSIMs. Create, edit, open eSIMs.

### 8.17 Assistants (admin view) / Team (reseller manage)

- Resellers: list assistants (name, username, status, e.g. "6 of 14 areas enabled"), create (the assistant
  gets an invitation, see 8.24), edit, disable.
- **Permission matrix:** grouped by the reseller navigation sections; per tab **View** and **Manage**
  switches (`-` where not applicable: Dashboard and Usage are view only, Sell eSIM is action only); a
  section switch toggles the whole section; Manage on turns View on, View off turns Manage off; toggles
  outside the reseller's envelope are greyed out with an explanation. Own profile is always available.
- Admins: read-only list of all assistants across resellers, with an emergency **Disable** action (reason,
  audit-logged).

### 8.18 Wallets (admin/staff)

- All wallets including the **house wallet**: credit, days left, credit status, outstanding.
- Wallet detail: the credit summary (8.19), the credit banner, transactions (type, eSIM, amount, credit after,
  reference, estimated/final for usage), manual credit or debit (reason required; a debit can't take the
  credit below €0).

### 8.19 Wallet (reseller/assistant)

- One main number, **Credit (€)**, with **"about N days left at current usage"** (and the average a day); the
  credit status (OK / Low / Critical / Stopped, with the Low and Critical amounts or "Stopped <when>"); the last
  top-up; the outstanding amount (usage after a stop, taken first from the next top-up).
- The credit banner when Low, Critical or Stopped.
- **Request top-up** (amount, bank transfer reference, note; `?request=1` opens it, used by every "Request
  top-up" link); list of requests with status and effect ("€X paid outstanding. eSIMs resumed."); receipt
  download when approved.
- **Transactions:** usage charges per eSIM per day (Estimated / Final), usage recorded as outstanding,
  top-ups and adjustments.
- A collapsible plain-language explanation of prepaid credit, the stop and per-MB charging.

### 8.20 Transactions

- Ledger across the viewer's scope: date, type (top-up, usage charge, usage after stop (outstanding),
  adjustment, outstanding payment, deposit), **eSIM** (usage is one row per eSIM per day), amount, credit
  after, reference, estimated/final; filters for period, type, reseller; export CSV.

### 8.21 Top-up requests (admin/staff)

- Pending/approved/rejected; Approve adds credit, pays any outstanding amount first, issues a receipt and,
  once the credit is above the stop threshold, resumes the reseller's stopped eSIMs and paused renewals; Reject
  requires a reason.

### 8.22 Invoices (documents)

- Monthly statements per reseller (per-MB usage charges per package per day, top-ups, usage recorded as
  outstanding after a stop; opening + top-ups − usage + outstanding + other = closing credit), top-up receipts, direct-sale invoices. Sequential numbers per tenant; issued documents never change.
- Download as PDF. **Every PDF carries a large diagonal semi-transparent watermark "Downloaded by <full name>
  (<username>) · <date and time>"**, applied at download time; on by default for everyone including admins;
  admins can turn it off per document type in Settings. Downloads are audit-logged.

### 8.23 Profit and costs (admin; staff view)

- Revenue (reseller charges + direct sales), supplier cost, profit by period, reseller, country, network and
  eSIM.
- **Reconciliation:** the supplier's live balance vs the balance our records imply, difference highlighted.
- Export CSV and PDF.

### 8.24 Users (admin/staff)

- All accounts: name, username, email, role, reseller, staff role, status (invited, active, disabled,
  locked), 2FA status, last sign-in.
- Actions: create staff user, disable/enable, unlock, **reset 2FA** (reason required), **change username
  (admins only)**, resend invitation.
- **Invitations (decided 2026-11-23):** nobody chooses another person's password. Creating any user (staff,
  a reseller's first user, an assistant) sends an invitation link, valid 72 hours, to set a password and
  then set up 2FA. Until accepted the account shows "Invited" and can't sign in; the invitation can be sent
  again (the old link stops working). Demo mode shows "Invitation sent" and lets the presenter open the
  invitation screen.
- **Reset 2FA (decided):** removes every second factor (authenticator app, recovery codes and passkeys);
  the user sets them up again at next sign-in. Reason required; audit-logged.

### 8.25 Staff roles (admin)

- Create and edit roles (e.g. Support, Finance) with the same permission matrix component over the admin
  navigation sections; the staff envelope applies.

### 8.26 Settings (admin; staff view)

- Company: name, currency (EUR, read only), time zone (default Asia/Colombo).
- Pricing: default markup for new resellers, retail markup for direct sales, price spread warning threshold.
- Credit (2026-12-02): **stop threshold** (€, default 0: at or below it a wallet's eSIMs stop and its sales are
  blocked; applies at once when changed). The same for the house wallet. Low and Critical (a % of the last
  top-up, an amount or days left) and who is told are in Credit alerts › Notification settings (8.15a), linked
  from here.
- Stock: low-stock threshold.
- Documents: watermark on/off per document type (statement, receipt, invoice, usage report, price list); tax
  wording text.
- Security: 2FA required for all accounts (shown as policy).

### 8.27 Yesim connection (admin; staff view)

- Connection status, discovered reseller/account/network profile, write-mode status (read only), daily sale
  limit and total cap.
- Last runs of catalogue sync, price list sync, usage meter (every 15 minutes), nightly re-pricing, credit
  control (stops and resumes wallets at the threshold) and order reconcile; "Sync now" for catalogue and price list.
- Webhook URLs (copy) and the latest notifications received. URLs follow the backend's design,
  `/webhooks/yesim/<tenant>/<secret>/usage` and `/webhooks/yesim/<tenant>/<secret>/esim-status`; the secret
  is masked (demo mode shows the masked form only).
- Supplier balance vs house wallet (link to reconciliation).

### 8.28 Audit log (admin/staff)

- Who, action, entity, time, IP; before/after diff view; filters for user, entity, action and period.
  Includes PIN/PUK reveals and PDF downloads.

### 8.29 Notifications

- List with the unread count in the bell; mark as read; links to the related item.
- The reseller and assistants with wallet access also get **Credit alerts** (their own notification settings) and
  **Sent** (what was sent to their people) tabs (`?tab=credit`, `?tab=sent`; 8.15a).

### 8.30 Profile and security

- Profile: name, email; username shown read only (only admins change usernames).
- Change password.
- 2FA: set up (QR image plus the secret key for manual entry), confirm with a code, show recovery codes once,
  regenerate codes.
- Passkeys: add, name, remove.
- Sessions: sign out everywhere.

### 8.31 Sign in

- Username + password, then (when 2FA is set up) a 6-digit code or a recovery code, then the workspace. A
  "Use a passkey" option.
- New accounts start from an invitation link (8.24): set a password, then set up 2FA. A 2FA set-up prompt for
  every account without a second factor (required from go-live). The forced password change remains for
  accounts an administrator flags.
- Lockout message after 10 failed attempts (15 minutes).
- The 3D globe hero with the fluid shader background (section 7.5).

### 8.32 Financial transparency

The client must see how Yesim's price list becomes reseller prices, charges and profit. Every figure on
every page comes from one formula, applied per network with the rates in force at the time:

**reseller price per MB = Yesim €/MB × (1 + markup) × (1 − discount)**

**When changes take effect (decided 2026-11-23):** markup and discount changes apply from the moment they
are saved. All usage priced after the save uses the new values, including packages already running; usage
before it keeps the earlier values; it is taken from the credit like any usage. The Yesim price applies from its version's effective date.

Profit per MB = reseller price − Yesim €/MB. Margin % = profit ÷ reseller price. Direct sales use the retail
markup and no discount. Resellers never see Yesim cost, markup or anyone else's price; they see their own
price and their own charges.

- **Price list, admin price breakdown:** for every network the chain Yesim €/MB → markup → discount →
  reseller price, per MB and per GB, plus profit per GB and margin %. A reseller selector recalculates all
  rows; a compare mode shows two or three resellers side by side.
- **Pricing simulator** (admin; on the price list page and the reseller page): reseller, country or
  network, data amount (MB/GB). Shows Yesim cost, reseller price, the discount's effect, profit and margin,
  with the formula written out in plain numbers.
- **Charge breakdown:** every usage charge (eSIM detail, transactions, statements) opens "How was this
  charged?": bytes per network, Yesim rate, our cost, markup, discount, reseller charge, profit (admin
  only), estimated or final, and the price list version used. Resellers see their own charge per network
  without Yesim cost or markup.
- **Profit and costs** (8.23): revenue, Yesim cost and profit over time; a waterfall (Yesim cost, + markup,
  − discounts, = revenue, profit); breakdowns by reseller, country, network and package template with margin %; top and
  lowest-margin resellers; reconciliation of the Yesim balance with our records; CSV and PDF (watermarked).
- **Price and markup history:** Yesim price list versions with effective dates and a "what changed" view
  (networks whose price rose or fell, by how much, and the impact on each reseller's price); per-reseller
  markup history (old, new, who, when, reason, and "effective from <date time>").
- **Invoices and statements** (8.22): monthly statements per reseller built from per-MB usage charges per
  package per day, top-up receipts, direct-sale invoices; sequential numbers; PDF with the watermark.
- **Settings** (8.26), pricing and billing: default reseller markup, retail markup, price-spread threshold,
  credit stop threshold and Low / Critical percentages, watermark per document type, tax wording.
- **Demo data:** at least one Yesim price change in the last 90 days (some networks up, some down), markup
  changes on two resellers, usage lines per network carrying Yesim cost, markup and discount, and a Yesim
  balance for reconciliation. Price list, simulator, charges, statements, wallets and profit must agree to
  the cent.

---

## 9. Formatting rules

- Data: bytes from the API, displayed in the chosen unit or automatically (binary: 1 MB = 1,048,576 bytes).
- Money: EUR, 2 decimals in summaries; per-MB prices with 4–6 significant digits. The UI never recalculates
  prices the backend returns (demo mode mimics the backend).
- Dates: stored in UTC; shown in the user's time zone (default Asia/Colombo), with relative times where
  helpful.
- Estimated amounts always carry an "Estimated" chip until final.
- ICCIDs and IDs in tabular figures with copy buttons.

---

## 10. Exports and PDFs

- CSV: usage, transactions, eSIM list, profit.
- Excel: price list.
- PDF: usage report, price list, documents (statements, receipts, invoices), profit report.
- Every PDF carries the watermark from 8.22 (respecting the per-document setting); downloads are
  audit-logged.
- In demo mode, PDFs are generated client-side with the same watermark so the behaviour can be shown.

---

## 11. Security

- Auth uses the backend's httpOnly cookie. Never store tokens in localStorage or sessionStorage.
- `apiFetch` handles 401 (sign out, redirect to `/` with a return URL) and 403 (access-denied view).
- The backend checks the Origin header on state-changing requests; the proxy must forward it.
- No secrets in `NEXT_PUBLIC_*` variables. `BACKEND_URL` is server-side only.
- Content-Security-Policy `default-src 'self'`; nothing is loaded from outside the app's origin (section 7.10).
- Client-side permission checks are for display only.

---

## 12. Out of scope for v1 (do not build, no menu items)

Card payments (Stripe, PayPal, NOWPayments), Cloudflare, IP whitelisting, white-label branding and custom
domains, tenant management screens, reseller API and API keys, end-customer portal, ML usage anomaly
detection, phone numbers, calls, SMS, VoIP, extra assistant attributes
(sales limits, allowed package templates, own customers only, expiry), dedicated stock per reseller, creating Yesim
sub-resellers or moving eSIMs between Yesim accounts (Yesim handles sub-resellers manually).

---

## 13. Accessibility and responsiveness

- Keyboard navigation everywhere, visible focus, labels on all inputs, WCAG AA contrast.
- Fully responsive: desktop rail + secondary column; mobile top bar, bottom navigation and secondary
  navigation, following the SIP panel's mobile patterns.

---

## 14. Testing

- Vitest + Testing Library for `lib/platform/*` (permissions including envelopes, units, money, dates,
  period), the demo pricing formula, the permission matrix rules, the sell flow outcomes, and the route guard.

---

## 15. Demo scope (one week)

Build in this order; everything else appears in the navigation as disabled "Coming soon" items.

1. Design system page (light + dark).
2. App shell and navigation (desktop + mobile), role switcher, "Demo data" badge, reset demo data.
3. Sign in, 2FA step, forced password change (demo logic).
4. Dashboard (all charts and filters).
5. Coverage (3D globe, filterable countries, networks, prices) and Price list.
6. Package templates (admin) and My package templates (reseller).
7. Resellers list and detail (markup, discount, wallet) and Discounts.
8. Assistants / Team with the permission matrix (switching role shows the effect).
9. eSIM list and eSIM detail (eSIM card, install details, PIN/PUK, packages, usage, actions).
10. Sell eSIM / Assign package (all outcomes, including blocked: no credit).
11. Wallet (reseller), Wallets (admin), Credit alerts, Transactions, Top-up requests (request and approve
    end to end; approving the stopped reseller's top-up resumes its eSIMs).

Write a suggested demo path in `docs/demo-script.md`: admin dashboard → coverage and prices → create a
reseller with a markup → Credit alerts (one Low, one Critical, one Stopped) → switch to the stopped reseller →
selling is blocked: no credit → request a top-up → switch to admin → approve it → the eSIMs resume → set an assistant's permissions → switch to the assistant.

---

## 16. Phases (each ends with a review checkpoint)

**Phase 0: Plan (no code).** Produce `docs/CONVENTIONS.md` (architecture and rules summary, kept up to date;
every session reads it first), `docs/routes.md` (route, roles, module, data functions, components),
`docs/components.md` (reused from the SIP panel vs new), `docs/demo-data.md` (data plan per 4.2),
`docs/demo-plan.md` (day-by-day order for two developers working in parallel on separate pages), and open
questions.

**Phase 1: Design system.** Tokens, typography, components, eSIM card (with tilt), permission matrix, charts, 3D
globe, shader background, motion helpers; the `/design-system` page with a frame-rate meter. Screenshot and
short screen-recording review, dark and light.

**Phase 2: Shell and demo foundation.** App shell, navigation, permissions, route guard, platform context,
data layer with the demo implementation and store, role switcher, sign-in screens.

**Phase 3: Demo pages, part 1.** Items 4–8 of section 15.

**Phase 4: Demo pages, part 2.** Items 9–11 of section 15, `docs/demo-script.md`, polish (responsive,
empty and error states), fixes from a demo rehearsal.

**After the demo:** the remaining pages (orders resolve, usage, inventory, alerts, invoices, profit, users,
staff roles, settings, Yesim connection, audit log, notifications, profile and security including passkeys),
then switching each resource to `api` mode as the backend delivers it.