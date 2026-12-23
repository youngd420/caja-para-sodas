/* Caja para sodas: app web que funciona sin internet.
   Todo se guarda primero en este aparato y se envía a Supabase cuando hay conexión.
   Sin config.js (o con ?demo) abre en modo demostración. */
{
const CFG = window.SODA_CONFIG || {};
const DEMO = !CFG.SUPABASE_URL || new URLSearchParams(location.search).has('demo');
const CATS = ['Platos', 'Desayunos', 'Bocas', 'Bebidas', 'Postres', 'Otros'];
/* Foto de cada categoría (web/img). Un producto sin categoría conocida usa la de "Otros". */
const fotoCat = c => `img/${(CATS.includes(c) ? c : 'Otros').toLowerCase()}.webp`;

/* ---------- utilidades ---------- */
const $ = id => document.getElementById(id);
const N = x => Number(x) || 0;
const col = n => '₡' + Math.round(N(n)).toLocaleString('es-CR');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const hm = t => { const d = new Date(t); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };
const fecha = t => new Date(t).toLocaleString('es-CR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const nowIso = () => new Date().toISOString();
const hoy0 = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
const esHoy = t => new Date(t) >= hoy0();
const wait = ms => new Promise(r => setTimeout(r, ms));
const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); }));
const online = () => navigator.onLine !== false;
const toast = m => { const t = $('toast'); t.textContent = m; t.classList.add('on'); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('on'), 2800); };
const MSGS = {
  'Invalid login credentials': 'Correo o contraseña incorrectos.',
  'User already registered': 'Ya existe una cuenta con ese correo. Use Entrar.',
  'Email not confirmed': 'Primero confirme su correo con el enlace que le enviamos.',
  'Failed to fetch': 'Sin conexión a internet.',
  'Load failed': 'Sin conexión a internet.'
};
const msg = e => { const m = (e && (e.message || e.error_description)) || String(e); return MSGS[m] || m; };
const LS = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } },
  del(k) { try { localStorage.removeItem(k); } catch (e) { } }
};
function ask(title, text, fn) {
  $('asktitle').textContent = title; $('asktext').textContent = text;
  $('askyes').onclick = () => { $('dask').close(); fn(); };
  $('dask').showModal();
}
async function act(btn, fn) {
  if (btn) btn.disabled = true;
  try { return await fn(); } catch (e) { toast(msg(e)); } finally { if (btn) btn.disabled = false; }
}
const needNet = () => { if (DEMO || online()) return false; toast('Esto necesita internet. Las ventas y la caja sí funcionan sin red.'); return true; };

/* ---------- este aparato ---------- */
// La demostración lleva su propio contador de tiquetes, para no gastar números de la caja real.
const DKEY = DEMO ? 'caja:aparato:demo' : 'caja:aparato';
// Sube NUMERACION para que todos los aparatos vuelvan a empezar en 0001 (solo después de borrar
// las ventas de la nube; si no, se repetirían números). 2 = limpieza de las pruebas, dic. 2026.
const NUMERACION = 2;
let DEV = LS.get(DKEY);
if (!DEV) {
  const base = LS.get('caja:aparato');
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const code = base ? base.code : A[Math.floor(Math.random() * A.length)] + A[Math.floor(Math.random() * A.length)];
  DEV = { code, n: 0, nombre: base ? base.nombre : 'Caja ' + code, v: NUMERACION };
  LS.set(DKEY, DEV);
}
if (!DEMO && DEV.v !== NUMERACION) { DEV.n = 0; DEV.v = NUMERACION; LS.set(DKEY, DEV); }
const saveDev = () => LS.set(DKEY, DEV);

/* ---------- conexión ---------- */
const sb = !DEMO && window.supabase ? window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_KEY) : null;
const ok = ({ data, error }) => { if (error) throw error; return data; };
const conTiempo = (p, ms) => Promise.race([p, wait(ms).then(() => { throw new Error('Tiempo agotado'); })]);

/* ---------- datos locales ----------
   perfil: usuario y negocio (para abrir sin red)
   S: productos, caja abierta, ventas, gastos, cierres y la cola de envío (outbox) */
let perfil = null, S = null;
let cart = [], cat = 'Todos', method = 'Efectivo', lastRec = '';
let syncing = false, syncErr = '', needLogin = false;
const skey = () => 'caja:datos:' + perfil.biz.id;
const blankS = () => ({ productos: [], turno: null, ventas: [], gastos: [], cierres: [], miembros: [], outbox: [], rechazadas: [], lastSync: 0 });
function saveS() { if (S && !LS.set(skey(), S)) toast('No se pudo guardar en este aparato: memoria llena.'); }
const P = id => S.productos.find(p => p.id === id);
const owner = () => perfil && perfil.biz.rol === 'dueno';
// Régimen Simplificado: el dueño puede ocultar el IVA. Un perfil guardado antes de esta opción cuenta como "sí".
const conIva = () => perfil.biz.iva !== false;
const deCaja = () => S.turno ? S.ventas.filter(v => v.turno_id === S.turno.id) : [];
const activas = list => list.filter(v => !v.anulada);

function queue(tipo, datos) {
  S.outbox.push({ id: uuid(), tipo, datos, ts: nowIso() });
  saveS(); setStatus(); sync();
}

/* ---------- sincronización ---------- */
async function sync() {
  if (syncing || !S) return;
  if (!online()) { setStatus(); return; }
  syncing = true; setStatus();
  try {
    if (DEMO) { await wait(500); S.outbox = []; S.lastSync = Date.now(); saveS(); syncErr = ''; return; }
    const { data } = await conTiempo(sb.auth.getSession(), 8000);
    if (!data.session) { needLogin = true; return; }
    needLogin = false;
    for (let guard = 0; S.outbox.length && guard < 50; guard++) {
      const batch = S.outbox.slice(0, 40);
      const res = ok(await sb.rpc('sincronizar', { p_negocio: perfil.biz.id, p_ops: batch.map(o => ({ id: o.id, tipo: o.tipo, datos: o.datos })) }));
      const byId = new Map(res.map(r => [r.id, r]));
      S.outbox = S.outbox.filter(o => {
        const r = byId.get(o.id); if (!r) return true;
        if (!r.ok) S.rechazadas.push({ ...o, error: r.error });
        return false;
      });
      saveS();
    }
    await pull();
    S.lastSync = Date.now(); syncErr = ''; saveS();
  } catch (e) { syncErr = msg(e); }
  finally { syncing = false; setStatus(); rerender(); }
}

