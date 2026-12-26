// ============================================================================
// KE System — GSPN Expandable Parts Dock & Mobile-First Parts Viewer Modal
// - Loaded as <script type="module"> so it directly imports the extension's
//   shared pure ES modules (pricing_equations.js, part_keywords.js)
// - Manager & Admin only; gated by live [data-gspn-worker-indicator] gear state
// - Queues `get_part_data` and `get_part_alternatives` in `public.gspn_jobs`
// ============================================================================

import {
    TV_ITEM_TYPES,
    TV_REGIONS,
    HA_CATEGORIES,
    HA_ITEM_TYPES,
    HA_TIER_NOTES,
    parseUnitPrice,
    parseTvSizeFromModel,
    decodeSamsungModel,
    guessTvItemType,
    guessHaItemType,
    calculateTvQuote,
    calculateHaQuote,
} from "./shared_from_CollectorExtension/pricing_equations.js";
import { matchPartTechKeywords, refineMainboardKeywords } from "./shared_from_CollectorExtension/part_keywords.js";

const GEAR_SVG = `
    <span class="gspn-auto-icon" aria-hidden="true">
        <svg viewBox="0 0 24 24">
            <circle class="gspn-orbit" cx="12" cy="12" r="9.5" stroke-dasharray="3 3"/>
            <g class="gspn-gear">
                <path d="M12 6.5v1.6M12 15.9v1.6M6.5 12h1.6M15.9 12h1.6M8.1 8.1l1.1 1.1M14.8 14.8l1.1 1.1M15.9 8.1l-1.1 1.1M9.2 14.8l-1.1 1.1"/>
                <circle cx="12" cy="12" r="3.6"/>
            </g>
        </svg>
    </span>
`;

let PARTS_PAGE_SIZE = 50;

const partsUIState = {
    dockTicket: null,
    dockExpanded: false,
    dockAllVersions: false,
    dockKeywords: "",
    modalJobId: null,
    modalSo: "",
    modalModel: "",
    modalVersions: [],
    modalPendingVersions: [],
    allRows: [],
    filteredRows: [],
    page: 0,
    keywords: "",
    colFilters: {},
    viewMode: window.innerWidth <= 760 ? "cards" : "table",
    altJobId: null,
    altPartNo: "",
    altInfo: null,
    altRows: [],
    calcParts: [],
    calcSize: "",
    calcRegion: "SAMSUNG LIST",
    breakdownOpen: false,
    lastQuote: null,
    reqParts: [],
    reqStatus: "ST030",
    reqReason: "HP045",
    reqStatusComment: "",
    reqStatusCommentDirty: false,
    reqRepairDesc: "",
    reqRepairDescDirty: false,
};

const el = (id) => document.getElementById(id);

function escapeHtml(val) {
    return String(val == null ? "" : val)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
}

function formatMoney(n) {
    return Number(n || 0).toLocaleString("en-US", { maximumFractionDigits: 2 });
}

function getWorkerUI() {
    return window.GspnWorkerUI || null;
}

function getClient() {
    return getWorkerUI()?.getClient?.() || window.supabaseClient || null;
}

function getCurrentRole() {
    const fromWorker = getWorkerUI()?.getCurrentRole?.();
    if (fromWorker) return String(fromWorker).toLowerCase();
    return String(window.currentUser?.role || "").toLowerCase();
}

function getCurrentUsername() {
    const fromWorker = getWorkerUI()?.getCurrentUsername?.();
    if (fromWorker) return String(fromWorker);
    return String(window.currentUser?.username || "unknown");
}

function isManagerOrAdmin() {
    const workerUI = getWorkerUI();
    if (workerUI && typeof workerUI.canUseWorkerTask === "function") {
        return workerUI.canUseWorkerTask("order_parts");
    }
    const role = getCurrentRole();
    return role.includes("manager") || role.includes("admin");
}

function isWorkerOnline() {
    return (getWorkerUI()?.getOnlineWorkersCount?.() || 0) > 0;
}

function toast(msg, variant = "info") {
    if (getWorkerUI()?.showToast) getWorkerUI().showToast(msg, variant);
    else alert(msg);
}

function parseKeywords(raw) {
    return String(raw || "")
        .split(/[,;\n]+/)
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
}

function isUsableModel(rawModel) {
    const m = String(rawModel || "").trim().toUpperCase();
    if (!m || m === "UNKNOWN" || m === "N/A" || m === "-" || m === "NONE") return false;
    // Strip leading "UNKNOWN " placeholder prefixes like "UNKNOWN VDE_LED"
    if (m.startsWith("UNKNOWN")) return false;
    return true;
}

function isHaCategory(cat) {
    return HA_CATEGORIES.includes(String(cat || "").toUpperCase());
}

function getItemTypesForCategory(cat) {
    const c = String(cat || "").toUpperCase();
    if (isHaCategory(c)) return HA_ITEM_TYPES[c] || ["NON"];
    return TV_ITEM_TYPES;
}

function getTechKeywordForRow(row, modelOverride = "") {
    if (!row) return "";
    const cat = decodeSamsungModel(row.model || modelOverride || partsUIState.modalModel || "").category;
    const hit = matchPartTechKeywords(row, cat);
    return hit.primary ? hit.primary.techTerm : "";
}

function getJobsForSo(so) {
    const target = String(so || "").trim();
    if (!target) return [];
    const jobs = getWorkerUI()?.getJobs?.() || [];
    return jobs
        .filter((j) => j.task_type === "get_part_data" && String(j.payload?.so || j.result?.so || "").trim() === target)
        .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
}

function getAltJobsForPart(partNo) {
    const target = String(partNo || "").trim().toUpperCase();
    if (!target) return [];
    const jobs = getWorkerUI()?.getJobs?.() || [];
    return jobs
        .filter((j) => j.task_type === "get_part_alternatives" && String(j.payload?.partNo || j.result?.partNo || "").trim().toUpperCase() === target)
        .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
}

async function queuePartsJob(payload, title) {
    const client = getClient();
    if (!client) {
        toast("Database client not ready.", "error");
        return null;
    }
    if (!isManagerOrAdmin()) {
        toast("You do not have permission to request parts from GSPN workers.", "error");
        return null;
    }
    if (!isWorkerOnline()) {
        toast("No GSPN worker is online right now. Turn on Worker Mode in the extension first.", "error");
        return null;
    }

    const row = {
        task_type: "get_part_data",
        title: title || `Get Parts: SO ${payload.so}`,
        payload,
        status: "queued",
        priority: 5,
        requested_by: getCurrentUsername(),
        requested_by_role: getCurrentRole() || "manager",
        progress_percent: 0,
        current_checkpoint: "Waiting in queue...",
    };

    const { data, error } = await client.from("gspn_jobs").insert(row).select("*").single();
    if (error) {
        toast(`Failed to queue parts job: ${error.message}`, "error");
        return null;
    }

    toast(`Queued parts lookup for SO ${payload.so} (Job #${data.id})`, "success");
    await getWorkerUI()?.refresh?.();
    return data;
}

async function queueAltJob(partNo, so, model) {
    const client = getClient();
    if (!client) {
        toast("Database client not ready.", "error");
        return null;
    }
    if (!isWorkerOnline()) {
        toast("No GSPN worker is online right now.", "error");
        return null;
    }

    const cleanPn = String(partNo || "").trim().toUpperCase();
    const row = {
        task_type: "get_part_alternatives",
        title: `Alternatives: ${cleanPn}${so ? ` (SO ${so})` : ""}`,
        payload: { partNo: cleanPn, so: so || "", model: model || "" },
        status: "queued",
        priority: 6,
        requested_by: getCurrentUsername(),
        requested_by_role: getCurrentRole() || "manager",
        progress_percent: 0,
        current_checkpoint: "Waiting in queue...",
    };

    const { data, error } = await client.from("gspn_jobs").insert(row).select("*").single();
    if (error) {
        toast(`Failed to queue alternatives lookup: ${error.message}`, "error");
        return null;
    }

    partsUIState.altJobId = data.id;
    toast(`Queued alternatives lookup for ${cleanPn} (Job #${data.id})`, "success");
    await getWorkerUI()?.refresh?.();
    return data;
}

let dockCacheState = {
    so: "",
    model: "",
    loading: false,
    rows: [],
    versionMatched: false,
    matchedVersions: [],
    lastSyncedAt: null,
};

function formatCacheAge(isoStr) {
    if (!isoStr) return "";
    const diffMs = Date.now() - new Date(isoStr).getTime();
    if (isNaN(diffMs) || diffMs < 0) return "just now";
    const hrs = Math.floor(diffMs / (1000 * 60 * 60));
    if (hrs < 1) return "just now";
    if (hrs < 24) return `${hrs}h ago`;
    return `${Math.floor(hrs / 24)}d ago`;
}

async function loadCachedPartsForTicket(ticket) {
    const so = String(ticket?.so || "").trim();
    const cleanModel = String(ticket?.model || "").trim().toUpperCase().split(/\s+/)[0];
    if (!so || !isUsableModel(cleanModel) || !window.supabaseClient) {
        dockCacheState = { so, model: cleanModel, loading: false, rows: [], versionMatched: false, matchedVersions: [], lastSyncedAt: null };
        return;
    }

    dockCacheState = { so, model: cleanModel, loading: true, rows: [], versionMatched: false, matchedVersions: [], lastSyncedAt: null };
    renderDock();

    try {
        const { data, error } = await window.supabaseClient
            .from("inventory_catalog")
            .select("part_name,tech_keyword,description,location,status,qty,unit_price,price_history,stock_availability,valid_from,valid_to,alternatives,models,last_synced_at")
            .contains("models", { [cleanModel]: [] });

        if (error || !Array.isArray(data) || data.length === 0) {
            if (dockCacheState.so === so) {
                dockCacheState = { so, model: cleanModel, loading: false, rows: [], versionMatched: false, matchedVersions: [], lastSyncedAt: null };
                renderDock();
            }
            return;
        }

        const rawOrderVer = String(ticket?.model_version || "").trim().toUpperCase();
        const paddedOrderVer = /^\d{1,3}$/.test(rawOrderVer) ? rawOrderVer.padStart(4, "0") : "";
        const wantExact = Boolean(rawOrderVer);

        const matchedExact = [];
        const allForModel = [];
        let latestSyncTs = 0;

        for (const item of data) {
            const verArr = Array.isArray(item.models?.[cleanModel]) ? item.models[cleanModel].map((v) => String(v || "").toUpperCase()) : [];
            const syncTs = item.last_synced_at ? new Date(item.last_synced_at).getTime() : 0;
            if (syncTs > latestSyncTs) latestSyncTs = syncTs;

            const hist = Array.isArray(item.price_history) ? item.price_history : [];
            let priceDisplay = item.unit_price != null ? String(item.unit_price) : "";
            if (hist.length >= 2 && item.unit_price != null) {
                const prev = Number(hist[hist.length - 2]?.price);
                const cur = Number(item.unit_price);
                if (!isNaN(prev) && !isNaN(cur) && prev > 0 && Math.abs(cur - prev) > 0.009) {
                    const arrow = cur > prev ? "▲" : "▼";
                    priceDisplay = `${cur} ${arrow}`;
                }
            }

            const mapped = {
                so,
                model: cleanModel,
                version: verArr.join(", "),
                no: "",
                partNo: item.part_name || "",
                techKeyword: item.tech_keyword || "",
                description: item.description || "",
                location: item.location || "",
                status: item.status || "",
                quantity: item.qty || "",
                validFrom: item.valid_from || "",
                validTo: item.valid_to || "",
                unitPrice: priceDisplay,
                stockAvailability: item.stock_availability || "",
                ppl: "",
                icPrice: "",
                alternatives: Array.isArray(item.alternatives) ? item.alternatives : [],
                alternativesChecked: Array.isArray(item.alternatives) && item.alternatives.length > 0,
                priceHistory: hist,
                fromCatalogCache: true,
            };

            allForModel.push(mapped);
            if (wantExact && (verArr.includes(rawOrderVer) || (paddedOrderVer && verArr.includes(paddedOrderVer)))) {
                matchedExact.push(mapped);
            }
        }

        const chosen = matchedExact.length > 0 ? matchedExact : allForModel;
        const verSet = new Set();
        chosen.forEach((r) => String(r.version || "").split(",").forEach((v) => { const t = v.trim(); if (t) verSet.add(t); }));

        if (dockCacheState.so === so) {
            dockCacheState = {
                so,
                model: cleanModel,
                loading: false,
                rows: chosen,
                versionMatched: matchedExact.length > 0,
                matchedVersions: Array.from(verSet),
                lastSyncedAt: latestSyncTs ? new Date(latestSyncTs).toISOString() : null,
            };
            renderDock();
        }
    } catch {
        if (dockCacheState.so === so) {
            dockCacheState = { so, model: cleanModel, loading: false, rows: [], versionMatched: false, matchedVersions: [], lastSyncedAt: null };
            renderDock();
        }
    }
}

