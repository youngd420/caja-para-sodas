/* Caja para sodas: app web.
   Funciona con Supabase (config.js) o en modo demostración sin servidor. */
{
const CFG = window.SODA_CONFIG || {};
const DEMO = !CFG.SUPABASE_URL || new URLSearchParams(location.search).has('demo');
const CATS = ['Platos', 'Desayunos', 'Bocas', 'Bebidas', 'Postres', 'Otros'];
const METODOS = ['Efectivo', 'SINPE Móvil', 'Tarjeta'];

/* ---------- utilidades ---------- */
const $ = id => document.getElementById(id);
const N = x => Number(x) || 0;
const col = n => '₡' + Math.round(N(n)).toLocaleString('es-CR');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const hm = t => { const d = new Date(t); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };
const fecha = t => new Date(t).toLocaleString('es-CR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const tiq = n => String(n).padStart(4, '0');
const toast = m => { const t = $('toast'); t.textContent = m; t.classList.add('on'); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('on'), 2600); };
const MSGS = {
  'Invalid login credentials': 'Correo o contraseña incorrectos.',
  'User already registered': 'Ya existe una cuenta con ese correo. Use Entrar.',
  'Email not confirmed': 'Primero confirme su correo con el enlace que le enviamos.',
  'Failed to fetch': 'Sin conexión a internet. Revise la red e intente de nuevo.'
};
const msg = e => { const m = (e && (e.message || e.error_description)) || String(e); return MSGS[m] || m; };
function ask(title, text, fn) {
  $('asktitle').textContent = title; $('asktext').textContent = text;
  $('askyes').onclick = () => { $('dask').close(); fn(); };
  $('dask').showModal();
}
async function act(btn, fn) {
  if (btn) btn.disabled = true;
  try { return await fn(); } catch (e) { toast(msg(e)); } finally { if (btn) btn.disabled = false; }
}

/* ---------- conexión con Supabase ---------- */
function supaDb() {
  const sb = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_KEY);
  const ok = ({ data, error }) => { if (error) throw error; return data; };
  return {
    async user() { const { data } = await sb.auth.getSession(); return data.session?.user || null; },
    onAuth(fn) { sb.auth.onAuthStateChange(ev => { if (ev === 'SIGNED_OUT') setTimeout(fn, 0); }); },
    async signIn(email, password) { ok(await sb.auth.signInWithPassword({ email, password })); },
    async signUp(email, password) { const d = ok(await sb.auth.signUp({ email, password })); return !!d.session; },
    async signOut() { await sb.auth.signOut(); },
    async negocio(uid) {
      const d = ok(await sb.from('miembros').select('rol, negocios(id, nombre)').eq('user_id', uid).limit(1));
      return d[0] ? { id: d[0].negocios.id, nombre: d[0].negocios.nombre, rol: d[0].rol } : null;
    },
    async crearNegocio(n) { return ok(await sb.rpc('crear_negocio', { p_nombre: n })); },
    async renombrar(nid, n) { ok(await sb.from('negocios').update({ nombre: n }).eq('id', nid)); },
    async productos(nid) { return ok(await sb.from('productos').select('*').eq('negocio_id', nid).eq('activo', true).order('nombre')); },
    async guardarProducto(nid, p) {
      const { id, ...f } = p;
      if (id) ok(await sb.from('productos').update(f).eq('id', id));
      else ok(await sb.from('productos').insert({ ...f, negocio_id: nid }));
    },
    async quitarProducto(id) { ok(await sb.from('productos').update({ activo: false }).eq('id', id)); },
    async ajustar(id, d) { return ok(await sb.rpc('ajustar_existencia', { p_producto: id, p_delta: d })); },
    async turno(nid) { const d = ok(await sb.from('turnos').select('*').eq('negocio_id', nid).is('cerrado', null).limit(1)); return d[0] || null; },
    async abrirTurno(nid, a) { ok(await sb.rpc('abrir_turno', { p_negocio: nid, p_apertura: a })); },
    async ventas(tid) { return ok(await sb.from('ventas').select('*, venta_items(*)').eq('turno_id', tid).order('numero')); },
    async vender(nid, items, m, pagado, mesa) { return ok(await sb.rpc('registrar_venta', { p_negocio: nid, p_items: items, p_metodo: m, p_pagado: pagado, p_mesa: mesa })); },
    async anular(id) { ok(await sb.rpc('anular_venta', { p_venta: id })); },
    async gastos(tid) { return ok(await sb.from('gastos').select('*').eq('turno_id', tid).order('creado')); },
    async agregarGasto(nid, tid, detalle, monto) { ok(await sb.from('gastos').insert({ negocio_id: nid, turno_id: tid, detalle, monto })); },
    async borrarGasto(id) { ok(await sb.from('gastos').delete().eq('id', id)); },
    async cerrar(nid, c) { return ok(await sb.rpc('cerrar_turno', { p_negocio: nid, p_contado: c })); },
    async cierres(nid) { return ok(await sb.from('turnos').select('*').eq('negocio_id', nid).not('cerrado', 'is', null).order('cerrado', { ascending: false }).limit(30)); },
    async miembros(nid) { return ok(await sb.from('miembros').select('*').eq('negocio_id', nid).order('creado')); },
    async agregarCajero(nid, e) { ok(await sb.rpc('agregar_cajero', { p_negocio: nid, p_email: e })); },
    async quitarMiembro(nid, uid) { ok(await sb.from('miembros').delete().eq('negocio_id', nid).eq('user_id', uid)); }
  };
}