// Trae el estado de la nube. Solo reemplaza lo local si no quedan operaciones por enviar.
async function pull() {
  if (S.outbox.length) return;
  const nid = perfil.biz.id, desde = hoy0().toISOString(), tid = S.turno && S.turno.id;
  const [prods, abiertos, vs, cs, mem] = await Promise.all([
    sb.from('productos').select('*').eq('negocio_id', nid).eq('activo', true).order('nombre').then(ok),
    sb.from('turnos').select('*').eq('negocio_id', nid).is('cerrado', null).then(ok),
    sb.from('ventas').select('*, venta_items(*)').eq('negocio_id', nid).or(tid ? `creado.gte."${desde}",turno_id.eq.${tid}` : `creado.gte."${desde}"`).order('creado').then(ok),
    sb.from('turnos').select('*').eq('negocio_id', nid).not('cerrado', 'is', null).order('cerrado', { ascending: false }).limit(30).then(ok),
    sb.from('miembros').select('rol, negocios(id, nombre, iva)').eq('negocio_id', nid).eq('user_id', perfil.user.id).maybeSingle().then(ok)
  ]);
  let gs = [];
  let turno = S.turno;
  if (turno) turno = abiertos.find(t => t.id === turno.id) || null;
  else turno = abiertos.find(t => t.caja === DEV.nombre) || null;
  if (turno) gs = await sb.from('gastos').select('*').eq('turno_id', turno.id).order('creado').then(ok);
  if (S.outbox.length) return; // se vendió algo mientras llegaban los datos: se usa en la próxima vuelta
  S.productos = prods.map(p => ({ ...p, precio: N(p.precio) }));
  S.turno = turno;
  S.ventas = vs.map(v => ({ ...v, total: N(v.total), pagado: N(v.pagado) }));
  S.gastos = gs.map(g => ({ ...g, monto: N(g.monto) }));
  S.cierres = cs;
  if (mem && mem.negocios) {
    perfil.biz = { id: mem.negocios.id, nombre: mem.negocios.nombre, iva: mem.negocios.iva, rol: mem.rol };
    LS.set('caja:perfil', perfil); paintHeader();
  }
  cart = cart.filter(x => P(x.id));
}

function setStatus() {
  const b = $('sync'), n = S ? S.outbox.length : 0;
  let cls = 'ok', t = 'En línea · al día';
  if (!online()) { cls = 'off'; t = n ? `Sin internet · ${n} por enviar` : 'Sin internet'; }
  else if (syncing) { cls = 'busy'; t = 'Enviando…'; }
  else if (needLogin) { cls = 'warn'; t = 'Entre de nuevo para enviar'; }
  else if (syncErr) { cls = 'warn'; t = n ? `${n} por enviar · reintentando` : 'Sin conexión con el servidor'; }
  else if (n) { cls = 'busy'; t = `${n} por enviar`; }
  b.className = 'sync ' + cls; $('sync-t').textContent = t;
  if ($('v-ajustes').classList.contains('on')) renderSyncInfo();
}
$('sync').onclick = () => {
  if (needLogin) { $('a-msg').className = 'msg'; $('a-msg').textContent = 'Su sesión venció. Entre de nuevo: las ventas guardadas en este aparato no se pierden.'; show('s-auth'); return; }
  sync();
};
window.addEventListener('online', () => sync());
window.addEventListener('offline', setStatus);
document.addEventListener('visibilitychange', () => { if (!document.hidden) sync(); });
setInterval(() => sync(), 30000);

/* ---------- arranque ---------- */
function show(id) { for (const s of ['s-auth', 's-onboard', 's-app', 's-load']) $(s).hidden = s !== id; }
async function fetchBiz(uid) {
  const d = ok(await sb.from('miembros').select('rol, negocios(id, nombre, iva)').eq('user_id', uid).limit(1));
  return d[0] ? { id: d[0].negocios.id, nombre: d[0].negocios.nombre, iva: d[0].negocios.iva, rol: d[0].rol } : null;
}
async function boot() {
  show('s-load');
  if (DEMO) {
    perfil = { user: { id: 'u1', email: 'demo@ejemplo.com' }, biz: { id: 'demo', nombre: 'Soda La Esquina', iva: true, rol: 'dueno' } };
    S = LS.get(skey()) || seedDemo(); saveS(); return enterApp();
  }
  perfil = LS.get('caja:perfil');
  let session = null;
  if (sb) { try { session = (await conTiempo(sb.auth.getSession(), 5000)).data.session; } catch (e) { } }
  const am = $('a-msg');
  if (session) {
    const u = { id: session.user.id, email: session.user.email };
    try {
      const b = await conTiempo(fetchBiz(u.id), 6000);
      if (!b) { perfil = null; LS.del('caja:perfil'); $('ob-email').textContent = u.email; show('s-onboard'); return; }
      perfil = { user: u, biz: b }; LS.set('caja:perfil', perfil);
    } catch (e) {
      if (!perfil || perfil.user.id !== u.id) { am.textContent = 'Sin internet. La primera vez se necesita conexión para entrar.'; show('s-auth'); return; }
    }
    needLogin = false;
  } else if (!perfil) {
    if (!online() || !sb) am.textContent = 'Sin internet. La primera vez se necesita conexión para entrar.';
    show('s-auth'); return;
  } else needLogin = online();
  enterApp();
}
function paintHeader() {
  document.body.classList.toggle('cajero', !owner());
  $('biz').textContent = perfil.biz.nombre;
  $('who').textContent = DEV.nombre + ' · ' + (owner() ? 'Dueño' : 'Cajero') + ' · ' + perfil.user.email;
}
function enterApp() {
  if (!DEMO) { S = LS.get(skey()) || blankS(); }
  S.rechazadas = S.rechazadas || [];
  paintHeader(); show('s-app'); route(); setStatus(); sync();
}

