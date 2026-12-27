// ==========================================
// --- TICKET, FOLLOW-UP & USER HISTORY ---
// ==========================================

// --- UNIVERSAL TICKET HISTORY FETCHER ---
function fetchAndRenderTicketHistory(soNumber) {
    // 1. Un-hide the history section and show loading text
    document.getElementById('coordHistorySection').style.display = 'block';
    document.getElementById('lastPushedByValue').textContent = 'Loading...';
    document.getElementById('coordCommentsList').innerHTML = '<span style="color: gray;">Loading comments...</span>';

    // 2. Fetch the data from the repair_log
    supabaseClient.from('repair_log')
        .select('*')
        .eq('so', soNumber)
        .then(({ data: logs, error }) => {
            if (error) {
                document.getElementById('coordCommentsList').innerHTML = '<span style="color: #d32f2f;">Failed to load history.</span>';
                document.getElementById('lastPushedByValue').textContent = 'Error loading data';
                return;
            }
            
            if (!logs || logs.length === 0) {
                 document.getElementById('coordCommentsList').innerHTML = '<span style="color: gray;">No comments found.</span>';
                 document.getElementById('lastPushedByValue').textContent = 'Unknown';
                 return;
            }

            // 3. Sort logs newest-first
            logs.sort((a, b) => {
                const parseDate = (d) => d ? d.split('-').reverse().join('-') : '1970-01-01';
                const timeA = new Date(`${parseDate(a.assign_date)}T${a.assign_time || '00:00'}`);
                const timeB = new Date(`${parseDate(b.assign_date)}T${b.assign_time || '00:00'}`);
                return timeB - timeA; 
            });

            // 4. Find who last pushed this to back_office
            const backOfficeLogs = logs.filter(l => l.status === 'back_office');
            if (backOfficeLogs.length > 0) {
                const latestPush = backOfficeLogs[0];
                document.getElementById('lastPushedByValue').textContent = `${latestPush.assigned_by || 'Unknown'} (on ${latestPush.assign_date} at ${latestPush.assign_time})`;
            } else {
                document.getElementById('lastPushedByValue').textContent = 'N/A';
            }

            // 5. Extract and format relevant logs (Comments AND Assignments)
            const displayLogs = logs.filter(l => (l.comment && l.comment.trim() !== '') || l.status === 'Technician');
            const commentsContainer = document.getElementById('coordCommentsList');
            commentsContainer.innerHTML = '';

            if (displayLogs.length > 0) {
                displayLogs.forEach(log => {
                    const div = document.createElement('div');
                    div.style.padding = '8px';
                    div.style.background = 'var(--bg-color)';
                    div.style.border = '1px solid var(--border-color)';
                    div.style.borderRadius = '4px';
                    
                    let contentHtml = '';
                    
                    // Inject Assignment Badge if applicable
                    if (log.status === 'Technician' && log.assigned_tech) {
                        contentHtml += `<div style="margin-top: 4px; margin-bottom: 4px; display: inline-block; background: #e3f2fd; color: #1976d2; padding: 3px 6px; border-radius: 4px; font-size: 12px; font-weight: bold; border: 1px solid #90caf9;">🔄 Assigned to: ${log.assigned_tech}</div><br>`;
                    }
                    if (Array.isArray(log.reassignment_history) && log.reassignment_history.length > 0) {
                        const trail = log.reassignment_history.map(r => `${r.from || '?'} → ${r.to || '?'}${r.time ? ' (' + r.time + ')' : ''}`).join(' • ');
                        contentHtml += `<div style="margin-top: 2px; margin-bottom: 4px; display: inline-block; background: rgba(245,158,11,0.14); color: #f59e0b; padding: 2px 6px; border-radius: 4px; font-size: 11px; border: 1px solid rgba(245,158,11,0.35);">↻ ${trail}</div><br>`;
                    }
                    
                    // Inject Comment Payload if applicable
                    if (log.comment && log.comment.trim() !== '') {
                        contentHtml += `<span style="margin-top: 4px; display: inline-block; color: var(--text-color);">${log.comment}</span>`;
                    }

                    div.innerHTML = `
                        <strong style="color: #4caf50;">${log.assigned_by || 'System'}</strong> 
                        <span style="font-size: 11px; opacity: 0.7;">(${log.assign_date} at ${log.assign_time}):</span><br>
                        ${contentHtml}
                    `;
                    commentsContainer.appendChild(div);
                });
            } else {
                commentsContainer.innerHTML = '<span style="color: gray;">No activity recorded yet.</span>';
            }
        });
}

