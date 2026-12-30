// ==========================================
// --- MEDIA STORAGE, UPLOAD & VIEWERS ---
// ==========================================

// Export dates follow Cairo upload days; legacy filenames are a fallback only.
function getRepairMediaUploadDay(file) {
    const folderDay = file.name.match(/^(\d{4}-\d{2}-\d{2})\//);
    if (folderDay) return folderDay[1];
    const timestamp = file.created_at || file.updated_at;
    if (timestamp && !Number.isNaN(Date.parse(timestamp))) return getMediaUploadDate(new Date(timestamp));
    const legacyDay = file.name.match(/_(\d{2})-(\d{2})-(\d{4})_\d{2}-\d{2}\.[^.]+$/);
    return legacyDay ? legacyDay[3] + '-' + legacyDay[2] + '-' + legacyDay[1] : null;
}

// Storage helpers support both legacy root objects and daily folders.
function getMediaUploadDate(now = new Date()) {
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
    const value = type => parts.find(p => p.type === type).value;
    return value('year') + '-' + value('month') + '-' + value('day');
}
function getRepairMediaPath(url) {
    const parsed = new URL(url);
    const marker = '/storage/v1/object/public/repair_media/';
    if (parsed.origin !== SUPABASE_URL || !parsed.pathname.startsWith(marker)) throw new Error('Unexpected media URL');
    return decodeURIComponent(parsed.pathname.slice(marker.length));
}
function parseMediaPayload(payload, label = 'Media') {
    if (!payload) return [];
    if (Array.isArray(payload)) return payload;
    if (typeof payload === 'object') return [payload];
    const text = payload.trim();
    if (!text) return [];
    if (text.startsWith('[') || text.startsWith('{')) return parseMediaPayload(JSON.parse(text), label);
    return [{ url: text, label: 'Legacy ' + label, uploader: 'System' }];
}
async function listAllRepairMedia(targetFolders = null) {
    const scoped = Array.isArray(targetFolders) && targetFolders.length > 0
        ? [...new Set(targetFolders.map(f => String(f || '').replace(/^\/+|\/+$/g, '')).filter(Boolean))]
        : null;
    const files = [], pending = scoped ? scoped.slice() : [''];
    try {
        while (pending.length) {
            const prefix = pending.pop();
            let offset = 0;
            while (true) {
                const { data, error } = await supabaseClient.storage.from('repair_media').list(prefix, { limit: 100, offset, sortBy: { column: 'name', order: 'asc' } });
                if (error) throw error;
                if (!data || !data.length) break;
                for (const entry of data) {
                    const path = prefix ? prefix + '/' + entry.name : entry.name;
                    if (entry.name === '.emptyFolderPlaceholder') continue;
                    if (entry.id == null && entry.metadata == null) pending.push(path);
                    else files.push({ ...entry, name: path });
                }
                offset += data.length;
                // Continue until empty: the server may cap pages below the requested limit.
            }
        }
        return { data: [...new Map(files.map(file => [file.name, file])).values()], error: null };
    } catch (error) { return { data: null, error }; }
}

// --- DYNAMIC UPLOAD SESSION TRACKERS ---
let currentSessionUploads = []; // Tracks { url, type, rowId } for the currently open ticket
let activeUploadsCount = 0;     // Locks the Confirm button while > 0

// Helper to parse JSON media payloads and render dynamic links
function renderDynamicMediaLinks(imgPayload, vidPayload, callPayload) {
    // Always hide & clear any previously opened inline image/video/audio before rendering a new ticket
    const inlineViewer = document.getElementById('inlineMediaViewer');
    const inlineContent = document.getElementById('mediaViewerContent');
    if (inlineViewer) inlineViewer.style.display = 'none';
    if (inlineContent) inlineContent.innerHTML = '';

    const container = document.getElementById('dynamicMediaViewer');
    if (!container) return;
    container.innerHTML = ''; // Clear previous ticket's media

    const processPayload = (payload, baseLabel) => {
        if (!payload) return;
        try {
            // Backward compatibility: If it's a raw URL from the old system, wrap it in our new format
            const mediaArray = parseMediaPayload(payload, baseLabel);

                mediaArray.forEach((media) => {
                    const el = document.createElement('span');
                    el.style.cssText = "display: inline-flex; align-items: center; background: var(--bg-color); padding: 4px 8px; border-radius: 4px; border: 1px solid var(--border-color);";
                    
                    const esc = window.escapeHtml || ((v) => String(v == null ? '' : v));
                    if (media.type === 'pbx_call') {
                        if (media.recording_available) {
                            el.innerHTML = `
                                <a href="#" class="js-open-pbx-rec" style="color: #1976d2; font-weight: bold; text-decoration: underline; margin-right: 8px;">🔊 ${esc(media.label)} <span style="font-size: 10px; color: gray;">(${esc(media.uploader)})</span></a>
                            `;
                            el.querySelector('.js-open-pbx-rec').addEventListener('click', (ev) => {
                                ev.preventDefault();
                                window.viewTelephonyRecordingInline(media.call_id, media.label);
                            });
                        } else {
                            el.innerHTML = `
                                <span style="color: gray; margin-right: 8px;">📞 ${esc(media.label)} <span style="font-size: 10px;">(${esc(media.recording_status || 'No Rec')})</span></span>
                            `;
                        }
                    } else {
                        const isImageMedia = baseLabel === 'Image' || /\.(jpe?g|png|webp|gif|heic|heif)(\?|$)/i.test(String(media.url || ''));
                        el.innerHTML = `
                            <a href="#" class="js-open-media-inline" style="color: #1976d2; font-weight: bold; text-decoration: underline; margin-right: 8px;">👁️ ${esc(media.label)} <span style="font-size: 10px; color: gray;">(${esc(media.uploader)})</span></a>
                            <a href="${esc(media.url)}" target="_blank" rel="noopener noreferrer" style="text-decoration: none;" title="Open natively / Download">🔗</a>
                            ${isImageMedia ? `<button type="button" class="img-label-icon-btn js-open-label-inspector" title="Inspect label & edit Model / Serial">🏷️</button>` : ''}
                        `;
                        el.querySelector('.js-open-media-inline').addEventListener('click', (ev) => {
                            ev.preventDefault();
                            window.viewMediaInline(media.url, media.label);
                        });
                        const labelBtn = el.querySelector('.js-open-label-inspector');
                        if (labelBtn) {
                            labelBtn.addEventListener('click', (ev) => {
                                ev.preventDefault();
                                ev.stopPropagation();
                                window.openImageLabelModal(media.url, media.label);
                            });
                        }
                    }
                    container.appendChild(el);
                });
        } catch (e) {
            console.error(`Failed to parse ${baseLabel} JSON payload:`, e);
        }
    };

    processPayload(imgPayload, 'Image');
    processPayload(vidPayload, 'Video');
    processPayload(callPayload, 'Call Record');


    // If no files were generated, show a clean fallback
    if (container.children.length === 0) {
        container.innerHTML = '<span style="color: #9e9e9e; font-style: italic;">No media attached to this ticket.</span>';
    }
}

// --- INLINE TELEPHONY RECORDING PLAYER ---
window.viewTelephonyRecordingInline = function(callId, label) {
    const viewer = document.getElementById('inlineMediaViewer');
    const content = document.getElementById('mediaViewerContent');
    if (!viewer || !content) return;
    
    viewer.style.display = 'block';
    content.innerHTML = `
        <div style="display: flex; flex-direction: column; align-items: center; gap: 10px; width: 100%; padding: 10px;">
            <span style="color: white; font-weight: bold;">🎧 ${(window.escapeHtml || String)(label)}</span>
            <audio id="telephonyInlineAudio" controls style="width: 100%; max-width: 400px;"></audio>
        </div>
    `;
    const audioEl = document.getElementById('telephonyInlineAudio');
    if (typeof window.playTelephonyRecording === 'function') {
        window.playTelephonyRecording(callId, audioEl);
    }
};

// --- INLINE MEDIA PLAYER LOGIC ---
window.viewMediaInline = function(url, label) {
    const viewer = document.getElementById('inlineMediaViewer');
    const content = document.getElementById('mediaViewerContent');
    
    viewer.style.display = 'block';
    content.innerHTML = '<span style="color: white; font-weight: bold;">Loading Media...</span>';
    
    const isVideo = url.toLowerCase().includes('.mp4') || url.toLowerCase().includes('.mov') || url.toLowerCase().includes('.webm') || label.toLowerCase().includes('vid');

    if (isVideo) {
        content.innerHTML = `
            <video controls autoplay style="max-width: 100%; max-height: 350px; border-radius: 4px; box-shadow: 0 4px 8px rgba(0,0,0,0.5);">
                <source src="${url}">
                <p style="color: white;">Your browser blocks this Apple video format. Click the 🔗 icon above to download it instead.</p>
            </video>`;
    } else {
        content.innerHTML = `<img src="${url}" style="max-width: 100%; max-height: 350px; border-radius: 4px; box-shadow: 0 4px 8px rgba(0,0,0,0.5); object-fit: contain;">`;
    }
};

// --- MEDIA UPLOAD ENGINE ---

/**
 * Uploads a file to Supabase Storage and returns the public URL with a retry mechanic.
 * @param {File} fileObject - The actual image or video file from the input.
 * @param {string} soNumber - The Service Order number (used to organize files).
 * @param {string} fileTypeLabel - E.g., 'img1' or 'vid1' to keep names unique.
 * @param {number} retries - How many times to attempt the upload before failing.
 */
/**
 * Uploads a file to Supabase Storage with a LIVE Visual Progress Bar & Retry Mechanic.
 */
async function uploadMediaToSupabase(fileObject, soNumber, fileTypeLabel, retries = 3) {
    // 1. Safety check
    if (!fileObject) return '';

    let finalFile = fileObject;
    let fileExtension = finalFile.name.split('.').pop().toLowerCase();
    const progressLine = document.getElementById(`step-${fileTypeLabel}`);

    // --- NEW: AUTO HEIC TO JPG CONVERTER (PERF-4: lazy-loaded only for HEIC/HEIF) ---
    if (fileExtension === 'heic' || fileExtension === 'heif') {
        if (progressLine) progressLine.innerHTML = `⏳ Converting ${fileTypeLabel} from Apple HEIC to JPG...`;
        try {
            if (typeof heic2any !== 'function' && typeof window.loadExternalScript === 'function') {
                await window.loadExternalScript(
                    'https://cdn.jsdelivr.net/npm/heic2any@0.0.4/dist/heic2any.min.js',
                    () => typeof heic2any === 'function'
                );
            }
            // Process the conversion
            const convertedBlob = await heic2any({ blob: finalFile, toType: "image/jpeg", quality: 0.8 });
            const blobToUse = Array.isArray(convertedBlob) ? convertedBlob[0] : convertedBlob;
            
            // Re-package it as a standard JPG file
            const newName = finalFile.name.replace(/\.heic|\.heif/gi, ".jpg");
            finalFile = new File([blobToUse], newName, { type: "image/jpeg" });
            fileExtension = 'jpg';
        } catch (err) {
            console.error("HEIC conversion failed:", err);
            // If it fails, we just continue and try to upload the original HEIC anyway
        }
    }

    // 2. Build Date & Time strings
    const now = new Date();
    const dd = String(now.getDate()).padStart(2, '0');
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const yyyy = now.getFullYear();
    const hh = String(now.getHours()).padStart(2, '0');
    const min = String(now.getMinutes()).padStart(2, '0');

    const formattedDate = `${dd}-${mm}-${yyyy}`;
    const formattedTime = `${hh}-${min}`;

    // 3. Create the requested file name (USING finalFile instead of fileObject!)
    const uniqueFileName = `${getMediaUploadDate(now)}/${soNumber}_${fileTypeLabel}_${formattedDate}_${formattedTime}.${fileExtension}`;
    


    // PERF-9: Skip wasted upload retries when the device is clearly offline
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        if (progressLine) progressLine.innerHTML = '⚠️ Offline — no internet connection detected.';
        return '';
    }

    // 4. Retry Loop Mechanic
    for (let attempt = 1; attempt <= retries; attempt++) {
        try {
            if (attempt > 1 && progressLine) {
                progressLine.innerHTML = `⚠️ Retrying network connection... (Attempt ${attempt} of ${retries})`;
                await new Promise(resolve => setTimeout(resolve, 2000)); // Wait 2 seconds before retry
            }

            // Fetch signed-in user JWT once before opening XHR (fallback to publishable key)
            let authBearer = SUPABASE_KEY;
            try {
                const { data: sd } = await supabaseClient.auth.getSession();
                if (sd && sd.session && sd.session.access_token) authBearer = sd.session.access_token;
            } catch {}

            // --- THE NEW "SPEEDOMETER" UPLOAD ENGINE ---
            // We use a Promise so it waits to finish before moving to the next video
            await new Promise((resolve, reject) => {
                const xhr = new XMLHttpRequest();
                
                // We construct the direct Supabase API URL using your global variables
                const url = `${SUPABASE_URL}/storage/v1/object/repair_media/${uniqueFileName}`;

                // This event fires constantly as data is pushed through the network!
                xhr.upload.addEventListener("progress", (event) => {
                    if (progressLine) {
                        // If the browser knows the total file size, do the math
                        if (event.lengthComputable && event.total > 0) {
                            const percent = Math.round((event.loaded / event.total) * 100);
                            const loadedMB = (event.loaded / (1024 * 1024)).toFixed(1);
                            const totalMB = (event.total / (1024 * 1024)).toFixed(1);
                            
                            progressLine.innerHTML = `
                                <div style="margin-bottom: 4px; font-size: 13px;">
                                    ⏳ Uploading ${fileTypeLabel}... <strong style="color: #2e7d32;">${percent}%</strong> 
                                    <span style="opacity: 0.7; font-size: 11px;">(${loadedMB} MB / ${totalMB} MB)</span>
                                </div>
                                <div style="width: 100%; background: var(--border-color); border-radius: 4px; overflow: hidden; height: 12px;">
                                    <div style="width: ${percent}%; background: #2e7d32; height: 100%; transition: width 0.2s;"></div>
                                </div>
                            `;
                        } else {
                            // FALLBACK: If the browser is struggling to do the math, just show the MBs moving
                            const loadedMB = (event.loaded / (1024 * 1024)).toFixed(1);
                            progressLine.innerHTML = `
                                <div style="margin-bottom: 4px; font-size: 13px;">
                                    ⏳ Uploading ${fileTypeLabel}... <strong style="color: #f57c00;">Streaming data...</strong> 
                                    <span style="opacity: 0.7; font-size: 11px;">(${loadedMB} MB pushed)</span>
                                </div>
                            `;
                        }
                    }
                });

                // When the upload finishes successfully
                xhr.addEventListener("load", () => {
                    if (xhr.status >= 200 && xhr.status < 300) {
                        resolve(); // Tell the code to continue!
                    } else {
                        reject(new Error(`Server rejected the file: ${xhr.responseText}`));
                    }
                });

                // If the internet completely drops
                xhr.addEventListener("error", () => {
                    reject(new Error("Network connection dropped."));
                });

                // Open the connection and attach signed-in user JWT when available (fallback to publishable key)
                xhr.open("POST", url, true);
                xhr.setRequestHeader("Authorization", `Bearer ${authBearer}`);
                xhr.setRequestHeader("apikey", SUPABASE_KEY);
                xhr.setRequestHeader("Content-Type", fileObject.type || 'application/octet-stream');
                //(This follwing line tells Supabase: "If this file already exists from a broken previous attempt, just overwrite it instead of throwing an error.")
                xhr.setRequestHeader("x-upsert", "true"); 
                
                // Send the file!
                xhr.send(finalFile);
            });
            // --- END NEW ENGINE ---

            // 5. If upload succeeds, ask Supabase for the direct public web link
            const { data: publicUrlData } = supabaseClient
                .storage
                .from('repair_media')
                .getPublicUrl(uniqueFileName);

            return publicUrlData.publicUrl;

        } catch (err) {
            console.warn(`Upload failed for ${fileTypeLabel} (Attempt ${attempt}/${retries}):`, err);
            if (progressLine) {
                progressLine.innerHTML = `<span style="color: #d32f2f; font-size: 13px;">⚠️ Attempt ${attempt} failed: ${err.message}. Retrying...</span>`;
            }
            
            if (attempt === retries) {
                alert(`Upload completely failed for ${fileTypeLabel} after ${retries} attempts: ` + err.message);
                return ''; 
            }
        }
    }
}

