# Components

What each component is, where it lives, and whether its **structure** comes from the SIP panel
(`reference/sip-panel/`) or is new. The SIP panel gives architecture and interaction patterns only; every
visual follows spec §7 and the approved `/design-system` page.

Legend: **adapt** = copy the structure/behaviour from the named SIP file, restyle completely; **new** = built
for this product; **shadcn** = generated primitive restyled to our tokens.

## 1. Primitives (`components/ui/`)

shadcn (new-york, as in the SIP panel's `components.json`), restyled: glass surfaces, thin borders, 12px
radius, Azure focus ring with a soft glow, press-to-0.98.

button (variants: primary with cursor glow, secondary glass, ghost, outline, destructive, link), input,
textarea, select, command/combobox, checkbox, switch (weighted slide), radio-group, label, dialog,
alert-dialog, sheet, dropdown-menu, popover, tooltip, tabs (gliding indicator), table, badge, separator,
skeleton (slow shimmer), scroll-area, calendar, sonner toasts (glass), avatar, collapsible, progress,
input-otp.

## 2. Shell and navigation (`components/platform/`) — Phase 2

| Component | Source | Notes |
|---|---|---|
| `AppShell` | adapt `telephony/app-shell.tsx` | Rail + secondary column (lg+), glass top bar with a "Section / Page" breadcrumb (`nav[aria-label=Breadcrumb]`), skip link, `<AmbientBackground>` behind content; content up to 1600px wide. The column exists only for sections with more than one tab; it collapses with its button or "[" (not while typing), remembered per user in this browser (`lib/platform/nav-layout.ts`), collapsed by default below 1440px. Its width animates over 300ms (weighted ease); meanwhile `<html data-nav-resizing>` tells charts to hold their size, and `nav:resized` makes them measure once at the end. No module accent colours (we have one accent)
| `PrimaryRail` | adapt `telephony/primary-rail.tsx` | Sections with icons, gliding active indicator, glass. Single-tab sections: the icon goes straight to the page. Multi-tab sections with the column open: the icon goes to the first tab and hovering previews the tabs in the column. Otherwise (column collapsed, or a page without one): hovering (140ms delay, closes 220ms after leaving) or clicking opens the tabs in a floating glass panel; Enter/Space/→ open it with focus on the first link, ↑/↓/Home/End move, Escape closes and returns focus, choosing a page closes it. An expand button appears under the icons while the column is collapsed |
| `SecondaryColumn` | adapt `telephony/secondary-column.tsx` | Tabs of the active/hovered section, with a collapse button at the top; inert while collapsed |
| `ChartBox` | `charts/chart-box.tsx` | Sizes a Recharts chart to its box (replaces `ResponsiveContainer`); holds its size while the section column animates and re-measures once when it ends |
| `MobileBottomNav`, `MobileSecondaryNav` | adapt `telephony/mobile-bottom-nav.tsx`, `mobile-secondary-nav.tsx` | Same breakpoints and clearance variable as the SIP panel |
| `UserMenu` | adapt `telephony/user-menu.tsx` | + role switcher and "Reset demo data" (demo) |
| `NotificationBell` | adapt `telephony/notification-bell.tsx` | |
| `ThemeToggle` | adapt `telephony/theme-toggle.tsx` | Dark default |
| `LanguageToggle` | new (`components/platform/language-toggle.tsx`) | English / Italiano; `useI18n()` from `lib/i18n` |
| `DemoBadge` | new | |
| `RouteGuard`, `PermissionGate` | new (SIP checks permissions inline) | |
| `AccessDenied`, `NotFound`, `ErrorState` | new | Glowing line illustrations |

## 3. Building blocks (Phase 1)

| Component | Source | Notes |
|---|---|---|
| `PageHeader` | adapt `telephony/primitives.tsx` | Title + description + actions (actions stack under the title on phones, as in the SIP panel). **No eyebrow** |
| `GlassCard` / `SectionCard` | new | `interactive` adds hover/focus glow |
| `StatBlock` | adapt `primitives.tsx` (`StatBlock` + `CountUp`) | Large number (display 40/44 on dashboard), quiet label, optional delta in Emerald/danger |
| `EmptyState` | adapt `primitives.tsx` | Glowing line illustrations (SIM card, globe, signal) |
| `StatusChip` | adapt `telephony/status-pill.tsx` | Small glowing dot + label; tone from `lib/platform/status.ts` |
| `EstimatedChip` | new | Warning tone |
| `NetworkBadges` | new | 4G / 5G / VoLTE |
| `Money`, `DataAmount`, `DateTime`, `CopyValue`, `MonoValue` | new | Geist Mono for IDs/codes; copy button |
| `DataTable` | adapt the table pattern of `telephony/resellers-view.tsx` / `wallet-ledger-table.tsx` | Sticky glass header, `--surface-3` row hover, pagination, sorting, column visibility, skeleton rows, empty/error; optional row selection (`selection`: checkboxes, page select, a bar slot with page and all-matching ids). Full generic version in Phase 2; Phase 1 shows the styling |
| `PeriodSelect`, `UnitSelect` | adapt `telephony/period-select.tsx`, `pill-select.tsx` | Phase 2 logic, Phase 1 styling |
| `ConfirmDialog` | adapt the dialog structure of `telephony/account-dialogs.tsx` | Optional **type-to-confirm** |
| `ReasonDialog` | new | Required reason |
| `UsageRing`, `UsageBar` | new | Azure → Emerald gradient below 80%, warning 80–99%, danger at 100% |
| `PermissionMatrix` | new | Sections → tabs; View/Manage switches; section toggle; manage ⇒ view, view off ⇒ manage off; outside envelope = disabled with reason. Rules in `lib/platform/permission-matrix.ts` (tested) |

## 4. Signature and live graphics

| Component | Where | Notes |
|---|---|---|
| `EsimCard` | `components/platform/esim-card.tsx` | SIM shape (cut corner), fine-line chip contour, dark glass, Azure → Emerald edge light, QR (`qrcode.react`, local), ICCID in Geist Mono, plan name, `UsageRing`. **CSS 3D tilt** toward the cursor with lerped inertia and a moving specular highlight. No WebGL. Static under reduced motion |
| `Globe` | `three/globe.tsx` (lazy via `three/lazy.tsx`) | Land dots in latitude rows from `lib/geo/globe-mask.json` (soft Emerald, additive glow in dark; darker Emerald on frosted glass in light), dark glass ocean with a thin fresnel edge, wide soft Azure halo, surface-hugging Azure → Emerald arcs with travelling pulses and landing ripples, all fading at the limb. Modes: `hero` (slow rotation, weighted tilt toward the mouse), `interactive` (drag, zoom, hover highlight, click to select, `focusCountry` rotates to it), `compact` (dashboard header, quieter, live arcs). `look="map"` (coverage page and dashboard globe; the sign-in hero keeps the default): halo at about a third, tight to the sphere; lighter deep-navy glass ocean (~#0B1830) with a subtle fresnel edge; covered countries as brighter Emerald dots 30% larger, uncovered land as slate dots at ~25%; only hovered (Azure) and selected (bright Emerald, glow, outline from border dots) countries glow; `tones` colours covered countries Emerald → Amber (price); `selectedLabel` floats above the selected country; `focusCountry` turns in ~800 ms (power2.inOut, no overshoot) and zooms to `focusZoom` |
| `ShaderBackground` | `three/shader-background.tsx` (lazy) | Full-bleed fragment shader: slow domain-warped noise in Azure/Emerald on Midnight Ink, gently follows the lerped pointer. Rendered at 0.35–0.5 scale, DPR ≤ 1.5. Sign-in and dashboard header only |
| `GlobeFallback` | `three/lazy.tsx` | `public/globe-fallback-dark.svg` / `-light.svg` (pre-rendered by `scripts/build-globe.ts`) |
| `SignInView` | `components/platform/sign-in-view.tsx` | Approved sign-in layout: brand, headline, stats chips, glass card; globe as a horizon; CSS backdrop with grain and vignette |
| `CardTurn` | `components/platform/card-turn.tsx` | One card, several faces: 3D turn around Y (650 ms, `cubic-bezier(0.65,0,0.35,1)`), lighter turn for recovery ⇄ app, 150 ms crossfade with reduced motion; height follows the faces; blur swapped for a fill mid-turn; hidden face inert; focus and aria-live on settle; fade-out exit |
| `OtpInput` | `components/platform/otp-input.tsx` | Six single-digit boxes: auto-advance, Backspace to the previous box, paste or autofill fills all six, `onComplete` on the sixth digit |
| `AmbientBackground` | `components/platform/ambient-background.tsx` | CSS-only drifting radial lights; every ordinary page |

Shared 3D helpers in `three/`: `use-canvas-visibility.ts` (IntersectionObserver + `visibilitychange` →
pause), `use-webgl-support.ts`, `scene-canvas.tsx` (Canvas with DPR cap, demand frameloop, reduced-motion
static mode), `theme-colors.ts` (reads tokens).

## 5. Motion (`components/platform/motion/`)

| Helper | Notes |
|---|---|
| `Reveal`, `RevealGroup` | Fade + rise 14px, stagger 60 ms, once, IntersectionObserver; GSAP ScrollTrigger only where a page needs scroll-linked motion |
| `CountUp` | rAF, 900 ms, `--ease-out-expo`, once per mount, tabular figures |
| `useCursorGlow` | Sets `--glow-x/--glow-y` on the element for the radial light on primary buttons and interactive cards |
| `useLerpedPointer` | Pointer position smoothed with a lerp factor; shared by the eSIM card tilt, globe tilt and shader |
| `useReducedMotion` | Media query hook |
| `FpsMeter` | Development only; rolling average and 1% low |

## 6. Charts (`components/platform/charts/`)

Recharts. One `ChartFrame` (title, legend, loading/empty) and one `GlassTooltip` (value first). Azure main
series with a glow filter and soft gradient fill; Emerald second series and positive values; faint grid;
rounded bar ends; draw-in once. Colours from tokens. Structure adapted from `telephony/dashboard-charts.tsx`.

| Chart | Type | Used on |
|---|---|---|
| `UsageAreaChart` | area (estimated part dashed) | dashboard, eSIM detail, usage, reseller overview |
| `MonthlyBarChart` | bar | dashboard |
| `StatusDonut` | donut | dashboard |
| `PlansSoldChart` | bar | dashboard |
| `TransactionsChart` | grouped bar (credits Emerald vs debits Azure) | dashboard |
| `TopEsimsBar` | horizontal bar, clickable | dashboard |
| `CountryBar` | bar | dashboard, usage |
| `RevenueProfitChart` | bar + glowing line | Profit and costs |
| `TrendChart` | bars on one axis: one measure (data used, spend) or two stacked parts that add up to a whole (Yesim cost + profit = revenue, legend under the chart); optional measure `switcher` in the header (Revenue \| Data); dashed daily-average line and an "avg … · best …" subtitle (final days only); estimated days faded with a "What's estimated?" explanation (`ESTIMATE_EXPLAINED`); when an estimated bar is over 1.3× the tallest final day the scale is capped there and the clipped bar shows "↑€4.5k" on top (of neighbouring clipped bars only the tallest, so labels never overlap); charts with the same `syncId` hover together; bars animate only on first draw; click a bar → that day | dashboard |
| `LiveGlobeCard` | `LiveGlobe` (interactive + `live`: keeps drawing and spinning while on screen, the spin resumes ~3.5 s after a drag unless a country is in focus) with zoom buttons (+, −, reset view; `zoomRequest`) besides scroll and pinch, countries glowing by the chosen measure (`weights`), signals between this month's top 12 countries by data (`arcPool` = overview `signalCountries`: 4 at once, staggered, each slot picks a new pair, weighted to the top countries, when its pulse lands; with a country in focus, `arcHub` makes them run to and from it) and "Updated … ago". Clicking a country with usage focuses the whole dashboard on it (country filter): the globe turns to it and a spotlight strip replaces the feed with its figures, "Usage" and "Show all countries"; "Top countries" becomes "Networks in …" (selecting a network narrows further). The dashboard polls every minute quietly (`useResource` `pollMs`, unchanged parts keep their identity) and keeps the previous figures, dimmed, while a filter change loads (`keepPrevious`) | dashboard |
| `DonutCard` | donut (top 5 + Other, total in the centre) over a two-column legend with shares; optional measure switch in the header (`action`); colours follow the entity via `colorMap` on the `--series-1…6` tokens (validated with the dataviz script, both themes), fixed by the period's main measure so switching measure doesn't repaint; hover highlights; `DonutBody` is the same donut and legend without the card (inside a tab) | dashboard (Package mix tab) |
| `SupplyTile` | one KPI tile with two lines: Yesim balance runway and Free eSIMs days of stock, each amber/red below the Settings thresholds | dashboard |
| `NetworksRankCard` | ranked networks (top 8, country-code chip; two columns of four when the card is 28 rem or wider, else one scrolling column, by container query) with a Data \| Cost \| Profit switch; each row and "+N more networks" open Usage filtered by network | dashboard |
| `TopEsimsList` (`top-esims-list.tsx`) | the dashboard's Top eSIMs: column header, then up to 10 two-line rows (rank, status dot, display name, "Unusual" badge with its tooltip; ICCID last 4 · reseller · template; last network with flag and relative time; data with a small bar; cost or spend with a tooltip), the ranked column emphasised; whole row links to the eSIM; scrolls inside the card. Rules (median, ranking, status) in `lib/platform/top-esims.ts` | dashboard (Top eSIMs tab) |

Dashboard pieces (`components/platform/overview-view.tsx`): `OverviewFilterBar` (period presets, time zone, compare toggle,
Filters popover with reseller / country / network / plan; Clear), slim `KpiTile` (label + trend, value + note, status
colour from Settings for the runway tiles), `TopCountriesCard` (ranked with bars; selecting one turns the globe to it),
`TabbedCard` (Needs attention | Plans | Resellers, or Customers for resellers; Top eSIMs | Package mix; optional `action` right of the tabs) with `AttentionList` and `MiniTable`.
Layout: 7 KPIs (resellers 6), then [Live globe | Data used | Money], then [Networks · data | Networks · cost | Top countries | tabs].

## 7. Domain components (built with their pages)

`PriceListTable` (`price-list-table.tsx`): the price list grouped by country, one row per country (networks, price
range, ranges of cost, markup, discount, profit and margin, up/down markers) that opens into its networks; per-GB prices with
the per-MB price on hover; up/down arrows on prices changed in the latest version (old → new on hover); a Simulate action per
row; only the rows in view are rendered (fixed row heights, the list scrolls inside its card); grouping and ranges in
`lib/platform/price-list.ts`, files in `lib/price-list-export.ts`. `PricingSimulator` takes `initial` (reseller or "direct",
country, network) and `stacked` (one column, for the side panel).

`QrCard`, `InstallDetails`, `PinPukReveal`, `EsimPlansTable`, `ActivityTimeline`, `PriceRange`,
`PlanCard`, `CountryFilterList`, `CoveragePanel`, `HowBillingWorks`, `SellStepper`, `SellResult`.

Prepaid credit (2026-12-02, spec 2.1; `HoldPreview`, `HoldsTable`, `FundingQueue` and `zone-reserve-card.tsx`
were removed with holds):

| Component | File | Notes |
|---|---|---|
| `WalletSummary` | `wallet-summary.tsx` | One main number, Credit (€), with "about N days left at current usage"; then the status chip (OK / Low / Critical / Stopped) with its thresholds, the last top-up and the outstanding amount. Wallet, wallet detail |
| `CreditBanner` | `credit-banner.tsx` | Shown when Low, Critical or Stopped, with "Request top-up" (`/esim/wallet?request=1`; house wallet: an admin adds credit). Reseller dashboard, wallet, wallet detail, reseller detail, sell flow |
| `CreditNotifySettingsPanel` | `credit-notify-settings.tsx` | Credit alerts › Notification settings (8.15a): Levels, Frequency, Recipients and channels, Emails (per level and language, placeholders, live `EmailPreview`, "Send test email" dialog); admins edit, staff read only |
| `LevelRulesEditor`, `RecipientMatrix`, `ChannelToggles`, `ViewSwitch` | `credit-notify-fields.tsx` | Low/Critical conditions (tick to use, any reached); who gets each level (owner, assistants, extra addresses, admins and staff by name) and channels; a person's email / in-app per level (owner's Critical/Stopped email locked); a compact view switch inside a tab |
| `ResellerCreditAlertsTab`, `MyCreditNotifications` | `reseller-credit-notify.tsx` | Reseller page › Credit alerts (override levels / recipients, reset to defaults, what the reseller set, sent log); Settings › Notifications › Credit alerts for the reseller side |
| `SentNotificationsTable` | `sent-notifications.tsx` | The sent log: time, level (Reminder marked), recipients, channel, delivery; filters; a row opens the message and each recipient's status |
| `CreditAlertsTable` | `credit-alerts-table.tsx` | Reseller management › Credit alerts (`/esim/resellers?tab=credit&status=…`): credit, last top-up, days left, status filter, search, and Approve on the reseller's pending top-up (`walletsApi.listCreditAlerts`) |

Display helpers in `lib/platform/credit.ts`: `daysLeftText` ("about 12 days left at current usage", "No usage in
the last 7 days", "Stopped: no credit"), `daysLeftShort` (tables), `creditTone` (text colour per status). The figures
come from the API's `CreditInfo`; nothing is recomputed in components.

## 8. Dialog files

| File | Dialogs | Source |
|---|---|---|
| `esim-dialogs.tsx` | Suspend, Reactivate, Extend expiry, Add data, Block/Unblock package, Set end of life (type ICCID), Delete package, Remove all packages, Assign customer | new, structure of `account-dialogs.tsx` |
| `esim-name.tsx` | `EsimNameCell` (display name + ICCID with copy), `LastSeenText` (flag · country · network · time) | new |
| `esim-sections.tsx` | eSIM page: `EsimTitle` (label edited in place), `RefreshControl`, `CustomerPicker`, `ChangeCustomerDialog`, `DeviceCard` (masked EID/IMEI, audited reveal), `TransferDialog`, `SupportTools` (speed limit, mobile data, SMS) | new |
| `esim-bulk.tsx` | `EsimBulkBar`, `BulkStatusDialog`, `BulkAssignDialog`, `BulkResultView` (done / skipped / failed) | new |
| `reseller-dialogs.tsx` | Create reseller, Edit, Suspend/reactivate, Change markup, Top up wallet | adapt `telephony/reseller-dialogs.tsx`, `top-up-dialog.tsx` |
| `assistant-dialogs.tsx` | Create, Edit, Disable, Emergency disable (admin, reason) | new |
| `price-list-dialogs.tsx` | `SimulateSheet` (the pricing simulator in a right-hand panel, pre-filled with a country or network and the "Price for"), `SendPriceListDialog` (one reseller's prices as Excel or a watermarked PDF), `ImportPriceListDialog` (supplier CSV → preview of networks added/removed and prices up/down → apply) | new |
| `wallet-dialogs.tsx` | Request top-up, Cancel request, Approve, Reject, Manual adjustment | adapt `top-up-dialog.tsx` |
| `discount-dialogs.tsx`, `customer-dialogs.tsx` | Create/edit | new |

## Package templates and location zones (2026-11-26)

No action menus on these pages: every change is made in place, with its impact shown before saving.

| Component | Where | Notes |
|---|---|---|
| `TemplateWizard` | `components/platform/template-wizard.tsx` | Create only (the supplier's OCS form): step-by-step (General → Traffic → Throttling → Recurring → Review) or "Show all fields", same validation (`lib/platform/template-form.ts`). General has Priority; Review sets the status (Draft or Available). `initial` pre-fills it for "Create similar". Ends with the values to copy when Settings say templates are made in the OCS portal |
| Package templates list | `app/(workspace)/esim/plans/plans-client.tsx` | Grouped by location zone (collapsible), supplier columns, Status, optional Columns (Operators, TADIGs, MCC-MNC), search with "matches: …" notes, Sync from OCS |
| Template detail | `app/(workspace)/esim/plans/[id]/plan-detail-client.tsx` (also the reseller route `/esim/my-plans/templates/[id]`) | Header Status control with confirmation (`statusChange`), Create similar, Sync from OCS; Overview cards (General, Traffic, Throttling, Recurring, Pricing summary) edited in place, each showing `changeImpact` before Save; tabs Coverage, Pricing (`PricingSimulator`), Packages, Settings. Card components in `components/platform/template-*.tsx` |
| Recurring card | template detail | Summary, timeline of the N packages, `totalCommitment`, live counts, Simulate (`simulateSeries`), "Renewals: running / paused" with reason |
| Location zones list | `app/(workspace)/esim/zones/zones-client.tsx` | Admin/staff; In use / Unused, hide unused, Build a zone |
| Zone page | `app/(workspace)/esim/zones/[id]/zone-detail-client.tsx` | Summary cards (supplier price per GB, templates using the zone; the "Reserve per package" card and `zone-reserve-card.tsx` were removed 2026-12-02), small map, networks grouped by country with "Price for", Columns, exports CSV / Excel / PDF |
| Zone builder | `app/(workspace)/esim/zones/new/zone-builder-client.tsx` | Build a zone / a new version (`?from=`); filters and live summary from `lib/platform/zone-builder.ts`, including "Typical cost of a N GB package" (`zoneSummary.sampleTypical`, `typicalCost`) |
| `ZoneMoveDialog` | `components/platform/zone-move-dialog.tsx` | "Move templates to this zone": each template's price range per GB before → after, confirm |
| `RenewalLine` | eSIM detail | "Month 2 of 7 · next renewal … · 5 renewals left" (or "renews until stopped") with a small series timeline; the package menu has Stop future renewals / Resume renewals (admin or owning reseller; refused while the template's renewals are paused) |