/* ---------- modo demostración (mismas reglas, datos en este navegador) ---------- */
function demoDb() {
  const K = 'soda-app-demo-v1';
  const SEED = [['Casado con pollo', 'Platos', 3500, 24, 6], ['Casado con bistec', 'Platos', 3800, 18, 6], ['Casado con pescado', 'Platos', 4200, 10, 4], ['Arroz con pollo', 'Platos', 3200, 15, 5], ['Olla de carne', 'Platos', 3500, 8, 4], ['Gallo pinto con huevo', 'Desayunos', 2200, 30, 8], ['Desayuno tico completo', 'Desayunos', 3000, 20, 6], ['Tortilla con queso', 'Desayunos', 1200, 25, 6], ['Empanada de carne', 'Bocas', 800, 14, 10], ['Empanada de queso', 'Bocas', 800, 4, 10], ['Patacones con frijoles', 'Bocas', 2000, 12, 4], ['Café chorreado', 'Bebidas', 800, 60, 10], ['Fresco natural', 'Bebidas', 1000, 40, 10], ['Refresco 600 ml', 'Bebidas', 1100, 22, 12], ['Agua 600 ml', 'Bebidas', 700, 30, 10], ['Tres leches', 'Postres', 1500, 6, 3], ['Arroz con leche', 'Postres', 1000, 9, 3]];
  function seed() {
    const D = { seq: 100, numero: 0, user: { id: 'u1', email: 'demo@ejemplo.com' }, negocio: { id: 'n1', nombre: 'Soda La Esquina' }, cajeros: [{ user_id: 'u2', email: 'cajera@ejemplo.com', rol: 'cajero' }], productos: [], turnos: [], ventas: [], gastos: [] };
    D.productos = SEED.map((p, i) => ({ id: i + 1, nombre: p[0], categoria: p[1], precio: p[2], existencia: p[3], minimo: p[4], activo: true }));
    let r = 42; const rnd = () => (r = r * 16807 % 2147483647) / 2147483647;
    const day = d => { const x = new Date(); x.setDate(x.getDate() - d); x.setHours(0, 0, 0, 0); return x.getTime(); };
    const W = { 6: 3, 7: 5, 8: 4, 9: 2, 10: 2, 11: 6, 12: 9, 13: 5, 14: 3 };
    for (const back of [2, 1, 0]) {
      const t = { id: D.seq++, apertura: 25000, abierto: new Date(day(back) + 6 * 36e5).toISOString(), cerrado: null };
      D.turnos.push(t);
      for (const h in W) for (let k = 0; k < W[h]; k++) {
        const ts = day(back) + h * 36e5 + Math.floor(rnd() * 36e5); if (ts > Date.now()) continue;
        const pool = h < 10 ? [5, 6, 7, 11, 8] : [0, 1, 2, 3, 4, 10, 12, 13, 15, 16, 9];
        const items = [];
        for (let j = 0, n = 1 + Math.floor(rnd() * 3); j < n; j++) {
          const p = D.productos[pool[Math.floor(rnd() * pool.length)]]; const e = items.find(x => x.producto_id === p.id);
          e ? e.cantidad++ : items.push({ id: D.seq++, producto_id: p.id, nombre: p.nombre, cantidad: 1, precio: p.precio });
        }
        const x = rnd(), total = items.reduce((a, i) => a + i.cantidad * i.precio, 0);
        D.ventas.push({ id: D.seq++, turno_id: t.id, numero: 0, creado: new Date(ts).toISOString(), mesa: rnd() < .5 ? 'Para llevar' : 'Mesa ' + (1 + Math.floor(rnd() * 4)), metodo: x < .55 ? 'Efectivo' : x < .85 ? 'SINPE Móvil' : 'Tarjeta', total, pagado: total, anulada: false, venta_items: items });
      }
      D.gastos.push({ id: D.seq++, turno_id: t.id, detalle: 'Compra de pan y tortillas', monto: 4500, creado: new Date(day(back) + 7 * 36e5).toISOString() });
    }
    D.ventas.sort((a, b) => a.creado < b.creado ? -1 : 1).forEach(v => { v.numero = ++D.numero; });
    D.turnos.slice(0, 2).forEach((t, i) => { const c = closeCalc(D, t); Object.assign(t, c, { cerrado: new Date(day(2 - i) + 15 * 36e5).toISOString(), contado: c.esperado + (i ? 0 : -1500) }); });
    return D;
  }
  function closeCalc(D, t) {
    const vs = D.ventas.filter(v => v.turno_id === t.id && !v.anulada);
    const ef = vs.filter(v => v.metodo === 'Efectivo').reduce((a, v) => a + v.total, 0);
    const g = D.gastos.filter(x => x.turno_id === t.id).reduce((a, x) => a + x.monto, 0);
    return { esperado: t.apertura + ef - g, total_ventas: vs.reduce((a, v) => a + v.total, 0), num_ventas: vs.length };
  }
  let D; try { D = JSON.parse(localStorage.getItem(K)); } catch (e) { }
  if (!D || !D.productos) D = seed();
  const save = () => { try { localStorage.setItem(K, JSON.stringify(D)); } catch (e) { } };
  const fail = m => { throw new Error(m); };
  const prod = id => D.productos.find(x => x.id === id);
  const open = () => D.turnos.find(t => !t.cerrado);
  const copy = x => JSON.parse(JSON.stringify(x));
  return {
    async user() { return D.user; },
    onAuth() { },
    async signIn(email) { D.user = { id: 'u1', email }; save(); },
    async signUp(email) { D.user = { id: 'u1', email }; save(); return true; },
    async signOut() { D.user = null; save(); },
    async negocio() { return D.negocio ? { ...D.negocio, rol: 'dueno' } : null; },
    async crearNegocio(n) { D.negocio = { id: 'n1', nombre: n }; save(); },
    async renombrar(_, n) { D.negocio.nombre = n; save(); },
    async productos() { return copy(D.productos.filter(p => p.activo)); },
    async guardarProducto(_, p) { if (p.id) Object.assign(prod(p.id), p); else D.productos.push({ ...p, id: D.seq++, activo: true }); save(); },
    async quitarProducto(id) { prod(id).activo = false; save(); },
    async ajustar(id, d) { const p = prod(id); p.existencia = Math.max(0, p.existencia + d); save(); return p.existencia; },
    async turno() { return copy(open() || null); },
    async abrirTurno(_, a) { if (open()) fail('La caja ya está abierta'); D.turnos.push({ id: D.seq++, apertura: a, abierto: new Date().toISOString(), cerrado: null }); save(); },
    async ventas(tid) { return copy(D.ventas.filter(v => v.turno_id === tid)); },
    async vender(_, items, m, pagado, mesa) {
      const t = open(); if (!t) fail('La caja está cerrada. Ábrala antes de vender.');
      const need = {}; items.forEach(i => { need[i.producto_id] = (need[i.producto_id] || 0) + i.cantidad; });
      for (const id in need) { const p = prod(+id); if (!p || !p.activo) fail('Producto no encontrado'); if (p.existencia < need[id]) fail(`Solo quedan ${p.existencia} de ${p.nombre}`); }
      const total = items.reduce((a, i) => a + i.cantidad * prod(i.producto_id).precio, 0);
      const pg = m === 'Efectivo' ? (pagado ?? total) : total; if (pg < total) fail('El pago es menor que el total');
      const vi = items.map(i => { const p = prod(i.producto_id); p.existencia -= i.cantidad; return { id: D.seq++, producto_id: p.id, nombre: p.nombre, cantidad: i.cantidad, precio: p.precio }; });
      const v = { id: D.seq++, turno_id: t.id, numero: ++D.numero, creado: new Date().toISOString(), mesa, metodo: m, total, pagado: pg, anulada: false, venta_items: vi };
      D.ventas.push(v); save(); return { id: v.id, numero: v.numero, total, pagado: pg };
    },
    async anular(id) {
      const v = D.ventas.find(x => x.id === id); if (!v) fail('Venta no encontrada'); if (v.anulada) fail('Esa venta ya estaba anulada');
      v.venta_items.forEach(i => { const p = prod(i.producto_id); if (p) p.existencia += i.cantidad; }); v.anulada = true; save();
    },
    async gastos(tid) { return copy(D.gastos.filter(g => g.turno_id === tid)); },
    async agregarGasto(_, tid, detalle, monto) { D.gastos.push({ id: D.seq++, turno_id: tid, detalle, monto, creado: new Date().toISOString() }); save(); },
    async borrarGasto(id) { D.gastos = D.gastos.filter(g => g.id !== id); save(); },
    async cerrar(_, contado) { const t = open(); if (!t) fail('No hay caja abierta'); const c = closeCalc(D, t); Object.assign(t, c, { contado, cerrado: new Date().toISOString() }); save(); return { ...c, contado }; },
    async cierres() { return copy(D.turnos.filter(t => t.cerrado).sort((a, b) => a.cerrado < b.cerrado ? 1 : -1).slice(0, 30)); },
    async miembros() { return [{ user_id: 'u1', email: D.user?.email, rol: 'dueno' }, ...D.cajeros]; },
    async agregarCajero(_, email) { if (D.cajeros.some(c => c.email === email)) return; D.cajeros.push({ user_id: 'c' + D.seq++, email, rol: 'cajero' }); save(); },
    async quitarMiembro(_, uid) { D.cajeros = D.cajeros.filter(c => c.user_id !== uid); save(); },
    reset() { try { localStorage.removeItem(K); } catch (e) { } location.reload(); }
  };
}

