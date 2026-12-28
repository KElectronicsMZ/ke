/* ============================================================================
   KE Accounting Portal — Live Supabase Engine
   Strict Auth + per-person profiles.wallet_permissions guard.
   Uses wallet_transactions, wallet_settlement_allocations, and
   wallet_unsettled_collections_view.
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
        toast._t = setTimeout(() => el.classList.remove('show'), 3000);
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
        perms: {},
        goLiveDate: '2027-01-01',
        includeTest: true,
        range: 'today',
        transactions: [],
        unsettled: [],
        pendingDraftAllocs: JSON.parse(localStorage.getItem('ke_acct_draft_allocs') || '{}')
    };

    function saveDraftAllocs() {
        localStorage.setItem('ke_acct_draft_allocs', JSON.stringify(state.pendingDraftAllocs));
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

            const isAdmin = String(profile.role || '').toLowerCase().includes('admin');
            const wp = profile.wallet_permissions || {};
            if (!isAdmin && wp.can_open_accounting !== true) {
                titleEl.textContent = 'Access Denied';
                msgEl.textContent = 'You do not have Accounting portal access. Ask an Admin to enable it in Settings.';
                actionsEl.style.display = 'block';
                return;
            }

            state.user = profile;
            state.perms = isAdmin ? {
                can_open_accounting: true,
                gallery_cash_collection: true,
                gallery_payroll_advances: true,
                gallery_bank_closing: true,
                can_view_all_wallets: true,
                can_record_in: true,
                can_record_out: true,
                can_verify_transfers: true,
                can_transfer_safe: true,
                can_commit_ledger: true,
                can_export_reports: true
            } : wp;

            document.getElementById('acctUserLabel').textContent = `${profile.username} (${profile.role}) · Live Supabase`;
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
            tab.style.display = state.perms[tab.dataset.aclTab] ? 'inline-flex' : 'none';
        });
        document.getElementById('btnAddIn').disabled = !state.perms.can_record_in;
        document.getElementById('btnAddOut').disabled = !state.perms.can_record_out;
        document.getElementById('btnSafeTransfer').disabled = !state.perms.can_transfer_safe;
        document.getElementById('btnExportExcel').style.display = state.perms.can_export_reports ? 'inline-flex' : 'none';
    }

    async function loadData() {
        const [setRes, txRes, unsRes] = await Promise.all([
            sb.from('system_settings').select('wallet_go_live_date').eq('id', 1).maybeSingle(),
            sb.from('wallet_transactions')
                .select('id, tx_date, direction, entry_type, payment_method, person_username, counterparty_username, recipient_name, amount, so, category, comment, attachment_url, verification_status, commit_status, is_test, batch_id, created_by')
                .order('id', { ascending: false })
                .limit(500),
            sb.from('wallet_unsettled_collections_view')
                .select('id, tx_date, person_username, so, amount, remaining_amount, payment_method, attachment_url, verification_status, comment, is_test')
                .gt('remaining_amount', 0)
                .order('tx_date', { ascending: true })
        ]);

        if (setRes.data && setRes.data.wallet_go_live_date) {
            state.goLiveDate = setRes.data.wallet_go_live_date;
            document.getElementById('goLiveBadge').textContent = `Go-Live: ${state.goLiveDate}`;
        }
        if (txRes.error) toast('Ledger error: ' + txRes.error.message);
        if (unsRes.error) toast('Unsettled view error: ' + unsRes.error.message);

        state.transactions = txRes.data || [];
        state.unsettled = unsRes.data || [];
        renderAll();
    }

    function computeBalances() {
        const txs = activeTxList();
        const uns = activeUnsettledList();

        const techCash = uns.filter(u => u.payment_method === 'cash').reduce((s, u) => s + Number(u.remaining_amount || 0), 0);

        // Coordinator cash = committed cash handovers received - committed cash payouts - committed safe_transfers out
        let coordCash = 0;
        let safeBal = 0;
        const coordMap = {};
        const coordRows = [];
        const safeRows = [];

        txs.filter(t => t.commit_status === 'committed').forEach(t => {
            const amt = Number(t.amount || 0);
            if (t.entry_type === 'handover' && t.payment_method === 'cash') {
                const holder = t.counterparty_username || t.created_by || 'coordinator';
                coordCash += amt;
                coordMap[holder] = (coordMap[holder] || 0) + amt;
                coordRows.push({ dir: 'in', coord: holder, date: t.tx_date, from: t.person_username, ref: t.so, amount: amt, comment: t.comment });
            } else if ((t.entry_type === 'payout' || t.entry_type === 'expense') && t.payment_method === 'cash') {
                const holder = t.counterparty_username || t.created_by || 'coordinator';
                coordCash -= amt;
                coordMap[holder] = (coordMap[holder] || 0) - amt;
                coordRows.push({ dir: 'out', coord: holder, date: t.tx_date, from: t.recipient_name || t.category, ref: t.so || t.category, amount: -amt, comment: t.comment });
            } else if (t.entry_type === 'safe_transfer') {
                const holder = t.person_username || t.created_by || 'coordinator';
                coordCash -= amt;
                coordMap[holder] = (coordMap[holder] || 0) - amt;
                coordRows.push({ dir: 'out', coord: holder, date: t.tx_date, from: 'company_safe', ref: 'SAFE', amount: -amt, comment: t.comment });
                safeBal += amt;
                safeRows.push({ dir: 'in', date: t.tx_date, method: t.payment_method, source: `${holder} → Safe`, ref: 'SAFE', amount: amt, comment: t.comment });
            } else if (t.entry_type === 'collection' && t.payment_method !== 'cash' && t.verification_status === 'verified') {
                safeBal += amt;
                safeRows.push({ dir: 'in', date: t.tx_date, method: t.payment_method, source: `${t.person_username} (${t.payment_method})`, ref: t.so, amount: amt, comment: t.comment });
            }
        });

        return { techCash, coordCash, safeBal, coordMap, coordRows, safeRows };
    }

    function renderSummary() {
        const labels = {
            today: `Today (${TODAY})`,
            yesterday: `Yesterday (${YESTERDAY})`,
            week: `This Week (${WEEK_START} → ${TODAY})`,
            month: `This Month (${MONTH_START} → ${TODAY})`
        };
        document.getElementById('flowScopeLabel').textContent = labels[state.range];

        const txs = activeTxList();
        const flowRows = txs.filter(t => t.entry_type !== 'collection' && matchesRange(t.tx_date, state.range));
        const inRows = flowRows.filter(r => r.direction === 'in');
        const outRows = flowRows.filter(r => r.direction === 'out');
        const sumIn = inRows.reduce((s, r) => s + Number(r.amount || 0), 0);
        const sumOut = outRows.reduce((s, r) => s + Number(r.amount || 0), 0);
        const net = sumIn - sumOut;

        const verifiedTr = txs.filter(t => t.entry_type === 'collection' && t.payment_method !== 'cash' && t.verification_status === 'verified');
        const pendingTr = txs.filter(t => t.entry_type === 'collection' && t.payment_method !== 'cash' && t.verification_status === 'pending_verification');

        animateNumber(document.getElementById('kpiTotalIn'), sumIn, '+', ' EGP');
        document.getElementById('kpiCountIn').textContent = `${inRows.length} record(s)`;
        animateNumber(document.getElementById('kpiTotalOut'), sumOut, '-', ' EGP');
        document.getElementById('kpiCountOut').textContent = `${outRows.length} record(s)`;
        animateNumber(document.getElementById('kpiNetFlow'), net, net > 0 ? '+' : '', ' EGP');
        animateNumber(document.getElementById('kpiVerifiedTransfers'), verifiedTr.reduce((s, t) => s + Number(t.amount || 0), 0), '', ' EGP');
        document.getElementById('kpiVerifiedCount').textContent = `${verifiedTr.length} verified`;
        animateNumber(document.getElementById('kpiPendingTransfers'), pendingTr.reduce((s, t) => s + Number(t.amount || 0), 0), '', ' EGP');
        document.getElementById('kpiPendingCount').textContent = `${pendingTr.length} awaiting`;

        const { techCash, coordCash, safeBal } = computeBalances();
        const overdue = activeUnsettledList().filter(u => u.payment_method === 'cash' && ageDays(u.tx_date) > 3).length;
        animateNumber(document.getElementById('balTechs'), techCash, '', ' EGP');
        document.getElementById('balTechsFoot').textContent = `${overdue} order(s) older than 3 days`;
        animateNumber(document.getElementById('balCoords'), coordCash, '', ' EGP');
        animateNumber(document.getElementById('balSafe'), safeBal, '', ' EGP');

        const drafts = txs.filter(t => t.commit_status === 'draft');
        document.getElementById('draftBannerBadge').textContent = `${drafts.length} Draft Row${drafts.length === 1 ? '' : 's'} Open`;
        document.getElementById('tabDraftCount').textContent = drafts.length;
        document.getElementById('tabTransferCount').textContent = pendingTr.length;
        document.getElementById('btnCommitDrafts').disabled = !state.perms.can_commit_ledger || drafts.length === 0;
    }

    function renderLedger() {
        const dirF = document.getElementById('filterDirection').value;
        const comF = document.getElementById('filterCommit').value;
        const q = document.getElementById('filterSearch').value.trim().toLowerCase();

        const rows = activeTxList().filter(r => {
            if (r.entry_type === 'collection') return false;
            if (!matchesRange(r.tx_date, state.range) && r.commit_status !== 'draft') return false;
            if (dirF !== 'all' && r.direction !== dirF) return false;
            if (comF !== 'all' && r.commit_status !== comF) return false;
            if (q) {
                const hay = `${r.person_username} ${r.recipient_name} ${r.so} ${r.category} ${r.comment}`.toLowerCase();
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
            const label = r.recipient_name || r.person_username || r.counterparty_username || '—';
            const canEdit = isDraft && (isIn ? state.perms.can_record_in : state.perms.can_record_out);
            return `
                <tr class="${isIn ? 'row-in' : 'row-out'} ${isDraft ? 'row-draft' : ''}">
                    <td><span class="dir-badge ${isIn ? 'in' : 'out'}">${isIn ? '▲ IN' : '▼ OUT'}</span></td>
                    <td style="white-space:nowrap;">${esc(r.tx_date)} ${r.is_test ? '<span class="status-chip draft">TEST</span>' : ''}</td>
                    <td><span class="amt ${isIn ? 'in' : 'out'}">${isIn ? '+' : '-'}${fmt(r.amount)} EGP</span></td>
                    <td>${methodBadge(r.payment_method)}</td>
                    <td><strong>${esc(label)}</strong></td>
                    <td>${r.so ? `<code>${esc(r.so)}</code>` : `<span style="color:var(--text-soft);">${esc(r.category || r.entry_type)}</span>`}</td>
                    <td style="max-width:250px;">${esc(r.comment)}</td>
                    <td>${isDraft ? '<span class="status-chip draft">📝 Draft</span>' : '<span class="status-chip locked">🔒 Locked</span>'}</td>
                    <td style="white-space:nowrap;">
                        ${canEdit
                            ? `<button type="button" class="btn" style="padding:4px 8px; font-size:11px;" data-edit="${r.id}">Edit</button>
                               <button type="button" class="btn btn-out" style="padding:4px 8px; font-size:11px;" data-del="${r.id}">Del</button>`
                            : '<span style="font-size:11px; color:var(--text-soft);">Immutable</span>'}
                    </td>
                </tr>
            `;
        }).join('');
    }

    function renderWallets() {
        const uns = activeUnsettledList().filter(u => u.payment_method === 'cash');
        const techs = [...new Set(uns.map(u => u.person_username))].sort();
        const grid = document.getElementById('staffWalletsGrid');

        if (techs.length === 0) {
            grid.innerHTML = '<div class="empty-state">No unsettled cash sitting on technician wallets right now.</div>';
            return;
        }
        grid.innerHTML = techs.map(tech => {
            const orders = uns.filter(u => u.person_username === tech);
            const total = orders.reduce((s, o) => s + Number(o.remaining_amount || 0), 0);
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
                            <div style="font-size:18px; font-weight:800; color:var(--warn);">${fmt(total)} EGP</div>
                            <div style="font-size:10px; color:var(--text-soft);">Cash on hand</div>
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
                        }).join('')}
                    </div>
                    <button type="button" class="btn btn-in" data-collect-tech="${esc(tech)}" ${!state.perms.can_record_in ? 'disabled' : ''}>
                        ▲ Collect Cash from ${esc(tech)}
                    </button>
                </div>
            `;
        }).join('');
    }

    function renderTransfers() {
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
    function populateAllocations(tech, amount) {
        const list = document.getElementById('allocList');
        const orders = activeUnsettledList().filter(u => u.person_username === tech && u.payment_method === 'cash');
        if (orders.length === 0) {
            list.innerHTML = '<div style="font-size:12px; color:var(--text-muted);">No unsettled cash orders for this tech.</div>';
            return;
        }
        let left = Number(amount) || 0;
        list.innerHTML = orders.map(o => {
            const alloc = Math.min(Number(o.remaining_amount), Math.max(0, left));
            left -= alloc;
            return `
                <label class="alloc-row">
                    <span style="display:flex; align-items:center; gap:7px;">
                        <input type="checkbox" class="alloc-chk" data-cid="${o.id}" data-so="${esc(o.so)}" data-rem="${o.remaining_amount}" ${alloc > 0 ? 'checked' : ''}>
                        <span><strong><code>${esc(o.so)}</code></strong> · ${esc(o.tx_date)} (${ageDays(o.tx_date)}d)</span>
                    </span>
                    <strong>${fmt(alloc)} / ${fmt(o.remaining_amount)} EGP</strong>
                </label>
            `;
        }).join('');
    }

    function openEntryModal(type, editRow = null, presetTech = null) {
        document.getElementById('entryId').value = editRow ? editRow.id : '';
        document.getElementById('entryType').value = type;
        const dir = type === 'handover' ? 'in' : 'out';
        document.getElementById('entryDirection').value = dir;

        document.getElementById('entryModalTitle').textContent = editRow
            ? `Edit Draft (${dir === 'in' ? '▲ IN' : '▼ OUT'})`
            : type === 'handover'
                ? '▲ Record Cash IN (Handover)'
                : type === 'safe_transfer'
                    ? '⇄ Transfer Cash to Company Safe'
                    : '▼ Record Cash OUT (Pay / Spend)';
        document.getElementById('btnSaveEntry').className = `btn ${dir === 'in' ? 'btn-in' : 'btn-out'}`;
        document.getElementById('btnSaveEntry').textContent = editRow ? 'Update Draft' : 'Save as Draft';

        document.getElementById('wrapTechSelect').style.display = type === 'handover' ? 'flex' : 'none';
        document.getElementById('wrapAllocations').style.display = type === 'handover' ? 'flex' : 'none';
        document.getElementById('wrapOutFields').style.display = type === 'payout' ? 'grid' : 'none';

        if (type === 'handover') {
            const sel = document.getElementById('entryPerson');
            const techs = [...new Set(activeUnsettledList().map(u => u.person_username))].sort();
            if (presetTech && !techs.includes(presetTech)) techs.push(presetTech);
            sel.innerHTML = techs.map(t => `<option value="${esc(t)}">${esc(t)}</option>`).join('');
            if (presetTech) sel.value = presetTech;
            else if (editRow) sel.value = editRow.person_username;
            populateAllocations(sel.value, editRow ? editRow.amount : 0);
        }

        document.getElementById('entryAmount').value = editRow ? editRow.amount : '';
        document.getElementById('entryMethod').value = editRow ? editRow.payment_method : 'cash';
        document.getElementById('entryRecipient').value = editRow ? editRow.recipient_name : '';
        document.getElementById('entryCategory').value = editRow ? (editRow.category || 'driver') : 'driver';
        document.getElementById('entryComment').value = editRow ? editRow.comment : '';
        document.getElementById('entryModal').classList.add('open');
    }

    function switchView(name) {
        document.querySelectorAll('.tab-btn').forEach(b => b.classList.toggle('active', b.dataset.view === name));
        document.querySelectorAll('.view-section').forEach(s => s.classList.toggle('active', s.id === `view-${name}`));
    }

    // ==================== BREAKDOWN MODALS (ALL 8 CARDS) ====================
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
            titleEl.textContent = '🛠️ Held by Technicians — Order Breakdown';
            subEl.textContent = `${rows.length} unsettled cash order(s)`;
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
            subEl.textContent = 'Committed cash received from techs minus committed payouts & Safe deposits';
            bodyEl.innerHTML = `
                <div class="kpi-grid" style="grid-template-columns:repeat(auto-fit, minmax(170px,1fr));">${Object.entries(coordMap).map(([n, a]) => `<div class="kpi-card"><div class="kpi-title">${esc(n)}</div><div class="kpi-value" style="font-size:19px;">${fmt(a)} EGP</div></div>`).join('')}</div>
                <div class="breakdown-table-wrap"><table class="breakdown-table">
                    <thead><tr><th>Flow</th><th>Coordinator</th><th>Date</th><th>From / To</th><th>SO / Ref</th><th>Amount</th><th>Comment</th></tr></thead>
                    <tbody>${coordRows.map(r => `<tr class="${r.dir === 'in' ? 'row-in' : 'row-out'}"><td><span class="dir-badge ${r.dir}">${r.dir === 'in' ? '▲ IN' : '▼ OUT'}</span></td><td><strong>${esc(r.coord)}</strong></td><td>${esc(r.date)}</td><td>${esc(r.from)}</td><td><code>${esc(r.ref || '—')}</code></td><td><span class="amt ${r.dir}">${r.dir === 'in' ? '+' : ''}${fmt(r.amount)} EGP</span></td><td>${esc(r.comment || '')}</td></tr>`).join('') || '<tr><td colspan="7" class="empty-state">No committed coordinator holdings yet.</td></tr>'}</tbody>
                    <tfoot><tr><td colspan="5">Total Held by Coordinators</td><td>${fmt(coordCash)} EGP</td><td>${coordRows.length} row(s)</td></tr></tfoot>
                </table></div>`;
        } else if (kind === 'safe') {
            const { safeBal, safeRows } = computeBalances();
            titleEl.textContent = '🏦 Company Safe (Treasury) — Breakdown';
            subEl.textContent = 'Committed Safe deposits and verified Visa/bank transfers';
            bodyEl.innerHTML = `
                <div class="breakdown-summary-bar"><span style="font-size:12px; color:var(--text-muted);">Committed vault balance</span><strong style="font-size:18px; color:var(--in);">${fmt(safeBal)} EGP</strong></div>
                <div class="breakdown-table-wrap"><table class="breakdown-table">
                    <thead><tr><th>Flow</th><th>Date</th><th>Method</th><th>Source</th><th>Ref</th><th>Amount</th><th>Comment</th></tr></thead>
                    <tbody>${safeRows.map(r => `<tr class="row-in"><td><span class="dir-badge in">▲ IN</span></td><td>${esc(r.date)}</td><td>${methodBadge(r.method)}</td><td><strong>${esc(r.source)}</strong></td><td><code>${esc(r.ref || '—')}</code></td><td><span class="amt in">+${fmt(r.amount)} EGP</span></td><td>${esc(r.comment || '')}</td></tr>`).join('') || '<tr><td colspan="7" class="empty-state">No vault deposits yet.</td></tr>'}</tbody>
                    <tfoot><tr><td colspan="5">Total Safe Balance</td><td style="color:var(--in);">${fmt(safeBal)} EGP</td><td>${safeRows.length} row(s)</td></tr></tfoot>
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
    document.getElementById('btnSafeTransfer').addEventListener('click', () => openEntryModal('safe_transfer'));
    document.getElementById('entryPerson').addEventListener('change', () => populateAllocations(document.getElementById('entryPerson').value, document.getElementById('entryAmount').value));
    document.getElementById('entryAmount').addEventListener('input', () => {
        if (document.getElementById('entryType').value === 'handover') {
            populateAllocations(document.getElementById('entryPerson').value, document.getElementById('entryAmount').value);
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

        const me = String(state.user.username || '').toLowerCase();
        const isTest = TODAY < state.goLiveDate;
        const payload = {
            tx_date: TODAY,
            direction: dir,
            entry_type: type,
            payment_method: method,
            person_username: type === 'handover' ? document.getElementById('entryPerson').value : me,
            counterparty_username: type === 'safe_transfer' ? 'company_safe' : me,
            recipient_name: type === 'payout' ? (document.getElementById('entryRecipient').value.trim() || 'External') : '',
            amount,
            category: type === 'payout' ? document.getElementById('entryCategory').value : type,
            comment: comment || (type === 'handover' ? 'Cash handover received' : type === 'safe_transfer' ? 'Deposited to Company Safe' : 'Company payout'),
            commit_status: 'draft',
            is_test: isTest,
            created_by: me
        };

        let savedId = id;
        if (type === 'handover') {
            const chks = Array.from(document.querySelectorAll('.alloc-chk:checked'));
            payload.so = chks.map(c => c.dataset.so).filter(Boolean).join(', ');
        }

        if (id) {
            const { error } = await sb.from('wallet_transactions').update(payload).eq('id', id).eq('commit_status', 'draft');
            if (error) return toast('Update failed: ' + error.message);
        } else {
            const { data, error } = await sb.from('wallet_transactions').insert(payload).select('id').single();
            if (error) return toast('Save failed: ' + error.message);
            savedId = data.id;
        }

        if (type === 'handover' && savedId) {
            let left = amount;
            const allocs = [];
            document.querySelectorAll('.alloc-chk:checked').forEach(c => {
                const take = Math.min(Number(c.dataset.rem), Math.max(0, left));
                if (take > 0) {
                    allocs.push({ collection_tx_id: Number(c.dataset.cid), allocated_amount: take });
                    left -= take;
                }
            });
            state.pendingDraftAllocs[String(savedId)] = allocs;
            saveDraftAllocs();
        }

        closeEntry();
        toast('Saved as draft.');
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
            delete state.pendingDraftAllocs[String(delId)];
            saveDraftAllocs();
            toast('Draft removed.');
            await loadData();
        }
    });

    document.getElementById('staffWalletsGrid').addEventListener('click', (e) => {
        const btn = e.target.closest('[data-collect-tech]');
        if (btn) openEntryModal('handover', null, btn.dataset.collectTech);
    });

    // Commit drafts -> permanent lock
    const closeCommit = () => document.getElementById('commitModal').classList.remove('open');
    document.getElementById('btnCloseCommitModal').addEventListener('click', closeCommit);
    document.getElementById('btnCancelCommit').addEventListener('click', closeCommit);

    document.getElementById('btnCommitDrafts').addEventListener('click', () => {
        const drafts = activeTxList().filter(r => r.commit_status === 'draft');
        if (drafts.length === 0) return;
        const sIn = drafts.filter(r => r.direction === 'in').reduce((s, r) => s + Number(r.amount), 0);
        const sOut = drafts.filter(r => r.direction === 'out').reduce((s, r) => s + Number(r.amount), 0);
        document.getElementById('commitSummaryBody').innerHTML = `
            <div class="kpi-grid" style="grid-template-columns:1fr 1fr;">
                <div class="kpi-card is-in"><div class="kpi-title">IN</div><div class="kpi-value" style="font-size:20px;">+${fmt(sIn)} EGP</div></div>
                <div class="kpi-card is-out"><div class="kpi-title">OUT</div><div class="kpi-value" style="font-size:20px;">-${fmt(sOut)} EGP</div></div>
            </div>
            <div style="padding:10px 12px; border-radius:10px; background:var(--warn-bg); border:1px solid rgba(245,158,11,0.4); color:var(--warn); font-size:12px;">
                ⚠️ Locking ${drafts.length} record(s) permanently to Supabase. Committed real rows cannot be edited or deleted.
            </div>
        `;
        document.getElementById('commitModal').classList.add('open');
    });

    document.getElementById('btnConfirmCommit').addEventListener('click', async () => {
        const drafts = activeTxList().filter(r => r.commit_status === 'draft');
        if (drafts.length === 0) return closeCommit();
        const batchId = `B_${Date.now()}`;
        const ids = drafts.map(d => d.id);
        const { error } = await sb.from('wallet_transactions')
            .update({ commit_status: 'committed', batch_id: batchId, committed_at: new Date().toISOString(), committed_by: String(state.user.username).toLowerCase() })
            .in('id', ids)
            .eq('commit_status', 'draft');
        if (error) return toast('Commit failed: ' + error.message);

        // Insert queued FIFO / manual settlement allocations
        const allocRows = [];
        ids.forEach(sid => {
            const list = state.pendingDraftAllocs[String(sid)] || [];
            list.forEach(a => allocRows.push({ settlement_tx_id: sid, collection_tx_id: a.collection_tx_id, allocated_amount: a.allocated_amount }));
            delete state.pendingDraftAllocs[String(sid)];
        });
        saveDraftAllocs();
        if (allocRows.length > 0) {
            const { error: aErr } = await sb.from('wallet_settlement_allocations').insert(allocRows);
            if (aErr) toast('Warning: allocations error — ' + aErr.message);
        }

        closeCommit();
        toast(`🔒 Committed & locked ${ids.length} record(s) (${batchId}).`);
        await loadData();
    });

    // Transfers actions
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

    // Export Excel
    document.getElementById('btnExportExcel').addEventListener('click', () => {
        if (!window.XLSX) return toast('Excel library not loaded.');
        const rows = activeTxList().map(t => ({
            Date: t.tx_date, Flow: t.direction.toUpperCase(), Type: t.entry_type, Method: t.payment_method,
            Person: t.person_username, Recipient: t.recipient_name, SO: t.so, Amount: Number(t.amount),
            Status: t.commit_status, Verification: t.verification_status, Test: t.is_test ? 'YES' : 'NO', Comment: t.comment
        }));
        const ws = window.XLSX.utils.json_to_sheet(rows);
        const wb = window.XLSX.utils.book_new();
        window.XLSX.utils.book_append_sheet(wb, ws, 'Accounting_Ledger');
        window.XLSX.writeFile(wb, `KE_Accounting_${TODAY}.xlsx`);
    });

    // Wire all 8 clickable KPI cards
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
