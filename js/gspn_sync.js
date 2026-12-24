// ============================================================================
// GSPN System "Sync" Request Modal
// Dispatches a fetch_and_collect job into public.gspn_jobs for ANY online worker.
// Mirrors the extension's Auto-Fetch collapsible docks (Branches, Statuses,
// Reasons per checked status, Warranty, Device Types incl. unknown, Date Range).
// ============================================================================

(function () {
    const BRANCHES = [
        { code: "0004969685", label: "Elibrahemia (Alexandria)", checked: true },
        { code: "0004969681", label: "Kafr El Dawar (Behera)", checked: false },
        { code: "0004969684", label: "Marsa Matrouh", checked: false },
        { code: "0004960219", label: "Khalafallah (Amreya)", checked: false },
    ];

    const STATUSES = [
        { value: "ALL", label: "- Pending (NOT include Repair Completed) -" },
        { value: "ST010", label: "ST010 Assigned to Service Center" },
        { value: "ST015", label: "ST015 Acknowledged (ASC)" },
        { value: "ST025", label: "ST025 Engineer Assigned" },
        { value: "ST030", label: "ST030 Pending" },
        { value: "ST035", label: "ST035 Repair Completed" },
    ];

    const REASONS_BY_STATUS = {
        ALL: [],
        ST010: [],
        ST015: [
            { value: "HA005", label: "Acknowledged (ASC)[HA005]" },
            { value: "HA006", label: "Request to Shipping company before repair[HA006]" },
            { value: "HA007", label: "Pending to pick from customer ( Customer Not available,Natural Disaster etc )[HA007]" },
            { value: "HA008", label: "Picked from customer[HA008]" },
            { value: "HA010", label: "Waiting for Product Receive[HA010]" },
            { value: "HA011", label: "Delivered to ASC[HA011]" },
            { value: "HA015", label: "Not available Eng'r Capa[HA015]" },
            { value: "HA021", label: "Customer contacted[HA021]" },
            { value: "HA022", label: "Customer contact not available (Voicemail created)[HA022]" },
            { value: "HA023", label: "Customer contact not available (No response)[HA023]" },
            { value: "HA024", label: "Customer contact not available (Wrong telephone number)[HA024]" },
            { value: "HAZ08", label: "Product received[HAZ08]" },
        ],
        ST025: [
            { value: "HE003", label: "Need to set Appointment Date[HE003]" },
            { value: "HE004", label: "Appointment Date is set[HE004]" },
            { value: "HE005", label: "Repair in progress[HE005]" },
            { value: "HE010", label: "Engineer Departure(PDA)[HE010]" },
            { value: "HE015", label: "Engineer Arrived(PDA)[HE015]" },
            { value: "HE017", label: "Parts ordered[HE017]" },
            { value: "HE020", label: "Assign to Eng'r after parts received[HE020]" },
            { value: "HE023", label: "Part Shipped[HE023]" },
            { value: "HE025", label: "Request to change Eng'r from customer[HE025]" },
            { value: "HE030", label: "Part Order Rejected, ASC to review[HE030]" },
            { value: "HE041", label: "Preferred date is after 7days from posting[HE041]" },
            { value: "HE042", label: "Request for Sr.Engineer visit[HE042]" },
            { value: "HEZ01", label: "Engineer assigned[HEZ01]" },
        ],
        ST030: [
            { value: "HP005", label: "Monitoring/Aging or Not reproduced[HP005]" },
            { value: "HP010", label: "Request Tech support (Technical problem)[HP010]" },
            { value: "HP015", label: "Re-scheduling by Eng'r or ASC[HP015]" },
            { value: "HP020", label: "Re-scheduling by Customer[HP020]" },
            { value: "HP023", label: "Re-scheduled due to Environment Problem[HP023]" },
            { value: "HP025", label: "Customer not available[HP025]" },
            { value: "HP030", label: "Waiting for confirmation from customer[HP030]" },
            { value: "HP035", label: "Waiting for confirmation from SAMSUNG[HP035]" },
            { value: "HP040", label: "Parts Back Ordered (Samsung)[HP040]" },
            { value: "HP041", label: "Parts Allocated (Samsung)[HP041]" },
            { value: "HP042", label: "Parts In Transit (Samsung)[HP042]" },
            { value: "HP043", label: "Parts Arrived but no G/R yet(ASC)[HP043]" },
            { value: "HP045", label: "Parts not available (ASC)[HP045]" },
            { value: "HP046", label: "Parts DNA/SNA (ASC)[HP046]" },
            { value: "HP050", label: "Credit Block[HP050]" },
            { value: "HP055", label: "Natural disaster[HP055]" },
            { value: "HP065", label: "Repair In Progress After Parts Receive[HP065]" },
            { value: "HP066", label: "Loaner set provide[HP066]" },
            { value: "HP080", label: "[OOW] Waiting for repair price confirmation[HP080]" },
            { value: "HP081", label: "[OOW] Repair price confirmed[HP081]" },
            { value: "HP082", label: "[OOW] Repair price declined[HP082]" },
            { value: "HP091", label: "Re-scheduling (due to Part ETA)[HP091]" },
            { value: "HP092", label: "Re-visit required (Additional Part)[HP092]" },
            { value: "HP093", label: "Re-visit required (Defective Part)[HP093]" },
            { value: "HP094", label: "Re-visit required (Wrong information)[HP094]" },
            { value: "HP095", label: "Waiting for warranty documents (POP/BOS)[HP095]" },
            { value: "HPZ21", label: "Ready for pickup from customer[HPZ21]" },
            { value: "HPZ22", label: "Transportation not available[HPZ22]" },
            { value: "HPZ26", label: "Checking customer info (address, telephone etc.)[HPZ26]" },
            { value: "HPZ38", label: "Waiting unit replace/refund/trade-in[HPZ38]" },
        ],
        ST035: [
            { value: "HL005", label: "Repair completed (Wait for delivery by ASC)[HL005]" },
            { value: "HL006", label: "Request to Shipping company after Repair[HL006]" },
            { value: "HL010", label: "Waiting for the customer to pick-up (Repair completed)[HL010]" },
            { value: "HL015", label: "Ship out repaired product[HL015]" },
            { value: "HL030", label: "MIF/Fenrir error[HL030]" },
            { value: "HL031", label: "m-GSPN error[HL031]" },
            { value: "HLZ11", label: "Contacted & confirmed[HLZ11]" },
            { value: "HLZ12", label: "Customer not contacted / unable to contact[HLZ12]" },
        ],
    };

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
        return String(val == null ? "" : val)
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;");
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
                const { data, error } = await client
                    .from("gspn_jobs")
                    .insert({
                        task_type: "collect_orders",
                        title: `Collect List (${customOrders.length} ${customOrders.length === 1 ? "order" : "orders"})`,
                        payload: {
                            orders: customOrders,
                            preferredBranch: branches[0],
                            sweepBranches: BRANCHES.map((b) => b.code),
                            autoSweep: true,
                            syncToSupabase: false,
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
                        syncToSupabase: false, // Always return to requester in My Tasks first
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
