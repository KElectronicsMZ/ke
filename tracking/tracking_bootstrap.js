// ============================================================================
// KE System — Standalone Tracking Hub Bootstrap & Permission Gate
// Matches accounting/accounting.html session guard + enforces per-user
// profiles.tracking_permissions (dock visibility + separate AI/Queue buttons).
// ============================================================================

(function () {
    'use strict';

    const SUPABASE_URL = 'https://nltzapfwhuidmjlnjwgy.supabase.co';
    const SUPABASE_KEY = 'sb_publishable_9uEZtAWURjryzdCaVwH2Eg_OaW1MmpC';
    const SESSION_STORAGE_KEY = 'ke_user_session';
    const SESSION_DURATION_MS = 6 * 60 * 60 * 1000;

    // Apply saved KE theme immediately
    const savedTheme = localStorage.getItem('ke_saved_theme') || 'greenish';
    document.body.setAttribute('data-theme', savedTheme);

    // Expose Supabase client & shared helpers expected by tracking scripts
    const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
    window.supabaseClient = sb;

    window.normalizeDbUsername = window.normalizeDbUsername || function (name) {
        return name ? String(name).trim().toLowerCase() : '';
    };

    window.escapeHtml = window.escapeHtml || function (value) {
        return String(value == null ? '' : value)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    };

    window.fetchAllRecords = window.fetchAllRecords || async function (table, filterCol, filterVals, options = {}) {
        const selectClause = options.select || '*';
        const PAGE_SIZE = 1000;
        let allRows = [];

        if (filterCol && Array.isArray(filterVals)) {
            if (filterVals.length === 0) return [];
            const CHUNK_SIZE = 150;
            for (let i = 0; i < filterVals.length; i += CHUNK_SIZE) {
                const chunk = filterVals.slice(i, i + CHUNK_SIZE);
                let from = 0;
                while (true) {
                    const { data, error } = await sb
                        .from(table)
                        .select(selectClause)
                        .in(filterCol, chunk)
                        .range(from, from + PAGE_SIZE - 1);
                    if (error) throw error;
                    if (!data || data.length === 0) break;
                    allRows = allRows.concat(data);
                    if (data.length < PAGE_SIZE) break;
                    from += PAGE_SIZE;
                }
            }
            return allRows;
        }

        let from = 0;
        while (true) {
            let query = sb.from(table).select(selectClause).range(from, from + PAGE_SIZE - 1);
            if (filterCol && filterVals !== undefined && filterVals !== null) {
                query = query.eq(filterCol, filterVals);
            }
            const { data, error } = await query;
            if (error) throw error;
            if (!data || data.length === 0) break;
            allRows = allRows.concat(data);
            if (data.length < PAGE_SIZE) break;
            from += PAGE_SIZE;
        }
        return allRows;
    };

    // Bridge "Open Full Order Modal" back to the parent KE System tab (exact hub search flow)
    window.openViewOnlyModal = function (order) {
        if (!order) return;
        const so = String(order.so || '').trim();
        try {
            if (window.opener && !window.opener.closed) {
                const hubType = window.opener.document.getElementById('hubSearchType');
                const hubInput = window.opener.document.getElementById('hubSearchSoInput');
                const hubBtn = window.opener.document.getElementById('btnHubSearchOrder');
                if (hubInput && hubBtn && so) {
                    if (hubType) hubType.value = 'so';
                    hubInput.value = so;
                    hubBtn.click();
                    window.opener.focus();
                    return;
                }
                if (typeof window.opener.openViewOnlyModal === 'function') {
                    window.opener.openViewOnlyModal(order);
                    window.opener.focus();
                    return;
                }
            }
        } catch (_err) {
            // Fall through to alert fallback
        }
        const parts = [];
        for (let i = 1; i <= 5; i++) {
            const p = String(order[`part_${i}`] || '').trim();
            const q = String(order[`qty_${i}`] || '').trim();
            if (p) parts.push(`${p}${q ? ` (x${q})` : ''}`);
        }
        alert(
            `Order SO: ${so || 'N/A'}\n` +
            `Date: ${order.date || 'N/A'}\n` +
            `Customer: ${order.name || 'N/A'}\n` +
            `Model: ${order.model || 'N/A'} | Serial: ${order.serial || 'N/A'}\n` +
            `I/O: ${order.io || 'N/A'}\n` +
            `Status: ${order.status || 'N/A'} | Tech: ${order.assigned_tech || 'N/A'}\n` +
            `Ordered Parts: ${parts.length ? parts.join(', ') : 'None'}\n` +
            `Comment: ${order.status_comment || '—'}\n\n` +
            `Tip: Open Tracking Hub from the main KE System tab to launch the full interactive Order Modal.`
        );
    };

    // Lightweight GSPN worker toast/queue fallback for parts_catalog_sync.js
    window.GspnWorkerUI = window.GspnWorkerUI || {
        showToast(msg, type) {
            const box = document.getElementById('catSyncStatus');
            if (box) {
                box.textContent = msg;
                box.style.color = type === 'error' ? '#ef5350' : type === 'success' ? '#4caf50' : 'inherit';
            } else {
                alert(msg);
            }
        },
        async queueJob(jobType, payload) {
            const username = String(window.currentUser?.username || '').trim().toLowerCase();
            const { data, error } = await sb
                .from('gspn_jobs')
                .insert([{
                    job_type: jobType,
                    status: 'queued',
                    requested_by: username,
                    payload: payload || {}
                }])
                .select('id, status')
                .single();
            if (error) throw error;
            return data;
        }
    };

    function showAuthDenied(title, msg) {
        const titleEl = document.getElementById('trackingAuthTitle');
        const msgEl = document.getElementById('trackingAuthMsg');
        const actionsEl = document.getElementById('trackingAuthActions');
        if (titleEl) titleEl.textContent = title;
        if (msgEl) msgEl.textContent = msg;
        if (actionsEl) actionsEl.style.display = 'block';
    }

    function applyTrackingPermissions(perms, isAdmin) {
        const allow = (key) => isAdmin || perms[key] === true;

        const commentDock = document.getElementById('trackingCommentAuditDock');
        const imageDock = document.getElementById('trackingImageAuditDock');
        const catalogDock = document.getElementById('partsCatalogSyncDock');
        const ordersLogDock = document.getElementById('trackingOrdersLogDock');

        const canViewComment = allow('comment_audit_view');
        const canRunCommentAi = allow('comment_audit_run_ai');
        const canViewImage = allow('image_audit_view');
        const canRunImageAi = allow('image_audit_run_ai');
        const canViewCatalog = allow('catalog_sync_view');
        const canQueueCatalog = allow('catalog_sync_queue');
        const canViewOrdersLog = allow('orders_log_view');
        const canCommitOrdersLog = allow('orders_log_commit');

        if (commentDock) commentDock.style.display = canViewComment ? '' : 'none';
        if (imageDock) imageDock.style.display = canViewImage ? '' : 'none';
        if (catalogDock) catalogDock.style.display = canViewCatalog ? '' : 'none';
        if (ordersLogDock) ordersLogDock.style.display = canViewOrdersLog ? '' : 'none';

        // Hide & hard-disable paid AI buttons when user does NOT have run permission
        const commentAiIds = ['btnAiRunSingle', 'btnAiRunBatch', 'btnAuditRetryOne'];
        const imageAiIds = ['btnAiImgRunSingle', 'btnAiImgRunMulti', 'btnAiImgRunBatch', 'btnImgAuditRetryOne'];

        const lockButtons = (ids, allowed, noteId, noteText) => {
            if (!allowed) {
                ids.forEach((id) => {
                    const btn = document.getElementById(id);
                    if (btn) {
                        btn.style.display = 'none';
                        btn.disabled = true;
                        btn.dataset.permLocked = '1';
                    }
                });
                const note = document.getElementById(noteId);
                if (note) {
                    note.textContent = noteText;
                    note.style.display = 'inline-flex';
                }
            }
        };

        lockButtons(
            commentAiIds,
            canRunCommentAi,
            'commentAiLockedNote',
            '🔒 AI Evaluate buttons are disabled for your account (read-only preview mode).'
        );
        lockButtons(
            imageAiIds,
            canRunImageAi,
            'imageAiLockedNote',
            '🔒 Vision AI Scan buttons are disabled for your account (read-only preview mode).'
        );
        lockButtons(
            ['btnCatSyncQueue'],
            canQueueCatalog,
            'catalogQueueLockedNote',
            '🔒 Queue Weekly Sync button is disabled for your account (scan-only mode).'
        );

        const emptyState = document.getElementById('trackingEmptyState');
        if (emptyState) {
            emptyState.style.display = (!canViewComment && !canViewImage && !canViewCatalog && !canViewOrdersLog) ? 'block' : 'none';
        }

        window.trackingPermissions = {
            isAdmin,
            comment_audit_view: canViewComment,
            comment_audit_run_ai: canRunCommentAi,
            image_audit_view: canViewImage,
            image_audit_run_ai: canRunImageAi,
            catalog_sync_view: canViewCatalog,
            catalog_sync_queue: canQueueCatalog,
            orders_log_view: canViewOrdersLog,
            orders_log_commit: canCommitOrdersLog
        };
    }

    async function initTrackingAuth() {
        let sessionUser = null;
        try {
            const raw = localStorage.getItem(SESSION_STORAGE_KEY);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed?.user?.username && (Date.now() - (parsed.timestamp || 0) < SESSION_DURATION_MS)) {
                    sessionUser = parsed.user;
                }
            }
        } catch (_err) {
            sessionUser = null;
        }

        if (!sessionUser) {
            showAuthDenied('Sign in required', 'Please sign in to the KE System first, then open the Tracking Hub.');
            return;
        }

        const { data: profile, error } = await sb
            .from('profiles')
            .select('username, role, tracking_permissions')
            .ilike('username', sessionUser.username)
            .maybeSingle();

        if (error && !String(error.message || '').includes('tracking_permissions')) {
            showAuthDenied('Access error', `Could not verify your profile: ${error.message}`);
            return;
        }

        const effectiveRole = String(profile?.role || sessionUser.role || '').toLowerCase();
        const isAdmin = effectiveRole.includes('admin');

        // Also check role_permissions.can_view_tracking for non-admins
        if (!isAdmin) {
            const { data: rolePerm } = await sb
                .from('role_permissions')
                .select('can_view_tracking')
                .eq('role', profile?.role || sessionUser.role || '')
                .maybeSingle();
            if (!rolePerm || !rolePerm.can_view_tracking) {
                showAuthDenied('Access Denied', 'Your role does not have permission to open the Tracking Hub.');
                return;
            }
        }

        window.currentUser = {
            ...sessionUser,
            role: profile?.role || sessionUser.role,
            tracking_permissions: (profile && profile.tracking_permissions) || {}
        };

        const userBadge = document.getElementById('trackingUserBadge');
        if (userBadge) {
            userBadge.textContent = `${window.currentUser.username} (${window.currentUser.role || 'user'})`;
        }

        applyTrackingPermissions(window.currentUser.tracking_permissions, isAdmin);

        // Load shared OpenRouter API key from Supabase system_settings if not already saved locally
        try {
            const existingLocal = (localStorage.getItem('ke_ai_audit_openrouter_key') || '').trim();
            if (!existingLocal) {
                const { data: cfg } = await sb
                    .from('system_settings')
                    .select('openrouter_api_key')
                    .eq('id', 1)
                    .maybeSingle();
                const dbKey = cfg && cfg.openrouter_api_key ? String(cfg.openrouter_api_key).trim() : '';
                if (dbKey) {
                    const cInput = document.getElementById('aiAuditApiKey');
                    const iInput = document.getElementById('aiImgApiKey');
                    if (cInput && !cInput.value) cInput.value = dbKey;
                    if (iInput && !iInput.value) iInput.value = dbKey;
                    localStorage.setItem('ke_ai_audit_openrouter_key', dbKey);
                }
            }
        } catch (_err) {
            // Optional convenience sync; user can still enter key manually
        }

        const gate = document.getElementById('trackingAuthGate');
        const shell = document.getElementById('trackingShell');
        if (gate) gate.style.display = 'none';
        if (shell) shell.style.display = 'flex';
    }

    document.getElementById('trackingHubBtn')?.addEventListener('click', () => {
        if (window.opener && !window.opener.closed) {
            window.close();
        } else {
            window.location.href = '../index.html';
        }
    });

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initTrackingAuth);
    } else {
        initTrackingAuth();
    }
})();
