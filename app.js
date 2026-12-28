(() => {
const C = window.SHOP_CONFIG;
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const app = $('#app');
document.documentElement.style.setProperty('--c', C.THEME_COLOR || '#0f766e');
if (C.SUPABASE_URL.includes('YOUR-PROJECT')) {
  app.innerHTML = '<div class="card login"><h2>Almost there</h2><p>Put your Supabase URL and anon key in <b>config.js</b>.</p></div>';
  return;
}
// give up after 20 seconds on a very weak connection, so the sale can be saved on the device instead
const db = window.supabase.createClient(C.SUPABASE_URL, C.SUPABASE_ANON_KEY, {global: {fetch: (u, o = {}) => fetch(u, {...o, signal: o.signal || AbortSignal.timeout?.(20000)})}});
let me = null, shop = {}, products = [], cart = [], saleId = null;

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const money = n => `${esc(shop.currency)} ${Number(n || 0).toLocaleString('en-GB', {minimumFractionDigits: 2, maximumFractionDigits: 2})}`;
const today = () => new Intl.DateTimeFormat('en-CA', {timeZone: shop.timezone || 'Africa/Accra'}).format(new Date());
const daysTo = d => Math.round((new Date(d) - new Date(today())) / 864e5);
const when = t => new Date(t).toLocaleString('en-GB', {timeZone: shop.timezone, dateStyle: 'medium', timeStyle: 'short'});
const owner = () => me.role === 'owner';
const newId = () => crypto.randomUUID();

let timer;
function toast(msg, bad) {
  const t = $('#toast');
  t.textContent = msg; t.className = bad ? 'err' : ''; t.style.display = 'block';
  clearTimeout(timer); timer = setTimeout(() => t.style.display = 'none', 4000);
}
// every database call goes through here so errors are always shown
async function q(promise) {
  const {data, error} = await promise;
  if (error) { toast(error.message, true); throw error; }
  return data;
}
async function loadProducts() {
  const r = await cached('products', () => db.rpc('stock_list'));
  stale = r.old;
  const waiting = {}; // sold on this device but not yet in the database
  for (const s of queue()) for (const i of s.args.p_items) waiting[i.product_id] = (waiting[i.product_id] || 0) + i.qty;
  products = r.data.map(p => ({...p, stock: stale && p.next_expiry && p.next_expiry <= today() ? 0 : Math.max(0, p.stock - (waiting[p.id] || 0))}));
  if (!stale) products.forEach(p => { if (p.image) new Image().src = p.image; }); // keep pictures for offline
}

/* ---------- offline ---------- */
const load = (k, d) => { try { return JSON.parse(localStorage.getItem('pt-' + k)) ?? d; } catch { return d; } };
const save = (k, v) => { try { localStorage.setItem('pt-' + k, JSON.stringify(v)); return true; } catch { return false; } };
const netError = e => !navigator.onLine || /failed to fetch|networkerror|load failed|abort|timed? ?out|retryable/i.test(`${e?.name} ${e?.message}`);
let stale = false; // true when the product list on screen is the saved copy
const queue = () => load('queue', []);
const code = id => 'OFF-' + id.slice(0, 6).toUpperCase();
// online: fetch and keep a copy. offline: use the copy.
async function cached(key, request) {
  if (navigator.onLine) {
    const {data, error} = await request();
    if (!error) { save(key, data); return {data, old: false}; }
    if (!netError(error)) { toast(error.message, true); throw error; }
  }
  const data = load(key, null);
  if (data === null) throw new Error('Nothing saved on this device yet');
  return {data, old: true};
}
function badge() {
  const b = $('#net'); if (!b) return;
  const n = queue().length;
  b.hidden = navigator.onLine && !n;
  b.textContent = (navigator.onLine ? '' : '● Offline ') + (n ? `⏳ ${n} to send` : '');
}
let syncing = false;
async function sync() {
  if (syncing || !me || !navigator.onLine || !queue().some(s => s.user === me.id)) return;
  syncing = true; let sent = 0;
  try {
    for (const s of queue().filter(s => s.user === me.id)) {
      const {error} = await db.rpc('make_sale', s.args); // same sale id every time: never recorded twice
      if (error && netError(error)) break;
      // remove only after the database confirms it; a refused sale stays, with the reason
      save('queue', error ? queue().map(x => x.args.p_id === s.args.p_id ? {...x, error: error.message} : x) : queue().filter(x => x.args.p_id !== s.args.p_id));
      if (!error) sent++;
    }
  } finally { syncing = false; badge(); }
  if (sent) { toast(`${sent} offline sale${sent > 1 ? 's' : ''} sent ✓`); if (location.hash === '#pending') route(); }
}

// Grid (with pictures) or List: each device remembers its choice.
let view = 'grid';
try { view = localStorage.getItem('view') || 'grid'; } catch {}
const toggle = () => `<span class="toggle">${['grid', 'list'].map(v => `<button type="button" data-view="${v}" class="${view === v ? '' : 'sec'}">${v === 'grid' ? '▦ Grid' : '☰ List'}</button>`).join('')}</span>`;
function onToggle(el, redraw) {
  $('.toggle', el).onclick = e => {
    const v = e.target.dataset.view; if (!v) return;
    view = v; try { localStorage.setItem('view', v); } catch {}
    $$('[data-view]', el).forEach(b => b.className = b.dataset.view === v ? '' : 'sec');
    redraw();
  };
}
const pic = p => p.image ? `<img class="pic" src="${esc(p.image)}" alt="" loading="lazy">` : '<span class="pic">💊</span>';
// shrink phone photos before uploading, so pages stay fast and storage stays small
async function uploadPicture(file) {
  let img;
  try { img = await createImageBitmap(file); } catch { toast('Could not read that picture. Use a JPG or PNG.', true); throw new Error('bad image'); }
  const k = Math.min(1, 480 / Math.max(img.width, img.height));
  const c = Object.assign(document.createElement('canvas'), {width: Math.round(img.width * k), height: Math.round(img.height * k)});
  const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height);
  const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.8));
  const name = newId() + '.jpg', bucket = db.storage.from('product-images');
  await q(bucket.upload(name, blob, {contentType: 'image/jpeg', cacheControl: '31536000'}));
  return bucket.getPublicUrl(name).data.publicUrl;
}

