const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');

class AppError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

const requiredText = (value, label, max = 120) => {
  const result = String(value ?? '').trim();
  if (!result || result.length > max) throw new AppError(`${label} debe tener entre 1 y ${max} caracteres.`);
  return result;
};
const optionalText = (value, max = 250) => {
  const result = String(value ?? '').trim();
  if (result.length > max) throw new AppError(`El texto no puede superar ${max} caracteres.`);
  return result;
};
const integer = (value, label, min = 0) => {
  if (value === '' || value === null || value === undefined || String(value).trim() === '' || !Number.isSafeInteger(Number(value)) || Number(value) < min) {
    throw new AppError(`${label} debe ser un número entero mayor o igual a ${min}.`);
  }
  return Number(value);
};

function createStore(filename, { seed = false } = {}) {
  if (filename !== ':memory:') fs.mkdirSync(path.dirname(filename), { recursive: true });
  const db = new DatabaseSync(filename);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');
  db.exec(`
    CREATE TABLE IF NOT EXISTS locations (
      id INTEGER PRIMARY KEY, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY, sku TEXT NOT NULL UNIQUE, barcode TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL, category TEXT NOT NULL, unit TEXT NOT NULL,
      min_stock INTEGER NOT NULL DEFAULT 0 CHECK(min_stock >= 0),
      target_stock INTEGER NOT NULL DEFAULT 0 CHECK(target_stock >= 0),
      cost_cents INTEGER NOT NULL DEFAULT 0 CHECK(cost_cents >= 0),
      supplier TEXT NOT NULL DEFAULT '', active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS stock (
      product_id INTEGER NOT NULL REFERENCES products(id),
      location_id INTEGER NOT NULL REFERENCES locations(id),
      quantity INTEGER NOT NULL DEFAULT 0 CHECK(quantity >= 0),
      PRIMARY KEY (product_id, location_id)
    );
    CREATE TABLE IF NOT EXISTS movements (
      id INTEGER PRIMARY KEY, type TEXT NOT NULL CHECK(type IN ('inbound','outbound','adjustment','transfer')),
      product_id INTEGER NOT NULL REFERENCES products(id),
      source_location_id INTEGER REFERENCES locations(id),
      destination_location_id INTEGER REFERENCES locations(id),
      quantity INTEGER NOT NULL CHECK(quantity > 0),
      previous_quantity INTEGER NOT NULL DEFAULT 0,
      new_quantity INTEGER NOT NULL DEFAULT 0,
      destination_previous INTEGER,
      destination_new INTEGER,
      reference TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY, name TEXT NOT NULL, username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('admin','manager','operator')),
      active INTEGER NOT NULL DEFAULT 1, failed_attempts INTEGER NOT NULL DEFAULT 0,
      locked_until TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS audit_log (
      id INTEGER PRIMARY KEY, actor_user_id INTEGER REFERENCES users(id),
      action TEXT NOT NULL, entity TEXT NOT NULL, entity_id INTEGER,
      detail TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_movements_product_date ON movements(product_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_movements_date ON movements(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_sessions_expiry ON sessions(expires_at);
    CREATE INDEX IF NOT EXISTS idx_audit_date ON audit_log(created_at DESC);
  `);
  if (!db.prepare('PRAGMA table_info(movements)').all().some(column => column.name === 'actor_user_id')) {
    db.exec('ALTER TABLE movements ADD COLUMN actor_user_id INTEGER REFERENCES users(id)');
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_movements_actor_date ON movements(actor_user_id, created_at DESC)');

  const transaction = fn => {
    db.exec('BEGIN IMMEDIATE');
    try { const result = fn(); db.exec('COMMIT'); return result; }
    catch (error) { db.exec('ROLLBACK'); throw error; }
  };
  const exists = (table, id) => db.prepare(`SELECT id FROM ${table} WHERE id = ?`).get(id);
  const balance = (productId, locationId) => db.prepare('SELECT quantity FROM stock WHERE product_id = ? AND location_id = ?').get(productId, locationId)?.quantity ?? 0;
  const setBalance = (productId, locationId, quantity) => db.prepare(`INSERT INTO stock(product_id, location_id, quantity) VALUES (?, ?, ?)
    ON CONFLICT(product_id, location_id) DO UPDATE SET quantity = excluded.quantity`).run(productId, locationId, quantity);

  function createLocation(input) {
    const code = requiredText(input.code, 'El código', 24).toUpperCase();
    const name = requiredText(input.name, 'El nombre', 80);
    try {
      const result = db.prepare('INSERT INTO locations(code,name) VALUES (?,?)').run(code, name);
      return getLocation(Number(result.lastInsertRowid));
    } catch (error) { if (error.errstr === 'constraint failed') throw new AppError('Ya existe una ubicación con ese código.', 409); throw error; }
  }
  function getLocation(id) { return db.prepare('SELECT * FROM locations WHERE id = ?').get(id); }
  function listLocations() { return db.prepare('SELECT * FROM locations ORDER BY code').all(); }

  function productInput(input) {
    const product = {
      sku: requiredText(input.sku, 'El SKU', 40).toUpperCase(),
      barcode: requiredText(input.barcode, 'El código de barras', 80),
      name: requiredText(input.name, 'El nombre', 120),
      category: requiredText(input.category, 'La categoría', 60),
      unit: requiredText(input.unit, 'La unidad', 30),
      min_stock: integer(input.min_stock, 'El stock mínimo'),
      target_stock: integer(input.target_stock, 'El stock objetivo'),
      cost_cents: integer(input.cost_cents, 'El costo en centavos'),
      supplier: optionalText(input.supplier, 100),
      active: input.active === false || input.active === 0 ? 0 : 1
    };
    if (product.target_stock < product.min_stock) throw new AppError('El stock objetivo debe ser igual o mayor al mínimo.');
    return product;
  }
  function productConstraint(error) {
    if (error.errstr === 'constraint failed') throw new AppError('El SKU o código de barras ya está registrado.', 409);
    throw error;
  }
  function createProduct(input) {
    const p = productInput(input);
    try {
      const result = db.prepare(`INSERT INTO products(sku,barcode,name,category,unit,min_stock,target_stock,cost_cents,supplier,active)
        VALUES (@sku,@barcode,@name,@category,@unit,@min_stock,@target_stock,@cost_cents,@supplier,@active)`).run(p);
      return getProduct(Number(result.lastInsertRowid));
    } catch (error) { productConstraint(error); }
  }
  function updateProduct(id, input) {
    if (!exists('products', id)) throw new AppError('Producto no encontrado.', 404);
    const p = productInput(input);
    if (!p.active && getProduct(id).total_stock > 0) throw new AppError('Retira o ajusta las existencias antes de desactivar el producto.');
    try {
      db.prepare(`UPDATE products SET sku=@sku,barcode=@barcode,name=@name,category=@category,unit=@unit,
        min_stock=@min_stock,target_stock=@target_stock,cost_cents=@cost_cents,supplier=@supplier,active=@active WHERE id=@id`).run({ ...p, id });
      return getProduct(id);
    } catch (error) { productConstraint(error); }
  }
  const productQuery = `SELECT p.*, COALESCE((SELECT SUM(quantity) FROM stock WHERE product_id=p.id),0) AS total_stock
    FROM products p`;
  function getProduct(id) {
    const product = db.prepare(`${productQuery} WHERE p.id=?`).get(id);
    if (!product) throw new AppError('Producto no encontrado.', 404);
    return { ...product, stock_by_location: db.prepare(`SELECT l.id, l.code, l.name, COALESCE(s.quantity,0) AS quantity
      FROM locations l LEFT JOIN stock s ON s.location_id=l.id AND s.product_id=? ORDER BY l.code`).all(id) };
  }
  function listProducts(search = '') {
    const q = `%${String(search).trim()}%`;
    return db.prepare(`${productQuery} WHERE p.name LIKE ? OR p.sku LIKE ? OR p.barcode LIKE ? OR p.category LIKE ? ORDER BY p.name`).all(q,q,q,q);
  }
  function lookupProduct(code) {
    const product = db.prepare(`${productQuery} WHERE p.barcode=? OR p.sku=?`).get(code, String(code).toUpperCase());
    if (!product) throw new AppError('No se encontró un producto con ese código.', 404);
    return getProduct(product.id);
  }

  function recordMovement(input, actorId = null) {
    const type = String(input.type ?? '');
    if (!['inbound','outbound','adjustment','transfer'].includes(type)) throw new AppError('Tipo de movimiento inválido.');
    const productId = integer(input.product_id, 'El producto', 1);
    const quantity = integer(input.quantity, 'La cantidad', type === 'adjustment' ? 0 : 1);
    const sourceId = input.source_location_id == null || input.source_location_id === '' ? null : integer(input.source_location_id, 'La ubicación de origen', 1);
    const destinationId = input.destination_location_id == null || input.destination_location_id === '' ? null : integer(input.destination_location_id, 'La ubicación de destino', 1);
    const reference = optionalText(input.reference, 60);
    const note = optionalText(input.note, 250);
    const product = getProduct(productId);
    if (!product.active) throw new AppError('Activa el producto antes de registrar movimientos.');
    if (sourceId && !exists('locations', sourceId) || destinationId && !exists('locations', destinationId)) throw new AppError('Ubicación no encontrada.', 404);
    if (type === 'inbound' && !destinationId || ['outbound','adjustment','transfer'].includes(type) && !sourceId || type === 'transfer' && !destinationId) throw new AppError('Selecciona las ubicaciones requeridas.');
    if (type === 'inbound' && sourceId || ['outbound','adjustment'].includes(type) && destinationId) throw new AppError('La operación contiene una ubicación que no corresponde.');
    if (type === 'transfer' && sourceId === destinationId) throw new AppError('El origen y destino deben ser distintos.');
    return transaction(() => {
      const before = balance(productId, sourceId ?? destinationId);
      const destBefore = type === 'transfer' ? balance(productId, destinationId) : null;
      let after;
      let destAfter = null;
      if (type === 'inbound') after = before + quantity;
      if (type === 'outbound' || type === 'transfer') {
        if (before < quantity) throw new AppError(`Stock insuficiente: hay ${before} ${product.unit} en la ubicación seleccionada.`, 409);
        after = before - quantity;
      }
      if (type === 'adjustment') {
        if (before === quantity) throw new AppError('El conteo coincide con el stock actual.');
        after = quantity;
      }
      if (type === 'transfer') destAfter = destBefore + quantity;
      if (!Number.isSafeInteger(after) || destAfter !== null && !Number.isSafeInteger(destAfter)) throw new AppError('La cantidad supera el límite permitido.');
      setBalance(productId, sourceId ?? destinationId, after);
      if (type === 'transfer') setBalance(productId, destinationId, destAfter);
      const recordedQuantity = type === 'adjustment' ? Math.abs(after - before) : quantity;
      const result = db.prepare(`INSERT INTO movements(type,product_id,source_location_id,destination_location_id,quantity,previous_quantity,new_quantity,destination_previous,destination_new,reference,note,actor_user_id)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(type, productId, sourceId, destinationId, recordedQuantity, before, after, destBefore, destAfter, reference, note, actorId);
      return getMovement(Number(result.lastInsertRowid));
    });
  }
  const movementQuery = `SELECT m.*, p.name AS product_name, p.sku, p.barcode, p.unit,
    src.name AS source_name, dest.name AS destination_name,
    COALESCE(u.name,'Sistema / demo') AS actor_name, u.role AS actor_role
    FROM movements m JOIN products p ON p.id=m.product_id
    LEFT JOIN locations src ON src.id=m.source_location_id
    LEFT JOIN locations dest ON dest.id=m.destination_location_id
    LEFT JOIN users u ON u.id=m.actor_user_id`;
  function getMovement(id) { return db.prepare(`${movementQuery} WHERE m.id=?`).get(id); }
  function listMovements({ type = '', search = '', limit = 100, actorId = null } = {}) {
    const q = `%${String(search).trim()}%`;
    const validType = ['inbound','outbound','adjustment','transfer'].includes(type) ? type : '';
    return db.prepare(`${movementQuery} WHERE (?='' OR m.type=?) AND (? IS NULL OR m.actor_user_id=?)
      AND (p.name LIKE ? OR p.sku LIKE ? OR p.barcode LIKE ? OR m.reference LIKE ? OR u.name LIKE ?)
      ORDER BY m.id DESC LIMIT ?`).all(validType,validType,actorId,actorId,q,q,q,q,q,Math.min(Math.max(Number(limit) || 100,1),500));
  }

  function insights() {
    const products = listProducts().filter(p => p.active);
    const outbound = db.prepare(`SELECT product_id, COALESCE(SUM(quantity),0) AS units FROM movements
      WHERE type='outbound' AND created_at >= datetime('now','-30 days') GROUP BY product_id`).all();
    const velocity = new Map(outbound.map(row => [row.product_id, row.units / 30]));
    return products.map(p => {
      const daily = velocity.get(p.id) ?? 0;
      const days_left = daily > 0 ? Math.round(p.total_stock / daily) : null;
      const suggested_order = Math.max(0, p.target_stock - p.total_stock, daily > 0 ? Math.ceil(daily * 30 - p.total_stock) : 0);
      const level = p.total_stock === 0 ? 'out' : p.total_stock <= p.min_stock ? 'low' : days_left !== null && days_left <= 14 ? 'soon' : 'ok';
      return { ...p, daily_outflow: Math.round(daily * 100) / 100, days_left, suggested_order, level };
    });
  }
  function overview(actorId = null, recentActorId = null) {
    const items = insights();
    const recent = listMovements({ limit: 7, actorId: recentActorId });
    const daily = db.prepare(`SELECT date(created_at) AS day, COUNT(*) AS operations,
      COALESCE(SUM(CASE WHEN type='inbound' THEN quantity ELSE 0 END),0) AS inbound,
      COALESCE(SUM(CASE WHEN type='outbound' THEN quantity ELSE 0 END),0) AS outbound
      FROM movements WHERE created_at >= date('now','-6 days') GROUP BY date(created_at) ORDER BY day`).all();
    const period = db.prepare(`SELECT type, COUNT(*) AS operations, COALESCE(SUM(quantity),0) AS units
      FROM movements WHERE created_at >= datetime('now','-30 days') GROUP BY type`).all();
    const activity = db.prepare(`SELECT COALESCE(u.name,'Sistema / demo') AS actor_name, COUNT(*) AS operations,
      COALESCE(SUM(CASE WHEN m.type='inbound' THEN m.quantity ELSE 0 END),0) AS inbound_units,
      COALESCE(SUM(CASE WHEN m.type='outbound' THEN m.quantity ELSE 0 END),0) AS outbound_units
      FROM movements m LEFT JOIN users u ON u.id=m.actor_user_id
      WHERE m.created_at >= datetime('now','-30 days') GROUP BY m.actor_user_id ORDER BY operations DESC LIMIT 8`).all();
    const top_outbound = db.prepare(`SELECT p.name, p.sku, SUM(m.quantity) AS units FROM movements m
      JOIN products p ON p.id=m.product_id WHERE m.type='outbound' AND m.created_at >= datetime('now','-30 days')
      GROUP BY m.product_id ORDER BY units DESC LIMIT 5`).all();
    return {
      metrics: {
        products: items.length,
        units: items.reduce((sum,p) => sum + p.total_stock, 0),
        inventory_value_cents: items.reduce((sum,p) => sum + p.total_stock * p.cost_cents, 0),
        alerts: items.filter(p => p.level !== 'ok').length,
        movements_today: db.prepare("SELECT COUNT(*) AS n FROM movements WHERE date(created_at)=date('now')").get().n,
        my_movements_today: actorId ? db.prepare("SELECT COUNT(*) AS n FROM movements WHERE actor_user_id=? AND date(created_at)=date('now')").get(actorId).n : 0
      },
      alerts: items.filter(p => p.level !== 'ok').sort((a,b) => (a.days_left ?? 999) - (b.days_left ?? 999)).slice(0,6),
      daily,
      recent,
      period,
      activity,
      top_outbound
    };
  }

  function seedDemo() {
    if (db.prepare('SELECT COUNT(*) AS n FROM products').get().n) return false;
    const locations = [createLocation({ code:'A-01', name:'Bodega principal' }), createLocation({ code:'B-02', name:'Zona de despacho' })];
    const sample = [
      ['EL-001','7800010000012','Teclado mecánico K87','Electrónica','unid.',20,80,3499000,'TechSupply',72,4],
      ['EL-002','7800010000029','Mouse inalámbrico M2','Electrónica','unid.',25,100,1299000,'TechSupply',34,3],
      ['OF-003','7800010000036','Resma papel carta 500 hojas','Oficina','resma',30,120,479000,'Papelera Sur',18,2],
      ['OF-004','7800010000043','Archivador lomo ancho','Oficina','unid.',15,60,189000,'Papelera Sur',43,0],
      ['EM-005','7800010000050','Caja corrugada 40 × 30','Embalaje','unid.',50,200,89000,'Empaques Uno',115,12],
      ['EM-006','7800010000067','Cinta de embalaje 48 mm','Embalaje','rollo',40,160,119000,'Empaques Uno',0,0],
      ['IN-007','7800010000074','Lector de código de barras USB','Equipamiento','unid.',5,20,2599000,'TechSupply',11,1]
    ];
    for (const [sku,barcode,name,category,unit,min_stock,target_stock,cost_cents,supplier,initial,dispatch] of sample) {
      const p = createProduct({ sku,barcode,name,category,unit,min_stock,target_stock,cost_cents,supplier });
      if (initial) recordMovement({ type:'inbound', product_id:p.id, destination_location_id:locations[0].id, quantity:initial, reference:'DEMO-INGRESO', note:'Datos de demostración' });
      if (dispatch) recordMovement({ type:'transfer', product_id:p.id, source_location_id:locations[0].id, destination_location_id:locations[1].id, quantity:dispatch, reference:'DEMO-TRASLADO' });
      if (sku === 'EL-001') recordMovement({ type:'outbound', product_id:p.id, source_location_id:locations[0].id, quantity:50, reference:'DEMO-PEDIDO-01', note:'Venta de demostración' });
    }
    const m = db.prepare("SELECT id FROM movements WHERE type='inbound' ORDER BY id LIMIT 3").all();
    for (let i=0;i<m.length;i++) db.prepare("UPDATE movements SET created_at=datetime('now', ? || ' days') WHERE id=?").run(String(-12+i*4),m[i].id);
    return true;
  }
  if (seed) seedDemo();
  return { db, close: () => db.close(), createLocation, listLocations, createProduct, updateProduct, getProduct, listProducts, lookupProduct, recordMovement, listMovements, insights, overview, seedDemo };
}

module.exports = { createStore, AppError };
