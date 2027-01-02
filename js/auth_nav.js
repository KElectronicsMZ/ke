// ==========================================
// --- AUTH, SESSION, ALARMS & NAVIGATION ---
// ==========================================

// --- 4.4 REALTIME BACK OFFICE ALARM ENGINE ---
let backOfficeChannel = null;
let unreadAlarmCount = 0; // Tracks new tickets during this session

function showAlarmToast(soNumber, techName = 'Unknown') {
    let container = document.getElementById('alarmToastContainer');
    if (!container) {
        container = document.createElement('div');
        container.id = 'alarmToastContainer';
        container.style.cssText = 'position: fixed; bottom: 20px; right: 20px; z-index: 10000; display: flex; flex-direction: column; gap: 10px;';
        document.body.appendChild(container);
    }

    const toast = document.createElement('div');
    toast.style.cssText = 'background: #d32f2f; color: white; padding: 15px 20px; border-radius: 5px; box-shadow: 0 4px 8px rgba(0,0,0,0.4); font-weight: bold; cursor: pointer; display: flex; justify-content: space-between; align-items: center; min-width: 260px; border-left: 5px solid #ffeb3b;';
    toast.innerHTML = `<span>🚨 New Back Office Ticket: <br>SO <strong>${soNumber}</strong> <span style="font-size: 13px; font-weight: normal; opacity: 0.9;">(By: ${techName})</span></span><span style="font-size: 20px; margin-left: 15px;">&times;</span>`;

    // --- PHASE 3.5: CLICK TO OPEN TICKET ---
    toast.addEventListener('click', async () => {
        toast.remove();
        
        // 1. Navigate to My Orders page visually
        document.querySelectorAll('.page.active').forEach(p => p.classList.remove('active'));
        const techPage = document.getElementById('techPage');
        if (techPage) techPage.classList.add('active');
        
        // 2. Fetch the specific ticket from the database
        if (typeof showGlobalLoader === 'function') showGlobalLoader("Opening Ticket...");
        const { data, error } = await supabaseClient.from('orders').select('*').eq('so', soNumber).single();
        if (typeof hideGlobalLoader === 'function') hideGlobalLoader();
        
        // 3. Open the Coordinator Modal
        if (data && !error) {
            if (typeof openDetailsModal === 'function') openDetailsModal(data, 'coordinator', { skipRefresh: true });
        } else {
            alert("Could not load ticket details. It may have been reassigned.");
        }
    });

    // Auto-remove after 15 seconds to prevent screen clutter
    setTimeout(() => { if(toast.parentElement) toast.remove(); }, 15000);

    container.appendChild(toast);
}

function initializeBackOfficeAlarm(userRole) {
    if (!userRole) return;
    const roleStr = userRole.toLowerCase();
    
    // Strict Gate: Only initialize WebSockets for authorized roles
    if (!roleStr.includes('coordinator') && !roleStr.includes('manager') && !roleStr.includes('admin')) {
        return;
    }

    // --- PHASE 3.5: INJECT NOTIFICATION BELL ---
    let bellContainer = document.getElementById('alarmBellContainer');
    if (!bellContainer) {
        const leftSideBar = document.getElementById('bannerLeftSide');
        if (leftSideBar) {
            bellContainer = document.createElement('div');
            bellContainer.id = 'alarmBellContainer';
            bellContainer.style.cssText = 'position: relative; cursor: pointer; display: flex; align-items: center;';
            bellContainer.innerHTML = `
                <span style="font-size: 18px;" title="New Back Office Tickets">🔔</span>
                <span id="alarmBellBadge" style="display: none; position: absolute; top: -5px; right: -8px; background: #d32f2f; color: white; border-radius: 50%; padding: 2px 6px; font-size: 10px; font-weight: bold;">0</span>
            `;
            
            // Click Bell to clear count and view queue
            bellContainer.addEventListener('click', () => {
                unreadAlarmCount = 0;
                document.getElementById('alarmBellBadge').style.display = 'none';
                
                document.querySelectorAll('.page.active').forEach(p => p.classList.remove('active'));
                const techPage = document.getElementById('techPage');
                if (techPage) techPage.classList.add('active');
                
                if (typeof loadActiveTickets === 'function') loadActiveTickets();
            });
            
            // Insert it directly into the left sidebar next to the version
            leftSideBar.appendChild(bellContainer);
        }
    }

    // Prevent duplicate zombie subscriptions
    if (backOfficeChannel) {
        supabaseClient.removeChannel(backOfficeChannel);
    }

    // Track SOs already alerted in this session so lock/priority updates don't ring falsely (DB-11)
    const alertedBackOfficeSos = new Set();

    backOfficeChannel = supabaseClient
        .channel('back-office-alerts')
        .on(
            'postgres_changes',
            {
                event: 'UPDATE',
                schema: 'public',
                table: 'orders',
                filter: 'status=eq.back_office' // Cost-Optimization restored since RLS was the blocker
            },
            (payload) => {
                // Defensive Check: Ensure it wasn't ALREADY in the back office pool
                if (payload.old && payload.old.status === 'back_office') return;
                const soKey = payload.new && payload.new.so ? String(payload.new.so) : '';
                if (soKey && alertedBackOfficeSos.has(soKey)) return;
                if (soKey) alertedBackOfficeSos.add(soKey);
                
                // --- PHASE 3.5: INCREMENT BELL BADGE ---
                unreadAlarmCount++;
                const badge = document.getElementById('alarmBellBadge');
                if (badge) {
                    badge.textContent = unreadAlarmCount;
                    badge.style.display = 'block';
                }
                
                // --- PHASE 6: PASS TECHNICIAN NAME TO TOAST ---
                showAlarmToast(payload.new.so, payload.new.assigned_tech);
            }
        )
        .subscribe();
}

