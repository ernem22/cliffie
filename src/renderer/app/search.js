/* Watchflow — Komut paleti (ara + ekle + git) ve toplu ekleme */
(function () {
  'use strict';
  const { html, mount, icon: ic } = Object.assign({}, WF, { icon: WF.icon });
  const S = () => WF.store;
  const t = (...a) => WF.t(...a);
  const api = () => window.watchflowAPI;

  /* ==================== komut paleti ==================== */
  let el = null, offEsc = null;
  const P = { q: '', type: 'all', rows: [], active: 0, remote: { state: 'idle', items: [], err: null }, seq: 0, added: new Set() };

  const closeP = () => { if (!el) return; el.classList.remove('is-open'); const e = el; setTimeout(() => e.remove(), 180); el = null; if (offEsc) { offEsc(); offEsc = null; } };

  function commands() {
    return [
      { id: 'home', icon: 'sun', label: t('nav.home'), run: () => WF.nav.go('home') },
      { id: 'journal', icon: 'book', label: t('nav.journal'), run: () => WF.nav.go('journal') },
      { id: 'write', icon: 'pencil', label: t('jr.write'), run: () => WF.journal.write() },
      { id: 'library', icon: 'library', label: t('nav.library'), run: () => WF.nav.go('library') },
      { id: 'links', icon: 'network', label: t('nav.links'), run: () => WF.nav.go('links') },
      { id: 'calendar', icon: 'calendar', label: t('nav.calendar'), run: () => WF.nav.go('calendar') },
      { id: 'stats', icon: 'stats', label: t('nav.stats'), run: () => WF.nav.go('stats') },
      { id: 'settings', icon: 'sliders', label: t('nav.settings'), run: () => WF.nav.go('settings') },
      { id: 'bulk', icon: 'list', label: t('bulk.title'), run: () => setTimeout(() => WF.bulk.open(), 120) },
      { id: 'pick', icon: 'dice', label: t('home.pick'), run: () => { WF.nav.go('home'); setTimeout(() => WF.views.home.pickRandom(), 150); } }
    ];
  }

  function localMatches() {
    const q = WF.norm(P.q.trim());
    const all = S().items(P.type === 'all' ? null : P.type);
    if (!q) return all.slice().sort((a, b) => S().lastActivity(b) - S().lastActivity(a)).slice(0, 4);
    return all.filter((i) => WF.norm(i.title).includes(q)).sort((a, b) => {
      const as = WF.norm(a.title).startsWith(q) ? 0 : 1, bs = WF.norm(b.title).startsWith(q) ? 0 : 1;
      return as - bs || S().lastActivity(b) - S().lastActivity(a);
    }).slice(0, 6);
  }

  function buildRows() {
    const rows = [];
    const q = P.q.trim();
    const loc = localMatches();
    loc.forEach((it) => rows.push({ kind: 'lib', it }));
    if (!q) commands().forEach((c) => rows.push({ kind: 'cmd', c }));
    else {
      const qn = WF.norm(q);
      commands().filter((c) => WF.norm(c.label).includes(qn)).forEach((c) => rows.push({ kind: 'cmd', c }));
      P.remote.items.forEach((r) => rows.push({ kind: 'remote', r }));
    }
    P.rows = rows;
    if (P.active >= rows.length) P.active = Math.max(0, rows.length - 1);
  }

  function rowHtml(row, i) {
    const act = i === P.active ? 'is-active' : '';
    if (row.kind === 'lib') {
      const it = row.it; const p = S().progress(it);
      return html`<div class="pr ${act}" data-i="${i}" role="option"><div class="pr-thumb">${WF.img(it.imageUrl, '')}</div>
        <div class="pr-main"><b class="truncate">${it.title}</b><span class="faint truncate">${[WF.ui.typeLabel(it.type), it.year].filter(Boolean).join(' · ')}${S().isSeries(it) && p.hasData ? ` · ${p.watched}/${p.total}` : ''}</span></div>
        ${WF.ui.stateTag(it.status)}<span class="pr-hint">${t('pal.open')}</span></div>`;
    }
    if (row.kind === 'cmd') {
      return html`<div class="pr cmd ${act}" data-i="${i}" role="option"><div class="pr-ico">${ic(row.c.icon, 18, 1.9)}</div><div class="pr-main"><b>${row.c.label}</b></div><span class="pr-hint">${t('pal.go')}</span></div>`;
    }
    const r = row.r; const key = `${r.type}:${r.id}`;
    const lib = S().find(r.type, r.id);
    const added = P.added.has(key) || !!lib;
    return html`<div class="pr remote ${act} ${added ? 'is-added' : ''}" data-i="${i}" role="option"><div class="pr-thumb">${WF.img(r.imageUrl, '')}</div>
      <div class="pr-main"><b class="truncate">${r.title}</b>
        <span class="faint truncate"><span class="tag">${WF.ui.typeLabel(r.type)}</span> ${[r.year, r.rating ? '★ ' + Number(r.rating).toFixed(1) : ''].filter(Boolean).join(' · ')}</span>
        ${r.overview ? html`<span class="pr-ov truncate">${r.overview}</span>` : ''}</div>
      ${added ? html`<span class="pr-added">${lib ? WF.ui.stateTag(lib.status) : html`<span class="tag st" style="--c:var(--st-completed)">${ic('check', 12, 3)}${t('pal.added')}</span>`}</span>`
              : html`<div class="pr-add"><button class="btn btn-primary btn-sm" data-pa="add" data-i="${i}">${ic('plus', 14, 2.8)}${t('common.add')}</button><button class="btn btn-sm btn-icon" data-pa="more" data-i="${i}" aria-label="${t('detail.moveTo')}">${ic('down', 14, 2.4)}</button></div>`}</div>`;
  }

  function renderList() {
    if (!el) return;
    buildRows();
    const host = el.querySelector('.pal-list');
    const q = P.q.trim();
    const sections = [];
    let i = 0;
    const libRows = P.rows.filter((r) => r.kind === 'lib');
    const cmdRows = P.rows.filter((r) => r.kind === 'cmd');
    const remRows = P.rows.filter((r) => r.kind === 'remote');
    const push = (title, rows, extra) => { sections.push(html`<div class="pal-sec"><span>${title}</span>${extra || ''}</div>`); rows.forEach((r) => { sections.push(rowHtml(r, P.rows.indexOf(r))); }); };
    if (libRows.length) push(q ? t('pal.inLibrary') : t('pal.recent'), libRows);
    if (cmdRows.length) push(q ? t('pal.commands') : t('pal.goTo'), cmdRows);
    if (q) {
      const st = P.remote.state;
      sections.push(html`<div class="pal-sec"><span>${t('pal.toAdd')}</span>${st === 'loading' ? html`<i class="spin-dot"></i>` : ''}</div>`);
      if (remRows.length) remRows.forEach((r) => sections.push(rowHtml(r, P.rows.indexOf(r))));
      else if (st === 'loading') sections.push(html`<div class="pal-skel">${[1, 2, 3].map(() => html`<div class="skeleton" style="height:58px;border-radius:12px"></div>`)}</div>`);
      else if (st === 'idle' && q.length < 2) sections.push(html`<p class="pal-note">${t('pal.typeMore')}</p>`);
      else if (st === 'error') sections.push(html`<div class="pal-note err">${P.remote.keyIssue ? t('pal.keyIssue') : t('pal.searchErr')}<br>${P.remote.keyIssue ? html`<button class="btn btn-sm" data-pa="settings" style="margin-top:8px">${t('nav.settings')}</button>` : html`<button class="btn btn-sm" data-pa="retry" style="margin-top:8px">${t('common.retry')}</button>`}</div>`);
      else if (st === 'done') sections.push(html`<p class="pal-note">${t('pal.noResults', { q })}</p>`);
    }
    mount(host, html`${sections}`);
    const act = host.querySelector('.pr.is-active');
    if (act) act.scrollIntoView({ block: 'nearest' });
  }

  const doRemote = WF.debounce(async () => {
    const q = P.q.trim();
    if (q.length < 2) { P.remote = { state: 'idle', items: [] }; renderList(); return; }
    const my = ++P.seq;
    P.remote = { state: 'loading', items: [] }; renderList();
    try {
      const type = P.type;
      let out = [];
      const jobs = [];
      if (type === 'all' || type === 'movie' || type === 'tv') jobs.push(api().searchTMDB(q, type === 'all' ? 'multi' : type).then((r) => ({ src: 'tmdb', r })));
      if (type === 'all' || type === 'anime') jobs.push(api().searchJikan(q).then((r) => ({ src: 'anime', r })));
      const settled = await Promise.allSettled(jobs);
      if (my !== P.seq) return;
      let err = null;
      settled.forEach((s) => {
        if (s.status === 'rejected') { err = err || s.reason; return; }
        const { src, r } = s.value;
        (r || []).forEach((x) => {
          const ty = src === 'anime' ? 'anime' : (x.type === 'tv' || x.type === 'movie') ? x.type : (type === 'movie' || type === 'tv' ? type : null);
          if (!ty) return;
          const rating = x.voteAverage != null ? x.voteAverage : x.score != null ? x.score : x.rating;
          out.push({ id: x.id, type: ty, title: ty === 'anime' && x.original_title ? x.original_title : (x.title || x.name || ''), year: x.year || '', imageUrl: x.imageUrl || null, overview: x.overview || x.description || '', rating: rating || null, backdropUrl: x.backdropUrl });
        });
      });
      // en az bir kaynak çalıştıysa hatayı yut
      if (!out.length && err && settled.every((s) => s.status === 'rejected')) throw err;
      // ilgililik: tam eşleşme ve kütüphanede olmayanlar öne; aynı id tekrarlarını ayıkla
      const seen = new Set();
      out = out.filter((o) => { const k = `${o.type}:${o.id}`; if (seen.has(k)) return false; seen.add(k); return true; });
      const qn = WF.norm(q);
      out.sort((a, b) => (WF.norm(b.title) === qn) - (WF.norm(a.title) === qn) || (WF.norm(b.title).startsWith(qn)) - (WF.norm(a.title).startsWith(qn)));
      P.remote = { state: 'done', items: out.slice(0, 14), partial: !!err };
    } catch (e) {
      if (my !== P.seq) return;
      P.remote = { state: 'error', items: [], keyIssue: /api|key|anahtar|401|unauthor/i.test(String(e && e.message)) };
    }
    renderList();
  }, 380);

  async function activate(i, { shift } = {}) {
    const row = P.rows[i]; if (!row) return;
    if (row.kind === 'cmd') { closeP(); row.c.run(); return; }
    if (row.kind === 'lib') { closeP(); WF.detail.open(row.it.type, row.it.id); return; }
    const r = row.r;
    if (S().find(r.type, r.id)) { closeP(); WF.detail.open(r.type, r.id); return; }
    if (shift) { closeP(); WF.detail.open(r.type, r.id, { preview: r }); return; }
    addRemote(r);
  }
  async function addRemote(r, listName) {
    const key = `${r.type}:${r.id}`;
    P.added.add(key); renderList();
    const it = await WF.ui.addEntry(r, listName);
    if (!it) { P.added.delete(key); renderList(); } else renderList();
  }

  function openP() {
    if (el) { el.querySelector('.pal-input').focus(); return; }
    P.q = ''; P.active = 0; P.remote = { state: 'idle', items: [] }; P.added = new Set();
    el = document.createElement('div');
    el.className = 'pal';
    mount(el, html`<div class="pal-scrim"></div>
      <div class="pal-box" role="dialog" aria-modal="true" aria-label="${t('pal.title')}">
        <div class="pal-top">${ic('search', 20, 2)}<input class="pal-input" placeholder="${t('pal.placeholder')}" autocomplete="off" spellcheck="false" aria-label="${t('pal.title')}">
          <button class="btn btn-ghost btn-sm" data-pa="close" aria-label="${t('common.close')}"><kbd class="kbd">Esc</kbd></button></div>
        <div class="pal-types">${['all', 'movie', 'tv', 'anime'].map((ty) => html`<button class="chip ${P.type === ty ? 'is-on' : ''}" data-pa="type" data-v="${ty}">${ty === 'all' ? t('type.all') : WF.ui.typeLabel(ty)}</button>`)}</div>
        <div class="pal-list" role="listbox"></div>
        <div class="pal-foot"><span><kbd class="kbd">↑</kbd><kbd class="kbd">↓</kbd> ${t('pal.navigate')}</span><span><kbd class="kbd">Enter</kbd> ${t('pal.select')}</span><span><kbd class="kbd">⇧</kbd><kbd class="kbd">Enter</kbd> ${t('pal.preview')}</span><span class="grow"></span>
          <button class="btn btn-ghost btn-sm" data-pa="bulk">${ic('list', 14)}${t('bulk.title')}</button></div>
      </div>`);
    document.body.appendChild(el);
    requestAnimationFrame(() => el && el.classList.add('is-open'));
    offEsc = WF.ui.pushEsc(closeP);
    const input = el.querySelector('.pal-input');
    input.focus();
    renderList();

    input.addEventListener('input', () => { P.q = input.value; P.active = 0; if (P.q.trim().length >= 2) { P.remote = { state: 'loading', items: [] }; doRemote(); } else { P.remote = { state: 'idle', items: [] }; P.seq++; } renderList(); });
    el.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); P.active = Math.min(P.rows.length - 1, P.active + 1); renderList(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); P.active = Math.max(0, P.active - 1); renderList(); }
      else if (e.key === 'Enter') { e.preventDefault(); activate(P.active, { shift: e.shiftKey }); }
      else if (e.key === 'Tab') { e.preventDefault(); const ts = ['all', 'movie', 'tv', 'anime']; P.type = ts[(ts.indexOf(P.type) + (e.shiftKey ? 3 : 1)) % 4]; syncTypes(); }
    });
    el.addEventListener('mousemove', (e) => { const r = e.target.closest('.pr'); if (r && +r.dataset.i !== P.active) { P.active = +r.dataset.i; el.querySelectorAll('.pr').forEach((x) => x.classList.toggle('is-active', +x.dataset.i === P.active)); } });
    el.addEventListener('click', (e) => {
      if (e.target.classList.contains('pal-scrim')) return closeP();
      const b = e.target.closest('[data-pa]');
      if (b) {
        const a = b.dataset.pa;
        if (a === 'close') return closeP();
        if (a === 'type') { P.type = b.dataset.v; syncTypes(); return; }
        if (a === 'bulk') { closeP(); setTimeout(() => WF.bulk.open(), 140); return; }
        if (a === 'settings') { closeP(); WF.nav.go('settings'); return; }
        if (a === 'retry') { doRemote(); return; }
        const row = P.rows[+b.dataset.i];
        if (a === 'add' && row) { e.stopPropagation(); addRemote(row.r); return; }
        if (a === 'more' && row) {
          e.stopPropagation();
          WF.ui.menu(b, [{ header: t('detail.addToList') }].concat(S().lists(row.r.type).map((l) => ({ label: l.label, dot: S().kindColor(l.kind), fn: () => addRemote(row.r, l.name) }))), { align: 'right' });
        }
        return;
      }
      const r = e.target.closest('.pr'); if (r) activate(+r.dataset.i, { shift: e.shiftKey });
    });
    function syncTypes() { el.querySelectorAll('[data-pa="type"]').forEach((c) => c.classList.toggle('is-on', c.dataset.v === P.type)); if (P.q.trim().length >= 2) { P.remote = { state: 'loading', items: [] }; doRemote(); } renderList(); input.focus(); }
  }
  WF.palette = { open: openP, close: closeP };

  /* ==================== toplu ekleme ==================== */
  const B = { type: 'tv', list: null, rows: [] };

  async function searchLine(line, type) {
    let res;
    if (type === 'anime') res = (await api().searchJikan(line) || []).map((x) => ({ ...x, type: 'anime' }));
    else res = (await api().searchTMDB(line, type) || []).map((x) => ({ ...x, type }));
    return res.slice(0, 5).map((x) => ({
      id: x.id, type: x.type, title: x.type === 'anime' && x.original_title ? x.original_title : (x.title || x.name || ''), year: x.year || '', imageUrl: x.imageUrl || null,
      overview: x.overview || x.description || '', rating: x.voteAverage != null ? x.voteAverage : x.score != null ? x.score : x.rating
    }));
  }
  function parseLines(text) {
    return text.split(/\r?\n/).map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim()).filter(Boolean).slice(0, 200);
  }

  function openBulk() {
    B.rows = []; B.type = 'tv'; B.list = null;
    let step = 1;
    const m = WF.ui.modal({
      title: t('bulk.title'), wide: true,
      body: html`<div class="bulk"></div>`,
      onMount: (mm) => {
        const host = mm.el.querySelector('.bulk');
        const foot = document.createElement('div'); foot.className = 'modal-foot'; mm.el.appendChild(foot);

        const step1 = () => {
          step = 1;
          const lists = S().lists(B.type);
          if (!B.list || !lists.some((l) => l.name === B.list)) B.list = S().listName(B.type, 'planned');
          mount(host, html`<p class="muted" style="margin-bottom:12px">${t('bulk.hint')}</p>
            <div class="bulk-opts"><div class="seg">${['movie', 'tv', 'anime'].map((ty) => html`<button data-bk="type" data-v="${ty}" class="${B.type === ty ? 'is-on' : ''}">${WF.ui.typeLabel(ty)}</button>`)}</div>
              <label class="bulk-list"><span class="faint">${t('detail.addToList')}</span><select class="select sm" data-bk="list" style="width:auto">${lists.map((l) => html`<option value="${l.name}" ${B.list === l.name ? 'selected' : ''}>${l.label}</option>`)}</select></label></div>
            <textarea class="textarea" data-bk="text" rows="9" placeholder="${t('bulk.placeholder')}" style="margin-top:12px">${B.text || ''}</textarea>`);
          mount(foot, html`<span class="faint num grow" data-bk="count"></span><button class="btn" data-close>${t('common.cancel')}</button><button class="btn btn-primary" data-bk="search">${ic('search', 16, 2.2)}${t('bulk.search')}</button>`);
          const ta = host.querySelector('[data-bk="text"]');
          const upd = () => { B.text = ta.value; foot.querySelector('[data-bk="count"]').textContent = t('bulk.lines', { n: parseLines(ta.value).length }); };
          ta.addEventListener('input', upd); upd(); ta.focus();
        };

        const step2 = () => {
          step = 2;
          const sel = B.rows.filter((r) => r.on).length;
          mount(host, html`<div class="bulk-sum"><b class="num">${t('bulk.found', { n: B.rows.filter((r) => r.cands.length).length, total: B.rows.length })}</b>
            <span class="faint">${t('bulk.reviewHint')}</span></div>
            <div class="bulk-rows">${B.rows.map((r, i) => {
              const c = r.cands[r.pick];
              return html`<div class="br ${r.on ? 'on' : ''} ${!c ? 'miss' : ''}" data-i="${i}">
                <button class="br-check" data-bk="toggle" data-i="${i}" ${!c ? 'disabled' : ''} aria-label="${t('lib.select')}">${r.on ? ic('check', 14, 3) : ''}</button>
                <div class="br-thumb">${c ? WF.img(c.imageUrl, '') : ''}</div>
                <div class="br-main"><span class="faint truncate">“${r.line}”</span>
                  ${c ? html`<b class="truncate">${c.title}</b><span class="faint">${[c.year, r.dupe ? t('bulk.exists') : ''].filter(Boolean).join(' · ')}</span>` : html`<b class="warn">${r.err ? t('bulk.error') : t('bulk.notFound')}</b>`}</div>
                ${r.cands.length > 1 ? html`<select class="select sm" data-bk="pick" data-i="${i}" style="width:170px" aria-label="${t('bulk.change')}">${r.cands.map((x, j) => html`<option value="${j}" ${j === r.pick ? 'selected' : ''}>${x.title}${x.year ? ' (' + x.year + ')' : ''}</option>`)}</select>` : ''}
              </div>`;
            })}</div>`);
          mount(foot, html`<span class="faint num grow">${t('bulk.selected', { n: sel })}</span><button class="btn" data-bk="back">${ic('left', 15, 2.2)}${t('common.back')}</button><button class="btn btn-primary" data-bk="add" ${sel ? '' : 'disabled'}>${ic('plus', 16, 2.6)}${t('bulk.addN', { n: sel })}</button>`);
        };

        const doSearch = async () => {
          const lines = parseLines(B.text || '');
          if (!lines.length) return;
          B.rows = [];
          mount(host, html`<div class="bulk-prog"><b class="num" data-bk="pn">0 / ${lines.length}</b><div class="bar" style="--p:0%" data-bk="pb"><i></i></div><p class="faint">${t('bulk.searching')}</p></div>`);
          mount(foot, html`<button class="btn" data-bk="abort">${t('common.cancel')}</button>`);
          let abort = false; B.abort = () => { abort = true; };
          let done = 0;
          const pn = host.querySelector('[data-bk="pn"]'), pb = host.querySelector('[data-bk="pb"]');
          const work = async (line) => {
            const row = { line, cands: [], pick: 0, on: false };
            try { row.cands = await searchLine(line, B.type); } catch (e) { row.err = true; }
            row.dupe = row.cands[0] ? S().has(row.cands[0].type, row.cands[0].id) : false;
            row.on = !!row.cands.length && !row.dupe;
            done++; if (pn) { pn.textContent = `${done} / ${lines.length}`; pb.style.setProperty('--p', Math.round((done / lines.length) * 100) + '%'); }
            return row;
          };
          const out = new Array(lines.length);
          let idx = 0;
          const conc = B.type === 'anime' ? 2 : 4;
          await Promise.all(Array.from({ length: conc }, async () => {
            while (idx < lines.length && !abort) { const my = idx++; out[my] = await work(lines[my]); if (B.type === 'anime') await WF.sleep(350); }
          }));
          if (abort) { step1(); return; }
          B.rows = out.filter(Boolean);
          step2();
        };

        const doAdd = async () => {
          const chosen = B.rows.filter((r) => r.on && r.cands[r.pick]);
          mount(foot, html`<span class="faint grow">${t('bulk.adding')}</span>`);
          const items = chosen.map((r) => { const c = r.cands[r.pick]; return { id: c.id, type: c.type, title: c.title, year: c.year || '', imageUrl: c.imageUrl, status: B.list, rating: c.rating != null ? c.rating : undefined, overview: c.overview || undefined }; });
          let res;
          try { res = await api().bulkAddToWatchlist(items); } catch (e) { res = { success: false, error: e.message }; }
          await S().load();
          const ok = res && res.success ? res.successCount : 0;
          mount(host, html`<div class="bulk-done"><div class="ico">${ic('check', 28, 2.6)}</div><h3>${t('bulk.doneTitle', { n: ok })}</h3>
            ${res && res.errorCount ? html`<p class="warn">${t('bulk.doneErr', { n: res.errorCount })}</p>` : ''}<p class="muted">${t('bulk.doneText')}</p></div>`);
          mount(foot, html`<button class="btn" data-bk="again">${t('bulk.again')}</button><button class="btn btn-primary" data-close>${t('common.close')}</button>`);
          // yeni öğeleri sırayla zenginleştir (sezon bilgisi, özet, tür) — API'yi boğmadan
          (async () => { for (const c of chosen) { const it = S().find(c.cands[c.pick].type, c.cands[c.pick].id); if (it) { try { await S().enrich(it); } catch (_) { /* sonra denenir */ } await WF.sleep(450); } } })();
        };

        mm.el.addEventListener('click', (e) => {
          const b = e.target.closest('[data-bk]'); if (!b) return;
          const a = b.dataset.bk;
          if (a === 'type') { B.type = b.dataset.v; B.list = null; step1(); }
          else if (a === 'search') doSearch();
          else if (a === 'abort') { if (B.abort) B.abort(); }
          else if (a === 'back') step1();
          else if (a === 'again') { B.text = ''; step1(); }
          else if (a === 'toggle') { const r = B.rows[+b.dataset.i]; r.on = !r.on; step2(); }
          else if (a === 'add') doAdd();
        });
        mm.el.addEventListener('change', (e) => {
          const b = e.target.closest('[data-bk]'); if (!b) return;
          if (b.dataset.bk === 'list') B.list = b.value;
          if (b.dataset.bk === 'pick') { const r = B.rows[+b.dataset.i]; r.pick = +b.value; r.dupe = S().has(r.cands[r.pick].type, r.cands[r.pick].id); r.on = !r.dupe; step2(); }
        });
        step1();
      }
    });
    return m;
  }
  WF.bulk = { open: openBulk };
})();
