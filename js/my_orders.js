// ==========================================
// --- MY ORDERS, PARTS & ROUTE PLANNER ---
// ==========================================

// --- LOAD TICKETS FROM LOCAL VAULT (OFFLINE) ---
function loadTicketsFromVault() {
    console.log("Loading tickets from IndexedDB Vault...");
    
    // SAFETY CHECK: Is the database actually open?
    if (!localDB) {
        alert("The offline database is still waking up. Please wait one second and click 'My Orders' again!");
        return;
    }

    try {
        const transaction = localDB.transaction('inbox', hideKECustomerPhones() ? 'readwrite' : 'readonly');
        const store = transaction.objectStore('inbox');
        const request = store.get('latest_tickets');

        request.onsuccess = function() {
            if (request.result && request.result.tickets && request.result.tickets.length > 0) {
                console.log("Successfully retrieved " + request.result.tickets.length + " tickets. Rendering now...");
                const cached = sanitizeKEPhoneCache(request.result);
                if (hideKECustomerPhones()) store.put(cached);
                renderTickets(cached.tickets);
            } else {
                document.getElementById('ticketContainer').innerHTML = 
                    "<h3 style='text-align:center;'>No offline data saved. Please connect to internet to sync.</h3>";
            }
        };
        
        request.onerror = function() {
            console.error("Failed to read from local vault.");
            alert("Database Error: Could not read from the offline vault.");
        };
    } catch (err) {
        console.error("Critical Vault Error:", err);
        alert("CRASH PREVENTED: Could not access the local database: " + err.message);
    }
}

// --- My orders - TECHNICIAN PAGE LOGIC ---

let activeTechTicket = null; // Keeps track of the currently opened order
// --- MY ORDERS FILTER & SORT ENGINE ---
let originalMyOrders = [];
let currentMyOrders = [];
let myOrdersSortDir = {};
let currentMyOrdersViewMode = 'technician'; // Tracks if the active screen is a Tech or Coord view
const MY_ORDERS_COLS = [
    { key: 'so', label: 'SO' },
    { key: 'date', label: 'Date' },
    { key: 'days', label: 'Days' },
    { key: 'rout', label: 'Rout' },
    { key: 'phone', label: 'Phone' }
];

function buildMyOrdersFilterTable() {
    const filterContainer = document.getElementById('myOrdersFilterContainer');
    const headerRow = document.getElementById('myOrdersFilterHeaders');
    const filterRow = document.getElementById('myOrdersFilterInputs');

    if (originalMyOrders.length === 0) {
        filterContainer.style.display = 'none';
        return;
    }
    
    filterContainer.style.display = 'block';
    
    // Wipe them clean first so we can rebuild the fresh lists if new tickets arrive
    headerRow.innerHTML = '';
    filterRow.innerHTML = '';

    MY_ORDERS_COLS.forEach(col => {
        const th = document.createElement('th');
        th.style.padding = "5px";
        th.style.borderBottom = "1px solid var(--border-color)";
        th.style.borderRight = "1px solid var(--border-color)";
        th.innerHTML = `<span class="sort-header" style="cursor:pointer; font-weight:bold; font-size: 13px;">${col.label}</span>`;
        
        th.querySelector('.sort-header').addEventListener('click', () => sortMyOrders(col.key));
        headerRow.appendChild(th);

        const td = document.createElement('th');
        td.style.padding = "2px";
        td.style.borderRight = "1px solid var(--border-color)";
        
        // 1. Generate unique values for this specific column from the active tickets
        const uniqueValues = new Set();
        originalMyOrders.forEach(row => {
            const val = row[col.key];
            if (val !== null && val !== undefined && String(val).trim() !== '') {
                uniqueValues.add(String(val).trim());
            }
        });

        // 2. Build the invisible Datalist container
        const datalistId = `myOrders_list_${col.key}`;
        const datalist = document.createElement('datalist');
        datalist.id = datalistId;
        
        // Sort alphabetically and add them to the list
        Array.from(uniqueValues).sort().forEach(val => {
            const opt = document.createElement('option');
            opt.value = val;
            datalist.appendChild(opt);
        });
        td.appendChild(datalist);

        // 3. Build the Input and connect it to the Datalist
        const input = document.createElement('input');
        input.type = 'text';
        input.dataset.column = col.key;
        input.setAttribute('list', datalistId); // Hook to our new datalist
        input.setAttribute('autocomplete', 'off'); // Stops Google Chrome's autofill from getting in the way
        
        input.style.width = '100%';
        input.style.boxSizing = 'border-box';
        input.style.padding = '4px 2px';
        input.style.fontSize = '12px';
        input.style.background = 'var(--bg-color)';
        input.style.color = 'var(--text-color)';
        input.style.border = '1px solid var(--border-color)';
        input.style.borderRadius = '2px';
        
        input.addEventListener('input', runMyOrdersFilters);
        td.appendChild(input);
        filterRow.appendChild(td);
    });
}

function runMyOrdersFilters() {
    const filterInputs = document.querySelectorAll('#myOrdersFilterInputs input');
    let filteredData = [...originalMyOrders];

    filterInputs.forEach(input => {
        const val = input.value.toLowerCase().trim();
        const colKey = input.dataset.column;

        if (val) {
            filteredData = filteredData.filter(row => {
                const cellValue = String(row[colKey] || '').toLowerCase();
                return cellValue.includes(val);
            });
        }
    });

    currentMyOrders = filteredData;
    renderTickets(currentMyOrders, currentMyOrdersViewMode);
}

