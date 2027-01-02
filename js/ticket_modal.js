// ==========================================
// --- TICKET MODALS, LOCKS & CARRIED-IN ---
// ==========================================

// --- MODAL & VALIDATION ENGINE ---

const detailsModal = document.getElementById('detailsModal');
const collectedInput = document.getElementById('collectedInput');
const mainReasonSelect = document.getElementById('mainReasonSelect');
const subReasonSelect = document.getElementById('subReasonSelect');
const subReasonContainer = document.getElementById('subReasonContainer');
const scheduledDateContainer = document.getElementById('scheduledDateContainer'); // NEW
const scheduledDateInput = document.getElementById('scheduledDateInput'); // NEW
const commentInput = document.getElementById('commentInput');
const confirmTechBtn = document.getElementById('confirmTechBtn');

let activeCarriedInRecord = null;

function getCarriedInBadgeHtml(statusVal, isModal = false) {
    if (!statusVal || String(statusVal).trim() === '') return '';
    const s = String(statusVal).trim();
    let bg = '#1976d2';
    let icon = '📦';
    if (s.startsWith('ready_to_ship')) {
        bg = '#2e7d32';
        icon = '🚚';
    } else if (s.startsWith('delivered')) {
        bg = '#455a64';
        icon = '✅';
    }
    const marginStyle = isModal ? 'margin-bottom: 12px;' : 'margin: -5px -15px 10px -15px;';
    return `<div style="background-color: ${bg}; color: white; text-align: center; font-weight: bold; padding: 5px 10px; border-radius: 4px; ${marginStyle} font-size: 13px;">${icon} ${s}</div>`;
}

window.openCustomerOrdersModal = async function() {
    const t = currentlyViewedTicket;
    if (!t) return;

    const rawPhones = [t.phone, t.phone_2, t.phone_3]
        .map(p => (p ? String(p).trim() : ''))
        .filter(Boolean);

    if (rawPhones.length === 0) {
        alert("No phone numbers found for this customer.");
        return;
    }

    await window.searchOrdersByPhone(rawPhones, {
        title: `Customer Orders: ${t.name || 'N/A'}`,
        currentSo: t.so
    });
};

// --- PHASE 4: PESSIMISTIC LOCKING ENGINE ---
const LOCK_TIMEOUT_MINUTES = 5;
const LOCK_TIMEOUT_MS = LOCK_TIMEOUT_MINUTES * 60 * 1000;
let currentModalHasLock = false;
let currentModalLockedSo = null;

function buildLockBannerHtml(lockedBy, lockedAt) {
    const lockTime = new Date(lockedAt).getTime();
    const lockDateObj = new Date(lockedAt);
    const unlockDateObj = new Date(lockTime + LOCK_TIMEOUT_MS);
    const formatTime = (d) => d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    return `
        <div style="background: #d32f2f; color: white; padding: 10px; border-radius: 4px; margin-bottom: 10px; font-weight: bold; border-left: 5px solid #ffb300;">
            🔒 This ticket is currently locked and being edited by: <span style="color:#ffeb3b;">${lockedBy}</span><br>
            <span style="font-size: 13px; font-weight: normal;">
                Locked at: ${formatTime(lockDateObj)}<br>
                Automatically unlocks at: ${formatTime(unlockDateObj)}
            </span>
        </div>
    `;
}

function inspectLockReadOnly(lockData) {
    if (!currentUser || !lockData || !lockData.locked_by || !lockData.locked_at) {
        return { isLocked: false, message: "" };
    }
    const lockTime = new Date(lockData.locked_at).getTime();
    const timeDiff = Date.now() - lockTime;
    const me = normalizeDbUsername(currentUser.username);
    if (lockData.locked_by.toLowerCase() !== me && timeDiff < LOCK_TIMEOUT_MS) {
        return { isLocked: true, message: buildLockBannerHtml(lockData.locked_by, lockData.locked_at) };
    }
    return { isLocked: false, message: "" };
}