/* ---------- estado ---------- */
const db = DEMO ? demoDb() : supaDb();
let user = null, biz = null, prods = [], turno = null, ventas = [], gastos = [];
let cart = [], cat = 'Todos', method = 'Efectivo', lastRec = '';
const P = id => prods.find(p => p.id === id);
const owner = () => biz && biz.rol === 'dueno';
const activas = () => ventas.filter(v => !v.anulada);

function show(id) { for (const s of ['s-auth', 's-onboard', 's-app', 's-load']) $(s).hidden = s !== id; }

async function boot() {
  show('s-load');
  try {
    user = await db.user();
    if (!user) { show('s-auth'); return; }
    biz = await db.negocio(user.id);
    if (!biz) { $('ob-email').textContent = user.email; show('s-onboard'); return; }
    document.body.classList.toggle('cajero', !owner());
    $('biz').textContent = biz.nombre;
    $('who').textContent = (owner() ? 'Dueño' : 'Cajero') + ' · ' + user.email;
    await refresh();
    show('s-app'); route();
  } catch (e) { show('s-auth'); $('a-msg').textContent = msg(e); }
}
async function refresh() {
  [prods, turno] = await Promise.all([db.productos(biz.id), db.turno(biz.id)]);
  prods.forEach(p => { p.precio = N(p.precio); });
  if (turno) {
    [ventas, gastos] = await Promise.all([db.ventas(turno.id), db.gastos(turno.id)]);
    ventas.forEach(v => { v.total = N(v.total); v.pagado = N(v.pagado); });
  } else { ventas = []; gastos = []; }
  cart = cart.filter(x => P(x.id));
}

