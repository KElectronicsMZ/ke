// ============================================================================
// KE System — Tracking Page: Weekly GSPN Parts Catalog Sync Dock (Isolated)
// ============================================================================
// Scans orders in a date range (default last 150 days / ~5 months), extracts
// unique valid models, compares against gspn_model_sync_log, and queues a
// single `sync_parts_catalog` job in gspn_jobs for the Chrome extension worker.

(function () {
    const EXCLUDE_PREFIXES_MOBILE = /^SM-/i;
    let scannedModels = []; // [{ model, sos, lastSyncedAt, syncStatus, matchedCount, isFresh, selected }]
    let currentPage = 1;
    let pageSize = 50;
    let filterQuery = '';

    function getFilteredModels() {
        const q = String(filterQuery || '').trim().toLowerCase();
        if (!q) return scannedModels;
        return scannedModels.filter((m) => {
            if (String(m.model || '').toLowerCase().includes(q)) return true;
            if (Array.isArray(m.sos) && m.sos.some((so) => String(so || '').toLowerCase().includes(q))) return true;
            return false;
        });
    }

    const el = (id) => document.getElementById(id);

    function setDefaultDates() {
        const fromEl = el('catSyncFromDate');
        const toEl = el('catSyncToDate');
        if (!fromEl || !toEl) return;
        const today = new Date();
        const start = new Date();
        start.setDate(today.getDate() - 150);
        const fmt = (d) =>
            `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        if (!fromEl.value) fromEl.value = fmt(start);
        if (!toEl.value) toEl.value = fmt(today);
    }

    function buildOrdersDateList(startVal, endVal) {
        const list = [];
        const cur = new Date(`${startVal}T00:00:00`);
        const end = new Date(`${endVal}T00:00:00`);
        while (cur <= end) {
            const dd = String(cur.getDate()).padStart(2, '0');
            const mm = String(cur.getMonth() + 1).padStart(2, '0');
            const yyyy = cur.getFullYear();
            list.push(`${dd}-${mm}-${yyyy}`, `${mm}.${dd}.${yyyy}`, `${mm}/${dd}/${yyyy}`, `${dd}.${mm}.${yyyy}`, `${dd}/${mm}/${yyyy}`);
            cur.setDate(cur.getDate() + 1);
        }
        return list;
    }

    function isUsableModel(raw) {
        const m = String(raw || '').trim().toUpperCase();
        if (!m || m.length < 4) return false;
        if (m.includes('UNKNOWN') || m === 'N/A' || m === 'NA' || m === '-') return false;
        return true;
    }

    function formatAge(isoStr) {
        if (!isoStr) return 'Never synced';
        const diffMs = Date.now() - new Date(isoStr).getTime();
        if (isNaN(diffMs) || diffMs < 0) return 'Recently';
        const hours = Math.floor(diffMs / (1000 * 60 * 60));
        if (hours < 1) return 'Just now';
        if (hours < 24) return `${hours}h ago`;
        const days = Math.floor(hours / 24);
        return `${days}d ago`;
    }

    function setStatusMsg(msg, isErr = false) {
        const box = el('catSyncStatus');
        if (!box) return;
        box.textContent = msg;
        box.style.color = isErr ? '#c62828' : 'var(--text-color)';
    }

    function renderSummaryAndList() {
        const summaryEl = el('catSyncSummary');
        const listEl = el('catSyncPreviewList');
        const queueBtn = el('btnCatSyncQueue');
        const skipDays = Math.max(0, Number(el('catSyncSkipDays')?.value) || 0);
        const skipEnabled = Boolean(el('catSyncSkipRecent')?.checked);

        const toSync = scannedModels.filter((m) => m.selected && !(skipEnabled && m.isFresh));
        const freshCount = scannedModels.filter((m) => skipEnabled && m.isFresh).length;
        const selectedCount = scannedModels.filter((m) => m.selected).length;

        if (summaryEl) {
            if (scannedModels.length === 0) {
                summaryEl.textContent = 'No models scanned yet.';
            } else {
                summaryEl.textContent =
                    `Found ${scannedModels.length} unique model(s): ` +
                    `${selectedCount} selected, ${toSync.length} will queue, ${freshCount} fresh (within ${skipDays}d).`;
            }
        }

        if (queueBtn) {
            queueBtn.disabled = toSync.length === 0;
            queueBtn.textContent = toSync.length > 0
                ? `2. Queue Weekly Sync (${toSync.length} model${toSync.length === 1 ? '' : 's'})`
                : '2. Queue Weekly Sync';
        }

        if (listEl) {
            if (scannedModels.length === 0) {
                listEl.innerHTML = '';
                listEl.style.display = 'none';
                return;
            }
            listEl.style.display = 'block';
            const filtered = getFilteredModels();
            const total = filtered.length;
            const totalPages = Math.max(1, Math.ceil(total / pageSize));
            if (currentPage > totalPages) currentPage = totalPages;
            if (currentPage < 1) currentPage = 1;
            const startIdx = total === 0 ? 0 : (currentPage - 1) * pageSize;
            const endIdx = Math.min(total, startIdx + pageSize);
            const pageItems = filtered.slice(startIdx, endIdx);

            const escAttr = (s) => String(s || '').replace(/"/g, '&quot;');
            const wasFocused = document.activeElement?.id === 'catSyncFilterInput';
            const selStart = wasFocused ? document.activeElement.selectionStart : null;
            const selEnd = wasFocused ? document.activeElement.selectionEnd : null;

            const toolbarHtml = `<div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between;padding:6px 8px;border-bottom:1px solid var(--border-color);font-size:11px;position:sticky;top:0;background:var(--card-bg);z-index:1;">
                <div style="display:flex;gap:6px;align-items:center;">
                    <button type="button" id="btnCatSyncSelAll" style="padding:2px 8px;font-size:11px;cursor:pointer;border:1px solid var(--border-color);border-radius:3px;background:var(--bg-color);color:var(--text-color);">Select All</button>
                    <button type="button" id="btnCatSyncSelNone" style="padding:2px 8px;font-size:11px;cursor:pointer;border:1px solid var(--border-color);border-radius:3px;background:var(--bg-color);color:var(--text-color);">Select None</button>
                </div>
                <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;">
                    <input type="text" id="catSyncFilterInput" value="${escAttr(filterQuery)}" placeholder="Filter model or SO..." style="padding:3px 8px;font-size:11px;width:165px;border:1px solid var(--border-color);border-radius:3px;background:var(--bg-color);color:var(--text-color);" />
                    <button type="button" id="btnCatSyncPrev" ${currentPage <= 1 ? 'disabled' : ''} title="Previous page" style="padding:2px 8px;font-size:12px;cursor:pointer;border:1px solid var(--border-color);border-radius:3px;background:var(--bg-color);color:var(--text-color);">◀</button>
                    <span style="font-weight:600;white-space:nowrap;">${total === 0 ? '0' : `${startIdx + 1}–${endIdx}`} of ${total}${filterQuery ? ` (of ${scannedModels.length})` : ''}</span>
                    <select id="catSyncPageSize" title="Results per page" style="padding:2px 4px;font-size:11px;border:1px solid var(--border-color);border-radius:3px;background:var(--bg-color);color:var(--text-color);cursor:pointer;">
                        <option value="20" ${pageSize === 20 ? 'selected' : ''}>20 / page</option>
                        <option value="50" ${pageSize === 50 ? 'selected' : ''}>50 / page</option>
                        <option value="100" ${pageSize === 100 ? 'selected' : ''}>100 / page</option>
                        <option value="200" ${pageSize === 200 ? 'selected' : ''}>200 / page</option>
                        <option value="300" ${pageSize === 300 ? 'selected' : ''}>300 / page</option>
                    </select>
                    <span style="opacity:0.75;white-space:nowrap;">(Page ${currentPage}/${totalPages})</span>
                    <button type="button" id="btnCatSyncNext" ${currentPage >= totalPages ? 'disabled' : ''} title="Next page" style="padding:2px 8px;font-size:12px;cursor:pointer;border:1px solid var(--border-color);border-radius:3px;background:var(--bg-color);color:var(--text-color);">▶</button>
                </div>
            </div>`;
            const rowsHtml = total === 0
                ? `<div style="padding:14px;text-align:center;font-size:12px;opacity:0.75;">No models or orders match "<strong>${escAttr(filterQuery)}</strong>".</div>`
                : pageItems.map((m) => {
                const idx = scannedModels.indexOf(m);
                const willSkip = skipEnabled && m.isFresh;
                const badgeColor = m.syncStatus === 'error'
                    ? '#c62828'
                    : willSkip
                        ? '#2e7d32'
                        : m.lastSyncedAt
                            ? '#ef6c00'
                            : '#546e7a';
                const badgeText = m.syncStatus === 'error'
                    ? `Error (${formatAge(m.lastSyncedAt)})`
                    : willSkip
                        ? `Fresh (${formatAge(m.lastSyncedAt)})`
                        : m.lastSyncedAt
                            ? `Stale (${formatAge(m.lastSyncedAt)})`
                            : 'New';
                const sosArr = Array.isArray(m.sos) ? m.sos : [];
                const sosHtml = sosArr.length > 0
                    ? `<div style="font-size:11px;opacity:0.78;padding-left:22px;font-family:monospace;word-break:break-word;">SO (${sosArr.length}): ${sosArr.join(', ')}</div>`
                    : '';
                return `<label style="display:flex;flex-direction:column;gap:2px;padding:5px 8px;border-bottom:1px solid var(--border-color);font-size:12px;cursor:pointer;">
                    <span style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                        <span style="display:flex;align-items:center;gap:6px;">
                            <input type="checkbox" class="cat-sync-model-chk" data-idx="${idx}" ${m.selected ? 'checked' : ''} />
                            <span style="font-family:monospace;font-weight:600;">${m.model}</span>
                        </span>
                        <span style="color:${badgeColor};font-weight:600;">${badgeText}${m.matchedCount ? ` · ${m.matchedCount}p` : ''}</span>
                    </span>
                    ${sosHtml}
                </label>`;
            }).join('');
            listEl.innerHTML = toolbarHtml + rowsHtml;

            if (wasFocused) {
                const inp = listEl.querySelector('#catSyncFilterInput');
                if (inp) {
                    inp.focus();
                    if (selStart != null && selEnd != null) {
                        try { inp.setSelectionRange(selStart, selEnd); } catch {}
                    }
                }
            }

            listEl.querySelector('#catSyncFilterInput')?.addEventListener('input', (e) => {
                filterQuery = e.target.value;
                currentPage = 1;
                renderSummaryAndList();
            });
            listEl.querySelector('#btnCatSyncPrev')?.addEventListener('click', () => {
                if (currentPage > 1) {
                    currentPage--;
                    renderSummaryAndList();
                    listEl.scrollTop = 0;
                }
            });
            listEl.querySelector('#btnCatSyncNext')?.addEventListener('click', () => {
                if (currentPage < totalPages) {
                    currentPage++;
                    renderSummaryAndList();
                    listEl.scrollTop = 0;
                }
            });
            listEl.querySelector('#catSyncPageSize')?.addEventListener('change', (e) => {
                const next = Number(e.target.value);
                if ([20, 50, 100, 200, 300].includes(next)) {
                    pageSize = next;
                    currentPage = 1;
                    renderSummaryAndList();
                    listEl.scrollTop = 0;
                }
            });

            listEl.querySelector('#btnCatSyncSelAll')?.addEventListener('click', () => {
                filtered.forEach((m) => { m.selected = true; });
                renderSummaryAndList();
            });
            listEl.querySelector('#btnCatSyncSelNone')?.addEventListener('click', () => {
                filtered.forEach((m) => { m.selected = false; });
                renderSummaryAndList();
            });
            listEl.querySelectorAll('.cat-sync-model-chk').forEach((chk) => {
                chk.addEventListener('change', (e) => {
                    const i = Number(e.target.dataset.idx);
                    if (scannedModels[i]) {
                        scannedModels[i].selected = Boolean(e.target.checked);
                        const activeToSync = scannedModels.filter((m) => m.selected && !(skipEnabled && m.isFresh));
                        const selNow = scannedModels.filter((m) => m.selected).length;
                        if (summaryEl) {
                            summaryEl.textContent =
                                `Found ${scannedModels.length} unique model(s): ` +
                                `${selNow} selected, ${activeToSync.length} will queue, ${freshCount} fresh (within ${skipDays}d).`;
                        }
                        if (queueBtn) {
                            queueBtn.disabled = activeToSync.length === 0;
                            queueBtn.textContent = activeToSync.length > 0
                                ? `2. Queue Weekly Sync (${activeToSync.length} model${activeToSync.length === 1 ? '' : 's'})`
                                : '2. Queue Weekly Sync';
                        }
                    }
                });
            });
        }
    }

    async function scanUniqueModels() {
        const startVal = el('catSyncFromDate')?.value || '';
        const endVal = el('catSyncToDate')?.value || '';
        const excludeMobile = Boolean(el('catSyncExcludeMobile')?.checked);
        const skipDays = Math.max(1, Number(el('catSyncSkipDays')?.value) || 7);

        if (!startVal || !endVal) {
            setStatusMsg('Please choose both From and To dates.', true);
            return;
        }
        if (startVal > endVal) {
            setStatusMsg('From date cannot be after To date.', true);
            return;
        }

        const btn = el('btnCatSyncScan');
        if (btn) btn.disabled = true;
        setStatusMsg('Scanning orders for unique models...');

        try {
            const dateStrings = buildOrdersDateList(startVal, endVal);
            const orders = await window.fetchAllRecords('orders', 'date', dateStrings, { select: 'so,model' });
            const ordersByModel = new Map();
            for (const o of orders || []) {
                const rawModel = String(o.model || '').trim().toUpperCase().split(/\s+/)[0];
                if (!isUsableModel(rawModel)) continue;
                if (excludeMobile && EXCLUDE_PREFIXES_MOBILE.test(rawModel)) continue;
                if (!ordersByModel.has(rawModel)) ordersByModel.set(rawModel, new Set());
                const soStr = String(o.so || '').trim();
                if (soStr) ordersByModel.get(rawModel).add(soStr);
            }

            const modelsList = Array.from(ordersByModel.keys()).sort();
            const syncMap = new Map();

            // Fetch gspn_model_sync_log in chunks (silently skip if migration hasn't run yet)
            if (modelsList.length > 0 && window.supabaseClient) {
                for (let i = 0; i < modelsList.length; i += 150) {
                    const chunk = modelsList.slice(i, i + 150);
                    const { data, error } = await window.supabaseClient
                        .from('gspn_model_sync_log')
                        .select('model,version,last_synced_at,matched_parts_count,sync_status')
                        .in('model', chunk);
                    if (error) {
                        console.warn('gspn_model_sync_log read skipped:', error.message);
                        break;
                    }
                    for (const row of data || []) {
                        const prev = syncMap.get(row.model);
                        const curTs = row.last_synced_at ? new Date(row.last_synced_at).getTime() : 0;
                        const prevTs = prev?.lastSyncedAt ? new Date(prev.lastSyncedAt).getTime() : 0;
                        if (!prev || curTs >= prevTs) {
                            syncMap.set(row.model, {
                                lastSyncedAt: row.last_synced_at,
                                syncStatus: row.sync_status,
                                matchedCount: (prev?.matchedCount || 0) + (Number(row.matched_parts_count) || 0),
                            });
                        }
                    }
                }
            }

            const cutoffMs = Date.now() - skipDays * 24 * 60 * 60 * 1000;
            currentPage = 1;
            filterQuery = '';
            scannedModels = modelsList.map((model) => {
                const log = syncMap.get(model);
                const lastTs = log?.lastSyncedAt ? new Date(log.lastSyncedAt).getTime() : 0;
                const isFresh = Boolean(log && log.syncStatus !== 'error' && lastTs >= cutoffMs);
                return {
                    model,
                    sos: Array.from(ordersByModel.get(model) || []).sort(),
                    lastSyncedAt: log?.lastSyncedAt || null,
                    syncStatus: log?.syncStatus || '',
                    matchedCount: log?.matchedCount || 0,
                    isFresh,
                    selected: !isFresh,
                };
            });

            renderSummaryAndList();
            setStatusMsg(`Scanned ${(orders || []).length} order(s) → ${modelsList.length} unique model(s).`);
        } catch (err) {
            setStatusMsg(`Scan failed: ${err.message}`, true);
        } finally {
            if (btn) btn.disabled = false;
        }
    }

    async function queueCatalogSyncJob() {
        if (window.trackingPermissions && window.trackingPermissions.catalog_sync_queue === false) {
            setStatusMsg('You do not have permission to queue Weekly Sync jobs.', true);
            return;
        }
        const skipEnabled = Boolean(el('catSyncSkipRecent')?.checked);
        const fetchAlts = Boolean(el('catSyncFetchAlts')?.checked);
        const targetModels = scannedModels
            .filter((m) => m.selected && !(skipEnabled && m.isFresh))
            .map((m) => m.model);

        if (targetModels.length === 0) {
            setStatusMsg('No models queued to sync.', true);
            return;
        }

        const btn = el('btnCatSyncQueue');
        if (btn) btn.disabled = true;
        setStatusMsg(`Queuing weekly catalog sync for ${targetModels.length} model(s)...`);

        try {
            const workerApi = window.GspnWorkerUI;
            const user = window.currentUser || {};
            const requestedBy = (workerApi?.getCurrentUsername?.() || user.username || 'unknown');
            const requestedRole = (workerApi?.getCurrentRole?.() || user.role || '');
            const { data, error } = await window.supabaseClient
                .from('gspn_jobs')
                .insert({
                    task_type: 'sync_parts_catalog',
                    title: `Weekly Parts Catalog Sync (${targetModels.length} models)`,
                    payload: {
                        models: targetModels,
                        fetchAlternatives: fetchAlts,
                        delayMs: 350,
                        fromDate: el('catSyncFromDate')?.value || '',
                        toDate: el('catSyncToDate')?.value || '',
                    },
                    status: 'queued',
                    priority: 1,
                    requested_by: requestedBy,
                    requested_by_role: requestedRole,
                    current_checkpoint: 'Waiting in queue...',
                })
                .select('id')
                .single();

            if (error) throw error;
            setStatusMsg(`Queued job #${data.id} for ${targetModels.length} model(s)! Track progress in the top-left Worker Gear.`);
            if (workerApi?.showToast) {
                workerApi.showToast(
                    `Catalog Sync #${data.id} queued for ${targetModels.length} model(s) (${fetchAlts ? 'with' : 'no'} alternatives). Click to view in My Tasks.`,
                    'info',
                    () => workerApi.openModal?.('mine')
                );
            }
            if (workerApi?.refresh) workerApi.refresh();
        } catch (err) {
            setStatusMsg(`Queue failed: ${err.message}`, true);
            window.GspnWorkerUI?.showToast?.(`Catalog Sync queue failed: ${err.message}`, 'error');
        } finally {
            renderSummaryAndList();
        }
    }

    function init() {
        if (!el('btnCatSyncScan')) return;
        setDefaultDates();
        el('btnCatSyncScan')?.addEventListener('click', scanUniqueModels);
        el('btnCatSyncQueue')?.addEventListener('click', queueCatalogSyncJob);
        el('catSyncSkipRecent')?.addEventListener('change', renderSummaryAndList);
        el('catSyncSkipDays')?.addEventListener('input', () => {
            const skipDays = Math.max(1, Number(el('catSyncSkipDays')?.value) || 7);
            const cutoffMs = Date.now() - skipDays * 24 * 60 * 60 * 1000;
            scannedModels.forEach((m) => {
                const lastTs = m.lastSyncedAt ? new Date(m.lastSyncedAt).getTime() : 0;
                m.isFresh = Boolean(m.lastSyncedAt && m.syncStatus !== 'error' && lastTs >= cutoffMs);
            });
            renderSummaryAndList();
        });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