/* ---------- cuenta ---------- */
let signup = false;
function setMode(s) { signup = s; $('t-login').setAttribute('aria-pressed', !s); $('t-signup').setAttribute('aria-pressed', s); $('a-go').textContent = s ? 'Crear cuenta' : 'Entrar'; $('a-pass').autocomplete = s ? 'new-password' : 'current-password'; }
$('t-login').onclick = () => setMode(false);
$('t-signup').onclick = () => setMode(true);
$('auth-form').onsubmit = e => {
  e.preventDefault(); const m = $('a-msg'); m.className = 'msg'; m.textContent = '';
  if (!online() || !sb) { m.textContent = 'Sin internet. Para entrar se necesita conexión.'; return; }
  act($('a-go'), async () => {
    try {
      const email = $('a-email').value.trim(), password = $('a-pass').value;
      if (signup) {
        const d = ok(await sb.auth.signUp({ email, password }));
        if (!d.session) { m.className = 'msg ok'; m.textContent = 'Cuenta creada. Revise su correo y abra el enlace de confirmación; luego entre aquí.'; setMode(false); return; }
      } else ok(await sb.auth.signInWithPassword({ email, password }));
      $('a-pass').value = ''; await boot();
    } catch (err) { m.textContent = msg(err); }
  });
};
$('ob-form').onsubmit = e => {
  e.preventDefault();
  act(e.submitter, async () => {
    try { ok(await sb.rpc('crear_negocio', { p_nombre: $('ob-name').value.trim() })); await boot(); }
    catch (err) { $('ob-msg').textContent = msg(err); }
  });
};
$('ob-retry').onclick = () => boot();
$('ob-out').onclick = async () => { await sb.auth.signOut(); boot(); };
$('logout').onclick = () => {
  if (S && S.outbox.length) { toast(`Hay ${S.outbox.length} operaciones sin enviar. Conéctese a internet y espere a que se envíen antes de salir.`); return; }
  ask('¿Cerrar sesión en este aparato?', 'Para volver a entrar se necesita internet.', async () => {
    if (DEMO) return toast('En la demostración no se cierra sesión.');
    try { await sb.auth.signOut(); } catch (e) { }
    LS.del(skey()); LS.del('caja:perfil'); perfil = null; S = null; cart = []; boot();
  });
};

/* ---------- vender ---------- */
function renderSell() {
  $('closed').hidden = !!S.turno; $('sell').hidden = !S.turno; $('bar').hidden = !S.turno;
  if (!S.turno) return;
  const cats = ['Todos', ...CATS.filter(c => S.productos.some(p => p.categoria === c))];
  if (!cats.includes(cat)) cat = 'Todos';
  $('chips').innerHTML = cats.map(c => `<button data-c="${esc(c)}" aria-pressed="${c === cat}">${esc(c)}</button>`).join('');
  renderGrid(); renderCart();
}
function renderGrid() {
  const q = $('q').value.trim().toLowerCase();
  const list = S.productos.filter(p => (cat === 'Todos' || p.categoria === cat) && (!q || p.nombre.toLowerCase().includes(q)));
  const grupo = p => CATS.includes(p.categoria) ? p.categoria : 'Otros', prev = renderGrid.prev || {}, now = {};
  const f = document.activeElement, fid = f && f.classList && f.classList.contains('prod') ? f.dataset.id : null;
  const boton = p => {
    const inC = cart.find(x => x.id === p.id), left = p.existencia - (inC ? inC.q : 0); if (inC) now[p.id] = inC.q;
    return `<button class="prod${inC ? ' on' : ''}" data-id="${p.id}" ${left <= 0 ? 'disabled' : ''}>${inC ? `<i${inC.q > (prev[p.id] || 0) ? ' class="salta"' : ''}>${inC.q}</i>` : ''}<b>${esc(p.nombre)}</b><span class="num">${col(p.precio)}</span><span class="st ${p.existencia <= p.minimo ? 'low' : ''}">${left <= 0 ? 'Agotado' : 'Quedan ' + left}</span></button>`;
  };
  $('grid').innerHTML = CATS.map(c => {
    const ps = list.filter(p => grupo(p) === c);
    return ps.length ? `<section class="cat"><div class="cat-h"><img src="${fotoCat(c)}" alt="" loading="lazy"><h2>${esc(c)}</h2></div><div class="cat-g">${ps.map(boton).join('')}</div></section>` : '';
  }).join('') || `<p class="empty">${S.productos.length ? 'No hay productos con ese nombre.' : 'Aún no hay productos. El dueño los agrega en Inventario (con internet).'}</p>`;
  renderGrid.prev = now;
  if (fid) { const b = $('grid').querySelector(`.prod[data-id="${fid}"]`); if (b && !b.disabled) b.focus({ preventScroll: true }); }
}
const cartTot = () => cart.reduce((a, x) => a + x.q * P(x.id).precio, 0);
function renderCart() {
  const tot = cartTot(), n = cart.reduce((a, x) => a + x.q, 0);
  $('lines').innerHTML = cart.length ? cart.map(x => { const p = P(x.id); return `<div class="ln"><span class="q"><button data-d="-1" data-id="${x.id}" aria-label="Quitar uno">−</button><span>${x.q}</span><button data-d="1" data-id="${x.id}" aria-label="Agregar uno">+</button></span><span class="n">${esc(p.nombre)}</span><span class="p">${col(x.q * p.precio)}</span></div>`; }).join('') : '<p class="empty">Toque un producto para agregarlo.</p>';
  $('total').textContent = col(tot); $('sub').textContent = col(tot / 1.13); $('iva').textContent = col(tot - tot / 1.13);
  $('fila-sub').style.display = $('fila-iva').style.display = conIva() ? '' : 'none';
  $('btotal').textContent = col(tot); $('bcount').textContent = n + (n === 1 ? ' artículo' : ' artículos');
  $('tnum').textContent = 'Próximo ' + DEV.code + '-' + String(DEV.n + 1).padStart(4, '0');
  $('pay').disabled = !cart.length;
}
function add(id, d) {
  const p = P(id); let x = cart.find(c => c.id === id);
  if (!x) { if (d < 0) return; x = { id, q: 0 }; cart.push(x); }
  if (d > 0 && x.q >= p.existencia) { toast('No hay más ' + p.nombre + ' en inventario'); return; }
  x.q += d; if (x.q <= 0) cart = cart.filter(c => c !== x);
  renderGrid(); renderCart();
}
$('grid').onclick = e => { const b = e.target.closest('.prod'); if (b) add(+b.dataset.id, 1); };
$('lines').onclick = e => { const b = e.target.closest('button'); if (b) add(+b.dataset.id, +b.dataset.d); };
$('chips').onclick = e => { const b = e.target.closest('button'); if (b) { cat = b.dataset.c; renderSell(); } };
$('q').oninput = renderGrid;
$('clear').onclick = () => { cart = []; renderGrid(); renderCart(); };
$('bgo').onclick = () => $('ticket').scrollIntoView({ behavior: 'smooth' });
$('op-go').onclick = () => {
  if (S.turno) return;
  const t = { id: uuid(), caja: DEV.nombre, apertura: Math.max(0, N($('op-amt').value)), abierto: nowIso(), cerrado: null };
  S.turno = t; S.gastos = [];
  queue('abrir_turno', { id: t.id, caja: t.caja, apertura: t.apertura, abierto: t.abierto });
  route(); toast('Caja abierta');
};

