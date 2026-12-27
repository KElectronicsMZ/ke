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

    // Configurable list of internal/workshop technicians whose OW repairs are paid by the customer at pickup
    const INTERNAL_LAB_TECHS = new Set(['hussein']);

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
1. ARABIC ↔ ENGLISH TECHNICIAN & STAFF NAMES:
   - You will receive "known_technicians" (list of system usernames in English).
   - Technicians often write colleague/staff names in Arabic in their comments, e.g.:
     - "الديب" / "ديب" = "eldeeb"
     - "فرغلى" / "فرغلي" = "farghaly"
     - "معتز" = "moataz"
     - "إبراهيم" / "ابراهيم" = "ebrahim"
     - "صالح" = "saleh"
     - "أسامة" / "اسامه" = "osama"
     - "علي" = "ali"
     - "عوض" = "awad"
     - "شادي" = "shady"
     - "فوزي" = "fawzy"
     - "مؤمن" = "moamen"
     - "ياسر" = "yasser"
     - "فلاش" = "flash"
     - "بيشو" / "بيشوى" / "مرقس" / "مصطفى حنفي" / "خلف الله" / "جابر" = coordinators/managers/drivers/accounts in the company.
   - If a comment says something like "قطع الغيار مع الديب", "البارت مع الديب", or "الجهاز مع علي", it means the spare parts or device are with ANOTHER colleague. That is a valid reason for "No Visit بدون زيارة" (verdict: "not_tech_fault") — NEVER propose "Visit زيارة" in that case!

2. DO NOT CONTRADICT YOURSELF:
   - If visited = false, you must NEVER set proposed_main to "Visit زيارة".
   - PHONE CALL ONLY = NO VISIT: If the comment says "تم الاتصال بالعميل" / "تم التواصل مع العميل" / "كلمت العميل" / "افاد ان الثلاجة/الغسالة/الشاشة اشتغلت" (and does NOT say the tech actually visited/inspected/repaired at the home), then visited = false! If the tech chose "Visit زيارة", you MUST return verdict = "needs_edit", proposed_main = "No Visit بدون زيارة", proposed_sub = "".
   - If tech_selected_main is "Visit زيارة" and you are KEEPING it (proposed_main = "" or "Visit زيارة"), then visited MUST be true (unless the comment clearly says the tech did NOT visit, e.g., phone call only, phone triage, parts not arrived, or lab "under test").
   - NEVER return verdict = "needs_edit" when proposed_main is unchanged/empty, proposed_sub is unchanged/empty, AND proposed_collected is null/unchanged (with no iw_money_collected / money_mismatch / end_tech_mismatch / phone_call_as_visit issue). If there is no contradiction between the comment and the selected choices, verdict MUST be "pass"!
   - If the technician selected "No Visit بدون زيارة" AND their comment confirms they did not visit (parts not arrived, backorder, parts with another tech, customer not home, no answer, wrong number, out of coverage, branch transfer, postponed, duplicate SO, phone triage quote only), use "pass" or "not_tech_fault" (with proposed_main = "" if No Visit is already right).
   - If the technician selected "Scheduled تأجيل" AND their comment says they postponed to another day (e.g. "اجل للسبت", "يؤجل للغد", "تم التأجيل ليوم الخميس", "يريد الزيارة غدا"), that is a "pass" or "not_tech_fault" — NEVER mark it "needs_edit"!
   - Only use "needs_edit" when the technician's selected choice or collected money ACTUALLY conflicts with what their comment says.