// --- 4.5 SESSION MANAGEMENT (AUTO-LOGIN) ---
const SESSION_DURATION_MS = 6 * 60 * 60 * 1000; // 6 hours in milliseconds

async function checkExistingSession() {
    const savedSession = localStorage.getItem('ke_user_session');
    
    if (savedSession) {
        const sessionData = JSON.parse(savedSession);
        const now = Date.now();

        // Check if the session is younger than 6 hours
        if (now - sessionData.timestamp < SESSION_DURATION_MS) {
            // Verify real Supabase Auth session when online
            if (navigator.onLine) {
                try {
                    const { data: sessData } = await supabaseClient.auth.getSession();
                    if (!sessData || !sessData.session) {
                        localStorage.removeItem('ke_user_session');
                        return;
                    }
                } catch {
                    // Fail open only if Auth endpoint is temporarily unreachable
                }
            }
            const safeCachedUser = { ...(sessionData.user || {}) };
            delete safeCachedUser.password;
            currentUser = safeCachedUser; // Restore the user without keeping plaintext password in localStorage
            scrubKEPhoneCache();
            // Show top banner
            document.getElementById('bannerUsername').textContent = currentUser.username;
            document.getElementById('bannerRole').textContent = currentUser.role;
            displaySystemVersion(); // Auto-fetches from sw.js
            document.getElementById('globalUserBanner').style.display = 'block';
            
            // --- RESTORE COLUMN PREFERENCES ON AUTO-LOGIN ---
//=========This code for "Auto-reconcile new columns in activeColumns on auto-login"=========
            const savedOrder = localStorage.getItem('sys_order_' + currentUser.username);
            if (savedOrder) {
                activeColumns = JSON.parse(savedOrder);
                ALL_COLUMNS.forEach(c => {
                    if (!activeColumns.includes(c)) activeColumns.push(c);
                });
            } else {
                activeColumns = [...ALL_COLUMNS]; 
            }

            const savedHidden = localStorage.getItem('hiddenColumns_' + currentUser.username);
            if (savedHidden) {
                hiddenColumns = JSON.parse(savedHidden);
                activeColumns = activeColumns.filter(col => !hiddenColumns.includes(col));
            } else {
                hiddenColumns = [];
            }
            // ------------------------------------------------
            applyRoleBasedMenuVisibility(); //This lines make the buttons invisible for the user if they aren't allowed to see them when they refresh the page
            if (window.GspnWorkerUI && typeof window.GspnWorkerUI.refreshPermissions === 'function') window.GspnWorkerUI.refreshPermissions();
            
            // --- PHASE 3: START ALARM ON AUTO-LOGIN ---
            initializeBackOfficeAlarm(currentUser.role);
            if (typeof window.initTelephonyRealtime === 'function') {
                window.initTelephonyRealtime(currentUser.username, currentUser.role);
            }
            if (typeof window.refreshActiveCallStatus === 'function') window.refreshActiveCallStatus();
            
            // Hide the login screen and show the HUB menu
            loginPage.classList.remove('active');
            menuPage.classList.add('active');

            // Deep-link support: open View-Only Order Modal when launched with ?view_so=<SO>
            try {
                const params = new URLSearchParams(window.location.search);
                const viewSo = (params.get('view_so') || '').trim();
                if (viewSo) {
                    const cleanUrl = window.location.pathname + window.location.hash;
                    window.history.replaceState({}, document.title, cleanUrl);
                    setTimeout(() => {
                        const hubType = document.getElementById('hubSearchType');
                        const hubInput = document.getElementById('hubSearchSoInput');
                        const hubBtn = document.getElementById('btnHubSearchOrder');
                        if (hubType) hubType.value = 'so';
                        if (hubInput) hubInput.value = viewSo;
                        if (hubBtn) hubBtn.click();
                    }, 180);
                }
            } catch (_e) {}
            console.log("Session restored automatically.");
        } else {
            // The 6 hours are up! Wipe the old session.
            localStorage.removeItem('ke_user_session');
            console.log("Session expired. Login required.");
        }
    }
}