/* ---------- cobro ---------- */
function setMethod(m) {
  method = m; [...$('methods').children].forEach(b => b.setAttribute('aria-pressed', b.dataset.m === m));
  $('cashbox').hidden = m !== 'Efectivo';
  $('mnote').textContent = m === 'SINPE Móvil' ? 'Verifique el mensaje de confirmación del SINPE antes de confirmar.' : m === 'Tarjeta' ? 'Cobre en el datáfono y confirme cuando salga aprobado.' : '';
  updChange();
}
function updChange() {
  const t = cartTot(), raw = $('paid').value, p = raw === '' ? t : N(raw), c = p - t, box = $('chg');
  box.classList.toggle('neg', c < 0); box.querySelector('b').textContent = c < 0 ? 'Faltan ' + col(-c) : col(c);
  $('dok').disabled = method === 'Efectivo' && c < 0;
}
$('pay').onclick = () => {
  if (!cart.length) return; const t = cartTot(); $('dtot').textContent = col(t);
  const bills = [...new Set([t, Math.ceil(t / 1000) * 1000, Math.ceil(t / 5000) * 5000, Math.ceil(t / 10000) * 10000, 20000].filter(b => b >= t))].slice(0, 4);
  $('bills').innerHTML = bills.map(b => `<button data-b="${b}">${b === t ? 'Exacto' : col(b)}</button>`).join('');
  $('paid').value = ''; setMethod('Efectivo'); $('dpay').showModal();
};
$('bills').onclick = e => { const b = e.target.closest('button'); if (b) { $('paid').value = b.dataset.b; updChange(); } };
$('paid').oninput = updChange;
$('methods').onclick = e => { const b = e.target.closest('button'); if (b) setMethod(b.dataset.m); };
$('dcancel').onclick = () => $('dpay').close();
$('dok').onclick = () => {
  if (!S.turno || !cart.length) return;
  const tot = cartTot(), raw = $('paid').value, pg = method === 'Efectivo' ? (raw === '' ? tot : N(raw)) : tot;
  if (pg < tot) return;
  DEV.n++; saveDev();
  const items = cart.map(x => { const p = P(x.id); return { producto_id: p.id, nombre: p.nombre, cantidad: x.q, precio: p.precio }; });
  const v = { id: uuid(), turno_id: S.turno.id, tiquete: DEV.code + '-' + String(DEV.n).padStart(4, '0'), creado: nowIso(), mesa: $('mesa').value, metodo: method, total: tot, pagado: pg, anulada: false, venta_items: items };
  items.forEach(i => { const p = P(i.producto_id); p.existencia = Math.max(0, p.existencia - i.cantidad); });
  S.ventas.push(v);
  queue('venta', { id: v.id, turno_id: v.turno_id, tiquete: v.tiquete, creado: v.creado, mesa: v.mesa, metodo: v.metodo, pagado: v.pagado, items });
  const W = 32, pad = (a, b) => a + ' '.repeat(Math.max(1, W - a.length - b.length)) + b;
  lastRec = [perfil.biz.nombre.toUpperCase(), 'Tiquete ' + v.tiquete + '  ' + new Date().toLocaleDateString('es-CR') + ' ' + hm(v.creado), v.mesa + ' · ' + DEV.nombre, '-'.repeat(W),
    ...items.map(i => pad((i.cantidad + ' x ' + i.nombre).slice(0, W - 10), col(i.cantidad * i.precio))), '-'.repeat(W),
    ...(conIva() ? [pad('Subtotal', col(tot / 1.13)), pad('IVA 13%', col(tot - tot / 1.13))] : []), pad('TOTAL', col(tot)), pad('Pago: ' + method, col(pg)),
    ...(method === 'Efectivo' ? [pad('Vuelto', col(pg - tot))] : []), '', '¡Pura vida, gracias por su compra!'].join('\n');
  $('rec').textContent = lastRec; $('dpay').close(); $('drec').showModal();
  cart = []; renderSell();
};
$('rnew').onclick = () => $('drec').close();
$('rcopy').onclick = async () => { try { await navigator.clipboard.writeText(lastRec); toast('Tiquete copiado'); } catch (e) { toast('No se pudo copiar'); } };
$('rprint').onclick = () => { $('print-area').textContent = lastRec; try { window.print(); } catch (e) { toast('No se pudo imprimir desde aquí'); } };

