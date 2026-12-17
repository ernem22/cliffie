/* Cliffie mini pencere: ekranda yüzen balon + "Sırada" çarkı.
   Balon sürüklenir; köşeye yakın bırakılırsa köşeye yapışır, değilse bırakıldığı yerde kalır.
   Tık: paneli aç/kapat. Panelde poster tık = sıradaki bölümü izledim, sağ tık = bir bölüm geri,
   köşedeki düğme = sıradaki bölümü yarım bıraktım (bir daha basınca kalkar).
   Veriye dokunmaz: tüm işlemler ana pencereye olayla gider (tray.js). */
(function () {
  'use strict';
  const T = window.__TAURI__;
  if (!T || !T.window) return;
  const W = T.window;
  const win = W.getCurrentWindow();
  const { PhysicalPosition, PhysicalSize } = T.dpi;

  const B = 44;                 // balon (mantıksal px)
  const PW = 184, PH = 380, GAP = 8;
  const MARGIN = 14, SNAP = 110;
  const POS_KEY = 'cliffie.mini.pos';

  const body = document.body;
  const bubble = document.querySelector('.bubble');
  const wheel = document.querySelector('.wheel');
  const empty = document.querySelector('.empty');

  let pos = null;               // balonun sol üstü (fiziksel px)
  let expanded = false;        // pencerenin şu anki hali (açık panel boyunda mı)

  try {
    const p = JSON.parse(localStorage.getItem('wf.prefs.v1') || '{}');
    if (p.theme === 'light') document.documentElement.dataset.theme = 'light';
  } catch (_) { /* varsayılan koyu */ }

  const clamp = (v, a, b) => Math.min(Math.max(v, a), Math.max(a, b));

  async function monitorAt(x, y) {
    const ms = await W.availableMonitors().catch(() => []);
    const area = (m) => m.workArea || { position: m.position, size: m.size };
    const inside = (m) => { const a = area(m); return x >= a.position.x && x < a.position.x + a.size.width && y >= a.position.y && y < a.position.y + a.size.height; };
    const m = ms.find(inside) || (await W.primaryMonitor().catch(() => null)) || ms[0];
    return m ? { a: area(m), sf: m.scaleFactor || 1 } : null;
  }

  /** Çalışma alanına sığdır; bir köşeye yakınsa o köşeye yapıştır. */
  async function settle(x, y) {
    const sf = await win.scaleFactor();
    const b = B * sf;
    const mon = await monitorAt(x + b / 2, y + b / 2);
    if (!mon) return { x, y };
    const { a } = mon;
    const m = MARGIN * sf, s = SNAP * sf;
    const L = a.position.x + m, R = a.position.x + a.size.width - b - m;
    const Tp = a.position.y + m, Bt = a.position.y + a.size.height - b - m;
    const cx = Math.abs(x - L) < Math.abs(x - R) ? L : R;
    const cy = Math.abs(y - Tp) < Math.abs(y - Bt) ? Tp : Bt;
    if (Math.abs(x - cx) < s && Math.abs(y - cy) < s) { x = cx; y = cy; }
    return { x: Math.round(clamp(x, L, R)), y: Math.round(clamp(y, Tp, Bt)) };
  }

  const save = () => { try { localStorage.setItem(POS_KEY, JSON.stringify(pos)); } catch (_) { /* yok */ } };
  const moveTo = (p) => win.setPosition(new PhysicalPosition(p.x, p.y)).catch(() => {});

  /* ---------- sürükleme (elle: bırakma anı kesin bilinsin diye) ---------- */
  let drag = null;
  bubble.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    bubble.setPointerCapture(e.pointerId);
    drag = { sx: e.screenX, sy: e.screenY, moved: false, sf: window.devicePixelRatio || 1, base: pos && !expanded && !want ? { ...pos } : null, raf: 0, nx: 0, ny: 0 };
  });
  bubble.addEventListener('pointermove', (e) => {
    if (!drag || !drag.base) return;
    const dx = e.screenX - drag.sx, dy = e.screenY - drag.sy;
    if (!drag.moved && Math.hypot(dx, dy) < 5) return;
    drag.moved = true;
    body.classList.add('dragging');
    drag.nx = Math.round(drag.base.x + dx * drag.sf);
    drag.ny = Math.round(drag.base.y + dy * drag.sf);
    if (!drag.raf) drag.raf = requestAnimationFrame(() => { drag.raf = 0; moveTo({ x: drag.nx, y: drag.ny }); });
  });
  bubble.addEventListener('pointerup', async (e) => {
    if (!drag || e.button !== 0) return;
    const d = drag; drag = null;
    body.classList.remove('dragging');
    if (!d.moved) { toggle(); return; }
    if (d.raf) cancelAnimationFrame(d.raf);
    pos = await settle(d.nx, d.ny);
    save();
    moveTo(pos);
  });
  bubble.addEventListener('pointercancel', () => { drag = null; body.classList.remove('dragging'); });

  /* ---------- aç / kapat ----------
     İstenen durum (want) ile pencerenin durumu (expanded) ayrı: hızlı tık/odak kaybı yarışında
     pencere boyu yarıda kalmasın diye geçişler sırayla uygulanır, sonda istenene oturur. */
  let want = false, running = false;
  const setOpen = (v) => { want = v; if (!running) run(); };
  const toggle = () => setOpen(!want);
  const collapse = () => setOpen(false);
  async function run() {
    running = true;
    try {
      while (expanded !== want) {
        expanded = want;
        await (want ? doExpand() : doCollapse()).catch((e) => console.error('[mini]', e));
      }
    } finally { running = false; }
  }
  async function doExpand() {
    const sf = await win.scaleFactor();
    const b = B * sf, w = PW * sf, h = (PH + GAP + B) * sf;
    const mon = await monitorAt(pos.x + b / 2, pos.y + b / 2);
    const a = mon ? mon.a : { position: { x: 0, y: 0 }, size: { width: 1e5, height: 1e5 } };
    const right = pos.x + b / 2 > a.position.x + a.size.width / 2;
    const bottom = pos.y + b / 2 > a.position.y + a.size.height / 2;
    const x = clamp(right ? pos.x + b - w : pos.x, a.position.x, a.position.x + a.size.width - w);
    const y = clamp(bottom ? pos.y + b - h : pos.y, a.position.y, a.position.y + a.size.height - h);
    body.classList.toggle('ax-r', right);
    body.classList.toggle('ay-b', bottom);
    T.event.emit('mini:want', { reset: true }).catch(() => {});
    await win.setSize(new PhysicalSize(Math.round(w), Math.round(h)));
    await moveTo({ x: Math.round(x), y: Math.round(y) });
    body.classList.add('open');
    await win.setFocus().catch(() => {});
  }
  async function doCollapse() {
    body.classList.remove('open');
    const sf = await win.scaleFactor();
    await win.setSize(new PhysicalSize(Math.round(B * sf), Math.round(B * sf)));
    await moveTo(pos);
  }

  win.onFocusChanged(({ payload: focused }) => { if (!focused) collapse(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') collapse(); });
  document.addEventListener('contextmenu', (e) => e.preventDefault());
  document.querySelector('[data-open]').addEventListener('click', () => {
    collapse();
    T.core.invoke('open_main').catch(() => {});
  });
  T.event.listen('mini:shown', () => collapse());

  /* ---------- çark ---------- */
  function card(r) {
    const el = document.createElement('div');
    el.className = 'it';
    el.setAttribute('role', 'listitem');
    el.dataset.key = r.key;
    el.innerHTML = '<img alt="" draggable="false" decoding="async"><span class="shade"></span><span class="ep"></span><span class="note"></span><span class="hint"></span><span class="bar"><i></i></span><button type="button" class="hb"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M8 5v14M16 5v14"/></svg></button>';
    el.querySelector('.hb').addEventListener('click', (e) => { e.stopPropagation(); half(el); });
    el.querySelector('.hb').addEventListener('contextmenu', (e) => { e.preventDefault(); e.stopPropagation(); });
    el.addEventListener('click', () => step(el, 1));
    el.addEventListener('contextmenu', (e) => { e.preventDefault(); step(el, -1); });
    fill(el, r);
    return el;
  }
  function fill(el, r) {
    const img = el.querySelector('img');
    if (img.getAttribute('src') !== r.poster && r.poster) img.src = r.poster;
    const ep = el.querySelector('.ep');
    if (ep.textContent && ep.textContent !== r.ep) { ep.classList.remove('bump'); void ep.offsetWidth; ep.classList.add('bump'); }
    ep.textContent = r.ep;
    el.querySelector('.note').textContent = r.note || r.half || '';
    el.classList.toggle('half', !!r.half);
    const hb = el.querySelector('.hb');
    hb.hidden = !r.canHalf;
    const hl = r.half ? labels.halfOff : labels.halfOn;
    if (hl) { hb.title = hl; hb.setAttribute('aria-label', hl); }
    hb.setAttribute('aria-pressed', r.half ? 'true' : 'false');
    el.querySelector('.bar i').style.width = Math.round(r.pct) + '%';
    el.title = r.title;
    el.querySelector('.hint').textContent = labels.hint || '';
    el.classList.toggle('no-next', !r.canNext);
    el.classList.toggle('done', !!r.done);
    el._row = r;
  }
  function step(el, dir) {
    const r = el._row;
    if (!r || (dir > 0 ? !r.canNext : !r.canPrev)) { el.classList.remove('nope'); void el.offsetWidth; el.classList.add('nope'); return; }
    T.event.emit('mini:step', { key: r.key, dir }).catch(() => {});
  }

  function half(el) {
    const r = el._row;
    if (!r || !r.canHalf) return;
    T.event.emit('mini:half', { key: r.key }).catch(() => {});
  }

  let labels = {};
  T.event.listen('mini:list', ({ payload }) => {
    const rows = (payload && payload.rows) || [];
    labels = (payload && payload.labels) || {};
    document.querySelectorAll('[data-l]').forEach((n) => { if (labels[n.dataset.l]) n.textContent = labels[n.dataset.l]; });
    document.querySelectorAll('[data-l-title]').forEach((n) => { const v = labels[n.dataset.lTitle]; if (v) { n.title = v; n.setAttribute('aria-label', v); } });
    empty.hidden = rows.length > 0;
    empty.textContent = labels.empty || '';
    const cur = [...wheel.children];
    const same = cur.length === rows.length && cur.every((n, i) => n.dataset.key === rows[i].key);
    if (same) { rows.forEach((r, i) => fill(cur[i], r)); return; }
    wheel.replaceChildren(...rows.map(card));
    wheel.scrollTop = 0;
  });

  /* ---------- başlangıç ---------- */
  (async function init() {
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(POS_KEY) || 'null'); } catch (_) { /* yok */ }
    if (!saved || !Number.isFinite(saved.x) || !Number.isFinite(saved.y)) {
      const m = await W.primaryMonitor().catch(() => null);
      const a = m ? (m.workArea || { position: m.position, size: m.size }) : { position: { x: 0, y: 0 }, size: { width: 1280, height: 800 } };
      saved = { x: a.position.x + a.size.width, y: a.position.y + a.size.height }; // sağ alt köşeye yapışır
    }
    pos = await settle(saved.x, saved.y);
    save();
    await moveTo(pos);
    await win.show().catch(() => {});
  })();
})();
