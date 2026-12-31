/* ============================================================================
   KE System — HR Vacations & Days Off Portal (Supabase Engine)
   - Standalone app mirroring accounting/accounting.js auth & session guard
   - Exact original HR Analytics Dashboard design + smooth 60fps animations
   - Role-aware routing:
       * Employee / Technician -> My Leave (own balance & From->To request form)
       * Direct Supervisor     -> Team Approvals + My Leave
       * Manager / Admin       -> Full Analytics Dashboard + All Approvals + My Leave
   ============================================================================ */

(function () {
  'use strict';

  const SUPABASE_URL = 'https://nltzapfwhuidmjlnjwgy.supabase.co';
  const SUPABASE_KEY = 'sb_publishable_9uEZtAWURjryzdCaVwH2Eg_OaW1MmpC';
  const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

  const MOS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const SMOS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  const LEAVE_TYPES = [
    { key: 'Annual', ar: 'سنوية', label: 'Annual / سنوية', sub: 'Deducts quota · يخصم من الرصيد', cls: 'tc-deduct', chip: 't-annual', deducts: true },
    { key: 'Emergency', ar: 'عارضة', label: 'Emergency / عارضة', sub: 'Deducts quota · يخصم من الرصيد', cls: 'tc-deduct', chip: 't-emergency', deducts: true },
    { key: 'Formal', ar: 'رسمية', label: 'Formal / رسمية', sub: 'No deduction · بدون خصم', cls: 'tc-free', chip: 't-formal', deducts: false },
    { key: 'Sick', ar: 'مرضي', label: 'Sick / مرضي', sub: 'No deduction · بدون خصم', cls: 'tc-free', chip: 't-sick', deducts: false },
    { key: 'Weekly Ex', ar: 'بدل أسبوعية', label: 'Weekly Ex / بدل أسبوعية', sub: 'No deduction · بدون خصم', cls: 'tc-free', chip: 't-weekly', deducts: false },
    { key: 'Approveless', ar: 'بدون إذن', label: 'Approveless / بدون إذن', sub: 'Unauth · بدون موافقة', cls: 'tc-warn', chip: 't-approveless', deducts: false },
    { key: 'Unpaid', ar: 'بدون أجر', label: 'Unpaid / بدون أجر', sub: 'No pay · بدون خصم رصيد', cls: 'tc-warn', chip: 't-unpaid', deducts: false },
    { key: 'Exception', ar: 'استثناء', label: 'Exception / استثناء', sub: 'Field · مأمورية / استثناء', cls: 'tc-admin', chip: 't-exception', deducts: false },
    { key: 'Audit', ar: 'مراجعة', label: 'Audit / مراجعة', sub: 'Field · تفتيش / مراجعة', cls: 'tc-admin', chip: 't-audit', deducts: false }
  ];

  const TYPE_MAP = {};
  LEAVE_TYPES.forEach(t => { TYPE_MAP[t.key] = t; });
  const typeLabel = (k) => (TYPE_MAP[k] ? TYPE_MAP[k].label : k);
  const statusLabel = (s) => s === 'Approved' ? 'Approved / مقبول' : (s === 'Rejected' ? 'Rejected / مرفوض' : 'Pending / معلق');

  const state = {
    me: null,
    isAdmin: false,
    isManager: false,
    isSupervisor: false,
    canViewDashboard: false,
    canApproveAll: false,
    canManageEmployees: false,
    myTeam: [],
    profiles: [],
    profileByUser: {},
    requests: [],
    activeView: 'myLeave',
    dept: 'All',
    onlyLow: false,
    sCol: 'rem',
    sAsc: true,
    apprStatus: 'Pending',
    selectedType: 'Annual',
    curRows: [],
    fRecs: [],
    hits: [],
    yearInit: false,
    currentYear: String(new Date().getFullYear()),
    chartAnimId: 0
  };

  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const norm = (v) => String(v || '').trim().toLowerCase();

  function roleGroup(roleStr) {
    const r = norm(roleStr);
    if (r.split(',').map(x => x.trim()).includes('cs')) return 'CS';
    return 'OTHER';
  }

  function primaryRoleClass(roleStr) {
    const first = norm(roleStr).split(',')[0].trim();
    const known = ['cs', 'coordinator', 'technician', 'driver', 'manager', 'admin', 'accountant', 'warehouse', 'tracking', 'supervisor', 'cc'];
    return known.includes(first) ? first : 'other';
  }

  function formatRoleLabel(roleStr) {
    const raw = String(roleStr || 'Staff').trim();
    if (!raw) return 'Staff';
    return raw.split(',').map(part => {
      const t = part.trim();
      if (t.toLowerCase() === 'cs') return 'CS';
      if (t.toLowerCase() === 'cc') return 'CC';
      return t.charAt(0).toUpperCase() + t.slice(1).toLowerCase();
    }).join(', ');
  }

  function roleMatchesFilter(roleStr, filterVal) {
    if (!filterVal || filterVal === 'All') return true;
    const f = norm(filterVal);
    return norm(roleStr).split(',').map(x => x.trim()).includes(f);
  }

  function displayNameOf(p) {
    if (!p) return '';
    return String(p.display_name || p.username || '').trim();
  }

  function initials(name) {
    const parts = String(name || 'U').trim().split(/[\s_]+/).filter(Boolean);
    if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
    return String(parts[0] || 'U').slice(0, 2).toUpperCase();
  }

  function fmtDate(iso) {
    if (!iso) return '-';
    const m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return String(iso);
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return `${d.getDate()} ${SMOS[d.getMonth()]} ${d.getFullYear()}`;
  }

  function fmtDateTime(iso) {
    if (!iso) return '-';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '-';
    return `${d.getDate()} ${SMOS[d.getMonth()]} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  function toast(msg, isErr) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.style.borderColor = isErr ? '#ef4444' : '#06b6d4';
    el.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.classList.remove('show'), 3200);
  }

  function animateNumber(el, target, suffix) {
    if (!el) return;
    const end = Number(target || 0);
    const start = Number(el.dataset.val || 0);
    el.dataset.val = String(end);
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      el.textContent = `${end}${suffix || ''}`;
      return;
    }
    const t0 = performance.now();
    const dur = 420;
    function frame(now) {
      const p = Math.min(1, (now - t0) / dur);
      const val = Math.round(start + (end - start) * (1 - Math.pow(1 - p, 3)));
      el.textContent = `${val}${suffix || ''}`;
      if (p < 1) requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  }

  function resolveSupervisor(username) {
    const u = norm(username);
    const p = state.profileByUser[u];
    if (p && p.direct_supervisor) return norm(p.direct_supervisor);
    for (const sup of state.profiles) {
      const team = parseTeam(sup.team_members);
      if (team.includes(u)) return norm(sup.username);
    }
    return '';
  }

  function parseTeam(raw) {
    if (!raw) return [];
    try {
      const arr = typeof raw === 'string' ? JSON.parse(raw) : raw;
      return Array.isArray(arr) ? arr.map(x => norm(x)).filter(Boolean) : [];
    } catch {
      return [];
    }
  }

  function getEmployeeUsed(username, year) {
    const u = norm(username);
    const y = year || state.currentYear;
    return state.requests.filter(r =>
      r.status === 'Approved' &&
      norm(r.employee_username) === u &&
      (r.type === 'Annual' || r.type === 'Emergency') &&
      (y === 'All' || r.year === y)
    ).length;
  }

  function getPendingForMe() {
    if (state.canApproveAll) {
      return state.requests.filter(r => r.status === 'Pending');
    }
    if (state.isSupervisor) {
      const me = norm(state.me.username);
      const teamSet = new Set(state.myTeam);
      return state.requests.filter(r =>
        r.status === 'Pending' &&
        (norm(r.supervisor_username) === me || teamSet.has(norm(r.employee_username)))
      );
    }
    return [];
  }

  // ==================== AUTH BOOTSTRAP ====================
  async function bootstrap() {
    const titleEl = document.getElementById('authGateTitle');
    const msgEl = document.getElementById('authGateMsg');
    const actionsEl = document.getElementById('authGateActions');

    try {
      const { data: sessData } = await sb.auth.getSession();
      if (!sessData || !sessData.session) {
        titleEl.textContent = 'Sign In Required';
        msgEl.textContent = 'Please sign in through the main KE System first, then open HR.';
        actionsEl.style.display = 'block';
        return;
      }
      const email = sessData.session.user.email || '';
      const uname = email.split('@')[0].toLowerCase();

      const { data: me, error } = await sb
        .from('profiles')
        .select('username, display_name, role, annual_days, direct_supervisor, team_members, hr_permissions')
        .ilike('username', uname)
        .maybeSingle();

      if (error || !me) {
        titleEl.textContent = 'Profile Not Found';
        msgEl.textContent = error ? error.message : 'Could not load your KE System profile.';
        actionsEl.style.display = 'block';
        return;
      }

      const roleLower = norm(me.role);
      const hp = (me.hr_permissions && typeof me.hr_permissions === 'object') ? me.hr_permissions : {};

      state.me = me;
      state.isAdmin = roleLower.includes('admin');
      state.isManager = roleLower.includes('manager');
      state.canViewDashboard = state.isAdmin || state.isManager || Boolean(hp.can_view_dashboard);
      state.canApproveAll = state.isAdmin || state.isManager || Boolean(hp.can_approve_all);
      state.canManageEmployees = state.isAdmin || state.isManager || Boolean(hp.can_manage_employees);

      document.getElementById('authGate').style.display = 'none';
      document.getElementById('appMain').style.display = 'flex';
      document.getElementById('sideUserInfo').textContent = `${displayNameOf(me)} · ${me.role || 'Staff'}`;

      buildTypeGrid();
      await loadAll(true);
    } catch (err) {
      titleEl.textContent = 'Connection Error';
      msgEl.textContent = err.message || 'Unable to reach Supabase.';
      actionsEl.style.display = 'block';
    }
  }

  // ==================== DATA LOADER ====================
  window.loadAll = async function (isInitial) {
    const btn = document.getElementById('btnSync');
    if (btn) { btn.disabled = true; btn.textContent = 'Syncing...'; }

    try {
      const [profRes, reqRes] = await Promise.all([
        sb.from('profiles')
          .select('username, display_name, role, annual_days, direct_supervisor, team_members')
          .order('username'),
        sb.from('hr_requests')
          .select('*')
          .order('request_date', { ascending: false })
          .order('created_at', { ascending: false })
      ]);

      if (profRes.error) throw profRes.error;
      if (reqRes.error) throw reqRes.error;

      state.profiles = profRes.data || [];
      state.profileByUser = {};
      state.profiles.forEach(p => {
        state.profileByUser[norm(p.username)] = p;
      });

      // Compute my direct reports from BOTH direct_supervisor and team_members
      const meU = norm(state.me.username);
      const myProfileLive = state.profileByUser[meU] || state.me;
      const fromArr = parseTeam(myProfileLive.team_members);
      const fromCol = state.profiles
        .filter(p => norm(p.direct_supervisor) === meU)
        .map(p => norm(p.username));
      state.myTeam = Array.from(new Set([...fromArr, ...fromCol])).filter(u => u && u !== meU);
      state.isSupervisor = norm(myProfileLive.role).includes('supervisor') || state.myTeam.length > 0;

      // Normalize request rows
      state.requests = (reqRes.data || []).map(r => {
        const m = String(r.request_date || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
        const d = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
        const typeClean = String(r.type || '').trim() === 'Un paid' ? 'Unpaid' : String(r.type || '').trim();
        const empP = state.profileByUser[norm(r.employee_username)];
        return {
          ...r,
          type: typeClean,
          name: displayNameOf(empP) || String(r.employee_name || r.employee_username || '').trim(),
          role: empP ? (empP.role || 'Staff') : (r.department || 'Staff'),
          dept: empP ? roleGroup(empP.role) : (norm(r.department) === 'cs' ? 'CS' : 'OTHER'),
          year: m ? m[1] : '',
          month: d ? MOS[d.getMonth()] : '',
          fullDate: fmtDate(r.request_date),
          ts: d ? d.getTime() : 0
        };
      });

      // Initialize Year dropdown dynamically
      if (!state.yearInit) {
        const yrs = new Set([state.currentYear, '2025', '2026']);
        state.requests.forEach(r => { if (r.year) yrs.add(r.year); });
        const sorted = Array.from(yrs).sort();
        const yrSel = document.getElementById('yr');
        yrSel.innerHTML = '';
        const optAll = document.createElement('option');
        optAll.value = 'All'; optAll.text = 'All Years / كل السنوات';
        yrSel.appendChild(optAll);
        sorted.forEach(y => {
          const o = document.createElement('option');
          o.value = y; o.text = y;
          if (y === state.currentYear) o.selected = true;
          yrSel.appendChild(o);
        });
        state.yearInit = true;
      }

      // Configure role-based tabs & buttons
      const showApprovals = state.canApproveAll || state.isSupervisor;
      document.getElementById('tabDashboard').style.display = state.canViewDashboard ? 'flex' : 'none';
      document.getElementById('tabApprovals').style.display = showApprovals ? 'flex' : 'none';
      document.getElementById('sideApprovalsBtn').style.display = showApprovals ? 'inline-flex' : 'none';
      document.getElementById('btnManageQuotas').style.display = state.canManageEmployees ? 'inline-flex' : 'none';
      document.getElementById('btnExportCsv').style.display = state.canViewDashboard ? 'inline-flex' : 'none';

      const pendingCount = getPendingForMe().length;
      document.getElementById('pndCnt').textContent = pendingCount;
      const badge = document.getElementById('navPndBadge');
      badge.textContent = pendingCount;
      badge.classList.toggle('pulse', pendingCount > 0);

      if (isInitial) {
        const defaultView = state.canViewDashboard ? 'dashboard' : (showApprovals ? 'approvals' : 'myLeave');
        switchView(defaultView);
      } else {
        renderActiveView();
      }
    } catch (err) {
      toast('Sync failed: ' + err.message, true);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = '↻ Sync / تحديث'; }
    }
  };

  // ==================== VIEW SWITCHING ====================
  window.switchView = function (view) {
    if (view === 'dashboard' && !state.canViewDashboard) view = 'myLeave';
    if (view === 'approvals' && !(state.canApproveAll || state.isSupervisor)) view = 'myLeave';

    state.activeView = view;
    document.querySelectorAll('.nav-tab').forEach(b => b.classList.toggle('act', b.dataset.view === view));
    document.getElementById('viewDashboard').classList.toggle('active', view === 'dashboard');
    document.getElementById('viewApprovals').classList.toggle('active', view === 'approvals');
    document.getElementById('viewMyLeave').classList.toggle('active', view === 'myLeave');
    document.getElementById('dashFilters').style.display = view === 'dashboard' ? 'flex' : 'none';

    renderActiveView();
  };

  function renderActiveView() {
    if (state.activeView === 'dashboard') renderDashboard();
    else if (state.activeView === 'approvals') renderApprovals();
    else renderMyLeave();
  }

  // ==================== VIEW 1: EXACT ANALYTICS DASHBOARD ====================
  window.setDept = function (d) {
    state.dept = d || 'All';
    renderDashboard();
  };

  window.toggleLow = function (el) {
    state.onlyLow = !state.onlyLow;
    if (el) el.classList.toggle('act', state.onlyLow);
    renderDashboard();
  };

  window.sortBy = function (c) {
    state.sAsc = state.sCol === c ? !state.sAsc : true;
    state.sCol = c;
    renderDashboard();
  };

  function dashboardEmployees() {
    return state.profiles
      .filter(p => {
        const r = norm(p.role);
        return !r.includes('test_');
      })
      .map(p => ({
        username: p.username,
        name: displayNameOf(p),
        dept: roleGroup(p.role),
        role: p.role || 'Staff',
        quota: Number(p.annual_days) || 21
      }));
  }

  window.renderDashboard = function () {
    if (!state.canViewDashboard) return;
    state.hits = [];

    const y = document.getElementById('yr').value || 'All';
    const m = document.getElementById('mo').value || 'All';
    const q = (document.getElementById('q').value || '').toLowerCase();

    const approved = state.requests.filter(r => r.status === 'Approved');
    const emps = dashboardEmployees().filter(e =>
      roleMatchesFilter(e.role, state.dept) &&
      (e.name.toLowerCase().includes(q) || e.username.toLowerCase().includes(q))
    );
    const recs = approved.filter(r =>
      (y === 'All' || r.year === y) &&
      (m === 'All' || r.month === m) &&
      roleMatchesFilter(r.role, state.dept)
    );
    const ytd = approved.filter(r =>
      (y === 'All' || r.year === y) &&
      roleMatchesFilter(r.role, state.dept)
    );
    state.fRecs = recs;

    let v1 = 0, v2 = 0, v3 = 0, v4 = 0, v5 = 0, v6 = 0, totQ = 0, totU = 0, wC = 0, uC = 0;
    let rows = emps.map(e => {
      const eu = norm(e.username);
      const er = recs.filter(r => norm(r.employee_username) === eu);
      const an = er.filter(r => r.type === 'Annual').length;
      const em = er.filter(r => r.type === 'Emergency').length;
      const fm = er.filter(r => r.type === 'Formal').length;
      const sk = er.filter(r => r.type === 'Sick').length;
      const wk = er.filter(r => r.type === 'Weekly Ex').length;
      const wo = er.filter(r => r.type === 'Approveless').length;
      const up = er.filter(r => r.type === 'Unpaid').length;
      const ex = er.filter(r => r.type === 'Exception').length;
      const au = er.filter(r => r.type === 'Audit').length;
      const vc = er.filter(r => r.type !== 'Exception' && r.type !== 'Audit').length;
      const used = ytd.filter(r => norm(r.employee_username) === eu && (r.type === 'Annual' || r.type === 'Emergency')).length;
      const rem = e.quota - used;

      v1 += vc; v2 += rem; v3 += ex; v4 += au; v5 += (wo + up);
      totQ += e.quota; totU += used; wC += wo; uC += up;
      if (rem <= 3) v6++;
      return { username: e.username, name: e.name, dept: e.dept, role: e.role, quota: e.quota, used, vc, an, em, fm, sk, wk, wo, up, ex, au, rem };
    });

    if (state.onlyLow) rows = rows.filter(r => r.rem <= 3);
    rows.sort((a, b) => (a[state.sCol] > b[state.sCol] ? 1 : -1) * (state.sAsc ? 1 : -1));
    state.curRows = rows;

    animateNumber(document.getElementById('k1'), v1);
    animateNumber(document.getElementById('k2'), v2);
    document.getElementById('k2s').textContent = (totQ ? Math.round(totU / totQ * 100) : 0) + '% used / مستهلك';
    animateNumber(document.getElementById('k3'), v3);
    animateNumber(document.getElementById('k4'), v4);
    animateNumber(document.getElementById('k5'), v5);
    document.getElementById('k5s').textContent = `${wC} بدون إذن / ${uC} بدون أجر`;
    animateNumber(document.getElementById('k6'), v6);
    document.getElementById('cntLbl').textContent = `${rows.length} staff / موظف`;

    const t5 = document.getElementById('t5');
    const tb = document.getElementById('tb');
    t5.innerHTML = '';
    tb.innerHTML = '';

    rows.slice().sort((a, b) => b.rem - a.rem).slice(0, 5).forEach(e => {
      addTr(t5, [
        { v: e.name },
        { v: formatRoleLabel(e.role), c: 'bdg ' + primaryRoleClass(e.role) },
        { v: e.rem + 'd', c: e.rem <= 3 ? 'low' : 'ok' }
      ], () => openEmp(e.username));
    });

    rows.forEach(e => {
      addTr(tb, [
        { v: e.name, b: 1 },
        { v: formatRoleLabel(e.role), c: 'bdg ' + primaryRoleClass(e.role) },
        { v: e.vc }, { v: e.an }, { v: e.em }, { v: e.fm }, { v: e.sk }, { v: e.wk },
        { v: e.wo, c: e.wo > 0 ? 'warn' : '' },
        { v: e.up, c: e.up > 0 ? 'warn' : '' },
        { v: e.ex }, { v: e.au },
        { v: e.rem, c: e.rem <= 3 ? 'low' : 'ok' }
      ], () => openEmp(e.username));
    });

    animateCharts(ytd, recs);
  };

  function setupC(id) {
    const c = document.getElementById(id);
    const x = c.getContext('2d');
    const w = c.offsetWidth || 300;
    c.width = w * 2;
    c.height = 370;
    x.setTransform(2, 0, 0, 2, 0, 0);
    return { x, w, h: 185 };
  }

  function animateCharts(yrRecs, recs) {
    const myId = ++state.chartAnimId;
    const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const t0 = performance.now();
    const dur = reduced ? 0 : 620;

    function tick(now) {
      if (myId !== state.chartAnimId) return;
      const rawP = dur ? Math.min(1, (now - t0) / dur) : 1;
      const ease = 1 - Math.pow(1 - rawP, 3);
      state.hits = [];
      drawLine(yrRecs, ease);
      drawBar(recs, ease);
      drawDonut(recs, ease);
      if (rawP < 1) requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  }

  function drawLine(yrRecs, p) {
    const { x, w, h } = setupC('cLine');
    const vals = MOS.map(m => yrRecs.filter(r => r.month === m).length);
    const max = Math.max(4, ...vals);

    x.strokeStyle = '#262b3d'; x.fillStyle = '#8b93a7'; x.font = '10px sans-serif';
    for (let i = 0; i <= 3; i++) {
      const y = 14 + (h - 38) * (i / 3);
      x.beginPath(); x.moveTo(22, y); x.lineTo(w - 10, y); x.stroke();
      x.fillText(Math.round(max * (1 - i / 3)), 2, y + 3);
    }

    const step = (w - 38) / 11;
    const pts = vals.map((v, i) => ({
      px: 28 + i * step,
      py: 14 + (h - 38) * (1 - (v * p) / max),
      m: MOS[i],
      v
    }));

    // Subtle gradient fill
    x.beginPath();
    pts.forEach((pt, i) => i ? x.lineTo(pt.px, pt.py) : x.moveTo(pt.px, pt.py));
    x.strokeStyle = '#06b6d4'; x.lineWidth = 2.5; x.stroke();

    x.lineTo(pts[pts.length - 1].px, h - 24);
    x.lineTo(pts[0].px, h - 24);
    x.closePath();
    const grad = x.createLinearGradient(0, 14, 0, h - 24);
    grad.addColorStop(0, 'rgba(6, 182, 212, 0.22)');
    grad.addColorStop(1, 'rgba(6, 182, 212, 0)');
    x.fillStyle = grad; x.fill();

    pts.forEach(pt => {
      x.fillStyle = '#3b82f6'; x.beginPath(); x.arc(pt.px, pt.py, 4, 0, Math.PI * 2); x.fill();
      x.fillStyle = '#8b93a7'; x.fillText(pt.m.slice(0, 3), pt.px - 9, h - 8);
      if (p >= 1) {
        state.hits.push({
          id: 'cLine', s: 'r', x: pt.px - 10, y: pt.py - 10, w: 20, h: 20,
          t: `${pt.m}: ${pt.v} (Click)`, title: `${pt.m} Activity`,
          list: yrRecs.filter(r => r.month === pt.m)
        });
      }
    });
  }

  function drawBar(recs, p) {
    const { x, w, h } = setupC('cBar');
    const types = ['Annual', 'Emergency', 'Formal', 'Approveless', 'Unpaid', 'Exception', 'Audit'];
    const sh = ['Ann', 'Emg', 'Frm', 'Appr', 'Unpd', 'Exc', 'Aud'];
    const cs = types.map(k => recs.filter(r => r.dept === 'CS' && r.type === k).length);
    const oth = types.map(k => recs.filter(r => r.dept !== 'CS' && r.type === k).length);
    const max = Math.max(4, ...cs, ...oth);

    x.strokeStyle = '#262b3d'; x.fillStyle = '#8b93a7'; x.font = '10px sans-serif';
    for (let i = 0; i <= 3; i++) {
      const y = 14 + (h - 38) * (i / 3);
      x.beginPath(); x.moveTo(22, y); x.lineTo(w - 8, y); x.stroke();
      x.fillText(Math.round(max * (1 - i / 3)), 2, y + 3);
    }

    const st = (w - 30) / types.length;
    types.forEach((l, i) => {
      const px = 26 + i * st;
      const bw = Math.min(13, st * 0.3);
      const h1 = (((h - 38) * cs[i]) / max) * p;
      const h2 = (((h - 38) * oth[i]) / max) * p;

      x.fillStyle = '#3b82f6'; x.fillRect(px, h - 24 - h1, bw, h1);
      x.fillStyle = '#10b981'; x.fillRect(px + bw + 2, h - 24 - h2, bw, h2);
      x.fillStyle = '#cbd5e1'; x.fillText(sh[i], px, h - 8);

      if (p >= 1) {
        state.hits.push({
          id: 'cBar', s: 'r', x: px, y: h - 24 - Math.max(h1, 12), w: bw, h: Math.max(h1, 12),
          t: `CS ${l}: ${cs[i]}`, title: `CS — ${l}`,
          list: recs.filter(r => r.dept === 'CS' && r.type === l)
        });
        state.hits.push({
          id: 'cBar', s: 'r', x: px + bw + 2, y: h - 24 - Math.max(h2, 12), w: bw, h: Math.max(h2, 12),
          t: `Other ${l}: ${oth[i]}`, title: `Other — ${l}`,
          list: recs.filter(r => r.dept !== 'CS' && r.type === l)
        });
      }
    });
  }

  function drawDonut(recs, p) {
    const { x } = setupC('cDonut');
    const types = ['Annual', 'Emergency', 'Formal', 'Approveless', 'Unpaid', 'Exception', 'Audit'];
    const vals = types.map(k => recs.filter(r => r.type === k).length);
    const tot = vals.reduce((a, b) => a + b, 0);
    const cols = ['#3b82f6', '#06b6d4', '#10b981', '#f59e0b', '#ec4899', '#0ea5e9', '#6366f1'];
    let a = -Math.PI / 2;
    const cx = 58, cy = 92, r = 46;

    if (!tot) {
      x.strokeStyle = '#262b3d'; x.lineWidth = 14;
      x.beginPath(); x.arc(cx, cy, r, 0, Math.PI * 2); x.stroke();
    } else {
      vals.forEach((v, i) => {
        if (!v) return;
        const sl = (v / tot) * Math.PI * 2 * p;
        x.beginPath(); x.strokeStyle = cols[i]; x.lineWidth = 15;
        x.arc(cx, cy, r, a, a + sl); x.stroke();
        if (p >= 1) {
          state.hits.push({
            id: 'cDonut', s: 'a', cx, cy, rMin: 34, rMax: 58, a1: a, a2: a + sl,
            t: `${types[i]}: ${v}`, title: `${types[i]} — Details`,
            list: recs.filter(rec => rec.type === types[i])
          });
        }
        a += sl;
      });
    }

    x.fillStyle = '#fff'; x.font = 'bold 16px sans-serif'; x.textAlign = 'center';
    x.fillText(Math.round(tot * p), cx, cy + 5);
    x.textAlign = 'left'; x.font = '10px sans-serif';

    types.forEach((l, i) => {
      const y = 24 + i * 22;
      x.fillStyle = cols[i]; x.fillRect(118, y - 7, 8, 8);
      x.fillStyle = '#cbd5e1'; x.fillText(`${l.slice(0, 11)} (${vals[i]})`, 130, y);
      if (p >= 1) {
        state.hits.push({
          id: 'cDonut', s: 'r', x: 116, y: y - 10, w: 115, h: 16,
          t: `${l}: ${vals[i]}`, title: `${l} — Details`,
          list: recs.filter(rec => rec.type === l)
        });
      }
    });
  }

  function findHit(id, mx, my) {
    return state.hits.find(z => {
      if (z.id !== id) return false;
      if (z.s === 'r') return mx >= z.x && mx <= z.x + z.w && my >= z.y && my <= z.y + z.h;
      const dx = mx - z.cx, dy = my - z.cy;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d < z.rMin || d > z.rMax) return false;
      let ang = Math.atan2(dy, dx);
      if (ang < -Math.PI / 2) ang += Math.PI * 2;
      return ang >= z.a1 && ang <= z.a2;
    });
  }

  function addTr(tb, cells, fn) {
    const tr = document.createElement('tr');
    if (fn) tr.onclick = fn;
    cells.forEach(c => {
      const td = document.createElement('td');
      if (c.c) {
        const s = document.createElement('span');
        s.className = c.c; s.textContent = c.v;
        td.appendChild(s);
      } else {
        td.textContent = c.v;
        if (c.b) td.style.fontWeight = '700';
      }
      tr.appendChild(td);
    });
    tb.appendChild(tr);
  }

  // Drill-down Modals
  function showModal(title, hdrs, items, mapFn, rowFn, skipSort) {
    document.getElementById('mTitle').textContent = `${title} (${items.length})`;
    const mh = document.getElementById('mHead');
    const mb = document.getElementById('mBody');
    mh.innerHTML = ''; mb.innerHTML = '';
    const tr = document.createElement('tr');
    hdrs.forEach(h => { const th = document.createElement('th'); th.textContent = h; tr.appendChild(th); });
    mh.appendChild(tr);
    if (!items.length) addTr(mb, hdrs.map((_, i) => ({ v: i === 0 ? 'No records found' : '-' })));
    else {
      const arr = skipSort ? items : items.slice().sort((a, b) => (b.ts || 0) - (a.ts || 0));
      arr.forEach(x => addTr(mb, mapFn(x), rowFn ? () => rowFn(x) : null));
    }
    document.getElementById('mod').classList.add('open');
  }

  window.openEmp = function (username) {
    const u = norm(username);
    const p = state.profileByUser[u];
    const y = document.getElementById('yr').value || 'All';
    const list = state.requests.filter(r => r.status === 'Approved' && norm(r.employee_username) === u && (y === 'All' || r.year === y));
    showModal(
      `${displayNameOf(p) || username} — History / السجل (${y})`,
      ['Date / التاريخ', 'Type / النوع', 'Role / الدور', 'Notes / ملاحظات'],
      list,
      r => [{ v: r.fullDate }, { v: typeLabel(r.type), b: 1 }, { v: formatRoleLabel(r.role), c: 'bdg ' + primaryRoleClass(r.role) }, { v: r.notes || '-' }]
    );
  };

  function openSlice(title, list) {
    showModal(
      title,
      ['Date / التاريخ', 'Employee / الموظف', 'Role / الدور', 'Type / النوع'],
      list,
      r => [{ v: r.fullDate }, { v: r.name, b: 1 }, { v: formatRoleLabel(r.role), c: 'bdg ' + primaryRoleClass(r.role) }, { v: typeLabel(r.type) }],
      r => openEmp(r.employee_username)
    );
  }

  window.openVacSummary = function () {
    const list = state.curRows.filter(r => r.vc > 0).sort((a, b) => b.vc - a.vc);
    showModal('Total Vacations / إجمالي الإجازات', ['Employee / الموظف', 'Role / الدور', 'Days / الأيام'], list,
      r => [{ v: r.name, b: 1 }, { v: formatRoleLabel(r.role), c: 'bdg ' + primaryRoleClass(r.role) }, { v: r.vc + 'd', c: 'warn' }],
      r => openEmp(r.username), true);
  };

  window.openQuotaSummary = function () {
    const list = state.curRows.slice().sort((a, b) => a.rem - b.rem);
    showModal('Remaining Quota / الرصيد المتبقي', ['Employee / الموظف', 'Role / الدور', 'Annual / السنوي', 'Used / المستخدم', 'Remaining / المتبقي'], list,
      r => [{ v: r.name, b: 1 }, { v: formatRoleLabel(r.role), c: 'bdg ' + primaryRoleClass(r.role) }, { v: r.quota + 'd' }, { v: r.used + 'd' }, { v: r.rem + 'd', c: r.rem <= 3 ? 'low' : 'ok' }],
      r => openEmp(r.username), true);
  };

  window.openKpiSlice = function (k) {
    if (k === 'Exceptions') openSlice('Exceptions / الاستثناءات', state.fRecs.filter(r => r.type === 'Exception'));
    else if (k === 'Audits') openSlice('Audits / المراجعات', state.fRecs.filter(r => r.type === 'Audit'));
    else openSlice('Approveless & Unpaid / بدون إذن وبدون أجر', state.fRecs.filter(r => r.type === 'Approveless' || r.type === 'Unpaid'));
  };

  window.exportCSV = function () {
    const csv = ['Name,Username,Group,Vacations,Annual,Emergency,Formal,Sick,Weekly Ex,Approveless,Unpaid,Exceptions,Audits,Remaining']
      .concat(state.curRows.map(r => [
        `"${r.name.replace(/"/g, '""')}"`, r.username, r.dept, r.vc, r.an, r.em, r.fm, r.sk, r.wk, r.wo, r.up, r.ex, r.au, r.rem
      ].join(',')))
      .join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = `HR_Report_${state.currentYear}.csv`;
    a.click();
  };

  // ==================== VIEW 2: APPROVALS TABLE ====================
  window.setApprStatus = function (st, el) {
    state.apprStatus = st;
    document.querySelectorAll('#apprStatusPills .pill').forEach(p => p.classList.remove('act'));
    if (el) el.classList.add('act');
    renderApprovals();
  };

  window.renderApprovals = function () {
    const q = (document.getElementById('apprSearch').value || '').toLowerCase();
    const me = norm(state.me.username);
    const teamSet = new Set(state.myTeam);

    let list = state.requests.filter(r => {
      if (state.canApproveAll) return true;
      return norm(r.supervisor_username) === me || teamSet.has(norm(r.employee_username));
    });

    document.getElementById('apprScopeSub').textContent = state.canApproveAll
      ? 'Full access — Approve or reject any request / صلاحية كاملة لجميع الفرق'
      : `Team view — ${state.myTeam.length} direct report(s) / طلبات فريقك فقط`;

    if (state.apprStatus !== 'All') list = list.filter(r => r.status === state.apprStatus);
    if (q) list = list.filter(r =>
      r.name.toLowerCase().includes(q) ||
      norm(r.employee_username).includes(q) ||
      r.type.toLowerCase().includes(q) ||
      typeLabel(r.type).toLowerCase().includes(q)
    );

    const tbody = document.getElementById('apprBody');
    tbody.innerHTML = '';
    if (!list.length) {
      tbody.innerHTML = `<tr><td colspan="9" style="text-align:center;color:var(--mut);padding:26px;">No requests found / لا توجد طلبات.</td></tr>`;
      return;
    }

    list.forEach(r => {
      const tr = document.createElement('tr');
      tr.id = `req-row-${r.id}`;
      const tMeta = TYPE_MAP[r.type] || { chip: 't-annual' };
      const stCls = r.status === 'Approved' ? 'st-approved' : (r.status === 'Rejected' ? 'st-rejected' : 'st-pending');
      const supName = r.supervisor_username ? (displayNameOf(state.profileByUser[norm(r.supervisor_username)]) || r.supervisor_username) : '-';
      const canAct = r.status === 'Pending' && (state.canApproveAll || norm(r.supervisor_username) === me || teamSet.has(norm(r.employee_username)));

      tr.innerHTML = `
        <td><div class="emp-cell"><span class="avatar">${esc(initials(r.name))}</span><strong>${esc(r.name)}</strong></div></td>
        <td><span class="bdg ${primaryRoleClass(r.role)}">${esc(formatRoleLabel(r.role))}</span></td>
        <td><span class="type-chip ${tMeta.chip}">${esc(typeLabel(r.type))}</span></td>
        <td><strong>${esc(r.fullDate)}</strong></td>
        <td style="color:var(--mut);">${esc(supName)}</td>
        <td style="max-width:160px;overflow:hidden;text-overflow:ellipsis;color:var(--mut);" title="${esc(r.notes || '')}">${esc(r.notes || '-')}</td>
        <td><span class="st-badge ${stCls}">${esc(statusLabel(r.status))}</span></td>
        <td style="color:var(--mut);font-size:11px;">${esc(fmtDateTime(r.created_at))}</td>
        <td>${canAct
          ? `<div class="act-btns">
               <button class="act-btn approve" onclick="event.stopPropagation();actionRequest(${r.id},'Approved')">&#10003; موافقة</button>
               <button class="act-btn reject" onclick="event.stopPropagation();actionRequest(${r.id},'Rejected')">&#10005; رفض</button>
             </div>`
          : `<span style="font-size:11px;color:var(--mut);">${r.reviewed_by ? esc(r.reviewed_by) : '-'}</span>`
        }</td>
      `;
      tbody.appendChild(tr);
    });
  };

  window.actionRequest = async function (id, action) {
    let reviewNote = null;
    if (action === 'Rejected') {
      const reason = prompt('Optional reason for rejecting / سبب الرفض (اختياري):');
      if (reason === null) return;
      reviewNote = reason.trim();
    }

    const rowEl = document.getElementById(`req-row-${id}`);
    const existing = state.requests.find(r => r.id === id);
    const updatedNotes = reviewNote ? `${existing?.notes ? existing.notes + ' | ' : ''}Rejected: ${reviewNote}` : existing?.notes;

    const { error } = await sb
      .from('hr_requests')
      .update({
        status: action,
        reviewed_by: state.me.username,
        reviewed_at: new Date().toISOString(),
        notes: updatedNotes
      })
      .eq('id', id);

    if (error) {
      toast('Error: ' + error.message, true);
      return;
    }

    if (rowEl && state.apprStatus === 'Pending') {
      rowEl.classList.add('row-exit');
      setTimeout(() => loadAll(false), 240);
    } else {
      loadAll(false);
    }
    toast(action === 'Approved'
      ? 'Approved — moved to Approved tab / تم القبول وانتقل لقسم مقبول'
      : 'Rejected — moved to Rejected tab / تم الرفض وانتقل لقسم مرفوض');
  };

  // ==================== VIEW 3: MY LEAVE ====================
  function renderMyLeave() {
    const meU = norm(state.me.username);
    const meP = state.profileByUser[meU] || state.me;
    const quota = Number(meP.annual_days) || 21;
    const used = getEmployeeUsed(meU, state.currentYear);
    const futureApproved = state.requests.filter(r =>
      r.status === 'Approved' &&
      norm(r.employee_username) === meU &&
      (r.type === 'Annual' || r.type === 'Emergency') &&
      r.year && r.year > state.currentYear
    ).length;
    const left = quota - used;
    const pct = quota ? Math.min(100, Math.round((used / quota) * 100)) : 0;

    const myReqs = state.requests.filter(r => norm(r.employee_username) === meU);
    const myPending = myReqs.filter(r => r.status === 'Pending').length;
    const supUser = resolveSupervisor(meU);
    const supLabel = supUser ? (displayNameOf(state.profileByUser[supUser]) || supUser) : 'Not Assigned';

    document.getElementById('myLeaveTitle').textContent = `My Leave / إجازاتي — ${displayNameOf(meP)}`;
    animateNumber(document.getElementById('myKQuota'), quota);
    animateNumber(document.getElementById('myKLeft'), left);
    document.getElementById('myKLeftSub').textContent = `${pct}% used / مستهلك (${state.currentYear})`;
    animateNumber(document.getElementById('myKUsed'), used);
    const myKUsedSub = document.querySelector('#myKUsed + .ks');
    if (myKUsedSub) {
      myKUsedSub.textContent = futureApproved > 0
        ? `${state.currentYear} · (+${futureApproved}d future / قادمة)`
        : `Approved in ${state.currentYear} / مقبول`;
    }
    animateNumber(document.getElementById('myKPnd'), myPending);
    document.getElementById('mySupBadge').textContent = `Supervisor / المشرف: ${supLabel}`;
    document.getElementById('myHistCount').textContent = `${myReqs.length} records / سجل`;

    const bar = document.getElementById('myMainBalBar');
    bar.classList.toggle('warn-bar', left <= 3);
    requestAnimationFrame(() => { bar.style.width = `${pct}%`; });

    const tbody = document.getElementById('myReqBody');
    tbody.innerHTML = '';
    if (!myReqs.length) {
      tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;color:var(--mut);padding:24px;">No leave requests yet / لا توجد طلبات حتى الآن.</td></tr>';
      return;
    }

    myReqs.forEach(r => {
      const tr = document.createElement('tr');
      const tMeta = TYPE_MAP[r.type] || { chip: 't-annual' };
      const stCls = r.status === 'Approved' ? 'st-approved' : (r.status === 'Rejected' ? 'st-rejected' : 'st-pending');
      const supName = r.supervisor_username ? (displayNameOf(state.profileByUser[norm(r.supervisor_username)]) || r.supervisor_username) : '-';
      tr.innerHTML = `
        <td><strong>${esc(r.fullDate)}</strong></td>
        <td><span class="type-chip ${tMeta.chip}">${esc(typeLabel(r.type))}</span></td>
        <td><span class="st-badge ${stCls}">${esc(statusLabel(r.status))}</span></td>
        <td style="color:var(--mut);">${esc(supName)}</td>
        <td style="color:var(--mut);max-width:200px;overflow:hidden;text-overflow:ellipsis;">${esc(r.notes || '-')}</td>
        <td style="color:var(--mut);">${esc(r.reviewed_by || '-')}</td>
        <td>${r.status === 'Pending'
          ? `<button class="act-btn reject" onclick="cancelMyRequest(${r.id})">Cancel / إلغاء</button>`
          : '-'
        }</td>
      `;
      tbody.appendChild(tr);
    });
  };

  window.cancelMyRequest = async function (id) {
    if (!confirm('Cancel this pending request? / إلغاء هذا الطلب المعلق؟')) return;
    const { error } = await sb.from('hr_requests').delete().eq('id', id);
    if (error) { toast('Could not cancel: ' + error.message, true); return; }
    toast('Request cancelled / تم إلغاء الطلب');
    loadAll(false);
  };

  // ==================== REQUEST FORM MODAL (FROM -> TO) ====================
  function buildTypeGrid() {
    const grid = document.getElementById('typeGrid');
    grid.innerHTML = '';
    LEAVE_TYPES.forEach(t => {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = `type-card ${t.cls}` + (t.key === state.selectedType ? ' sel' : '');
      el.innerHTML = `<span class="tc-title">${esc(t.label)}</span><span class="tc-sub">${esc(t.sub)}</span>`;
      el.onclick = () => {
        state.selectedType = t.key;
        grid.querySelectorAll('.type-card').forEach(c => c.classList.remove('sel'));
        el.classList.add('sel');
        updateReqPreview();
      };
      grid.appendChild(el);
    });
  }

  window.openReqModal = function () {
    const todayIso = new Date().toISOString().slice(0, 10);
    document.getElementById('reqFromDate').value = todayIso;
    document.getElementById('reqToDate').value = todayIso;
    document.getElementById('reqNotes').value = '';

    const empWrap = document.getElementById('reqEmpWrap');
    const empSel = document.getElementById('reqEmpSelect');
    if (state.canApproveAll) {
      empWrap.style.display = 'block';
      empSel.innerHTML = state.profiles.map(p =>
        `<option value="${esc(p.username)}" ${norm(p.username) === norm(state.me.username) ? 'selected' : ''}>${esc(displayNameOf(p))} (${esc(p.role || 'Staff')})</option>`
      ).join('');
    } else {
      empWrap.style.display = 'none';
    }

    const supSel = document.getElementById('reqSupSelect');
    const supCandidates = state.profiles.filter(p => /supervisor|manager|admin/i.test(p.role || ''));
    supSel.innerHTML = '<option value="">-- Choose Supervisor --</option>' +
      supCandidates.map(p => `<option value="${esc(p.username)}">${esc(displayNameOf(p))} (${esc(p.role)})</option>`).join('');

    updateReqPreview();
    document.getElementById('reqModal').classList.add('open');
  };

  window.closeReqModal = function () {
    document.getElementById('reqModal').classList.remove('open');
  };

  window.syncReqDates = function () {
    const f = document.getElementById('reqFromDate').value;
    const tEl = document.getElementById('reqToDate');
    if (f && (!tEl.value || tEl.value < f)) tEl.value = f;
    updateReqPreview();
  };

  function getDateRangeList(fromIso, toIso) {
    if (!fromIso) return [];
    const end = toIso && toIso >= fromIso ? toIso : fromIso;
    const out = [];
    const cur = new Date(fromIso + 'T00:00:00');
    const last = new Date(end + 'T00:00:00');
    let guard = 0;
    while (cur <= last && guard < 60) {
      const y = cur.getFullYear();
      const m = String(cur.getMonth() + 1).padStart(2, '0');
      const d = String(cur.getDate()).padStart(2, '0');
      out.push(`${y}-${m}-${d}`);
      cur.setDate(cur.getDate() + 1);
      guard++;
    }
    return out;
  }

  window.updateReqPreview = function () {
    const targetUser = state.canApproveAll
      ? (document.getElementById('reqEmpSelect').value || state.me.username)
      : state.me.username;
    const p = state.profileByUser[norm(targetUser)] || state.me;
    const name = displayNameOf(p);
    const quota = Number(p.annual_days) || 21;
    const used = getEmployeeUsed(targetUser, state.currentYear);
    const left = quota - used;
    const pct = quota ? Math.min(100, Math.round((used / quota) * 100)) : 0;

    document.getElementById('reqAvatar').textContent = initials(name);
    document.getElementById('reqEmpLabel').textContent = name;
    document.getElementById('reqRoleLabel').textContent = p.role || 'Staff';
    document.getElementById('reqAnnual').textContent = quota;
    document.getElementById('reqUsed').textContent = used;
    const leftEl = document.getElementById('reqLeft');
    leftEl.textContent = left;
    leftEl.style.color = left <= 3 ? '#f87171' : '#10b981';

    const bar = document.getElementById('reqBalBar');
    bar.classList.toggle('warn-bar', left <= 3);
    bar.style.width = `${pct}%`;

    const dates = getDateRangeList(document.getElementById('reqFromDate').value, document.getElementById('reqToDate').value);
    document.getElementById('reqDaysPill').textContent = `${dates.length} day${dates.length === 1 ? '' : 's'} / يوم`;

    const supUser = resolveSupervisor(targetUser);
    const supDisp = document.getElementById('reqSupDisplay');
    const supFallback = document.getElementById('reqSupFallbackWrap');
    if (supUser) {
      supDisp.textContent = displayNameOf(state.profileByUser[supUser]) || supUser;
      supFallback.style.display = 'none';
    } else {
      supDisp.textContent = 'Select below / اختر بالأسفل';
      supFallback.style.display = 'block';
    }

    // Duplicate date warning
    const dups = dates.filter(dt => state.requests.some(r =>
      norm(r.employee_username) === norm(targetUser) &&
      r.request_date === dt &&
      r.status !== 'Rejected'
    ));
    const warn = document.getElementById('reqWarnBanner');
    if (dups.length) {
      warn.style.display = 'block';
      warn.textContent = `Heads up / تنبيه: ${name} already has a request on / لديه طلب بالفعل يوم ${dups.map(fmtDate).join(', ')}.`;
    } else {
      warn.style.display = 'none';
    }
  };

  window.submitLeaveRequest = async function () {
    const targetUser = state.canApproveAll
      ? (document.getElementById('reqEmpSelect').value || state.me.username)
      : state.me.username;
    const p = state.profileByUser[norm(targetUser)] || state.me;
    const dates = getDateRangeList(document.getElementById('reqFromDate').value, document.getElementById('reqToDate').value);

    if (!dates.length) { toast('Please pick a valid date range.', true); return; }

    let supUser = resolveSupervisor(targetUser);
    if (!supUser) supUser = norm(document.getElementById('reqSupSelect').value);
    const notes = (document.getElementById('reqNotes').value || '').trim();

    const btn = document.getElementById('btnSubmitReq');
    btn.disabled = true; btn.textContent = 'Submitting...';

    const rows = dates.map(dt => ({
      employee_username: norm(p.username),
      employee_name: displayNameOf(p),
      department: roleGroup(p.role) === 'CS' ? 'CS' : (p.role || 'Other'),
      type: state.selectedType,
      request_date: dt,
      status: 'Pending',
      notes,
      supervisor_username: supUser || null,
      submitted_by: norm(state.me.username)
    }));

    const { error } = await sb.from('hr_requests').insert(rows);
    btn.disabled = false; btn.textContent = 'Submit Request / إرسال الطلب';

    if (error) {
      toast('Error / خطأ: ' + error.message, true);
      return;
    }

    closeReqModal();
    toast(`Submitted ${rows.length} day(s) / تم إرسال ${rows.length} يوم للموافقة`);
    loadAll(false);
  };

  // ==================== MANAGE QUOTAS & SUPERVISORS MODAL ====================
  window.openEmpManager = function () {
    document.getElementById('empMgrSearch').value = '';
    renderEmpManager();
    document.getElementById('empMgrModal').classList.add('open');
  };

  window.renderEmpManager = function () {
    const q = (document.getElementById('empMgrSearch').value || '').toLowerCase();
    const body = document.getElementById('empMgrBody');
    const supCandidates = state.profiles.filter(p => /supervisor|manager|admin/i.test(p.role || ''));

    const list = state.profiles.filter(p =>
      displayNameOf(p).toLowerCase().includes(q) || norm(p.username).includes(q)
    );

    body.innerHTML = '';
    list.forEach(p => {
      const tr = document.createElement('tr');
      const curSup = norm(p.direct_supervisor || '');
      const opts = `<option value="">-- None --</option>` +
        supCandidates.filter(s => norm(s.username) !== norm(p.username))
          .map(s => `<option value="${esc(s.username)}" ${norm(s.username) === curSup ? 'selected' : ''}>${esc(displayNameOf(s))}</option>`)
          .join('');
      tr.innerHTML = `
        <td><input data-dn="${esc(p.username)}" value="${esc(displayNameOf(p))}" style="min-width:130px;padding:5px 7px;"></td>
        <td style="color:var(--mut);">${esc(p.username)}</td>
        <td><span class="bdg ${primaryRoleClass(p.role)}">${esc(formatRoleLabel(p.role))}</span></td>
        <td><input type="number" data-ad="${esc(p.username)}" value="${Number(p.annual_days) || 21}" min="0" max="90" style="width:70px;padding:5px 7px;"></td>
        <td><select data-sup="${esc(p.username)}" style="min-width:140px;padding:5px 7px;">${opts}</select></td>
        <td><button class="act-btn approve" onclick="saveEmpRow('${esc(p.username)}', this)">Save / حفظ</button></td>
      `;
      body.appendChild(tr);
    });
  };

  window.saveEmpRow = async function (username, btn) {
    const dn = document.querySelector(`input[data-dn="${username}"]`).value.trim();
    const ad = Number(document.querySelector(`input[data-ad="${username}"]`).value) || 21;
    const sup = document.querySelector(`select[data-sup="${username}"]`).value || null;
    btn.disabled = true; btn.textContent = '...';

    const { error } = await sb
      .from('profiles')
      .update({ display_name: dn, annual_days: ad, direct_supervisor: sup })
      .eq('username', username);

    btn.disabled = false; btn.textContent = 'Save / حفظ';
    if (error) { toast('Save error: ' + error.message, true); return; }
    toast(`Saved / تم حفظ ${dn || username}`);
    loadAll(false);
  };

  // ==================== CANVAS TOOLTIP & CLICK HOOKS ====================
  const tip = document.getElementById('tip');
  ['cLine', 'cBar', 'cDonut'].forEach(id => {
    const c = document.getElementById(id);
    c.onmousemove = (e) => {
      const r = c.getBoundingClientRect();
      const h = findHit(id, e.clientX - r.left, e.clientY - r.top);
      if (h) {
        tip.style.display = 'block';
        tip.style.left = (e.clientX + 12) + 'px';
        tip.style.top = (e.clientY - 28) + 'px';
        tip.textContent = h.t;
      } else {
        tip.style.display = 'none';
      }
    };
    c.onclick = (e) => {
      const r = c.getBoundingClientRect();
      const h = findHit(id, e.clientX - r.left, e.clientY - r.top);
      if (h) openSlice(h.title, h.list);
    };
    c.onmouseleave = () => { tip.style.display = 'none'; };
  });

  window.addEventListener('resize', () => {
    if (state.activeView === 'dashboard') renderDashboard();
  });

  window.addEventListener('DOMContentLoaded', bootstrap);
})();