function sortMyOrders(colKey) {
    const currentDir = myOrdersSortDir[colKey] === 'asc' ? 'desc' : 'asc';
    myOrdersSortDir = { [colKey]: currentDir }; 

    currentMyOrders.sort((a, b) => {
        let valA = a[colKey] || '';
        let valB = b[colKey] || '';

        if (colKey === 'days') return currentDir === 'asc' ? Number(valA) - Number(valB) : Number(valB) - Number(valA);

        //=========This code for "Robust Multi-Format Date Sorting Engine (My Orders)"=========
        if (colKey === 'date') {
            const parseDateValue = (str) => {
                if (!str) return 0;
                if (typeof str !== 'string') return 0;
                const cleanStr = str.trim();
                const isDotMdy = cleanStr.includes('.');
                const parts = cleanStr.split(/[\.\/\-]/);
                if (parts.length !== 3) return 0;
                // DD-MM-YYYY (KE standard) vs legacy dotted MM.DD.YYYY (GSPN)
                const d = parseInt(isDotMdy ? parts[1] : parts[0], 10);
                const m = parseInt(isDotMdy ? parts[0] : parts[1], 10) - 1;
                let y = parseInt(parts[2], 10);
                if (isNaN(m) || isNaN(d) || isNaN(y)) return 0;
                if (y < 100) y += 2000;
                const ts = new Date(y, m, d).getTime();
                return isNaN(ts) ? 0 : ts;
            };
            const timeA = parseDateValue(valA);
            const timeB = parseDateValue(valB);
            if (!timeA && !timeB) return 0;
            if (!timeA) return 1;
            if (!timeB) return -1;
            return currentDir === 'asc' ? timeA - timeB : timeB - timeA;
        }
        return currentDir === 'asc' ? String(valA).localeCompare(String(valB)) : String(valB).localeCompare(String(valA));
    });

    renderTickets(currentMyOrders, currentMyOrdersViewMode);
}
// ------------------------------------------

// --- EVENT LISTENER FOR MANAGER DROPDOWN ---
document.getElementById('managerUserSelect').addEventListener('change', (e) => {
    loadActiveTickets(e.target.value);
});

// ---Universal Sequence Sorting Engine ---
function applySequenceSort(dataArray) {
    dataArray.sort((a, b) => {
        const hasSeqA = a.visit_sequence !== null && a.visit_sequence !== '' && a.visit_sequence !== undefined;
        const hasSeqB = b.visit_sequence !== null && b.visit_sequence !== '' && b.visit_sequence !== undefined;

        if (hasSeqA && hasSeqB) {
            return Number(a.visit_sequence) - Number(b.visit_sequence); // 1, 2, 3...
        } else if (hasSeqA && !hasSeqB) {
            return -1; // Sequenced items float to the top
        } else if (!hasSeqA && hasSeqB) {
            return 1;  // Non-sequenced items sink
//=========This code for "Float High Priority non-sequenced tickets"=========
        } else {
            const prioA = (a.priority === true || a.priority === 'true' || a.priority === 1) ? 1 : 0;
            const prioB = (b.priority === true || b.priority === 'true' || b.priority === 1) ? 1 : 0;
            if (prioA !== prioB) return prioB - prioA;
            // If neither has a sequence, fallback to the original default (highest days first)
            return Number(b.days || 0) - Number(a.days || 0);
        }
    });
}
// ----------------------------------------------