// Pop-up form. fields: [name, label, type, value, extra]
function form(title, fields, onSave) {
  const d = document.createElement('dialog');
  d.innerHTML = `<form><h3>${esc(title)}</h3>${fields.map(([n, l, t = 'text', v = '', x = '']) =>
    t === 'select' ? `<label>${l}<select name="${n}">${x.map(([val, text]) => `<option value="${esc(val)}" ${String(val) === String(v) ? 'selected' : ''}>${esc(text)}</option>`).join('')}</select></label>` :
    t === 'checkbox' ? `<label class="chk"><input type="checkbox" name="${n}" ${v ? 'checked' : ''}>${l}</label>` :
    t === 'file' ? `<label>${l}<input name="${n}" type="file" accept="image/*"></label>` :
    `<label>${l}<input name="${n}" type="${t}" value="${esc(v)}" ${x}></label>`).join('')}
    <div class="row"><button>Save</button><button type="button" class="sec" data-x>Cancel</button></div></form>`;
  document.body.append(d); d.showModal();
  const close = () => d.remove();
  $('[data-x]', d).onclick = close; d.addEventListener('cancel', close);
  $('form', d).onsubmit = async e => {
    e.preventDefault();
    const out = {};
    for (const [n, , t] of fields) { const el = e.target.elements[n]; out[n] = t === 'checkbox' ? el.checked : t === 'file' ? el.files[0] : el.value.trim(); }
    const btn = $('button', d); btn.disabled = true;
    try { await onSave(out); close(); toast('Saved'); route(); } catch { btn.disabled = false; }
  };
}
const table = (heads, rows, empty = 'Nothing here yet.') => rows.length ?
  `<div class="tbl"><table><tr>${heads.map(h => `<th class="${h[0] === '>' ? 'n' : ''}">${h.replace('>', '')}</th>`).join('')}</tr>${rows.join('')}</table></div>` :
  `<div class="card">${empty}</div>`;

