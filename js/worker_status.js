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

    let workersCache = [];
    let jobsCache = [];
    let activeTab = "all"; // "all" | "mine"
    let realtimeChannel = null;
    let pollTimer = null;
    let subscribed = false;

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

    async function addJobResultToDatabase(job, btnEl) {
        const client = getClient();
        if (!client) return showToast("Database client not ready.", "error");
        const res = job && job.result ? job.result : {};
        const tsv = String(res.tsv_text || "").trim();
        if (!tsv) return showToast(`Job #${job.id} has no collected orders to import.`, "error");
        if (typeof Papa === "undefined" || !Array.isArray(window.IMPORT_COLUMNS)) {
            return showToast("Import parser not ready on this page.", "error");
        }

        if (btnEl) {
            btnEl.disabled = true;
            btnEl.textContent = "Saving...";
        }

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
            renderModal();
        } catch (err) {
            showToast(`Import failed: ${(err && err.message) || err}`, "error");
            if (btnEl) {
                btnEl.disabled = false;
                btnEl.textContent = "Add to Database";
            }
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
                const canAct = job.status === "completed" && hasTsv;
                const showDelete = canDeleteJob(job);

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
                            Type: <code>${escapeHtml(job.task_type)}</code> · Sent by: <strong>${escapeHtml(job.requested_by || "—")}</strong> · Sent at: ${escapeHtml(formatTime(job.created_at))}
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
                        ${(canAct || showDelete) ? `
                            <div class="gspn-job-actions">
                                ${canAct ? `<button type="button" class="gspn-action-btn" data-action="download-txt" data-job-id="${escapeHtml(job.id)}">Download .txt</button>` : ""}
                                ${canAct ? (res.db_saved
                                    ? `<span class="gspn-pill is-completed">Saved to DB</span>`
                                    : `<button type="button" class="gspn-action-btn is-primary" data-action="add-to-db" data-job-id="${escapeHtml(job.id)}">Add to Database</button>`
                                ) : ""}
                                ${canAct && typeof res.collected === "number" ? `<span class="gspn-meta">${res.collected} collected · ${res.skipped || 0} skipped</span>` : ""}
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

        jobsEl.querySelectorAll('[data-action="download-txt"]').forEach((btn) => {
            btn.addEventListener("click", () => {
                const job = jobsCache.find((j) => String(j.id) === String(btn.dataset.jobId));
                if (job) downloadTsvForJob(job);
            });
        });

        jobsEl.querySelectorAll('[data-action="add-to-db"]').forEach((btn) => {
            btn.addEventListener("click", () => {
                const job = jobsCache.find((j) => String(j.id) === String(btn.dataset.jobId));
                if (job) addJobResultToDatabase(job, btn);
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
            checkCompletedJobNotifications();

            const modal = document.getElementById("gspnWorkerModal");
            if (modal && modal.classList.contains("is-open")) {
                renderModal();
            }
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
                .subscribe();
        } catch {
            subscribed = false;
        }
    }

    function openModal(tab = null) {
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
        getClient,
        getCurrentUsername,
        getCurrentRole,
        getOnlineWorkersCount: () => workersCache.filter(isWorkerAlive).length,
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

        if (btn) btn.addEventListener("click", () => openModal());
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
