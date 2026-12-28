// ==========================================
// --- MY TEAM DASHBOARD MODULE ---
// ==========================================

(function() {
    const btnMyTeam = document.getElementById('btnMyTeam');
    const myTeamPage = document.getElementById('myTeamPage');
    const myTeamHubBtn = document.getElementById('myTeamHubBtn');
    const btnFetchMyTeam = document.getElementById('btnFetchMyTeam');
    const myTeamSupervisorSelect = document.getElementById('myTeamSupervisorSelect');
    const menuPage = document.getElementById('menuPage');

    if (!btnMyTeam) return;

    // Standardize HTML date formats
    const formatInputDate = (dateObj) => {
        const y = dateObj.getFullYear();
        const m = String(dateObj.getMonth() + 1).padStart(2, '0');
        const d = String(dateObj.getDate()).padStart(2, '0');
        return `${y}-${m}-${d}`;
    };

    // Navigation and Init
    btnMyTeam.addEventListener('click', async () => {
        document.querySelectorAll('.page.active').forEach(p => p.classList.remove('active'));
        myTeamPage.classList.add('active');

        // Set Default Dates to current month
        const now = new Date();
        const firstDay = new Date(now.getFullYear(), now.getMonth(), 1);
        document.getElementById('myTeamStartDate').value = formatInputDate(firstDay);
        document.getElementById('myTeamEndDate').value = formatInputDate(now);

        // Manager specific UI setup
        const isManager = currentUser.role.toLowerCase().includes('manager') || currentUser.role.toLowerCase().includes('admin');
        if (isManager) {
            document.getElementById('myTeamManagerSelectContainer').style.display = 'flex';
            if (myTeamSupervisorSelect.children.length <= 1) {
                const { data } = await supabaseClient.from('profiles').select('username').ilike('role', '%supervisor%').order('username');
                if (data) {
                    data.forEach(s => {
                        const opt = document.createElement('option');
                        opt.value = s.username;
                        opt.textContent = s.username;
                        myTeamSupervisorSelect.appendChild(opt);
                    });
                }
            }
        }
    });

    myTeamHubBtn.addEventListener('click', () => {
        myTeamPage.classList.remove('active');
        menuPage.classList.add('active');
    });

    // Core Fetch Engine
    btnFetchMyTeam.addEventListener('click', async () => {
        const isManager = currentUser.role.toLowerCase().includes('manager') || currentUser.role.toLowerCase().includes('admin');
        let targetSupervisor = currentUser.username;

        if (isManager) {
            targetSupervisor = myTeamSupervisorSelect.value;
            if (!targetSupervisor) return alert("Please select a supervisor from the dropdown.");
        }

        const startStr = document.getElementById('myTeamStartDate').value;
        const endStr = document.getElementById('myTeamEndDate').value;

        if (!startStr || !endStr) {
            return alert("Please ensure both Start and End dates are selected.");
        }

        showGlobalLoader("Gathering Team Metrics...");

        // 1. Compile the team list
        const { data: supProfile } = await supabaseClient
            .from('profiles')
            .select('team_members')
            .eq('username', targetSupervisor)
            .single();
            
        let teamList = [targetSupervisor]; // Inherently add the supervisor to their own pool
        
        if (supProfile && supProfile.team_members) {
            try {
                // Handle both JSON strings and native JSONB arrays
                const parsedTeam = typeof supProfile.team_members === 'string' 
                    ? JSON.parse(supProfile.team_members) 
                    : supProfile.team_members;
                
                if (Array.isArray(parsedTeam)) {
                    parsedTeam.forEach(t => {
                        if (!teamList.includes(t)) teamList.push(t);
                    });
                }
            } catch (e) {
                console.error("Failed to parse team_members array:", e);
            }
        }

        let expandedTeamList = [];
        teamList.forEach(t => {
            expandedTeamList.push(t);
            expandedTeamList.push(t.toLowerCase());
            expandedTeamList.push(t.toUpperCase());
            expandedTeamList.push(t.charAt(0).toUpperCase() + t.slice(1).toLowerCase());
        });

        // Generate the exact DD-MM-YYYY dates required to pull the ledger from repair_log
        let dateStringsToFetch = [];
        let currentDay = new Date(`${startStr}T00:00:00`);
        const endLimit = new Date(`${endStr}T23:59:59`);
        
        while (currentDay <= endLimit) {
            const dd = String(currentDay.getDate()).padStart(2, '0');
            const mm = String(currentDay.getMonth() + 1).padStart(2, '0');
            const yyyy = currentDay.getFullYear();
            dateStringsToFetch.push(`${dd}-${mm}-${yyyy}`);
            currentDay.setDate(currentDay.getDate() + 1);
        }

        // 2. Fetch Time-Bound Ledger (Repair Logs) with narrow columns for "Total Assigned" & "Completed"
        let repairLogs = await fetchAllRecords('repair_log', 'assign_date', dateStringsToFetch, {
            select: 'so, assigned_tech, assigned_by, end_tech, assign_date, assign_time, status, collected'
        });
        repairLogs = repairLogs.filter(log => {
            const aTech = String(log.assigned_tech || '').trim().toLowerCase();
            const eTech = String(log.end_tech || '').trim().toLowerCase();
            const actBy = String(log.assigned_by || '').trim().toLowerCase();
            return teamList.some(t => {
                const s = t.toLowerCase();
                return s === aTech || s === eTech || s === actBy;
            });
        });

        // 3. Fetch Stock (Live view)
        const stock = await fetchAllRecords('inventory_current_stock_view', 'tech_id', expandedTeamList);

        // 4. Fetch Inventory Logs (Server-side timestamp filter + narrow columns)
        const startIso = new Date(`${startStr}T00:00:00`).toISOString();
        const endIso = endLimit.toISOString();
        let logs = [];
        const TECH_CHUNK = 150;
        for (let i = 0; i < expandedTeamList.length; i += TECH_CHUNK) {
            const techChunk = expandedTeamList.slice(i, i + TECH_CHUNK);
            let from = 0;
            const step = 999;
            while (true) {
                const { data: logChunk, error: logErr } = await supabaseClient
                    .from('inventory_log')
                    .select('created_at, tech_id, so, part_name, qty, direction, comment')
                    .in('tech_id', techChunk)
                    .gte('created_at', startIso)
                    .lte('created_at', endIso)
                    .range(from, from + step);
                if (logErr) {
                    console.error('Error fetching inventory_log:', logErr.message);
                    break;
                }
                if (logChunk && logChunk.length > 0) logs = logs.concat(logChunk);
                if (!logChunk || logChunk.length <= step) break;
                from += step + 1;
            }
        }

        // 5. Fetch Team Wallet Data (Read-Only, strictly scoped to team_members)
        const lowerTeamList = [...new Set(teamList.map(t => String(t || '').trim().toLowerCase()).filter(Boolean))];
        let teamUnsettled = [];
        let teamMoneyLogs = [];
        try {
            const [uRes, mRes] = await Promise.all([
                supabaseClient
                    .from('wallet_unsettled_collections_view')
                    .select('id, tx_date, person_username, so, amount, remaining_amount, payment_method, verification_status, comment, is_test')
                    .in('person_username', lowerTeamList)
                    .gt('remaining_amount', 0)
                    .order('tx_date', { ascending: true }),
                supabaseClient
                    .from('wallet_transactions')
                    .select('id, tx_date, direction, entry_type, payment_method, person_username, counterparty_username, recipient_name, amount, so, comment, is_test')
                    .in('person_username', lowerTeamList)
                    .eq('commit_status', 'committed')
                    .gte('tx_date', startStr)
                    .lte('tx_date', endStr)
                    .order('id', { ascending: false })
            ]);
            teamUnsettled = uRes.data || [];
            teamMoneyLogs = mRes.data || [];
        } catch (err) {
            console.warn('Could not load team wallet data:', err);
        }

        hideGlobalLoader();

        renderWorkload(teamList, repairLogs);
        renderStock(stock);
        renderLogs(logs);
        renderTeamWallets(lowerTeamList, teamUnsettled, teamMoneyLogs);
        renderTeamMoneyLogs(teamMoneyLogs);
    });

    // --- ISOLATED MODAL LOGIC ---
    const myTeamDetailsModal = document.getElementById('myTeamDetailsModal');
    document.getElementById('closeMyTeamModalBtn').addEventListener('click', () => {
        myTeamDetailsModal.style.display = 'none';
    });

    window.openMyTeamMetric = function(tech, type) {
        const listContainer = document.getElementById('myTeamModalList');
        listContainer.innerHTML = '';
        document.getElementById('myTeamModalTitle').textContent = `Details: ${type.toUpperCase()}`;
        document.getElementById('myTeamModalSubtitle').textContent = `Records for ${tech}`;
        
        let targetData = [];
        const htmlChunks = [];
        
        if (type === 'assigned') {
            targetData = globalMyTeamLogs.filter(l => String(l.assigned_tech || '').trim().toLowerCase() === tech.toLowerCase());
            const uniqueSOs = new Set();
            targetData.forEach(l => {
                if (!uniqueSOs.has(l.so)) {
                    uniqueSOs.add(l.so);
                    htmlChunks.push(`
                        <div style="background: var(--card-bg); padding: 10px; border: 1px solid var(--border-color); border-radius: 4px; cursor: pointer; transition: 0.2s;" onmouseover="this.style.borderColor='#1976d2'" onmouseout="this.style.borderColor='var(--border-color)'" onclick="searchAndOpenOrder('${l.so}')">
                            <strong style="color: #1976d2;">SO: ${l.so}</strong><br>
                            <span style="font-size: 11px;">Assigned on: ${l.assign_date} at ${l.assign_time}</span>
                        </div>`);
                }
            });
        } else if (type === 'acted') {
            targetData = globalMyTeamLogs.filter(l => String(l.assigned_by || '').trim().toLowerCase() === tech.toLowerCase());
            const uniqueSOs = new Set();
            targetData.forEach(l => {
                if (!uniqueSOs.has(l.so)) {
                    uniqueSOs.add(l.so);
                    htmlChunks.push(`
                        <div style="background: var(--card-bg); padding: 10px; border: 1px solid var(--border-color); border-radius: 4px; cursor: pointer; transition: 0.2s;" onmouseover="this.style.borderColor='#2e7d32'" onmouseout="this.style.borderColor='var(--border-color)'" onclick="searchAndOpenOrder('${l.so}')">
                            <strong style="color: #2e7d32;">SO: ${l.so}</strong><br>
                            <span style="font-size: 11px;">Action Submitted: ${l.assign_date} at ${l.assign_time} | Status: ${l.status || 'N/A'}</span>
                        </div>`);
                }
            });
        } else if (type === 'pending') {
            const assigned = globalMyTeamLogs.filter(l => String(l.assigned_tech || '').trim().toLowerCase() === tech.toLowerCase());
            const acted = globalMyTeamLogs.filter(l => String(l.assigned_by || '').trim().toLowerCase() === tech.toLowerCase());
            const actedSOs = new Set(acted.map(l => l.so));
            
            const uniquePending = new Set();
            assigned.forEach(l => {
                if (!actedSOs.has(l.so) && !uniquePending.has(l.so)) {
                    uniquePending.add(l.so);
                    htmlChunks.push(`
                        <div style="background: var(--card-bg); padding: 10px; border: 1px solid var(--border-color); border-radius: 4px; cursor: pointer; transition: 0.2s;" onmouseover="this.style.borderColor='#d32f2f'" onmouseout="this.style.borderColor='var(--border-color)'" onclick="searchAndOpenOrder('${l.so}')">
                            <strong style="color: #d32f2f;">SO: ${l.so}</strong><br>
                            <span style="font-size: 11px;">Assigned on: ${l.assign_date}. No action submitted yet.</span>
                        </div>`);
                }
            });
        } else if (type === 'finished') {
            targetData = globalMyTeamLogs.filter(l => String(l.end_tech || '').trim().toLowerCase() === tech.toLowerCase());
            targetData.forEach(l => {
                htmlChunks.push(`
                    <div style="background: var(--card-bg); padding: 10px; border: 1px solid var(--border-color); border-radius: 4px; cursor: pointer; transition: 0.2s;" onmouseover="this.style.borderColor='#1976d2'" onmouseout="this.style.borderColor='var(--border-color)'" onclick="searchAndOpenOrder('${l.so}')">
                        <strong style="color: #1976d2;">SO: ${l.so}</strong><br>
                        <span style="font-size: 11px;">Completed/Finished on: ${l.assign_date} at ${l.assign_time}</span>
                    </div>`);
            });
        }

        else if (type === 'collected') {
            // Filter where the technician acted on the ticket and the collected amount is greater than 0
            targetData = globalMyTeamLogs.filter(l => String(l.assigned_by || '').trim().toLowerCase() === tech.toLowerCase() && Number(l.collected) > 0);
            const uniqueSOs = new Set();
            targetData.forEach(l => {
                if (!uniqueSOs.has(l.so)) {
                    uniqueSOs.add(l.so);
                    htmlChunks.push(`
                        <div style="background: var(--card-bg); padding: 10px; border: 1px solid var(--border-color); border-radius: 4px; cursor: pointer; transition: 0.2s;" onmouseover="this.style.borderColor='#fbc02d'" onmouseout="this.style.borderColor='var(--border-color)'" onclick="searchAndOpenOrder('${l.so}')">
                            <strong style="color: #fbc02d;">SO: ${l.so}</strong><br>
                            <span style="font-size: 11px;">Collection Date: ${l.assign_date} at ${l.assign_time} | Amount: ${l.collected}</span>
                        </div>`);
                }
            });
        } else if (type === 'wallet_cash') {
            const rows = globalTeamUnsettled.filter(u => u.person_username === tech.toLowerCase() && u.payment_method === 'cash');
            rows.forEach(o => {
                htmlChunks.push(`
                    <div style="background: var(--card-bg); padding: 10px; border: 1px solid #f59e0b; border-left: 4px solid #f59e0b; border-radius: 4px; cursor: pointer;" onclick="searchAndOpenOrder('${window.escapeHtml(o.so)}')">
                        <strong style="color: #f59e0b;">SO: ${window.escapeHtml(o.so)}</strong> — <strong>${Number(o.remaining_amount).toLocaleString()} EGP</strong><br>
                        <span style="font-size: 11px;">Date: ${window.escapeHtml(o.tx_date)} · ${window.escapeHtml(o.comment || '')}</span>
                    </div>`);
            });
        } else if (type === 'wallet_visa') {
            const rows = globalTeamUnsettled.filter(u => u.person_username === tech.toLowerCase() && u.payment_method !== 'cash');
            rows.forEach(o => {
                htmlChunks.push(`
                    <div style="background: var(--card-bg); padding: 10px; border: 1px solid #0284c7; border-left: 4px solid #0284c7; border-radius: 4px; cursor: pointer;" onclick="searchAndOpenOrder('${window.escapeHtml(o.so)}')">
                        <strong style="color: #0284c7;">SO: ${window.escapeHtml(o.so)}</strong> — <strong>${Number(o.remaining_amount).toLocaleString()} EGP</strong><br>
                        <span style="font-size: 11px;">${window.escapeHtml(o.tx_date)} · ${window.escapeHtml(o.verification_status)} · ${window.escapeHtml(o.comment || '')}</span>
                    </div>`);
            });
        }

        listContainer.innerHTML = htmlChunks.length > 0
            ? htmlChunks.join('')
            : '<span style="opacity: 0.7;">No records found.</span>';
        myTeamDetailsModal.style.display = 'flex';
    };

    window.searchAndOpenOrder = async function(so) {
        document.getElementById('detailsModal').style.zIndex = '1200'; 
        showGlobalLoader("Locating Order...");
        const { data } = await supabaseClient.from('orders').select('*').eq('so', so).single();
        hideGlobalLoader();
        if (data && typeof openViewOnlyModal === 'function') {
            openViewOnlyModal(data);
        } else {
            alert("Could not load order details.");
        }
    };

    let globalMyTeamLogs = [];
    let globalTeamUnsettled = [];

    function calcTeamAgeDays(isoDate) {
        if (!isoDate) return 0;
        const m = String(isoDate).match(/^(\d{4})-(\d{2})-(\d{2})$/);
        if (!m) return 0;
        const rowMs = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime();
        const now = new Date();
        return Math.max(0, Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() - rowMs) / 86400000));
    }

    function renderTeamWallets(teamList, unsettled, moneyLogs) {
        globalTeamUnsettled = unsettled || [];
        const tbody = document.getElementById('myTeamWalletBody');
        if (!tbody) return;
        tbody.innerHTML = '';

        teamList.sort().forEach(member => {
            const safe = member.toLowerCase();
            const cashRows = globalTeamUnsettled.filter(u => u.person_username === safe && u.payment_method === 'cash');
            const visaRows = globalTeamUnsettled.filter(u => u.person_username === safe && u.payment_method !== 'cash');
            const cashTotal = cashRows.reduce((s, r) => s + Number(r.remaining_amount || 0), 0);
            const visaTotal = visaRows.reduce((s, r) => s + Number(r.remaining_amount || 0), 0);
            const maxAge = cashRows.reduce((mx, r) => Math.max(mx, calcTeamAgeDays(r.tx_date)), 0);
            const delivered = (moneyLogs || [])
                .filter(l => l.person_username === safe && l.entry_type === 'handover')
                .reduce((s, l) => s + Number(l.amount || 0), 0);
            const ageColor = maxAge > 7 ? '#e11d48' : maxAge > 3 ? '#f59e0b' : '#10b981';

            tbody.innerHTML += `
                <tr style="border-bottom: 1px solid var(--border-color);">
                    <td style="font-weight: bold; padding: 8px;">${window.escapeHtml(member)}</td>
                    <td style="padding: 8px; text-align: center;">
                        <span class="metric-clickable" style="color: #f59e0b; font-weight: bold; cursor: pointer;" onclick="openMyTeamMetric('${window.escapeHtml(member)}', 'wallet_cash')">${cashTotal.toLocaleString()} EGP</span>
                    </td>
                    <td style="padding: 8px; text-align: center;">${cashRows.length}</td>
                    <td style="padding: 8px; text-align: center;">
                        <span class="metric-clickable" style="color: #0284c7; font-weight: bold; cursor: pointer;" onclick="openMyTeamMetric('${window.escapeHtml(member)}', 'wallet_visa')">${visaTotal.toLocaleString()} EGP</span>
                    </td>
                    <td style="padding: 8px; text-align: center; color: ${cashRows.length ? ageColor : 'inherit'}; font-weight: bold;">${cashRows.length ? maxAge + 'd' : '—'}</td>
                    <td style="padding: 8px; text-align: center; color: #10b981; font-weight: bold;">${delivered.toLocaleString()} EGP</td>
                </tr>
            `;
        });
    }

    function renderTeamMoneyLogs(moneyLogs) {
        const tbody = document.getElementById('myTeamMoneyLogBody');
        if (!tbody) return;
        tbody.innerHTML = '';
        if (!moneyLogs || moneyLogs.length === 0) {
            tbody.innerHTML = '<tr><td colspan="7" style="text-align: center; opacity: 0.7; padding: 10px;">No committed money records found for the selected dates.</td></tr>';
            return;
        }
        moneyLogs.forEach(l => {
            const isOut = l.entry_type === 'handover' || l.direction === 'out';
            const color = isOut ? '#e11d48' : '#10b981';
            const ref = l.entry_type === 'handover'
                ? `To: ${l.counterparty_username || 'Coordinator'}`
                : (l.so || l.recipient_name || l.entry_type);
            tbody.innerHTML += `
                <tr style="border-bottom: 1px solid var(--border-color); background: ${isOut ? 'rgba(225,29,72,0.06)' : 'rgba(16,185,129,0.06)'};">
                    <td style="padding: 8px; font-weight: bold; color: ${color};">${isOut ? '▼ OUT' : '▲ IN'}</td>
                    <td style="font-size: 11px; padding: 8px; white-space: nowrap;">${window.escapeHtml(l.tx_date || '')}</td>
                    <td style="font-weight: bold; padding: 8px;">${window.escapeHtml(l.person_username || '')}</td>
                    <td style="font-size: 11px; padding: 8px;">${window.escapeHtml(l.payment_method || 'cash')}</td>
                    <td style="font-size: 11px; padding: 8px;">${window.escapeHtml(ref)}</td>
                    <td style="font-weight: bold; color: ${color}; padding: 8px; white-space: nowrap;">${isOut ? '-' : '+'}${Number(l.amount || 0).toLocaleString()} EGP</td>
                    <td style="font-size: 11px; padding: 8px;">${window.escapeHtml(l.comment || '')}</td>
                </tr>
            `;
        });
    }

    // Render Engines
    function renderWorkload(teamList, repairLogs) {
        globalMyTeamLogs = repairLogs;
        
        const tbody = document.getElementById('myTeamWorkloadBody');
        tbody.innerHTML = '';
        
        teamList.sort().forEach(tech => {
            const safeTech = tech.toLowerCase();
            
            let assignedSOs = new Set();
            let actedSOs = new Set();
            let finishedCount = 0;
            let collectedSum = 0;

            // Strict time-bound ledger analysis
            repairLogs.forEach(log => {
                const so = log.so;
                if (String(log.assigned_tech || '').trim().toLowerCase() === safeTech) assignedSOs.add(so);
                if (String(log.assigned_by || '').trim().toLowerCase() === safeTech) {
                    actedSOs.add(so);
                    collectedSum += (Number(log.collected) || 0);
                }
                if (String(log.end_tech || '').trim().toLowerCase() === safeTech) finishedCount++;
            });

            // Mathematical reduction for Left Out (Pending)
            let overlapCount = 0;
            assignedSOs.forEach(so => { if (actedSOs.has(so)) overlapCount++; });
            const pendingCount = assignedSOs.size - overlapCount;

            tbody.innerHTML += `
                <tr style="border-bottom: 1px solid var(--border-color);">
                    <td style="font-weight: bold; padding: 10px;">${tech}</td>
                    <td style="padding: 10px; text-align: center;">
                        <span class="metric-clickable" style="color: var(--text-color); cursor: pointer; font-weight: bold;" onclick="openMyTeamMetric('${tech}', 'assigned')">${assignedSOs.size}</span>
                    </td>
                    <td style="padding: 10px; text-align: center;">
                        <span class="metric-clickable" style="color: #2e7d32; cursor: pointer; font-weight: bold;" onclick="openMyTeamMetric('${tech}', 'acted')">${actedSOs.size}</span>
                    </td>
                    <td style="padding: 10px; text-align: center;">
                        <span class="metric-clickable" style="color: #d32f2f; cursor: pointer; font-weight: bold;" onclick="openMyTeamMetric('${tech}', 'pending')">${pendingCount}</span>
                    </td>
                    <td style="padding: 10px; text-align: center;">
                        <span class="metric-clickable" style="color: #1976d2; cursor: pointer; font-weight: bold;" onclick="openMyTeamMetric('${tech}', 'finished')">${finishedCount}</span>
                    </td>
                    <td style="padding: 10px; text-align: center;">
                        <span class="metric-clickable" style="color: #fbc02d; cursor: pointer; font-weight: bold;" onclick="openMyTeamMetric('${tech}', 'collected')">${collectedSum}</span>
                    </td>
                </tr>
            `;
        });
    }

    function renderStock(stock) {
        const tbody = document.getElementById('myTeamStockBody');
        tbody.innerHTML = '';
        
        if (stock.length === 0) {
            tbody.innerHTML = '<tr><td colspan="4" style="text-align: center; opacity: 0.7; padding: 10px;">No active stock found for this team.</td></tr>';
            return;
        }

        stock.sort((a, b) => a.tech_id.localeCompare(b.tech_id)).forEach(s => {
            tbody.innerHTML += `
                <tr style="border-bottom: 1px solid var(--border-color);">
                    <td style="font-weight: bold; padding: 8px;">${s.tech_id || ''}</td>
                    <td style="padding: 8px;">${s.so || ''}</td>
                    <td style="padding: 8px;">${s.part_name || ''}</td>
                    <td style="color: #1976d2; font-weight: bold; padding: 8px; text-align: center;">${s.qty_on_hand || 0}</td>
                </tr>
            `;
        });
    }

    function renderLogs(logs) {
        const tbody = document.getElementById('myTeamLogsBody');
        tbody.innerHTML = '';
        
        if (logs.length === 0) {
            tbody.innerHTML = '<tr><td colspan="7" style="text-align: center; opacity: 0.7; padding: 10px;">No inventory logs found for the selected dates.</td></tr>';
            return;
        }

        logs.sort((a, b) => new Date(b.created_at) - new Date(a.created_at)).forEach(l => {
            const cleanDate = new Date(l.created_at).toLocaleDateString() + ' ' + new Date(l.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
            const dirColor = l.direction === 'IN' ? '#2e7d32' : '#d32f2f';
            
            tbody.innerHTML += `
                <tr style="border-bottom: 1px solid var(--border-color);">
                    <td style="font-size: 11px; padding: 8px;">${cleanDate}</td>
                    <td style="font-weight: bold; padding: 8px;">${l.tech_id || ''}</td>
                    <td style="padding: 8px;">${l.so || ''}</td>
                    <td style="padding: 8px;">${l.part_name || ''}</td>
                    <td style="font-weight: bold; padding: 8px; text-align: center;">${l.qty || 0}</td>
                    <td style="color: ${dirColor}; font-weight: bold; padding: 8px; text-align: center;">${l.direction || ''}</td>
                    <td style="font-size: 11px; padding: 8px;">${l.comment || ''}</td>
                </tr>
            `;
        });
    }
})();