// --- NEW: Today's Work Summary Engine ---
async function updateTechTodaySummary(targetTechName) {
    const btnSummary = document.getElementById('btnTechTodaySummary');
    if (!btnSummary) return;

    if (!navigator.onLine) {
        btnSummary.style.display = 'none';
        return;
    }

    const now = new Date();
    const dd = String(now.getDate()).padStart(2, '0');
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const yyyy = now.getFullYear();
    const todayStr = `${dd}-${mm}-${yyyy}`;

    try {
        const { data, error } = await supabaseClient
            .from('repair_log')
            .select('so, collected_reason')
            .eq('assign_date', todayStr)
            .ilike('assigned_by', targetTechName);

        if (error) throw error;

        const todayLogs = data || [];

        //=========This code for "Split Today's Work Count (Actual vs Phone)"=========
        const actualReasons = new Set([
            "Visit زيارة - Installation تركيب",
            "Visit زيارة - Check up كشف",
            "Repair صيانة - In warranty ضمان",
            "Repair صيانة - Out of warranty خارج الضمان"
        ]);

        let actualCount = 0;
        let phoneCount = 0;

        todayLogs.forEach(log => {
            const r = (log.collected_reason || '').trim();
            if (actualReasons.has(r)) {
                actualCount++;
            } else {
                phoneCount++;
            }
        });

        //=========This code for "High-Contrast Pill Badges for Today's Work"=========
        btnSummary.style.backgroundColor = '#1e293b';
        btnSummary.style.borderColor = '#334155';
        btnSummary.style.color = '#f8fafc';
        btnSummary.innerHTML = `📊 Today's Work (<span style="background: rgba(0, 0, 0, 0.45); color: #00e676; padding: 2px 8px; border-radius: 12px; font-weight: bold; border: 1px solid rgba(0, 230, 118, 0.35); display: inline-block;">فعلى : ${actualCount}</span> | <span style="background: rgba(0, 0, 0, 0.45); color: #ffffff; padding: 2px 8px; border-radius: 12px; font-weight: bold; border: 1px solid rgba(255, 255, 255, 0.25); display: inline-block;">بالهاتف : ${phoneCount}</span>)`;
        btnSummary.style.display = 'inline-block';
        //=============================================================================

        // Override existing click listeners to prevent stacking
        btnSummary.onclick = () => {
            const breakdown = {};
            todayLogs.forEach(log => {
                const reason = log.collected_reason || 'Unknown Action';
                if (!breakdown[reason]) breakdown[reason] = [];
                breakdown[reason].push(log.so);
            });

            const metricList = document.getElementById('metricModalList');
            metricList.innerHTML = '';
            
            document.getElementById('metricModalTitle').textContent = `Today's Completed Work: ${targetTechName}`;
            document.getElementById('metricModalSubtitle').textContent = `Total Actions: ${todayLogs.length}`;

            for (const [reason, sos] of Object.entries(breakdown)) {
                const groupDiv = document.createElement('div');
                groupDiv.style.cssText = "background: var(--bg-color); border: 1px solid var(--border-color); border-radius: 4px; padding: 10px;";
                
                const soLinks = sos.map(so => `<a href="#" onclick="document.getElementById('metricDetailsModal').style.display='none'; document.getElementById('hubSearchSoInput').value='${so}'; document.getElementById('btnHubSearchOrder').click(); return false;" style="color: #1976d2; font-weight: bold;">${so}</a>`).join(', ');

                groupDiv.innerHTML = `
                    <strong style="color: #fbc02d; font-size: 14px; display: block; border-bottom: 1px dashed var(--border-color); padding-bottom: 5px; margin-bottom: 5px;">${reason} (${sos.length})</strong>
                    <div style="font-size: 13px;">${soLinks}</div>
                `;
                metricList.appendChild(groupDiv);
            }

            if (todayLogs.length === 0) {
                metricList.innerHTML = '<div style="text-align:center; padding: 15px; opacity: 0.8;">No actions completed today.</div>';
            }

            document.getElementById('metricDetailsModal').style.display = 'flex';
        };
    } catch (err) {
        console.error("Failed to fetch today's summary:", err);
        btnSummary.style.display = 'none';
    }
}
// ----------------------------------------