async function checkAndAcquireLock(soNumber, prefetchedLockData = null) {
    if (!navigator.onLine || !currentUser) return { isLocked: false, message: "" };

    let lockData = prefetchedLockData;
    if (!lockData) {
        if (typeof showGlobalLoader === 'function') showGlobalLoader("Acquiring Ticket Lock...");
        const { data } = await supabaseClient
            .from('orders')
            .select('locked_by, locked_at')
            .eq('so', soNumber)
            .single();
        if (typeof hideGlobalLoader === 'function') hideGlobalLoader();
        lockData = data;
    }

    const existing = inspectLockReadOnly(lockData);
    if (existing.isLocked) {
        return existing;
    }

    // Conditional lock update so two users clicking at the same time cannot overwrite each other
    const me = normalizeDbUsername(currentUser.username);
    const nowIso = new Date().toISOString();
    const expiredIso = new Date(Date.now() - LOCK_TIMEOUT_MS).toISOString();
    const { data: claimed, error: claimErr } = await supabaseClient
        .from('orders')
        .update({ locked_by: me, locked_at: nowIso })
        .eq('so', soNumber)
        .or(`locked_by.is.null,locked_by.eq.${me},locked_at.lt.${expiredIso}`)
        .select('locked_by, locked_at');

    if (!claimErr && Array.isArray(claimed) && claimed.length > 0) {
        currentModalHasLock = true;
        currentModalLockedSo = String(soNumber);
        return { isLocked: false, message: "" };
    }

    // Another user may have just grabbed the lock between read and write
    const { data: fresh } = await supabaseClient
        .from('orders')
        .select('locked_by, locked_at')
        .eq('so', soNumber)
        .single();
    const recheck = inspectLockReadOnly(fresh);
    if (recheck.isLocked) return recheck;
    return { isLocked: false, message: "" };
}

async function releaseTicketLock(soNumber) {
    if (!soNumber || !currentUser || !navigator.onLine) return;
    if (currentModalLockedSo && String(soNumber) === String(currentModalLockedSo)) {
        currentModalHasLock = false;
        currentModalLockedSo = null;
    }
    await supabaseClient.from('orders')
        .update({ locked_by: null, locked_at: null })
        .eq('so', soNumber)
        .eq('locked_by', normalizeDbUsername(currentUser.username)); // Strict safety: only unlock if WE hold the lock
}

window.addEventListener('pagehide', () => {
    if (currentModalHasLock && currentModalLockedSo) {
        releaseTicketLock(currentModalLockedSo);
    }
});
// -------------------------------------------