// --- TICKET MODAL: DOWNLOAD TICKET MEDIA BUTTON ---
document.getElementById('modalDownloadMediaBtn').addEventListener('click', async () => {
    // 1. Safety check to ensure a ticket is actually open
    if (!currentlyViewedTicket) return;
    
    const targetSO = String(currentlyViewedTicket.so);

    // 2. Setup Progress UI in the Loader
    showGlobalLoader("Finding media for SO: " + targetSO + "...");
    const loaderText = document.getElementById('loaderText');
    
    loaderText.innerHTML = `
        <div id="modalZipPhaseText" style="margin-bottom: 10px; font-size: 16px;">Scanning bucket...</div>
        <div style="width: 300px; background: rgba(255, 255, 255, 0.2); border-radius: 4px; overflow: hidden; height: 18px; margin: 0 auto; border: 1px solid rgba(255,255,255,0.4);">
            <div id="modalZipProgressBar" style="width: 0%; background: #4caf50; height: 100%; transition: width 0.2s;"></div>
        </div>
        <div id="modalZipPercentText" style="margin-top: 8px; font-size: 14px; font-weight: normal;">0%</div>
    `;

    const phaseText = document.getElementById('modalZipPhaseText');
    const progressBar = document.getElementById('modalZipProgressBar');
    const percentText = document.getElementById('modalZipPercentText');

    // Resolve exact stored paths from this order, independent of filename format.
    let ticketFiles;
    try {
        const entries = ['img1', 'vid1', 'calls'].flatMap(key => parseMediaPayload(currentlyViewedTicket[key]));
        ticketFiles = [...new Set(entries.filter(item => item.url).map(item => getRepairMediaPath(item.url)))].map(name => ({ name }));
    } catch (error) {
        hideGlobalLoader(); alert('Could not read order media: ' + error.message); return;
    }

    // If no matches were found, stop the process
    if (ticketFiles.length === 0) {
        hideGlobalLoader();
        alert("No media files found in the database for this specific ticket (SO: " + targetSO + ").");
        return;
    }

    // 5. Download and Zip
    const zip = new JSZip();
    const folder = zip.folder(`SO_${targetSO}_Media`);
    
    phaseText.textContent = `Step 1 of 2: Downloading ${ticketFiles.length} files...`;

    const failedFiles = [];
    let completedCount = 0;
    // PERF-7: Download up to 5 media files in parallel (4-5x faster ZIP exports)
    const CONCURRENCY = 5;
    for (let i = 0; i < ticketFiles.length; i += CONCURRENCY) {
        const chunk = ticketFiles.slice(i, i + CONCURRENCY);
        await Promise.all(chunk.map(async (file) => {
            const { data: fileBlob, error: downloadErr } = await supabaseClient
                .storage
                .from('repair_media')
                .download(file.name);
            if (!downloadErr && fileBlob) {
                folder.file(file.name, fileBlob);
            } else {
                failedFiles.push(file.name);
            }
            completedCount++;
            const phasePercent = Math.round((completedCount / ticketFiles.length) * 50);
            progressBar.style.width = phasePercent + '%';
            percentText.textContent = `Downloaded ${completedCount} of ${ticketFiles.length}`;
        }));
    }

    if (failedFiles.length) {
        folder.file("DOWNLOAD_ERRORS.txt", failedFiles.join("\n"));
        alert(failedFiles.length + " media file(s) could not be downloaded. See DOWNLOAD_ERRORS.txt in the ZIP.");
    }
    phaseText.textContent = `Step 2 of 2: Compressing files...`;

    // B. Compress and export
    zip.generateAsync({ type: "blob" }, function updateCallback(metadata) {
        const totalPercent = 50 + Math.round(metadata.percent / 2);
        progressBar.style.width = totalPercent + '%';
        percentText.textContent = `Zipping: ${Math.round(metadata.percent)}%`;
    }).then(function(zipContent) {
        hideGlobalLoader();
        
        const link = document.createElement('a');
        link.href = URL.createObjectURL(zipContent);
        link.download = `SO_${targetSO}_Media.zip`; 
        
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
    }).catch(function(err) {
        hideGlobalLoader();
        alert("An error occurred while zipping: " + err.message);
    });
});