/* ---------- inicio de sesión ---------- */
let signup = false;
function setMode(s) { signup = s; $('t-login').setAttribute('aria-pressed', !s); $('t-signup').setAttribute('aria-pressed', s); $('a-go').textContent = s ? 'Crear cuenta' : 'Entrar'; $('a-pass').autocomplete = s ? 'new-password' : 'current-password'; $('a-msg').textContent = ''; }
$('t-login').onclick = () => setMode(false);
$('t-signup').onclick = () => setMode(true);
$('auth-form').onsubmit = e => {
  e.preventDefault(); const m = $('a-msg'); m.className = 'msg'; m.textContent = '';
  act($('a-go'), async () => {
    try {
      const em = $('a-email').value.trim(), pw = $('a-pass').value;
      if (signup) {
        const hasSession = await db.signUp(em, pw);
        if (!hasSession) { m.className = 'msg ok'; m.textContent = 'Cuenta creada. Revise su correo y abra el enlace de confirmación; luego entre aquí.'; setMode(false); return; }
      } else await db.signIn(em, pw);
      await boot();
    } catch (err) { m.textContent = msg(err); }
  });
};
$('ob-form').onsubmit = e => {
  e.preventDefault();
  act(e.submitter, async () => {
    try { await db.crearNegocio($('ob-name').value.trim()); await boot(); } catch (err) { $('ob-msg').textContent = msg(err); }
  });
};
$('ob-out').onclick = async () => { await db.signOut(); boot(); };
$('logout').onclick = async () => { await db.signOut(); cart = []; boot(); };
db.onAuth(() => { if (!document.querySelector('#s-load:not([hidden])')) boot(); });