// Shared body renderer for both openDetailsModal and openViewOnlyModal (DUP-5)
function renderTicketModalBody(ticket, lockStatus) {
    // 1. Render Dynamic Media Links (Shared for both roles)
    renderDynamicMediaLinks(ticket.img1, ticket.vid1, ticket.calls);

    // 2. Generate Clickable Phone Links for Modal
    const p1 = renderKEPhoneContact(ticket, 'phone', 'PRIMARY');
    const p2 = renderKEPhoneContact(ticket, 'phone_2', 'SECONDARY');
    const p3 = renderKEPhoneContact(ticket, 'phone_3', 'TERTIARY', '');

    // 3. Dynamic purple parts summary via shared core helper (DUP-7)
    const partsFormatted = typeof window.formatOrderParts === 'function' ? window.formatOrderParts(ticket, '') : '';
    const modalPartsHtml = partsFormatted
        ? `<div style="color: #8e24aa; font-size: 14px; font-weight: bold; margin-bottom: 5px;">🛠️ Parts: ${partsFormatted}</div>`
        : `<strong>Parts:</strong> N/A<br>`;

    // 4. Return / Redo Warning Banner
    let returnModalBanner = '';
    const returnValStr = ticket.return ? String(ticket.return).toLowerCase() : '';
    if (returnValStr.startsWith('return')) {
        returnModalBanner = `
            <div style="background-color: #d32f2f; color: white; padding: 10px; border-radius: 4px; margin-bottom: 15px; text-align: center; font-weight: bold; font-size: 16px; border: 2px solid #b71c1c;">
                ⚠️ WARNING: RETURN ORDER ⚠️<br>
                <span style="font-size: 14px; font-weight: normal;">${(window.escapeHtml || String)(ticket.return)}</span>
            </div>
        `;
    } else if (returnValStr.startsWith('redo')) {
        returnModalBanner = `
            <div style="background-color: #f57c00; color: white; padding: 10px; border-radius: 4px; margin-bottom: 15px; text-align: center; font-weight: bold; font-size: 16px; border: 2px solid #e65100;">
                ⚠️ WARNING: REDO ORDER ⚠️<br>
                <span style="font-size: 14px; font-weight: normal;">${(window.escapeHtml || String)(ticket.return)}</span>
            </div>
        `;
    }

    // 5. High Priority Banner & Checkbox
    let priorityModalBanner = '';
    const isPriorityTicket = ticket.priority === true || ticket.priority === 'true' || ticket.priority === 1;
    if (isPriorityTicket) {
        priorityModalBanner = `
            <div id="modalPriorityBanner" style="background: repeating-linear-gradient(45deg, #fbc02d, #fbc02d 12px, #111 12px, #111 24px); padding: 8px; border-radius: 4px; margin-bottom: 15px; text-align: center; border: 2px solid #fbc02d;">
                <span style="background: #111; color: #fbc02d; padding: 4px 14px; border-radius: 4px; font-weight: 900; font-size: 14px; letter-spacing: 0.5px; display: inline-block; border: 1px solid #fbc02d;">
                    ⚡ HIGH PRIORITY — MUST BE FINISHED TODAY (أولوية قصوى) ⚡
                </span>
            </div>
        `;
    }

    const userRoleStr = currentUser && currentUser.role ? currentUser.role.toLowerCase() : '';
    const canEditPriority = (userRoleStr.includes('admin') || userRoleStr.includes('manager') || userRoleStr.includes('coordinator')) && !lockStatus.isLocked;
    const canReloadFromGspn = userRoleStr.includes('admin') || userRoleStr.includes('manager') || userRoleStr.includes('coordinator');

    document.getElementById('modalReadOnlyDetails').innerHTML = lockStatus.message + returnModalBanner + priorityModalBanner + getCarriedInBadgeHtml(ticket.carried_in_status, true) + (typeof window.getSmartThingsBadgeHtml === 'function' ? window.getSmartThingsBadgeHtml(ticket, true) : '') + `
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px; gap: 8px; flex-wrap: wrap;">
            <div style="display: inline-flex; align-items: center; gap: 8px; flex-wrap: wrap;">
                <label style="display: inline-flex; align-items: center; gap: 6px; font-weight: bold; cursor: ${canEditPriority ? 'pointer' : 'not-allowed'}; color: ${isPriorityTicket ? '#fbc02d' : 'var(--text-color)'};">
                    <input type="checkbox" id="modalPriorityCheck" ${isPriorityTicket ? 'checked' : ''} ${canEditPriority ? '' : 'disabled'} style="width: 18px; height: 18px; cursor: ${canEditPriority ? 'pointer' : 'not-allowed'};">
                    <span>⚡ High Priority (أولوية قصوى)</span>
                </label>
                ${canReloadFromGspn ? `<button type="button" id="btnReloadOrderFromGspn" data-gspn-worker-indicator title="Collect &amp; sync this order from GSPN now" style="display: inline-flex; align-items: center; justify-content: center; gap: 4px; background: rgba(25, 118, 210, 0.14); color: var(--text-color); border: 1px solid var(--border-color); border-radius: 6px; padding: 3px 8px; font-size: 13px; cursor: pointer; font-weight: bold;"><span class="js-reload-icon">🔄</span></button><span id="reloadOrderGspnStatus" style="font-size: 11px; opacity: 0.85; display: none;"></span>` : ''}
            </div>
            <span style="color:#ffb300; font-weight: bold; font-size: 15px;">Days: ${ticket.days || 0}</span>
        </div>
        <div class="ticket-row"><span><strong>Name:</strong> ${(window.escapeHtml || String)(ticket.name || 'N/A')} <button type="button" onclick="window.openCustomerOrdersModal()" style="background: #1976d2; color: white; border: none; padding: 2px 8px; border-radius: 4px; font-size: 11px; cursor: pointer; margin-left: 6px; font-weight: bold;">🔍 All Orders</button></span> <span>${p1}</span></div>
        <div class="ticket-row"><span><strong>Date:</strong> ${ticket.date || 'N/A'}</span> <span>${p2}</span></div>
        ${p3 ? `<div class="ticket-row"><span><strong>Other phone:</strong></span><span>${p3}</span></div>` : ''}
        <div class="ticket-row" style="margin-top: 5px;"><strong>Address:</strong> ${(window.escapeHtml || String)(ticket.address || 'N/A')}</div>
        <div class="ticket-row"><span><strong>Model:</strong> ${ticket.model ? `${ticket.model}${ticket.model_version ? ` (${ticket.model_version})` : ''}` : 'N/A'}</span> <span><strong>SN:</strong> ${ticket.serial || 'N/A'}</span></div>
        ${ticket.production_date ? `<div class="ticket-row"><span><strong>Prod. Date:</strong> ${ticket.production_date}</span></div>` : ''}
        <hr style="border-color: var(--border-color); margin: 12px 0;">
        <strong>Remark:</strong> ${(window.escapeHtml || String)(ticket.remark || 'N/A')}<br>
        <strong>Status Comment:</strong> ${(window.escapeHtml || String)(ticket.status_comment || 'N/A')}<br>
        <strong>Status:</strong> ${ticket.status || 'N/A'}<br>
        <strong>Assigned Tech:</strong> <span style="color: #1976d2; font-weight: bold;">${ticket.assigned_tech || 'N/A'}</span><br>
        <strong>Route:</strong> ${ticket.rout || 'N/A'}<br>
        <strong>I/O:</strong> ${ticket.io || 'N/A'}<br>
        ${modalPartsHtml}
        ${(() => {
            const esc = window.escapeHtml || String;
            const rawCalls = String(ticket.call_details || '').trim();
            if (!rawCalls || rawCalls.toUpperCase() === 'N/A') {
                return `<div style="margin-top: 8px;"><strong>Call Details:</strong> N/A</div>`;
            }
            const callEntries = rawCalls.split(/\s*\|\s*/).map(s => s.trim()).filter(Boolean);
            const itemsHtml = callEntries
                .map(entry => `<div style="padding: 6px 0; border-bottom: 1px dashed var(--border-color); word-break: break-word;">${esc(entry)}</div>`)
                .join('');
            return `
                <div style="margin-top: 10px; border: 1px solid var(--border-color); border-radius: 6px; overflow: hidden; background: var(--bg-color, rgba(0,0,0,0.03));">
                    <div id="callDetailsToggle" role="button" tabindex="0" aria-expanded="false" style="display: flex; justify-content: space-between; align-items: center; padding: 8px 10px; cursor: pointer; user-select: none; font-weight: bold;">
                        <span>📞 Call Details <span style="font-weight: normal; opacity: 0.75; font-size: 12px;">(${callEntries.length})</span></span>
                        <span id="callDetailsArrow" style="font-size: 12px; opacity: 0.8;">▼</span>
                    </div>
                    <div id="callDetailsBody" style="display: none; padding: 0 10px 8px 10px; max-height: 240px; overflow-y: auto; border-top: 1px solid var(--border-color); font-size: 12.5px; line-height: 1.45;">
                        ${itemsHtml}
                    </div>
                </div>
            `;
        })()}
    `;

    // 5b. Bind Call Details expandable box toggle
    const callDetailsToggle = document.getElementById('callDetailsToggle');
    const callDetailsBody = document.getElementById('callDetailsBody');
    const callDetailsArrow = document.getElementById('callDetailsArrow');
    if (callDetailsToggle && callDetailsBody) {
        const toggleCalls = () => {
            const isOpen = callDetailsBody.style.display === 'block';
            callDetailsBody.style.display = isOpen ? 'none' : 'block';
            callDetailsToggle.setAttribute('aria-expanded', String(!isOpen));
            if (callDetailsArrow) callDetailsArrow.textContent = isOpen ? '▼' : '▲';
        };
        callDetailsToggle.addEventListener('click', toggleCalls);
        callDetailsToggle.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                toggleCalls();
            }
        });
    }

    // 6. Bind priority toggle handler
    const modalPriorityCheck = document.getElementById('modalPriorityCheck');
    if (modalPriorityCheck && canEditPriority) {
        modalPriorityCheck.addEventListener('change', async (e) => {
            const nextVal = e.target.checked;
            ticket.priority = nextVal;
            if (typeof editedOrders !== 'undefined' && editedOrders[ticket.so]) editedOrders[ticket.so].priority = nextVal;
            if (typeof databaseOrders !== 'undefined') {
                const row = databaseOrders.find(o => String(o.so) === String(ticket.so));
                if (row) row.priority = nextVal;
            }
            const { error: pErr } = await supabaseClient.from('orders').update({ priority: nextVal }).eq('so', ticket.so);
            if (pErr) {
                alert("Failed to update priority: " + pErr.message);
                e.target.checked = !nextVal;
                ticket.priority = !nextVal;
            }
        });
    }

    // 7. Bind quick GSPN single-order reload/sync button (next to High Priority)
    const reloadGspnBtn = document.getElementById('btnReloadOrderFromGspn');
    const reloadGspnStatus = document.getElementById('reloadOrderGspnStatus');
    if (reloadGspnBtn && canReloadFromGspn) {
        if (window.GspnWorkerUI && typeof window.GspnWorkerUI.updateAllIndicators === 'function') {
            window.GspnWorkerUI.updateAllIndicators();
        }
        reloadGspnBtn.addEventListener('click', async () => {
            const so = String(ticket.so || '').trim();
            if (!so || reloadGspnBtn.disabled) return;

            const setStatusText = (txt, color = '') => {
                if (!reloadGspnStatus) return;
                reloadGspnStatus.textContent = txt;
                reloadGspnStatus.style.color = color || '';
                reloadGspnStatus.style.display = txt ? 'inline' : 'none';
            };

            reloadGspnBtn.disabled = true;
            reloadGspnBtn.style.opacity = '0.6';
            setStatusText('Queueing…');

            try {
                const api = window.GspnWorkerUI;
                const { data: job, error: jobErr } = await supabaseClient
                    .from('gspn_jobs')
                    .insert({
                        task_type: 'collect_orders',
                        title: `Quick Sync: ${so}`,
                        payload: {
                            orders: [so],
                            preferredBranch: (typeof window.resolveGspnBranchCode === 'function' ? window.resolveGspnBranchCode(ticket.branch) : '') || '0004969685',
                            sweepBranches: ['0004969685', '0004969681', '0004969684', '0004960219'],
                            autoSweep: true,
                            syncToSupabase: true
                        },
                        status: 'queued',
                        priority: 5,
                        requested_by: api && typeof api.getCurrentUsername === 'function' ? api.getCurrentUsername() || 'unknown' : 'unknown',
                        requested_by_role: api && typeof api.getCurrentRole === 'function' ? api.getCurrentRole() || '' : '',
                        current_checkpoint: 'Waiting in queue...'
                    })
                    .select('id')
                    .single();
                if (jobErr) throw jobErr;

                if (api && typeof api.refresh === 'function') api.refresh();
                setStatusText(`Job #${job.id} queued…`);

                if (window.__activeOrderReloadTimer) {
                    clearInterval(window.__activeOrderReloadTimer);
                }
                window.__activeOrderReloadTimer = setInterval(async () => {
                    try {
                        const { data: j, error: pErr } = await supabaseClient
                            .from('gspn_jobs')
                            .select('id, status, progress_percent, current_checkpoint, error')
                            .eq('id', job.id)
                            .single();
                        if (pErr || !j) return;
                        if (j.status === 'queued' || j.status === 'running') {
                            setStatusText(`#${j.id} (${j.progress_percent || 0}%)…`);
                            return;
                        }
                        clearInterval(window.__activeOrderReloadTimer);
                        window.__activeOrderReloadTimer = null;

                        if (j.status === 'completed') {
                            const { data: fresh, error: fErr } = await supabaseClient
                                .from('orders')
                                .select('*')
                                .eq('so', so)
                                .single();
                            if (!fErr && fresh) {
                                if (typeof currentlyViewedTicket !== 'undefined') currentlyViewedTicket = fresh;
                                window.currentlyViewedTicket = fresh;
                                if (typeof activeTechTicket !== 'undefined') activeTechTicket = fresh;
                                if (typeof databaseOrders !== 'undefined' && Array.isArray(databaseOrders)) {
                                    const idx = databaseOrders.findIndex(o => String(o.so) === so);
                                    if (idx >= 0) databaseOrders[idx] = fresh;
                                }
                                renderTicketModalBody(fresh, lockStatus);
                                if (window.GspnPartsUI && typeof window.GspnPartsUI.attachToOrderModal === 'function') {
                                    window.GspnPartsUI.attachToOrderModal(fresh);
                                }
                                const stEl = document.getElementById('reloadOrderGspnStatus');
                                if (stEl) {
                                    stEl.textContent = '✅ Synced';
                                    stEl.style.color = '#2e7d32';
                                    stEl.style.display = 'inline';
                                    setTimeout(() => { stEl.style.display = 'none'; }, 3500);
                                }
                            }
                            if (api && typeof api.showToast === 'function') {
                                api.showToast(`Order ${so} synced from GSPN!`, 'success');
                            }
                        } else {
                            setStatusText(`❌ ${j.status}`, '#d32f2f');
                            reloadGspnBtn.disabled = false;
                            reloadGspnBtn.style.opacity = '1';
                            if (api && typeof api.showToast === 'function') {
                                api.showToast(`Sync failed for ${so}: ${j.error || j.current_checkpoint || j.status}`, 'error');
                            }
                        }
                    } catch {
                        // keep polling
                    }
                }, 2000);
            } catch (err) {
                setStatusText(`❌ Error`, '#d32f2f');
                reloadGspnBtn.disabled = false;
                reloadGspnBtn.style.opacity = '1';
                alert('Could not queue GSPN sync: ' + ((err && err.message) || err));
            }
        });
    }
}