// Helper to delete orphaned files from Supabase if the user cancels the ticket
async function cleanupOrphanedUploads(targetSo = null) {
    if (currentSessionUploads.length === 0) return;
    
    const matchSo = targetSo != null ? String(targetSo) : null;
    const toRemove = matchSo
        ? currentSessionUploads.filter(file => !file.so || String(file.so) === matchSo)
        : currentSessionUploads;
    if (toRemove.length === 0) return;
    
    // Extract filenames from the Supabase public URLs
    const fileNames = toRemove.map(file => getRepairMediaPath(file.url));
    
    // Fire and forget deletion
    supabaseClient.storage.from('repair_media').remove(fileNames).then(({error}) => {
        if (error) console.error("Failed to clean up orphaned media:", error);
    });
    
    currentSessionUploads = matchSo
        ? currentSessionUploads.filter(file => file.so && String(file.so) !== matchSo)
        : []; // Reset the session
}

// ==========================================
// --- DYNAMIC MEDIA CAPTURE ENGINE ---
// ==========================================
function createMediaStagingRow(type) {
    const stagingArea = document.getElementById('mediaStagingArea');
    if (!stagingArea) return;

    const rowId = `media_${Date.now()}`;
    let acceptType = 'image/*';
    let icon = '📷';
    
    if (type === 'video') { acceptType = 'video/*'; icon = '📹'; }
    if (type === 'call') { acceptType = 'audio/*'; icon = '📞'; }

    const row = document.createElement('div');
    row.id = rowId;
    row.className = 'dynamic-media-row';
    row.dataset.type = type;
    // Updated flex layout to stack the progress bar below the controls
    row.style.cssText = "display: flex; flex-direction: column; gap: 5px; background: var(--bg-color); padding: 8px; border: 1px solid var(--border-color); border-radius: 4px;";

    row.innerHTML = `
        <div style="display: flex; gap: 10px; align-items: center;">
            <label id="lbl_${rowId}" class="secondary-btn" style="cursor: pointer; min-width: 110px; text-align: center; margin: 0; flex-shrink: 0; padding: 6px;">
                ${icon} Upload
                <input type="file" id="file_${rowId}" class="dynamic-media-input" data-type="${type}" accept="${acceptType}" hidden>
            </label>
            <select id="sel_${rowId}" class="dynamic-media-label" style="padding: 8px; flex-grow: 1; border: 1px solid var(--border-color); border-radius: 4px; background: var(--card-bg); color: var(--text-color);">
                <option value="">-- Select Label --</option>
                <option value="قبل صيانة">قبل صيانة</option>
                <option value="بعد صيانة">بعد صيانة</option>
                <option value="ليبل">ليبل</option>
                <option value="اوبن سيل قديم">اوبن سيل قديم</option>
                <option value="اوبن سيل جديد">اوبن سيل جديد</option>
                <option value="اخرى">اخرى</option>
            </select>
            <button type="button" style="background: #d32f2f; color: white; padding: 8px 12px; font-size: 14px; font-weight: bold; border: none; border-radius: 4px; cursor: pointer; flex-shrink: 0;" id="del_${rowId}">X</button>
        </div>
        <!-- Localized Progress Bar Target -->
        <div id="step-${rowId}" style="width: 100%; font-size: 13px;"></div>
    `;

    stagingArea.appendChild(row);

    const fileInput = row.querySelector(`#file_${rowId}`);
    const delBtn = row.querySelector(`#del_${rowId}`);
    const lblBtn = row.querySelector(`#lbl_${rowId}`);
    const stepContainer = row.querySelector(`#step-${rowId}`);

    // Auto-Upload Trigger
    fileInput.addEventListener('change', async function() {
        if (this.files && this.files.length > 0) {
            const file = this.files[0];
            
            // 1. Lock UI
            activeUploadsCount++;
            validateTechForm();
            
            // 2. Prevent duplicate clicks during upload
            lblBtn.style.pointerEvents = 'none';
            lblBtn.style.opacity = '0.5';
            
            // 3. Execute Upload (Repurposing rowId as the target label for the progress bar text)
            const uploadedUrl = await uploadMediaToSupabase(file, activeTechTicket.so, rowId);
            
            // 4. Network Resolution Handle
            if (uploadedUrl) {
                // Critical Safety Check: Did the user close the ticket or delete this row mid-upload?
                if (!document.getElementById(rowId)) {
                    const fileName = getRepairMediaPath(uploadedUrl);
                    supabaseClient.storage.from('repair_media').remove([fileName]).then(({error}) => {
                        if (error) console.error("Failed to destroy orphaned mid-upload file:", error);
                    });
                } else {
                    currentSessionUploads.push({ url: uploadedUrl, type: type, rowId: rowId, so: String(activeTechTicket?.so || '') });
                    lblBtn.style.backgroundColor = '#2e7d32';
                    lblBtn.style.color = 'white';
                    lblBtn.style.opacity = '1';
                    lblBtn.childNodes[0].nodeValue = '✅ Uploaded ';
                    stepContainer.innerHTML = `
                        <div style="margin-bottom: 4px; font-size: 13px;">
                            <span style="color: #2e7d32; font-weight: bold;">✅ Upload Complete</span>
                        </div>
                        <div style="width: 100%; background: var(--border-color); border-radius: 4px; overflow: hidden; height: 12px;">
                            <div style="width: 100%; background: #2e7d32; height: 100%;"></div>
                        </div>
                    `;
                }
            } else {
                lblBtn.style.pointerEvents = 'auto';
                lblBtn.style.opacity = '1';
                stepContainer.innerHTML = '<span style="color: #d32f2f;">⚠️ Upload failed. Please try again.</span>';
            }
            
            // 5. Unlock UI
            activeUploadsCount--;
            validateTechForm();
        }
    });

    // Row Deletion with Targeted Garbage Collection
    delBtn.addEventListener('click', () => {
        // Destroy the file in Supabase if it already finished uploading
        const uploadIndex = currentSessionUploads.findIndex(u => u.rowId === rowId);
        if (uploadIndex > -1) {
            const urlObj = currentSessionUploads[uploadIndex];
            const fileName = getRepairMediaPath(urlObj.url);
            supabaseClient.storage.from('repair_media').remove([fileName]).then(({error}) => {
                if (error) console.error("Failed to delete removed row media:", error);
            });
            currentSessionUploads.splice(uploadIndex, 1);
        }
        
        row.remove();
        validateTechForm(); // Re-validate in case an active upload was destroyed
    });
}
// Bind the HTML buttons to the row generator
document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('btnAddImageRow')?.addEventListener('click', () => createMediaStagingRow('image'));
    document.getElementById('btnAddVideoRow')?.addEventListener('click', () => createMediaStagingRow('video'));
    document.getElementById('btnAddCallRow')?.addEventListener('click', () => createMediaStagingRow('call'));
});