// Run this check the exact second the app finishes loading
window.addEventListener('DOMContentLoaded', checkExistingSession);


// --- 5. AUTHENTICATION & NAVIGATION FLOW ---
let tempUserSetup = null; // Remembers who is setting their password

document.getElementById('loginOkBtn').addEventListener('click', async () => {
    const rawUserIn = document.getElementById('usernameInput').value.trim();
    const passIn = document.getElementById('passwordInput').value.trim();

    if (!rawUserIn) {
        alert("Please enter your username, display name, or email.");
        return;
    }
    if (!passIn) {
        alert("Please enter your password.");
        return;
    }

    // 1. RESOLVE IDENTIFIER: Support username, display_name, or email (case-insensitive)
    let resolvedUsername = rawUserIn;
    let loginEmail = rawUserIn.includes('@')
        ? rawUserIn.toLowerCase()
        : `${rawUserIn.toLowerCase()}@kesystem.com`;

    try {
        const { data: resolvedRows, error: resolveError } = await supabaseClient
            .rpc('resolve_login_identifier', { p_identifier: rawUserIn });

        if (!resolveError && Array.isArray(resolvedRows)) {
            if (resolvedRows.length === 0) {
                alert("Incorrect username, display name, email, or password.");
                return;
            }
            const match = resolvedRows[0];
            if (match.is_ambiguous) {
                alert("Multiple accounts share this display name. Please sign in using your username or email.");
                return;
            }
            if (match.login_email) loginEmail = match.login_email;
            if (match.username) resolvedUsername = match.username;
        }
    } catch (err) {
        console.warn("Login identifier resolver fallback used:", err);
    }

    // 2. SECURE AUTHENTICATION: Check the Supabase Vault directly
    const { data: authData, error: authError } = await supabaseClient.auth.signInWithPassword({
        email: loginEmail,
        password: passIn
    });

    if (authError || !authData.user) {
        alert("Incorrect username, display name, email, or password.");
        return;
    }

    // 3. FETCH PROFILE: Grab their role from the table using resolved username (.ilike)
    const { data: profileData, error: profileError } = await supabaseClient
        .from('profiles')
        .select('*')
        .ilike('username', resolvedUsername)
        .single();

    if (profileError || !profileData) {
        alert("Authentication successful, but profile data is missing from the database.");
        return;
    }

    // 4. NEW PASSWORD ROUTING (Checks if the user needs to set a permanent password)
    if (!profileData.password || profileData.password.trim() === '') {
        tempUserSetup = profileData;
        document.getElementById('loginPage').classList.remove('active');
        document.getElementById('newPasswordPage').classList.add('active');
        return;
    }

    // 5. SUCCESS: Run the normal login sequence
    executeLoginSequence(profileData);
});