function openFromCatalogCache() {
    if (!dockCacheState.rows || dockCacheState.rows.length === 0) return;
    partsUIState.modalJobId = null;
    partsUIState.modalSo = dockCacheState.so;
    partsUIState.modalModel = dockCacheState.model;
    partsUIState.modalVersions = Array.isArray(dockCacheState.matchedVersions) ? [...dockCacheState.matchedVersions] : [];
    partsUIState.modalPendingVersions = [];
    partsUIState.allRows = dockCacheState.rows.map((r) => ({ ...r }));
    partsUIState.keywords = partsUIState.dockKeywords || "";
    partsUIState.colFilters = {};
    partsUIState.altPartNo = "";
    partsUIState.altJobId = null;
    partsUIState.calcParts = [];
    partsUIState.calcSize = "";
    partsUIState.breakdownOpen = false;
    partsUIState.reqParts = [];
    partsUIState.reqStatus = "ST030";
    partsUIState.reqReason = "HP045";
    partsUIState.reqStatusComment = "";
    partsUIState.reqStatusCommentDirty = false;
    partsUIState.reqRepairDesc = "";
    partsUIState.reqRepairDescDirty = false;

    const decoded = decodeSamsungModel(partsUIState.modalModel || "");
    const titleEl = el("gspnPartsModalTitle");
    if (titleEl) {
        titleEl.textContent = `Cached Parts — SO ${partsUIState.modalSo || "—"} (${dockCacheState.model}${dockCacheState.lastSyncedAt ? ` · ${formatCacheAge(dockCacheState.lastSyncedAt)}` : ""})`;
    }
    const badgeEl = el("gspnPartsDeviceBadge");
    if (badgeEl) {
        const text = [decoded.label, decoded.subType, decoded.sizeLabel].filter(Boolean).join(" • ");
        badgeEl.textContent = text;
        badgeEl.style.display = text && decoded.category !== "UNKNOWN" ? "inline-flex" : "none";
    }
    const kwInp = el("gspnPartsKeywordFilter");
    if (kwInp) kwInp.value = partsUIState.keywords;

    updateViewModeBtns();
    renderPartsModalCalculator();
    renderRequestBox();
    renderAltBox();
    renderPartsList();
    const modal = el("gspnPartsModal");
    if (modal) modal.classList.add("is-open");
}

// ============================================================================
// Expandable Parts Dock (inside #detailsModal)
// ============================================================================
function renderDock() {
    const mount = el("gspnPartsDockMount");
    if (!mount) return;

    if (!isManagerOrAdmin() || !partsUIState.dockTicket) {
        mount.innerHTML = "";
        mount.style.display = "none";
        return;
    }

    mount.style.display = "block";
    const ticket = partsUIState.dockTicket;
    const so = String(ticket.so || "").trim();
    const modelUsable = isUsableModel(ticket.model);
    const soJobs = getJobsForSo(so);
    const activeJob = soJobs.find((j) => j.status === "queued" || j.status === "running") || null;
    const latestCompleted = soJobs.find((j) => j.status === "completed") || null;
    const latestFailed = !activeJob && !latestCompleted ? soJobs.find((j) => j.status === "failed") : null;
    const online = isWorkerOnline();
    const indicatorClass = online ? "is-online" : "is-offline";

    const hasCachedParts = dockCacheState.so === so && Array.isArray(dockCacheState.rows) && dockCacheState.rows.length > 0;
    const cachedBtnVerLabel = (() => {
        if (!hasCachedParts) return "";
        if (dockCacheState.versionMatched && ticket.model_version) return ` · v${escapeHtml(ticket.model_version)}`;
        const vers = Array.isArray(dockCacheState.matchedVersions) ? dockCacheState.matchedVersions : [];
        if (vers.length === 0) return "";
        if (vers.length <= 2) return ` · ${vers.map((v) => escapeHtml(v)).join(", ")}`;
        return ` · ${vers.length}v`;
    })();
    let statusHtml = "";
    if (!modelUsable) {
        statusHtml += `<div class="gspn-parts-status is-warn">Model is <strong>${escapeHtml(ticket.model || "EMPTY")}</strong> — parts lookup is disabled until this order has a valid Samsung model code.</div>`;
    }
    if (!online) {
        statusHtml += `<div class="gspn-parts-status is-warn">No worker is currently online — your task will stay queued in Supabase and start automatically when a worker comes online.</div>`;
    }
    if (activeJob) {
        const qPos = activeJob.status === "queued" ? getWorkerUI()?.getQueuePosition?.(activeJob.id) : null;
        const ahead = qPos && qPos > 1 ? qPos - 1 : 0;
        const pct = Math.max(0, Math.min(100, Number(activeJob.progress_percent) || 0));
        const interrupted = getWorkerUI()?.isJobInterrupted?.(activeJob);
        const msg = interrupted
            ? `Interrupted — worker stopped responding at ${pct}%`
            : activeJob.status === "queued"
            ? `Queued (Position #${qPos || "?"}${ahead > 0 ? ` — ${ahead} task(s) ahead of yours` : " — next up"})`
            : `${pct}% — ${activeJob.current_checkpoint || "Processing..."}`;
        statusHtml += `
            <div class="gspn-parts-status ${interrupted ? "is-warn" : "is-active"}">
                <div><strong>Job #${escapeHtml(activeJob.id)}</strong>: ${escapeHtml(msg)}</div>
                <div class="gspn-progress-track" style="margin-top:5px;">
                    <div class="gspn-progress-fill ${interrupted ? "is-interrupted" : ""}" style="width:${pct}%;"></div>
                </div>
            </div>
        `;
    } else if (latestCompleted) {
        const res = latestCompleted.result || {};
        if (res.status === "multiple_versions" && Array.isArray(res.versions) && res.versions.length > 0) {
            const verItemsHtml = res.versions
                .map((v, idx) => {
                    const verCode = typeof v === "string" ? v : (v?.version || "");
                    const verModel = typeof v === "object" && v?.model ? v.model : (res.model || ticket.model || "");
                    return `
                        <label class="gspn-version-item" style="padding:4px 8px;font-size:11px;">
                            <input type="checkbox" class="gspn-dock-ver-chk" value="${escapeHtml(verCode)}" ${idx === 0 ? "checked" : ""} />
                            <span><strong>${escapeHtml(verCode)}</strong>${verModel ? ` <span class="gspn-meta">(${escapeHtml(verModel)})</span>` : ""}</span>
                        </label>
                    `;
                })
                .join("");
            statusHtml += `
                <div class="gspn-parts-status is-warn">
                    Model <strong>${escapeHtml(res.model || "")}</strong> has <strong>${res.versions.length}</strong> version(s). Check the version(s) to collect:
                    <div class="gspn-version-grid" style="margin-top:6px;">${verItemsHtml}</div>
                    <div style="display:flex;gap:6px;margin-top:8px;flex-wrap:wrap;">
                        <button type="button" id="btnDockVerAll" class="gspn-action-btn">Select All</button>
                        <button type="button" id="btnDockVerNone" class="gspn-action-btn">None</button>
                        <button type="button" id="btnDockVerCollect" class="gspn-sync-btn ${indicatorClass}" data-gspn-worker-indicator>${GEAR_SVG}<span>Collect Selected</span></button>
                    </div>
                </div>
            `;
        } else if (Array.isArray(res.parts) && res.parts.length > 0) {
            const verText = Array.isArray(res.versions) && res.versions.length > 0
                ? ` · Ver: ${res.versions.join(", ")}`
                : res.version
                ? ` · Ver: ${res.version}`
                : "";
            statusHtml += `
                <div class="gspn-parts-status is-ok">
                    Last fetch: <strong>${res.parts.length} part(s)</strong> for <strong>${escapeHtml(res.model || ticket.model || "")}</strong>${escapeHtml(verText)}
                </div>
            `;
        } else {
            statusHtml += `
                <div class="gspn-parts-status is-warn">
                    Job #${escapeHtml(latestCompleted.id)}: ${escapeHtml(res.error || "No parts returned.")}
                </div>
            `;
        }
    } else if (latestFailed) {
        statusHtml += `<div class="gspn-parts-status is-warn">Last job #${escapeHtml(latestFailed.id)} failed: ${escapeHtml(latestFailed.error || "Unknown error")}</div>`;
    }

    const canViewCompleted =
        latestCompleted &&
        ((Array.isArray(latestCompleted.result?.parts) && latestCompleted.result.parts.length > 0) ||
            (latestCompleted.result?.status === "multiple_versions" &&
                Array.isArray(latestCompleted.result?.versions) &&
                latestCompleted.result.versions.length > 0));

    mount.innerHTML = `
        <div class="gspn-parts-dock ${partsUIState.dockExpanded ? "is-open" : ""}">
            <button type="button" id="gspnPartsDockToggle" class="gspn-parts-dock-header ${indicatorClass}" data-gspn-worker-indicator>
                <span class="gspn-parts-dock-title">
                    ${GEAR_SVG}
                    <span>GSPN Parts &amp; Pricing</span>
                    ${activeJob ? `<span class="gspn-pill is-running">Running</span>` : ""}
                    ${canViewCompleted && !activeJob ? `<span class="gspn-pill is-completed">${latestCompleted.result.status === "multiple_versions" ? "Pick Version" : `${latestCompleted.result.parts.length} Parts`}</span>` : ""}
                </span>
                <span>${partsUIState.dockExpanded ? "▲" : "▼"}</span>
            </button>
            <div class="gspn-parts-dock-body" style="display:${partsUIState.dockExpanded ? "flex" : "none"};">
                ${statusHtml}
                <div class="gspn-parts-dock-controls">
                    <label class="gspn-parts-chk" title="Ignore order version and collect ALL versions from GSPN">
                        <input type="checkbox" id="gspnDockAllVersions" ${partsUIState.dockAllVersions ? "checked" : ""} />
                        All Versions
                    </label>
                    <input type="text" id="gspnDockKeywords" placeholder="Optional filter (e.g. MAIN, POWER, كارت باور)" value="${escapeHtml(partsUIState.dockKeywords)}" />
                </div>
                <div class="gspn-parts-dock-actions">
                    <button type="button" id="btnGspnDockFetch" class="gspn-sync-btn ${indicatorClass}" data-gspn-worker-indicator ${!modelUsable || activeJob ? "disabled" : ""}>
                        ${GEAR_SVG}
                        <span>${activeJob ? "In Progress..." : latestCompleted ? "Refresh Parts" : "Get Parts"}</span>
                    </button>
                    ${hasCachedParts ? `<button type="button" id="btnGspnDockViewCached" class="gspn-action-btn is-primary" style="background:#2e7d32;" title="${dockCacheState.lastSyncedAt ? `Last synced ${escapeHtml(formatCacheAge(dockCacheState.lastSyncedAt))}` : "Loaded from inventory_catalog"}">⚡ View Cached (${dockCacheState.rows.length}${cachedBtnVerLabel})</button>` : ""}
                    ${canViewCompleted ? `<button type="button" id="btnGspnDockView" class="gspn-action-btn is-primary">${latestCompleted.result.status === "multiple_versions" ? "Pick Version" : "View Parts"}</button>` : ""}
                </div>
            </div>
        </div>
    `;

    getWorkerUI()?.updateAllIndicators?.();

    el("gspnPartsDockToggle")?.addEventListener("click", () => {
        partsUIState.dockExpanded = !partsUIState.dockExpanded;
        renderDock();
    });

    el("gspnDockAllVersions")?.addEventListener("change", (e) => {
        partsUIState.dockAllVersions = Boolean(e.target.checked);
    });

    el("gspnDockKeywords")?.addEventListener("input", (e) => {
        partsUIState.dockKeywords = e.target.value;
    });

    el("btnGspnDockViewCached")?.addEventListener("click", () => {
        openFromCatalogCache();
    });

    el("btnGspnDockFetch")?.addEventListener("click", async () => {
        const allVer = Boolean(el("gspnDockAllVersions")?.checked);
        partsUIState.dockAllVersions = allVer;
        partsUIState.dockKeywords = el("gspnDockKeywords")?.value || "";
        partsUIState.dockExpanded = true;
        await queuePartsJob(
            { so, model: ticket.model || "", allVersions: allVer, autoSweep: true },
            `Get Parts: SO ${so}${allVer ? " (All Ver)" : ""}`
        );
        renderDock();
    });

    el("btnGspnDockView")?.addEventListener("click", () => {
        if (latestCompleted) openFromJob(latestCompleted, partsUIState.dockKeywords);
    });

    el("btnDockVerAll")?.addEventListener("click", () => {
        mount.querySelectorAll(".gspn-dock-ver-chk").forEach((c) => (c.checked = true));
    });
    el("btnDockVerNone")?.addEventListener("click", () => {
        mount.querySelectorAll(".gspn-dock-ver-chk").forEach((c) => (c.checked = false));
    });
    el("btnDockVerCollect")?.addEventListener("click", async () => {
        const chosen = Array.from(mount.querySelectorAll(".gspn-dock-ver-chk:checked")).map((c) => c.value).filter(Boolean);
        if (chosen.length === 0) return toast("Select at least one version.", "error");
        const model = latestCompleted?.result?.model || ticket.model || "";
        await queuePartsJob(
            { so, model, selectedVersions: chosen, allVersions: false },
            `Get Parts: SO ${so} (${chosen.join(", ")})`
        );
        renderDock();
    });
}

