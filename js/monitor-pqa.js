/* ============================================================================
 * 2026 Samsung PQA KPI Dashboard — CE Only (VD + DA)
 * Injects a "PQA KPIs" button into #monitorPage's existing Table/Dashboard switch.
 * Reads ONLY lightweight projected columns from public.orders (zero select('*')).
 * Depends strictly on daily-collected KE orders (never GSPN completed search).
 * ============================================================================ */
(() => {
    const page = document.getElementById('monitorPage');
    if (!page) return;

    const PQA_SELECT_COLS = [
        'so', 'branch', 'date', 'days', 'status', 'gspn_status', 'reason', 'service_type',
        'model', 'io', 'return', 'gspn_redo_flag', 'b2b_flag', 'gspn_high_priority',
        'call_received_at', 'customer_preferred_date', 'asc_first_app_at', 'cc_first_app_at',
        'unit_received_at', 'repair_completed_at', 'repair_level', 'repair_code',
        'st_target_model', 'st_decision_code', 'st_onboarding_time'
    ].join(',');

    const esc = v => (window.escapeHtml || String)(v ?? '');
    const formatPct = n => (Number.isFinite(n) ? `${n.toFixed(2)}%` : '—');

    function getCeDivision(model) {
        const m = String(model || '').toUpperCase().trim();
        if (!m) return 'OTHER';
        if (m.startsWith('SM-') || /\bSM-[A-Z0-9]/.test(m)) return 'MX';
        if (m.includes('VDE')) return 'VD';
        if (m.includes('REF')) return 'DA_REF';
        if (m.includes('ACN')) return 'DA_AC';
        if (m.includes('WSM')) return 'DA';
        const clean = m.replace(/^UNKNOWN\s+/, '');
        if (/^(UA|UN|UE|QA|QE|QN|LQ|LS|LH|HG|PS|LA|LE|LN|QM|QB|QH|LU|LC|LF|LT|HW|MX|VL)/.test(clean)) return 'VD';
        if (/^(RT|RS|RB|RF|RR|RZ|RH|RL|BRB)/.test(clean)) return 'DA_REF';
        if (/^(AR|AQ|AC|AJ|AM|AS)/.test(clean)) return 'DA_AC';
        if (/^(WW|WA|WF|WD|WV|WR|DV|DF|DW|MG|MC|MS|ME|MW|NQ|NV|NE|NX|NZ|NK|GE|CE|VC|VS|VR|VU|SC)/.test(clean)) return 'DA';
        return 'OTHER';
    }

    function isVd(div) { return div === 'VD'; }
    function isDa(div) { return div === 'DA' || div === 'DA_REF' || div === 'DA_AC'; }
    function isCe(div) { return isVd(div) || isDa(div); }

    function isInWarranty(io) {
        const s = String(io || '').trim().toUpperCase();
        return s === 'IW' || s === 'IN' || s === 'I' || s === 'LP' || s === 'IN WARRANTY' || s === 'IN-WARRANTY';
    }

    function isCompletedOrder(o) {
        const g = String(o.gspn_status || '').toLowerCase();
        const k = String(o.status || '').toLowerCase();
        if (o.repair_completed_at) return true;
        if (g.includes('repair completed') || g.includes('goods delivered') || g.includes('warranty submitted') || g.includes('st035') || g.includes('st040') || g.includes('st055')) return true;
        if (k === 'complete') return true;
        return false;
    }

    function isCancelledOrder(o) {
        const g = String(o.gspn_status || '').toLowerCase();
        const k = String(o.status || '').toLowerCase();
        return g.includes('cancel') || g.includes('decline') || g.includes('st050') || g.includes('st051') || g.includes('st052') || g.includes('st033') || k === 'cancel';
    }

    function isOpenPendingOrder(o) {
        return !isCompletedOrder(o) && !isCancelledOrder(o);
    }

    function dayStartMs(tsOrDateStr) {
        if (!tsOrDateStr) return null;
        const s = String(tsOrDateStr).trim();
        let ms = NaN;
        if (/^\d{4}-\d{2}-\d{2}T/.test(s)) {
            ms = Date.parse(s);
        } else if (typeof window.parseKeDateMs === 'function') {
            ms = window.parseKeDateMs(s, NaN);
        } else {
            ms = Date.parse(s);
        }
        if (!Number.isFinite(ms)) return null;
        const d = new Date(ms);
        return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    }

    function diffDays(laterMs, earlierMs) {
        if (!Number.isFinite(laterMs) || !Number.isFinite(earlierMs)) return null;
        return Math.round((laterMs - earlierMs) / 86400000);
    }

    function yearMonthOf(tsOrDateStr) {
        const ms = dayStartMs(tsOrDateStr);
        if (ms === null) return '';
        const d = new Date(ms);
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    }

    // 2026 PQA 80%-100% linear scoring + >=120% +5 bonus rule
    function scoreKpi(actual, target, maxPoints, lowerIsBetter) {
        if (!Number.isFinite(actual) || target <= 0) return { ratio: null, points: null, state: 'na' };
        let ratio;
        if (lowerIsBetter) {
            if (actual === 0) return { ratio: 1.5, points: maxPoints + 5, state: 'bonus' };
            ratio = target / actual;
        } else {
            ratio = actual / target;
        }
        if (ratio >= 1.2) return { ratio, points: maxPoints + 5, state: 'bonus' };
        if (ratio >= 1.0) return { ratio, points: maxPoints, state: 'pass' };
        if (ratio >= 0.8) {
            const pts = ((ratio - 0.8) / 0.2) * maxPoints;
            return { ratio, points: pts, state: 'warn' };
        }
        return { ratio, points: 0, state: 'fail' };
    }

    function buildTooltipLines(c) {
        const achTxt = c.score.ratio !== null ? `${Math.min(c.score.ratio * 100, 999).toFixed(1)}%` : 'N/A';
        let placement = 'No data yet for the current filter/month.';
        if (c.actual !== null && c.score.ratio !== null) {
            const dirText = c.lower ? `Target (${c.target}%) ÷ Actual (${c.actual.toFixed(2)}%)` : `Actual (${c.actual.toFixed(2)}%) ÷ Target (${c.target}%)`;
            if (c.score.state === 'bonus') {
                placement = c.lower && c.actual === 0
                    ? `0% error rate → Automatic ≥120% bonus: Full ${c.maxPts} + 5 = ${(c.maxPts + 5).toFixed(1)} pts`
                    : `${dirText} = ${achTxt} (≥120% → Full ${c.maxPts} + 5 bonus = ${c.score.points.toFixed(1)} pts)`;
            } else if (c.score.state === 'pass') {
                placement = `${dirText} = ${achTxt} (100%–119% → Full ${c.maxPts} pts)`;
            } else if (c.score.state === 'warn') {
                placement = `${dirText} = ${achTxt} (80%–99% prorated → ((${achTxt} - 80%) ÷ 20%) × ${c.maxPts} = ${c.score.points.toFixed(1)} pts)`;
            } else {
                placement = `${dirText} = ${achTxt} (<80% → 0.0 pts)`;
            }
        }
        return {
            what: c.what || '',
            how: c.how || '',
            source: c.source || '',
            placement,
            calc: c.actual !== null ? `${c.num} ÷ ${c.den} = ${c.actual.toFixed(2)}% (Target ${c.lower ? '≤' : '≥'} ${c.target}%)` : `${c.num} / ${c.den} — awaiting data`
        };
    }

    function init() {
        const switcher = page.querySelector('.md-switch');
        const table = document.getElementById('monitorTableArea');
        const dashboard = page.querySelector('.md-dashboard');
        if (!switcher || !table) return;

        const pqaBtn = document.createElement('button');
        pqaBtn.type = 'button';
        pqaBtn.dataset.view = 'pqa';
        pqaBtn.setAttribute('aria-pressed', 'false');
        pqaBtn.textContent = 'PQA KPIs (CE)';
        switcher.appendChild(pqaBtn);

        const panel = document.createElement('section');
        panel.className = 'pqa-dashboard';
        panel.hidden = true;
        panel.setAttribute('aria-label', '2026 CE PQA KPI Dashboard');
        table.before(panel);

        let allCeOrders = [];
        let loadedOnce = false;
        let isLoading = false;
        let selectedBranch = '';
        let selectedDiv = 'CE';
        let gspnOnly = true;
        const now = new Date();
        let selectedMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
        let lastCards = [];

        function setPqaVisible(show) {
            panel.hidden = !show;
            if (show) {
                table.classList.add('md-table-hidden');
                if (dashboard) dashboard.hidden = true;
                switcher.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.view === 'pqa')));
                if (!loadedOnce && !isLoading) loadOrders();
                else render();
            }
        }

        switcher.addEventListener('click', e => {
            const btn = e.target.closest('button[data-view]');
            if (!btn) return;
            if (btn.dataset.view === 'pqa') {
                e.stopPropagation();
                setPqaVisible(true);
            } else {
                panel.hidden = true;
                pqaBtn.setAttribute('aria-pressed', 'false');
            }
        }, true);

        async function loadOrders() {
            if (typeof fetchAllRecords !== 'function') return;
            isLoading = true;
            panel.innerHTML = `<div class="pqa-loading">Loading CE orders for live PQA KPI calculation...</div>`;
            try {
                const rows = await fetchAllRecords('orders', null, null, { select: PQA_SELECT_COLS });
                allCeOrders = (rows || []).filter(r => {
                    const div = getCeDivision(r.model);
                    return isCe(div) && r.b2b_flag !== true;
                }).map(r => ({ ...r, _div: getCeDivision(r.model) }));
                loadedOnce = true;
            } catch (err) {
                panel.innerHTML = `<div class="pqa-error">Failed to load KPI data: ${esc(err.message)}</div>`;
            } finally {
                isLoading = false;
                render();
            }
        }

        function computeKpis() {
            const todayMs = dayStartMs(new Date().toISOString());
            const branches = [...new Set(allCeOrders.map(o => String(o.branch || '').trim()).filter(Boolean))].sort();

            const scoped = allCeOrders.filter(o => {
                if (gspnOnly && !String(o.gspn_status || '').trim()) return false;
                if (selectedBranch && String(o.branch || '').trim() !== selectedBranch) return false;
                if (selectedDiv === 'VD' && !isVd(o._div)) return false;
                if (selectedDiv === 'DA' && !isDa(o._div)) return false;
                return true;
            });
            const syncedCount = allCeOrders.filter(o => Boolean(String(o.gspn_status || '').trim())).length;

            const openCe = scoped.filter(isOpenPendingOrder);
            const completedMonth = scoped.filter(o => {
                if (!isCompletedOrder(o)) return false;
                const refDate = o.repair_completed_at || o.date;
                return yearMonthOf(refDate) === selectedMonth;
            });

            // 1. EX-LTP (CE, 1%, 50 pts) — Open CE > 14 days / Open CE total
            const exLtpItems = openCe.filter(o => {
                const d = diffDays(todayMs, dayStartMs(o.date));
                return d !== null && d > 14;
            });
            const exLtpVal = openCe.length ? (exLtpItems.length / openCe.length) * 100 : null;

            // 2. IW LTP VD (4%, 50 pts) & DA (5%, 50 pts)
            const iwVdPending = openCe.filter(o => isVd(o._div) && isInWarranty(o.io));
            const iwVdComp = completedMonth.filter(o => isVd(o._div) && isInWarranty(o.io));
            const iwVdLtp = iwVdPending.filter(o => {
                const d = diffDays(todayMs, dayStartMs(o.date));
                const svc = String(o.service_type || '').toUpperCase();
                const thr = (svc === 'CI' || svc === 'PS') ? 3 : 7;
                return d !== null && d >= thr;
            });
            const iwVdDenom = iwVdPending.length + iwVdComp.length;
            const iwVdVal = iwVdDenom ? (iwVdLtp.length / iwVdDenom) * 100 : null;

            const iwDaPending = openCe.filter(o => isDa(o._div) && isInWarranty(o.io));
            const iwDaComp = completedMonth.filter(o => isDa(o._div) && isInWarranty(o.io));
            const iwDaLtp = iwDaPending.filter(o => {
                const d = diffDays(todayMs, dayStartMs(o.date));
                const svc = String(o.service_type || '').toUpperCase();
                const thr = (svc === 'CI' || svc === 'PS') ? 3 : (o._div === 'DA_REF' || o._div === 'DA_AC') ? 5 : 7;
                return d !== null && d >= thr;
            });
            const iwDaDenom = iwDaPending.length + iwDaComp.length;
            const iwDaVal = iwDaDenom ? (iwDaLtp.length / iwDaDenom) * 100 : null;

            // 3. REDO (VD 0.30% / 100 pts, DA 0.40% / 100 pts) — uses GSPN REDO flag OR KE 30-day Return flag
            const isRedo30 = o => o.gspn_redo_flag === true || String(o.return || '').toLowerCase().startsWith('return');
            const compVd = completedMonth.filter(o => isVd(o._div));
            const compDa = completedMonth.filter(o => isDa(o._div));
            const redoVdHits = compVd.filter(isRedo30);
            const redoDaHits = compDa.filter(isRedo30);
            const redoVdVal = compVd.length ? (redoVdHits.length / compVd.length) * 100 : null;
            const redoDaVal = compDa.length ? (redoDaHits.length / compDa.length) * 100 : null;

            // 4. IH Visit Appointment (CE, 5%, 50 pts) — Completed date > 1st Appointment date
            const ihWithApp = completedMonth.filter(o => {
                const svc = String(o.service_type || '').toUpperCase();
                return svc.includes('IH') && (o.asc_first_app_at || o.cc_first_app_at) && o.repair_completed_at;
            });
            const ihLate = ihWithApp.filter(o => {
                const appMs = dayStartMs(o.asc_first_app_at || o.cc_first_app_at);
                const compMs = dayStartMs(o.repair_completed_at);
                return appMs !== null && compMs !== null && compMs > appMs;
            });
            const ihAppVal = ihWithApp.length ? (ihLate.length / ihWithApp.length) * 100 : null;

            // 5. NDR — DA Next Day Repair (85%, 50 pts)
            const daIhComp = compDa.filter(o => {
                const svc = String(o.service_type || '').toUpperCase();
                return svc.includes('IH') && o.repair_completed_at && (o.call_received_at || o.customer_preferred_date);
            });
            const daNdrHit = daIhComp.filter(o => {
                const compMs = dayStartMs(o.repair_completed_at);
                const callMs = dayStartMs(o.call_received_at);
                const prefMs = dayStartMs(o.customer_preferred_date);
                const nextDayOk = callMs !== null && compMs !== null && (compMs - callMs) <= 86400000;
                const prefOk = prefMs !== null && compMs !== null && compMs <= prefMs;
                return nextDayOk || prefOk;
            });
            const ndrVal = daIhComp.length ? (daNdrHit.length / daIhComp.length) * 100 : null;

            // 6. SmartThings — DA (50%, 25 pts) & VD (50%, 25 pts)
            const isStConnected = o => Boolean(String(o.st_decision_code || '').trim() || o.st_onboarding_time);
            const stDaTarget = compDa.filter(o => o.st_target_model === true);
            const stDaConn = stDaTarget.filter(isStConnected);
            const stVdTarget = compVd.filter(o => o.st_target_model === true);
            const stVdConn = stVdTarget.filter(isStConnected);
            const stDaVal = stDaTarget.length ? (stDaConn.length / stDaTarget.length) * 100 : null;
            const stVdVal = stVdTarget.length ? (stVdConn.length / stVdTarget.length) * 100 : null;

            // 7. Components Repair — VD (92%, 100 pts) — displays collected repair_level rows pending SEEG code confirmation
            const compVdWithLevel = compVd.filter(o => String(o.repair_level || '').trim() !== '');
            const levelBreakdown = {};
            compVdWithLevel.forEach(o => {
                const k = String(o.repair_level).trim();
                levelBreakdown[k] = (levelBreakdown[k] || 0) + 1;
            });

            const cards = [
                {
                    id: 'ex_ltp', title: 'EX-LTP (CE)', target: 1, maxPts: 50, lower: true,
                    actual: exLtpVal, num: exLtpItems.length, den: openCe.length,
                    badge: 'READY NOW', note: 'Open CE SOs > 14 days ÷ Open CE pending', items: exLtpItems,
                    what: 'Excessive Long Term Pending — tracks open CE repairs sitting past 14 days (lower is better).',
                    how: 'Open CE SOs > 14 days old ÷ Total open CE pending SOs.',
                    source: 'orders.date, orders.model (CE), orders.gspn_status'
                },
                {
                    id: 'iw_ltp_vd', title: 'IW LTP — VD', target: 4, maxPts: 50, lower: true,
                    actual: iwVdVal, num: iwVdLtp.length, den: iwVdDenom,
                    badge: 'LIVE (DAILY TRACK)', note: `${iwVdPending.length} pending + ${iwVdComp.length} completed`, items: iwVdLtp,
                    what: 'In-Warranty Long Term Pending for TV/VD — open IW repairs past age limit (lower is better).',
                    how: 'Open IW VD SOs ≥ 7 days (≥ 3d CI/PS) ÷ (IW VD pending + IW VD completed in month).',
                    source: 'orders.date, orders.io (IW), orders.model (VD), orders.gspn_status'
                },
                {
                    id: 'iw_ltp_da', title: 'IW LTP — DA', target: 5, maxPts: 50, lower: true,
                    actual: iwDaVal, num: iwDaLtp.length, den: iwDaDenom,
                    badge: 'LIVE (DAILY TRACK)', note: `${iwDaPending.length} pending + ${iwDaComp.length} completed`, items: iwDaLtp,
                    what: 'In-Warranty Long Term Pending for Home Appliances (DA) — open IW repairs past age limit (lower is better).',
                    how: 'Open IW DA SOs ≥ 5d (REF/AC) or ≥ 7d (other DA) ÷ (IW DA pending + IW DA completed in month).',
                    source: 'orders.date, orders.io (IW), orders.model (DA), orders.gspn_status'
                },
                {
                    id: 'redo_vd', title: 'REDO — VD (C-RRR)', target: 0.3, maxPts: 100, lower: true,
                    actual: redoVdVal, num: redoVdHits.length, den: compVd.length,
                    badge: 'NEEDS COLLECTION', note: 'GSPN REDO flag OR KE 30-day Return', items: redoVdHits,
                    what: 'Repeated repair rate for TV/VD — same product repaired again within 30 days (lower is better).',
                    how: 'Completed VD SOs with GSPN REDO=Y OR KE 30-day Return flag ÷ Total completed VD SOs.',
                    source: 'orders.gspn_redo_flag (Search row) + orders.return (30-day trigger)'
                },
                {
                    id: 'redo_da', title: 'REDO — DA (C-RRR)', target: 0.4, maxPts: 100, lower: true,
                    actual: redoDaVal, num: redoDaHits.length, den: compDa.length,
                    badge: 'NEEDS COLLECTION', note: 'GSPN REDO flag OR KE 30-day Return', items: redoDaHits,
                    what: 'Repeated repair rate for Home Appliances (DA) — same product repaired again within 30 days (lower is better).',
                    how: 'Completed DA SOs with GSPN REDO=Y OR KE 30-day Return flag ÷ Total completed DA SOs.',
                    source: 'orders.gspn_redo_flag (Search row) + orders.return (30-day trigger)'
                },
                {
                    id: 'ih_app', title: 'IH Visit Appointment', target: 5, maxPts: 50, lower: true,
                    actual: ihAppVal, num: ihLate.length, den: ihWithApp.length,
                    badge: 'NEEDS #moretailid5', note: 'Completed > 1st App date ÷ Completed IH with App', items: ihLate,
                    what: 'Share of In-Home repairs finished on a later calendar day than the 1st promised appointment (lower is better).',
                    how: 'Completed IH SOs where [Repair Completed day > ASC 1st App day] ÷ Completed IH SOs with 1st App.',
                    source: 'GSPN #moretailid5: asc_first_app_at (fallback cc_first_app_at) & repair_completed_at'
                },
                {
                    id: 'ndr_da', title: 'NDR — DA Next Day', target: 85, maxPts: 50, lower: false,
                    actual: ndrVal, num: daNdrHit.length, den: daIhComp.length,
                    badge: 'NEEDS #moretailid5', note: 'Next day or ≤ Preferred Date ÷ DA IH completed', items: daIhComp,
                    what: 'DA Next Day Repair — share of in-home appliance repairs completed by next day or preferred date (higher is better).',
                    how: 'Completed DA IH SOs where [Completed - Call Received ≤ 1 day] OR [Completed ≤ Preferred Date] ÷ Completed DA IH SOs.',
                    source: 'GSPN #moretailid5: call_received_at, customer_preferred_date, repair_completed_at'
                },
                {
                    id: 'st_da', title: 'SmartThings — DA', target: 50, maxPts: 25, lower: false,
                    actual: stDaVal, num: stDaConn.length, den: stDaTarget.length,
                    badge: 'NEEDS #moretailid7', note: 'Connected ÷ Target Wi-Fi DA completed', items: stDaTarget,
                    what: 'Share of eligible Wi-Fi DA appliances connected to Samsung SmartThings during service (higher is better).',
                    how: 'Target DA SOs with SmartThings code/time ÷ Total SmartThings target DA completed SOs.',
                    source: 'GSPN #moretailid7: st_target_model, st_decision_code, st_onboarding_time'
                },
                {
                    id: 'st_vd', title: 'SmartThings — VD', target: 50, maxPts: 25, lower: false,
                    actual: stVdVal, num: stVdConn.length, den: stVdTarget.length,
                    badge: 'NEEDS #moretailid7', note: 'Connected ÷ Target Wi-Fi VD completed', items: stVdTarget,
                    what: 'Share of eligible Wi-Fi TV/VD devices connected to Samsung SmartThings during service (higher is better).',
                    how: 'Target VD SOs with SmartThings code/time ÷ Total SmartThings target VD completed SOs.',
                    source: 'GSPN #moretailid7: st_target_model, st_decision_code, st_onboarding_time'
                },
                {
                    id: 'comp_vd', title: 'Components Repair — VD', target: 92, maxPts: 100, lower: false,
                    actual: null, num: compVdWithLevel.length, den: compVd.length,
                    badge: 'CONFIRM CODES',
                    note: Object.keys(levelBreakdown).length
                        ? Object.entries(levelBreakdown).map(([k, v]) => `${k}: ${v}`).join(' · ')
                        : 'Collect #moretailid7 repair_level to break down',
                    items: compVdWithLevel,
                    what: 'Component-level repair rate for TV/VD instead of full assembly replacement (higher is better).',
                    how: 'Tracks Defect Type / Repair Level & Repair Code breakdown (awaiting exact qualifying code list from SEEG).',
                    source: 'GSPN #moretailid7: repair_level & repair_code'
                }
            ].map(c => ({ ...c, score: scoreKpi(c.actual, c.target, c.maxPts, c.lower) }));

            const totalProjected = cards.reduce((s, c) => s + (c.score.points || 0), 0);
            const totalMaxMeasured = cards.filter(c => c.score.points !== null).reduce((s, c) => s + c.maxPts, 0);

            return { branches, openCount: openCe.length, compCount: completedMonth.length, syncedCount, totalCeCount: allCeOrders.length, cards, totalProjected, totalMaxMeasured };
        }

        function render() {
            const { branches, openCount, compCount, syncedCount, totalCeCount, cards, totalProjected, totalMaxMeasured } = computeKpis();
            lastCards = cards;

            panel.innerHTML = `
                <div class="md-heading">
                    <div>
                        <span class="md-eyebrow">2026 Samsung PQA · Daily KE Data</span>
                        <h2>CE KPI Scorecard (VD + DA)</h2>
                        <p>Calculated strictly from KE System's daily-collected orders (MX phones &amp; B2B excluded). Click any card to inspect the SOs.</p>
                    </div>
                    <div class="pqa-filters">
                        <select id="pqaBranchFilter" aria-label="Branch filter">
                            <option value="">All Branches</option>
                            ${branches.map(b => `<option value="${esc(b)}" ${b === selectedBranch ? 'selected' : ''}>${esc(b)}</option>`).join('')}
                        </select>
                        <select id="pqaDivFilter" aria-label="Division filter">
                            <option value="CE" ${selectedDiv === 'CE' ? 'selected' : ''}>All CE (VD + DA)</option>
                            <option value="VD" ${selectedDiv === 'VD' ? 'selected' : ''}>VD Only</option>
                            <option value="DA" ${selectedDiv === 'DA' ? 'selected' : ''}>DA Only</option>
                        </select>
                        <input id="pqaMonthFilter" type="month" value="${esc(selectedMonth)}" aria-label="Month filter" />
                        <select id="pqaScopeFilter" aria-label="Data scope filter">
                            <option value="gspn" ${gspnOnly ? 'selected' : ''}>GSPN-Synced Only (${syncedCount})</option>
                            <option value="all" ${!gspnOnly ? 'selected' : ''}>All KE CE Orders (${totalCeCount})</option>
                        </select>
                        <button id="pqaRefreshBtn" type="button">🔄 Refresh</button>
                    </div>
                </div>

                <div class="pqa-summary-bar">
                    <span>Open CE Pending: <strong>${openCount}</strong></span>
                    <span>Completed (${esc(selectedMonth)}): <strong>${compCount}</strong></span>
                    <span>Projected Measured Points: <strong>${totalProjected.toFixed(1)}</strong> / ${totalMaxMeasured} pts</span>
                </div>

                <div class="pqa-grid">
                    ${cards.map((c, idx) => {
                        const tt = buildTooltipLines(c);
                        return `
                        <button type="button" class="pqa-card is-${c.score.state}" data-pqa-idx="${idx}">
                            <div class="pqa-card-top">
                                <span class="pqa-title">${esc(c.title)}</span>
                                <span class="pqa-card-actions">
                                    <span class="pqa-badge">${esc(c.badge)}</span>
                                    <span class="pqa-help" tabindex="0" role="button" aria-label="Explain ${esc(c.title)}">?
                                        <span class="pqa-tooltip" role="tooltip">
                                            <strong>What it is:</strong> ${esc(tt.what)}<br>
                                            <strong>How it's measured:</strong> ${esc(tt.how)}<br>
                                            <strong>Source:</strong> ${esc(tt.source)}<br>
                                            <strong>Current calc:</strong> ${esc(tt.calc)}<br>
                                            <strong>Score placement:</strong> ${esc(tt.placement)}
                                        </span>
                                    </span>
                                </span>
                            </div>
                            <div class="pqa-value">${c.actual !== null ? formatPct(c.actual) : '—'}</div>
                            <div class="pqa-meta">
                                <span>Target: <strong>${c.lower ? '≤' : '≥'} ${c.target}%</strong></span>
                                <span>Count: <strong>${c.num} / ${c.den}</strong></span>
                            </div>
                            <div class="pqa-meta">
                                <span>Points: <strong>${c.score.points !== null ? c.score.points.toFixed(1) : '—'} / ${c.maxPts}</strong></span>
                                <span>Ach: <strong>${c.score.ratio !== null ? `${Math.min(c.score.ratio * 100, 999).toFixed(0)}%` : '—'}</strong></span>
                            </div>
                            <small class="pqa-note">${esc(c.note)}</small>
                        </button>`;
                    }).join('')}
                </div>

                <div class="pqa-excluded">
                    <strong>Excluded / External KPIs (not in GSPN SOs):</strong>
                    R-NPS (IW, Medallia) · OW R-NPS (Medallia) · R-NPS Survey Ratio (Medallia) · Onsite Audits (CS Portal / Manual) · OFS (Ignored)
                </div>
            `;

            panel.querySelector('#pqaBranchFilter').addEventListener('change', e => { selectedBranch = e.target.value; render(); });
            panel.querySelector('#pqaDivFilter').addEventListener('change', e => { selectedDiv = e.target.value; render(); });
            panel.querySelector('#pqaMonthFilter').addEventListener('change', e => { selectedMonth = e.target.value || selectedMonth; render(); });
            panel.querySelector('#pqaScopeFilter').addEventListener('change', e => { gspnOnly = e.target.value === 'gspn'; render(); });
            panel.querySelector('#pqaRefreshBtn').addEventListener('click', loadOrders);
            panel.querySelectorAll('.pqa-help').forEach(help => {
                help.addEventListener('click', e => {
                    e.stopPropagation();
                    const isOpen = help.classList.contains('is-open');
                    panel.querySelectorAll('.pqa-help.is-open').forEach(el => el.classList.remove('is-open'));
                    if (!isOpen) help.classList.add('is-open');
                });
            });
            panel.querySelectorAll('.pqa-card').forEach(btn => {
                btn.addEventListener('click', () => openDrilldown(lastCards[Number(btn.dataset.pqaIdx)]));
            });
        }

        function openDrilldown(card) {
            if (!card) return;
            const overlay = document.querySelector('.md-overlay');
            if (!overlay) return;
            overlay.querySelector('#md-dialog-title').textContent = `${card.title} — ${card.items.length} SO(s)`;
            const body = overlay.querySelector('.md-dialog-body');
            if (!card.items.length) {
                body.innerHTML = `<p style="padding:12px 0; opacity:.8;">No matching orders for the current filter.</p>`;
            } else {
                const rowsHtml = card.items.slice(0, 300).map(o => `
                    <tr>
                        <td>${esc(o.so)}</td>
                        <td>${esc(o.branch || '')}</td>
                        <td>${esc(o.model || '')}</td>
                        <td>${esc(o._div)}</td>
                        <td>${esc(o.date || '')}</td>
                        <td>${esc(o.gspn_status || o.status || '')}</td>
                        <td>${esc(o.reason || '')}</td>
                        <td>${o.st_target_model ? (o.st_decision_code || o.st_onboarding_time ? '✅' : '📱') : ''}</td>
                    </tr>
                `).join('');
                body.innerHTML = `<div class="md-scroll"><table class="md-detail-table"><thead><tr><th>SO</th><th>Branch</th><th>Model</th><th>Div</th><th>Date</th><th>GSPN Status</th><th>Reason</th><th>ST</th></tr></thead><tbody>${rowsHtml}</tbody></table></div>`;
            }
            overlay.hidden = false;
        }
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
})();
