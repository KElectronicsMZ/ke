/* ============================================================================
   KE Accounting Portal — Live Supabase Engine
   Strict Auth + per-person profiles.wallet_permissions guard.
   Supports:
   - Per-user draft commits (only locks the logged-in user's own drafts).
   - DB-backed JSONB draft_allocations (no browser localStorage dependency).
   - Two cash-handoff paths into Company Safe (Treasury):
       Path A: Tech -> Coordinator -> branch_transfer -> Accountant -> Safe
       Path B: Tech -> Accountant (direct main branch visit) -> Safe
   - Technician overpayment / change-owed wallet credit & credit return.
   ============================================================================ */

(function () {
    'use strict';

    const SUPABASE_URL = 'https://nltzapfwhuidmjlnjwgy.supabase.co';
    const SUPABASE_KEY = 'sb_publishable_9uEZtAWURjryzdCaVwH2Eg_OaW1MmpC';
    const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

    const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const fmt = (n) => Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });

    function isoDate(d = new Date()) {
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }
    const TODAY = isoDate(new Date());
    const YESTERDAY = (() => { const d = new Date(); d.setDate(d.getDate() - 1); return isoDate(d); })();
    const WEEK_START = (() => { const d = new Date(); d.setDate(d.getDate() - 6); return isoDate(d); })();
    const MONTH_START = (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`; })();

    function ageDays(dateStr) {
        const m = String(dateStr || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
        if (!m) return 0;
        const rowMs = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime();
        const now = new Date();
        return Math.max(0, Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() - rowMs) / 86400000));
    }

    const methodBadge = (m) => m === 'visa'
        ? '<span class="method-pill">💳 Visa</span>'
        : m === 'bank_transfer'
            ? '<span class="method-pill">🏦 Transfer</span>'
            : '<span class="method-pill">💵 Cash</span>';

    function toast(msg) {
        const el = document.getElementById('toast');
        el.textContent = msg;
        el.classList.add('show');
        clearTimeout(toast._t);
        toast._t = setTimeout(() => el.classList.remove('show'), 3200);
    }

    function animateNumber(el, target, prefix = '', suffix = '') {
        if (!el) return;
        const start = Number(el.dataset.val || 0);
        const end = Number(target || 0);
        el.dataset.val = String(end);
        const t0 = performance.now();
        function frame(now) {
            const p = Math.min(1, (now - t0) / 380);
            const val = Math.round(start + (end - start) * (1 - Math.pow(1 - p, 3)));
            el.textContent = `${prefix}${fmt(val)}${suffix}`;
            if (p < 1) requestAnimationFrame(frame);
        }
        requestAnimationFrame(frame);
    }

    const state = {
        user: null,
        isAdmin: false,
        isAccountant: false,
        perms: {},
        goLiveDate: '2027-01-01',
        includeTest: true,
        range: 'today',
        transactions: [],
        unsettled: [],
        credits: [],
        profilesMap: {},
        accountantUsers: [],
        receiptIndex: new Map()
    };

    const meUser = () => String(state.user?.username || '').trim().toLowerCase();

    function isAccountantHolder(username) {
        const key = String(username || '').trim().toLowerCase();
        if (!key) return false;
        if (key === 'main_branch') return true;
        const role = String(state.profilesMap[key] || '').toLowerCase();
        return role.includes('accountant');
    }

    function matchesRange(dateStr, range) {
        if (!dateStr) return false;
        if (range === 'today') return dateStr === TODAY;
        if (range === 'yesterday') return dateStr === YESTERDAY;
        if (range === 'week') return dateStr >= WEEK_START && dateStr <= TODAY;
        return dateStr >= MONTH_START && dateStr <= TODAY;
    }

    function activeTxList() {
        return state.transactions.filter(t => state.includeTest || (!t.is_test && t.tx_date >= state.goLiveDate));
    }

    function activeUnsettledList() {
        return state.unsettled.filter(u => state.includeTest || (!u.is_test && u.tx_date >= state.goLiveDate));
    }

    function getTechCreditBalance(username) {
        const key = String(username || '').trim().toLowerCase();
        return state.credits
            .filter(c => String(c.person_username || '').toLowerCase() === key && (state.includeTest || !c.is_test))
            .reduce((s, c) => s + Number(c.credit_balance || 0), 0);
    }

    function totalTechCredits() {
        const map = {};
        state.credits
            .filter(c => state.includeTest || !c.is_test)
            .forEach(c => {
                const k = String(c.person_username || '').toLowerCase();
                map[k] = (map[k] || 0) + Number(c.credit_balance || 0);
            });
        return Object.values(map).filter(v => v > 0).reduce((s, v) => s + v, 0);
    }

    // ==================== AUTH & PERMISSIONS GUARD ====================
    async function bootstrap() {
        const titleEl = document.getElementById('authGateTitle');
        const msgEl = document.getElementById('authGateMsg');
        const actionsEl = document.getElementById('authGateActions');

        try {
            const { data: sessData } = await sb.auth.getSession();
            if (!sessData || !sessData.session) {
                titleEl.textContent = 'Sign In Required';
                msgEl.textContent = 'Please log in through the main KE System first, then open Accounting.';
                actionsEl.style.display = 'block';
                return;
            }
            const email = sessData.session.user.email || '';
            const usernameGuess = email.split('@')[0].toLowerCase();

            const { data: profile, error } = await sb
                .from('profiles')
                .select('username, role, wallet_permissions')
                .ilike('username', usernameGuess)
                .maybeSingle();

            if (error || !profile) {
                titleEl.textContent = 'Profile Not Found';
                msgEl.textContent = 'Could not load your KE System profile.';
                actionsEl.style.display = 'block';
                return;
            }

            const roleLower = String(profile.role || '').toLowerCase();
            const isAdmin = roleLower.includes('admin');
            const isAccountant = roleLower.includes('accountant');
            const wp = profile.wallet_permissions || {};
            if (!isAdmin && !isAccountant && wp.can_open_accounting !== true) {
                titleEl.textContent = 'Access Denied';
                msgEl.textContent = 'You do not have Accounting portal access. Ask an Admin to enable it in Settings.';
                actionsEl.style.display = 'block';
                return;
            }

            state.user = profile;
            state.isAdmin = isAdmin;
            state.isAccountant = isAccountant;
            state.perms = isAdmin ? {
                can_open_accounting: true,
                gallery_cash_collection: true,
                gallery_payroll_advances: true,
                gallery_bank_closing: true,
                can_view_all_wallets: true,
                can_record_in: true,
                can_record_out: true,
                can_verify_transfers: true,
                can_branch_transfer: true,
                can_receive_branch_cash: true,
                can_transfer_safe: true,
                can_commit_ledger: true,
                can_export_reports: true
            } : wp;

            const badgeRole = isAccountant ? 'Main Branch Accountant' : profile.role;
            document.getElementById('acctUserLabel').textContent = `${profile.username} (${badgeRole}) · Live Supabase`;
            document.getElementById('authGate').classList.remove('open');
            document.getElementById('appShell').style.display = 'block';

            applyAcl();
            await loadData();
        } catch (err) {
            titleEl.textContent = 'Error';
            msgEl.textContent = err.message || 'Could not verify session.';
            actionsEl.style.display = 'block';
        }
    }

    function applyAcl() {
        let visibleCards = 0;
        document.querySelectorAll('[data-acl-card]').forEach(card => {
            const show = Boolean(state.perms[card.dataset.aclCard]);
            card.classList.toggle('is-hidden-by-acl', !show);
            if (show) visibleCards++;
        });
        document.getElementById('galleryEmptyMsg').style.display = visibleCards === 0 ? 'block' : 'none';
        document.querySelectorAll('[data-acl-tab]').forEach(tab => {
            const key = tab.dataset.aclTab;
            const show = key === 'approvals_tab'
                ? Boolean(state.isAdmin || state.perms.can_verify_transfers || state.perms.can_receive_branch_cash)
                : Boolean(state.perms[key]);
            tab.style.display = show ? 'inline-flex' : 'none';
        });
        document.getElementById('btnAddIn').style.display = state.perms.can_record_in ? 'inline-flex' : 'none';
        document.getElementById('btnAddOut').style.display = state.perms.can_record_out ? 'inline-flex' : 'none';
        document.getElementById('btnBranchTransfer').style.display = state.perms.can_branch_transfer ? 'inline-flex' : 'none';
        const safeBtn = document.getElementById('btnSafeTransfer');
        if (safeBtn) safeBtn.style.display = 'none';
        document.getElementById('btnCommitDrafts').style.display = state.perms.can_commit_ledger ? 'inline-flex' : 'none';
        document.getElementById('btnExportExcel').style.display = state.perms.can_export_reports ? 'inline-flex' : 'none';
    }

    async function loadData() {
        const [setRes, profRes, txRes, unsRes, credRes, rcptRes] = await Promise.all([
            sb.from('system_settings').select('wallet_go_live_date').eq('id', 1).maybeSingle(),
            sb.from('profiles').select('username, role').order('username', { ascending: true }),
            sb.from('wallet_transactions')
                .select('id, tx_date, direction, entry_type, payment_method, person_username, counterparty_username, recipient_name, amount, credit_applied, draft_allocations, so, category, comment, attachment_url, verification_status, commit_status, is_test, batch_id, created_by')
                .order('id', { ascending: false })
                .limit(2000),
            sb.from('wallet_unsettled_collections_view')
                .select('id, tx_date, person_username, so, amount, remaining_amount, payment_method, attachment_url, verification_status, comment, is_test')
                .gt('remaining_amount', 0)
                .order('tx_date', { ascending: true }),
            sb.from('wallet_tech_credits_view')
                .select('person_username, is_test, credit_earned, credit_used, credit_returned, credit_balance'),
            sb.from('wallet_settlement_allocations')
                .select('settlement_tx_id, collection_tx_id, receipt_number')
                .not('receipt_number', 'is', null)
                .neq('receipt_number', '')
        ]);

        if (setRes.data && setRes.data.wallet_go_live_date) {
            state.goLiveDate = setRes.data.wallet_go_live_date;
            document.getElementById('goLiveBadge').textContent = `Go-Live: ${state.goLiveDate}`;
        }
        if (profRes.data) {
            state.profilesMap = {};
            state.accountantUsers = [];
            profRes.data.forEach(p => {
                const u = String(p.username || '').trim().toLowerCase();
                state.profilesMap[u] = String(p.role || '');
                if (String(p.role || '').toLowerCase().includes('accountant')) {
                    state.accountantUsers.push(u);
                }
            });
        }
        if (txRes.error) toast('Ledger error: ' + txRes.error.message);
        if (unsRes.error) toast('Unsettled view error: ' + unsRes.error.message);
        if (credRes.error) toast('Credits view error: ' + credRes.error.message);

        state.transactions = txRes.data || [];
        state.unsettled = unsRes.data || [];
        state.credits = credRes.data || [];
        state.receiptIndex = new Map();
        (rcptRes.data || []).forEach(r => {
            const key = String(r.receipt_number || '').trim().toLowerCase();
            if (key && !state.receiptIndex.has(key)) {
                state.receiptIndex.set(key, `Tx #${r.settlement_tx_id} (locked)`);
            }
        });
        renderAll();
    }

    function computeBalances() {
        const txs = activeTxList();
        const uns = activeUnsettledList();

        const techCash = uns
            .filter(u => u.payment_method === 'cash')
            .reduce((s, u) => s + Number(u.remaining_amount || 0), 0);

        let coordCash = 0;
        let safeBal = 0;
        const coordMap = {};
        const acctMap = {};
        const coordRows = [];
        const safeRows = [];

        function pushHolder(holder, dir, delta, row) {
            const h = String(holder || 'coordinator').trim().toLowerCase();
            if (isAccountantHolder(h)) {
                // Accountant cash = Company Treasury (no extra Safe Transfer step)
                safeBal += delta;
                acctMap[h] = (acctMap[h] || 0) + delta;
                safeRows.push({ dir, method: 'cash', source: `${h} (${dir === 'in' ? 'received' : 'payout'})`, ...row, amount: delta });
            } else {
                coordCash += delta;
                coordMap[h] = (coordMap[h] || 0) + delta;
                coordRows.push({ dir, holder: h, ...row, amount: delta });
            }
        }

        txs.filter(t => t.commit_status === 'committed').forEach(t => {
            const amt = Number(t.amount || 0);
            if (t.entry_type === 'handover' && t.payment_method === 'cash') {
                // Path A lands in coordinator bucket; Path B (direct to accountant) lands directly in Treasury
                const holder = t.counterparty_username || t.created_by || 'coordinator';
                pushHolder(holder, 'in', amt, {
                    date: t.tx_date,
                    from: t.person_username + (Number(t.credit_applied) > 0 ? ` (+${fmt(t.credit_applied)} credit)` : ''),
                    ref: t.so,
                    comment: t.comment
                });
            } else if ((t.entry_type === 'payout' || t.entry_type === 'expense' || t.entry_type === 'credit_return') && t.payment_method === 'cash') {
                const holder = t.counterparty_username || t.created_by || 'coordinator';
                pushHolder(holder, 'out', -amt, {
                    date: t.tx_date,
                    from: t.entry_type === 'credit_return' ? `${t.person_username} (credit return)` : (t.recipient_name || t.category),
                    ref: t.so || t.category || t.entry_type,
                    comment: t.comment
                });
            } else if (t.entry_type === 'branch_transfer') {
                // Only moves balance once Accountant clicks Receive (verified) — lands directly in Treasury
                if (t.verification_status === 'verified') {
                    const sender = String(t.person_username || t.created_by || 'coordinator').toLowerCase();
                    const receiver = String(t.counterparty_username || 'main_branch').toLowerCase();
                    coordCash -= amt;
                    coordMap[sender] = (coordMap[sender] || 0) - amt;
                    coordRows.push({ dir: 'out', holder: sender, date: t.tx_date, from: `→ ${receiver}`, ref: 'BRANCH', amount: -amt, comment: t.comment });

                    safeBal += amt;
                    acctMap[receiver] = (acctMap[receiver] || 0) + amt;
                    safeRows.push({ dir: 'in', date: t.tx_date, method: t.payment_method || 'cash', source: `${sender} → ${receiver} (Treasury)`, ref: 'BRANCH', amount: amt, comment: t.comment });
                }
            } else if (t.entry_type === 'safe_transfer') {
                // Legacy rows: from Coordinator moves to Treasury; from Accountant is already in Treasury (net 0)
                const holder = String(t.person_username || t.created_by || 'coordinator').trim().toLowerCase();
                if (!isAccountantHolder(holder)) {
                    coordCash -= amt;
                    coordMap[holder] = (coordMap[holder] || 0) - amt;
                    coordRows.push({ dir: 'out', holder, date: t.tx_date, from: 'company_treasury', ref: 'SAFE', amount: -amt, comment: t.comment });
                    safeBal += amt;
                    safeRows.push({ dir: 'in', date: t.tx_date, method: t.payment_method, source: `${holder} → Treasury (legacy)`, ref: 'SAFE', amount: amt, comment: t.comment });
                }
            } else if (t.entry_type === 'collection' && t.payment_method !== 'cash' && t.verification_status === 'verified') {
                safeBal += amt;
                safeRows.push({ dir: 'in', date: t.tx_date, method: t.payment_method, source: `${t.person_username} (${t.payment_method})`, ref: t.so, amount: amt, comment: t.comment });
            }
        });

        return { techCash, coordCash, safeBal, coordMap, acctMap, coordRows, safeRows };
    }

    function renderSummary() {
        const labels = {
            today: `Today (${TODAY})`,
            yesterday: `Yesterday (${YESTERDAY})`,
            week: `This Week (${WEEK_START} → ${TODAY})`,
            month: `This Month (${MONTH_START} → ${TODAY})`
        };
        document.getElementById('flowScopeLabel').textContent = labels[state.range];

        const me = meUser();
        const txs = activeTxList();
        const flowRows = txs.filter(t => t.entry_type !== 'collection' && matchesRange(t.tx_date, state.range));
        const inRows = flowRows.filter(r => r.direction === 'in');
        const outRows = flowRows.filter(r => r.direction === 'out');
        const sumIn = inRows.reduce((s, r) => s + Number(r.amount || 0), 0);
        const sumOut = outRows.reduce((s, r) => s + Number(r.amount || 0), 0);
        const net = sumIn - sumOut;

        const verifiedTr = txs.filter(t => t.entry_type === 'collection' && t.payment_method !== 'cash' && t.verification_status === 'verified');
        const pendingTr = txs.filter(t => t.entry_type === 'collection' && t.payment_method !== 'cash' && t.verification_status === 'pending_verification');
        const pendingBranch = txs.filter(t => t.entry_type === 'branch_transfer' && t.commit_status === 'committed' && t.verification_status === 'pending_verification');

        animateNumber(document.getElementById('kpiTotalIn'), sumIn, '+', ' EGP');
        document.getElementById('kpiCountIn').textContent = `${inRows.length} record(s)`;
        animateNumber(document.getElementById('kpiTotalOut'), sumOut, '-', ' EGP');
        document.getElementById('kpiCountOut').textContent = `${outRows.length} record(s)`;
        animateNumber(document.getElementById('kpiNetFlow'), net, net > 0 ? '+' : '', ' EGP');
        animateNumber(document.getElementById('kpiVerifiedTransfers'), verifiedTr.reduce((s, t) => s + Number(t.amount || 0), 0), '', ' EGP');
        document.getElementById('kpiVerifiedCount').textContent = `${verifiedTr.length} verified`;
        animateNumber(document.getElementById('kpiPendingTransfers'), pendingTr.reduce((s, t) => s + Number(t.amount || 0), 0), '', ' EGP');
        document.getElementById('kpiPendingCount').textContent = `${pendingTr.length} awaiting (+${pendingBranch.length} branch)`;

        const { techCash, coordCash, safeBal } = computeBalances();
        const overdue = activeUnsettledList().filter(u => u.payment_method === 'cash' && ageDays(u.tx_date) > 3).length;
        const totCredit = totalTechCredits();

        animateNumber(document.getElementById('balTechs'), techCash, '', ' EGP');
        document.getElementById('balTechsFoot').textContent = totCredit > 0
            ? `${overdue} >3d · Credit owed: ${fmt(totCredit)} EGP`
            : `${overdue} order(s) older than 3 days`;
        animateNumber(document.getElementById('balCoords'), coordCash, '', ' EGP');
        animateNumber(document.getElementById('balSafe'), safeBal, '', ' EGP');
        const safeFoot = document.getElementById('balSafeFoot');
        if (safeFoot) {
            safeFoot.textContent = pendingBranch.length > 0
                ? `${pendingBranch.length} branch handover(s) pending confirm`
                : 'Accountants + verified Visa / transfers';
        }

        // Per-user draft scoping
        const myDrafts = txs.filter(t => t.commit_status === 'draft' && String(t.created_by || '').toLowerCase() === me);
        const totalDrafts = txs.filter(t => t.commit_status === 'draft').length;
        document.getElementById('draftBannerBadge').textContent = `${myDrafts.length} My Draft${myDrafts.length === 1 ? '' : 's'} (${totalDrafts} total)`;
        document.getElementById('tabDraftCount').textContent = myDrafts.length;
        document.getElementById('tabTransferCount').textContent = pendingTr.length + pendingBranch.length;

        const commitBtn = document.getElementById('btnCommitDrafts');
        commitBtn.textContent = `🔒 Lock My Drafts (${myDrafts.length})`;
        commitBtn.disabled = !state.perms.can_commit_ledger || myDrafts.length === 0;
    }

    function renderLedger() {
        const dirF = document.getElementById('filterDirection').value;
        const comF = document.getElementById('filterCommit').value;
        const q = document.getElementById('filterSearch').value.trim().toLowerCase();
        const me = meUser();

        const rows = activeTxList().filter(r => {
            if (r.entry_type === 'collection') return false;
            if (!matchesRange(r.tx_date, state.range) && r.commit_status !== 'draft') return false;
            if (dirF !== 'all' && r.direction !== dirF) return false;
            if (comF !== 'all' && r.commit_status !== comF) return false;
            if (q) {
                const hay = `${r.person_username} ${r.counterparty_username} ${r.recipient_name} ${r.so} ${r.category} ${r.comment} ${r.created_by}`.toLowerCase();
                if (!hay.includes(q)) return false;
            }
            return true;
        });

        const body = document.getElementById('ledgerBody');
        if (rows.length === 0) {
            body.innerHTML = '<tr><td colspan="9" class="empty-state">No accounting entries match the current filter.</td></tr>';
            return;
        }

        body.innerHTML = rows.map(r => {
            const isIn = r.direction === 'in';
            const isDraft = r.commit_status === 'draft';
            const isMine = String(r.created_by || '').toLowerCase() === me;
            const label = r.entry_type === 'branch_transfer'
                ? `${r.person_username} → ${r.counterparty_username}`
                : (r.recipient_name || r.person_username || r.counterparty_username || '—');
            const canEdit = isDraft && (isMine || state.isAdmin) && (
                isIn
                    ? state.perms.can_record_in
                    : (r.entry_type === 'branch_transfer'
                        ? state.perms.can_branch_transfer
                        : r.entry_type === 'safe_transfer'
                            ? state.perms.can_transfer_safe
                            : state.perms.can_record_out)
            );
            const statusHtml = isDraft
                ? `<span class="status-chip draft">📝 Draft${!isMine ? ` · ${esc(r.created_by)}` : ''}</span>`
                : (r.entry_type === 'branch_transfer'
                    ? (r.verification_status === 'verified'
                        ? '<span class="status-chip verified">✓ Received</span>'
                        : r.verification_status === 'rejected'
                            ? '<span class="status-chip rejected">✕ Rejected</span>'
                            : '<span class="status-chip pending">⏳ Awaiting Acct</span>')
                    : '<span class="status-chip locked">🔒 Locked</span>');
            const creditNote = Number(r.credit_applied) > 0 ? `<div style="font-size:10px; color:var(--info);">+${fmt(r.credit_applied)} credit applied</div>` : '';
            return `
                <tr class="${isIn ? 'row-in' : 'row-out'} ${isDraft ? 'row-draft' : ''}">
                    <td><span class="dir-badge ${isIn ? 'in' : 'out'}">${isIn ? '▲ IN' : '▼ OUT'}</span></td>
                    <td style="white-space:nowrap;">${esc(r.tx_date)} ${r.is_test ? '<span class="status-chip draft">TEST</span>' : ''}</td>
                    <td><span class="amt ${isIn ? 'in' : 'out'}">${isIn ? '+' : '-'}${fmt(r.amount)} EGP</span>${creditNote}</td>
                    <td>${methodBadge(r.payment_method)}</td>
                    <td><strong>${esc(label)}</strong></td>
                    <td>${r.so ? `<code>${esc(r.so)}</code>` : `<span style="color:var(--text-soft);">${esc(r.category || r.entry_type)}</span>`}</td>
                    <td style="max-width:250px;">${esc(r.comment)}</td>
                    <td>${statusHtml}</td>
                    <td style="white-space:nowrap;">
                        ${canEdit
                            ? `<button type="button" class="btn" style="padding:4px 8px; font-size:11px;" data-edit="${r.id}">Edit</button>
                               <button type="button" class="btn btn-out" style="padding:4px 8px; font-size:11px;" data-del="${r.id}">Del</button>`
                            : `<span style="font-size:11px; color:var(--text-soft);">${isDraft && !isMine ? `Owner: ${esc(r.created_by)}` : 'Immutable'}</span>`}
                    </td>
                </tr>
            `;
        }).join('');
    }

    function renderWallets() {
        const uns = activeUnsettledList().filter(u => u.payment_method === 'cash');
        const creditTechs = state.credits
            .filter(c => (state.includeTest || !c.is_test) && Number(c.credit_balance) > 0)
            .map(c => String(c.person_username || '').toLowerCase());
        const techs = [...new Set([...uns.map(u => String(u.person_username || '').toLowerCase()), ...creditTechs])].sort();
        const grid = document.getElementById('staffWalletsGrid');

        if (techs.length === 0) {
            grid.innerHTML = '<div class="empty-state">No unsettled cash or wallet credits sitting on technician wallets right now.</div>';
            return;
        }
        grid.innerHTML = techs.map(tech => {
            const orders = uns.filter(u => String(u.person_username || '').toLowerCase() === tech);
            const total = orders.reduce((s, o) => s + Number(o.remaining_amount || 0), 0);
            const credit = getTechCreditBalance(tech);
            const initials = tech.slice(0, 2);
            return `
                <div class="staff-wallet-card">
                    <div class="staff-wallet-head">
                        <div style="display:flex; align-items:center; gap:10px;">
                            <div class="avatar">${esc(initials)}</div>
                            <div>
                                <div style="font-weight:700;">${esc(tech)}</div>
                                <div style="font-size:11px; color:var(--text-muted);">${orders.length} unsettled SO(s)</div>
                            </div>
                        </div>
                        <div style="text-align:right;">
                            <div style="font-size:18px; font-weight:800; color:${total > 0 ? 'var(--warn)' : 'var(--in)'};">${fmt(total)} EGP</div>
                            <div style="font-size:10px; color:var(--text-soft);">Cash on hand</div>
                            ${credit > 0 ? `<div style="font-size:11px; font-weight:700; color:var(--info); margin-top:2px;">Credit owed: +${fmt(credit)} EGP</div>` : ''}
                        </div>
                    </div>
                    <div class="mini-so-list">
                        ${orders.map(o => {
                            const age = ageDays(o.tx_date);
                            const cls = age > 7 ? 'danger' : age > 3 ? 'warn' : 'ok';
                            return `
                                <div class="mini-so-item">
                                    <div>
                                        <strong><code>${esc(o.so)}</code></strong>
                                        <span class="aging-badge ${cls}">${age}d</span>
                                        ${o.is_test ? '<span class="status-chip draft" style="padding:1px 5px; font-size:9px;">TEST</span>' : ''}
                                        <div style="font-size:11px; color:var(--text-muted); margin-top:2px;">${esc(o.comment || '')}</div>
                                    </div>
                                    <strong style="white-space:nowrap;">${fmt(o.remaining_amount)}</strong>
                                </div>
                            `;
                        }).join('') || '<div style="font-size:12px; color:var(--in);">✓ All SOs settled</div>'}
                    </div>
                    <div style="display:flex; gap:8px; flex-wrap:wrap;">
                        ${state.perms.can_record_in ? `
                            <button type="button" class="btn btn-in" style="flex:1;" data-collect-tech="${esc(tech)}">
                                ▲ Collect from ${esc(tech)}
                            </button>
                        ` : ''}
                        ${credit > 0 && state.perms.can_record_out ? `
                            <button type="button" class="btn" data-return-credit="${esc(tech)}" data-credit-amt="${credit}">
                                ↩ Return ${fmt(credit)}
                            </button>
                        ` : ''}
                    </div>
                </div>
            `;
        }).join('');
    }

    function renderTransfers() {
        // 1. Coordinator -> Main Branch Accountant Handovers
        const branchRows = activeTxList().filter(t => t.entry_type === 'branch_transfer' && t.commit_status === 'committed');
        const bGrid = document.getElementById('branchHandoversGrid');
        if (branchRows.length === 0) {
            bGrid.innerHTML = '<div class="empty-state">No branch cash handovers from coordinators yet.</div>';
        } else {
            const canReceive = state.isAdmin || state.perms.can_receive_branch_cash === true;
            bGrid.innerHTML = branchRows.map(t => {
                const chip = t.verification_status === 'verified'
                    ? '<span class="status-chip verified">✓ Received by Accountant</span>'
                    : t.verification_status === 'rejected'
                        ? '<span class="status-chip rejected">✕ Rejected</span>'
                        : '<span class="status-chip pending">⏳ Pending Receipt</span>';
                return `
                    <div class="transfer-card">
                        <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:8px;">
                            <div>
                                <strong>${esc(t.person_username)} → ${esc(t.counterparty_username || 'main_branch')}</strong>
                                <div style="font-size:11px; color:var(--text-muted); margin-top:2px;">${esc(t.tx_date)} ${t.is_test ? '· TEST' : ''}</div>
                            </div>
                            ${chip}
                        </div>
                        <div style="display:flex; align-items:center; justify-content:space-between;">
                            <span class="amt in">${fmt(t.amount)} EGP</span>
                            ${methodBadge(t.payment_method)}
                        </div>
                        <div style="font-size:12px; color:var(--text-muted);">${esc(t.comment || '')}</div>
                        ${t.verification_status === 'pending_verification' && canReceive ? `
                            <div style="display:flex; gap:8px;">
                                <button type="button" class="btn btn-in" style="flex:1;" data-verify-branch="${t.id}">✓ Receive Cash</button>
                                <button type="button" class="btn btn-out" data-reject-branch="${t.id}">✕ Reject</button>
                            </div>
                        ` : ''}
                    </div>
                `;
            }).join('');
        }

        // 2. Pending Visa & Bank Transfers
        const rows = activeTxList().filter(t => t.entry_type === 'collection' && t.payment_method !== 'cash');
        const grid = document.getElementById('transfersGrid');
        if (rows.length === 0) {
            grid.innerHTML = '<div class="empty-state">No Visa / bank transfer records found.</div>';
            return;
        }
        grid.innerHTML = rows.map(t => {
            const chip = t.verification_status === 'verified'
                ? '<span class="status-chip verified">✓ Verified</span>'
                : t.verification_status === 'rejected'
                    ? '<span class="status-chip rejected">✕ Rejected</span>'
                    : '<span class="status-chip pending">⏳ Pending Check</span>';
            return `
                <div class="transfer-card">
                    <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:8px;">
                        <div>
                            <strong><code>${esc(t.so)}</code> · ${esc(t.person_username)}</strong>
                            <div style="font-size:11px; color:var(--text-muted); margin-top:2px;">${esc(t.tx_date)} ${t.is_test ? '· TEST' : ''}</div>
                        </div>
                        ${chip}
                    </div>
                    <div style="display:flex; align-items:center; justify-content:space-between;">
                        <span class="amt in">+${fmt(t.amount)} EGP</span>
                        ${methodBadge(t.payment_method)}
                    </div>
                    <div style="font-size:12px; color:var(--text-muted);">${esc(t.comment || '')}</div>
                    ${t.attachment_url
                        ? `<div class="receipt-thumb" data-open-img="${esc(t.attachment_url)}" data-img-so="${esc(t.so)}">🧾 <strong>Click to view uploaded receipt</strong></div>`
                        : '<div style="font-size:11px; color:var(--warn);">No image attached yet</div>'}
                    ${t.verification_status === 'pending_verification' && state.perms.can_verify_transfers ? `
                        <div style="display:flex; gap:8px;">
                            <button type="button" class="btn btn-in" style="flex:1;" data-verify-tr="${t.id}">✓ Verify Received</button>
                            <button type="button" class="btn btn-out" data-reject-tr="${t.id}">✕ Reject</button>
                        </div>
                    ` : ''}
                </div>
            `;
        }).join('');
    }

    function renderAll() {
        renderSummary();
        renderLedger();
        renderWallets();
        renderTransfers();
    }

    // ==================== ENTRY MODAL ====================
    function updateOverpayHint(tech, cashAmt, applyCredit) {
        const hintEl = document.getElementById('overpayHint');
        if (!hintEl) return;
        const availableCredit = getTechCreditBalance(tech);
        const usedCredit = applyCredit ? availableCredit : 0;
        const totalTendered = (Number(cashAmt) || 0) + usedCredit;

        let allocated = 0;
        let left = totalTendered;
        document.querySelectorAll('.alloc-chk:checked').forEach(c => {
            const take = Math.min(Number(c.dataset.rem), Math.max(0, left));
            allocated += take;
            left -= take;
        });

        const overpay = Math.max(0, totalTendered - allocated);
        if (overpay > 0.009) {
            hintEl.style.display = 'block';
            hintEl.innerHTML = `💡 <strong>Overpayment / No Change:</strong> ${fmt(totalTendered)} EGP covers ${fmt(allocated)} EGP of SOs. The extra <strong>+${fmt(overpay)} EGP</strong> will be saved in <strong>${esc(tech)}</strong>'s wallet as credit (change owed).`;
        } else {
            hintEl.style.display = 'none';
            hintEl.textContent = '';
        }
    }

    function checkDuplicateReceipts() {
        const warnEl = document.getElementById('receiptDupWarn');
        if (!warnEl) return;
        const editId = String(document.getElementById('entryId').value || '');
        const draftReceipts = new Map();
        state.transactions.forEach(t => {
            if (t.commit_status !== 'draft' || String(t.id) === editId) return;
            const list = Array.isArray(t.draft_allocations) ? t.draft_allocations : [];
            list.forEach(a => {
                const rc = String(a?.receipt_number || '').trim().toLowerCase();
                if (rc) draftReceipts.set(rc, `Draft Tx #${t.id} (${t.created_by})`);
            });
        });

        const inputs = [...document.querySelectorAll('.alloc-receipt-input')];
        const counts = new Map();
        inputs.forEach(inp => {
            const v = inp.value.trim().toLowerCase();
            if (v) counts.set(v, (counts.get(v) || 0) + 1);
        });

        const warnings = [];
        inputs.forEach(inp => {
            const raw = inp.value.trim();
            const key = raw.toLowerCase();
            const wrap = inp.closest('.alloc-receipt-wrap');
            let isDup = false;
            if (key) {
                if ((counts.get(key) || 0) > 1) {
                    isDup = true;
                    warnings.push(`#${raw} entered more than once above`);
                }
                if (state.receiptIndex.has(key)) {
                    isDup = true;
                    warnings.push(`#${raw} already used in ${state.receiptIndex.get(key)}`);
                } else if (draftReceipts.has(key)) {
                    isDup = true;
                    warnings.push(`#${raw} already used in ${draftReceipts.get(key)}`);
                }
            }
            if (wrap) wrap.classList.toggle('is-dup', isDup);
        });

        const uniq = [...new Set(warnings)];
        if (uniq.length > 0) {
            warnEl.style.display = 'block';
            warnEl.innerHTML = `⚠️ <strong>Duplicate Receipt Warning:</strong> ${uniq.map(esc).join(' · ')} (you can still save if intentional).`;
        } else {
            warnEl.style.display = 'none';
            warnEl.textContent = '';
        }
    }

    function populateAllocations(tech, cashAmount, savedAllocs = null) {
        const list = document.getElementById('allocList');
        // Preserve typed receipt numbers across re-renders (e.g. when typing amount)
        const currentReceipts = {};
        document.querySelectorAll('.alloc-receipt-input').forEach(inp => {
            if (inp.dataset.cid) currentReceipts[String(inp.dataset.cid)] = inp.value;
        });

        const orders = activeUnsettledList().filter(u => String(u.person_username || '').toLowerCase() === String(tech || '').toLowerCase() && u.payment_method === 'cash');
        const availCredit = getTechCreditBalance(tech);
        const wrapCredit = document.getElementById('wrapApplyCredit');
        const chkCredit = document.getElementById('chkApplyCredit');
        if (availCredit > 0) {
            wrapCredit.style.display = 'flex';
            document.getElementById('lblApplyCredit').textContent = `Apply available wallet credit (+${fmt(availCredit)} EGP) toward SOs`;
        } else {
            wrapCredit.style.display = 'none';
            chkCredit.checked = false;
        }

        const effectiveAmt = (Number(cashAmount) || 0) + (chkCredit.checked ? availCredit : 0);

        if (orders.length === 0) {
            list.innerHTML = '<div style="font-size:12px; color:var(--text-muted);">No unsettled cash orders for this tech.</div>';
            updateOverpayHint(tech, cashAmount, chkCredit.checked);
            checkDuplicateReceipts();
            return;
        }

        const savedIds = Array.isArray(savedAllocs) && savedAllocs.length > 0
            ? new Set(savedAllocs.map(a => String(a.collection_tx_id)))
            : null;
        const savedReceiptMap = {};
        if (Array.isArray(savedAllocs)) {
            savedAllocs.forEach(a => {
                if (a && a.collection_tx_id && a.receipt_number) {
                    savedReceiptMap[String(a.collection_tx_id)] = String(a.receipt_number);
                }
            });
        }

        let left = effectiveAmt;
        list.innerHTML = orders.map(o => {
            const shouldCheck = savedIds ? savedIds.has(String(o.id)) : (left > 0);
            const alloc = shouldCheck ? Math.min(Number(o.remaining_amount), Math.max(0, left)) : 0;
            if (shouldCheck) left -= alloc;
            const rcptVal = savedIds
                ? (savedReceiptMap[String(o.id)] ?? '')
                : (currentReceipts[String(o.id)] ?? '');
            return `
                <div class="alloc-row">
                    <span class="alloc-left">
                        <span class="alloc-receipt-wrap" title="Customer paper receipt number (optional)">
                            <span>#</span>
                            <input type="text" class="alloc-receipt-input" data-cid="${o.id}" placeholder="Receipt #" value="${esc(rcptVal)}" autocomplete="off">
                        </span>
                        <label class="alloc-check-label">
                            <input type="checkbox" class="alloc-chk" data-cid="${o.id}" data-so="${esc(o.so)}" data-rem="${o.remaining_amount}" ${shouldCheck ? 'checked' : ''}>
                            <span><strong><code>${esc(o.so)}</code></strong> · ${esc(o.tx_date)} (${ageDays(o.tx_date)}d)</span>
                        </label>
                    </span>
                    <strong style="white-space:nowrap;">${fmt(alloc)} / ${fmt(o.remaining_amount)} EGP</strong>
                </div>
            `;
        }).join('');

        updateOverpayHint(tech, cashAmount, chkCredit.checked);
        checkDuplicateReceipts();
    }

    function openEntryModal(type, editRow = null, presetTech = null, presetAmt = null) {
        document.getElementById('entryId').value = editRow ? editRow.id : '';
        document.getElementById('entryType').value = type;
        const dir = type === 'handover' ? 'in' : 'out';
        document.getElementById('entryDirection').value = dir;

        const titles = {
            handover: state.isAccountant ? '▲ Receive Cash from Technician (Main Branch)' : '▲ Record Cash IN (Handover)',
            payout: '▼ Record Cash OUT (Pay / Spend)',
            branch_transfer: '⇄ Send Cash to Main Branch Accountant',
            safe_transfer: '🏦 Deposit Cash to Company Safe (Treasury)',
            credit_return: '↩ Return Overpayment Credit to Technician'
        };
        document.getElementById('entryModalTitle').textContent = editRow
            ? `Edit Draft (${dir === 'in' ? '▲ IN' : '▼ OUT'})`
            : (titles[type] || 'Record Money Flow');

        document.getElementById('btnSaveEntry').className = `btn ${dir === 'in' ? 'btn-in' : 'btn-out'}`;
        document.getElementById('btnSaveEntry').textContent = editRow ? 'Update Draft' : 'Save as Draft';

        document.getElementById('wrapTechSelect').style.display = (type === 'handover' || type === 'credit_return') ? 'flex' : 'none';
        document.getElementById('lblEntryPerson').textContent = type === 'credit_return' ? 'Return Credit To Technician' : 'From Technician / Staff';
        document.getElementById('wrapAllocations').style.display = type === 'handover' ? 'flex' : 'none';
        document.getElementById('wrapApplyCredit').style.display = 'none';
        document.getElementById('wrapOutFields').style.display = type === 'payout' ? 'grid' : 'none';
        document.getElementById('wrapTargetAccountant').style.display = type === 'branch_transfer' ? 'flex' : 'none';

        if (type === 'branch_transfer') {
            const targetSel = document.getElementById('entryTargetAccountant');
            const opts = ['<option value="main_branch">Main Branch (Any Accountant)</option>']
                .concat(state.accountantUsers.map(u => `<option value="${esc(u)}">${esc(u)} (Accountant)</option>`));
            targetSel.innerHTML = opts.join('');
            if (editRow && editRow.counterparty_username) targetSel.value = editRow.counterparty_username;
        }

        if (type === 'handover' || type === 'credit_return') {
            const sel = document.getElementById('entryPerson');
            const techSet = new Set([
                ...activeUnsettledList().map(u => String(u.person_username || '').toLowerCase()),
                ...state.credits.filter(c => Number(c.credit_balance) > 0).map(c => String(c.person_username || '').toLowerCase())
            ]);
            if (presetTech) techSet.add(String(presetTech).toLowerCase());
            if (editRow && editRow.person_username) techSet.add(String(editRow.person_username).toLowerCase());
            const techs = [...techSet].filter(Boolean).sort();
            sel.innerHTML = techs.map(t => `<option value="${esc(t)}">${esc(t)}</option>`).join('');
            if (presetTech) sel.value = String(presetTech).toLowerCase();
            else if (editRow) sel.value = String(editRow.person_username || '').toLowerCase();
        }

        document.getElementById('entryAmount').value = editRow ? editRow.amount : (presetAmt != null ? presetAmt : '');
        document.getElementById('entryMethod').value = editRow ? editRow.payment_method : 'cash';
        document.getElementById('entryRecipient').value = editRow ? editRow.recipient_name : '';
        document.getElementById('entryCategory').value = editRow ? (editRow.category || 'driver') : 'driver';
        document.getElementById('entryComment').value = editRow ? editRow.comment : (type === 'credit_return' ? 'Change / overpayment returned to technician' : '');
        document.getElementById('chkApplyCredit').checked = editRow ? Number(editRow.credit_applied || 0) > 0 : false;

        if (type === 'handover') {
            populateAllocations(
                document.getElementById('entryPerson').value,
                editRow ? editRow.amount : (presetAmt || 0),
                editRow ? editRow.draft_allocations : null
            );
        }

        document.getElementById('entryModal').classList.add('open');
    }

    function switchView(name) {
        document.querySelectorAll('.tab-btn').forEach(b => b.classList.toggle('active', b.dataset.view === name));
        document.querySelectorAll('.view-section').forEach(s => s.classList.toggle('active', s.id === `view-${name}`));
    }

    // ==================== BREAKDOWN MODALS (ALL 9 CARDS) ====================
    const balanceModal = document.getElementById('balanceModal');
    const closeBalanceModal = () => balanceModal.classList.remove('open');
    document.getElementById('btnCloseBalanceModal').addEventListener('click', closeBalanceModal);
    document.getElementById('btnDoneBalanceModal').addEventListener('click', closeBalanceModal);
    balanceModal.addEventListener('click', (e) => { if (e.target === balanceModal) closeBalanceModal(); });

    function openBreakdown(kind) {
        const titleEl = document.getElementById('balanceModalTitle');
        const subEl = document.getElementById('balanceModalSub');
        const bodyEl = document.getElementById('balanceModalBody');
        const txs = activeTxList();

        if (kind === 'techs') {
            const rows = activeUnsettledList().filter(u => u.payment_method === 'cash');
            const total = rows.reduce((s, r) => s + Number(r.remaining_amount || 0), 0);
            const totCredit = totalTechCredits();
            titleEl.textContent = '🛠️ Held by Technicians — Order Breakdown';
            subEl.textContent = `${rows.length} unsettled cash order(s) · Total credit owed to techs: ${fmt(totCredit)} EGP`;
            bodyEl.innerHTML = `
                <div class="breakdown-summary-bar"><span style="font-size:12px; color:var(--text-muted);">SO, technician, date/age, remaining amount &amp; comment</span><strong style="font-size:18px; color:var(--warn);">${fmt(total)} EGP</strong></div>
                <div class="breakdown-table-wrap"><table class="breakdown-table">
                    <thead><tr><th>SO</th><th>Technician</th><th>Date / Age</th><th>Remaining</th><th>Comment</th><th>Action</th></tr></thead>
                    <tbody>${rows.map(o => {
                        const age = ageDays(o.tx_date);
                        const cls = age > 7 ? 'danger' : age > 3 ? 'warn' : 'ok';
                        return `<tr class="row-in"><td><code>${esc(o.so)}</code></td><td><strong>${esc(o.person_username)}</strong></td><td>${esc(o.tx_date)} <span class="aging-badge ${cls}">${age}d</span></td><td><span class="amt in">${fmt(o.remaining_amount)} EGP</span></td><td>${esc(o.comment || '')}</td><td><button type="button" class="btn btn-in" style="padding:3px 8px; font-size:11px;" data-bd-col="${esc(o.person_username)}">Collect</button></td></tr>`;
                    }).join('') || '<tr><td colspan="6" class="empty-state">All settled.</td></tr>'}</tbody>
                    <tfoot><tr><td colspan="3">Total Held by Technicians</td><td style="color:var(--warn);">${fmt(total)} EGP</td><td colspan="2">${rows.length} SO(s)</td></tr></tfoot>
                </table></div>`;
            bodyEl.querySelectorAll('[data-bd-col]').forEach(b => b.addEventListener('click', () => { closeBalanceModal(); openEntryModal('handover', null, b.dataset.bdCol); }));
        } else if (kind === 'coords') {
            const { coordCash, coordMap, coordRows } = computeBalances();
            titleEl.textContent = '🧑‍💼 Held by Coordinators — Cash Breakdown';
            subEl.textContent = 'Committed cash received from techs minus payouts, verified branch transfers & Safe deposits';
            bodyEl.innerHTML = `
                <div class="kpi-grid" style="grid-template-columns:repeat(auto-fit, minmax(170px,1fr));">${Object.entries(coordMap).map(([n, a]) => `<div class="kpi-card"><div class="kpi-title">${esc(n)}</div><div class="kpi-value" style="font-size:19px;">${fmt(a)} EGP</div></div>`).join('')}</div>
                <div class="breakdown-table-wrap"><table class="breakdown-table">
                    <thead><tr><th>Flow</th><th>Coordinator</th><th>Date</th><th>From / To</th><th>SO / Ref</th><th>Amount</th><th>Comment</th></tr></thead>
                    <tbody>${coordRows.map(r => `<tr class="${r.dir === 'in' ? 'row-in' : 'row-out'}"><td><span class="dir-badge ${r.dir}">${r.dir === 'in' ? '▲ IN' : '▼ OUT'}</span></td><td><strong>${esc(r.holder)}</strong></td><td>${esc(r.date)}</td><td>${esc(r.from)}</td><td><code>${esc(r.ref || '—')}</code></td><td><span class="amt ${r.dir}">${r.dir === 'in' ? '+' : ''}${fmt(r.amount)} EGP</span></td><td>${esc(r.comment || '')}</td></tr>`).join('') || '<tr><td colspan="7" class="empty-state">No committed coordinator holdings yet.</td></tr>'}</tbody>
                    <tfoot><tr><td colspan="5">Total Held by Coordinators</td><td>${fmt(coordCash)} EGP</td><td>${coordRows.length} row(s)</td></tr></tfoot>
                </table></div>`;
        } else if (kind === 'safe') {
            const { safeBal, acctMap, safeRows } = computeBalances();
            titleEl.textContent = '🏦 Company Treasury (Accountants / Safe) — Breakdown';
            subEl.textContent = 'Cash received by accountants + verified Visa/bank transfers (minus accountant payouts)';
            const acctCards = Object.entries(acctMap).map(([n, a]) => `<div class="kpi-card is-info"><div class="kpi-title">${esc(n)}</div><div class="kpi-value" style="font-size:19px;">${fmt(a)} EGP</div></div>`).join('');
            bodyEl.innerHTML = `
                <div class="breakdown-summary-bar"><span style="font-size:12px; color:var(--text-muted);">Total Company Treasury</span><strong style="font-size:18px; color:var(--in);">${fmt(safeBal)} EGP</strong></div>
                ${acctCards ? `<div class="kpi-grid" style="grid-template-columns:repeat(auto-fit, minmax(170px,1fr)); margin-bottom:10px;">${acctCards}</div>` : ''}
                <div class="breakdown-table-wrap"><table class="breakdown-table">
                    <thead><tr><th>Flow</th><th>Date</th><th>Method</th><th>Source</th><th>Ref</th><th>Amount</th><th>Comment</th></tr></thead>
                    <tbody>${safeRows.map(r => `<tr class="${r.dir === 'out' ? 'row-out' : 'row-in'}"><td><span class="dir-badge ${r.dir === 'out' ? 'out' : 'in'}">${r.dir === 'out' ? '▼ OUT' : '▲ IN'}</span></td><td>${esc(r.date)}</td><td>${methodBadge(r.method)}</td><td><strong>${esc(r.source)}</strong></td><td><code>${esc(r.ref || '—')}</code></td><td><span class="amt ${r.dir === 'out' ? 'out' : 'in'}">${r.dir === 'out' ? '' : '+'}${fmt(r.amount)} EGP</span></td><td>${esc(r.comment || '')}</td></tr>`).join('') || '<tr><td colspan="7" class="empty-state">No treasury entries yet.</td></tr>'}</tbody>
                    <tfoot><tr><td colspan="5">Total Treasury Balance</td><td style="color:var(--in);">${fmt(safeBal)} EGP</td><td>${safeRows.length} row(s)</td></tr></tfoot>
                </table></div>`;
        } else if (kind.startsWith('flow_')) {
            if (kind === 'flow_verified' || kind === 'flow_pending') {
                const st = kind === 'flow_verified' ? 'verified' : 'pending_verification';
                const rows = txs.filter(t => t.entry_type === 'collection' && t.payment_method !== 'cash' && t.verification_status === st);
                const total = rows.reduce((s, r) => s + Number(r.amount || 0), 0);
                titleEl.textContent = st === 'verified' ? '💳 Verified Visa / Transfers' : '⏳ Pending Transfers';
                subEl.textContent = `${rows.length} record(s)`;
                bodyEl.innerHTML = `<div class="breakdown-table-wrap"><table class="breakdown-table"><thead><tr><th>SO</th><th>Tech</th><th>Date</th><th>Method</th><th>Amount</th><th>Comment</th></tr></thead><tbody>${rows.map(t => `<tr class="row-in"><td><code>${esc(t.so)}</code></td><td>${esc(t.person_username)}</td><td>${esc(t.tx_date)}</td><td>${methodBadge(t.payment_method)}</td><td><span class="amt in">+${fmt(t.amount)} EGP</span></td><td>${esc(t.comment || '')}</td></tr>`).join('') || '<tr><td colspan="6" class="empty-state">None found.</td></tr>'}</tbody><tfoot><tr><td colspan="4">Total</td><td>${fmt(total)} EGP</td><td>${rows.length} row(s)</td></tr></tfoot></table></div>`;
            } else {
                const scoped = txs.filter(t => t.entry_type !== 'collection' && matchesRange(t.tx_date, state.range));
                const rows = kind === 'flow_in' ? scoped.filter(r => r.direction === 'in') : kind === 'flow_out' ? scoped.filter(r => r.direction === 'out') : scoped;
                const sumIn = rows.filter(r => r.direction === 'in').reduce((s, r) => s + Number(r.amount || 0), 0);
                const sumOut = rows.filter(r => r.direction === 'out').reduce((s, r) => s + Number(r.amount || 0), 0);
                const net = sumIn - sumOut;
                titleEl.textContent = kind === 'flow_in' ? '▲ Total Cash IN' : kind === 'flow_out' ? '▼ Total Cash OUT' : '⇄ Net Cash Flow';
                subEl.textContent = `${document.getElementById('flowScopeLabel').textContent} · ${rows.length} row(s)`;
                bodyEl.innerHTML = `<div class="breakdown-table-wrap"><table class="breakdown-table"><thead><tr><th>Flow</th><th>Date</th><th>Method</th><th>Person / Recipient</th><th>Amount</th><th>Status</th><th>Comment</th></tr></thead><tbody>${rows.map(r => `<tr class="${r.direction === 'in' ? 'row-in' : 'row-out'}"><td><span class="dir-badge ${r.direction}">${r.direction === 'in' ? '▲ IN' : '▼ OUT'}</span></td><td>${esc(r.tx_date)}</td><td>${methodBadge(r.payment_method)}</td><td>${esc(r.recipient_name || r.person_username || r.counterparty_username)}</td><td><span class="amt ${r.direction}">${r.direction === 'in' ? '+' : '-'}${fmt(r.amount)} EGP</span></td><td>${r.commit_status}</td><td>${esc(r.comment || '')}</td></tr>`).join('') || '<tr><td colspan="7" class="empty-state">No records in this range.</td></tr>'}</tbody><tfoot><tr><td colspan="4">Total</td><td>${kind === 'flow_in' ? `+${fmt(sumIn)}` : kind === 'flow_out' ? `-${fmt(sumOut)}` : `${net > 0 ? '+' : ''}${fmt(net)}`} EGP</td><td colspan="2">${rows.length} row(s)</td></tr></tfoot></table></div>`;
            }
        }
        balanceModal.classList.add('open');
    }

    // ==================== EVENT WIRING ====================
    document.getElementById('mainTabs').addEventListener('click', (e) => {
        const b = e.target.closest('.tab-btn');
        if (b) switchView(b.dataset.view);
    });
    document.getElementById('galleryGrid').addEventListener('click', (e) => {
        const c = e.target.closest('[data-open-view]');
        if (c) switchView(c.dataset.openView);
    });
    document.querySelectorAll('.spotlight-card').forEach(card => {
        card.addEventListener('pointermove', (e) => {
            const r = card.getBoundingClientRect();
            card.style.setProperty('--mx', `${e.clientX - r.left}px`);
            card.style.setProperty('--my', `${e.clientY - r.top}px`);
        });
    });

    document.getElementById('btnToggleTheme').addEventListener('click', (e) => {
        const next = document.body.getAttribute('data-mode') === 'dark' ? 'light' : 'dark';
        document.body.setAttribute('data-mode', next);
        e.currentTarget.textContent = next === 'dark' ? '☀️ Light Mode' : '🌙 Dark Mode';
    });
    document.getElementById('chkIncludeTest').addEventListener('change', (e) => {
        state.includeTest = e.target.checked;
        renderAll();
    });
    document.getElementById('btnRefreshAll').addEventListener('click', loadData);
    document.getElementById('datePills').addEventListener('click', (e) => {
        const p = e.target.closest('.date-pill');
        if (!p) return;
        document.querySelectorAll('.date-pill').forEach(x => x.classList.toggle('active', x === p));
        state.range = p.dataset.range;
        renderAll();
    });
    ['filterDirection', 'filterCommit', 'filterSearch'].forEach(id => document.getElementById(id).addEventListener('input', renderLedger));

    document.getElementById('btnAddIn').addEventListener('click', () => openEntryModal('handover'));
    document.getElementById('btnAddOut').addEventListener('click', () => openEntryModal('payout'));
    document.getElementById('btnBranchTransfer').addEventListener('click', () => openEntryModal('branch_transfer'));

    document.getElementById('entryPerson').addEventListener('change', () => {
        if (document.getElementById('entryType').value === 'handover') {
            populateAllocations(document.getElementById('entryPerson').value, document.getElementById('entryAmount').value);
        }
    });
    document.getElementById('entryAmount').addEventListener('input', () => {
        if (document.getElementById('entryType').value === 'handover') {
            populateAllocations(document.getElementById('entryPerson').value, document.getElementById('entryAmount').value);
        }
    });
    document.getElementById('chkApplyCredit').addEventListener('change', () => {
        if (document.getElementById('entryType').value === 'handover') {
            populateAllocations(document.getElementById('entryPerson').value, document.getElementById('entryAmount').value);
        }
    });
    document.getElementById('allocList').addEventListener('change', (e) => {
        if (e.target.classList.contains('alloc-chk')) {
            const tech = document.getElementById('entryPerson').value;
            const cashAmt = document.getElementById('entryAmount').value;
            const applyCr = document.getElementById('chkApplyCredit').checked;
            updateOverpayHint(tech, cashAmt, applyCr);
        }
    });
    document.getElementById('allocList').addEventListener('input', (e) => {
        if (e.target.classList.contains('alloc-receipt-input')) {
            checkDuplicateReceipts();
        }
    });
    document.getElementById('btnAutoFifo').addEventListener('click', () => populateAllocations(document.getElementById('entryPerson').value, document.getElementById('entryAmount').value));

    const closeEntry = () => document.getElementById('entryModal').classList.remove('open');
    document.getElementById('btnCloseEntryModal').addEventListener('click', closeEntry);
    document.getElementById('btnCancelEntry').addEventListener('click', closeEntry);

    document.getElementById('btnSaveEntry').addEventListener('click', async () => {
        const id = document.getElementById('entryId').value;
        const type = document.getElementById('entryType').value;
        const dir = document.getElementById('entryDirection').value;
        const amount = parseFloat(document.getElementById('entryAmount').value);
        const method = document.getElementById('entryMethod').value;
        const comment = document.getElementById('entryComment').value.trim();
        if (!amount || amount <= 0) return toast('Enter a valid amount.');

        const me = meUser();
        const isTest = TODAY < state.goLiveDate;
        const targetAcct = type === 'branch_transfer' ? (document.getElementById('entryTargetAccountant').value || 'main_branch') : '';
        const selectedTech = (type === 'handover' || type === 'credit_return') ? document.getElementById('entryPerson').value : '';
        const creditApplied = (type === 'handover' && document.getElementById('chkApplyCredit').checked)
            ? getTechCreditBalance(selectedTech)
            : 0;

        let draftAllocs = [];
        let soLabel = '';
        if (type === 'handover') {
            let left = amount + creditApplied;
            document.querySelectorAll('.alloc-chk:checked').forEach(c => {
                const take = Math.min(Number(c.dataset.rem), Math.max(0, left));
                if (take > 0) {
                    const rcptInp = document.querySelector(`.alloc-receipt-input[data-cid="${c.dataset.cid}"]`);
                    const receiptNumber = rcptInp ? rcptInp.value.trim() : '';
                    draftAllocs.push({
                        collection_tx_id: Number(c.dataset.cid),
                        allocated_amount: take,
                        so: c.dataset.so || '',
                        receipt_number: receiptNumber
                    });
                    left -= take;
                }
            });
            soLabel = draftAllocs.map(a => a.so).filter(Boolean).join(', ');
        }

        const defaultComments = {
            handover: state.isAccountant ? 'Direct cash handover to Main Branch Accountant' : 'Cash handover received',
            branch_transfer: 'Cash sent to Main Branch Accountant',
            safe_transfer: 'Deposited to Company Safe',
            credit_return: 'Overpayment / change returned to technician',
            payout: 'Company payout'
        };

        const payload = {
            tx_date: TODAY,
            direction: dir,
            entry_type: type,
            payment_method: method,
            person_username: (type === 'handover' || type === 'credit_return') ? selectedTech : me,
            counterparty_username: type === 'safe_transfer' ? 'company_safe' : (type === 'branch_transfer' ? targetAcct : me),
            recipient_name: type === 'payout' ? (document.getElementById('entryRecipient').value.trim() || 'External') : '',
            amount,
            credit_applied: creditApplied,
            draft_allocations: draftAllocs,
            so: soLabel,
            category: type === 'payout' ? document.getElementById('entryCategory').value : type,
            comment: comment || defaultComments[type] || 'Accounting entry',
            verification_status: type === 'branch_transfer' ? 'pending_verification' : 'not_needed',
            commit_status: 'draft',
            is_test: isTest,
            created_by: me
        };

        if (id) {
            const { error } = await sb.from('wallet_transactions').update(payload).eq('id', id).eq('commit_status', 'draft');
            if (error) return toast('Update failed: ' + error.message);
        } else {
            const { error } = await sb.from('wallet_transactions').insert(payload);
            if (error) return toast('Save failed: ' + error.message);
        }

        closeEntry();
        toast('Saved as draft in Supabase (JSONB allocations).');
        await loadData();
    });

    document.getElementById('ledgerBody').addEventListener('click', async (e) => {
        const editId = e.target.dataset.edit;
        const delId = e.target.dataset.del;
        if (editId) {
            const row = state.transactions.find(r => String(r.id) === String(editId));
            if (row) openEntryModal(row.entry_type, row);
        } else if (delId) {
            const { error } = await sb.from('wallet_transactions').delete().eq('id', delId).eq('commit_status', 'draft');
            if (error) return toast('Delete failed: ' + error.message);
            toast('Draft removed.');
            await loadData();
        }
    });

    document.getElementById('staffWalletsGrid').addEventListener('click', (e) => {
        const btn = e.target.closest('[data-collect-tech]');
        if (btn) openEntryModal('handover', null, btn.dataset.collectTech);
        const retBtn = e.target.closest('[data-return-credit]');
        if (retBtn) openEntryModal('credit_return', null, retBtn.dataset.returnCredit, retBtn.dataset.creditAmt);
    });

    // Commit ONLY MY drafts -> permanent lock + insert JSONB draft_allocations
    const closeCommit = () => document.getElementById('commitModal').classList.remove('open');
    document.getElementById('btnCloseCommitModal').addEventListener('click', closeCommit);
    document.getElementById('btnCancelCommit').addEventListener('click', closeCommit);

    document.getElementById('btnCommitDrafts').addEventListener('click', () => {
        const me = meUser();
        const myDrafts = activeTxList().filter(r => r.commit_status === 'draft' && String(r.created_by || '').toLowerCase() === me);
        if (myDrafts.length === 0) return toast('You have no open drafts to lock.');
        const sIn = myDrafts.filter(r => r.direction === 'in').reduce((s, r) => s + Number(r.amount), 0);
        const sOut = myDrafts.filter(r => r.direction === 'out').reduce((s, r) => s + Number(r.amount), 0);
        document.getElementById('commitSummaryBody').innerHTML = `
            <p style="margin:0 0 10px; font-size:12px; color:var(--text-muted);">Only <strong>${esc(me)}'s</strong> draft rows will be locked. Other coordinators' drafts remain untouched.</p>
            <div class="kpi-grid" style="grid-template-columns:1fr 1fr;">
                <div class="kpi-card is-in"><div class="kpi-title">IN</div><div class="kpi-value" style="font-size:20px;">+${fmt(sIn)} EGP</div></div>
                <div class="kpi-card is-out"><div class="kpi-title">OUT</div><div class="kpi-value" style="font-size:20px;">-${fmt(sOut)} EGP</div></div>
            </div>
            <div style="margin-top:10px; padding:10px 12px; border-radius:10px; background:var(--warn-bg); border:1px solid rgba(245,158,11,0.4); color:var(--warn); font-size:12px;">
                ⚠️ Locking <strong>${myDrafts.length}</strong> of your record(s) permanently to Supabase. Committed real rows cannot be edited or deleted.
            </div>
        `;
        document.getElementById('commitModal').classList.add('open');
    });

    document.getElementById('btnConfirmCommit').addEventListener('click', async () => {
        const me = meUser();
        const myDrafts = activeTxList().filter(r => r.commit_status === 'draft' && String(r.created_by || '').toLowerCase() === me);
        if (myDrafts.length === 0) return closeCommit();

        const batchId = `B_${Date.now()}`;
        const ids = myDrafts.map(d => d.id);
        const { error } = await sb.from('wallet_transactions')
            .update({ commit_status: 'committed', batch_id: batchId, committed_at: new Date().toISOString(), committed_by: me })
            .in('id', ids)
            .eq('commit_status', 'draft')
            .eq('created_by', me);
        if (error) return toast('Commit failed: ' + error.message);

        // Insert SO allocations straight from each row's JSONB draft_allocations column
        const allocRows = [];
        myDrafts.forEach(d => {
            const list = Array.isArray(d.draft_allocations) ? d.draft_allocations : [];
            list.forEach(a => {
                if (a && a.collection_tx_id && Number(a.allocated_amount) > 0) {
                    const rcpt = String(a.receipt_number || '').trim();
                    allocRows.push({
                        settlement_tx_id: d.id,
                        collection_tx_id: Number(a.collection_tx_id),
                        allocated_amount: Number(a.allocated_amount),
                        receipt_number: rcpt || null
                    });
                }
            });
        });
        if (allocRows.length > 0) {
            const { error: aErr } = await sb.from('wallet_settlement_allocations').insert(allocRows);
            if (aErr) toast('Warning: allocations error — ' + aErr.message);
        }

        closeCommit();
        toast(`🔒 Locked ${ids.length} of your record(s) (${batchId}).`);
        await loadData();
    });

    // Branch Handovers (Coordinator -> Accountant Receive / Reject)
    document.getElementById('branchHandoversGrid').addEventListener('click', async (e) => {
        const vId = e.target.dataset.verifyBranch;
        const rId = e.target.dataset.rejectBranch;
        const me = meUser();
        if (vId) {
            const { error } = await sb.from('wallet_transactions')
                .update({ verification_status: 'verified', counterparty_username: me })
                .eq('id', vId)
                .eq('entry_type', 'branch_transfer');
            if (error) return toast('Receive failed: ' + error.message);
            toast('✓ Branch cash received directly into Company Treasury.');
            await loadData();
        } else if (rId) {
            const { error } = await sb.from('wallet_transactions')
                .update({ verification_status: 'rejected', counterparty_username: me })
                .eq('id', rId)
                .eq('entry_type', 'branch_transfer');
            if (error) return toast('Reject failed: ' + error.message);
            toast('Branch handover rejected.');
            await loadData();
        }
    });

    // Visa / Transfers actions
    document.getElementById('transfersGrid').addEventListener('click', async (e) => {
        const vId = e.target.dataset.verifyTr;
        const rId = e.target.dataset.rejectTr;
        const imgEl = e.target.closest('[data-open-img]');
        if (vId) {
            const { error } = await sb.from('wallet_transactions').update({ verification_status: 'verified' }).eq('id', vId);
            if (error) return toast('Verify failed: ' + error.message);
            toast('Transfer verified!');
            await loadData();
        } else if (rId) {
            const { error } = await sb.from('wallet_transactions').update({ verification_status: 'rejected' }).eq('id', rId);
            if (error) return toast('Reject failed: ' + error.message);
            toast('Transfer marked rejected.');
            await loadData();
        } else if (imgEl) {
            document.getElementById('receiptModalTitle').textContent = `Receipt · SO ${imgEl.dataset.imgSo}`;
            document.getElementById('receiptModalBody').innerHTML = `<img src="${esc(imgEl.dataset.openImg)}" alt="Transfer receipt" style="width:100%; border-radius:10px; border:1px solid var(--border);">`;
            document.getElementById('receiptModal').classList.add('open');
        }
    });

    const closeReceipt = () => document.getElementById('receiptModal').classList.remove('open');
    document.getElementById('btnCloseReceiptModal').addEventListener('click', closeReceipt);
    document.getElementById('btnDoneReceiptModal').addEventListener('click', closeReceipt);

    // Export Excel Modal (Start/End Date, Locked Only, 1 SO per row + Receipt # + TxID)
    const exportModal = document.getElementById('exportExcelModal');
    const closeExportModal = () => exportModal.classList.remove('open');
    document.getElementById('btnCloseExportModal').addEventListener('click', closeExportModal);
    document.getElementById('btnCancelExport').addEventListener('click', closeExportModal);
    exportModal.addEventListener('click', (e) => { if (e.target === exportModal) closeExportModal(); });

    document.getElementById('btnExportExcel').addEventListener('click', () => {
        if (!window.XLSX) return toast('Excel library not loaded.');
        document.getElementById('exportStartDate').value = MONTH_START;
        document.getElementById('exportEndDate').value = TODAY;
        document.getElementById('exportStatusMsg').textContent = '';
        exportModal.classList.add('open');
    });

    async function fetchCommittedRangeForExport(startDate, endDate) {
        const PAGE = 1000;
        let from = 0;
        const all = [];
        while (true) {
            let q = sb.from('wallet_transactions')
                .select('id, tx_date, direction, entry_type, payment_method, person_username, counterparty_username, recipient_name, amount, credit_applied, draft_allocations, so, category, comment, verification_status, commit_status, is_test, created_by')
                .eq('commit_status', 'committed')
                .gte('tx_date', startDate)
                .lte('tx_date', endDate)
                .order('tx_date', { ascending: true })
                .order('id', { ascending: true })
                .range(from, from + PAGE - 1);
            if (!state.includeTest) {
                q = q.eq('is_test', false).gte('tx_date', state.goLiveDate);
            }
            const { data, error } = await q;
            if (error) throw error;
            if (!data || data.length === 0) break;
            all.push(...data);
            if (data.length < PAGE) break;
            from += PAGE;
        }
        return all;
    }

    async function fetchAllocationsBySettlementIds(ids) {
        const out = [];
        const CHUNK = 150;
        for (let i = 0; i < ids.length; i += CHUNK) {
            const slice = ids.slice(i, i + CHUNK);
            const { data, error } = await sb.from('wallet_settlement_allocations')
                .select('settlement_tx_id, collection_tx_id, allocated_amount, receipt_number')
                .in('settlement_tx_id', slice);
            if (error) throw error;
            if (data) out.push(...data);
        }
        return out;
    }

    async function fetchSoMapByCollectionIds(cids) {
        const map = new Map();
        const CHUNK = 150;
        for (let i = 0; i < cids.length; i += CHUNK) {
            const slice = cids.slice(i, i + CHUNK);
            const { data, error } = await sb.from('wallet_transactions')
                .select('id, so')
                .in('id', slice);
            if (error) throw error;
            (data || []).forEach(r => map.set(Number(r.id), r.so || ''));
        }
        return map;
    }

    document.getElementById('btnConfirmExportExcel').addEventListener('click', async () => {
        const startDate = document.getElementById('exportStartDate').value;
        const endDate = document.getElementById('exportEndDate').value;
        const statusEl = document.getElementById('exportStatusMsg');
        const btn = document.getElementById('btnConfirmExportExcel');
        if (!startDate || !endDate) return toast('Select both Start and End dates.');
        if (startDate > endDate) return toast('Start Date cannot be after End Date.');

        btn.disabled = true;
        statusEl.textContent = 'Fetching locked transactions from Supabase...';
        try {
            const txs = await fetchCommittedRangeForExport(startDate, endDate);
            if (txs.length === 0) {
                statusEl.textContent = 'No locked transactions found in this date range.';
                btn.disabled = false;
                return;
            }

            const handoverIds = txs.filter(t => t.entry_type === 'handover').map(t => t.id);
            statusEl.textContent = `Expanding ${handoverIds.length} handover(s) into 1 row per SO...`;
            const allocs = handoverIds.length > 0 ? await fetchAllocationsBySettlementIds(handoverIds) : [];
            const allocBySettlement = new Map();
            const collectionIds = new Set();
            allocs.forEach(a => {
                const sid = Number(a.settlement_tx_id);
                if (!allocBySettlement.has(sid)) allocBySettlement.set(sid, []);
                allocBySettlement.get(sid).push(a);
                collectionIds.add(Number(a.collection_tx_id));
            });
            const soMap = collectionIds.size > 0 ? await fetchSoMapByCollectionIds([...collectionIds]) : new Map();

            const rows = [];
            txs.forEach(t => {
                const base = {
                    TxID: t.id,
                    Date: t.tx_date,
                    Flow: String(t.direction || '').toUpperCase(),
                    Type: t.entry_type,
                    Method: t.payment_method,
                    Person: t.person_username,
                    Counterparty: t.counterparty_username,
                    Recipient: t.recipient_name
                };
                if (t.entry_type === 'handover') {
                    const dbAllocs = allocBySettlement.get(Number(t.id)) || [];
                    const draftList = Array.isArray(t.draft_allocations) ? t.draft_allocations : [];
                    const draftByCid = new Map(draftList.map(d => [Number(d.collection_tx_id), d]));

                    if (dbAllocs.length > 0) {
                        let sumAlloc = 0;
                        dbAllocs.forEach(a => {
                            const cid = Number(a.collection_tx_id);
                            const amt = Number(a.allocated_amount || 0);
                            sumAlloc += amt;
                            const fallback = draftByCid.get(cid);
                            rows.push({
                                ...base,
                                SO: soMap.get(cid) || (fallback ? fallback.so : '') || '',
                                ReceiptNo: a.receipt_number || (fallback ? fallback.receipt_number : '') || '',
                                Amount: amt,
                                CreditApplied: 0,
                                Status: t.commit_status,
                                Verification: t.verification_status,
                                CreatedBy: t.created_by,
                                Test: t.is_test ? 'YES' : 'NO',
                                Comment: t.comment
                            });
                        });
                        const totalTendered = Number(t.amount || 0) + Number(t.credit_applied || 0);
                        const remainder = Math.round((totalTendered - sumAlloc) * 100) / 100;
                        if (remainder > 0.009) {
                            rows.push({
                                ...base,
                                Type: 'handover_overpayment_credit',
                                SO: 'CREDIT',
                                ReceiptNo: '',
                                Amount: remainder,
                                CreditApplied: Number(t.credit_applied || 0),
                                Status: t.commit_status,
                                Verification: t.verification_status,
                                CreatedBy: t.created_by,
                                Test: t.is_test ? 'YES' : 'NO',
                                Comment: `Overpayment / credit remainder — ${t.comment || ''}`
                            });
                        }
                        return;
                    }
                }
                rows.push({
                    ...base,
                    SO: t.so,
                    ReceiptNo: '',
                    Amount: Number(t.amount || 0),
                    CreditApplied: Number(t.credit_applied || 0),
                    Status: t.commit_status,
                    Verification: t.verification_status,
                    CreatedBy: t.created_by,
                    Test: t.is_test ? 'YES' : 'NO',
                    Comment: t.comment
                });
            });

            const ws = window.XLSX.utils.json_to_sheet(rows);
            const wb = window.XLSX.utils.book_new();
            window.XLSX.utils.book_append_sheet(wb, ws, 'Accounting_Ledger');
            window.XLSX.writeFile(wb, `KE_Accounting_${startDate}_to_${endDate}.xlsx`);
            closeExportModal();
            toast(`Exported ${rows.length} row(s) (${startDate} → ${endDate}).`);
        } catch (err) {
            statusEl.textContent = 'Export failed: ' + (err.message || err);
        } finally {
            btn.disabled = false;
        }
    });

    // Wire all clickable KPI cards
    [
        ['cardFlowIn', 'flow_in'], ['cardFlowOut', 'flow_out'], ['cardFlowNet', 'flow_net'],
        ['cardFlowVerified', 'flow_verified'], ['cardFlowPending', 'flow_pending'],
        ['cardBalTechs', 'techs'], ['cardBalCoords', 'coords'], ['cardBalSafe', 'safe']
    ].forEach(([id, kind]) => {
        const el = document.getElementById(id);
        if (!el) return;
        el.addEventListener('click', () => openBreakdown(kind));
        el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openBreakdown(kind); } });
    });

    bootstrap();
})();