async function loadActiveTickets(managerOverrideUser = null) {
    if (!currentUser) return;

    const role = currentUser.role.toLowerCase();
    const isManager = role.includes('manager') || role.includes('admin');
    const isSupervisor = role.includes('supervisor');
    const canSelectUser = isManager || isSupervisor;
    let targetRole = role; // Default to your own role

    // FORCE HIDE THE DROPDOWN FIRST (Fixes the bug for non-managers)
    const managerContainer = document.getElementById('managerUserSelectContainer');
    if (managerContainer) managerContainer.style.display = 'none';


    // --- MANAGER/SUPERVISOR INTERCEPTOR ---
    if (canSelectUser) {
        document.getElementById('managerUserSelectContainer').style.display = 'flex';
        // Adjust Label Dynamically
        document.querySelector('#managerUserSelectContainer label').textContent = isSupervisor && !isManager 
            ? "View Your Team's Orders:" 
            : "View User's Orders (Manager Only):";
        
        const userSelect = document.getElementById('managerUserSelect');
        
        if (userSelect.children.length <= 1) {
            let query = supabaseClient.from('profiles').select('username, role');
            
            // If they are ONLY a supervisor, strictly limit to their assigned team
            if (isSupervisor && !isManager) {
                // --- PHASE 3: MATRIX JSON ARRAY DROPDOWN OVERRIDE ---
                // 1. Fetch the supervisor's team matrix from the database
                const { data: supData } = await supabaseClient
                    .from('profiles')
                    .select('team_members')
                    .eq('username', currentUser.username)
                    .single();
                
                let teamArray = [];
                try {
                    teamArray = typeof supData?.team_members === 'string' 
                        ? JSON.parse(supData.team_members) 
                        : (supData?.team_members || []);
                } catch(e) {}
                
                // 2. Ensure the supervisor is always in their own dropdown to view personal tickets
                if (!teamArray.includes(currentUser.username)) {
                    teamArray.push(currentUser.username);
                }
                
                // 3. Command Supabase to strictly return only these specific users
                query = query.in('username', teamArray);
                // ----------------------------------------------------
            }

            const { data } = await query; 
            if (data) {
                const getUserRoleGroup = (profile) => {
                    const profileRole = (profile.role || '').toLowerCase();
                    // Check compound roles from highest-priority group down.
                    if (profileRole.includes('admin') || profileRole.includes('manager')) return 'Managers & Admins';
                    if (profileRole.includes('supervisor')) return 'Supervisors';
                    if (profileRole.includes('technician')) return 'Technicians';
                    if (profileRole.includes('coordinator')) return 'Coordinators';
                    if (profileRole.includes('driver')) return 'Drivers';
                    return 'Other Users';
                };
                const roleGroupOrder = ['Managers & Admins', 'Supervisors', 'Technicians', 'Coordinators', 'Drivers', 'Other Users'];
                const usersByRole = new Map(roleGroupOrder.map(group => [group, []]));

                data.forEach(profile => usersByRole.get(getUserRoleGroup(profile)).push(profile));

                roleGroupOrder.forEach(groupName => {
                    const users = usersByRole.get(groupName);
                    if (users.length === 0) return;

                    const group = document.createElement('optgroup');
                    group.label = groupName;
                    users.sort((a, b) => a.username.localeCompare(b.username)).forEach(profile => {
                        const option = document.createElement('option');
                        option.value = profile.username;
                        option.textContent = profile.username;
                        option.dataset.role = (profile.role || '').toLowerCase(); // Save the role secretly in the dropdown
                        group.appendChild(option);
                    });
                    userSelect.appendChild(group);
                });
            }
        }
        
        if (!managerOverrideUser) {
            document.getElementById('ticketContainer').innerHTML = "<h3 style='text-align:center;'>Please select a user from the dropdown above to view their active tickets.</h3>";
            originalMyOrders = [];
            buildMyOrdersFilterTable();
            if(document.getElementById('myOrdersCountBadge')) document.getElementById('myOrdersCountBadge').style.display = 'none';
            return;
        }

        // Figure out the exact role of the person the manager just selected
        const selectedOption = Array.from(userSelect.options).find(opt => opt.value === managerOverrideUser);
        if (selectedOption && selectedOption.dataset.role) {
            targetRole = selectedOption.dataset.role;
        }
    }

    let targetName = managerOverrideUser || currentUser.username;
    let driverTechArray = []; // Array to hold multiple technicians if target is a driver
    
    // --- PHASE 1: PRECISE VIEW MODE ROUTING (TARGET-BASED) ---
    // The view mode is now dictated by the role of the person being viewed, NOT the manager.
    if (targetRole.includes('tracking')) {
        currentMyOrdersViewMode = 'tracking';
    } else if (targetRole.includes('coordinator') || targetRole.includes('admin') || targetRole.includes('manager')) {
        currentMyOrdersViewMode = 'coordinator';
    } else if (targetRole.includes('driver') || (currentUser.is_driver && !managerOverrideUser)) {
        currentMyOrdersViewMode = 'driver';
    } else {
        currentMyOrdersViewMode = 'technician';
    }
    // ---------------------------------------------------------

    // --- ARCHITECT MOD: TOGGLE SHIFT & LOCATION UI ---
    const isDriverView = currentMyOrdersViewMode === 'driver' && !managerOverrideUser;
    
    const shiftContainer = document.getElementById('driverShiftContainer');
    const fixedLocationUI = document.getElementById('driverFixedLocationUI');
    const routePlannerBtn = document.getElementById('btnOpenRoutePlanner');
    const techPartsBtn = document.getElementById('btnOpenTechParts');
    
    if (shiftContainer) {
        shiftContainer.style.display = isDriverView ? 'flex' : 'none';
        if (isDriverView && typeof checkDriverShiftState === 'function') checkDriverShiftState();
    }
    if (fixedLocationUI) fixedLocationUI.style.display = isDriverView ? 'flex' : 'none';
    
    // Hide Technical Modules for Drivers
    if (routePlannerBtn) routePlannerBtn.style.display = isDriverView ? 'none' : 'inline-block';
    if (techPartsBtn) techPartsBtn.style.display = isDriverView ? 'none' : 'inline-block';

    if (currentMyOrdersViewMode === 'technician') {
        updateTechTodaySummary(targetName);
    } else {
        const btnSummary = document.getElementById('btnTechTodaySummary');
        if (btnSummary) btnSummary.style.display = 'none';
    }

    // --- PHASE 1: MULTI-TARGET FLEET PAIRING INTERCEPTOR ---
    if (currentMyOrdersViewMode === 'driver') {
        document.getElementById('ticketContainer').innerHTML = "<h3 style='text-align:center;'>Checking Fleet Pairing...</h3>";
        
        if (typeof getFleetPairedTechsForDriver === 'function') {
            driverTechArray = await getFleetPairedTechsForDriver(targetName);
        }
        
        if (!driverTechArray || driverTechArray.length === 0) {
            document.getElementById('ticketContainer').innerHTML = `<h3 style='text-align:center;'>No paired Technician found for ${targetName} today. Contact Coordination.</h3>`;
            if(document.getElementById('myOrdersCountBadge')) document.getElementById('myOrdersCountBadge').style.display = 'none';
            return;
        }
    }
    // -------------------------------------------------------

    // --- TRACKING ROUTE ---
    if (!navigator.onLine) {
        if (isManager) return alert("Managers must have an active internet connection to view other users' tickets.");
        loadTicketsFromVault();
        return; 
    }

    try {
        // --- PHASE 1: DYNAMIC MULTI-BRANCH QUERY ---
        let fetchQuery = supabaseClient.from('orders').select('*');
        
        if (currentMyOrdersViewMode === 'tracking') {
            // Tracking View: Fetch the strictly tracked queue
            document.getElementById('ticketContainer').innerHTML = `<h3 style='text-align:center;'>Loading Tracking Queue...</h3>`;
            fetchQuery = fetchQuery.eq('status', 'Tracking');
            
        } else if (currentMyOrdersViewMode === 'coordinator') {
            // Coordinator View: Fetch the shared global back_office queue
            document.getElementById('ticketContainer').innerHTML = `<h3 style='text-align:center;'>Loading Back Office Queue...</h3>`;
            fetchQuery = fetchQuery.eq('status', 'back_office');
            
       } else if (currentMyOrdersViewMode === 'driver') {
            // Driver View: Fetch active tickets for ALL paired technicians simultaneously
            document.getElementById('ticketContainer').innerHTML = `<h3 style='text-align:center;'>Loading fleet tickets for ${driverTechArray.join(' & ')}...</h3>`;
            
            /// Build a dynamic OR string to match exact names safely without dangerous wildcards
            const orString = driverTechArray.map(tech => `assigned_tech.ilike.${tech.trim()}`).join(',');
            
            // ARCHITECT MOD HOTFIX: Remove the 'left_at' filter entirely. 
            // Filtering on 'left_at' permanently hides multi-day tickets. The UI handles daily button resets natively.
            fetchQuery = fetchQuery.in('status', ['Technician', 'back_office'])
                                   .or(orString);
            
        } else {
            // Technician View: Fetch their strictly assigned tickets
            document.getElementById('ticketContainer').innerHTML = `<h3 style='text-align:center;'>Loading tickets for ${targetName}...</h3>`;
            fetchQuery = fetchQuery.eq('status', 'Technician').ilike('assigned_tech', targetName);
        }

        const { data: fetchedOrders, error: orderErr } = await fetchQuery;
        const ordersData = sanitizeKEPhoneCache(fetchedOrders);
        // -----------------------------------------
        
        if (orderErr) throw orderErr;

        if (!ordersData || ordersData.length === 0) {
            document.getElementById('ticketContainer').innerHTML = `<h3 style='text-align:center;'>${targetName} has no active orders! 🎉</h3>`;
            if (localDB && !managerOverrideUser) {
                const transaction = localDB.transaction('inbox', 'readwrite');
                const store = transaction.objectStore('inbox');
                store.put({ id: 'latest_tickets', tickets: [] });
            }
            originalMyOrders = [];
            buildMyOrdersFilterTable();
            if(document.getElementById('myOrdersCountBadge')) document.getElementById('myOrdersCountBadge').style.display = 'none';
            return;
        }

        //  data.sort((a, b) => Number(b.days || 0) - Number(a.days || 0));
        applySequenceSort(ordersData);
        originalMyOrders = [...ordersData];
        currentMyOrders = [...ordersData];
        buildMyOrdersFilterTable();

        if (localDB && !managerOverrideUser) {
            const transaction = localDB.transaction('inbox', 'readwrite');
            const store = transaction.objectStore('inbox');
            store.put({ id: 'latest_tickets', tickets: sanitizeKEPhoneCache(ordersData) });
        }

        renderTickets(currentMyOrders, currentMyOrdersViewMode); // Passed the view mode!
    } catch (err) {
        console.error('Network request failed:', err);
        if (!isManager) loadTicketsFromVault();
    }
}