function csv(name, rows) {
  const cell = v => { let s = String(v ?? ''); if (/^[=+\-@]/.test(s) && isNaN(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };
  download(name, rows.map(r => r.map(cell).join(',')).join('\n'), 'text/csv');
}
function download(name, text, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], {type})); a.download = name; a.click();
}
function parseCsv(text) {
  const rows = [[]]; let cur = '', quoted = false;
  text = text.replace(/^\uFEFF/, '').replace(/\r/g, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c === '"' && text[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') quoted = false; else cur += c; }
    else if (c === '"') quoted = true;
    else if (c === ',') { rows.at(-1).push(cur); cur = ''; }
    else if (c === '\n') { rows.at(-1).push(cur); cur = ''; rows.push([]); }
    else cur += c;
  }
  rows.at(-1).push(cur);
  const [head, ...body] = rows.filter(r => r.some(v => v.trim()));
  return body.map(r => Object.fromEntries(head.map((h, i) => [h.trim().toLowerCase(), (r[i] || '').trim()])));
}

function printReceipt(s) {
  $('#print').innerHTML = `<h3>${esc(shop.shop_name)}</h3><p>${esc(shop.address)}<br>${esc(shop.phone)}</p>
  <p>Receipt #${s.receipt_no || code(s.id)}${s.offline && s.receipt_no ? ` (${code(s.id)})` : ''} · ${when(s.sold_at)}<br>Served by ${esc(s.cashier)}${s.voided_at ? '<br><b>CANCELLED</b>' : ''}</p>
  <table style="width:100%">${s.items.map(i => `<tr><td>${i.qty} × ${esc(i.name)}</td><td class="n">${money(i.qty * i.price)}</td></tr>`).join('')}
  ${+s.discount ? `<tr><td>Discount</td><td class="n">-${money(s.discount)}</td></tr>` : ''}
  <tr><td><b>TOTAL</b></td><td class="n"><b>${money(s.total)}</b></td></tr>
  <tr><td>Received (${s.method})</td><td class="n">${money(s.tendered)}</td></tr>
  ${s.method === 'credit' ? `<tr><td>Owing (${esc(s.customer)})</td><td class="n">${money(s.total - s.paid)}</td></tr>` :
    `<tr><td>Change</td><td class="n">${money(s.tendered - s.total)}</td></tr>`}</table><p>${esc(shop.receipt_footer)}</p>`;
  window.print();
}

/* ---------- pages ---------- */
const pages = {
async home(el) {
  await loadProducts();
  const t = today();
  const live = products.filter(p => p.active);
  const low = live.filter(p => p.stock <= p.reorder_level);
  const expired = live.filter(p => p.expired > 0);
  const soon = live.filter(p => p.next_expiry && daysTo(p.next_expiry) <= shop.expiry_warn_days);
  let stats = '';
  if (owner() && navigator.onLine && !stale) {
    const r = await q(db.rpc('report', {p_from: t, p_to: t}));
    const owed = (await q(db.from('customers').select('balance'))).reduce((a, c) => a + +c.balance, 0);
    stats = [['Sales today', money(r.sales)], ['Receipts today', r.count], ['Gross profit today', money(r.sales - r.cost)], ['Customers owe you', money(owed)]]
      .map(([l, v]) => `<div class="card stat"><span>${l}</span><b>${v}</b></div>`).join('');
  }
  const list = (title, items, f) => `<h3>${title} (${items.length})</h3>` + table(['Product', '>Detail'],
    items.map(p => `<tr><td>${esc(p.name)}</td><td class="n">${f(p)}</td></tr>`), 'All good ✓');
  el.innerHTML = `<h2>Hello, ${esc(me.full_name)} 👋</h2><div class="grid">${stats}</div>
   ${list('⚠️ Expired — remove from shelf', expired, p => `<span class="tag red">${p.expired} ${esc(p.unit)}</span>`)}
   ${list('⏳ Expiring soon', soon, p => `${p.next_expiry} <span class="tag amb">${daysTo(p.next_expiry)} days</span>`)}
   ${list('📉 Low stock', low, p => `${p.stock} ${esc(p.unit)} left`)}`;
},

async sell(el) {
  await loadProducts();
  const {data: customers} = await cached('customers', () => db.from('customers').select('id,name,phone').order('name'));
  cart = cart.filter(c => products.some(p => p.id === c.id && p.active));
  const canDisc = owner() || shop.allow_staff_discount;
  el.innerHTML = `<div class="pos"><section>
    <div class="row"><input id="find" class="grow" placeholder="🔍 Search name / generic, or scan barcode" autocomplete="off">${toggle()}</div>
    <div id="items"></div></section>
   <section class="card"><h3 style="margin-top:0">🛒 Cart</h3><div id="lines"></div>
    <div class="total"><span>Total</span><span id="tot"></span></div>
    <div class="row"><label class="grow">Payment<select id="method"><option value="cash">Cash</option><option value="momo">Mobile Money</option><option value="card">Card</option><option value="credit">Credit (pay later)</option></select></label>
    ${canDisc ? '<label class="grow">Discount<input id="disc" type="number" min="0" step="0.01"></label>' : ''}</div>
    <div class="row" id="custRow" hidden><label class="grow">Customer<select id="cust"><option value="">Choose…</option>${customers.map(c => `<option value="${c.id}">${esc(c.name)} ${esc(c.phone)}</option>`).join('')}</select></label>
      <button type="button" class="sec" id="addCust">+ New</button></div>
    <label><span id="paidLbl">Amount received (blank = exact)</span><input id="paid" type="number" min="0" step="0.01"></label>
    <p id="change"></p>
    <label class="chk" id="rxRow" hidden><input type="checkbox" id="rx">I have checked the prescription</label>
    <button id="pay" style="width:100%;margin-top:10px">Complete sale</button></section></div>`;
  const find = $('#find');
  const total = () => cart.reduce((a, c) => a + Math.round(c.price * 100) * c.qty, 0) / 100 - (+$('#disc')?.value || 0);
  const sum = () => {
    const credit = $('#method').value === 'credit', paid = $('#paid').value, t = total();
    $('#tot').innerHTML = money(t);
    $('#custRow').hidden = !credit;
    $('#paidLbl').textContent = credit ? 'Part payment now, in cash (blank = nothing)' : 'Amount received (blank = exact)';
    $('#change').innerHTML = credit ? `Will owe: <b>${money(t - (+paid || 0))}</b>` : paid !== '' ? `Change: <b>${money(paid - t)}</b>` : '';
    $('#rxRow').hidden = !cart.some(c => c.rx);
  };
  const drawCart = () => {
    saleId = null; // cart changed: this is a new sale
    $('#lines').innerHTML = cart.map((c, i) => `<div class="line"><div><b>${esc(c.name)}</b><br><small>${money(c.price)}</small></div>
      <input type="number" min="1" max="${c.max}" value="${c.qty}" data-i="${i}" aria-label="Quantity"><button class="bad" data-del="${i}" aria-label="Remove">✕</button></div>`).join('') || '<p>Tap a product to add it.</p>';
    sum();
  };
  const add = p => {
    const c = cart.find(c => c.id === p.id);
    if ((c?.qty || 0) >= p.stock) return toast(`Only ${p.stock} of ${p.name} in stock`, true);
    if (c) c.qty++; else cart.push({id: p.id, name: p.name, price: +p.price, qty: 1, max: p.stock, rx: p.prescription_only});
    drawCart();
  };
  const matches = () => { const s = find.value.toLowerCase().trim();
    return products.filter(p => p.active && (!s || p.name.toLowerCase().includes(s) || (p.generic_name || '').toLowerCase().includes(s) || p.barcode === find.value.trim())).slice(0, 40); };
  const drawItems = () => { $('#items').className = view === 'grid' ? 'items' : 'items as-list';
    $('#items').innerHTML = matches().map(p => `<button class="item" data-p="${p.id}" ${p.stock ? '' : 'disabled'}>${view === 'grid' ? pic(p) : ''}
    <b>${esc(p.name)}</b><small>${esc(p.generic_name)}</small><br>${money(p.price)}<br><small>${p.stock} ${esc(p.unit)}</small>${p.prescription_only ? '<span class="tag amb">Rx</span>' : ''}</button>`).join('') || '<p>No product found.</p>'; };
  onToggle(el, drawItems);
  find.oninput = drawItems;
  find.onkeydown = e => { // barcode scanners type the code then press Enter
    if (e.key !== 'Enter') return;
    const m = matches(), hit = m.find(p => p.barcode === find.value.trim()) || (m.length === 1 ? m[0] : null);
    if (hit) { add(hit); find.value = ''; drawItems(); }
  };
  $('#items').onclick = e => { const b = e.target.closest('[data-p]'); if (b) add(products.find(p => p.id == b.dataset.p)); };
  $('#lines').onchange = e => { const c = cart[e.target.dataset.i]; c.qty = Math.min(c.max, Math.max(1, parseInt(e.target.value) || 1)); drawCart(); };
  $('#lines').onclick = e => { if (e.target.dataset.del !== undefined) { cart.splice(e.target.dataset.del, 1); drawCart(); } };
  $('#method').onchange = $('#paid').oninput = () => { saleId = null; sum(); };
  if ($('#disc')) $('#disc').oninput = () => { saleId = null; sum(); };
  $('#addCust').onclick = () => form('New customer', [['name', 'Name', 'text', '', 'required'], ['phone', 'Phone', 'tel']],
    async v => { await q(db.from('customers').insert(v)); });
  $('#pay').onclick = async e => {
    if (!cart.length) return toast('The cart is empty', true);
    const method = $('#method').value, paid = $('#paid').value;
    e.target.disabled = true;
    saleId ||= newId(); // same id on retry, so a bad network cannot record the sale twice
    const tot = +total().toFixed(2), discount = +$('#disc')?.value || 0;
    const tendered = paid !== '' ? +paid : method === 'credit' ? 0 : tot;
    const customer = method === 'credit' ? +$('#cust').value || null : null;
    const stop = m => { toast(m, true); e.target.disabled = false; };
    // the database checks these too; checking here matters when there is no internet
    if (cart.some(c => c.rx) && !$('#rx').checked) return stop('Check the prescription and tick the box');
    if (tot < 0 || tendered < 0 || discount < 0) return stop('Check the amounts');
    if (method === 'credit' && !customer) return stop('Choose a customer for a credit sale');
    if (method === 'credit' ? tendered >= tot : tendered < tot) return stop(method === 'credit' ? 'Fully paid: choose cash, MoMo or card' : 'Amount received is less than the total');
    const args = {p_id: saleId, p_items: cart.map(c => ({product_id: c.id, qty: c.qty})), p_method: method, p_tendered: tendered, p_discount: discount, p_customer: customer, p_rx: $('#rx').checked};
    try {
      let s;
      if (navigator.onLine) {
        const {data, error} = await db.rpc('make_sale', args);
        if (error && !netError(error)) return stop(error.message);
        s = data;
      }
      if (!s) { // no internet: keep the sale on this device
        const at = new Date().toISOString(), paidNow = method === 'credit' ? tendered : tot;
        s = {id: saleId, offline: true, sold_at: at, cashier: me.full_name, method, discount, total: tot, tendered, paid: paidNow,
          customer: customers.find(c => c.id === customer)?.name, items: cart.map(c => ({name: c.name, qty: c.qty, price: c.price}))};
        const entry = {user: me.id, args: {...args, p_sold_at: at}, receipt: s};
        if (!save('queue', [...queue().filter(x => x.args.p_id !== saleId), entry])) return stop('This device could not save the sale. Write it down!');
        badge();
      }
      cart = []; saleId = null;
      await route();
      const d = document.createElement('dialog');
      d.innerHTML = `<h3>✅ Sale ${s.receipt_no ? '#' + s.receipt_no : code(s.id)} saved</h3>${s.receipt_no ? '' : '<p>📴 Kept on this device. It will be sent when the internet returns.</p>'}<p>Total ${money(s.total)}${s.method === 'credit' ? '' : `<br>Change <b>${money(s.tendered - s.total)}</b>`}</p>
        <div class="row"><button data-p>🖨️ Print receipt</button><button class="sec" data-x>Next sale</button></div>`;
      document.body.append(d); d.showModal();
      $('[data-p]', d).onclick = () => printReceipt(s);
      $('[data-x]', d).onclick = () => d.remove();
      d.addEventListener('cancel', () => d.remove());
    } catch { e.target.disabled = false; }
  };
  drawItems(); drawCart(); find.focus();
},

async products(el) {
  await loadProducts();
  el.innerHTML = `<h2>💊 Products & stock</h2><div class="row"><input id="find" class="grow" placeholder="Search…">${toggle()}
    ${owner() && !stale ? '<button id="add">+ Product</button><button class="sec" id="imp">Import CSV</button><button class="sec" id="tpl">CSV sample</button><input type="file" id="file" accept=".csv" hidden>' : ''}</div><div id="list"></div>`;
  const draw = () => {
    const s = $('#find').value.toLowerCase();
    const found = products.filter(p => (p.name + p.generic_name + p.category).toLowerCase().includes(s));
    const name = p => `<b>${esc(p.name)}</b>${p.prescription_only ? '<span class="tag amb">Rx</span>' : ''}${p.active ? '' : '<span class="tag">hidden</span>'}<br><small>${esc(p.generic_name)} ${esc(p.category)}</small>`;
    const stock = p => `${p.stock}${p.stock <= p.reorder_level ? '<span class="tag red">low</span>' : ''}${p.expired ? `<span class="tag red">${p.expired} expired</span>` : ''}`;
    const buttons = p => owner() && !stale ? `<button data-recv="${p.id}">+ Stock</button> <button class="sec" data-batch="${p.id}">Batches</button> <button class="sec" data-edit="${p.id}">Edit</button>` : '';
    $('#list').innerHTML = view === 'grid' && found.length ? `<div class="items">${found.map(p => `<div class="card prod">${pic(p)}<div>${name(p)}</div>
        <div>${money(p.price)} · ${stock(p)}</div><small>Expiry: ${p.next_expiry || '—'}</small><div>${buttons(p)}</div></div>`).join('')}</div>` :
      table(['Product', '>Price', '>Stock', 'Next expiry', ''], found.map(p =>
        `<tr><td>${name(p)}</td><td class="n">${money(p.price)}</td><td class="n">${stock(p)}</td><td>${p.next_expiry || '—'}</td><td class="n">${buttons(p)}</td></tr>`));
  };
  const edit = p => form(p ? 'Edit product' : 'New product', [
    ['name', 'Name e.g. Paracetamol 500mg (strip)', 'text', p?.name, 'required'], ['generic_name', 'Generic name', 'text', p?.generic_name],
    ['category', 'Category', 'text', p?.category], ['unit', 'Unit you sell (strip, bottle…)', 'text', p?.unit || 'pack', 'required'],
    ['barcode', 'Barcode (optional)', 'text', p?.barcode], ['photo', 'Picture (take a photo or choose one)', 'file'],
    ...(p?.image ? [['nopic', 'Remove the picture', 'checkbox']] : []), ['price', 'Selling price', 'number', p?.price, 'required min="0" step="0.01"'],
    ['reorder_level', 'Warn when stock reaches', 'number', p?.reorder_level ?? 10, 'required min="0"'],
    ['prescription_only', 'Prescription only', 'checkbox', p?.prescription_only], ['active', 'Show at the till', 'checkbox', p ? p.active : true]],
    async ({photo, nopic, ...v}) => {
      v.barcode ||= null;
      if (photo) v.image = await uploadPicture(photo); else if (nopic) v.image = '';
      await q(p ? db.from('products').update(v).eq('id', p.id) : db.from('products').insert(v));
      if (p?.image && 'image' in v) db.storage.from('product-images').remove([p.image.split('/').pop()]).then(() => {}, () => {});
    });
  onToggle(el, draw);
  $('#find').oninput = draw;
  if (owner() && !stale) {
    $('#add').onclick = () => edit();
    $('#tpl').onclick = () => csv('products-sample.csv', [['name','generic_name','category','unit','barcode','price','reorder_level','prescription_only','qty','cost','expiry'],
      ['Paracetamol 500mg','Paracetamol','Pain relief','strip','','3.00','20','no','100','1.80','2028-06-30']]);
    $('#imp').onclick = () => $('#file').click();
    $('#file').onchange = async e => {
      const rows = parseCsv(await e.target.files[0].text()); e.target.value = '';
      if (!rows.length || !rows[0].name) return toast('CSV needs a header row like the sample', true);
      const bad = rows.find(r => r.expiry && !/^\d{4}-\d{2}-\d{2}$/.test(r.expiry));
      if (bad) return toast(`${bad.name}: write expiry as YYYY-MM-DD, e.g. 2028-06-30`, true);
      if (!confirm(`Add ${rows.length} products?`)) return;
      const n = await q(db.rpc('import_products', {p_rows: rows})); toast(`${n} products added`); route();
    };
    $('#list').onclick = async e => {
      const {recv, batch, edit: ed} = e.target.dataset;
      const p = products.find(p => p.id == (recv || batch || ed));
      if (!p) return;
      if (ed) edit(p);
      if (recv) form('Receive stock: ' + p.name, [['qty', `Quantity (${esc(p.unit)})`, 'number', '', 'required min="1"'], ['cost', 'Cost price of ONE', 'number', '', 'required min="0" step="0.01"'],
        ['expiry', 'Expiry date (leave blank only if it never expires)', 'date'], ['batch', 'Batch number'], ['supplier', 'Supplier']],
        async v => { await q(db.rpc('receive_stock', {p_product: p.id, p_qty: +v.qty, p_cost: +v.cost, p_expiry: v.expiry || null, p_batch: v.batch, p_supplier: v.supplier})); });
      if (batch) {
        const bs = await q(db.from('batches').select('*').eq('product_id', p.id).gt('qty', 0).order('expiry'));
        if (!bs.length) return toast('No stock left for this product');
        form('Correct stock: ' + p.name, [['batch', 'Batch', 'select', bs[0].id, bs.map(b => [b.id, `${b.batch_no || 'no batch no.'} · exp ${b.expiry || '—'} · ${b.qty} left`])],
          ['change', 'Change (e.g. -5 to remove)', 'number', '', 'required'], ['reason', 'Reason (expired, damaged, count…)', 'text', '', 'required']],
          async v => { await q(db.rpc('adjust_stock', {p_batch: +v.batch, p_change: +v.change, p_reason: v.reason})); });
      }
    };
  }
  draw();
},

async sales(el) {
  const rows = await q(db.from('sales').select('*').order('sold_at', {ascending: false}).limit(100));
  el.innerHTML = `<h2>🧾 ${owner() ? 'Recent sales' : 'My sales'}</h2>` + table(['#', 'Time', 'Paid by', '>Total', ''], rows.map(s =>
    `<tr><td>${s.receipt_no}${s.offline ? `<br><small>${code(s.id)}</small>` : ''}</td><td>${when(s.sold_at)}</td><td>${s.method}${s.voided_at ? `<span class="tag red">cancelled: ${esc(s.void_reason)}</span>` : ''}</td>
     <td class="n">${money(s.total)}</td><td class="n"><button class="sec" data-r="${s.id}">Receipt</button>${owner() && !s.voided_at ? ` <button class="bad" data-v="${s.id}">Cancel</button>` : ''}</td></tr>`), 'No sales yet.');
  el.onclick = async e => {
    const {r, v} = e.target.dataset;
    if (r) printReceipt(await q(db.rpc('receipt', {p_sale: r})));
    if (v) form('Cancel sale (stock goes back)', [['reason', 'Reason', 'text', '', 'required']],
      async f => { await q(db.rpc('void_sale', {p_sale: v, p_reason: f.reason})); });
  };
},

async pending(el) {
  const rows = queue();
  el.innerHTML = `<h2>⏳ Sales waiting to be sent</h2><div class="row"><button id="send">Send now</button></div>` + table(['Sale', 'Time', '>Total', ''], rows.map(s =>
    `<tr><td>${code(s.args.p_id)}<br><small>${esc(s.receipt.cashier)}</small>${s.error ? `<br><span class="tag red">${esc(s.error)}</span>` : ''}</td><td>${when(s.receipt.sold_at)}</td><td class="n">${money(s.receipt.total)}</td>
     <td class="n"><button class="sec" data-r="${s.args.p_id}">Receipt</button>${owner() && s.error ? ` <button class="bad" data-x="${s.args.p_id}">Discard</button>` : ''}</td></tr>`), 'Nothing waiting. Every sale on this device has been sent ✓');
  $('#send').onclick = async () => {
    if (!navigator.onLine) return toast('Still no internet', true);
    if (rows.some(s => s.user !== me.id)) toast('Sales made by other staff are sent when they sign in here');
    await sync(); route();
  };
  el.onclick = e => {
    const {r, x} = e.target.dataset;
    if (r) printReceipt(rows.find(s => s.args.p_id === r).receipt);
    if (x && confirm('Delete this sale for good? Write down the details first. It will NOT be in your reports.')) { save('queue', queue().filter(s => s.args.p_id !== x)); badge(); route(); }
  };
},

async customers(el) {
  const rows = await q(db.from('customers').select('*').order('balance', {ascending: false}));
  el.innerHTML = `<h2>👥 Customers & debts</h2><div class="row"><button id="add">+ Customer</button></div>` + table(['Name', 'Phone', '>Owes', ''], rows.map(c =>
    `<tr><td>${esc(c.name)}</td><td>${esc(c.phone)}</td><td class="n">${c.balance < 0 ? `<span class="tag amb">you owe them ${money(-c.balance)}</span>` : money(c.balance)}</td><td class="n">${c.balance > 0 ? `<button data-pay="${c.id}">Receive payment</button>` : ''}</td></tr>`));
  $('#add').onclick = () => form('New customer', [['name', 'Name', 'text', '', 'required'], ['phone', 'Phone', 'tel']], async v => { await q(db.from('customers').insert(v)); });
  el.onclick = e => {
    const c = rows.find(c => c.id == e.target.dataset.pay);
    if (c) form(`${c.name} owes ${shop.currency} ${(+c.balance).toFixed(2)}`, [['amount', 'Amount paid', 'number', '', `required min="0.01" max="${c.balance}" step="0.01"`],
      ['method', 'Paid by', 'select', 'cash', [['cash', 'Cash'], ['momo', 'Mobile Money'], ['card', 'Card']]]],
      async v => { await q(db.rpc('pay_debt', {p_customer: c.id, p_amount: +v.amount, p_method: v.method})); });
  };
},

async reports(el) {
  const t = today();
  el.innerHTML = `<h2>📊 Reports</h2><div class="row"><label>From<input type="date" id="from" value="${t.slice(0, 8)}01"></label><label>To<input type="date" id="to" value="${t}"></label>
    <button class="sec" id="exp">+ Expense</button><button class="sec" id="dl">Export CSV</button></div><div id="out"></div>`;
  let r;
  const draw = async () => {
    const p_from = $('#from').value, p_to = $('#to').value;
    r = await q(db.rpc('report', {p_from, p_to}));
    const ex = await q(db.from('expenses').select('*').gte('spent_on', p_from).lte('spent_on', p_to).order('spent_on', {ascending: false}));
    const max = Math.max(1, ...r.daily.map(d => +d.total));
    $('#out').innerHTML = `<div class="grid">${[['Sales', money(r.sales)], ['Receipts', r.count], ['Cost of goods', money(r.cost)], ['Expenses', money(r.expenses)],
      ['Profit after expenses', money(r.sales - r.cost - r.expenses)], ['Sold on credit', money(r.new_credit)]].map(([l, v]) => `<div class="card stat"><span>${l}</span><b>${v}</b></div>`).join('')}</div>
     <h3>Money received (for cashing up)</h3><div class="grid">${['cash','momo','card'].map(m => `<div class="card stat"><span>${m.toUpperCase()}</span><b>${money(r.received[m])}</b></div>`).join('')}</div>
     <h3>Sales by day</h3>${table(['Day', 'Chart', '>Sales'], r.daily.map(d => `<tr><td>${d.d}</td><td style="width:60%"><div class="bar" style="width:${d.total / max * 100}%"></div></td><td class="n">${money(d.total)}</td></tr>`), 'No sales in this period.')}
     <h3>Top products</h3>${table(['Product', '>Sold', '>Amount'], r.top.map(x => `<tr><td>${esc(x.name)}</td><td class="n">${x.qty}</td><td class="n">${money(x.amount)}</td></tr>`))}
     <h3>Expenses</h3>${table(['Date', 'What', '>Amount', ''], ex.map(x => `<tr><td>${x.spent_on}</td><td>${esc(x.description)}</td><td class="n">${money(x.amount)}</td><td class="n"><button class="bad" data-del="${x.id}">✕</button></td></tr>`), 'No expenses recorded.')}`;
  };
  $('#from').onchange = $('#to').onchange = draw;
  $('#out').onclick = async e => { const id = e.target.dataset.del; if (id && confirm('Delete this expense?')) { await q(db.from('expenses').delete().eq('id', id)); draw(); } };
  $('#exp').onclick = () => form('Add expense', [['description', 'What was it for?', 'text', '', 'required'], ['amount', 'Amount', 'number', '', 'required min="0.01" step="0.01"'], ['spent_on', 'Date', 'date', t, 'required']],
    async v => { await q(db.from('expenses').insert(v)); });
  $('#dl').onclick = () => csv(`report-${$('#from').value}-${$('#to').value}.csv`, [['Sales', r.sales], ['Receipts', r.count], ['Cost', r.cost], ['Expenses', r.expenses], [], ['Day', 'Sales'], ...r.daily.map(d => [d.d, d.total]), [], ['Product', 'Qty', 'Amount'], ...r.top.map(x => [x.name, x.qty, x.amount])]);
  await draw();
},

async staff(el) {
  const rows = await q(db.from('profiles').select('*').order('email'));
  el.innerHTML = `<h2>🧑‍⚕️ Staff</h2><div class="card">To add a worker: Supabase → Authentication → Users → <b>Add user</b> (tick auto-confirm). Then press Edit here and switch them on.</div>` +
    table(['Name', 'Email', 'Role', ''], rows.map(u => `<tr><td>${esc(u.full_name)}</td><td>${esc(u.email)}</td><td>${u.role}${u.active ? '' : '<span class="tag red">off</span>'}</td><td class="n"><button class="sec" data-u="${u.id}">Edit</button></td></tr>`));
  el.onclick = e => {
    const u = rows.find(u => u.id === e.target.dataset.u);
    if (u) form('Edit staff', [['name', 'Name', 'text', u.full_name, 'required'], ['role', 'Role', 'select', u.role, [['staff', 'Staff (sells)'], ['owner', 'Owner (everything)']]], ['active', 'Can use the system', 'checkbox', u.active]],
      async v => { await q(db.rpc('set_staff', {p_id: u.id, p_name: v.name, p_role: v.role, p_active: v.active})); if (u.id === me.id) me.full_name = v.name; });
  };
},

async settings(el) {
  el.innerHTML = `<h2>⚙️ Shop settings</h2><div class="card"><p><b>${esc(shop.shop_name)}</b><br>${esc(shop.address)}<br>${esc(shop.phone)}</p>
    <div class="row"><button id="edit">Edit shop details</button><button class="sec" id="backup">⬇️ Download backup</button></div></div>`;
  $('#edit').onclick = () => form('Shop details', [['shop_name', 'Shop name', 'text', shop.shop_name, 'required'], ['address', 'Address', 'text', shop.address], ['phone', 'Phone', 'tel', shop.phone],
    ['receipt_footer', 'Receipt message', 'text', shop.receipt_footer], ['currency', 'Currency symbol', 'text', shop.currency, 'required'], ['expiry_warn_days', 'Warn before expiry (days)', 'number', shop.expiry_warn_days, 'required min="0"'],
    ['allow_staff_discount', 'Staff may give discounts', 'checkbox', shop.allow_staff_discount]],
    async v => { await q(db.from('settings').update(v).eq('id', 1)); shop = await q(db.from('settings').select('*').single()); shell(); });
  $('#backup').onclick = async () => {
    const out = {};
    for (const t of ['settings','products','batches','customers','sales','sale_items','sale_batches','debt_payments','expenses','stock_adjustments']) {
      out[t] = [];
      for (let i = 0; ; i += 1000) { // Supabase returns at most 1000 rows per request
        const col = t === 'sale_batches' ? 'sale_item_id' : 'id';
        const page = await q(db.from(t).select('*').order(col).range(i, i + 999));
        out[t].push(...page);
        if (page.length < 1000) break;
      }
    }
    download(`backup-${today()}.json`, JSON.stringify(out), 'application/json');
  };
}
};

/* ---------- shell, login, routing ---------- */
const NAV = [['home', '🏠 Home'], ['sell', '🛒 Sell'], ['products', '💊 Stock'], ['sales', '🧾 Sales'], ['customers', '👥 Debts'], ['pending', '⏳ Waiting'], ['reports', '📊 Reports', 1], ['staff', '🧑‍⚕️ Staff', 1], ['settings', '⚙️ Settings', 1]];
function shell() {
  document.title = shop.shop_name;
  app.innerHTML = `<header><b>✚ ${esc(shop.shop_name)}</b><span><a id="net" href="#pending" class="net" hidden></a> <button class="sec" id="signout">Sign out</button></span></header>
    <nav>${NAV.filter(n => !n[2] || owner()).map(([k, l]) => `<a href="#${k}" data-k="${k}">${l}</a>`).join('')}</nav><main></main>`;
  $('#signout').onclick = async () => {
    if (!navigator.onLine) return toast('You cannot sign out while offline: you could not sign back in', true);
    if (queue().some(s => s.user === me.id)) { await sync(); if (queue().some(s => s.user === me.id)) return toast('Send your waiting sales first (⏳ Waiting)', true); }
    signOut();
  };
  badge();
}
async function route() {
  if (!me) return;
  let k = location.hash.slice(1);
  const n = NAV.find(n => n[0] === k);
  if (!n || (n[2] && !owner())) k = 'home';
  $$('nav a').forEach(a => a.classList.toggle('on', a.dataset.k === k));
  const el = document.createElement('main'); // fresh element = no leftover click handlers
  $('main').replaceWith(el);
  const needsNet = '<div class="card">📴 This page needs internet. You can still <a href="#sell">sell</a> and <a href="#products">check stock</a>.</div>';
  if (!navigator.onLine && !['home', 'sell', 'products', 'pending'].includes(k)) { el.innerHTML = needsNet; return; }
  try { await pages[k](el); } catch (e) { console.error(e); el.innerHTML = needsNet; }
}
// drawn in code, so it also shows without internet
function pharmacyArt() {
  const at = (x, y, s, r = 0) => `<g transform="translate(${x} ${y}) rotate(${r})">${s}</g>`;
  const shadow = (cx, cy, rx) => `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="3" fill="#000" opacity=".28"/>`;
  const text = (x, y, s, size, c = '#1f2937', w = 700) => `<text x="${x}" y="${y}" font-family="Arial,sans-serif" font-size="${size}" font-weight="${w}" text-anchor="middle" fill="${c}">${s}</text>`;
  // a medicine carton with a front, side and top
  const carton = (w, h, c, name, dose) => shadow(w / 2 + 4, h, w / 2 + 6) +
    `<path d="M${w} 0l9-6v${h}l-9 6z" fill="${c}"/><path d="M${w} 0l9-6v${h}l-9 6z" fill="#000" opacity=".3"/><path d="M0 0l9-6h${w}l-9 6z" fill="#e5e7eb"/>
     <rect width="${w}" height="${h}" fill="url(#card)"/><rect width="${w}" height="11" fill="${c}"/><rect y="${h - 8}" width="${w}" height="8" fill="${c}"/>
     ${text(w / 2, 22, name, name.length > 9 ? 5.6 : 6.4)}${text(w / 2, 30, dose, 5, '#4b5563', 400)}<path d="M4 ${h - 12}h${w - 8}" stroke="${c}" stroke-width="1.5"/>`;
  // amber syrup bottle
  const syrup = (name, dose) => shadow(18, 66, 22) +
    `<rect x="10" width="16" height="10" rx="2" fill="url(#cap)"/><path d="M13 1v8M17 1v8M21 1v8" stroke="#9ca3af" stroke-width=".8"/>
     <path d="M12 10h12v5q12 3 12 12v34q0 5-5 5H5q-5 0-5-5V27q0-9 12-12z" fill="url(#amber)"/>
     <rect y="30" width="36" height="25" fill="url(#card)"/><rect y="30" width="36" height="4" fill="#0e7490"/>${text(18, 43, name, 5.6)}${text(18, 50, dose, 4.6, '#4b5563', 400)}
     <rect x="4" y="18" width="3" height="10" rx="1.5" fill="#fff" opacity=".45"/>`;
  // white tablet bottle
  const tub = (c, name, dose) => shadow(19, 56, 23) +
    `<rect x="7" width="24" height="10" rx="2" fill="${c}"/><rect y="9" width="38" height="47" rx="7" fill="url(#white)"/>
     <rect y="21" width="38" height="24" fill="${c}"/><rect y="25" width="38" height="16" fill="#fff"/>${text(19, 32, name, 5.6)}${text(19, 38.5, dose, 4.6, '#4b5563', 400)}`;
  // foil blister strip
  const blister = c => shadow(34, 36, 36) + `<rect width="68" height="34" rx="4" fill="url(#foil)" stroke="#9ca3af" stroke-width=".6"/>` +
    [0, 1, 2, 3, 4].map(n => [10, 24].map(y => `<ellipse cx="${10 + n * 12}" cy="${y}" rx="5" ry="5.6" fill="#f9fafb" opacity=".7"/><circle cx="${10 + n * 12}" cy="${y}" r="3.9" fill="${c}"/><circle cx="${8.8 + n * 12}" cy="${y - 1.4}" r="1.3" fill="#fff" opacity=".8"/>`).join('')).join('');
  const capsule = (c1, c2) => shadow(19, 15, 18) + `<path d="M7 0h12v14H7a7 7 0 0 1 0-14z" fill="${c1}"/><path d="M19 0h12a7 7 0 0 1 0 14H19z" fill="${c2}"/>
     <rect width="38" height="14" rx="7" fill="url(#gloss)"/><rect x="6" y="2.5" width="24" height="2.6" rx="1.3" fill="#fff" opacity=".75"/>`;
  const tablet = shadow(0, 6, 9) + '<ellipse cy="2" rx="9" ry="6" fill="#cbd5e1"/><ellipse rx="9" ry="6" fill="#fff"/><path d="M-6 0h12" stroke="#cbd5e1" stroke-width="1"/>';
  const grad = (id, stops, down) => `<linearGradient id="${id}" x2="${down ? 0 : 1}" y2="${down ? 1 : 0}">${stops.map(([o, c, op = 1]) => `<stop offset="${o}" stop-color="${c}" stop-opacity="${op}"/>`).join('')}</linearGradient>`;
  const shelf = y => `<rect x="8" y="${y}" width="304" height="6" fill="url(#wood)"/><rect x="8" y="${y + 6}" width="304" height="4" fill="#000" opacity=".22"/>`;
  return `<svg viewBox="0 0 320 250" role="img" aria-label="Medicine cartons, bottles, blister strips and capsules on pharmacy shelves"><defs>
    ${grad('card', [[0, '#e5e7eb'], [.3, '#ffffff'], [1, '#f1f5f9']])}${grad('white', [[0, '#cbd5e1'], [.35, '#ffffff'], [1, '#cbd5e1']])}
    ${grad('amber', [[0, '#451a03'], [.3, '#b45309'], [.55, '#92400e'], [1, '#451a03']])}${grad('cap', [[0, '#d1d5db'], [.4, '#ffffff'], [1, '#d1d5db']])}
    ${grad('foil', [[0, '#d1d5db'], [.3, '#f9fafb'], [.55, '#b6bcc6'], [.8, '#eef0f3'], [1, '#c4c9d1']])}${grad('wood', [[0, '#f1d3a5'], [1, '#c99a63']], true)}
    ${grad('gloss', [[0, '#fff', .25], [.5, '#fff', 0], [1, '#000', .28]], true)}</defs>
    ${at(16, 20, syrup('COUGH', 'syrup 100ml'))}${at(60, 38, carton(48, 48, '#1d4ed8', 'PARACETAMOL', '500 mg tablets'))}${at(122, 30, tub('#15803d', 'VITAMIN C', '1000 mg'))}
    ${at(170, 38, carton(52, 48, '#b91c1c', 'AMOXICILLIN', '500 mg capsules'))}${at(234, 20, syrup('ANTACID', '200ml'))}${at(276, 30, tub('#7c3aed', 'ZINC', '20 mg'))}${shelf(86)}
    ${at(16, 110, carton(46, 46, '#0f766e', 'ORS', 'oral salts'))}${at(76, 100, tub('#ea580c', 'IBUPROFEN', '400 mg'))}${at(124, 90, syrup('MULTIVIT', 'syrup'))}
    ${at(170, 110, carton(46, 46, '#c2410c', 'CETIRIZINE', '10 mg'))}${at(232, 100, tub('#0369a1', 'ASPIRIN', '75 mg'))}${at(278, 90, syrup('IRON', 'tonic'))}${shelf(156)}
    ${at(20, 180, blister('#f8fafc'), -9)}${at(104, 188, blister('#f472b6'), 6)}${at(188, 184, capsule('#dc2626', '#facc15'), -18)}${at(236, 176, capsule('#1d4ed8', '#e5e7eb'), 20)}
    ${at(202, 214, capsule('#15803d', '#facc15'), 8)}${at(258, 210, capsule('#dc2626', '#f1f5f9'), -24)}${at(298, 188, tablet)}${at(184, 214, tablet, 15)}${at(286, 224, tablet, -10)}${shelf(232)}</svg>`;
}
function loginScreen() {
  const cross = '<svg viewBox="0 0 48 48" width="56" height="56" aria-hidden="true"><path d="M17 3h14v14h14v14H31v14H17V31H3V17h14z" fill="#16a34a"/></svg>';
  app.innerHTML = `<div class="signin"><div class="hero"><h1>${esc(shop.shop_name || 'PharmaTill')}</h1><p>Your health, our care</p>${pharmacyArt()}</div>
    <div class="panel">${cross}<h2>Welcome back</h2><p>Sign in to open the counter</p>
    <form><label>Email<input name="email" type="email" required autocomplete="username"></label>
    <label>Password<input name="password" type="password" required autocomplete="current-password"></label><button>💊 Sign in</button></form>
    ${shop.phone || shop.address ? `<small>${esc(shop.address)}<br>${esc(shop.phone)}</small>` : ''}</div></div>`;
  // a real photo of the shop replaces the drawing: save it as login.jpg next to index.html
  const hero = $('.hero'), photo = new Image();
  photo.onload = () => { hero.style.background = 'linear-gradient(#0006,#000a), url(login.jpg) center/cover'; $('svg', hero)?.remove(); };
  photo.src = 'login.jpg';
  $('form').onsubmit = async e => {
    e.preventDefault();
    const f = e.target.elements;
    if (!navigator.onLine) return toast('You need internet to sign in', true);
    await q(db.auth.signInWithPassword({email: f.email.value, password: f.password.value}));
    start();
  };
}
async function signOut() {
  me = null;
  for (const k of ['me', 'products', 'customers']) try { localStorage.removeItem('pt-' + k); } catch {}
  await db.auth.signOut(); location.hash = ''; location.reload();
}
async function start() {
  const defaults = {shop_name: 'PharmaTill', currency: 'GH₵', timezone: 'Africa/Accra'};
  try { shop = (await cached('shop', () => db.from('settings').select('*').single())).data; } catch { shop = defaults; }
  const saved = load('me', null); // who was last signed in on this device
  let session = null, offline = !navigator.onLine;
  if (!offline) {
    const {data, error} = await db.auth.getSession();
    session = data.session; offline = !session && !!error && netError(error);
  }
  if (!session && !(offline && saved)) return loginScreen();
  if (offline) me = saved;
  else {
    const {data, error} = await db.from('profiles').select('*').eq('id', session.user.id);
    if (error && !(netError(error) && saved?.id === session.user.id)) return toast(error.message, true);
    me = error ? saved : data[0];
  }
  if (!me?.active) {
    app.innerHTML = '<div class="card login"><p>Your account is not switched on yet. Ask the shop owner.</p><button id="o">Sign out</button></div>';
    me = null; $('#o').onclick = signOut; return;
  }
  save('me', me);
  navigator.storage?.persist?.(); // ask the browser not to clear waiting sales
  shell(); await route(); sync();
}
window.addEventListener('online', async () => { badge(); await sync(); route(); });
window.addEventListener('offline', () => { badge(); toast('No internet. You can keep selling.'); });
setInterval(sync, 30000);
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
window.addEventListener('hashchange', route);
start();
})();
