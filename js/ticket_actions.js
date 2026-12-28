// ==========================================
// --- TECH & COORD VALIDATION & SUBMIT ---
// ==========================================

const subReasonMap = {
    "Visit زيارة": ["Installation تركيب", "In warranty ضمان", "Check up كشف"],
    "Repair صيانة": ["In warranty ضمان", "Out of warranty خارج الضمان"],
    "Cancel إلغاء": ["No answer لا يرد", "Postpone تأجيل", "Refused Repair رفض الصيانة"]
};

// Validation Logic Gate
function validateTechForm() {
    const money = parseFloat(collectedInput.value) || 0;
    const mainReason = mainReasonSelect.value;
    const subReason = subReasonSelect.value;
    
    const prefixDisplay = document.getElementById('autoPrefixDisplay'); 
    
    // Combine strings for Auto-Prefix
    let combinedReason = mainReason;
    if (subReason) combinedReason += ` - ${subReason}`;

    // --- Generate Auto-Prefix ---
    let autoPrefix = '';
    if (money > 0) {
        autoPrefix = `تم تحصيل مبلغ ${money}${combinedReason ? ' - ' + combinedReason : ''} | `;
    } else if (combinedReason) {
        autoPrefix = `${combinedReason} | `;
    }

    if (autoPrefix) {
        prefixDisplay.textContent = autoPrefix;
        prefixDisplay.style.display = 'block';
    } else {
        prefixDisplay.style.display = 'none';
    }

    // Determine if the form requirements are met
    let isReasonValid = false;
    if (mainReason !== '') {
        if (subReasonMap[mainReason]) {
            if (subReason !== '') isReasonValid = true; // Requires Sub
        } else {
            isReasonValid = true; // Does not require Sub (e.g., No Visit)
        }

        // --- NEW: Scheduled Future-Date Interceptor ---
        if (mainReason === 'Scheduled تأجيل') {
            const selectedDate = scheduledDateInput.value;
            if (!selectedDate) {
                isReasonValid = false; // Lock if empty
            } else {
                const today = new Date();
                today.setHours(0, 0, 0, 0);
                const pickedDate = new Date(selectedDate);
                
                // Ensure date is strictly in the future
                if (pickedDate <= today) {
                    isReasonValid = false; 
                }
            }
        }
        // ----------------------------------------------
    }

    // 2. Unlock logic for the Confirm Button
    if (isReasonValid && activeUploadsCount === 0) {
        confirmTechBtn.disabled = false;
        confirmTechBtn.textContent = 'Confirm ✅';
    } else if (activeUploadsCount > 0) {
        confirmTechBtn.disabled = true;
        confirmTechBtn.textContent = 'Uploading... ⏳';
    } else {
        confirmTechBtn.disabled = true;
        confirmTechBtn.textContent = 'Confirm 🔒';
    }
}

// --- Dynamic Sub-List Injection & Listeners ---
mainReasonSelect.addEventListener('change', (e) => {
    const selectedMain = e.target.value;
    subReasonSelect.innerHTML = '<option value="">-- Select Sub --</option>'; 
    
    if (subReasonMap[selectedMain]) {
        subReasonMap[selectedMain].forEach(sub => {
            const opt = document.createElement('option');
            opt.value = sub;
            opt.textContent = sub;
            subReasonSelect.appendChild(opt);
        });
        subReasonContainer.style.display = 'block';
    } else {
        subReasonContainer.style.display = 'none';
    }

    // --- NEW: Toggle Schedule Date UI ---
    if (selectedMain === 'Scheduled تأجيل') {
        scheduledDateContainer.style.display = 'block';
    } else {
        scheduledDateContainer.style.display = 'none';
        scheduledDateInput.value = ''; // Reset value to clear cache
    }
    // ------------------------------------

    validateTechForm();
});

subReasonSelect.addEventListener('change', validateTechForm);
scheduledDateInput.addEventListener('change', validateTechForm); //Listen for date selection
collectedInput.addEventListener('input', validateTechForm);
commentInput.addEventListener('input', validateTechForm);


