// ==========================================
// --- CORE CONFIG, STATE, VAULT & THEME ---
// ==========================================

// --- 1. SUPABASE CONNECTION CONFIGURATION ---
window.pbx_launch_day = false;

function hideKECustomerPhones() {
    return window.pbx_launch_day === true && /technician|driver/i.test(window.currentUser?.role || '');
}

// Preserve callable slots, not customer phone numbers, in launch-day offline data.
function sanitizeKEPhoneCache(value) {
    if (!hideKECustomerPhones() || !value || typeof value !== 'object') return value;
    if (Array.isArray(value)) return value.map(sanitizeKEPhoneCache);
    if (Object.getPrototypeOf(value) !== Object.prototype) return value; // Preserve Files/Blobs.
    const result = { ...value };
    const fields = ['phone', 'phone_2', 'phone_3'];
    if (fields.some(field => Object.prototype.hasOwnProperty.call(value, field))) {
        result.pbx_phone_slots = [...new Set([...(value.pbx_phone_slots || []), ...fields.filter(field => value[field])])];
    }
    for (const key of Object.keys(result)) {
        if (fields.includes(key)) delete result[key];
        else result[key] = sanitizeKEPhoneCache(result[key]);
    }
    return result;
}

function scrubKEPhoneCache() {
    if (!hideKECustomerPhones() || !localDB) return;
    let transaction;
    try {
        transaction = localDB.transaction(['inbox', 'outbox'], 'readwrite');
    } catch (err) {
        console.warn('Offline cache is not available for customer phone cleanup.');
        return;
    }
    for (const name of ['inbox', 'outbox']) {
        const request = transaction.objectStore(name).openCursor();
        request.onsuccess = () => {
            const cursor = request.result;
            if (!cursor) return;
            cursor.update(sanitizeKEPhoneCache(cursor.value));
            cursor.continue();
        };
    }
    transaction.onerror = () => console.warn('Could not remove customer phones from the offline cache.');
}

function renderKEPhoneContact(ticket, field, slot, fallback = 'N/A') {
    if (!ticket[field] && !ticket.pbx_phone_slots?.includes(field)) return fallback;
    const escape = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
    const phoneLink = !hideKECustomerPhones() && ticket[field]
        ? `<a class="phone-link" href="tel:${escape(String(ticket[field]).replace(/\s+/g, ''))}">📞 ${escape(ticket[field])}</a> ` : '';
    return phoneLink + `<button type="button" data-pbx-so="${escape(ticket.so)}" onclick="window.triggerSecureCall(this.dataset.pbxSo, '${slot}', this)" style="background: #1976d2; color: white; border: none; padding: 2px 8px; border-radius: 4px; font-size: 11px; cursor: pointer; margin-left: 6px; font-weight: bold;">PBX 📞</button>`;
}

const SUPABASE_URL = "https://nltzapfwhuidmjlnjwgy.supabase.co"; 
const SUPABASE_KEY = "sb_publishable_9uEZtAWURjryzdCaVwH2Eg_OaW1MmpC"; 

window.supabaseClient = supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

// --- OFFLINE DATABASE (INDEXEDDB) SETUP ---
let localDB;
// We request the browser to open a local database named "KETechDB" (Version 1)
const dbRequest = indexedDB.open("KETechDB", 1);

// This only runs the very first time the app loads, or if we change the version number
dbRequest.onupgradeneeded = function(event) {
    localDB = event.target.result;
    
    // Create an 'inbox' table to hold the tickets we download while online
    if (!localDB.objectStoreNames.contains('inbox')) {
        localDB.createObjectStore('inbox', { keyPath: 'id' }); // 'id' will just be a generic tag like "activeTickets"
    }
    
    // Create an 'outbox' table to hold the files and data we want to upload later
    if (!localDB.objectStoreNames.contains('outbox')) {
        localDB.createObjectStore('outbox', { keyPath: 'so' }); // We use the Service Order (SO) as the unique ID
    }
};

// --- LOADER CONTROLS ---
function showGlobalLoader(text = "Loading Data...") {
    const loader = document.getElementById('globalLoader');
    const loaderText = document.getElementById('loaderText');
    if (loaderText) loaderText.textContent = text;
    if (loader) loader.style.display = 'flex';
}

function hideGlobalLoader() {
    const loader = document.getElementById('globalLoader');
    if (loader) loader.style.display = 'none';
}