// =====================================================================
// --- IMAGE LABEL INSPECTOR MODAL (ZOOM / PAN / MODEL & SERIAL) ---
// =====================================================================
(function () {
    let zoom = 1;
    let panX = 0;
    let panY = 0;
    let rotation = 0;
    let isDragging = false;
    let dragStartX = 0;
    let dragStartY = 0;
    let startPanX = 0;
    let startPanY = 0;
    let activePollTimer = null;
    let initialized = false;

    function getEls() {
        return {
            modal: document.getElementById('imageLabelModal'),
            img: document.getElementById('imgLabelPreview'),
            viewport: document.getElementById('imgLabelViewport'),
            soBadge: document.getElementById('imageLabelSoBadge'),
            zoomPct: document.getElementById('imgLabelZoomPct'),
            modelInput: document.getElementById('imgLabelModelInput'),
            serialInput: document.getElementById('imgLabelSerialInput'),
            extractedBox: document.getElementById('imgLabelExtractedBox'),
            statusBox: document.getElementById('imgLabelStatusBox'),
            btnZoomIn: document.getElementById('btnImgLabelZoomIn'),
            btnZoomOut: document.getElementById('btnImgLabelZoomOut'),
            btnRotateLeft: document.getElementById('btnImgLabelRotateLeft'),
            btnRotateRight: document.getElementById('btnImgLabelRotateRight'),
            btnReset: document.getElementById('btnImgLabelReset'),
            btnClose: document.getElementById('btnCloseImageLabelModal'),
            btnCancel: document.getElementById('btnCancelImageLabel'),
            btnDone: document.getElementById('btnSaveImageLabelOnly'),
            btnGspn: document.getElementById('btnSaveImageLabelAndGspn'),
            btnAiScan: document.getElementById('btnImgLabelAiScan'),
        };
    }

    function applyTransform() {
        const { img, zoomPct } = getEls();
        if (img) {
            img.style.transformOrigin = 'center center';
            img.style.transform = `translate(${panX}px, ${panY}px) scale(${zoom}) rotate(${rotation}deg)`;
        }
        if (zoomPct) {
            zoomPct.textContent = `${Math.round(zoom * 100)}%`;
        }
    }

    function resetView() {
        zoom = 1;
        panX = 0;
        panY = 0;
        rotation = 0;
        applyTransform();
    }

    function setZoom(next) {
        zoom = Math.max(0.5, Math.min(5, Math.round(next * 100) / 100));
        if (zoom === 1) {
            panX = 0;
            panY = 0;
        }
        applyTransform();
    }

    function showStatus(msg, kind = 'info') {
        const { statusBox } = getEls();
        if (!statusBox) return;
        statusBox.textContent = msg;
        statusBox.className = 'img-label-status' + (kind === 'ok' ? ' is-ok' : kind === 'error' ? ' is-error' : '');
        statusBox.style.display = 'block';
    }

    function hideStatus() {
        const { statusBox } = getEls();
        if (statusBox) statusBox.style.display = 'none';
    }

    function stopJobPoll() {
        if (activePollTimer) {
            clearInterval(activePollTimer);
            activePollTimer = null;
        }
    }

    function closeModal() {
        stopJobPoll();
        const { modal } = getEls();
        if (modal) modal.classList.remove('is-open');
    }

    function getOpenTicket() {
        if (typeof currentlyViewedTicket !== 'undefined' && currentlyViewedTicket) return currentlyViewedTicket;
        if (window.currentlyViewedTicket) return window.currentlyViewedTicket;
        if (typeof activeTechTicket !== 'undefined' && activeTechTicket) return activeTechTicket;
        return null;
    }

    async function refreshOpenTicketModal(so) {
        try {
            const { data: fresh, error } = await window.supabaseClient
                .from('orders')
                .select('*')
                .eq('so', so)
                .single();
            if (error || !fresh) return;
            if (typeof currentlyViewedTicket !== 'undefined') currentlyViewedTicket = fresh;
            window.currentlyViewedTicket = fresh;
            if (typeof activeTechTicket !== 'undefined') activeTechTicket = fresh;
            if (typeof window.databaseOrders !== 'undefined' && Array.isArray(window.databaseOrders)) {
                const idx = window.databaseOrders.findIndex((o) => String(o.so) === String(so));
                if (idx >= 0) window.databaseOrders[idx] = fresh;
            }
            if (typeof window.renderTicketModalBody === 'function') {
                window.renderTicketModalBody(fresh, { isLocked: false, message: '' });
            }
            if (window.GspnPartsUI && typeof window.GspnPartsUI.attachToOrderModal === 'function') {
                window.GspnPartsUI.attachToOrderModal(fresh);
            }
        } catch (err) {
            console.warn('Could not refresh ticket modal after label update:', err);
        }
    }

    async function saveModelSerial(alsoUpdateGspn) {
        const ticket = getOpenTicket();
        if (!ticket || !ticket.so) {
            showStatus('No order is currently open.', 'error');
            return;
        }
        const so = String(ticket.so).trim();
        const { modelInput, serialInput, btnDone, btnGspn } = getEls();
        const model = String(modelInput ? modelInput.value : '').trim().toUpperCase();
        const serial = String(serialInput ? serialInput.value : '').trim().toUpperCase();
        if (!model && !serial) {
            showStatus('Please enter a Model code or Serial number.', 'error');
            return;
        }

        const api = window.GspnWorkerUI;
        if (alsoUpdateGspn && api && typeof api.canUseWorkerTask === 'function' && !api.canUseWorkerTask('update_model_serial')) {
            showStatus('Your role does not have permission to send Update Model & Serial jobs to GSPN.', 'error');
            return;
        }

        if (btnDone) btnDone.disabled = true;
        if (btnGspn) btnGspn.disabled = true;

        try {
            showStatus('Saving Model & Serial to Supabase...');
            const patch = {};
            if (model) patch.model = model;
            if (serial) patch.serial = serial;

            const { error: dbErr } = await window.supabaseClient
                .from('orders')
                .update(patch)
                .eq('so', so);
            if (dbErr) throw dbErr;

            await refreshOpenTicketModal(so);

            if (!alsoUpdateGspn) {
                showStatus(`Saved Model (${model || '—'}) and Serial (${serial || '—'}) to KE System.`, 'ok');
                setTimeout(closeModal, 600);
                return;
            }

            showStatus('Saved locally. Queueing GSPN update job...');
            const { data: job, error: jobErr } = await window.supabaseClient
                .from('gspn_jobs')
                .insert({
                    task_type: 'update_model_serial',
                    title: `Update Model/Serial: ${so} (${model || '—'})`,
                    payload: {
                        so,
                        model,
                        serial,
                        preferredBranch: (typeof window.resolveGspnBranchCode === 'function' ? window.resolveGspnBranchCode(ticket.branch) : '') || '',
                    },
                    status: 'queued',
                    priority: 5,
                    requested_by: api && typeof api.getCurrentUsername === 'function' ? api.getCurrentUsername() || 'unknown' : 'unknown',
                    requested_by_role: api && typeof api.getCurrentRole === 'function' ? api.getCurrentRole() || '' : '',
                    current_checkpoint: 'Waiting in queue...',
                })
                .select('id')
                .single();
            if (jobErr) throw jobErr;

            if (api && typeof api.refresh === 'function') api.refresh();
            showStatus(`Job #${job.id} queued — waiting for GSPN worker to update & re-collect SO ${so}...`);

            stopJobPoll();
            activePollTimer = setInterval(async () => {
                try {
                    const { data: j, error: pErr } = await window.supabaseClient
                        .from('gspn_jobs')
                        .select('id, status, progress_percent, current_checkpoint, error')
                        .eq('id', job.id)
                        .single();
                    if (pErr || !j) return;
                    if (j.status === 'queued' || j.status === 'running') {
                        showStatus(`Job #${j.id} (${j.progress_percent || 0}%): ${j.current_checkpoint || j.status}`);
                        return;
                    }
                    stopJobPoll();
                    if (j.status === 'completed') {
                        showStatus(`✅ Job #${j.id} completed! Refreshing order ${so} & parts dock...`, 'ok');
                        await refreshOpenTicketModal(so);
                        if (api && typeof api.showToast === 'function') {
                            api.showToast(`Order ${so} updated on GSPN and refreshed!`, 'success');
                        }
                        setTimeout(closeModal, 1200);
                    } else {
                        showStatus(`❌ Job #${j.id} ${j.status}: ${j.error || j.current_checkpoint || 'Check Worker Queue'}`, 'error');
                    }
                } catch {
                    // keep polling
                }
            }, 2000);
        } catch (err) {
            showStatus(`Error: ${(err && err.message) || err}`, 'error');
        } finally {
            if (btnDone) btnDone.disabled = false;
            if (btnGspn) btnGspn.disabled = false;
        }
    }

    function initOnce() {
        if (initialized) return;
        const els = getEls();
        if (!els.modal || !els.viewport) return;
        initialized = true;

        els.btnZoomIn?.addEventListener('click', () => setZoom(zoom + 0.25));
        els.btnZoomOut?.addEventListener('click', () => setZoom(zoom - 0.25));
        els.btnRotateLeft?.addEventListener('click', () => { rotation = (rotation - 90 + 360) % 360; applyTransform(); });
        els.btnRotateRight?.addEventListener('click', () => { rotation = (rotation + 90) % 360; applyTransform(); });
        els.btnReset?.addEventListener('click', resetView);
        els.btnClose?.addEventListener('click', closeModal);
        els.btnCancel?.addEventListener('click', closeModal);
        els.btnDone?.addEventListener('click', () => saveModelSerial(false));
        els.btnGspn?.addEventListener('click', () => saveModelSerial(true));
        els.btnAiScan?.addEventListener('click', runLabelAiScan);
        els.modal.addEventListener('click', (e) => {
            if (e.target === els.modal) closeModal();
        });

        // Wheel zoom
        els.viewport.addEventListener('wheel', (e) => {
            e.preventDefault();
            setZoom(zoom + (e.deltaY < 0 ? 0.2 : -0.2));
        }, { passive: false });

        // Pointer drag pan (mouse + touch)
        els.viewport.addEventListener('pointerdown', (e) => {
            isDragging = true;
            dragStartX = e.clientX;
            dragStartY = e.clientY;
            startPanX = panX;
            startPanY = panY;
            els.viewport.classList.add('is-dragging');
            els.viewport.setPointerCapture?.(e.pointerId);
        });
        els.viewport.addEventListener('pointermove', (e) => {
            if (!isDragging) return;
            panX = startPanX + (e.clientX - dragStartX);
            panY = startPanY + (e.clientY - dragStartY);
            applyTransform();
        });
        const endDrag = () => {
            isDragging = false;
            els.viewport.classList.remove('is-dragging');
        };
        els.viewport.addEventListener('pointerup', endDrag);
        els.viewport.addEventListener('pointercancel', endDrag);
    }

    const LABEL_AI_OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';
    const LABEL_AI_KEY_STORAGE = 'ke_ai_audit_openrouter_key';
    const LABEL_AI_MODEL_STORAGE = 'ke_ai_img_model';
    const LABEL_AI_DEFAULT_MODEL = 'google/gemini-2.5-flash-lite';
    const LABEL_AI_FALLBACK_MODEL = 'openai/gpt-4o-mini';
    const LABEL_AI_COST_MULTIPLIER = 3;
    const LABEL_AI_PRICING_PER_1M = {
        'google/gemini-2.5-flash-lite': { input: 0.10, output: 0.40 },
        'openai/gpt-4o-mini': { input: 0.15, output: 0.60 },
        'meta-llama/llama-4-scout': { input: 0.10, output: 0.30 },
        'qwen/qwen3-vl-30b-a3b-instruct': { input: 0.15, output: 0.60 }
    };
    const LABEL_AI_SYSTEM_PROMPT = `You are a high-precision OCR assistant for K-Electronics (Samsung Authorized Service Center in Egypt).
Inspect ONE image of a Samsung device label (or Product Information screen).
Extract EVERY readable code / property you can find on the image so a human coordinator can click the exact Model Code and Serial Number with one tap.
Return ONLY a valid JSON object (no markdown fences) with these exact keys:
{
  "image_type": "label" | "invoice" | "error_screen" | "device_photo" | "part_photo" | "other",
  "properties": [
    { "label": "Model Code", "value": "UA43TU7000UXEG" },
    { "label": "Model", "value": "UA43TU7000U" },
    { "label": "S/N", "value": "05SB3K5NC00279B" },
    { "label": "Version No", "value": "CA01" }
  ],
  "suggested_model": "best full model code (prefer 'Model Code:' over 'Model:', or full barcode model with suffix letters like WW90T4040CX1AS over WW90T4040CX1), else empty string",
  "suggested_serial": "EXACT uppercase S/N (usually 15 alphanumeric chars, NO spaces/hyphens), else empty string",
  "quality_note": "short note if blurry, cut off, or not a device label"
}
Rules:
- Put EVERY distinct model code, barcode code, S/N, vertical QR-edge S/N, version code, type no., part code (BNxx/DAxx), and date code as its own item in "properties".
- Keep each "value" EXACTLY as printed (uppercase, trim spaces).
- Split "Version No" lines containing "/" into separate items when helpful so the human can see each value cleanly.
- Do NOT return placeholder values like "M000" or "UNKNOWN".`;

    function estimateAiCostUsd(modelId, usage) {
        if (usage && typeof usage.cost === 'number' && usage.cost >= 0) {
            return { rawCost: usage.cost, estimated: false };
        }
        const pTok = Number(usage?.prompt_tokens) || 0;
        const cTok = Number(usage?.completion_tokens) || 0;
        const rate = LABEL_AI_PRICING_PER_1M[modelId] || { input: 0.15, output: 0.60 };
        return { rawCost: ((pTok / 1e6) * rate.input) + ((cTok / 1e6) * rate.output), estimated: true };
    }

    async function logLabelAiUsage(entry) {
        if (typeof supabaseClient === 'undefined' || !entry) return;
        try {
            await supabaseClient.from('ai_usage_log').insert([entry]);
        } catch (_err) {
            // Non-blocking audit log
        }
    }

    function renderExtractedProperties(props, costInfo, rawMeta) {
        const els = getEls();
        if (!els.extractedBox) return;
        const esc = window.escapeHtml || ((v) => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])));
        const list = Array.isArray(props) ? props.filter(p => p && String(p.value || '').trim()) : [];
        const curModel = (els.modelInput?.value || '').trim().toUpperCase();
        const curSerial = (els.serialInput?.value || '').trim().toUpperCase();
        const billedStr = costInfo.billedCost.toFixed(6);
        const rawStr = costInfo.rawCost.toFixed(6);
        const estLabel = costInfo.estimated ? '~' : '';

        const rowsHtml = list.length > 0
            ? list.map((p) => {
                const lbl = String(p.label || 'Field').trim();
                const val = String(p.value || '').trim().toUpperCase();
                const isM = curModel && val === curModel;
                const isS = curSerial && val === curSerial;
                return `
                    <div class="img-label-prop-row">
                        <div class="img-label-prop-main">
                            <span class="img-label-prop-label">${esc(lbl)}</span>
                            <span class="img-label-prop-val">${esc(val)}</span>
                        </div>
                        <div class="img-label-prop-actions">
                            <button type="button" class="img-label-pick-btn is-model ${isM ? 'is-active' : ''}" data-pick-target="model" data-pick-val="${esc(val)}">Model</button>
                            <button type="button" class="img-label-pick-btn is-serial ${isS ? 'is-active' : ''}" data-pick-target="serial" data-pick-val="${esc(val)}">Serial</button>
                        </div>
                    </div>
                `;
            }).join('')
            : '<div style="font-size:12px; opacity:0.75;">No readable properties extracted.</div>';

        els.extractedBox.innerHTML = `
            <div class="img-label-extracted-head">
                <span>Extracted Properties (${list.length}) — click <b>Model</b> or <b>Serial</b> to fill</span>
                <span class="img-label-cost-badge" title="Raw OpenRouter cost multiplied by ${LABEL_AI_COST_MULTIPLIER} to cover retries &amp; redundant scans">
                    Cost ×${LABEL_AI_COST_MULTIPLIER}: ${estLabel}$${billedStr} (raw $${rawStr} · ${rawMeta.pTok} in / ${rawMeta.cTok} out)
                </span>
            </div>
            <div class="img-label-prop-list">${rowsHtml}</div>
        `;
        els.extractedBox.style.display = 'flex';

        els.extractedBox.querySelectorAll('button[data-pick-target]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const target = btn.dataset.pickTarget;
                const val = String(btn.dataset.pickVal || '').replace(/\s+/g, '').toUpperCase();
                if (target === 'model' && els.modelInput) {
                    els.modelInput.value = val;
                } else if (target === 'serial' && els.serialInput) {
                    els.serialInput.value = val.replace(/-/g, '');
                }
                // Update active highlight pills
                els.extractedBox.querySelectorAll(`button[data-pick-target="${target}"]`).forEach((b) => {
                    b.classList.toggle('is-active', b.dataset.pickVal === btn.dataset.pickVal);
                });
            });
        });
    }

    function parseLabelAiJson(raw) {
        const text = String(raw || '').trim();
        if (!text) return null;
        try { return JSON.parse(text); } catch (_e) {}
        const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
        if (fence) {
            try { return JSON.parse(fence[1].trim()); } catch (_e) {}
        }
        const first = text.indexOf('{');
        const last = text.lastIndexOf('}');
        if (first >= 0 && last > first) {
            try { return JSON.parse(text.slice(first, last + 1)); } catch (_e) {}
        }
        return null;
    }

    function canUseLabelAiScan() {
        const user = window.currentUser;
        if (!user) return false;
        const roleStr = String(user.role || '').toLowerCase();
        if (roleStr.includes('admin')) return true;
        return Boolean(user.tracking_permissions && user.tracking_permissions.label_modal_ai_scan === true);
    }

    async function refreshLabelAiButtonVisibility() {
        const { btnAiScan } = getEls();
        if (!btnAiScan) return;
        // Apply immediately from cached user state
        btnAiScan.style.display = canUseLabelAiScan() ? '' : 'none';
        // Refresh from DB so newly granted/revoked permissions apply without re-login
        const user = window.currentUser;
        if (!user || !user.username || typeof supabaseClient === 'undefined') return;
        const roleStr = String(user.role || '').toLowerCase();
        if (roleStr.includes('admin')) return;
        try {
            const { data } = await supabaseClient
                .from('profiles')
                .select('tracking_permissions')
                .ilike('username', user.username)
                .maybeSingle();
            if (data && data.tracking_permissions && typeof data.tracking_permissions === 'object') {
                user.tracking_permissions = data.tracking_permissions;
            } else {
                user.tracking_permissions = {};
            }
            btnAiScan.style.display = canUseLabelAiScan() ? '' : 'none';
        } catch (_err) {
            // Keep cached permission state on network error
        }
    }

    async function runLabelAiScan() {
        if (!canUseLabelAiScan()) {
            showStatus('You do not have permission to use AI Scan Label.', 'error');
            return;
        }
        const els = getEls();
        const imgUrl = els.img ? String(els.img.src || '').trim() : '';
        if (!imgUrl) {
            showStatus('No image loaded to scan.', 'error');
            return;
        }

        let apiKey = (localStorage.getItem(LABEL_AI_KEY_STORAGE) || '').trim();
        if (!apiKey && typeof supabaseClient !== 'undefined') {
            try {
                const { data: cfg } = await supabaseClient
                    .from('system_settings')
                    .select('openrouter_api_key')
                    .eq('id', 1)
                    .maybeSingle();
                if (cfg && cfg.openrouter_api_key && String(cfg.openrouter_api_key).trim()) {
                    apiKey = String(cfg.openrouter_api_key).trim();
                }
            } catch (_err) {
                // Fall through to prompt if DB key unavailable
            }
        }
        if (!apiKey) {
            const entered = prompt('No shared OpenRouter API Key found in Settings.\nEnter your OpenRouter API Key (saved only in this browser):');
            if (!entered || !entered.trim()) return;
            apiKey = entered.trim();
            localStorage.setItem(LABEL_AI_KEY_STORAGE, apiKey);
        }

        // Use google/gemini-2.5-flash-lite for reliable live OCR (override retired/weak defaults)
        const storedModel = (localStorage.getItem(LABEL_AI_MODEL_STORAGE) || '').trim();
        const retiredOrWeak = new Set(['meta-llama/llama-4-scout', 'google/gemini-2.5-flash', 'google/gemini-2.0-flash-001']);
        const model = (!storedModel || retiredOrWeak.has(storedModel)) ? LABEL_AI_DEFAULT_MODEL : storedModel;
        const prevText = els.btnAiScan ? els.btnAiScan.textContent : '';
        if (els.btnAiScan) {
            els.btnAiScan.disabled = true;
            els.btnAiScan.textContent = 'Scanning...';
        }
        showStatus(`Scanning label with Vision AI (${model})...`, 'info');

        // If user rotated the image upright, render a rotated JPEG data URL for better OCR (fallback to raw URL)
        let imagePayloadUrl = imgUrl;
        if (rotation !== 0 && els.img && els.img.complete && els.img.naturalWidth > 0) {
            try {
                const rad = (rotation * Math.PI) / 180;
                const nw = els.img.naturalWidth;
                const nh = els.img.naturalHeight;
                const swap = rotation === 90 || rotation === 270;
                const canvas = document.createElement('canvas');
                canvas.width = swap ? nh : nw;
                canvas.height = swap ? nw : nh;
                const ctx = canvas.getContext('2d');
                ctx.translate(canvas.width / 2, canvas.height / 2);
                ctx.rotate(rad);
                ctx.drawImage(els.img, -nw / 2, -nh / 2);
                imagePayloadUrl = canvas.toDataURL('image/jpeg', 0.92);
            } catch (_canvasErr) {
                imagePayloadUrl = imgUrl;
            }
        }

        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 30000);
        try {
            const callOpenRouter = async (modelId) => {
                const r = await fetch(LABEL_AI_OPENROUTER_URL, {
                    method: 'POST',
                    signal: controller.signal,
                    headers: {
                        'Authorization': `Bearer ${apiKey}`,
                        'Content-Type': 'application/json',
                        'HTTP-Referer': window.location.origin || 'https://kesystem.local',
                        'X-Title': 'KE System Label Inspector AI Scan'
                    },
                    body: JSON.stringify({
                        model: modelId,
                        temperature: 0,
                        max_tokens: 500,
                        messages: [
                            { role: 'system', content: LABEL_AI_SYSTEM_PROMPT },
                            {
                                role: 'user',
                                content: [
                                    {
                                        type: 'text',
                                        text: 'Extract ALL readable text/code properties from this Samsung label into the "properties" array (label + value). Also provide your best suggested_model and suggested_serial. Return ONLY valid JSON.'
                                    },
                                    { type: 'image_url', image_url: { url: imagePayloadUrl } }
                                ]
                            }
                        ]
                    })
                });
                const j = await r.json().catch(() => ({}));
                return { ok: r.ok, status: r.status, data: j };
            };

            let usedModel = model;
            let result = await callOpenRouter(model);
            if (!result.ok && (result.status === 404 || /no longer available|no provider serves/i.test(result.data?.error?.message || '')) && model !== LABEL_AI_FALLBACK_MODEL) {
                showStatus(`Model ${model} unavailable — retrying with ${LABEL_AI_FALLBACK_MODEL}...`, 'info');
                usedModel = LABEL_AI_FALLBACK_MODEL;
                result = await callOpenRouter(LABEL_AI_FALLBACK_MODEL);
            }
            const data = result.data;
            if (!result.ok) {
                throw new Error(data?.error?.message || `HTTP ${result.status}`);
            }

            const usage = data?.usage || {};
            const pTok = Number(usage.prompt_tokens) || 0;
            const cTok = Number(usage.completion_tokens) || 0;
            const tTok = Number(usage.total_tokens) || (pTok + cTok);
            const { rawCost, estimated } = estimateAiCostUsd(usedModel, usage);
            const billedCost = rawCost * LABEL_AI_COST_MULTIPLIER;

            const rawContent = data?.choices?.[0]?.message?.content || '';
            const parsed = parseLabelAiJson(rawContent);
            if (!parsed || typeof parsed !== 'object') {
                throw new Error('AI returned unreadable response (not JSON).');
            }

            const props = Array.isArray(parsed.properties) ? parsed.properties : [];
            const suggestedModel = String(parsed.suggested_model || parsed.model || '').replace(/\s+/g, '').toUpperCase();
            const suggestedSerial = String(parsed.suggested_serial || parsed.serial || '').replace(/[\s-]+/g, '').toUpperCase();
            const cleanSerial = /^(M000|N\/A|NONE|UNKNOWN|0+)$/i.test(suggestedSerial) ? '' : suggestedSerial;
            const cleanModel = /^(UNKNOWN|N\/A|NONE|-+)$/i.test(suggestedModel) ? '' : suggestedModel;
            const note = String(parsed.quality_note || '').trim();
            const imgType = String(parsed.image_type || 'other').toLowerCase();

            // Pre-fill suggested values (user can override any field with 1 click on the extracted list!)
            if (cleanModel && els.modelInput) els.modelInput.value = cleanModel;
            if (cleanSerial && els.serialInput) els.serialInput.value = cleanSerial;

            renderExtractedProperties(props, { rawCost, billedCost, estimated }, { pTok, cTok });

            // Save usage log (raw & ×3 billed cost) to Supabase ai_usage_log
            const ticket = getOpenTicket();
            const username = String(window.currentUser?.username || '').trim().toLowerCase();
            logLabelAiUsage({
                source: 'label_inspector',
                so: ticket?.so ? String(ticket.so) : null,
                username: username || null,
                ai_model: usedModel,
                image_url: imgUrl || null,
                extracted_model: cleanModel || null,
                extracted_serial: cleanSerial || null,
                prompt_tokens: pTok,
                completion_tokens: cTok,
                total_tokens: tTok,
                raw_cost_usd: Number(rawCost.toFixed(8)),
                billed_cost_usd: Number(billedCost.toFixed(8)),
                notes: `${imgType}${note ? ' · ' + note : ''}`
            });

            if (props.length === 0 && !cleanModel && !cleanSerial) {
                showStatus(`Image detected as "${imgType}" — no readable codes found.${note ? ' ' + note : ''}`, 'error');
            } else {
                showStatus(`Extracted ${props.length} propert${props.length === 1 ? 'y' : 'ies'} — click Model or Serial next to any value below to fill.${note ? ' ' + note : ''}`, 'ok');
            }
        } catch (err) {
            const msg = err && err.name === 'AbortError'
                ? 'OpenRouter request timed out after 30s. Try again.'
                : (err && err.message) || String(err);
            showStatus(`AI Scan failed: ${msg}`, 'error');
        } finally {
            clearTimeout(timeoutId);
            if (els.btnAiScan) {
                els.btnAiScan.disabled = false;
                els.btnAiScan.textContent = prevText || '🤖 AI Scan Label';
            }
        }
    }

    window.openImageLabelModal = function (url, label) {
        initOnce();
        const els = getEls();
        if (!els.modal || !els.img) return;
        stopJobPoll();
        hideStatus();
        resetView();
        if (els.extractedBox) {
            els.extractedBox.style.display = 'none';
            els.extractedBox.innerHTML = '';
        }

        const ticket = getOpenTicket();
        if (els.soBadge) {
            els.soBadge.textContent = ticket && ticket.so ? `SO: ${ticket.so}${label ? ` · ${label}` : ''}` : (label || '');
        }
        els.img.src = url;
        if (els.modelInput) els.modelInput.value = ticket && ticket.model ? String(ticket.model).toUpperCase() : '';
        if (els.serialInput) els.serialInput.value = ticket && ticket.serial ? String(ticket.serial).toUpperCase() : '';

        const canGspn = !(window.GspnWorkerUI && typeof window.GspnWorkerUI.canUseWorkerTask === 'function')
            || window.GspnWorkerUI.canUseWorkerTask('update_model_serial');
        if (els.btnGspn) {
            els.btnGspn.style.display = canGspn ? '' : 'none';
        }
        refreshLabelAiButtonVisibility();
        if (window.GspnWorkerUI && typeof window.GspnWorkerUI.updateAllIndicators === 'function') {
            window.GspnWorkerUI.updateAllIndicators();
        }

        els.modal.classList.add('is-open');
    };
})();
