// ============================================================================
// KE System — Tracking Orders Log (Human Review & Edit Workbench)
// Reviews public.repair_log rows ONLY when "Load / Refresh" is clicked.
// Pre-load filters: Review Filter, Status checkboxes, Persons checkboxes, Dates.
// Organizes rows into Day tabs -> Role groups (Tech / Coord / Other) ->
// Author collapsible groups -> Roomy expandable record cards.
// Commits edits back to repair_log while locking original technician values
// in review_old_values and recording latest values in review_new_values.
// ============================================================================

(function () {
    'use strict';

    const LS_KEY_STATUSES = 'ke_tlog_selected_statuses';
    const LS_KEY_PERSONS = 'ke_tlog_selected_persons';

    const SUB_REASON_MAP = {
        'Visit زيارة': ['Installation تركيب', 'In warranty ضمان', 'Check up كشف'],
        'Repair صيانة': ['In warranty ضمان', 'Out of warranty خارج الضمان'],
        'Cancel إلغاء': ['No answer لا يرد', 'Postpone تأجيل', 'Refused Repair رفض الصيانة']
    };

    const MAIN_REASONS = [
        'Visit زيارة',
        'No Visit بدون زيارة',
        'Repair صيانة',
        'Cancel إلغاء',
        'Scheduled تأجيل'
    ];

    const STATUS_OPTIONS = [
        'Technician',
        'back_office',
        'Pending',
        'Tracking',
        'Complete',
        'Cancel'
    ];

    const EDITABLE_FIELDS = [
        'collected',
        'collected_reason',
        'comment',
        'status'
    ];

    const FIELD_LABELS = {
        collected: 'Money Collected',
        collected_reason: 'Choice / Reason',
        comment: 'Comment',
        status: 'Status',
        tech_fault: "Technician's Fault",
        tech_fault_reason: 'Fault Status / Reason',
        wallet_adjustment_delta: 'Wallet Adjustment',
        wallet_cash_adjusted: 'Wallet Cash Adjusted',
        wallet_credit_added: 'Tech Credit Added',
        wallet_adjustment_tx_id: 'Wallet Tx ID'
    };

    const SELECT_COLS = [
        'assignation_id',
        'so',
        'assigned_tech',
        'assigned_by',
        'assign_date',
        'assign_time',
        'status',
        'collected',
        'collected_reason',
        'comment',
        'reviewed_by',
        'reviewed_at',
        'review_status',
        'review_old_values',
        'review_new_values'
    ].join(',');

    const ORDER_CONTEXT_COLS = [
        'so', 'date', 'name', 'model', 'serial', 'io', 'status', 'assigned_tech', 'status_comment',
        'part_1', 'qty_1', 'part_2', 'qty_2', 'part_3', 'qty_3', 'part_4', 'qty_4', 'part_5', 'qty_5'
    ].join(',');

    // State
    let allRows = [];
    let filteredRows = [];
    let activeDay = '';
    let profilesLoaded = false;
    let isLoading = false;

    const roleMap = new Map();        // normalized username -> role string (lowercase)
    const allUsersList = [];          // sorted unique normalized usernames from profiles
    const orderCache = new Map();     // so -> order row
    const historyCache = new Map();   // so -> array of repair_log history rows (newest-first)
    const latestIdCache = new Map();  // so -> max assignation_id in repair_log

    let selectedStatuses = new Set(STATUS_OPTIONS);
    let selectedPersons = new Set();  // populated on profiles load (all by default)

    // DOM refs
    const dock = document.getElementById('trackingOrdersLogDock');
    const reviewFilterEl = document.getElementById('tlogReviewFilter');
    const dateFromEl = document.getElementById('tlogDateFrom');
    const dateToEl = document.getElementById('tlogDateTo');
    const searchInputEl = document.getElementById('tlogSearchInput');
    const btnRefresh = document.getElementById('btnTlogRefresh');
    const btnPreset30d = document.getElementById('btnTlogPreset30d');
    const btnPreset7d = document.getElementById('btnTlogPreset7d');
    const btnPresetYesterday = document.getElementById('btnTlogPresetYesterday');
    const btnPresetToday = document.getElementById('btnTlogPresetToday');
    const statusTextEl = document.getElementById('tlogStatusText');
    const readOnlyNoteEl = document.getElementById('tlogReadOnlyNote');
    const daysBarEl = document.getElementById('tlogDaysBar');
    const contentEl = document.getElementById('tlogContent');

    const statusMs = document.getElementById('tlogStatusMs');
    const statusMsBtn = document.getElementById('tlogStatusMsBtn');
    const statusMsPanel = document.getElementById('tlogStatusMsPanel');

    const personMs = document.getElementById('tlogPersonMs');
    const personMsBtn = document.getElementById('tlogPersonMsBtn');
    const personMsPanel = document.getElementById('tlogPersonMsPanel');

    if (!dock || !contentEl) return;

    const esc = (v) => (typeof window.escapeHtml === 'function'
        ? window.escapeHtml(v)
        : String(v == null ? '' : v)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;'));

    const normUser = (u) => (typeof window.normalizeDbUsername === 'function'
        ? window.normalizeDbUsername(u)
        : String(u || '').trim().toLowerCase());

    function canCommit() {
        const p = window.trackingPermissions;
        if (!p) return false;
        return p.isAdmin === true || p.orders_log_commit === true;
    }

    function toIsoDate(d) {
        const y = d.getFullYear();
        const m = String(d.getMonth() + 1).padStart(2, '0');
        const day = String(d.getDate()).padStart(2, '0');
        return `${y}-${m}-${day}`;
    }

    function setRangeDays(daysBack) {
        const today = new Date();
        const from = new Date(today.getFullYear(), today.getMonth(), today.getDate() - Math.max(0, daysBack - 1));
        if (dateFromEl) dateFromEl.value = toIsoDate(from);
        if (dateToEl) dateToEl.value = toIsoDate(today);
    }

    function setRangeYesterday() {
        const now = new Date();
        const y = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
        const yIso = toIsoDate(y);
        if (dateFromEl) dateFromEl.value = yIso;
        if (dateToEl) dateToEl.value = yIso;
    }

    function buildAssignDateStrings(fromIso, toIso) {
        const out = [];
        if (!fromIso || !toIso) return out;
        const [fy, fm, fd] = fromIso.split('-').map(Number);
        const [ty, tm, td] = toIso.split('-').map(Number);
        const cur = new Date(fy, fm - 1, fd);
        const end = new Date(ty, tm - 1, td);
        if (cur > end) return out;
        let guard = 0;
        while (cur <= end && guard < 370) {
            const dd = String(cur.getDate()).padStart(2, '0');
            const mm = String(cur.getMonth() + 1).padStart(2, '0');
            const yyyy = cur.getFullYear();
            out.push(`${dd}-${mm}-${yyyy}`);
            cur.setDate(cur.getDate() + 1);
            guard++;
        }
        return out;
    }

    function parseDdMmYyyyScore(str) {
        if (!str) return 0;
        const parts = String(str).trim().split('-');
        if (parts.length !== 3) return 0;
        const [dd, mm, yyyy] = parts.map(Number);
        if (!dd || !mm || !yyyy) return 0;
        return yyyy * 10000 + mm * 100 + dd;
    }

    function formatCairoTimestamp(iso) {
        if (!iso) return '';
        try {
            return new Intl.DateTimeFormat('en-GB', {
                timeZone: 'Africa/Cairo',
                day: '2-digit',
                month: '2-digit',
                year: 'numeric',
                hour: '2-digit',
                minute: '2-digit',
                hour12: false
            }).format(new Date(iso));
        } catch (_err) {
            return String(iso);
        }
    }

    function formatOrderPartsLocal(order) {
        if (!order) return '';
        const items = [];
        for (let i = 1; i <= 5; i++) {
            const name = String(order[`part_${i}`] || '').trim();
            const rawQty = String(order[`qty_${i}`] || '').trim();
            if (name) {
                items.push(rawQty ? `${name} (x${rawQty})` : name);
            }
        }
        return items.join(', ');
    }

    function splitReason(reason) {
        const raw = String(reason || '').trim();
        if (!raw) return { main: '', sub: '', custom: '' };
        for (const m of MAIN_REASONS) {
            if (raw === m) return { main: m, sub: '', custom: '' };
            if (raw.startsWith(m + ' - ')) {
                const sub = raw.slice(m.length + 3).trim();
                const knownSubs = SUB_REASON_MAP[m] || [];
                if (knownSubs.includes(sub)) return { main: m, sub, custom: '' };
                return { main: '__custom__', sub: '', custom: raw };
            }
        }
        return { main: '__custom__', sub: '', custom: raw };
    }

    function combineReason(main, sub, custom) {
        if (!main) return '';
        if (main === '__custom__') return String(custom || '').trim();
        const s = String(sub || '').trim();
        return s ? `${main} - ${s}` : main;
    }

    function getRoleGroup(username) {
        const role = roleMap.get(normUser(username)) || '';
        if (role.includes('technician')) return 'tech';
        if (role.includes('coordinator') || role.includes('tracking')) return 'coord';
        return 'other';
    }

    function setStatus(msg, isError = false) {
        if (!statusTextEl) return;
        statusTextEl.textContent = msg;
        statusTextEl.style.color = isError ? '#ef5350' : '';
    }

    function normFieldVal(field, val) {
        if (field === 'collected') {
            if (val === null || val === undefined || String(val).trim() === '') return null;
            const n = Number(val);
            return Number.isFinite(n) ? n : null;
        }
        if (val === null || val === undefined) return '';
        return String(val).trim();
    }

    function displayVal(val) {
        if (val === null || val === undefined || String(val).trim() === '') return '(empty)';
        return String(val);
    }

    function valuesDiffer(field, a, b) {
        const na = normFieldVal(field, a);
        const nb = normFieldVal(field, b);
        if (field === 'collected') return na !== nb;
        return String(na) !== String(nb);
    }

    function saveJsonLs(key, arr) {
        try { localStorage.setItem(key, JSON.stringify(arr)); } catch (_e) {}
    }

    function loadJsonLs(key) {
        try {
            const raw = localStorage.getItem(key);
            if (!raw) return null;
            const parsed = JSON.parse(raw);
            return Array.isArray(parsed) ? parsed : null;
        } catch (_e) {
            return null;
        }
    }

    // ---------------- Pre-load Status Multi-Select ----------------
    function initStatusFilter() {
        const saved = loadJsonLs(LS_KEY_STATUSES);
        if (saved) {
            selectedStatuses = new Set(saved.filter((s) => STATUS_OPTIONS.includes(s)));
        } else {
            selectedStatuses = new Set(STATUS_OPTIONS);
        }
        renderStatusMs();
    }

    function updateStatusMsButton() {
        if (!statusMsBtn) return;
        const n = selectedStatuses.size;
        const label = n === STATUS_OPTIONS.length
            ? `All (${n})`
            : (n === 0 ? 'None (0)' : `${n} of ${STATUS_OPTIONS.length}`);
        statusMsBtn.innerHTML = `<span>${esc(label)}</span><span>▾</span>`;
    }

    function renderStatusMs() {
        if (!statusMsPanel) return;
        statusMsPanel.innerHTML = `
            <div class="tlog-ms-actions">
                <button type="button" data-act="all">All</button>
                <button type="button" data-act="none">None</button>
            </div>
            ${STATUS_OPTIONS.map((st) => `
                <label class="tlog-ms-item">
                    <input type="checkbox" value="${esc(st)}" ${selectedStatuses.has(st) ? 'checked' : ''}>
                    <span>${esc(st)}</span>
                </label>
            `).join('')}
        `;
        updateStatusMsButton();

        statusMsPanel.querySelector('[data-act="all"]')?.addEventListener('click', (e) => {
            e.stopPropagation();
            selectedStatuses = new Set(STATUS_OPTIONS);
            saveJsonLs(LS_KEY_STATUSES, Array.from(selectedStatuses));
            renderStatusMs();
        });
        statusMsPanel.querySelector('[data-act="none"]')?.addEventListener('click', (e) => {
            e.stopPropagation();
            selectedStatuses.clear();
            saveJsonLs(LS_KEY_STATUSES, []);
            renderStatusMs();
        });
        statusMsPanel.querySelectorAll('input[type="checkbox"]').forEach((chk) => {
            chk.addEventListener('change', () => {
                if (chk.checked) selectedStatuses.add(chk.value);
                else selectedStatuses.delete(chk.value);
                saveJsonLs(LS_KEY_STATUSES, Array.from(selectedStatuses));
                updateStatusMsButton();
            });
        });
    }

    // ---------------- Pre-load Persons Multi-Select ----------------
    async function ensureProfilesLoaded() {
        if (profilesLoaded) return;
        if (personMsBtn) personMsBtn.innerHTML = '<span>Loading users...</span><span>▾</span>';

        const { data, error } = await window.supabaseClient
            .from('profiles')
            .select('username, role');

        if (error) {
            console.warn('Could not load profiles for Persons filter:', error.message);
            if (personMsBtn) personMsBtn.innerHTML = '<span>All users</span><span>▾</span>';
            return;
        }

        roleMap.clear();
        allUsersList.length = 0;
        const seen = new Set();

        (data || []).forEach((p) => {
            const u = normUser(p.username);
            if (!u || seen.has(u)) return;
            seen.add(u);
            roleMap.set(u, String(p.role || '').toLowerCase());
            allUsersList.push(u);
        });
        allUsersList.sort((a, b) => a.localeCompare(b));

        const saved = loadJsonLs(LS_KEY_PERSONS);
        if (saved) {
            selectedPersons = new Set(saved.filter((u) => seen.has(u)));
        } else {
            selectedPersons = new Set(allUsersList);
        }

        profilesLoaded = true;
        renderPersonsMs();
    }

    function updatePersonMsButton() {
        if (!personMsBtn) return;
        const total = allUsersList.length;
        const n = selectedPersons.size;
        const label = total === 0
            ? 'All users'
            : (n === total ? `All (${n})` : (n === 0 ? 'None (0)' : `${n} of ${total}`));
        personMsBtn.innerHTML = `<span>${esc(label)}</span><span>▾</span>`;
    }

    function renderPersonsMs() {
        if (!personMsPanel) return;
        const grouped = { tech: [], coord: [], other: [] };
        allUsersList.forEach((u) => grouped[getRoleGroup(u)].push(u));

        const meta = [
            { key: 'tech', label: 'Technicians' },
            { key: 'coord', label: 'Coordinators / Back Office' },
            { key: 'other', label: 'Other / Managers / Admin' }
        ];

        let html = `
            <div class="tlog-ms-actions">
                <button type="button" data-act="all">All</button>
                <button type="button" data-act="none">None</button>
            </div>
        `;

        meta.forEach(({ key, label }) => {
            const list = grouped[key];
            if (list.length === 0) return;
            html += `
                <div class="tlog-ms-group-hdr">
                    <span>${esc(label)} (${list.length})</span>
                    <button type="button" data-toggle-group="${key}">Toggle</button>
                </div>
            `;
            list.forEach((u) => {
                const role = roleMap.get(u) || '';
                html += `
                    <label class="tlog-ms-item">
                        <input type="checkbox" value="${esc(u)}" ${selectedPersons.has(u) ? 'checked' : ''}>
                        <span>${esc(u)} <span style="opacity:0.6; font-size:10.5px;">(${esc(role || '?')})</span></span>
                    </label>
                `;
            });
        });

        personMsPanel.innerHTML = html;
        updatePersonMsButton();

        personMsPanel.querySelector('[data-act="all"]')?.addEventListener('click', (e) => {
            e.stopPropagation();
            selectedPersons = new Set(allUsersList);
            saveJsonLs(LS_KEY_PERSONS, Array.from(selectedPersons));
            renderPersonsMs();
        });
        personMsPanel.querySelector('[data-act="none"]')?.addEventListener('click', (e) => {
            e.stopPropagation();
            selectedPersons.clear();
            saveJsonLs(LS_KEY_PERSONS, []);
            renderPersonsMs();
        });
        personMsPanel.querySelectorAll('[data-toggle-group]').forEach((btn) => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const list = grouped[btn.dataset.toggleGroup] || [];
                const allChecked = list.every((u) => selectedPersons.has(u));
                list.forEach((u) => {
                    if (allChecked) selectedPersons.delete(u);
                    else selectedPersons.add(u);
                });
                saveJsonLs(LS_KEY_PERSONS, Array.from(selectedPersons));
                renderPersonsMs();
            });
        });
        personMsPanel.querySelectorAll('input[type="checkbox"]').forEach((chk) => {
            chk.addEventListener('change', () => {
                if (chk.checked) selectedPersons.add(chk.value);
                else selectedPersons.delete(chk.value);
                saveJsonLs(LS_KEY_PERSONS, Array.from(selectedPersons));
                updatePersonMsButton();
            });
        });
    }

    // Open/close dropdowns
    statusMsBtn?.addEventListener('click', (e) => {
        e.stopPropagation();
        personMs?.classList.remove('open');
        statusMs?.classList.toggle('open');
    });
    personMsBtn?.addEventListener('click', async (e) => {
        e.stopPropagation();
        statusMs?.classList.remove('open');
        await ensureProfilesLoaded();
        personMs?.classList.toggle('open');
    });
    document.addEventListener('click', (e) => {
        if (statusMs && !statusMs.contains(e.target)) statusMs.classList.remove('open');
        if (personMs && !personMs.contains(e.target)) personMs.classList.remove('open');
    });

    // ---------------- Fetch repair_log (ONLY on button click) ----------------
    async function fetchRepairLogsForDates(dateStrings, reviewFilter, statusFilterList, personsFilterList) {
        const sb = window.supabaseClient;
        const PAGE_SIZE = 1000;
        const CHUNK_SIZE = 10;
        const rows = [];

        for (let i = 0; i < dateStrings.length; i += CHUNK_SIZE) {
            const chunk = dateStrings.slice(i, i + CHUNK_SIZE);
            let from = 0;
            while (true) {
                let query = sb
                    .from('repair_log')
                    .select(SELECT_COLS)
                    .in('assign_date', chunk)
                    .order('assignation_id', { ascending: false })
                    .range(from, from + PAGE_SIZE - 1);

                if (reviewFilter === 'unreviewed') {
                    query = query.is('reviewed_at', null);
                } else if (reviewFilter === 'edited') {
                    query = query.eq('review_status', 'edited');
                } else if (reviewFilter === 'approved') {
                    query = query.eq('review_status', 'approved');
                }

                if (statusFilterList) {
                    query = query.in('status', statusFilterList);
                }
                if (personsFilterList) {
                    query = query.in('assigned_by', personsFilterList);
                }

                const { data, error } = await query;
                if (error) throw error;
                if (!data || data.length === 0) break;
                rows.push(...data);
                if (data.length < PAGE_SIZE) break;
                from += PAGE_SIZE;
            }
        }
        return rows;
    }

    async function loadLogs() {
        if (isLoading) return;
        statusMs?.classList.remove('open');
        personMs?.classList.remove('open');

        const fromVal = dateFromEl?.value;
        const toVal = dateToEl?.value;
        const dateStrings = buildAssignDateStrings(fromVal, toVal);
        if (dateStrings.length === 0) {
            setStatus('Please pick a valid From / To date range.', true);
            return;
        }

        if (selectedStatuses.size === 0) {
            setStatus('Please check at least one Status before loading.', true);
            return;
        }

        await ensureProfilesLoaded();

        if (allUsersList.length > 0 && selectedPersons.size === 0) {
            setStatus('Please check at least one Person before loading.', true);
            return;
        }

        const reviewFilter = reviewFilterEl?.value || 'unreviewed';
        const statusFilterList = selectedStatuses.size === STATUS_OPTIONS.length ? null : Array.from(selectedStatuses);
        const personsFilterList = (allUsersList.length === 0 || selectedPersons.size === allUsersList.length)
            ? null
            : Array.from(selectedPersons);

        isLoading = true;
        if (btnRefresh) btnRefresh.disabled = true;
        setStatus(`Loading ${reviewFilter} repair logs (${dateStrings.length} day${dateStrings.length === 1 ? '' : 's'})...`);
        contentEl.innerHTML = '<div style="padding: 20px; text-align: center; opacity: 0.75;">⏳ Loading repair_log records...</div>';
        if (daysBarEl) daysBarEl.style.display = 'none';

        try {
            allRows = await fetchRepairLogsForDates(dateStrings, reviewFilter, statusFilterList, personsFilterList);
            if (readOnlyNoteEl) {
                readOnlyNoteEl.style.display = canCommit() ? 'none' : 'inline-flex';
            }
            applySearchAndRender(true);
        } catch (err) {
            console.error('Tracking Orders Log load error:', err);
            setStatus(`Load failed: ${err.message}`, true);
            contentEl.innerHTML = `<div class="tlog-warn">Failed to load repair_log: ${esc(err.message)}</div>`;
        } finally {
            isLoading = false;
            if (btnRefresh) btnRefresh.disabled = false;
        }
    }

    function applySearchAndRender(resetDayIfMissing = false) {
        const q = String(searchInputEl?.value || '').trim().toLowerCase();
        if (!q) {
            filteredRows = allRows.slice();
        } else {
            filteredRows = allRows.filter((r) => {
                const rnv = (r.review_new_values && typeof r.review_new_values === 'object') ? r.review_new_values : {};
                const faultTokens = rnv.tech_fault === true ? `tech fault faulted ${rnv.tech_fault_reason || ''}` : '';
                const hay = [
                    r.so,
                    r.assigned_by,
                    r.assigned_tech,
                    r.status,
                    r.collected_reason,
                    r.comment,
                    r.assign_date,
                    faultTokens
                ].join(' ').toLowerCase();
                return hay.includes(q);
            });
        }

        const byDay = new Map();
        filteredRows.forEach((r) => {
            const d = r.assign_date || 'Unknown Date';
            if (!byDay.has(d)) byDay.set(d, []);
            byDay.get(d).push(r);
        });

        const sortedDays = Array.from(byDay.keys()).sort((a, b) => parseDdMmYyyyScore(b) - parseDdMmYyyyScore(a));
        const reviewFilter = reviewFilterEl?.value || 'unreviewed';
        setStatus(`Loaded ${filteredRows.length} ${reviewFilter} record(s) across ${sortedDays.length} day(s)${q ? ` (filtered from ${allRows.length})` : ''}.`);

        if (sortedDays.length === 0) {
            if (daysBarEl) {
                daysBarEl.innerHTML = '';
                daysBarEl.style.display = 'none';
            }
            contentEl.innerHTML = `<div class="tracking-empty-state"><h3>No matching records</h3><p>Nothing found for these filters and date range.</p></div>`;
            return;
        }

        if (!activeDay || (resetDayIfMissing && !byDay.has(activeDay)) || !byDay.has(activeDay)) {
            activeDay = sortedDays[0];
        }

        renderDayTabs(sortedDays, byDay);
        renderActiveDay(byDay.get(activeDay) || []);
    }

    function renderDayTabs(sortedDays, byDay) {
        if (!daysBarEl) return;
        daysBarEl.style.display = 'flex';
        daysBarEl.innerHTML = sortedDays.map((day) => {
            const count = (byDay.get(day) || []).length;
            const cls = day === activeDay ? 'tlog-day-tab active' : 'tlog-day-tab';
            return `<button type="button" class="${cls}" data-day="${esc(day)}"><span>${esc(day)}</span><span class="tlog-count-pill">${count}</span></button>`;
        }).join('');

        daysBarEl.querySelectorAll('.tlog-day-tab').forEach((btn) => {
            btn.addEventListener('click', () => {
                activeDay = btn.dataset.day || '';
                renderDayTabs(sortedDays, byDay);
                renderActiveDay(byDay.get(activeDay) || []);
            });
        });
    }

    function renderActiveDay(rows) {
        const groups = { tech: new Map(), coord: new Map(), other: new Map() };

        rows.forEach((r) => {
            const author = normUser(r.assigned_by) || 'unknown';
            const grp = getRoleGroup(author);
            if (!groups[grp].has(author)) groups[grp].set(author, []);
            groups[grp].get(author).push(r);
        });

        const sections = [
            { key: 'tech', title: 'Technicians', cls: 'tlog-role-heading--tech' },
            { key: 'coord', title: 'Coordinators / Back Office', cls: 'tlog-role-heading--coord' },
            { key: 'other', title: 'Other / Managers / Admin', cls: 'tlog-role-heading--other' }
        ];

        let html = '';
        sections.forEach(({ key, title, cls }) => {
            const authorMap = groups[key];
            if (authorMap.size === 0) return;

            const sortedAuthors = Array.from(authorMap.keys()).sort((a, b) => a.localeCompare(b));
            const totalInSection = sortedAuthors.reduce((acc, a) => acc + authorMap.get(a).length, 0);

            html += `<div class="tlog-role-section" data-role-section="${key}">`;
            html += `
                <div class="tlog-role-heading ${cls}">
                    <span>${esc(title)}</span>
                    <span class="tlog-role-actions">
                        <span>${totalInSection} log(s) • ${sortedAuthors.length} user(s)</span>
                        <button type="button" class="tlog-section-btn" data-section-act="expand" data-section-key="${key}">Expand All</button>
                        <button type="button" class="tlog-section-btn" data-section-act="collapse" data-section-key="${key}">Collapse All</button>
                    </span>
                </div>`;

            sortedAuthors.forEach((author) => {
                const authorRows = authorMap.get(author).slice().sort((a, b) => Number(b.assignation_id) - Number(a.assignation_id));
                const roleLabel = roleMap.get(author) || 'unknown role';
                html += `<details class="tlog-author-group" data-author="${esc(author)}">`;
                html += `<summary><span>👤 ${esc(author)} <span style="opacity:0.65; font-weight:400; font-size:12px;">(${esc(roleLabel)})</span></span><span class="tlog-count-pill">${authorRows.length}</span></summary>`;
                html += `<div class="tlog-author-body">`;
                authorRows.forEach((row) => {
                    html += buildRecordCardHtml(row);
                });
                html += `</div></details>`;
            });

            html += `</div>`;
        });

        contentEl.innerHTML = html || '<div class="tracking-empty-state">No records for this day.</div>';

        // Bind copy buttons without expanding the record card
        contentEl.querySelectorAll('.tlog-copy-btn').forEach((btn) => {
            btn.addEventListener('click', async (e) => {
                e.preventDefault();
                e.stopPropagation();
                const so = btn.dataset.so || '';
                if (!so) return;
                try {
                    if (navigator.clipboard && navigator.clipboard.writeText) {
                        await navigator.clipboard.writeText(so);
                    } else {
                        const tmp = document.createElement('textarea');
                        tmp.value = so;
                        tmp.style.position = 'fixed';
                        tmp.style.opacity = '0';
                        document.body.appendChild(tmp);
                        tmp.select();
                        document.execCommand('copy');
                        tmp.remove();
                    }
                    const orig = btn.textContent;
                    btn.textContent = '✓';
                    btn.classList.add('copied');
                    setTimeout(() => {
                        btn.textContent = orig;
                        btn.classList.remove('copied');
                    }, 1200);
                } catch (_err) {
                    alert(`SO: ${so}`);
                }
            });
        });

        // Bind lazy-load & form interactions on each record card
        contentEl.querySelectorAll('.tlog-record').forEach((detailsEl) => {
            const id = Number(detailsEl.dataset.assignationId);
            const row = allRows.find((r) => Number(r.assignation_id) === id);
            if (!row) return;
            bindRecordCard(detailsEl, row);
        });

        // Bind Expand All / Collapse All buttons per role section (Technicians / Coordinators / Other)
        contentEl.querySelectorAll('.tlog-section-btn').forEach((btn) => {
            btn.addEventListener('click', () => {
                const key = btn.dataset.sectionKey;
                const shouldOpen = btn.dataset.sectionAct === 'expand';
                const sectionEl = contentEl.querySelector(`.tlog-role-section[data-role-section="${key}"]`);
                if (!sectionEl) return;
                sectionEl.querySelectorAll('.tlog-author-group').forEach((detailsEl) => {
                    detailsEl.dataset.targetOpen = shouldOpen ? '1' : '0';
                    animateDetailsTo(detailsEl, shouldOpen, 240);
                });
            });
        });

        // Attach seamless open/close animation to all author groups & record cards
        contentEl.querySelectorAll('.tlog-author-group, .tlog-record').forEach((el) => {
            bindSmoothDetails(el);
        });
    }

    function getFaultStateFromRow(row) {
        const rnv = (row.review_new_values && typeof row.review_new_values === 'object') ? row.review_new_values : {};
        return {
            tech_fault: rnv.tech_fault === true,
            tech_fault_reason: String(rnv.tech_fault_reason || '').trim()
        };
    }

    function buildReviewBadgeHtml(row) {
        const fault = getFaultStateFromRow(row);
        const faultBadge = fault.tech_fault
            ? ` <span class="tlog-badge tlog-badge--fault" title="${esc(fault.tech_fault_reason || "Marked as technician's fault")}">⚠️ Tech Fault</span>`
            : '';
        if (!row.reviewed_at) {
            return `<span class="tlog-badge tlog-badge--unreviewed">Unreviewed</span>${faultBadge}`;
        }
        if (row.review_status === 'edited') {
            return `<span class="tlog-badge tlog-badge--edited">Edited by ${esc(row.reviewed_by || '?')}</span>${faultBadge}`;
        }
        return `<span class="tlog-badge tlog-badge--approved">Approved by ${esc(row.reviewed_by || '?')}</span>${faultBadge}`;
    }

    function buildRecordCardHtml(row) {
        const stateCls = !row.reviewed_at
            ? 'tlog-record--unreviewed'
            : (row.review_status === 'edited' ? 'tlog-record--edited' : 'tlog-record--reviewed');
        const moneyText = row.collected !== null && row.collected !== undefined && String(row.collected) !== ''
            ? `${row.collected} EGP`
            : '0 EGP';
        const reasonText = row.collected_reason || '—';
        const commentPreview = String(row.comment || '').trim() || '(no comment)';

        return `
            <details class="tlog-record ${stateCls}" data-assignation-id="${esc(row.assignation_id)}" data-so="${esc(row.so)}">
                <summary>
                    <span class="tlog-so-wrap">
                        <span class="tlog-record-so">SO ${esc(row.so)}</span>
                        <button type="button" class="tlog-copy-btn" data-so="${esc(row.so)}" title="Copy SO number">Copy</button>
                    </span>
                    <span class="tlog-record-time">${esc(row.assign_time || '--:--')}</span>
                    <span class="tlog-badge tlog-badge--status">${esc(row.status || '—')}</span>
                    <span class="tlog-badge tlog-badge--money">${esc(moneyText)}</span>
                    <span style="font-size:12px;">${esc(reasonText)}</span>
                    <span class="tlog-record-comment-preview">${esc(commentPreview)}</span>
                    <span style="margin-left:auto;">${buildReviewBadgeHtml(row)}</span>
                </summary>
                <div class="tlog-record-body" data-rendered="0">
                    <div style="opacity:0.75; font-size:12px;">Loading order context &amp; editor...</div>
                </div>
            </details>
        `;
    }

    async function fetchOrderContext(so) {
        if (orderCache.has(so)) return orderCache.get(so);
        const { data, error } = await window.supabaseClient
            .from('orders')
            .select(ORDER_CONTEXT_COLS)
            .eq('so', so)
            .maybeSingle();
        if (!error) orderCache.set(so, data || null);
        return orderCache.get(so) || null;
    }

    async function fetchLatestAssignationId(so) {
        if (latestIdCache.has(so)) return latestIdCache.get(so);
        const { data, error } = await window.supabaseClient
            .from('repair_log')
            .select('assignation_id')
            .eq('so', so)
            .order('assignation_id', { ascending: false })
            .limit(1)
            .maybeSingle();
        const maxId = (!error && data) ? Number(data.assignation_id) : null;
        if (maxId !== null) latestIdCache.set(so, maxId);
        return maxId;
    }

    const HISTORY_COLS = [
        'assignation_id',
        'assign_date',
        'assign_time',
        'assigned_by',
        'assigned_tech',
        'status',
        'comment',
        'reassignment_history',
        'review_new_values'
    ].join(',');

    async function fetchOrderHistory(so) {
        if (historyCache.has(so)) return historyCache.get(so);
        const { data, error } = await window.supabaseClient
            .from('repair_log')
            .select(HISTORY_COLS)
            .eq('so', so)
            .order('assignation_id', { ascending: false });
        if (error) {
            console.warn('Could not fetch order history for SO', so, error.message);
            return [];
        }
        const logs = Array.isArray(data) ? data : [];
        if (logs.length > 0 && logs[0].assignation_id != null) {
            latestIdCache.set(so, Number(logs[0].assignation_id));
        }
        // Sort newest-first by assign_date + assign_time (tie-break assignation_id desc)
        logs.sort((a, b) => {
            const parseDate = (d) => d ? String(d).split('-').reverse().join('-') : '1970-01-01';
            const timeA = new Date(`${parseDate(a.assign_date)}T${a.assign_time || '00:00'}`).getTime() || 0;
            const timeB = new Date(`${parseDate(b.assign_date)}T${b.assign_time || '00:00'}`).getTime() || 0;
            if (timeB !== timeA) return timeB - timeA;
            return (Number(b.assignation_id) || 0) - (Number(a.assignation_id) || 0);
        });
        historyCache.set(so, logs);
        return logs;
    }

    function buildFullHistoryPanelHtml(logs, currentAssignationId) {
        if (!Array.isArray(logs) || logs.length === 0) {
            return {
                lastPushText: 'Unknown',
                bodyHtml: '<span style="opacity:0.7;">No history found for this order.</span>'
            };
        }

        const backOfficeLogs = logs.filter((l) => l.status === 'back_office');
        const lastPushText = backOfficeLogs.length > 0
            ? `${backOfficeLogs[0].assigned_by || 'Unknown'} (${backOfficeLogs[0].assign_date || ''} ${backOfficeLogs[0].assign_time || ''})`
            : 'N/A';

        const displayLogs = logs.filter((l) => (l.comment && String(l.comment).trim() !== '') || l.status === 'Technician');
        if (displayLogs.length === 0) {
            return {
                lastPushText,
                bodyHtml: '<span style="opacity:0.7;">No comments or assignments recorded yet.</span>'
            };
        }

        const bodyHtml = displayLogs.map((log) => {
            const isCurrent = Number(log.assignation_id) === Number(currentAssignationId);
            const rnv = (log.review_new_values && typeof log.review_new_values === 'object') ? log.review_new_values : {};
            let contentHtml = '';

            if (log.status === 'Technician' && log.assigned_tech) {
                contentHtml += `<div class="tlog-hist-chip tlog-hist-chip--assign">🔄 Assigned to: ${esc(log.assigned_tech)}</div>`;
            }
            if (Array.isArray(log.reassignment_history) && log.reassignment_history.length > 0) {
                const trail = log.reassignment_history
                    .map((r) => `${r.from || '?'} → ${r.to || '?'}${r.time ? ' (' + r.time + ')' : ''}`)
                    .join(' • ');
                contentHtml += `<div class="tlog-hist-chip tlog-hist-chip--reassign">↻ ${esc(trail)}</div>`;
            }
            if (rnv.tech_fault === true) {
                const fNote = rnv.tech_fault_reason ? `: ${esc(rnv.tech_fault_reason)}` : '';
                contentHtml += `<div class="tlog-hist-chip tlog-hist-chip--fault">⚠️ Tech Fault${fNote}</div>`;
            }
            if (log.comment && String(log.comment).trim() !== '') {
                contentHtml += `<div class="tlog-hist-comment">${esc(log.comment)}</div>`;
            }

            return `
                <div class="tlog-hist-item ${isCurrent ? 'tlog-hist-item--current' : ''}">
                    <div class="tlog-hist-meta">
                        <strong style="color:#2e7d32;">${esc(log.assigned_by || 'System')}</strong>
                        <span>(${esc(log.assign_date || '')} ${esc(log.assign_time || '')})</span>
                        ${isCurrent ? '<span class="tlog-hist-current-tag">This log</span>' : ''}
                    </div>
                    ${contentHtml}
                </div>
            `;
        }).join('');

        return { lastPushText, bodyHtml };
    }

    function ddMmYyyyToIso(dmy) {
        const s = String(dmy || '').trim();
        const m = s.match(/^(\d{2})-(\d{2})-(\d{4})$/);
        if (m) return `${m[3]}-${m[2]}-${m[1]}`;
        if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
        const now = new Date();
        return toIsoDate(now);
    }

    function formatAuditVal(key, val) {
        if (key === 'tech_fault') return val === true ? 'Yes' : 'No';
        if (key === 'wallet_adjustment_delta') {
            const n = Number(val);
            if (Number.isFinite(n)) return `${n > 0 ? '+' : ''}${n} EGP`;
        }
        return displayVal(val);
    }

    function buildAuditSnapshotHtml(row) {
        if (!row.reviewed_at) return '';
        const oldObj = row.review_old_values && typeof row.review_old_values === 'object' ? row.review_old_values : {};
        const newObj = row.review_new_values && typeof row.review_new_values === 'object' ? row.review_new_values : {};
        const keys = Array.from(new Set([...Object.keys(oldObj), ...Object.keys(newObj)]));
        const when = formatCairoTimestamp(row.reviewed_at);

        let diffRows = '';
        if (keys.length > 0) {
            diffRows = keys.map((k) => `
                <div class="tlog-diff-row">
                    <strong>${esc(FIELD_LABELS[k] || k)}:</strong>
                    <span class="tlog-old-val">${esc(formatAuditVal(k, oldObj[k]))}</span>
                    <span>→</span>
                    <span class="tlog-new-val">${esc(formatAuditVal(k, newObj[k]))}</span>
                </div>
            `).join('');
        } else {
            diffRows = `<div style="opacity:0.8;">Reviewed with no value changes.</div>`;
        }

        return `
            <div class="tlog-diff-box">
                <div class="tlog-audit-meta"><strong>Recorded Review:</strong> ${esc(row.reviewed_by || '?')} at ${esc(when)} (${esc(row.review_status || 'reviewed')})</div>
                ${diffRows}
            </div>
        `;
    }

    function animateHeightChange(detailsEl, startHeight, durationMs = 280) {
        if (!detailsEl || !detailsEl.open) return;
        const prefersReduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        if (prefersReduced || typeof detailsEl.animate !== 'function') return;

        const prevAnim = activeAnims.get(detailsEl);
        if (prevAnim) {
            prevAnim.cancel();
            activeAnims.delete(detailsEl);
        }

        const endHeight = detailsEl.scrollHeight;
        if (Math.abs(endHeight - startHeight) < 4) return;

        const origOverflow = detailsEl.dataset.origOverflow !== undefined
            ? detailsEl.dataset.origOverflow
            : (detailsEl.style.overflow || '');
        detailsEl.dataset.origOverflow = origOverflow;
        detailsEl.dataset.animating = '1';
        detailsEl.style.overflow = 'hidden';

        const anim = detailsEl.animate(
            [
                { height: `${startHeight}px` },
                { height: `${endHeight}px` }
            ],
            { duration: durationMs, easing: SMOOTH_EASE }
        );
        activeAnims.set(detailsEl, anim);
        anim.onfinish = () => {
            if (activeAnims.get(detailsEl) !== anim) return;
            activeAnims.delete(detailsEl);
            detailsEl.style.height = '';
            detailsEl.style.overflow = origOverflow;
            delete detailsEl.dataset.animating;
        };
    }

    function renderRecordEditor(detailsEl, row, order, isLatestForSo, historyLogs = []) {
        const body = detailsEl.querySelector('.tlog-record-body');
        if (!body) return;
        const startHeight = detailsEl.open ? detailsEl.getBoundingClientRect().height : 0;

        const editable = canCommit();
        const disabledAttr = editable ? '' : 'disabled';
        const reasonParts = splitReason(row.collected_reason);
        const faultState = getFaultStateFromRow(row);
        const statusSet = new Set(STATUS_OPTIONS);
        if (row.status) statusSet.add(row.status);

        const mainOpts = ['<option value="">-- None --</option>']
            .concat(MAIN_REASONS.map((m) => `<option value="${esc(m)}" ${reasonParts.main === m ? 'selected' : ''}>${esc(m)}</option>`))
            .concat([`<option value="__custom__" ${reasonParts.main === '__custom__' ? 'selected' : ''}>Custom / Legacy Value</option>`])
            .join('');

        const knownSubs = SUB_REASON_MAP[reasonParts.main] || [];
        const subOpts = ['<option value="">-- Select Sub --</option>']
            .concat(knownSubs.map((s) => `<option value="${esc(s)}" ${reasonParts.sub === s ? 'selected' : ''}>${esc(s)}</option>`))
            .join('');

        const statusOpts = Array.from(statusSet)
            .map((st) => `<option value="${esc(st)}" ${row.status === st ? 'selected' : ''}>${esc(st)}</option>`)
            .join('');

        const partsText = formatOrderPartsLocal(order);
        const historyPanel = buildFullHistoryPanelHtml(historyLogs, row.assignation_id);

        const orderCtxHtml = order
            ? `
                <div class="tlog-order-ctx">
                    <span><strong>Order Date:</strong> ${esc(order.date || '—')}</span>
                    <span><strong>Customer:</strong> ${esc(order.name || '—')}</span>
                    <span><strong>I/O:</strong> <span style="font-weight:700; color:#e65100;">${esc(order.io || '—')}</span></span>
                    <span><strong>Model:</strong> ${esc(order.model || '—')}</span>
                    <span><strong>Serial:</strong> ${esc(order.serial || '—')}</span>
                    <span><strong>Current Order Status:</strong> ${esc(order.status || '—')}</span>
                    <span><strong>Assigned Tech:</strong> ${esc(order.assigned_tech || '—')}</span>
                    <span><strong>Ordered Parts:</strong> ${partsText ? `<span style="color:#8e24aa; font-weight:700;">${esc(partsText)}</span>` : 'None'}</span>
                    <button type="button" class="tracking-btn tlog-open-order-btn" style="margin-left:auto; padding:4px 10px;">Open Full Order</button>
                </div>
            `
            : `<div class="tlog-order-ctx"><span>No matching row found in <code>orders</code> for SO ${esc(row.so)}.</span></div>`;

        body.innerHTML = `
            ${orderCtxHtml}
            ${buildAuditSnapshotHtml(row)}

            <div class="tlog-form-grid">
                <div class="tlog-field">
                    <label>Main Choice</label>
                    <select class="tlog-in-main" ${disabledAttr}>${mainOpts}</select>
                </div>
                <div class="tlog-field tlog-sub-wrap" style="display:${knownSubs.length > 0 ? 'flex' : 'none'};">
                    <label>Sub Choice</label>
                    <select class="tlog-in-sub" ${disabledAttr}>${subOpts}</select>
                </div>
                <div class="tlog-field tlog-custom-wrap" style="display:${reasonParts.main === '__custom__' ? 'flex' : 'none'};">
                    <label>Custom Choice Value</label>
                    <input type="text" class="tlog-in-custom" value="${esc(reasonParts.custom)}" ${disabledAttr}>
                </div>
                <div class="tlog-field">
                    <label>Money Collected (EGP)</label>
                    <input type="number" step="1" class="tlog-in-collected" value="${row.collected !== null && row.collected !== undefined ? esc(row.collected) : ''}" placeholder="0" ${disabledAttr}>
                </div>
                <div class="tlog-field">
                    <label>Status</label>
                    <select class="tlog-in-status" ${disabledAttr}>${statusOpts}</select>
                </div>
            </div>

            <div class="tlog-fault-box ${faultState.tech_fault ? 'is-checked' : ''}">
                <label class="tlog-fault-toggle">
                    <input type="checkbox" class="tlog-in-fault" ${faultState.tech_fault ? 'checked' : ''} ${disabledAttr}>
                    <span>⚠️ Technician's Fault</span>
                </label>
                <div class="tlog-fault-reason-wrap" style="display:${faultState.tech_fault ? 'flex' : 'none'};">
                    <input type="text" class="tlog-in-fault-reason" value="${esc(faultState.tech_fault_reason)}" placeholder="Type fault status / reason (optional)..." ${disabledAttr}>
                </div>
            </div>

            <div class="tlog-comment-history-row">
                <div class="tlog-field tlog-comment-col">
                    <label>Comment (This Log Record)</label>
                    <textarea class="tlog-in-comment" ${disabledAttr}>${esc(row.comment || '')}</textarea>
                </div>
                <div class="tlog-field tlog-history-col">
                    <label class="tlog-history-label">
                        <span>Full Comment History</span>
                        <span class="tlog-history-lastpush">Last Back Office: <strong>${esc(historyPanel.lastPushText)}</strong></span>
                    </label>
                    <div class="tlog-history-box">${historyPanel.bodyHtml}</div>
                </div>
            </div>

            <div class="tlog-status-warn tlog-warn" style="display:none;">
                ⚠️ This is the <strong>latest repair_log row</strong> for SO ${esc(row.so)}. Changing <strong>Status</strong> will automatically update <code>orders.status</code>.
            </div>

            <div class="tlog-live-diff tlog-diff-box" style="display:none;"></div>

            <div class="tlog-wallet-sync-box" style="display:none;">
                <label class="tlog-wallet-sync-toggle">
                    <input type="checkbox" class="tlog-in-wallet-sync" checked ${disabledAttr}>
                    <span class="tlog-wallet-sync-label">Sync money change to Wallet / Accounting</span>
                </label>
                <div class="tlog-wallet-sync-hint"></div>
            </div>

            <div class="tlog-actions-row">
                <div class="tlog-audit-meta">
                    Log ID: <code>#${esc(row.assignation_id)}</code> • By: <strong>${esc(row.assigned_by || '—')}</strong> • ${esc(row.assign_date || '')} ${esc(row.assign_time || '')}
                </div>
                <div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap;">
                    <span class="tlog-save-msg" style="font-size:12px;"></span>
                    ${editable ? `<button type="button" class="tracking-btn tlog-btn-reset">Reset</button>` : ''}
                    ${editable ? `<button type="button" class="tracking-btn tracking-btn-success tlog-btn-commit">Commit Review</button>` : ''}
                </div>
            </div>
        `;

        body.dataset.rendered = '1';
        if (startHeight > 0 && detailsEl.open) {
            animateHeightChange(detailsEl, startHeight, 300);
        }

        const openOrderBtn = body.querySelector('.tlog-open-order-btn');
        if (openOrderBtn && order) {
            openOrderBtn.addEventListener('click', () => {
                if (typeof window.openViewOnlyModal === 'function') window.openViewOnlyModal(order);
            });
        }

        const mainEl = body.querySelector('.tlog-in-main');
        const subWrap = body.querySelector('.tlog-sub-wrap');
        const subEl = body.querySelector('.tlog-in-sub');
        const customWrap = body.querySelector('.tlog-custom-wrap');
        const customEl = body.querySelector('.tlog-in-custom');
        const collectedEl = body.querySelector('.tlog-in-collected');
        const statusEl = body.querySelector('.tlog-in-status');
        const faultBoxEl = body.querySelector('.tlog-fault-box');
        const faultChkEl = body.querySelector('.tlog-in-fault');
        const faultReasonWrap = body.querySelector('.tlog-fault-reason-wrap');
        const faultReasonEl = body.querySelector('.tlog-in-fault-reason');
        const commentEl = body.querySelector('.tlog-in-comment');
        const warnEl = body.querySelector('.tlog-status-warn');
        const diffEl = body.querySelector('.tlog-live-diff');
        const walletSyncBoxEl = body.querySelector('.tlog-wallet-sync-box');
        const walletSyncChkEl = body.querySelector('.tlog-in-wallet-sync');
        const walletSyncHintEl = body.querySelector('.tlog-wallet-sync-hint');
        const saveMsgEl = body.querySelector('.tlog-save-msg');
        const btnReset = body.querySelector('.tlog-btn-reset');
        const btnCommit = body.querySelector('.tlog-btn-commit');

        const oldCollectedNum = Number(row.collected) || 0;
        const walletTargetUser = normUser(row.assigned_by);

        function readFormValues() {
            const isFault = Boolean(faultChkEl?.checked);
            return {
                collected: normFieldVal('collected', collectedEl?.value),
                collected_reason: combineReason(mainEl?.value, subEl?.value, customEl?.value),
                comment: normFieldVal('comment', commentEl?.value),
                status: normFieldVal('status', statusEl?.value),
                tech_fault: isFault,
                tech_fault_reason: isFault ? String(faultReasonEl?.value || '').trim() : ''
            };
        }

        function getChangedEntries(cur) {
            const changedFields = EDITABLE_FIELDS.filter((f) => valuesDiffer(f, row[f], cur[f]));
            const faultChanged = cur.tech_fault !== faultState.tech_fault;
            const faultReasonChanged = cur.tech_fault_reason !== faultState.tech_fault_reason;
            return { changedFields, faultChanged, faultReasonChanged };
        }

        function refreshDiffPreview() {
            const cur = readFormValues();
            const { changedFields, faultChanged, faultReasonChanged } = getChangedEntries(cur);

            if (warnEl) {
                warnEl.style.display = (isLatestForSo && valuesDiffer('status', row.status, cur.status)) ? 'block' : 'none';
            }

            const newCollectedNum = Number(cur.collected) || 0;
            const moneyDelta = Math.round((newCollectedNum - oldCollectedNum) * 100) / 100;
            if (walletSyncBoxEl && walletSyncHintEl) {
                if (moneyDelta !== 0 && walletTargetUser) {
                    walletSyncBoxEl.style.display = 'flex';
                    const sign = moneyDelta > 0 ? '+' : '';
                    if (moneyDelta > 0) {
                        walletSyncHintEl.innerHTML = `Will add <strong>${sign}${moneyDelta} EGP</strong> owed cash to <strong>${esc(walletTargetUser)}</strong> (SO ${esc(row.so)}).`;
                    } else {
                        walletSyncHintEl.innerHTML = `Will reduce <strong>${Math.abs(moneyDelta)} EGP</strong> from <strong>${esc(walletTargetUser)}</strong>'s unsettled cash for SO ${esc(row.so)} (any remainder already handed over or locked in Visa/InstaPay becomes <strong>Tech Credit</strong>).`;
                    }
                } else {
                    walletSyncBoxEl.style.display = 'none';
                }
            }

            if (!diffEl) return;

            const rowsHtml = [];
            changedFields.forEach((f) => {
                rowsHtml.push(`
                    <div class="tlog-diff-row">
                        <strong>${esc(FIELD_LABELS[f])}:</strong>
                        <span class="tlog-old-val">${esc(displayVal(row[f]))}</span>
                        <span>→</span>
                        <span class="tlog-new-val">${esc(displayVal(cur[f]))}</span>
                    </div>
                `);
            });
            if (faultChanged) {
                rowsHtml.push(`
                    <div class="tlog-diff-row">
                        <strong>${esc(FIELD_LABELS.tech_fault)}:</strong>
                        <span class="tlog-old-val">${esc(formatAuditVal('tech_fault', faultState.tech_fault))}</span>
                        <span>→</span>
                        <span class="tlog-new-val">${esc(formatAuditVal('tech_fault', cur.tech_fault))}</span>
                    </div>
                `);
            }
            if (faultReasonChanged) {
                rowsHtml.push(`
                    <div class="tlog-diff-row">
                        <strong>${esc(FIELD_LABELS.tech_fault_reason)}:</strong>
                        <span class="tlog-old-val">${esc(displayVal(faultState.tech_fault_reason))}</span>
                        <span>→</span>
                        <span class="tlog-new-val">${esc(displayVal(cur.tech_fault_reason))}</span>
                    </div>
                `);
            }

            if (rowsHtml.length === 0) {
                diffEl.style.display = 'none';
                diffEl.innerHTML = '';
                return;
            }
            diffEl.style.display = 'flex';
            diffEl.innerHTML = `<div><strong>Pending Changes (${rowsHtml.length}):</strong></div>` + rowsHtml.join('');
        }

        mainEl?.addEventListener('change', () => {
            const m = mainEl.value;
            const subs = SUB_REASON_MAP[m] || [];
            if (subEl) {
                subEl.innerHTML = '<option value="">-- Select Sub --</option>' + subs.map((s) => `<option value="${esc(s)}">${esc(s)}</option>`).join('');
            }
            if (subWrap) subWrap.style.display = subs.length > 0 ? 'flex' : 'none';
            if (customWrap) customWrap.style.display = m === '__custom__' ? 'flex' : 'none';
            refreshDiffPreview();
        });

        faultChkEl?.addEventListener('change', () => {
            const checked = Boolean(faultChkEl.checked);
            if (faultBoxEl) faultBoxEl.classList.toggle('is-checked', checked);
            if (faultReasonWrap) faultReasonWrap.style.display = checked ? 'flex' : 'none';
            if (checked && faultReasonEl) faultReasonEl.focus();
            refreshDiffPreview();
        });

        [subEl, customEl, collectedEl, statusEl, commentEl, faultReasonEl].forEach((el) => {
            el?.addEventListener('input', refreshDiffPreview);
            el?.addEventListener('change', refreshDiffPreview);
        });

        btnReset?.addEventListener('click', () => {
            renderRecordEditor(detailsEl, row, order, isLatestForSo, historyLogs);
        });

        btnCommit?.addEventListener('click', async () => {
            if (!canCommit()) return;
            const next = readFormValues();
            const { changedFields, faultChanged, faultReasonChanged } = getChangedEntries(next);
            const hasAnyChange = changedFields.length > 0 || faultChanged || faultReasonChanged;
            const reviewer = normUser(window.currentUser?.username);
            const nowIso = new Date().toISOString();

            const existingOld = (row.review_old_values && typeof row.review_old_values === 'object') ? { ...row.review_old_values } : {};
            const existingNew = (row.review_new_values && typeof row.review_new_values === 'object') ? { ...row.review_new_values } : {};

            const updatePayload = {
                reviewed_by: reviewer,
                reviewed_at: nowIso
            };

            if (hasAnyChange) {
                changedFields.forEach((f) => {
                    updatePayload[f] = next[f];
                    if (!(f in existingOld)) {
                        existingOld[f] = normFieldVal(f, row[f]);
                    }
                    existingNew[f] = next[f];
                });
                if (faultChanged) {
                    if (!('tech_fault' in existingOld)) {
                        existingOld.tech_fault = faultState.tech_fault;
                    }
                    existingNew.tech_fault = next.tech_fault;
                }
                if (faultReasonChanged) {
                    if (!('tech_fault_reason' in existingOld)) {
                        existingOld.tech_fault_reason = faultState.tech_fault_reason;
                    }
                    existingNew.tech_fault_reason = next.tech_fault_reason;
                }
                updatePayload.review_old_values = existingOld;
                updatePayload.review_new_values = existingNew;
                updatePayload.review_status = 'edited';
            } else {
                updatePayload.review_status = row.review_status === 'edited' ? 'edited' : 'approved';
            }

            btnCommit.disabled = true;
            if (saveMsgEl) {
                saveMsgEl.textContent = 'Saving...';
                saveMsgEl.style.color = '';
            }

            try {
                // Optional Wallet / Accounting sync when Money Collected changes
                const newCollectedNum = Number(next.collected) || 0;
                const moneyDelta = Math.round((newCollectedNum - oldCollectedNum) * 100) / 100;
                const shouldSyncWallet = changedFields.includes('collected')
                    && moneyDelta !== 0
                    && walletTargetUser
                    && Boolean(walletSyncChkEl?.checked);

                if (shouldSyncWallet) {
                    const txIso = ddMmYyyyToIso(row.assign_date);
                    const adjComment = `Tracking review #${row.assignation_id} by ${reviewer}: ${oldCollectedNum} → ${newCollectedNum} EGP (${moneyDelta > 0 ? '+' : ''}${moneyDelta})`;
                    const { data: adjRes, error: adjErr } = await window.supabaseClient.rpc('apply_wallet_review_adjustment', {
                        p_assignation_id: Number(row.assignation_id),
                        p_so: String(row.so),
                        p_person_username: walletTargetUser,
                        p_reviewer: reviewer,
                        p_tx_date: txIso,
                        p_delta: moneyDelta,
                        p_comment: adjComment
                    });
                    if (adjErr) throw new Error(`Wallet sync failed: ${adjErr.message}`);
                    if (adjRes && adjRes.ok && !adjRes.skipped) {
                        existingNew.wallet_adjustment_delta = moneyDelta;
                        existingNew.wallet_cash_adjusted = adjRes.cash_adjusted;
                        if (Number(adjRes.credit_added) > 0) existingNew.wallet_credit_added = adjRes.credit_added;
                        if (adjRes.tx_id) existingNew.wallet_adjustment_tx_id = adjRes.tx_id;
                        updatePayload.review_new_values = existingNew;
                        if (!('review_old_values' in updatePayload)) updatePayload.review_old_values = existingOld;
                        if (Number(adjRes.pending_non_cash) > 0 && Number(adjRes.credit_added) > 0) {
                            alert(`Note: ${adjRes.pending_non_cash} EGP is pending/verified Visa or Bank Transfer on SO ${row.so}. ${adjRes.cash_adjusted} EGP was reduced from cash and ${adjRes.credit_added} EGP was added as Tech Credit for ${walletTargetUser}.`);
                        }
                    }
                }

                const { error } = await window.supabaseClient
                    .from('repair_log')
                    .update(updatePayload)
                    .eq('assignation_id', row.assignation_id);

                if (error) throw error;

                Object.assign(row, updatePayload);
                if (changedFields.includes('status') && isLatestForSo && order) {
                    order.status = next.status;
                }

                // Keep cached history panel in sync immediately
                if (Array.isArray(historyLogs)) {
                    const cachedEntry = historyLogs.find((h) => Number(h.assignation_id) === Number(row.assignation_id));
                    if (cachedEntry) {
                        if (changedFields.includes('comment')) cachedEntry.comment = next.comment;
                        if (changedFields.includes('status')) cachedEntry.status = next.status;
                        if (updatePayload.review_new_values) cachedEntry.review_new_values = updatePayload.review_new_values;
                    }
                }

                const currentFilter = reviewFilterEl?.value || 'unreviewed';
                if (currentFilter === 'unreviewed') {
                    allRows = allRows.filter((r) => Number(r.assignation_id) !== Number(row.assignation_id));
                    applySearchAndRender(true);
                } else {
                    renderRecordEditor(detailsEl, row, order, isLatestForSo, historyLogs);
                    const sumBadgeWrap = detailsEl.querySelector('summary > span:last-child');
                    if (sumBadgeWrap) sumBadgeWrap.innerHTML = buildReviewBadgeHtml(row);
                    detailsEl.classList.remove('tlog-record--unreviewed', 'tlog-record--reviewed', 'tlog-record--edited');
                    detailsEl.classList.add(row.review_status === 'edited' ? 'tlog-record--edited' : 'tlog-record--reviewed');
                }
            } catch (err) {
                console.error('Commit Review failed:', err);
                if (saveMsgEl) {
                    saveMsgEl.textContent = `Error: ${err.message}`;
                    saveMsgEl.style.color = '#ef5350';
                }
                btnCommit.disabled = false;
            }
        });
    }

    function bindRecordCard(detailsEl, row) {
        detailsEl.addEventListener('toggle', async () => {
            if (!detailsEl.open) return;
            const body = detailsEl.querySelector('.tlog-record-body');
            if (!body || body.dataset.rendered === '1') return;
            try {
                const [order, historyLogs] = await Promise.all([
                    fetchOrderContext(row.so),
                    fetchOrderHistory(row.so)
                ]);
                const latestId = latestIdCache.has(row.so)
                    ? latestIdCache.get(row.so)
                    : await fetchLatestAssignationId(row.so);
                const isLatestForSo = latestId !== null && Number(row.assignation_id) === Number(latestId);
                renderRecordEditor(detailsEl, row, order, isLatestForSo, historyLogs);
            } catch (err) {
                body.innerHTML = `<div class="tlog-warn">Could not load order context: ${esc(err.message)}</div>`;
            }
        });
    }

    // ---------------- Seamless <details> Open/Close Animation ----------------
    const activeAnims = new WeakMap();
    const SMOOTH_EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';

    function animateDetailsTo(detailsEl, targetOpen, durationMs = 280) {
        if (!detailsEl) return;
        const summary = detailsEl.querySelector(':scope > summary');
        if (!summary) {
            detailsEl.open = targetOpen;
            return;
        }

        const prevAnim = activeAnims.get(detailsEl);
        if (prevAnim) {
            prevAnim.cancel();
            activeAnims.delete(detailsEl);
        }

        const isSameState = detailsEl.open === targetOpen && !detailsEl.dataset.animating;
        if (isSameState) return;

        const prefersReduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        if (prefersReduced || typeof detailsEl.animate !== 'function') {
            detailsEl.open = targetOpen;
            detailsEl.style.height = '';
            detailsEl.style.overflow = '';
            delete detailsEl.dataset.animating;
            return;
        }

        const startHeight = detailsEl.getBoundingClientRect().height;
        const origOverflow = detailsEl.dataset.origOverflow !== undefined
            ? detailsEl.dataset.origOverflow
            : (detailsEl.style.overflow || '');
        detailsEl.dataset.origOverflow = origOverflow;
        detailsEl.dataset.animating = '1';
        detailsEl.style.overflow = 'hidden';

        if (targetOpen) {
            detailsEl.open = true;
            // Measure full target height on the next layout read
            const endHeight = detailsEl.scrollHeight;
            if (Math.abs(endHeight - startHeight) < 2) {
                detailsEl.style.height = '';
                detailsEl.style.overflow = origOverflow;
                delete detailsEl.dataset.animating;
                return;
            }
            const anim = detailsEl.animate(
                [
                    { height: `${startHeight}px` },
                    { height: `${endHeight}px` }
                ],
                { duration: durationMs, easing: SMOOTH_EASE }
            );
            activeAnims.set(detailsEl, anim);
            anim.onfinish = () => {
                if (activeAnims.get(detailsEl) !== anim) return;
                activeAnims.delete(detailsEl);
                detailsEl.style.height = '';
                detailsEl.style.overflow = origOverflow;
                delete detailsEl.dataset.animating;
            };
        } else {
            const endHeight = summary.getBoundingClientRect().height;
            const anim = detailsEl.animate(
                [
                    { height: `${startHeight}px` },
                    { height: `${endHeight}px` }
                ],
                { duration: Math.round(durationMs * 0.85), easing: SMOOTH_EASE }
            );
            activeAnims.set(detailsEl, anim);
            anim.onfinish = () => {
                if (activeAnims.get(detailsEl) !== anim) return;
                activeAnims.delete(detailsEl);
                detailsEl.open = false;
                detailsEl.style.height = '';
                detailsEl.style.overflow = origOverflow;
                delete detailsEl.dataset.animating;
            };
        }
    }

    function bindSmoothDetails(detailsEl) {
        if (!detailsEl || detailsEl.dataset.smoothBound === '1') return;
        const summary = detailsEl.querySelector(':scope > summary');
        if (!summary) return;
        detailsEl.dataset.smoothBound = '1';

        summary.addEventListener('click', (e) => {
            // Do not hijack clicks on interactive buttons/links inside summary (e.g. Copy SO button)
            if (e.target.closest('button, a, input, select, textarea')) return;
            e.preventDefault();
            const isClosing = detailsEl.dataset.targetOpen === '1'
                ? true
                : (detailsEl.dataset.targetOpen === '0' ? false : detailsEl.open);
            const nextOpen = !isClosing;
            detailsEl.dataset.targetOpen = nextOpen ? '1' : '0';
            const dur = detailsEl.classList.contains('tracking-dock') ? 320 : 250;
            animateDetailsTo(detailsEl, nextOpen, dur);
        });
    }

    // Attach smooth animation to all top-level Tracking Hub docks as well
    document.querySelectorAll('.tracking-dock, #trackingCommentAuditDock, #trackingImageAuditDock').forEach((d) => {
        bindSmoothDetails(d);
    });

    // Init defaults (NO auto-load of repair_log!)
    setRangeDays(30);
    initStatusFilter();

    // Load only the tiny profiles list when the dock is opened (never repair_log)
    dock.addEventListener('toggle', () => {
        if (dock.open && !profilesLoaded) {
            ensureProfilesLoaded();
        }
        if (dock.open && readOnlyNoteEl) {
            readOnlyNoteEl.style.display = canCommit() ? 'none' : 'inline-flex';
        }
    });

    // ONLY this button triggers a repair_log query
    btnRefresh?.addEventListener('click', () => loadLogs());

    // Presets update dates only (no auto-load)
    btnPreset30d?.addEventListener('click', () => { setRangeDays(30); setStatus('Date range set to Last 30d. Click "Load / Refresh" to fetch.'); });
    btnPreset7d?.addEventListener('click', () => { setRangeDays(7); setStatus('Date range set to Last 7d. Click "Load / Refresh" to fetch.'); });
    btnPresetYesterday?.addEventListener('click', () => { setRangeYesterday(); setStatus('Date range set to Yesterday. Click "Load / Refresh" to fetch.'); });
    btnPresetToday?.addEventListener('click', () => { setRangeDays(1); setStatus('Date range set to Today. Click "Load / Refresh" to fetch.'); });

    let searchTimer = null;
    searchInputEl?.addEventListener('input', () => {
        clearTimeout(searchTimer);
        searchTimer = setTimeout(() => {
            if (allRows.length > 0) applySearchAndRender(false);
        }, 180);
    });
})();