// This runs every time the app opens successfully
dbRequest.onsuccess = function(event) {
    localDB = event.target.result;
    console.log("IndexedDB Local Vault initialized perfectly!");
    scrubKEPhoneCache();

    // Check the vault the second the database wakes up
    if (typeof checkOfflineVault === 'function') checkOfflineVault();
};

// If the browser blocks it (like in some strict incognito modes)
dbRequest.onerror = function(event) {
    console.error("IndexedDB Error:", event.target.error);
};

// --- UNIVERSAL PAGINATION ENGINE (UPGRADED) ---
// Safely downloads tables in chunks and protects against URL-length crashes for large filters
async function fetchAllRecords(tableName, filterColumn = null, filterValues = null, options = {}) {
    const selectCols = options && typeof options.select === 'string' && options.select.trim()
        ? options.select.trim()
        : '*';
    const orderByCol = options && typeof options.orderBy === 'string' && options.orderBy.trim()
        ? options.orderBy.trim()
        : null;
    const orderAsc = options && typeof options.ascending === 'boolean' ? options.ascending : true;
    const throwOnError = Boolean(options && options.throwOnError);
    let allData = [];
    const failedMessages = [];

    // SCENARIO 1: We are looking for a specific, massive list of items (e.g., 500+ SOs)
    if (filterColumn && filterValues && filterValues.length > 0) {
        const URL_SAFE_CHUNK_SIZE = 150; // Max items Supabase can comfortably handle in one URL string

        for (let i = 0; i < filterValues.length; i += URL_SAFE_CHUNK_SIZE) {
            const chunk = filterValues.slice(i, i + URL_SAFE_CHUNK_SIZE);
            let from = 0;
            const step = 999;
            let keepFetching = true;

            while (keepFetching) {
                let query = supabaseClient
                    .from(tableName)
                    .select(selectCols)
                    .in(filterColumn, chunk);
                if (orderByCol) {
                    query = query.order(orderByCol, { ascending: orderAsc });
                }
                const { data, error } = await query.range(from, from + step);

                if (error) {
                    console.error(`Error fetching ${tableName}: ${error.message}`);
                    failedMessages.push(error.message);
                    if (throwOnError) throw new Error(`Error fetching ${tableName}: ${error.message}`);
                    break;
                }

                if (data && data.length > 0) allData = allData.concat(data);
                if (!data || data.length <= step) keepFetching = false;
                else from += step + 1;
            }
        }
    }
    // SCENARIO 2: We are just downloading a whole table normally
    else {
        let from = 0;
        const step = 999;
        let keepFetching = true;

        while (keepFetching) {
            let query = supabaseClient
                .from(tableName)
                .select(selectCols);
            if (orderByCol) {
                query = query.order(orderByCol, { ascending: orderAsc });
            }
            const { data, error } = await query.range(from, from + step);

            if (error) {
                console.error(`Error fetching ${tableName}: ${error.message}`);
                failedMessages.push(error.message);
                if (throwOnError) throw new Error(`Error fetching ${tableName}: ${error.message}`);
                break;
            }

            if (data && data.length > 0) allData = allData.concat(data);
            if (!data || data.length <= step) keepFetching = false;
            else from += step + 1;
        }
    }

    if (failedMessages.length > 0 && typeof showWorkerToast === 'function') {
        showWorkerToast(`Warning: partial error loading ${tableName}.`, 'error');
    }

    return allData;
}

// --- 2. APPLICATION STATE CONFIGURATION ---

