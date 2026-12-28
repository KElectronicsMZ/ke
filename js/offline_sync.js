// ==========================================
// --- PHASE 5: OFFLINE SYNC ENGINE ---
// ==========================================

const offlineSyncBanner = document.getElementById('offlineSyncBanner');

// 1. Check the vault and update the banner (always query fresh #syncCountText)
window.checkOfflineVault = function() {
    if (!localDB || !offlineSyncBanner) return;
    const transaction = localDB.transaction('outbox', 'readonly');
    const store = transaction.objectStore('outbox');
    const countRequest = store.count();

    countRequest.onsuccess = function() {
        const countEl = document.getElementById('syncCountText');
        if (countRequest.result > 0) {
            if (countEl) countEl.textContent = countRequest.result;
            offlineSyncBanner.style.display = 'block';
        } else {
            offlineSyncBanner.style.display = 'none';
        }
    };
};

function updateOfflineBundle(bundle) {
    return new Promise((resolve, reject) => {
        const tx = localDB.transaction('outbox', 'readwrite');
        const req = tx.objectStore('outbox').put(bundle);
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error);
    });
}

function deleteOfflineBundle(so) {
    return new Promise((resolve, reject) => {
        const tx = localDB.transaction('outbox', 'readwrite');
        const req = tx.objectStore('outbox').delete(so);
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error);
    });
}

// 2. The Sync Process
if (offlineSyncBanner) {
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

        const transaction = localDB.transaction('outbox', 'readonly');
        const store = transaction.objectStore('outbox');
        const request = store.getAll();

        request.onsuccess = async function() {
            const pendingOrders = request.result || [];
            let succeededCount = 0;
            let failedCount = 0;

            for (const bundle of pendingOrders) {
                console.log(`Syncing offline SO: ${bundle.so}...`);

                try {
                    // A. Upload dynamic offline files (skip files already uploaded in a previous attempt)
                    const uploadedMedia = bundle.uploadedMedia || {};
                    let mediaFailed = false;
                    let newImagePayloads = [];
                    let newVideoPayloads = [];
                    let newCallPayloads = [];

                    for (const [key, fileData] of Object.entries(bundle.files || {})) {
                        let url = uploadedMedia[key] || null;
                        if (!url) {
                            url = await uploadMediaToSupabase(fileData.file, bundle.so, key);
                            if (!url) {
                                console.error(`Media upload failed for SO ${bundle.so} (${key})`);
                                mediaFailed = true;
                                break;
                            }
                            uploadedMedia[key] = url;
                            bundle.uploadedMedia = uploadedMedia;
                            await updateOfflineBundle(bundle);
                        }
                        const payload = { url: url, label: fileData.label, uploader: normalizeDbUsername(bundle.textData.assigned_by) };
                        if (fileData.type === 'image') newImagePayloads.push(payload);
                        else if (fileData.type === 'video') newVideoPayloads.push(payload);
                        else if (fileData.type === 'call') newCallPayloads.push(payload);
                    }

                    if (mediaFailed) {
                        failedCount++;
                        continue; // Keep bundle in outbox so media is never silently dropped
                    }

                    // B. JSON Compilation
                    const parseLegacyMedia = parseMediaPayload;

                    const finalImageArray = [...parseLegacyMedia(bundle.textData.img1, 'Image'), ...newImagePayloads];
                    const finalVideoArray = [...parseLegacyMedia(bundle.textData.vid1, 'Video'), ...newVideoPayloads];
                    const finalCallArray  = [...parseLegacyMedia(bundle.textData.calls, 'Call Record'), ...newCallPayloads];

                    const finalImg1Str = finalImageArray.length > 0 ? JSON.stringify(finalImageArray) : '';
                    const finalVid1Str = finalVideoArray.length > 0 ? JSON.stringify(finalVideoArray) : '';
                    const finalCallsStr = finalCallArray.length > 0 ? JSON.stringify(finalCallArray) : '';

                    // C. Prepare repair_log payload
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

                    // D. Insert into repair_log only once per bundle
                    if (!bundle.logInserted) {
                        const { error: logErr } = await supabaseClient.from('repair_log').insert(finalLogPayload);
                        if (logErr) {
                            console.error("Failed to sync log for " + bundle.so, logErr);
                            failedCount++;
                            continue;
                        }
                        bundle.logInserted = true;
                        await updateOfflineBundle(bundle);
                    }

                    // E. Push the status change to the orders table (preserving scheduled_date)
                    const { error: orderErr } = await supabaseClient.from('orders')
                        .update({
                            status: 'back_office',
                            complete_tech: normalizeDbUsername(bundle.textData.end_tech),
                            img1: finalImg1Str,
                            calls: finalCallsStr,
                            location_link: bundle.textData.location_link,
                            vid1: finalVid1Str,
                            arrived_at: bundle.textData.arrived_at,
                            left_at: bundle.textData.left_at,
                            scheduled_date: bundle.textData.scheduled_date || null,
                            visit_sequence: null,
                            ...(offlineCarriedInPayload ? { carried_in_status: offlineCarriedInPayload.lab_status } : {})
                        })
                        .eq('so', bundle.so);

                    if (orderErr) {
                        console.error("Failed to sync order update for " + bundle.so, orderErr);
                        failedCount++;
                        continue;
                    }

                    if (offlineCarriedInPayload) {
                        const { error: carriedErr } = await supabaseClient
                            .from('carried_in_devices')
                            .upsert(offlineCarriedInPayload, { onConflict: 'so' });
                        if (carriedErr) {
                            console.warn("carried_in_devices upsert failed for " + bundle.so, carriedErr);
                        }
                    }

                    // Non-blocking Wallet collection log (idempotent via client_tx_id)
                    const offMoney = Number(bundle.textData.collected) || 0;
                    if (offMoney > 0 && typeof window.recordWalletCollectionFromTicket === 'function') {
                        const adParts = String(bundle.textData.assign_date || '').split('-');
                        const offIsoDate = adParts.length === 3 ? `${adParts[2]}-${adParts[1]}-${adParts[0]}` : undefined;
                        await window.recordWalletCollectionFromTicket({
                            so: bundle.so,
                            person: normalizeDbUsername(bundle.textData.assigned_by),
                            amount: offMoney,
                            tx_date: offIsoDate,
                            comment: bundle.textData.comment || '',
                            client_tx_id: `offline_${bundle.so}_${bundle.timestamp}`
                        });
                    }

                    await deleteOfflineBundle(bundle.so);
                    succeededCount++;
                } catch (err) {
                    console.error("Unexpected offline sync error for " + bundle.so, err);
                    failedCount++;
                }
            }

            // Show accurate sync result
            if (failedCount === 0) {
                alert(`✅ Offline sync complete: ${succeededCount} ticket(s) synced successfully!`);
            } else {
                alert(`⚠️ Offline sync finished: ${succeededCount} succeeded, ${failedCount} failed (kept in vault to retry).`);
            }

            // Reset banner styling
            offlineSyncBanner.innerHTML = '⚠️ <span id="syncCountText">0</span> Orders Pending Offline Sync. Click here to sync now!';
            offlineSyncBanner.style.backgroundColor = "#d32f2f";
            offlineSyncBanner.style.pointerEvents = "auto";

            // Refresh accurate pending count
            window.checkOfflineVault();
        };
    });
}
