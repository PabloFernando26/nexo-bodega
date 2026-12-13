const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { createStore, AppError } = require('./db');
const { createAuth } = require('./auth');

const publicDir = path.join(__dirname, '..', 'public');
const staticFiles = new Map([
  ['/', ['index.html','text/html; charset=utf-8']],
  ['/index.html', ['index.html','text/html; charset=utf-8']],
  ['/app.js', ['app.js','text/javascript; charset=utf-8']],
  ['/styles.css', ['styles.css','text/css; charset=utf-8']]
]);

function csvCell(value) {
  let text = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"','""')}"`;
}
function makeCsv(headers, rows) {
  return '\ufeff' + [headers, ...rows].map(row => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
function createApp({ dbPath = path.join(__dirname,'..','data','bodega.sqlite'), seed = true } = {}) {
  const store = createStore(dbPath, { seed });
  const auth = createAuth(store.db);
  const send = (res, status, data, extra = {}) => {
    res.writeHead(status, { 'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'no-store', ...extra });
    res.end(JSON.stringify(data));
  };
  const body = async req => {
    if (!String(req.headers['content-type'] ?? '').includes('application/json')) throw new AppError('Envía datos JSON.');
    let raw = '';
    for await (const chunk of req) {
      raw += chunk;
      if (raw.length > 1_000_000) throw new AppError('La solicitud es demasiado grande.', 413);
    }
    try { return JSON.parse(raw || '{}'); } catch { throw new AppError('JSON inválido.'); }
  };
  const server = http.createServer(async (req,res) => {
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','strict-origin-when-cross-origin');
    res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'");
    try {
      const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
      const route = url.pathname;
      if (['POST','PUT','PATCH','DELETE'].includes(req.method)) {
        const origin = req.headers.origin;
        if (origin && origin !== `http://${req.headers.host}` && origin !== `https://${req.headers.host}`) throw new AppError('Origen no permitido.',403);
        if (req.headers['sec-fetch-site'] === 'cross-site') throw new AppError('Origen no permitido.',403);
      }
      if (req.method === 'GET' && staticFiles.has(route)) {
        const [file, contentType] = staticFiles.get(route);
        res.writeHead(200, { 'Content-Type':contentType, 'Cache-Control':'no-cache' });
        return fs.createReadStream(path.join(publicDir,file)).pipe(res);
      }
      if (req.method === 'GET' && route === '/api/health') return send(res,200,{ status:'ok' });
      if (req.method === 'GET' && route === '/api/setup/status') return send(res,200,{ requires_setup:auth.countUsers() === 0 });
      const cookie=String(req.headers.cookie || '').split(';').map(x=>x.trim()).find(x=>x.startsWith('nexo_session='));
      const token=cookie ? cookie.slice('nexo_session='.length) : null;
      const sessionCookie=value=>`nexo_session=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${value?28800:0}${req.socket.encrypted?'; Secure':''}`;
      if (req.method === 'POST' && route === '/api/setup') {
        const input=await body(req);
        const user=auth.setup(input);
        const session=auth.login(user.username,input.password);
        return send(res,201,{ user:session.user },{ 'Set-Cookie':sessionCookie(session.token) });
      }
      if (req.method === 'POST' && route === '/api/auth/login') {
        const input=await body(req);
        const session=auth.login(input.username,input.password);
        return send(res,200,{ user:session.user },{ 'Set-Cookie':sessionCookie(session.token) });
      }
      const user=auth.authenticate(token);
      if (req.method === 'GET' && route === '/api/auth/me') {
        if (!user) throw new AppError('Debes iniciar sesión.',401);
        return send(res,200,{ user });
      }
      if (req.method === 'POST' && route === '/api/auth/logout') {
        auth.logout(token,user?.id);
        return send(res,200,{ ok:true },{ 'Set-Cookie':sessionCookie('') });
      }
      if (!user) throw new AppError('Debes iniciar sesión.',401);
      if (req.method === 'POST' && route === '/api/auth/change-password') {
        const input=await body(req);
        auth.changePassword(user.id,input.current_password,input.new_password);
        return send(res,200,{ ok:true },{ 'Set-Cookie':sessionCookie('') });
      }
      const privileged = user.role === 'admin' || user.role === 'manager';
      const requireManager = () => { if (!privileged) throw new AppError('Tu rol no permite esta acción.',403); };
      const requireAdmin = () => { if (user.role !== 'admin') throw new AppError('Solo el administrador puede gestionar usuarios.',403); };
      const redacted = product => user.role === 'operator' ? (({cost_cents,...rest})=>rest)(product) : product;
      if (req.method === 'GET' && route === '/api/overview') {
        const result=store.overview(user.id,user.role === 'operator' ? user.id : null);
        if (!privileged) { delete result.metrics.inventory_value_cents; delete result.activity; delete result.top_outbound; }
        return send(res,200,result);
      }
      if (req.method === 'GET' && route === '/api/products') return send(res,200,store.listProducts(url.searchParams.get('search') || '').map(redacted));
      if (req.method === 'GET' && route === '/api/products/lookup') return send(res,200,redacted(store.lookupProduct(url.searchParams.get('code') || '')));
      if (req.method === 'GET' && /^\/api\/products\/\d+$/.test(route)) return send(res,200,redacted(store.getProduct(Number(route.split('/').at(-1)))));
      if (req.method === 'POST' && route === '/api/products') {
        requireManager();
        const product=store.createProduct(await body(req));auth.audit(user.id,'product.created','product',product.id,product.sku);
        return send(res,201,product);
      }
      if (req.method === 'PUT' && /^\/api\/products\/\d+$/.test(route)) {
        requireManager();
        const product=store.updateProduct(Number(route.split('/').at(-1)),await body(req));auth.audit(user.id,'product.updated','product',product.id,product.sku);
        return send(res,200,product);
      }
      if (req.method === 'GET' && route === '/api/locations') return send(res,200,store.listLocations());
      if (req.method === 'POST' && route === '/api/locations') {
        requireManager();
        const location=store.createLocation(await body(req));auth.audit(user.id,'location.created','location',location.id,location.code);
        return send(res,201,location);
      }
      if (req.method === 'GET' && route === '/api/movements') return send(res,200,store.listMovements({
        type:url.searchParams.get('type') || '', search:url.searchParams.get('search') || '', limit:url.searchParams.get('limit') || 100,
        actorId:privileged?null:user.id
      }));
      if (req.method === 'POST' && route === '/api/movements') {
        const input=await body(req);
        if (input.type === 'adjustment') requireManager();
        return send(res,201,store.recordMovement(input,user.id));
      }
      if (req.method === 'GET' && route === '/api/insights') return send(res,200,store.insights().map(redacted));
      if (req.method === 'GET' && route === '/api/users') { requireAdmin(); return send(res,200,auth.listUsers()); }
      if (req.method === 'POST' && route === '/api/users') { requireAdmin(); return send(res,201,auth.insertUser(await body(req),user.id)); }
      if (req.method === 'PATCH' && /^\/api\/users\/\d+$/.test(route)) { requireAdmin(); return send(res,200,auth.updateUser(Number(route.split('/').at(-1)),await body(req),user.id)); }
      if (req.method === 'GET' && route === '/api/audit') { requireManager(); return send(res,200,auth.listAudit(url.searchParams.get('limit') || 100)); }
      if (req.method === 'GET' && route === '/api/export/products.csv') {
        requireManager();
        const rows = store.listProducts().map(p => [p.sku,p.barcode,p.name,p.category,p.unit,p.total_stock,p.min_stock,p.target_stock,p.cost_cents,p.supplier,p.active ? 'Activo':'Inactivo']);
        res.writeHead(200,{ 'Content-Type':'text/csv; charset=utf-8', 'Content-Disposition':'attachment; filename="productos.csv"', 'Cache-Control':'no-store' });
        return res.end(makeCsv(['SKU','Código de barras','Producto','Categoría','Unidad','Existencias','Mínimo','Objetivo','Costo centavos','Proveedor','Estado'],rows));
      }
      if (req.method === 'GET' && route === '/api/export/movements.csv') {
        requireManager();
        const rows = store.listMovements({ limit:500 }).map(m => [m.id,m.created_at,m.type,m.sku,m.product_name,m.quantity,m.source_name,m.destination_name,m.previous_quantity,m.new_quantity,m.actor_name,m.reference,m.note]);
        res.writeHead(200,{ 'Content-Type':'text/csv; charset=utf-8', 'Content-Disposition':'attachment; filename="movimientos.csv"', 'Cache-Control':'no-store' });
        return res.end(makeCsv(['ID','Fecha','Tipo','SKU','Producto','Cantidad','Origen','Destino','Stock anterior','Stock nuevo','Responsable','Referencia','Nota'],rows));
      }
      send(res,404,{ error:'Ruta no encontrada.' });
    } catch (error) {
      if (!(error instanceof AppError)) console.error(error);
      send(res,error.status || 500,{ error:error instanceof AppError ? error.message : 'Error interno del servidor.' });
    }
  });
  return { server, store, auth };
}

if (require.main === module) {
  const port = Number(process.env.PORT || 3000);
  const host = process.env.HOST || '127.0.0.1';
  const { server, store } = createApp({ dbPath:process.env.DB_PATH || undefined, seed:process.env.DEMO_SEED !== '0' });
  server.listen(port, host, () => console.log(`Nexo Bodega disponible en http://${host}:${port}`));
  const shutdown = () => server.close(() => { store.close(); process.exit(0); });
  process.on('SIGINT',shutdown);
  process.on('SIGTERM',shutdown);
}

module.exports = { createApp };