/* ---------- inventario ---------- */
function renderInv() {
  $('fp-l').textContent = conIva() ? 'Precio (₡, IVA incluido)' : 'Precio (₡)';
  const low = S.productos.filter(p => p.existencia <= p.minimo);
  $('lowmsg').textContent = low.length ? low.length + (low.length === 1 ? ' producto' : ' productos') + ' por reponer' : 'Todo sobre el mínimo';
  $('inv').innerHTML = S.productos.map(p => {
    const pct = Math.min(100, p.existencia / Math.max(p.minimo * 4, 1) * 100), lo = p.existencia <= p.minimo;
    return `<tr><td><b>${esc(p.nombre)}</b></td><td data-l="Categoría">${esc(p.categoria)}</td><td class="r" data-l="Precio">${col(p.precio)}</td><td data-l="Existencia"><span class="exist"><span class="meter"><s class="${lo ? 'low' : ''}" style="width:${pct}%"></s></span><b>${p.existencia}</b> <span class="note">mín. ${p.minimo}</span></span></td><td data-l="Estado"><span class="tag ${lo ? 'low' : ''}">${p.existencia <= 0 ? 'Agotado' : lo ? 'Reponer' : 'Bien'}</span></td>`
      + (owner() ? `<td data-l="Ajustar"><span class="row" style="flex-wrap:nowrap"><button class="mini" data-a="-1" data-id="${p.id}" aria-label="Restar uno">−1</button><button class="mini" data-a="1" data-id="${p.id}">+1</button><button class="mini" data-a="10" data-id="${p.id}">+10</button><button class="mini" data-e="${p.id}">Editar</button></span></td>` : '') + '</tr>';
  }).join('') || '<tr><td colspan="6" class="note">Sin productos todavía.</td></tr>';
}
function editForm(p) {
  $('pf-id').value = p ? p.id : ''; $('fn').value = p ? p.nombre : ''; $('fc').value = p ? p.categoria : 'Platos';
  $('fp').value = p ? p.precio : ''; $('fs').value = p ? p.existencia : 20; $('fm').value = p ? p.minimo : 5;
  $('pf-title').textContent = p ? 'Editar ' + p.nombre : 'Agregar producto';
  $('pf-cancel').hidden = !p; $('pf-del').hidden = !p; $('pf-msg').textContent = '';
}
$('fc').innerHTML = CATS.map(c => `<option>${c}</option>`).join('');
$('inv').onclick = e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.e) { editForm(P(+b.dataset.e)); $('addf').scrollIntoView({ behavior: 'smooth' }); return; }
  const p = P(+b.dataset.id), d = +b.dataset.a;
  p.existencia = Math.max(0, p.existencia + d);
  queue('ajustar', { producto_id: p.id, delta: d }); renderInv();
};
$('pf-cancel').onclick = () => editForm(null);
async function guardarProducto(p) {
  if (DEMO) {
    if (p.id) Object.assign(P(p.id), p); else S.productos.push({ ...p, id: Math.max(0, ...S.productos.map(x => x.id)) + 1, activo: true });
    saveS(); return;
  }
  const { id, ...f } = p;
  if (id) ok(await sb.from('productos').update(f).eq('id', id));
  else ok(await sb.from('productos').insert({ ...f, negocio_id: perfil.biz.id }));
  await sync();
}
$('pf-del').onclick = () => {
  const p = P(+$('pf-id').value); if (!p || needNet()) return;
  ask('¿Quitar ' + p.nombre + ' del menú?', 'Ya no aparecerá para vender. Las ventas anteriores no cambian.', () => act(null, async () => {
    if (DEMO) { S.productos = S.productos.filter(x => x !== p); saveS(); }
    else { ok(await sb.from('productos').update({ activo: false }).eq('id', p.id)); await sync(); }
    editForm(null); renderInv();
  }));
};
$('addf').onsubmit = e => {
  e.preventDefault(); if (needNet()) return;
  act($('pf-go'), async () => {
    const id = N($('pf-id').value) || null;
    const p = { nombre: $('fn').value.trim(), categoria: $('fc').value, precio: N($('fp').value), existencia: Math.max(0, Math.round(N($('fs').value))), minimo: Math.max(0, Math.round(N($('fm').value))) };
    if (id) p.id = id;
    try { await guardarProducto(p); } catch (err) { $('pf-msg').textContent = msg(err); return; }
    toast(p.nombre + (id ? ' actualizado' : ' agregado')); editForm(null); renderInv();
  });
};

/* ---------- caja ---------- */
function cashCalc() {
  const vs = activas(deCaja()), by = m => vs.filter(v => v.metodo === m).reduce((a, v) => a + v.total, 0);
  const g = S.gastos.reduce((a, x) => a + N(x.monto), 0), ap = N(S.turno && S.turno.apertura);
  return { ef: by('Efectivo'), si: by('SINPE Móvil'), ta: by('Tarjeta'), g, ap, exp: ap + by('Efectivo') - g, n: vs.length };
}
function renderCash() {
  $('cash-closed').hidden = !!S.turno; $('cash').hidden = !S.turno; if (!S.turno) return;
  const c = cashCalc();
  $('cash-name').textContent = S.turno.caja || DEV.nombre;
  $('cash-since').textContent = 'Abierta desde ' + fecha(S.turno.abierto) + ' · ' + c.n + (c.n === 1 ? ' venta' : ' ventas');
  $('sum').innerHTML = [['Fondo de apertura', c.ap], ['Ventas en efectivo', c.ef], ['Gastos pagados de caja', -c.g], ['Efectivo esperado en caja', c.exp, 'total'], ['Ventas por SINPE Móvil', c.si], ['Ventas con tarjeta', c.ta], ['Venta total', c.ef + c.si + c.ta, 'total']]
    .map(r => `<div class="${r[2] || ''}"><span>${r[0]}</span><b>${r[1] < 0 ? '− ' + col(-r[1]) : col(r[1])}</b></div>`).join('');
  $('glist').innerHTML = S.gastos.length ? S.gastos.map(x => `<div class="mem"><span>${hm(x.creado)} · ${esc(x.detalle)}</span><span class="row" style="flex:none;align-items:center"><b>${col(x.monto)}</b><button type="button" class="mini" data-g="${esc(x.id)}">Quitar</button></span></div>`).join('') : '<p class="note">Sin gastos en esta caja.</p>';
  updDiff();
}
function updDiff() {
  const v = $('cont').value, box = $('diff'); if (!S.turno) return;
  if (v === '') { box.className = 'change'; box.querySelector('b').textContent = '—'; return; }
  const d = N(v) - cashCalc().exp; box.className = 'change' + (d < 0 ? ' neg' : '');
  box.querySelector('b').textContent = d === 0 ? 'Cuadra exacto' : (d > 0 ? 'Sobran ' : 'Faltan ') + col(Math.abs(d));
}
$('cont').oninput = updDiff;
$('gform').onsubmit = e => {
  e.preventDefault(); if (!S.turno) return;
  const g = { id: uuid(), turno_id: S.turno.id, detalle: $('gd').value.trim(), monto: N($('ga').value), creado: nowIso() };
  if (!g.detalle || g.monto <= 0) return;
  S.gastos.push(g); queue('gasto', g);
  $('gd').value = ''; $('ga').value = ''; renderCash();
};
$('glist').onclick = e => {
  const b = e.target.closest('[data-g]'); if (!b) return;
  S.gastos = S.gastos.filter(x => x.id !== b.dataset.g); queue('borrar_gasto', { id: b.dataset.g }); renderCash();
};
$('close').onclick = () => {
  if ($('cont').value === '') { toast('Primero escriba el efectivo contado'); $('cont').focus(); return; }
  const c = cashCalc(), cont = N($('cont').value);
  ask('¿Cerrar la caja?', `Efectivo esperado ${col(c.exp)}, contado ${col(cont)}. Después de cerrar no se pueden registrar más ventas en esta caja.`, () => {
    const t = { ...S.turno, cerrado: nowIso(), contado: cont, esperado: c.exp, total_ventas: c.ef + c.si + c.ta, num_ventas: c.n };
    S.cierres.unshift(t); S.turno = null; S.gastos = []; cart = []; $('cont').value = '';
    queue('cerrar_turno', { id: t.id, contado: cont, cerrado: t.cerrado });
    location.hash = 'reportes'; route(); toast(owner() && !DEMO && respaldoViejo() ? 'Caja cerrada. Descargue el respaldo en Ajustes.' : 'Caja cerrada');
  });
};

