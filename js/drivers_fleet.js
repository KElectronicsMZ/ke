// ==========================================
// --- FLEET LOGISTICS & SCHEDULING ENGINE ---
// ==========================================

let fleetDrivers = [];
let fleetTechs = [];
let currentFleetPerms = {}; // Tracks logged-in user's fleet field-level permissions
let activeFleetDate = null; // Tracks the currently viewed schedule date
let lastFleetUser = null;

function hasAnyFleetEditPerm() {
    const keys = ['date', 'driver_username', 'tech_username', 'rout', 'comments'];
    return keys.some(k => Boolean(currentFleetPerms && currentFleetPerms[k]));
}

// Format Date to YYYY-MM-DD for HTML Calendar Inputs
function getTodayHtmlDate() {
    const today = new Date();
    const y = today.getFullYear();
    const m = String(today.getMonth() + 1).padStart(2, '0');
    const d = String(today.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
}

// Convert HTML Calendar (YYYY-MM-DD) to Database Target (DD-MM-YYYY)
function formatToDbDate(htmlDate) {
    if (!htmlDate) return "";
    const parts = htmlDate.split('-');
    if (parts.length === 3) return `${parts[2]}-${parts[1]}-${parts[0]}`;
    return htmlDate;
}

// Initialize Page: Fetch Users & Setup Defaults
async function initializeFleetManager() {
    if (typeof showGlobalLoader === 'function') showGlobalLoader("Loading Fleet Data...");

    // 1. Fetch Users from Profiles (Now capturing JSONB fleet_permissions)
    const { data: profiles, error } = await supabaseClient
        .from('profiles')
        .select('username, role, fleet_permissions');

    if (error) {
        if (typeof hideGlobalLoader === 'function') hideGlobalLoader();
        alert("Error loading users: " + error.message);
        return;
    }

    // Extract field-level permissions for the currently logged-in user (case-insensitive)
    if (typeof currentUser !== 'undefined' && currentUser) {
        const meLower = String(currentUser.username || '').trim().toLowerCase();
        if (lastFleetUser !== meLower) {
            activeFleetDate = null;
            lastFleetUser = meLower;
        }
        const myProfile = profiles.find(p => String(p.username || '').trim().toLowerCase() === meLower);
        currentFleetPerms = myProfile?.fleet_permissions || {};
    }

    const canEditFleet = hasAnyFleetEditPerm();
    const btnAddFleet = document.getElementById('btnAddFleetRow');
    const btnSaveFleet = document.getElementById('btnSaveFleetSchedule');
    if (btnAddFleet) btnAddFleet.disabled = !canEditFleet;
    if (btnSaveFleet) btnSaveFleet.disabled = !canEditFleet;

    // 2. Separate into specific role lists (Case-insensitive check)
    fleetDrivers = profiles.filter(p => p.role && p.role.toLowerCase().includes('driver')).map(p => p.username);
    fleetTechs = profiles.filter(p => p.role && (p.role.toLowerCase().includes('technician') || p.role.toLowerCase().includes('supervisor'))).map(p => p.username);

    // 3. Populate DOM Datalists
    const driverList = document.getElementById('fleetDriverList');
    const techList = document.getElementById('fleetTechList');
    
    if (driverList) {
        driverList.innerHTML = '';
        fleetDrivers.forEach(u => driverList.appendChild(new Option(u)));
    }
    
    if (techList) {
        techList.innerHTML = '';
        fleetTechs.forEach(u => techList.appendChild(new Option(u)));
    }

    // 4. Hydrate Table with Active Pairings
    const tbody = document.getElementById('fleetScheduleBody');
    if (tbody) {
        tbody.innerHTML = '';
        
        // Setup Date Tracker
        if (!activeFleetDate) activeFleetDate = getTodayHtmlDate();
        const activeDbDate = formatToDbDate(activeFleetDate);
        
        // Update UI Header
        const dateLabel = document.getElementById('fleetActiveDateLabel');
        if (dateLabel) dateLabel.textContent = `(${activeDbDate})`;

        const { data: activePairings, error: pairError } = await supabaseClient
            .from('fleet_pairing')
            .select('*')
            .eq('date', activeDbDate);

        if (pairError) {
            console.error("Database Error: Failed to fetch active pairings.", pairError);
            addFleetRow(); // Fallback to blank row
        } else if (activePairings && activePairings.length > 0) {
            // Render existing backend records
            activePairings.forEach(row => addFleetRow(row));
        } else {
            // Empty schedule, provide blank template
            addFleetRow(); 
        }
    }

    if (typeof hideGlobalLoader === 'function') hideGlobalLoader();
}

// Dynamic Row Generator
function addFleetRow(rowData = null) {
    const tbody = document.getElementById('fleetScheduleBody');
    if (!tbody) return;

    // Standardize input mappings for new rows vs pre-hydrated database rows
    const dateVal = rowData && rowData.date ? rowData.date.split('-').reverse().join('-') : activeFleetDate;
    const driverVal = rowData && rowData.driver_username ? rowData.driver_username : '';
    const techVal = rowData && rowData.tech_username ? rowData.tech_username : '';
    const routVal = rowData && rowData.rout ? rowData.rout : '';
    const commentVal = rowData && rowData.comments ? rowData.comments : '';

    const tr = document.createElement('tr');
    
    // Evaluate ACL matrix for the current user
    const date_state = currentFleetPerms['date'] ? '' : 'disabled';
    const d_state = currentFleetPerms['driver_username'] ? '' : 'disabled';
    const t_state = currentFleetPerms['tech_username'] ? '' : 'disabled';
    const r_state = currentFleetPerms['rout'] ? '' : 'disabled';
    const c_state = currentFleetPerms['comments'] ? '' : 'disabled';
    
    // UI Style Generator for locked fields
    const getStyle = (state) => state === 'disabled' 
        ? 'padding: 6px; width: 100%; box-sizing: border-box; border: 1px dashed var(--border-color); background: rgba(0,0,0,0.1); color: var(--text-color); border-radius: 4px; cursor: not-allowed; opacity: 0.7;'
        : 'padding: 6px; width: 100%; box-sizing: border-box; border: 1px solid var(--border-color); background: var(--bg-color); color: var(--text-color); border-radius: 4px;';
    
    tr.innerHTML = `
        <td><input type="date" class="fleet-date-input" value="${dateVal}" ${date_state} style="${getStyle(date_state)}"></td>
        <td><input type="text" class="fleet-driver-input" list="fleetDriverList" placeholder="Driver..." value="${driverVal}" ${d_state} style="${getStyle(d_state)}"></td>
        <td><input type="text" class="fleet-tech-input" list="fleetTechList" placeholder="Tech..." value="${techVal}" ${t_state} style="${getStyle(t_state)}"></td>
        <td><input type="text" class="fleet-route-input" list="fleetRouteList" placeholder="Route..." value="${routVal}" ${r_state} style="${getStyle(r_state)}"></td>
        <td><input type="text" class="fleet-comment-input" placeholder="Comments..." value="${commentVal}" ${c_state} style="${getStyle(c_state)}"></td>
        <td style="text-align: center;"><button class="secondary-btn btn-remove-fleet-row" ${hasAnyFleetEditPerm() ? '' : 'disabled'} style="background-color: #d32f2f; color: white; border: none; padding: 4px 10px; cursor: ${hasAnyFleetEditPerm() ? 'pointer' : 'not-allowed'}; opacity: ${hasAnyFleetEditPerm() ? '1' : '0.45'}; border-radius: 4px; font-weight: bold;">X</button></td>
    `;

    // Row Removal Event
    tr.querySelector('.btn-remove-fleet-row').addEventListener('click', () => {
        if (!hasAnyFleetEditPerm()) return;
        tr.remove();
    });

    tbody.appendChild(tr);
}

// Attach Static DOM Listeners
document.addEventListener('DOMContentLoaded', () => {
    const btnAdd = document.getElementById('btnAddFleetRow');
    if (btnAdd) btnAdd.addEventListener('click', () => addFleetRow());

    const btnSave = document.getElementById('btnSaveFleetSchedule');
    if (btnSave) btnSave.addEventListener('click', saveFleetSchedule);
    
    const btnCapture = document.getElementById('btnCaptureFleetTable');
    if (btnCapture) btnCapture.addEventListener('click', captureFleetSchedule);
    
    const btnLoadTomorrow = document.getElementById('btnLoadTomorrowFleet');
    if (btnLoadTomorrow) btnLoadTomorrow.addEventListener('click', function() {
        if (this.innerHTML.includes('Tomorrow')) {
            const tmrw = new Date();
            tmrw.setDate(tmrw.getDate() + 1);
            const y = tmrw.getFullYear();
            const m = String(tmrw.getMonth() + 1).padStart(2, '0');
            const d = String(tmrw.getDate()).padStart(2, '0');
            activeFleetDate = `${y}-${m}-${d}`;
            this.innerHTML = '⏮️ Load Today';
        } else {
            activeFleetDate = getTodayHtmlDate();
            this.innerHTML = '⏭️ Load Tomorrow';
        }
        initializeFleetManager();
    });
});

// Primary Save Execution (non-destructive: insert new rows BEFORE deleting old rows)
async function saveFleetSchedule() {
    if (!hasAnyFleetEditPerm()) {
        alert("You have read-only access to the Fleet Schedule.");
        return;
    }
    const rows = document.querySelectorAll('#fleetScheduleBody tr');
    const activeDbDate = formatToDbDate(activeFleetDate || getTodayHtmlDate());

    const payload = [];
    let hasErrors = false;

    rows.forEach((tr) => {
        const htmlDate = tr.querySelector('.fleet-date-input').value;
        const driver = tr.querySelector('.fleet-driver-input').value.trim();
        const tech = tr.querySelector('.fleet-tech-input').value.trim();
        const rout = tr.querySelector('.fleet-route-input').value.trim();
        const commentInput = tr.querySelector('.fleet-comment-input');
        const comments = commentInput ? commentInput.value.trim() : '';

        if (!htmlDate) {
            hasErrors = true;
            tr.style.backgroundColor = 'rgba(211, 47, 47, 0.1)';
        } else {
            tr.style.backgroundColor = '';
            payload.push({
                date: formatToDbDate(htmlDate),
                driver_username: driver,
                tech_username: tech,
                rout: rout,
                comments: comments
            });
        }
    });

    if (hasErrors) {
        alert("Please ensure a valid Date is selected for all rows.");
        return;
    }

    if (payload.length === 0) {
        if (!confirm(`Remove all fleet schedule rows for ${activeDbDate}?`)) return;
    }

    if (typeof showGlobalLoader === 'function') showGlobalLoader("Saving Fleet Schedule...");

    const btnSave = document.getElementById('btnSaveFleetSchedule');
    if (btnSave) btnSave.disabled = true;

    const targetDates = [...new Set([activeDbDate, ...payload.map(p => p.date)])];
    const { data: existingRows, error: fetchErr } = await supabaseClient
        .from('fleet_pairing')
        .select('id')
        .in('date', targetDates);

    if (fetchErr) {
        if (btnSave) btnSave.disabled = false;
        if (typeof hideGlobalLoader === 'function') hideGlobalLoader();
        alert("Failed to read existing schedule (no data changed): " + fetchErr.message);
        return;
    }

    const oldIds = (existingRows || []).map(r => r.id).filter(Boolean);
    let error = null;

    // 1. Insert the new payload FIRST so existing schedule is never wiped if insert fails
    if (payload.length > 0) {
        const insRes = await supabaseClient.from('fleet_pairing').insert(payload);
        error = insRes.error;
    }

    // 2. Only after insert succeeds, remove the old rows for those dates
    if (!error && oldIds.length > 0) {
        const delRes = await supabaseClient.from('fleet_pairing').delete().in('id', oldIds);
        if (delRes.error) {
            error = delRes.error;
        }
    }

    if (btnSave) btnSave.disabled = false;
    if (typeof hideGlobalLoader === 'function') hideGlobalLoader();

    if (error) {
        alert("Failed to save schedule: " + error.message);
    } else {
        alert("Fleet Schedule successfully saved!");
        // UI retention: We intentionally leave the DOM intact so the user does not lose their active view.
    }
}

// Rasterize Fleet Schedule & Dispatch to WhatsApp / Clipboard / Storage
async function captureFleetSchedule() {
    const table = document.getElementById('fleetScheduleTable');
    const tbody = document.getElementById('fleetScheduleBody');
    if (!table || !tbody || tbody.children.length === 0) {
        alert("No schedule rows available to capture.");
        return;
    }

    // PERF-4: Lazy-load html2canvas only when generating a snapshot
    if (typeof html2canvas !== 'function' && typeof window.loadExternalScript === 'function') {
        try {
            await window.loadExternalScript(
                'https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js',
                () => typeof html2canvas === 'function'
            );
        } catch (loadErr) {
            console.error('Failed to load html2canvas:', loadErr);
        }
    }
    if (typeof html2canvas !== 'function') {
        alert("System error: Rasterization engine (html2canvas) is not loaded.");
        return;
    }

    const btnCapture = document.getElementById('btnCaptureFleetTable');
    if (btnCapture) {
        btnCapture.disabled = true;
        btnCapture.textContent = '⏳ Processing...';
    }

    if (typeof showGlobalLoader === 'function') showGlobalLoader("Generating Schedule Snapshot...");

    try {
        const activeDate = activeFleetDate ? formatToDbDate(activeFleetDate) : 'Schedule';
        const fileName = `Fleet_Schedule_${activeDate}.png`;

        // 1. Rasterize off-screen canvas at 2x resolution with input synchronization
        const canvas = await html2canvas(table, {
            scale: 2,
            useCORS: true,
            backgroundColor: '#ffffff',
            logging: false,
            onclone: (clonedDoc) => {
                const origInputs = table.querySelectorAll('input');
                const cloneInputs = clonedDoc.querySelectorAll('#fleetScheduleTable input');
                origInputs.forEach((orig, idx) => {
                    if (cloneInputs[idx]) {
                        cloneInputs[idx].value = orig.value;
                        cloneInputs[idx].setAttribute('value', orig.value);
                    }
                });
            }
        });

        // 2. Convert Canvas to PNG Blob
        canvas.toBlob(async (blob) => {
            if (!blob) {
                if (typeof hideGlobalLoader === 'function') hideGlobalLoader();
                if (btnCapture) {
                    btnCapture.disabled = false;
                    btnCapture.textContent = '📸 Copy Table';
                }
                alert("Failed to generate image file.");
                return;
            }

            const file = new File([blob], fileName, { type: 'image/png' });
            let dispatched = false;

            // Tier 1: Native Mobile Web Share API (Direct forwarding to WhatsApp)
            if (navigator.canShare && navigator.canShare({ files: [file] })) {
                try {
                    await navigator.share({
                        files: [file],
                        title: `Fleet Schedule (${activeDate})`,
                        text: `Fleet Schedule for ${activeDate}`
                    });
                    dispatched = true;
                } catch (shareErr) {
                    if (shareErr.name === 'AbortError') {
                        dispatched = true; // User voluntarily cancelled native share sheet
                    } else {
                        console.warn("Share API rejected file. Escalating to clipboard:", shareErr);
                    }
                }
            }

            // Tier 2: Async Clipboard Write API (Binary Image Blob)
            if (!dispatched && navigator.clipboard && window.ClipboardItem) {
                try {
                    await navigator.clipboard.write([
                        new ClipboardItem({ 'image/png': blob })
                    ]);
                    alert("✅ Schedule table copied to clipboard! You can now paste it directly into WhatsApp.");
                    dispatched = true;
                } catch (clipErr) {
                    console.warn("Clipboard binary write rejected. Escalating to file download:", clipErr);
                }
            }

            // Tier 3: Direct File Download Anchor Fallback
            if (!dispatched) {
                const downloadUrl = URL.createObjectURL(blob);
                const downloadLink = document.createElement('a');
                downloadLink.href = downloadUrl;
                downloadLink.download = fileName;
                document.body.appendChild(downloadLink);
                downloadLink.click();
                document.body.removeChild(downloadLink);
                URL.revokeObjectURL(downloadUrl);
                alert("✅ Schedule image downloaded to your device.");
            }

            if (typeof hideGlobalLoader === 'function') hideGlobalLoader();
            if (btnCapture) {
                btnCapture.disabled = false;
                btnCapture.textContent = '📸 Copy Table';
            }
        }, 'image/png');

    } catch (err) {
        console.error("Schedule rasterization failure:", err);
        if (typeof hideGlobalLoader === 'function') hideGlobalLoader();
        if (btnCapture) {
            btnCapture.disabled = false;
            btnCapture.textContent = '📸 Copy Table';
        }
        alert("Failed to capture schedule: " + err.message);
    }
}

// ==========================================
// --- HISTORICAL SCHEDULES ENGINE ---
// ==========================================

// Helper: Generate array of strictly formatted dd-mm-yyyy strings for Supabase querying
function generateDateRangeStrings(startDateStr, endDateStr) {
    let dateStrings = [];
    let currentDay = new Date(startDateStr);
    const endDay = new Date(endDateStr);

    while (currentDay <= endDay) {
        const dd = String(currentDay.getDate()).padStart(2, '0');
        const mm = String(currentDay.getMonth() + 1).padStart(2, '0');
        const yyyy = currentDay.getFullYear();
        dateStrings.push(`${dd}-${mm}-${yyyy}`);
        currentDay.setDate(currentDay.getDate() + 1); // Increment by 1 day
    }
    return dateStrings;
}

// Attach listener to the new orange button
document.addEventListener('DOMContentLoaded', () => {
    const btnFetchHistory = document.getElementById('btnFetchFleetHistory');
    if (btnFetchHistory) btnFetchHistory.addEventListener('click', fetchFleetHistory);
});

async function fetchFleetHistory() {
    const startInput = document.getElementById('fleetHistStartDate').value;
    const endInput = document.getElementById('fleetHistEndDate').value;

    if (!startInput || !endInput) {
        alert("Please select both a Start Date and an End Date.");
        return;
    }

    if (typeof showGlobalLoader === 'function') showGlobalLoader("Fetching Historical Schedules...");

    // 1. Generate array of all dates in range to bypass PostgREST text-date > < limitations
    const targetDates = generateDateRangeStrings(startInput, endInput);
    
    // 2. Fetch using the universal pagination engine from app.js
    const historyData = await fetchAllRecords('fleet_pairing', 'date', targetDates);

    if (typeof hideGlobalLoader === 'function') hideGlobalLoader();

    if (!historyData || historyData.length === 0) {
        alert("No schedules found for the selected date range.");
        return;
    }

    renderFleetHistory(historyData);
}

function renderFleetHistory(data) {
    const container = document.getElementById('fleetHistoryContainer');
    if (!container) return;

    // Clear and unhide the container
    container.innerHTML = '';
    container.style.display = 'flex'; 

    // 1. Group the flat data array by Date
    const groupedData = {};
    data.forEach(row => {
        if (!groupedData[row.date]) groupedData[row.date] = [];
        groupedData[row.date].push(row);
    });

    // 2. Sort the dates descending (Newest first)
    const sortedDates = Object.keys(groupedData).sort((a, b) => {
        const dateA = new Date(a.split('-').reverse().join('-'));
        const dateB = new Date(b.split('-').reverse().join('-'));
        return dateB - dateA;
    });

    // 3. Render a distinct table for each day
    sortedDates.forEach(dateLabel => {
        const rows = groupedData[dateLabel];
        
        const dateBlock = document.createElement('div');
        dateBlock.style.cssText = "background: var(--card-bg); border: 1px solid var(--border-color); border-radius: 8px; padding: 15px;";
        
        let tableHTML = `
            <h3 style="margin-top: 0; color: #f57c00; border-bottom: 1px solid var(--border-color); padding-bottom: 10px;">📅 Schedule for: ${dateLabel}</h3>
            <div class="table-container">
                <table>
                    <thead>
                        <tr>
                            <th>Driver سائق</th>
                            <th>Technician مهندس</th>
                            <th>Rout خط سير</th>
                            <th>Comments تعليقات</th>
                        </tr>
                    </thead>
                    <tbody>
        `;

        rows.forEach(row => {
            tableHTML += `
                <tr>
                    <td style="font-weight: bold; color: var(--text-color);">${row.driver_username || 'N/A'}</td>
                    <td style="font-weight: bold; color: #1976d2;">${row.tech_username || 'N/A'}</td>
                    <td>${row.rout || 'N/A'}</td>
                    <td>${row.comments || ''}</td>
                </tr>
            `;
        });

        tableHTML += `
                    </tbody>
                </table>
            </div>
        `;
        
        dateBlock.innerHTML = tableHTML;
        container.appendChild(dateBlock);
    });
}

// ==========================================
// --- DRIVER GEOLOCATION & ACTION ENGINE ---
// ==========================================

// --- ARCHITECT MOD: DRIVER SHIFT TELEMETRY ENGINE ---
document.getElementById('btnDriverStart')?.addEventListener('click', function() {
    executeDriverShiftAction('start', this);
});

document.getElementById('btnDriverSignOff')?.addEventListener('click', function() {
    executeDriverShiftAction('end', this);
});

// --- ARCHITECT MOD: PERSISTENT UI SHIFT STATE ---
async function checkDriverShiftState() {
    const btnStart = document.getElementById('btnDriverStart');
    const btnSignOff = document.getElementById('btnDriverSignOff');
    if (!btnStart || !btnSignOff || !navigator.onLine || typeof currentUser === 'undefined' || !currentUser) return;

    const now = new Date();
    const dateStr = String(now.getDate()).padStart(2, '0') + '-' + String(now.getMonth() + 1).padStart(2, '0') + '-' + now.getFullYear();

    btnStart.innerHTML = '⏳ Checking...';
    btnSignOff.innerHTML = '⏳ Checking...';

    const { data: existingShifts, error } = await supabaseClient
        .from('drivers_log')
        .select('action_type, action_time')
        .eq('driver_username', currentUser.username)
        .in('action_type', ['shift_start', 'shift_end'])
        .eq('action_date', dateStr);

    if (!error && existingShifts) {
        const startLog = existingShifts.find(s => s.action_type === 'shift_start');
        const endLog = existingShifts.find(s => s.action_type === 'shift_end');
        
        btnStart.innerHTML = startLog ? `✅ Day Started at ${startLog.action_time}` : '🟢 Start Day';
        btnSignOff.innerHTML = endLog ? `✅ Signed Off at ${endLog.action_time}` : '🔴 Sign Off';
    } else {
        btnStart.innerHTML = '🟢 Start Day';
        btnSignOff.innerHTML = '🔴 Sign Off';
    }
}

// --- ARCHITECT MOD: FIXED LOCATION TELEMETRY ---
document.getElementById('btnDriverLocationArrive')?.addEventListener('click', function() {
    const locSelect = document.getElementById('driverLocationSelect');
    const locationName = locSelect.value;
    if (!locationName) {
        alert("Please select a location from the dropdown first.");
        return;
    }
    logFixedLocationVisit(locationName, this);
});

async function logFixedLocationVisit(locationName, btnElement) {
    if (!navigator.onLine) {
        alert("An active internet connection is required to log location visits.");
        return;
    }

    const now = new Date();
    const timeStr = String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0');
    const dd = String(now.getDate()).padStart(2, '0');
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const yyyy = now.getFullYear();
    const dateStr = `${dd}-${mm}-${yyyy}`; 

    btnElement.disabled = true;
    const originalText = btnElement.innerHTML;
    btnElement.innerHTML = '📍 Locating...';

//=========This code for "Always Log Fixed Location Visit With GPS Fallback"=========
    const saveFixedLocationRecord = async (locationValue, isGpsActive) => {
        btnElement.innerHTML = '⏳ Saving...';

        const payload = {
            driver_username: currentUser.username,
            action_type: 'branch_visit',
            action_date: dateStr,
            action_time: timeStr,
            location_link: locationValue,
            so: locationName
        };

        const { error } = await supabaseClient.from('drivers_log').insert(payload);

        if (error) {
            alert("Failed to log visit: " + error.message);
            btnElement.disabled = false;
            btnElement.innerHTML = originalText;
        } else {
            alert(isGpsActive
                ? `Successfully logged arrival at ${locationName}!`
                : `Logged arrival at ${locationName} (Note: GPS was not activated).`);
            btnElement.innerHTML = '✅ Saved';

            setTimeout(() => {
                btnElement.disabled = false;
                btnElement.innerHTML = originalText;
                document.getElementById('driverLocationSelect').value = '';
            }, 3000);
        }
    };

    if (!navigator.geolocation) {
        await saveFixedLocationRecord("GPS not activated (Geolocation not supported)", false);
        return;
    }

    navigator.geolocation.getCurrentPosition(async (position) => {
        const lat = position.coords.latitude;
        const lng = position.coords.longitude;
        const mapsUrl = `https://www.google.com/maps?q=${lat},${lng}`;
        await saveFixedLocationRecord(mapsUrl, true);
    }, async (error) => {
        const reason = error && error.message ? error.message : 'Unknown GPS error';
        await saveFixedLocationRecord(`GPS not activated (${reason})`, false);
    }, { enableHighAccuracy: true, timeout: 5000, maximumAge: 30000 });
//=========End Always Log Fixed Location Visit With GPS Fallback=========
}
// ------------------------------------------------

async function executeDriverShiftAction(actionType, btnElement) {
    if (!navigator.onLine) {
        alert("An active internet connection is required to log your shift.");
        return;
    }

    // 1. Generate precise timestamps (Strictly dd-mm-yyyy for repair_log)
    const now = new Date();
    const timeStr = String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0');
    const dd = String(now.getDate()).padStart(2, '0');
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const yyyy = now.getFullYear();
    const dateStr = `${dd}-${mm}-${yyyy}`; 

    // 2. Lock UI to prevent double-firing
    btnElement.disabled = true;
    const originalText = btnElement.innerHTML;
    
    // --- ARCHITECT MOD: FRONT-END PRE-FLIGHT CHECK ---
    btnElement.innerHTML = '⏳ Checking...';
    const targetAction = actionType === 'start' ? 'shift_start' : 'shift_end';
    
    const { data: existingShift, error: checkError } = await supabaseClient
        .from('drivers_log')
        .select('id')
        .eq('driver_username', currentUser.username)
        .eq('action_type', targetAction)
        .eq('action_date', dateStr)
        .limit(1);

    if (existingShift && existingShift.length > 0) {
        alert(`Your shift ${actionType === 'start' ? 'start' : 'sign off'} has already been recorded for today.`);
        btnElement.innerHTML = actionType === 'start' ? '✅ Day Started' : '✅ Signed Off';
        return; // Execution halts here; button remains disabled to prevent spamming
    }
    // -------------------------------------------------

    btnElement.innerHTML = '📍 Locating...';

//=========This code for "Always Log Driver Shift With GPS Fallback"=========
    const saveShiftRecord = async (locationValue, isGpsActive) => {
        btnElement.innerHTML = '⏳ Saving...';

        const payload = {
            driver_username: currentUser.username,
            action_type: actionType === 'start' ? 'shift_start' : 'shift_end',
            action_date: dateStr,
            action_time: timeStr,
            location_link: locationValue,
            so: null
        };

        const { error } = await supabaseClient.from('drivers_log').insert(payload);

        if (error) {
            alert("Failed to log shift: " + error.message);
            btnElement.disabled = false;
            btnElement.innerHTML = originalText;
        } else {
            const label = actionType === 'start' ? 'Started' : 'Signed Off';
            alert(isGpsActive
                ? `Shift ${label} Successfully!`
                : `Shift ${label} Successfully (Note: GPS was not activated).`);
            btnElement.innerHTML = actionType === 'start' ? `✅ Day Started at ${timeStr}` : `✅ Signed Off at ${timeStr}`;

            setTimeout(() => {
                btnElement.disabled = false;
            }, 1000);
        }
    };

    if (!navigator.geolocation) {
        await saveShiftRecord("GPS not activated (Geolocation not supported)", false);
        return;
    }

    // 3. Trigger GPS API with fallback
    navigator.geolocation.getCurrentPosition(async (position) => {
        const lat = position.coords.latitude;
        const lng = position.coords.longitude;
        const mapsUrl = `https://www.google.com/maps?q=${lat},${lng}`;
        await saveShiftRecord(mapsUrl, true);
    }, async (error) => {
        const reason = error && error.message ? error.message : 'Unknown GPS error';
        await saveShiftRecord(`GPS not activated (${reason})`, false);
    }, {
        enableHighAccuracy: true,
        timeout: 5000,
        maximumAge: 30000
    });
//=========End Always Log Driver Shift With GPS Fallback=========
}
// ---------------------------------------------------

async function handleDriverAction(ticket, actionType, btnElement) {
    if (!navigator.onLine) {
        alert("An active internet connection is required for real-time fleet tracking.");
        return;
    }

    // 1. Generate precise timestamps
    const now = new Date();
    const timeStr = String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0');
    const dd = String(now.getDate()).padStart(2, '0');
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const yyyy = now.getFullYear();
    const dateStr = `${dd}-${mm}-${yyyy}`;
    const dateTimeStr = `${dateStr} ${timeStr}`;

    // 2. Lock UI to prevent double-firing
    btnElement.disabled = true;
    const originalText = btnElement.innerHTML;

//=========This code for "Always Log Driver Order Arrival With GPS Fallback"=========
    if (actionType === 'arrive') {
        btnElement.innerHTML = '📍 Locating...';

        const saveOrderArrival = async (locationValue, isGpsActive) => {
            btnElement.innerHTML = '⏳ Saving...';

            // A. Log Historical Audit Trail to drivers_log
            const logPayload = {
                so: ticket.so,
                driver_username: currentUser.username,
                action_type: 'arrive',
                action_date: dateStr,
                action_time: timeStr,
                location_link: locationValue
            };
            const { error: logErr } = await supabaseClient.from('drivers_log').insert(logPayload);

            if (logErr) {
                alert("Failed to log arrival: " + logErr.message);
                btnElement.disabled = false;
                btnElement.innerHTML = originalText;
                return;
            }

            // B. Update Live Master Order (only write location_link when GPS produced a valid URL)
            const orderUpdate = isGpsActive
                ? { location_link: locationValue, arrived_at: dateTimeStr }
                : { arrived_at: dateTimeStr };

            await supabaseClient.from('orders')
                .update(orderUpdate)
                .eq('so', ticket.so);

            // C. Persist UI State & Memory
            btnElement.innerHTML = isGpsActive
                ? `🟢 Arrived ${timeStr} 📍`
                : `🟢 Arrived ${timeStr}`;
            btnElement.disabled = false;
            ticket.arrived_at = dateTimeStr;
            if (isGpsActive) ticket.location_link = locationValue;
        };

        if (!navigator.geolocation) {
            await saveOrderArrival("GPS not activated (Geolocation not supported)", false);
            return;
        }

        // Trigger GPS API with fallback
        navigator.geolocation.getCurrentPosition(async (position) => {
            const lat = position.coords.latitude;
            const lng = position.coords.longitude;
            const mapsUrl = `https://www.google.com/maps?q=${lat},${lng}`;
            await saveOrderArrival(mapsUrl, true);
        }, async (error) => {
            const reason = error && error.message ? error.message : 'Unknown GPS error';
            await saveOrderArrival(`GPS not activated (${reason})`, false);
        }, {
            enableHighAccuracy: true,
            timeout: 5000,
            maximumAge: 30000
        });
//=========End Always Log Driver Order Arrival With GPS Fallback=========

    } else if (actionType === 'leave') {
        btnElement.innerHTML = '⏳ Saving...';

        // A. Log Historical Audit Trail to NEW drivers_log
        const logPayload = {
            so: ticket.so,
            driver_username: currentUser.username,
            action_type: 'leave',
            action_date: dateStr,
            action_time: timeStr
        };
        await supabaseClient.from('drivers_log').insert(logPayload);

        // B. Update Live Master Order (Required to drop it from the Driver's active queue)
        await supabaseClient.from('orders')
            .update({ left_at: dateTimeStr }) 
            .eq('so', ticket.so);

        // C. Persist UI State & Memory
        btnElement.innerHTML = `🔴 Left ${timeStr}`; 
        btnElement.disabled = false;
        ticket.left_at = dateTimeStr; 
    }
}

// ==========================================
// --- APP.JS EXTRACTED DRIVER LOGIC ---
// ==========================================

// Fetches all technicians paired with a driver for the current day
async function getFleetPairedTechsForDriver(driverName) {
    const now = new Date();
    const dd = String(now.getDate()).padStart(2, '0');
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const yyyy = now.getFullYear();
    const todayStr = `${dd}-${mm}-${yyyy}`; 

    const { data: pairData, error: pairErr } = await supabaseClient
        .from('fleet_pairing')
        .select('tech_username')
        .ilike('driver_username', driverName)
        .eq('date', todayStr);

    if (pairErr || !pairData || pairData.length === 0) return [];
    return pairData.map(p => p.tech_username);
}

// Generates the customized Driver Ticket Card HTML
function getDriverTicketHtml(ticket) {
    const now = new Date();
    const dd = String(now.getDate()).padStart(2, '0');
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const todayStr = `${dd}-${mm}-${now.getFullYear()}`;

    let arrivedText = '🟢 Arrive وصلت';
    if (ticket.arrived_at && ticket.arrived_at.includes(todayStr)) {
        const timeOnly = ticket.arrived_at.split(' ')[1] || '';
        arrivedText = `🟢 Arrived ${timeOnly} ${ticket.location_link ? '📍' : ''}`;
    }

    let leftText = '🔴 Leave تحركت';
    if (ticket.left_at && ticket.left_at.includes(todayStr)) {
        const timeOnly = ticket.left_at.split(' ')[1] || '';
        leftText = `🔴 Left ${timeOnly}`;
    }
    
    const actionButtonsHtml = `
        <div style="display: flex; gap: 10px; margin-top: 10px;">
            <button class="btn-driver-arrive" style="flex: 1; background-color: #1976d2; color: white; border: none; padding: 10px; border-radius: 4px; font-weight: bold; cursor: pointer;">${arrivedText}</button>
            <button class="btn-driver-leave" style="flex: 1; background-color: #1976d2; color: white; border: none; padding: 10px; border-radius: 4px; font-weight: bold; cursor: pointer;">${leftText}</button>
        </div>
    `;

    return `
        <div class="ticket-header">
            <span>SO: ${ticket.so}</span>
        </div>
        <div class="ticket-row"><span>Name: ${ticket.name || 'N/A'}</span></div>
        <div class="ticket-row"><span>Date: ${ticket.date || 'N/A'}</span></div>
        <div class="ticket-row" style="margin-top: 5px;"><strong>Address:</strong> ${ticket.address || 'N/A'}</div>
        ${actionButtonsHtml}
    `;
}

// Attaches the Driver Arrive/Leave events to the newly generated HTML
function bindDriverTicketEvents(card, ticket) {
    card.querySelector('.btn-driver-arrive').addEventListener('click', function() {
        if (typeof handleDriverAction === 'function') handleDriverAction(ticket, 'arrive', this);
    });
    card.querySelector('.btn-driver-leave').addEventListener('click', function() {
        if (typeof handleDriverAction === 'function') handleDriverAction(ticket, 'leave', this);
    });
}