// We bundle the login success actions into a reusable function
function executeLoginSequence(userData) {
    currentUser = userData;
    scrubKEPhoneCache();

    document.getElementById('bannerUsername').textContent = currentUser.username;
    document.getElementById('bannerRole').textContent = currentUser.role;
    displaySystemVersion(); // Auto-fetches from sw.js
    document.getElementById('globalUserBanner').style.display = 'block';
    
    // Strip password before storing session in browser localStorage (DB profiles.password remains untouched for admin lookup)
    const safeUserForStorage = { ...currentUser };
    delete safeUserForStorage.password;
    const sessionPayload = { user: safeUserForStorage, timestamp: Date.now() };
    localStorage.setItem('ke_user_session', JSON.stringify(sessionPayload));

//=========This code for "Auto-reconcile new columns in activeColumns on manual login"=========
    const savedOrder = localStorage.getItem('sys_order_' + currentUser.username);
    if (savedOrder) {
        activeColumns = JSON.parse(savedOrder);
        ALL_COLUMNS.forEach(c => {
            if (!activeColumns.includes(c)) activeColumns.push(c);
        });
    } else activeColumns = [...ALL_COLUMNS];

    const savedHidden = localStorage.getItem('hiddenColumns_' + currentUser.username);
    if (savedHidden) {
        hiddenColumns = JSON.parse(savedHidden);
        activeColumns = activeColumns.filter(col => !hiddenColumns.includes(col));
    } else hiddenColumns = [];

    applyRoleBasedMenuVisibility();
    if (window.GspnWorkerUI && typeof window.GspnWorkerUI.refreshPermissions === 'function') window.GspnWorkerUI.refreshPermissions();
    
    // --- PHASE 3: START ALARM ON STANDARD LOGIN ---
    initializeBackOfficeAlarm(currentUser.role);
    if (typeof window.initTelephonyRealtime === 'function') {
        window.initTelephonyRealtime(currentUser.username, currentUser.role);
    }
    if (typeof window.refreshActiveCallStatus === 'function') window.refreshActiveCallStatus();
    
    document.getElementById('loginPage').classList.remove('active');
    document.getElementById('newPasswordPage').classList.remove('active');
    document.getElementById('menuPage').classList.add('active');
}

// --- NEW PASSWORD SUBMISSION LOGIC ---
document.getElementById('saveNewPassBtn').addEventListener('click', async () => {
    const pass1 = document.getElementById('newPassInput').value.trim();
    const pass2 = document.getElementById('confirmPassInput').value.trim();

    if (!pass1 || !pass2) {
        alert("Please fill out both fields.");
        return;
    }
    if (pass1 !== pass2) {
        alert("Passwords do not match!");
        return;
    }

    // 1. Push the new password to the Secure Auth Vault
    const { error: vaultError } = await supabaseClient.auth.updateUser({
        password: pass1
    });

    if (vaultError) {
        alert("Failed to secure password in Vault: " + vaultError.message);
        return;
    }

    // 2. Keep the profiles table in sync
    const { error } = await supabaseClient
        .from('profiles')
        .update({ password: pass1 })
        .eq('username', tempUserSetup.username);

    if (error) {
        alert("Failed to save password to profile: " + error.message);
        return;
    }

    alert("Password set successfully! Logging you in...");
    
    // Update the temporary memory and push them to the HUB
    tempUserSetup.password = pass1;
    document.getElementById('newPassInput').value = '';
    document.getElementById('confirmPassInput').value = '';
    
    executeLoginSequence(tempUserSetup);
});

document.getElementById('cancelNewPassBtn').addEventListener('click', () => {
    document.getElementById('newPassInput').value = '';
    document.getElementById('confirmPassInput').value = '';
    document.getElementById('newPasswordPage').classList.remove('active');
    document.getElementById('loginPage').classList.add('active');
});

document.getElementById('loginCancelBtn').addEventListener('click', () => {
    document.getElementById('usernameInput').value = '';
    document.getElementById('passwordInput').value = '';
});

// ---ALLOW 'ENTER' KEY TO LOGIN ---

// Listen to the username input box for any key presses
document.getElementById('usernameInput').addEventListener('keydown', (e) => {
    // If the key pressed was exactly 'Enter'
    if (e.key === 'Enter') {
        // Prevent default browser behaviors just to be safe
        e.preventDefault();
        // Force the code to "click" the Login OK button automatically
        document.getElementById('loginOkBtn').click();
    }
});

