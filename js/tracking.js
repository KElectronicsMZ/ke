// =====================================================================
// --- TRACKING PAGE: AI TECH FEEDBACK AUDIT (STRICTLY READ-ONLY TEST) ---
// =====================================================================
// Zero database writes. Reads profiles, repair_log, and orders only.
// Sends compact per-submission context to OpenRouter (default: meta-llama/llama-4-scout).

(function () {
    const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';
    const STORAGE_KEY_API = 'ke_ai_audit_openrouter_key';
    const STORAGE_KEY_MODEL = 'ke_ai_audit_model';
    const DEFAULT_MODEL = 'meta-llama/llama-4-scout';

    const DEFAULT_SYSTEM_RULES = `You are a strict, accurate QA auditor for K-Electronics (Samsung Authorized Service Center in Egypt).
Your job is to compare a field technician's ACTUAL Arabic/English comment against their selected choices, collected money, and the order's warranty status (I/O).

Valid KE System choices:
- Main Option ("main"):
  1. "Visit زيارة" -> Sub Options:
     - "Installation تركيب" (device installed for customer; counts as repaired/finished)
     - "In warranty ضمان" (warranty check/visit, no repair finished yet)
     - "Check up كشف" (out-of-warranty inspection/diagnosis, no repair finished yet)
  2. "Repair صيانة" -> Sub Options:
     - "In warranty ضمان" (actual repair completed under warranty)
     - "Out of warranty خارج الضمان" (actual repair completed out of warranty)
  3. "Cancel إلغاء" -> Sub Options:
     - "No answer لا يرد"
     - "Postpone تأجيل"
     - "Refused Repair رفض الصيانة"
  4. "No Visit بدون زيارة" (no sub option)
  5. "Scheduled تأجيل" (no sub option, customer postponed to a future date)

CRITICAL RULES:
1. ARABIC ↔ ENGLISH TECHNICIAN NAMES:
   - You will receive "known_technicians" (list of system usernames in English).
   - Technicians often write colleague names in Arabic in their comments (transliteration), e.g.:
     - "الديب" / "ديب" = "eldeeb" / "deep"
     - "علي" = "ali"
     - "محمد" = "mohamed"
     - "أحمد" / "احمد" = "ahmed"
     - "إبراهيم" / "ابراهيم" = "ibrahim"
     - "محمود" = "mahmoud"
     - "حسن" = "hassan"
     - "كريم" = "karim"
     - "عمرو" = "amr"
     - "مصطفى" = "mostafa"
   - If a comment says something like "قطع الغيار مع الديب" or "الجهاز مع علي", it means the spare parts or device are with ANOTHER technician/colleague in the system. That is a valid reason for "No Visit بدون زيارة" (or "not_tech_fault") — NEVER propose "Visit زيارة" in that case!

2. DO NOT CONTRADICT YOURSELF:
   - If visited = false, you must NEVER set proposed_main to "Visit زيارة".
   - If the technician selected "No Visit بدون زيارة" AND their comment confirms they did not visit (e.g., parts with another tech, customer not home, no answer, postponed), then it is NOT a mismatch with "Visit زيارة". Use "pass" if the choice fits, or "not_tech_fault" if it was outside the tech's control (with proposed_main = "" if No Visit is already right).
   - If the technician selected "Scheduled تأجيل" AND their comment says they postponed to another day (e.g. "يؤجل إلى الغد", "تم التأجيل ليوم الخميس", "تأجيل للسبت"), that is a "pass" (or "not_tech_fault" if customer requested the postponement — do NOT mark it "needs_edit"!).
   - Only use "needs_edit" when the technician's selected choice or collected money ACTUALLY conflicts with what their comment says.

3. "NEEDS PARTS" vs "REPAIR COMPLETED" (VERY IMPORTANT):
   - "تحتاج إلى" / "يحتاج إلى" / "محتاج" / "محتاجة" / "مطلوب" / "طلب قطع" / "needs" / "requires" + part names (e.g. "تحتاج إلى صمام بارد +طلمبه"):
     -> This means the repair is NOT FINISHED yet! It is an inspection/evaluation stating what the device needs.
     -> NEVER propose "Repair صيانة" for a "needs parts" comment!
     -> "Visit زيارة" with sub "Check up كشف" OR "In warranty ضمان" is VALID (pass). For In-Warranty orders (LP/LB/IW/IN), zero money is collected anyway so either Visit or No Visit with 0 money can be valid.
   - Visited and inspected/quoted/requested parts/photographed the label (e.g. "تمت الزيارة", "عند الوصول للعميل", "تم تصوير الليبل", "تم الكشف") WITHOUT finishing repair or installing -> "Visit زيارة" (sub: "In warranty ضمان" if IW/LP/LB, or "Check up كشف" if OW).
   - Actually repaired/fixed/replaced part/device works now (e.g. "تم تغيير", "تم اصلاح", "تم الإصلاح", "شغال", "تمام") -> MUST be "Repair صيانة" (NOT "Visit زيارة").
   - Installed the device ("تم التركيب", "تركيب جهاز") -> "Visit زيارة" - "Installation تركيب".

3B. WARRANTY (I/O) CODES IN SAMSUNG GSPN / KE SYSTEM:
   - "LP", "LB", "IW", "IN", "IN WARRANTY" = IN WARRANTY (NO monetary value collected for checkup or repair!).
   - "OW", "OUT", "OUT OF WARRANTY" = OUT OF WARRANTY (customer pays).
   - "NA" or empty = UNKNOWN warranty status (do not guess Out of Warranty if unknown).
   - NEVER propose "Out of warranty خارج الضمان" when order_warranty_io is LP, LB, IW, or IN!

4. MONEY COLLECTED:
   - If the comment mentions money collected (e.g. "تم تحصيل", "تحصيل مبلغ", "اخدنا", "العميل دفع", or a clear price/fee paid) with a number, that exact number MUST match tech_entered_collected_money.
   - If order I/O is In Warranty (IW / In Warranty) AND collected > 0 -> flag "iw_money_collected" (verdict: "needs_edit" unless comment clearly justifies an exception).
   - If comment mentions money collected with amount X but collected == 0 or collected != X -> verdict: "needs_edit", proposed_collected = X.

5. NOT TECHNICIAN'S FAULT ("not_tech_fault"):
   - Outside the technician's control: "العميل مش موجود", "العميل أجل الزيارة", "العميل يريد التأجيل", "قطع الغيار لم تصل", "العميل لا يرد", "الغاء من العميل", "رفض التكلفة", "العنوان خطأ", or "قطع الغيار مع <another tech>".
   - If the tech already chose "No Visit بدون زيارة" or "Scheduled تأجيل" or "Cancel إلغاء" appropriately, keep proposed_main = "" and proposed_sub = "".

6. EMPTY / MEANINGLESS COMMENT ("no_comment"):
   - If raw_tech_comment is empty, only punctuation, or meaningless (e.g. ".", "تم", "ok") with no explanation -> verdict: "no_comment".

7. END_TECH:
   - end_tech is expected to be set ONLY for "Repair صيانة" or "Installation تركيب".

Respond with STRICT JSON ONLY (no markdown fences, no extra text):
{
  "verdict": "pass" | "needs_edit" | "not_tech_fault" | "no_comment",
  "confidence": 0.9,
  "proposed_main": "exact main option from list above or empty string if unchanged",
  "proposed_sub": "exact sub option from list above or empty string if none/unchanged",
  "proposed_collected": null,
  "extracted_money_from_comment": null,
  "visited": true,
  "not_tech_fault_reason": "short reason if verdict is not_tech_fault, else empty string",
  "rule_flags": ["short codes like repair_as_visit, install_as_visit, money_mismatch, iw_money_collected, no_visit_as_visit, empty_comment, wrong_sub_option, parts_with_other_tech"],
  "explanation_ar": "شرح مختصر وواضح بالعربية",
  "explanation_en": "Short clear English explanation"
}`;

    const VERDICT_META = {
        all: { label: 'All', color: '#607d8b', bg: 'rgba(96,125,139,0.16)' },
        pending: { label: 'Pending', color: '#546e7a', bg: 'rgba(84,110,122,0.15)' },
        pass: { label: 'Pass', color: '#2e7d32', bg: 'rgba(46,125,50,0.18)' },
        needs_edit: { label: 'Needs Edit', color: '#c62828', bg: 'rgba(198,40,40,0.18)' },
        not_tech_fault: { label: 'Not Tech Fault', color: '#ef6c00', bg: 'rgba(239,108,0,0.18)' },
        no_comment: { label: 'Empty Comment', color: '#6a1b9a', bg: 'rgba(106,27,154,0.18)' },
        no_action: { label: 'Silent / Un-acted', color: '#8e24aa', bg: 'rgba(142,36,170,0.18)' },
        error: { label: 'Error', color: '#d84315', bg: 'rgba(216,67,21,0.18)' }
    };

    const VALID_MAIN_OPTIONS = new Set([
        'Visit زيارة',
        'No Visit بدون زيارة',
        'Repair صيانة',
        'Cancel إلغاء',
        'Scheduled تأجيل'
    ]);

    let auditItems = [];
    let activeFilter = 'all';
    let isRunning = false;
    let stopRequested = false;
    let activeModalItemId = null;
    let lastInspectedItemId = null;
    let usageTotals = { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0, cost: 0 };
    let orderCache = {};
    let knownTechUsernames = [];

    // DOM refs
    const btnTracking = document.getElementById('btnTracking');
    const trackingPage = document.getElementById('trackingPage');
    const trackingHubBtn = document.getElementById('trackingHubBtn');
    const localMenuPage = document.getElementById('menuPage');

    const apiKeyInput = document.getElementById('aiAuditApiKey');
    const btnToggleKey = document.getElementById('btnAiToggleKey');
    const btnClearKey = document.getElementById('btnAiClearKey');
    const modelSelect = document.getElementById('aiAuditModel');
    const customModelInput = document.getElementById('aiAuditCustomModel');
    const concurrencySelect = document.getElementById('aiAuditConcurrency');
    const rulesTextarea = document.getElementById('aiAuditSystemRules');
    const btnResetRules = document.getElementById('btnAiResetRules');

    const singleSoInput = document.getElementById('aiAuditSingleSo');
    const btnRunSingle = document.getElementById('btnAiRunSingle');

    const dateFromInput = document.getElementById('aiAuditDateFrom');
    const dateToInput = document.getElementById('aiAuditDateTo');
    const btnPreset10d = document.getElementById('btnAiPreset10d');
    const btnPresetToday = document.getElementById('btnAiPresetToday');
    const includeUnactedChk = document.getElementById('aiAuditIncludeUnacted');
    const maxItemsInput = document.getElementById('aiAuditMaxItems');
    const btnLoadBatch = document.getElementById('btnAiLoadBatch');
    const btnRunBatch = document.getElementById('btnAiRunBatch');
    const btnStopBatch = document.getElementById('btnAiStopBatch');

    const progressBox = document.getElementById('aiAuditProgressBox');
    const statusText = document.getElementById('aiAuditStatusText');
    const usageText = document.getElementById('aiAuditUsageText');
    const progressBar = document.getElementById('aiAuditProgressBar');

    const summaryBar = document.getElementById('aiAuditSummaryBar');
    const filterChips = document.getElementById('aiAuditFilterChips');
    const searchInput = document.getElementById('aiAuditSearchInput');
    const btnExportCsv = document.getElementById('btnAiExportCsv');
    const resultsBody = document.getElementById('aiAuditResultsBody');

    const modalEl = document.getElementById('trackingAuditModal');
    const modalTitle = document.getElementById('trackingAuditModalTitle');
    const modalBody = document.getElementById('trackingAuditModalBody');
    const closeModalBtn = document.getElementById('closeTrackingAuditModalBtn');
    const btnAuditCloseBottom = document.getElementById('btnAuditCloseBottom');
    const btnAuditOpenFullOrder = document.getElementById('btnAuditOpenFullOrder');
    const btnAuditRetryOne = document.getElementById('btnAuditRetryOne');

    // ---------------- Helpers ----------------
    function esc(val) {
        return String(val ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    function toHtmlDate(d) {
        const y = d.getFullYear();
        const m = String(d.getMonth() + 1).padStart(2, '0');
        const day = String(d.getDate()).padStart(2, '0');
        return `${y}-${m}-${day}`;
    }

    function htmlDateToDbDate(htmlDate) {
        if (!htmlDate) return '';
        const parts = htmlDate.split('-');
        if (parts.length !== 3) return '';
        return `${parts[2]}-${parts[1]}-${parts[0]}`;
    }

    function buildDbDateRange(fromHtml, toHtml) {
        const dates = [];
        const start = new Date(`${fromHtml}T00:00:00`);
        const end = new Date(`${toHtml}T00:00:00`);
        if (isNaN(start.getTime()) || isNaN(end.getTime()) || start > end) return dates;
        const cur = new Date(start);
        let guard = 0;
        while (cur <= end && guard < 120) {
            const dd = String(cur.getDate()).padStart(2, '0');
            const mm = String(cur.getMonth() + 1).padStart(2, '0');
            const yyyy = cur.getFullYear();
            dates.push(`${dd}-${mm}-${yyyy}`);
            cur.setDate(cur.getDate() + 1);
            guard++;
        }
        return dates;
    }

    function getSelectedModel() {
        if (modelSelect && modelSelect.value === '__custom__') {
            return (customModelInput?.value || '').trim() || DEFAULT_MODEL;
        }
        return modelSelect?.value || DEFAULT_MODEL;
    }

    function getApiKey() {
        return (apiKeyInput?.value || '').trim();
    }

    function isInWarranty(ioVal) {
        const s = String(ioVal || '').trim().toLowerCase();
        return s === 'iw' || s === 'lp' || s === 'lb' || s === 'in' || s === 'in warranty' || s.includes('in warranty');
    }

    function getWarrantyMeaning(ioVal) {
        const s = String(ioVal || '').trim().toUpperCase();
        if (!s || s === 'NA' || s === 'N/A' || s === 'UNKNOWN') return 'UNKNOWN';
        if (s === 'LP' || s === 'LB' || s === 'IW' || s === 'IN' || s.includes('IN WARRANTY')) {
            return 'IN WARRANTY (No money collected for checkup or repair)';
        }
        if (s === 'OW' || s === 'OUT' || s.includes('OUT OF WARRANTY')) {
            return 'OUT OF WARRANTY';
        }
        return s;
    }

    function stripAutoPrefix(fullComment) {
        let txt = String(fullComment || '').trim();
        let labTag = '';
        const labMatch = txt.match(/^\[([^\]]+)\]\s*/);
        if (labMatch) {
            labTag = labMatch[1];
            txt = txt.slice(labMatch[0].length).trim();
        }
        // KE ticket_actions.js builds: "<prefix> | <typedComment>"
        const pipeIdx = txt.indexOf('|');
        let prefix = '';
        let actualComment = txt;
        if (pipeIdx !== -1) {
            prefix = txt.slice(0, pipeIdx).trim();
            actualComment = txt.slice(pipeIdx + 1).trim();
        }
        return { labTag, prefix, actualComment };
    }

    function parseCollectedReason(reasonStr) {
        const s = String(reasonStr || '').trim();
        if (!s) return { main: '', sub: '' };
        const parts = s.split(' - ');
        return {
            main: (parts[0] || '').trim(),
            sub: parts.slice(1).join(' - ').trim()
        };
    }

    function computeRuleFlags(item) {
        const flags = [];
        if (item.kind === 'unacted') {
            flags.push('silent_no_feedback');
            return flags;
        }
        const actual = (item.actualComment || '').trim();
        if (!actual || actual === '.' || actual === '-' || actual.length < 2) {
            flags.push('empty_comment');
        }
        const collected = Number(item.log.collected) || 0;
        if (isInWarranty(item.order?.io) && collected > 0) {
            flags.push('iw_money_collected');
        }
        const { main, sub } = parseCollectedReason(item.log.collected_reason);
        const shouldHaveEndTech = (main === 'Repair صيانة' || sub === 'Installation تركيب');
        const hasEndTech = Boolean((item.log.end_tech || '').trim());
        if (shouldHaveEndTech !== hasEndTech) {
            flags.push('end_tech_mismatch');
        }
        if (/(تحصيل|مبلغ|دفع|جنيه|ج\.م|مدفوع|فلوس|\bmoney\b|\bpaid\b|\begp\b)/i.test(actual)) {
            flags.push('comment_mentions_money');
        }
        if (collected > 0 && !actual) {
            flags.push('money_without_comment');
        }
        return flags;
    }

    function getOrderPartsSummary(order) {
        if (!order) return '';
        const list = [];
        for (let i = 1; i <= 5; i++) {
            const p = String(order[`part_${i}`] || '').trim();
            const q = String(order[`qty_${i}`] || '').trim();
            if (p && p.toUpperCase() !== 'EMPTY') {
                list.push(`${p}${q && q.toUpperCase() !== 'EMPTY' ? ` x${q}` : ''}`);
            }
        }
        return list.join(', ');
    }

    function extractJsonObject(text) {
        if (!text) return null;
        let cleaned = String(text).trim();
        cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
        try {
            return JSON.parse(cleaned);
        } catch (_) {
            const start = cleaned.indexOf('{');
            const end = cleaned.lastIndexOf('}');
            if (start !== -1 && end > start) {
                try {
                    return JSON.parse(cleaned.slice(start, end + 1));
                } catch (_) {
                    return null;
                }
            }
            return null;
        }
    }

    function updateProgress(current, total, message) {
        if (!progressBox) return;
        progressBox.style.display = 'block';
        const pct = total > 0 ? Math.min(100, Math.round((current / total) * 100)) : 0;
        progressBar.style.width = `${pct}%`;
        statusText.textContent = message || `${current} / ${total} (${pct}%)`;
        const costStr = usageTotals.cost > 0 ? ` • Est. $${usageTotals.cost.toFixed(5)}` : '';
        usageText.textContent = `Tokens: ${usageTotals.prompt_tokens.toLocaleString()} in / ${usageTotals.completion_tokens.toLocaleString()} out${costStr}`;
    }

    function setRunningState(running) {
        isRunning = running;
        if (btnStopBatch) {
            btnStopBatch.disabled = !running;
            btnStopBatch.style.opacity = running ? '1' : '0.5';
        }
        if (btnRunBatch) btnRunBatch.disabled = running;
        if (btnLoadBatch) btnLoadBatch.disabled = running;
        if (btnRunSingle) btnRunSingle.disabled = running;
    }

    // ---------------- Read-Only Supabase Queries ----------------
    async function fetchProfilesRoleMap() {
        const rows = await fetchAllRecords('profiles');
        const techSet = new Set();
        const roleMap = {};
        (rows || []).forEach(p => {
            const u = normalizeDbUsername(p.username || '');
            const r = String(p.role || '').toLowerCase();
            if (!u) return;
            roleMap[u] = r;
            if (r.includes('technician') && !r.includes('driver')) {
                techSet.add(u);
            }
        });
        knownTechUsernames = Array.from(techSet).sort();
        return { techSet, roleMap };
    }

    async function fetchOrdersMap(soList) {
        const unique = [...new Set((soList || []).map(s => String(s || '').trim()).filter(Boolean))];
        const missing = unique.filter(so => !orderCache[so]);
        if (missing.length > 0) {
            const rows = await fetchAllRecords('orders', 'so', missing);
            (rows || []).forEach(o => {
                if (o && o.so) orderCache[String(o.so).trim()] = o;
            });
        }
        return orderCache;
    }

    async function loadSingleOrderItems(soNumber) {
        const cleanSo = String(soNumber || '').trim();
        if (!cleanSo) return [];

        const [{ data: orderRow, error: orderErr }, { data: logs, error: logErr }] = await Promise.all([
            supabaseClient.from('orders').select('*').eq('so', cleanSo).maybeSingle(),
            supabaseClient.from('repair_log').select('*').eq('so', cleanSo)
        ]);

        if (orderErr) throw new Error('Failed to load order: ' + orderErr.message);
        if (logErr) throw new Error('Failed to load repair_log: ' + logErr.message);
        if (!orderRow && (!logs || logs.length === 0)) {
            throw new Error(`Order ${cleanSo} not found in orders or repair_log.`);
        }
        if (orderRow) orderCache[cleanSo] = orderRow;

        const { techSet, roleMap } = await fetchProfilesRoleMap();

        // Sort newest first
        const sortedLogs = (logs || []).slice().sort((a, b) => {
            const toKey = r => `${(r.assign_date || '').split('-').reverse().join('-')}T${r.assign_time || '00:00'}`;
            return toKey(b).localeCompare(toKey(a));
        });

        // Pick technician submissions (status === 'back_office' and submitted by tech, or has collected_reason)
        const techLogs = sortedLogs.filter(l => {
            const actor = normalizeDbUsername(l.assigned_by || '');
            const isTech = techSet.has(actor) || (!roleMap[actor] && Boolean((l.collected_reason || '').trim()));
            return l.status === 'back_office' && (isTech || Boolean((l.collected_reason || '').trim()));
        });

        const built = techLogs.map((log, idx) => {
            const parsed = stripAutoPrefix(log.comment);
            const item = {
                id: `${cleanSo}_${log.assign_date || ''}_${log.assign_time || ''}_${idx}`,
                kind: 'feedback',
                so: cleanSo,
                log,
                order: orderRow || null,
                tech: normalizeDbUsername(log.assigned_by || ''),
                labTag: parsed.labTag,
                autoPrefix: parsed.prefix,
                actualComment: parsed.actualComment,
                ruleFlags: [],
                verdict: 'pending',
                ai: null,
                error: ''
            };
            item.ruleFlags = computeRuleFlags(item);
            return item;
        });

        if (built.length === 0) {
            // Check if assigned to a tech with no feedback
            const lastAssign = sortedLogs.find(l => l.status === 'Technician' && (l.assigned_tech || '').trim());
            if (lastAssign) {
                const item = {
                    id: `${cleanSo}_unacted_single`,
                    kind: 'unacted',
                    so: cleanSo,
                    log: lastAssign,
                    order: orderRow || null,
                    tech: normalizeDbUsername(lastAssign.assigned_tech || ''),
                    labTag: '',
                    autoPrefix: '',
                    actualComment: '(No technician feedback submitted yet)',
                    ruleFlags: ['silent_no_feedback'],
                    verdict: 'no_action',
                    ai: {
                        explanation_ar: 'تم تعيين الأوردر للفني ولم يرسل أي تعليق أو تحديث عليه حتى الآن.',
                        explanation_en: 'Order was assigned to this technician, with no feedback submitted.'
                    },
                    error: ''
                };
                built.push(item);
            }
        }

        return built;
    }

    async function loadBatchItems(fromHtml, toHtml, includeUnacted) {
        const dbDates = buildDbDateRange(fromHtml, toHtml);
        if (dbDates.length === 0) throw new Error('Invalid date range.');

        updateProgress(10, 100, `Loading profiles & repair_log for ${dbDates.length} day(s)...`);
        const [{ techSet }, logs] = await Promise.all([
            fetchProfilesRoleMap(),
            fetchAllRecords('repair_log', 'assign_date', dbDates)
        ]);

        const techFeedbackLogs = [];
        const assignments = [];
        const feedbackKeySet = new Set();

        (logs || []).forEach(l => {
            const so = String(l.so || '').trim();
            if (!so) return;
            const actor = normalizeDbUsername(l.assigned_by || '');
            const assignedTech = normalizeDbUsername(l.assigned_tech || '');

            if (l.status === 'back_office' && (techSet.has(actor) || Boolean((l.collected_reason || '').trim()))) {
                techFeedbackLogs.push(l);
                feedbackKeySet.add(`${so}__${actor}`);
            } else if (l.status === 'Technician' && assignedTech && techSet.has(assignedTech)) {
                assignments.push(l);
            }
        });

        // Deduplicate un-acted assignments by (so, tech)
        const unactedMap = new Map();
        if (includeUnacted) {
            assignments.forEach(a => {
                const so = String(a.so || '').trim();
                const tech = normalizeDbUsername(a.assigned_tech || '');
                const key = `${so}__${tech}`;
                if (!feedbackKeySet.has(key) && !unactedMap.has(key)) {
                    unactedMap.set(key, a);
                }
            });
        }

        const allSos = [
            ...techFeedbackLogs.map(l => l.so),
            ...Array.from(unactedMap.values()).map(a => a.so)
        ];

        updateProgress(55, 100, `Loading order details for ${new Set(allSos).size} SO(s)...`);
        await fetchOrdersMap(allSos);

        const items = techFeedbackLogs.map((log, idx) => {
            const so = String(log.so || '').trim();
            const parsed = stripAutoPrefix(log.comment);
            const item = {
                id: `fb_${so}_${log.assign_date || ''}_${log.assign_time || ''}_${idx}`,
                kind: 'feedback',
                so,
                log,
                order: orderCache[so] || null,
                tech: normalizeDbUsername(log.assigned_by || ''),
                labTag: parsed.labTag,
                autoPrefix: parsed.prefix,
                actualComment: parsed.actualComment,
                ruleFlags: [],
                verdict: 'pending',
                ai: null,
                error: ''
            };
            item.ruleFlags = computeRuleFlags(item);
            return item;
        });

        Array.from(unactedMap.values()).forEach((a, idx) => {
            const so = String(a.so || '').trim();
            const tech = normalizeDbUsername(a.assigned_tech || '');
            items.push({
                id: `ua_${so}_${tech}_${idx}`,
                kind: 'unacted',
                so,
                log: a,
                order: orderCache[so] || null,
                tech,
                labTag: '',
                autoPrefix: '',
                actualComment: '(No technician feedback submitted in selected range)',
                ruleFlags: ['silent_no_feedback'],
                verdict: 'no_action',
                ai: {
                    explanation_ar: 'تم إسناد الأوردر للفني خلال الفترة المحددة دون إرسال أي تعليق أو نتيجة زيارة.',
                    explanation_en: 'Order was assigned to this technician in the selected range with no feedback submitted.'
                },
                error: ''
            });
        });

        // Sort newest first (feedback first, then silent)
        items.sort((a, b) => {
            const toKey = it => `${(it.log.assign_date || '').split('-').reverse().join('-')}T${it.log.assign_time || '00:00'}`;
            return toKey(b).localeCompare(toKey(a));
        });

        updateProgress(100, 100, `Loaded ${techFeedbackLogs.length} tech feedback item(s) + ${unactedMap.size} silent/un-acted order(s).`);
        return items;
    }

    // ---------------- OpenRouter AI Call ----------------
    async function evaluateItemWithAI(item) {
        if (item.kind === 'unacted') {
            item.verdict = 'no_action';
            return item;
        }

        const apiKey = getApiKey();
        if (!apiKey) {
            throw new Error('Please paste your OpenRouter API key first.');
        }

        const model = getSelectedModel();
        const systemPrompt = (rulesTextarea?.value || '').trim() || DEFAULT_SYSTEM_RULES;
        const { main, sub } = parseCollectedReason(item.log.collected_reason);

        const payloadForModel = {
            so: item.so,
            assign_date: item.log.assign_date || '',
            assign_time: item.log.assign_time || '',
            technician: item.tech,
            known_technicians: knownTechUsernames,
            order_warranty_io: item.order?.io || 'UNKNOWN',
            order_warranty_meaning: getWarrantyMeaning(item.order?.io),
            order_model: item.order?.model || '',
            order_service_type: item.order?.service_type || '',
            order_current_status: item.order?.status || '',
            order_gspn_status_comment: item.order?.status_comment || '',
            order_parts: getOrderPartsSummary(item.order),
            tech_selected_main: main,
            tech_selected_sub: sub,
            tech_selected_collected_reason: item.log.collected_reason || '',
            tech_entered_collected_money: Number(item.log.collected) || 0,
            tech_end_tech_set: Boolean((item.log.end_tech || '').trim()),
            carried_in_tag: item.labTag || '',
            raw_tech_comment: item.actualComment || '',
            deterministic_flags: item.ruleFlags
        };

        const body = {
            model,
            temperature: 0.1,
            max_tokens: 450,
            messages: [
                { role: 'system', content: systemPrompt },
                { role: 'user', content: `Evaluate this technician submission:\n${JSON.stringify(payloadForModel, null, 2)}` }
            ]
        };

        const resp = await fetch(OPENROUTER_URL, {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${apiKey}`,
                'Content-Type': 'application/json',
                'HTTP-Referer': window.location.origin || 'https://kesystem.local',
                'X-Title': 'KE System AI Tech Audit Test'
            },
            body: JSON.stringify(body)
        });

        const data = await resp.json().catch(() => ({}));
        if (!resp.ok) {
            const errMsg = data?.error?.message || `HTTP ${resp.status}`;
            throw new Error(errMsg);
        }

        const usage = data?.usage || {};
        usageTotals.prompt_tokens += Number(usage.prompt_tokens) || 0;
        usageTotals.completion_tokens += Number(usage.completion_tokens) || 0;
        usageTotals.total_tokens += Number(usage.total_tokens) || 0;
        if (typeof usage.cost === 'number') {
            usageTotals.cost += usage.cost;
        }

        const content = data?.choices?.[0]?.message?.content || '';
        const parsed = extractJsonObject(content);
        if (!parsed || typeof parsed !== 'object') {
            item.verdict = 'error';
            item.error = 'Model returned non-JSON: ' + content.slice(0, 140);
            item.ai = { raw_response: content };
            return item;
        }

        let verdict = String(parsed.verdict || '').toLowerCase().trim();
        if (!['pass', 'needs_edit', 'not_tech_fault', 'no_comment'].includes(verdict)) {
            verdict = item.ruleFlags.includes('empty_comment') ? 'no_comment' : 'needs_edit';
        }

        // Normalize proposed main option if returned slightly off
        const propMain = String(parsed.proposed_main || '').trim();
        if (propMain && !VALID_MAIN_OPTIONS.has(propMain)) {
            parsed.proposed_main = propMain;
        }

        // Guard against self-contradiction: if model explicitly says visited=false,
        // it must NOT propose "Visit زيارة" (e.g. "قطع الغيار مع الديب" + "No Visit").
        if (parsed.visited === false && String(parsed.proposed_main || '').trim() === 'Visit زيارة') {
            parsed.proposed_main = '';
            parsed.proposed_sub = '';
            parsed.rule_flags = Array.isArray(parsed.rule_flags) ? parsed.rule_flags : [];
            if (!parsed.rule_flags.includes('contradiction_guarded')) {
                parsed.rule_flags.push('contradiction_guarded');
            }
            if (main === 'No Visit بدون زيارة' || main === 'Scheduled تأجيل' || main === 'Cancel إلغاء') {
                const moneyMatches = parsed.proposed_collected === null || parsed.proposed_collected === undefined ||
                    Number(parsed.proposed_collected) === (Number(item.log.collected) || 0);
                if (moneyMatches && !item.ruleFlags.includes('iw_money_collected')) {
                    verdict = 'not_tech_fault';
                }
            }
        }

        item.verdict = verdict;
        item.error = '';
        item.ai = parsed;
        return item;
    }

    async function runEvaluationQueue(targetItems) {
        if (!targetItems || targetItems.length === 0) return;
        const apiKey = getApiKey();
        if (!apiKey) {
            alert('Please paste your OpenRouter API key (sk-or-v1-...) first.');
            apiKeyInput?.focus();
            return;
        }

        stopRequested = false;
        setRunningState(true);

        const concurrency = Math.max(1, Math.min(8, Number(concurrencySelect?.value) || 3));
        let done = 0;
        let idx = 0;
        const total = targetItems.length;

        updateProgress(0, total, `Evaluating ${total} item(s) with ${getSelectedModel()}...`);

        async function worker() {
            while (!stopRequested) {
                const currentIndex = idx++;
                if (currentIndex >= total) break;
                const item = targetItems[currentIndex];
                try {
                    await evaluateItemWithAI(item);
                } catch (err) {
                    item.verdict = 'error';
                    item.error = err.message || String(err);
                }
                done++;
                updateProgress(done, total, stopRequested
                    ? `Stopping... (${done}/${total})`
                    : `Evaluated ${done} / ${total} (${getSelectedModel()})`
                );
                if (done % 2 === 0 || done === total) {
                    renderAll();
                }
            }
        }

        await Promise.all(Array.from({ length: Math.min(concurrency, total) }, () => worker()));
        setRunningState(false);
        updateProgress(done, total, stopRequested
            ? `Stopped at ${done} / ${total}.`
            : `Completed ${done} / ${total} evaluation(s).`
        );
        renderAll();
    }

    // ---------------- Rendering ----------------
    function renderSummary() {
        const counts = {
            total: auditItems.length,
            pass: 0,
            needs_edit: 0,
            not_tech_fault: 0,
            no_comment: 0,
            no_action: 0,
            pending: 0,
            error: 0
        };
        auditItems.forEach(it => {
            if (counts[it.verdict] !== undefined) counts[it.verdict]++;
        });

        const cards = [
            { key: 'all', title: 'Total Items', count: counts.total, color: 'var(--text-color)' },
            { key: 'pass', title: 'Pass ✅', count: counts.pass, color: '#2e7d32' },
            { key: 'needs_edit', title: 'Needs Edit ⚠️', count: counts.needs_edit, color: '#c62828' },
            { key: 'not_tech_fault', title: 'Not Tech Fault 🟠', count: counts.not_tech_fault, color: '#ef6c00' },
            { key: 'no_comment', title: 'Empty Comment 🟣', count: counts.no_comment, color: '#6a1b9a' },
            { key: 'no_action', title: 'Silent / Un-acted', count: counts.no_action, color: '#8e24aa' },
            { key: 'pending', title: 'Pending', count: counts.pending, color: '#546e7a' },
            { key: 'error', title: 'Errors', count: counts.error, color: '#d84315' }
        ];

        summaryBar.innerHTML = cards.map(c => `
            <button type="button" data-card-filter="${c.key}" style="background: var(--card-bg); border: 1px solid ${activeFilter === c.key ? c.color : 'var(--border-color)'}; border-top: 3px solid ${c.color}; border-radius: 6px; padding: 10px 12px; text-align: center; cursor: pointer; color: var(--text-color);">
                <div style="font-size: 11px; opacity: 0.85; font-weight: bold;">${c.title}</div>
                <div style="font-size: 22px; font-weight: 900; color: ${c.color}; margin-top: 2px;">${c.count}</div>
            </button>
        `).join('');

        summaryBar.querySelectorAll('[data-card-filter]').forEach(btn => {
            btn.addEventListener('click', () => {
                activeFilter = btn.dataset.cardFilter;
                renderAll();
            });
        });

        const chipKeys = ['all', 'needs_edit', 'not_tech_fault', 'no_comment', 'no_action', 'pass', 'pending', 'error'];
        filterChips.innerHTML = chipKeys.map(k => {
            const meta = VERDICT_META[k];
            const isAct = activeFilter === k;
            const n = k === 'all' ? counts.total : counts[k];
            return `<button type="button" data-chip-filter="${k}" style="padding: 5px 10px; font-size: 11px; font-weight: bold; border-radius: 999px; cursor: pointer; border: 1px solid ${meta.color}; background: ${isAct ? meta.color : meta.bg}; color: ${isAct ? '#fff' : meta.color};">${meta.label} (${n})</button>`;
        }).join('');

        filterChips.querySelectorAll('[data-chip-filter]').forEach(btn => {
            btn.addEventListener('click', () => {
                activeFilter = btn.dataset.chipFilter;
                renderAll();
            });
        });

        if (btnExportCsv) btnExportCsv.disabled = auditItems.length === 0;
    }

    function getFilteredItems() {
        const q = (searchInput?.value || '').trim().toLowerCase();
        return auditItems.filter(it => {
            if (activeFilter !== 'all' && it.verdict !== activeFilter) return false;
            if (!q) return true;
            const hay = [
                it.so,
                it.tech,
                it.log.collected_reason,
                it.actualComment,
                it.order?.io,
                it.ai?.explanation_ar,
                it.ai?.explanation_en,
                it.ai?.proposed_main,
                it.ai?.proposed_sub,
                (it.ruleFlags || []).join(' ')
            ].join(' ').toLowerCase();
            return hay.includes(q);
        });
    }

    function renderBadge(verdict) {
        const m = VERDICT_META[verdict] || VERDICT_META.pending;
        return `<span style="display:inline-block; padding:3px 8px; border-radius:999px; font-size:11px; font-weight:bold; background:${m.bg}; color:${m.color}; border:1px solid ${m.color}; white-space:nowrap;">${esc(m.label)}</span>`;
    }

    function renderTable() {
        const filtered = getFilteredItems();
        if (filtered.length === 0) {
            resultsBody.innerHTML = `<tr><td colspan="11" style="padding: 26px; text-align: center; opacity: 0.7;">${auditItems.length === 0 ? 'No data loaded yet. Test a single SO or load a multi-day batch sample.' : 'No items match the current filter/search.'}</td></tr>`;
            return;
        }

        resultsBody.innerHTML = filtered.map((it, idx) => {
            const meta = VERDICT_META[it.verdict] || VERDICT_META.pending;
            const money = Number(it.log.collected) || 0;
            const ioRaw = it.order?.io || '—';
            const iw = isInWarranty(ioRaw);

            let proposedHtml = '';
            if (it.verdict === 'error') {
                proposedHtml = `<span style="color:#d84315;">${esc(it.error)}</span>`;
            } else if (it.ai) {
                const propParts = [];
                if (it.ai.proposed_main || it.ai.proposed_sub) {
                    propParts.push(`<strong>${esc([it.ai.proposed_main, it.ai.proposed_sub].filter(Boolean).join(' - '))}</strong>`);
                }
                if (it.ai.proposed_collected !== null && it.ai.proposed_collected !== undefined && it.ai.proposed_collected !== '') {
                    propParts.push(`<strong style="color:#c62828;">Money: ${esc(it.ai.proposed_collected)}</strong>`);
                }
                const reasonText = it.ai.explanation_ar || it.ai.explanation_en || '';
                proposedHtml = `${propParts.length ? propParts.join(' • ') + '<br>' : ''}<span style="opacity:0.9;">${esc(reasonText)}</span>`;
            } else if (it.ruleFlags.length > 0) {
                proposedHtml = `<span style="opacity:0.75;">Flags: ${esc(it.ruleFlags.join(', '))}</span>`;
            } else {
                proposedHtml = `<span style="opacity:0.55;">Waiting for AI evaluation…</span>`;
            }

            const isLastInspected = it.id === lastInspectedItemId;
            const inspectBtnStyle = isLastInspected
                ? 'padding: 4px 10px; font-size: 11px; cursor: pointer; background: #0288d1; color: #fff; border: 2px solid #81d4fa; border-radius: 4px; font-weight: 900; box-shadow: 0 0 0 2px rgba(2,136,209,0.35);'
                : 'padding: 4px 10px; font-size: 11px; cursor: pointer; background: var(--btn-bg); color: var(--text-color); border: 1px solid var(--border-color); border-radius: 4px; font-weight: bold;';
            const rowBgStyle = isLastInspected ? 'background: rgba(2,136,209,0.14);' : '';

            return `
                <tr style="border-bottom: 1px solid var(--border-color); border-left: 4px solid ${meta.color}; ${rowBgStyle}">
                    <td style="padding: 7px 8px; opacity: 0.7;">${idx + 1}</td>
                    <td style="padding: 7px 8px;">${renderBadge(it.verdict)}</td>
                    <td style="padding: 7px 8px; font-weight: bold; white-space: nowrap;">${esc(it.so)}</td>
                    <td style="padding: 7px 8px; white-space: nowrap;">${esc(it.log.assign_date || '')}<br><span style="opacity:0.65; font-size:11px;">${esc(it.log.assign_time || '')}</span></td>
                    <td style="padding: 7px 8px; white-space: nowrap;">${esc(it.tech || '—')}</td>
                    <td style="padding: 7px 8px; white-space: nowrap; font-weight:bold; color:${iw ? '#2e7d32' : '#ef6c00'};">${esc(ioRaw)}${iw ? ' <span style="font-size:10px; opacity:0.8;">(IW)</span>' : ''}</td>
                    <td style="padding: 7px 8px; max-width: 170px;">${it.kind === 'unacted' ? '<em style="opacity:0.7;">Assigned (no feedback)</em>' : esc(it.log.collected_reason || '—')}</td>
                    <td style="padding: 7px 8px; text-align: right; font-weight: bold; color: ${iw && money > 0 ? '#c62828' : 'inherit'};">${money > 0 ? money : '0'}</td>
                    <td style="padding: 7px 8px; direction: auto; max-width: 280px; word-break: break-word;">${it.labTag ? `<span style="font-size:10px; background:rgba(25,118,210,0.15); color:#1976d2; padding:1px 5px; border-radius:4px; margin-inline-end:4px;">${esc(it.labTag)}</span>` : ''}${esc(it.actualComment || '(empty)')}</td>
                    <td style="padding: 7px 8px; direction: auto; max-width: 280px; word-break: break-word;">${proposedHtml}</td>
                    <td style="padding: 7px 8px; text-align: center; white-space: nowrap;">
                        <button type="button" data-inspect-id="${esc(it.id)}" style="${inspectBtnStyle}">${isLastInspected ? 'Viewing/Last' : 'Inspect'}</button>
                    </td>
                </tr>
            `;
        }).join('');

        resultsBody.querySelectorAll('[data-inspect-id]').forEach(btn => {
            btn.addEventListener('click', () => openAuditModal(btn.dataset.inspectId));
        });
    }

    function renderAll() {
        renderSummary();
        renderTable();
    }

    function openAuditModal(itemId) {
        const item = auditItems.find(x => x.id === itemId);
        if (!item) return;
        activeModalItemId = itemId;
        lastInspectedItemId = itemId;
        renderTable();

        modalTitle.textContent = `Audit Detail — SO: ${item.so}`;
        const o = item.order || {};
        const ai = item.ai || {};
        const { main: techMain, sub: techSub } = parseCollectedReason(item.log.collected_reason);
        const techMoney = Number(item.log.collected) || 0;
        const techEndSet = Boolean((item.log.end_tech || '').trim());

        const propMain = String(ai.proposed_main || '').trim();
        const propSub = String(ai.proposed_sub || '').trim();
        const propMoney = (ai.proposed_collected !== null && ai.proposed_collected !== undefined && ai.proposed_collected !== '')
            ? Number(ai.proposed_collected)
            : null;
        const extMoney = (ai.extracted_money_from_comment !== null && ai.extracted_money_from_comment !== undefined && ai.extracted_money_from_comment !== '')
            ? ai.extracted_money_from_comment
            : null;

        // Paired color palette linking LEFT (Tech Submission) ↔ RIGHT (AI Evaluation)
        const PAIR = {
            main: { color: '#42a5f5', bg: 'rgba(66,165,245,0.14)', label: 'Main Option' },
            sub: { color: '#26a69a', bg: 'rgba(38,166,154,0.14)', label: 'Sub Option' },
            money: { color: '#ffca28', bg: 'rgba(255,202,40,0.14)', label: 'Money' },
            visited: { color: '#ab47bc', bg: 'rgba(171,71,188,0.14)', label: 'Visit / End Tech' }
        };

        const mainDiff = Boolean(propMain && propMain !== techMain);
        const subDiff = Boolean(propSub && propSub !== techSub);
        const moneyDiff = Boolean(propMoney !== null && propMoney !== techMoney);

        const pairRow = (pair, label, valueHtml, statusMark = '') => `
            <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; padding:6px 8px; margin:5px 0; border-left:4px solid ${pair.color}; background:${pair.bg}; border-radius:4px;">
                <span style="font-size:12px; font-weight:bold; color:${pair.color}; white-space:nowrap;">${label}</span>
                <span style="font-size:12px; text-align:right; word-break:break-word;">${valueHtml}${statusMark ? ` <span style="margin-left:4px; font-weight:bold;">${statusMark}</span>` : ''}</span>
            </div>
        `;

        const flagHtml = (item.ruleFlags || []).length
            ? item.ruleFlags.map(f => `<span style="display:inline-block; background:rgba(239,108,0,0.18); color:#ef6c00; border:1px solid #ef6c00; border-radius:999px; padding:2px 8px; font-size:11px; margin:2px 4px 2px 0;">${esc(f)}</span>`).join('')
            : '<span style="opacity:0.6;">None</span>';

        const expectedVisitedText = ai.visited === true ? 'Yes' : ai.visited === false ? 'No' : '—';
        const techVisitedGuess = techMain === 'Visit زيارة' || techMain === 'Repair صيانة';
        const visitedMark = (ai.visited === true || ai.visited === false)
            ? (ai.visited === techVisitedGuess ? '<span style="color:#66bb6a;">✓</span>' : '<span style="color:#ef5350;">≠</span>')
            : '';

        modalBody.innerHTML = `
            <div style="display:flex; flex-wrap:wrap; gap:8px; align-items:center; margin-bottom:10px; font-size:11px; padding:6px 10px; background:var(--bg-color); border:1px solid var(--border-color); border-radius:6px;">
                <strong style="opacity:0.8;">Color Match Key:</strong>
                <span style="color:${PAIR.main.color}; font-weight:bold;">■ Main Option</span>
                <span style="color:${PAIR.sub.color}; font-weight:bold;">■ Sub Option</span>
                <span style="color:${PAIR.money.color}; font-weight:bold;">■ Collected Money</span>
                <span style="color:${PAIR.visited.color}; font-weight:bold;">■ Visit / End Tech</span>
            </div>
            <div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap:12px;">
                <div style="background:var(--bg-color); border:1px solid var(--border-color); border-radius:6px; padding:12px;">
                    <h4 style="margin:0 0 8px 0;">Order &amp; Technician Submission</h4>
                    <div style="font-size:12px; line-height:1.55;">
                        <div><strong>SO:</strong> ${esc(item.so)}</div>
                        <div><strong>Tech:</strong> ${esc(item.tech || '—')}</div>
                        <div><strong>Date / Time:</strong> ${esc(item.log.assign_date || '')} ${esc(item.log.assign_time || '')}</div>
                        <div><strong>Warranty (I/O):</strong> ${esc(o.io || 'UNKNOWN')}</div>
                        <div><strong>Model:</strong> ${esc(o.model || '—')}</div>
                        <div><strong>Serial:</strong> ${esc(o.serial || '—')}</div>
                        <div><strong>Order Status:</strong> ${esc(o.status || '—')}</div>
                        <div><strong>Parts:</strong> ${esc(getOrderPartsSummary(o) || 'None')}</div>
                    </div>
                    <hr style="border-color:var(--border-color); margin:8px 0;">
                    ${pairRow(PAIR.main, 'Tech Main Choice', esc(techMain || '—'))}
                    ${pairRow(PAIR.sub, 'Tech Sub Choice', esc(techSub || '(none)'))}
                    ${pairRow(PAIR.money, 'Collected Money', esc(techMoney))}
                    ${pairRow(PAIR.visited, 'End Tech Set', esc(item.log.end_tech || '(empty)') + (techEndSet ? ' (Repaired/Install)' : ''))}
                    <div style="margin-top:8px; font-size:12px;"><strong>Rule Flags:</strong><br>${flagHtml}</div>
                </div>
                <div style="background:var(--bg-color); border:1px solid var(--border-color); border-radius:6px; padding:12px;">
                    <h4 style="margin:0 0 8px 0;">AI Evaluation (${esc(getSelectedModel())})</h4>
                    <div style="margin-bottom:8px;"><strong>Verdict:</strong> ${renderBadge(item.verdict)} ${ai.confidence !== undefined ? `<span style="font-size:11px; opacity:0.75;">(conf: ${esc(ai.confidence)})</span>` : ''}</div>
                    ${item.error ? `<div style="color:#d84315; margin-bottom:8px;"><strong>Error:</strong> ${esc(item.error)}</div>` : ''}
                    ${pairRow(PAIR.main, 'Proposed Main', propMain ? esc(propMain) : '<em style="opacity:0.7;">(keep current)</em>', mainDiff ? '<span style="color:#ef5350;">≠</span>' : '<span style="color:#66bb6a;">✓</span>')}
                    ${pairRow(PAIR.sub, 'Proposed Sub', propSub ? esc(propSub) : '<em style="opacity:0.7;">(keep current)</em>', subDiff ? '<span style="color:#ef5350;">≠</span>' : '<span style="color:#66bb6a;">✓</span>')}
                    ${pairRow(PAIR.money, 'Proposed / Extracted Money', `${propMoney !== null ? esc(propMoney) : '—'} <span style="opacity:0.7;">(from text: ${extMoney !== null ? esc(extMoney) : '—'})</span>`, moneyDiff ? '<span style="color:#ef5350;">≠</span>' : '<span style="color:#66bb6a;">✓</span>')}
                    ${pairRow(PAIR.visited, 'Visited?', expectedVisitedText, visitedMark)}
                    ${ai.not_tech_fault_reason ? `<div style="margin-top:6px; font-size:12px;"><strong>Not Tech Fault Reason:</strong> ${esc(ai.not_tech_fault_reason)}</div>` : ''}
                    <hr style="border-color:var(--border-color); margin:8px 0;">
                    <div style="direction:rtl; text-align:right; margin-bottom:6px;"><strong>التوضيح:</strong> ${esc(ai.explanation_ar || '—')}</div>
                    <div><strong>Explanation:</strong> ${esc(ai.explanation_en || '—')}</div>
                </div>
            </div>
            <div style="margin-top:12px; background:var(--bg-color); border:1px solid var(--border-color); border-radius:6px; padding:12px;">
                <div style="font-size:12px; font-weight:bold; margin-bottom:4px;">Technician's Actual Typed Comment</div>
                <div style="direction:auto; white-space:pre-wrap; padding:8px; background:var(--card-bg); border:1px solid var(--border-color); border-radius:4px;">${esc(item.actualComment || '(empty)')}</div>
                <div style="font-size:11px; opacity:0.7; margin-top:8px;"><strong>Full Stored repair_log.comment:</strong> ${esc(item.log.comment || '(empty)')}</div>
            </div>
        `;

        if (btnAuditRetryOne) btnAuditRetryOne.style.display = item.kind === 'feedback' ? 'inline-block' : 'none';
        if (btnAuditOpenFullOrder) btnAuditOpenFullOrder.style.display = item.order ? 'inline-block' : 'none';
        modalEl.style.display = 'flex';
    }

    function exportCsv() {
        const headers = [
            'verdict', 'so', 'assign_date', 'assign_time', 'tech', 'io', 'model',
            'collected_reason', 'collected', 'end_tech', 'actual_comment', 'rule_flags',
            'proposed_main', 'proposed_sub', 'proposed_collected', 'extracted_money',
            'visited', 'not_tech_fault_reason', 'explanation_ar', 'explanation_en', 'error'
        ];
        const rows = getFilteredItems().map(it => {
            const ai = it.ai || {};
            return {
                verdict: it.verdict,
                so: it.so,
                assign_date: it.log.assign_date || '',
                assign_time: it.log.assign_time || '',
                tech: it.tech || '',
                io: it.order?.io || '',
                model: it.order?.model || '',
                collected_reason: it.log.collected_reason || '',
                collected: Number(it.log.collected) || 0,
                end_tech: it.log.end_tech || '',
                actual_comment: it.actualComment || '',
                rule_flags: (it.ruleFlags || []).join('|'),
                proposed_main: ai.proposed_main || '',
                proposed_sub: ai.proposed_sub || '',
                proposed_collected: ai.proposed_collected ?? '',
                extracted_money: ai.extracted_money_from_comment ?? '',
                visited: ai.visited ?? '',
                not_tech_fault_reason: ai.not_tech_fault_reason || '',
                explanation_ar: ai.explanation_ar || '',
                explanation_en: ai.explanation_en || '',
                error: it.error || ''
            };
        });
        const csv = '\uFEFF' + Papa.unparse({ fields: headers, data: rows.map(r => headers.map(h => r[h])) });
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `ke_ai_tech_audit_${dateFromInput.value || 'test'}_to_${dateToInput.value || 'test'}.csv`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
    }

    // ---------------- Init & Listeners ----------------
    function initDefaults() {
        if (rulesTextarea && !rulesTextarea.value) {
            rulesTextarea.value = DEFAULT_SYSTEM_RULES;
        }
        const savedKey = localStorage.getItem(STORAGE_KEY_API);
        if (savedKey && apiKeyInput) apiKeyInput.value = savedKey;

        const savedModel = localStorage.getItem(STORAGE_KEY_MODEL);
        if (savedModel && modelSelect) {
            const exists = Array.from(modelSelect.options).some(o => o.value === savedModel);
            if (exists) {
                modelSelect.value = savedModel;
            } else {
                modelSelect.value = '__custom__';
                if (customModelInput) {
                    customModelInput.style.display = 'block';
                    customModelInput.value = savedModel;
                }
            }
        }

        const now = new Date();
        const tenDaysAgo = new Date(now);
        tenDaysAgo.setDate(tenDaysAgo.getDate() - 9);
        if (dateFromInput && !dateFromInput.value) dateFromInput.value = toHtmlDate(tenDaysAgo);
        if (dateToInput && !dateToInput.value) dateToInput.value = toHtmlDate(now);
        renderAll();
    }

    if (btnTracking) {
        btnTracking.addEventListener('click', () => {
            document.querySelectorAll('.page.active').forEach(page => page.classList.remove('active'));
            if (trackingPage) trackingPage.classList.add('active');
            initDefaults();
        });
    }

    if (trackingHubBtn) {
        trackingHubBtn.addEventListener('click', () => {
            if (trackingPage) trackingPage.classList.remove('active');
            if (localMenuPage) localMenuPage.classList.add('active');
        });
    }

    apiKeyInput?.addEventListener('input', () => {
        const v = apiKeyInput.value.trim();
        if (v) localStorage.setItem(STORAGE_KEY_API, v);
        else localStorage.removeItem(STORAGE_KEY_API);
    });

    btnToggleKey?.addEventListener('click', () => {
        if (!apiKeyInput) return;
        apiKeyInput.type = apiKeyInput.type === 'password' ? 'text' : 'password';
    });

    btnClearKey?.addEventListener('click', () => {
        if (apiKeyInput) apiKeyInput.value = '';
        localStorage.removeItem(STORAGE_KEY_API);
    });

    modelSelect?.addEventListener('change', () => {
        if (modelSelect.value === '__custom__') {
            if (customModelInput) customModelInput.style.display = 'block';
        } else {
            if (customModelInput) customModelInput.style.display = 'none';
            localStorage.setItem(STORAGE_KEY_MODEL, modelSelect.value);
        }
    });

    customModelInput?.addEventListener('input', () => {
        const v = customModelInput.value.trim();
        if (v) localStorage.setItem(STORAGE_KEY_MODEL, v);
    });

    btnResetRules?.addEventListener('click', () => {
        if (rulesTextarea) rulesTextarea.value = DEFAULT_SYSTEM_RULES;
    });

    btnPreset10d?.addEventListener('click', () => {
        const now = new Date();
        const from = new Date(now);
        from.setDate(from.getDate() - 9);
        if (dateFromInput) dateFromInput.value = toHtmlDate(from);
        if (dateToInput) dateToInput.value = toHtmlDate(now);
    });

    btnPresetToday?.addEventListener('click', () => {
        const now = new Date();
        if (dateFromInput) dateFromInput.value = toHtmlDate(now);
        if (dateToInput) dateToInput.value = toHtmlDate(now);
    });

    btnRunSingle?.addEventListener('click', async () => {
        const so = (singleSoInput?.value || '').trim();
        if (!so) {
            alert('Please paste an SO number first.');
            singleSoInput?.focus();
            return;
        }
        try {
            setRunningState(true);
            usageTotals = { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0, cost: 0 };
            updateProgress(20, 100, `Loading SO ${so} from Supabase (read-only)...`);
            const items = await loadSingleOrderItems(so);
            auditItems = items;
            activeFilter = 'all';
            renderAll();
            setRunningState(false);

            const toEval = items.filter(it => it.kind === 'feedback');
            if (toEval.length > 0) {
                await runEvaluationQueue(toEval);
            } else {
                updateProgress(100, 100, `Loaded SO ${so}: no technician feedback rows to evaluate.`);
            }
        } catch (err) {
            setRunningState(false);
            updateProgress(0, 100, 'Error: ' + err.message);
            alert('Single SO Test Error: ' + err.message);
        }
    });

    btnLoadBatch?.addEventListener('click', async () => {
        try {
            setRunningState(true);
            usageTotals = { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0, cost: 0 };
            auditItems = await loadBatchItems(dateFromInput.value, dateToInput.value, Boolean(includeUnactedChk?.checked));
            activeFilter = 'all';
            renderAll();
        } catch (err) {
            updateProgress(0, 100, 'Error: ' + err.message);
            alert('Batch Load Error: ' + err.message);
        } finally {
            setRunningState(false);
        }
    });

    btnRunBatch?.addEventListener('click', async () => {
        try {
            if (auditItems.length === 0 || auditItems.every(it => it.verdict !== 'pending' && it.verdict !== 'error')) {
                setRunningState(true);
                usageTotals = { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0, cost: 0 };
                auditItems = await loadBatchItems(dateFromInput.value, dateToInput.value, Boolean(includeUnactedChk?.checked));
                activeFilter = 'all';
                renderAll();
                setRunningState(false);
            }
            const maxItems = Math.max(1, Math.min(2000, Number(maxItemsInput?.value) || 150));
            const queue = auditItems.filter(it => it.kind === 'feedback' && (it.verdict === 'pending' || it.verdict === 'error')).slice(0, maxItems);
            if (queue.length === 0) {
                alert('No pending technician feedback items to evaluate.');
                return;
            }
            await runEvaluationQueue(queue);
        } catch (err) {
            setRunningState(false);
            alert('Batch Run Error: ' + err.message);
        }
    });

    btnStopBatch?.addEventListener('click', () => {
        stopRequested = true;
    });

    searchInput?.addEventListener('input', () => renderTable());
    btnExportCsv?.addEventListener('click', exportCsv);

    closeModalBtn?.addEventListener('click', () => { modalEl.style.display = 'none'; });
    btnAuditCloseBottom?.addEventListener('click', () => { modalEl.style.display = 'none'; });

    btnAuditOpenFullOrder?.addEventListener('click', () => {
        const item = auditItems.find(x => x.id === activeModalItemId);
        if (item?.order && typeof openViewOnlyModal === 'function') {
            modalEl.style.display = 'none';
            openViewOnlyModal(item.order);
        }
    });

    btnAuditRetryOne?.addEventListener('click', async () => {
        const item = auditItems.find(x => x.id === activeModalItemId);
        if (!item || item.kind !== 'feedback') return;
        try {
            item.verdict = 'pending';
            item.error = '';
            await runEvaluationQueue([item]);
            openAuditModal(item.id);
        } catch (err) {
            alert('Retry Error: ' + err.message);
        }
    });

    initDefaults();
})();