/* ---------- vender ---------- */
function renderSell() {
  $('closed').hidden = !!turno; $('sell').hidden = !turno; $('bar').hidden = !turno;
  if (!turno) return;
  const cats = ['Todos', ...CATS.filter(c => prods.some(p => p.categoria === c))];
  if (!cats.includes(cat)) cat = 'Todos';
  $('chips').innerHTML = cats.map(c => `<button data-c="${esc(c)}" aria-pressed="${c === cat}">${esc(c)}</button>`).join('');
  renderGrid(); renderCart();
}
function renderGrid() {
  const q = $('q').value.trim().toLowerCase();
  const list = prods.filter(p => (cat === 'Todos' || p.categoria === cat) && (!q || p.nombre.toLowerCase().includes(q)));
  $('grid').innerHTML = list.map(p => {
    const inC = cart.find(x => x.id === p.id), left = p.existencia - (inC ? inC.q : 0);
    return `<button class="prod" data-id="${p.id}" ${left <= 0 ? 'disabled' : ''}>${inC ? `<i>${inC.q}</i>` : ''}<b>${esc(p.nombre)}</b><span><span class="num">${col(p.precio)}</span><br><span class="st ${p.existencia <= p.minimo ? 'low' : ''}">${left <= 0 ? 'Agotado' : left + ' disponibles'}</span></span></button>`;
  }).join('') || `<p class="empty">${prods.length ? 'No hay productos con ese nombre.' : 'Aún no hay productos. Agréguelos en Inventario.'}</p>`;
}
const cartTot = () => cart.reduce((a, x) => a + x.q * P(x.id).precio, 0);
function renderCart() {
  const tot = cartTot(), n = cart.reduce((a, x) => a + x.q, 0);
  $('lines').innerHTML = cart.length ? cart.map(x => { const p = P(x.id); return `<div class="ln"><span class="q"><button data-d="-1" data-id="${x.id}" aria-label="Quitar uno">−</button><span>${x.q}</span><button data-d="1" data-id="${x.id}" aria-label="Agregar uno">+</button></span><span class="n">${esc(p.nombre)}</span><span class="p">${col(x.q * p.precio)}</span></div>`; }).join('') : '<p class="empty">Toque un producto para agregarlo.</p>';
  $('total').textContent = col(tot); $('sub').textContent = col(tot / 1.13); $('iva').textContent = col(tot - tot / 1.13);
  $('btotal').textContent = col(tot); $('bcount').textContent = n + (n === 1 ? ' artículo' : ' artículos');
  $('tnum').textContent = activas().length + ' ventas en esta caja';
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
$('op-go').onclick = e => act(e.currentTarget, async () => { await db.abrirTurno(biz.id, N($('op-amt').value)); await refresh(); route(); toast('Caja abierta'); });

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
  if (!cart.length) return; const t = cartTot(); $('dtot').textContent = col(t); $('pay-msg').textContent = '';
  const bills = [...new Set([t, Math.ceil(t / 1000) * 1000, Math.ceil(t / 5000) * 5000, Math.ceil(t / 10000) * 10000, 20000].filter(b => b >= t))].slice(0, 4);
  $('bills').innerHTML = bills.map(b => `<button data-b="${b}">${b === t ? 'Exacto' : col(b)}</button>`).join('');
  $('paid').value = ''; setMethod('Efectivo'); $('dpay').showModal();
};
$('bills').onclick = e => { const b = e.target.closest('button'); if (b) { $('paid').value = b.dataset.b; updChange(); } };
$('paid').oninput = updChange;
$('methods').onclick = e => { const b = e.target.closest('button'); if (b) setMethod(b.dataset.m); };
$('dcancel').onclick = () => $('dpay').close();
$('dok').onclick = e => act(e.currentTarget, async () => {
  const t = cartTot(), raw = $('paid').value, paid = method === 'Efectivo' ? (raw === '' ? t : N(raw)) : t;
  const lines = cart.map(x => ({ p: P(x.id), q: x.q }));
  let r;
  try { r = await db.vender(biz.id, cart.map(x => ({ producto_id: x.id, cantidad: x.q })), method, paid, $('mesa').value); }
  catch (err) { $('pay-msg').textContent = msg(err); await refresh(); renderSell(); return; }
  const W = 32, pad = (a, b) => a + ' '.repeat(Math.max(1, W - a.length - b.length)) + b, tot = N(r.total), pg = N(r.pagado);
  lastRec = [biz.nombre.toUpperCase(), 'Tiquete N.º ' + tiq(r.numero) + '  ' + new Date().toLocaleDateString('es-CR') + ' ' + hm(Date.now()), $('mesa').value, '-'.repeat(W),
    ...lines.map(l => pad((l.q + ' x ' + l.p.nombre).slice(0, W - 10), col(l.q * l.p.precio))), '-'.repeat(W),
    pad('Subtotal', col(tot / 1.13)), pad('IVA 13%', col(tot - tot / 1.13)), pad('TOTAL', col(tot)), pad('Pago: ' + method, col(pg)),
    ...(method === 'Efectivo' ? [pad('Vuelto', col(pg - tot))] : []), '', '¡Pura vida, gracias por su compra!'].join('\n');
  $('rec').textContent = lastRec; $('dpay').close(); $('drec').showModal();
  cart = []; await refresh(); renderSell();
});
$('rnew').onclick = () => $('drec').close();
$('rcopy').onclick = async () => { try { await navigator.clipboard.writeText(lastRec); toast('Tiquete copiado'); } catch (e) { toast('No se pudo copiar'); } };
$('rprint').onclick = () => { $('print-area').textContent = lastRec; try { window.print(); } catch (e) { toast('No se pudo imprimir desde aquí'); } };