// Do the exact same thing for the password input box
document.getElementById('passwordInput').addEventListener('keydown', (e) => {
    // If the key pressed was exactly 'Enter'
    if (e.key === 'Enter') {
        e.preventDefault();
        // Force the code to "click" the Login OK button automatically
        document.getElementById('loginOkBtn').click();
    }
});
// -------------------------------------- ---


document.getElementById('menuCancelBtn').addEventListener('click', async () => {
    document.getElementById('globalUserBanner').style.display = 'none'; //hide the banner on logout
    // --- DESTROY SESSION TICKET & SUPABASE AUTH TOKEN ---
    localStorage.removeItem('ke_user_session');
    try {
        await supabaseClient.auth.signOut();
    } catch (e) {
        console.warn('Supabase signOut warning:', e);
    }

    // --- PHASE 3: DESTROY WEBSOCKET CONNECTION ---
    if (backOfficeChannel) {
        supabaseClient.removeChannel(backOfficeChannel);
        backOfficeChannel = null;
    }

    hiddenColumns = [];
    activeColumns = [...ALL_COLUMNS];
    currentUser = null;
    if (typeof window.resetTelephonySession === 'function') window.resetTelephonySession();
    menuPage.classList.remove('active');
    loginPage.classList.add('active');
    document.getElementById('usernameInput').value = '';
    document.getElementById('passwordInput').value = '';
});

// --- ROLE-BASED MENU VISIBILITY ENGINE ---
async function applyRoleBasedMenuVisibility() {
    if (!currentUser) return;

    const userRole = currentUser.role ? currentUser.role.toLowerCase().trim() : '';

    // 1. Grab all menu buttons by their IDs
    const btnMyOrders = document.getElementById('btnMyOrders');
    const btnMonitor = document.getElementById('btnMonitor');
    const btnBonuses = document.getElementById('btnBonuses');
    const btnAssignation = document.getElementById('btnAssignation');
    const btnSystem = document.getElementById('btnSystem');
    const btnCallCenter = document.getElementById('btnCallCenter');
    const btnSettings = document.getElementById('btnSettings');
    const btnWarehouse = document.getElementById('btnWarehouse');
    const btnTracking = document.getElementById('btnTracking');
    const btnTrackingMX = document.getElementById('btnTrackingMX');
    const btnMyTeam = document.getElementById('btnMyTeam');
    const btnFleetManager = document.getElementById('btnFleetManager');
    const btnAccounting = document.getElementById('btnAccounting');
    const btnHR = document.getElementById('btnHR');

    // 2. Hide EVERYTHING by default to be safe
    if (btnMyOrders) btnMyOrders.style.display = 'none';
    if (btnMonitor) btnMonitor.style.display = 'none';
    if (btnBonuses) btnBonuses.style.display = 'none';
    if (btnAssignation) btnAssignation.style.display = 'none';
    if (btnSystem) btnSystem.style.display = 'none';
    if (btnCallCenter) btnCallCenter.style.display = 'none';
    if (btnSettings) btnSettings.style.display = 'none';
    if (btnWarehouse) btnWarehouse.style.display = 'none';
    if (btnTracking) btnTracking.style.display = 'none';
    if (btnTrackingMX) btnTrackingMX.style.display = 'none';
    if (btnMyTeam) btnMyTeam.style.display = 'none';
    if (btnFleetManager) btnFleetManager.style.display = 'none';
    if (btnAccounting) btnAccounting.style.display = 'none';
    // HR & Leave is visible to every signed-in employee so they can check balance & submit requests
    if (btnHR) btnHR.style.display = 'flex';

    // Show Accounting strictly from per-person wallet_permissions (or admin)
    const isAdminUser = userRole.includes('admin');
    let canOpenAccounting = isAdminUser || Boolean(currentUser?.wallet_permissions?.can_open_accounting);
    if (!canOpenAccounting && currentUser?.username) {
        try {
            const { data: wpRow } = await supabaseClient
                .from('profiles')
                .select('wallet_permissions')
                .eq('username', currentUser.username)
                .maybeSingle();
            if (wpRow && wpRow.wallet_permissions) {
                currentUser.wallet_permissions = wpRow.wallet_permissions;
                canOpenAccounting = Boolean(wpRow.wallet_permissions.can_open_accounting);
            }
        } catch {
            // Keep default-deny on lookup error
        }
    }
    if (btnAccounting && canOpenAccounting) btnAccounting.style.display = 'flex';
    if (typeof window.refreshMyWalletBadge === 'function') window.refreshMyWalletBadge();

    // 3. Support comma-separated composite roles (e.g. "technician, supervisor") by OR-combining permissions
    const roleParts = userRole.split(',').map(r => r.trim()).filter(Boolean);
    const { data: permRows, error } = await supabaseClient
        .from('role_permissions')
        .select('*')
        .in('role', roleParts);

    if (error || !Array.isArray(permRows) || permRows.length === 0) {
        console.error("Could not load permissions for role:", userRole);
        return; // If they have no permissions mapped, they stay safely hidden
    }

    const perms = {};
    permRows.forEach(row => {
        Object.keys(row || {}).forEach(k => {
            if (typeof row[k] === 'boolean') {
                perms[k] = Boolean(perms[k] || row[k]);
            }
        });
    });

    // 4. Show buttons based EXACTLY on what the database says
    if (btnMyOrders && perms.can_view_my_orders) btnMyOrders.style.display = 'flex';
    if (btnMonitor && perms.can_view_monitor) btnMonitor.style.display = 'flex';
    if (btnBonuses && perms.can_view_bonuses) btnBonuses.style.display = 'flex';
    if (btnAssignation && perms.can_view_assignation) btnAssignation.style.display = 'flex';
    if (btnSystem && perms.can_view_system) btnSystem.style.display = 'flex';
    if (btnCallCenter && perms.can_view_call_center) btnCallCenter.style.display = 'flex';
    if (btnSettings && perms.can_view_settings) btnSettings.style.display = 'block';
    if (btnWarehouse && perms.can_view_warehouse) btnWarehouse.style.display = 'flex';
    if (btnTracking && perms.can_view_tracking) btnTracking.style.display = 'flex';
    if (btnTrackingMX && (perms.can_view_tracking_mx || isAdminUser)) btnTrackingMX.style.display = 'flex';
    
    // --- PHASE 3: DATABASE-DRIVEN VISIBILITY ---
    if (btnMyTeam && perms.can_view_my_team) btnMyTeam.style.display = 'flex';
    if (btnFleetManager && perms.can_view_fleet) btnFleetManager.style.display = 'flex';

    // Animate only the buttons this role can see, after permissions are applied.
    animateHubMenuButtons();
    
}
// ---------------------------------------------------

