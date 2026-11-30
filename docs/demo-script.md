# Demo script

The suggested client demo (spec §15), about 20 minutes, on demo data. Every step changes the demo store, so
it can be shown in order. Before starting: **user menu → Reset demo data**, dark theme, a desktop browser at
1440 × 900 or larger (every page fits one screen there).

Sign in with any password and any 6-digit code. Usernames: `nadeesha` (admin), `kasun` (staff, Support),
`amaya` (reseller, Lanka Roam Travels), `sahan` (assistant), `dilini` (new staff colleague, invited, can't sign in
yet), `ishara` (locked assistant). The role switcher in the user menu changes role without signing out.

## 1. Sign in (1 min)

- Open `/`. The globe shows real coverage (172 countries with a priced network) and demo activity chips.
- Sign in as `nadeesha`, then the 2FA step (any 6 digits).
- Say: passkeys and recovery codes are supported; new people join through an invitation (show it later
  from Users if asked).

## 2. Admin dashboard (2 min)

- **Overview → Dashboard.** One screen: stats, the globe with arcs from Colombo to this week's countries,
  eight charts.
- Change the period to **Last 7 days**, the unit to **MB**, and pick **Blue Horizon Tours** in the reseller
  filter: every chart follows.
- Point out the dashed tail of the usage line: **estimated** until the supplier's nightly report.
- Switch **Transactions → Revenue and profit** (admins only).

## 3. Coverage and prices (2 min)

- **Products → Package templates.** The supplier's prepaid package templates, grouped by location zone
  (Italy, ENIGMA_LZ, Orange): sponsor, zone (opens the zone page), countries (hover for the list), data, valid
  days, **Recurring** ("Monthly x 7"), throttling, supplier cost per GB, hold, **Status** (Italy 50GB is a
  **Draft**, Orange 50GB **Retired**) and active packages. "Synced from OCS …" and **Sync from OCS** beside it.
  Type **ITAOM** in the search: the Italy templates stay, each with "matches: Vodafone Italy (ITAOM, 222-10)";
  **222-10** finds the same. **Columns** adds Operators, TADIGs and MCC-MNC.