// --- USER HISTORY PANEL LOGIC (FIXED) ---

async function fetchAndRenderUserHistory() {
    const historyBody = document.getElementById('historyPanelBody');
    if (!historyBody) return;

    if (!currentUser || !currentUser.username) {
        historyBody.innerHTML = '<p style="text-align: center; opacity: 0.7;">Please log in to view history.</p>';
        return;
    }

    historyBody.innerHTML = '<p style="text-align: center; opacity: 0.7;">Loading history...</p>';

    // Normalize username to lowercase per system-wide convention
    const activeUser = currentUser.username.trim().toLowerCase();

    const HISTORY_COLS = 'so, assign_date, assign_time, assigned_by, assigned_tech, status, comment';
    // Query only the 7 visible columns, newest first, capped at 50 rows
    const { data: logs, error } = await supabaseClient
        .from('repair_log')
        .select(HISTORY_COLS)
        .or(`assigned_by.eq.${activeUser},assigned_tech.eq.${activeUser}`)
        .order('assignation_id', { ascending: false })
        .limit(50);

    if (error) {
        console.error("Error fetching user history:", error);
        
        // Fallback: Query assigned_by and assigned_tech separately if needed
        const [resBy, resTech] = await Promise.all([
            supabaseClient.from('repair_log').select(HISTORY_COLS).eq('assigned_by', activeUser).order('assignation_id', { ascending: false }).limit(50),
            supabaseClient.from('repair_log').select(HISTORY_COLS).eq('assigned_tech', activeUser).order('assignation_id', { ascending: false }).limit(50)
        ]);

        const combined = [...(resBy.data || []), ...(resTech.data || [])];
        const uniqueMap = new Map();
        combined.forEach((item) => {
            const key = item.assignation_id != null
                ? String(item.assignation_id)
                : `${item.so}_${item.assign_date || ''}_${item.assign_time || ''}_${item.status || ''}`;
            uniqueMap.set(key, item);
        });
        
        const fallbackLogs = Array.from(uniqueMap.values());
        if (fallbackLogs.length > 0) {
            sortAndDisplayHistory(fallbackLogs, historyBody);
            return;
        }

        historyBody.innerHTML = '<p style="color: #d32f2f; text-align: center;">Failed to load history.</p>';
        return;
    }

    if (!logs || logs.length === 0) {
        historyBody.innerHTML = '<p style="text-align: center; opacity: 0.7;">No recent activity found.</p>';
        return;
    }

    sortAndDisplayHistory(logs, historyBody);
}

// Helper function to sort logs by assign_date & assign_time (Newest First) and render top 50
async function sortAndDisplayHistory(logs, historyBody) {
    logs.sort((a, b) => {
        const parseDate = (d) => d ? d.split('-').reverse().join('-') : '1970-01-01';
        const timeA = new Date(`${parseDate(a.assign_date)}T${a.assign_time || '00:00'}`);
        const timeB = new Date(`${parseDate(b.assign_date)}T${b.assign_time || '00:00'}`);
        return timeB - timeA; 
    });

    // Take the newest 50 entries
    const latest50 = logs.slice(0, 50);
    
    // --- NEW: Fetch customer names and addresses from main database ---
    const soList = [...new Set(latest50.map(l => l.so))];
    const { data: ordersData } = await supabaseClient.from('orders').select('so, name, address').in('so', soList);
    const orderMap = {};
    if (ordersData) {
        ordersData.forEach(o => orderMap[o.so] = o);
    }
    // ------------------------------------------------------------------

    renderHistoryCards(latest50, historyBody, orderMap);
}