// Submit Button Action
confirmTechBtn.addEventListener('click', async () => {
    if (!activeTechTicket) return;
    // --- NEW: STRICT NUMBER VALIDATION ---
    const rawMoneyString = collectedInput.value.trim();
    
    // Check if they typed something, but it is NOT a valid number
    if (rawMoneyString !== '' && isNaN(Number(rawMoneyString))) {
        alert("SECURITY BLOCK: The 'Collected' amount must be a valid number. Please remove any letters or symbols.");
        return; 
    }
    
    // Safely convert to a true Number (defaults to 0 if left blank)
    const validatedMoney = rawMoneyString !== '' ? Number(rawMoneyString) : 0;
    
    // --- COMPILE THE FINAL COMMENT ---
    const mainReason = mainReasonSelect.value;
    const subReason = subReasonSelect.value;
    const combinedReason = subReason ? `${mainReason} - ${subReason}` : mainReason;
    const typedComment = commentInput.value.trim();
    
    let finalComment = typedComment;
    if (validatedMoney > 0) {
        finalComment = `تم تحصيل مبلغ ${validatedMoney} - ${combinedReason} | ${typedComment}`;
    } else if (combinedReason) {
        finalComment = `${combinedReason} | ${typedComment}`;
    }

    // --- REPAIR EVALUATION ENGINE ---
    const isRepaired = (mainReason === "Repair صيانة" || subReason === "Installation تركيب");
    const resolvedEndTech = isRepaired ? normalizeDbUsername(currentUser.username) : '';

    // --- CARRIED-IN DEVICE STATE ---
    const chkCarriedInVal = document.getElementById('chkCarriedIn')?.checked || false;
    const chkReadyToShipVal = document.getElementById('chkReadyToShip')?.checked || false;
    const chkDeliveredVal = document.getElementById('chkDelivered')?.checked || false;

    let newLabStatus = '';
    if (chkDeliveredVal) newLabStatus = 'delivered تم التوصيل';
    else if (chkReadyToShipVal) newLabStatus = 'ready_to_ship جاهزة للعودة';
    else if (chkCarriedInVal) newLabStatus = 'in_lab تم السحب';

    const prevLabStatus = activeCarriedInRecord?.lab_status || activeTechTicket.carried_in_status || '';
    const hasCarriedInChange = newLabStatus !== '' && (newLabStatus !== prevLabStatus || !activeCarriedInRecord);

    if (hasCarriedInChange) {
        finalComment = `[${newLabStatus}] ${finalComment}`;
    }

    const buildCarriedInPayload = (dateStr, timeStr) => {
        if (!hasCarriedInChange) return null;
        const normalizedUser = normalizeDbUsername(currentUser.username);
        const payload = {
            so: activeTechTicket.so,
            customer_name: activeTechTicket.name || '',
            phone: activeTechTicket.phone || '',
            phone_2: activeTechTicket.phone_2 || '',
            phone_3: activeTechTicket.phone_3 || '',
            address: activeTechTicket.address || '',
            model: activeTechTicket.model || '',
            serial: activeTechTicket.serial || '',
            carried_in_by: activeCarriedInRecord?.carried_in_by || normalizedUser,
            carried_in_date: activeCarriedInRecord?.carried_in_date || dateStr,
            carried_in_time: activeCarriedInRecord?.carried_in_time || timeStr,
            in_lab: newLabStatus !== 'delivered تم التوصيل',
            ready_to_ship: newLabStatus === 'ready_to_ship جاهزة للعودة',
            delivered: newLabStatus === 'delivered تم التوصيل',
            lab_status: newLabStatus,
            updated_at: new Date().toISOString()
        };
        if (newLabStatus === 'delivered تم التوصيل') {
            payload.returned_by = normalizedUser;
            payload.returned_date = dateStr;
            payload.returned_time = timeStr;
        }
        return payload;
    };

    // Replace the anchored lines with:
    // Override the collected_reason with the compounded string for database mapping
    const reasonForDb = combinedReason;

    // --- FORMAT DATE TO DD-MM-YYYY (KE standard) ---
    let formattedScheduledDate = '';
    if (mainReason === 'Scheduled تأجيل' && scheduledDateInput.value) {
        const parts = scheduledDateInput.value.split('-'); // HTML5 input="date" strictly outputs YYYY-MM-DD
        if (parts.length === 3) {
            formattedScheduledDate = `${parts[2]}-${parts[1]}-${parts[0]}`; // Reassemble to DD-MM-YYYY
        }
    }
    // --------------------------------------

    // Lock button to prevent double-clicks and update text to show progress
    confirmTechBtn.disabled = true;
    confirmTechBtn.textContent = 'Saving Ticket...';

    // --- PHASE 1: EVALUATION REMINDER INTERCEPT (NON-BLOCKING) ---
    if (isRepaired) {
        document.getElementById('evaluationReminderModal').style.display = 'flex';
    }
    // -------------------------------------------------------------

    // 1. Harvest dynamic JSON payloads (Files are already uploaded!)
    let newImagePayloads = [];
    let newVideoPayloads = [];
    let newCallPayloads = [];
    let offlineFiles = {}; // Staged for the future Offline Sync Engine Update

    Array.from(document.querySelectorAll('.dynamic-media-row')).forEach((row, index) => {
        const rowId = row.id;
        const type = row.dataset.type;
        const labelSelect = row.querySelector(`#sel_${rowId}`);
        const label = labelSelect && labelSelect.value !== '' ? labelSelect.value : 'اخرى';

        const uploadedItem = currentSessionUploads.find(u => u.rowId === rowId);
        
        if (uploadedItem) {
            const payload = { url: uploadedItem.url, label: label, uploader: normalizeDbUsername(currentUser.username) };
            if (type === 'image') newImagePayloads.push(payload);
            else if (type === 'video') newVideoPayloads.push(payload);
            else if (type === 'call') newCallPayloads.push(payload);
        } else {
            // Track un-uploaded files for offline packaging
            const fileInput = row.querySelector(`#file_${rowId}`);
            if (fileInput && fileInput.files.length > 0) {
                offlineFiles[`dynamic_${type}_${index}`] = { file: fileInput.files[0], label: label, type: type };
            }
        }
    });

    // 2. Prepare the visual checklist box
    const progressBox = document.getElementById('uploadProgressContainer');
    progressBox.style.display = 'flex';
    progressBox.style.flexDirection = 'column';
    progressBox.innerHTML = ''; // Wipe clean from previous tickets

    // Helper function to draw or update a line on the screen
    function setProgressLine(id, text, isFinished = false) {
        let line = document.getElementById(id);
        if (!line) {
            line = document.createElement('div');
            line.id = id;
            line.style.margin = '4px 0';
            progressBox.appendChild(line);
        }
        line.innerHTML = isFinished ? `✅ ${text}` : `⏳ ${text}...`;
    }

    // --- 3. NEW: PHASE 4 OFFLINE INTERCEPTOR ---
    if (!navigator.onLine) {
        setProgressLine('step-offline', 'No internet detected. Packaging data...');
        
        // Get current exact time
        const now = new Date();
        const dd = String(now.getDate()).padStart(2, '0');
        const mm = String(now.getMonth() + 1).padStart(2, '0');
        const yyyy = now.getFullYear();
        const hh = String(now.getHours()).padStart(2, '0');
        const min = String(now.getMinutes()).padStart(2, '0');

        // Build the text payload (without URLs)
        const textData = {
            so: activeTechTicket.so,
            status: 'back_office',
            assigned_by: normalizeDbUsername(currentUser.username),
            end_tech: resolvedEndTech, // <-- INJECTED REPAIR FLAG
            assign_date: `${dd}-${mm}-${yyyy}`,
            assign_time: `${hh}:${min}`,
            smart_things: document.getElementById('smartThingsCheck').checked ? 'yes' : '',
            hass: document.getElementById('hassCheck').checked ? 'yes' : '',
//=========This code for "Add priority to offline bundle payload"=========
            collected: validatedMoney,
            collected_reason: reasonForDb || '',
            comment: finalComment,
            scheduled_date: formattedScheduledDate, // NEW: Offline Vault Payload
            carried_in_payload: buildCarriedInPayload(`${dd}-${mm}-${yyyy}`, `${hh}:${min}`),
            priority: Boolean(activeTechTicket.priority),
            // Preserve legacy media state for the sync engine JSON compiler
            img1: activeTechTicket.img1,
            calls: activeTechTicket.calls,
            location_link: activeTechTicket.location_link,
            vid1: activeTechTicket.vid1,
            arrived_at: activeTechTicket.arrived_at,
            left_at: activeTechTicket.left_at
        };

        // Package the raw File objects and text into one bundle
        const offlineBundle = {
            so: activeTechTicket.so,
            timestamp: Date.now(), // Helps us upload the oldest tickets first later
            textData: textData,
            files: offlineFiles // Passed to the Offline Sync Engine
        };

        if (localDB) {
            // Open BOTH tables so we can move the ticket from "To Do" to "Done"
            const transaction = localDB.transaction(['outbox', 'inbox'], 'readwrite');
            const outboxStore = transaction.objectStore('outbox');
            const inboxStore = transaction.objectStore('inbox');

            // 1. Drop the bundle into the outbox
            outboxStore.put(sanitizeKEPhoneCache(offlineBundle));

            // 2. Remove the ticket from the local inbox so it visually disappears from the screen!
            const inboxReq = inboxStore.get('latest_tickets');
            inboxReq.onsuccess = function() {
                if (inboxReq.result && inboxReq.result.tickets) {
                    const remainingTickets = inboxReq.result.tickets.filter(t => String(t.so) !== String(activeTechTicket.so));
                    inboxStore.put({ id: 'latest_tickets', tickets: sanitizeKEPhoneCache(remainingTickets) });
                }
            };

            // 3. When the database finishes saving...
            transaction.oncomplete = function() {
                setProgressLine('step-offline', 'Safely stored in Offline Vault!', true);
                alert("You are offline. Ticket saved to local Vault! Please sync when you regain connection.");
                
                currentSessionUploads = [];
                activeUploadsCount = 0;
                detailsModal.style.display = 'none';
                // (Removed dead .media-grid file input reset — DEAD-2)
                
                // --- PHASE 4: RELEASE LOCK ---
                releaseTicketLock(activeTechTicket.so);
                
                if (typeof window.checkOfflineVault === 'function') window.checkOfflineVault();
                loadActiveTickets(); // Redraws the UI (the ticket is now gone!)
            };
        }
        return; // CRITICAL: Stop the function here so it doesn't try to upload to Supabase!
    }
    // -------------------------------------------


    // --- 4. JSON METADATA CONCATENATION ---
    const parseLegacyMedia = parseMediaPayload;

    const finalImageArray = [...parseLegacyMedia(activeTechTicket.img1, 'Image'), ...newImagePayloads];
    const finalVideoArray = [...parseLegacyMedia(activeTechTicket.vid1, 'Video'), ...newVideoPayloads];
    const finalCallArray = [...parseLegacyMedia(activeTechTicket.calls, 'Call Record'), ...newCallPayloads];

    const finalImg1Str = finalImageArray.length > 0 ? JSON.stringify(finalImageArray) : '';
    const finalVid1Str = finalVideoArray.length > 0 ? JSON.stringify(finalVideoArray) : '';
    const finalCallsStr = finalCallArray.length > 0 ? JSON.stringify(finalCallArray) : '';
    setProgressLine('step-db', 'Saving text to database');

    const now = new Date();
    const dd = String(now.getDate()).padStart(2, '0');
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const yyyy = now.getFullYear();
    const hh = String(now.getHours()).padStart(2, '0');
    const min = String(now.getMinutes()).padStart(2, '0');
    
    const logPayload = {
        so: activeTechTicket.so,
        status: 'back_office',
        assigned_by: normalizeDbUsername(currentUser.username),
        end_tech: resolvedEndTech, // <-- INJECTED REPAIR FLAG
        assign_date: `${dd}-${mm}-${yyyy}`,
        assign_time: `${hh}:${min}`,
        smart_things: document.getElementById('smartThingsCheck').checked ? 'yes' : '',
        hass: document.getElementById('hassCheck').checked ? 'yes' : '',
//=========This code for "Add priority to technician repair_log payload"=========
        collected: validatedMoney,
        collected_reason: reasonForDb || '',
        comment: finalComment,
        scheduled_date: formattedScheduledDate, // NEW: repair_log Payload
        priority: Boolean(activeTechTicket.priority),
        
        // Consolidated JSON payloads target img1, vid1, and calls exclusively
        img1: finalImg1Str, 
        calls: finalCallsStr, 
        location_link: activeTechTicket.location_link,
        vid1: finalVid1Str, 
        arrived_at: activeTechTicket.arrived_at, 
        left_at: activeTechTicket.left_at
    };

    const { error: logErr } = await supabaseClient.from('repair_log').insert(logPayload);
    if (logErr) {
        alert("Sync Failed (Logs): " + logErr.message);
        validateTechForm(); 
        return;
    }

    const { error: orderErr } = await supabaseClient
        .from('orders')
        .update({ 
            status: 'back_office',
            complete_tech: resolvedEndTech, // <-- INJECTED REPAIR FLAG
            // Consolidated JSON payloads target img1, vid1, and calls exclusively
            img1: finalImg1Str,
            calls: finalCallsStr, 
            location_link: activeTechTicket.location_link,
            vid1: finalVid1Str, 
            arrived_at: activeTechTicket.arrived_at, 
            left_at: activeTechTicket.left_at,
            // --- NEW: Wipe visit sequence upon taking action ---
            visit_sequence: null,
            scheduled_date: formattedScheduledDate, // NEW: orders Payload
            ...(hasCarriedInChange ? { carried_in_status: newLabStatus } : {})
            // ---------------------------------------------------
        })
        .eq('so', activeTechTicket.so);

    if (orderErr) {
        alert("Sync Failed (Orders): " + orderErr.message);
        validateTechForm(); 
        return;
    }

    const carriedInPayload = buildCarriedInPayload(`${dd}-${mm}-${yyyy}`, `${hh}:${min}`);
    if (carriedInPayload) {
        const { error: carriedErr } = await supabaseClient
            .from('carried_in_devices')
            .upsert(carriedInPayload, { onConflict: 'so' });
        if (carriedErr) {
            alert("Ticket saved, but failed to update carried_in_devices: " + carriedErr.message);
        }
    }

    // Non-blocking Wallet collection log (never blocks ticket submission)
    if (validatedMoney > 0 && typeof window.recordWalletCollectionFromTicket === 'function') {
        await window.recordWalletCollectionFromTicket({
            so: activeTechTicket.so,
            person: normalizeDbUsername(currentUser.username),
            amount: validatedMoney,
            tx_date: `${yyyy}-${mm}-${dd}`,
            comment: finalComment,
            client_tx_id: `ticket_${activeTechTicket.so}_${normalizeDbUsername(currentUser.username)}_${yyyy}-${mm}-${dd}_${validatedMoney}`
        });
    }

    // Clear session uploads immediately so closing a future modal cannot delete submitted media
    currentSessionUploads = [];
    activeUploadsCount = 0;
    alert("Ticket Successfully Submitted with Media!");
    detailsModal.style.display = 'none';
    // (Removed dead .media-grid file input reset — DEAD-2)
    
    // --- PHASE 4: RELEASE LOCK ---
    releaseTicketLock(activeTechTicket.so);
    
    loadActiveTickets();
});