function animateHubMenuButtons() {
    const menuGrid = menuPage?.querySelector('.menu-grid');
    if (!menuGrid || !menuPage.classList.contains('active')) return;

    const menuButtons = Array.from(menuGrid.querySelectorAll('.menu-btn'));
    const visibleButtons = menuButtons.filter(button => getComputedStyle(button).display !== 'none');

    menuButtons.forEach(button => {
        button.style.removeProperty('--hub-enter-index');
        button.classList.remove('hub-center-last');
    });
    if (visibleButtons.length === 0) return;

    visibleButtons.forEach((button, index) => {
        button.style.setProperty('--hub-enter-index', index);
    });

    const columnCount = getComputedStyle(menuGrid).gridTemplateColumns.trim().split(/\s+/).length || 3;
    if (visibleButtons.length > columnCount && visibleButtons.length % columnCount === 1) {
        visibleButtons[visibleButtons.length - 1].classList.add('hub-center-last');
    }

    // Removing and re-adding the class restarts the entrance on every hub visit.
    menuGrid.classList.remove('hub-enter');
    void menuGrid.offsetWidth;
    menuGrid.classList.add('hub-enter');
}

// Subpages return to the hub by adding its active class; replay the entrance then.
if (menuPage) {
    const hubPageObserver = new MutationObserver(() => {
        if (menuPage.classList.contains('active')) animateHubMenuButtons();
    });
    hubPageObserver.observe(menuPage, { attributes: true, attributeFilter: ['class'] });
}

// --- SETTINGS PAGE NAVIGATION ---
const settingsPage = document.getElementById('settingsPage');