/* ---------- reportes ---------- */
function renderRep() {
  const todas = S.ventas.filter(v => esHoy(v.creado)), vs = activas(todas), tot = vs.reduce((a, v) => a + v.total, 0), n = vs.length;
  const pend = S.outbox.filter(o => o.tipo === 'venta').length;
  $('rep-sync').textContent = DEMO ? '' : pend ? `Incluye ${pend} ${pend === 1 ? 'venta' : 'ventas'} de este aparato aún sin enviar` : S.lastSync ? 'Actualizado ' + hm(S.lastSync) : 'Sin actualizar todavía';
  const cnt = {}; vs.forEach(v => (v.venta_items || []).forEach(i => { const k = i.nombre; cnt[k] = cnt[k] || { q: 0, v: 0 }; cnt[k].q += i.cantidad; cnt[k].v += i.cantidad * N(i.precio); }));
  const top = Object.entries(cnt).sort((a, b) => b[1].v - a[1].v);
  const low = S.productos.filter(p => p.existencia <= p.minimo).length;
  $('kpis').innerHTML = [['Ventas de hoy', col(tot)], ['Tiquetes', n], ['Tiquete promedio', col(n ? tot / n : 0)], ['Más vendido', top[0] ? top[0][0] : '—'], ['Por reponer', low + (low === 1 ? ' producto' : ' productos')]]
    .map(k => `<div class="kpi"><span>${k[0]}</span><b class="num"${k[0] === 'Más vendido' ? ' style="font-size:20px"' : ''}>${esc(k[1])}</b></div>`).join('');
  const hrs = {}, hs = vs.map(v => new Date(v.creado).getHours());
  for (let h = Math.min(6, ...hs); h <= Math.max(17, ...hs); h++) hrs[h] = 0;
  vs.forEach(v => { hrs[new Date(v.creado).getHours()] += v.total; });
  const mx = Math.max(1, ...Object.values(hrs)), peak = Object.entries(hrs).sort((a, b) => b[1] - a[1])[0];
  $('hh').textContent = n ? 'La hora más fuerte es de ' + peak[0] + ':00 a ' + (+peak[0] + 1) + ':00' : 'Ventas por hora';
  $('hours').innerHTML = Object.entries(hrs).map(([h, v]) => `<div><u class="${h === peak[0] && v ? 'top' : ''}" style="height:${v / mx * 100}%">${v && v === mx ? `<em>${col(v)}</em>` : ''}</u>${h}</div>`).join('');
  const tm = top[0] ? top[0][1].v : 1;
  $('topp').innerHTML = top.slice(0, 7).map(([k, x]) => `<div class="hbar"><span>${esc(k)}</span><s style="width:${x.v / tm * 100}%"></s><b>${col(x.v)}</b></div>`).join('') || '<p class="note">Aún no hay ventas hoy.</p>';
  const canVoid = v => !v.anulada && (owner() || (S.turno && v.turno_id === S.turno.id));
  $('slist').innerHTML = [...todas].reverse().map(v => `<tr class="${v.anulada ? 'void' : ''}"><td><b>${esc(v.tiquete)}</b></td><td data-l="Hora">${hm(v.creado)}</td><td data-l="Detalle">${esc((v.venta_items || []).map(i => i.cantidad + '× ' + i.nombre).join(', '))}</td><td data-l="Pago"><span class="tag">${esc(v.metodo)}</span></td><td class="r" data-l="Total"><b>${col(v.total)}</b></td><td>${v.anulada ? '<span class="note">Anulada</span>' : canVoid(v) ? `<button class="mini" data-x="${esc(v.id)}">Anular</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="6" class="note">Sin ventas hoy.</td></tr>';
  $('clist').innerHTML = S.cierres.map(c => { const d = c.contado == null ? null : N(c.contado) - N(c.esperado); return `<tr><td><b>${fecha(c.cerrado)}</b></td><td data-l="Caja">${esc(c.caja || '')}</td><td class="r" data-l="Ventas">${col(c.total_ventas)}</td><td class="r" data-l="Tiquetes">${N(c.num_ventas)}</td><td class="r" data-l="Esperado">${col(c.esperado)}</td><td class="r" data-l="Contado">${c.contado == null ? '—' : col(c.contado)}</td><td class="r" data-l="Diferencia">${d == null ? '—' : d === 0 ? 'Cuadró' : (d > 0 ? '+' : '−') + col(Math.abs(d))}</td></tr>`; }).join('') || '<tr><td colspan="7" class="note">Todavía no hay cierres.</td></tr>';
}
$('slist').onclick = e => {
  const b = e.target.closest('[data-x]'); if (!b) return; const v = S.ventas.find(x => x.id === b.dataset.x); if (!v) return;
  ask('¿Anular el tiquete ' + v.tiquete + '?', 'Se devuelven los productos al inventario y se resta ' + col(v.total) + ' de la caja.', () => {
    v.anulada = true; (v.venta_items || []).forEach(i => { const p = P(i.producto_id); if (p) p.existencia += i.cantidad; });
    queue('anular', { id: v.id, ts: nowIso() }); renderRep(); toast('Tiquete anulado');
  });
};

/* ---------- ajustes ---------- */
function renderSyncInfo() {
  const n = S.outbox.length;
  $('sync-info').innerHTML = [['Conexión', online() ? 'En línea' : 'Sin internet'], ['Operaciones por enviar', n], ['Último envío', S.lastSync ? fecha(S.lastSync) : '—']]
    .map(r => `<div><span>${r[0]}</span><b>${esc(r[1])}</b></div>`).join('');
  $('rej').innerHTML = S.rechazadas.length ? '<p class="msg">El servidor rechazó estas operaciones:</p>' + S.rechazadas.map((r, i) => `<div class="mem"><span>${esc(r.tipo)} · ${fecha(r.ts)}<br><span class="note">${esc(r.error)}</span></span><button type="button" class="mini" data-r="${i}">Descartar</button></div>`).join('') : '';
}
async function renderAjustes() {
  if (document.activeElement !== $('dev-name')) $('dev-name').value = DEV.nombre;
  $('dev-name').disabled = !!S.turno; $('dev-save').disabled = !!S.turno;
  $('dev-code').textContent = DEV.code + '-';
  $('bz-name').value = perfil.biz.nombre; $('bz-iva').checked = conIva(); $('me-email').textContent = perfil.user.email;
  renderSyncInfo(); renderRespaldo();
  if (!owner()) return;
  if (DEMO || !online()) { renderMembers(S.miembros); return; }
  try { const ms = ok(await sb.from('miembros').select('*').eq('negocio_id', perfil.biz.id).order('creado')); S.miembros = ms; saveS(); renderMembers(ms); }
  catch (e) { renderMembers(S.miembros); }
}
function renderMembers(ms) {
  $('mlist').innerHTML = (ms || []).map(m => `<div class="mem"><span>${esc(m.email || 'Sin correo')}<br><span class="note">${m.rol === 'dueno' ? 'Dueño' : 'Cajero'}</span></span>${m.rol === 'cajero' ? `<button type="button" class="mini" data-u="${esc(m.user_id)}">Quitar</button>` : ''}</div>`).join('');
}
$('dev-save').onclick = () => {
  const n = $('dev-name').value.trim(); if (!n || S.turno) return;
  DEV.nombre = n; saveDev(); paintHeader(); toast('Nombre de la caja guardado');
};
$('sync-now').onclick = () => { if (!online()) return toast('No hay internet en este momento.'); sync(); };
$('rej').onclick = e => { const b = e.target.closest('[data-r]'); if (b) { S.rechazadas.splice(+b.dataset.r, 1); saveS(); renderSyncInfo(); } };
$('bizf').onsubmit = e => {
  e.preventDefault(); if (needNet()) return;
  act(e.submitter, async () => {
    const n = $('bz-name').value.trim(), iva = $('bz-iva').checked;
    if (!DEMO) ok(await sb.from('negocios').update({ nombre: n, iva }).eq('id', perfil.biz.id));
    perfil.biz.nombre = n; perfil.biz.iva = iva; if (!DEMO) LS.set('caja:perfil', perfil); paintHeader(); toast('Datos del negocio guardados');
  });
};
$('memf').onsubmit = e => {
  e.preventDefault(); if (needNet()) return; const m = $('mem-msg'); m.className = 'msg'; m.textContent = '';
  act(e.submitter, async () => {
    const email = $('mem-email').value.trim().toLowerCase();
    try {
      if (DEMO) { if (!S.miembros.some(x => x.email === email)) S.miembros.push({ user_id: uuid(), email, rol: 'cajero' }); saveS(); }
      else ok(await sb.rpc('agregar_cajero', { p_negocio: perfil.biz.id, p_email: email }));
      m.className = 'msg ok'; m.textContent = 'Cajero agregado. Ya puede entrar con su correo.'; $('mem-email').value = ''; renderAjustes();
    } catch (err) { m.textContent = msg(err); }
  });
};
$('mlist').onclick = e => {
  const b = e.target.closest('[data-u]'); if (!b || needNet()) return;
  ask('¿Quitar este cajero?', 'Ya no podrá entrar a la caja de este negocio.', () => act(b, async () => {
    if (DEMO) { S.miembros = S.miembros.filter(x => x.user_id !== b.dataset.u); saveS(); }
    else ok(await sb.from('miembros').delete().eq('negocio_id', perfil.biz.id).eq('user_id', b.dataset.u));
    renderAjustes();
  }));
};

/* ---------- respaldo ----------
   Copia completa del negocio en un archivo. Para recuperarla: supabase/restaurar.sql */
const respaldoViejo = () => !S.respaldo || Date.now() - S.respaldo > 7 * 864e5;
function renderRespaldo() {
  $('bk-last').className = respaldoViejo() ? 'msg' : 'note';
  $('bk-last').textContent = S.respaldo ? 'Último respaldo en este aparato: ' + fecha(S.respaldo) : 'Todavía no se ha hecho un respaldo en este aparato.';
}
// El servidor entrega las filas por partes: se piden hasta que ya no venga ninguna.
async function todo(tabla, orden = 'id') {
  const filas = [];
  for (;;) {
    const parte = ok(await sb.from(tabla).select('*').eq('negocio_id', perfil.biz.id).order(orden).range(filas.length, filas.length + 999));
    if (!parte.length) return filas;
    filas.push(...parte);
  }
}
async function datosRespaldo() {
  const base = { formato: 'caja-para-sodas', version: 1, creado: nowIso() };
  if (DEMO) return {
    ...base, negocio: { id: perfil.biz.id, nombre: perfil.biz.nombre, iva: conIva() }, miembros: S.miembros, productos: S.productos,
    turnos: [...S.cierres, ...(S.turno ? [S.turno] : [])], ventas: S.ventas.map(({ venta_items, ...v }) => v),
    venta_items: S.ventas.flatMap(v => v.venta_items.map(i => ({ ...i, venta_id: v.id }))), gastos: S.gastos
  };
  await sync();
  if (S.outbox.length || syncing) throw new Error('Todavía hay ventas por enviar. Espere a que diga "al día" e intente de nuevo.');
  // Primero lo que depende de otra tabla, para que ninguna fila quede sin su venta o su caja.
  const venta_items = await todo('venta_items'), gastos = await todo('gastos'), ventas = await todo('ventas'), turnos = await todo('turnos');
  const productos = await todo('productos'), miembros = await todo('miembros', 'user_id');
  const negocio = ok(await sb.from('negocios').select('*').eq('id', perfil.biz.id).single());
  const conItems = new Set(venta_items.map(i => i.venta_id));
  if (ventas.some(v => !conItems.has(v.id))) throw new Error('Entró una venta durante la copia. Intente de nuevo.');
  return { ...base, negocio, miembros, productos, turnos, ventas, venta_items, gastos };
}
$('bk-go').onclick = e => {
  if (needNet()) return;
  act(e.currentTarget, async () => {
    const d = await datosRespaldo(), h = new Date(), dd = x => String(x).padStart(2, '0');
    const nom = perfil.biz.nombre.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(d)], { type: 'application/json' }));
    a.download = `respaldo-${nom}-${h.getFullYear()}-${dd(h.getMonth() + 1)}-${dd(h.getDate())}.json`;
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    S.respaldo = Date.now(); saveS(); renderRespaldo();
    toast(`Respaldo descargado: ${d.ventas.length} ${d.ventas.length === 1 ? 'venta' : 'ventas'}`);
  });
};