// --- COORDINATOR MODAL LOGIC ---
const coordStatusSelect = document.getElementById('coordStatusSelect');
const confirmCoordBtn = document.getElementById('confirmCoordBtn');
const coordTechSelect = document.getElementById('coordTechSelect');

// New Validation Gate
function validateCoordForm() {
    const status = coordStatusSelect.value;
    const tech = coordTechSelect.value;
    
    // --- NEW: Grab the comment text ---
    const coordComment = document.getElementById('coordCommentInput').value.trim();
    
    let isValid = false;
    
    if (status === 'Re-Assign') {
        coordTechSelect.style.display = 'block'; // Show tech list
        // Require BOTH a technician and a comment
        if (tech !== '' && coordComment !== '') isValid = true;         
    } else if (status !== '') {
        coordTechSelect.style.display = 'none';  // Hide tech list
        // Require a comment for all other statuses
        if (coordComment !== '') isValid = true;
    } else {
        coordTechSelect.style.display = 'none';
    }

    if (isValid) {
        confirmCoordBtn.disabled = false;
        confirmCoordBtn.textContent = 'Confirm Action ✅';
    } else {
        confirmCoordBtn.disabled = true;
        confirmCoordBtn.textContent = 'Confirm (Coord) 🔒';
    }
}

// Unlock button when a status is chosen and fetch technicians if needed
coordStatusSelect.addEventListener('change', async (e) => {
    if (e.target.value === 'Re-Assign' && coordTechSelect.children.length <= 1) {
        // Fetch technicians if the list hasn't been built yet
        if (availableTechnicians.length === 0) {
            const { data, error } = await supabaseClient
                .from('profiles')
                .select('username')
                .or('role.ilike.%technician%,role.ilike.%supervisor%');
            
            if (data && !error) {
                availableTechnicians = data
                    .map(d => d.username)
                    .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
            }
        }
        
        // Populate the dropdown
        coordTechSelect.innerHTML = '<option value="">-- Select Technician --</option>';
        availableTechnicians.forEach(tech => {
            const opt = document.createElement('option');
            opt.value = tech;
            opt.textContent = tech;
            coordTechSelect.appendChild(opt);
        });
    }
    validateCoordForm();
});

