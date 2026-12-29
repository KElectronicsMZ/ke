# KE Accounting Portal — Workflow & Exact Money Flow

This document explains how the `accounting/` folder works, how it connects to the rest of the KE System (`js/wallet_modal.js`, `js/auth_nav.js`, `js/settings.js`, `js/myteam.js`), and the **live implemented flow** for per-user draft locking, DB-backed JSONB draft allocations, two-path cash handoffs (via Coordinator or direct to Main Branch Accountant), and Technician overpayment credits.

---

## 1. Files in `accounting/`

| File | Purpose |
| --- | --- |
| `accounting.html` | Live standalone Accounting Portal UI (auth gate, two-strip KPI summary bar, 4 tabs/views, Entry/Commit/Receipt/Breakdown modals). |
| `accounting.js` | Live Supabase engine: auth & `profiles.wallet_permissions` ACL guard, data loading, balance computation, CRUD on drafts, FIFO/manual SO allocation queuing, batch commit/lock, transfer verification, Excel export. |
| `accounting.css` | Shared dark/light fintech stylesheet used by both `accounting.html` and `preview.html`. |
| `preview.html` / `preview.js` | Standalone **sample-data prototype** (no Supabase). Includes a live ACL toggle simulator and a Mobile/Desktop preview of the Technician Wallet Modal. |

### Connected Files Outside `accounting/`
- `js/wallet_modal.js` — Mounts the animated wallet icon next to `#bannerUsername`, renders the read-only `#myWalletModal` for staff, handles **Visa / Bank Transfer** checkbox + receipt image upload to `repair_media`, and exposes `window.recordWalletCollectionFromTicket()` (called by `ticket_actions.js` / `offline_sync.js`).
- `js/auth_nav.js` — Shows/hides the Hub button opening `accounting/accounting.html` based on `profiles.wallet_permissions.can_open_accounting` (or `admin` role).
- `js/settings.js` — Manages per-user `profiles.wallet_permissions` JSONB flags.
- `js/myteam.js` — Read-only supervisor view reading `wallet_transactions` / balances for `team_members`.

---

## 2. Database Objects Used

| Object | Role in Flow |
| --- | --- |
| `system_settings` | Stores `wallet_go_live_date` (`id = 1`, default `2027-01-01`). Transactions dated before go-live are stamped `is_test = true`. |
| `profiles` | Stores `username`, `role`, and `wallet_permissions` JSONB (admins automatically get all flags enabled). |
| `wallet_transactions` | Main append-only ledger (`direction`, `entry_type`, `payment_method`, `person_username`, `counterparty_username`, `recipient_name`, `amount`, `credit_applied`, `draft_allocations` JSONB, `so`, `category`, `comment`, `attachment_url`, `verification_status`, `commit_status`, `batch_id`, `is_test`, `created_by`, `committed_by`, `committed_at`). |
| `wallet_settlement_allocations` | Links a committed `handover` row (`settlement_tx_id`) to one or more `collection` rows (`collection_tx_id`) with `allocated_amount`. |
| `wallet_unsettled_collections_view` | View returning `collection` rows whose `remaining_amount > 0` after subtracting allocations. |
| `wallet_tech_credits_view` | View computing per-technician overpayment / change-owed credits (`credit_earned - credit_used - credit_returned`). |
| `split_wallet_collection()` | Atomic `SECURITY DEFINER` RPC splitting one committed cash `collection` row into `cash` (remaining) + `visa`/`bank_transfer` (`pending_verification`) via single-use `app.allow_wallet_split` trigger flag. |

---

## 3. Implemented Money Flow

This design supports **both** real-world handover paths, **per-user draft commits**, and **overpayment / change-owed credits**:

```mermaid
flowchart LR
    C["Customer"] --> T["Technician<br/>(Cash on Hand / Credit)"]

    T -- "Visa / Bank Transfer<br/>(+ receipt proof)" --> PEND_TR["Pending Transfers Queue"]
    PEND_TR -- "Accountant Verify" --> SAFE["Company Treasury<br/>(Accountants / Safe)"]

    T -- "Path A: handover" --> COORD["Coordinator<br/>(Branch / Field Holder)"]
    COORD -- "branch_transfer<br/>(lock draft → pending → accept)" --> SAFE

    T -- "Path B: handover<br/>(direct visit to main branch)" --> SAFE

    T -. "Overpayment (paid > owed)<br/>stores wallet credit" .-> CRED["Tech Credit Balance<br/>(auto-applied to next collection)"]
```

### Target Rules

1. **Per-User Draft Commits (`🔒 Send to Database`):**
   - Clicking **Send to Database** must commit **only the logged-in user's own drafts**:
     `commit_status = 'draft' AND created_by = currentUsername`.
   - Other coordinators' drafts on other PCs remain untouched as `draft`.
   - Draft SO allocations must be stored in Supabase (not browser `localStorage['ke_acct_draft_allocs']`) so switching PCs never loses allocation data.

2. **Two Valid Cash-Handoff Paths (Accountant = Treasury):**
   - **Path A (Via Coordinator):**
     1. Technician hands cash to Coordinator → Coordinator records `handover` (optional paper `receipt_number` per SO; warns on duplicates) → locks own drafts. Cash enters **Held by Coordinators**.
     2. Coordinator sends cash to Main Branch → Coordinator creates `branch_transfer` (`verification_status = 'pending_verification'`) and **locks draft**.
     3. Main Branch Accountant opens **Approvals (Branch & Transfers)**, counts cash, and clicks **Receive** (or **Reject**). Once received, Coordinator balance decreases and **Company Treasury** increases immediately.
   - **Path B (Direct to Main Branch):**
     1. Technician visits Main Branch and hands cash directly to an Accountant.
     2. Accountant records `handover` directly from the technician.
     3. Because the receiver has the Accountant role, cash lands directly in **Company Treasury** (no extra `safe_transfer` step).

