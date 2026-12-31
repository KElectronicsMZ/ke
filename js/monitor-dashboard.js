/* Alternate presentation of the monitor's existing, date-filtered leaderboard. */
(() => {
    const page = document.getElementById('monitorPage');
    const main = page.querySelector('.monitor-main');
    const table = document.getElementById('monitorTableArea');
    const header = document.getElementById('activeMonitorStatusHeader');
    const switcher = document.createElement('div');
    switcher.className = 'md-switch';
    switcher.innerHTML = '<span>View</span><button type="button" data-view="table" aria-pressed="true">Table</button><button type="button" data-view="dashboard" aria-pressed="false">Dashboard</button>';
    header.parentElement.insertBefore(switcher, document.getElementById('monitorDropdownControls'));
    const dashboard = document.createElement('section');
    dashboard.className = 'md-dashboard';
    dashboard.hidden = true;
    dashboard.setAttribute('aria-label', 'Performance dashboard');
    table.before(dashboard);
    const overlay = document.createElement('div');
    overlay.className = 'md-overlay';
    overlay.hidden = true;
    overlay.innerHTML = '<div class="md-dialog" role="dialog" aria-modal="true" aria-labelledby="md-dialog-title"><div class="md-dialog-header"><h2 id="md-dialog-title"></h2><button type="button" class="md-close" aria-label="Close details">×</button></div><div class="md-dialog-body"></div></div>';
    document.body.appendChild(overlay);

    const roles = {
        tech: { label: 'Technicians', metrics: [['assigned','Assigned orders'],['acted','Actions submitted'],['finished','Finished orders'],['pending','Left out'],['techFault','Tech fault'],['collected','Total collected']] },
        coord: { label: 'Coordinators', metrics: [['agree','Agreed orders'],['complete','Completed orders']] },
        driver: { label: 'Drivers', metrics: [['scheduledDays','Scheduled days'],['orderVisits','Unique orders visited'],['branchVisits','Total branch visits'],['branches','Branches visited']] }
    };
    const colors = ['#168b72','#2466c0','#8553b8','#b76513','#b13d62','#367c8c','#70523d','#4e7631','#b34e3d','#655cac'];
    const metricStyles = {
        assigned: ['#3478c6','▣'], acted: ['#14866d','↗'], finished: ['#8252bb','✓'],
        pending: ['#c15d2a','!'], techFault: ['#c62828','⚠'], collected: ['#a8790c','$'], agree: ['#bc661d','✓'],
        complete: ['#14866d','✓'], scheduledDays: ['#3478c6','▦'], orderVisits: ['#14866d','⌖'],
        branchVisits: ['#bc661d','↗'], branches: ['#8252bb','◆']
    };
    const metricIcon = key => `<span class="md-metric-icon" aria-hidden="true">${metricStyles[key][1]}</span>`;
    let role = 'tech', comparison = {tech:'acted',coord:'complete',driver:'orderVisits'}, view = 'table', lastFocus, comparisonTransition = 0;
    const rows = () => role === 'tech' ? techLeaderboardData : role === 'coord' ? coordLeaderboardData : driverLeaderboardData;
    const value = (row, key) => key === 'branches' ? (row.branches && row.branches !== 'None' ? row.branches.split(' | ').length : 0) : Number(row[key]) || 0;
    const total = key => rows().reduce((sum, row) => sum + value(row, key), 0);
    const format = n => Number(n).toLocaleString(undefined, { maximumFractionDigits: 2 });
    const esc = x => String(x ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    const label = key => roles[role].metrics.find(m => m[0] === key)[1];
    const metricType = key => ({agree:'agreed',complete:'completed'}[key] || key);
    function setView(next) {
        const changed = view !== next;
        view = next;
        if (next === 'dashboard') {
            // Detailed filter results belong to the existing table view.
            if (document.getElementById('monitorStatusSelect').value || document.getElementById('monitorTechSelect').value) {
                document.getElementById('monitorStatusSelect').value = '';
                document.getElementById('monitorTechSelect').value = '';
                renderMonitorLeaderboard(currentFilteredMonitorRows);
            }
            render();
        }
        table.classList.toggle('md-table-hidden', next === 'dashboard');
        dashboard.hidden = next !== 'dashboard';
        switcher.querySelectorAll('button').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.view === next)));
        if (changed && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
            const target = next === 'dashboard' ? dashboard : table;
            target.animate([{opacity:0},{opacity:1}],{duration:240,easing:'ease-out'});
        }
    }
    switcher.addEventListener('click', e => { const button = e.target.closest('[data-view]'); if (button) setView(button.dataset.view); });
    ['monitorStatusSelect','monitorTechSelect'].forEach(id => document.getElementById(id).addEventListener('change', e => { if (e.target.value) setView('table'); }));
    document.addEventListener('monitor-leaderboard-updated', () => { if (view === 'dashboard') render(); });

    function render() {
        comparisonTransition++;
        const previousBars = new Map();
        dashboard.querySelectorAll('.md-metric').forEach(button => {
            const person = button.closest('tr')?.querySelector('.md-link')?.textContent;
            const bar = button.querySelector('.md-track span');
            if (person && bar) previousBars.set(person + '\u0000' + button.dataset.metric, bar.style.getPropertyValue('--width'));
        });
        dashboard.classList.remove('md-ready');
        const d = roles[role], people = rows(), selected = comparison[role], sum = total(selected);
        const ranked = [...people].sort((a,b) => value(b,selected) - value(a,selected));
        dashboard.innerHTML = `<div class="md-heading"><div><span class="md-eyebrow">Operations intelligence</span><h2>Performance overview</h2><p>Compare team activity for the selected dates.</p></div><div class="md-roles">${Object.entries(roles).map(([key,r])=>`<button type="button" data-role="${key}" aria-pressed="${role===key}">${r.label}</button>`).join('')}</div></div>
        <div class="md-cards">${d.metrics.map(([key,title])=>`<button type="button" class="md-card" data-total="${key}" style="--metric-color:${metricStyles[key][0]}"><span class="md-metric-title">${metricIcon(key)} ${title}</span><strong data-count="${total(key)}">0</strong><small>${key==='pending'?'Unacted assignments · select to review':'Team total · select for details'}</small></button>`).join('')}</div>
        <div class="md-layout"><section class="md-panel"><span class="md-eyebrow">The complete picture</span><h3>Performance by person</h3><p>Select a name or metric for details.</p><div class="md-scroll"><table class="md-table"><thead><tr><th>Team member</th>${d.metrics.map(([key,title])=>`<th style="--metric-color:${metricStyles[key][0]}"><span class="md-column-title">${metricIcon(key)} ${title}</span></th>`).join('')}</tr></thead><tbody>${people.map((person,index)=>`<tr><td><button type="button" class="md-link" data-person="${index}">${esc(person.name)}</button></td>${d.metrics.map(([key])=>{const max=Math.max(0,...people.map(p=>value(p,key))), n=value(person,key);return `<td><button type="button" class="md-metric" data-person="${index}" data-metric="${key}" style="--metric-color:${metricStyles[key][0]}" aria-label="${esc(person.name)}: ${label(key)} ${format(n)}"><strong>${format(n)}</strong><span class="md-track"><span style="--width:${max?n/max*100:0}%"></span></span></button></td>`}).join('')}</tr>`).join('')}</tbody></table>${people.length?'':'<p>No results for this period.</p>'}</div></section>
        <section class="md-panel"><span class="md-eyebrow">Contribution</span><h3>${label(selected)}</h3><p>Share of the team total for this metric.</p><div class="md-comparisons">${d.metrics.map(([key,title])=>`<button type="button" data-compare="${key}" aria-pressed="${selected===key}" style="--metric-color:${metricStyles[key][0]}">${metricIcon(key)} <span>${title}</span></button>`).join('')}</div><div class="md-ranking">${ranked.map((person,index)=>`<div class="md-rank"><span>${index+1}</span><button type="button" class="md-link" data-person="${people.indexOf(person)}">${esc(person.name)}<small>${format(value(person,selected))} ${esc(label(selected).toLowerCase())}</small></button><strong>${sum?(value(person,selected)/sum*100).toFixed(1):'0.0'}%</strong></div>`).join('')}</div><div class="md-chart" id="md-chart"></div><p class="md-note">Shares show contribution, not a complete performance score. ${selected==='pending'?'More left out orders require attention.':''}</p></section></div>`;
        drawPie(people, selected, sum);
        dashboard.querySelectorAll('[data-count]').forEach(el => animateCount(el, Number(el.dataset.count)));
        const bars = [...dashboard.querySelectorAll('.md-metric')];
        bars.forEach(button => {
            const person=button.closest('tr')?.querySelector('.md-link')?.textContent;
            const bar=button.querySelector('.md-track span'), previous=previousBars.get(person+'\u0000'+button.dataset.metric);
            if (previous !== undefined) bar.style.width=previous;
        });
        requestAnimationFrame(() => requestAnimationFrame(() => {
            dashboard.classList.add('md-ready');
            bars.forEach(button => { if(button.isConnected) button.querySelector('.md-track span').style.removeProperty('width'); });
        }));
    }
    function animateCount(el, end) {
        if (matchMedia('(prefers-reduced-motion: reduce)').matches) { el.textContent = format(end); return; }
        const start = performance.now();
        function frame(now) { if (!el.isConnected) return; const p = Math.min((now-start)/800,1), n=end * (1-(1-p)**3); el.textContent = format(Number.isInteger(end) ? Math.round(n) : n); if (p<1) requestAnimationFrame(frame); }
        requestAnimationFrame(frame);
    }
    function drawPie(people, key, sum) {
        const chart = dashboard.querySelector('#md-chart');
        if (!sum) { chart.textContent = 'No contribution data for this metric.'; return; }
        let angle=-Math.PI/2, sides='', slices='', labels='', legend='';
        people.forEach((p,i) => {
            const n=value(p,key), share=n/sum, next=angle+Math.PI*2*share, color=colors[i%colors.length];
            if (n) {
                // A complete circle requires two arcs, not a coincident SVG arc.
                const end = share >= 1 ? next - 0.00001 : next;
                const xy = a => [110+88*Math.cos(a),75+55*Math.sin(a)], a=xy(angle), b=xy(end), mid=(angle+end)/2;
                const path=`M110 75 L${a[0]} ${a[1]} A88 55 0 ${share>0.5?1:0} 1 ${b[0]} ${b[1]} Z`;
                sides+=`<path d="${path}" transform="translate(0 9)" fill="${color}" opacity=".45"/>`;
                slices+=`<path class="md-slice" d="${path}" fill="${color}" stroke="var(--card-bg)" stroke-width="1.5" tabindex="0" role="button" data-person="${i}" aria-label="${esc(p.name)} ${format(n)}, ${(share*100).toFixed(1)} percent"><title>${esc(p.name)}: ${(share*100).toFixed(1)}%</title></path>`;
                if (share >= .07) labels+=`<text x="${110+57*Math.cos(mid)}" y="${75+36*Math.sin(mid)}" text-anchor="middle" class="md-pie-label">${esc(p.name)}</text>`;
            }
            legend+=`<button type="button" class="md-legend" data-person="${i}" style="--person-color:${color}"><span>●</span> ${esc(p.name)} · ${(share*100).toFixed(1)}%</button>`;
            angle=next;
        });
        chart.innerHTML=`<svg viewBox="0 0 220 160" role="group" aria-label="${label(key)} contribution"><g>${sides}${slices}${labels}</g></svg><div>${legend}</div>`;
    }
    function updateContribution(key) {
        const people=rows(), sum=total(key), ranked=[...people].sort((a,b)=>value(b,key)-value(a,key));
        const panel=dashboard.querySelector('.md-comparisons').parentElement;
        panel.querySelector('h3').textContent=label(key);
        panel.querySelector('.md-ranking').innerHTML=ranked.map((person,index)=>`<div class="md-rank"><span>${index+1}</span><button type="button" class="md-link" data-person="${people.indexOf(person)}">${esc(person.name)}<small>${format(value(person,key))} ${esc(label(key).toLowerCase())}</small></button><strong>${sum?(value(person,key)/sum*100).toFixed(1):'0.0'}%</strong></div>`).join('');
        panel.querySelector('.md-note').textContent='Shares show contribution, not a complete performance score. '+(key==='pending'?'More left out orders require attention.':'');
        drawPie(people,key,sum);
    }
    async function changeComparison(key) {
        if (key===comparison[role]) return;
        const token=++comparisonTransition, currentRole=role;
        comparison[role]=key;
        dashboard.querySelectorAll('[data-compare]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.compare===key)));
        const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
        const oldElements=[...dashboard.querySelectorAll('.md-rank, .md-chart svg, .md-legend')];
        oldElements.forEach(el=>el.getAnimations().forEach(animation=>animation.cancel()));
        if (!reduced && oldElements.length) {
            const outgoing=oldElements.map((el,index)=>el.animate([{opacity:1,transform:'translateX(0)'},{opacity:0,transform:'translateX(32px)'}],{duration:170,delay:Math.min(index*5,90),easing:'ease-in',fill:'forwards'}));
            await Promise.all(outgoing.map(animation=>animation.finished.catch(()=>{})));
        }
        if(token!==comparisonTransition || role!==currentRole || view!=='dashboard') return;
        updateContribution(key);
        if (!reduced) {
            dashboard.querySelectorAll('.md-rank, .md-chart svg, .md-legend').forEach((el,index)=>{
                el.animate([{opacity:0,transform:'translateX(32px)'},{opacity:1,transform:'translateX(0)'}],{duration:310,delay:Math.min(index*16,320),easing:'cubic-bezier(.2,.75,.25,1)',fill:'backwards'});
            });
        }
    }
    dashboard.addEventListener('click', e => {
        const button=e.target.closest('button,[data-person]'); if (!button) return;
        if (button.dataset.role) { role=button.dataset.role; dashboard.classList.remove('md-ready'); render(); }
        else if (button.dataset.compare) { changeComparison(button.dataset.compare); }
        else if (button.dataset.total) showDetails(null,button.dataset.total);
        else if (button.dataset.person !== undefined) { const person=rows()[Number(button.dataset.person)]; if (person) { if (button.matches('.md-slice, .md-legend')) showDetails(person,comparison[role]); else if (button.dataset.metric) showDetails(person,button.dataset.metric); else showPerson(person); } }
    });
    dashboard.addEventListener('keydown', e => { if ((e.key==='Enter'||e.key===' ') && e.target.classList.contains('md-slice')) { e.preventDefault(); e.target.dispatchEvent(new MouseEvent('click',{bubbles:true})); } });
    function highlightPerson(target, enabled) {
        const item=target.closest('.md-slice, .md-legend');
        if (!item) return;
        dashboard.querySelectorAll('.md-slice, .md-legend').forEach(el=>el.classList.toggle('md-highlight',enabled && el.dataset.person===item.dataset.person));
    }
    dashboard.addEventListener('pointerover', e=>highlightPerson(e.target,true));
    dashboard.addEventListener('pointerout', e=>{ if(e.target.closest('.md-slice, .md-legend')) highlightPerson(e.target,false); });
    dashboard.addEventListener('focusin', e=>highlightPerson(e.target,true));
    dashboard.addEventListener('focusout', e=>highlightPerson(e.target,false));
    function openDialog(title,html) {
        const opening=overlay.hidden;
        lastFocus=document.activeElement; overlay.querySelector('#md-dialog-title').textContent=title; overlay.querySelector('.md-dialog-body').innerHTML=html; overlay.hidden=false;
        if (opening && !matchMedia('(prefers-reduced-motion: reduce)').matches) overlay.querySelector('.md-dialog').animate([{opacity:0,transform:'translateY(16px)'},{opacity:1,transform:'translateY(0)'}],{duration:230,easing:'ease-out'});
        overlay.querySelector('.md-close').focus();
    }
    function closeDialog() { overlay.hidden=true; if(lastFocus && lastFocus.isConnected) lastFocus.focus(); }
    overlay.querySelector('.md-close').addEventListener('click',closeDialog);
    overlay.addEventListener('click', e => { if(e.target===overlay) closeDialog(); });
    document.addEventListener('keydown', e => { if(e.key==='Escape'&&!overlay.hidden && document.getElementById('detailsModal').style.display !== 'flex') closeDialog(); });

    function showPerson(person) {
        const related = role==='driver' ? monitorDriverRows.filter(r => (r.driver_username||'').trim().toLowerCase()===person.name.toLowerCase()) : currentFilteredMonitorRows.filter(r => role==='tech' ? [r.assigned_by,r.assigned_tech].some(x=>(x||'').trim()===person.name) : [r.agree_coord,r.complete_coord].some(x=>(x||'').trim()===person.name));
        openDialog(person.name+' · Performance profile', `<div class="md-profile">${roles[role].metrics.map(([key,title])=>`<button type="button" data-detail="${key}" data-name="${esc(person.name)}"><span>${title}</span><strong>${format(value(person,key))}</strong></button>`).join('')}</div><h3>Activity records</h3><p>${related.length} matching log records in the selected period.</p>${recordsTable(related.map(row=>({person:person.name,row,kind:role==='driver'&&row.action_type==='branch_visit'?'branch':'order'})))}`);
    }
    // Build the same per-person SO sets as the leaderboard; totals are sums of person-order entries.
    function getRecords(person,key) {
        const name=person.name, lower=name.trim().toLowerCase();
        if (role==='driver') {
            if(key==='scheduledDays') { const dates=new Map(); monitorFleetPairings.filter(r=>(r.driver_username||'').trim().toLowerCase()===lower&&r.date).forEach(r=>dates.set(r.date,r)); return [...dates.values()].map(row=>({person:name,row,kind:'schedule'})); }
            const logs=monitorDriverRows.filter(r=>(r.driver_username||'').trim().toLowerCase()===lower);
            if(key==='branches') { const branches=new Map(); logs.filter(r=>r.action_type==='branch_visit').forEach(r=>branches.set(r.so,r)); return [...branches.values()].map(row=>({person:name,row,kind:'branch'})); }
            if(key==='branchVisits') return logs.filter(r=>r.action_type==='branch_visit').map(row=>({person:name,row,kind:'branch'}));
            const unique=new Map(); logs.filter(r=>r.action_type==='arrive'||r.action_type==='leave').forEach(r=>unique.set(r.so,r)); return [...unique.values()].map(row=>({person:name,row,kind:'order'}));
        }
        const pool=currentFilteredMonitorRows, field={assigned:'assigned_tech',acted:'assigned_by',finished:'end_tech',agree:'agree_coord',complete:'complete_coord',collected:'assigned_by'}[key];
        const assigned=new Map(),acted=new Set(),result=new Map();
        pool.forEach(row=>{ if((row.assigned_tech||'').trim()===name) assigned.set(row.so,row); if((row.assigned_by||'').trim()===name) acted.add(row.so);
            if(key==='techFault') { const rnv=row.review_new_values&&typeof row.review_new_values==='object'?row.review_new_values:null; if(rnv&&rnv.tech_fault===true&&((row.assigned_tech||'').trim()||(row.assigned_by||'').trim())===name) result.set(row.so,row); }
            else if(field&&(row[field]||'').trim()===name) { if(key==='collected') { const amount=Number(row.collected)||0, old=result.get(row.so); if(amount>0&&(!old||amount>Number(old.collected)))result.set(row.so,row); } else result.set(row.so,row); }
        });
        if(key==='pending') assigned.forEach((row,so)=>{if(!acted.has(so)) result.set(so,row)});
        return [...result.values()].map(row=>({person:name,row,kind:'order'}));
    }
    function showDetails(person,key) {
        const list=(person?[person]:rows()).flatMap(p=>getRecords(p,key));
        const displayed=person?value(person,key):total(key);
        openDialog((person?person.name+' · ':'Team · ')+label(key), `<p>${key==='collected'?'Total amount: '+format(displayed)+' · ':format(displayed)+' '+(key==='scheduledDays'?'scheduled days':'entries')+' · '}${list.length} matching records. ${person?'':'Team totals add each person’s entries; an order may appear for more than one person.'}</p>${recordsTable(list,key)}`);
    }
    function recordsTable(list,key) {
        if(!list.length)return '<p>No matching records for this period.</p>';
        return `<div class="md-scroll"><table class="md-detail-table"><thead><tr><th>Reference</th><th>Person</th><th>Registered</th><th>${key==='collected'?'Amount':role==='driver'?'Activity':'Status'}</th></tr></thead><tbody>${list.map(item=>{const r=item.row, ref=item.kind==='schedule'?r.date:r.so, date=r.assign_date||r.action_date||r.date||'',time=r.assign_time||r.action_time||'';return `<tr><td>${item.kind==='order'&&ref?`<button type="button" class="md-link" data-order="${esc(ref)}">${esc(ref)}</button>`:esc(ref||'—')}</td><td><button type="button" class="md-link" data-profile="${esc(item.person)}">${esc(item.person)}</button></td><td>${esc(date)} ${esc(time)}</td><td>${key==='collected'?format(r.collected):esc(role==='driver'?(r.action_type||'—'):(r.status||'—'))}</td></tr>`}).join('')}</tbody></table></div>`;
    }
    overlay.addEventListener('click', e=>{
        const b=e.target.closest('button'); if(!b)return;
        if(b.dataset.order) { const order=databaseOrders.find(o=>String(o.so)===b.dataset.order); if(order || navigator.onLine) openViewOnlyModal(order || {so:b.dataset.order}); else alert('Order details are unavailable offline for this SO.'); }
        else if(b.dataset.profile) { const person=rows().find(p=>p.name===b.dataset.profile); if(person)showPerson(person); }
        else if(b.dataset.detail) { const person=rows().find(p=>p.name===b.dataset.name); if(person)showDetails(person,b.dataset.detail); }
    });
})();