coordTechSelect.addEventListener('change', validateCoordForm);
// Trigger validation every time they type in the comment box
document.getElementById('coordCommentInput').addEventListener('input', validateCoordForm);

// Submit Coord Changes
confirmCoordBtn.addEventListener('click', async () => {
    if (!activeTechTicket || !coordStatusSelect.value) return;

    const currentCarriedStatus = activeTechTicket.carried_in_status || '';
    if (coordStatusSelect.value === 'Complete' && (currentCarriedStatus.startsWith('in_lab') || currentCarriedStatus.startsWith('ready_to_ship'))) {
        if (!confirm(`⚠️ This device is still marked as "${currentCarriedStatus}" and has NOT been marked Delivered (تم التوصيل). Are you sure you want to mark it Complete?`)) {
            return;
        }
    }

    // Lock button to prevent double-clicks
    confirmCoordBtn.disabled = true;
    confirmCoordBtn.textContent = 'Processing...';

    let newStatus = coordStatusSelect.value;
    const selectedTech = coordTechSelect.value;
    
    // --- NEW: Grab the comment ---
    const coordComment = document.getElementById('coordCommentInput').value.trim();
    
    // Calculate timestamp
    const now = new Date();
    const dd = String(now.getDate()).padStart(2, '0');
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const yyyy = now.getFullYear();
    const hh = String(now.getHours()).padStart(2, '0');
    const min = String(now.getMinutes()).padStart(2, '0');

    // --- NEW: RE-ASSIGN ROUTING LOGIC ---
    // Calculate the final status and assigned tech before saving to the database
    let finalOrderStatus = newStatus;
    let finalAssignedTech = normalizeDbUsername(activeTechTicket.assigned_tech); // Keep existing unless changed

    if (newStatus === 'Re-Assign') {
        finalOrderStatus = 'Technician'; // Push it live to the technician's phone
        finalAssignedTech = normalizeDbUsername(selectedTech); // Assign the selected user
    } else if (newStatus === 'Complete' || newStatus === 'Cancel') {
        finalAssignedTech = ''; // Wipe the technician clean for completed/cancelled tickets
    }

    // 1. Log the action in repair_log
    const previousTech = normalizeDbUsername(activeTechTicket.assigned_tech); // Capture before wiping
    
    const logPayload = {
        so: activeTechTicket.so,
        status: finalOrderStatus, 
        assigned_by: normalizeDbUsername(currentUser.username), 
        assigned_tech: finalAssignedTech,
        end_tech: newStatus === 'Complete' ? previousTech : '',
//=========This code for "Add priority to coordinator repair_log payload"=========
        complete_coord: newStatus === 'Complete' ? normalizeDbUsername(currentUser.username) : '',
        comment: coordComment, // <-- Push the Back Office comment to the history log!
        assign_date: `${dd}-${mm}-${yyyy}`,
        assign_time: `${hh}:${min}`,
        priority: Boolean(activeTechTicket.priority)
    };

    let logErr = null;
    let coordReassignedList = [];
    if (newStatus === 'Re-Assign' && typeof window.prepareAssignmentRepairLogs === 'function' && typeof window.writeAssignmentRepairLogs === 'function') {
        const assignSnapshot = await window.prepareAssignmentRepairLogs([{ so: activeTechTicket.so }], `${dd}-${mm}-${yyyy}`);
        const writeRes = await window.writeAssignmentRepairLogs([logPayload], assignSnapshot);
        logErr = writeRes.error;
        coordReassignedList = writeRes.reassignedList || [];
    } else {
        const insertRes = await supabaseClient.from('repair_log').insert(logPayload);
        logErr = insertRes.error;
    }
    
    if (logErr) {
        alert("Action failed (Log Error): " + logErr.message);
        confirmCoordBtn.disabled = false;
        confirmCoordBtn.textContent = 'Confirm Action ✅';
        return;
    }

    // 2. Update the main orders table
    const orderUpdatePayload = { 
        status: finalOrderStatus,
        assigned_tech: finalAssignedTech,
        visit_sequence: null // --- Wipe visit sequence upon taking action ---
    };

    // --- Intercept 'Complete' and 'Cancel' to purge scheduled date ---
    if (newStatus === 'Complete' || newStatus === 'Cancel') {
        orderUpdatePayload.scheduled_date = '';
    }
    // ----------------------------------------------------------------------

    if (newStatus === 'Complete') {
        orderUpdatePayload.complete_tech = previousTech;
        orderUpdatePayload.complete_coord = normalizeDbUsername(currentUser.username);
    }

    const { error: orderErr } = await supabaseClient
        .from('orders')
        .update(orderUpdatePayload)
        .eq('so', activeTechTicket.so);

    if (orderErr) {
        alert("Action failed (Order Update Error): " + orderErr.message);
        confirmCoordBtn.disabled = false;
        confirmCoordBtn.textContent = 'Confirm Action ✅';
        return;
    }

    // TRIGGER CALL CENTER
    if (newStatus === 'Complete' && typeof window.pushToCCQueue === 'function') {
        window.pushToCCQueue([activeTechTicket.so], 'qa_complete');
    }

    const coordReassignNote = typeof window.formatReassignmentAlert === 'function'
        ? window.formatReassignmentAlert(coordReassignedList)
        : '';
    alert(`Success: Order ${activeTechTicket.so} has been updated!` + coordReassignNote);
    
    // Close modal and refresh the list (ticket vanishes because status is no longer back_office)
    detailsModal.style.display = 'none';
    
    // --- PHASE 4: RELEASE LOCK ---
    releaseTicketLock(activeTechTicket.so);
    
    // --- PHASE 2: CONTEXT-AWARE REFRESH ---
    // Detect which screen the user is currently on and reload the appropriate dataset
    if (document.getElementById('systemPage').classList.contains('active')) {
        if (typeof loadDatabaseData === 'function') loadDatabaseData();
    } else {
        if (typeof loadActiveTickets === 'function') loadActiveTickets(); 
    }
});