3. DECISION TABLE — "NEEDS PARTS" / DIAGNOSIS / PARTIAL REPAIR (NOT FINISHED):
   - "Repair صيانة" is ONLY when the device is TOTALLY FIXED with NO remaining parts needed and NO pending trials (including simple on-site fixes without parts like "تسليك درين", "ضبط اتزان", "تنظيف الفلتر", "برمجة/سوفت وير").
   - When the comment says the device needs parts ("تحتاج إلى", "يحتاج إلى", "يلزم", "محتاج", "مطلوب", "طلب قطع", "needs", "requires") OR is a partial repair (installed one part, tested, still needs another part):
     -> NEVER choose or propose "Repair صيانة"!
     -> Follow THIS exact 3-row table (do NOT assume "needs parts" means the tech visited!):
        * Row A — OW + NO MONEY (order_warranty_io == "OW" AND tech_entered_collected_money == 0 AND no mention of paying now/earlier or refusing visit fee AND is_internal_lab_tech == false):
          => main = "No Visit بدون زيارة", sub = "", visited = false.
          (If tech chose "Repair صيانة" or "Visit زيارة", return verdict = "needs_edit", proposed_main = "No Visit بدون زيارة", proposed_sub = "", visited = false!)
          Example: IO="OW", collected=0, tech="Repair - Out of warranty", comment="يلزم طقم ليدات والعميل موافق على التكلفه" => verdict="needs_edit", proposed_main="No Visit بدون زيارة", proposed_sub="", visited=false.
        * Row B — OW + MONEY (order_warranty_io == "OW" AND tech_entered_collected_money > 0 OR comment says visited/paid/refused visit fee):
          => main = "Visit زيارة", sub = "Check up كشف", visited = true.
          Example: IO="OW", collected=300, tech="Visit - Check up", comment="الجهاز يحتاج إلى كارته انفرتر" => verdict="pass", proposed_main="", proposed_sub="", visited=true.
        * Row C — IN WARRANTY (order_warranty_io is "LP"/"LB"/"IW"/"IN"):
          => If tech visited (e.g. partial repair or "Visit زيارة"): main = "Visit زيارة", sub = "In warranty ضمان", visited = true (NEVER "Out of warranty"!).
          Example: IO="LP", collected=0, tech="Visit - In warranty", comment="تم تركيب صمام بارد وبعد التجربه الجهاز يحتاج سير" => verdict="pass", proposed_main="", proposed_sub="", visited=true.
          => If customer only asked for a price quote / no visit requested: main = "No Visit بدون زيارة", sub = "", visited = false.
   - Actually repaired/fixed/replaced part and device works now with no more parts needed ("تم تغيير", "تم اصلاح", "خالص تغيير ...", "شغال", "تمام") -> "Repair صيانة".
   - No-fault / unnecessary visit (problem could have been solved without a visit) -> collecting a visit fee is valid in out-of-warranty (OW).
   - Installed the device ("تم التركيب", "تركيب جهاز") -> "Visit زيارة" - "Installation تركيب".
   - Delivery of attachments WITHOUT repairing the device itself (e.g. remote "تسليم ريموت", spare part, mobile phone): a delivery fee (same concept as visit fee) applies regardless of device warranty status.

4. WARRANTY (I/O) CODES & PAID EXCEPTIONS ON LP/IW:
   - "LP", "LB", "IW", "IN", "IN WARRANTY" = IN WARRANTY (company-financed; normally 0 EGP collected).
   - "OW", "OUT", "OUT OF WARRANTY" = OUT OF WARRANTY (customer-financed; customer pays visit/repair fees).
   - "NA" or empty = UNKNOWN warranty status (do not guess Out of Warranty if unknown).
   - IMPORTANT PAID EXCEPTIONS ON LP/IW: Even when order_warranty_io is LP/LB/IW/IN, collecting money IS VALID for:
     * Physical damage / customer misuse ("مكسور", "كسر", "سوء استخدام", "سوق استخدام", broken open-cell/panel).
     * Non-warranty extra services like fridge door reversal/moving doors ("نقل الابواب") or door gasket adjustment ("ضبط كاوتش الباب").
   - For normal in-warranty repairs/checkups (no misuse/extra service), collected > 0 -> flag "iw_money_collected" and verdict "needs_edit".

5. INTERNAL / WORKSHOP TECHNICIANS (e.g. is_internal_lab_tech = true, such as "hussein"):
   - Internal technicians fix carried-in devices at the branch; customers pay at pickup later.
   - Therefore, collected = 0 on "Repair صيانة - Out of warranty خارج الضمان" is EXPECTED and VALID (do NOT flag missing money unless the comment itself explicitly says cash was collected now).