async function openDetailsModal(ticket, viewMode = 'technician', options = {}) {
    if (navigator.onLine && !options.skipRefresh) {
        const { data, error } = await supabaseClient.from('orders').select('*').eq('so', ticket.so).single();
        if (error) { alert('Could not refresh order: ' + error.message); return; }
        ticket = sanitizeKEPhoneCache(data);
    }

    if (currentModalHasLock && currentModalLockedSo && String(currentModalLockedSo) !== String(ticket.so)) {
        await releaseTicketLock(currentModalLockedSo);
    }

    currentlyViewedTicket = ticket;
    activeTechTicket = ticket;
    
    // --- PHASE 4: CHECK LOCK (reuse locked_by/locked_at from the just-fetched row) ---
    const lockStatus = await checkAndAcquireLock(ticket.so, {
        locked_by: ticket.locked_by,
        locked_at: ticket.locked_at
    });

    // --- UPDATE THE MODAL HEADER WITH THE SO NUMBER ---
    const modalHeaders = document.querySelectorAll('#modalSoHeader');
    modalHeaders.forEach(header => {
        header.textContent = 'Order Details - SO: ' + ticket.so;
    });
    // -------------------------------------------------------
    // --- WIPE PREVIOUS UPLOAD TEXT ---
    const progressBox = document.getElementById('uploadProgressContainer');
    if (progressBox) {
        progressBox.style.display = 'none';
        progressBox.innerHTML = '';
    }
    // ---------------------------------
    
    // 1 & 2. Populate shared modal body (media, phones, banners, parts, details, priority toggle)
    renderTicketModalBody(ticket, lockStatus);

    // 3. ROLE-BASED UI TOGGLE
    
    // --- NEW: Universal History ---
    // Fetch the history for EVERYONE and make sure the box is visible
    document.getElementById('coordHistorySection').style.display = 'block';
    fetchAndRenderTicketHistory(ticket.so);
    
    // Reset accordion to closed state
    document.getElementById('followUpContent').style.display = 'none';
    document.getElementById('followUpArrow').textContent = '▼';
    
    // Fetch and populate the data in the background
    fetchAndRenderFollowUpHistory(ticket.so);


    if (lockStatus.isLocked) {
        // --- PHASE 4: LOCK OVERRIDE (FORCE READ-ONLY) ---
        document.getElementById('techActionSection').style.display = 'none';
        document.getElementById('confirmTechBtn').style.display = 'none';
        document.getElementById('coordActionSection').style.display = 'none';
        document.getElementById('confirmCoordBtn').style.display = 'none';
    } else if (viewMode === 'coordinator' || viewMode === 'tracking') {
        // Hide Tech Zone
        document.getElementById('techActionSection').style.display = 'none';
        document.getElementById('confirmTechBtn').style.display = 'none';
        
        // Show Coordinator Zone
        document.getElementById('coordActionSection').style.display = 'block';
        
        const confirmCoordBtn = document.getElementById('confirmCoordBtn');
        confirmCoordBtn.style.display = 'block';

        // Reset Coord Form
        document.getElementById('coordStatusSelect').value = '';
        document.getElementById('coordTechSelect').style.display = 'none';
        document.getElementById('coordTechSelect').value = '';
        document.getElementById('coordCommentInput').value = '';
        confirmCoordBtn.disabled = true;
        confirmCoordBtn.textContent = 'Confirm (Coord) 🔒';

    } else {
        // Show Tech Zone
        document.getElementById('techActionSection').style.display = 'block';
        document.getElementById('confirmTechBtn').style.display = 'block';
        
        // Hide Coordinator Zone
        document.getElementById('coordActionSection').style.display = 'none';
        document.getElementById('confirmCoordBtn').style.display = 'none';

        // Execute original Tech form reset
        collectedInput.value = '';
        mainReasonSelect.value = '';
        subReasonSelect.innerHTML = '<option value="">-- Select Sub --</option>';
        subReasonContainer.style.display = 'none';
        scheduledDateContainer.style.display = 'none'; // NEW: Hide date picker by default
        scheduledDateInput.value = ''; // NEW: Clear previous date value
        commentInput.value = '';
        document.getElementById('smartThingsCheck').checked = false;
        document.getElementById('hassCheck').checked = false;

        // --- CARRIED-IN DEVICE ACCORDION INIT ---
        initCarriedInAccordion(ticket);

        // Reset hidden fields
        document.getElementById('techCommentGroup').style.display = 'flex'; // ALWAYS show comment field
        
        // Force the button to be locked by default when modal opens
        confirmTechBtn.disabled = true;
        confirmTechBtn.textContent = 'Confirm 🔒';

        // Reset dynamic media staging area and session trackers
        const stagingArea = document.getElementById('mediaStagingArea');
        if (stagingArea) stagingArea.innerHTML = '';
        
        currentSessionUploads = [];
        activeUploadsCount = 0;
        
        validateTechForm();
    }

    detailsModal.style.display = 'flex';
    if (window.GspnPartsUI && typeof window.GspnPartsUI.attachToOrderModal === 'function') {
        window.GspnPartsUI.attachToOrderModal(ticket);
    }
}