// ============================================================================
// Price Calculator (unified pricing_equations.js — TV + HA)
// ============================================================================
function computeActiveQuote() {
    const decoded = decodeSamsungModel(partsUIState.modalModel || "");
    const activeCat = decoded.category;
    const region = partsUIState.calcRegion || "SAMSUNG LIST";
    if (isHaCategory(activeCat)) {
        return calculateHaQuote({
            category: activeCat,
            region,
            parts: partsUIState.calcParts,
        });
    }
    return calculateTvQuote({
        sizeInches: Number(partsUIState.calcSize) || 0,
        region,
        parts: partsUIState.calcParts,
    });
}

function addPartToCalculator(partRow) {
    const modelCode = partRow.model || partsUIState.modalModel || "";
    const decoded = decodeSamsungModel(modelCode);
    const useHa = isHaCategory(decoded.category);

    if (!useHa && (!partsUIState.calcSize || Number(partsUIState.calcSize) <= 0)) {
        const parsedSize =
            decoded.category === "TV" || decoded.category === "MONITOR"
                ? decoded.sizeValue
                : parseTvSizeFromModel(modelCode);
        if (parsedSize) partsUIState.calcSize = String(parsedSize);
    }

    const parsedPrice = parseUnitPrice(partRow.unitPrice);
    const itemType = useHa
        ? guessHaItemType(decoded.category, partRow.description, partRow.location, {
              subType: decoded.subType,
              sizeValue: decoded.sizeValue,
              partPrice: parsedPrice,
          })
        : guessTvItemType(partRow.description, partRow.partNo);

    partsUIState.calcParts.push({
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        partNo: partRow.partNo || "",
        description: partRow.description || "",
        techKeyword: partRow.techKeyword || getTechKeywordForRow(partRow, modelCode),
        partPrice: parsedPrice,
        qty: 1,
        itemType,
    });

    renderPartsModalCalculator();
    const box = el("gspnPartsCalcBox");
    if (box) box.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function renderBreakdownHtml(quote) {
    if (!quote || !Array.isArray(quote.parts) || quote.parts.length === 0) return "";
    const partBlocks = quote.parts
        .map((p) => {
            const b = p.breakdown || {};
            const baseLabel = b.qty > 1
                ? `Base Price (${formatMoney(b.unitPrice)} × ${b.qty})`
                : "Base Price (GSPN Unit Price)";
            const lines = [
                `<div class="gspn-bd-row"><span>${baseLabel}</span><strong>${formatMoney(b.basePrice)} EGP</strong></div>`,
            ];
            if (b.multiplierLabel && b.multiplierAmount) {
                lines.push(`<div class="gspn-bd-row"><span>${escapeHtml(b.multiplierLabel)}</span><span>+${formatMoney(b.multiplierAmount)}</span></div>`);
            }
            if (b.tierLabel && b.tierFee) {
                lines.push(`<div class="gspn-bd-row"><span>${escapeHtml(b.tierLabel)}</span><span>+${formatMoney(b.tierFee)}</span></div>`);
            }
            if (b.roundingDiff) {
                lines.push(`<div class="gspn-bd-row"><span>Rounding (ROUNDUP to 10)</span><span>+${formatMoney(b.roundingDiff)}</span></div>`);
            }
            lines.push(`<div class="gspn-bd-row is-sub"><span>Part Final Price</span><span>${formatMoney(b.finalPrice)} EGP</span></div>`);
            return `
                <div class="gspn-bd-part">
                    <div><strong>${escapeHtml(p.partNo)}</strong> <span class="gspn-meta">(${escapeHtml(b.itemType || p.itemType)})</span></div>
                    <div class="gspn-bd-formula">${escapeHtml(b.formula || "")}</div>
                    ${lines.join("")}
                </div>
            `;
        })
        .join("");

    const roundRow = quote.totalRoundingDiff
        ? `<div class="gspn-bd-row"><span>Total Rounding (ROUNDUP to 10)</span><span>+${formatMoney(quote.totalRoundingDiff)}</span></div>`
        : "";

    return `
        <div class="gspn-bd-title">
            <span>Price Breakdown (CE v${escapeHtml(quote.equationVersion || "2.1")})</span>
            <button type="button" id="btnCloseKeCalcBreakdown" class="gspn-modal-close" style="width:22px;height:22px;font-size:12px;">X</button>
        </div>
        ${partBlocks}
        <div style="border-top:1px dashed var(--border-color,#334155);padding-top:6px;display:flex;flex-direction:column;gap:3px;">
            <div class="gspn-bd-row"><span>Parts Sum</span><strong>${formatMoney(quote.sumParts)} EGP</strong></div>
            <div class="gspn-bd-row"><span>${escapeHtml(quote.regionLabel || quote.region)}</span><span>+${formatMoney(quote.regionAddition)}</span></div>
            ${roundRow}
            <div class="gspn-bd-row is-total"><span>Final Customer Price</span><span>${formatMoney(quote.totalPrice)} EGP</span></div>
            <div class="gspn-bd-row"><span>Billing (Total ÷ 1.14)</span><span>${formatMoney(quote.billing)} EGP</span></div>
        </div>
    `;
}

function renderPartsModalCalculator() {
    const box = el("gspnPartsCalcBox");
    if (!box) return;

    if (partsUIState.calcParts.length === 0) {
        box.style.display = "none";
        box.innerHTML = "";
        return;
    }

    const decoded = decodeSamsungModel(partsUIState.modalModel || "");
    const activeCat = decoded.category;
    const useHa = isHaCategory(activeCat);
    const itemTypes = getItemTypesForCategory(activeCat);
    const quote = computeActiveQuote();
    partsUIState.lastQuote = quote;

    const regionOptions = TV_REGIONS.map(
        (r) => `<option value="${r}"${r === partsUIState.calcRegion ? " selected" : ""}>${r}</option>`
    ).join("");
    const tierHint = useHa && HA_TIER_NOTES[activeCat]
        ? `<div class="gspn-meta" style="margin-bottom:4px;">${escapeHtml(HA_TIER_NOTES[activeCat])}</div>`
        : "";

    const rowsHtml = quote.parts
        .map((p) => {
            const opts = itemTypes
                .map((t) => `<option value="${t}"${t === p.itemType ? " selected" : ""}>${t}</option>`)
                .join("");
            const kwHtml = p.techKeyword ? `<span class="gspn-kw-badge">${escapeHtml(p.techKeyword)}</span> ` : "";
            return `
                <div class="gspn-calc-row" data-calc-id="${escapeHtml(p.id)}">
                    <div class="gspn-calc-row-top">
                        <span><strong>${escapeHtml(p.partNo)}</strong> ${kwHtml}<span class="gspn-meta">${escapeHtml((p.description || "").slice(0, 42))}</span></span>
                        <button type="button" class="gspn-mini-btn" data-calc-remove="${escapeHtml(p.id)}">×</button>
                    </div>
                    <div class="gspn-calc-row-controls">
                        <select data-calc-type="${escapeHtml(p.id)}">${opts}</select>
                        <input type="number" step="0.01" min="0" data-calc-price="${escapeHtml(p.id)}" value="${escapeHtml(p.partPrice)}" title="GSPN Unit Price (tax-excluded)" />
                        <input type="number" step="1" min="1" data-calc-qty="${escapeHtml(p.id)}" value="${escapeHtml(p.qty || 1)}" title="Quantity (labor charged once per part)" style="width:52px;text-align:center;" />
                        <span class="gspn-calc-final" data-calc-final="${escapeHtml(p.id)}" title="Click to view price breakdown">${formatMoney(p.finalPrice)} EGP</span>
                    </div>
                </div>
            `;
        })
        .join("");

    box.style.display = "flex";
    box.innerHTML = `
        <div class="gspn-calc-header">
            <strong>${useHa ? `${escapeHtml(decoded.label)} Price Calculator` : "TV Price Calculator"}</strong>
            <div style="display:flex;gap:6px;align-items:center;">
                ${decoded.category !== "UNKNOWN" ? `<span class="gspn-device-badge">${escapeHtml([decoded.label, decoded.subType, decoded.sizeLabel].filter(Boolean).join(" • "))}</span>` : ""}
                <button type="button" id="btnKeCalcClear" class="gspn-sync-mini-link">Clear</button>
            </div>
        </div>
        <div class="gspn-calc-params">
            ${!useHa ? `
                <label class="gspn-meta">Size (")
                    <input type="number" id="keCalcSize" min="19" max="120" step="1" value="${escapeHtml(partsUIState.calcSize)}" placeholder="49" />
                </label>
            ` : ""}
            <label class="gspn-meta" style="flex:1;">Region
                <select id="keCalcRegion">${regionOptions}</select>
            </label>
        </div>
        ${tierHint}
        <div class="gspn-calc-list">${rowsHtml}</div>
        <div class="gspn-calc-totals">
            <div><span class="gspn-meta">Parts Sum</span><strong>${formatMoney(quote.sumParts)}</strong></div>
            <div><span class="gspn-meta">Total Price (click for details)</span><strong id="keCalcTotalVal" class="gspn-price-clickable">${formatMoney(quote.totalPrice)} EGP</strong></div>
            <div><span class="gspn-meta">Billing (pre-tax)</span><strong>${formatMoney(quote.billing)}</strong></div>
        </div>
        <div id="keCalcBreakdown" class="gspn-bd-box" style="display:${partsUIState.breakdownOpen ? "flex" : "none"};">
            ${partsUIState.breakdownOpen ? renderBreakdownHtml(quote) : ""}
        </div>
    `;

    el("btnKeCalcClear")?.addEventListener("click", () => {
        partsUIState.calcParts = [];
        partsUIState.breakdownOpen = false;
        renderPartsModalCalculator();
    });
    el("keCalcSize")?.addEventListener("input", (e) => {
        partsUIState.calcSize = e.target.value;
        const q = computeActiveQuote();
        partsUIState.lastQuote = q;
        updateCalcTotalsOnly(q);
    });
    el("keCalcRegion")?.addEventListener("change", (e) => {
        partsUIState.calcRegion = e.target.value;
        renderPartsModalCalculator();
    });
    el("keCalcTotalVal")?.addEventListener("click", () => {
        partsUIState.breakdownOpen = !partsUIState.breakdownOpen;
        renderPartsModalCalculator();
    });
    el("btnCloseKeCalcBreakdown")?.addEventListener("click", () => {
        partsUIState.breakdownOpen = false;
        renderPartsModalCalculator();
    });

    box.querySelectorAll("[data-calc-final]").forEach((node) => {
        node.addEventListener("click", () => {
            partsUIState.breakdownOpen = !partsUIState.breakdownOpen;
            renderPartsModalCalculator();
        });
    });

    box.querySelectorAll("[data-calc-remove]").forEach((btn) => {
        btn.addEventListener("click", () => {
            partsUIState.calcParts = partsUIState.calcParts.filter((x) => x.id !== btn.dataset.calcRemove);
            renderPartsModalCalculator();
        });
    });
    box.querySelectorAll("[data-calc-type]").forEach((sel) => {
        sel.addEventListener("change", () => {
            const target = partsUIState.calcParts.find((x) => x.id === sel.dataset.calcType);
            if (target) {
                target.itemType = sel.value;
                renderPartsModalCalculator();
            }
        });
    });
    box.querySelectorAll("[data-calc-price]").forEach((inp) => {
        inp.addEventListener("input", () => {
            const target = partsUIState.calcParts.find((x) => x.id === inp.dataset.calcPrice);
            if (!target) return;
            target.partPrice = parseUnitPrice(inp.value);
            const q = computeActiveQuote();
            partsUIState.lastQuote = q;
            const rowEl = inp.closest(".gspn-calc-row");
            const computed = q.parts.find((x) => x.id === target.id);
            const finalEl = rowEl?.querySelector(".gspn-calc-final");
            if (finalEl && computed) finalEl.textContent = `${formatMoney(computed.finalPrice)} EGP`;
            updateCalcTotalsOnly(q);
        });
    });
    box.querySelectorAll("[data-calc-qty]").forEach((inp) => {
        inp.addEventListener("input", () => {
            const target = partsUIState.calcParts.find((x) => x.id === inp.dataset.calcQty);
            if (!target) return;
            target.qty = Math.max(1, Math.floor(Number(inp.value) || 1));
            const q = computeActiveQuote();
            partsUIState.lastQuote = q;
            const rowEl = inp.closest(".gspn-calc-row");
            const computed = q.parts.find((x) => x.id === target.id);
            const finalEl = rowEl?.querySelector(".gspn-calc-final");
            if (finalEl && computed) finalEl.textContent = `${formatMoney(computed.finalPrice)} EGP`;
            updateCalcTotalsOnly(q);
        });
    });
}

function updateCalcTotalsOnly(q) {
    const totEl = el("keCalcTotalVal");
    if (totEl) totEl.textContent = `${formatMoney(q.totalPrice)} EGP`;
    const totalsBox = totEl?.closest(".gspn-calc-totals");
    if (totalsBox) {
        const strongs = totalsBox.querySelectorAll("strong");
        if (strongs[0]) strongs[0].textContent = formatMoney(q.sumParts);
        if (strongs[2]) strongs[2].textContent = formatMoney(q.billing);
    }
    if (partsUIState.breakdownOpen) {
        const bd = el("keCalcBreakdown");
        if (bd) {
            bd.innerHTML = renderBreakdownHtml(q);
            bd.style.display = "flex";
            el("btnCloseKeCalcBreakdown")?.addEventListener("click", () => {
                partsUIState.breakdownOpen = false;
                renderPartsModalCalculator();
            });
        }
    }
    syncRequestAutoText();
}

// ============================================================================
// Request Parts Dock (Admin-only by default, gated by worker_permissions.request_parts)
// ============================================================================
const REQ_ICON_SVG = `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 8l-9-5-9 5v8l9 5 9-5V8z"/><path d="M3 8l9 5 9-5"/><path d="M12 13v8"/></svg>`;

function canRequestParts() {
    const ui = getWorkerUI();
    return Boolean(ui && typeof ui.canUseWorkerTask === "function" && ui.canUseWorkerTask("request_parts"));
}

function isOrderInWarranty() {
    const t = partsUIState.dockTicket;
    if (t && String(t.so || "") === String(partsUIState.modalSo || "")) {
        const io = String(t.io || "").trim().toLowerCase();
        if (io === "iw" || io.includes("in warranty") || io.includes("in-warranty")) return true;
        if (io === "ow" || io.includes("out of warranty") || io.includes("out-of-warranty")) return false;
    }
    return false;
}

function getShortPartLabel(part) {
    const kw = String(part.techKeyword || "").trim();
    if (kw) return kw.toUpperCase();
    const desc = String(part.description || "").trim();
    if (desc) {
        const first = desc.split(/[;,]/)[0].trim();
        return first.length > 18 ? first.slice(0, 18).trim() : first;
    }
    return String(part.partNo || "").trim().toUpperCase();
}

function buildDefaultStatusComment() {
    if (!partsUIState.reqParts.length) return "";
    const labels = partsUIState.reqParts.map((p) => {
        const base = getShortPartLabel(p);
        return p.qty > 1 ? `${base} x${p.qty}` : base;
    });
    const inWty = isOrderInWarranty();
    const totalPrice = Number(partsUIState.lastQuote?.totalPrice || 0);
    if (!inWty && totalPrice > 0) {
        return `${Math.round(totalPrice)} ${labels.join(" + ")}`;
    }
    return labels.join(" + ");
}

function getExistingTicketParts() {
    const t = partsUIState.dockTicket;
    if (!t || String(t.so || "") !== String(partsUIState.modalSo || "")) return [];
    const list = [];
    for (let i = 1; i <= 5; i++) {
        const rawCode = String(t[`part_${i}`] || "").trim().toUpperCase();
        if (!rawCode) continue;
        const rawQty = Number(String(t[`qty_${i}`] ?? "1").replace(/[^\d.]/g, ""));
        const qty = Number.isFinite(rawQty) && rawQty > 0 ? Math.round(rawQty) : 1;
        list.push({ partNo: rawCode, qty });
    }
    return list;
}

function buildDefaultRepairDesc() {
    const existing = getExistingTicketParts();
    const combined = [];
    const seen = new Set();
    for (const p of [...existing, ...partsUIState.reqParts]) {
        const code = String(p.partNo || "").trim().toUpperCase();
        if (!code || seen.has(code)) continue;
        seen.add(code);
        combined.push({ partNo: code, qty: Math.max(1, Math.round(Number(p.qty) || 1)) });
    }
    if (!combined.length) return "";
    return combined
        .map((p) => (p.qty > 1 ? `${p.partNo} *${p.qty}` : p.partNo))
        .join("  ");
}

function syncRequestAutoText() {
    if (!partsUIState.reqParts.length) return;
    if (!partsUIState.reqStatusCommentDirty) {
        partsUIState.reqStatusComment = buildDefaultStatusComment();
        const inp = el("keReqStatusComment");
        if (inp) inp.value = partsUIState.reqStatusComment;
    }
    if (!partsUIState.reqRepairDescDirty) {
        partsUIState.reqRepairDesc = buildDefaultRepairDesc();
        const inp = el("keReqRepairDesc");
        if (inp) inp.value = partsUIState.reqRepairDesc;
    }
}

function addPartToRequest(partRow) {
    if (!canRequestParts()) {
        toast("Request Parts is restricted to admins (or roles granted access in Settings).", "error");
        return;
    }
    const partNo = String(partRow?.partNo || "").trim().toUpperCase();
    if (!partNo) return;
    const existing = partsUIState.reqParts.find((p) => p.partNo === partNo);
    if (existing) {
        existing.qty = Math.max(1, Number(existing.qty || 1) + 1);
    } else {
        partsUIState.reqParts.push({
            partNo,
            description: String(partRow.description || "").trim(),
            techKeyword: String(partRow.techKeyword || "").trim(),
            unitPrice: String(partRow.unitPrice || "").trim(),
            qty: 1,
        });
    }
    syncRequestAutoText();
    renderRequestBox();
    const box = el("gspnPartsRequestBox");
    if (box) box.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

async function queueRequestPartsJob() {
    if (!canRequestParts()) {
        toast("You do not have permission to request parts.", "error");
        return;
    }
    const client = getClient();
    if (!client) return toast("Supabase client is unavailable.", "error");
    const so = String(partsUIState.modalSo || "").trim();
    if (!so) return toast("Order SO number is missing.", "error");
    if (!partsUIState.reqParts.length) return toast("Add at least one part to request.", "error");

    const statusCode = String(partsUIState.reqStatus || "").trim();
    const reasonCode = String(partsUIState.reqReason || "").trim();
    const statusComment = String(partsUIState.reqStatusComment || "").trim();
    const repairDesc = String(partsUIState.reqRepairDesc || "").trim();
    const inWty = isOrderInWarranty();
    const partsPayload = partsUIState.reqParts.map((p) => ({
        partNo: p.partNo,
        qty: Math.max(1, Math.floor(Number(p.qty) || 1)),
        desc: p.description || "",
    }));

    const cat = window.GSPN_CATALOG || { STATUSES: [], REASONS_BY_STATUS: {} };
    const statusObj = (cat.STATUSES || []).find((s) => s.value === statusCode);
    const reasonObj = (cat.REASONS_BY_STATUS?.[statusCode] || []).find((r) => r.value === reasonCode);
    const statusLabel = statusCode ? (statusObj ? statusObj.label : statusCode) : "(keep existing)";
    const reasonLabel = reasonCode ? (reasonObj ? reasonObj.label : reasonCode) : "(keep existing)";

    const summary = partsPayload.map((p) => `${p.partNo} ×${p.qty}`).join("\n");
    const okConfirm = window.confirm(
        `Queue GSPN Request Parts for SO ${so} (${inWty ? "In Warranty" : "Out of Warranty"})?\n\n` +
            `${summary}\n\n` +
            `Status: ${statusLabel}\n` +
            `Reason: ${reasonLabel}\n` +
            `Status Comment: ${statusComment || "(keep existing)"}\n` +
            `Repair Detail DESC: ${repairDesc || "(keep existing)"}`
    );
    if (!okConfirm) return;

    const btn = el("btnKeQueueRequestParts");
    if (btn) btn.disabled = true;
    try {
        const { error } = await client.from("gspn_jobs").insert({
            task_type: "request_parts",
            title: `Request Parts: SO ${so} (${partsPayload.length} part${partsPayload.length > 1 ? "s" : ""})`,
            payload: {
                so,
                model: partsUIState.modalModel || "",
                warranty: inWty ? "IW" : "OW",
                parts: partsPayload,
                status: statusCode,
                reason: reasonCode,
                statusComment,
                repairDesc,
            },
            status: "queued",
            requested_by: getWorkerUI()?.getCurrentUsername?.() || "unknown",
            requested_by_role: getCurrentRole(),
            progress_percent: 0,
            current_checkpoint: isWorkerOnline() ? "Queued for worker..." : "Queued (waiting for online worker)...",
        });
        if (error) throw error;
        toast(
            isWorkerOnline()
                ? `Queued Request Parts for SO ${so}! Track Material Request Nos in the Worker Gear.`
                : `Queued Request Parts for SO ${so} (will run when a worker comes online).`,
            "success"
        );
    } catch (err) {
        toast(`Failed to queue Request Parts: ${err.message || err}`, "error");
    } finally {
        if (btn) btn.disabled = false;
    }
}

function renderRequestBox() {
    const box = el("gspnPartsRequestBox");
    if (!box) return;
    if (!canRequestParts() || partsUIState.reqParts.length === 0) {
        box.style.display = "none";
        box.innerHTML = "";
        return;
    }
    const inWty = isOrderInWarranty();
    const online = isWorkerOnline();
    if (!partsUIState.reqStatusCommentDirty) {
        partsUIState.reqStatusComment = buildDefaultStatusComment();
    }
    if (!partsUIState.reqRepairDescDirty) {
        partsUIState.reqRepairDesc = buildDefaultRepairDesc();
    }

    const cat = window.GSPN_CATALOG || { STATUSES: [], REASONS_BY_STATUS: {} };
    const statusList = (cat.STATUSES || []).filter((s) => s.value !== "ALL");
    const statusOpts = [
        `<option value="" ${!partsUIState.reqStatus ? "selected" : ""}>— Keep existing on GSPN —</option>`,
        ...statusList.map(
            (s) =>
                `<option value="${escapeHtml(s.value)}" ${partsUIState.reqStatus === s.value ? "selected" : ""}>${escapeHtml(s.label)}</option>`
        ),
    ].join("");
    const reasonsForStatus = partsUIState.reqStatus ? (cat.REASONS_BY_STATUS?.[partsUIState.reqStatus] || []) : [];
    const reasonOpts = [
        `<option value="" ${!partsUIState.reqReason ? "selected" : ""}>— Keep existing on GSPN —</option>`,
        ...reasonsForStatus.map(
            (r) =>
                `<option value="${escapeHtml(r.value)}" ${partsUIState.reqReason === r.value ? "selected" : ""}>${escapeHtml(r.label)}</option>`
        ),
    ].join("");

    const existingTicketParts = getExistingTicketParts();
    const existingHtml = existingTicketParts.length
        ? `<div class="gspn-req-existing">
                <span class="gspn-req-existing-label">Already on ticket (${existingTicketParts.length}):</span>
                ${existingTicketParts
                    .map(
                        (p) =>
                            `<span class="gspn-mr-badge"><strong>${escapeHtml(p.partNo)}</strong> ×${escapeHtml(p.qty)}</span>`
                    )
                    .join("")}
            </div>`
        : "";

    box.style.display = "flex";
    box.innerHTML = `
        <div class="gspn-req-header">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                <strong>Request Parts (${partsUIState.reqParts.length})</strong>
                <span class="gspn-req-wty ${inWty ? "is-iw" : "is-ow"}">${inWty ? "In Warranty (no price)" : "Out of Warranty (with price)"}</span>
            </div>
            <button type="button" class="gspn-mini-btn" id="btnKeReqClear">Clear</button>
        </div>
        ${existingHtml}
        <div class="gspn-req-list">
            ${partsUIState.reqParts
                .map(
                    (p, idx) => `
                <div class="gspn-req-row">
                    <strong>${escapeHtml(p.partNo)}</strong>
                    <span class="gspn-meta" style="flex:1;min-width:120px;">${escapeHtml(p.description || "")}</span>
                    <label style="display:inline-flex;align-items:center;gap:4px;">Qty
                        <input type="number" min="1" step="1" data-req-qty="${idx}" value="${escapeHtml(p.qty)}" />
                    </label>
                    <button type="button" class="gspn-mini-btn" data-req-remove="${idx}" title="Remove">×</button>
                </div>`
                )
                .join("")}
        </div>
        <div class="gspn-req-grid">
            <div class="gspn-req-field">
                <label for="keReqStatus"><span>Status (<code>#STATUS</code>)</span></label>
                <select id="keReqStatus" class="gspn-req-select">${statusOpts}</select>
            </div>
            <div class="gspn-req-field">
                <label for="keReqReason"><span>Reason (<code>#REASON</code>)</span></label>
                <select id="keReqReason" class="gspn-req-select" ${reasonsForStatus.length === 0 ? "disabled" : ""}>${reasonOpts}</select>
            </div>
        </div>
        <div class="gspn-req-field">
            <label for="keReqStatusComment">
                <span>Status Comment (<code>#STATUS_COMMENT</code>)</span>
                <button type="button" class="gspn-sync-mini-link" id="btnKeReqResetComment">↺ Reset</button>
            </label>
            <textarea id="keReqStatusComment" class="gspn-req-textarea" rows="2" placeholder="Leave empty to keep existing GSPN comment">${escapeHtml(partsUIState.reqStatusComment)}</textarea>
        </div>
        <div class="gspn-req-field">
            <label for="keReqRepairDesc">
                <span>Repair Detail DESC (<code>#REPAIRDESC_L</code>)</span>
                <button type="button" class="gspn-sync-mini-link" id="btnKeReqResetDesc">↺ Reset</button>
            </label>
            <textarea id="keReqRepairDesc" class="gspn-req-textarea" rows="2" placeholder="Leave empty to keep existing GSPN description">${escapeHtml(partsUIState.reqRepairDesc)}</textarea>
        </div>
        <div class="gspn-meta">Any field left empty stays unchanged on GSPN.</div>
        <div style="display:flex;justify-content:flex-end;gap:8px;align-items:center;flex-wrap:wrap;">
            ${!online ? `<span class="gspn-meta">No worker online — job will stay queued.</span>` : ""}
            <button type="button" id="btnKeQueueRequestParts" class="gspn-sync-btn ${online ? "is-online" : "is-offline"}" data-gspn-worker-indicator>
                ${GEAR_SVG}<span>Request Parts</span>
            </button>
        </div>
    `;
    getWorkerUI()?.updateAllIndicators?.();

    el("btnKeReqClear")?.addEventListener("click", () => {
        partsUIState.reqParts = [];
        partsUIState.reqStatus = "ST030";
        partsUIState.reqReason = "HP045";
        partsUIState.reqStatusComment = "";
        partsUIState.reqStatusCommentDirty = false;
        partsUIState.reqRepairDesc = "";
        partsUIState.reqRepairDescDirty = false;
        renderRequestBox();
    });
    el("keReqStatus")?.addEventListener("change", (e) => {
        const nextStatus = e.target.value;
        partsUIState.reqStatus = nextStatus;
        const nextReasons = nextStatus ? (cat.REASONS_BY_STATUS?.[nextStatus] || []) : [];
        if (nextStatus === "ST030" && nextReasons.some((r) => r.value === "HP045")) {
            partsUIState.reqReason = "HP045";
        } else {
            partsUIState.reqReason = "";
        }
        renderRequestBox();
    });
    el("keReqReason")?.addEventListener("change", (e) => {
        partsUIState.reqReason = e.target.value;
    });
    box.querySelectorAll("[data-req-qty]").forEach((inp) => {
        inp.addEventListener("input", () => {
            const p = partsUIState.reqParts[Number(inp.dataset.reqQty)];
            if (!p) return;
            p.qty = Math.max(1, Math.floor(Number(inp.value) || 1));
            syncRequestAutoText();
        });
    });
    box.querySelectorAll("[data-req-remove]").forEach((btn) => {
        btn.addEventListener("click", () => {
            partsUIState.reqParts.splice(Number(btn.dataset.reqRemove), 1);
            syncRequestAutoText();
            renderRequestBox();
        });
    });
    el("keReqStatusComment")?.addEventListener("input", (e) => {
        partsUIState.reqStatusComment = e.target.value;
        partsUIState.reqStatusCommentDirty = true;
    });
    el("keReqRepairDesc")?.addEventListener("input", (e) => {
        partsUIState.reqRepairDesc = e.target.value;
        partsUIState.reqRepairDescDirty = true;
    });
    el("btnKeReqResetComment")?.addEventListener("click", () => {
        partsUIState.reqStatusCommentDirty = false;
        partsUIState.reqStatusComment = buildDefaultStatusComment();
        const inp = el("keReqStatusComment");
        if (inp) inp.value = partsUIState.reqStatusComment;
    });
    el("btnKeReqResetDesc")?.addEventListener("click", () => {
        partsUIState.reqRepairDescDirty = false;
        partsUIState.reqRepairDesc = buildDefaultRepairDesc();
        const inp = el("keReqRepairDesc");
        if (inp) inp.value = partsUIState.reqRepairDesc;
    });
    el("btnKeQueueRequestParts")?.addEventListener("click", queueRequestPartsJob);
}

// ============================================================================
// Alternative Parts Box (inside #gspnPartsModal)
// ============================================================================
function renderAltBox() {
    const box = el("gspnPartsAltBox");
    if (!box) return;

    if (!partsUIState.altPartNo) {
        box.style.display = "none";
        box.innerHTML = "";
        return;
    }

    const pn = partsUIState.altPartNo;
    const altJobs = getAltJobsForPart(pn);
    const activeAlt = partsUIState.altJobId
        ? altJobs.find((j) => String(j.id) === String(partsUIState.altJobId))
        : altJobs[0] || null;
    const online = isWorkerOnline();

    box.style.display = "block";
    if (activeAlt && (activeAlt.status === "queued" || activeAlt.status === "running")) {
        const qPos = activeAlt.status === "queued" ? getWorkerUI()?.getQueuePosition?.(activeAlt.id) : null;
        box.innerHTML = `
            <div class="gspn-alt-header">
                <strong>Alternatives for ${escapeHtml(pn)}</strong>
                <button type="button" id="btnCloseKeAlt" class="gspn-modal-close" style="width:22px;height:22px;font-size:12px;">X</button>
            </div>
            <div class="gspn-parts-status is-active">
                Job #${escapeHtml(activeAlt.id)}: ${activeAlt.status === "queued" ? `Queued (#${qPos || "?"})` : `${activeAlt.progress_percent || 0}% — ${escapeHtml(activeAlt.current_checkpoint || "Loading...")}`}
            </div>
        `;
    } else if (activeAlt && activeAlt.status === "completed") {
        const info = activeAlt.result?.partInfo || {};
        const alts = Array.isArray(activeAlt.result?.alternatives) ? activeAlt.result.alternatives : [];
        const rowsHtml = alts.length === 0
            ? `<div class="gspn-meta">No alternative parts listed for ${escapeHtml(pn)}.</div>`
            : alts
                  .map((a, idx) => {
                      const kw = getTechKeywordForRow(a, partsUIState.modalModel);
                      return `
                        <div class="gspn-alt-item">
                            <div class="gspn-alt-item-top">
                                <button type="button" class="gspn-part-chip" data-alt-lookup="${escapeHtml(a.partNo)}">${escapeHtml(a.partNo)}</button>
                                ${kw ? `<span class="gspn-kw-badge">${escapeHtml(kw)}</span>` : ""}
                                <span class="gspn-meta" style="margin-left:auto;">${escapeHtml(a.prime || "")}</span>
                                <span class="gspn-row-actions"><button type="button" class="gspn-part-add-btn" data-alt-add="${idx}" title="Add to calculator">+</button>${canRequestParts() ? `<button type="button" class="gspn-part-req-btn" data-alt-req="${idx}" title="Add to Request Parts">${REQ_ICON_SVG}</button>` : ""}</span>
                            </div>
                            <div style="font-size:12px;">${escapeHtml(a.description || "")}</div>
                            <div class="gspn-meta">Price: <strong>${escapeHtml(a.unitPrice || "-")}</strong> · Stock: <strong>${escapeHtml(a.stockAvailability || "-")}</strong> · Status: ${escapeHtml(a.salesStatus || "-")}</div>
                        </div>
                    `;
                  })
                  .join("");

        box.innerHTML = `
            <div class="gspn-alt-header">
                <strong>Alternatives for ${escapeHtml(pn)}</strong>
                <div style="display:flex;gap:6px;align-items:center;">
                    <button type="button" id="btnRefreshKeAlt" class="gspn-sync-btn ${online ? "is-online" : "is-offline"}" data-gspn-worker-indicator style="padding:2px 7px;font-size:10.5px;">${GEAR_SVG}<span>Refresh</span></button>
                    <button type="button" id="btnCloseKeAlt" class="gspn-modal-close" style="width:22px;height:22px;font-size:12px;">X</button>
                </div>
            </div>
            <div class="gspn-meta" style="margin-bottom:6px;">
                <strong>${escapeHtml(info.partNo || pn)}</strong> · ${escapeHtml(info.description || "")} · Price: <strong>${escapeHtml(info.unitPrice || "-")}</strong> · Stock: <strong>${escapeHtml(info.stockAvailability || "-")}</strong>
            </div>
            <div class="gspn-alt-list">${rowsHtml}</div>
        `;

        box.querySelectorAll("[data-alt-add]").forEach((btn) => {
            btn.addEventListener("click", () => {
                const a = alts[Number(btn.dataset.altAdd)];
                if (a) addPartToCalculator({ ...a, model: partsUIState.modalModel });
            });
        });
        box.querySelectorAll("[data-alt-req]").forEach((btn) => {
            btn.addEventListener("click", () => {
                const a = alts[Number(btn.dataset.altReq)];
                if (a) addPartToRequest({ ...a, model: partsUIState.modalModel });
            });
        });
        box.querySelectorAll("[data-alt-lookup]").forEach((btn) => {
            btn.addEventListener("click", () => requestAlternatives(btn.dataset.altLookup));
        });
        el("btnRefreshKeAlt")?.addEventListener("click", () => queueAltJob(pn, partsUIState.modalSo, partsUIState.modalModel).then(renderAltBox));
    } else {
        box.innerHTML = `
            <div class="gspn-alt-header">
                <strong>Alternatives for ${escapeHtml(pn)}</strong>
                <button type="button" id="btnCloseKeAlt" class="gspn-modal-close" style="width:22px;height:22px;font-size:12px;">X</button>
            </div>
            <div class="gspn-parts-status is-warn">${escapeHtml(activeAlt?.error || "Could not load alternatives.")}</div>
        `;
    }

    el("btnCloseKeAlt")?.addEventListener("click", () => {
        partsUIState.altPartNo = "";
        partsUIState.altJobId = null;
        renderAltBox();
    });
    getWorkerUI()?.updateAllIndicators?.();
}

function renderAltBoxFromCache(pn, cachedRow) {
    const box = el("gspnPartsAltBox");
    if (!box) return;
    const info = cachedRow.alternativesPartInfo || {};
    const alts = Array.isArray(cachedRow.alternatives) ? cachedRow.alternatives : [];
    const online = isWorkerOnline();
    box.style.display = "block";
    const rowsHtml = alts.length === 0
        ? `<div class="gspn-meta">${escapeHtml(cachedRow.alternativesError || `No alternative parts listed for ${pn}.`)}</div>`
        : alts
              .map((a, idx) => {
                  const kw = getTechKeywordForRow(a, partsUIState.modalModel);
                  return `
                    <div class="gspn-alt-item">
                        <div class="gspn-alt-item-top">
                            <button type="button" class="gspn-part-chip" data-alt-lookup="${escapeHtml(a.partNo)}">${escapeHtml(a.partNo)}</button>
                            ${kw ? `<span class="gspn-kw-badge">${escapeHtml(kw)}</span>` : ""}
                            <span class="gspn-meta" style="margin-left:auto;">${escapeHtml(a.prime || "")}</span>
                            <span class="gspn-row-actions"><button type="button" class="gspn-part-add-btn" data-alt-add="${idx}" title="Add to calculator">+</button>${canRequestParts() ? `<button type="button" class="gspn-part-req-btn" data-alt-req="${idx}" title="Add to Request Parts">${REQ_ICON_SVG}</button>` : ""}</span>
                        </div>
                        <div style="font-size:12px;">${escapeHtml(a.description || "")}</div>
                        <div class="gspn-meta">Price: <strong>${escapeHtml(a.unitPrice || "-")}</strong> · Stock: <strong>${escapeHtml(a.stockAvailability || "-")}</strong> · Status: ${escapeHtml(a.salesStatus || "-")}</div>
                    </div>
                `;
              })
              .join("");

    box.innerHTML = `
        <div class="gspn-alt-header">
            <strong>Alternatives for ${escapeHtml(pn)} (Auto-fetched)</strong>
            <div style="display:flex;gap:6px;align-items:center;">
                <button type="button" id="btnRefreshKeAlt" class="gspn-sync-btn ${online ? "is-online" : "is-offline"}" data-gspn-worker-indicator style="padding:2px 7px;font-size:10.5px;">${GEAR_SVG}<span>Refresh</span></button>
                <button type="button" id="btnCloseKeAlt" class="gspn-modal-close" style="width:22px;height:22px;font-size:12px;">X</button>
            </div>
        </div>
        <div class="gspn-meta" style="margin-bottom:6px;">
            <strong>${escapeHtml(info.partNo || pn)}</strong> · ${escapeHtml(info.description || cachedRow.description || "")} · Price: <strong>${escapeHtml(info.unitPrice || cachedRow.unitPrice || "-")}</strong> · Stock: <strong>${escapeHtml(info.stockAvailability || cachedRow.stockAvailability || "-")}</strong>
        </div>
        <div class="gspn-alt-list">${rowsHtml}</div>
    `;

    box.querySelectorAll("[data-alt-add]").forEach((btn) => {
        btn.addEventListener("click", () => {
            const a = alts[Number(btn.dataset.altAdd)];
            if (a) addPartToCalculator({ ...a, model: partsUIState.modalModel });
        });
    });
    box.querySelectorAll("[data-alt-req]").forEach((btn) => {
        btn.addEventListener("click", () => {
            const a = alts[Number(btn.dataset.altReq)];
            if (a) addPartToRequest({ ...a, model: partsUIState.modalModel });
        });
    });
    box.querySelectorAll("[data-alt-lookup]").forEach((btn) => {
        btn.addEventListener("click", () => requestAlternatives(btn.dataset.altLookup));
    });
    el("btnRefreshKeAlt")?.addEventListener("click", () => queueAltJob(pn, partsUIState.modalSo, partsUIState.modalModel).then(renderAltBox));
    el("btnCloseKeAlt")?.addEventListener("click", () => {
        partsUIState.altPartNo = "";
        partsUIState.altJobId = null;
        renderAltBox();
    });
    getWorkerUI()?.updateAllIndicators?.();
}

async function requestAlternatives(partNo) {
    const cleanPn = String(partNo || "").trim().toUpperCase();
    if (!cleanPn) return;
    partsUIState.altPartNo = cleanPn;

    // If get_part_data already pre-fetched alternatives for this keyword-matched part, show them immediately
    const preFetchedRow = partsUIState.allRows.find(
        (r) => String(r.partNo || "").trim().toUpperCase() === cleanPn && r.alternativesChecked
    );
    if (preFetchedRow) {
        partsUIState.altJobId = null;
        partsUIState.altInfo = preFetchedRow.alternativesPartInfo || null;
        partsUIState.altRows = Array.isArray(preFetchedRow.alternatives) ? preFetchedRow.alternatives : [];
        renderAltBoxFromCache(cleanPn, preFetchedRow);
        return;
    }

    const existing = getAltJobsForPart(cleanPn);
    const completed = existing.find((j) => j.status === "completed");
    if (completed) {
        partsUIState.altJobId = completed.id;
        renderAltBox();
        return;
    }
    if (!isWorkerOnline()) {
        toast("No GSPN worker online to fetch alternatives.", "error");
        renderAltBox();
        return;
    }
    await queueAltJob(cleanPn, partsUIState.modalSo, partsUIState.modalModel);
    renderAltBox();
}

// ============================================================================
// Mobile-First Parts Viewer Modal (#gspnPartsModal)
// ============================================================================
const TABLE_COLS = [
    { key: "version", label: "Ver" },
    { key: "no", label: "No" },
    { key: "partNo", label: "Part No" },
    { key: "description", label: "Parts Description" },
    { key: "location", label: "Location" },
    { key: "status", label: "Status" },
    { key: "quantity", label: "Qty" },
    { key: "validFrom", label: "Valid From" },
    { key: "validTo", label: "Valid To" },
    { key: "unitPrice", label: "Unit Price" },
    { key: "stockAvailability", label: "Stock" },
    { key: "ppl", label: "PPL" },
    { key: "icPrice", label: "I/C Price" },
];

function getFilteredRows() {
    const keywords = parseKeywords(partsUIState.keywords);
    const activeColFilters = Object.entries(partsUIState.colFilters || {})
        .map(([k, v]) => [k, String(v || "").trim().toLowerCase()])
        .filter(([, v]) => v.length > 0);

    const filtered = partsUIState.allRows.filter((r) => {
        if (keywords.length > 0) {
            const hay = `${r.partNo || ""} ${r.techKeyword || ""} ${r.description || ""} ${r.location || ""}`.toLowerCase();
            if (!keywords.some((kw) => hay.includes(kw))) return false;
        }
        for (const [colKey, fVal] of activeColFilters) {
            const cellStr = colKey === "description"
                ? `${r.techKeyword || ""} ${r.description || ""}`.toLowerCase()
                : String(r[colKey] || "").toLowerCase();
            if (!cellStr.includes(fVal)) return false;
        }
        return true;
    });

    // Always prioritize rows with a matching technician keyword at the top (stable sort within each group)
    const withKeyword = [];
    const withoutKeyword = [];
    for (const r of filtered) {
        if (r.techKeyword && String(r.techKeyword).trim() !== "") withKeyword.push(r);
        else withoutKeyword.push(r);
    }
    return withKeyword.concat(withoutKeyword);
}

function updateSummaryText() {
    const summaryEl = el("gspnPartsSummary");
    if (!summaryEl) return;
    const total = partsUIState.allRows.length;
    const matched = partsUIState.filteredRows.length;
    const hasFilter =
        parseKeywords(partsUIState.keywords).length > 0 ||
        Object.values(partsUIState.colFilters || {}).some((v) => String(v || "").trim() !== "");
    const verTxt = partsUIState.modalVersions.length ? ` · Ver: ${partsUIState.modalVersions.join(", ")}` : "";
    summaryEl.textContent = hasFilter
        ? `${matched} match(es) out of ${total} part(s)${verTxt}`
        : `${total} part(s)${verTxt}`;
}

function buildInlineAltsHtml(row, rowIdx) {
    if (!row || !row.alternativesChecked) return "";
    const alts = Array.isArray(row.alternatives) ? row.alternatives : [];
    if (alts.length === 0) {
        const msg = row.alternativesError ? `Alt error: ${row.alternativesError}` : "No alternatives found";
        return `<div class="gspn-meta" style="margin-top:3px;font-size:11px;">${escapeHtml(msg)}</div>`;
    }
    const showReq = canRequestParts();
    const items = alts
        .map(
            (a, altIdx) => `
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:11.5px;margin-top:3px;">
                <span class="gspn-row-actions">
                    <button type="button" class="gspn-part-add-btn" data-inline-alt-row="${rowIdx}" data-inline-alt-idx="${altIdx}" title="Add alternative ${escapeHtml(a.partNo)} to calculator">+</button>
                    ${showReq ? `<button type="button" class="gspn-part-req-btn" data-inline-alt-req-row="${rowIdx}" data-inline-alt-req-idx="${altIdx}" title="Add ${escapeHtml(a.partNo)} to Request Parts">${REQ_ICON_SVG}</button>` : ""}
                </span>
                <button type="button" class="gspn-part-chip" data-part-alt="${escapeHtml(a.partNo)}">${escapeHtml(a.partNo)}</button>
                ${a.prime ? `<span class="gspn-meta">(${escapeHtml(a.prime)})</span>` : ""}
                <span>Price: <strong>${escapeHtml(a.unitPrice || "-")}</strong></span>
                <span>Stock: <strong>${escapeHtml(a.stockAvailability || "-")}</strong></span>
            </div>`
        )
        .join("");
    return `<div style="margin-top:4px;padding-top:4px;border-top:1px dashed var(--border-color,#334155);">${items}</div>`;
}

function buildTableRowsHtml(rowsToShow) {
    if (rowsToShow.length === 0) {
        return `<tr><td colspan="${TABLE_COLS.length + 1}" style="text-align:center;padding:12px;opacity:0.75;">No parts match the current filter(s).</td></tr>`;
    }
    const online = isWorkerOnline();
    const showReq = canRequestParts();
    return rowsToShow
        .map(
            (r, idx) => `
        <tr>
            <td style="text-align:center;"><span class="gspn-row-actions"><button type="button" class="gspn-part-add-btn" data-part-add="${idx}" title="Add to calculator">+</button>${showReq ? `<button type="button" class="gspn-part-req-btn" data-part-req="${idx}" title="Add to Request Parts">${REQ_ICON_SVG}</button>` : ""}</span></td>
            <td>${escapeHtml(r.version)}</td>
            <td>${escapeHtml(r.no)}</td>
            <td><button type="button" class="gspn-part-chip" data-part-alt="${escapeHtml(r.partNo)}" ${!online ? 'title="Worker offline"' : 'title="Get alternatives"'}>${escapeHtml(r.partNo)}</button></td>
            <td class="gspn-td-desc">${r.techKeyword ? `<span class="gspn-kw-badge">${escapeHtml(r.techKeyword)}</span> ` : ""}${escapeHtml(r.description)}${buildInlineAltsHtml(r, idx)}</td>
            <td>${escapeHtml(r.location)}</td>
            <td>${escapeHtml(r.status)}</td>
            <td style="text-align:right;">${escapeHtml(r.quantity)}</td>
            <td>${escapeHtml(r.validFrom)}</td>
            <td>${escapeHtml(r.validTo)}</td>
            <td style="text-align:right;font-weight:700;">${escapeHtml(r.unitPrice)}</td>
            <td>${escapeHtml(r.stockAvailability)}</td>
            <td>${escapeHtml(r.ppl)}</td>
            <td>${escapeHtml(r.icPrice)}</td>
        </tr>
    `
        )
        .join("");
}

function wireRowActions(scopeEl, rowsToShow) {
    if (!scopeEl) return;
    scopeEl.querySelectorAll("[data-part-add]").forEach((btn) => {
        btn.addEventListener("click", () => {
            const row = rowsToShow[Number(btn.dataset.partAdd)];
            if (row) addPartToCalculator(row);
        });
    });
    scopeEl.querySelectorAll("[data-part-req]").forEach((btn) => {
        btn.addEventListener("click", () => {
            const row = rowsToShow[Number(btn.dataset.partReq)];
            if (row) addPartToRequest(row);
        });
    });
    scopeEl.querySelectorAll("[data-inline-alt-row]").forEach((btn) => {
        btn.addEventListener("click", () => {
            const row = rowsToShow[Number(btn.dataset.inlineAltRow)];
            const alt = row && Array.isArray(row.alternatives) ? row.alternatives[Number(btn.dataset.inlineAltIdx)] : null;
            if (alt) addPartToCalculator({ ...alt, model: row.model || partsUIState.modalModel });
        });
    });
    scopeEl.querySelectorAll("[data-inline-alt-req-row]").forEach((btn) => {
        btn.addEventListener("click", () => {
            const row = rowsToShow[Number(btn.dataset.inlineAltReqRow)];
            const alt = row && Array.isArray(row.alternatives) ? row.alternatives[Number(btn.dataset.inlineAltReqIdx)] : null;
            if (alt) addPartToRequest({ ...alt, model: row.model || partsUIState.modalModel });
        });
    });
    scopeEl.querySelectorAll("[data-part-alt]").forEach((btn) => {
        btn.addEventListener("click", () => requestAlternatives(btn.dataset.partAlt));
    });
}

function getPagedSlice(rows) {
    const total = rows.length;
    const totalPages = Math.max(1, Math.ceil(total / PARTS_PAGE_SIZE));
    if (partsUIState.page >= totalPages) partsUIState.page = 0;
    if (partsUIState.page < 0) partsUIState.page = 0;
    const startIdx = partsUIState.page * PARTS_PAGE_SIZE;
    const rowsToShow = rows.slice(startIdx, startIdx + PARTS_PAGE_SIZE);
    return { rowsToShow, startIdx, endIdx: startIdx + rowsToShow.length, total, totalPages, page: partsUIState.page };
}

function buildPagerHtml(paged) {
    if (paged.total === 0) return "";
    const sizeSelectHtml = `<select data-parts-page-size title="Results per page" style="padding:2px 6px;font-size:11px;border:1px solid var(--border-color);border-radius:4px;background:var(--bg-color);color:var(--text-color);cursor:pointer;">${[20, 50, 100, 200, 300]
        .map((n) => `<option value="${n}"${PARTS_PAGE_SIZE === n ? " selected" : ""}>${n} / page</option>`)
        .join("")}</select>`;
    return `
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 4px;flex-wrap:wrap;">
            <button type="button" class="gspn-action-btn" data-parts-page="prev" ${paged.page <= 0 ? "disabled" : ""}>&larr; Prev</button>
            <span class="gspn-meta" style="display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap;justify-content:center;">Showing ${paged.startIdx + 1}–${paged.endIdx} of ${paged.total} ${sizeSelectHtml} (Page ${paged.page + 1}/${paged.totalPages})</span>
            <button type="button" class="gspn-action-btn" data-parts-page="next" ${paged.page >= paged.totalPages - 1 ? "disabled" : ""}>Next &rarr;</button>
        </div>
    `;
}

function wirePagerButtons(scopeEl, totalPages) {
    if (!scopeEl) return;
    scopeEl.querySelector('[data-parts-page="prev"]')?.addEventListener("click", () => {
        if (partsUIState.page > 0) {
            partsUIState.page--;
            renderPartsList();
        }
    });
    scopeEl.querySelector('[data-parts-page="next"]')?.addEventListener("click", () => {
        if (partsUIState.page < totalPages - 1) {
            partsUIState.page++;
            renderPartsList();
        }
    });
    scopeEl.querySelector('[data-parts-page-size]')?.addEventListener("change", (e) => {
        const next = Number(e.target.value);
        if ([20, 50, 100, 200, 300].includes(next)) {
            PARTS_PAGE_SIZE = next;
            partsUIState.page = 0;
            renderPartsList();
        }
    });
}

function refreshTableBodyInPlace() {
    partsUIState.filteredRows = getFilteredRows();
    updateSummaryText();
    const tbody = el("gspnPartsTableBody");
    if (!tbody) return;
    const paged = getPagedSlice(partsUIState.filteredRows);
    tbody.innerHTML = buildTableRowsHtml(paged.rowsToShow);
    wireRowActions(tbody, paged.rowsToShow);
    const pager = el("gspnPartsPager");
    if (pager) {
        pager.innerHTML = buildPagerHtml(paged);
        wirePagerButtons(pager, paged.totalPages);
    }
}

function renderPartsList() {
    const container = el("gspnPartsListContainer");
    const summaryEl = el("gspnPartsSummary");
    if (!container) return;

    // Pending version picker
    if (partsUIState.modalPendingVersions.length > 0) {
        const online = isWorkerOnline();
        if (summaryEl) summaryEl.textContent = `Select version(s) for ${partsUIState.modalModel}:`;
        container.innerHTML = `
            <div class="gspn-parts-status is-warn">
                Order <strong>${escapeHtml(partsUIState.modalSo)}</strong> has no version on file. GSPN found <strong>${partsUIState.modalPendingVersions.length}</strong> version(s) for <strong>${escapeHtml(partsUIState.modalModel)}</strong>:
            </div>
            <div class="gspn-version-grid">
                ${partsUIState.modalPendingVersions
                    .map((v, idx) => {
                        const verCode = typeof v === "string" ? v : (v?.version || "");
                        const verModel = typeof v === "object" && v?.model ? v.model : partsUIState.modalModel;
                        return `
                    <label class="gspn-version-item">
                        <input type="checkbox" class="gspn-ver-chk" value="${escapeHtml(verCode)}" ${idx === 0 ? "checked" : ""} />
                        <span>${escapeHtml(verCode)} <span class="gspn-meta">(${escapeHtml(verModel)})</span></span>
                    </label>
                `;
                    })
                    .join("")}
            </div>
            <div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap;">
                <button type="button" id="btnKeVerAll" class="gspn-action-btn">Select All</button>
                <button type="button" id="btnKeVerNone" class="gspn-action-btn">None</button>
                <button type="button" id="btnKeVerCollect" class="gspn-sync-btn ${online ? "is-online" : "is-offline"}" data-gspn-worker-indicator>${GEAR_SVG}<span>Collect Selected</span></button>
            </div>
        `;
        getWorkerUI()?.updateAllIndicators?.();
        el("btnKeVerAll")?.addEventListener("click", () => container.querySelectorAll(".gspn-ver-chk").forEach((c) => (c.checked = true)));
        el("btnKeVerNone")?.addEventListener("click", () => container.querySelectorAll(".gspn-ver-chk").forEach((c) => (c.checked = false)));
        el("btnKeVerCollect")?.addEventListener("click", async () => {
            const chosen = Array.from(container.querySelectorAll(".gspn-ver-chk:checked")).map((c) => c.value);
            if (chosen.length === 0) return toast("Select at least one version.", "error");
            await queuePartsJob(
                { so: partsUIState.modalSo, model: partsUIState.modalModel, selectedVersions: chosen, allVersions: false },
                `Get Parts: SO ${partsUIState.modalSo} (${chosen.join(", ")})`
            );
            closePartsModal();
        });
        return;
    }

    const total = partsUIState.allRows.length;
    partsUIState.allRows.forEach((row) => {
        if (row.techKeyword === undefined) {
            row.techKeyword = getTechKeywordForRow(row, partsUIState.modalModel);
        }
    });
    refineMainboardKeywords(partsUIState.allRows);

    partsUIState.filteredRows = getFilteredRows();
    updateSummaryText();

    if (total === 0) {
        container.innerHTML = `<div class="gspn-parts-status is-warn">No parts returned.</div>`;
        return;
    }

    const paged = getPagedSlice(partsUIState.filteredRows);
    const rowsToShow = paged.rowsToShow;

    if (partsUIState.viewMode === "table") {
        container.innerHTML = `
            <div class="gspn-parts-table-wrap">
                <table class="gspn-parts-table">
                    <thead>
                        <tr>
                            <th></th>
                            ${TABLE_COLS.map((c) => `<th>${escapeHtml(c.label)}</th>`).join("")}
                        </tr>
                        <tr class="gspn-col-filter-row">
                            <th style="text-align:center;"><button type="button" id="btnClearColFilters" class="gspn-sync-mini-link" title="Clear column filters">✕</button></th>
                            ${TABLE_COLS.map(
                                (c) => `<th><input type="text" class="gspn-col-filter-input" data-col-filter="${escapeHtml(c.key)}" value="${escapeHtml(partsUIState.colFilters[c.key] || "")}" placeholder="Filter..." /></th>`
                            ).join("")}
                        </tr>
                    </thead>
                    <tbody id="gspnPartsTableBody">${buildTableRowsHtml(rowsToShow)}</tbody>
                </table>
            </div>
            <div id="gspnPartsPager">${buildPagerHtml(paged)}</div>
        `;
        wireRowActions(el("gspnPartsTableBody"), rowsToShow);
        wirePagerButtons(el("gspnPartsPager"), paged.totalPages);
        container.querySelectorAll("[data-col-filter]").forEach((inp) => {
            inp.addEventListener("input", () => {
                partsUIState.colFilters[inp.dataset.colFilter] = inp.value;
                refreshTableBodyInPlace();
            });
        });
        el("btnClearColFilters")?.addEventListener("click", () => {
            partsUIState.colFilters = {};
            container.querySelectorAll("[data-col-filter]").forEach((inp) => (inp.value = ""));
            refreshTableBodyInPlace();
        });
    } else {
        if (rowsToShow.length === 0) {
            container.innerHTML = `<div class="gspn-parts-status is-warn">No parts matched "${escapeHtml(partsUIState.keywords)}". Try another keyword.</div>`;
            return;
        }
        container.innerHTML = `
            <div class="gspn-parts-cards">
                ${rowsToShow
                    .map(
                        (r, idx) => `
                    <div class="gspn-part-card">
                        <div class="gspn-part-card-top">
                            <button type="button" class="gspn-part-chip" data-part-alt="${escapeHtml(r.partNo)}">${escapeHtml(r.partNo)}</button>
                            ${r.techKeyword ? `<span class="gspn-kw-badge">${escapeHtml(r.techKeyword)}</span>` : ""}
                            ${r.version ? `<span class="gspn-ver-tag">${escapeHtml(r.version)}</span>` : ""}
                            <span class="gspn-row-actions" style="margin-left:auto;">
                                <button type="button" class="gspn-part-add-btn" data-part-add="${idx}" title="Add to calculator">+</button>
                                ${canRequestParts() ? `<button type="button" class="gspn-part-req-btn" data-part-req="${idx}" title="Add to Request Parts">${REQ_ICON_SVG}</button>` : ""}
                            </span>
                        </div>
                        <div class="gspn-part-card-desc">${escapeHtml(r.description)}</div>
                        <div class="gspn-part-card-meta">
                            <span>Qty: <strong>${escapeHtml(r.quantity || "-")}</strong></span>
                            <span>Price: <strong>${escapeHtml(r.unitPrice || "-")}</strong></span>
                            <span>Stock: <strong>${escapeHtml(r.stockAvailability || "-")}</strong></span>
                        </div>
                        ${buildInlineAltsHtml(r, idx)}
                        <details class="gspn-part-more">
                            <summary>More details</summary>
                            <div class="gspn-part-more-grid">
                                <span>Location: <strong>${escapeHtml(r.location || "-")}</strong></span>
                                <span>Status: <strong>${escapeHtml(r.status || "-")}</strong></span>
                                <span>Valid From: <strong>${escapeHtml(r.validFrom || "-")}</strong></span>
                                <span>Valid To: <strong>${escapeHtml(r.validTo || "-")}</strong></span>
                                <span>PPL: <strong>${escapeHtml(r.ppl || "-")}</strong></span>
                                <span>I/C Price: <strong>${escapeHtml(r.icPrice || "-")}</strong></span>
                            </div>
                        </details>
                    </div>
                `
                    )
                    .join("")}
            </div>
            <div id="gspnPartsPager">${buildPagerHtml(paged)}</div>
        `;
        wireRowActions(container, rowsToShow);
        wirePagerButtons(el("gspnPartsPager"), paged.totalPages);
    }
}

function openFromJob(job, initialKeywords = "") {
    if (!job) return;
    const modal = el("gspnPartsModal");
    if (!modal) return;
    const res = job.result || {};

    if (job.task_type === "get_part_alternatives") {
        partsUIState.modalSo = res.so || job.payload?.so || "";
        partsUIState.modalModel = res.model || job.payload?.model || "";
        partsUIState.altPartNo = res.partNo || job.payload?.partNo || "";
        partsUIState.altJobId = job.id;
        partsUIState.allRows = [];
        partsUIState.modalPendingVersions = [];
        partsUIState.modalVersions = [];
    } else {
        partsUIState.modalJobId = job.id;
        partsUIState.modalSo = res.so || job.payload?.so || "";
        partsUIState.modalModel = res.model || job.payload?.model || "";
        partsUIState.modalVersions = Array.isArray(res.versions) ? res.versions : res.version ? [res.version] : [];
        partsUIState.modalPendingVersions =
            res.status === "multiple_versions" && Array.isArray(res.versions) ? res.versions : [];
        partsUIState.allRows = Array.isArray(res.parts) ? res.parts.map((r) => ({ ...r })) : [];
        partsUIState.keywords = initialKeywords || partsUIState.dockKeywords || "";
        partsUIState.colFilters = {};
        partsUIState.altPartNo = "";
        partsUIState.altJobId = null;
        partsUIState.calcParts = [];
        partsUIState.calcSize = "";
        partsUIState.breakdownOpen = false;
        partsUIState.reqParts = [];
        partsUIState.reqStatus = "ST030";
        partsUIState.reqReason = "HP045";
        partsUIState.reqStatusComment = "";
        partsUIState.reqStatusCommentDirty = false;
        partsUIState.reqRepairDesc = "";
        partsUIState.reqRepairDescDirty = false;
    }

    const decoded = decodeSamsungModel(partsUIState.modalModel || "");
    const titleEl = el("gspnPartsModalTitle");
    if (titleEl) {
        titleEl.textContent = `GSPN Parts — SO ${partsUIState.modalSo || "—"}${partsUIState.modalModel ? ` (${partsUIState.modalModel})` : ""}`;
    }
    const badgeEl = el("gspnPartsDeviceBadge");
    if (badgeEl) {
        const text = [decoded.label, decoded.subType, decoded.sizeLabel].filter(Boolean).join(" • ");
        badgeEl.textContent = text;
        badgeEl.style.display = text && decoded.category !== "UNKNOWN" ? "inline-flex" : "none";
    }
    const kwInp = el("gspnPartsKeywordFilter");
    if (kwInp) kwInp.value = partsUIState.keywords;

    updateViewModeBtns();
    renderPartsModalCalculator();
    renderRequestBox();
    renderAltBox();
    renderPartsList();

    modal.classList.add("is-open");
}

function closePartsModal() {
    el("gspnPartsModal")?.classList.remove("is-open");
}

function updateViewModeBtns() {
    el("btnGspnViewCards")?.classList.toggle("is-active", partsUIState.viewMode === "cards");
    el("btnGspnViewTable")?.classList.toggle("is-active", partsUIState.viewMode === "table");
}

function attachToOrderModal(ticket) {
    if (!ticket) return;
    if (!partsUIState.dockTicket || String(partsUIState.dockTicket.so) !== String(ticket.so)) {
        partsUIState.dockExpanded = false;
        partsUIState.dockAllVersions = false;
        partsUIState.dockKeywords = "";
    }
    partsUIState.dockTicket = ticket;
    renderDock();
    loadCachedPartsForTicket(ticket);
}

function init() {
    const modal = el("gspnPartsModal");
    el("btnCloseGspnPartsModal")?.addEventListener("click", closePartsModal);
    modal?.addEventListener("click", (e) => {
        if (e.target === modal) closePartsModal();
    });
    el("btnGspnViewCards")?.addEventListener("click", () => {
        partsUIState.viewMode = "cards";
        updateViewModeBtns();
        renderPartsList();
    });
    el("btnGspnViewTable")?.addEventListener("click", () => {
        partsUIState.viewMode = "table";
        updateViewModeBtns();
        renderPartsList();
    });
    el("gspnPartsKeywordFilter")?.addEventListener("input", (e) => {
        partsUIState.keywords = e.target.value;
        renderPartsList();
    });

    window.addEventListener("gspn-worker-state-updated", () => {
        if (el("detailsModal")?.style.display === "flex" && partsUIState.dockTicket) {
            renderDock();
        }
        if (modal?.classList.contains("is-open") && partsUIState.altPartNo) {
            renderAltBox();
        }
    });
}

window.GspnPartsUI = {
    attachToOrderModal,
    openFromJob,
    closePartsModal,
};

if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
} else {
    init();
}
