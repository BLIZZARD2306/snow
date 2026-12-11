// The preview's demo server. A sandboxed preview has no server, so for an app that carries its data (server/seed.json)
// the pages' /api calls are answered here, in the browser, the way SNOW's ready-made POS server answers them: a sale
// is priced from the products, takes stock and shows up in the sales list; product edits stick; credit is settled
// oldest first. The state lives in SNOW's window (the parent) and comes back with every page, so a sale rung up on
// the Cashier is on the Sales chart and in the Inventory. Nothing is saved: closing the preview starts it over.
// Not part of the app; the real app uses its real server ("Install everything & run").

export type PreviewDb = {products: unknown[]; sales: unknown[]; customers: unknown[]; credit: unknown[]; next: number};

export function seedDb(seedText: string): PreviewDb | null {
  let products: unknown[] = [];
  try { const s = JSON.parse(seedText); products = Array.isArray(s) ? s : Array.isArray(s?.products) ? s.products : []; } catch { return null; }
  if (!products.length) return null;
  return {products: products.slice(0, 500).map((p, i) => ({variants: [], add_ons: [], choices: [], stock: 0, max_stock: 0, cost: 0, ...(p as object), id: i + 1})), sales: [], customers: [], credit: [], next: 1000};
}

// The script put at the top of every preview page. `db` is the current state; every change is sent to the parent.
export function previewDbScript(db: PreviewDb): string {
  const data = JSON.stringify(db).replace(/</g, '\\u003c');
  return '<script>/* SNOW preview: demo server in the browser, not part of the app */\n(function (db) {' + SHIM + '})(' + data + ');</script>';
}