function renderTickets(tickets, viewMode = 'technician') {
    const container = document.getElementById('ticketContainer');
    container.innerHTML = '';

    // NEW: Update active count badge
    const countBadge = document.getElementById('myOrdersCountBadge');
    if (countBadge) {
        countBadge.textContent = tickets.length;
        countBadge.style.display = tickets.length > 0 ? 'inline-block' : 'none';
    }

    try {
        tickets.forEach((ticket, index) => {
            const card = document.createElement('div');
            card.className = 'ticket-card';
            card.style.setProperty('--ticket-enter-index', Math.min(index, 9));
            
            // --- PHASE 2: RETURN & REDO ORDER CARD STYLING ---
            let returnBadgeHtml = '';
            const returnValStr = ticket.return ? String(ticket.return).toLowerCase() : '';

            if (returnValStr.startsWith('return')) {
                card.style.border = '2px solid #d32f2f'; // Prominent red border
                card.style.backgroundColor = 'rgba(211, 47, 47, 0.05)'; // Faint red background
                returnBadgeHtml = `<div style="background-color: #d32f2f; color: white; text-align: center; font-weight: bold; padding: 4px; border-radius: 4px 4px 0 0; margin: -15px -15px 10px -15px; font-size: 14px;">⚠️ RETURN ORDER / ${ticket.return} ⚠️</div>`;
//=========This code for "Add gold-and-black striped priority badge to ticket card"=========
            } else if (returnValStr.startsWith('redo')) {
                card.style.border = '2px solid #f57c00'; // Yellowish/Orange border
                card.style.backgroundColor = 'rgba(245, 124, 0, 0.05)'; // Faint yellowish background
                returnBadgeHtml = `<div style="background-color: #f57c00; color: white; text-align: center; font-weight: bold; padding: 4px; border-radius: 4px 4px 0 0; margin: -15px -15px 10px -15px; font-size: 14px;">⚠️ REDO ORDER / ${ticket.return} ⚠️</div>`;
            }

            let priorityBadgeHtml = '';
            const isPriorityTicket = ticket.priority === true || ticket.priority === 'true' || ticket.priority === 1;
            if (isPriorityTicket) {
                if (!returnValStr.startsWith('return') && !returnValStr.startsWith('redo')) {
                    card.style.border = '2px solid #fbc02d';
                }
                const pMargin = returnBadgeHtml ? '0 -15px 10px -15px' : '-15px -15px 10px -15px';
                const pRadius = returnBadgeHtml ? '0' : '4px 4px 0 0';
                priorityBadgeHtml = `<div style="background: repeating-linear-gradient(45deg, #fbc02d, #fbc02d 12px, #111 12px, #111 24px); padding: 5px; border-radius: ${pRadius}; margin: ${pMargin}; text-align: center;"><span style="background: #111; color: #fbc02d; padding: 2px 10px; border-radius: 4px; font-weight: 900; font-size: 13px; letter-spacing: 0.5px; display: inline-block; border: 1px solid #fbc02d;">⚡ HIGH PRIORITY — MUST FINISH TODAY (أولوية قصوى) ⚡</span></div>`;
            }
            // ------------------------------------------

            // ARMORED: We use String() to force numbers into text so .replace() never crashes!
            const p1 = renderKEPhoneContact(ticket, 'phone', 'PRIMARY');
            // --- MODIFIED: Remove 'N/A' fallback for secondary phone ---
            const p2 = renderKEPhoneContact(ticket, 'phone_2', 'SECONDARY', '');
            // -----------------------------------------------------------

            // --- NEW: EXTRACT AND FORMAT PARTS FOR THE OUTSIDE CARD ---
            let partsArray = [];
            for (let i = 1; i <= 5; i++) {
                let part = (ticket[`part_${i}`] || '').trim();
                let qty = (ticket[`qty_${i}`] || '').trim();
                if (part && part.toUpperCase() !== 'EMPTY') {
                    partsArray.push(`${part} (x${qty && qty.toUpperCase() !== 'EMPTY' ? qty : '1'})`);
                }
            }
            let partsHtml = partsArray.length > 0 ? `<div style="color: #8e24aa; font-size: 13px; font-weight: bold; margin-top: 8px; padding-top: 5px; border-top: 1px dashed var(--border-color);">🛠️ Parts: ${partsArray.join(', ')}</div>` : '';
            // ----------------------------------------------------------

//=========This code for "Inject priorityBadgeHtml in Driver view card"=========
            // --- PHASE 2: UI RENDERING (DRIVER VS STANDARD) ---
            if (viewMode === 'driver' && typeof getDriverTicketHtml === 'function') {
                card.innerHTML = returnBadgeHtml + priorityBadgeHtml + getCarriedInBadgeHtml(ticket.carried_in_status, false) + getDriverTicketHtml(ticket);
                card.insertAdjacentHTML('beforeend', `<div class="ticket-row"><span>${p1}</span><span>${p2}</span></div>`);
                if (typeof bindDriverTicketEvents === 'function') bindDriverTicketEvents(card, ticket);
            } else {
                let actionButtonsHtml = `<button class="details-btn">Details & Action</button>`;
                
                // --- NEW: Scheduled Date Display ---
                let scheduledDateHtml = '';
                if (ticket.scheduled_date && ticket.scheduled_date.trim() !== '') {
                    scheduledDateHtml = `<div class="ticket-row" style="margin-top: 5px; background: rgba(255, 179, 0, 0.1); padding: 5px; border-left: 3px solid #ffb300; color: #e65100; font-weight: bold;">📅 Scheduled Date تأجيل: ${ticket.scheduled_date}</div>`;
                }
                // -----------------------------------

                let ticketBodyHtml = `
                    <div class="ticket-header">
                        <span>SO: ${ticket.so}</span>
                        <span style="color:#ffb300;">Days: ${ticket.days || 0}</span>
                    </div>
                    <div class="ticket-row"><span>Name: ${ticket.name || 'N/A'}</span> <span>${p1}</span></div>
                    <div class="ticket-row"><span>Date: ${ticket.date || 'N/A'}</span> <span>${p2}</span></div>
                    <div class="ticket-row" style="margin-top: 5px;"><strong>Address:</strong> ${ticket.address || 'N/A'}</div>

                    <!-- --- Model, SN, and I/O on the same flex-wrapped line --- -->
                    <div class="ticket-row" style="display: flex; justify-content: space-between; flex-wrap: wrap; gap: 8px; margin-top: 5px;">
                        <span><strong>Model:</strong> ${ticket.model || 'N/A'}</span> 
                        <span><strong>SN:</strong> ${ticket.serial || 'N/A'}</span>
                        <span><strong>I/O:</strong> <span style="color: #e65100; font-weight: bold;">${ticket.io || 'N/A'}</span></span>
                    </div>
                    <!-- ------------------------------------------------------------------- -->

                    ${scheduledDateHtml}
                    <div class="ticket-row" style="margin-top: 5px;"><strong>Status Comment:</strong> ${ticket.status_comment || 'N/A'}</div>
                    <div class="ticket-row" style="margin-top: 5px;"><strong>Assigned Tech:</strong> <span style="color: #1976d2; font-weight: bold;">${ticket.assigned_tech || 'N/A'}</span></div>
                    ${partsHtml}
                    ${actionButtonsHtml}
                `;
                //=========This code for "Removed stray comment from ticket card HTML template"=========
                
                card.innerHTML = returnBadgeHtml + priorityBadgeHtml + getCarriedInBadgeHtml(ticket.carried_in_status, false) + ticketBodyHtml;
                card.querySelector('.details-btn').addEventListener('click', () => openDetailsModal(ticket, viewMode));
            }
            
            container.appendChild(card);
        });
    } catch (err) {
        console.error("Error building ticket cards:", err);
        alert("CRASH PREVENTED: An error occurred while drawing the tickets: " + err.message);
    }
}