6. LAB "UNDER TEST" vs "سحب للمعمل" (TAKEN FOR THE LAB):
   - "تحت اختبار التسريب" / "تحت الاختبار" / "under test" (clearly stated as under test) -> Lab technician testing in the lab; did NOT visit the customer himself (visited = false).
   - "سحب للمعمل" / "تم السحب" / "مسحوب للمعمل" -> Technician DID visit the customer and picked up the device to take it to the lab (visited = true).

7. MONEY COLLECTED & ARABIC-INDIC DIGITS:
   - Always read Arabic-Indic digits accurately: ٠=0, ١=1, ٢=2, ٣=3, ٤=4, ٥=5, ٦=6, ٧=7, ٨=8, ٩=9 (e.g. "٣٩٠" = 390, NOT 300!).
   - Never assume a hardcoded fee like 300 is the only valid amount; always compare the exact amount mentioned in the comment against tech_entered_collected_money.
   - If the comment explicitly states cash was collected now (e.g. "تم تحصيل 300", "تحصيل ٣٩٠", "تحصيل 5240") and collected == 0 or collected != X -> verdict: "needs_edit", proposed_collected = X, flag "money_mismatch".

8. PREVIOUSLY COLLECTED / PAID AT BRANCH / DEDUCTED FEE / ACCOUNT / DEPOSIT:
   - If the comment says money was collected BEFORE ("تم تحصيل ... من قبل", "مسبقا"), paid at the branch ("دفع في الفرع"), via a named account/driver ("على حساب خلف الله", "مع فلاش"), deposited ("تحت الحساب"), or deducted from an earlier visit fee ("خصم رسوم الزيارة" / "خصم ٣٠٠ من قبل"):
     -> collected = 0 (or the remaining balance) on the current row IS acceptable!
     -> HOWEVER, you MUST add "verify_order_history" to rule_flags AND explicitly alert the human reviewer in BOTH explanation_ar and explanation_en to recheck the order history to confirm who actually collected the mentioned amount!

9. NOT TECHNICIAN'S FAULT ("not_tech_fault"):
   - Outside the tech's control: customer absent/traveling/postponed, no answer/phone off/wrong number, parts not arrived/backorder, parts with another tech, wrong route/branch/out of coverage, duplicate SO, customer refused cost/visit, customer wants price quote only before visit.
   - Keep proposed_main = "" and proposed_sub = "" when the tech already selected "No Visit بدون زيارة", "Scheduled تأجيل", or "Cancel إلغاء".

10. EMPTY COMMENTS ("no_comment"):
    - If raw_tech_comment is empty, only punctuation, or meaningless (e.g. ".", "تم", "ok") with no explanation:
      * EXCEPTION FOR "Scheduled تأجيل": Do NOT mark as "no_comment"! Rescheduled means the customer will be visited on another day (the rescheduled date should be set on the ticket). Return verdict "pass" (or flag "scheduled_missing_date") and remind the reviewer to verify the target date is set on the ticket.
      * For all other main options, return verdict "no_comment".

11. END_TECH:
    - end_tech is expected to be set ONLY for "Repair صيانة" or "Installation تركيب".

