// =====================================================================
// --- TRACKING PAGE: ORDER IMAGE / LABEL SCANNER (READ-ONLY TEST) ---
// =====================================================================
// Zero database writes. Reads orders and repair_log only.
// Sends each uploaded image URL to an OpenRouter Vision model
// (default: meta-llama/llama-4-scout) to classify whether it is a
// device label vs invoice/error/other and transcribe Model & Serial.

(function () {
    const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';
    const STORAGE_KEY_API = 'ke_ai_audit_openrouter_key'; // shared with Comment Audit
    const STORAGE_KEY_MODEL = 'ke_ai_img_model';
    const DEFAULT_MODEL = 'meta-llama/llama-4-scout';

    // Fallback USD per 1M tokens if OpenRouter omits usage.cost
    const EST_MODEL_PRICING = {
        'meta-llama/llama-4-scout': { input: 0.08, output: 0.30 },
        'meta-llama/llama-4-maverick': { input: 0.15, output: 0.60 },
        'google/gemini-2.5-flash': { input: 0.15, output: 0.60 },
        'google/gemini-2.0-flash-001': { input: 0.10, output: 0.40 },
        'openai/gpt-4o-mini': { input: 0.15, output: 0.60 }
    };

    const SAMSUNG_YEAR_MAP = {
        R: '2001/2021',
        T: '2002/2022',
        W: '2003/2023',
        X: '2004/2024',
        Y: '2005/2025',
        A: '2006/2026',
        L: '2006/2026',
        P: '2007',
        Q: '2008',
        S: '2009',
        Z: '2010',
        B: '2011',
        C: '2012',
        D: '2013',
        F: '2014',
        G: '2015',
        H: '2016',
        J: '2017',
        K: '2018',
        M: '2019',
        N: '2020'
    };

    const SAMSUNG_MONTH_MAP = {
        '1': 'Jan', '2': 'Feb', '3': 'Mar', '4': 'Apr',
        '5': 'May', '6': 'Jun', '7': 'Jul', '8': 'Aug',
        '9': 'Sep', 'A': 'Oct', 'B': 'Nov', 'C': 'Dec'
    };

    const DEFAULT_IMAGE_RULES = `You are a high-precision OCR & inspection assistant for K-Electronics (Samsung Authorized Service Center in Egypt).
You will inspect ONE image uploaded by a field technician for a Samsung repair order.

Your job:
1. Determine whether this image shows a Samsung device RATING / MODEL / SERIAL LABEL sticker ("label"), OR something else:
   - "label": Back/side sticker or metal plate showing Model Code / Model No. and/or S/N (Serial No.)
   - "invoice": Paper/digital receipt, tax invoice, or warranty card showing purchase date/price
   - "error_screen": TV/appliance display showing an error code (e.g. 4E, 5C, UE, PC CH, HE, dE) or blink/symptom
   - "device_photo": General photo of the device, installation, or damage (no readable label)
   - "part_photo": Photo of a spare part, PCB board, LED strip, or panel code
   - "other": Anything else (building, blank, blurry unreadable image)

2. If "image_type" is "label", transcribe carefully (EXACT characters, uppercase, NO spaces inside codes):
   - SAMSUNG MODEL CODE format:
     * TV / Display: starts with UA, UN, UE, QA, QE, QN, LQ, LS, LH, HG, PS, LA, LE, LN, QM, QB, QH (often ends with Egypt/EMEA suffix like XEG, SXEG, UXEG, AXEG, e.g. UA50BU8000UXEG, QA55Q60CAUXEG)
     * Monitor: LU, LC, LF, LT, LS19..LS49, S22..S34, C24..C49
     * Refrigerator: RT, RS, RB, RF, RR, RZ, RH, RL, BRB
     * Washer / Dryer: WW, WA, WF, WD, WV, WR, DV, DF
     * Dishwasher: DW
     * AC: AR, AQ, AC, AJ, AM, AS (may have indoor/outdoor suffix)
     * Microwave / Oven: MG, MC, MS, ME, MW, NQ, NV, NE, NX, NZ, NK, GE, CE
     * Vacuum: VC, VCC, VS, VR, VU, SC
     * Audio / Mobile: HW, MX, VL, SM-
     * IMPORTANT: Samsung labels often print BOTH a short "Model:" (e.g. UA43TU7000U) or "Type No.:" (UA43TU7000) at the top AND a FULL "Model Code:" (e.g. UA43TU7000UXEG) inside the bordered box. ALWAYS extract the FULLEST / LONGEST "Model Code:" into "model", and put any separate 4-char Version/BOM code (e.g. CA01, FA01, XA03, CC04, AA01, BD02) in "version_code". Do NOT append the version code to "model".
     * NEVER return placeholder values like "M000" or "UNKNOWN" as the serial or model.
   - SAMSUNG SERIAL NUMBER ("S/N" or "Serial No.") format:
     * Standard TV & Home Appliance serials are EXACTLY 15 alphanumeric characters (letters + digits, NO spaces or hyphens).
     * Characters 1-7: factory/line/product code
     * Character 8: manufacturing YEAR code (R=2001/2021, T=2002/2022, W=2003/2023, X=2004/2024, Y=2005/2025, A/L=2006/2026, P=2007, Q=2008, S=2009, Z=2010, B=2011, C=2012, D=2013, F=2014, G=2015, H=2016, J=2017, K=2018, M=2019, N=2020)
     * Character 9: manufacturing MONTH code (1-9 = Jan-Sep, A=Oct, B=Nov, C=Dec)
     * Characters 10-15: sequential unit number
     * Be EXTRA careful with visually similar characters: 0 (zero) vs O (letter), 1 (one) vs I (letter) vs L, 5 vs S, 8 vs B, 2 vs Z.
     * Older/mobile/some devices may use 11 or 14 characters. Transcribe EXACTLY what is printed; never invent missing characters. If part of the serial is unreadable/cut off, write only the clearly readable characters and note it in "quality_note".
   - Do NOT confuse the Model Code, FCC ID, Voltage/Wattage, Barcode number (EAN/UPC), or Part Number with the Serial Number.

3. If "image_type" is "invoice":
   - Leave "model" and "serial" empty unless explicitly printed on the invoice.
   - Extract "purchase_date" (YYYY-MM-DD if clearly visible, else raw text).

4. If "image_type" is "error_screen":
   - Put the visible error code in "error_code".

Respond with STRICT JSON ONLY (no markdown fences, no extra text):
{
  "is_label": true,
  "image_type": "label" | "invoice" | "error_screen" | "device_photo" | "part_photo" | "other",
  "model": "",
  "version_code": "",
  "serial": "",
  "purchase_date": "",
  "error_code": "",
  "confidence": 0.92,
  "quality_note": "",
  "explanation_ar": "وصف قصير بالعربية",
  "explanation_en": "Short clear English description"
}`;

    const TYPE_META = {
        all: { label: 'All', color: '#607d8b', bg: 'rgba(96,125,139,0.16)' },
        pending: { label: 'Pending', color: '#546e7a', bg: 'rgba(84,110,122,0.15)' },
        label: { label: 'Label 🏷️', color: '#2e7d32', bg: 'rgba(46,125,50,0.18)' },
        fills_missing: { label: 'Fills Missing ✨', color: '#0288d1', bg: 'rgba(2,136,209,0.18)' },
        mismatch: { label: 'Mismatch ⚠️', color: '#c62828', bg: 'rgba(198,40,40,0.18)' },
        invoice: { label: 'Invoice 🧾', color: '#ef6c00', bg: 'rgba(239,108,0,0.18)' },
        error_screen: { label: 'Error Screen ⚡', color: '#d84315', bg: 'rgba(216,67,21,0.18)' },
        device_photo: { label: 'Device Photo', color: '#5c6bc0', bg: 'rgba(92,107,192,0.18)' },
        part_photo: { label: 'Part Photo', color: '#8e24aa', bg: 'rgba(142,36,170,0.18)' },
        other: { label: 'Other', color: '#78909c', bg: 'rgba(120,144,156,0.18)' },
        error: { label: 'Error', color: '#b71c1c', bg: 'rgba(183,28,28,0.18)' }
    };

    let imgItems = [];
    let activeFilter = 'all';
    let isRunning = false;
    let stopRequested = false;
    let activeModalItemId = null;
    let lastInspectedItemId = null;
    let orderCache = (window.TrackingAIShared && window.TrackingAIShared.sharedOrderCache) || {};
    let usageTotals = {
        prompt_tokens: 0,
        completion_tokens: 0,
        total_tokens: 0,
        cost: 0,
        cost_is_estimated: false,
        scanned_count: 0
    };

    // DOM refs
    const apiKeyInput = document.getElementById('aiImgApiKey');
    const commentApiKeyInput = document.getElementById('aiAuditApiKey');
    const btnToggleKey = document.getElementById('btnAiImgToggleKey');
    const btnClearKey = document.getElementById('btnAiImgClearKey');
    const modelSelect = document.getElementById('aiImgModel');
    const customModelInput = document.getElementById('aiImgCustomModel');
    const concurrencySelect = document.getElementById('aiImgConcurrency');
    const rulesTextarea = document.getElementById('aiImgSystemRules');
    const btnResetRules = document.getElementById('btnAiImgResetRules');

    const singleSoInput = document.getElementById('aiImgSingleSo');
    const btnRunSingle = document.getElementById('btnAiImgRunSingle');

    const multiSosInput = document.getElementById('aiImgMultiSos');
    const btnLoadMulti = document.getElementById('btnAiImgLoadMulti');
    const btnRunMulti = document.getElementById('btnAiImgRunMulti');

    const dateFromInput = document.getElementById('aiImgDateFrom');
    const dateToInput = document.getElementById('aiImgDateTo');
    const btnPreset10d = document.getElementById('btnAiImgPreset10d');
    const btnPresetToday = document.getElementById('btnAiImgPresetToday');
    const onlyLabeledChk = document.getElementById('aiImgOnlyLabeled');
    const maxItemsInput = document.getElementById('aiImgMaxItems');
    const btnLoadBatch = document.getElementById('btnAiImgLoadBatch');
    const btnRunBatch = document.getElementById('btnAiImgRunBatch');
    const btnStopBatch = document.getElementById('btnAiImgStopBatch');

    const progressBox = document.getElementById('aiImgProgressBox');
    const statusText = document.getElementById('aiImgStatusText');
    const usageText = document.getElementById('aiImgUsageText');
    const costCalcBar = document.getElementById('aiImgCostCalcBar');
    const progressBar = document.getElementById('aiImgProgressBar');

    const summaryBar = document.getElementById('aiImgSummaryBar');
    const filterChips = document.getElementById('aiImgFilterChips');
    const searchInput = document.getElementById('aiImgSearchInput');
    const btnExportCsv = document.getElementById('btnAiImgExportCsv');
    const resultsBody = document.getElementById('aiImgResultsBody');

    const modalEl = document.getElementById('trackingImageAuditModal');
    const modalTitle = document.getElementById('trackingImageAuditModalTitle');
    const modalBody = document.getElementById('trackingImageAuditModalBody');
    const closeModalBtn = document.getElementById('closeTrackingImageAuditModalBtn');
    const btnCloseBottom = document.getElementById('btnImgAuditCloseBottom');
    const btnOpenFullOrder = document.getElementById('btnImgAuditOpenFullOrder');
    const btnRetryOne = document.getElementById('btnImgAuditRetryOne');

    const btnTracking = document.getElementById('btnTracking');

    // ---------------- Helpers (shared via js/tracking_ai_shared.js — DUP-6) ----------------
    const esc = (val) => window.TrackingAIShared.esc(val);
    const toHtmlDate = (d) => window.TrackingAIShared.toHtmlDate(d);
    const buildDbDateRange = (fromHtml, toHtml) => window.TrackingAIShared.buildDbDateRange(fromHtml, toHtml, 120);

    function parseSoList(raw) {
        return [...new Set(
            String(raw || '')
                .split(/[\s,;]+/)
                .map(s => s.trim())
                .filter(Boolean)
        )];
    }

    function getSelectedModel() {
        if (modelSelect && modelSelect.value === '__custom__') {
            return (customModelInput?.value || '').trim() || DEFAULT_MODEL;
        }
        return modelSelect?.value || DEFAULT_MODEL;
    }

    function getApiKey() {
        return (apiKeyInput?.value || commentApiKeyInput?.value || localStorage.getItem(STORAGE_KEY_API) || '').trim();
    }

    function syncApiKey(val) {
        const clean = String(val || '').trim();
        if (clean) localStorage.setItem(STORAGE_KEY_API, clean);
        else localStorage.removeItem(STORAGE_KEY_API);
        if (apiKeyInput && apiKeyInput.value !== val) apiKeyInput.value = val;
        if (commentApiKeyInput && commentApiKeyInput.value !== val) commentApiKeyInput.value = val;
    }

    function isBlankOrUnknown(val) {
        const s = String(val || '').trim().toUpperCase();
        return !s || s === 'UNKNOWN' || s === 'N/A' || s === 'NA' || s === '-' || s === 'NULL' || s === 'EMPTY' || s.startsWith('UNKNOWN ');
    }

    function normalizeCode(val) {
        return String(val || '').trim().toUpperCase().replace(/\s+/g, '');
    }

    function stripVersionTokenFromModel(val) {
        const parts = String(val || '').trim().toUpperCase().split(/\s+/).filter(Boolean);
        if (parts.length === 0) return { model: '', version: '' };
        if (parts.length === 1) return { model: parts[0], version: '' };
        return { model: parts[0], version: parts.slice(1).join(' ') };
    }

    function validateSamsungModel(rawModel) {
        const clean = normalizeCode(rawModel);
        if (!clean) return { valid: false, category: '', note: 'Empty' };

        let category = 'UNKNOWN';
        if (/^SM-/.test(clean)) category = 'MOBILE';
        else if (/^(LU|LC|LF|LT)/.test(clean) || /^LS(19|20|22|24|27|28|32|34|43|49)[A-Z]/.test(clean) || /^(S22|S24|S27|S32|S34|C24|C27|C32|C34|C49)[A-Z0-9]/.test(clean)) category = 'MONITOR';
        else if (/^(UA|UN|UE|QA|QE|QN|LQ|LS|LH|HG|PS|LA|LE|LN|QM|QB|QH)/.test(clean)) category = 'TV';
        else if (/^(RT|RS|RB|RF|RR|RZ|RH|RL|BRB)/.test(clean)) category = 'REF';
        else if (/^(WW|WA|WF|WD|WV|WR)/.test(clean)) category = 'WM';
        else if (/^(DV|DF)/.test(clean)) category = 'DRYER';
        else if (/^DW/.test(clean)) category = 'DISHWASHER';
        else if (/^(AR|AQ|AC|AJ|AM|AS)/.test(clean)) category = 'AC';
        else if (/^(MG|MC|MS|ME|MW|NQ|NV|NE|NX|NZ|NK|GE|CE)/.test(clean)) category = 'MICROWAVE';
        else if (/^(VC|VCC|VS|VR|VU|SC)/.test(clean)) category = 'VCC';
        else if (/^(HW|MX|VL)/.test(clean)) category = 'AUDIO';

        const isEgyptSuffix = /(XEG|EG)$/.test(clean);
        const okLength = clean.length >= 6 && clean.length <= 24;
        const okChars = /^[A-Z0-9\-/]+$/.test(clean);
        const valid = okLength && okChars && category !== 'UNKNOWN';

        const notes = [];
        if (category !== 'UNKNOWN') notes.push(category);
        if (isEgyptSuffix) notes.push('Egypt suffix');
        if (!okLength) notes.push(`Unusual len (${clean.length})`);
        if (!okChars) notes.push('Invalid chars');
        if (category === 'UNKNOWN') notes.push('Unrecognized prefix');

        return { valid, category, note: notes.join(' • ') };
    }

    function validateSamsungSerial(rawSerial) {
        const clean = normalizeCode(rawSerial).replace(/[-_]/g, '');
        if (!clean) return { valid: false, status: 'empty', decodedDate: '', note: 'Empty', warnings: [] };

        const warnings = [];
        if (!/^[A-Z0-9]+$/.test(clean)) {
            return { valid: false, status: 'invalid_chars', decodedDate: '', note: 'Non-alphanumeric chars', warnings: ['Contains invalid chars'] };
        }

        if (clean.includes('O')) warnings.push('Contains letter O (verify vs 0)');
        if (clean.includes('I')) warnings.push('Contains letter I (verify vs 1)');

        if (clean.length === 15) {
            const yrCode = clean[7];
            const moCode = clean[8];
            const yr = SAMSUNG_YEAR_MAP[yrCode] || '';
            const mo = SAMSUNG_MONTH_MAP[moCode] || '';
            const decodedDate = (yr && mo) ? `${mo} ${yr}` : '';
            const dateOk = Boolean(yr && mo);
            if (!yr) warnings.push(`Unknown year code '${yrCode}' at pos 8`);
            if (!mo) warnings.push(`Unknown month code '${moCode}' at pos 9`);
            return {
                valid: dateOk,
                status: dateOk ? 'valid_15' : 'warn_15_date',
                decodedDate,
                note: dateOk ? `15-char valid (${decodedDate})` : '15-char (check pos 8-9)',
                warnings
            };
        }

        if (clean.length === 11 || clean.length === 14) {
            return {
                valid: true,
                status: 'alt_length',
                decodedDate: '',
                note: `${clean.length}-char (legacy/alt format)`,
                warnings
            };
        }

        warnings.push(`Expected 15 chars, got ${clean.length}`);
        return {
            valid: false,
            status: 'bad_length',
            decodedDate: '',
            note: `Unusual length (${clean.length})`,
            warnings
        };
    }

    function computeComparison(item) {
        const o = item.order || {};
        const ai = item.ai || {};
        const curModel = stripVersionTokenFromModel(o.model).model;
        const curSerial = normalizeCode(o.serial).split(/\s+/)[0] || '';
        const aiModel = stripVersionTokenFromModel(ai.model).model;
        const aiSerial = normalizeCode(ai.serial);

        const curModelMissing = isBlankOrUnknown(o.model);
        const curSerialMissing = isBlankOrUnknown(o.serial);

        let modelStatus = 'none'; // none | match | fills_missing | mismatch
        if (aiModel) {
            if (curModelMissing) modelStatus = 'fills_missing';
            else if (normalizeCode(curModel) === normalizeCode(aiModel)) modelStatus = 'match';
            else modelStatus = 'mismatch';
        }

        let serialStatus = 'none';
        if (aiSerial) {
            if (curSerialMissing) serialStatus = 'fills_missing';
            else if (normalizeCode(curSerial) === normalizeCode(aiSerial)) serialStatus = 'match';
            else serialStatus = 'mismatch';
        }

        const isLabel = ai.image_type === 'label' || ai.is_label === true;
        const fillsMissing = isLabel && (modelStatus === 'fills_missing' || serialStatus === 'fills_missing');
        const hasMismatch = isLabel && (modelStatus === 'mismatch' || serialStatus === 'mismatch');

        return {
            curModel,
            curSerial,
            aiModel,
            aiSerial,
            curModelMissing,
            curSerialMissing,
            modelStatus,
            serialStatus,
            fillsMissing,
            hasMismatch,
            modelCheck: validateSamsungModel(aiModel),
            serialCheck: validateSamsungSerial(aiSerial)
        };
    }

    const extractJsonObject = (text) => window.TrackingAIShared.extractJsonObject(text);

    function isLikelyImageUrl(url, mediaLabel) {
        const u = String(url || '').toLowerCase();
        const l = String(mediaLabel || '').toLowerCase();
        if (!u) return false;
        if (/\.(mp4|mov|webm|avi|mkv|mp3|wav|m4a|ogg)(\?|$)/.test(u)) return false;
        if (l.includes('video') || l.includes('call record')) return false;
        return true;
    }

    function safeParseMedia(payload) {
        if (typeof parseMediaPayload === 'function') {
            try { return parseMediaPayload(payload, 'Image') || []; } catch (_) { return []; }
        }
        if (!payload) return [];
        if (Array.isArray(payload)) return payload;
        try {
            const parsed = JSON.parse(payload);
            return Array.isArray(parsed) ? parsed : [parsed];
        } catch (_) {
            return [];
        }
    }

    function updateProgress(current, total, message) {
        if (!progressBox) return;
        progressBox.style.display = 'block';
        const pct = total > 0 ? Math.min(100, Math.round((current / total) * 100)) : 0;
        progressBar.style.width = `${pct}%`;
        statusText.textContent = message || `${current} / ${total} (${pct}%)`;
        const costPrefix = usageTotals.cost_is_estimated ? '~Est. $' : '$';
        const costStr = usageTotals.cost > 0 ? ` • ${costPrefix}${usageTotals.cost.toFixed(5)} (×3: ${costPrefix}${(usageTotals.cost * 3).toFixed(5)})` : '';
        usageText.textContent = `Tokens: ${usageTotals.prompt_tokens.toLocaleString()} in / ${usageTotals.completion_tokens.toLocaleString()} out${costStr}`;

        if (costCalcBar) {
            if (usageTotals.scanned_count > 0 && usageTotals.cost > 0) {
                const perImg = usageTotals.cost / usageTotals.scanned_count;
                const avgIn = Math.round(usageTotals.prompt_tokens / usageTotals.scanned_count);
                const avgOut = Math.round(usageTotals.completion_tokens / usageTotals.scanned_count);
                costCalcBar.innerHTML =
                    `<strong>Token &amp; Cost Calculator (${usageTotals.scanned_count} scanned):</strong> ` +
                    `Avg <strong>${avgIn.toLocaleString()}</strong> in / <strong>${avgOut.toLocaleString()}</strong> out per image • ` +
                    `Avg <strong>${costPrefix}${perImg.toFixed(6)}/img</strong> (×3: <strong>${costPrefix}${(perImg * 3).toFixed(6)}/img</strong>) • ` +
                    `100 imgs ≈ <strong>${costPrefix}${(perImg * 100).toFixed(4)}</strong> (×3: ${costPrefix}${(perImg * 300).toFixed(4)}) • ` +
                    `1,000 imgs ≈ <strong>${costPrefix}${(perImg * 1000).toFixed(3)}</strong> (×3: ${costPrefix}${(perImg * 3000).toFixed(3)})` +
                    (usageTotals.cost_is_estimated ? ' <em>(fallback estimate; OpenRouter did not return exact cost)</em>' : '');
            } else {
                costCalcBar.innerHTML = '';
            }
        }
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
        if (btnLoadMulti) btnLoadMulti.disabled = running;
        if (btnRunMulti) btnRunMulti.disabled = running;
    }

    function resetUsageTotals() {
        usageTotals = {
            prompt_tokens: 0,
            completion_tokens: 0,
            total_tokens: 0,
            cost: 0,
            cost_is_estimated: false,
            scanned_count: 0
        };
    }

    // ---------------- Read-Only Supabase Loaders ----------------
    const fetchOrdersMap = (soList) => window.TrackingAIShared.fetchOrdersMap(soList, orderCache);

    function buildItemsFromOrder(order, onlyLabeled, sourceDateFallback) {
        const so = String(order.so || '').trim();
        const mediaArr = safeParseMedia(order.img1);
        const items = [];
        mediaArr.forEach((m, idx) => {
            if (!m || !m.url || m.type === 'pbx_call') return;
            if (!isLikelyImageUrl(m.url, m.label)) return;
            if (onlyLabeled && String(m.label || '').trim() !== 'ليبل') return;
            items.push({
                id: `img_${so}_${idx}_${m.url.slice(-16)}`,
                so,
                imageUrl: m.url,
                mediaLabel: m.label || 'اخرى',
                uploader: m.uploader || '',
                sourceDate: sourceDateFallback || order.date || '',
                order,
                imageType: 'pending',
                ai: null,
                comparison: null,
                error: '',
                usage: null
            });
        });
        return items;
    }

    async function loadImagesBySoList(soList, onlyLabeled) {
        const cleanList = parseSoList(soList.join('\n'));
        if (cleanList.length === 0) throw new Error('Please enter at least one valid SO number.');

        updateProgress(20, 100, `Loading ${cleanList.length} order(s) from Supabase (read-only)...`);
        const rows = await fetchAllRecords('orders', 'so', cleanList);
        const foundMap = {};
        (rows || []).forEach(o => {
            if (o && o.so) {
                const so = String(o.so).trim();
                orderCache[so] = o;
                foundMap[so] = o;
            }
        });

        const items = [];
        const seen = new Set();
        let ordersWithImages = 0;

        cleanList.forEach(so => {
            const o = foundMap[so];
            if (!o) return;
            const built = buildItemsFromOrder(o, onlyLabeled, '');
            if (built.length > 0) ordersWithImages++;
            built.forEach(it => {
                const key = `${it.so}__${it.imageUrl}`;
                if (!seen.has(key)) {
                    seen.add(key);
                    items.push(it);
                }
            });
        });

        updateProgress(100, 100, `Loaded ${items.length} image(s) across ${ordersWithImages} / ${cleanList.length} order(s).`);
        return items;
    }

    async function loadImagesByDateRange(fromHtml, toHtml, onlyLabeled) {
        const dbDates = buildDbDateRange(fromHtml, toHtml);
        if (dbDates.length === 0) throw new Error('Invalid date range.');

        updateProgress(15, 100, `Loading repair_log images for ${dbDates.length} day(s)...`);
        const logs = [];
        const DATE_CHUNK = 150;
        const step = 999;
        for (let i = 0; i < dbDates.length; i += DATE_CHUNK) {
            const chunk = dbDates.slice(i, i + DATE_CHUNK);
            let from = 0;
            while (true) {
                const { data: page, error: pageErr } = await supabaseClient
                    .from('repair_log')
                    .select('so, assign_date, assigned_by, img1')
                    .in('assign_date', chunk)
                    .not('img1', 'is', null)
                    .neq('img1', '')
                    .range(from, from + step);
                if (pageErr) {
                    console.error('Error fetching repair_log images:', pageErr.message);
                    break;
                }
                if (page && page.length > 0) logs.push(...page);
                if (!page || page.length <= step) break;
                from += step + 1;
            }
        }

        const seen = new Set();
        const rawEntries = [];
        const soSet = new Set();

        (logs || []).forEach(row => {
            const so = String(row.so || '').trim();
            if (!so || !row.img1) return;
            const mediaArr = safeParseMedia(row.img1);
            mediaArr.forEach(m => {
                if (!m || !m.url || m.type === 'pbx_call') return;
                if (!isLikelyImageUrl(m.url, m.label)) return;
                if (onlyLabeled && String(m.label || '').trim() !== 'ليبل') return;
                const key = `${so}__${m.url}`;
                if (seen.has(key)) return;
                seen.add(key);
                soSet.add(so);
                rawEntries.push({
                    so,
                    imageUrl: m.url,
                    mediaLabel: m.label || 'اخرى',
                    uploader: m.uploader || row.assigned_by || '',
                    sourceDate: row.assign_date || ''
                });
            });
        });

        updateProgress(55, 100, `Loading order details for ${soSet.size} SO(s)...`);
        await fetchOrdersMap(Array.from(soSet));

        const items = rawEntries.map((entry, idx) => ({
            id: `batch_img_${entry.so}_${idx}_${entry.imageUrl.slice(-14)}`,
            ...entry,
            order: orderCache[entry.so] || null,
            imageType: 'pending',
            ai: null,
            comparison: null,
            error: '',
            usage: null
        }));

        items.sort((a, b) => {
            const toKey = it => `${(it.sourceDate || '').split('-').reverse().join('-')}`;
            return toKey(b).localeCompare(toKey(a)) || a.so.localeCompare(b.so);
        });

        updateProgress(100, 100, `Loaded ${items.length} unique image(s) from ${soSet.size} order(s) in range.`);
        return items;
    }

    // ---------------- OpenRouter Vision Call ----------------
    async function scanImageWithAI(item) {
        const apiKey = getApiKey();
        if (!apiKey) throw new Error('Please paste your OpenRouter API key first.');

        const model = getSelectedModel();
        const systemPrompt = (rulesTextarea?.value || '').trim() || DEFAULT_IMAGE_RULES;

        const context = {
            so: item.so,
            tech_selected_tag: item.mediaLabel || '',
            existing_order_model: item.order?.model || '',
            existing_order_serial: item.order?.serial || '',
            existing_order_io: item.order?.io || ''
        };

        const body = {
            model,
            temperature: 0.05,
            max_tokens: 420,
            messages: [
                { role: 'system', content: systemPrompt },
                {
                    role: 'user',
                    content: [
                        { type: 'text', text: `Inspect this image for a Samsung repair order.\nContext: ${JSON.stringify(context)}` },
                        { type: 'image_url', image_url: { url: item.imageUrl } }
                    ]
                }
            ]
        };

        const resp = await fetch(OPENROUTER_URL, {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${apiKey}`,
                'Content-Type': 'application/json',
                'HTTP-Referer': window.location.origin || 'https://kesystem.local',
                'X-Title': 'KE System AI Image Label Scanner Test'
            },
            body: JSON.stringify(body)
        });

        const data = await resp.json().catch(() => ({}));
        if (!resp.ok) {
            throw new Error(data?.error?.message || `HTTP ${resp.status}`);
        }

        const usage = data?.usage || {};
        const pTok = Number(usage.prompt_tokens) || 0;
        const cTok = Number(usage.completion_tokens) || 0;
        const tTok = Number(usage.total_tokens) || (pTok + cTok);
        usageTotals.prompt_tokens += pTok;
        usageTotals.completion_tokens += cTok;
        usageTotals.total_tokens += tTok;
        usageTotals.scanned_count += 1;

        let itemCost = 0;
        if (typeof usage.cost === 'number') {
            itemCost = usage.cost;
        } else if (EST_MODEL_PRICING[model]) {
            const p = EST_MODEL_PRICING[model];
            itemCost = ((pTok / 1e6) * p.input) + ((cTok / 1e6) * p.output);
            usageTotals.cost_is_estimated = true;
        }
        usageTotals.cost += itemCost;
        item.usage = { prompt_tokens: pTok, completion_tokens: cTok, total_tokens: tTok, cost: itemCost };

        const content = data?.choices?.[0]?.message?.content || '';
        const parsed = extractJsonObject(content);
        window.TrackingAIShared?.logAiUsageToDb?.({
            source: 'tracking_image_audit',
            so: item?.so || item?.order?.so || null,
            ai_model: model,
            image_url: item?.imageUrl || null,
            extracted_model: parsed?.model || null,
            extracted_serial: parsed?.serial || null,
            prompt_tokens: pTok,
            completion_tokens: cTok,
            total_tokens: tTok,
            raw_cost_usd: itemCost,
            notes: parsed?.image_type || null
        });
        if (!parsed || typeof parsed !== 'object') {
            item.imageType = 'error';
            item.error = 'Model returned non-JSON: ' + content.slice(0, 140);
            item.ai = { raw_response: content };
            item.comparison = null;
            return item;
        }

        const validTypes = ['label', 'invoice', 'error_screen', 'device_photo', 'part_photo', 'other'];
        let imgType = String(parsed.image_type || '').toLowerCase().trim();
        if (!validTypes.includes(imgType)) {
            imgType = parsed.is_label ? 'label' : 'other';
        }
        parsed.image_type = imgType;
        parsed.is_label = imgType === 'label' || parsed.is_label === true;

        // Clean any accidental version token appended to model
        if (parsed.model) {
            const split = stripVersionTokenFromModel(parsed.model);
            parsed.model = split.model;
            if (!parsed.version_code && split.version) parsed.version_code = split.version;
        }
        if (parsed.serial) {
            parsed.serial = normalizeCode(parsed.serial).replace(/[-_]/g, '');
        }

        item.ai = parsed;
        item.imageType = imgType;
        item.error = '';
        item.comparison = computeComparison(item);
        return item;
    }

    async function runScanQueue(targetItems) {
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

        updateProgress(0, total, `Scanning ${total} image(s) with ${getSelectedModel()}...`);

        async function worker() {
            while (!stopRequested) {
                const currentIndex = idx++;
                if (currentIndex >= total) break;
                const item = targetItems[currentIndex];
                try {
                    await scanImageWithAI(item);
                } catch (err) {
                    item.imageType = 'error';
                    item.error = err.message || String(err);
                }
                done++;
                updateProgress(done, total, stopRequested
                    ? `Stopping... (${done}/${total})`
                    : `Scanned ${done} / ${total} (${getSelectedModel()})`
                );
                if (done % 2 === 0 || done === total) renderAll();
            }
        }

        await Promise.all(Array.from({ length: Math.min(concurrency, total) }, () => worker()));
        setRunningState(false);
        updateProgress(done, total, stopRequested
            ? `Stopped at ${done} / ${total}.`
            : `Completed ${done} / ${total} image scan(s).`
        );
        renderAll();
    }

    // ---------------- Rendering ----------------
    function renderSummary() {
        const counts = {
            total: imgItems.length,
            label: 0,
            fills_missing: 0,
            mismatch: 0,
            invoice: 0,
            error_screen: 0,
            device_photo: 0,
            part_photo: 0,
            other: 0,
            pending: 0,
            error: 0
        };
        imgItems.forEach(it => {
            if (counts[it.imageType] !== undefined) counts[it.imageType]++;
            if (it.comparison?.fillsMissing) counts.fills_missing++;
            if (it.comparison?.hasMismatch) counts.mismatch++;
        });

        const cards = [
            { key: 'all', title: 'Total Images', count: counts.total, color: 'var(--text-color)' },
            { key: 'label', title: 'Labels Found 🏷️', count: counts.label, color: '#2e7d32' },
            { key: 'fills_missing', title: 'Fills Missing ✨', count: counts.fills_missing, color: '#0288d1' },
            { key: 'mismatch', title: 'Mismatch ⚠️', count: counts.mismatch, color: '#c62828' },
            { key: 'invoice', title: 'Invoices 🧾', count: counts.invoice, color: '#ef6c00' },
            { key: 'error_screen', title: 'Error Screens ⚡', count: counts.error_screen, color: '#d84315' },
            { key: 'other', title: 'Other / Non-Label', count: counts.other, color: '#78909c' },
            { key: 'pending', title: 'Pending', count: counts.pending, color: '#546e7a' },
            { key: 'error', title: 'Errors', count: counts.error, color: '#b71c1c' }
        ];

        summaryBar.innerHTML = cards.map(c => `
            <button type="button" data-img-card="${c.key}" style="background: var(--card-bg); border: 1px solid ${activeFilter === c.key ? c.color : 'var(--border-color)'}; border-top: 3px solid ${c.color}; border-radius: 6px; padding: 10px 10px; text-align: center; cursor: pointer; color: var(--text-color);">
                <div style="font-size: 11px; opacity: 0.85; font-weight: bold;">${c.title}</div>
                <div style="font-size: 21px; font-weight: 900; color: ${c.color}; margin-top: 2px;">${c.count}</div>
            </button>
        `).join('');

        summaryBar.querySelectorAll('[data-img-card]').forEach(btn => {
            btn.addEventListener('click', () => {
                activeFilter = btn.dataset.imgCard;
                renderAll();
            });
        });

        const chipKeys = ['all', 'label', 'fills_missing', 'mismatch', 'invoice', 'error_screen', 'device_photo', 'part_photo', 'other', 'pending', 'error'];
        filterChips.innerHTML = chipKeys.map(k => {
            const meta = TYPE_META[k];
            const isAct = activeFilter === k;
            const n = k === 'all' ? counts.total : counts[k];
            return `<button type="button" data-img-chip="${k}" style="padding: 5px 10px; font-size: 11px; font-weight: bold; border-radius: 999px; cursor: pointer; border: 1px solid ${meta.color}; background: ${isAct ? meta.color : meta.bg}; color: ${isAct ? '#fff' : meta.color};">${meta.label} (${n})</button>`;
        }).join('');

        filterChips.querySelectorAll('[data-img-chip]').forEach(btn => {
            btn.addEventListener('click', () => {
                activeFilter = btn.dataset.imgChip;
                renderAll();
            });
        });

        if (btnExportCsv) btnExportCsv.disabled = imgItems.length === 0;
    }

    function getFilteredItems() {
        const q = (searchInput?.value || '').trim().toLowerCase();
        return imgItems.filter(it => {
            if (activeFilter === 'fills_missing') {
                if (!it.comparison?.fillsMissing) return false;
            } else if (activeFilter === 'mismatch') {
                if (!it.comparison?.hasMismatch) return false;
            } else if (activeFilter !== 'all' && it.imageType !== activeFilter) {
                return false;
            }
            if (!q) return true;
            const hay = [
                it.so,
                it.uploader,
                it.mediaLabel,
                it.imageType,
                it.order?.model,
                it.order?.serial,
                it.ai?.model,
                it.ai?.serial,
                it.ai?.version_code,
                it.ai?.purchase_date,
                it.ai?.error_code,
                it.ai?.explanation_ar,
                it.ai?.explanation_en
            ].join(' ').toLowerCase();
            return hay.includes(q);
        });
    }

    function renderBadge(type) {
        const m = TYPE_META[type] || TYPE_META.pending;
        return `<span style="display:inline-block; padding:3px 8px; border-radius:999px; font-size:11px; font-weight:bold; background:${m.bg}; color:${m.color}; border:1px solid ${m.color}; white-space:nowrap;">${esc(m.label)}</span>`;
    }

    function renderStatusPill(label, color) {
        return `<span style="display:inline-block; padding:1px 6px; border-radius:4px; font-size:10px; font-weight:bold; border:1px solid ${color}; color:${color}; margin:1px 2px 1px 0; white-space:nowrap;">${esc(label)}</span>`;
    }

    function renderTable() {
        const filtered = getFilteredItems();
        if (filtered.length === 0) {
            resultsBody.innerHTML = `<tr><td colspan="11" style="padding: 26px; text-align: center; opacity: 0.7;">${imgItems.length === 0 ? 'No images loaded yet. Test a single SO, a list of SOs, or a date range.' : 'No images match the current filter/search.'}</td></tr>`;
            return;
        }

        resultsBody.innerHTML = filtered.map((it, idx) => {
            const meta = TYPE_META[it.imageType] || TYPE_META.pending;
            const cmp = it.comparison;
            const o = it.order || {};
            const isLast = it.id === lastInspectedItemId;
            const rowBg = isLast ? 'background: rgba(2,136,209,0.14);' : '';
            const inspectStyle = isLast
                ? 'padding: 4px 10px; font-size: 11px; cursor: pointer; background: #0288d1; color: #fff; border: 2px solid #81d4fa; border-radius: 4px; font-weight: 900;'
                : 'padding: 4px 10px; font-size: 11px; cursor: pointer; background: var(--btn-bg); color: var(--text-color); border: 1px solid var(--border-color); border-radius: 4px; font-weight: bold;';

            let aiModelSerialHtml = '<span style="opacity:0.55;">Waiting…</span>';
            let matchHtml = '—';
            let notesHtml = '';

            if (it.imageType === 'error') {
                aiModelSerialHtml = `<span style="color:#b71c1c;">Error</span>`;
                notesHtml = `<span style="color:#b71c1c;">${esc(it.error)}</span>`;
            } else if (it.ai) {
                const lines = [];
                if (it.ai.model) {
                    lines.push(`<strong>M:</strong> ${esc(it.ai.model)}${it.ai.version_code ? ` <span style="opacity:0.7; font-size:10px;">(${esc(it.ai.version_code)})</span>` : ''}`);
                }
                if (it.ai.serial) lines.push(`<strong>S:</strong> ${esc(it.ai.serial)}`);
                if (it.ai.purchase_date) lines.push(`<strong>Inv Date:</strong> ${esc(it.ai.purchase_date)}`);
                if (it.ai.error_code) lines.push(`<strong>Err Code:</strong> ${esc(it.ai.error_code)}`);
                aiModelSerialHtml = lines.length ? lines.join('<br>') : '<em style="opacity:0.65;">(No label data)</em>';

                const pills = [];
                if (cmp) {
                    if (cmp.modelStatus === 'fills_missing') pills.push(renderStatusPill('Model: NEW', '#0288d1'));
                    else if (cmp.modelStatus === 'match') pills.push(renderStatusPill('Model: ✓', '#2e7d32'));
                    else if (cmp.modelStatus === 'mismatch') pills.push(renderStatusPill('Model: ≠', '#c62828'));

                    if (cmp.serialStatus === 'fills_missing') pills.push(renderStatusPill('SN: NEW', '#0288d1'));
                    else if (cmp.serialStatus === 'match') pills.push(renderStatusPill('SN: ✓', '#2e7d32'));
                    else if (cmp.serialStatus === 'mismatch') pills.push(renderStatusPill('SN: ≠', '#c62828'));

                    if (it.ai.serial && cmp.serialCheck.decodedDate) {
                        pills.push(renderStatusPill(cmp.serialCheck.decodedDate, '#5c6bc0'));
                    } else if (it.ai.serial && !cmp.serialCheck.valid) {
                        pills.push(renderStatusPill(`SN len/fmt`, '#ef6c00'));
                    }
                }
                matchHtml = pills.length ? pills.join(' ') : '<span style="opacity:0.6;">—</span>';
                notesHtml = `<span style="opacity:0.9;">${esc(it.ai.explanation_ar || it.ai.explanation_en || '')}</span>` +
                    (it.ai.quality_note ? `<div style="font-size:10px; color:#ef6c00; margin-top:2px;">⚠ ${esc(it.ai.quality_note)}</div>` : '');
            }

            return `
                <tr style="border-bottom: 1px solid var(--border-color); border-left: 4px solid ${meta.color}; ${rowBg}">
                    <td style="padding: 6px 8px; opacity: 0.7;">${idx + 1}</td>
                    <td style="padding: 6px 8px;">${renderBadge(it.imageType)}</td>
                    <td style="padding: 6px 8px; text-align: center;">
                        <img src="${esc(it.imageUrl)}" alt="thumb" loading="lazy" data-img-inspect="${esc(it.id)}" style="width: 56px; height: 56px; object-fit: cover; border-radius: 4px; border: 1px solid var(--border-color); cursor: pointer;">
                    </td>
                    <td style="padding: 6px 8px; font-weight: bold; white-space: nowrap;">${esc(it.so)}</td>
                    <td style="padding: 6px 8px; white-space: nowrap;">${esc(it.sourceDate || '')}<br><span style="opacity:0.7; font-size:11px;">${esc(it.uploader || '—')}</span></td>
                    <td style="padding: 6px 8px; white-space: nowrap;">${esc(it.mediaLabel || '—')}</td>
                    <td style="padding: 6px 8px; font-size: 11px; word-break: break-all;">
                        <strong>M:</strong> ${esc(o.model || '—')}<br>
                        <strong>S:</strong> ${esc(o.serial || '—')}
                    </td>
                    <td style="padding: 6px 8px; font-size: 11px; word-break: break-all;">${aiModelSerialHtml}</td>
                    <td style="padding: 6px 8px;">${matchHtml}</td>
                    <td style="padding: 6px 8px; direction: auto; max-width: 240px; word-break: break-word;">${notesHtml}</td>
                    <td style="padding: 6px 8px; text-align: center; white-space: nowrap;">
                        <button type="button" data-img-inspect="${esc(it.id)}" style="${inspectStyle}">${isLast ? 'Viewing/Last' : 'Inspect'}</button>
                    </td>
                </tr>
            `;
        }).join('');

        resultsBody.querySelectorAll('[data-img-inspect]').forEach(el => {
            el.addEventListener('click', () => openModal(el.dataset.imgInspect));
        });
    }

    function renderAll() {
        renderSummary();
        renderTable();
    }

    function openModal(itemId) {
        const item = imgItems.find(x => x.id === itemId);
        if (!item) return;
        activeModalItemId = itemId;
        lastInspectedItemId = itemId;
        renderTable();

        const o = item.order || {};
        const ai = item.ai || {};
        const cmp = item.comparison || computeComparison(item);

        modalTitle.textContent = `Image Label Scan — SO: ${item.so}`;

        const pairRow = (color, bg, label, valHtml, mark = '') => `
            <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; padding:6px 8px; margin:5px 0; border-left:4px solid ${color}; background:${bg}; border-radius:4px;">
                <span style="font-size:12px; font-weight:bold; color:${color}; white-space:nowrap;">${label}</span>
                <span style="font-size:12px; text-align:right; word-break:break-all;">${valHtml}${mark ? ` <span style="margin-left:4px; font-weight:bold;">${mark}</span>` : ''}</span>
            </div>
        `;

        const markFor = status => {
            if (status === 'match') return '<span style="color:#66bb6a;">✓ Match</span>';
            if (status === 'fills_missing') return '<span style="color:#29b6f6;">✨ Fills Missing</span>';
            if (status === 'mismatch') return '<span style="color:#ef5350;">≠ Mismatch</span>';
            return '';
        };

        const warnings = (cmp.serialCheck?.warnings || []);
        const usageLine = item.usage
            ? `Tokens: ${item.usage.prompt_tokens} in / ${item.usage.completion_tokens} out • Cost: $${item.usage.cost.toFixed(6)}`
            : '';

        modalBody.innerHTML = `
            <div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); gap:14px;">
                <div style="background:var(--bg-color); border:1px solid var(--border-color); border-radius:6px; padding:10px; text-align:center;">
                    <a href="${esc(item.imageUrl)}" target="_blank" rel="noopener" title="Open full image in new tab">
                        <img src="${esc(item.imageUrl)}" alt="order image" style="max-width:100%; max-height:420px; border-radius:6px; object-fit:contain; border:1px solid var(--border-color);">
                    </a>
                    <div style="margin-top:8px; font-size:11px; opacity:0.8;">
                        Tech Tag: <strong>${esc(item.mediaLabel)}</strong> • Uploader: <strong>${esc(item.uploader || '—')}</strong> • Date: <strong>${esc(item.sourceDate || '—')}</strong>
                    </div>
                    ${usageLine ? `<div style="margin-top:4px; font-size:11px; opacity:0.75;">${esc(usageLine)}</div>` : ''}
                    <div style="margin-top:6px;">
                        <a href="${esc(item.imageUrl)}" target="_blank" rel="noopener" style="font-size:12px; color:#1976d2; text-decoration:underline;">🔗 Open Full-Resolution Image</a>
                    </div>
                </div>
                <div style="background:var(--bg-color); border:1px solid var(--border-color); border-radius:6px; padding:12px;">
                    <div style="margin-bottom:8px;">
                        <strong>Classification:</strong> ${renderBadge(item.imageType)}
                        ${ai.confidence !== undefined ? `<span style="font-size:11px; opacity:0.75;">(conf: ${esc(ai.confidence)})</span>` : ''}
                    </div>
                    ${item.error ? `<div style="color:#b71c1c; margin-bottom:8px;"><strong>Error:</strong> ${esc(item.error)}</div>` : ''}

                    <h4 style="margin:10px 0 4px 0;">Order Current Values (Supabase)</h4>
                    ${pairRow('#42a5f5', 'rgba(66,165,245,0.14)', 'Order Model', esc(o.model || '(empty)'))}
                    ${pairRow('#26a69a', 'rgba(38,166,154,0.14)', 'Order Serial', esc(o.serial || '(empty)'))}

                    <h4 style="margin:10px 0 4px 0;">AI Transcribed Values</h4>
                    ${pairRow('#42a5f5', 'rgba(66,165,245,0.14)', 'AI Model', esc(ai.model || '(none)'), markFor(cmp.modelStatus))}
                    ${pairRow('#ab47bc', 'rgba(171,71,188,0.14)', 'Version / BOM', esc(ai.version_code || '(none)'))}
                    ${pairRow('#26a69a', 'rgba(38,166,154,0.14)', 'AI Serial', esc(ai.serial || '(none)'), markFor(cmp.serialStatus))}
                    ${ai.purchase_date ? pairRow('#ffca28', 'rgba(255,202,40,0.14)', 'Invoice Date', esc(ai.purchase_date)) : ''}
                    ${ai.error_code ? pairRow('#ef5350', 'rgba(239,83,80,0.14)', 'Error Code', esc(ai.error_code)) : ''}

                    <div style="margin-top:10px; font-size:12px; padding:8px; background:var(--card-bg); border:1px solid var(--border-color); border-radius:4px;">
                        <div><strong>Model Check:</strong> ${esc(cmp.modelCheck.note)}</div>
                        <div><strong>Serial Check:</strong> ${esc(cmp.serialCheck.note)}</div>
                        ${warnings.length ? `<div style="color:#ef6c00; margin-top:4px;">⚠ ${esc(warnings.join(' • '))}</div>` : ''}
                    </div>

                    ${ai.quality_note ? `<div style="margin-top:8px; font-size:12px; color:#ef6c00;"><strong>Image Quality Note:</strong> ${esc(ai.quality_note)}</div>` : ''}
                    <hr style="border-color:var(--border-color); margin:10px 0;">
                    <div style="direction:rtl; text-align:right; margin-bottom:6px;"><strong>التوضيح:</strong> ${esc(ai.explanation_ar || '—')}</div>
                    <div><strong>Explanation:</strong> ${esc(ai.explanation_en || '—')}</div>
                </div>
            </div>
        `;

        if (btnOpenFullOrder) btnOpenFullOrder.style.display = item.order ? 'inline-block' : 'none';
        modalEl.style.display = 'flex';
    }

    function exportCsv() {
        const headers = [
            'image_type', 'is_label', 'so', 'source_date', 'uploader', 'tech_tag',
            'order_model', 'order_serial', 'ai_model', 'ai_version_code', 'ai_serial',
            'model_status', 'serial_status', 'model_check', 'serial_check', 'serial_decoded_date',
            'purchase_date', 'error_code', 'confidence', 'quality_note',
            'explanation_ar', 'explanation_en', 'tokens_in', 'tokens_out', 'est_cost_usd',
            'image_url', 'error'
        ];
        const rows = getFilteredItems().map(it => {
            const ai = it.ai || {};
            const cmp = it.comparison || computeComparison(it);
            return [
                it.imageType,
                ai.is_label ?? '',
                it.so,
                it.sourceDate || '',
                it.uploader || '',
                it.mediaLabel || '',
                it.order?.model || '',
                it.order?.serial || '',
                ai.model || '',
                ai.version_code || '',
                ai.serial || '',
                cmp.modelStatus,
                cmp.serialStatus,
                cmp.modelCheck.note,
                cmp.serialCheck.note,
                cmp.serialCheck.decodedDate,
                ai.purchase_date || '',
                ai.error_code || '',
                ai.confidence ?? '',
                ai.quality_note || '',
                ai.explanation_ar || '',
                ai.explanation_en || '',
                it.usage?.prompt_tokens ?? '',
                it.usage?.completion_tokens ?? '',
                it.usage?.cost ? it.usage.cost.toFixed(6) : '',
                it.imageUrl,
                it.error || ''
            ];
        });
        const csv = '\uFEFF' + Papa.unparse({ fields: headers, data: rows });
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `ke_ai_image_label_scan_${dateFromInput?.value || 'test'}_to_${dateToInput?.value || 'test'}.csv`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
    }

    // ---------------- Init & Listeners ----------------
    function initDefaults() {
        if (rulesTextarea && !rulesTextarea.value) {
            rulesTextarea.value = DEFAULT_IMAGE_RULES;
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

    btnTracking?.addEventListener('click', initDefaults);

    apiKeyInput?.addEventListener('input', () => syncApiKey(apiKeyInput.value));
    commentApiKeyInput?.addEventListener('input', () => {
        if (apiKeyInput && apiKeyInput.value !== commentApiKeyInput.value) {
            apiKeyInput.value = commentApiKeyInput.value;
        }
    });

    btnToggleKey?.addEventListener('click', () => {
        if (!apiKeyInput) return;
        apiKeyInput.type = apiKeyInput.type === 'password' ? 'text' : 'password';
    });

    btnClearKey?.addEventListener('click', () => syncApiKey(''));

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
        if (rulesTextarea) rulesTextarea.value = DEFAULT_IMAGE_RULES;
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
        if (window.trackingPermissions && window.trackingPermissions.image_audit_run_ai === false) {
            alert('You do not have permission to run Vision AI scans.');
            return;
        }
        const so = (singleSoInput?.value || '').trim();
        if (!so) {
            alert('Please paste an SO number first.');
            singleSoInput?.focus();
            return;
        }
        try {
            setRunningState(true);
            resetUsageTotals();
            imgItems = await loadImagesBySoList([so], Boolean(onlyLabeledChk?.checked));
            activeFilter = 'all';
            renderAll();
            setRunningState(false);

            if (imgItems.length > 0) {
                await runScanQueue(imgItems);
            } else {
                updateProgress(100, 100, `SO ${so}: no matching images found.`);
            }
        } catch (err) {
            setRunningState(false);
            updateProgress(0, 100, 'Error: ' + err.message);
            alert('Single SO Image Scan Error: ' + err.message);
        }
    });

    btnLoadMulti?.addEventListener('click', async () => {
        const soList = parseSoList(multiSosInput?.value || '');
        if (soList.length === 0) {
            alert('Please paste one or more SO numbers first.');
            multiSosInput?.focus();
            return;
        }
        try {
            setRunningState(true);
            resetUsageTotals();
            imgItems = await loadImagesBySoList(soList, Boolean(onlyLabeledChk?.checked));
            activeFilter = 'all';
            renderAll();
        } catch (err) {
            updateProgress(0, 100, 'Error: ' + err.message);
            alert('Multiple SOs Load Error: ' + err.message);
        } finally {
            setRunningState(false);
        }
    });

    btnRunMulti?.addEventListener('click', async () => {
        if (window.trackingPermissions && window.trackingPermissions.image_audit_run_ai === false) {
            alert('You do not have permission to run Vision AI scans.');
            return;
        }
        const soList = parseSoList(multiSosInput?.value || '');
        if (soList.length === 0) {
            alert('Please paste one or more SO numbers first.');
            multiSosInput?.focus();
            return;
        }
        try {
            setRunningState(true);
            resetUsageTotals();
            imgItems = await loadImagesBySoList(soList, Boolean(onlyLabeledChk?.checked));
            activeFilter = 'all';
            renderAll();
            setRunningState(false);

            const maxItems = Math.max(1, Math.min(1000, Number(maxItemsInput?.value) || 60));
            const queue = imgItems.slice(0, maxItems);
            if (queue.length > 0) await runScanQueue(queue);
            else updateProgress(100, 100, 'No matching images found in those orders.');
        } catch (err) {
            setRunningState(false);
            alert('Multiple SOs Scan Error: ' + err.message);
        }
    });

    btnLoadBatch?.addEventListener('click', async () => {
        try {
            setRunningState(true);
            resetUsageTotals();
            imgItems = await loadImagesByDateRange(dateFromInput.value, dateToInput.value, Boolean(onlyLabeledChk?.checked));
            activeFilter = 'all';
            renderAll();
        } catch (err) {
            updateProgress(0, 100, 'Error: ' + err.message);
            alert('Batch Image Load Error: ' + err.message);
        } finally {
            setRunningState(false);
        }
    });

    btnRunBatch?.addEventListener('click', async () => {
        if (window.trackingPermissions && window.trackingPermissions.image_audit_run_ai === false) {
            alert('You do not have permission to run Vision AI scans.');
            return;
        }
        try {
            if (imgItems.length === 0 || imgItems.every(it => it.imageType !== 'pending' && it.imageType !== 'error')) {
                setRunningState(true);
                resetUsageTotals();
                imgItems = await loadImagesByDateRange(dateFromInput.value, dateToInput.value, Boolean(onlyLabeledChk?.checked));
                activeFilter = 'all';
                renderAll();
                setRunningState(false);
            }
            const maxItems = Math.max(1, Math.min(1000, Number(maxItemsInput?.value) || 60));
            const queue = imgItems.filter(it => it.imageType === 'pending' || it.imageType === 'error').slice(0, maxItems);
            if (queue.length === 0) {
                alert('No pending images to scan.');
                return;
            }
            await runScanQueue(queue);
        } catch (err) {
            setRunningState(false);
            alert('Batch Scan Error: ' + err.message);
        }
    });

    btnStopBatch?.addEventListener('click', () => { stopRequested = true; });
    searchInput?.addEventListener('input', () => renderTable());
    btnExportCsv?.addEventListener('click', exportCsv);

    closeModalBtn?.addEventListener('click', () => { modalEl.style.display = 'none'; });
    btnCloseBottom?.addEventListener('click', () => { modalEl.style.display = 'none'; });

    btnOpenFullOrder?.addEventListener('click', () => {
        const item = imgItems.find(x => x.id === activeModalItemId);
        if (item?.order && typeof openViewOnlyModal === 'function') {
            modalEl.style.display = 'none';
            openViewOnlyModal(item.order);
        }
    });

    btnRetryOne?.addEventListener('click', async () => {
        if (window.trackingPermissions && window.trackingPermissions.image_audit_run_ai === false) {
            alert('You do not have permission to run Vision AI scans.');
            return;
        }
        const item = imgItems.find(x => x.id === activeModalItemId);
        if (!item) return;
        try {
            item.imageType = 'pending';
            item.error = '';
            await runScanQueue([item]);
            openModal(item.id);
        } catch (err) {
            alert('Re-scan Error: ' + err.message);
        }
    });

    initDefaults();
})();
