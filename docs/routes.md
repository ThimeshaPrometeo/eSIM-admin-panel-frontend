# Routes

Every route, who can open it, the permission that guards it, the `lib/api` functions it calls and the main
components. Function names follow backend `endpoints.md` (path in brackets). Spec section numbers in the
first column. **Demo** = the phase that built it; every route is built.

Roles: **A** admin, **S** staff (limited by staff role), **R** reseller, **As** assistant (limited by toggles).

## 1. Public and auth

| Route | Spec | Roles | Guard | Data functions | Components | Demo |
|---|---|---|---|---|---|---|
| `/` | 8.31 | public | redirect to `/esim/dashboard` when signed in | `login` (POST /auth/login), `passkeyLoginOptions`, `passkeyLogin` | `SignInView`, `Globe` (hero), `ShaderBackground`, `PasswordField` | yes |
| `/login/2fa` | 8.31 | after password | needs pending-MFA state | `verifyMfa` (POST /auth/mfa/verify), `passkeyAssert` | `OtpInput` (6 digits / recovery code toggle) | yes |
| `/login/change-password` | 8.31 | signed in, `mustChangePassword` | forced | `changePassword` (POST /auth/change-password) | `PasswordStrength` | yes |
| `/login/setup-2fa` *(new, Q-ROUTE2FA)* | 8.31 | signed in, not enrolled | prompted (enforced from go-live) | `setupTotp`, `enableTotp` | `TotpSetup`, `RecoveryCodes` | yes (Phase 7) |
| `/forgot-password` | 8.31 | public | | `forgotPassword` | | yes (Phase 7) |
| `/invite` | 8.24, 8.31 | public | `?token=` | `checkInvitation`, `acceptInvitation`, then `/login/setup-2fa?invite=1` | `InvitationCard` | yes (decisions 2026-11-23) |
| `/reset-password` | 8.31 | public | `?token=` | `resetPassword` | | yes (Phase 7) |

`/`, `/login/2fa`, `/login/change-password`, `/login/setup-2fa`, `/forgot-password` and `/reset-password` live in
the route group `app/(sign-in)/`. Its
layout renders one card (`sign-in-flow-client.tsx`, step machine in `lib/platform/sign-in-flow.ts`) that turns in 3D
between steps; the pages only set the title. The URL follows the step with `history.pushState` / `replaceState` (only
password → code adds an entry, so Back turns the card back), and the globe never remounts. A direct visit or refresh
lands on the URL's step if the server agrees; the code step without a live 2FA challenge returns to the password with
a short message.

Password recovery uses the same card: `/forgot-password` (form, then the "Check your email" face, same URL) and
`/reset-password` (new password, "Password updated", or "This link has expired"). The `?token=` is read once on load,
kept in memory only and removed from the address bar with `history.replaceState`; a refresh after that shows the
expired face. Asking for a link takes at least 900 ms and answers the same whether or not the account exists. In
demo mode the "email" is a toast with an "Open reset link" action that opens the link inside the card.

## 2. Workspace (`app/esim/*`, inside `AppShell`)