// ==========================================
// --- TECHNICIAN "MY PARTS" MODAL LOGIC ---
// ==========================================
const btnOpenTechParts = document.getElementById('btnOpenTechParts');
const techPartsModal = document.getElementById('techPartsModal');
const closeTechPartsBtn = document.getElementById('closeTechPartsBtn');
const cancelTechPartsBtn = document.getElementById('cancelTechPartsBtn');
const techPartsListContainer = document.getElementById('techPartsListContainer');

if (btnOpenTechParts) {
    btnOpenTechParts.addEventListener('click', async () => {
        // Fallback for offline mode or missing user
        if (!currentUser) return;
        if (!navigator.onLine) {
            alert("You must have an active internet connection to check live inventory.");
            return;
        }
        
        techPartsModal.style.display = 'flex';
        techPartsListContainer.innerHTML = '<div style="text-align:center; padding: 20px; opacity: 0.8;">⏳ Reconciling your inventory...</div>';

        const techName = currentUser.username;

        // 1. Fetch current active orders for this tech to see what they NEED
        const { data: activeOrders } = await supabaseClient
            .from('orders')
            .select('*')
            .eq('status', 'Technician')
            .ilike('assigned_tech', techName);

        let requiredPartsMap = {}; 
        
        if (activeOrders) {
            activeOrders.forEach(order => {
                // Use our global utility function from warehouse.js
                const parts = window.parseRequiredParts(order);
                parts.forEach(p => {
                    if (!requiredPartsMap[p.part_name]) {
                        requiredPartsMap[p.part_name] = { qty: 0, soList: [] };
                    }
                    requiredPartsMap[p.part_name].qty += p.required_qty;
                    requiredPartsMap[p.part_name].soList.push(order.so);
                });
            });
        }

        // 2. Fetch the tech's actual liability from the Warehouse view to see what they HAVE
        const { data: stockData } = await supabaseClient
            .from('inventory_current_stock_view')
            .select('*')
            .eq('tech_id', techName);

        let heldPartsMap = {};
        if (stockData) {
            stockData.forEach(stock => {
                if (!heldPartsMap[stock.part_name]) {
                    heldPartsMap[stock.part_name] = { qty: 0, soList: [] };
                }
                heldPartsMap[stock.part_name].qty += stock.qty_on_hand;
                heldPartsMap[stock.part_name].soList.push(stock.so);
            });
        }

        // 3. Reconcile and build the UI
        let html = '';
        const allPartNames = new Set([...Object.keys(requiredPartsMap), ...Object.keys(heldPartsMap)]);

        if (allPartNames.size === 0) {
            techPartsListContainer.innerHTML = '<div style="text-align:center; padding: 20px; opacity: 0.8;">You currently have no parts assigned or required.</div>';
            return;
        }

        allPartNames.forEach(partName => {
            const req = requiredPartsMap[partName] || { qty: 0, soList: [] };
            const held = heldPartsMap[partName] || { qty: 0, soList: [] };
            
            let statusBadge = '';
            let bgColor = 'var(--bg-color)';
            
            if (held.qty === 0 && req.qty > 0) {
                // Need it but don't have it
                statusBadge = `<span style="color: #d32f2f; font-weight: bold; background: rgba(211, 47, 47, 0.1); padding: 3px 8px; border-radius: 4px;">Pick Up Needed (0 / ${req.qty})</span>`;
            } else if (held.qty < req.qty) {
                // Have some, but not enough
                statusBadge = `<span style="color: #fbc02d; font-weight: bold; background: rgba(251, 192, 45, 0.1); padding: 3px 8px; border-radius: 4px;">Partial (${held.qty} / ${req.qty})</span>`;
            } else if (held.qty >= req.qty && req.qty > 0) {
                // Have exactly what's needed (or more)
                statusBadge = `<span style="color: #2e7d32; font-weight: bold; background: rgba(46, 125, 50, 0.1); padding: 3px 8px; border-radius: 4px;">Ready to Use (${held.qty} / ${req.qty})</span>`;
            } else if (held.qty > 0 && req.qty === 0) {
                // Held but NOT required anymore (Orphaned!)
                statusBadge = `<span style="color: #d32f2f; font-weight: bold; background: rgba(211, 47, 47, 0.1); padding: 3px 8px; border-radius: 4px;">⚠️ Orphaned (${held.qty}) - Return to WH!</span>`;
                bgColor = 'rgba(211, 47, 47, 0.05)';
            }

            // Build clickable links for the SO numbers
            const soLinks = [...new Set([...req.soList, ...held.soList])].map(so => 
                `<a href="#" onclick="window.openWhViewModal('${so}'); return false;" style="color: #1976d2; font-weight: bold; text-decoration: underline;">${so}</a>`
            ).join(', ');

            html += `
                <div style="background: ${bgColor}; border: 1px solid var(--border-color); border-radius: 4px; padding: 12px; display: flex; flex-direction: column; gap: 8px;">
                    <div style="display: flex; justify-content: space-between; align-items: center;">
                        <strong style="font-size: 15px; color: #8e24aa;">⚙️ ${partName}</strong>
                        ${statusBadge}
                    </div>
                    <div style="font-size: 12px; opacity: 0.8;"><strong>Related SOs:</strong> ${soLinks || 'None'}</div>
                </div>
            `;
        });

        techPartsListContainer.innerHTML = html;
    });
}

