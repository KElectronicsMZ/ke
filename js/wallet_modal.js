// ============================================================================
// --- KE WALLET ICON, READ-ONLY MY WALLET MODAL & TICKET COLLECTION HOOK ---
// ============================================================================
// - Renders a custom animated SVG money icon right next to #bannerUsername.
// - Opens #myWalletModal (read-only personal view; past 30 days by default).
// - Each unsettled collection row has a Visa / Transfer checkbox revealing an
//   Upload Transfer Image button (uploads to existing repair_media bucket).
// - Exposes window.recordWalletCollectionFromTicket() for ticket_actions.js
//   and offline_sync.js (non-blocking, idempotent via client_tx_id).
// ============================================================================

(function () {
    'use strict';

    const WALLET_STYLE_ID = 'ke-wallet-modal-styles';

    function injectStyles() {
        if (document.getElementById(WALLET_STYLE_ID)) return;
        const style = document.createElement('style');
        style.id = WALLET_STYLE_ID;
        style.textContent = `
            .ke-wallet-inline-btn {
                position: relative;
                display: inline-flex;
                align-items: center;
                justify-content: center;
                width: 30px;
                height: 30px;
                margin-left: 8px;
                border-radius: 50%;
                border: 1px solid rgba(16, 185, 129, 0.55);
                background: linear-gradient(135deg, rgba(16, 185, 129, 0.18), rgba(6, 182, 212, 0.14));
                color: #10b981;
                cursor: pointer;
                vertical-align: middle;
                transition: transform 0.2s ease, box-shadow 0.2s ease;
                padding: 0;
            }
            .ke-wallet-inline-btn:hover {
                transform: translateY(-1px) scale(1.08);
                box-shadow: 0 0 14px rgba(16, 185, 129, 0.45);
            }
            .ke-wallet-dot {
                position: absolute;
                top: 1px;
                right: 1px;
                width: 7px;
                height: 7px;
                border-radius: 50%;
                background: #f59e0b;
                display: none;
                box-shadow: 0 0 0 0 rgba(245, 158, 11, 0.75);
                animation: keWalletPulse 2s infinite;
            }
            @keyframes keWalletPulse {
                0% { box-shadow: 0 0 0 0 rgba(245, 158, 11, 0.75); }
                70% { box-shadow: 0 0 0 6px rgba(245, 158, 11, 0); }
                100% { box-shadow: 0 0 0 0 rgba(245, 158, 11, 0); }
            }
            .ke-svg-money .coin-float { transform-origin: center; animation: keCoinFloat 2.6s ease-in-out infinite; }
            .ke-svg-money .sparkle-a { animation: keSparkle 2.2s ease-in-out infinite; }
            .ke-svg-money .bill-flap { transform-origin: 12px 10px; animation: keFlap 3.4s ease-in-out infinite; }
            @keyframes keCoinFloat { 0%,100% { transform: translateY(0); } 50% { transform: translateY(-2.2px); } }
            @keyframes keSparkle { 0%,100% { opacity: 0.35; } 50% { opacity: 1; } }
            @keyframes keFlap { 0%,100% { transform: rotate(0deg); } 50% { transform: rotate(-4deg); } }

            #myWalletModal {
                position: fixed;
                inset: 0;
                z-index: 10050;
                background: rgba(2, 6, 23, 0.72);
                backdrop-filter: blur(5px);
                display: none;
                align-items: center;
                justify-content: center;
                padding: 12px;
            }
            #myWalletModal.open { display: flex; }
            .ke-wm-card {
                width: 100%;
                max-width: 620px;
                max-height: 90vh;
                overflow-y: auto;
                background: var(--card-bg, #0f1724);
                color: var(--text-color, #f1f5f9);
                border: 1px solid var(--border-color, rgba(148,163,184,0.28));
                border-radius: 16px;
                box-shadow: 0 18px 48px rgba(0,0,0,0.4);
                display: flex;
                flex-direction: column;
            }
            .ke-wm-head {
                display: flex;
                align-items: center;
                justify-content: space-between;
                padding: 14px 18px;
                border-bottom: 1px solid var(--border-color, rgba(148,163,184,0.22));
                position: sticky;
                top: 0;
                background: var(--card-bg, #0f1724);
                z-index: 2;
            }
            .ke-wm-body { padding: 14px 18px 18px; }
            .ke-wm-hero {
                display: grid;
                grid-template-columns: 1fr 1fr;
                gap: 10px;
                margin-bottom: 14px;
            }
            .ke-wm-kpi {
                padding: 12px;
                border-radius: 12px;
                border: 1px solid var(--border-color, rgba(148,163,184,0.22));
                background: rgba(148,163,184,0.08);
            }
            .ke-wm-kpi.warn { border-left: 4px solid #f59e0b; background: rgba(245,158,11,0.1); }
            .ke-wm-kpi.info { border-left: 4px solid #0284c7; background: rgba(2,132,199,0.1); }
            .ke-wm-kpi-label { font-size: 11px; opacity: 0.78; font-weight: 700; text-transform: uppercase; }
            .ke-wm-kpi-val { font-size: 20px; font-weight: 800; margin-top: 4px; }
            .ke-wm-sec-title {
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 8px;
                font-size: 11px;
                font-weight: 800;
                letter-spacing: 0.06em;
                text-transform: uppercase;
                opacity: 0.8;
                margin: 14px 0 8px;
            }
            .ke-wm-item {
                border: 1px solid var(--border-color, rgba(148,163,184,0.22));
                border-radius: 12px;
                padding: 10px 12px;
                margin-bottom: 8px;
                font-size: 12.5px;
            }
            .ke-wm-item.in { border-left: 4px solid #10b981; background: rgba(16,185,129,0.09); }
            .ke-wm-item.out { border-left: 4px solid #e11d48; background: rgba(225,29,72,0.09); }
            .ke-wm-badge {
                display: inline-flex;
                align-items: center;
                gap: 4px;
                font-size: 10px;
                font-weight: 800;
                padding: 2px 7px;
                border-radius: 999px;
            }
            .ke-wm-badge.in { background: rgba(16,185,129,0.2); color: #059669; }
            .ke-wm-badge.out { background: rgba(225,29,72,0.2); color: #e11d48; }
            .ke-wm-badge.warn { background: rgba(245,158,11,0.2); color: #d97706; }
            .ke-wm-badge.info { background: rgba(2,132,199,0.2); color: #0284c7; }
            .ke-wm-visa-row {
                margin-top: 8px;
                padding-top: 8px;
                border-top: 1px dashed rgba(148,163,184,0.35);
                display: flex;
                align-items: center;
                justify-content: space-between;
                flex-wrap: wrap;
                gap: 8px;
                font-size: 12px;
            }
            .ke-wm-btn {
                border: 1px solid var(--border-color, rgba(148,163,184,0.35));
                background: rgba(148,163,184,0.14);
                color: var(--text-color, #f1f5f9);
                font-size: 11px;
                font-weight: 700;
                padding: 5px 10px;
                border-radius: 8px;
                cursor: pointer;
            }
            .ke-wm-btn.primary { background: #10b981; color: #fff; border-color: #059669; }
            @media (max-width: 600px) {
                #myWalletModal { align-items: flex-end; padding: 0; }
                .ke-wm-card { max-width: 100%; max-height: 92vh; border-radius: 18px 18px 0 0; }
                .ke-wm-hero { grid-template-columns: 1fr 1fr; }
                .ke-wm-kpi-val { font-size: 17px; }
            }
        `;
        document.head.appendChild(style);
    }

    function fmtMoney(n) {
        return Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });
    }

    function todayIso() {
        const d = new Date();
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }

    function daysAgoIso(days) {
        const d = new Date();
        d.setDate(d.getDate() - days);
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }

    function calcAgeDays(isoDate) {
        if (!isoDate) return 0;
        const m = String(isoDate).match(/^(\d{4})-(\d{2})-(\d{2})$/);
        if (!m) return 0;
        const rowMs = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime();
        const now = new Date();
        const todayMs = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
        return Math.max(0, Math.round((todayMs - rowMs) / 86400000));
    }

    function getNormalizedUser() {
        return window.currentUser && window.currentUser.username
            ? String(window.currentUser.username).trim().toLowerCase()
            : '';
    }

    // Cache go-live date briefly so ticket submit stays snappy
    let _cachedGoLive = null;
    async function getWalletGoLiveDate() {
        if (_cachedGoLive) return _cachedGoLive;
        try {
            const { data } = await supabaseClient
                .from('system_settings')
                .select('wallet_go_live_date')
                .eq('id', 1)
                .maybeSingle();
            _cachedGoLive = (data && data.wallet_go_live_date) ? String(data.wallet_go_live_date).trim() : '2027-01-01';
        } catch {
            _cachedGoLive = '2027-01-01';
        }
        return _cachedGoLive;
    }

    window.clearWalletGoLiveCache = function () { _cachedGoLive = null; };

    // Non-blocking helper invoked by ticket_actions.js and offline_sync.js
    window.recordWalletCollectionFromTicket = async function (opts) {
        try {
            const amount = Number(opts && opts.amount) || 0;
            if (amount <= 0) return { skipped: true };
            const so = String(opts.so || '').trim();
            const person = String(opts.person || '').trim().toLowerCase();
            if (!so || !person) return { skipped: true };

            const goLive = await getWalletGoLiveDate();
            const txDate = opts.tx_date || todayIso();
            const isTest = txDate < goLive;
            const clientTxId = opts.client_tx_id || `ticket_${so}_${person}_${txDate}_${amount}`;

            const payload = {
                client_tx_id: clientTxId,
                tx_date: txDate,
                direction: 'in',
                entry_type: 'collection',
                payment_method: 'cash',
                person_username: person,
                counterparty_username: '',
                recipient_name: '',
                amount: amount,
                so: so,
                category: 'customer_collection',
                comment: String(opts.comment || '').trim(),
                attachment_url: '',
                verification_status: 'not_needed',
                commit_status: 'committed',
                is_test: isTest,
                created_by: person
            };

            const { error } = await supabaseClient
                .from('wallet_transactions')
                .upsert(payload, { onConflict: 'client_tx_id', ignoreDuplicates: true });

            if (error) {
                console.warn('Wallet collection log warning:', error.message);
                return { error };
            }
            window.refreshMyWalletBadge?.();
            return { ok: true };
        } catch (err) {
            console.warn('Wallet collection log exception:', err);
            return { error: err };
        }
    };

    // Build custom animated SVG money icon next to #bannerUsername
    function mountWalletIcon() {
        const nameEl = document.getElementById('bannerUsername');
        if (!nameEl || document.getElementById('btnBannerWallet')) return;

        const btn = document.createElement('button');
        btn.id = 'btnBannerWallet';
        btn.type = 'button';
        btn.className = 'ke-wallet-inline-btn';
        btn.title = 'My Wallet';
        btn.setAttribute('aria-label', 'Open My Wallet');
        btn.innerHTML = `
            <span class="ke-wallet-dot" id="keBannerWalletDot"></span>
            <svg class="ke-svg-money" width="17" height="17" viewBox="0 0 24 24" fill="none">
                <g class="coin-float">
                    <circle cx="12" cy="6.2" r="3" fill="#fbbf24" fill-opacity="0.25" stroke="#fbbf24" stroke-width="1.5"/>
                    <path d="M12 4.9V7.5" stroke="#fbbf24" stroke-width="1.3" stroke-linecap="round"/>
                </g>
                <path class="sparkle-a" d="M19.5 4L20.1 5.4L21.5 6L20.1 6.6L19.5 8L18.9 6.6L17.5 6L18.9 5.4L19.5 4Z" fill="#34d399"/>
                <rect x="3.5" y="9" width="17" height="11" rx="2.8" fill="rgba(16,185,129,0.16)" stroke="currentColor" stroke-width="1.6"/>
                <path class="bill-flap" d="M6.5 9L15.5 6.8" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" opacity="0.7"/>
                <rect x="14.5" y="12.7" width="6" height="3.6" rx="1.2" fill="#06b6d4" fill-opacity="0.35" stroke="#06b6d4" stroke-width="1.3"/>
                <circle cx="16.4" cy="14.5" r="0.7" fill="#06b6d4"/>
            </svg>
        `;
        nameEl.insertAdjacentElement('afterend', btn);
        btn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            window.openMyWalletModal();
        });
    }

    function ensureModal() {
        let modal = document.getElementById('myWalletModal');
        if (modal) return modal;
        modal = document.createElement('div');
        modal.id = 'myWalletModal';
        modal.innerHTML = `
            <div class="ke-wm-card" role="dialog" aria-modal="true" aria-labelledby="keWmTitle">
                <div class="ke-wm-head">
                    <div>
                        <h3 id="keWmTitle" style="margin:0; font-size:16px;">My Wallet</h3>
                        <div id="keWmSub" style="font-size:11px; opacity:0.75;"></div>
                    </div>
                    <button type="button" class="ke-wm-btn" id="keWmCloseBtn">✕ Close</button>
                </div>
                <div class="ke-wm-body" id="keWmBody">Loading...</div>
            </div>
        `;
        document.body.appendChild(modal);
        modal.querySelector('#keWmCloseBtn').addEventListener('click', () => modal.classList.remove('open'));
        modal.addEventListener('click', (e) => { if (e.target === modal) modal.classList.remove('open'); });
        return modal;
    }

    let modalShowOlder = false;
    let modalPageLimit = 25;

    window.refreshMyWalletBadge = async function () {
        const user = getNormalizedUser();
        const dot = document.getElementById('keBannerWalletDot');
        if (!user || !dot || !window.supabaseClient) return;
        try {
            const { data } = await supabaseClient
                .from('wallet_unsettled_collections_view')
                .select('id, remaining_amount, payment_method')
                .eq('person_username', user)
                .gt('remaining_amount', 0)
                .limit(5);
            const hasCash = Array.isArray(data) && data.some(r => r.payment_method === 'cash' && Number(r.remaining_amount) > 0);
            dot.style.display = hasCash ? 'block' : 'none';
        } catch {
            dot.style.display = 'none';
        }
    };

    window.openMyWalletModal = async function () {
        const user = getNormalizedUser();
        if (!user) return;
        const modal = ensureModal();
        modal.classList.add('open');
        document.getElementById('keWmSub').textContent = `${user} · Read-Only (Past 30 Days)`;
        await renderWalletContents(user);
    };

    async function renderWalletContents(user) {
        const body = document.getElementById('keWmBody');
        body.innerHTML = '<div style="text-align:center; padding:24px; opacity:0.75;">Loading wallet data...</div>';

        const goLive = await getWalletGoLiveDate();
        const since30 = daysAgoIso(30);
        const minHistoryDate = modalShowOlder ? '2000-01-01' : (since30 > goLive ? since30 : since30);

        const [unsettledRes, histRes, credRes] = await Promise.all([
            supabaseClient
                .from('wallet_unsettled_collections_view')
                .select('id, tx_date, so, amount, remaining_amount, payment_method, attachment_url, verification_status, comment, is_test')
                .eq('person_username', user)
                .gt('remaining_amount', 0)
                .order('tx_date', { ascending: true }),
            supabaseClient
                .from('wallet_transactions')
                .select('id, tx_date, direction, entry_type, payment_method, counterparty_username, recipient_name, amount, credit_applied, so, comment, verification_status, commit_status, is_test')
                .eq('person_username', user)
                .eq('commit_status', 'committed')
                .gte('tx_date', minHistoryDate)
                .order('id', { ascending: false })
                .limit(modalPageLimit + 1),
            supabaseClient
                .from('wallet_tech_credits_view')
                .select('credit_balance, is_test')
                .eq('person_username', user)
        ]);

        const esc = window.escapeHtml;
        const unsettled = (unsettledRes.data || []);
        const rawHist = (histRes.data || []);
        const hasMore = rawHist.length > modalPageLimit;
        const history = rawHist.slice(0, modalPageLimit);
        const creditBalance = (credRes.data || []).reduce((s, c) => s + Number(c.credit_balance || 0), 0);

        const cashOnHand = unsettled
            .filter(u => u.payment_method === 'cash')
            .reduce((s, u) => s + Number(u.remaining_amount || 0), 0);
        const pendingTransfers = unsettled
            .filter(u => u.payment_method !== 'cash' && u.verification_status === 'pending_verification')
            .reduce((s, u) => s + Number(u.remaining_amount || 0), 0);

        body.innerHTML = `
            <div class="ke-wm-hero" ${creditBalance > 0 ? 'style="grid-template-columns:1fr 1fr 1fr;"' : ''}>
                <div class="ke-wm-kpi warn">
                    <div class="ke-wm-kpi-label">Cash on Hand</div>
                    <div class="ke-wm-kpi-val">${fmtMoney(cashOnHand)} EGP</div>
                </div>
                <div class="ke-wm-kpi info">
                    <div class="ke-wm-kpi-label">Pending Visa / Transfer</div>
                    <div class="ke-wm-kpi-val">${fmtMoney(pendingTransfers)} EGP</div>
                </div>
                ${creditBalance > 0 ? `
                <div class="ke-wm-kpi" style="border-left:4px solid #10b981; background:rgba(16,185,129,0.12);">
                    <div class="ke-wm-kpi-label">Credit Owed to You</div>
                    <div class="ke-wm-kpi-val" style="color:#10b981;">+${fmtMoney(creditBalance)} EGP</div>
                </div>` : ''}
            </div>
            <div style="font-size:11px; opacity:0.7; margin-bottom:10px;">Go-live date: <strong>${esc(goLive)}</strong> (test entries before this date are marked TEST).</div>

            <div class="ke-wm-sec-title">
                <span>Unsettled Collections (${unsettled.length})</span>
            </div>
            ${unsettled.length === 0
                ? '<div class="ke-wm-item" style="text-align:center; opacity:0.75;">No unsettled collections right now. ✓</div>'
                : unsettled.map(o => {
                    const isNonCash = o.payment_method !== 'cash';
                    const age = calcAgeDays(o.tx_date);
                    const ageCls = age > 7 ? 'out' : age > 3 ? 'warn' : 'in';
                    return `
                        <div class="ke-wm-item in">
                            <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
                                <div>
                                    <strong>SO ${esc(o.so)}</strong>
                                    <span class="ke-wm-badge ${ageCls}">${age}d</span>
                                    ${o.is_test ? '<span class="ke-wm-badge warn">TEST</span>' : ''}
                                </div>
                                <strong style="color:#059669;">+${fmtMoney(o.remaining_amount)} EGP</strong>
                            </div>
                            <div style="font-size:11px; opacity:0.8; margin-top:4px;">${esc(o.tx_date)} · ${esc(o.comment || 'Customer collection')}</div>
                            <div class="ke-wm-visa-row">
                                <label style="display:inline-flex; align-items:center; gap:6px; cursor:pointer; font-weight:600;">
                                    <input type="checkbox" data-wm-visa="${o.id}" data-wm-is-cash="${isNonCash ? '0' : '1'}" data-wm-rem="${o.remaining_amount}" ${isNonCash ? 'checked' : ''} ${o.verification_status === 'verified' ? 'disabled' : ''}>
                                    <span>Visa / Bank Transfer?</span>
                                </label>
                                ${isNonCash
                                    ? (o.verification_status === 'verified'
                                        ? '<span class="ke-wm-badge info">✓ Verified</span>'
                                        : (o.attachment_url
                                            ? `<a href="${esc(o.attachment_url)}" target="_blank" rel="noopener" class="ke-wm-badge info" style="text-decoration:none;">Proof Uploaded ↗</a>`
                                            : '<span class="ke-wm-badge warn">Upload Proof Needed</span>'))
                                    : '<span style="font-size:11px; opacity:0.75;">Cash</span>'}
                            </div>
                            ${!isNonCash ? `
                                <div id="wmSplitBox_${o.id}" style="display:none; margin-top:8px; padding:10px; border-radius:10px; background:rgba(2,132,199,0.08); border:1px dashed rgba(2,132,199,0.45); font-size:12px;">
                                    <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px; margin-bottom:8px;">
                                        <div>
                                            <div style="font-size:10px; opacity:0.78; margin-bottom:3px;">Method</div>
                                            <select id="wmSplitMethod_${o.id}" style="width:100%; padding:5px 7px; border-radius:7px; border:1px solid rgba(148,163,184,0.4); background:var(--card-bg,#0f1724); color:var(--text-color,#f1f5f9); font-size:12px;">
                                                <option value="bank_transfer">Bank Transfer</option>
                                                <option value="visa">Visa</option>
                                            </select>
                                        </div>
                                        <div>
                                            <div style="font-size:10px; opacity:0.78; margin-bottom:3px;">Transfer Amount (EGP)</div>
                                            <input type="number" id="wmSplitAmt_${o.id}" data-wm-split-amt="${o.id}" data-wm-rem="${o.remaining_amount}" min="0.01" max="${o.remaining_amount}" step="0.01" value="${o.remaining_amount}" style="width:100%; padding:5px 7px; border-radius:7px; border:1px solid rgba(148,163,184,0.4); background:var(--card-bg,#0f1724); color:var(--text-color,#f1f5f9); font-size:12px;">
                                        </div>
                                    </div>
                                    <div id="wmSplitHint_${o.id}" style="font-size:11px; margin-bottom:8px; opacity:0.9;">
                                        Full amount (${fmtMoney(o.remaining_amount)} EGP) moves to transfer verification.
                                    </div>
                                    <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                                        <input type="file" accept="image/*" id="wmSplitFile_${o.id}" style="font-size:11px; max-width:190px;">
                                        <button type="button" class="ke-wm-btn primary" data-wm-save-split="${o.id}" data-wm-so="${esc(o.so)}" data-wm-rem="${o.remaining_amount}">
                                            Save Transfer
                                        </button>
                                    </div>
                                </div>
                            ` : ''}
                            ${isNonCash && o.verification_status !== 'verified' ? `
                                <div style="margin-top:8px; display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                                    <input type="file" accept="image/*" id="wmFile_${o.id}" data-wm-file="${o.id}" data-wm-so="${esc(o.so)}" style="display:none;">
                                    <button type="button" class="ke-wm-btn primary" data-wm-upload-btn="${o.id}">
                                        📷 ${o.attachment_url ? 'Replace Transfer Image' : 'Upload Transfer Image'}
                                    </button>
                                </div>
                            ` : ''}
                        </div>
                    `;
                }).join('')
            }

            <div class="ke-wm-sec-title">
                <span>${modalShowOlder ? `All History (${history.length})` : `Past 30 Days (${history.length})`}</span>
                <button type="button" class="ke-wm-btn" id="keWmToggleOlder">
                    ${modalShowOlder ? 'Back to Past 30 Days' : 'Show Older (30+ days)'}
                </button>
            </div>
            ${history.length === 0
                ? '<div class="ke-wm-item" style="text-align:center; opacity:0.75;">No transactions in this period.</div>'
                : history.map(h => {
                    const isOut = h.entry_type === 'handover' && h.direction === 'in';
                    const isCreditReturn = h.entry_type === 'credit_return';
                    const visualDir = isOut ? 'out' : (isCreditReturn ? 'in' : h.direction);
                    const creditTag = Number(h.credit_applied) > 0 ? ` (+${fmtMoney(h.credit_applied)} credit applied)` : '';
                    return `
                        <div class="ke-wm-item ${visualDir}">
                            <div style="display:flex; justify-content:space-between; align-items:center;">
                                <span class="ke-wm-badge ${visualDir}">${isCreditReturn ? '↩ CREDIT RETURN' : (visualDir === 'in' ? '▲ IN' : '▼ OUT')}</span>
                                <strong style="color:${visualDir === 'in' ? '#059669' : '#e11d48'};">${visualDir === 'in' ? '+' : '-'}${fmtMoney(h.amount)} EGP</strong>
                            </div>
                            <div style="font-size:11px; opacity:0.82; margin-top:4px;">
                                ${esc(h.tx_date)} ·
                                ${isOut ? `Delivered to <strong>${esc(h.counterparty_username || 'Coordinator')}</strong>${esc(creditTag)}` : (isCreditReturn ? `Change returned by <strong>${esc(h.counterparty_username || 'Accountant')}</strong>` : (h.so ? `SO <strong>${esc(h.so)}</strong>` : esc(h.recipient_name || h.entry_type)))}
                                · ${esc(h.comment || '')}
                                ${h.is_test ? ' <span class="ke-wm-badge warn">TEST</span>' : ''}
                            </div>
                        </div>
                    `;
                }).join('')
            }
            ${hasMore ? `<button type="button" class="ke-wm-btn" id="keWmLoadMore" style="width:100%; margin-top:6px;">Load Older Records (+25)</button>` : ''}
        `;

        // Wire events
        body.querySelectorAll('[data-wm-visa]').forEach(chk => {
            chk.addEventListener('change', async () => {
                const id = chk.dataset.wmVisa;
                const wasCash = chk.dataset.wmIsCash === '1';
                if (wasCash) {
                    const box = body.querySelector(`#wmSplitBox_${id}`);
                    if (box) box.style.display = chk.checked ? 'block' : 'none';
                    return;
                }
                if (!chk.checked) {
                    const { data: mergeRes, error } = await supabaseClient
                        .rpc('merge_wallet_split', { p_tx_id: Number(id) });
                    if (error) {
                        alert('Could not revert/merge transfer back to cash: ' + error.message);
                    } else if (mergeRes && mergeRes.merged) {
                        window.refreshMyWalletBadge?.();
                    }
                    renderWalletContents(user);
                }
            });
        });

        body.querySelectorAll('[data-wm-split-amt]').forEach(inp => {
            inp.addEventListener('input', () => {
                const id = inp.dataset.wmSplitAmt;
                const rem = Number(inp.dataset.wmRem || 0);
                const val = Number(inp.value || 0);
                const hint = body.querySelector(`#wmSplitHint_${id}`);
                if (!hint) return;
                if (val <= 0 || val > rem) {
                    hint.innerHTML = `<span style="color:#e11d48;">Enter an amount between 0.01 and ${fmtMoney(rem)} EGP.</span>`;
                } else if (val < rem) {
                    hint.innerHTML = `<strong>Split:</strong> ${fmtMoney(rem - val)} EGP stays <strong>Cash</strong> · ${fmtMoney(val)} EGP moves to <strong>Transfer</strong>.`;
                } else {
                    hint.innerHTML = `Full amount (${fmtMoney(rem)} EGP) moves to transfer verification.`;
                }
            });
        });

        body.querySelectorAll('[data-wm-save-split]').forEach(btn => {
            btn.addEventListener('click', async () => {
                const id = Number(btn.dataset.wmSaveSplit);
                const so = btn.dataset.wmSo;
                const rem = Number(btn.dataset.wmRem || 0);
                const method = body.querySelector(`#wmSplitMethod_${id}`)?.value || 'bank_transfer';
                const amt = parseFloat(body.querySelector(`#wmSplitAmt_${id}`)?.value);
                const fileInp = body.querySelector(`#wmSplitFile_${id}`);
                const file = fileInp && fileInp.files ? fileInp.files[0] : null;

                if (!amt || amt <= 0 || amt > rem) {
                    return alert(`Enter a valid transfer amount between 0.01 and ${fmtMoney(rem)} EGP.`);
                }

                btn.disabled = true;
                btn.textContent = 'Saving...';
                try {
                    let url = '';
                    if (file && typeof window.uploadMediaToSupabase === 'function') {
                        url = await window.uploadMediaToSupabase(file, so, 'transfer_proof') || '';
                    }

                    if (amt < rem) {
                        const { error } = await supabaseClient.rpc('split_wallet_collection', {
                            p_tx_id: id,
                            p_transfer_amount: amt,
                            p_method: method,
                            p_attachment_url: url
                        });
                        if (error) throw error;
                    } else {
                        const upd = { payment_method: method, verification_status: 'pending_verification' };
                        if (url) upd.attachment_url = url;
                        const { error } = await supabaseClient
                            .from('wallet_transactions')
                            .update(upd)
                            .eq('id', id);
                        if (error) throw error;
                    }
                    window.refreshMyWalletBadge?.();
                } catch (err) {
                    alert('Could not save transfer: ' + err.message);
                }
                renderWalletContents(user);
            });
        });

        body.querySelectorAll('[data-wm-upload-btn]').forEach(btn => {
            btn.addEventListener('click', () => body.querySelector(`#wmFile_${btn.dataset.wmUploadBtn}`)?.click());
        });

        body.querySelectorAll('[data-wm-file]').forEach(inp => {
            inp.addEventListener('change', async () => {
                const file = inp.files && inp.files[0];
                if (!file) return;
                const id = inp.dataset.wmFile;
                const so = inp.dataset.wmSo;
                const btn = body.querySelector(`[data-wm-upload-btn="${id}"]`);
                if (btn) { btn.disabled = true; btn.textContent = 'Uploading...'; }
                try {
                    const url = typeof window.uploadMediaToSupabase === 'function'
                        ? await window.uploadMediaToSupabase(file, so, 'transfer_proof')
                        : null;
                    if (!url) throw new Error('Upload failed');
                    const { error } = await supabaseClient
                        .from('wallet_transactions')
                        .update({
                            payment_method: 'bank_transfer',
                            attachment_url: url,
                            verification_status: 'pending_verification'
                        })
                        .eq('id', id);
                    if (error) throw error;
                } catch (err) {
                    alert('Could not upload transfer proof: ' + err.message);
                }
                renderWalletContents(user);
            });
        });

        body.querySelector('#keWmToggleOlder')?.addEventListener('click', () => {
            modalShowOlder = !modalShowOlder;
            modalPageLimit = 25;
            renderWalletContents(user);
        });
        body.querySelector('#keWmLoadMore')?.addEventListener('click', () => {
            modalPageLimit += 25;
            renderWalletContents(user);
        });
    }

    // Boot safely
    function init() {
        injectStyles();
        mountWalletIcon();
        setTimeout(() => window.refreshMyWalletBadge?.(), 1500);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
