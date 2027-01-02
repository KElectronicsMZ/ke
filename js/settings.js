// ==========================================
// --- SETTINGS MANAGEMENT MODULE ---
// ==========================================

(function() {
    // 1. Grab HTML elements
    const saveButton = document.getElementById('save-settings-btn');
    const newOrdersBox = document.getElementById('trigger-new-orders');
    const qaCompleteBox = document.getElementById('trigger-qa-complete');
    const dispatchLiveBox = document.getElementById('trigger-dispatch-live');
    const successMsg = document.getElementById('ccSettingsSavedMsg'); 
    const btnSettings = document.getElementById('btnSettings');

    // Permissions UI elements
    const roleSelectDropdown = document.getElementById('roleSelectDropdown');
    const permissionsContainer = document.getElementById('permissionsContainer');
    const savePermissionsBtn = document.getElementById('save-permissions-btn');
    const permSettingsSavedMsg = document.getElementById('permSettingsSavedMsg');

    // User Role UI elements
    const userSelectDropdown = document.getElementById('userSelectDropdown');
    const assignRoleContainer = document.getElementById('assignRoleContainer');
    const assignRoleDropdown = document.getElementById('assignRoleDropdown');
    const currentUserRoleText = document.getElementById('currentUserRoleText');
    const saveUserRoleBtn = document.getElementById('save-user-role-btn');
    const userRoleSavedMsg = document.getElementById('userRoleSavedMsg');

    // Fleet Permissions UI elements
    const fleetUserSelectDropdown = document.getElementById('fleetUserSelectDropdown');
    const fleetConfigContainer = document.getElementById('fleetConfigContainer');
    const saveFleetPermsBtn = document.getElementById('save-fleet-perms-btn');
    const fleetPermsSavedMsg = document.getElementById('fleetPermsSavedMsg');

    // GSPN Worker Task Access UI elements
    const workerPermRoleSelect = document.getElementById('workerPermRoleSelect');
    const workerPermsContainer = document.getElementById('workerPermsContainer');
    const saveWorkerPermsBtn = document.getElementById('save-worker-perms-btn');
    const workerPermsSavedMsg = document.getElementById('workerPermsSavedMsg');

    // Maps database columns to clean labels for the UI
    const permissionMap = [
        { col: 'can_view_my_orders', label: 'My Orders' },
        { col: 'can_view_monitor', label: 'Monitor' },
        { col: 'can_view_bonuses', label: 'Bonuses' },
        { col: 'can_view_assignation', label: 'Daily Assignation' },
        { col: 'can_view_system', label: 'System' },
        { col: 'can_view_call_center', label: 'Call Center' },
        { col: 'can_view_settings', label: 'Settings (Admin)' },
        { col: 'can_view_warehouse', label: 'Warehouse' },
        { col: 'can_view_tracking', label: 'Tracking' },
        { col: 'can_view_tracking_mx', label: 'Tracking MX' },
        { col: 'can_view_my_team', label: 'My Team' },
        { col: 'can_view_fleet', label: 'Drivers Fleet' }
    ];

    // 2. Fetch everything when Settings page opens
    if (btnSettings) {
        btnSettings.addEventListener('click', async () => {
            // Fetch Call Center Settings & Users in parallel (DB-10)
            const [{ data: ccData }, { data: usersData }] = await Promise.all([
                supabaseClient.from('system_settings').select('*').eq('id', 1).single(),
                supabaseClient.from('profiles').select('username, role').order('username')
            ]);
            if (ccData) {
                newOrdersBox.checked = ccData.cc_trigger_new_order === true;
                qaCompleteBox.checked = ccData.cc_trigger_qa_complete === true;
                dispatchLiveBox.checked = ccData.cc_trigger_dispatch_live === true;
                const keyInp = document.getElementById('aiOpenRouterKeyInput');
                if (keyInp && typeof ccData.openrouter_api_key === 'string') {
                    keyInp.value = ccData.openrouter_api_key;
                }
            }
            
            if (typeof resetFleetSettingsUI === 'function') resetFleetSettingsUI(); // Enforce strict UI reset on page entry
            
            if (usersData) {
                userSelectDropdown.innerHTML = '<option value="">-- Choose User --</option>';
                if (fleetUserSelectDropdown) fleetUserSelectDropdown.innerHTML = '<option value="">-- Choose User --</option>';
                const trackingSelect = document.getElementById('trackingUserSelectDropdown');
                if (trackingSelect) trackingSelect.innerHTML = '<option value="">-- Choose User --</option>';
                const uniqueRoles = new Set();

                usersData.forEach(u => {
                    const opt = document.createElement('option');
                    opt.value = u.username;
                    opt.textContent = u.username;
                    const userRole = (u.role || 'unassigned').toLowerCase().trim();
                    opt.dataset.currentRole = userRole; 
                    userSelectDropdown.appendChild(opt);
                    
                    if (fleetUserSelectDropdown) {
                        const fleetOpt = document.createElement('option');
                        fleetOpt.value = u.username;
                        fleetOpt.textContent = u.username;
                        fleetUserSelectDropdown.appendChild(fleetOpt);
                    }

                    if (trackingSelect) {
                        const trackOpt = document.createElement('option');
                        trackOpt.value = u.username;
                        trackOpt.textContent = `${u.username} (${u.role || 'user'})`;
                        trackingSelect.appendChild(trackOpt);
                    }
                    
                    if (userRole && userRole !== 'unassigned') {
                        uniqueRoles.add(userRole);
                    }
                });

                // Populate BOTH Role Dropdowns
                roleSelectDropdown.innerHTML = '<option value="">-- Choose Role --</option>';
                assignRoleDropdown.innerHTML = '<option value="">-- Choose Role --</option>';
                if (workerPermRoleSelect) workerPermRoleSelect.innerHTML = '<option value="">-- Choose Role --</option>';
                
                Array.from(uniqueRoles).sort().forEach(role => {
                    const opt1 = document.createElement('option');
                    opt1.value = role;
                    opt1.textContent = role.toUpperCase();
                    roleSelectDropdown.appendChild(opt1);

                    const opt2 = document.createElement('option');
                    opt2.value = role;
                    opt2.textContent = role.toUpperCase();
                    assignRoleDropdown.appendChild(opt2);

                    if (workerPermRoleSelect) {
                        const opt3 = document.createElement('option');
                        opt3.value = role;
                        opt3.textContent = role.toUpperCase();
                        workerPermRoleSelect.appendChild(opt3);
                    }
                });
            }
        });
    }

    // 3. Save Call Center Settings
    if (saveButton && newOrdersBox && qaCompleteBox && dispatchLiveBox) {
        saveButton.addEventListener('click', async function() {
            saveButton.disabled = true;
            saveButton.textContent = 'Saving...';
            successMsg.style.display = 'none';

            const settingsData = {
                cc_trigger_new_order: newOrdersBox.checked,
                cc_trigger_qa_complete: qaCompleteBox.checked,
                cc_trigger_dispatch_live: dispatchLiveBox.checked
            };

            const { error } = await supabaseClient.from('system_settings').update(settingsData).eq('id', 1);

            saveButton.textContent = '💾 Save Call Center Settings';
            saveButton.disabled = false;
            
            if (error) {
                alert('Problem saving settings: ' + error.message);
            } else {
                successMsg.style.display = 'inline-block';
                setTimeout(() => successMsg.style.display = 'none', 3000);
            }
        });
    }

    // 4. Role Permissions: Show Checkboxes on change
    if (roleSelectDropdown) {
        roleSelectDropdown.addEventListener('change', async (e) => {
            const selectedRole = e.target.value;
            if (!selectedRole) {
                permissionsContainer.style.display = 'none';
                savePermissionsBtn.style.display = 'none';
                return;
            }

            permissionsContainer.innerHTML = '<span style="color: gray;">Loading permissions...</span>';
            permissionsContainer.style.display = 'flex';
            
            const { data, error } = await supabaseClient.from('role_permissions').select('*').eq('role', selectedRole).single();

            permissionsContainer.innerHTML = ''; 
            
            // If there's an error (e.g. role doesn't exist in table yet), we just default all to false
            const permsData = data || {};

            permissionMap.forEach(perm => {
                const label = document.createElement('label');
                label.style.cssText = 'display: flex; align-items: center; gap: 10px; cursor: pointer; border-bottom: 1px dashed var(--border-color); padding-bottom: 8px;';
                const isChecked = permsData[perm.col] ? 'checked' : '';
                label.innerHTML = `
                    <input type="checkbox" data-col="${perm.col}" style="width: 18px; height: 18px;" ${isChecked}>
                    <span style="font-weight: bold;">${perm.label}</span>
                `;
                permissionsContainer.appendChild(label);
            });

            savePermissionsBtn.style.display = 'block';
        });
    }

    // 5. Role Permissions: Save (Upsert)
    if (savePermissionsBtn) {
        savePermissionsBtn.addEventListener('click', async () => {
            const selectedRole = roleSelectDropdown.value;
            if (!selectedRole) return;

            savePermissionsBtn.disabled = true;
            savePermissionsBtn.textContent = 'Saving...';
            permSettingsSavedMsg.style.display = 'none';

            const payload = { role: selectedRole }; 
            permissionsContainer.querySelectorAll('input[type="checkbox"]').forEach(box => {
                payload[box.dataset.col] = box.checked;
            });

            const { error } = await supabaseClient.from('role_permissions').upsert(payload, { onConflict: 'role' });

            savePermissionsBtn.disabled = false;
            savePermissionsBtn.textContent = '💾 Save Role Permissions';

            if (error) {
                alert("Error saving permissions: " + error.message);
            } else {
                permSettingsSavedMsg.style.display = 'block';
                setTimeout(() => permSettingsSavedMsg.style.display = 'none', 3000);
            }
        });
    }

    // 5B. GSPN Worker Task Access (Extensible JSONB map per role)
    if (workerPermRoleSelect && workerPermsContainer && saveWorkerPermsBtn) {
        workerPermRoleSelect.addEventListener('change', async (e) => {
            const selectedRole = e.target.value;
            if (workerPermsSavedMsg) workerPermsSavedMsg.style.display = 'none';
            if (!selectedRole) {
                workerPermsContainer.style.display = 'none';
                saveWorkerPermsBtn.style.display = 'none';
                return;
            }

            workerPermsContainer.innerHTML = '<span style="color: gray;">Loading worker access settings...</span>';
            workerPermsContainer.style.display = 'flex';

            const ui = window.GspnWorkerUI;
            const items = (ui && Array.isArray(ui.WORKER_PERMISSION_ITEMS)) ? ui.WORKER_PERMISSION_ITEMS : [];
            let saved = {};
            try {
                const { data } = await supabaseClient
                    .from('role_permissions')
                    .select('worker_permissions')
                    .eq('role', selectedRole)
                    .maybeSingle();
                if (data && data.worker_permissions && typeof data.worker_permissions === 'object') {
                    saved = data.worker_permissions;
                }
            } catch {
                // ignore if table not yet created
            }

            workerPermsContainer.innerHTML = '';
            const isAdminRole = selectedRole.toLowerCase().includes('admin');
            items.forEach(item => {
                const label = document.createElement('label');
                label.style.cssText = 'display: flex; align-items: center; gap: 10px; cursor: pointer; font-size: 14px;';
                const fallback = ui && typeof ui.getDefaultForKey === 'function'
                    ? ui.getDefaultForKey(item.key, selectedRole)
                    : Boolean(item.defaultAll);
                const checked = isAdminRole
                    ? true
                    : (typeof saved[item.key] === 'boolean' ? saved[item.key] : fallback);
                label.innerHTML = `
                    <input type="checkbox" data-worker-perm="${item.key}" ${checked ? 'checked' : ''} ${isAdminRole ? 'disabled' : ''} style="width: 18px; height: 18px; cursor: ${isAdminRole ? 'not-allowed' : 'pointer'};">
                    <span>${item.label}${isAdminRole ? ' <em style="opacity:0.65;font-size:12px;">(Always enabled for Admin)</em>' : ''}</span>
                `;
                workerPermsContainer.appendChild(label);
            });
            saveWorkerPermsBtn.style.display = isAdminRole ? 'none' : 'block';
        });

        saveWorkerPermsBtn.addEventListener('click', async () => {
            const selectedRole = workerPermRoleSelect.value;
            if (!selectedRole) return;
            saveWorkerPermsBtn.disabled = true;
            saveWorkerPermsBtn.textContent = 'Saving...';
            if (workerPermsSavedMsg) workerPermsSavedMsg.style.display = 'none';

            const permissions = {};
            workerPermsContainer.querySelectorAll('input[data-worker-perm]').forEach(box => {
                permissions[box.dataset.workerPerm] = box.checked;
            });

            const { error } = await supabaseClient
                .from('role_permissions')
                .upsert({ role: selectedRole, worker_permissions: permissions }, { onConflict: 'role' });

            saveWorkerPermsBtn.disabled = false;
            saveWorkerPermsBtn.textContent = '💾 Save Worker Task Access';

            if (error) {
                alert("Error saving worker task access: " + error.message + "\n(Make sure you added the worker_permissions jsonb column to public.role_permissions.)");
            } else {
                if (window.GspnWorkerUI && typeof window.GspnWorkerUI.refreshPermissions === 'function') {
                    await window.GspnWorkerUI.refreshPermissions();
                }
                if (workerPermsSavedMsg) {
                    workerPermsSavedMsg.style.display = 'block';
                    setTimeout(() => workerPermsSavedMsg.style.display = 'none', 3000);
                }
            }
        });
    }

    // 6. User Role: Show info on change
    if (userSelectDropdown) {
        userSelectDropdown.addEventListener('change', (e) => {
            const selectedUsername = e.target.value;
            if (!selectedUsername) {
                assignRoleContainer.style.display = 'none';
                saveUserRoleBtn.style.display = 'none';
                return;
            }

            const selectedOption = e.target.options[e.target.selectedIndex];
            const currentRole = selectedOption.dataset.currentRole;

            currentUserRoleText.textContent = `Current Role: ${currentRole.toUpperCase()}`;
            assignRoleDropdown.value = currentRole; 

            assignRoleContainer.style.display = 'flex';
            saveUserRoleBtn.style.display = 'block';
        });
    }

    // 7. User Role: Save Update
    if (saveUserRoleBtn) {
        saveUserRoleBtn.addEventListener('click', async () => {
            const selectedUsername = userSelectDropdown.value;
            const newRole = assignRoleDropdown.value;

            if (!selectedUsername || !newRole) {
                alert("Please select both a user and a role.");
                return;
            }

            saveUserRoleBtn.disabled = true;
            saveUserRoleBtn.textContent = 'Saving...';
            userRoleSavedMsg.style.display = 'none';

            const { error } = await supabaseClient.from('profiles').update({ role: newRole }).eq('username', selectedUsername);

            saveUserRoleBtn.disabled = false;
            saveUserRoleBtn.textContent = '💾 Update User Role';

            if (error) {
                alert("Error updating user role: " + error.message);
            } else {
                const selectedOption = userSelectDropdown.options[userSelectDropdown.selectedIndex];
                selectedOption.dataset.currentRole = newRole;
                currentUserRoleText.textContent = `Current Role: ${newRole.toUpperCase()}`;
                
                userRoleSavedMsg.style.display = 'block';
                setTimeout(() => userRoleSavedMsg.style.display = 'none', 3000);
            }
        });
    }
    // 8. Matrix Team & Supervisor Assignment Logic (with search, role filter, conflict badge & direct_supervisor sync)
    const matrixUserSelectDropdown = document.getElementById('matrixUserSelectDropdown');
    const matrixConfigContainer = document.getElementById('matrixConfigContainer');
    const isSupervisorCheckbox = document.getElementById('isSupervisorCheckbox');
    const matrixTeamContainer = document.getElementById('matrixTeamContainer');
    const matrixTeamSearch = document.getElementById('matrixTeamSearch');
    const matrixTeamRoleFilter = document.getElementById('matrixTeamRoleFilter');
    const matrixUnassignedSummary = document.getElementById('matrixUnassignedSummary');
    const saveMatrixTeamBtn = document.getElementById('save-matrix-team-btn');
    const matrixTeamSavedMsg = document.getElementById('matrixTeamSavedMsg');

    let _matrixAllProfiles = [];
    let _matrixCheckedSet = new Set();

    function renderMatrixCheckboxes(selectedUser) {
        if (!matrixTeamContainer) return;
        const searchQ = (matrixTeamSearch?.value || '').trim().toLowerCase();
        const roleFilter = (matrixTeamRoleFilter?.value || 'all').toLowerCase();
        const selLower = String(selectedUser || '').toLowerCase();

        const candidates = _matrixAllProfiles.filter(u => {
            if (String(u.username || '').toLowerCase() === selLower) return false;
            const hay = `${u.username || ''} ${u.display_name || ''}`.toLowerCase();
            if (searchQ && !hay.includes(searchQ)) return false;
            if (roleFilter !== 'all' && !String(u.role || '').toLowerCase().includes(roleFilter)) return false;
            return true;
        });

        matrixTeamContainer.innerHTML = '';
        if (!candidates.length) {
            matrixTeamContainer.innerHTML = '<span style="color: gray; font-size: 13px;">No matching users found.</span>';
            return;
        }

        candidates.forEach(tech => {
            const label = document.createElement('label');
            label.style.cssText = 'display: flex; align-items: center; justify-content: space-between; gap: 10px; cursor: pointer; border-bottom: 1px dashed var(--border-color); padding-bottom: 8px;';
            const isChecked = _matrixCheckedSet.has(tech.username);
            const existingSup = tech.direct_supervisor && tech.direct_supervisor.toLowerCase() !== selLower
                ? `<span style="font-size:11px; padding:2px 6px; border-radius:4px; background:rgba(245,158,11,0.18); color:#d97706;">Under: ${tech.direct_supervisor}</span>`
                : '';
            const dn = tech.display_name && tech.display_name.toLowerCase() !== tech.username.toLowerCase()
                ? ` <span style="opacity:0.65;font-weight:normal;">(${tech.display_name})</span>`
                : '';

            label.innerHTML = `
                <span style="display:flex;align-items:center;gap:10px;">
                    <input type="checkbox" data-tech="${tech.username}" style="width: 18px; height: 18px;" ${isChecked ? 'checked' : ''}>
                    <span style="font-weight: bold;">${tech.username}${dn} <em style="font-size:11px;opacity:0.6;">[${tech.role || '-'}]</em></span>
                </span>
                ${existingSup}
            `;
            const cb = label.querySelector('input[type="checkbox"]');
            cb.addEventListener('change', () => {
                if (cb.checked) _matrixCheckedSet.add(tech.username);
                else _matrixCheckedSet.delete(tech.username);
            });
            matrixTeamContainer.appendChild(label);
        });
    }

    function updateMatrixUnassignedBanner() {
        if (!matrixUnassignedSummary) return;
        const unassigned = _matrixAllProfiles.filter(u =>
            (!u.direct_supervisor || !String(u.direct_supervisor).trim()) &&
            !/admin|manager/i.test(u.role || '')
        );
        if (unassigned.length > 0) {
            matrixUnassignedSummary.style.display = 'block';
            matrixUnassignedSummary.innerHTML = `<strong>${unassigned.length} user(s) without a direct supervisor:</strong> ${unassigned.map(u => u.username).join(', ')}`;
        } else {
            matrixUnassignedSummary.style.display = 'none';
        }
    }

    if (matrixUserSelectDropdown && btnSettings) {
        btnSettings.addEventListener('click', async () => {
            const { data: allUsers } = await supabaseClient
                .from('profiles')
                .select('username, display_name, role, team_members, direct_supervisor')
                .order('username');

            _matrixAllProfiles = allUsers || [];
            matrixUserSelectDropdown.innerHTML = '<option value="">-- Choose User --</option>';
            _matrixAllProfiles.forEach(u => {
                const opt = document.createElement('option');
                opt.value = u.username;
                opt.textContent = u.display_name ? `${u.username} (${u.display_name})` : u.username;
                matrixUserSelectDropdown.appendChild(opt);
            });
            updateMatrixUnassignedBanner();
        });

        if (matrixTeamSearch) {
            matrixTeamSearch.addEventListener('input', () => renderMatrixCheckboxes(matrixUserSelectDropdown.value));
        }
        if (matrixTeamRoleFilter) {
            matrixTeamRoleFilter.addEventListener('change', () => renderMatrixCheckboxes(matrixUserSelectDropdown.value));
        }

        // Show config and load team members when a user is selected
        matrixUserSelectDropdown.addEventListener('change', async (e) => {
            const selectedUser = e.target.value;
            if (!selectedUser) {
                matrixConfigContainer.style.display = 'none';
                saveMatrixTeamBtn.style.display = 'none';
                return;
            }

            matrixTeamContainer.innerHTML = '<span style="color: gray;">Loading configuration...</span>';
            matrixConfigContainer.style.display = 'flex';

            const { data: allUsers } = await supabaseClient
                .from('profiles')
                .select('username, display_name, role, team_members, direct_supervisor')
                .order('username');
            _matrixAllProfiles = allUsers || [];

            const userProfile = _matrixAllProfiles.find(u => u.username === selectedUser);
            const currentRole = (userProfile?.role || '').toLowerCase();
            isSupervisorCheckbox.checked = currentRole.includes('supervisor');

            let currentTeam = [];
            try {
                if (userProfile?.team_members) {
                    currentTeam = typeof userProfile.team_members === 'string'
                        ? JSON.parse(userProfile.team_members)
                        : userProfile.team_members;
                }
            } catch (err) {
                currentTeam = [];
            }
            const byDirect = _matrixAllProfiles
                .filter(u => String(u.direct_supervisor || '').toLowerCase() === selectedUser.toLowerCase())
                .map(u => u.username);
            _matrixCheckedSet = new Set([...currentTeam, ...byDirect]);

            renderMatrixCheckboxes(selectedUser);
            updateMatrixUnassignedBanner();
            saveMatrixTeamBtn.style.display = 'block';
        });

        // Save Matrix Configuration (syncs both team_members & direct_supervisor)
        saveMatrixTeamBtn.addEventListener('click', async () => {
            const selectedUser = matrixUserSelectDropdown.value;
            if (!selectedUser) return;

            saveMatrixTeamBtn.disabled = true;
            saveMatrixTeamBtn.textContent = 'Saving...';
            matrixTeamSavedMsg.style.display = 'none';

            const { data: userProfile } = await supabaseClient
                .from('profiles')
                .select('role')
                .eq('username', selectedUser)
                .single();

            let updatedRole = (userProfile?.role || '').trim();
            const hasSupervisorRole = updatedRole.toLowerCase().includes('supervisor');

            if (isSupervisorCheckbox.checked && !hasSupervisorRole) {
                updatedRole = updatedRole ? updatedRole + ', supervisor' : 'supervisor';
            } else if (!isSupervisorCheckbox.checked && hasSupervisorRole) {
                updatedRole = updatedRole.split(',').map(r => r.trim()).filter(r => r.toLowerCase() !== 'supervisor').join(', ');
            }

            const newTeamArray = Array.from(_matrixCheckedSet);

            // 1. Update supervisor's role + team_members (keeps myteam.js working)
            const { error } = await supabaseClient
                .from('profiles')
                .update({ role: updatedRole, team_members: newTeamArray })
                .eq('username', selectedUser);

            // 2. Sync direct_supervisor on assigned & removed members
            if (!error) {
                if (newTeamArray.length > 0) {
                    await supabaseClient
                        .from('profiles')
                        .update({ direct_supervisor: selectedUser })
                        .in('username', newTeamArray);
                }
                const removedUsers = _matrixAllProfiles
                    .filter(u => String(u.direct_supervisor || '').toLowerCase() === selectedUser.toLowerCase() && !newTeamArray.includes(u.username))
                    .map(u => u.username);
                if (removedUsers.length > 0) {
                    await supabaseClient
                        .from('profiles')
                        .update({ direct_supervisor: null })
                        .in('username', removedUsers);
                }

                // Refresh local cache & unassigned summary
                const { data: refreshed } = await supabaseClient
                    .from('profiles')
                    .select('username, display_name, role, team_members, direct_supervisor')
                    .order('username');
                _matrixAllProfiles = refreshed || [];
                renderMatrixCheckboxes(selectedUser);
                updateMatrixUnassignedBanner();
            }

            saveMatrixTeamBtn.disabled = false;
            saveMatrixTeamBtn.textContent = '💾 Save Team & Role';

            if (error) {
                alert("Error saving matrix team: " + error.message);
            } else {
                matrixTeamSavedMsg.style.display = 'block';
                setTimeout(() => matrixTeamSavedMsg.style.display = 'none', 3000);
            }
        });
    }
    // 9. Fleet Permissions Logic & Strict Reset Enforcement
    function resetFleetSettingsUI() {
        if (fleetUserSelectDropdown) fleetUserSelectDropdown.value = '';
        if (fleetConfigContainer) fleetConfigContainer.style.display = 'none';
        if (saveFleetPermsBtn) saveFleetPermsBtn.style.display = 'none';
        document.querySelectorAll('#fleetColumnsContainer input[type="checkbox"]').forEach(cb => cb.checked = false);
    }

    // Enforce reset when the page is closed (HUB button clicked)
    const settingsHubBtn = document.getElementById('settingsHubBtn');
    if (settingsHubBtn) {
        settingsHubBtn.addEventListener('click', resetFleetSettingsUI);
    }

    if (fleetUserSelectDropdown) {
        fleetUserSelectDropdown.addEventListener('change', async (e) => {
            const selectedUser = e.target.value;
            if (!selectedUser) {
                resetFleetSettingsUI();
                return;
            }

            fleetConfigContainer.style.display = 'flex';
            saveFleetPermsBtn.style.display = 'block';

            // Fetch the user's current fleet_permissions JSONB from profiles
            const { data: userProfile, error } = await supabaseClient
                .from('profiles')
                .select('fleet_permissions')
                .eq('username', selectedUser)
                .single();

            if (error) {
                console.error("Failed to fetch fleet permissions:", error);
            }

            const currentPerms = userProfile?.fleet_permissions || {};

            // Hydrate the checkboxes based on the database state
            document.querySelectorAll('#fleetColumnsContainer input[type="checkbox"]').forEach(cb => {
                const colName = cb.dataset.col;
                cb.checked = currentPerms[colName] === true;
            });
        });
    }

    if (saveFleetPermsBtn) {
        saveFleetPermsBtn.addEventListener('click', async () => {
            const selectedUser = fleetUserSelectDropdown.value;
            if (!selectedUser) return;

            saveFleetPermsBtn.disabled = true;
            saveFleetPermsBtn.textContent = 'Saving...';
            if (fleetPermsSavedMsg) fleetPermsSavedMsg.style.display = 'none';

            // Harvest the checkbox values into a JSON object
            const newPerms = {};
            document.querySelectorAll('#fleetColumnsContainer input[type="checkbox"]').forEach(cb => {
                newPerms[cb.dataset.col] = cb.checked;
            });

            // Push to Supabase JSONB column
            const { error } = await supabaseClient
                .from('profiles')
                .update({ fleet_permissions: newPerms })
                .eq('username', selectedUser);

            saveFleetPermsBtn.disabled = false;
            saveFleetPermsBtn.textContent = '💾 Save Fleet Permissions';

            if (error) {
                alert("Error saving fleet permissions: " + error.message);
            } else {
                if (fleetPermsSavedMsg) fleetPermsSavedMsg.style.display = 'block';
                setTimeout(() => {
                    if (fleetPermsSavedMsg) fleetPermsSavedMsg.style.display = 'none';
                    resetFleetSettingsUI(); // Strict reset on successful confirm
                }, 2000);
            }
        });
    }

    // ==========================================
    // --- SECTION 5C: ACCOUNTING & WALLET ACL ---
    // ==========================================
    const WALLET_PERM_ITEMS = [
        { key: 'can_open_accounting', label: 'Open Accounting Portal (#btnAccounting)', tip: 'Shows the Accounting button in the main Hub menu and allows this user to open accounting/accounting.html. Turning it off blocks portal access completely.' },
        { key: 'gallery_cash_collection', label: 'Gallery: Money Collection & Cash Flow', tip: 'Shows the Money Collection & Cash Flow module card and Ledger tab so this user can view the cashbox and daily IN/OUT ledger.' },
        { key: 'gallery_payroll_advances', label: 'Gallery: Payroll & Advances (Draft)', tip: 'Shows the upcoming Payroll, Advances & Commissions placeholder card in the Accounting Gallery Hub (future module).' },
        { key: 'gallery_bank_closing', label: 'Gallery: Bank Reconciliation & Closing (Draft)', tip: 'Shows the upcoming Bank Reconciliation & Closing placeholder card in the Accounting Gallery Hub (future module).' },
        { key: 'can_view_all_wallets', label: 'View All Staff Wallets', tip: 'Shows the Staff Wallets tab listing every technician\'s unsettled cash-in-hand SOs, aging badges, and overpayment credit balances.' },
        { key: 'can_record_in', label: 'Record Cash IN (Receive Handovers)', tip: 'Shows the "Record IN (Receive)" and "Collect" buttons so this user can receive cash handovers from technicians (FIFO/manual SO allocation). Turn off for view-only users.' },
        { key: 'can_record_out', label: 'Record Cash OUT (Pay / Spend)', tip: 'Shows the "Record OUT (Pay/Spend)" and "Return Credit" buttons for recording payouts/expenses (driver, office boy, parts) and returning overpayment change to technicians.' },
        { key: 'can_verify_transfers', label: 'Verify Visa / Bank Transfers', tip: 'Shows the Approvals tab and lets this user click "Verify Received" or "Reject" on customer Visa/bank transfer receipt proofs (verified amounts enter Company Treasury).' },
        { key: 'can_branch_transfer', label: 'Send Cash to Main Branch Accountant', tip: 'Shows the "⇄ Send to Main Branch" button so a coordinator can send collected cash to a Main Branch accountant (starts as pending until locked & received).' },
        { key: 'can_receive_branch_cash', label: 'Receive Cash from Coordinators (Main Branch)', tip: 'Shows the Approvals tab and "✓ Receive Cash" / "✕ Reject" buttons in Branch Cash Handovers so a Main Branch accountant can accept cash sent by coordinators directly into Company Treasury.' },
        { key: 'can_transfer_safe', label: 'Legacy: Safe Transfer (No longer needed)', tip: 'Retired — cash received by an accountant now counts directly in Company Treasury without an extra Safe Transfer step.' },
        { key: 'can_commit_ledger', label: 'Lock My Drafts (Send to Database)', tip: 'Shows the "🔒 Lock My Drafts" button allowing this user to permanently commit and lock ONLY their own draft rows to Supabase (making them immutable).' },
        { key: 'can_export_reports', label: 'Export Excel Cashbox Reports', tip: 'Shows the "⬇ Excel" button in the top bar so this user can download the full Accounting ledger as an .xlsx spreadsheet.' }
    ];

    const walletUserSelect = document.getElementById('walletUserSelectDropdown');
    const walletPermsContainer = document.getElementById('walletPermsContainer');
    const saveWalletPermsBtn = document.getElementById('save-wallet-perms-btn');
    const walletPermsSavedMsg = document.getElementById('walletPermsSavedMsg');
    const walletGoLiveInput = document.getElementById('walletGoLiveInput');
    const btnSaveWalletGoLive = document.getElementById('btnSaveWalletGoLive');
    const walletGoLiveSavedMsg = document.getElementById('walletGoLiveSavedMsg');

    async function loadWalletSettingsData() {
        if (walletGoLiveInput) {
            const { data } = await supabaseClient
                .from('system_settings')
                .select('wallet_go_live_date')
                .eq('id', 1)
                .maybeSingle();
            if (data && data.wallet_go_live_date) {
                walletGoLiveInput.value = data.wallet_go_live_date;
            }
        }
        if (walletUserSelect) {
            const { data: users } = await supabaseClient
                .from('profiles')
                .select('username, role')
                .order('username');
            if (users) {
                walletUserSelect.innerHTML = '<option value="">-- Choose User --</option>';
                users.forEach(u => {
                    const opt = document.createElement('option');
                    opt.value = u.username;
                    opt.textContent = `${u.username} (${u.role || 'user'})`;
                    walletUserSelect.appendChild(opt);
                });
            }
        }
    }

    if (btnSettings) {
        btnSettings.addEventListener('click', loadWalletSettingsData);
    }

    if (btnSaveWalletGoLive && walletGoLiveInput) {
        btnSaveWalletGoLive.addEventListener('click', async () => {
            const newDate = walletGoLiveInput.value;
            if (!newDate) return alert('Please pick a valid Go-Live date.');
            btnSaveWalletGoLive.disabled = true;
            const { error } = await supabaseClient
                .from('system_settings')
                .update({ wallet_go_live_date: newDate })
                .eq('id', 1);
            btnSaveWalletGoLive.disabled = false;
            if (error) {
                alert('Error saving Go-Live date: ' + error.message);
            } else {
                if (typeof window.clearWalletGoLiveCache === 'function') window.clearWalletGoLiveCache();
                if (walletGoLiveSavedMsg) {
                    walletGoLiveSavedMsg.style.display = 'inline';
                    setTimeout(() => walletGoLiveSavedMsg.style.display = 'none', 2500);
                }
            }
        });
    }

    if (walletUserSelect && walletPermsContainer && saveWalletPermsBtn) {
        walletUserSelect.addEventListener('change', async () => {
            const selectedUser = walletUserSelect.value;
            if (!selectedUser) {
                walletPermsContainer.style.display = 'none';
                saveWalletPermsBtn.style.display = 'none';
                return;
            }
            walletPermsContainer.innerHTML = '<span style="opacity:0.7;">Loading...</span>';
            walletPermsContainer.style.display = 'flex';
            saveWalletPermsBtn.style.display = 'block';

            const { data: userProfile } = await supabaseClient
                .from('profiles')
                .select('wallet_permissions')
                .eq('username', selectedUser)
                .maybeSingle();

            const perms = (userProfile && userProfile.wallet_permissions) || {};
            walletPermsContainer.innerHTML = WALLET_PERM_ITEMS.map(item => `
                <label title="${(item.tip || '').replace(/"/g, '&quot;')}" style="display:flex; align-items:center; gap:10px; cursor:pointer; font-size:13px; position:relative;">
                    <input type="checkbox" data-wperm="${item.key}" ${perms[item.key] === true ? 'checked' : ''} style="width:17px; height:17px;">
                    <span style="display:inline-flex; align-items:center; gap:6px;">
                        ${item.label}
                        <span aria-hidden="true" style="display:inline-flex; align-items:center; justify-content:center; width:15px; height:15px; border-radius:50%; font-size:10px; font-weight:800; background:rgba(16,185,129,0.16); color:#059669; border:1px solid rgba(16,185,129,0.45); cursor:help;">?</span>
                    </span>
                </label>
            `).join('');
        });

        saveWalletPermsBtn.addEventListener('click', async () => {
            const selectedUser = walletUserSelect.value;
            if (!selectedUser) return;
            saveWalletPermsBtn.disabled = true;
            saveWalletPermsBtn.textContent = 'Saving...';
            const newPerms = {};
            walletPermsContainer.querySelectorAll('input[data-wperm]').forEach(cb => {
                newPerms[cb.dataset.wperm] = cb.checked;
            });
            const { error } = await supabaseClient
                .from('profiles')
                .update({ wallet_permissions: newPerms })
                .eq('username', selectedUser);
            saveWalletPermsBtn.disabled = false;
            saveWalletPermsBtn.textContent = '💾 Save Accounting Permissions';
            if (error) {
                alert('Error saving accounting permissions: ' + error.message);
            } else {
                if (window.currentUser && window.currentUser.username === selectedUser) {
                    window.currentUser.wallet_permissions = newPerms;
                }
                if (walletPermsSavedMsg) {
                    walletPermsSavedMsg.style.display = 'block';
                    setTimeout(() => walletPermsSavedMsg.style.display = 'none', 2500);
                }
            }
        });
    }

    // ==========================================
    // --- SECTION 5D: TRACKING HUB ACL ---
    // ==========================================
    const TRACKING_PERM_ITEMS = [
        {
            key: 'comment_audit_view',
            group: 'AI Technician Comment Audit Dock',
            label: 'Show AI Comment Audit Dock',
            tip: 'Allows this user to see and expand the AI Technician Comment Audit dock inside tracking/tracking.html (preview logs, search, filter, export CSV).'
        },
        {
            key: 'comment_audit_run_ai',
            group: 'AI Technician Comment Audit Dock',
            label: 'Allow AI Buttons (Comment Audit — Costs Tokens)',
            tip: 'Shows and enables the "Load & Evaluate SO", "2. Evaluate with AI", and "Re-evaluate This Item" buttons. Turn OFF to prevent this user from triggering paid OpenRouter AI calls.'
        },
        {
            key: 'image_audit_view',
            group: 'Order Image / Label Scanner Dock',
            label: 'Show Image / Label Scanner Dock',
            tip: 'Allows this user to see and expand the Order Image / Label Scanner dock inside tracking/tracking.html (preview order images, search, filter, export CSV).'
        },
        {
            key: 'image_audit_run_ai',
            group: 'Order Image / Label Scanner Dock',
            label: 'Allow AI Buttons (Image Scanner — Costs Tokens)',
            tip: 'Shows and enables the "Load & Scan SO", "Load & Scan List", "2. Scan with Vision AI", and "Re-scan This Image" buttons. Turn OFF to prevent this user from triggering paid Vision AI calls.'
        },
        {
            key: 'catalog_sync_view',
            group: 'Weekly GSPN Parts Catalog Sync Dock',
            label: 'Show Weekly Parts Catalog Sync Dock',
            tip: 'Allows this user to see and expand the Weekly GSPN Parts Catalog Sync dock to scan unique models from orders (read-only preview).'
        },
        {
            key: 'catalog_sync_queue',
            group: 'Weekly GSPN Parts Catalog Sync Dock',
            label: 'Allow "Queue Weekly Sync" Button (Creates Worker Job)',
            tip: 'Shows and enables the "2. Queue Weekly Sync" button that submits a sync_parts_catalog job to gspn_jobs for the Chrome extension worker.'
        },
        {
            key: 'label_modal_ai_scan',
            group: 'Order Modal — Label Inspector AI',
            label: 'Allow "AI Scan Label" Button inside Order Details Modal',
            tip: 'Shows and enables the "AI Scan Label" button inside the Image Label Inspector modal when viewing an order image. When clicked, it calls OpenRouter Vision AI (costs tokens) to read the Model Code and Serial Number directly from the image and fill the two fields.'
        },
        {
            key: 'orders_log_view',
            group: 'Tracking Orders Log Dock',
            label: 'Show Tracking Orders Log Dock',
            tip: 'Allows this user to see and expand the Tracking Orders Log dock to browse daily unreviewed/reviewed repair_log records grouped by technician and coordinator.'
        },
        {
            key: 'orders_log_commit',
            group: 'Tracking Orders Log Dock',
            label: 'Allow "Commit Review" (Edit & Approve repair_log)',
            tip: 'Allows this user to edit fields (money, choices, comment, HASS, SmartThings, status) on repair_log rows and save reviews with old/new audit snapshots.'
        }
    ];

    const trackingUserSelect = document.getElementById('trackingUserSelectDropdown');
    const trackingPermsContainer = document.getElementById('trackingPermsContainer');
    const saveTrackingPermsBtn = document.getElementById('save-tracking-perms-btn');
    const trackingPermsSavedMsg = document.getElementById('trackingPermsSavedMsg');
    const aiOpenRouterKeyInput = document.getElementById('aiOpenRouterKeyInput');
    const btnToggleAiOpenRouterKey = document.getElementById('btnToggleAiOpenRouterKey');
    const btnSaveAiOpenRouterKey = document.getElementById('btnSaveAiOpenRouterKey');
    const aiOpenRouterKeySavedMsg = document.getElementById('aiOpenRouterKeySavedMsg');

    if (btnToggleAiOpenRouterKey && aiOpenRouterKeyInput) {
        btnToggleAiOpenRouterKey.addEventListener('click', () => {
            aiOpenRouterKeyInput.type = aiOpenRouterKeyInput.type === 'password' ? 'text' : 'password';
        });
    }

    if (btnSaveAiOpenRouterKey && aiOpenRouterKeyInput) {
        btnSaveAiOpenRouterKey.addEventListener('click', async () => {
            const keyVal = aiOpenRouterKeyInput.value.trim();
            btnSaveAiOpenRouterKey.disabled = true;
            btnSaveAiOpenRouterKey.textContent = 'Saving...';
            const { error } = await supabaseClient
                .from('system_settings')
                .update({ openrouter_api_key: keyVal })
                .eq('id', 1);
            btnSaveAiOpenRouterKey.disabled = false;
            btnSaveAiOpenRouterKey.textContent = '💾 Save AI Key';
            if (error) {
                alert('Error saving OpenRouter API Key: ' + error.message);
            } else {
                if (keyVal) {
                    localStorage.setItem('ke_ai_audit_openrouter_key', keyVal);
                } else {
                    localStorage.removeItem('ke_ai_audit_openrouter_key');
                }
                if (aiOpenRouterKeySavedMsg) {
                    aiOpenRouterKeySavedMsg.style.display = 'inline';
                    setTimeout(() => aiOpenRouterKeySavedMsg.style.display = 'none', 2500);
                }
            }
        });
    }

    if (trackingUserSelect && trackingPermsContainer && saveTrackingPermsBtn) {
        trackingUserSelect.addEventListener('change', async () => {
            const selectedUser = trackingUserSelect.value;
            if (!selectedUser) {
                trackingPermsContainer.style.display = 'none';
                saveTrackingPermsBtn.style.display = 'none';
                return;
            }
            trackingPermsContainer.innerHTML = '<span style="opacity:0.7;">Loading...</span>';
            trackingPermsContainer.style.display = 'flex';
            saveTrackingPermsBtn.style.display = 'block';

            const { data: userProfile, error } = await supabaseClient
                .from('profiles')
                .select('tracking_permissions')
                .eq('username', selectedUser)
                .maybeSingle();

            if (error) {
                trackingPermsContainer.innerHTML = `<span style="color:#ef5350; font-size:12px;">Could not load tracking_permissions (${error.message}). Make sure the JSONB column exists on public.profiles.</span>`;
                saveTrackingPermsBtn.style.display = 'none';
                return;
            }

            const perms = (userProfile && userProfile.tracking_permissions) || {};
            const groups = {};
            TRACKING_PERM_ITEMS.forEach(item => {
                if (!groups[item.group]) groups[item.group] = [];
                groups[item.group].push(item);
            });

            trackingPermsContainer.innerHTML = Object.entries(groups).map(([groupName, items]) => `
                <div style="border:1px solid var(--border-color); border-radius:6px; padding:10px 12px; background:var(--card-bg);">
                    <div style="font-size:12px; font-weight:800; color:#1976d2; margin-bottom:8px; text-transform:uppercase; letter-spacing:0.03em;">${groupName}</div>
                    <div style="display:flex; flex-direction:column; gap:8px;">
                        ${items.map(item => {
                            const safeTip = (item.tip || '').replace(/"/g, '&quot;');
                            return `
                                <label class="ke-perm-tooltip-row" title="${safeTip}" style="display:flex; align-items:center; gap:10px; cursor:pointer; font-size:13px; position:relative;">
                                    <input type="checkbox" data-tperm="${item.key}" ${perms[item.key] === true ? 'checked' : ''} style="width:17px; height:17px;">
                                    <span style="display:inline-flex; align-items:center; gap:6px; flex-wrap:wrap;">
                                        <span>${item.label}</span>
                                        <span class="ke-perm-tip-badge" data-tip="${safeTip}" tabindex="0" role="note" aria-label="${safeTip}">?</span>
                                    </span>
                                </label>
                            `;
                        }).join('')}
                    </div>
                </div>
            `).join('');
        });

        saveTrackingPermsBtn.addEventListener('click', async () => {
            const selectedUser = trackingUserSelect.value;
            if (!selectedUser) return;
            saveTrackingPermsBtn.disabled = true;
            saveTrackingPermsBtn.textContent = 'Saving...';
            const newPerms = {};
            trackingPermsContainer.querySelectorAll('input[data-tperm]').forEach(cb => {
                newPerms[cb.dataset.tperm] = cb.checked;
            });
            const { error } = await supabaseClient
                .from('profiles')
                .update({ tracking_permissions: newPerms })
                .eq('username', selectedUser);
            saveTrackingPermsBtn.disabled = false;
            saveTrackingPermsBtn.textContent = '💾 Save Tracking Permissions';
            if (error) {
                alert('Error saving tracking permissions: ' + error.message);
            } else {
                if (window.currentUser && window.currentUser.username === selectedUser) {
                    window.currentUser.tracking_permissions = newPerms;
                }
                if (trackingPermsSavedMsg) {
                    trackingPermsSavedMsg.style.display = 'block';
                    setTimeout(() => trackingPermsSavedMsg.style.display = 'none', 2500);
                }
            }
        });
    }

    // --- SECTION 5E: HR PORTAL ACL (profiles.hr_permissions) ---
    const hrUserSelect = document.getElementById('hrUserSelectDropdown');
    const hrPermsContainer = document.getElementById('hrPermsContainer');
    const saveHrPermsBtn = document.getElementById('save-hr-perms-btn');
    const hrPermsSavedMsg = document.getElementById('hrPermsSavedMsg');

    const HR_PERM_ITEMS = [
        { key: 'can_view_dashboard', label: 'View HR Analytics Dashboard (All Staff)' },
        { key: 'can_approve_all', label: 'Approve / Reject Any Leave Request (All Teams)' },
        { key: 'can_manage_employees', label: 'Manage Annual Days & Direct Supervisors' }
    ];

    if (hrUserSelect && btnSettings) {
        btnSettings.addEventListener('click', async () => {
            const { data: users } = await supabaseClient.from('profiles').select('username, role').order('username');
            hrUserSelect.innerHTML = '<option value="">-- Choose User --</option>';
            (users || []).forEach(u => {
                const opt = document.createElement('option');
                opt.value = u.username;
                opt.textContent = `${u.username} (${u.role || '-'})`;
                hrUserSelect.appendChild(opt);
            });
        });

        hrUserSelect.addEventListener('change', async (e) => {
            const selectedUser = e.target.value;
            if (hrPermsSavedMsg) hrPermsSavedMsg.style.display = 'none';
            if (!selectedUser) {
                hrPermsContainer.style.display = 'none';
                saveHrPermsBtn.style.display = 'none';
                return;
            }
            hrPermsContainer.innerHTML = '<span style="opacity:0.7;">Loading...</span>';
            hrPermsContainer.style.display = 'flex';
            saveHrPermsBtn.style.display = 'block';

            const { data: userProfile, error } = await supabaseClient
                .from('profiles')
                .select('hr_permissions')
                .eq('username', selectedUser)
                .maybeSingle();

            if (error) {
                hrPermsContainer.innerHTML = `<span style="color:#ef5350; font-size:12px;">Could not load hr_permissions (${error.message}).</span>`;
                saveHrPermsBtn.style.display = 'none';
                return;
            }

            const perms = (userProfile && userProfile.hr_permissions) || {};
            hrPermsContainer.innerHTML = HR_PERM_ITEMS.map(item => `
                <label style="display:flex; align-items:center; gap:10px; cursor:pointer; font-size:13px;">
                    <input type="checkbox" data-hrperm="${item.key}" ${perms[item.key] === true ? 'checked' : ''} style="width:17px; height:17px;">
                    <span>${item.label}</span>
                </label>
            `).join('');
        });

        saveHrPermsBtn.addEventListener('click', async () => {
            const selectedUser = hrUserSelect.value;
            if (!selectedUser) return;
            saveHrPermsBtn.disabled = true;
            saveHrPermsBtn.textContent = 'Saving...';
            const newPerms = {};
            hrPermsContainer.querySelectorAll('input[data-hrperm]').forEach(cb => {
                newPerms[cb.dataset.hrperm] = cb.checked;
            });
            const { error } = await supabaseClient
                .from('profiles')
                .update({ hr_permissions: newPerms })
                .eq('username', selectedUser);
            saveHrPermsBtn.disabled = false;
            saveHrPermsBtn.textContent = '💾 Save HR Permissions';
            if (error) {
                alert('Error saving HR permissions: ' + error.message);
            } else {
                if (window.currentUser && window.currentUser.username === selectedUser) {
                    window.currentUser.hr_permissions = newPerms;
                }
                if (hrPermsSavedMsg) {
                    hrPermsSavedMsg.style.display = 'block';
                    setTimeout(() => hrPermsSavedMsg.style.display = 'none', 2500);
                }
            }
        });
    }

    // ==========================================
    // --- SECTION 6: ADMIN CLEAN-UP ENGINE ---
    // ==========================================
    const cleanupStartDate = document.getElementById('cleanupStartDate');
    const cleanupEndDate = document.getElementById('cleanupEndDate');
    const btnOpenCleanupMedia = document.getElementById('btnOpenCleanupMedia');
    const btnOpenCleanupData = document.getElementById('btnOpenCleanupData');

    const cleanupMediaModal = document.getElementById('cleanupMediaModal');
    const closeCleanupMediaModalBtn = document.getElementById('closeCleanupMediaModalBtn');
    const cancelCleanupMediaBtn = document.getElementById('cancelCleanupMediaBtn');
    const confirmCleanupMediaBtn = document.getElementById('confirmCleanupMediaBtn');
    const cleanupMediaRangeText = document.getElementById('cleanupMediaRangeText');

    const cleanupDataModal = document.getElementById('cleanupDataModal');
    const closeCleanupDataModalBtn = document.getElementById('closeCleanupDataModalBtn');
    const cancelCleanupDataBtn = document.getElementById('cancelCleanupDataBtn');
    const confirmCleanupDataBtn = document.getElementById('confirmCleanupDataBtn');
    const cleanupDataRangeText = document.getElementById('cleanupDataRangeText');

    function getValidatedCleanupRange() {
        const startVal = cleanupStartDate ? cleanupStartDate.value : '';
        const endVal = cleanupEndDate ? cleanupEndDate.value : '';
        if (!startVal || !endVal) {
            alert("Please select both a Start Date and an End Date first.");
            return null;
        }
        const start = new Date(`${startVal}T00:00:00`);
        const end = new Date(`${endVal}T23:59:59.999`);
        if (start > end) {
            alert("Start Date cannot be after End Date.");
            return null;
        }

        const ddMmYyyyList = [];
        const ordersDateList = [];
        const cur = new Date(`${startVal}T00:00:00`);
        const endDay = new Date(`${endVal}T00:00:00`);
        while (cur <= endDay) {
            const dd = String(cur.getDate()).padStart(2, '0');
            const mm = String(cur.getMonth() + 1).padStart(2, '0');
            const yyyy = cur.getFullYear();
            ddMmYyyyList.push(`${dd}-${mm}-${yyyy}`);
            ordersDateList.push(`${dd}-${mm}-${yyyy}`, `${mm}.${dd}.${yyyy}`, `${mm}/${dd}/${yyyy}`, `${dd}.${mm}.${yyyy}`, `${dd}/${mm}/${yyyy}`);
            cur.setDate(cur.getDate() + 1);
        }

        return {
            startVal,
            endVal,
            startTime: start,
            endTime: end,
            startISO: start.toISOString(),
            endISO: end.toISOString(),
            ddMmYyyyList,
            ordersDateList
        };
    }

    function classifyMediaFile(fileName) {
        const lower = (fileName || '').toLowerCase();
        const ext = lower.includes('.') ? lower.split('.').pop() : '';
        if (['jpg', 'jpeg', 'png', 'gif', 'webp', 'heic', 'heif', 'bmp'].includes(ext) || lower.includes('_img')) return 'image';
        if (['mp4', 'mov', 'webm', 'avi', 'mkv', '3gp'].includes(ext) || lower.includes('_vid')) return 'video';
        if (['mp3', 'wav', 'm4a', 'ogg', 'aac', 'opus', 'amr'].includes(ext) || lower.includes('_call')) return 'audio';
        return 'other';
    }

    if (btnOpenCleanupMedia) {
        btnOpenCleanupMedia.addEventListener('click', () => {
            const range = getValidatedCleanupRange();
            if (!range) return;
            if (cleanupMediaRangeText) {
                cleanupMediaRangeText.textContent = `Target upload date range: ${range.startVal} to ${range.endVal}`;
            }
            if (cleanupMediaModal) cleanupMediaModal.style.display = 'flex';
        });
    }

    if (closeCleanupMediaModalBtn) closeCleanupMediaModalBtn.addEventListener('click', () => cleanupMediaModal.style.display = 'none');
    if (cancelCleanupMediaBtn) cancelCleanupMediaBtn.addEventListener('click', () => cleanupMediaModal.style.display = 'none');

    if (confirmCleanupMediaBtn) {
        confirmCleanupMediaBtn.addEventListener('click', async () => {
            const range = getValidatedCleanupRange();
            if (!range) return;

            const selectedTypes = new Set(
                Array.from(document.querySelectorAll('.cleanup-media-type:checked')).map(cb => cb.value)
            );
            if (selectedTypes.size === 0) {
                alert("Please select at least one media type to delete.");
                return;
            }

            if (typeof showGlobalLoader === 'function') showGlobalLoader("Scanning media bucket...");

            // Build YYYY-MM-DD folder list so Storage only scans requested dates
            const targetFolders = [];
            const folderCursor = new Date(`${range.startVal}T00:00:00`);
            const folderEnd = new Date(`${range.endVal}T00:00:00`);
            while (folderCursor <= folderEnd) {
                const y = folderCursor.getFullYear();
                const m = String(folderCursor.getMonth() + 1).padStart(2, '0');
                const d = String(folderCursor.getDate()).padStart(2, '0');
                targetFolders.push(`${y}-${m}-${d}`);
                folderCursor.setDate(folderCursor.getDate() + 1);
            }

            const { data: allFiles, error: scanError } = await listAllRepairMedia(targetFolders);
            if (scanError) {
                hideGlobalLoader(); alert('Could not list media: ' + scanError.message); return;
            }

            const matchingFiles = allFiles.filter(f => {
                if (!f.name || f.name === '.emptyFolderPlaceholder') return false;
                const baseName = f.name.toLowerCase().split('/').pop();
                // Protect PWA icon & system assets from accidental deletion
                if (baseName === 'ke.jpg' || baseName === 'ke.png' || baseName === 'favicon.ico') return false;
                const fileType = classifyMediaFile(f.name);
                if (!selectedTypes.has(fileType)) return false;
                const rawDate = f.created_at || f.updated_at;
                if (!rawDate) return false;
                const fileDate = new Date(rawDate);
                return fileDate >= range.startTime && fileDate <= range.endTime;
            });

            if (typeof hideGlobalLoader === 'function') hideGlobalLoader();

            if (matchingFiles.length === 0) {
                alert("No matching media files found in the selected date range.");
                return;
            }

            if (!confirm(`⚠️ Permanently delete ${matchingFiles.length} media file(s) uploaded between ${range.startVal} and ${range.endVal}? This cannot be undone.`)) {
                return;
            }

            if (typeof showGlobalLoader === 'function') showGlobalLoader(`Deleting ${matchingFiles.length} media files...`);
            const fileNames = matchingFiles.map(f => f.name);
            for (let i = 0; i < fileNames.length; i += 100) {
                const batch = fileNames.slice(i, i + 100);
                const { error: delErr } = await supabaseClient.storage.from('repair_media').remove(batch);
                if (delErr) {
                    if (typeof hideGlobalLoader === 'function') hideGlobalLoader();
                    alert("Error deleting media batch: " + delErr.message);
                    return;
                }
            }

            if (typeof hideGlobalLoader === 'function') hideGlobalLoader();
            if (cleanupMediaModal) cleanupMediaModal.style.display = 'none';
            alert(`✅ Successfully deleted ${fileNames.length} media file(s).`);
        });
    }

    if (btnOpenCleanupData) {
        btnOpenCleanupData.addEventListener('click', () => {
            const range = getValidatedCleanupRange();
            if (!range) return;
            if (cleanupDataRangeText) {
                cleanupDataRangeText.textContent = `Target date range: ${range.startVal} to ${range.endVal}`;
            }
            if (cleanupDataModal) cleanupDataModal.style.display = 'flex';
        });
    }

    if (closeCleanupDataModalBtn) closeCleanupDataModalBtn.addEventListener('click', () => cleanupDataModal.style.display = 'none');
    if (cancelCleanupDataBtn) cancelCleanupDataBtn.addEventListener('click', () => cleanupDataModal.style.display = 'none');

    async function deleteByInChunks(tableName, colName, values) {
        for (let i = 0; i < values.length; i += 150) {
            const chunk = values.slice(i, i + 150);
            const { error } = await supabaseClient.from(tableName).delete().in(colName, chunk);
            if (error) throw new Error(`${tableName}: ${error.message}`);
        }
    }

    if (confirmCleanupDataBtn) {
        confirmCleanupDataBtn.addEventListener('click', async () => {
            const range = getValidatedCleanupRange();
            if (!range) return;

            const selectedTables = Array.from(document.querySelectorAll('.cleanup-table-check:checked')).map(cb => cb.value);
            if (selectedTables.length === 0) {
                alert("Please select at least one table to clean up.");
                return;
            }

            if (!confirm(`⚠️ Permanently delete records from [${selectedTables.join(', ')}] between ${range.startVal} and ${range.endVal}? This cannot be undone.`)) {
                return;
            }

            if (typeof showGlobalLoader === 'function') showGlobalLoader("Cleaning up database tables...");
            try {
                // Delete child/log tables first, orders last
                const orderedTables = ['repair_log', 'follow_up', 'drivers_log', 'fleet_pairing', 'carried_in_devices', 'inventory_log', 'orders'];
                for (const tbl of orderedTables) {
                    if (!selectedTables.includes(tbl)) continue;

                    if (tbl === 'repair_log') {
                        await deleteByInChunks('repair_log', 'assign_date', range.ddMmYyyyList);
                    } else if (tbl === 'drivers_log') {
                        await deleteByInChunks('drivers_log', 'action_date', range.ddMmYyyyList);
                    } else if (tbl === 'fleet_pairing') {
                        await deleteByInChunks('fleet_pairing', 'date', range.ddMmYyyyList);
                    } else if (tbl === 'carried_in_devices') {
                        await deleteByInChunks('carried_in_devices', 'carried_in_date', range.ddMmYyyyList);
                    } else if (tbl === 'orders') {
                        // Fetch matching order SOs first so any remaining repair_log rows for those SOs
                        // (e.g. from later dates outside the range) are deleted before orders
                        const targetSOs = [];
                        for (let i = 0; i < range.ordersDateList.length; i += 150) {
                            const chunk = range.ordersDateList.slice(i, i + 150);
                            let from = 0;
                            const step = 999;
                            while (true) {
                                const { data: ordRows, error: fetchOrdErr } = await supabaseClient
                                    .from('orders')
                                    .select('so')
                                    .in('date', chunk)
                                    .range(from, from + step);
                                if (fetchOrdErr) throw new Error(`orders: ${fetchOrdErr.message}`);
                                if (ordRows && ordRows.length > 0) {
                                    ordRows.forEach(r => { if (r.so) targetSOs.push(r.so); });
                                }
                                if (!ordRows || ordRows.length <= step) break;
                                from += step + 1;
                            }
                        }
                        if (targetSOs.length > 0) {
                            await deleteByInChunks('repair_log', 'so', targetSOs);
                            await deleteByInChunks('orders', 'so', targetSOs);
                        }
                    } else if (tbl === 'follow_up') {
                        const { error } = await supabaseClient
                            .from('follow_up')
                            .delete()
                            .or(`and(submitted_at.gte.${range.startISO},submitted_at.lte.${range.endISO}),and(submitted_at.is.null,created_at.gte.${range.startISO},created_at.lte.${range.endISO})`);
                        if (error) throw new Error(`follow_up: ${error.message}`);
                    } else if (tbl === 'inventory_log') {
                        const { error } = await supabaseClient
                            .from('inventory_log')
                            .delete()
                            .gte('created_at', range.startISO)
                            .lte('created_at', range.endISO);
                        if (error) throw new Error(`inventory_log: ${error.message}`);
                    }
                }

                if (typeof hideGlobalLoader === 'function') hideGlobalLoader();
                if (cleanupDataModal) cleanupDataModal.style.display = 'none';
                alert(`✅ Clean-up complete for: ${selectedTables.join(', ')}`);
            } catch (err) {
                if (typeof hideGlobalLoader === 'function') hideGlobalLoader();
                alert("Clean-up failed: " + err.message);
            }
        });
    }
})();