if (closeTechPartsBtn) closeTechPartsBtn.addEventListener('click', () => techPartsModal.style.display = 'none');
if (cancelTechPartsBtn) cancelTechPartsBtn.addEventListener('click', () => techPartsModal.style.display = 'none');

// ==========================================
// --- PHASE 2: DAILY ROUTE PLANNER LOGIC ---
// ==========================================
const btnOpenRoutePlanner = document.getElementById('btnOpenRoutePlanner');
const routePlannerModal = document.getElementById('routePlannerModal');
const routePlannerListContainer = document.getElementById('routePlannerListContainer');

if (btnOpenRoutePlanner) {
    btnOpenRoutePlanner.addEventListener('click', () => {
        if (!currentMyOrders || currentMyOrders.length === 0) {
            alert("No active orders found to plan.");
            return;
        }
        
        routePlannerListContainer.innerHTML = '';
        
        // Build the isolated UI list focusing strictly on Name, Rout, and Address
        currentMyOrders.forEach(order => {
            const item = document.createElement('div');
            item.style.cssText = "display: flex; align-items: center; justify-content: space-between; background: var(--card-bg); border: 1px solid var(--border-color); padding: 10px; border-radius: 4px; gap: 10px;";
            
            item.innerHTML = `
                <div style="flex-grow: 1; font-size: 13px;">
                    <strong style="color: #1976d2;">SO: ${order.so}</strong> - ${order.name || 'N/A'}<br>
                    <span style="opacity: 0.8;"><strong>Rout:</strong> ${order.rout || 'N/A'} | <strong>Address:</strong> ${order.address || 'N/A'}</span>
                </div>
                <div>
                    <input type="number" class="route-seq-input" data-so="${order.so}" data-orig-seq="${order.visit_sequence ?? ''}" value="${order.visit_sequence || ''}" placeholder="#" style="width: 60px; padding: 8px; text-align: center; border: 1px solid var(--border-color); border-radius: 4px; background: var(--bg-color); color: var(--text-color);">
                </div>
            `;
            routePlannerListContainer.appendChild(item);
        });
        
        routePlannerModal.style.display = 'flex';
    });
}