/* ---------- navegación ---------- */
const VIEWS = ['vender', 'inventario', 'caja', 'reportes', 'ajustes'];
const RENDER = { vender: renderSell, inventario: renderInv, caja: renderCash, reportes: renderRep, ajustes: renderAjustes };
const current = () => { const v = location.hash.slice(1); return VIEWS.includes(v) ? v : 'vender'; };
function route() {
  if ($('s-app').hidden || !S) return;
  const v = current();
  VIEWS.forEach(x => $('v-' + x).classList.toggle('on', x === v));
  [...$('nav').children].forEach(a => a.toggleAttribute('aria-current', a.getAttribute('href') === '#' + v));
  RENDER[v]();
}
function rerender() {
  if ($('s-app').hidden || !S) return;
  const v = current();
  if (v === 'ajustes') renderSyncInfo(); else RENDER[v]();
}
window.addEventListener('hashchange', () => { route(); window.scrollTo(0, 0); });

/* ---------- datos de la demostración ---------- */
function seedDemo() {
  const s = blankS();
  const SEED = [['Casado con pollo', 'Platos', 3500, 24, 6], ['Casado con bistec', 'Platos', 3800, 18, 6], ['Casado con pescado', 'Platos', 4200, 10, 4], ['Arroz con pollo', 'Platos', 3200, 15, 5], ['Olla de carne', 'Platos', 3500, 8, 4], ['Gallo pinto con huevo', 'Desayunos', 2200, 30, 8], ['Desayuno tico completo', 'Desayunos', 3000, 20, 6], ['Tortilla con queso', 'Desayunos', 1200, 25, 6], ['Empanada de carne', 'Bocas', 800, 14, 10], ['Empanada de queso', 'Bocas', 800, 4, 10], ['Patacones con frijoles', 'Bocas', 2000, 12, 4], ['Café chorreado', 'Bebidas', 800, 60, 10], ['Fresco natural', 'Bebidas', 1000, 40, 10], ['Refresco 600 ml', 'Bebidas', 1100, 22, 12], ['Agua 600 ml', 'Bebidas', 700, 30, 10], ['Tres leches', 'Postres', 1500, 6, 3], ['Arroz con leche', 'Postres', 1000, 9, 3]];
  s.productos = SEED.map((p, i) => ({ id: i + 1, nombre: p[0], categoria: p[1], precio: p[2], existencia: p[3], minimo: p[4], activo: true }));
  s.miembros = [{ user_id: 'u1', email: 'demo@ejemplo.com', rol: 'dueno' }, { user_id: 'u2', email: 'cajera@ejemplo.com', rol: 'cajero' }];
  let r = 42; const rnd = () => (r = r * 16807 % 2147483647) / 2147483647;
  const day = d => { const x = hoy0(); x.setDate(x.getDate() - d); return x.getTime(); };
  const W = { 6: 3, 7: 5, 8: 4, 9: 2, 10: 2, 11: 6, 12: 9, 13: 5, 14: 3 };
  for (const back of [2, 1, 0]) {
    const t = { id: uuid(), caja: DEV.nombre, apertura: 25000, abierto: new Date(day(back) + 6 * 36e5).toISOString(), cerrado: null };
    const vs = [];
    for (const h in W) for (let k = 0; k < W[h]; k++) {
      const ts = day(back) + h * 36e5 + Math.floor(rnd() * 36e5); if (ts > Date.now()) continue;
      const pool = h < 10 ? [5, 6, 7, 11, 8] : [0, 1, 2, 3, 4, 10, 12, 13, 15, 16, 9], items = [];
      for (let j = 0, n = 1 + Math.floor(rnd() * 3); j < n; j++) {
        const p = s.productos[pool[Math.floor(rnd() * pool.length)]], e = items.find(x => x.producto_id === p.id);
        e ? e.cantidad++ : items.push({ producto_id: p.id, nombre: p.nombre, cantidad: 1, precio: p.precio });
      }
      const x = rnd(), total = items.reduce((a, i) => a + i.cantidad * i.precio, 0);
      vs.push({ id: uuid(), turno_id: t.id, tiquete: '', creado: new Date(ts).toISOString(), mesa: rnd() < .5 ? 'Para llevar' : 'Mesa ' + (1 + Math.floor(rnd() * 4)), metodo: x < .55 ? 'Efectivo' : x < .85 ? 'SINPE Móvil' : 'Tarjeta', total, pagado: total, anulada: false, venta_items: items });
    }
    vs.sort((a, b) => a.creado < b.creado ? -1 : 1).forEach(v => { v.tiquete = DEV.code + '-' + String(++DEV.n).padStart(4, '0'); });
    const g = 4500, ef = vs.filter(v => v.metodo === 'Efectivo').reduce((a, v) => a + v.total, 0);
    if (back) {
      s.cierres.unshift({ ...t, cerrado: new Date(day(back) + 15 * 36e5).toISOString(), esperado: t.apertura + ef - g, contado: t.apertura + ef - g - (back === 2 ? 1500 : 0), total_ventas: vs.reduce((a, v) => a + v.total, 0), num_ventas: vs.length });
    } else {
      s.turno = t; s.ventas = vs;
      s.gastos = [{ id: uuid(), turno_id: t.id, detalle: 'Compra de pan y tortillas', monto: g, creado: new Date(day(0) + 7 * 36e5).toISOString() }];
    }
  }
  saveDev(); s.lastSync = Date.now();
  return s;
}

/* ---------- inicio ---------- */
$('app-name').textContent = CFG.NOMBRE_APP || 'Caja para sodas';
if (DEMO) { $('demo-banner').hidden = false; $('demo-reset').onclick = () => { LS.del('caja:datos:demo'); DEV.n = 0; saveDev(); location.reload(); }; }
if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => { });
boot();
}