/* ---------- inventario ---------- */
function renderInv() {
  const low = prods.filter(p => p.existencia <= p.minimo);
  $('lowmsg').textContent = low.length ? low.length + (low.length === 1 ? ' producto' : ' productos') + ' por reponer' : 'Todo sobre el mínimo';
  $('inv').innerHTML = prods.map(p => {
    const pct = Math.min(100, p.existencia / Math.max(p.minimo * 4, 1) * 100), lo = p.existencia <= p.minimo;
    return `<tr><td><b>${esc(p.nombre)}</b></td><td>${esc(p.categoria)}</td><td class="r">${col(p.precio)}</td><td><span class="meter"><s class="${lo ? 'low' : ''}" style="width:${pct}%"></s></span><b>${p.existencia}</b> <span class="note">mín. ${p.minimo}</span></td><td><span class="tag ${lo ? 'low' : ''}">${p.existencia <= 0 ? 'Agotado' : lo ? 'Reponer' : 'Bien'}</span></td>`
      + (owner() ? `<td><span class="row" style="flex-wrap:nowrap"><button class="mini" data-a="-1" data-id="${p.id}" aria-label="Restar uno">−1</button><button class="mini" data-a="1" data-id="${p.id}">+1</button><button class="mini" data-a="10" data-id="${p.id}">+10</button><button class="mini" data-e="${p.id}">Editar</button></span></td>` : '') + '</tr>';
  }).join('') || '<tr><td colspan="6" class="note">Sin productos todavía.</td></tr>';
}
function editForm(p) {
  $('pf-id').value = p ? p.id : ''; $('fn').value = p ? p.nombre : ''; $('fc').value = p ? p.categoria : 'Platos';
  $('fp').value = p ? p.precio : ''; $('fs').value = p ? p.existencia : 20; $('fm').value = p ? p.minimo : 5;
  $('pf-title').textContent = p ? 'Editar ' + p.nombre : 'Agregar producto'; $('pf-cancel').hidden = !p; $('pf-msg').textContent = '';
  $('pf-cancel').textContent = p ? 'Cancelar' : ''; $('pf-del').hidden = !p;
}
$('fc').innerHTML = CATS.map(c => `<option>${c}</option>`).join('');
const del = document.createElement('button'); del.type = 'button'; del.id = 'pf-del'; del.textContent = 'Quitar del menú'; del.hidden = true;
$('pf-cancel').after(del);
$('inv').onclick = e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.e) { editForm(P(+b.dataset.e)); $('addf').scrollIntoView({ behavior: 'smooth' }); return; }
  act(b, async () => { const p = P(+b.dataset.id); p.existencia = N(await db.ajustar(p.id, +b.dataset.a)); renderInv(); });
};
$('pf-cancel').onclick = () => editForm(null);
$('pf-del').onclick = () => { const p = P(+$('pf-id').value); if (p) ask('¿Quitar ' + p.nombre + ' del menú?', 'Ya no aparecerá para vender. Las ventas anteriores no cambian.', () => act(null, async () => { await db.quitarProducto(p.id); editForm(null); await refresh(); renderInv(); })); };
$('addf').onsubmit = e => {
  e.preventDefault();
  act($('pf-go'), async () => {
    const id = N($('pf-id').value) || null;
    const p = { nombre: $('fn').value.trim(), categoria: $('fc').value, precio: N($('fp').value), existencia: Math.max(0, Math.round(N($('fs').value))), minimo: Math.max(0, Math.round(N($('fm').value))) };
    if (id) p.id = id;
    try { await db.guardarProducto(biz.id, p); } catch (err) { $('pf-msg').textContent = msg(err); return; }
    toast(p.nombre + (id ? ' actualizado' : ' agregado')); editForm(null); await refresh(); renderInv();
  });
};