// ==========================================
// --- VIEW ONLY MODAL ENGINE view ticket---
// ==========================================
// --- UNIVERSAL COPY BUTTON LOGIC ---
// We create a variable to track whichever ticket is currently open in either modal
let currentlyViewedTicket = null;

document.getElementById('modalCopyBtn').addEventListener('click', () => {
    if (!currentlyViewedTicket) return;
    
    const t = currentlyViewedTicket;
    
    // Extract and format the parts neatly via shared core helper (DUP-7)
    const partsStr = typeof window.formatOrderParts === 'function' ? window.formatOrderParts(t, '') : '';

//=========This code for "Add priority to modal copy details"=========
    // Build the giant text block
    const copyText = `SO: ${t.so}
    Priority: ${t.priority ? '⚡ HIGH PRIORITY (MUST FINISH TODAY)' : 'Normal'}
    Days: ${t.days || 0}
    Name: ${t.name || 'N/A'}
    Phones: ${hideKECustomerPhones() ? 'PBX calling only' : `${t.phone || ''} ${t.phone_2 ? '/ ' + t.phone_2 : ''}`}
    Date: ${t.date || 'N/A'}
    Address: ${t.address || 'N/A'}
    Model: ${t.model ? `${t.model}${t.model_version ? ` (${t.model_version})` : ''}` : 'N/A'}
    SN: ${t.serial || 'N/A'}
    Remark: ${t.remark || 'N/A'}
    Status Comment: ${t.status_comment || 'N/A'}
    Status: ${t.status || 'N/A'}
    Assigned Tech: ${t.assigned_tech || 'N/A'}
    Route: ${t.rout || 'N/A'}
    I/O: ${t.io || 'N/A'}
    Parts: ${partsStr || 'N/A'}
    Call Details: ${t.call_details || 'N/A'}`;
        
    // Send to clipboard
    navigator.clipboard.writeText(copyText).then(() => {
        alert("Order details copied to clipboard!");
    }).catch(err => {
        alert("Failed to copy details: " + err.message);
    });
});