document.getElementById('btnSettings').addEventListener('click', () => {
    // 1. Turn off ANY page that is currently visible
    document.querySelectorAll('.page.active').forEach(page => {
        page.classList.remove('active');
    });
    
    // 2. Turn on the Settings page
    settingsPage.classList.add('active');
});

document.getElementById('settingsHubBtn').addEventListener('click', () => {
    settingsPage.classList.remove('active');
    menuPage.classList.add('active');
});


// --- TECH PAGE (MY ORDERS) NAVIGATION ---
const techPage = document.getElementById('techPage');

document.getElementById('btnMyOrders').addEventListener('click', () => {
    // 1. Hide the main menu and show the technician page
    menuPage.classList.remove('active');
    techPage.classList.add('active');

    // ---Reset Manager Dropdown State ---
    const managerSelect = document.getElementById('managerUserSelect');
    if (managerSelect) {
        managerSelect.value = '';
    }
    // -----------------------------------------
    
    // 2. Trigger the fetch logic to load their active tickets
    loadActiveTickets();
});

// Wire up the Logout/Back button inside the Tech Page
document.getElementById('techHubBtn').addEventListener('click', () => {

    // ---Garbage (unwanted records or tables saved to the browser) Collection ---
    originalMyOrders = [];
    currentMyOrders = [];
    const ticketContainer = document.getElementById('ticketContainer');
    if (ticketContainer) ticketContainer.innerHTML = '';
    const countBadge = document.getElementById('myOrdersCountBadge');
    if (countBadge) countBadge.style.display = 'none';
    // -------------------------------


    // Go back to the HUB menu
    techPage.classList.remove('active');
    menuPage.classList.add('active');
});

// ---HUB SEARCH ORDER LOGIC ---
document.getElementById('hubSearchType')?.addEventListener('change', (e) => {
    const inp = document.getElementById('hubSearchSoInput');
    if (inp) {
        inp.placeholder = e.target.value === 'phone' ? 'Enter Phone (+2... or 0...)' : 'Enter SO Number...';
    }
});

document.getElementById('btnHubSearchOrder').addEventListener('click', async () => {
    const searchType = document.getElementById('hubSearchType')?.value || 'so';
    const rawSearch = document.getElementById('hubSearchSoInput').value.trim();
    if (searchType === 'phone') {
        if (!rawSearch) {
            alert("Please enter a phone number to search.");
            return;
        }
        const cleanPhone = rawSearch.replace(/\s+/g, '');
        if (!cleanPhone.startsWith('+2') && !cleanPhone.startsWith('0')) {
            alert("Phone number must start with +2 or 0.");
            return;
        }
        await window.searchOrdersByPhone([rawSearch]);
        return;
    }
    const searchInput = document.getElementById('hubSearchSoInput').value.trim();
    if (!searchInput) {
        alert("Please enter an SO number to search.");
        return;
    }

    showGlobalLoader("Locating Order...");

    // 1. Try to find the order in the live edits or main memory first
    let foundOrder = null;
    if (typeof editedOrders !== 'undefined' && editedOrders[searchInput]) {
        foundOrder = editedOrders[searchInput];
    } else if (typeof databaseOrders !== 'undefined' && databaseOrders.length > 0) {
        foundOrder = databaseOrders.find(o => String(o.so) === searchInput);
    }

    // 2. If it's not in memory, ask the database directly
    if (!foundOrder) {
        const { data, error } = await supabaseClient
            .from('orders')
            .select('*')
            .eq('so', searchInput)
            .single();
        
        if (data && !error) {
            foundOrder = data;
        }
    }

    hideGlobalLoader();

    // 3. Display the result
    if (foundOrder) {
        openViewOnlyModal(foundOrder);
        // Clear the input box so it's ready for the next search
        document.getElementById('hubSearchSoInput').value = ''; 
    } else {
        alert(`Order with SO: ${searchInput} does not exist in the system.`);
    }
});

// ALLOW 'ENTER' KEY TO SEARCH FROM THE HUB
document.getElementById('hubSearchSoInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
        e.preventDefault(); 
        document.getElementById('btnHubSearchOrder').click();
    }
});

