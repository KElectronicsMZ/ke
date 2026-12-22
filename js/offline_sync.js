// ==========================================
// --- OFFLINE VAULT SYNC ENGINE ---
// ==========================================

// ==========================================
// --- PHASE 5: OFFLINE SYNC ENGINE ---
// ==========================================

const offlineSyncBanner = document.getElementById('offlineSyncBanner');
const syncCountText = document.getElementById('syncCountText');

// 1. Check the vault and update the banner
window.checkOfflineVault = function() {
    if (!localDB) return;
    const transaction = localDB.transaction('outbox', 'readonly');
    const store = transaction.objectStore('outbox');
    const countRequest = store.count();

    countRequest.onsuccess = function() {
        if (countRequest.result > 0) {
            syncCountText.textContent = countRequest.result;
            offlineSyncBanner.style.display = 'block';
        } else {
            offlineSyncBanner.style.display = 'none';
        }
    };
};

// 2. The Sync Process
offlineSyncBanner.addEventListener('click', async () => {
    // Safety check: Don't let them try to sync if they are still offline!
    if (!navigator.onLine) {
        alert("You are still offline! Please connect to Wi-Fi or Mobile Data to sync.");
        return;
    }

    // Lock the banner so they can't click it twice
    offlineSyncBanner.innerHTML = "⏳ Syncing Data... Please leave the app open.";
    offlineSyncBanner.style.backgroundColor = "#f57c00"; // Orange to show it's working
    offlineSyncBanner.style.pointerEvents = "none"; 

    // Pull all saved bundles from the vault
    const transaction = localDB.transaction('outbox', 'readonly');
    const store = transaction.objectStore('outbox');
    const request = store.getAll();

    request.onsuccess = async function() {
        const pendingOrders = request.result;

        // Loop through each ticket one by one
        for (const bundle of pendingOrders) {
            console.log(`Syncing offline SO: ${bundle.so}...`);

            // A. Iterate dynamic offline files and upload sequentially
            let newImagePayloads = [];
            let newVideoPayloads = [];
            let newCallPayloads = [];

            for (const [key, fileData] of Object.entries(bundle.files)) {
                // fileData contains { file: File, label: string, type: string }
                const url = await uploadMediaToSupabase(fileData.file, bundle.so, key);
                if (url) {
                    const payload = { url: url, label: fileData.label, uploader: normalizeDbUsername(bundle.textData.assigned_by) };
                    if (fileData.type === 'image') newImagePayloads.push(payload);
                    else if (fileData.type === 'video') newVideoPayloads.push(payload);
                    else if (fileData.type === 'call') newCallPayloads.push(payload);
                }
            }

            // B. JSON Compilation
            const parseLegacyMedia = parseMediaPayload;

            const finalImageArray = [...parseLegacyMedia(bundle.textData.img1, 'Image'), ...newImagePayloads];
            const finalVideoArray = [...parseLegacyMedia(bundle.textData.vid1, 'Video'), ...newVideoPayloads];
            const finalCallArray  = [...parseLegacyMedia(bundle.textData.calls, 'Call Record'), ...newCallPayloads];

            const finalImg1Str = finalImageArray.length > 0 ? JSON.stringify(finalImageArray) : '';
            const finalVid1Str = finalVideoArray.length > 0 ? JSON.stringify(finalVideoArray) : '';
            const finalCallsStr = finalCallArray.length > 0 ? JSON.stringify(finalCallArray) : '';

            // C. Attach the compiled JSON payloads to the text data
            const finalLogPayload = {
                ...bundle.textData,
                assigned_by: normalizeDbUsername(bundle.textData.assigned_by),
                end_tech: normalizeDbUsername(bundle.textData.end_tech),
                img1: finalImg1Str, 
                calls: finalCallsStr, 
                location_link: bundle.textData.location_link,
                vid1: finalVid1Str, 
                arrived_at: bundle.textData.arrived_at, 
                left_at: bundle.textData.left_at
            };
            delete finalLogPayload.pbx_phone_slots; // Local UI metadata is not a repair_log column.
            const offlineCarriedInPayload = finalLogPayload.carried_in_payload || null;
            delete finalLogPayload.carried_in_payload; // Not a repair_log column.

            // D. Push the combined data to the repair_log table
            const { error: logErr } = await supabaseClient.from('repair_log').insert(finalLogPayload);
            if (logErr) {
                console.error("Failed to sync log for " + bundle.so, logErr);
                continue; // Skip deleting this ticket so we can try syncing it again later!
            }

            //=========This code for "Fix Offline Sync to push complete_tech safely"=========
            // E. Push the status change to the orders table
            const { error: orderErr } = await supabaseClient.from('orders')
                .update({ 
                    status: 'back_office',
                    complete_tech: normalizeDbUsername(bundle.textData.end_tech), // <-- Fix: Inject complete_tech
                    img1: finalImg1Str, 
                    calls: finalCallsStr, 
                    location_link: bundle.textData.location_link,
                    vid1: finalVid1Str, 
                    arrived_at: bundle.textData.arrived_at, 
                    left_at: bundle.textData.left_at,
                    visit_sequence: null, // Ensure sequence resets on action
                    ...(offlineCarriedInPayload ? { carried_in_status: offlineCarriedInPayload.lab_status } : {})
                })
                .eq('so', bundle.so);

            // E. SUCCESS! Remove this ticket from the offline vault to free up phone storage
            if (!orderErr) {
                if (offlineCarriedInPayload) {
                    await supabaseClient
                        .from('carried_in_devices')
                        .upsert(offlineCarriedInPayload, { onConflict: 'so' });
                }
                const deleteTx = localDB.transaction('outbox', 'readwrite');
                deleteTx.objectStore('outbox').delete(bundle.so);
            }
        }

        // Clean up UI when the loop is totally finished
        alert("✅ All offline tickets have been successfully synced to the database!");
        
        // Reset banner styling
        offlineSyncBanner.innerHTML = '⚠️ <span id="syncCountText">0</span> Orders Pending Offline Sync. Click here to sync now!';
        offlineSyncBanner.style.backgroundColor = "#d32f2f"; 
        offlineSyncBanner.style.pointerEvents = "auto";
        
        // This will hide the banner if all tickets cleared successfully
        checkOfflineVault(); 
    };
});