/* ---------- caja ---------- */
function cashCalc() {
  const by = m => activas().filter(v => v.metodo === m).reduce((a, v) => a + v.total, 0);
  const g = gastos.reduce((a, x) => a + N(x.monto), 0), ap = N(turno?.apertura);
  return { ef: by('Efectivo'), si: by('SINPE Móvil'), ta: by('Tarjeta'), g, ap, exp: ap + by('Efectivo') - g };
}
function renderCash() {
  $('cash-closed').hidden = !!turno; $('cash').hidden = !turno; if (!turno) return;
  const c = cashCalc();
  $('cash-since').textContent = 'Abierta desde ' + fecha(turno.abierto);
  $('sum').innerHTML = [['Fondo de apertura', c.ap], ['Ventas en efectivo', c.ef], ['Gastos pagados de caja', -c.g], ['Efectivo esperado en caja', c.exp, 'total'], ['Ventas por SINPE Móvil', c.si], ['Ventas con tarjeta', c.ta], ['Venta total', c.ef + c.si + c.ta, 'total']]
    .map(r => `<div class="${r[2] || ''}"><span>${r[0]}</span><b>${r[1] < 0 ? '− ' + col(-r[1]) : col(r[1])}</b></div>`).join('');
  $('glist').innerHTML = gastos.length ? gastos.map(x => `<div class="mem"><span>${hm(x.creado)} · ${esc(x.detalle)}</span><span class="row" style="flex:none;align-items:center"><b>${col(x.monto)}</b><button type="button" class="mini" data-g="${x.id}">Quitar</button></span></div>`).join('') : '<p class="note">Sin gastos en esta caja.</p>';
  updDiff();
}
function updDiff() {
  const v = $('cont').value, box = $('diff'); if (!turno) return;
  if (v === '') { box.className = 'change'; box.querySelector('b').textContent = '—'; return; }
  const d = N(v) - cashCalc().exp; box.className = 'change' + (d < 0 ? ' neg' : '');
  box.querySelector('b').textContent = d === 0 ? 'Cuadra exacto' : (d > 0 ? 'Sobran ' : 'Faltan ') + col(Math.abs(d));
}
$('cont').oninput = updDiff;
$('gform').onsubmit = e => {
  e.preventDefault();
  act(e.submitter, async () => { await db.agregarGasto(biz.id, turno.id, $('gd').value.trim(), N($('ga').value)); $('gd').value = ''; $('ga').value = ''; await refresh(); renderCash(); });
};
$('glist').onclick = e => { const b = e.target.closest('[data-g]'); if (b) act(b, async () => { await db.borrarGasto(+b.dataset.g); await refresh(); renderCash(); }); };
$('close').onclick = () => {
  if ($('cont').value === '') { toast('Primero escriba el efectivo contado'); $('cont').focus(); return; }
  const c = cashCalc(), cont = N($('cont').value);
  ask('¿Cerrar la caja?', `Efectivo esperado ${col(c.exp)}, contado ${col(cont)}. Después de cerrar no se pueden registrar más ventas en esta caja.`, () => act($('close'), async () => {
    await db.cerrar(biz.id, cont); $('cont').value = ''; cart = []; await refresh(); location.hash = 'reportes'; route(); toast('Caja cerrada');
  }));
};

/* ---------- reportes ---------- */
async function renderRep() {
  const vs = activas(), tot = vs.reduce((a, v) => a + v.total, 0), n = vs.length;
  $('rep-title').textContent = turno ? 'Caja abierta desde ' + fecha(turno.abierto) : 'No hay caja abierta';
  const cnt = {}; vs.forEach(v => (v.venta_items || []).forEach(i => { const k = i.nombre; cnt[k] = cnt[k] || { q: 0, v: 0 }; cnt[k].q += i.cantidad; cnt[k].v += i.cantidad * N(i.precio); }));
  const top = Object.entries(cnt).sort((a, b) => b[1].v - a[1].v);
  const low = prods.filter(p => p.existencia <= p.minimo).length;
  $('kpis').innerHTML = [['Ventas', col(tot)], ['Tiquetes', n], ['Tiquete promedio', col(n ? tot / n : 0)], ['Más vendido', top[0] ? top[0][0] : '—'], ['Por reponer', low + (low === 1 ? ' producto' : ' productos')]]
    .map(k => `<div class="kpi"><span>${k[0]}</span><b class="num"${k[0] === 'Más vendido' ? ' style="font-size:20px"' : ''}>${esc(k[1])}</b></div>`).join('');
  const hrs = {}; const hs = vs.map(v => new Date(v.creado).getHours());
  for (let h = Math.min(6, ...hs); h <= Math.max(17, ...hs); h++) hrs[h] = 0;
  vs.forEach(v => { hrs[new Date(v.creado).getHours()] += v.total; });
  const mx = Math.max(1, ...Object.values(hrs)), peak = Object.entries(hrs).sort((a, b) => b[1] - a[1])[0];
  $('hh').textContent = n ? 'La hora más fuerte es de ' + peak[0] + ':00 a ' + (+peak[0] + 1) + ':00' : 'Ventas por hora';
  $('hours').innerHTML = Object.entries(hrs).map(([h, v]) => `<div><u class="${h === peak[0] && v ? 'top' : ''}" style="height:${v / mx * 100}%">${v && v === mx ? `<em>${col(v)}</em>` : ''}</u>${h}</div>`).join('');
  const tm = top[0] ? top[0][1].v : 1;
  $('topp').innerHTML = top.slice(0, 7).map(([k, x]) => `<div class="hbar"><span>${esc(k)}</span><s style="width:${x.v / tm * 100}%"></s><b>${col(x.v)}</b></div>`).join('') || '<p class="note">Aún no hay ventas en esta caja.</p>';
  $('slist').innerHTML = [...ventas].reverse().map(v => `<tr class="${v.anulada ? 'void' : ''}"><td>${tiq(v.numero)}</td><td>${hm(v.creado)}</td><td>${esc((v.venta_items || []).map(i => i.cantidad + '× ' + i.nombre).join(', '))}</td><td><span class="tag">${esc(v.metodo)}</span></td><td class="r"><b>${col(v.total)}</b></td><td>${v.anulada ? '<span class="note">Anulada</span>' : `<button class="mini" data-x="${v.id}">Anular</button>`}</td></tr>`).join('') || '<tr><td colspan="6" class="note">Sin ventas en esta caja.</td></tr>';
  try {
    const cs = await db.cierres(biz.id);
    $('clist').innerHTML = cs.map(c => { const d = c.contado == null ? null : N(c.contado) - N(c.esperado); return `<tr><td>${fecha(c.cerrado)}</td><td class="r">${col(c.total_ventas)}</td><td class="r">${N(c.num_ventas)}</td><td class="r">${col(c.esperado)}</td><td class="r">${c.contado == null ? '—' : col(c.contado)}</td><td class="r">${d == null ? '—' : d === 0 ? 'Cuadró' : (d > 0 ? '+' : '−') + col(Math.abs(d))}</td></tr>`; }).join('') || '<tr><td colspan="6" class="note">Todavía no hay cierres.</td></tr>';
  } catch (e) { $('clist').innerHTML = `<tr><td colspan="6" class="note">${esc(msg(e))}</td></tr>`; }
}
$('slist').onclick = e => {
  const b = e.target.closest('[data-x]'); if (!b) return; const v = ventas.find(x => x.id === +b.dataset.x);
  ask('¿Anular el tiquete ' + tiq(v.numero) + '?', 'Se devuelven los productos al inventario y se resta ' + col(v.total) + ' de la caja.', () => act(b, async () => { await db.anular(v.id); await refresh(); renderRep(); toast('Tiquete anulado'); }));
};
$('rep-refresh').onclick = e => act(e.currentTarget, async () => { await refresh(); renderRep(); });