3. **Excel Export (Locked Only, Date Range, 1 SO per Row):**
   - Clicking **⬇ Excel** opens a **Start Date / End Date** modal that queries Supabase directly (paginated, no 2,000-row cap) for **`commit_status = 'committed'`** rows only.
   - Multi-SO `handover` rows are expanded into **one row per SO** using `wallet_settlement_allocations` (including `TxID`, `SO`, and `ReceiptNo`), plus an extra `handover_overpayment_credit` row if there was overpayment/no-change remainder.

3. **Technician Overpayment / No Change Flow:**
   - Example: Technician owes `350 EGP`, hands over `400 EGP`, and coordinator/accountant has no `50 EGP` change.
   - `handover` row records the full **`400 EGP`** received (so holder balance increases by `400 EGP`).
   - `wallet_settlement_allocations` allocates **`350 EGP`** to the SO (marking it fully settled).
   - The remaining **`50 EGP`** is stored as an explicit **Technician Wallet Credit** (change owed back to technician) instead of being silently dropped.
   - The tech's `#myWalletModal` and the **Staff Wallets** tab display this credit clearly (e.g., `Credit / Owed to Tech: 50 EGP`), and it can be:
     - **Auto-applied / offset** against the tech's next customer collection handover, **or**
     - **Paid back** as a change-return payout reducing both holder cash and tech credit.

---

## 4. Current Implementation (As-Is in Code Today)

```mermaid
flowchart TD
    C["Customer pays Technician"] --> W["window.recordWalletCollectionFromTicket()<br/>entry_type='collection', direction='in'<br/>commit_status='committed'"]
    W -->|Cash| TECH["Held by Technicians<br/>(wallet_unsettled_collections_view)"]
    W -->|Tech checks Visa/Transfer<br/>& uploads receipt proof| PEND["Pending Transfers Queue<br/>verification_status='pending_verification'"]

    PEND -->|Accountant clicks Verify| SAFE["Company Safe / Treasury"]
    PEND -->|Accountant clicks Reject| REJ["Rejected (excluded from Safe)"]

    TECH -->|Coordinator clicks Record IN<br/>(FIFO / manual SO checkboxes)| DRAFT_IN["DRAFT: handover (direction='in')<br/>+ queued allocations in localStorage"]
    DRAFT_OUT["DRAFT: payout (direction='out')<br/>(driver, office boy, parts, etc.)"]
    DRAFT_SAFE["DRAFT: safe_transfer (direction='out')<br/>counterparty='company_safe'"]

    DRAFT_IN --> LOCK["🔒 Send to Database<br/>(commit_status: draft -> committed)<br/>Inserts wallet_settlement_allocations"]
    DRAFT_OUT --> LOCK
    DRAFT_SAFE --> LOCK

    LOCK -->|handover increases balance<br/>payout & safe_transfer decrease| COORD["Held by Coordinators<br/>(single combined bucket)"]
    LOCK -->|safe_transfer increases| SAFE
    LOCK -->|allocations reduce remaining_amount| TECH
```

### Current Balance Formulas (`computeBalances()` in `accounting.js`)

| KPI Card | Current Formula |
| --- | --- |
| **Held by Technicians** | Sum of `remaining_amount` from `wallet_unsettled_collections_view` where `payment_method === 'cash'`. |
| **Held by Coordinators** | Over **committed** rows: `+amount` for `handover` (`cash`), `-amount` for `payout` / `expense` (`cash`), `-amount` for `safe_transfer`. *(Note: `handover`/`payout` attribute to `counterparty_username \|\| created_by`; `safe_transfer` attributes to `person_username \|\| created_by`.)* |
| **Company Safe (Treasury)** | Over **committed** rows: `+amount` for `safe_transfer` + `+amount` for `collection` where `payment_method !== 'cash'` and `verification_status === 'verified'`. |

### Known Gaps / Resolved Items (`v5.13`)
- **Resolved — Global draft commit:** `btnConfirmCommit` now locks **only** `created_by === me` drafts.
- **Resolved — Overpayment dropped:** Extra cash beyond allocated SO amounts is now tracked in `wallet_tech_credits_view` with `credit_applied` and `credit_return`.
- **Resolved — Coordinator → Accountant handoff:** Separate **Held by Accountants** KPI bucket + `branch_transfer` queue with Receive/Reject confirmation.
- **Resolved — `localStorage` draft allocations:** Replaced with `wallet_transactions.draft_allocations` JSONB column in Supabase.
- **Resolved — Split Payment (Part Cash + Part Visa/Transfer):** Implemented via `split_wallet_collection()` RPC + inline split UI inside `#myWalletModal` (verified live on `test_tech` SO `test123`: `250 EGP` → `150 EGP` cash + `100 EGP` Visa).
- **Resolved — Per-user button visibility & Settings tooltips:** `accounting.js` now **hides** unauthorized buttons (`display: none`) and `js/settings.js` has `can_branch_transfer`, `can_receive_branch_cash`, and hover tooltips (`?`) for all 13 checkboxes.
- **Remaining caveats:**
  - `loadData()` queries `wallet_transactions` with `.limit(2000)` (consider server-side aggregation/RPC once volume grows past 2,000 rows).
  - Two gallery cards (`Payroll, Advances & Commissions` and `Bank Reconciliation & Closing`) are draft UI placeholders only.