function renderHistoryCards(logs, container, orderMap = {}) {
    container.innerHTML = '';

    logs.forEach(log => {
        const card = document.createElement('div');
        card.className = 'history-card';

        const commentText = log.comment && log.comment.trim() !== '' ? log.comment : 'No comment recorded';
        
        // --- NEW: Map the fetched name and address to this specific card ---
        const customer = orderMap[log.so] || {};
        const custName = customer.name || 'N/A';
        const custAddress = customer.address || 'N/A';
        // ------------------------------------------------------------------

        const esc = window.escapeHtml || ((v) => String(v == null ? '' : v));
        card.innerHTML = `
            <div style="display: flex; justify-content: space-between; align-items: center;">
                <span class="history-so-link">SO: ${esc(log.so)}</span>
                <span style="font-size: 11px; opacity: 0.7;">${esc(log.assign_date || '')} ${esc(log.assign_time || '')}</span>
            </div>
            <div class="history-row" style="color: #1976d2; font-weight: bold; padding-top: 4px;">
                <span>👤 ${esc(custName)}</span>
            </div>
            <div class="history-row" style="opacity: 0.8; font-size: 11px; padding-bottom: 6px; border-bottom: 1px solid var(--border-color); margin-bottom: 6px;">
                <span>📍 ${esc(custAddress)}</span>
            </div>
            <div class="history-row">
                <span><strong>By:</strong> ${esc(log.assigned_by || 'N/A')}</span>
                <span><strong>To:</strong> ${esc(log.assigned_tech || 'N/A')}</span>
            </div>
            <div class="history-row">
                <span><strong>Status:</strong> ${esc(log.status || 'N/A')}</span>
            </div>
            <div class="history-comment-box">
                <strong>Comment:</strong> ${esc(commentText)}
            </div>
        `;

        card.querySelector('.history-so-link').addEventListener('click', async () => {
            let fullOrder = (typeof databaseOrders !== 'undefined' ? databaseOrders.find(o => String(o.so) === String(log.so)) : null) || 
                            (typeof assignationOrders !== 'undefined' ? assignationOrders.find(o => String(o.so) === String(log.so)) : null);

            if (!fullOrder) {
                showGlobalLoader("Loading ticket details...");
                const { data: fetchedOrder } = await supabaseClient
                    .from('orders')
                    .select('*')
                    .eq('so', log.so)
                    .single();
                hideGlobalLoader();

                if (fetchedOrder) {
                    fullOrder = fetchedOrder;
                }
            }

            if (fullOrder) {
                openViewOnlyModal(fullOrder);
            } else {
                alert(`Could not load full ticket details for SO: ${log.so}`);
            }
        });

        container.appendChild(card);
    });
}

// SAFE EVENT ATTACHMENT
document.addEventListener('DOMContentLoaded', () => {
    const btnOpenHistory = document.getElementById('btnOpenHistory');
    const closeHistoryPanelBtn = document.getElementById('closeHistoryPanelBtn');

    if (btnOpenHistory) {
        btnOpenHistory.addEventListener('click', () => {
            const historyPanel = document.getElementById('historyPanel');
            if (historyPanel) historyPanel.classList.add('open');
            fetchAndRenderUserHistory();
        });
    }

    if (closeHistoryPanelBtn) {
        closeHistoryPanelBtn.addEventListener('click', () => {
            const historyPanel = document.getElementById('historyPanel');
            if (historyPanel) historyPanel.classList.remove('open');
        });
    }
});

