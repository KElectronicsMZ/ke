// ============================================================================
// GSPN Automation Workers & Queue Viewer + My Tasks Results
// - Syncs red/green animated gear state across EVERY [data-gspn-worker-indicator] button
// - Shows non-blocking toast banner when a job requested by the current user completes
// - Provides [All Tasks | My Tasks] switch inside #gspnWorkerModal
// - Completed jobs in My Tasks can Download .txt or Add to Database (direct protected upsert)
// ============================================================================

(function () {
    const WORKER_ONLINE_WINDOW_MS = 45 * 1000;
    const REFRESH_INTERVAL_MS = 15 * 1000;
    const NOTIFIED_KEY = "gspnNotifiedCompletedJobs";

    // Central extensible registry of every KE System UI area that sends tasks to a GSPN worker.
    // To add a future task area, simply append one entry here (no SQL migration needed).
    const WORKER_PERMISSION_ITEMS = [
        { key: "worker_gear", label: "Top-Left Worker Gear & Queue Modal", defaultAll: true },
        { key: "system_sync", label: "System Page — Sync Button", defaultAll: true },
        { key: "order_parts", label: "Order Modal — Get Parts & Pricing Dock", defaultAll: false },
    ];

    let workersCache = [];
    let jobsCache = [];
    let workerPermsCache = {}; // { "<role_lowercase>": { worker_gear: bool, system_sync: bool, order_parts: bool, ... } }
    const savingJobIds = new Set();
    const savingJobProgress = new Map();
    let activeTab = "all"; // "all" | "mine"
    let realtimeChannel = null;
    let pollTimer = null;
    let subscribed = false;

    function getDefaultForKey(key, roleLower = "") {
        if (roleLower.includes("admin")) return true;
        if (key === "order_parts") {
            return roleLower.includes("manager") || roleLower.includes("admin");
        }
        const item = WORKER_PERMISSION_ITEMS.find((p) => p.key === key);
        return item ? Boolean(item.defaultAll) : false;
    }

    function canUseWorkerTask(key) {
        const roleLower = getCurrentRole().toLowerCase().trim();
        if (roleLower.includes("admin")) return true;
        const rolePerms = workerPermsCache[roleLower];
        if (rolePerms && typeof rolePerms[key] === "boolean") {
            return rolePerms[key];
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
        return String(val == null ? "" : val)
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;");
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

    function isWorkerAlive(w) {
        if (!w || w.status === "offline" || !w.last_seen_at) return false;
        return Date.now() - new Date(w.last_seen_at).getTime() <= WORKER_ONLINE_WINDOW_MS;
    }

    function isJobInterrupted(job) {
        if (!job || job.status !== "running") return false;
        const beat = job.last_heartbeat_at || job.started_at || job.created_at;
        if (!beat) return false;
        return Date.now() - new Date(beat).getTime() > WORKER_ONLINE_WINDOW_MS;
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
        savingJobProgress.set(jobKey, "Preparing...");
        renderModal();

        try {
            const parsed = Papa.parse(tsv, { header: false, delimiter: "\t", skipEmptyLines: true });
            const data = Array.isArray(parsed.data) ? parsed.data : [];
            const soIdx = window.IMPORT_COLUMNS.indexOf("so");
            const incomingSOs = data
                .map((arr) => (soIdx !== -1 && arr[soIdx] ? String(arr[soIdx]).trim() : ""))
                .filter(Boolean);

            // Protect live fields (identical to Upload a .txt)
            let liveDbOrders = [];
            if (incomingSOs.length > 0 && typeof fetchAllRecords === "function") {
                liveDbOrders = await fetchAllRecords("orders", "so", incomingSOs);
            }

            const existingSet = new Set(liveDbOrders.map((o) => String(o.so)));
            const protectedFields = ["status", "rout", "assigned_tech", "carried_in_status", "img1", "calls", "location_link", "vid1", "arrived_at", "left_at"];

            let inserted = 0;
            let updated = 0;

            for (const rowArray of data) {
                const rowObj = {};
                rowArray.forEach((val, index) => {
                    const col = window.IMPORT_COLUMNS[index];
                    if (col && col !== "") {
                        let v = val ? String(val).trim() : "";
                        if (v.startsWith("'")) v = v.substring(1);
                        rowObj[col] = v;
                    }
                });
                if (!rowObj.so) continue;

                const liveMatch = liveDbOrders.find((o) => String(o.so) === String(rowObj.so)) || {};
                if (existingSet.has(String(rowObj.so))) {
                    protectedFields.forEach((f) => {
                        if (liveMatch[f] && String(liveMatch[f]).trim() !== "") {
                            rowObj[f] = liveMatch[f];
                        }
                    });
                    const { error } = await client.from("orders").update(rowObj).eq("so", rowObj.so);
                    if (error) throw error;
                    updated++;
                } else {
                    const { error } = await client.from("orders").upsert(rowObj, { onConflict: "so" });
                    if (error) throw error;
                    inserted++;
                }
            }

            // Mark db_saved inside job.result so user knows it was imported
            const updatedResult = { ...res, db_saved: true, db_saved_at: new Date().toISOString(), db_saved_by: getCurrentUsername(), db: { inserted, updated } };
            await client.from("gspn_jobs").update({ result: updatedResult }).eq("id", job.id);
            job.result = updatedResult;

            showToast(`Added Job #${job.id} to database: +${inserted} new, ${updated} updated.`, "success");
        } catch (err) {
            showToast(`Import failed: ${(err && err.message) || err}`, "error");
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

    function canCancelJob(job) {
        if (!job || job.status !== "queued") return false;
        return isMyJob(job);
    }

    async function cancelQueuedJob(job, btnEl) {
        const client = getClient();
        if (!client || !job) return;
        if (!isMyJob(job)) {
            showToast("You can only cancel your own queued tasks.", "error");
            return;
        }
        if (job.status !== "queued") {
            showToast("This task is no longer queued and cannot be cancelled.", "error");
            return;
        }
        const ok = confirm(`Cancel queued Task #${job.id} (${job.title || job.task_type})?`);
        if (!ok) return;

        if (btnEl) {
            btnEl.disabled = true;
            btnEl.textContent = "Cancelling...";
        }

        try {
            // Conditional update: only cancels if a worker has NOT already claimed it
            const { data, error } = await client
                .from("gspn_jobs")
                .update({
                    status: "cancelled",
                    current_checkpoint: `Cancelled by ${getCurrentUsername() || "user"}`,
                    finished_at: new Date().toISOString(),
                })
                .eq("id", job.id)
                .eq("status", "queued")
                .select("id");
            if (error) throw error;
            if (!data || data.length === 0) {
                showToast(`Too late — a worker has already started processing Task #${job.id}.`, "error");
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
                const count = job.result && typeof job.result.collected === "number" ? job.result.collected : "?";
                showToast(
                    `Task #${job.id} Ready — ${count} order(s) collected. Click to view in My Tasks.`,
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
                const canViewParts = job.status === "completed" && isPartsJob && (
                    (Array.isArray(res.parts) && res.parts.length > 0) ||
                    (res.status === "multiple_versions" && Array.isArray(res.versions) && res.versions.length > 0)
                );
                const canViewAlts = job.status === "completed" && isAltJob;
                const canAct = job.status === "completed" && hasTsv;
                const hasOrderSummary = job.status === "completed" && typeof res.collected === "number";
                const hasPartsSummary = job.status === "completed" && isPartsJob && typeof res.part_count === "number";
                const hasAltsSummary = job.status === "completed" && isAltJob && typeof res.count === "number";
                const isSaving = savingJobIds.has(String(job.id));
                const savingLabel = savingJobProgress.get(String(job.id)) || "Saving...";
                const showDelete = canDeleteJob(job) && !isSaving;
                const showCancel = canCancelJob(job);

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
                        </div>
                        <div class="gspn-progress-track">
                            <div class="gspn-progress-fill ${interrupted ? "is-interrupted" : ""}" style="width: ${pct}%;"></div>
                        </div>
                        <div class="gspn-meta">
                            <strong>${pct}%</strong> — ${escapeHtml(job.current_checkpoint || (job.status === "queued" ? "Waiting in queue..." : "—"))}
                        </div>
                        ${interrupted ? `<div class="gspn-interrupted-note">⚠ Worker stopped sending heartbeats mid-task. Last saved progress is ${pct}%.</div>` : ""}
                        ${job.error ? `<div class="gspn-interrupted-note">Error: ${escapeHtml(job.error)}</div>` : ""}
                        ${(canAct || canViewParts || canViewAlts || hasOrderSummary || hasPartsSummary || hasAltsSummary || showDelete || showCancel) ? `
                            <div class="gspn-job-actions">
                                ${canViewParts ? `<button type="button" class="gspn-action-btn is-primary" data-action="view-parts" data-job-id="${escapeHtml(job.id)}">${res.status === "multiple_versions" ? `Pick Version (${res.versions.length})` : `View Parts (${Array.isArray(res.parts) ? res.parts.length : 0})`}</button>` : ""}
                                ${canViewAlts ? `<button type="button" class="gspn-action-btn is-primary" data-action="view-alts" data-job-id="${escapeHtml(job.id)}">View Alternatives (${Array.isArray(res.alternatives) ? res.alternatives.length : 0})</button>` : ""}
                                ${canAct ? `<button type="button" class="gspn-action-btn" data-action="download-txt" data-job-id="${escapeHtml(job.id)}">Download .txt</button>` : ""}
                                ${canAct ? `<button type="button" class="gspn-action-btn" data-action="download-excel" data-job-id="${escapeHtml(job.id)}">Download Excel</button>` : ""}
                                ${canAct ? (res.db_saved
                                    ? `<span class="gspn-pill is-completed">Saved to DB</span>`
                                    : isSaving
                                    ? `<button type="button" class="gspn-action-btn is-primary is-saving" disabled><span class="gspn-btn-spinner" aria-hidden="true"></span><span>${escapeHtml(savingLabel)}</span></button>`
                                    : `<button type="button" class="gspn-action-btn is-primary" data-action="add-to-db" data-job-id="${escapeHtml(job.id)}">Add to Database</button>`
                                ) : ""}
                                ${hasOrderSummary ? `<span class="gspn-tag-orders ${res.collected > 0 ? "is-nonzero" : "is-zero"}">${res.collected} collected · ${res.skipped || 0} skipped</span>` : ""}
                                ${hasPartsSummary ? `<span class="gspn-tag-parts ${res.part_count > 0 ? "is-nonzero" : "is-zero"}">${res.part_count} part(s)</span>` : ""}
                                ${hasAltsSummary ? `<span class="gspn-tag-parts ${res.count > 0 ? "is-nonzero" : "is-zero"}">${res.count} alternative(s)</span>` : ""}
                                ${showCancel ? `<button type="button" class="gspn-action-btn is-danger" style="margin-left: auto;" data-action="cancel-job" data-job-id="${escapeHtml(job.id)}">Cancel Task</button>` : ""}
                                ${showDelete ? `<button type="button" class="gspn-action-btn is-danger" style="margin-left: auto;" data-action="delete-job" data-job-id="${escapeHtml(job.id)}">Delete</button>` : ""}
                            </div>
                        ` : ""}
                        ${cps.length > 0 ? `
                            <details>
                                <summary class="gspn-meta" style="cursor: pointer;">Checkpoints (${cps.length})</summary>
                                <ul class="gspn-checkpoints">
                                    ${cps.map((cp) => `<li><strong>${escapeHtml(cp.pct ?? "")}%</strong> — ${escapeHtml(cp.message || "")} <span style="opacity:0.65;">(${escapeHtml(formatTime(cp.at))})</span></li>`).join("")}
                                </ul>
                            </details>
                        ` : ""}
                    </div>
                `;
            })
            .join("");

        jobsEl.querySelectorAll('[data-action="view-parts"], [data-action="view-alts"]').forEach((btn) => {
            btn.addEventListener("click", () => {
                const job = jobsCache.find((j) => String(j.id) === String(btn.dataset.jobId));
                if (job && window.GspnPartsUI && typeof window.GspnPartsUI.openFromJob === "function") {
                    window.GspnPartsUI.openFromJob(job);
                } else {
                    showToast("Parts viewer module is still loading.", "info");
                }
            });
        });

        jobsEl.querySelectorAll('[data-action="download-txt"]').forEach((btn) => {
            btn.addEventListener("click", () => {
                const job = jobsCache.find((j) => String(j.id) === String(btn.dataset.jobId));
                if (job) downloadTsvForJob(job);
            });
        });

        jobsEl.querySelectorAll('[data-action="download-excel"]').forEach((btn) => {
            btn.addEventListener("click", () => {
                const job = jobsCache.find((j) => String(j.id) === String(btn.dataset.jobId));
                if (job) downloadExcelForJob(job);
            });
        });

        jobsEl.querySelectorAll('[data-action="add-to-db"]').forEach((btn) => {
            btn.addEventListener("click", () => {
                const job = jobsCache.find((j) => String(j.id) === String(btn.dataset.jobId));
                if (job) addJobResultToDatabase(job, btn);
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
    }

    async function fetchWorkerState() {
        const client = getClient();
        if (!client) return;

        try {
            const [wRes, jRes] = await Promise.all([
                client.from("gspn_workers").select("*").order("last_seen_at", { ascending: false }).limit(20),
                client.from("gspn_jobs").select("*").order("created_at", { ascending: false }).limit(40),
            ]);

            if (!wRes.error && Array.isArray(wRes.data)) workersCache = wRes.data;
            if (!jRes.error && Array.isArray(jRes.data)) jobsCache = jRes.data;

            updateAllIndicators();
            applyWorkerTaskVisibility();
            checkCompletedJobNotifications();

            const modal = document.getElementById("gspnWorkerModal");
            if (modal && modal.classList.contains("is-open")) {
                renderModal();
            }
            window.dispatchEvent(new CustomEvent("gspn-worker-state-updated"));
        } catch {
            // Silent fail until Supabase tables exist
        }
    }

    function ensureRealtime() {
        const client = getClient();
        if (!client || subscribed || typeof client.channel !== "function") return;
        subscribed = true;
        try {
            realtimeChannel = client
                .channel("gspn_worker_status_live")
                .on("postgres_changes", { event: "*", schema: "public", table: "gspn_workers" }, () => fetchWorkerState())
                .on("postgres_changes", { event: "*", schema: "public", table: "gspn_jobs" }, () => fetchWorkerState())
                .on("postgres_changes", { event: "*", schema: "public", table: "role_permissions" }, () => fetchWorkerPermissions().then(() => window.dispatchEvent(new CustomEvent("gspn-worker-state-updated"))))
                .subscribe();
        } catch {
            subscribed = false;
        }
    }

    function openModal(tab = null) {
        if (!canUseWorkerTask("worker_gear")) {
            showToast("You do not have permission to access the GSPN Worker Queue.", "error");
            return;
        }
        const modal = document.getElementById("gspnWorkerModal");
        if (!modal) return;
        if (tab === "all" || tab === "mine") activeTab = tab;
        modal.classList.add("is-open");
        fetchWorkerState();
        renderModal();
    }

    function closeModal() {
        const modal = document.getElementById("gspnWorkerModal");
        if (modal) modal.classList.remove("is-open");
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

        let tries = 0;
        const bootTimer = setInterval(() => {
            tries++;
            if (getClient()) {
                clearInterval(bootTimer);
                fetchWorkerPermissions();
                fetchWorkerState();
                ensureRealtime();
                if (pollTimer) clearInterval(pollTimer);
                pollTimer = setInterval(fetchWorkerState, REFRESH_INTERVAL_MS);
            } else if (tries >= 30) {
                clearInterval(bootTimer);
            }
        }, 500);
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", init);
    } else {
        init();
    }
})();
