# KE HR Portal — User & Admin Guide

The **HR & Leave Portal** (`hr/hr.html`) manages employee vacation balances, leave requests, supervisor approvals, and HR analytics directly inside **Supabase** (no Excel sheets required).

---

## 1. Access & How to Open

- Click the **`HR & Leave`** button on the main **KE System Hub** page (opens in a new tab).
- Uses your existing KE System login session — **no separate password or PIN required**.
- **Visible to every signed-in user** so all staff can check their own balance and submit requests.

---

## 2. What Each Role Can Do

| Feature | Employee / Technician / CS / Driver | Direct Supervisor | Manager / Admin *(or HR ACL)* |
| --- | :---: | :---: | :---: |
| Open **HR & Leave** from the Hub | ✅ | ✅ | ✅ |
| View own **Annual Days**, **Used**, **Remaining**, and history (**My Leave**) | ✅ | ✅ | ✅ |
| Submit a **From → To** leave request | ✅ *(own)* | ✅ *(own)* | ✅ *(own or on behalf of any employee)* |
| Cancel own **Pending** request | ✅ | ✅ | ✅ |
| View **Approvals** tab | ❌ | ✅ *(direct reports only)* | ✅ *(all staff)* |
| **Approve / Reject** leave requests | ❌ | ✅ *(direct reports only)* | ✅ *(any request)* |
| View **HR Analytics Dashboard** (KPIs, charts, breakdown) | ❌ | ❌ | ✅ |
| Export **CSV** report | ❌ | ❌ | ✅ |
| Edit **Display Name**, **Annual Days**, and **Direct Supervisor** (**Manage Quotas**) | ❌ | ❌ | ✅ |

> **Per-User HR Permissions (`Settings → Section 5E`):** Admins can grant individual users `can_view_dashboard`, `can_approve_all`, or `can_manage_employees` without changing their main role.

---

## 3. Feature Walkthrough

### A. My Leave (Default View for Staff)
- **4 Summary Cards:**
  - **Annual Days:** Yearly leave entitlement (`21` days default; `30` for configured senior staff).
  - **Days Remaining:** `Annual Days − Approved (Annual + Emergency)`.
  - **Used (Ann + Emg):** Approved days deducted from quota this year.
  - **Pending Requests:** Number of requests awaiting approval.
- **Balance Utilization Bar:** Visual progress bar (turns amber/red when `≤ 3` days left) displaying the user's **Direct Supervisor**.
- **My Request History Table:** Shows leave date, type badge, status (`Pending` / `Approved` / `Rejected`), supervisor, notes (including rejection reason), reviewer, and a **`Cancel`** button for pending requests.

### B. Submitting a Leave Request (`+ Submit Request`)
1. **Employee** *(Admins/Managers only)*: Choose yourself or submit on behalf of any employee.
2. **Live Balance Preview:** Shows current `Annual`, `Used`, `Left`, and progress bar.
3. **Select Leave / Activity Type** (9 types):
   - **Deducts from Annual Days:** `Annual`, `Emergency`
   - **No Quota Deduction:** `Formal`, `Sick`, `Weekly Ex`
   - **Warning / No Pay (No Deduction):** `Approveless`, `Unpaid`
   - **Field / Admin (No Deduction):** `Exception`, `Audit`
4. **From Date → To Date:** Automatically counts total days and creates one row per day in `public.hr_requests`.
5. **Routing to:** Automatically displays the employee's `Direct Supervisor` (if none is assigned yet, shows a supervisor dropdown).
6. **Duplicate Date Warning:** Alerts if a Pending/Approved request already exists on any selected date.
7. **Notes (Optional):** Reason or handover note.

### C. Approvals & Leave Requests (Supervisors / Managers / Admins)
- **Filter Pills:** `Pending` / `Approved` / `Rejected` / `All` + search by employee name or leave type.
- **Pulsing Badge:** Displays the number of pending requests awaiting your action.
- **Actions:**
  - **`✓ Approve`:** Marks the request `Approved`, records reviewer & timestamp, updates balances and the Dashboard immediately.
  - **`✕ Reject`:** Prompts for an optional rejection reason (appended to `notes` so the employee sees why) and marks the request `Rejected`.

### D. HR Analytics Dashboard (Managers / Admins / ACL)
- **Sidebar Filters:** Search employee, Year (dynamic), Month, **Role Filter** (all KE roles), and **Low Balance (≤3d)** toggle.
- **6 Clickable KPI Cards:**
  - `Total Vacations` *(all approved types except `Exception` & `Audit`)*
  - `Remaining Quota` *(`% quota used`)*
  - `Exceptions`
  - `Audits`
  - `Approveless & Unpaid`
  - `Low Balance (≤3d)` *(clicks filter the table)*
- **3 Interactive Animated Charts:**
  - **Monthly Trend** (line chart — click points for monthly records)
  - **CS vs Other Comparison** (bar chart — click bars for breakdown)
  - **Activity Mix** (donut chart — click slices for details)
- **Top 5 Highest Balance** card & **13-Column Employee Breakdown** table (sortable by clicking headers; click any row for full employee history).
- **`Export CSV`:** Downloads the currently filtered breakdown table as `HR_Report_<YEAR>.csv`.

### E. Manage Quotas & Supervisors (Managers / Admins / ACL)
- Click **`Manage Quotas`** in the sidebar to edit any employee's:
  - **Display Name**
  - **Annual Days**
  - **Direct Supervisor**

---

## 4. Database Reference (Supabase)

- **`public.profiles` (HR & Hierarchy columns):**
  - `display_name` (`text`) — Clean full name shown in HR
  - `annual_days` (`integer`, default `21`) — Yearly leave entitlement
  - `direct_supervisor` (`text`) — Supervisor's `username` (synced with `team_members` in Settings → Section 4)
  - `hr_permissions` (`jsonb`) — `{ can_view_dashboard, can_approve_all, can_manage_employees }`
- **`public.hr_requests`:**
  - `id`, `employee_username`, `employee_name`, `department`, `type`, `request_date`, `status` (`Pending` | `Approved` | `Rejected`), `notes`, `supervisor_username`, `submitted_by`, `reviewed_by`, `reviewed_at`, `created_at`

---

## 5. Mobile Experience (`≤ 780px`)

- Sticky compact header with **horizontal pill tabs** (`My Leave`, plus `Approvals` / `Dashboard` when permitted) and 2-column touch-friendly action buttons.
- **2×2 KPI grid**, full-width balance bar, scrollable history/approvals tables, and a mobile-friendly **Submit Request** modal with stacked date pickers.

---

## 6. Role Setup Notes

- New CS staff accounts created via HR start with `password = ''` and temp Auth password `123456789` — on first login, KE System prompts them to set and confirm their own password.
- Supervisors are managed in **Settings → Section 4 (Matrix Team Assignment)**, which keeps both `direct_supervisor` and `team_members` in sync so `My Team` and `HR & Leave` always match.