// CLICK OUTSIDE TO COLLAPSE
document.addEventListener('click', (e) => {
    const historyPanel = document.getElementById('historyPanel');
    const btnOpenHistory = document.getElementById('btnOpenHistory');

    if (!historyPanel || !historyPanel.classList.contains('open')) return;

    const isAnyModalOpen = Array.from(document.querySelectorAll('.modal-overlay'))
                                .some(modal => modal.style.display === 'flex');

    if (isAnyModalOpen) return;

    const clickedInsidePanel = historyPanel.contains(e.target);
    const clickedOpenBtn = btnOpenHistory && btnOpenHistory.contains(e.target);

    if (!clickedInsidePanel && !clickedOpenBtn) {
        historyPanel.classList.remove('open');
    }
});

async function fetchAndRenderFollowUpHistory(soNumber) {
    const contentBox = document.getElementById('followUpContent');
    contentBox.innerHTML = '<span style="color: gray;">Loading follow-up records...</span>';

    const { data: followUps, error } = await supabaseClient
        .from('follow_up')
        .select('*')
        .eq('so', soNumber)
        .eq('call_status', 'submitted')
        .order('submitted_at', { ascending: false });

    if (error || !followUps || followUps.length === 0) {
        contentBox.innerHTML = '<span style="opacity: 0.7;">No completed follow-up records found for this order.</span>';
        return;
    }

    contentBox.innerHTML = '';
    
    followUps.forEach(record => {
        // Format the date nicely
        const dateObj = new Date(record.submitted_at);
        const niceDate = dateObj.toLocaleDateString() + ' at ' + dateObj.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

        // QA Questions layout
        let qaHtml = '';
        if (record.call_type === 'qa_complete') {
            qaHtml = `
                <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 5px; margin-top: 8px; background: rgba(0,0,0,0.05); padding: 8px; border-radius: 4px;">
                    <div><strong>Good Service:</strong> ${record.qa_good_service || '-'}</div>
                    <div><strong>Cleaned Up:</strong> ${record.qa_clean || '-'}</div>
                    <div><strong>Uniform:</strong> ${record.qa_uniform || '-'}</div>
                    <div><strong>Overshoe:</strong> ${record.qa_overshoe || '-'}</div>
                </div>
            `;
        }

        // Audio Player
        const audioHtml = record.recording_url ? `
            <div style="margin-top: 10px;">
                <audio controls style="width: 100%; height: 30px;">
                    <source src="${record.recording_url}">
                    Your browser does not support audio playback.
                </audio>
            </div>
        ` : '';

        const card = document.createElement('div');
        card.style.cssText = "margin-bottom: 12px; padding: 10px; border: 1px solid var(--border-color); border-radius: 4px; background: var(--card-bg);";
        const esc = window.escapeHtml || ((v) => String(v == null ? '' : v));
        card.innerHTML = `
            <div style="display: flex; justify-content: space-between; border-bottom: 1px dashed var(--border-color); padding-bottom: 5px; margin-bottom: 5px;">
                <strong style="color: #ffb300;">${esc((record.call_type || '').replace('_', ' ').toUpperCase())}</strong>
                <span style="font-size: 11px; opacity: 0.8;">${esc(niceDate)}</span>
            </div>
            <div><strong>Operator:</strong> ${esc(record.operator_name || 'Unknown')}</div>
            <div style="margin-top: 5px;"><strong>Comment:</strong> ${esc(record.comment || 'No comment left.')}</div>
            ${qaHtml}
            ${audioHtml}
        `;
        contentBox.appendChild(card);
    });
}

// Attach the toggle button listener once globally
document.getElementById('toggleFollowUpBtn').addEventListener('click', () => {
    const content = document.getElementById('followUpContent');
    const arrow = document.getElementById('followUpArrow');
    if (content.style.display === 'none') {
        content.style.display = 'block';
        arrow.textContent = '▲';
    } else {
        content.style.display = 'none';
        arrow.textContent = '▼';
    }
});