| Route | Spec | Roles | Module (level to open) | Data functions | Main components | Demo |
|---|---|---|---|---|---|---|
| `/esim/dashboard` | 8.1 | A S R As | `dashboard:view`; revenue, Yesim cost, profit and the Yesim balance need `profit_reports:view` (staff without it see volume, eSIMs and stock); resellers and assistants always get their own scope, never Yesim cost, markup or profit | `getOverview` (GET /dashboard/overview, BB-30); `listResellerOptions` (filter) | `OverviewFilterBar`, 4 × `KpiTile` + `SupplyTile` (resellers: Spend, Data used, Active eSIMs, Packages sold, Credit with days left or the amount owed; a `CreditBanner` when Low, Critical or Stopped), `LiveGlobeCard` (zoom buttons), one `TrendChart` with a Revenue \| Data switch (revenue as Yesim cost + profit; resellers Spend \| Data), `TabbedCard` (Needs attention \| Templates \| Resellers), `TopCountriesCard`, `NetworksRankCard` (Data \| Cost \| Profit), `DonutCard` "Plan mix" (Revenue \| Sold; resellers Spend \| Sold; staff without profit_reports: plans sold) | yes (simplified 2026-11: one screen at 1440×900 and 1366×768) |
| `/esim/esims` | 8.2 | A S R As | `esims:view` | `listEsims` (GET /esims), `listPlansCatalogue` / `listPlans` (filter), `listResellers` (A/S), `listCustomers`; export CSV (Q-EXPORT) | `EsimListView`, `DataTable`, `StatusChip`, `UsageBar` | yes |
| `/esim/esims/[id]` | 8.3, 8.4 | A S R As | `esims:view`; actions per 8.4 | `getEsim`, `getEsimCredentials`, `getEsimQr`, `getEsimUsage`, `getEsimActivity` (Q-TIMELINE), `suspendEsim`, `reactivateEsim`, `setEsimStatus` (A, end of life), `extendPackage`, `changePackageLimits`, `blockPackage`, `unblockPackage`, `deletePackage` (A), `cleanPackages` (A), `setEsimCustomer`, `exportUsage` | `EsimDetailView`, `EsimCard`, `QrCard`, `UsageRing`, `InstallDetails`, `PinPukReveal`, `EsimPlansTable` (a package of a stopped wallet shows "Stopped: no credit"), `ActivityTimeline` (credit stop / resume events), `EsimActionsMenu`, `esim-dialogs` (suspend, reactivate, extend, add data, block, end of life, delete plan, clean) | yes |
| `/esim/sell` (`?esim=<id>` = assign package) | 8.5 | A S R As | `sell_esim:manage` | `listPlansCatalogue` (GET /plans/catalogue), `listResellerPlans`, `getPlanCountries`, `listCustomers`, `createCustomer`, `getWallet` / `getDashboardWallets`, `createEsimOrder` (POST /orders/esim, idempotent), `addPlanToEsim` (POST /esims/:id/plans, idempotent), `getEsim` | `SellStepper` (header: "Credit: €X · about N days left"), `CreditBanner`, `PlanCard`, `PriceRange`, `CustomerPicker`, `ActivationPicker`, confirm with Expected cost (step 1 and confirm blocked with "Request top-up" while the wallet is stopped, `409 NO_CREDIT`), `SellResult` (`EsimCard`) | yes |
| `/esim/orders` | 8.6 | A S R As | `orders:view` → see Q-ORDERS (backend: `sell_esim` or `transactions` view) | `listOrders` | `OrdersView`, `DataTable` | yes |
| `/esim/orders/[id]` | 8.6 | A S R As | same; resolve = A (backend), check = A/S | `getOrder` (with the expected cost), `checkOrder`, `resolveOrder` | `OrderDetailView`, `ResolveOrderDialog` | yes (resolve, check; "Cancel plan" for waiting packages removed 2026-12-02) |
| `/esim/usage` | 8.7 | A S R As | `usage:view` | `getUsageDaily`, `getUsageByCountry`, `getUsageCharges`, `exportUsage` (csv/pdf) | `UsageView`, charts, `DataTable` | yes (Phase 6) |
| `/esim/inventory` | 8.8 | A S | `inventory:view` | `getInventory`, `getInventoryHistory`, `syncInventory` | `InventoryView` | yes (Phase 6) |
| `/esim/alerts` | 8.9 | A S R As | `alerts:view`; rules `alerts:manage` (A/S) | `listAlerts`, `updateAlert`, `listAlertRules`, `createAlertRule`, `updateAlertRule`, `deleteAlertRule` | `AlertsView`, `AlertRuleDialog` | yes (Phase 6) |
| `/esim/plans` | 8.10 | A S | `plans:view`; create/status = A (backend `@Roles('admin')`, Q-STAFFWRITE) | `listPlans` (q matching name, zone and any network's country/operator/TADIG/MCC-MNC with a `match` note; status, sponsor, zone), `getTemplateSettings`, `syncTemplates` (Sync from OCS), `createPlan` (API or OCS-portal guide), `setPlanStatus`, `pricingPreview`, `listZones` | Package templates list grouped by location zone (Status column, optional Columns: Operators, TADIGs, MCC-MNC), `TemplateWizard` (create only: steps or Show all fields; "Create similar" pre-fills it) | yes |
| `/esim/plans/[id]` (`?tab=settings` opens a tab) | 8.10 | A S | `plans:view`; edits = A | `getPlan`, `setPlanStatus`, `updatePlan` (in-place card edits, impact shown first), `updatePlanSettings`, `setTemplateRenewals` (running / paused, reason), `previewMoveTemplates` (zone picker), `listZoneRows`, `syncTemplates`, `simulate` | Header with Status control, Create similar, Sync from OCS; tabs Overview (General, Traffic, Throttling, Recurring, Pricing summary cards), Coverage, Pricing (simulator), Packages, Settings | yes |
| `/esim/zones` | 8.10b | A S | `plans:view`; build = A | `listZoneRows` (sponsor, search, include unused) | Location zones list (In use / Unused) | yes |
| `/esim/zones/[id]` | 8.10b | A S | `plans:view`; build a new version / move templates = A | `getZone` (Price for: retail or a reseller), `listResellerOptions`, `previewMoveTemplates`, `moveTemplates` | Zone header, summary cards (supplier price per GB, templates using the zone; the "Reserve per package" card was removed 2026-12-02), small map, networks grouped by country, Columns, exports CSV / Excel / PDF (watermarked), `ZoneMoveDialog` | yes |
| `/esim/zones/new` (`?from=<zoneId>` = new version; `&maxPerGb=` starts with that limit, networks above it left out) | 8.10b | A | `plans:manage`, admin | `getZoneBuilder` (sponsor), `buildZone`, `previewMoveTemplates`, `moveTemplates` | Zone builder (filters: sponsor, region, 4G/5G, max €/GB, exclude unpriced; live summary with "Typical cost of a N GB package"), then `ZoneMoveDialog` | yes |
| `/esim/my-plans` | 8.11 | R As (A/S read-only, Q-MYPLANS) | `reseller_plans:view`; edit `manage` | `listResellerPlans`, `createResellerPlan`, `updateResellerPlan`, `deleteResellerPlan`, `listPlansCatalogue` | `MyPlansView`, `ResellerPlanDialog`; "Based on" links to the template | yes |
| `/esim/my-plans/templates/[id]` | 8.10 | R As | `reseller_plans:view` (a template they may assign) | `getPlan` (reseller view: own prices and packages only) | Template detail without cost, markup, profit, IDs, settings or edit controls | yes |
| `/esim/coverage` | 8.12 | A S R As | `coverage:view` | `listCoverageCountries`, `getCoverageCountry`, `listCoverageZones` | `CoverageView`, `Globe` (interactive, map look: zoom buttons, "Colour by: Coverage \| Price" with legend, hover tooltip, floating label; admin/staff "Prices for" supplier cost or a reseller), `CountryFilterList`, `CoveragePanel`, `NetworkBadges` | yes |
| `/esim/price-list` | 8.13, 8.32 | A S R As | `price_lists:view`; sync/import = A | `getCurrentPriceList` (+ `?resellerId` = "Price for", absent = retail; export xlsx/pdf; Send price list), `syncPriceList` or `previewPriceListImport`/`applyPriceListImport` (setting), `simulate`, `listPriceVersions`, `getPriceChanges`, `listMarkupHistory`. Tabs Prices and History (`?tab=history`) | `PriceListTable`, `SimulateSheet`, `SendPriceListDialog`, `ImportPriceListDialog` | yes |
| `/esim/discounts` | 8.14 | A S R As | `discounts:view`; create/edit = A | `listDiscounts`, `createDiscount`, `updateDiscount`, `deleteDiscount`, `pricingPreview` (GET /pricing/preview) | `DiscountsView`, `DiscountDialog` (live preview) | yes |
| `/esim/resellers` (`?tab=credit&status=low\|critical\|stopped` opens Credit alerts; `&view=settings` its Notification settings, `&view=sent` the sent log) | 8.15 | A S | `resellers:view`; create/edit/suspend `manage`; markup = A; approve top-up = `topup_requests:manage` | `listResellers`, `createReseller`, `updateReseller`, `setResellerStatus`, `setResellerMarkup`, `listCreditAlerts`, `approveTopupRequest` | `ResellersView` (tabs: Resellers, Credit alerts), `CreditAlertsTable` (credit, last top-up, days left, status, approve the pending top-up), `reseller-dialogs` | yes |
| `/esim/resellers/[id]` | 8.15 | A S | `resellers:view` | `getReseller`, `listEsims({resellerId})`, `listCustomers`, `getWallet`, `listTransactions`, `listDiscounts`, `listAssistants`, `listInvoices`, `listAuditLogs`, `getUsageDaily({resellerId})` | `ResellerDetailView` (tabs: Overview, eSIMs, Customers, Wallet and ledger, Credit alerts (`?tab=credit`), Discounts, Assistants, Documents, Audit trail), `TopUpWalletDialog` | yes (Documents and Audit trail tabs show demo rows) |
| `/esim/customers` | 8.16 | A S R As | `customers:view`; edit `manage` | `listCustomers`, `createCustomer`, `updateCustomer`, `archiveCustomer` | `CustomersView`, `CustomerDialog` | yes (Phase 6) |
| `/esim/customers/[id]` | 8.16 | A S R As | `customers:view` | `getCustomer` | `CustomerDetailView` | yes (Phase 6) |
| `/esim/assistants` | 8.17 | A S (`assistants:view`) · R (`team:manage`) | either module | `listAssistants`, `createAssistant`, `updateAssistant`, `setAssistantPermissions`, `setAssistantStatus`, `getPermissionModules` | `TeamView` (R), `AssistantsOverview` (A/S), `PermissionMatrix`, `assistant-dialogs` | yes |
| `/esim/wallets` | 8.18 | A S | `wallets:view` | `listWallets` | `WalletsView` | yes |
| `/esim/wallets/[id]` | 8.18 | A S | `wallets:view`; adjustment = A | `getWallet`, `listTransactions({walletId})`, `createWalletAdjustment` (a debit can't take the credit below zero: `409 INSUFFICIENT_CREDIT`) | `WalletDetailView` (`WalletSummary`, `CreditBanner`, ledger with "How was this charged?"), `AdjustmentDialog` | yes |
| `/esim/wallet` (`?request=1` opens the top-up form) | 8.19 | R As | `wallets:view`; request = `topup_requests:manage` | `getMyWallet`, `listTransactions({walletId})` (usage per eSIM per day, top-ups, adjustments), `listTopupRequests`, `createTopupRequest`, `cancelTopupRequest`, `downloadInvoicePdf` (receipt) | `WalletView`, `WalletSummary` (Credit + days left, status, last top-up, outstanding), `CreditBanner`, `TopupRequestDialog`, `HowBillingWorks` | yes |
| `/esim/transactions` | 8.20 | A S R As | `transactions:view` | `listTransactions`, `exportTransactionsCsv` | `TransactionsView` | yes |
| `/esim/topup-requests` | 8.21 | A S | `topup_requests:manage` (A/S) | `listTopupRequests`, `approveTopupRequest`, `rejectTopupRequest` | `TopupRequestsView`, `ApproveDialog`, `ReasonDialog` | yes |
| `/esim/invoices` | 8.22 | A S R As | `invoices:view` | `listInvoices`, `downloadInvoicePdf` (watermarked) | `InvoicesView` | yes (Phase 5–6) |
| `/esim/profit` | 8.23 | A S | `profit_reports:view` | `getProfitReport`, `getYesimCost`, `getReconciliation`, exports | `ProfitView` | yes (Phase 5–6) |
| `/esim/users` | 8.24 | A S | `users:view` | `listUsers`, `createUser`, `updateUser`, `setUserStatus`, `changeUsername` (A), `resetUserMfa` (A), `sendPasswordReset` | `UsersView` | yes (Phase 7) |
| `/esim/staff-roles` | 8.25 | A S | `staff_roles:view` | `listStaffRoles`, `createStaffRole`, `setStaffRolePermissions`, `getPermissionModules` | `StaffRolesView`, `PermissionMatrix` | yes (Phase 7) |
| `/esim/settings` | 8.26 | A S | `settings:view` | `getSettings`, `updateSettings` | `SettingsView` | yes (Phase 5–6) |
| `/esim/yesim` | 8.27 | A S | `yesim_connection:view` | `getYesimConnection`, `listJobRuns`, `runJob` (A), `listYesimLogs` | `YesimConnectionView` | yes (Phase 6) |
| `/esim/audit-log` | 8.28 | A S | `audit_log:view` | `listAuditLogs`, `getAuditLog` | `AuditLogView`, `DiffView` | yes (Phase 7) |

## 3. Everyone (inside `AppShell`)

| Route | Spec | Data functions | Components | Demo |
|---|---|---|---|---|
| `/notifications` (`?tab=credit\|sent` for the reseller side with wallet access) | 8.29, 8.15a | `listNotifications`, `markNotificationRead`, `markAllNotificationsRead`, `getMyCreditNotifications`, `updateMyCreditNotifications`, `listSentNotifications` | `NotificationsView` (Inbox · Credit alerts · Sent) | yes (Phase 7) |
| `/profile`, `/profile/security` | 8.30 | `getMe`, `updateResellerProfile` (R), `changePassword`, `setupTotp`, `enableTotp`, `disableTotp`, `regenerateRecoveryCodes`, `listPasskeys`, `registerPasskey`, `deletePasskey`, `logoutAll` | `ProfileView`, `TotpSetup`, `PasskeyList` | yes (Phase 7) |
| `/forbidden` (rendered in place, not navigated) | 5.4 | | `AccessDenied` | yes |
| `/design-system` | 7.7 | none | everything | yes (dev only, `notFound()` in production) |

## 4. Navigation map

`lib/platform/nav-config.ts` holds one tree per role family. Each tab: `label`, `href`, `module`
(or `modules[]` for "any of"), `level`, `demo: boolean`.

**Admin and staff**

| Section | Tabs → route |
|---|---|
| Overview | Dashboard → `/esim/dashboard` |
| eSIM management | All eSIMs → `/esim/esims` · Sell eSIM → `/esim/sell` · Orders → `/esim/orders` · Usage → `/esim/usage` · Inventory → `/esim/inventory` · Alerts and rules → `/esim/alerts` |
| Product management | Package templates → `/esim/plans` · Location zones → `/esim/zones` · Coverage → `/esim/coverage` · Price list → `/esim/price-list` · Discounts → `/esim/discounts` |
| Reseller management | Resellers → `/esim/resellers` · Customers → `/esim/customers` · Assistants → `/esim/assistants` |
| Finance | Wallets → `/esim/wallets` · Transactions → `/esim/transactions` · Top-up requests → `/esim/topup-requests` · Invoices → `/esim/invoices` · Profit and costs → `/esim/profit` |
| User management | Users → `/esim/users` · Staff roles → `/esim/staff-roles` |
| System | Settings → `/esim/settings` · Yesim connection → `/esim/yesim` · Audit log → `/esim/audit-log` |

**Reseller** (assistant = same tree without Team management, filtered by toggles)

| Section | Tabs → route |
|---|---|
| Overview | Dashboard → `/esim/dashboard` |
| Sales | Sell eSIM → `/esim/sell` · My package templates → `/esim/my-plans` · Coverage → `/esim/coverage` · Price list → `/esim/price-list` |
| eSIM management | My eSIMs → `/esim/esims` · Orders → `/esim/orders` · Usage → `/esim/usage` · Alerts → `/esim/alerts` (view only, own eSIMs; Q-RESELLERALERTS) |
| Customer management | Customers → `/esim/customers` |
| Finance | Wallet → `/esim/wallet` · Transactions → `/esim/transactions` · Invoices → `/esim/invoices` |
| Team management | Assistants → `/esim/assistants` (module `team`) |
| Settings | Profile → `/profile` · Security → `/profile/security` · Notifications → `/notifications` (always visible) |

Note: the reseller tree has no Discounts tab, but resellers have `discounts:view` (own). Assumption: no tab;
their discount is already inside their prices (Q-RDISC).

## 5. Route guard

`<RouteGuard module level>` in each `*-client.tsx` (or derived from `nav-config` by pathname):
1. not signed in → `/` with `?next=`;
2. `mustChangePassword` → `/login/change-password`, then the 2FA set-up prompt (`/login/setup-2fa`) for
   accounts without an authenticator app or passkey;
3. missing permission → `AccessDenied` in the shell (URL unchanged).
