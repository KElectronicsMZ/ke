/* ==========================================================================
   Tracking MX — KE Logistics Portal Engine
   Single-table Supabase backend: public.logistics_mx_devices
   Drivers loaded read-only from public.profiles (role ILIKE '%driver%').
   Auth & RBAC reused from the main KE System session.
   ========================================================================== */

(function () {
    'use strict';

    const SUPABASE_URL = 'https://nltzapfwhuidmjlnjwgy.supabase.co';
    const SUPABASE_KEY = 'sb_publishable_9uEZtAWURjryzdCaVwH2Eg_OaW1MmpC';
    const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

    const BRANCHES = [
        'Kafr Eldawar',
        'Agami',
        'Elseyouf',
        'Matrouh',
        'Van'
    ];

    const MAX_BATCH_ROWS = 25;
    const INITIAL_BATCH_ROWS = 1;

    function csBranchStorageKey() {
        return `ke_tracking_mx_branch_${normUser(state.user?.username || 'default')}`;
    }

    const DEVICE_COLUMNS = [
        'id',
        'order_no',
        'gspn',
        'branch',
        'cs_receive_date',
        'cs_sent_date',
        'cs_sent_by',
        'inbound_driver',
        'qc_receive_date',
        'qc_received_by',
        'qc_sent_date',
        'qc_sent_by',
        'outbound_driver',
        'cs_return_date',
        'cs_received_by',
        'days_out',
        'actual_ltp',
        'maintenance_days',
        'created_at',
        'updated_at'
    ].join(', ');

    const state = {
        user: null,
        roleLower: '',
        canCs: false,
        canQc: false,
        activeView: 'CS',       // 'CS' | 'QC'
        activeTab: 'general',   // 'general' | 'cs-sent' | 'cs-recv' | 'gspn' | 'qc-recv' | 'qc-sent'
        devices: [],
        drivers: [],
        loading: false,
        filters: {
            branch: 'ALL',
            dateFrom: '',
            dateTo: ''
        },
        lastLoadedAt: null
    };

    // ==================== HELPERS ====================
    const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));

    const norm = (v) => String(v == null ? '' : v).trim().toUpperCase();
    const normUser = (v) => String(v == null ? '' : v).trim().toLowerCase();

    function todayIso() {
        const d = new Date();
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }

    function diffDays(startStr, endStr) {
        if (!startStr || !endStr) return 0;
        const a = new Date(`${startStr}T00:00:00Z`);
        const b = new Date(`${endStr}T00:00:00Z`);
        if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return 0;
        return Math.round((b.getTime() - a.getTime()) / 86400000);
    }

    function inDateRange(dateStr, fromStr, toStr) {
        if (!fromStr && !toStr) return true;
        if (!dateStr) return false;
        if (fromStr && dateStr < fromStr) return false;
        if (toStr && dateStr > toStr) return false;
        return true;
    }

    function el(tag, attrs, children) {
        const node = document.createElement(tag);
        if (attrs) {
            Object.keys(attrs).forEach((k) => {
                const v = attrs[k];
                if (v == null || v === false) return;
                if (k === 'className') node.className = v;
                else if (k === 'text') node.textContent = v;
                else if (k.startsWith('on') && typeof v === 'function') {
                    node.addEventListener(k.slice(2).toLowerCase(), v);
                } else {
                    node.setAttribute(k, v === true ? '' : String(v));
                }
            });
        }
        (children || []).forEach((c) => {
            if (typeof c === 'string') node.appendChild(document.createTextNode(c));
            else if (c) node.appendChild(c);
        });
        return node;
    }

    function toast(msg, type = 'info') {
        const container = document.getElementById('toastContainer');
        if (!container) return;
        const node = el('div', {
            className: `toast${type === 'error' ? ' is-error' : type === 'ok' ? ' is-ok' : ''}`,
            text: msg
        });
        container.appendChild(node);
        setTimeout(() => {
            node.classList.add('fade-out');
            setTimeout(() => node.remove(), 260);
        }, type === 'error' ? 4800 : 3400);
    }

    function animateNumber(node, target) {
        const end = Number(target || 0);
        const t0 = performance.now();
        function frame(now) {
            const p = Math.min(1, (now - t0) / 380);
            const eased = 1 - Math.pow(1 - p, 3);
            node.textContent = String(Math.round(end * eased));
            if (p < 1) requestAnimationFrame(frame);
        }
        requestAnimationFrame(frame);
    }

    function tip(label, text, opts = {}) {
        const cls = ['tip-wrap'];
        if (opts.right) cls.push('tip-right');
        if (opts.up) cls.push('tip-up');
        return el('span', { className: cls.join(' '), tabindex: '0' }, [
            el('span', { text: label }),
            el('span', { className: 'tip-icon', text: '?', 'aria-hidden': 'true' }),
            el('span', { className: 'tip-bubble', role: 'tooltip', text })
        ]);
    }

    function thTip(label, text, opts = {}) {
        return el('th', {}, [text ? tip(label, text, opts) : label]);
    }

    function daysPill(days) {
        const n = Number(days || 0);
        let cls = 'days-pill';
        if (n >= 7) cls += ' is-late';
        else if (n >= 3) cls += ' is-warn';
        return el('span', { className: cls, text: `${n}d` });
    }

    function exportCsv(filename, headers, rows) {
        const safe = (v) => {
            let s = String(v == null ? '' : v);
            if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
            return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
        };
        const lines = [headers.map(safe).join(',')].concat(
            rows.map((r) => r.map(safe).join(','))
        );
        const blob = new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
        const a = document.createElement('a');
        const url = URL.createObjectURL(blob);
        a.href = url;
        a.download = filename;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        toast(`Exported ${filename}`, 'ok');
    }

    function replayStageAnimation() {
        const stage = document.getElementById('tabContent');
        if (!stage) return;
        stage.style.animation = 'none';
        void stage.offsetWidth;
        stage.style.animation = '';
    }

    function updateSyncMeta() {
        const elMeta = document.getElementById('syncMeta');
        if (!elMeta || !state.lastLoadedAt) return;
        const t = state.lastLoadedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
        elMeta.textContent = `${state.devices.length} record(s) · Updated ${t}`;
    }

    function allBranchNames() {
        const set = new Set(BRANCHES);
        state.devices.forEach((d) => {
            if (d.branch) set.add(d.branch);
        });
        return Array.from(set).sort((a, b) => a.localeCompare(b));
    }

    function applyTheme(mode) {
        document.body.dataset.mode = mode;
        localStorage.setItem('ke_tracking_mx_theme', mode);
        const btn = document.getElementById('btnTheme');
        if (btn) btn.textContent = mode === 'light' ? '🌙 Dark' : '☀ Light';
    }

    // ==================== AUTH & BOOTSTRAP ====================
    async function bootstrap() {
        const savedTheme = localStorage.getItem('ke_tracking_mx_theme') || 'dark';
        applyTheme(savedTheme);

        const titleEl = document.getElementById('authGateTitle');
        const msgEl = document.getElementById('authGateMsg');
        const actionsEl = document.getElementById('authGateActions');

        try {
            const { data: sessData } = await sb.auth.getSession();
            if (!sessData || !sessData.session) {
                titleEl.textContent = 'Sign In Required';
                msgEl.textContent = 'Please log in through the main KE System first, then open Tracking MX.';
                actionsEl.classList.remove('hidden');
                return;
            }

            const email = sessData.session.user.email || '';
            const usernameGuess = email.split('@')[0].toLowerCase();

            const { data: profile, error } = await sb
                .from('profiles')
                .select('username, role')
                .ilike('username', usernameGuess)
                .maybeSingle();

            if (error || !profile) {
                titleEl.textContent = 'Profile Not Found';
                msgEl.textContent = 'Could not load your KE System profile.';
                actionsEl.classList.remove('hidden');
                return;
            }

            const roleLower = String(profile.role || '').toLowerCase();
            const isAdmin = roleLower.includes('admin');
            const isAdminOrManager = isAdmin || roleLower.includes('manager');
            const isCs = roleLower.includes('cs') || roleLower.includes('coordinator');
            const isQc = roleLower.includes('qc');

            // Enforce admin-controlled role_permissions.can_view_tracking_mx (default-deny except admin)
            if (!isAdmin) {
                const roleParts = roleLower.split(',').map((r) => r.trim()).filter(Boolean);
                const { data: permRows, error: permErr } = await sb
                    .from('role_permissions')
                    .select('role, can_view_tracking_mx');
                const hasAccess = !permErr && Array.isArray(permRows) && permRows.some((r) =>
                    roleParts.includes(String(r.role || '').trim().toLowerCase()) && r.can_view_tracking_mx === true
                );
                if (!hasAccess) {
                    titleEl.textContent = 'Access Denied';
                    msgEl.textContent = 'Tracking MX is hidden for your role. Ask an Admin to enable "Tracking MX" in Settings → Role Permissions.';
                    actionsEl.classList.remove('hidden');
                    return;
                }
            }

            const canCs = isAdminOrManager || isCs || !isQc;
            const canQc = isAdminOrManager || isQc;

            state.user = profile;
            state.roleLower = roleLower;
            state.canCs = canCs;
            state.canQc = canQc;
            state.activeView = canCs ? 'CS' : 'QC';

            updateUserLabel();

            const switcher = document.getElementById('modeSwitcher');
            if (canCs && canQc && switcher) {
                switcher.classList.remove('hidden');
                switcher.querySelectorAll('.mode-btn').forEach((btn) => {
                    btn.classList.toggle('active', btn.dataset.view === state.activeView);
                    btn.addEventListener('click', () => {
                        const target = btn.dataset.view;
                        if (target === state.activeView) return;
                        state.activeView = target;
                        switcher.querySelectorAll('.mode-btn').forEach((b) => {
                            b.classList.toggle('active', b.dataset.view === target);
                        });
                        updateUserLabel();
                        renderTabs();
                        openTab('general');
                    });
                });
            }

            document.getElementById('btnTheme').addEventListener('click', () => {
                applyTheme(document.body.dataset.mode === 'light' ? 'dark' : 'light');
            });

            document.getElementById('btnRefresh').addEventListener('click', async () => {
                const btn = document.getElementById('btnRefresh');
                btn.disabled = true;
                try {
                    await loadData();
                    openTab(state.activeTab, true);
                    toast('Data refreshed', 'ok');
                } finally {
                    btn.disabled = false;
                }
            });

            document.getElementById('authGate').classList.remove('open');
            document.getElementById('appShell').classList.remove('hidden');

            await loadData();
            renderTabs();
            openTab('general');
        } catch (err) {
            titleEl.textContent = 'Startup Error';
            msgEl.textContent = err.message || 'Could not initialize Tracking MX.';
            actionsEl.classList.remove('hidden');
        }
    }

    function updateUserLabel() {
        const lbl = document.getElementById('userLabel');
        if (!lbl || !state.user) return;
        lbl.textContent = `${state.user.username} (${state.activeView} View)`;
    }

    // ==================== DATA LOADING ====================
    async function loadAllDevices() {
        const pageSize = 1000;
        let from = 0;
        let all = [];
        while (true) {
            const { data, error } = await sb
                .from('logistics_mx_devices')
                .select(DEVICE_COLUMNS)
                .order('id', { ascending: false })
                .range(from, from + pageSize - 1);
            if (error) throw error;
            if (!data || data.length === 0) break;
            all = all.concat(data);
            if (data.length < pageSize) break;
            from += pageSize;
        }
        return all;
    }

    async function loadDrivers() {
        const { data, error } = await sb
            .from('profiles')
            .select('username, role')
            .order('username', { ascending: true });
        if (error) throw error;
        const list = (data || [])
            .filter((p) => String(p.role || '').toLowerCase().includes('driver'))
            .map((p) => String(p.username || '').trim())
            .filter(Boolean);
        return Array.from(new Set(list));
    }

    async function loadData() {
        state.loading = true;
        try {
            const [devices, drivers] = await Promise.all([
                loadAllDevices(),
                loadDrivers()
            ]);
            state.devices = devices;
            state.drivers = drivers;
            state.lastLoadedAt = new Date();
            updateSyncMeta();
        } catch (err) {
            toast(`Failed to load data: ${err.message || err}`, 'error');
        } finally {
            state.loading = false;
        }
    }

    // ==================== TABS ====================
    function renderTabs() {
        const bar = document.getElementById('tabBar');
        bar.innerHTML = '';
        const defs = state.activeView === 'CS'
            ? [
                ['general', 'General'],
                ['cs-sent', 'Sent Devices'],
                ['cs-recv', 'Receive Devices'],
                ['gspn', 'GSPN']
            ]
            : [
                ['general', 'General'],
                ['qc-recv', 'Receive Devices'],
                ['qc-sent', 'Sent Devices']
            ];
        defs.forEach(([id, label]) => {
            bar.appendChild(el('button', {
                type: 'button',
                className: `tab-btn${state.activeTab === id ? ' active' : ''}`,
                id: `tab-${id}`,
                text: label,
                onClick: () => openTab(id)
            }));
        });
    }

    function openTab(id, keepScroll) {
        state.activeTab = id;
        document.querySelectorAll('.tab-btn').forEach((b) => {
            b.classList.toggle('active', b.id === `tab-${id}`);
        });
        if (!keepScroll) replayStageAnimation();
        if (id === 'general') renderGeneral();
        else if (id === 'cs-sent') renderCsSent();
        else if (id === 'cs-recv') renderCsReceive();
        else if (id === 'gspn') renderGspn();
        else if (id === 'qc-recv') renderQcReceive();
        else if (id === 'qc-sent') renderQcSent();
    }

    // ==================== GENERAL DASHBOARD ====================
    function computeGeneralData() {
        const { branch, dateFrom, dateTo } = state.filters;
        const bFilter = branch && branch !== 'ALL' ? branch.toLowerCase() : '';
        const today = todayIso();

        const leftBranchInTransit = [];
        const stillInSmouha = [];
        const leftSmouhaInTransit = [];
        let returnedOrders = 0;
        let receivedOrders = 0;

        state.devices.forEach((d) => {
            if (bFilter && String(d.branch || '').toLowerCase() !== bFilter) return;

            if (d.cs_return_date && inDateRange(d.cs_return_date, dateFrom, dateTo)) returnedOrders++;
            if (d.cs_receive_date && inDateRange(d.cs_receive_date, dateFrom, dateTo)) receivedOrders++;

            if (!d.cs_return_date) {
                if (d.qc_receive_date && !d.qc_sent_date) {
                    if (inDateRange(d.qc_receive_date, dateFrom, dateTo)) {
                        stillInSmouha.push({
                            orderNo: d.order_no,
                            gspn: d.gspn || '',
                            branch: d.branch,
                            stageDate: d.qc_receive_date,
                            driver: d.inbound_driver || '—',
                            daysElapsed: diffDays(d.qc_receive_date, today)
                        });
                    }
                } else if (d.qc_sent_date) {
                    if (inDateRange(d.qc_sent_date, dateFrom, dateTo)) {
                        leftSmouhaInTransit.push({
                            orderNo: d.order_no,
                            gspn: d.gspn || '',
                            branch: d.branch,
                            stageDate: d.qc_sent_date,
                            driver: d.outbound_driver || '—',
                            daysElapsed: diffDays(d.qc_sent_date, today)
                        });
                    }
                } else if (d.cs_sent_date) {
                    if (inDateRange(d.cs_sent_date, dateFrom, dateTo)) {
                        leftBranchInTransit.push({
                            orderNo: d.order_no,
                            gspn: d.gspn || '',
                            branch: d.branch,
                            stageDate: d.cs_sent_date,
                            driver: d.inbound_driver || '—',
                            daysElapsed: diffDays(d.cs_sent_date, today)
                        });
                    }
                }
            }
        });

        return {
            cards: [
                ['Orders in Smouha', stillInSmouha.length],
                ['Orders in Transit to Branches', leftSmouhaInTransit.length],
                ['Orders in Transit from Branches', leftBranchInTransit.length],
                ['Number of returned Orders', returnedOrders],
                ['Number of Received Orders', receivedOrders]
            ],
            leftBranchInTransit,
            stillInSmouha,
            leftSmouhaInTransit
        };
    }

    function renderGeneral() {
        const root = document.getElementById('tabContent');
        root.innerHTML = '';

        const branches = allBranchNames();
        const branchSel = el('select', { id: 'f-branch' }, [
            el('option', { value: 'ALL', text: 'All Branches' })
        ].concat(branches.map((b) => el('option', { value: b, text: b }))));
        branchSel.value = state.filters.branch || 'ALL';

        const fromIn = el('input', { id: 'f-from', type: 'date', value: state.filters.dateFrom });
        const toIn = el('input', { id: 'f-to', type: 'date', value: state.filters.dateTo });

        const applyFilters = () => {
            state.filters = {
                branch: branchSel.value || 'ALL',
                dateFrom: fromIn.value || '',
                dateTo: toIn.value || ''
            };
            renderBoard();
        };

        const resetFilters = () => {
            state.filters = { branch: 'ALL', dateFrom: '', dateTo: '' };
            branchSel.value = 'ALL';
            fromIn.value = '';
            toIn.value = '';
            renderBoard();
        };

        root.appendChild(el('div', { className: 'card' }, [
            el('div', { className: 'filters' }, [
                el('div', { className: 'field', style: 'min-width:190px' }, [el('label', { text: 'Branch' }), branchSel]),
                el('div', { className: 'field' }, [el('label', { text: 'From Date' }), fromIn]),
                el('div', { className: 'field' }, [el('label', { text: 'To Date' }), toIn]),
                el('button', { type: 'button', className: 'btn', text: 'Apply Filters', onClick: applyFilters }),
                el('button', { type: 'button', className: 'btn-ghost', text: 'Reset', onClick: resetFilters })
            ])
        ]));

        const board = el('div', { id: 'generalBoard' });
        root.appendChild(board);

        function renderBoard() {
            board.innerHTML = '';
            const data = computeGeneralData();

            board.appendChild(el('div', { className: 'kpi-grid' }, data.cards.map(([label, val]) => {
                const valEl = el('div', { className: 'kpi-value', text: '0' });
                animateNumber(valEl, val);
                return el('div', { className: 'kpi' }, [
                    el('div', { className: 'kpi-label', text: label }),
                    valEl
                ]);
            })));

            const addTable = (title, file, rows, dateCol, driverCol, dateTip, driverTip) => {
                const headers = ['Order No', 'GSPN', 'Branch', driverCol, dateCol, 'Days Elapsed'];
                const csvRows = rows.map((r) => [r.orderNo, r.gspn, r.branch, r.driver, r.stageDate, r.daysElapsed]);

                const tbody = el('tbody', {}, rows.length
                    ? rows.map((r) => el('tr', {}, [
                        el('td', { text: r.orderNo }),
                        el('td', { text: r.gspn || '—' }),
                        el('td', { text: r.branch }),
                        el('td', { text: r.driver }),
                        el('td', { text: r.stageDate }),
                        el('td', {}, [daysPill(r.daysElapsed)])
                    ]))
                    : [el('tr', {}, [el('td', { colspan: '6', className: 'empty-cell', text: 'No matching orders.' })])]
                );

                board.appendChild(el('div', { className: 'card' }, [
                    el('div', { className: 'card-head' }, [
                        el('h3', { className: 'card-title' }, [
                            title,
                            el('span', { className: 'badge-count', text: String(rows.length) })
                        ]),
                        el('button', {
                            type: 'button',
                            className: 'btn-ghost',
                            text: 'Export CSV',
                            onClick: () => exportCsv(file, headers, csvRows)
                        })
                    ]),
                    el('div', { className: 'table-wrap' }, [
                        el('table', {}, [
                            el('thead', {}, [el('tr', {}, [
                                thTip('Order No', 'Unique service order number (Remedy, Access, or GSPN).'),
                                thTip('GSPN', 'Samsung GSPN service order number (if assigned).'),
                                thTip('Branch', 'Branch that originated this device.'),
                                thTip(driverCol, driverTip),
                                thTip(dateCol, dateTip, { right: true }),
                                thTip('Days Elapsed', 'Days spent in the current stage so far (amber 3–6d, red 7d+).', { right: true })
                            ])]),
                            tbody
                        ])
                    ])
                ]));
            };

            addTable(
                'Left Branch & In Transit',
                'left-branch-transit.csv',
                data.leftBranchInTransit,
                'Sent Date',
                'Driver',
                'Date CS shipped the device from the branch toward Smouha.',
                'Driver carrying the device from the branch to Smouha.'
            );
            addTable(
                'Still in Smouha',
                'still-in-smouha.csv',
                data.stillInSmouha,
                'QC Receive Date',
                'Inbound Driver',
                'Date Smouha QC physically received the device.',
                'Driver who delivered the device from the branch to Smouha.'
            );
            addTable(
                'Left Smouha & In Transit',
                'left-smouha-transit.csv',
                data.leftSmouhaInTransit,
                'QC Sent Date',
                'Outbound Driver',
                'Date Smouha QC dispatched the device back to the branch.',
                'Driver carrying the device from Smouha back to the branch.'
            );
        }

        branchSel.addEventListener('change', applyFilters);
        renderBoard();
    }

    // ==================== CS TAB 2: SENT DEVICES (1–25 BATCH) ====================
    function renderCsSent() {
        const root = document.getElementById('tabContent');
        root.innerHTML = '';

        const existingOrders = new Set();
        const existingGspns = new Set();
        state.devices.forEach((d) => {
            if (d.order_no) existingOrders.add(norm(d.order_no));
            if (d.gspn) existingGspns.add(norm(d.gspn));
        });

        const topBranchSel = el('select', { style: 'max-width:250px' }, [
            el('option', { value: '', text: 'Select branch...' })
        ].concat(BRANCHES.map((b) => el('option', { value: b, text: b }))));

        // Restore last chosen branch for this CS user from localStorage
        const savedBranch = localStorage.getItem(csBranchStorageKey()) || '';
        if (savedBranch && BRANCHES.includes(savedBranch)) {
            topBranchSel.value = savedBranch;
        }

        const topDriverSel = el('select', { style: 'max-width:250px' }, [
            el('option', { value: '', text: state.drivers.length ? 'Select driver...' : 'No drivers found in profiles' })
        ].concat(state.drivers.map((d) => el('option', { value: d, text: d }))));

        const tbody = el('tbody', { id: 'csDraftBody' });
        const rowObjects = [];
        const addBtn = el('button', { type: 'button', className: 'draft-add-row' }, [
            el('span', { className: 'plus-circle', text: '+' }),
            el('span', { text: 'Add Another Device Row' })
        ]);
        const rowCountPill = el('span', { className: 'badge-count', text: '1 / 25' });
        const footerInfo = el('span', { className: 'form-footer-info', text: '0 device(s) ready to commit' });

        function pulseInput(inp) {
            inp.classList.remove('pulse-sync');
            void inp.offsetWidth;
            inp.classList.add('pulse-sync');
        }

        function renumberAndValidate() {
            const seenO = new Map();
            const seenG = new Map();
            rowObjects.forEach((ro, i) => {
                ro.idxCell.textContent = String(i + 1);
                const oVal = norm(ro.orderIn.value);
                const gVal = norm(ro.gspnIn.value);
                if (oVal) seenO.set(oVal, (seenO.get(oVal) || 0) + 1);
                if (gVal) seenG.set(gVal, (seenG.get(gVal) || 0) + 1);
            });

            let hasError = false;
            rowObjects.forEach((ro) => {
                const oVal = norm(ro.orderIn.value);
                const gVal = norm(ro.gspnIn.value);
                let oMsg = '';
                let gMsg = '';

                if (oVal) {
                    if (existingOrders.has(oVal)) oMsg = 'Already in DB';
                    else if ((seenO.get(oVal) || 0) > 1) oMsg = 'Duplicate row';
                }
                if (gVal) {
                    if (existingGspns.has(gVal)) gMsg = 'Already in DB';
                    else if ((seenG.get(gVal) || 0) > 1) gMsg = 'Duplicate row';
                }

                ro.orderIn.classList.toggle('is-error', Boolean(oMsg));
                ro.orderHint.textContent = oMsg;
                ro.orderHint.className = `field-hint${oMsg ? ' is-error' : ''}`;

                ro.gspnIn.classList.toggle('is-error', Boolean(gMsg));
                ro.gspnHint.textContent = gMsg;
                ro.gspnHint.className = `field-hint${gMsg ? ' is-error' : ''}`;

                const rowErr = Boolean(oMsg || gMsg);
                ro.tr.classList.toggle('row-has-error', rowErr);
                if (rowErr) hasError = true;
            });

            rowCountPill.textContent = `${rowObjects.length} / ${MAX_BATCH_ROWS}`;
            addBtn.disabled = rowObjects.length >= MAX_BATCH_ROWS;
            const readyCount = rowObjects.filter((ro) => ro.orderIn.value.trim() && ro.dateIn.value).length;
            footerInfo.textContent = `${readyCount} device(s) ready to commit`;
            if (commitBtn) {
                commitBtn.textContent = readyCount > 0 ? `✓ Done & Commit (${readyCount})` : '✓ Done & Commit';
            }
            return hasError;
        }

        function addRow(animate) {
            if (rowObjects.length >= MAX_BATCH_ROWS) return;
            const idxCell = el('td', { className: 'idx-cell', style: 'width:38px;color:var(--text-muted);font-variant-numeric:tabular-nums' });
            const orderIn = el('input', { type: 'text', placeholder: 'Order No (required)' });
            const orderHint = el('div', { className: 'field-hint' });
            const gspnIn = el('input', { type: 'text', placeholder: 'GSPN (optional)' });
            const gspnHint = el('div', { className: 'field-hint' });
            const dateIn = el('input', {
                type: 'date',
                value: '',
                title: 'Date the branch received this device from the customer. Sent Date is auto-stamped as today on commit.'
            });
            const branchIn = el('input', {
                type: 'text',
                value: topBranchSel.value || '',
                placeholder: 'Select branch above',
                readonly: true
            });
            const repIn = el('input', {
                type: 'text',
                value: state.user.username,
                readonly: true
            });
            const driverIn = el('input', {
                type: 'text',
                value: topDriverSel.value || '',
                placeholder: 'Select driver above',
                readonly: true
            });

            const ro = { idxCell, orderIn, orderHint, gspnIn, gspnHint, dateIn, branchIn, repIn, driverIn, tr: null };

            const delBtn = el('button', {
                type: 'button',
                className: 'btn-icon-del',
                title: 'Remove row',
                text: '×',
                onClick: () => {
                    if (rowObjects.length <= 1) {
                        orderIn.value = '';
                        gspnIn.value = '';
                        dateIn.value = '';
                        renumberAndValidate();
                        return;
                    }
                    const pos = rowObjects.indexOf(ro);
                    if (pos !== -1) rowObjects.splice(pos, 1);
                    ro.tr.remove();
                    renumberAndValidate();
                }
            });

            const tr = el('tr', { className: animate ? 'row-enter' : '' }, [
                idxCell,
                el('td', {}, [orderIn, orderHint]),
                el('td', {}, [gspnIn, gspnHint]),
                el('td', {}, [dateIn]),
                el('td', {}, [branchIn]),
                el('td', {}, [repIn]),
                el('td', {}, [driverIn]),
                el('td', { className: 'del-cell', style: 'width:40px;text-align:center' }, [delBtn])
            ]);
            ro.tr = tr;

            orderIn.addEventListener('input', renumberAndValidate);
            gspnIn.addEventListener('input', renumberAndValidate);
            dateIn.addEventListener('change', renumberAndValidate);

            rowObjects.push(ro);
            tbody.appendChild(tr);
            renumberAndValidate();
        }

        topBranchSel.addEventListener('change', () => {
            const val = topBranchSel.value || '';
            if (val) {
                localStorage.setItem(csBranchStorageKey(), val);
            } else {
                localStorage.removeItem(csBranchStorageKey());
            }
            rowObjects.forEach((ro) => {
                ro.branchIn.value = val;
                pulseInput(ro.branchIn);
            });
        });

        topDriverSel.addEventListener('change', () => {
            const val = topDriverSel.value || '';
            rowObjects.forEach((ro) => {
                ro.driverIn.value = val;
                pulseInput(ro.driverIn);
            });
        });

        addBtn.addEventListener('click', () => addRow(true));

        const commitBtn = el('button', {
            type: 'button',
            className: 'btn btn-commit',
            text: '✓ Done & Commit',
            onClick: async () => {
                const chosenBranch = topBranchSel.value;
                const chosenDriver = topDriverSel.value;
                if (!chosenBranch) return toast('Select a Branch at the top before committing.', 'error');
                if (!chosenDriver) return toast('Select a Driver at the top before committing.', 'error');

                const filled = rowObjects.filter((ro) =>
                    ro.orderIn.value.trim() || ro.gspnIn.value.trim() || ro.dateIn.value
                );
                if (filled.length === 0) return toast('Enter at least one device row.', 'error');

                if (renumberAndValidate()) {
                    return toast('Fix duplicate Order No / GSPN rows highlighted in red.', 'error');
                }

                for (let i = 0; i < filled.length; i++) {
                    const r = filled[i];
                    if (!r.orderIn.value.trim() || !r.dateIn.value) {
                        return toast(`Row ${i + 1}: Order No and Receive Date are both required.`, 'error');
                    }
                }

                const today = todayIso();
                const rep = normUser(state.user.username);
                const payload = filled.map((r) => ({
                    order_no: r.orderIn.value.trim(),
                    gspn: r.gspnIn.value.trim() || null,
                    branch: chosenBranch,
                    cs_receive_date: r.dateIn.value,
                    cs_sent_date: today,
                    cs_sent_by: rep,
                    inbound_driver: chosenDriver
                }));

                commitBtn.disabled = true;
                commitBtn.innerHTML = '<span class="spinner"></span> Committing...';
                try {
                    const { error } = await sb.from('logistics_mx_devices').insert(payload);
                    if (error) {
                        if (error.code === '23505') {
                            throw new Error('Duplicate Order No or GSPN detected in database. Refresh and check highlighted rows.');
                        }
                        throw error;
                    }
                    await loadData();
                    toast(`Committed ${payload.length} device(s) to Tracking MX (${chosenBranch} · ${chosenDriver})`, 'ok');
                    renderCsSent();
                } catch (err) {
                    toast(err.message || 'Commit failed.', 'error');
                } finally {
                    commitBtn.disabled = false;
                    renumberAndValidate();
                }
            }
        });

        for (let i = 0; i < INITIAL_BATCH_ROWS; i++) addRow(false);

        root.appendChild(el('div', { className: 'card' }, [
            el('div', { className: 'card-head' }, [
                el('div', {}, [
                    el('h3', { className: 'card-title' }, ['Sent Devices (Branch → Smouha)', rowCountPill]),
                    el('p', { className: 'card-subtitle', text: 'Your selected branch is saved on this device automatically. Drivers sync from Settings → User Roles.' })
                ]),
                el('span', { className: 'rep-lock', text: `Rep locked: ${state.user.username}` })
            ]),
            el('div', { className: 'control-strip' }, [
                el('div', { className: 'field', style: 'min-width:230px' }, [
                    el('label', {}, [tip('Branch (saved on this device & locked)', 'Select your branch once. It locks onto every row below and is remembered automatically on this computer for your account.')]),
                    topBranchSel
                ]),
                el('div', { className: 'field', style: 'min-width:230px' }, [
                    el('label', {}, [tip('Driver (mandatory — from System Users)', 'The driver taking these devices from your branch to Smouha. Driver list syncs automatically from Settings → User Roles.')]),
                    topDriverSel
                ])
            ]),
            el('div', { className: 'table-wrap' }, [
                el('table', { className: 'draft-table' }, [
                    el('thead', {}, [
                        el('tr', {}, [
                            thTip('#', 'Row number in this batch (up to 25 devices per commit).'),
                            thTip('Order No', 'Required unique service order number (Remedy, Access, or GSPN). Duplicates are blocked automatically.'),
                            thTip('GSPN', 'Optional Samsung GSPN service order number. Leave blank if not created yet — you can add it later in the GSPN tab.'),
                            thTip('Receive Date', 'Date the branch received the device from the customer. Note: Sent Date is stamped automatically as today when you click Done & Commit.'),
                            thTip('Branch (Locked)', 'Auto-filled and locked from the Branch dropdown above. Saved on this computer for CS users.'),
                            thTip('Sent by (Locked)', 'Auto-locked to your logged-in username so every shipment has an audit trail.', { right: true }),
                            thTip('Driver (Locked)', 'Auto-filled and locked from the Driver dropdown above (read-only from Settings → User Roles).', { right: true }),
                            el('th', { text: '' })
                        ])
                    ]),
                    tbody
                ])
            ]),
            addBtn,
            el('div', { className: 'form-footer' }, [
                footerInfo,
                commitBtn
            ])
        ]));
    }

    // ==================== SHARED RECEIVE TABLE HELPER (CS & QC) ====================
    function renderReceiveScreen(opts) {
        const root = document.getElementById('tabContent');
        root.innerHTML = '';

        const pending = opts.getRows();
        const branches = allBranchNames();

        const branchSel = el('select', { style: 'width:auto;min-width:170px;max-width:210px' }, [
            el('option', { value: 'ALL', text: 'All Branches' })
        ].concat(branches.map((b) => el('option', { value: b, text: b }))));
        branchSel.value = opts.initialBranch || 'ALL';

        const searchIn = el('input', { type: 'search', placeholder: 'Filter Order No or GSPN...', style: 'width:auto;min-width:210px;max-width:250px' });
        const selectAll = el('input', { type: 'checkbox' });
        const tbody = el('tbody', {});
        const selectionBar = el('div', { className: 'selection-bar' });
        const selectionText = el('span', { className: 'selection-count' });
        const receiveBtn = el('button', { type: 'button', className: 'btn', text: opts.actionLabel });
        const countBadge = el('span', { className: 'badge-count', text: String(pending.length) });

        let visibleChecks = [];

        function updateSelectionBar() {
            const count = visibleChecks.filter((c) => c.checked).length;
            selectionText.textContent = `${count} device(s) selected`;
            selectionBar.classList.toggle('open', count > 0);
            visibleChecks.forEach((c) => {
                c.closest('tr')?.classList.toggle('is-selected', c.checked);
            });
        }

        function renderRows() {
            const bf = branchSel.value || 'ALL';
            const q = norm(searchIn.value);
            const filtered = pending.filter((d) => {
                if (bf !== 'ALL' && String(d.branch || '').toLowerCase() !== bf.toLowerCase()) return false;
                if (q && !norm(d.order_no).includes(q) && !norm(d.gspn).includes(q)) return false;
                return true;
            });

            tbody.innerHTML = '';
            visibleChecks = [];
            selectAll.checked = false;
            selectAll.disabled = filtered.length === 0;
            countBadge.textContent = String(filtered.length);

            if (filtered.length === 0) {
                tbody.appendChild(el('tr', {}, [
                    el('td', { colspan: '7', className: 'empty-cell', text: opts.emptyText })
                ]));
                updateSelectionBar();
                return;
            }

            filtered.forEach((d) => {
                const cb = el('input', { type: 'checkbox', value: String(d.id) });
                cb.addEventListener('change', () => {
                    selectAll.checked = visibleChecks.length > 0 && visibleChecks.every((x) => x.checked);
                    updateSelectionBar();
                });
                visibleChecks.push(cb);
                tbody.appendChild(el('tr', {}, [
                    el('td', { style: 'width:38px' }, [cb]),
                    el('td', { text: String(d.id), style: 'font-variant-numeric:tabular-nums' }),
                    el('td', { text: d.order_no }),
                    el('td', { text: d.gspn || '—' }),
                    el('td', { text: d.cs_receive_date }),
                    el('td', { text: d.branch }),
                    el('td', { text: opts.getDriver(d) || '—' })
                ]));
            });
            updateSelectionBar();
        }

        selectAll.addEventListener('change', () => {
            visibleChecks.forEach((c) => { c.checked = selectAll.checked; });
            updateSelectionBar();
        });
        branchSel.addEventListener('change', renderRows);
        searchIn.addEventListener('input', renderRows);

        receiveBtn.addEventListener('click', async () => {
            const ids = visibleChecks.filter((c) => c.checked).map((c) => Number(c.value));
            if (ids.length === 0) return toast('Select at least one device.', 'error');
            const currentBranch = branchSel.value;
            receiveBtn.disabled = true;
            receiveBtn.innerHTML = '<span class="spinner"></span> Updating...';
            try {
                await opts.onConfirm(ids);
                await loadData();
                opts.onAfter(currentBranch);
            } catch (err) {
                toast(err.message || 'Update failed.', 'error');
            } finally {
                receiveBtn.disabled = false;
                receiveBtn.textContent = opts.actionLabel;
            }
        });

        selectionBar.appendChild(selectionText);
        selectionBar.appendChild(receiveBtn);

        root.appendChild(el('div', { className: 'card' }, [
            el('div', { className: 'card-head' }, [
                el('div', {}, [
                    el('h3', { className: 'card-title' }, [opts.title, countBadge]),
                    el('p', { className: 'card-subtitle', text: opts.subtitle })
                ]),
                el('div', { style: 'display:flex;gap:10px;align-items:center;flex-wrap:wrap' }, [
                    searchIn,
                    branchSel
                ])
            ]),
            selectionBar,
            el('div', { className: 'table-wrap' }, [
                el('table', {}, [
                    el('thead', {}, [
                        el('tr', {}, [
                            el('th', { style: 'width:38px' }, [selectAll]),
                            thTip('ID', 'Auto-assigned Tracking MX record ID.'),
                            thTip('Order No', 'Unique service order number (Remedy, Access, or GSPN).'),
                            thTip('GSPN', 'Samsung GSPN service order number (if assigned).'),
                            thTip('Receive Date', 'Date the branch originally received this device from the customer.'),
                            thTip('Branch', 'Branch linked to this device.', { right: true }),
                            thTip('Driver', opts.driverTip || 'Driver carrying this shipment.', { right: true })
                        ])
                    ]),
                    tbody
                ])
            ])
        ]));

        renderRows();
    }

    // ==================== CS TAB 3: RECEIVE DEVICES (RETURNED FROM QC) ====================
    function renderCsReceive(initialBranch) {
        renderReceiveScreen({
            title: 'Receive Devices (QC → Branch)',
            subtitle: 'Mark devices physically received back at the branch to stamp Return Date = today.',
            emptyText: 'No pending return devices from Smouha.',
            actionLabel: 'Receive Selected',
            initialBranch,
            getRows: () => state.devices.filter((d) => d.qc_sent_date && !d.cs_return_date),
            getDriver: (d) => d.outbound_driver,
            driverTip: 'Outbound driver carrying the device from Smouha back to the branch.',
            onConfirm: async (ids) => {
                const today = todayIso();
                const rep = normUser(state.user.username);
                const { error } = await sb
                    .from('logistics_mx_devices')
                    .update({ cs_return_date: today, cs_received_by: rep })
                    .in('id', ids)
                    .is('cs_return_date', null);
                if (error) throw error;
                toast(`Received ${ids.length} device(s) back at branch (${today})`, 'ok');
            },
            onAfter: (b) => renderCsReceive(b)
        });
    }

    // ==================== CS TAB 4: GSPN UPDATER ====================
    function renderGspn() {
        const root = document.getElementById('tabContent');
        root.innerHTML = '';

        const orderIn = el('input', { type: 'text', placeholder: 'Enter Order No (Remedy / Access / GSPN)' });
        const gspnIn = el('input', { type: 'text', placeholder: 'Enter GSPN Service Order No' });
        const statusPill = el('div', { className: 'status-pill', text: 'Enter an Order No to verify it exists in Tracking MX.' });
        const submitBtn = el('button', { type: 'button', className: 'btn', text: 'Submit GSPN', disabled: true });

        let matchedDevice = null;

        function checkMatch() {
            const oNorm = norm(orderIn.value);
            const gNorm = norm(gspnIn.value);
            matchedDevice = null;

            if (!oNorm) {
                orderIn.className = '';
                gspnIn.className = '';
                statusPill.className = 'status-pill';
                statusPill.textContent = 'Enter an Order No to verify it exists in Tracking MX.';
                submitBtn.disabled = true;
                return;
            }

            const found = state.devices.find((d) => norm(d.order_no) === oNorm);
            if (!found) {
                orderIn.className = 'is-error';
                statusPill.className = 'status-pill is-error';
                statusPill.textContent = 'Order No not found in Tracking MX.';
                submitBtn.disabled = true;
                return;
            }

            matchedDevice = found;
            orderIn.className = 'is-valid';
            if (found.gspn && !gspnIn.value) {
                gspnIn.value = found.gspn;
            }

            const dupOther = gNorm
                ? state.devices.find((d) => d.id !== found.id && norm(d.gspn) === gNorm)
                : null;

            if (dupOther) {
                gspnIn.className = 'is-error';
                statusPill.className = 'status-pill is-error';
                statusPill.textContent = `GSPN "${gspnIn.value.trim()}" is already assigned to Order No ${dupOther.order_no}.`;
                submitBtn.disabled = true;
                return;
            }

            gspnIn.className = gNorm ? 'is-valid' : '';
            const stage = found.cs_return_date
                ? 'Returned'
                : found.qc_sent_date
                    ? 'In Transit to Branch'
                    : found.qc_receive_date
                        ? 'In Smouha'
                        : 'In Transit from Branch';

            statusPill.className = 'status-pill is-ok';
            statusPill.textContent = `✓ Matched ID #${found.id} · ${found.branch} · ${stage}`;
            submitBtn.disabled = !gspnIn.value.trim();
        }

        orderIn.addEventListener('input', checkMatch);
        gspnIn.addEventListener('input', checkMatch);

        submitBtn.addEventListener('click', async () => {
            if (!matchedDevice) return;
            const newGspn = gspnIn.value.trim();
            if (!newGspn) return toast('Enter a GSPN value.', 'error');

            submitBtn.disabled = true;
            submitBtn.innerHTML = '<span class="spinner"></span> Saving...';
            try {
                const { error } = await sb
                    .from('logistics_mx_devices')
                    .update({ gspn: newGspn })
                    .eq('id', matchedDevice.id);
                if (error) {
                    if (error.code === '23505') throw new Error(`GSPN "${newGspn}" is already used by another order.`);
                    throw error;
                }
                await loadData();
                toast(`Updated GSPN for ${matchedDevice.order_no} → ${newGspn}`, 'ok');
                checkMatch();
            } catch (err) {
                toast(err.message || 'Could not update GSPN.', 'error');
            } finally {
                submitBtn.textContent = 'Submit GSPN';
                checkMatch();
            }
        });

        root.appendChild(el('div', { className: 'card gspn-card' }, [
            el('h3', { className: 'card-title', text: 'Update GSPN Number' }),
            el('p', { className: 'card-subtitle', text: 'Single-table sync: updating GSPN updates CS & QC views immediately.' }),
            el('div', { style: 'margin-top:16px' }, [
                el('label', { text: 'Order No' }),
                orderIn,
                statusPill
            ]),
            el('div', { style: 'margin:16px 0 18px' }, [
                el('label', { text: 'GSPN Service Order No' }),
                gspnIn
            ]),
            submitBtn
        ]));
    }

    // ==================== QC TAB 2: RECEIVE DEVICES (FROM CS) ====================
    function renderQcReceive(initialBranch) {
        renderReceiveScreen({
            title: 'Receive Devices (Branch → Smouha)',
            subtitle: 'Mark incoming devices physically received at Smouha QC to stamp QC Receive Date = today.',
            emptyText: 'No pending incoming devices from branches.',
            actionLabel: 'Receive Selected',
            initialBranch,
            getRows: () => state.devices.filter((d) => !d.qc_receive_date && !d.cs_return_date),
            getDriver: (d) => d.inbound_driver,
            driverTip: 'Inbound driver carrying the device from the branch to Smouha.',
            onConfirm: async (ids) => {
                const today = todayIso();
                const rep = normUser(state.user.username);
                const { error } = await sb
                    .from('logistics_mx_devices')
                    .update({ qc_receive_date: today, qc_received_by: rep })
                    .in('id', ids)
                    .is('qc_receive_date', null);
                if (error) throw error;
                toast(`Received ${ids.length} device(s) in Smouha QC (${today})`, 'ok');
            },
            onAfter: (b) => renderQcReceive(b)
        });
    }

    // ==================== QC TAB 3: SENT DEVICES (SMOUHA → BRANCH) ====================
    function renderQcSent(initialBranch) {
        const root = document.getElementById('tabContent');
        root.innerHTML = '';

        const unsent = state.devices.filter((d) => d.qc_receive_date && !d.qc_sent_date && !d.cs_return_date);
        const branches = allBranchNames();

        const branchSel = el('select', { style: 'max-width:220px' }, [
            el('option', { value: 'ALL', text: 'All Branches' })
        ].concat(branches.map((b) => el('option', { value: b, text: b }))));
        branchSel.value = initialBranch || 'ALL';

        const driverSel = el('select', { style: 'max-width:240px' }, [
            el('option', { value: '', text: state.drivers.length ? 'Select driver...' : 'No drivers found in profiles' })
        ].concat(state.drivers.map((d) => el('option', { value: d, text: d }))));

        const selectAll = el('input', { type: 'checkbox' });
        const tbody = el('tbody', {});
        const selectionBar = el('div', { className: 'selection-bar' });
        const selectionText = el('span', { className: 'selection-count' });
        const submitBtn = el('button', { type: 'button', className: 'btn', text: 'Submit Selected' });
        const countBadge = el('span', { className: 'badge-count', text: String(unsent.length) });

        let visibleChecks = [];
        let driverCells = [];

        function updateSelectionBar() {
            const count = visibleChecks.filter((c) => c.checked).length;
            selectionText.textContent = `${count} device(s) ready to dispatch`;
            selectionBar.classList.toggle('open', count > 0);
            visibleChecks.forEach((c) => {
                c.closest('tr')?.classList.toggle('is-selected', c.checked);
            });
        }

        function renderRows() {
            const bf = branchSel.value || 'ALL';
            const filtered = bf === 'ALL'
                ? unsent
                : unsent.filter((d) => String(d.branch || '').toLowerCase() === bf.toLowerCase());

            tbody.innerHTML = '';
            visibleChecks = [];
            driverCells = [];
            selectAll.checked = false;
            selectAll.disabled = filtered.length === 0;
            countBadge.textContent = String(filtered.length);

            if (filtered.length === 0) {
                tbody.appendChild(el('tr', {}, [
                    el('td', { colspan: '7', className: 'empty-cell', text: 'No unsent devices in Smouha.' })
                ]));
                updateSelectionBar();
                return;
            }

            filtered.forEach((d) => {
                const cb = el('input', { type: 'checkbox', value: String(d.id) });
                cb.addEventListener('change', () => {
                    selectAll.checked = visibleChecks.length > 0 && visibleChecks.every((x) => x.checked);
                    updateSelectionBar();
                });
                const dIn = el('input', {
                    type: 'text',
                    value: driverSel.value || '',
                    placeholder: 'Select driver above',
                    readonly: true
                });
                visibleChecks.push(cb);
                driverCells.push(dIn);
                tbody.appendChild(el('tr', {}, [
                    el('td', { style: 'width:38px' }, [cb]),
                    el('td', { text: String(d.id), style: 'font-variant-numeric:tabular-nums' }),
                    el('td', { text: d.order_no }),
                    el('td', { text: d.gspn || '—' }),
                    el('td', { text: d.qc_receive_date }),
                    el('td', { text: d.branch }),
                    el('td', {}, [dIn])
                ]));
            });
            updateSelectionBar();
        }

        driverSel.addEventListener('change', () => {
            const val = driverSel.value || '';
            driverCells.forEach((inp) => {
                inp.value = val;
                inp.classList.remove('pulse-sync');
                void inp.offsetWidth;
                inp.classList.add('pulse-sync');
            });
        });

        selectAll.addEventListener('change', () => {
            visibleChecks.forEach((c) => { c.checked = selectAll.checked; });
            updateSelectionBar();
        });
        branchSel.addEventListener('change', renderRows);

        submitBtn.addEventListener('click', async () => {
            const chosenDriver = driverSel.value;
            if (!chosenDriver) return toast('Select a Driver at the top before submitting.', 'error');
            const ids = visibleChecks.filter((c) => c.checked).map((c) => Number(c.value));
            if (ids.length === 0) return toast('Select at least one device.', 'error');

            const currentBranch = branchSel.value;
            submitBtn.disabled = true;
            submitBtn.innerHTML = '<span class="spinner"></span> Sending...';
            try {
                const today = todayIso();
                const rep = normUser(state.user.username);
                const { error } = await sb
                    .from('logistics_mx_devices')
                    .update({
                        qc_sent_date: today,
                        qc_sent_by: rep,
                        outbound_driver: chosenDriver
                    })
                    .in('id', ids)
                    .is('qc_sent_date', null);
                if (error) throw error;
                await loadData();
                toast(`Sent ${ids.length} device(s) back to branches (Driver: ${chosenDriver})`, 'ok');
                renderQcSent(currentBranch);
            } catch (err) {
                toast(err.message || 'Dispatch failed.', 'error');
            } finally {
                submitBtn.disabled = false;
                submitBtn.textContent = 'Submit Selected';
            }
        });

        selectionBar.appendChild(selectionText);
        selectionBar.appendChild(submitBtn);

        root.appendChild(el('div', { className: 'card' }, [
            el('div', { className: 'card-head' }, [
                el('div', {}, [
                    el('h3', { className: 'card-title' }, ['Sent Devices (Smouha → Branch)', countBadge]),
                    el('p', { className: 'card-subtitle', text: 'Select the outbound driver once at the top, then tick devices to dispatch back.' })
                ])
            ]),
            el('div', { className: 'control-strip' }, [
                el('div', { className: 'field', style: 'min-width:210px' }, [
                    el('label', {}, [tip('Branch Filter', 'Filter devices currently in Smouha by their original branch.')]),
                    branchSel
                ]),
                el('div', { className: 'field', style: 'min-width:240px' }, [
                    el('label', {}, [tip('Driver (mandatory — from System Users)', 'The outbound driver carrying these devices from Smouha back to the branch. Synced from Settings → User Roles.')]),
                    driverSel
                ])
            ]),
            selectionBar,
            el('div', { className: 'table-wrap' }, [
                el('table', {}, [
                    el('thead', {}, [
                        el('tr', {}, [
                            el('th', { style: 'width:38px' }, [selectAll]),
                            thTip('ID', 'Auto-assigned Tracking MX record ID.'),
                            thTip('Order No', 'Service order number (Remedy, Access, or GSPN).'),
                            thTip('GSPN', 'Samsung GSPN service order number (if assigned).'),
                            thTip('QC Receive Date', 'Date Smouha QC physically received this device. Used to compute Maintenance Days.'),
                            thTip('Branch', 'Destination branch where the device will return.', { right: true }),
                            thTip('Driver (Locked)', 'Auto-filled and locked from the Driver dropdown above.', { right: true })
                        ])
                    ]),
                    tbody
                ])
            ])
        ]));

        renderRows();
    }

    // ==================== BOOT ====================
    document.addEventListener('DOMContentLoaded', bootstrap);
})();