/* ---------- ajustes ---------- */
async function renderAjustes() {
  $('bz-name').value = biz.nombre; $('me-email').textContent = user.email;
  try {
    const ms = await db.miembros(biz.id);
    $('mlist').innerHTML = ms.map(m => `<div class="mem"><span>${esc(m.email || 'Sin correo')}<br><span class="note">${m.rol === 'dueno' ? 'Dueño' : 'Cajero'}</span></span>${m.rol === 'cajero' ? `<button type="button" class="mini" data-u="${esc(m.user_id)}">Quitar</button>` : ''}</div>`).join('');
  } catch (e) { $('mlist').textContent = msg(e); }
}
$('bizf').onsubmit = e => { e.preventDefault(); act(e.submitter, async () => { const n = $('bz-name').value.trim(); await db.renombrar(biz.id, n); biz.nombre = n; $('biz').textContent = n; toast('Nombre guardado'); }); };
$('memf').onsubmit = e => {
  e.preventDefault(); const m = $('mem-msg'); m.className = 'msg'; m.textContent = '';
  act(e.submitter, async () => {
    try { await db.agregarCajero(biz.id, $('mem-email').value.trim()); m.className = 'msg ok'; m.textContent = 'Cajero agregado. Ya puede entrar con su correo.'; $('mem-email').value = ''; renderAjustes(); }
    catch (err) { m.textContent = msg(err); }
  });
};
$('mlist').onclick = e => { const b = e.target.closest('[data-u]'); if (b) ask('¿Quitar este cajero?', 'Ya no podrá entrar a la caja de este negocio.', () => act(b, async () => { await db.quitarMiembro(biz.id, b.dataset.u); renderAjustes(); })); };

/* ---------- navegación ---------- */
const VIEWS = ['vender', 'inventario', 'caja', 'reportes', 'ajustes'];
function route() {
  if ($('s-app').hidden) return;
  let v = location.hash.slice(1); if (!VIEWS.includes(v) || (v === 'ajustes' && !owner())) v = 'vender';
  VIEWS.forEach(x => $('v-' + x).classList.toggle('on', x === v));
  [...$('nav').children].forEach(a => a.toggleAttribute('aria-current', a.getAttribute('href') === '#' + v));
  ({ vender: renderSell, inventario: renderInv, caja: renderCash, reportes: renderRep, ajustes: renderAjustes })[v]();
}
window.addEventListener('hashchange', route);
// El dueño puede dejar Reportes abierto en el celular: se actualiza cada minuto.
setInterval(() => { if (!DEMO && biz && location.hash === '#reportes' && !document.hidden) refresh().then(renderRep).catch(() => { }); }, 60000);

$('app-name').textContent = CFG.NOMBRE_APP || 'Caja para sodas';
if (DEMO) { $('demo-banner').hidden = false; $('demo-reset').onclick = () => db.reset(); }
boot();
}