async function openViewOnlyModal(ticket, options = {}) {
    if (navigator.onLine && !options.skipRefresh) {
        const { data, error } = await supabaseClient.from('orders').select('*').eq('so', ticket.so).single();
        if (error) { alert('Could not refresh order: ' + error.message); return; }
        ticket = sanitizeKEPhoneCache(data);
    }

    if (currentModalHasLock && currentModalLockedSo && String(currentModalLockedSo) !== String(ticket.so)) {
        await releaseTicketLock(currentModalLockedSo);
    }

    currentlyViewedTicket = ticket;
    
    // View-only mode must NOT acquire a write lock — only inspect existing lock status
    const lockStatus = inspectLockReadOnly({
        locked_by: ticket.locked_by,
        locked_at: ticket.locked_at
    });
    
    const modal = document.getElementById('detailsModal');
    
    // 1. Set Header
    const modalHeaders = document.querySelectorAll('#modalSoHeader');
    modalHeaders.forEach(h => h.textContent = 'View Order - SO: ' + ticket.so);
    
    // 2. Hide Upload Progress if it was left over
    const progressBox = document.getElementById('uploadProgressContainer');
    if (progressBox) progressBox.style.display = 'none';

    // 3, 4, 5. Populate shared modal body (media, phones, banners, parts, details, priority toggle)
    renderTicketModalBody(ticket, lockStatus);

    // 6. Force View-Only Mode (Hide all action sections by default)
    document.getElementById('techActionSection').style.display = 'none';
    document.getElementById('confirmTechBtn').style.display = 'none';
    
    // --- PHASE 2: MANAGER/ADMIN GLOBAL SEARCH EDITING ---
    const userRole = currentUser && currentUser.role ? currentUser.role.toLowerCase() : '';
    const isManagerOrAdmin = userRole.includes('manager') || userRole.includes('admin');

    if (isManagerOrAdmin && !lockStatus.isLocked) {
        // Link the active ticket so the confirm button knows what to update in the database
        activeTechTicket = ticket;
        
        // Expose the Coordinator panel for authorized management
        document.getElementById('coordActionSection').style.display = 'block';
        const confirmCoordBtn = document.getElementById('confirmCoordBtn');
        confirmCoordBtn.style.display = 'block';
        
        // Reset form fields to ensure a clean slate
        document.getElementById('coordStatusSelect').value = '';
        document.getElementById('coordTechSelect').style.display = 'none';
        document.getElementById('coordTechSelect').value = '';
        document.getElementById('coordCommentInput').value = '';
        confirmCoordBtn.disabled = true;
        confirmCoordBtn.textContent = 'Confirm (Coord) 🔒';
    } else {
        // Strict View-Only enforcement for standard users
        document.getElementById('coordActionSection').style.display = 'none';
        document.getElementById('confirmCoordBtn').style.display = 'none';
    }
    
    // (Priority toggle listener is already bound inside renderTicketModalBody)

    // Reset Follow-Up QA accordion & reload for this SO (stops showing previous ticket's QA/audio)
    const followUpContent = document.getElementById('followUpContent');
    const followUpArrow = document.getElementById('followUpArrow');
    if (followUpContent) followUpContent.style.display = 'none';
    if (followUpArrow) followUpArrow.textContent = '▼';
    fetchAndRenderTicketHistory(ticket.so);
    fetchAndRenderFollowUpHistory(ticket.so);

    // 7. Show the Modal
    modal.style.display = 'flex';
    if (window.GspnPartsUI && typeof window.GspnPartsUI.attachToOrderModal === 'function') {
        window.GspnPartsUI.attachToOrderModal(ticket);
    }
}

