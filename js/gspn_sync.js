// ============================================================================
// GSPN System "Sync" Request Modal
// Dispatches a fetch_and_collect job into public.gspn_jobs for ANY online worker.
// Mirrors the extension's Auto-Fetch collapsible docks (Branches, Statuses,
// Reasons per checked status, Warranty, Device Types incl. unknown, Date Range).
// ============================================================================

import { BRANCHES as SHARED_BRANCHES, BRANCH_LABELS } from "./shared_from_CollectorExtension/branches.js";
import { DEFAULT_STATUSES as STATUSES, DEFAULT_REASONS_BY_STATUS as REASONS_BY_STATUS } from "./shared_from_CollectorExtension/gspn_catalog.js";

(function () {
    const BRANCHES = [
        { code: SHARED_BRANCHES.ALEX, label: "Elibrahemia (Alexandria)", checked: true },
        { code: SHARED_BRANCHES.KAFR, label: `${BRANCH_LABELS[SHARED_BRANCHES.KAFR]} (Behera)`, checked: false },
        { code: SHARED_BRANCHES.MATROUH, label: BRANCH_LABELS[SHARED_BRANCHES.MATROUH], checked: false },
        { code: SHARED_BRANCHES.AMREYA, label: BRANCH_LABELS[SHARED_BRANCHES.AMREYA], checked: false },
    ];

    // Share single source of truth for Status -> Reason catalog (used by gspn_parts.js Request Parts)
    window.GSPN_CATALOG = { STATUSES, REASONS_BY_STATUS };

    const DEVICE_TYPES = [
        { value: "tv", label: "TV / Display" },
        { value: "fridge", label: "Refrigerator" },
        { value: "washer", label: "Washing Machine" },
        { value: "dryer", label: "Dryer" },
        { value: "ac", label: "Air Conditioner" },
        { value: "microwave", label: "Microwave / Oven" },
        { value: "dishwasher", label: "Dishwasher" },
        { value: "vacuum", label: "Vacuum Cleaner" },
        { value: "monitor", label: "Monitor" },
        { value: "audio", label: "Audio / Soundbar" },
        { value: "mobile", label: "Mobile / Tablet" },
        { value: "unknown", label: "Unknown" },
    ];

    const selectedStatuses = new Set(["ST030"]);
    const excludedReasonsByStatus = {};

    function escapeHtml(val) {
        return window.escapeHtml(val);
    }

    function renderBranches() {
        const el = document.getElementById("syncBranchesGrid");
        if (!el) return;
        el.innerHTML = BRANCHES.map(
            (b) => `<label><input type="checkbox" value="${b.code}" ${b.checked ? "checked" : ""} /> ${escapeHtml(b.label)}</label>`
        ).join("");
    }

    const PENDING_STATUS_CODES = ["ST010", "ST015", "ST025", "ST030"];

    function renderStatuses() {
        const el = document.getElementById("syncStatusList");
        if (!el) return;
        el.innerHTML = STATUSES.map(
            (s) => `<label><input type="checkbox" value="${s.value}" ${selectedStatuses.has(s.value) ? "checked" : ""} /> ${escapeHtml(s.label)}</label>`
        ).join("");
        el.querySelectorAll('input[type="checkbox"]').forEach((chk) => {
            chk.addEventListener("change", () => {
                const val = chk.value;
                if (val === "ALL") {
                    selectedStatuses.clear();
                    if (chk.checked) {
                        selectedStatuses.add("ALL");
                        PENDING_STATUS_CODES.forEach((c) => selectedStatuses.add(c));
                    }
                } else if (chk.checked) {
                    selectedStatuses.add(val);
                    if (val === "ST035") {
                        selectedStatuses.delete("ALL");
                    } else {
                        const allPendingChecked =
                            PENDING_STATUS_CODES.every((c) => selectedStatuses.has(c)) &&
                            !selectedStatuses.has("ST035");
                        if (allPendingChecked) selectedStatuses.add("ALL");
                    }
                } else {
                    selectedStatuses.delete(val);
                    selectedStatuses.delete("ALL");
                }
                renderStatuses();
                renderReasonGroups();
            });
        });
    }

    function renderReasonGroups() {
        const dock = document.getElementById("syncReasonsDock");
        const titleEl = document.getElementById("syncReasonsTitle");
        const wrap = document.getElementById("syncReasonGroups");
        if (!dock || !wrap) return;

        const chosen = Array.from(selectedStatuses);
        if (chosen.length === 0) {
            dock.style.display = "none";
            wrap.innerHTML = "";
            return;
        }
        dock.style.display = "";

        let totalAll = 0;
        let totalChecked = 0;
        wrap.innerHTML = "";

        chosen.forEach((code) => {
            const st = STATUSES.find((s) => s.value === code);
            const reasons = REASONS_BY_STATUS[code] || [];
            if (!excludedReasonsByStatus[code]) excludedReasonsByStatus[code] = new Set();
            const excl = excludedReasonsByStatus[code];

            const checkedCount = reasons.filter((r) => !excl.has(r.value)).length;
            totalAll += reasons.length;
            totalChecked += checkedCount;

            const details = document.createElement("details");
            details.className = "gspn-sync-reason-group";
            details.innerHTML = `
                <summary>
                    <span>${escapeHtml(st ? st.label : code)}</span>
                    <span class="gspn-meta">${reasons.length === 0 ? "all" : `${checkedCount}/${reasons.length}`}</span>
                </summary>
                <div class="gspn-sync-reason-list"></div>
            `;
            const listEl = details.querySelector(".gspn-sync-reason-list");
            if (reasons.length === 0) {
                listEl.innerHTML = `<span class="gspn-meta">No sub-reasons for this status (all included).</span>`;
            } else {
                const ctrl = document.createElement("div");
                ctrl.style.cssText = "display:flex; gap:8px; margin-bottom:3px;";
                ctrl.innerHTML = `<button type="button" class="gspn-sync-mini-link" data-act="all">All</button><button type="button" class="gspn-sync-mini-link" data-act="none">None</button>`;
                ctrl.querySelector('[data-act="all"]').addEventListener("click", (e) => {
                    e.preventDefault();
                    excludedReasonsByStatus[code] = new Set();
                    renderReasonGroups();
                });
                ctrl.querySelector('[data-act="none"]').addEventListener("click", (e) => {
                    e.preventDefault();
                    excludedReasonsByStatus[code] = new Set(reasons.map((r) => r.value));
                    renderReasonGroups();
                });
                listEl.appendChild(ctrl);

                reasons.forEach((r) => {
                    const lbl = document.createElement("label");
                    const isChecked = !excl.has(r.value);
                    lbl.innerHTML = `<input type="checkbox" value="${escapeHtml(r.value)}" ${isChecked ? "checked" : ""} /> <span>${escapeHtml(r.label)}</span>`;
                    lbl.querySelector("input").addEventListener("change", (e) => {
                        if (e.target.checked) excl.delete(r.value);
                        else excl.add(r.value);
                        renderReasonGroups();
                    });
                    listEl.appendChild(lbl);
                });
            }
            wrap.appendChild(details);
        });

        if (titleEl) {
            titleEl.textContent = totalAll > 0 ? `Reasons (${totalChecked}/${totalAll})` : "Reasons (all included)";
        }
    }

    function renderDeviceTypes() {
        const el = document.getElementById("syncDevicesGrid");
        if (!el) return;
        el.innerHTML = DEVICE_TYPES.map(
            (d) => `<label><input type="checkbox" value="${d.value}" checked /> ${escapeHtml(d.label)}</label>`
        ).join("");
        el.querySelectorAll("input").forEach((chk) => {
            chk.addEventListener("change", updateDockSummaries);
        });
    }

    function parseOrderListInput() {
        const raw = document.getElementById("syncOrderListInput")?.value || "";
        const seen = new Set();
        const out = [];
        raw.split(/[\s,;]+/)
            .map((s) => s.trim())
            .filter(Boolean)
            .forEach((so) => {
                if (!seen.has(so)) {
                    seen.add(so);
                    out.push(so);
                }
            });
        return out;
    }

    function updateDockSummaries() {
        const wTitle = document.getElementById("syncWarrantyTitle");
        const wAll = document.querySelectorAll('#syncWarrantyGrid input[type="checkbox"]');
        const wChk = document.querySelectorAll('#syncWarrantyGrid input[type="checkbox"]:checked');
        if (wTitle) wTitle.textContent = `Warranty Status (${wChk.length}/${wAll.length})`;

        const dTitle = document.getElementById("syncDevicesTitle");
        const dAll = document.querySelectorAll('#syncDevicesGrid input[type="checkbox"]');
        const dChk = document.querySelectorAll('#syncDevicesGrid input[type="checkbox"]:checked');
        if (dTitle) dTitle.textContent = `Device Types (${dChk.length}/${dAll.length})`;

        const lTitle = document.getElementById("syncOrderListTitle");
        if (lTitle) {
            const count = parseOrderListInput().length;
            lTitle.textContent = `Collect a List (${count} ${count === 1 ? "order" : "orders"})`;
        }
    }

    function openSyncModal() {
        const modal = document.getElementById("gspnSyncModal");
        if (!modal) return;
        modal.classList.add("is-open");
        if (window.GspnWorkerUI) window.GspnWorkerUI.updateAllIndicators();
    }

    function closeSyncModal() {
        const modal = document.getElementById("gspnSyncModal");
        if (modal) modal.classList.remove("is-open");
    }

    async function submitSyncRequest() {
        const api = window.GspnWorkerUI;
        if (api && typeof api.canUseWorkerTask === "function" && !api.canUseWorkerTask("system_sync")) {
            alert("You do not have permission to send Sync jobs.");
            return;
        }
        const client = api ? api.getClient() : null;
        if (!client) {
            alert("Database connection is not ready yet.");
            return;
        }

        const branches = Array.from(document.querySelectorAll('#syncBranchesGrid input[type="checkbox"]:checked')).map((i) => i.value);
        if (branches.length === 0) {
            alert("Please select at least one branch.");
            return;
        }

        const customOrders = parseOrderListInput();
        if (customOrders.length > 0) {
            const sendBtn = document.getElementById("btnSubmitSyncJob");
            if (sendBtn) {
                sendBtn.disabled = true;
                sendBtn.textContent = "Queueing...";
            }
            try {
                // Look up saved branches for specific SOs so the extension searches each order's exact branch first
                const branchBySo = {};
                if (typeof window.resolveGspnBranchCode === "function") {
                    for (let i = 0; i < customOrders.length; i += 100) {
                        const chunk = customOrders.slice(i, i + 100);
                        const { data: branchRows } = await client
                            .from("orders")
                            .select("so, branch")
                            .in("so", chunk);
                        (branchRows || []).forEach((r) => {
                            const code = window.resolveGspnBranchCode(r.branch);
                            if (code) branchBySo[String(r.so)] = code;
                        });
                    }
                }
                const orderPayloadItems = customOrders.map((so) =>
                    branchBySo[so] ? { so, preferredBranch: branchBySo[so] } : so
                );
                const firstKnownBranch = customOrders.map((so) => branchBySo[so]).find(Boolean) || branches[0];

                const { data, error } = await client
                    .from("gspn_jobs")
                    .insert({
                        task_type: "collect_orders",
                        title: `Collect List (${customOrders.length} ${customOrders.length === 1 ? "order" : "orders"})`,
                        payload: {
                            orders: orderPayloadItems,
                            preferredBranch: firstKnownBranch,
                            sweepBranches: BRANCHES.map((b) => b.code),
                            autoSweep: true,
                            syncToSupabase: true,
                        },
                        status: "queued",
                        priority: 0,
                        requested_by: api.getCurrentUsername() || "unknown",
                        requested_by_role: api.getCurrentRole() || "",
                        current_checkpoint: "Waiting in queue...",
                    })
                    .select("id")
                    .single();

                if (error) throw error;

                closeSyncModal();
                api.showToast(
                    `Collect List #${data.id} queued (${customOrders.length} order(s))! We'll notify you when it finishes.`,
                    "info",
                    () => api.openModal("mine")
                );
                api.refresh();
            } catch (err) {
                alert(`Could not queue collect list task: ${(err && err.message) || err}`);
            } finally {
                if (sendBtn) {
                    sendBtn.disabled = false;
                    sendBtn.textContent = "Start Sync";
                }
            }
            return;
        }

        const hasExcludedPendingReason = PENDING_STATUS_CODES.some(
            (c) => excludedReasonsByStatus[c] && excludedReasonsByStatus[c].size > 0
        );
        const statuses = selectedStatuses.has("ALL") && !selectedStatuses.has("ST035")
            ? hasExcludedPendingReason
                ? [...PENDING_STATUS_CODES]
                : ["ALL"]
            : Array.from(selectedStatuses);
        if (statuses.length === 0) {
            alert("Please select at least one status.");
            return;
        }

        const warrantyFilter = Array.from(document.querySelectorAll('#syncWarrantyGrid input[type="checkbox"]:checked')).map((i) => i.value);
        if (warrantyFilter.length === 0) {
            alert("Please select at least one warranty status.");
            return;
        }

        const deviceTypes = Array.from(document.querySelectorAll('#syncDevicesGrid input[type="checkbox"]:checked')).map((i) => i.value);
        if (deviceTypes.length === 0) {
            alert("Please select at least one device type.");
            return;
        }

        const excludedReasonsPlain = {};
        statuses.forEach((code) => {
            const s = excludedReasonsByStatus[code];
            if (s && s.size > 0) excludedReasonsPlain[code] = Array.from(s);
        });

        const dateEnabled = Boolean(document.getElementById("syncEnableDateFilter")?.checked);
        const dateFilter = dateEnabled
            ? {
                  enabled: true,
                  field: document.getElementById("syncDateField")?.value || "appDate",
                  from: document.getElementById("syncDateFrom")?.value || "",
                  to: document.getElementById("syncDateTo")?.value || "",
                  includeBlank: Boolean(document.getElementById("syncIncludeBlankDate")?.checked),
              }
            : { enabled: false };

        const branchNames = branches
            .map((c) => {
                const f = BRANCHES.find((b) => b.code === c);
                return f ? f.label.split(" ")[0] : c;
            })
            .join(", ");

        const sendBtn = document.getElementById("btnSubmitSyncJob");
        if (sendBtn) {
            sendBtn.disabled = true;
            sendBtn.textContent = "Queueing...";
        }

        try {
            const { data, error } = await client
                .from("gspn_jobs")
                .insert({
                    task_type: "fetch_and_collect",
                    title: `Sync: ${branchNames} (${statuses.join(", ")})`,
                    payload: {
                        branches,
                        statuses,
                        excludedReasonsByStatus: excludedReasonsPlain,
                        warrantyFilter,
                        deviceTypes,
                        dateFilter,
                        syncToSupabase: true, // Auto-save collected orders to Supabase with 10-field protection
                    },
                    status: "queued",
                    priority: 0,
                    requested_by: api.getCurrentUsername() || "unknown",
                    requested_by_role: api.getCurrentRole() || "",
                    current_checkpoint: "Waiting in queue...",
                })
                .select("id")
                .single();

            if (error) throw error;

            closeSyncModal();
            api.showToast(
                `Sync #${data.id} queued! You can keep working — we'll notify you when it finishes.`,
                "info",
                () => api.openModal("mine")
            );
            api.refresh();
        } catch (err) {
            alert(`Could not queue sync task: ${(err && err.message) || err}`);
        } finally {
            if (sendBtn) {
                sendBtn.disabled = false;
                sendBtn.textContent = "Start Sync";
            }
        }
    }

    function init() {
        const openBtn = document.getElementById("btnGspnSync");
        const closeBtn = document.getElementById("btnCloseGspnSyncModal");
        const cancelBtn = document.getElementById("btnCancelGspnSync");
        const sendBtn = document.getElementById("btnSubmitSyncJob");
        const backdrop = document.getElementById("gspnSyncModal");

        if (!openBtn) return;

        renderBranches();
        renderStatuses();
        renderReasonGroups();
        renderDeviceTypes();
        updateDockSummaries();

        openBtn.addEventListener("click", () => {
            if (window.GspnWorkerUI && typeof window.GspnWorkerUI.canUseWorkerTask === "function" && !window.GspnWorkerUI.canUseWorkerTask("system_sync")) {
                alert("You do not have permission to send Sync jobs.");
                return;
            }
            openSyncModal();
        });
        if (closeBtn) closeBtn.addEventListener("click", closeSyncModal);
        if (cancelBtn) cancelBtn.addEventListener("click", closeSyncModal);
        if (sendBtn) sendBtn.addEventListener("click", submitSyncRequest);
        if (backdrop) {
            backdrop.addEventListener("click", (e) => {
                if (e.target === backdrop) closeSyncModal();
            });
        }

        document.getElementById("syncStatusAll")?.addEventListener("click", () => {
            STATUSES.forEach((s) => selectedStatuses.add(s.value));
            renderStatuses();
            renderReasonGroups();
        });
        document.getElementById("syncStatusNone")?.addEventListener("click", () => {
            selectedStatuses.clear();
            renderStatuses();
            renderReasonGroups();
        });

        document.getElementById("syncWtyAll")?.addEventListener("click", (e) => {
            e.preventDefault();
            document.querySelectorAll('#syncWarrantyGrid input[type="checkbox"]').forEach((c) => (c.checked = true));
            updateDockSummaries();
        });
        document.getElementById("syncWtyNone")?.addEventListener("click", (e) => {
            e.preventDefault();
            document.querySelectorAll('#syncWarrantyGrid input[type="checkbox"]').forEach((c) => (c.checked = false));
            updateDockSummaries();
        });
        document.querySelectorAll('#syncWarrantyGrid input[type="checkbox"]').forEach((c) => {
            c.addEventListener("change", updateDockSummaries);
        });

        document.getElementById("syncDevAll")?.addEventListener("click", (e) => {
            e.preventDefault();
            document.querySelectorAll('#syncDevicesGrid input[type="checkbox"]').forEach((c) => (c.checked = true));
            updateDockSummaries();
        });
        document.getElementById("syncDevNone")?.addEventListener("click", (e) => {
            e.preventDefault();
            document.querySelectorAll('#syncDevicesGrid input[type="checkbox"]').forEach((c) => (c.checked = false));
            updateDockSummaries();
        });

        document.getElementById("syncEnableDateFilter")?.addEventListener("change", (e) => {
            const wrap = document.getElementById("syncDateWrap");
            if (wrap) wrap.style.display = e.target.checked ? "flex" : "none";
        });

        document.getElementById("syncOrderListInput")?.addEventListener("input", updateDockSummaries);
        document.getElementById("syncOrderListClear")?.addEventListener("click", (e) => {
            e.preventDefault();
            const inp = document.getElementById("syncOrderListInput");
            if (inp) inp.value = "";
            updateDockSummaries();
        });
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", init);
    } else {
        init();
    }
})();
