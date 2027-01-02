// ============================================================================
// GSPN Automation Workers & Queue Viewer + My Tasks Results
// - Syncs red/green animated gear state across EVERY [data-gspn-worker-indicator] button
// - Shows non-blocking toast banner when a job requested by the current user completes
// - Provides [All Tasks | My Tasks] switch inside #gspnWorkerModal
// - Completed jobs in My Tasks can Download .txt or Add to Database (direct protected upsert)
// ============================================================================

(function () {
    const WORKER_ONLINE_WINDOW_MS = 120 * 1000;
    const JOB_STALE_WINDOW_MS = 90 * 1000;
    const MODAL_REFRESH_INTERVAL_MS = 15 * 1000;
    const BACKGROUND_REFRESH_INTERVAL_MS = 120 * 1000;
    const NOTIFIED_KEY = "gspnNotifiedCompletedJobs";

    // Central extensible registry of every KE System UI area that sends tasks to a GSPN worker.
    // To add a future task area, simply append one entry here (no SQL migration needed).
    const WORKER_PERMISSION_ITEMS = [
        { key: "worker_gear", label: "Top-Left Worker Gear & Queue Modal", defaultAll: true },
        { key: "system_sync", label: "System Page — Sync Button", defaultAll: true },
        { key: "order_parts", label: "Order Modal — Get Parts & Pricing Dock", defaultAll: false },
        { key: "request_parts", label: "Order Parts — Request Parts Button", defaultAll: false },
        { key: "update_model_serial", label: "Image Label Inspector — Update Model & Serial on GSPN", defaultAll: false },
    ];

    let workersCache = [];
    let jobsCache = [];
    const fullJobsCache = new Map(); // jobId(string) -> full row fetched on demand
    let isFetchingWorkers = false;
    let pendingWorkersRefresh = false;
    let isFetchingJobs = false;
    let pendingJobsRefresh = false;
    let workersDebounceTimer = null;
    let jobsDebounceTimer = null;
    let needsRefreshOnVisible = false;
    const WORKERS_DEBOUNCE_MS = 1500;
    const JOBS_DEBOUNCE_MS = 1800;

    // Lightweight summary projection for gspn_jobs list/indicator (avoids pulling huge JSONB blobs on every poll/Realtime event)
    const GSPN_JOB_LIST_COLUMNS = [
        "id",
        "task_type",
        "title",
        "status",
        "priority",
        "requested_by",
        "requested_by_role",
        "claimed_by",
        "progress_percent",
        "current_checkpoint",
        "error",
        "control_action",
        "auto_retry_enabled",
        "auto_retry_interval_min",
        "next_retry_at",
        "retry_count",
        "last_heartbeat_at",
        "created_at",
        "started_at",
        "finished_at",
        "payload_so:payload->so",
        "payload_model:payload->model",
        "payload_part_no:payload->partNo",
        "res_status:result->status",
        "res_so:result->so",
        "res_model:result->model",
        "res_part_no:result->partNo",
        "res_collected:result->collected",
        "res_skipped:result->skipped",
        "res_part_count:result->part_count",
        "res_count:result->count",
        "res_db_saved:result->db_saved",
        "res_elapsed_ms:result->elapsed_ms",
        "res_duration_sec:result->duration_sec",
        "resume_elapsed_ms:resume_state->elapsed_ms",
    ].join(",");

    const GSPN_JOB_FALLBACK_COLUMNS = [
        "id",
        "task_type",
        "title",
        "status",
        "priority",
        "requested_by",
        "requested_by_role",
        "claimed_by",
        "progress_percent",
        "current_checkpoint",
        "error",
        "control_action",
        "auto_retry_enabled",
        "auto_retry_interval_min",
        "next_retry_at",
        "retry_count",
        "last_heartbeat_at",
        "created_at",
        "started_at",
        "finished_at",
    ].join(",");

    function normalizeLightJob(raw) {
        if (!raw) return raw;
        const job = { ...raw };
        // Reconstruct lightweight payload/result objects so existing UI badges & helpers keep working
        if (!job.payload || typeof job.payload !== "object") {
            const p = {};
            if (raw.payload_so != null) p.so = raw.payload_so;
            if (raw.payload_model != null) p.model = raw.payload_model;
            if (raw.payload_part_no != null) p.partNo = raw.payload_part_no;
            job.payload = p;
        }
        if (!job.result || typeof job.result !== "object") {
            const r = {};
            if (raw.res_status != null) r.status = raw.res_status;
            if (raw.res_so != null) r.so = raw.res_so;
            if (raw.res_model != null) r.model = raw.res_model;
            if (raw.res_part_no != null) r.partNo = raw.res_part_no;
            if (raw.res_collected != null) r.collected = raw.res_collected;
            if (raw.res_skipped != null) r.skipped = raw.res_skipped;
            if (raw.res_part_count != null) r.part_count = raw.res_part_count;
            if (raw.res_count != null) r.count = raw.res_count;
            if (raw.res_db_saved != null) r.db_saved = raw.res_db_saved;
            if (raw.res_elapsed_ms != null) r.elapsed_ms = raw.res_elapsed_ms;
            if (raw.res_duration_sec != null) r.duration_sec = raw.res_duration_sec;
            job.result = r;
        }
        if (!job.resume_state || typeof job.resume_state !== "object") {
            job.resume_state = raw.resume_elapsed_ms != null ? { elapsed_ms: raw.resume_elapsed_ms } : null;
        }
        // Preserve already-fetched full payload/result when a job is completed and cached
        const full = fullJobsCache.get(String(job.id));
        if (full && job.status === "completed") {
            if (full.result && typeof full.result === "object") {
                job.result = { ...full.result, ...job.result, tsv_text: full.result.tsv_text, db_details: full.result.db_details, parts: full.result.parts, alternatives: full.result.alternatives, versions: full.result.versions, partInfo: full.result.partInfo };
            }
            if (full.payload && typeof full.payload === "object") {
                job.payload = full.payload;
            }
            if (Array.isArray(full.checkpoints)) {
                job.checkpoints = full.checkpoints;
            }
        }
        return job;
    }

    function hasFullResultData(job) {
        if (!job || !job.result || typeof job.result !== "object") return false;
        const r = job.result;
        if (job.task_type === "get_part_data") {
            return Array.isArray(r.parts) || Array.isArray(r.versions);
        }
        if (job.task_type === "get_part_alternatives") {
            return Array.isArray(r.alternatives);
        }
        if (job.task_type === "collect_orders" || job.task_type === "fetch_and_collect") {
            return typeof r.tsv_text === "string";
        }
        return true;
    }

    async function ensureFullJob(job) {
        if (!job || job.id == null) return null;
        if (hasFullResultData(job)) return job;
        const key = String(job.id);
        const cached = fullJobsCache.get(key);
        if (cached && hasFullResultData(cached)) return cached;

        const client = getClient();
        if (!client) {
            showToast("Database client not ready.", "error");
            return null;
        }
        try {
            const { data, error } = await client
                .from("gspn_jobs")
                .select("*")
                .eq("id", job.id)
                .single();
            if (error || !data) {
                showToast(`Could not load full job #${job.id}: ${error ? error.message : "Not found"}`, "error");
                return null;
            }
            fullJobsCache.set(key, data);
            const idx = jobsCache.findIndex((j) => String(j.id) === key);
            if (idx >= 0) jobsCache[idx] = data;
            return data;
        } catch (err) {
            showToast(`Could not load full job #${job.id}: ${err && err.message ? err.message : err}`, "error");
            return null;
        }
    }
    let workerPermsCache = {}; // { "<role_lowercase>": { worker_gear: bool, system_sync: bool, order_parts: bool, ... } }
    const openCheckpointJobIds = new Set();
    const savingJobIds = new Set();
    const savingJobProgress = new Map();
    const savingResumeIndex = new Map(); // jobKey -> next row index to upsert after a partial failure
    const DB_UPSERT_BATCH_SIZE = 25;
    const DB_UPSERT_MAX_RETRIES = 3;
    let activeTab = "all"; // "all" | "mine"
    let realtimeChannel = null;
    let pollTimer = null;
    let countdownTimer = null;
    let sessionWatchTimer = null;
    let lastObservedUserKey = "";
    let isMonitoringActive = false;
    let nextRefreshAt = 0;
    let isManualRefreshing = false;
    let subscribed = false;

    function isWorkerModalOpen() {
        const modal = document.getElementById("gspnWorkerModal");
        return Boolean(modal && modal.classList.contains("is-open"));
    }

    function getActiveRefreshIntervalMs() {
        return isWorkerModalOpen() ? MODAL_REFRESH_INTERVAL_MS : BACKGROUND_REFRESH_INTERVAL_MS;
    }

    function hasAnyWorkerPermission() {
        return WORKER_PERMISSION_ITEMS.some((item) => canUseWorkerTask(item.key));
    }

    function getDefaultForKey(key, roleLower = "") {
        if (roleLower.includes("admin")) return true;
        if (key === "order_parts") {
            return roleLower.includes("manager") || roleLower.includes("admin");
        }
        if (key === "update_model_serial") {
            return roleLower.includes("coordinator") || roleLower.includes("manager") || roleLower.includes("admin");
        }
        const item = WORKER_PERMISSION_ITEMS.find((p) => p.key === key);
        return item ? Boolean(item.defaultAll) : false;
    }

    function canUseWorkerTask(key) {
        const roleLower = getCurrentRole().toLowerCase().trim();
        if (roleLower.includes("admin")) return true;
        const exactPerms = workerPermsCache[roleLower];
        if (exactPerms && typeof exactPerms[key] === "boolean") {
            return exactPerms[key];
        }
        const parts = roleLower.split(",").map((r) => r.trim()).filter(Boolean);
        if (parts.length > 1) {
            let foundExplicit = false;
            for (const p of parts) {
                const pPerms = workerPermsCache[p];
                if (pPerms && typeof pPerms[key] === "boolean") {
                    foundExplicit = true;
                    if (pPerms[key] === true) return true;
                }
            }
            if (foundExplicit) return false;
        }
        return getDefaultForKey(key, roleLower);
    }

    function applyWorkerTaskVisibility() {
        const gearBtn = document.getElementById("btnGspnWorkerStatus");
        if (gearBtn) {
            gearBtn.style.display = canUseWorkerTask("worker_gear") ? "" : "none";
        }
        const syncBtn = document.getElementById("btnGspnSync");
        if (syncBtn) {
            syncBtn.style.display = canUseWorkerTask("system_sync") ? "" : "none";
        }
        // Parts dock visibility is synced via gspn-worker-state-updated event
    }

    async function fetchWorkerPermissions() {
        const client = getClient();
        if (!client) return;
        try {
            const { data, error } = await client.from("role_permissions").select("role, worker_permissions");
            if (!error && Array.isArray(data)) {
                const map = {};
                data.forEach((row) => {
                    const r = String(row.role || "").toLowerCase().trim();
                    if (r) map[r] = row.worker_permissions && typeof row.worker_permissions === "object" ? row.worker_permissions : {};
                });
                workerPermsCache = map;
            }
        } catch {
            // Silent fallback to defaults before table exists
        }
        applyWorkerTaskVisibility();
    }

    function getClient() {
        return window.supabaseClient || window._supabase || window.db || null;
    }

    function getCurrentUsername() {
        const banner = document.getElementById("bannerUsername");
        const fromDom = banner ? banner.textContent.trim() : "";
        if (fromDom) return fromDom;
        if (typeof window.currentUsername === "string" && window.currentUsername.trim()) {
            return window.currentUsername.trim();
        }
        if (typeof window.currentUser === "string" && window.currentUser.trim()) {
            return window.currentUser.trim();
        }
        if (window.currentUser && typeof window.currentUser === "object") {
            return String(window.currentUser.username || window.currentUser.email || "").trim();
        }
        return "";
    }

    function getCurrentRole() {
        const el = document.getElementById("bannerRole");
        const fromDom = el ? el.textContent.trim() : "";
        if (fromDom) return fromDom;
        if (typeof window.currentUserRole === "string" && window.currentUserRole.trim()) {
            return window.currentUserRole.trim();
        }
        if (typeof window.currentRole === "string" && window.currentRole.trim()) {
            return window.currentRole.trim();
        }
        if (window.currentUser && typeof window.currentUser === "object") {
            return String(window.currentUser.role || "").trim();
        }
        return "";
    }

    function getNotifiedSet() {
        try {
            const raw = localStorage.getItem(NOTIFIED_KEY);
            return new Set(raw ? JSON.parse(raw) : []);
        } catch {
            return new Set();
        }
    }

    function saveNotifiedSet(set) {
        try {
            localStorage.setItem(NOTIFIED_KEY, JSON.stringify(Array.from(set).slice(-100)));
        } catch {
            // ignore
        }
    }

    function escapeHtml(val) {
        return window.escapeHtml(val);
    }

    function formatTime(iso) {
        if (!iso) return "—";
        const d = new Date(iso);
        if (Number.isNaN(d.getTime())) return String(iso);
        const dd = String(d.getDate()).padStart(2, "0");
        const mm = String(d.getMonth() + 1).padStart(2, "0");
        const yyyy = d.getFullYear();
        const hh = String(d.getHours()).padStart(2, "0");
        const mi = String(d.getMinutes()).padStart(2, "0");
        return `${dd}-${mm}-${yyyy} ${hh}:${mi}`;
    }

    function timeAgo(iso) {
        if (!iso) return "never";
        const sec = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
        if (sec < 60) return `${sec}s ago`;
        const min = Math.round(sec / 60);
        if (min < 60) return `${min}m ago`;
        return `${Math.round(min / 60)}h ago`;
    }

    function formatDuration(ms) {
        if (ms == null || !Number.isFinite(ms) || ms < 0) return "";
        const totalSec = Math.floor(ms / 1000);
        const h = Math.floor(totalSec / 3600);
        const m = Math.floor((totalSec % 3600) / 60);
        const s = totalSec % 60;
        if (h > 0) return `${h}h ${m}m ${String(s).padStart(2, "0")}s`;
        if (m > 0) return `${m}m ${String(s).padStart(2, "0")}s`;
        return `${s}s`;
    }

    function getLatestCheckpointWithElapsed(job) {
        const cps = Array.isArray(job && job.checkpoints) ? job.checkpoints : [];
        for (let i = cps.length - 1; i >= 0; i--) {
            if (cps[i] && typeof cps[i].elapsed_ms === "number" && Number.isFinite(cps[i].elapsed_ms)) {
                return cps[i];
            }
        }
        return null;
    }

    function getJobDurationMs(job) {
        if (!job) return null;
        const interrupted = isJobInterrupted(job);
        if (job.status === "running" && !interrupted) {
            const latestCp = getLatestCheckpointWithElapsed(job);
            if (latestCp && latestCp.at) {
                const cpTime = new Date(latestCp.at).getTime();
                if (!Number.isNaN(cpTime)) {
                    return Math.max(0, latestCp.elapsed_ms + (Date.now() - cpTime));
                }
            }
            if (job.started_at) {
                const st = new Date(job.started_at).getTime();
                if (!Number.isNaN(st)) return Math.max(0, Date.now() - st);
            }
            return null;
        }
        if (job.result && typeof job.result.elapsed_ms === "number" && Number.isFinite(job.result.elapsed_ms)) {
            return Math.max(0, job.result.elapsed_ms);
        }
        if (job.resume_state && typeof job.resume_state.elapsed_ms === "number" && Number.isFinite(job.resume_state.elapsed_ms)) {
            return Math.max(0, job.resume_state.elapsed_ms);
        }
        const latestCp = getLatestCheckpointWithElapsed(job);
        if (latestCp) return Math.max(0, latestCp.elapsed_ms);
        if (job.started_at) {
            const endIso = job.finished_at || job.last_heartbeat_at;
            if (endIso) {
                const st = new Date(job.started_at).getTime();
                const en = new Date(endIso).getTime();
                if (!Number.isNaN(st) && !Number.isNaN(en)) return Math.max(0, en - st);
            }
        }
        return null;
    }

    function isWorkerAlive(w) {
        if (!w || w.status === "offline" || !w.last_seen_at) return false;
        return Date.now() - new Date(w.last_seen_at).getTime() <= WORKER_ONLINE_WINDOW_MS;
    }

    function isJobInterrupted(job) {
        if (!job || job.status !== "running") return false;
        // If the claimed worker is actively heartbeating as busy on this exact job, it is NOT offline
        if (job.claimed_by) {
            const w = workersCache.find(
                (item) => String(item.worker_id || "") === String(job.claimed_by)
            );
            if (w && isWorkerAlive(w) && w.status === "busy" && String(w.current_job_id || "") === String(job.id)) {
                return false;
            }
        }
        const beat = job.last_heartbeat_at || job.started_at || job.created_at;
        if (!beat) return false;
        return Date.now() - new Date(beat).getTime() > JOB_STALE_WINDOW_MS;
    }

    function isMyJob(job) {
        const me = getCurrentUsername().toLowerCase();
        if (!me || !job || !job.requested_by) return false;
        return String(job.requested_by).toLowerCase().trim() === me;
    }

    function showToast(message, variant = "success", onClick = null) {
        let wrap = document.getElementById("gspnToastWrap");
        if (!wrap) {
            wrap = document.createElement("div");
            wrap.id = "gspnToastWrap";
            wrap.className = "gspn-toast-wrap";
            document.body.appendChild(wrap);
        }
        const toast = document.createElement("div");
        toast.className = `gspn-toast is-${variant}`;
        toast.innerHTML = `<span>${escapeHtml(message)}</span><button type="button" class="gspn-toast-close" aria-label="Dismiss">×</button>`;
        toast.querySelector(".gspn-toast-close").addEventListener("click", (e) => {
            e.stopPropagation();
            toast.remove();
        });
        if (typeof onClick === "function") {
            toast.addEventListener("click", () => {
                onClick();
                toast.remove();
            });
        }
        wrap.appendChild(toast);
        setTimeout(() => {
            if (toast.parentNode) toast.remove();
        }, 12000);
    }

    function updateAllIndicators() {
        const alive = workersCache.filter(isWorkerAlive);
        const busyCount = alive.filter((w) => w.status === "busy").length;
        const stateCls = alive.length === 0 ? "is-offline" : busyCount > 0 ? "is-busy" : "is-online";
        const tooltip =
            alive.length === 0
                ? "GSPN Automation: Offline (no active workers)."
                : busyCount > 0
                ? `GSPN Automation: ${alive.length} worker(s) online (${busyCount} busy).`
                : `GSPN Automation: ${alive.length} worker(s) online & ready.`;

        document.querySelectorAll("[data-gspn-worker-indicator]").forEach((el) => {
            el.classList.remove("is-offline", "is-online", "is-busy");
            el.classList.add(stateCls);
            if (!el.dataset.gspnCustomTitle) el.title = tooltip;
        });

        const countEl = document.getElementById("gspnAutoCount");
        if (countEl) countEl.textContent = alive.length > 0 ? String(alive.length) : "";
    }

    function ensureOrderDiffModalEl() {
        let modal = document.getElementById("gspnOrderDiffModal");
        if (modal) return modal;
        modal = document.createElement("div");
        modal.id = "gspnOrderDiffModal";
        modal.className = "gspn-modal-backdrop gspn-diff-backdrop";
        modal.innerHTML = `
            <div class="gspn-modal gspn-diff-modal" role="dialog" aria-modal="true" aria-labelledby="gspnDiffTitle">
                <div class="gspn-modal-header">
                    <h3 id="gspnDiffTitle">Collected Orders &amp; Changes</h3>
                    <button type="button" class="gspn-close-btn" id="btnCloseGspnDiffModal" aria-label="Close">X</button>
                </div>
                <div class="gspn-diff-body">
                    <div id="gspnDiffSummary" class="gspn-diff-summary"></div>
                    <div id="gspnDiffNote" class="gspn-meta" style="display:none;"></div>
                    <div id="gspnDiffFilters" class="gspn-diff-filters"></div>
                    <div id="gspnDiffList" class="gspn-diff-list"></div>
                </div>
            </div>
        `;
        document.body.appendChild(modal);
        const closeDiff = () => { modal.classList.remove("is-open"); };
        modal.querySelector("#btnCloseGspnDiffModal").addEventListener("click", closeDiff);
        modal.addEventListener("click", (e) => {
            if (e.target === modal) closeDiff();
        });
        document.addEventListener("keydown", (e) => {
            if (e.key === "Escape" && modal.classList.contains("is-open")) closeDiff();
        });
        return modal;
    }

    function parseFallbackDetailsFromTsv(tsvText) {
        if (!tsvText || typeof tsvText !== "string") return [];
        const lines = tsvText.split(/\r?\n/).filter((l) => l.trim().length > 0);
        return lines.slice(0, 300).map((line) => {
            const cols = line.split("\t");
            return {
                so: String(cols[0] || "").trim(),
                action: "collected",
                branch: String(cols[2] || "").trim(),
                gspn_status: String(cols[43] || cols[5] || "").trim(),
                reason: String(cols[6] || "").trim(),
                name: String(cols[8] || "").trim(),
                phone: String(cols[9] || "").replace(/^'/, "").trim(),
                model: String(cols[14] || "").trim(),
                changed: [],
            };
        }).filter((d) => d.so);
    }

    function openOrderChangesModal(job) {
        const modal = ensureOrderDiffModalEl();
        const res = job.result || {};
        const hasRecordedDiff = Array.isArray(res.db_details);
        const items = hasRecordedDiff ? res.db_details : parseFallbackDetailsFromTsv(res.tsv_text);

        const titleEl = modal.querySelector("#gspnDiffTitle");
        const summaryEl = modal.querySelector("#gspnDiffSummary");
        const noteEl = modal.querySelector("#gspnDiffNote");
        const filtersEl = modal.querySelector("#gspnDiffFilters");
        const listEl = modal.querySelector("#gspnDiffList");

        titleEl.textContent = `#${job.id} — ${job.title || job.task_type}`;

        const countNew = items.filter((i) => i.action === "inserted").length;
        const countUpd = items.filter((i) => i.action === "updated").length;
        const countUnc = items.filter((i) => i.action === "unchanged").length;

        if (hasRecordedDiff) {
            summaryEl.innerHTML = `
                <span class="gspn-diff-chip is-new">New: ${countNew}</span>
                <span class="gspn-diff-chip is-updated">Updated: ${countUpd}</span>
                <span class="gspn-diff-chip is-unchanged">Unchanged: ${countUnc}</span>
                <span class="gspn-diff-chip">Total: ${items.length}</span>
            `;
            noteEl.style.display = "none";
            noteEl.textContent = "";
        } else {
            summaryEl.innerHTML = `<span class="gspn-diff-chip">Collected: ${items.length}</span>`;
            noteEl.style.display = "block";
            noteEl.textContent = "Field-level diff wasn't recorded for this older task — showing collected orders from saved data.";
        }

        let activeFilter = "all";
        const renderList = () => {
            const visible = activeFilter === "all"
                ? items
                : items.filter((i) => i.action === activeFilter);
            if (visible.length === 0) {
                listEl.innerHTML = `<div class="gspn-empty">No orders match this filter.</div>`;
                return;
            }
            listEl.innerHTML = visible.map((item) => {
                const actionLabel = item.action === "inserted"
                    ? "NEW"
                    : item.action === "updated"
                    ? `UPDATED (${Array.isArray(item.changed) ? item.changed.length : 0})`
                    : item.action === "unchanged"
                    ? "UNCHANGED"
                    : "COLLECTED";
                const actionCls = item.action === "inserted"
                    ? "is-new"
                    : item.action === "updated"
                    ? "is-updated"
                    : "is-unchanged";

                let bodyHtml = "";
                if (item.action === "updated" && Array.isArray(item.changed) && item.changed.length > 0) {
                    bodyHtml = `
                        <table class="gspn-diff-table">
                            <thead><tr><th>Field</th><th>Previous</th><th>New</th></tr></thead>
                            <tbody>
                                ${item.changed.map((ch) => `
                                    <tr>
                                        <td><code>${escapeHtml(ch.field)}</code></td>
                                        <td class="gspn-diff-old">${escapeHtml(ch.from || "(empty)")}</td>
                                        <td class="gspn-diff-new">${escapeHtml(ch.to || "(empty)")}</td>
                                    </tr>
                                `).join("")}
                            </tbody>
                        </table>
                        ${item.more_fields > 0 ? `<div class="gspn-meta">+${item.more_fields} more changed field(s)</div>` : ""}
                    `;
                } else if (item.action === "unchanged") {
                    bodyHtml = `<div class="gspn-meta">No field changes — collection timestamp refreshed.</div>`;
                } else {
                    const metaBits = [
                        item.branch ? `Branch: ${escapeHtml(item.branch)}` : "",
                        item.gspn_status ? `GSPN: ${escapeHtml(item.gspn_status)}` : "",
                        item.reason ? `Reason: ${escapeHtml(item.reason)}` : "",
                        item.phone ? `Phone: ${escapeHtml(item.phone)}` : "",
                    ].filter(Boolean).join(" · ");
                    bodyHtml = metaBits ? `<div class="gspn-meta">${metaBits}</div>` : "";
                }

                return `
                    <div class="gspn-diff-card">
                        <div class="gspn-diff-card-top">
                            <div>
                                <strong>SO ${escapeHtml(item.so)}</strong>
                                ${item.name ? ` · ${escapeHtml(item.name)}` : ""}
                                ${item.model ? ` · <code>${escapeHtml(item.model)}</code>` : ""}
                            </div>
                            <span class="gspn-diff-badge ${actionCls}">${escapeHtml(actionLabel)}</span>
                        </div>
                        ${bodyHtml}
                    </div>
                `;
            }).join("");
        };

        if (hasRecordedDiff) {
            const filterDefs = [
                { key: "all", label: `All (${items.length})` },
                { key: "inserted", label: `New (${countNew})` },
                { key: "updated", label: `Updated (${countUpd})` },
                { key: "unchanged", label: `Unchanged (${countUnc})` },
            ];
            filtersEl.innerHTML = filterDefs.map((f) =>
                `<button type="button" class="gspn-diff-filter-btn ${f.key === activeFilter ? "is-active" : ""}" data-diff-filter="${f.key}">${escapeHtml(f.label)}</button>`
            ).join("");
            filtersEl.querySelectorAll("[data-diff-filter]").forEach((btn) => {
                btn.addEventListener("click", () => {
                    activeFilter = btn.dataset.diffFilter;
                    filtersEl.querySelectorAll("[data-diff-filter]").forEach((b) => b.classList.toggle("is-active", b === btn));
                    renderList();
                });
            });
            filtersEl.style.display = "flex";
        } else {
            filtersEl.innerHTML = "";
            filtersEl.style.display = "none";
        }

        renderList();
        modal.classList.add("is-open");
    }

    function downloadTsvForJob(job) {
        const res = job && job.result ? job.result : {};
        const tsv = String(res.tsv_text || "");
        if (!tsv) {
            showToast(`Job #${job.id} has no downloadable orders.`, "error");
            return;
        }
        const stamp = new Date(job.finished_at || Date.now()).toISOString().slice(0, 10);
        const slug = String(res.branch_slug || "Orders").replace(/[^A-Za-z0-9_]/g, "");
        const filename = `orders_${slug || "Orders"}_${stamp}.txt`;
        const blob = new Blob([tsv], { type: "text/tab-separated-values;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        showToast(`Downloaded ${filename}`, "info");
    }

    function downloadExcelForJob(job) {
        const res = job && job.result ? job.result : {};
        const tsv = String(res.tsv_text || "").trim();
        if (!tsv) {
            showToast(`Job #${job.id} has no downloadable orders.`, "error");
            return;
        }
        if (typeof XLSX === "undefined" || typeof Papa === "undefined" || !Array.isArray(window.IMPORT_COLUMNS)) {
            showToast("Excel export library not ready on this page.", "error");
            return;
        }

        const parsed = Papa.parse(tsv, { header: false, delimiter: "\t", skipEmptyLines: true });
        const rows = (Array.isArray(parsed.data) ? parsed.data : []).map((rowArr) =>
            window.IMPORT_COLUMNS.map((col, idx) => {
                let v = rowArr[idx] != null ? String(rowArr[idx]).trim() : "";
                if (v.startsWith("'")) v = v.substring(1);
                return v;
            })
        );

        const headers = window.IMPORT_COLUMNS.map((c, i) => c || `col_${i + 1}`);
        const ws = XLSX.utils.aoa_to_sheet([headers, ...rows]);
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, "Orders");

        const stamp = new Date(job.finished_at || Date.now()).toISOString().slice(0, 10);
        const slug = String(res.branch_slug || "Orders").replace(/[^A-Za-z0-9_]/g, "");
        const filename = `orders_${slug || "Orders"}_${stamp}.xlsx`;
        XLSX.writeFile(wb, filename);
        showToast(`Downloaded ${filename}`, "info");
    }

    function sleep(ms) {
        return new Promise((resolve) => setTimeout(resolve, ms));
    }

    function updateSavingButtonLabel(jobKey, label) {
        savingJobProgress.set(jobKey, label);
        const btn = document.querySelector(`[data-saving-job-id="${CSS.escape ? CSS.escape(jobKey) : jobKey}"] .gspn-saving-label`);
        if (btn) btn.textContent = label;
    }

    function isAdminUser() {
        return getCurrentRole().toLowerCase().includes("admin");
    }

    function isOwnerOrAdmin(job) {
        return isMyJob(job) || isAdminUser();
    }

    async function addJobResultToDatabase(job, btnEl) {
        const client = getClient();
        if (!client) return showToast("Database client not ready.", "error");
        const res = job && job.result ? job.result : {};
        const tsv = String(res.tsv_text || "").trim();
        if (!tsv) return showToast(`Job #${job.id} has no collected orders to import.`, "error");
        if (typeof Papa === "undefined" || !Array.isArray(window.IMPORT_COLUMNS)) {
            return showToast("Import parser not ready on this page.", "error");
        }

        const jobKey = String(job.id);
        if (savingJobIds.has(jobKey)) return;

        savingJobIds.add(jobKey);
        const startOffset = savingResumeIndex.get(jobKey) || 0;
        savingJobProgress.set(jobKey, startOffset > 0 ? `Resuming from ${startOffset}...` : "Preparing...");
        renderModal();

        let savedSoFar = startOffset;
        let totalRows = 0;

        try {
            const parsed = Papa.parse(tsv, { header: false, delimiter: "\t", skipEmptyLines: true });
            const data = Array.isArray(parsed.data) ? parsed.data : [];

            const BOOL_COLS = new Set(["gspn_redo_flag", "b2b_flag", "gspn_high_priority", "st_target_model"]);
            const TS_COLS = new Set(["call_received_at", "customer_preferred_date", "asc_first_app_at", "cc_first_app_at", "unit_received_at", "repair_completed_at", "st_onboarding_time"]);
            const parsedRows = [];
            for (const rowArray of data) {
                const rowObj = {};
                rowArray.forEach((val, index) => {
                    const col = window.IMPORT_COLUMNS[index];
                    if (col && col !== "") {
                        let v = val ? String(val).trim() : "";
                        if (v.startsWith("'")) v = v.substring(1);
                        if (BOOL_COLS.has(col)) {
                            const low = v.toLowerCase();
                            rowObj[col] = (low === "true" || low === "y" || low === "yes") ? true : (low === "false" || low === "n" || low === "no") ? false : null;
                        } else if (TS_COLS.has(col)) {
                            rowObj[col] = v ? v : null;
                        } else {
                            rowObj[col] = v;
                        }
                    }
                });
                if (!rowObj.so) continue;
                parsedRows.push(rowObj);
            }

            // Deduplicate by SO (last wins) so a single bulk upsert batch never hits duplicate conflict keys
            const dedupMap = new Map();
            parsedRows.forEach((r) => dedupMap.set(String(r.so), r));
            const allRows = Array.from(dedupMap.values());
            totalRows = allRows.length;

            if (totalRows === 0) {
                showToast(`Job #${job.id} has no valid SO rows to import.`, "error");
                return;
            }

            updateSavingButtonLabel(jobKey, `Checking ${totalRows} orders...`);

            const protectedFields = Array.isArray(window.PROTECTED_ORDER_FIELDS)
                ? window.PROTECTED_ORDER_FIELDS
                : ["status", "rout", "assigned_tech", "carried_in_status", "agree_coord", "complete_coord", "complete_tech", "img1", "calls", "location_link", "vid1", "arrived_at", "left_at"];

            // Protect live fields (identical to Upload a .txt via shared core helper) — fetch SO + protected + gspn_status columns
            const incomingSOs = allRows.map((r) => String(r.so));
            let liveDbOrders = [];
            if (incomingSOs.length > 0 && typeof fetchAllRecords === "function") {
                liveDbOrders = await fetchAllRecords("orders", "so", incomingSOs, {
                    select: ["so", "gspn_status", "gspn_status_updated_at", ...protectedFields].join(","),
                });
            }

            const liveBySo = new Map();
            liveDbOrders.forEach((o) => liveBySo.set(String(o.so), o));

            let inserted = 0;
            let updated = 0;

            const mergedRows = allRows.map((rowObj) => {
                // Legacy job compatibility: if gspn_status column was absent, capture index 5 (status) as gspn_status
                if (!rowObj.gspn_status && rowObj.status) {
                    rowObj.gspn_status = rowObj.status;
                }
                // Never let GSPN status populate KE's internal status column
                rowObj.status = null;
                const liveMatch = liveBySo.get(String(rowObj.so));
                let merged;
                if (liveMatch) {
                    updated++;
                    merged = typeof window.mergeProtectedOrderFields === "function"
                        ? window.mergeProtectedOrderFields(rowObj, liveMatch)
                        : (() => {
                            const m = { ...rowObj };
                            protectedFields.forEach((f) => {
                                if (liveMatch[f] && String(liveMatch[f]).trim() !== "") m[f] = liveMatch[f];
                            });
                            return m;
                        })();
                } else {
                    inserted++;
                    merged = { ...rowObj };
                }

                // Always keep gspn_status_updated_at fresh only when gspn_status changes (or was never timestamped)
                const incomingGspn = merged.gspn_status ? String(merged.gspn_status).trim() : "";
                const liveGspn = liveMatch && liveMatch.gspn_status ? String(liveMatch.gspn_status).trim() : "";
                if (incomingGspn) {
                    merged.gspn_status = incomingGspn;
                    if (!liveMatch || incomingGspn !== liveGspn || !liveMatch.gspn_status_updated_at) {
                        merged.gspn_status_updated_at = new Date().toISOString();
                    } else {
                        merged.gspn_status_updated_at = liveMatch.gspn_status_updated_at;
                    }
                } else if (liveMatch) {
                    merged.gspn_status = liveMatch.gspn_status || null;
                    merged.gspn_status_updated_at = liveMatch.gspn_status_updated_at || null;
                } else {
                    merged.gspn_status = null;
                    merged.gspn_status_updated_at = null;
                }
                return merged;
            });

            const startIdx = Math.min(startOffset, mergedRows.length);
            const t0 = Date.now();
            let doneThisRun = 0;

            for (let i = startIdx; i < mergedRows.length; i += DB_UPSERT_BATCH_SIZE) {
                const chunk = mergedRows.slice(i, i + DB_UPSERT_BATCH_SIZE);
                const endIdx = i + chunk.length;

                const elapsedSec = (Date.now() - t0) / 1000;
                const etaSec = doneThisRun > 0 ? Math.max(1, Math.round((elapsedSec / doneThisRun) * (mergedRows.length - i))) : null;
                const etaText = etaSec !== null ? ` (~${etaSec}s left)` : "";
                updateSavingButtonLabel(jobKey, `Saving ${i}/${totalRows}${etaText}`);

                let lastErr = null;
                for (let attempt = 1; attempt <= DB_UPSERT_MAX_RETRIES; attempt++) {
                    try {
                        const { error } = await client.from("orders").upsert(chunk, { onConflict: "so" });
                        if (error) throw error;
                        lastErr = null;
                        break;
                    } catch (chunkErr) {
                        lastErr = chunkErr;
                        if (attempt < DB_UPSERT_MAX_RETRIES) {
                            updateSavingButtonLabel(jobKey, `Retrying ${i}/${totalRows} (${attempt}/${DB_UPSERT_MAX_RETRIES})...`);
                            await sleep(700 * attempt);
                        }
                    }
                }
                if (lastErr) throw lastErr;

                savedSoFar = endIdx;
                doneThisRun += chunk.length;
                savingResumeIndex.set(jobKey, savedSoFar);
                const elapsedAfter = (Date.now() - t0) / 1000;
                const remaining = totalRows - savedSoFar;
                const etaAfter = remaining > 0 && doneThisRun > 0
                    ? ` (~${Math.max(1, Math.round((elapsedAfter / doneThisRun) * remaining))}s left)`
                    : "";
                updateSavingButtonLabel(jobKey, `Saving ${savedSoFar}/${totalRows}${etaAfter}`);
            }

            savingResumeIndex.delete(jobKey);

            // Mark db_saved inside job.result via lightweight RPC (does not re-upload tsv_text)
            const savedBy = getCurrentUsername();
            const savedAtIso = new Date().toISOString();
            const { data: rpcPatch, error: rpcErr } = await client.rpc("mark_gspn_job_db_saved", {
                p_job_id: job.id,
                p_saved_by: savedBy,
                p_inserted: inserted,
                p_updated: updated,
            });
            if (rpcErr) {
                console.warn("[GspnWorkerUI] mark_gspn_job_db_saved RPC error:", rpcErr);
                throw rpcErr;
            }
            const patchObj = rpcPatch && typeof rpcPatch === "object"
                ? rpcPatch
                : { db_saved: true, db_saved_at: savedAtIso, db_saved_by: savedBy, db: { inserted, updated } };
            job.result = { ...res, ...patchObj };

            showToast(`Added Job #${job.id} to database: +${inserted} new, ${updated} updated (${totalRows} total).`, "success");
        } catch (err) {
            const msg = (err && err.message) || err;
            if (savedSoFar > 0 && totalRows > 0 && savedSoFar < totalRows) {
                showToast(`Import paused at ${savedSoFar}/${totalRows}: ${msg}. Tap "Resume DB Save" to finish the rest.`, "error");
            } else {
                showToast(`Import failed: ${msg}`, "error");
            }
        } finally {
            savingJobIds.delete(jobKey);
            savingJobProgress.delete(jobKey);
            renderModal();
        }
    }

    async function deleteJob(job, btnEl) {
        const client = getClient();
        if (!client || !job) return;
        if (!isMyJob(job)) {
            showToast("You can only delete your own tasks.", "error");
            return;
        }
        const ok = confirm(`Delete Task #${job.id} (${job.title || job.task_type}) and its stored data from Supabase?\n\nOrders already added to the KE System database will NOT be deleted.`);
        if (!ok) return;

        if (btnEl) {
            btnEl.disabled = true;
            btnEl.textContent = "Deleting...";
        }

        try {
            const { error } = await client.from("gspn_jobs").delete().eq("id", job.id);
            if (error) throw error;
            jobsCache = jobsCache.filter((j) => String(j.id) !== String(job.id));
            showToast(`Deleted Task #${job.id} from Supabase.`, "info");
            renderModal();
        } catch (err) {
            showToast(`Delete failed: ${(err && err.message) || err}`, "error");
            if (btnEl) {
                btnEl.disabled = false;
                btnEl.textContent = "Delete";
            }
        }
    }

    function canDeleteJob(job) {
        if (!job || activeTab !== "mine") return false;
        const finished = job.status === "completed" || job.status === "failed" || job.status === "cancelled" || isJobInterrupted(job);
        if (!finished) return false;
        return isMyJob(job);
    }

    function canPauseJob(job) {
        if (!job || job.status !== "running" || isJobInterrupted(job)) return false;
        return isOwnerOrAdmin(job);
    }

    function canResumeJob(job) {
        if (!job || job.status !== "paused") return false;
        return isOwnerOrAdmin(job);
    }

    function canCancelJob(job) {
        if (!job) return false;
        if (job.status !== "queued" && job.status !== "running" && job.status !== "paused") return false;
        return isOwnerOrAdmin(job);
    }

    function canRetryJob(job) {
        if (!job) return false;
        if (job.status !== "failed" && !isJobInterrupted(job)) return false;
        return isOwnerOrAdmin(job);
    }

    async function pauseJob(job, btnEl) {
        const client = getClient();
        if (!client || !job) return;
        if (!canPauseJob(job)) return showToast("You can only pause your own running tasks.", "error");
        if (btnEl) {
            btnEl.disabled = true;
            btnEl.textContent = "Pausing...";
        }
        try {
            const { error } = await client
                .from("gspn_jobs")
                .update({
                    control_action: "pause",
                    current_checkpoint: `Pause requested by ${getCurrentUsername() || "user"} — saving checkpoint...`,
                })
                .eq("id", job.id)
                .eq("status", "running");
            if (error) throw error;
            showToast(`Pause requested for Task #${job.id}. It will save its exact position after the current item.`, "info");
            await fetchWorkerState();
        } catch (err) {
            showToast(`Pause failed (run supabase_gspn_worker_upgrade.sql if missing columns): ${(err && err.message) || err}`, "error");
            if (btnEl) {
                btnEl.disabled = false;
                btnEl.textContent = "Pause";
            }
        }
    }

    async function resumeJob(job, btnEl) {
        const client = getClient();
        if (!client || !job) return;
        if (!canResumeJob(job)) return showToast("You can only resume your own paused tasks.", "error");
        if (btnEl) {
            btnEl.disabled = true;
            btnEl.textContent = "Resuming...";
        }
        try {
            const { error } = await client
                .from("gspn_jobs")
                .update({
                    status: "queued",
                    control_action: null,
                    claimed_by: null,
                    error: "",
                    current_checkpoint: `Resumed by ${getCurrentUsername() || "user"} — waiting for next worker...`,
                    last_heartbeat_at: new Date().toISOString(),
                })
                .eq("id", job.id)
                .eq("status", "paused");
            if (error) throw error;
            showToast(`Task #${job.id} resumed and queued — worker will continue from its saved checkpoint.`, "success");
            await fetchWorkerState();
        } catch (err) {
            showToast(`Resume failed: ${(err && err.message) || err}`, "error");
            if (btnEl) {
                btnEl.disabled = false;
                btnEl.textContent = "Resume";
            }
        }
    }

    async function retryJob(job, btnEl) {
        const client = getClient();
        if (!client || !job) return;
        if (!canRetryJob(job)) return showToast("You can only retry your own failed tasks.", "error");
        if (btnEl) {
            btnEl.disabled = true;
            btnEl.textContent = "Retrying...";
        }
        try {
            // Check lightweightly whether this job actually has a saved resume_state (never select("*"))
            const { data: metaRow } = await client
                .from("gspn_jobs")
                .select("id, progress_percent, has_resume:resume_state->branches")
                .eq("id", job.id)
                .maybeSingle();
            const canResume = Boolean(
                metaRow &&
                metaRow.has_resume !== null &&
                metaRow.has_resume !== undefined
            );
            const nextRetryCount = (Number(job.retry_count) || 0) + 1;
            const updatePayload = {
                status: "queued",
                claimed_by: null,
                control_action: null,
                error: "",
                retry_count: nextRetryCount,
                next_retry_at: null,
                current_checkpoint: canResume
                    ? `Manual retry #${nextRetryCount} by ${getCurrentUsername() || "user"} — resuming from ${metaRow.progress_percent || 0}% checkpoint...`
                    : `Manual retry #${nextRetryCount} by ${getCurrentUsername() || "user"} — no checkpoint, starting over...`,
                last_heartbeat_at: new Date().toISOString(),
                finished_at: null,
            };
            // Preserve resume_state & progress_percent when a checkpoint exists; only reset if starting over
            if (!canResume) {
                updatePayload.resume_state = null;
                updatePayload.result = {};
                updatePayload.progress_percent = 0;
            }
            const { error } = await client
                .from("gspn_jobs")
                .update(updatePayload)
                .eq("id", job.id);
            if (error) throw error;
            showToast(
                canResume
                    ? `Task #${job.id} queued to resume from ${metaRow.progress_percent || 0}% (retry #${nextRetryCount}).`
                    : `Task #${job.id} has no saved checkpoint — queued to restart from 0% (retry #${nextRetryCount}).`,
                "success"
            );
            await fetchWorkerState();
        } catch (err) {
            showToast(`Retry failed: ${(err && err.message) || err}`, "error");
            if (btnEl) {
                btnEl.disabled = false;
                btnEl.textContent = "Retry";
            }
        }
    }

    async function setJobAutoRetry(job, intervalMin) {
        const client = getClient();
        if (!client || !job) return;
        if (!isOwnerOrAdmin(job)) return showToast("Only the task issuer or admin can change auto-retry.", "error");
        const mins = Math.max(0, Number(intervalMin) || 0);
        const enabled = mins > 0;
        const nextRetryAt = enabled && (job.status === "failed" || isJobInterrupted(job))
            ? new Date(Date.now() + mins * 60 * 1000).toISOString()
            : null;
        try {
            const { error } = await client
                .from("gspn_jobs")
                .update({
                    auto_retry_enabled: enabled,
                    auto_retry_interval_min: mins,
                    next_retry_at: nextRetryAt,
                })
                .eq("id", job.id);
            if (error) throw error;
            showToast(
                enabled
                    ? `Auto-retry enabled for Task #${job.id} every ${mins} min.`
                    : `Auto-retry turned off for Task #${job.id}.`,
                "info"
            );
            await fetchWorkerState();
        } catch (err) {
            showToast(`Could not update auto-retry (run supabase_gspn_worker_upgrade.sql): ${(err && err.message) || err}`, "error");
        }
    }

    async function checkDueAutoRetriesClientFallback() {
        const client = getClient();
        if (!client) return;
        const nowMs = Date.now();
        const due = jobsCache.filter(
            (j) =>
                (j.status === "failed" || isJobInterrupted(j)) &&
                isOwnerOrAdmin(j) &&
                j.auto_retry_enabled === true &&
                Number(j.auto_retry_interval_min) > 0 &&
                j.next_retry_at &&
                new Date(j.next_retry_at).getTime() <= nowMs
        );
        for (const job of due) {
            const nextRetryCount = (Number(job.retry_count) || 0) + 1;
            await client
                .from("gspn_jobs")
                .update({
                    status: "queued",
                    claimed_by: null,
                    control_action: null,
                    error: "",
                    retry_count: nextRetryCount,
                    next_retry_at: null,
                    current_checkpoint: `Auto-retry #${nextRetryCount} triggered — waiting in queue...`,
                    last_heartbeat_at: new Date().toISOString(),
                    finished_at: null,
                })
                .eq("id", job.id)
                .eq("status", job.status);
        }
    }

    async function cancelQueuedJob(job, btnEl) {
        const client = getClient();
        if (!client || !job) return;
        if (!isOwnerOrAdmin(job)) {
            showToast("You can only cancel your own tasks.", "error");
            return;
        }
        if (job.status !== "queued" && job.status !== "running" && job.status !== "paused") {
            showToast("This task is already finished and cannot be cancelled.", "error");
            return;
        }
        const ok = confirm(`Cancel Task #${job.id} (${job.title || job.task_type})?`);
        if (!ok) return;

        if (btnEl) {
            btnEl.disabled = true;
            btnEl.textContent = "Cancelling...";
        }

        try {
            if (job.status === "running") {
                const { error } = await client
                    .from("gspn_jobs")
                    .update({
                        control_action: "cancel",
                        auto_retry_enabled: false,
                        next_retry_at: null,
                        current_checkpoint: `Cancel requested by ${getCurrentUsername() || "user"}...`,
                    })
                    .eq("id", job.id)
                    .eq("status", "running");
                if (error) throw error;
                showToast(`Cancel requested for running Task #${job.id}.`, "info");
                await fetchWorkerState();
                return;
            }

            // Conditional update for queued/paused tasks
            const { data, error } = await client
                .from("gspn_jobs")
                .update({
                    status: "cancelled",
                    control_action: null,
                    auto_retry_enabled: false,
                    next_retry_at: null,
                    current_checkpoint: `Cancelled by ${getCurrentUsername() || "user"}`,
                    finished_at: new Date().toISOString(),
                })
                .eq("id", job.id)
                .in("status", ["queued", "paused"])
                .select("id");
            if (error) throw error;
            if (!data || data.length === 0) {
                showToast(`Task #${job.id} just started running — click Cancel again to stop it.`, "error");
                await fetchWorkerState();
                return;
            }
            showToast(`Cancelled Task #${job.id}.`, "info");
            await fetchWorkerState();
        } catch (err) {
            showToast(`Cancel failed: ${(err && err.message) || err}`, "error");
            if (btnEl) {
                btnEl.disabled = false;
                btnEl.textContent = "Cancel Task";
            }
        }
    }

    async function deleteMyCompletedTasks(btnEl) {
        const client = getClient();
        if (!client) return;
        const myCompleted = jobsCache.filter((j) => isMyJob(j) && j.status === "completed");
        if (myCompleted.length === 0) {
            showToast("You have no completed tasks to delete.", "info");
            return;
        }
        const me = getCurrentUsername() || "you";
        const ok = confirm(
            `Delete all ${myCompleted.length} completed task(s) created by ${me}?\n\nQueued or running tasks and other users' tasks will NOT be touched. Orders already added to KE System will NOT be deleted.`
        );
        if (!ok) return;

        if (btnEl) {
            btnEl.disabled = true;
            btnEl.textContent = "Deleting...";
        }

        try {
            const ids = myCompleted.map((j) => j.id);
            const { error } = await client
                .from("gspn_jobs")
                .delete()
                .in("id", ids)
                .eq("status", "completed");
            if (error) throw error;
            const idSet = new Set(ids.map(String));
            jobsCache = jobsCache.filter((j) => !idSet.has(String(j.id)));
            showToast(`Deleted ${myCompleted.length} completed task(s).`, "success");
            renderModal();
        } catch (err) {
            showToast(`Bulk delete failed: ${(err && err.message) || err}`, "error");
        } finally {
            if (btnEl) {
                btnEl.disabled = false;
                btnEl.textContent = "Delete Completed Tasks";
            }
        }
    }

    function checkCompletedJobNotifications() {
        const me = getCurrentUsername().toLowerCase();
        if (!me) return;
        const notified = getNotifiedSet();
        let changed = false;

        jobsCache.forEach((job) => {
            if (!isMyJob(job)) return;
            if (job.status !== "completed" && job.status !== "failed") return;
            const key = `${job.id}:${job.status}`;
            if (notified.has(key)) return;

            notified.add(key);
            changed = true;

            if (job.status === "completed") {
                const res = job.result || {};
                const readyMsg = job.task_type === "sync_parts_catalog"
                    ? `Catalog Sync #${job.id} Ready — ${res.models_completed ?? "?"}/${res.models_total ?? "?"} model(s), ${res.parts_saved ?? 0} part(s) saved. Click to view in My Tasks.`
                    : job.task_type === "get_part_data"
                    ? `Parts #${job.id} Ready — ${typeof res.part_count === "number" ? res.part_count : Array.isArray(res.parts) ? res.parts.length : 0} part(s) collected. Click to view in My Tasks.`
                    : job.task_type === "get_part_alternatives"
                    ? `Alternatives #${job.id} Ready — ${typeof res.count === "number" ? res.count : Array.isArray(res.alternatives) ? res.alternatives.length : 0} alternative(s). Click to view in My Tasks.`
                    : job.task_type === "request_parts"
                    ? `Request Parts #${job.id} Completed. Click to view in My Tasks.`
                    : `Task #${job.id} Ready — ${typeof res.collected === "number" ? res.collected : "?"} order(s) collected. Click to view in My Tasks.`;
                showToast(
                    readyMsg,
                    "success",
                    () => openModal("mine")
                );
            } else {
                showToast(
                    `Task #${job.id} Failed — ${job.error || "check details"}. Click to view in My Tasks.`,
                    "error",
                    () => openModal("mine")
                );
            }
        });

        if (changed) saveNotifiedSet(notified);
    }

    function renderModal() {
        const workersEl = document.getElementById("gspnModalWorkers");
        const jobsEl = document.getElementById("gspnModalJobs");
        const summaryEl = document.getElementById("gspnModalSummary");
        const tabAllBtn = document.getElementById("gspnTabAll");
        const tabMineBtn = document.getElementById("gspnTabMine");
        if (!workersEl || !jobsEl) return;

        if (tabAllBtn) tabAllBtn.classList.toggle("is-active", activeTab === "all");
        if (tabMineBtn) tabMineBtn.classList.toggle("is-active", activeTab === "mine");

        const aliveWorkers = workersCache.filter(isWorkerAlive);
        const queuedCount = jobsCache.filter((j) => j.status === "queued").length;
        const myCount = jobsCache.filter(isMyJob).length;
        if (summaryEl) {
            summaryEl.textContent = `${aliveWorkers.length} online · ${queuedCount} queued`;
        }
        if (tabMineBtn) tabMineBtn.textContent = `My Tasks (${myCount})`;

        if (workersCache.length === 0) {
            workersEl.innerHTML = `<div class="gspn-empty">No workers have registered yet.</div>`;
        } else {
            workersEl.innerHTML = workersCache
                .map((w) => {
                    const alive = isWorkerAlive(w);
                    const effStatus = alive ? w.status : "offline";
                    const caps = Array.isArray(w.capabilities) ? w.capabilities.join(", ") : "";
                    return `
                        <div class="gspn-worker-item">
                            <div class="gspn-worker-top">
                                <strong>${escapeHtml(w.display_name || w.worker_id)}</strong>
                                <span class="gspn-pill is-${escapeHtml(effStatus)}">${escapeHtml(effStatus)}</span>
                            </div>
                            <div class="gspn-meta">
                                ID: <code>${escapeHtml(w.worker_id)}</code> · User: ${escapeHtml(w.owner_username || "—")} · Branch: ${escapeHtml(w.branch_label || "—")} · Seen: ${escapeHtml(timeAgo(w.last_seen_at))}
                            </div>
                            ${w.current_step ? `<div class="gspn-meta">${escapeHtml(w.current_step)}</div>` : ""}
                            ${caps ? `<div class="gspn-meta">Capabilities: ${escapeHtml(caps)}</div>` : ""}
                        </div>
                    `;
                })
                .join("");
        }

        const queuedSorted = jobsCache
            .filter((j) => j.status === "queued")
            .sort((a, b) => (b.priority || 0) - (a.priority || 0) || new Date(a.created_at) - new Date(b.created_at));
        const posMap = new Map();
        queuedSorted.forEach((j, idx) => posMap.set(j.id, idx + 1));

        const listToShow = activeTab === "mine" ? jobsCache.filter(isMyJob) : jobsCache;

        const bulkDelBtn = document.getElementById("btnDeleteMyCompletedTasks");
        if (bulkDelBtn) {
            const myCompletedCount = jobsCache.filter((j) => isMyJob(j) && j.status === "completed").length;
            bulkDelBtn.style.display = activeTab === "mine" && myCompletedCount > 0 ? "inline-flex" : "none";
            if (myCompletedCount > 0) {
                bulkDelBtn.textContent = `Delete Completed Tasks (${myCompletedCount})`;
            }
        }

        if (listToShow.length === 0) {
            jobsEl.innerHTML = `<div class="gspn-empty">${activeTab === "mine" ? "You have not sent any tasks yet." : "Queue is empty."}</div>`;
            return;
        }

        jobsEl.innerHTML = listToShow
            .map((job) => {
                const interrupted = isJobInterrupted(job);
                const displayStatus = interrupted ? "interrupted" : job.status;
                const qPos = posMap.get(job.id);
                const pct = Math.max(0, Math.min(100, Number(job.progress_percent) || 0));
                const cps = Array.isArray(job.checkpoints) ? job.checkpoints : [];
                const res = job.result || {};
                const hasTsv = Boolean(res.tsv_text && String(res.tsv_text).trim().length > 0);
                const isPartsJob = job.task_type === "get_part_data";
                const isAltJob = job.task_type === "get_part_alternatives";
                const isReqPartsJob = job.task_type === "request_parts";
                const canViewParts = job.status === "completed" && isPartsJob && (
                    Number(res.part_count) > 0 ||
                    (Array.isArray(res.parts) && res.parts.length > 0) ||
                    res.status === "multiple_versions"
                );
                const canViewAlts = job.status === "completed" && isAltJob;
                const isOrderTask = job.task_type === "collect_orders" || job.task_type === "fetch_and_collect";
                const canAct = job.status === "completed" && (hasTsv || (isOrderTask && Number(res.collected) > 0));
                const hasOrderSummary = job.status === "completed" && typeof res.collected === "number";
                const hasPartsSummary = job.status === "completed" && isPartsJob && typeof res.part_count === "number";
                const hasAltsSummary = job.status === "completed" && isAltJob && typeof res.count === "number";
                const hasReqSummary = job.status === "completed" && isReqPartsJob && Array.isArray(res.parts) && res.parts.length > 0;
                const isSaving = savingJobIds.has(String(job.id));
                const savingLabel = savingJobProgress.get(String(job.id)) || "Saving...";
                const savedOffset = savingResumeIndex.get(String(job.id)) || 0;
                const showDelete = canDeleteJob(job) && !isSaving;
                const showPause = canPauseJob(job);
                const showResume = canResumeJob(job);
                const showCancel = canCancelJob(job);
                const showRetry = canRetryJob(job);
                const autoRetryMin = Number(job.auto_retry_interval_min) || 0;
                const autoRetryEnabled = Boolean(job.auto_retry_enabled) && autoRetryMin > 0;
                const durationMs = getJobDurationMs(job);
                const durationText = durationMs !== null ? formatDuration(durationMs) : "";
                const durationLabel = job.status === "running" && !interrupted
                    ? "Working"
                    : job.status === "paused" || interrupted
                    ? "Worked"
                    : "Duration";

                return `
                    <div class="gspn-job-item ${interrupted ? "is-interrupted" : ""}" data-job-id="${escapeHtml(job.id)}">
                        <div class="gspn-job-top">
                            <div>
                                ${qPos ? `<span class="gspn-queue-pos">Queue #${qPos}</span> ` : ""}
                                <strong>#${escapeHtml(job.id)} — ${escapeHtml(job.title || job.task_type)}</strong>
                            </div>
                            <span class="gspn-pill is-${escapeHtml(displayStatus)}">${escapeHtml(interrupted ? "Interrupted (Worker Offline)" : job.status)}</span>
                        </div>
                        <div class="gspn-meta">
                            Type: <code>${escapeHtml(job.task_type)}</code> · Sent by: <span class="gspn-tag-issuer">${escapeHtml(job.requested_by || "—")}</span> · Sent at: ${escapeHtml(formatTime(job.created_at))}
                            ${job.claimed_by ? ` · Worker: <code>${escapeHtml(job.claimed_by)}</code>` : ""}
                            ${durationText ? ` · ${durationLabel}: <strong>${escapeHtml(durationText)}</strong>` : ""}
                        </div>
                        <div class="gspn-progress-track">
                            <div class="gspn-progress-fill ${interrupted ? "is-interrupted" : ""}" style="width: ${pct}%;"></div>
                        </div>
                        <div class="gspn-meta">
                            <strong>${pct}%</strong> — ${escapeHtml(job.current_checkpoint || (job.status === "queued" ? "Waiting in queue..." : "—"))}
                        </div>
                        ${interrupted ? `<div class="gspn-interrupted-note">⚠ Worker stopped sending heartbeats mid-task. Last saved progress is ${pct}%.</div>` : ""}
                        ${job.error ? `<div class="gspn-interrupted-note">Error: ${escapeHtml(job.error)}</div>` : ""}
                        ${hasReqSummary ? `<div class="gspn-mr-summary">${res.parts.map((p) => `<span class="gspn-mr-badge${p.isNew ? " is-new" : ""}"><strong>${escapeHtml(p.partNo)}</strong> ×${escapeHtml(p.qty || 1)}${p.mrNo ? ` · MR: <code>${escapeHtml(p.mrNo)}</code>` : ""}${p.poNo ? ` · PO: <code>${escapeHtml(p.poNo)}</code>` : ""}</span>`).join("")}</div>` : ""}
                        ${(canAct || canViewParts || canViewAlts || hasOrderSummary || hasPartsSummary || hasAltsSummary || hasReqSummary || showDelete || showPause || showResume || showCancel || showRetry) ? `
                            <div class="gspn-job-actions">
                                ${canViewParts ? `<button type="button" class="gspn-action-btn is-primary" data-action="view-parts" data-job-id="${escapeHtml(job.id)}">${res.status === "multiple_versions" ? `Pick Version${Array.isArray(res.versions) ? ` (${res.versions.length})` : ""}` : `View Parts (${typeof res.part_count === "number" ? res.part_count : Array.isArray(res.parts) ? res.parts.length : 0})`}</button>` : ""}
                                ${canViewAlts ? `<button type="button" class="gspn-action-btn is-primary" data-action="view-alts" data-job-id="${escapeHtml(job.id)}">View Alternatives (${typeof res.count === "number" ? res.count : Array.isArray(res.alternatives) ? res.alternatives.length : 0})</button>` : ""}
                                ${canAct ? `<button type="button" class="gspn-action-btn is-primary" data-action="view-order-changes" data-job-id="${escapeHtml(job.id)}">View Orders (${typeof res.collected === "number" ? res.collected : 0})</button>` : ""}
                                ${canAct ? `<button type="button" class="gspn-action-btn" data-action="download-txt" data-job-id="${escapeHtml(job.id)}">Download .txt</button>` : ""}
                                ${canAct ? `<button type="button" class="gspn-action-btn" data-action="download-excel" data-job-id="${escapeHtml(job.id)}">Download Excel</button>` : ""}
                                ${canAct ? (res.db_saved
                                    ? `<span class="gspn-pill is-completed">Saved to DB</span>`
                                    : isSaving
                                    ? `<button type="button" class="gspn-action-btn is-primary is-saving" data-saving-job-id="${escapeHtml(job.id)}" disabled><span class="gspn-btn-spinner" aria-hidden="true"></span><span class="gspn-saving-label">${escapeHtml(savingLabel)}</span></button>`
                                    : `<button type="button" class="gspn-action-btn is-primary" data-action="add-to-db" data-job-id="${escapeHtml(job.id)}">${savedOffset > 0 ? `Resume DB Save (${savedOffset} done)` : "Add to Database"}</button>`
                                ) : ""}
                                ${hasOrderSummary ? `<span class="gspn-tag-orders ${res.collected > 0 ? "is-nonzero" : "is-zero"}">${res.collected} collected · ${res.skipped || 0} skipped</span>` : ""}
                                ${hasPartsSummary ? `<span class="gspn-tag-parts ${res.part_count > 0 ? "is-nonzero" : "is-zero"}">${res.part_count} part(s)</span>` : ""}
                                ${hasAltsSummary ? `<span class="gspn-tag-parts ${res.count > 0 ? "is-nonzero" : "is-zero"}">${res.count} alternative(s)</span>` : ""}
                                ${showRetry ? `<button type="button" class="gspn-action-btn is-primary" data-action="retry-job" data-job-id="${escapeHtml(job.id)}">Retry</button>` : ""}
                                ${showRetry ? `<select class="gspn-retry-select" data-action="auto-retry-select" data-job-id="${escapeHtml(job.id)}" title="Auto-retry interval until completed">
                                    <option value="0" ${!autoRetryEnabled ? "selected" : ""}>Auto-Retry: Off</option>
                                    <option value="1" ${autoRetryEnabled && autoRetryMin === 1 ? "selected" : ""}>Auto-Retry: 1m</option>
                                    <option value="2" ${autoRetryEnabled && autoRetryMin === 2 ? "selected" : ""}>Auto-Retry: 2m</option>
                                    <option value="3" ${autoRetryEnabled && autoRetryMin === 3 ? "selected" : ""}>Auto-Retry: 3m</option>
                                    <option value="5" ${autoRetryEnabled && autoRetryMin === 5 ? "selected" : ""}>Auto-Retry: 5m</option>
                                </select>` : ""}
                                ${showPause ? `<button type="button" class="gspn-action-btn is-warn" style="margin-left: auto;" data-action="pause-job" data-job-id="${escapeHtml(job.id)}">Pause</button>` : ""}
                                ${showResume ? `<button type="button" class="gspn-action-btn is-primary" style="margin-left: auto;" data-action="resume-job" data-job-id="${escapeHtml(job.id)}">Resume</button>` : ""}
                                ${showCancel ? `<button type="button" class="gspn-action-btn is-danger" ${!showPause && !showResume ? 'style="margin-left: auto;"' : ""} data-action="cancel-job" data-job-id="${escapeHtml(job.id)}">Cancel</button>` : ""}
                                ${showDelete ? `<button type="button" class="gspn-action-btn is-danger" ${!showCancel ? 'style="margin-left: auto;"' : ""} data-action="delete-job" data-job-id="${escapeHtml(job.id)}">Delete</button>` : ""}
                            </div>
                        ` : ""}
                        ${(cps.length > 0 || job.status !== "queued") ? `
                            <details class="gspn-checkpoints-details" data-job-id="${escapeHtml(job.id)}" ${openCheckpointJobIds.has(String(job.id)) ? "open" : ""}>
                                <summary class="gspn-meta" style="cursor: pointer;">${cps.length > 0 ? `Checkpoints (${cps.length})` : "Show Checkpoints"}</summary>
                                <ul class="gspn-checkpoints">
                                    ${cps.length > 0
                                        ? cps.map((cp) => {
                                            const cpElapsed = cp && typeof cp.elapsed_ms === "number" ? ` · ${formatDuration(cp.elapsed_ms)}` : "";
                                            return `<li><strong>${escapeHtml(cp.pct ?? "")}%</strong> — ${escapeHtml(cp.message || "")} <span style="opacity:0.65;">(${escapeHtml(formatTime(cp.at))}${escapeHtml(cpElapsed)})</span></li>`;
                                        }).join("")
                                        : `<li class="gspn-cp-placeholder" style="opacity:0.7;">Click to load checkpoints...</li>`}
                                </ul>
                            </details>
                        ` : ""}
                    </div>
                `;
            })
            .join("");

        jobsEl.querySelectorAll('[data-action="view-parts"], [data-action="view-alts"]').forEach((btn) => {
            btn.addEventListener("click", async () => {
                const job = jobsCache.find((j) => String(j.id) === String(btn.dataset.jobId));
                if (!job) return;
                if (window.GspnPartsUI && typeof window.GspnPartsUI.openFromJob === "function") {
                    const prevText = btn.textContent;
                    btn.disabled = true;
                    btn.textContent = "Loading...";
                    const fullJob = await ensureFullJob(job);
                    btn.disabled = false;
                    btn.textContent = prevText;
                    if (fullJob) window.GspnPartsUI.openFromJob(fullJob);
                } else {
                    showToast("Parts viewer module is still loading.", "info");
                }
            });
        });

        jobsEl.querySelectorAll('[data-action="view-order-changes"]').forEach((btn) => {
            btn.addEventListener("click", async () => {
                const job = jobsCache.find((j) => String(j.id) === String(btn.dataset.jobId));
                if (!job) return;
                const prevText = btn.textContent;
                btn.disabled = true;
                btn.textContent = "Loading...";
                const fullJob = await ensureFullJob(job);
                btn.disabled = false;
                btn.textContent = prevText;
                if (fullJob) openOrderChangesModal(fullJob);
            });
        });

        jobsEl.querySelectorAll('[data-action="download-txt"]').forEach((btn) => {
            btn.addEventListener("click", async () => {
                const job = jobsCache.find((j) => String(j.id) === String(btn.dataset.jobId));
                if (!job) return;
                btn.disabled = true;
                const fullJob = await ensureFullJob(job);
                btn.disabled = false;
                if (fullJob) downloadTsvForJob(fullJob);
            });
        });

        jobsEl.querySelectorAll('[data-action="download-excel"]').forEach((btn) => {
            btn.addEventListener("click", async () => {
                const job = jobsCache.find((j) => String(j.id) === String(btn.dataset.jobId));
                if (!job) return;
                btn.disabled = true;
                const fullJob = await ensureFullJob(job);
                btn.disabled = false;
                if (fullJob) downloadExcelForJob(fullJob);
            });
        });

        jobsEl.querySelectorAll('[data-action="add-to-db"]').forEach((btn) => {
            btn.addEventListener("click", async () => {
                const job = jobsCache.find((j) => String(j.id) === String(btn.dataset.jobId));
                if (!job) return;
                const fullJob = await ensureFullJob(job);
                if (fullJob) addJobResultToDatabase(fullJob, btn);
            });
        });

        jobsEl.querySelectorAll('[data-action="pause-job"]').forEach((btn) => {
            btn.addEventListener("click", () => {
                const job = jobsCache.find((j) => String(j.id) === String(btn.dataset.jobId));
                if (job) pauseJob(job, btn);
            });
        });

        jobsEl.querySelectorAll('[data-action="resume-job"]').forEach((btn) => {
            btn.addEventListener("click", () => {
                const job = jobsCache.find((j) => String(j.id) === String(btn.dataset.jobId));
                if (job) resumeJob(job, btn);
            });
        });

        jobsEl.querySelectorAll('[data-action="retry-job"]').forEach((btn) => {
            btn.addEventListener("click", () => {
                const job = jobsCache.find((j) => String(j.id) === String(btn.dataset.jobId));
                if (job) retryJob(job, btn);
            });
        });

        jobsEl.querySelectorAll('[data-action="auto-retry-select"]').forEach((sel) => {
            sel.addEventListener("change", () => {
                const job = jobsCache.find((j) => String(j.id) === String(sel.dataset.jobId));
                if (job) setJobAutoRetry(job, sel.value);
            });
        });

        jobsEl.querySelectorAll('[data-action="cancel-job"]').forEach((btn) => {
            btn.addEventListener("click", () => {
                const job = jobsCache.find((j) => String(j.id) === String(btn.dataset.jobId));
                if (job) cancelQueuedJob(job, btn);
            });
        });

        jobsEl.querySelectorAll('[data-action="delete-job"]').forEach((btn) => {
            btn.addEventListener("click", () => {
                const job = jobsCache.find((j) => String(j.id) === String(btn.dataset.jobId));
                if (job) deleteJob(job, btn);
            });
        });

        jobsEl.querySelectorAll("details.gspn-checkpoints-details").forEach((det) => {
            det.addEventListener("toggle", async () => {
                const jid = String(det.dataset.jobId || "");
                if (!jid) return;
                if (det.open) {
                    openCheckpointJobIds.add(jid);
                    const job = jobsCache.find((j) => String(j.id) === jid);
                    const alreadyLoaded = job && Array.isArray(job.checkpoints);
                    if (job && !alreadyLoaded) {
                        const listEl = det.querySelector("ul.gspn-checkpoints");
                        const sumEl = det.querySelector("summary");
                        if (listEl) listEl.innerHTML = `<li style="opacity:0.7;">Loading checkpoints...</li>`;
                        const fullJob = await ensureFullJob(job);
                        const loadedCps = fullJob && Array.isArray(fullJob.checkpoints) ? fullJob.checkpoints : [];
                        if (sumEl) sumEl.textContent = `Checkpoints (${loadedCps.length})`;
                        if (listEl) {
                            listEl.innerHTML = loadedCps.length > 0
                                ? loadedCps.map((cp) => {
                                    const cpElapsed = cp && typeof cp.elapsed_ms === "number" ? ` · ${formatDuration(cp.elapsed_ms)}` : "";
                                    return `<li><strong>${escapeHtml(cp.pct ?? "")}%</strong> — ${escapeHtml(cp.message || "")} <span style="opacity:0.65;">(${escapeHtml(formatTime(cp.at))}${escapeHtml(cpElapsed)})</span></li>`;
                                }).join("")
                                : `<li style="opacity:0.7;">No checkpoints recorded for this task.</li>`;
                        }
                    }
                } else {
                    openCheckpointJobIds.delete(jid);
                }
            });
        });
    }

    function afterWorkerStateChange() {
        updateAllIndicators();
        applyWorkerTaskVisibility();
        const modal = document.getElementById("gspnWorkerModal");
        if (modal && modal.classList.contains("is-open")) {
            renderModal();
        }
        window.dispatchEvent(new CustomEvent("gspn-worker-state-updated"));
    }

    async function fetchWorkers({ force = false } = {}) {
        if (!force && document.hidden) {
            needsRefreshOnVisible = true;
            return;
        }
        if (isFetchingWorkers) {
            pendingWorkersRefresh = true;
            return;
        }
        const client = getClient();
        if (!client) return;

        isFetchingWorkers = true;
        try {
            const wRes = await client
                .from("gspn_workers")
                .select("worker_id,display_name,owner_username,status,branch_label,capabilities,current_job_id,current_step,last_seen_at")
                .order("last_seen_at", { ascending: false })
                .limit(20);
            if (!wRes.error && Array.isArray(wRes.data)) {
                workersCache = wRes.data;
                afterWorkerStateChange();
            }
        } catch {
            // Silent fail until Supabase tables exist
        } finally {
            isFetchingWorkers = false;
            if (pendingWorkersRefresh) {
                pendingWorkersRefresh = false;
                scheduleWorkersRefresh();
            }
        }
    }

    async function fetchJobs({ force = false } = {}) {
        if (!force && document.hidden) {
            needsRefreshOnVisible = true;
            return;
        }
        if (isFetchingJobs) {
            pendingJobsRefresh = true;
            return;
        }
        const client = getClient();
        if (!client) return;

        isFetchingJobs = true;
        try {
            let jRes = await client
                .from("gspn_jobs")
                .select(GSPN_JOB_LIST_COLUMNS)
                .order("created_at", { ascending: false })
                .limit(40);
            if (jRes.error) {
                console.warn("[GspnWorkerUI] fetchJobs summary query failed, retrying fallback columns:", jRes.error);
                jRes = await client
                    .from("gspn_jobs")
                    .select(GSPN_JOB_FALLBACK_COLUMNS)
                    .order("created_at", { ascending: false })
                    .limit(40);
            }
            if (jRes.error) {
                console.warn("[GspnWorkerUI] fetchJobs error:", jRes.error);
            } else if (Array.isArray(jRes.data)) {
                jobsCache = jRes.data.map(normalizeLightJob);
                // Keep fullJobsCache bounded to the latest 15 opened jobs
                if (fullJobsCache.size > 15) {
                    const keepIds = new Set(jobsCache.slice(0, 15).map((j) => String(j.id)));
                    for (const k of fullJobsCache.keys()) {
                        if (!keepIds.has(k)) fullJobsCache.delete(k);
                    }
                }
                checkCompletedJobNotifications();
                checkDueAutoRetriesClientFallback();
                afterWorkerStateChange();
            }
        } catch {
            // Silent fail until Supabase tables exist
        } finally {
            isFetchingJobs = false;
            if (pendingJobsRefresh) {
                pendingJobsRefresh = false;
                scheduleJobsRefresh();
            }
        }
    }

    function scheduleWorkersRefresh() {
        if (document.hidden) {
            needsRefreshOnVisible = true;
            return;
        }
        if (workersDebounceTimer) return;
        workersDebounceTimer = setTimeout(() => {
            workersDebounceTimer = null;
            fetchWorkers();
        }, WORKERS_DEBOUNCE_MS);
    }

    function scheduleJobsRefresh() {
        if (document.hidden) {
            needsRefreshOnVisible = true;
            return;
        }
        if (jobsDebounceTimer) return;
        jobsDebounceTimer = setTimeout(() => {
            jobsDebounceTimer = null;
            fetchJobs();
        }, JOBS_DEBOUNCE_MS);
    }

    function updateRefreshCountdown() {
        const cdEl = document.getElementById("gspnRefreshCountdown");
        if (!cdEl) return;
        const intervalMs = getActiveRefreshIntervalMs();
        if (isManualRefreshing || isFetchingWorkers || isFetchingJobs) {
            cdEl.textContent = "…";
            return;
        }
        if (!nextRefreshAt) {
            cdEl.textContent = `${Math.round(intervalMs / 1000)}s`;
            return;
        }
        const remaining = Math.max(0, Math.ceil((nextRefreshAt - Date.now()) / 1000));
        cdEl.textContent = `${remaining}s`;
    }

    function resetPollSchedule() {
        if (!isMonitoringActive) {
            if (pollTimer) {
                clearInterval(pollTimer);
                pollTimer = null;
            }
            nextRefreshAt = 0;
            updateRefreshCountdown();
            return;
        }
        const intervalMs = getActiveRefreshIntervalMs();
        nextRefreshAt = Date.now() + intervalMs;
        if (pollTimer) clearInterval(pollTimer);
        pollTimer = setInterval(() => {
            nextRefreshAt = Date.now() + getActiveRefreshIntervalMs();
            fetchWorkerState();
        }, intervalMs);
        updateRefreshCountdown();
    }

    function ensureCountdownTimer() {
        if (countdownTimer) return;
        countdownTimer = setInterval(updateRefreshCountdown, 1000);
    }

    function stopMonitoring() {
        isMonitoringActive = false;
        if (pollTimer) {
            clearInterval(pollTimer);
            pollTimer = null;
        }
        nextRefreshAt = 0;
        const client = getClient();
        if (realtimeChannel && client && typeof client.removeChannel === "function") {
            try {
                client.removeChannel(realtimeChannel);
            } catch {
                // ignore
            }
        }
        realtimeChannel = null;
        subscribed = false;
        updateRefreshCountdown();
    }

    async function startMonitoring() {
        const client = getClient();
        const username = getCurrentUsername();
        if (!client || !username) {
            stopMonitoring();
            return;
        }
        await fetchWorkerPermissions();
        if (!hasAnyWorkerPermission()) {
            stopMonitoring();
            return;
        }
        isMonitoringActive = true;
        fetchWorkerState();
        ensureRealtime();
        resetPollSchedule();
    }

    async function fetchWorkerState(opts = {}) {
        const force = Boolean(opts && opts.force);
        if (!force && (!isMonitoringActive || !getCurrentUsername())) return;
        nextRefreshAt = Date.now() + getActiveRefreshIntervalMs();
        updateRefreshCountdown();
        await Promise.all([fetchWorkers({ force }), fetchJobs({ force })]);
        updateRefreshCountdown();
    }

    async function handleManualRefresh() {
        const btn = document.getElementById("btnGspnWorkerRefresh");
        if (isManualRefreshing) return;
        isManualRefreshing = true;
        if (btn) {
            btn.disabled = true;
            btn.classList.add("is-spinning");
        }
        updateRefreshCountdown();
        try {
            await fetchWorkerState({ force: true });
        } finally {
            isManualRefreshing = false;
            resetPollSchedule();
            if (btn) {
                btn.disabled = false;
                btn.classList.remove("is-spinning");
            }
        }
    }

    function ensureRealtime() {
        const client = getClient();
        if (!client || subscribed || typeof client.channel !== "function") return;
        subscribed = true;
        try {
            realtimeChannel = client
                .channel("gspn_worker_status_live")
                .on("postgres_changes", { event: "*", schema: "public", table: "gspn_workers" }, () => scheduleWorkersRefresh())
                .on("postgres_changes", { event: "*", schema: "public", table: "gspn_jobs" }, () => scheduleJobsRefresh())
                .on("postgres_changes", { event: "*", schema: "public", table: "role_permissions" }, () => fetchWorkerPermissions().then(() => window.dispatchEvent(new CustomEvent("gspn-worker-state-updated"))))
                .subscribe();
        } catch {
            subscribed = false;
        }
    }

    document.addEventListener("visibilitychange", () => {
        if (!document.hidden && needsRefreshOnVisible) {
            needsRefreshOnVisible = false;
            fetchWorkerState({ force: true });
        }
    });

    function openModal(tab = null) {
        if (!canUseWorkerTask("worker_gear")) {
            showToast("You do not have permission to access the GSPN Worker Queue.", "error");
            return;
        }
        const modal = document.getElementById("gspnWorkerModal");
        if (!modal) return;
        if (tab === "all" || tab === "mine") activeTab = tab;
        modal.classList.add("is-open");
        fetchWorkerState({ force: true });
        resetPollSchedule();
        renderModal();
    }

    function closeModal() {
        const modal = document.getElementById("gspnWorkerModal");
        if (modal) modal.classList.remove("is-open");
        resetPollSchedule();
    }

    // Shared API for gspn_sync.js and any future worker-powered buttons
    window.GspnWorkerUI = {
        WORKER_PERMISSION_ITEMS,
        getClient,
        getCurrentUsername,
        getCurrentRole,
        getDefaultForKey,
        canUseWorkerTask,
        applyWorkerTaskVisibility,
        getPermissionsMap: () => ({ ...workerPermsCache }),
        refreshPermissions: async () => {
            await fetchWorkerPermissions();
            window.dispatchEvent(new CustomEvent("gspn-worker-state-updated"));
        },
        getOnlineWorkersCount: () => workersCache.filter(isWorkerAlive).length,
        getJobs: () => jobsCache.slice(),
        getQueuePosition: (jobId) => {
            const queuedSorted = jobsCache
                .filter((j) => j.status === "queued")
                .sort((a, b) => (b.priority || 0) - (a.priority || 0) || new Date(a.created_at) - new Date(b.created_at));
            const idx = queuedSorted.findIndex((j) => String(j.id) === String(jobId));
            return idx === -1 ? null : idx + 1;
        },
        isJobInterrupted,
        refresh: fetchWorkerState,
        openModal,
        ensureFullJob,
        showToast,
        updateAllIndicators,
    };

    function init() {
        const btn = document.getElementById("btnGspnWorkerStatus");
        const closeBtn = document.getElementById("btnCloseGspnWorkerModal");
        const backdrop = document.getElementById("gspnWorkerModal");
        const tabAllBtn = document.getElementById("gspnTabAll");
        const tabMineBtn = document.getElementById("gspnTabMine");
        const bulkDelBtn = document.getElementById("btnDeleteMyCompletedTasks");

        if (btn) btn.addEventListener("click", () => openModal());
        if (bulkDelBtn) bulkDelBtn.addEventListener("click", () => deleteMyCompletedTasks(bulkDelBtn));
        if (closeBtn) closeBtn.addEventListener("click", closeModal);
        if (backdrop) {
            backdrop.addEventListener("click", (e) => {
                if (e.target === backdrop) closeModal();
            });
        }
        if (tabAllBtn) tabAllBtn.addEventListener("click", () => { activeTab = "all"; renderModal(); });
        if (tabMineBtn) tabMineBtn.addEventListener("click", () => { activeTab = "mine"; renderModal(); });
        const refreshBtn = document.getElementById("btnGspnWorkerRefresh");
        if (refreshBtn) refreshBtn.addEventListener("click", handleManualRefresh);
        ensureCountdownTimer();

        const checkLoginSessionChange = () => {
            const client = getClient();
            if (!client) return;
            const user = getCurrentUsername();
            const role = getCurrentRole();
            const key = user ? `${user.toLowerCase()}|${role.toLowerCase()}` : "";
            if (key === lastObservedUserKey) return;
            lastObservedUserKey = key;
            if (!user) {
                stopMonitoring();
            } else {
                startMonitoring();
            }
        };

        checkLoginSessionChange();
        if (!sessionWatchTimer) {
            sessionWatchTimer = setInterval(checkLoginSessionChange, 1500);
        }
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", init);
    } else {
        init();
    }
})();
