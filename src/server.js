const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { createStore, AppError } = require('./db');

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
      if (req.method === 'GET' && staticFiles.has(route)) {
        const [file, contentType] = staticFiles.get(route);
        res.writeHead(200, { 'Content-Type':contentType, 'Cache-Control':'no-cache' });
        return fs.createReadStream(path.join(publicDir,file)).pipe(res);
      }
      if (req.method === 'GET' && route === '/api/health') return send(res,200,{ status:'ok' });
      if (req.method === 'GET' && route === '/api/overview') return send(res,200,store.overview());
      if (req.method === 'GET' && route === '/api/products') return send(res,200,store.listProducts(url.searchParams.get('search') || ''));
      if (req.method === 'GET' && route === '/api/products/lookup') return send(res,200,store.lookupProduct(url.searchParams.get('code') || ''));
      if (req.method === 'GET' && /^\/api\/products\/\d+$/.test(route)) return send(res,200,store.getProduct(Number(route.split('/').at(-1))));
      if (req.method === 'POST' && route === '/api/products') return send(res,201,store.createProduct(await body(req)));
      if (req.method === 'PUT' && /^\/api\/products\/\d+$/.test(route)) return send(res,200,store.updateProduct(Number(route.split('/').at(-1)),await body(req)));
      if (req.method === 'GET' && route === '/api/locations') return send(res,200,store.listLocations());
      if (req.method === 'POST' && route === '/api/locations') return send(res,201,store.createLocation(await body(req)));
      if (req.method === 'GET' && route === '/api/movements') return send(res,200,store.listMovements({
        type:url.searchParams.get('type') || '', search:url.searchParams.get('search') || '', limit:url.searchParams.get('limit') || 100
      }));
      if (req.method === 'POST' && route === '/api/movements') return send(res,201,store.recordMovement(await body(req)));
      if (req.method === 'GET' && route === '/api/insights') return send(res,200,store.insights());
      if (req.method === 'GET' && route === '/api/export/products.csv') {
        const rows = store.listProducts().map(p => [p.sku,p.barcode,p.name,p.category,p.unit,p.total_stock,p.min_stock,p.target_stock,p.cost_cents,p.supplier,p.active ? 'Activo':'Inactivo']);
        res.writeHead(200,{ 'Content-Type':'text/csv; charset=utf-8', 'Content-Disposition':'attachment; filename="productos.csv"', 'Cache-Control':'no-store' });
        return res.end(makeCsv(['SKU','Código de barras','Producto','Categoría','Unidad','Existencias','Mínimo','Objetivo','Costo centavos','Proveedor','Estado'],rows));
      }
      if (req.method === 'GET' && route === '/api/export/movements.csv') {
        const rows = store.listMovements({ limit:500 }).map(m => [m.id,m.created_at,m.type,m.sku,m.product_name,m.quantity,m.source_name,m.destination_name,m.previous_quantity,m.new_quantity,m.reference,m.note]);
        res.writeHead(200,{ 'Content-Type':'text/csv; charset=utf-8', 'Content-Disposition':'attachment; filename="movimientos.csv"', 'Cache-Control':'no-store' });
        return res.end(makeCsv(['ID','Fecha','Tipo','SKU','Producto','Cantidad','Origen','Destino','Stock anterior','Stock nuevo','Referencia','Nota'],rows));
      }
      send(res,404,{ error:'Ruta no encontrada.' });
    } catch (error) {
      if (!(error instanceof AppError)) console.error(error);
      send(res,error.status || 500,{ error:error instanceof AppError ? error.message : 'Error interno del servidor.' });
    }
  });
  return { server, store };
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