window.expandPhoneVariants = function(rawPhones) {
    const variants = new Set();
    (rawPhones || []).forEach(p => {
        if (!p) return;
        const trimmed = String(p).trim();
        if (!trimmed) return;
        variants.add(trimmed);
        const noSpace = trimmed.replace(/\s+/g, '');
        if (!noSpace) return;
        variants.add(noSpace);
        if (noSpace.startsWith('+20')) {
            variants.add(noSpace.slice(2)); // 010...
        } else if (noSpace.startsWith('+2')) {
            variants.add(noSpace.slice(2)); // 0...
        } else if (noSpace.startsWith('0')) {
            variants.add('+2' + noSpace);  // +2010...
        }
    });
    return Array.from(variants);
};

window.searchOrdersByPhone = async function(rawPhones, options = {}) {
    const phones = window.expandPhoneVariants(rawPhones);
    if (phones.length === 0) {
        alert("No phone numbers provided.");
        return;
    }

    if (!navigator.onLine) {
        alert("You must be online to search orders by phone.");
        return;
    }

    if (typeof showGlobalLoader === 'function') showGlobalLoader("Searching customer orders...");

    const quoted = phones.map(p => `"${p.replace(/"/g, '')}"`).join(',');
    const orFilter = `phone.in.(${quoted}),phone_2.in.(${quoted}),phone_3.in.(${quoted})`;

    const { data, error } = await supabaseClient
        .from('orders')
        .select('*')
        .or(orFilter);

    if (typeof hideGlobalLoader === 'function') hideGlobalLoader();

    if (error) {
        alert("Failed to fetch customer orders: " + error.message);
        return;
    }

    const orders = data || [];
    const modal = document.getElementById('metricDetailsModal');
    const listContainer = document.getElementById('metricModalList');
    const displayPhones = [...new Set((rawPhones || []).map(p => String(p || '').trim()).filter(Boolean))];
    document.getElementById('metricModalTitle').textContent = options.title || `Orders for Phone: ${displayPhones.join(' | ')}`;
    document.getElementById('metricModalSubtitle').textContent = `Phones: ${displayPhones.join(' | ')} — ${orders.length} order(s) found`;
    listContainer.innerHTML = '';

    if (orders.length === 0) {
        listContainer.innerHTML = '<p style="opacity: 0.7;">No orders found for these phone numbers.</p>';
    } else {
        orders.forEach((ord, idx) => {
            const isCurrent = options.currentSo && String(ord.so) === String(options.currentSo);
            const currentBadge = isCurrent
                ? `<span style="background: #1976d2; color: white; font-size: 10px; padding: 2px 6px; border-radius: 4px; margin-left: 8px;">Current</span>`
                : '';
            const card = document.createElement('div');
            card.className = 'metric-card';
            card.innerHTML = `
                <div class="metric-so-link" style="cursor: pointer; display: flex; align-items: center; justify-content: space-between;">
                    <div><span style="color: #1976d2; font-weight: bold; margin-right: 5px;">#${idx + 1}</span> SO: ${ord.so} ${currentBadge}</div>
                    <span style="font-size: 12px; opacity: 0.8;">${ord.status || 'N/A'}</span>
                </div>
                <div style="font-size: 12px; margin-top: 4px;">
                    <strong>Name:</strong> ${ord.name || 'N/A'} | <strong>Date:</strong> ${ord.date || 'N/A'} | <strong>Model:</strong> ${ord.model || 'N/A'} | <strong>Tech:</strong> ${ord.assigned_tech || 'N/A'}
                </div>
            `;
            card.querySelector('.metric-so-link').addEventListener('click', () => {
                modal.style.display = 'none';
                if (typeof openViewOnlyModal === 'function') openViewOnlyModal(ord);
            });
            listContainer.appendChild(card);
        });
    }

    modal.style.zIndex = '1200';
    modal.style.display = 'flex';
};

// --- FLEET MANAGER NAVIGATION ---
const fleetManagerPage = document.getElementById('fleetManagerPage');

document.getElementById('btnFleetManager').addEventListener('click', () => {
    menuPage.classList.remove('active');
    fleetManagerPage.classList.add('active');
    
    // We will call the initialization function from drivers_fleet.js here later
    if (typeof initializeFleetManager === 'function') {
        initializeFleetManager();
    }
});

document.getElementById('fleetHubBtn').addEventListener('click', () => {
    fleetManagerPage.classList.remove('active');
    menuPage.classList.add('active');
});