// --- PHASE 5: AUTO-VERSION ENGINE (UPGRADED) ---
// Directly queries the browser's Cache Storage to prove exactly which version is running
async function displaySystemVersion() {
    const versionDisplay = document.getElementById('appVersionDisplay');
    if (!versionDisplay) return;
    
    try {
        // --- NEW: Wait for Service Worker to complete installation ---
        if ('serviceWorker' in navigator) {
            await navigator.serviceWorker.ready;
            // 500ms stabilization buffer for disk I/O on Cache Storage API
            await new Promise(resolve => setTimeout(resolve, 500));
        }
        
        // Ask the browser directly what caches are actively installed
        const cacheNames = await caches.keys();
        // Find the one that belongs to our system
        const systemCache = cacheNames.find(name => name.startsWith('ke-tech-cache-'));
        
        if (systemCache) {
            // Extract just the "vX.X" part (e.g., "ke-tech-cache-v4.5" becomes "v4.5")
            const version = systemCache.replace('ke-tech-cache-', '');
            versionDisplay.textContent = version;
        } else {
            versionDisplay.textContent = 'vUnknown';
        }
    } catch (e) {
        versionDisplay.textContent = 'vOffline';
    }

    // --- CACHE PURGE OVERRIDE ENGINE ---
    versionDisplay.style.cursor = 'pointer';
    versionDisplay.title = "Click to force system update (Clear Cache)";
    
    // We use .onclick instead of addEventListener to prevent duplicate bindings upon auto-login loops
    versionDisplay.onclick = async () => {
        if (!confirm("Force system update? This will clear cached files and reload the application from the server.")) return;
        
        try {
            versionDisplay.textContent = 'Updating...'; // Visual feedback during purge
            
            // 1. Wipe all Cache Storage allocations
            const cacheKeys = await caches.keys();
            await Promise.all(cacheKeys.map(key => caches.delete(key)));
            
            // 2. Unregister Active Service Workers
            if ('serviceWorker' in navigator) {
                const regs = await navigator.serviceWorker.getRegistrations();
                for (let reg of regs) {
                    await reg.unregister();
                }
            }
            
            // 3. Force Hard Reload (Bypassing browser memory)
            window.location.reload(true);
        } catch (err) {
            alert("Cache purge failed. Please refresh manually. Error: " + err.message);
        }
    };
    // ----------------------------------------
}





window.currentUser = null;
window.databaseOrders = []; 
window.editedOrders = {};    
window.hiddenColumns = [];
window.selectedSystemOrders = new Set();

 


// 1. MASTER DATABASE SCHEMA (Matches your exact Supabase SQL list)
window.ALL_COLUMNS = [
    "so", "created_by", "branch", "date", "days", "status", "reason", "name", 
    "phone", "phone_2", "phone_3", "address", "rout", "model", "serial", "io", 
    "remark", "status_comment", "change_log", "return", 
    "part_1", "qty_1", "part_2", "qty_2", "part_3", "qty_3", "part_4", "qty_4", "part_5", "qty_5",
//=========This code for "Append priority to ALL_COLUMNS"=========
    "call_details", "img1", "calls", "location_link", "vid1", "arrived_at", "left_at", "history", 
    "assigned_tech", "service_type", "agree_coord", "complete_coord", "complete_tech", "visit_sequence", "priority", "carried_in_status"
];

// 2. THE TRANSLATOR (Strictly for External Samsung/IPAAS Export Files)
window.IMPORT_COLUMNS = [
    "so", "created_by", "branch", "date", "days", "status", "reason", "service_type", "name", 
    "phone", "phone_2", "phone_3", "address", "rout", "model", "serial", "io", 
    "remark", "status_comment", "change_log", "return", 
    "part_1", "qty_1", "part_2", "qty_2", "part_3", "qty_3", "part_4", "qty_4", "part_5", "qty_5",
    "call_details", "img1", "calls", "location_link", "vid1", "arrived_at", "left_at", "history", 
    "assigned_tech", "agree_coord", "complete_coord", "complete_tech", "model_version"
];

window.activeColumns = [...ALL_COLUMNS];



// --- 3. DOM ELEMENTS ELEMENT SELECTORS ---
window.loginPage = document.getElementById('loginPage');
window.menuPage = document.getElementById('menuPage');
window.systemPage = document.getElementById('systemPage');

// --- 4. THEME SELECTION ENGINE ---
const themeSelect = document.getElementById('themeSelect');

// 1. Listen for changes and save to memory
themeSelect.addEventListener('change', (e) => {
    const selectedTheme = e.target.value;
    document.body.setAttribute('data-theme', selectedTheme);
    localStorage.setItem('ke_saved_theme', selectedTheme); // <-- Saves the theme
});

// 2. Read from memory when the app loads
const savedTheme = localStorage.getItem('ke_saved_theme');
if (savedTheme) {
    document.body.setAttribute('data-theme', savedTheme); // Apply the theme visually
    themeSelect.value = savedTheme; // Update the dropdown box to match
}

// --- HELPER: NORMALIZE USERNAMES FOR DATABASE WRITES ---
function normalizeDbUsername(name) {
    return name ? String(name).trim().toLowerCase() : '';
}