- **Open Italy** (supplier ID 1262510, copy button): chips Available, Monthly x 7, Hotspot allowed, SP05,
  Italy. The **Recurring** card: "Renews monthly, 7 times", the 7-package timeline, "7 x 30 GB = 210 GB over
  about 7 months", live counts. **Simulate** from 1 December: each renewal's date and its €99.23 hold. **Edit**
  on the Traffic card, set Hotspot to Blocked: before Save it says "Hotspot change applies to 43 active packages
  at their next charging cycle". Cancel. **Renewals: paused** asks for a reason and says how many eSIMs and
  resellers it affects; run them again afterwards. The **Status** control explains each change ("Retired: no
  new sales, packages keep working"; Draft is disabled: packages were already assigned). **Create similar**
  opens the wizard pre-filled as a Draft. Tabs: Coverage (TADIG and MCC-MNC), Pricing (each reseller's price
  and the simulator), Packages (revenue and profit), Settings.
- **Create template**: step through General (sponsor first: the zones follow it; ENIGMA_LZ warns "4 networks
  in this zone have no price"; Priority 1), Traffic (20 GB = 21,474,836,480 bytes), Throttling, Recurring
  ("Renews monthly, 6 times; unused data is not carried over") and **Review** (calculated hold, prices per GB
  for retail and each reseller, Draft or Available, who may sell it). "Show all fields" shows everything on one
  form. Cancel.
- **Products → Location zones.** Italy (79313), ENIGMA_LZ, Orange and **TEST_LZ (Unused)**. Open **Italy**:
  price range €0.44–€2.65/GB with the spread warning, the **Reserve per package** card marked "High on this zone" (TIM Italy €2.65/GB vs a €0.72 median; a 5 GB package reserves €17, a typical one costs about €4.50); **Build a zone without expensive networks** opens the builder at €2.20/GB with TIM left out, the four templates on
  it, the networks with TADIG, MCC-MNC, €/MB and €/GB, Iliad marked cheapest and TIM most expensive; "Price for"
  **Blue Horizon Tours** shows their prices. **Build a new version**: untick TIM Italy; the summary's 5 GB hold
  drops. Name it **Italy no TIM** and save, then **Move templates to this zone**: each Italy template's hold
  before → after (Italy €99.23 → €29.26). Confirm: the old Italy zone now shows **Unused**. (Reset demo data
  afterwards.)
- **Products → Coverage.** 159 countries reachable by the templates (template → zone → networks); filter by
  **Sponsor**. Click **Japan** in the list: the globe turns to it; the package templates that work there first,
  then its networks with 4G/5G/VoLTE and their price per GB per sponsor ("No price" where the supplier has none),
  then the zones: "ENIGMA_LZ · 159 countries · used by 3 templates" opens the zone page.
  **Templates → Not in any template** shows the priced countries no template reaches (resellers never see
  them, nor the zones).
- **Products → Price list.** One row per country with its networks and price range; open **Italy** for its
  networks. The strip on top: countries priced, average supplier price, markup and margin, and the latest price
  update (click it for History). Columns read left to right: supplier €/GB → markup → discount → price → profit →
  margin, for **Retail (direct sales)**. Pick **Lanka Roam Travels** in "Price for": every column follows. Hover a
  price for the price per MB; TIM Italy's arrow shows its rise in version 14 (old → new). **Send price list**
  downloads Lanka Roam's own list (no cost or markup) as Excel or a watermarked PDF.
- In the price list, **Sponsor: All sponsors** shows a row per network and sponsor; SP06's are demo prices
  derived from SP05's until its real list arrives.

## 4. Create a reseller with a markup (2 min)

- **Resellers → Create reseller**: company "Ceylon Explorer Tours", contact, email, username `kavya`, markup
  **22%**. It's created only in this platform; nothing at the supplier. Their first user gets an invitation
  (the toast has **Open invitation** in the demo; don't open it now, it would sign you in as them).
- On its page: **Change markup** (admin only, reason required, audit trail), **Discounts → Add discount**
  with the live before/after price.
- Open **Lanka Roam Travels**: available **€0.40**, almost the whole balance held for running packages, **2 packages
  waiting for funds** (one is Italy 5 months' month-3 renewal). "Their money is committed to running packages."

## 5. Switch to the reseller and sell with zero balance (3 min)

- **User menu → View as Reseller** (Amaya, Lanka Roam Travels). The navigation changes: Sales, My eSIMs,
  Wallet, Team; no supplier cost or markup anywhere. The top bar shows **Available €0.40**.
- **Sales → Sell eSIM.** Pick **Europe explorer** (their own named template on 6 months Cesare): price range
  and typical price per GB, the total commitment "6 x 20 GB = 120 GB over about 6 months" and the first hold
  in *their* prices. Pick a customer, keep **On first use**, **Review**.
- The wallet panel: the hold doesn't fit, so "The eSIM is created and blocked until your wallet covers the
  hold. Only On first use activation is possible." **Sell eSIM**.
- The result: the eSIM card (tilts with the mouse), QR, activation code, SM-DP+, LPA; **Blocked until
  funded**.

## 6. Request a top-up (1 min)

- **Finance → Wallet.** Available €0.40; **Waiting for funds** lists three packages in funding order.
- **Request top-up**: the amount is pre-filled to start all three; add a bank reference; send.

## 7. Switch to admin, approve, the package unblocks (2 min)

- **View as Admin.** The bell shows the new request. **Finance → Top-up requests → Approve**: the dialog
  explains what happens (outstanding paid first, waiting packages funded oldest first, receipt issued).
- Toast: "Top-up approved · Receipt RC-… · 3 waiting packages funded."
- **eSIM management → All eSIMs**, open the eSIM just sold: its package is now **Pending first use**, "Month 1 of 6"; **Stop future renewals** is in its menu.
- Optional: **Wallets → Atlas Mobile Partners** shows an **outstanding amount**; selling is refused for them
  until a top-up pays it first.

## 8. Assistant permissions (2 min)

- **View as Reseller → Team → Sahan → Permissions.** The matrix: turn on the **Finance** section; areas the
  reseller doesn't have are greyed out. **Save permissions**.
- **View as Assistant** (Sahan): the navigation now includes **Finance**; Team management never appears for
  assistants.

## 9. Money: from Yesim's price to profit (5 min)

As **Admin**. One formula prices everything: **reseller price per MB = Yesim €/MB × (1 + markup) × (1 −
discount)**, with the rates in force on the day the data was used. Every page below comes from the same
rated usage lines, so the figures agree to the cent.

1. **Products → Price list**, "Price for" **Lanka Roam Travels**: for each network the Yesim €/GB, their
   markup (25%), discount (5%), their price per GB (per MB on hover), our profit per GB and the margin.
2. **Simulate** (the calculator at the end of a row) on **TIM Italy**: a side panel opens with Lanka Roam, Italy and
   TIM already picked, 1 GB. The card writes the formula out in plain numbers (Yesim cost → markup → discount →
   what they pay → our profit), the same €3.14 as the row. Switch the reseller to **Direct sale** to show the
   retail price.
3. **Change a markup.** **Resellers → Lanka Roam Travels → Change markup**: 25% → **22%**, reason "Volume
   agreement". It applies from the moment you save, including packages already running; usage before it
   keeps 25%, and running holds aren't resized.
4. **See their price change.** Back to **Price list** with Lanka Roam selected: their prices are down 2.4%
   (1.22 ÷ 1.25). **History → Markup changes** lists the change with who, when, why and the moment it took effect. Nomad Connect's change (20% → 22%) shows how a day with a change is priced: open a usage charge of theirs from that day and the lines before 16:40 are at 20%, after at 22%.
   **History → Yesim price versions** shows what changed in Yesim's list in version 14 (4 networks up, 4
   down) and what each reseller pays now.
5. **A usage charge's breakdown.** **Finance → Transactions**, a **Usage charge** row → **How was this
   charged?**: the day's network lines with MB, the Yesim rate, our cost, markup and discount, the charge, our
   profit, the price list version, estimated or final. (Also from eSIM detail: the "€… charged" link on a
   package.) As **Reseller**, the same button shows only their own price and charge.
6. **The monthly statement.** **Finance → Invoices**, type **Statement**, open Lanka Roam Travels' last
   month: opening balance + top-ups − usage = closing balance. Click a usage line: the same breakdown for
   that day. **Download PDF** carries the "Downloaded by …" watermark (switchable per document type in
   **System → Settings**).
7. **The profit waterfall.** **Finance → Profit and costs**: revenue, Yesim cost, profit, margin for the last
   30 days; the waterfall goes Yesim cost + markup − discounts = revenue → profit. **Breakdown**: by
   reseller, country, network or package template with margins, highest and lowest. **Reconciliation**: deposits to
   Yesim minus our cost of usage against the balance Yesim reports (within the €5 tolerance).

## Other moments, if there's time

- **eSIM detail** (admin): a recurring package reads "Month 2 of 7 · next renewal … · 5 renewals left" with its
  timeline; **Show PIN and PUK** (audit-logged), package actions (extend, add data, stop or resume renewals, block,
  delete), **Set end of life** needs the ICCID typed.
- **Being verified**: sell as admin with "Simulate the supplier's answer: No answer"; the order opens with
  **Resolve as completed** (enter the ICCID) or **Resolve as failed** (hold released).
- **Operations** (admin): **Usage** per eSIM with CSV/PDF; **Inventory** with the 90-day stock trend and
  the low-stock warning; **Alerts and rules** (acknowledge, resolve, the 80% and 100% rules); **System →
  Yesim connection** (jobs, Sync now, balance check, link to what changed).
- **People and security**: **Users** (Ishara is locked: **Unlock**; **Reset two-factor** needs a reason);
  **Staff roles** (the matrix stops at what staff may have); **Audit log** (open a markup change: before
  and after); **Profile and security** (authenticator app, recovery codes, passkeys, sign out everywhere).
- **Invitations**: nobody chooses another person's password. **Users → Add staff user** sends an invitation
  (valid 72 hours); **Open invitation (demo)** shows what they get: set a password, then two-factor with QR
  code and key, then recovery codes, then the dashboard. Creating a reseller or an assistant works the same
  way. Dilini (invited two days ago) can't sign in yet. **Forgot password?** on the sign-in page shows the
  reset flow (the demo shows the link instead of emailing it).
- **Theme**: the sun/moon button; every page has a light theme.
- **Phone**: the bottom navigation and section tabs.

## Before the demo

- Rehearse once in dark and light, desktop and phone, once with reduced motion (system setting) and once with
  `?static=1` (static globe and background, as on machines without WebGL).