document.getElementById('closeRoutePlannerBtn')?.addEventListener('click', () => routePlannerModal.style.display = 'none');
document.getElementById('cancelRoutePlannerBtn')?.addEventListener('click', () => routePlannerModal.style.display = 'none');

document.getElementById('saveRoutePlannerBtn')?.addEventListener('click', async () => {
    const inputs = document.querySelectorAll('.route-seq-input');
    const updates = [];
    let hasDuplicates = false;
    const usedNumbers = new Set();

    // Data Aggregation & Duplicate Validation
    inputs.forEach(input => {
        const val = input.value.trim();
        if (val) {
            if (usedNumbers.has(val)) {
                hasDuplicates = true;
            }
            usedNumbers.add(val);
        }
        
        // Only push rows whose sequence value actually changed
        const origVal = String(input.dataset.origSeq ?? '').trim();
        if (val !== origVal) {
            updates.push({
                so: input.dataset.so,
                visit_sequence: val ? Number(val) : null
            });
        }
    });

    if (hasDuplicates) {
        alert("Error: Sequence numbers must be strictly unique. Please fix any duplicate numbers before saving.");
        return;
    }

    if (updates.length === 0) {
        routePlannerModal.style.display = 'none';
        return;
    }

    const saveBtn = document.getElementById('saveRoutePlannerBtn');
    saveBtn.disabled = true;
    saveBtn.textContent = 'Saving...';

    // Execute bulk update safely using isolated update promises to avoid full-row overwrites
    const updatePromises = updates.map(update => 
        supabaseClient.from('orders').update({ visit_sequence: update.visit_sequence }).eq('so', update.so)
    );
    
    const results = await Promise.all(updatePromises);
    const failed = results.find(r => r && r.error);
    
    saveBtn.disabled = false;
    saveBtn.textContent = '💾 Save Sequence';
    if (failed) {
        alert("Error saving route sequence: " + failed.error.message);
        return;
    }
    routePlannerModal.style.display = 'none';
    
    // Globally reload the tickets. The manager override dropdown value is passed to ensure it reloads the correct target.
    const managerSelect = document.getElementById('managerUserSelect');
    loadActiveTickets(managerSelect && managerSelect.value !== '' ? managerSelect.value : null);
});
// ==========================================