// --- CLICK OUTSIDE MODAL TO CLOSE ---
document.querySelectorAll('.modal-overlay').forEach(overlay => {
    overlay.addEventListener('click', (e) => {
        // If the user clicked directly on the dark overlay background (outside modal-content)
        if (e.target === overlay) {
            // Route detailsModal through the safe close engine to drop locks and clear orphaned files
            if (overlay.id === 'detailsModal' && typeof executeModalClose === 'function') {
                executeModalClose();
            } else {
                overlay.style.display = 'none';
            }
        }
    });
});

// --- CARRIED-IN DEVICE ACCORDION ENGINE ---
document.getElementById('toggleCarriedInBtn')?.addEventListener('click', () => {
    const content = document.getElementById('carriedInContent');
    const arrow = document.getElementById('carriedInArrow');
    if (!content || !arrow) return;
    if (content.style.display === 'none') {
        content.style.display = 'block';
        arrow.textContent = '▲';
    } else {
        content.style.display = 'none';
        arrow.textContent = '▼';
    }
});

async function initCarriedInAccordion(ticket) {
    const content = document.getElementById('carriedInContent');
    const arrow = document.getElementById('carriedInArrow');
    const statusLabel = document.getElementById('carriedInHeaderStatus');
    const chkCarriedIn = document.getElementById('chkCarriedIn');
    const chkReadyToShip = document.getElementById('chkReadyToShip');
    const chkDelivered = document.getElementById('chkDelivered');

    if (!chkCarriedIn || !chkReadyToShip || !chkDelivered) return;

    // Reset collapsed state
    if (content) content.style.display = 'none';
    if (arrow) arrow.textContent = '▼';
    activeCarriedInRecord = null;

    let deviceRow = null;
    if (navigator.onLine) {
        const { data, error } = await supabaseClient
            .from('carried_in_devices')
            .select('*')
            .eq('so', ticket.so)
            .maybeSingle();
        if (!error && data) {
            deviceRow = data;
            activeCarriedInRecord = data;
        }
    }

    const currentStatus = deviceRow?.lab_status || ticket.carried_in_status || '';
    if (statusLabel) statusLabel.textContent = currentStatus || 'None';

    const dbCarriedIn = Boolean(deviceRow?.in_lab || deviceRow?.ready_to_ship || deviceRow?.delivered || currentStatus !== '');
    const dbReadyToShip = Boolean(deviceRow?.ready_to_ship || deviceRow?.delivered || currentStatus.startsWith('ready_to_ship') || currentStatus.startsWith('delivered'));
    const dbDelivered = Boolean(deviceRow?.delivered || currentStatus.startsWith('delivered'));

    chkCarriedIn.checked = dbCarriedIn;
    chkReadyToShip.checked = dbReadyToShip;
    chkDelivered.checked = dbDelivered;

    // Lock already-completed DB stages; enable progressive next stages
    const syncCheckboxStates = () => {
        chkCarriedIn.disabled = dbCarriedIn;
        chkReadyToShip.disabled = dbReadyToShip || !chkCarriedIn.checked;
        if (!chkCarriedIn.checked) chkReadyToShip.checked = false;

        chkDelivered.disabled = dbDelivered || !chkReadyToShip.checked;
        if (!chkReadyToShip.checked) chkDelivered.checked = false;
    };

    chkCarriedIn.onchange = () => syncCheckboxStates();
    chkReadyToShip.onchange = () => {
        if (chkReadyToShip.checked) chkCarriedIn.checked = true;
        syncCheckboxStates();
    };
    chkDelivered.onchange = () => {
        if (chkDelivered.checked) {
            chkCarriedIn.checked = true;
            chkReadyToShip.checked = true;
        }
        syncCheckboxStates();
    };

    syncCheckboxStates();
}

// Close Triggers (Consolidated with Garbage Collection & Lock Release)
const executeModalClose = () => {
    cleanupOrphanedUploads(currentlyViewedTicket ? currentlyViewedTicket.so : null); // Only clean unconfirmed uploads for this SO
    activeUploadsCount = 0;   // Reset the upload lock
    
    detailsModal.style.display = 'none';
    document.body.classList.remove('parts-side-by-side-open');
    if (window.GspnPartsUI && typeof window.GspnPartsUI.closePartsModal === 'function') {
        window.GspnPartsUI.closePartsModal();
    }
    if (currentModalHasLock && currentModalLockedSo) {
        releaseTicketLock(currentModalLockedSo);
    }
};

document.getElementById('closeModalBtn').addEventListener('click', executeModalClose);
document.getElementById('cancelModalBtn').addEventListener('click', executeModalClose);

// --- EVALUATION REMINDER MODAL CLOSURE ---
document.getElementById('closeEvalReminderBtn')?.addEventListener('click', () => {
    document.getElementById('evaluationReminderModal').style.display = 'none';
});