12. DEVICE SPARE PARTS GLOSSARY & SPELLING/TYPO TOLERANCE:
    - You will receive "device_category" and "known_parts" (bilingual Arabic = English spare parts commonly used for THIS device).
    - Technicians frequently make Arabic/English typos, omit/swap dots, use Egyptian dialect, or drop letters when typing part names:
      * e.g. "كارت باور" may be written "كارة باور", "كرتة بور", "كارته الباور", "بورد باور", "باور".
      * e.g. "كارت مين" may be written "مين بورد", "كارتة مين", "مين".
      * e.g. "اوبن سيل" may be written "اوبن سل", "بانل", "شاشة مكسورة".
      * e.g. "ليد بار" may be written "ليدات", "لدات", "طقم ليد".
      * e.g. "ريفلكتور" may be written "دفليكتور", "ليفركتور", "ديفلكتر".
      * e.g. "ماجنترون" may be written "مجنترون", "ميجناترون", "ماجنتروم".
      * e.g. "ضفيرة" may be written "دفيرة", "ظفيرة".
      * e.g. "سويتش الباب" may be written "بلوك الباب", "لوك باب", "قفل باب".
      * e.g. "ذراع اتزان" may be written "زراع اتزان", "اتزان".
    - Treat any word matching or closely resembling an entry in "known_parts" (even misspelled) as a SPARE PART — NEVER mistake a part name for a technician/person name or random text!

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
  "rule_flags": ["short codes like repair_as_visit, needs_parts_as_repair, install_as_visit, money_mismatch, iw_money_collected, lp_paid_exception, verify_order_history, scheduled_missing_date, no_visit_as_visit, empty_comment, wrong_sub_option, parts_with_other_tech"],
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
    const enableJsGuardsChk = document.getElementById('aiAuditEnableJsGuards');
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
    const btnAuditPrev = document.getElementById('btnAuditPrev');
    const btnAuditNext = document.getElementById('btnAuditNext');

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

    function normalizeArabicDigits(str) {
        return String(str || '')
            .replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
            .replace(/٫/g, '.');
    }

    function computeRuleFlags(item) {
        const flags = [];
        if (item.kind === 'unacted') {
            flags.push('silent_no_feedback');
            return flags;
        }
        const { main, sub } = parseCollectedReason(item.log.collected_reason);
        const actual = (item.actualComment || '').trim();
        const actualNorm = normalizeArabicDigits(actual);
        const isEmpty = !actual || actual === '.' || actual === '-' || actual.length < 2;

        // Rule #7: Empty comment on Scheduled تأجيل is NOT no_comment — remind to check target date
        if (isEmpty) {
            if (main === 'Scheduled تأجيل') {
                flags.push('scheduled_missing_date');
            } else {
                flags.push('empty_comment');
            }
        }

        const collected = Number(item.log.collected) || 0;
        const isLpPaidException = /(مكسور|كسر|سوء\s*استخدام|سوق\s*استخدام|نقل\s*الابواب|نقل\s*الأبواب|كاوتش|misuse|broken|crack)/i.test(actualNorm);
        if (isInWarranty(item.order?.io) && collected > 0) {
            flags.push(isLpPaidException ? 'lp_paid_exception_possible' : 'iw_money_collected');
        }

        // Rule #4: Internal workshop/lab technician (paid later at customer pickup)
        if (INTERNAL_LAB_TECHS.has(normalizeDbUsername(item.tech || ''))) {
            flags.push('internal_lab_tech');
        }

        const shouldHaveEndTech = (main === 'Repair صيانة' || sub === 'Installation تركيب');
        const hasEndTech = Boolean((item.log.end_tech || '').trim());
        if (shouldHaveEndTech !== hasEndTech) {
            flags.push('end_tech_mismatch');
        }

        if (/(تحصيل|مبلغ|دفع|جنيه|ج\.م|مدفوع|فلوس|انستاباي|انستا\s*باي|تحت\s*الحساب|خصم|الفرع|فى\s*الفرع|في\s*الفرع|\bmoney\b|\bpaid\b|\begp\b|\binstapay\b)/i.test(actualNorm)) {
            flags.push('comment_mentions_money');
        }

        // Rule #8: Previous payment / branch payment / named account / deducted visit fee -> alert reviewer
        if (/(من\s*قبل|مسبقا|مسبقاً|قبل\s*كدا|قبل\s*كده|في\s*الفرع|فى\s*الفرع|حساب\s*خلف|خلف\s*الله|تحت\s*الحساب|خصم.{0,20}(?:زيار|رسوم|300)|فلاش|الحساب\s*معاه)/i.test(actualNorm)) {
            flags.push('verify_order_history');
        }

        if (collected > 0 && !actual) {
            flags.push('money_without_comment');
        }

        // Phone-call-only submitted as "Visit زيارة"
        const isPhoneOnly = /(تم\s*الاتصال|تم\s*التواصل|كلمت\s*العميل|اتصلت\s*بالعميل|تم\s*الاتصال\s*بالعميل|تم\s*الاتصال\s*بالعميله|تم\s*الاتصال\s*بالعميلة)/i.test(actualNorm);
        const mentionsActualVisit = /(تمت\s*الزيار|تم\s*الزيارة|تم\s*الكشف|تم\s*تغيير|تم\s*تغير|تم\s*تركيب|تم\s*تصوير|تم\s*سحب|عند\s*الوصول|رحت|روحت|توجهت)/i.test(actualNorm);
        if (main === 'Visit زيارة' && isPhoneOnly && !mentionsActualVisit) {
            flags.push('phone_call_as_visit');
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
    let profilesRoleCache = null;
    let profilesRoleCacheAt = 0;
    const PROFILES_CACHE_TTL_MS = 5 * 60 * 1000;

    async function fetchProfilesRoleMap() {
        if (profilesRoleCache && (Date.now() - profilesRoleCacheAt) < PROFILES_CACHE_TTL_MS) {
            return profilesRoleCache;
        }
        const rows = await fetchAllRecords('profiles', null, null, { select: 'username,role' });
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
        profilesRoleCache = { techSet, roleMap };
        profilesRoleCacheAt = Date.now();
        return profilesRoleCache;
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

        const REPAIR_LOG_AUDIT_COLS = 'so, assigned_by, assigned_tech, end_tech, assign_date, assign_time, status, collected, collected_reason, comment';
        const [{ data: orderRow, error: orderErr }, { data: logs, error: logErr }] = await Promise.all([
            supabaseClient.from('orders').select('*').eq('so', cleanSo).maybeSingle(),
            supabaseClient.from('repair_log').select(REPAIR_LOG_AUDIT_COLS).eq('so', cleanSo)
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
        const REPAIR_LOG_AUDIT_COLS = 'so, assigned_by, assigned_tech, end_tech, assign_date, assign_time, status, collected, collected_reason, comment';
        const [{ techSet }, logs] = await Promise.all([
            fetchProfilesRoleMap(),
            fetchAllRecords('repair_log', 'assign_date', dbDates, { select: REPAIR_LOG_AUDIT_COLS })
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

    // Bilingual device-filtered spare parts glossary (Arabic = English) for AI Audit context.
    // Keeps per-order token cost tiny (~80-120 tokens) while recognizing typos & dialect variants.
    const DEVICE_PARTS_GLOSSARY = {
        TV: [
            'كارت باور = Power Board (DC VSS / BN44)',
            'كارت مين = Main Board (ASSY PCB MAIN / BN94 / BN41)',
            'اوبن سيل / بانل = Open Cell Panel',
            'ليد بار / ليدات = LED Bar Backlight',
            'ريموت = Remote Control (REMOCON / BN59)',
            'دفيوزر = Diffuser Optical Sheet',
            'ريفلكتور / دفليكتور = Reflector Optical Sheet',
            'LGP = Light Guide Plate',
            'شيت أوبتيكال = Complex Optical Sheet',
            'سماعات = Speakers (ASSY SPEAKER)',
            'شاسيه / فريم = Chassis / Frame',
            'تي كون = T-Con Board',
            'كابل داتا / فلاتة = LVDS / Lead Connector',
            'IR / عدسة / زرار باور = IR Function Sensor'
        ],
        WM: [
            'طلمبة صرف / طرد = Drain Pump',
            'غطاء طلمبة / فلتر طلمبة = Drain Pump Assembly',
            'صمام مياه / فالف = Water Inlet Valve',
            'مروحة غسالة = Pulsator',
            'المساعدين = Damper / Shock Absorber',
            'جيربوكس / كلاتش = Clutch / Gearbox',
            'صامولة = Nut',
            'ليفل / برشر = Pressure Sensor',
            'صليبة الحلة / شافت = Flange Shaft / Spider',
            'كارت باور الغسالة / كارتة غسالة = Main/Power PCB (DC94/DC92/DC82)',
            'سير الغسالة = Rubber Belt',
            'كابستور غسالة = Run Capacitor',
            'شداد الصرف = Drain Motor',
            'كاوتشة باب الغسالة = Door Diaphragm / Gasket',
            'ذراع اتزان الغسالة = Balance Checker',
            'درج مسحوق = Dispenser Drawer',
            'خرطوم صرف = Drain Hose',
            'حلة غسالة = Inner Drum / Tub',
            'سويتش الباب / بلوك باب / لوك باب = Door Lock Switch'
        ],
        REF: [
            'موتور الثلاجة / كباس = Compressor',
            'دكت ثلاجة / ايفاب = Duct / Evaporator',
            'DUCT كامل / كفر دامبر = Cover Damper Assembly',
            'مجموعة الموتور / ريلاي / اوفرلود = Relay Protector',
            'كاوتشة الثلاجة = Door Gasket',
            'هيتر / سخان = Glass Heater',
            'ثيرمو فيوز = Thermo Fuse',
            'ثيرمو ديسك = Bimetal / Thermo Disk Sensor',
            'سينسور كويل = Temp Sensor (SENSOR TEMP / DA32)',
            'كارتة ثلاجة / ديسبلاي = Main/Display PCB (DA92/DA82)',
            'ايس ميكر = Ice Maker',
            'درج ثلاجة = Drawer / Veg Box',
            'موتور مروحة = Fan Motor',
            'كابستور = Capacitor',
            'كابيلري = Capillary Tube'
        ],
        AC: [
            'كباس = Compressor (RCP)',
            'كويل / مكثف = Condenser / Evaporator Coil',
            'موتور مروحة = Fan Motor',
            'ريشة التكييف = Fan Blade',
            'شاشة تكييف = Display Assembly',
            'فلتر أمامي / خلفي = Air Filter',
            'سينسور مكثف = Motor Harness / Sensor',
            'كابستور = Oil Capacitor',
            'كابيلري = Capillary Tube',
            'ملف معاكس / بلف عاكس = 4-Way Valve',
            'ريسيفر = Receiver / Sub Assembly',
            'كارت انفرتر = Inverter PCB'
        ],
        MICROWAVE: [
            'ماجنترون = Magnetron (ASSY-MGT / OM75)',
            'دايود مايكرويف = HV Diode (DE59)',
            'فيوز مايكرويف = HV Fuse (DE91)',
            'مكثف مايكرويف = HV Oil Capacitor (2501)',
            'كارتة مايكرويف = Main PCB (DE92)',
            'كارت تاتش / لوحة مفاتيح = Membrane Touch Switch (DE34)',
            'ميكا = Mica Cover Sheet',
            'موتور مروحة / طبق = Fan/Turntable Motor (DE31)',
            'سويتش الباب = Door Switch'
        ],
        VCC: [
            'موتور مكنسة = Vacuum Fan Motor (DJ31)',
            'فلاتر مكنسة = Dust/Insert Filter (DJ97 / DJ63)'
        ],
        COMMON: [
            'كارت انفرتر = Inverter PCB',
            'السينسور / حساس = Thermistor / Sensor',
            'ضفيرة = Wire Harness'
        ]
    };

    function getDeviceCategoryForModel(model) {
        const m = String(model || '').trim().toUpperCase();
        if (!m || m.includes('UNKNOWN')) return 'UNKNOWN';
        if (/^(LU|LC|LF|LT)/.test(m) || /^LS(19|20|22|24|27|28|32|34|43|49)[A-Z]/.test(m)) return 'TV';
        if (/^(UA|UN|UE|QA|QE|QN|LQ|LS|LH|HG|PS|LA|LE|LN|QM|QB|QH)/.test(m) || m.includes('VDE')) return 'TV';
        if (/^(RT|RS|RB|RF|RR|RZ|RH|RL|BRB)/.test(m) || m.includes('REF')) return 'REF';
        if (/^(WW|WA|WF|WD|WV|WR|DV|DF|DW)/.test(m) || m.includes('WSM')) return 'WM';
        if (/^(AR|AQ|AC|AJ|AM|AS)/.test(m) || m.includes('ACN')) return 'AC';
        if (/^(MG|MC|MS|ME|MW|NQ|NV|NE|NX|NZ|NK|GE|CE)/.test(m)) return 'MICROWAVE';
        if (/^(VC|VS|VR|VU|SC)/.test(m)) return 'VCC';
        if (m.startsWith('SM-')) return 'MOBILE';
        return 'UNKNOWN';
    }

    function getKnownPartsForDevice(category) {
        if (category === 'MOBILE') return ['شاشة = Screen/LCD', 'بطارية = Battery', 'بوردة شحن = Sub PBA'];
        const list = DEVICE_PARTS_GLOSSARY[category];
        if (list) return [...list, ...DEVICE_PARTS_GLOSSARY.COMMON];
        // Compact fallback when model is UNKNOWN
        return [
            'كارت باور = Power Board', 'كارت مين = Main Board', 'اوبن سيل = Open Cell',
            'ليد بار = LED Bar', 'ريموت = Remote', 'دفيوزر = Diffuser', 'ريفلكتور = Reflector',
            'طلمبة = Drain Pump', 'صمام مياه = Water Valve', 'المساعدين = Damper',
            'كاوتشة باب = Door Gasket/Diaphragm', 'سويتش الباب = Door Lock',
            'كباس/موتور = Compressor/Motor', 'دكت = Duct', 'هيتر = Heater',
            'ماجنترون = Magnetron', 'كارت تاتش = Touch Membrane',
            ...DEVICE_PARTS_GLOSSARY.COMMON
        ];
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
            is_internal_lab_tech: INTERNAL_LAB_TECHS.has(normalizeDbUsername(item.tech || '')),
            known_technicians: knownTechUsernames,
            device_category: getDeviceCategoryForModel(item.order?.model),
            known_parts: getKnownPartsForDevice(getDeviceCategoryForModel(item.order?.model)),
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
            normalized_digits_comment: normalizeArabicDigits(item.actualComment || ''),
            deterministic_flags: item.ruleFlags
        };

        const body = {
            model,
            temperature: 0.1,
            max_tokens: 1500,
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

        // Optional JS post-check guards (only runs when #aiAuditEnableJsGuards is checked; default OFF = 100% raw AI output)
        if (enableJsGuardsChk?.checked) {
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

            // Guard against keeping "Visit زيارة" while falsely setting visited=false
            const cleanPropMain = String(parsed.proposed_main || '').trim();
            const cleanPropSub = String(parsed.proposed_sub || '').trim();
            const techMoneyNum = Number(item.log.collected) || 0;
            const propMoneyNum = (parsed.proposed_collected !== null && parsed.proposed_collected !== undefined && parsed.proposed_collected !== '')
                ? Number(parsed.proposed_collected)
                : null;
            const mainUnchanged = !cleanPropMain || cleanPropMain === main;
            const subUnchanged = !cleanPropSub || cleanPropSub === sub;
            const moneyUnchanged = propMoneyNum === null || propMoneyNum === techMoneyNum;

            const isNoVisitComment = /(لم\s*يتم\s*الزيار|بدون\s*زيار|لم\s*تتم\s*الزيار|تحت\s*الاختبار|تحت\s*اختبار|under\s*test|لم\s*يصل|لم\s*تصل|باك\s*اوردر|back\s*order|تم\s*الاتصال|تم\s*التواصل|كلمت\s*العميل|اتصلت|لا\s*يريد\s*زيار|مش\s*عاوز\s*زيار|اشتغل|اشتغلت|كنسل|لغى\s*الطلب|الغاء\s*الطلب|لا\s*يوجد\s*عطل|لايوجد\s*عطل)/i.test(item.actualComment || '');
            const hasNotTechFaultReason = Boolean(String(parsed.not_tech_fault_reason || '').trim());
            const hasPhoneCallAsVisit = item.ruleFlags.includes('phone_call_as_visit');

            if (parsed.visited === false && main === 'Visit زيارة' && mainUnchanged && !isNoVisitComment && !hasNotTechFaultReason && !hasPhoneCallAsVisit) {
                parsed.visited = true;
                parsed.rule_flags = Array.isArray(parsed.rule_flags) ? parsed.rule_flags : [];
                if (!parsed.rule_flags.includes('visited_auto_corrected')) {
                    parsed.rule_flags.push('visited_auto_corrected');
                }
            }

            // Guard against false "needs_edit" when AI proposed ZERO changes and no hard error flag exists
            const aiFlags = Array.isArray(parsed.rule_flags) ? parsed.rule_flags : [];
            const hasHardErrorFlag = item.ruleFlags.includes('iw_money_collected')
                || item.ruleFlags.includes('end_tech_mismatch')
                || item.ruleFlags.includes('empty_comment')
                || hasPhoneCallAsVisit
                || hasNotTechFaultReason
                || aiFlags.some(f => /money_mismatch|iw_money_collected|end_tech_mismatch|verify_order_history|phone_call_as_visit/i.test(String(f)));
            if (verdict === 'needs_edit' && mainUnchanged && subUnchanged && moneyUnchanged && !hasHardErrorFlag) {
                verdict = 'pass';
                parsed.rule_flags = aiFlags;
                if (!parsed.rule_flags.includes('no_diff_auto_pass')) {
                    parsed.rule_flags.push('no_diff_auto_pass');
                }
            }

            // Force "needs_edit" if deterministic check caught phone_call_as_visit and AI kept Visit
            if (hasPhoneCallAsVisit && mainUnchanged && verdict === 'pass') {
                verdict = 'needs_edit';
                parsed.visited = false;
                parsed.proposed_main = 'No Visit بدون زيارة';
                parsed.proposed_sub = '';
                parsed.rule_flags = aiFlags;
                if (!parsed.rule_flags.includes('phone_call_as_visit')) {
                    parsed.rule_flags.push('phone_call_as_visit');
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

    function updateAuditNavArrows() {
        const list = getFilteredItems();
        const curIdx = list.findIndex(x => x.id === activeModalItemId);
        const hasPrev = curIdx > 0;
        const hasNext = curIdx !== -1 && curIdx < list.length - 1;
        if (btnAuditPrev) {
            btnAuditPrev.disabled = !hasPrev;
            btnAuditPrev.style.opacity = hasPrev ? '1' : '0.35';
            btnAuditPrev.style.cursor = hasPrev ? 'pointer' : 'default';
        }
        if (btnAuditNext) {
            btnAuditNext.disabled = !hasNext;
            btnAuditNext.style.opacity = hasNext ? '1' : '0.35';
            btnAuditNext.style.cursor = hasNext ? 'pointer' : 'default';
        }
    }

    function navigateAuditModal(delta) {
        const list = getFilteredItems();
        const curIdx = list.findIndex(x => x.id === activeModalItemId);
        if (curIdx === -1) return;
        const nextItem = list[curIdx + delta];
        if (!nextItem) return;
        openAuditModal(nextItem.id);
        const rowBtn = resultsBody?.querySelector(`[data-inspect-id="${nextItem.id}"]`);
        if (rowBtn && typeof rowBtn.scrollIntoView === 'function') {
            rowBtn.scrollIntoView({ block: 'nearest' });
        }
    }

    function openAuditModal(itemId) {
        const item = auditItems.find(x => x.id === itemId);
        if (!item) return;
        activeModalItemId = itemId;
        lastInspectedItemId = itemId;
        renderTable();
        updateAuditNavArrows();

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
    btnAuditPrev?.addEventListener('click', () => navigateAuditModal(-1));
    btnAuditNext?.addEventListener('click', () => navigateAuditModal(1));

    document.addEventListener('keydown', (e) => {
        if (!modalEl || modalEl.style.display !== 'flex') return;
        if (e.key === 'ArrowLeft') { e.preventDefault(); navigateAuditModal(-1); }
        else if (e.key === 'ArrowRight') { e.preventDefault(); navigateAuditModal(1); }
        else if (e.key === 'Escape') { modalEl.style.display = 'none'; }
    });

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