const SHIM = String.raw`
  var real = window.fetch;
  var save = function () { try { parent.postMessage({snowPreviewDb: db}, '*'); } catch (e) {} };
  var reply = function (body, status) { return Promise.resolve(new Response(JSON.stringify(body), {status: status || 200, headers: {'Content-Type': 'application/json'}})); };
  var fail = function (status, error) { return reply({error: error}, status); };
  var num = function (v) { var n = Number(v); return isFinite(n) ? n : 0; };
  var find = function (list, id) { return list.filter(function (x) { return x.id === Number(id); })[0]; };
  var balance = function (c) { return db.credit.filter(function (e) { return e.customer_id === c.id; }).reduce(function (s, e) { return s + e.remaining; }, 0); };
  var nameOf = function (id) { var c = find(db.customers, id); return c ? c.name : null; };
  window.fetch = function (input, init) {
    var url = typeof input === 'string' ? input : (input && input.url) || '';
    var path = url.replace(/^[a-z]+:\/\/[^\/]+/i, '').replace(/^\.?\//, '/');
    var query = new URLSearchParams(path.split('?')[1] || '');
    path = path.split('?')[0].replace(/\/+$/, '');
    if (path.indexOf('/api/') !== 0) return real.apply(this, arguments);
    var method = ((init && init.method) || 'GET').toUpperCase(), body = {};
    try { body = init && init.body ? JSON.parse(init.body) : {}; } catch (e) {}
    var parts = path.split('/').slice(2), id = parts[1];
    if (parts[0] === 'products') {
      if (method === 'GET' && !id) { var all = db.products.filter(function (p) { return p.active !== false; }); return reply(query.get('low') === 'true' ? all.filter(function (p) { return p.stock <= p.max_stock * 0.3; }) : all); }
      if (method === 'POST' && !id) { if (!String(body.name || '').trim()) return fail(400, 'Give the product a name.'); var made = Object.assign({variants: [], add_ons: [], choices: [], stock: 0, max_stock: 0, cost: 0}, body, {id: db.next++}); db.products.push(made); save(); return reply(made, 201); }
      var p = find(db.products, id);
      if (!p || p.active === false) return fail(404, 'That product no longer exists.');
      if (method === 'PUT') { Object.assign(p, body, {id: p.id}); save(); return reply(p); }
      if (method === 'DELETE') { p.active = false; save(); return reply({ok: true}); }
    }
    if (parts[0] === 'sales') {
      if (method === 'GET') { var since = query.get('since'); return reply(db.sales.filter(function (s) { return !since || s.created_at >= since; }).map(function (s) { return Object.assign({}, s, {customer_name: nameOf(s.customer_id)}); })); }
      if (method === 'POST') {
        var lines = [], need = {}, total = 0;
        for (var i = 0; i < (body.items || []).length; i++) {
          var it = body.items[i], prod = find(db.products, it.product_id), qty = Math.floor(num(it.qty));
          if (!prod || prod.active === false) return fail(400, 'A product in this sale no longer exists.');
          if (qty < 1) return fail(400, 'Quantities must be whole numbers of at least 1.');
          var unit = num(prod.price), size = (prod.variants || []).filter(function (v) { return v.label === it.variant; })[0];
          if (it.variant && !size) return fail(400, prod.name + ' has no size "' + it.variant + '".');
          if (size) unit += num(size.price_delta);
          for (var a = 0; a < (it.add_ons || []).length; a++) { var label = it.add_ons[a] && it.add_ons[a].label || it.add_ons[a], add = (prod.add_ons || []).filter(function (x) { return x.label === label; })[0]; if (!add) return fail(400, prod.name + ' has no add-on "' + label + '".'); unit += num(add.price); }
          need[prod.id] = (need[prod.id] || 0) + qty;
          total += unit * qty;
          lines.push({product_id: prod.id, name: prod.name, qty: qty, unit_price: unit, cost: num(prod.cost), variant: it.variant || null, add_ons: it.add_ons || [], choices: it.choices || null});
        }
        if (!lines.length) return fail(400, 'Add at least one item.');
        for (var pid in need) { var s = find(db.products, pid); if (s.stock < need[pid]) return fail(409, 'Only ' + s.stock + ' left of ' + s.name + '.'); }
        total = Math.round(total * 100) / 100;
        var methodPay = body.payment_method || 'cash', received = total, change = 0;
        if (methodPay === 'cash') { received = num(body.amount_received); if (received < total) return fail(400, 'Not enough cash for the total.'); change = Math.round((received - total) * 100) / 100; }
        if (methodPay === 'credit') { if (!find(db.customers, body.customer_id)) return fail(400, 'Choose who is buying on credit.'); received = 0; }
        for (var q in need) find(db.products, q).stock -= need[q];
        var sale = {id: db.next++, created_at: new Date().toISOString(), total: total, payment_method: methodPay, amount_received: received, change: change, wallet_provider: body.wallet_provider || null, reference: body.reference || null, customer_id: body.customer_id || null, items: lines};
        db.sales.push(sale);
        if (methodPay === 'credit') db.credit.push({id: db.next++, customer_id: Number(body.customer_id), sale_id: sale.id, date: sale.created_at, amount: total, remaining: total, items: lines.map(function (l) { return {name: l.name, qty: l.qty}; })});
        save();
        return reply({id: sale.id, total: total, change: change}, 201);
      }
    }
    if (parts[0] === 'customers') {
      if (method === 'GET' && !id) return reply(db.customers.map(function (c) { var open = db.credit.filter(function (e) { return e.customer_id === c.id && e.remaining > 0; }); return Object.assign({}, c, {balance: balance(c), oldest_open: open.length ? open[0].date : null}); }));
      if (method === 'POST' && !id) { if (!String(body.name || '').trim()) return fail(400, 'Give the customer a name.'); var cu = {id: db.next++, name: String(body.name).trim(), phone: body.phone || '', created_at: new Date().toISOString()}; db.customers.push(cu); save(); return reply(cu, 201); }
      var c = find(db.customers, id);
      if (!c) return fail(404, 'That customer no longer exists.');
      if (method === 'DELETE') { if (balance(c) > 0) return fail(409, c.name + ' still owes money.'); db.customers = db.customers.filter(function (x) { return x !== c; }); save(); return reply({ok: true}); }
      if (method === 'GET' && parts[2] === 'ledger') return reply(db.credit.filter(function (e) { return e.customer_id === c.id; }));
      if (method === 'POST' && parts[2] === 'payments') {
        var left = num(body.amount); if (left <= 0) return fail(400, 'Enter an amount above 0.'); if (left > balance(c)) return fail(400, 'That is more than ' + c.name + ' owes.');
        db.credit.filter(function (e) { return e.customer_id === c.id && e.remaining > 0; }).forEach(function (e) { var pay = Math.min(left, e.remaining); e.remaining = Math.round((e.remaining - pay) * 100) / 100; left -= pay; });
        save(); return reply({balance: balance(c)});
      }
    }
    if (method === 'GET') return reply([]);
    return reply({ok: true, preview: true});
  };
  // A small label, so nobody mistakes the demo data for the real app's database.
  document.addEventListener('DOMContentLoaded', function () {
    var tag = document.createElement('div');
    tag.textContent = 'Preview · demo data in your browser · Install & run for the real database';
    tag.setAttribute('role', 'note');
    tag.style.cssText = 'position:fixed;right:10px;bottom:10px;z-index:2147483647;padding:5px 10px;border-radius:999px;font:12px/1.3 system-ui,sans-serif;background:rgba(17,24,39,.82);color:#fff;pointer-events:none;max-width:calc(100% - 20px)';
    document.body.appendChild(tag);
  });
`;
