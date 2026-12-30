// =========================================================================
// Shared AI Audit Helpers (DUP-6)
// Used by both js/tracking.js (Comment Auditor) and
// js/tracking_image_audit.js (Image Auditor) so they share one order cache,
// date range builder, JSON extractor, and HTML escaper.
// =========================================================================
window.TrackingAIShared = (function () {
    const sharedOrderCache = {};

    function esc(val) {
        return typeof window.escapeHtml === 'function'
            ? window.escapeHtml(val)
            : String(val ?? '')
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;')
                .replace(/"/g, '&quot;');
    }

    function toHtmlDate(d) {
        if (typeof window.formatInputDate === 'function') return window.formatInputDate(d);
        const y = d.getFullYear();
        const m = String(d.getMonth() + 1).padStart(2, '0');
        const day = String(d.getDate()).padStart(2, '0');
        return `${y}-${m}-${day}`;
    }

    function buildDbDateRange(fromHtml, toHtml, maxDays = 120) {
        if (typeof window.buildKeDateRange === 'function') {
            return window.buildKeDateRange(fromHtml, toHtml).slice(0, maxDays);
        }
        const dates = [];
        const start = new Date(`${fromHtml}T00:00:00`);
        const end = new Date(`${toHtml}T00:00:00`);
        if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || start > end) return dates;
        const cur = new Date(start);
        let guard = 0;
        while (cur <= end && guard < maxDays) {
            const dd = String(cur.getDate()).padStart(2, '0');
            const mm = String(cur.getMonth() + 1).padStart(2, '0');
            dates.push(`${dd}-${mm}-${cur.getFullYear()}`);
            cur.setDate(cur.getDate() + 1);
            guard++;
        }
        return dates;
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

    async function fetchOrdersMap(soList, targetCache = sharedOrderCache) {
        const cache = targetCache || sharedOrderCache;
        const unique = [...new Set((soList || []).map(s => String(s || '').trim()).filter(Boolean))];
        const missing = unique.filter(so => !cache[so]);
        if (missing.length > 0 && typeof fetchAllRecords === 'function') {
            const rows = await fetchAllRecords('orders', 'so', missing);
            (rows || []).forEach(o => {
                if (o && o.so) cache[String(o.so).trim()] = o;
            });
        }
        return cache;
    }

    const AI_COST_MULTIPLIER = 3;

    async function logAiUsageToDb({
        source,
        so = null,
        ai_model = null,
        image_url = null,
        extracted_model = null,
        extracted_serial = null,
        prompt_tokens = 0,
        completion_tokens = 0,
        total_tokens = 0,
        raw_cost_usd = 0,
        notes = null
    }) {
        if (typeof window.supabaseClient === 'undefined') return;
        try {
            const username = String(window.currentUser?.username || '').trim().toLowerCase() || null;
            const raw = Number(raw_cost_usd) || 0;
            const billed = raw * AI_COST_MULTIPLIER;
            await window.supabaseClient.from('ai_usage_log').insert([{
                source: String(source || 'tracking'),
                so: so ? String(so) : null,
                username,
                ai_model: ai_model || null,
                image_url: image_url || null,
                extracted_model: extracted_model || null,
                extracted_serial: extracted_serial || null,
                prompt_tokens: Number(prompt_tokens) || 0,
                completion_tokens: Number(completion_tokens) || 0,
                total_tokens: Number(total_tokens) || 0,
                raw_cost_usd: Number(raw.toFixed(8)),
                billed_cost_usd: Number(billed.toFixed(8)),
                notes: notes || null
            }]);
        } catch (_err) {
            // Non-blocking audit log
        }
    }

    return {
        sharedOrderCache,
        AI_COST_MULTIPLIER,
        esc,
        toHtmlDate,
        buildDbDateRange,
        extractJsonObject,
        fetchOrdersMap,
        logAiUsageToDb
    };
})();
