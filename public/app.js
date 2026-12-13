const $ = selector => document.querySelector(selector);
const state = { user:null, overview:null, products:[], locations:[], movements:[], insights:[], users:[], audit:[], selectedProduct:null, cameraStream:null, scanFrame:null };
const labels = { resumen:'Resumen', productos:'Productos', movimientos:'Movimientos', alertas:'Alertas', reportes:'Reportes', auditoria:'Auditoría', usuarios:'Usuarios' };
const typeLabels = { inbound:'Entrada', outbound:'Salida', adjustment:'Ajuste', transfer:'Traslado' };
const levelLabels = { ok:'Normal', low:'Stock bajo', out:'Sin stock', soon:'Próximo a agotarse' };
const roleLabels = { admin:'Administrador', manager:'Jefe de bodega', operator:'Trabajador' };
const isManager = () => ['admin','manager'].includes(state.user?.role);
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const fmt = value => new Intl.NumberFormat('es-CL').format(value ?? 0);
const money = cents => new Intl.NumberFormat('es-CL',{ style:'currency',currency:'CLP',maximumFractionDigits:0 }).format((cents ?? 0)/100);
const date = value => new Intl.DateTimeFormat('es-CL',{dateStyle:'medium',timeStyle:'short'}).format(new Date(String(value).replace(' ','T')+'Z'));
const toast = (message,error=false) => { const el=document.createElement('div'); el.className=`toast${error?' error':''}`; el.textContent=message; $('#toastRegion').append(el); setTimeout(()=>el.remove(),4200); };

async function api(path,options={}) {
  const response = await fetch(path,{ ...options, headers:{ ...(options.body ? {'Content-Type':'application/json'} : {}),...(options.headers||{}) } });
  const data = await response.json();
  if (!response.ok) {
    if (response.status===401 && !['/api/auth/login','/api/auth/me'].includes(path)) showAuth('login');
    throw new Error(data.error || 'No se pudo completar la operación.');
  }
  return data;
}
async function reload() {
  const [overview,products,locations,movements,insights,users,audit] = await Promise.all([
    api('/api/overview'),api('/api/products'),api('/api/locations'),api('/api/movements?limit=100'),api('/api/insights'),
    state.user.role==='admin'?api('/api/users'):Promise.resolve([]),isManager()?api('/api/audit'):Promise.resolve([])
  ]);
  Object.assign(state,{ overview,products,locations,movements,insights,users,audit });
  const count=overview.metrics.alerts; $('#navAlertCount').textContent=count; $('#navAlertCount').hidden=!count;
  render();
}
function showAuth(mode='login') {
  state.user=null;state.overview=null;state.selectedProduct=null;
  $('#appShell').hidden=true;
  $('#authRoot').innerHTML=`<div class="auth-screen"><div class="auth-card"><div class="auth-brand"><span class="brand-mark"><span></span><span></span><span></span><span></span></span><strong>Nexo Bodega</strong></div><div class="eyebrow">${mode==='setup'?'CONFIGURACIÓN INICIAL':'ACCESO SEGURO'}</div><h1>${mode==='setup'?'Crea el administrador':'Bienvenido de nuevo'}</h1><p>${mode==='setup'?'La primera cuenta administrará usuarios, permisos e inventario.':'Ingresa con tu cuenta para continuar las operaciones.'}</p><form id="${mode==='setup'?'setupForm':'loginForm'}"><div class="form-grid">${mode==='setup'?'<div class="form-row full"><label for="authName">Nombre completo</label><input id="authName" name="name" required minlength="2" maxlength="80" autocomplete="name" placeholder="Tu nombre"></div>':''}<div class="form-row full"><label for="authUsername">Usuario</label><input id="authUsername" name="username" required minlength="3" maxlength="40" autocomplete="username" placeholder="usuario"></div><div class="form-row full"><label for="authPassword">Contraseña</label><input id="authPassword" name="password" type="password" required ${mode==='setup'?'minlength="12"':''} autocomplete="${mode==='setup'?'new-password':'current-password'}" placeholder="${mode==='setup'?'Mínimo 12 caracteres':'Tu contraseña'}"></div></div><button class="btn btn-primary auth-submit" type="submit">${mode==='setup'?'Crear administrador':'Iniciar sesión'}</button></form><div class="auth-foot">${mode==='setup'?'Guarda esta contraseña en un lugar seguro.':'Cada operación queda asociada a tu usuario.'}</div></div></div>`;
  $('#authUsername').focus();
}
async function enterApp(user) {
  state.user=user;
  $('#authRoot').innerHTML='';$('#appShell').hidden=false;
  $('#topUserName').textContent=`${user.name} · ${roleLabels[user.role]}`;
  $('#topAvatar').textContent=user.name.split(/\s+/).map(x=>x[0]).slice(0,2).join('').toUpperCase();
  document.querySelectorAll('[data-roles]').forEach(el=>{el.hidden=!el.dataset.roles.split(' ').includes(user.role)});
  await reload();
}
const pageHead = (eyebrow,title,subtitle,actions='') => `<div class="page-head"><div><div class="eyebrow">${eyebrow}</div><h1>${title}</h1><p>${subtitle}</p></div><div class="page-actions">${actions}</div></div>`;
const empty = (icon,title,body) => `<div class="empty"><span class="empty-icon">${icon}</span><strong>${title}</strong>${body}</div>`;
const badge = (kind,text) => `<span class="badge ${esc(kind)}">${esc(text)}</span>`;
const movementRows = rows => rows.map(m => `<tr><td><span class="cell-title">${esc(m.product_name)}</span><span class="cell-sub">${esc(m.sku)}</span></td><td>${badge(m.type,typeLabels[m.type])}</td><td><strong>${fmt(m.quantity)} ${esc(m.unit)}</strong></td><td>${esc(m.source_name || '—')} ${m.type==='transfer'?'→ '+esc(m.destination_name):m.type==='inbound'?'→ '+esc(m.destination_name):''}</td><td class="mono">${fmt(m.previous_quantity)} → ${fmt(m.new_quantity)}${m.type==='transfer'?`<span class="cell-sub">Destino ${fmt(m.destination_previous)} → ${fmt(m.destination_new)}</span>`:''}</td><td><span class="cell-title">${esc(m.actor_name)}</span><span class="cell-sub">${esc(roleLabels[m.actor_role]||'Registro previo')}</span></td><td class="mono">${esc(m.reference || '—')}</td><td>${date(m.created_at)}</td></tr>`).join('');
const movementTable = rows => rows.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Producto</th><th>Operación</th><th>Cantidad</th><th>Ubicación</th><th>Antes → después</th><th>Responsable</th><th>Referencia</th><th>Fecha</th></tr></thead><tbody>${movementRows(rows)}</tbody></table></div>` : empty('⇄','Sin movimientos','Las operaciones que registres aparecerán aquí.');

function dashboard() {
  const { metrics,alerts,recent,daily }=state.overview;
  const days=Array.from({length:7},(_,i)=>{const d=new Date();d.setDate(d.getDate()-(6-i));return d.toISOString().slice(0,10)});
  const maximum=Math.max(1,...daily.flatMap(x=>[x.inbound,x.outbound]));
  const chart=days.map(day=>{const item=daily.find(x=>x.day===day)||{inbound:0,outbound:0};const weekday=new Intl.DateTimeFormat('es-CL',{weekday:'short'}).format(new Date(day+'T12:00:00'));return `<div class="chart-day"><div class="chart-bars"><div class="bar in" title="Entradas: ${item.inbound}" style="height:${Math.max(3,item.inbound/maximum*122)}px"></div><div class="bar out" title="Salidas: ${item.outbound}" style="height:${Math.max(3,item.outbound/maximum*122)}px"></div></div><small>${esc(weekday)}</small></div>`}).join('');
  return `${pageHead('Panel de control',`Hola, ${esc(state.user.name.split(' ')[0])}`,'Todo lo que ocurre en tu bodega, en un solo lugar.',`${isManager()?'<button class="btn btn-secondary" data-action="new-product">＋ Nuevo producto</button>':''}<button class="btn btn-primary" data-action="go-movement">⇄ Registrar movimiento</button>`)}
    <section class="hero"><div class="hero-text"><div class="hero-kicker">CONTROL INTELIGENTE</div><h2>Tu inventario, siempre claro.</h2><p>Escanea, registra y toma mejores decisiones con datos en tiempo real.</p><button class="btn" data-action="go-movement">Iniciar operación</button></div><div class="hero-art" aria-hidden="true"><div class="cube-illustration"><span class="box one"></span><span class="box two"></span><span class="line"></span></div></div></section>
    <section class="metrics" aria-label="Indicadores principales">
      ${metric('Productos activos',fmt(metrics.products),'En el catálogo','▣')}
      ${metric('Unidades disponibles',fmt(metrics.units),'En todas las ubicaciones','▥')}
      ${isManager()?metric('Valor del inventario',money(metrics.inventory_value_cents),'Según costo unitario','◫','green'):metric('Mis movimientos hoy',fmt(metrics.my_movements_today),'Operaciones realizadas','⇄','green')}
      ${metric('Alertas de stock',fmt(metrics.alerts),'Requieren atención','◈','amber')}
    </section>
    <div class="dashboard-grid"><section class="panel"><div class="panel-head"><div><h2>Actividad de la semana</h2><p>Unidades que entraron y salieron</p></div><span class="panel-link">Últimos 7 días</span></div><div class="panel-body"><div class="chart" aria-label="Gráfico de entradas y salidas">${chart}</div><div class="legend"><span><i></i> Entradas</span><span><i></i> Salidas</span></div></div></section><section class="panel"><div class="panel-head"><div><h2>Necesitan atención</h2><p>Reposición sugerida según existencias</p></div><a href="#alertas" class="panel-link">Ver todas</a></div><div class="alert-list">${alerts.length?alerts.map(alertItem).join(''):empty('✓','Todo en orden','No hay alertas de inventario.')}</div></section></div>
    <section class="panel full-panel"><div class="panel-head"><div><h2>${isManager()?'Movimientos recientes':'Mis movimientos recientes'}</h2><p>${fmt(isManager()?metrics.movements_today:metrics.my_movements_today)} operaciones registradas hoy</p></div><a href="#movimientos" class="panel-link">Ver historial</a></div>${movementTable(recent)}</section>`;
}
function metric(label,value,hint,icon,color='') { return `<article class="metric-card"><div class="metric-top"><span class="metric-label">${label}</span><span class="metric-icon ${color}">${icon}</span></div><div class="metric-value">${value}</div><div class="metric-hint">${hint}</div></article>`; }
function alertItem(p) { return `<div class="alert-item"><span class="alert-symbol ${p.level==='out'?'out':''}">${p.level==='out'?'!':'◈'}</span><div class="alert-main"><strong>${esc(p.name)}</strong><small>${esc(p.sku)} · Mínimo ${fmt(p.min_stock)} ${esc(p.unit)}</small></div><span class="alert-qty ${p.level==='out'?'out':''}">${fmt(p.total_stock)} ${esc(p.unit)}</span></div>`; }

function productsPage() {
  return `${pageHead('Catálogo','Productos','Gestiona artículos, códigos de barras y niveles de stock.',isManager()?`<button class="btn btn-secondary" data-action="new-location">＋ Ubicación</button><button class="btn btn-primary" data-action="new-product">＋ Nuevo producto</button>`:'')}
    <section class="panel"><div class="toolbar"><div class="search-field"><span>⌕</span><input id="productSearch" type="search" placeholder="Buscar por nombre, SKU o código" aria-label="Buscar productos"></div><span class="help">${state.products.length} productos · ${state.locations.length} ubicaciones</span></div><div id="productTable">${productTable(state.products)}</div></section>`;
}
function productTable(rows) {
  return rows.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Producto</th><th>SKU / Código</th><th>Categoría</th><th>Existencias</th><th>Stock mínimo</th><th>Estado</th>${isManager()?'<th></th>':''}</tr></thead><tbody>${rows.map(p=>{const insight=state.insights.find(i=>i.id===p.id);const level=insight?.level||'ok';return `<tr><td><span class="cell-title">${esc(p.name)}</span><span class="cell-sub">${esc(p.supplier||'Sin proveedor')}</span></td><td class="mono">${esc(p.sku)}<span class="cell-sub">${esc(p.barcode)}</span></td><td>${esc(p.category)}</td><td><strong>${fmt(p.total_stock)} ${esc(p.unit)}</strong></td><td>${fmt(p.min_stock)}</td><td>${p.active?badge(level,levelLabels[level]):badge('out','Inactivo')}</td>${isManager()?`<td><button class="icon-btn" data-action="edit-product" data-id="${p.id}">Editar</button></td>`:''}</tr>`}).join('')}</tbody></table></div>` : empty('▣','No hay productos','Crea el primero para comenzar a registrar inventario.');
}
function locationOptions() { return state.locations.map(l=>`<option value="${l.id}">${esc(l.code)} · ${esc(l.name)}</option>`).join(''); }
function movementPage() {
  return `${pageHead('Operaciones','Movimientos','Registra entradas, salidas, ajustes y traslados con trazabilidad.',`<a class="btn btn-secondary" href="/api/export/movements.csv">↓ Exportar CSV</a>`)}
    <div class="operation-grid"><section class="panel"><div class="panel-head"><div><h2>Registrar operación</h2><p>Escanea una vez y escribe la cantidad total</p></div></div><form id="movementForm" class="form-body"><div class="step-title">1. Identifica el producto</div><div class="form-grid"><div class="form-row full"><label for="scanInput">Código de barras o SKU</label><div class="scan-row"><input id="scanInput" autocomplete="off" placeholder="Escanea o escribe el código" aria-label="Código de barras o SKU"><button type="button" class="btn btn-secondary" data-action="lookup">Buscar</button><button type="button" class="btn btn-ghost" data-action="camera" title="Escanear con cámara" aria-label="Escanear con cámara">▣</button></div><span class="help">Un lector USB funciona como teclado: escanea y pulsa Enter.</span></div><div class="form-row full"><label for="productSelect">O selecciona del catálogo</label><select id="productSelect"><option value="">Seleccionar producto...</option>${state.products.filter(p=>p.active).map(p=>`<option value="${p.id}">${esc(p.name)} · ${esc(p.sku)}</option>`).join('')}</select></div><div class="form-row full" id="foundWrapper" hidden></div></div><div class="form-divider"></div><div class="step-title">2. Detalles del movimiento</div><div class="form-grid"><div class="form-row"><label for="movementType">Tipo de operación</label><select id="movementType" name="type"><option value="inbound">Entrada de stock</option><option value="outbound">Salida de stock</option><option value="transfer">Traslado entre ubicaciones</option><option value="adjustment">Ajuste por conteo</option></select></div><div class="form-row"><label for="movementQuantity" id="quantityLabel">Cantidad</label><input id="movementQuantity" name="quantity" type="number" min="1" step="1" placeholder="Ej. 120" required></div><div class="form-row" id="sourceRow" hidden><label for="sourceLocation">Ubicación de origen</label><select id="sourceLocation" name="source_location_id">${locationOptions()}</select></div><div class="form-row" id="destinationRow"><label for="destinationLocation">Ubicación de destino</label><select id="destinationLocation" name="destination_location_id">${locationOptions()}</select></div><div class="form-row"><label for="movementReference">Referencia</label><input id="movementReference" name="reference" maxlength="60" placeholder="OC-1042, factura, pedido..."></div><div class="form-row full"><label for="movementNote">Nota opcional</label><textarea id="movementNote" name="note" maxlength="250" placeholder="Contexto de la operación"></textarea></div></div><div class="form-footer"><button class="btn btn-primary" type="submit">Guardar movimiento</button></div></form></section>
    <div><section class="panel"><div class="panel-head"><div><h2>Cómo funciona el escaneo</h2><p>Rápido, incluso para lotes grandes</p></div></div><ol class="tip-list"><li><span class="tip-number">1</span><span>Escanea el código de barras una sola vez o escribe el SKU.</span></li><li><span class="tip-number">2</span><span>Indica la cantidad total: por ejemplo, 120 unidades.</span></li><li><span class="tip-number">3</span><span>Selecciona la ubicación y guarda. El stock se actualiza al instante.</span></li></ol></section><div class="callout" style="margin-top:16px"><strong>Control de stock</strong><br>Las salidas y traslados se validan antes de guardar. El sistema nunca permite existencias negativas.</div></div></div>
    <section class="panel full-panel"><div class="panel-head"><div><h2>Historial de movimientos</h2><p>Registro cronológico de operaciones</p></div></div><div class="toolbar"><div class="search-field"><span>⌕</span><input id="movementSearch" type="search" placeholder="Buscar producto o referencia" aria-label="Buscar movimientos"></div><select id="movementFilter" class="field-select" aria-label="Filtrar tipo"><option value="">Todos los tipos</option><option value="inbound">Entradas</option><option value="outbound">Salidas</option><option value="transfer">Traslados</option><option value="adjustment">Ajustes</option></select></div><div id="movementTable">${movementTable(state.movements)}</div></section>`;
}
function alertsPage() {
  const alerts=state.insights.filter(p=>p.level!=='ok');
  return `${pageHead('Inventario inteligente','Alertas y reposición','Prioriza compras con stock mínimo y velocidad de salida.',`<button class="btn btn-primary" data-action="go-movement">⇄ Registrar entrada</button>`)}
    <section class="metrics">${metric('Productos en alerta',fmt(alerts.length),'Revisión recomendada','◈','amber')}${metric('Sin existencias',fmt(alerts.filter(p=>p.level==='out').length),'Acción inmediata','!','amber')}${metric('Stock bajo',fmt(alerts.filter(p=>p.level==='low').length),'Bajo el mínimo','▤')}${metric('Próximos a agotarse',fmt(alerts.filter(p=>p.level==='soon').length),'Según últimos 30 días','⌛','green')}</section>
    <section class="panel"><div class="panel-head"><div><h2>Plan de reposición</h2><p>La sugerencia combina el objetivo definido y las salidas recientes.</p></div></div>${alerts.length?`<div class="table-wrap"><table class="data-table"><thead><tr><th>Producto</th><th>Estado</th><th>Disponible</th><th>Mínimo</th><th>Días restantes</th><th>Pedido sugerido</th></tr></thead><tbody>${alerts.map(p=>`<tr><td><span class="cell-title">${esc(p.name)}</span><span class="cell-sub">${esc(p.sku)}</span></td><td>${badge(p.level,levelLabels[p.level])}</td><td><strong>${fmt(p.total_stock)} ${esc(p.unit)}</strong></td><td>${fmt(p.min_stock)}</td><td>${p.days_left===null?'Sin datos':fmt(p.days_left)+' días'}</td><td><strong>${fmt(p.suggested_order)} ${esc(p.unit)}</strong></td></tr>`).join('')}</tbody></table></div>`:empty('✓','Inventario saludable','Todos los productos están por encima de sus umbrales.')}</section><p class="help" style="margin-top:14px">Estimación: salidas de los últimos 30 días ÷ 30. Si no hay historial suficiente, se usa el stock mínimo y el objetivo configurado.</p>`;
}
function reportsPage() {
  const metrics=state.overview.metrics;
  const byCategory=new Map();for(const p of state.products){byCategory.set(p.category,(byCategory.get(p.category)||0)+p.total_stock)}
  return `${pageHead('Análisis','Reportes','Consulta existencias, valor y actividad; exporta datos para analizarlos.',`<a class="btn btn-secondary" href="/api/export/products.csv">↓ Productos CSV</a><a class="btn btn-primary" href="/api/export/movements.csv">↓ Movimientos CSV</a>`)}
    <section class="metrics">${metric('Productos activos',fmt(metrics.products),'En catálogo','▣')}${metric('Existencias',fmt(metrics.units),'Unidades en total','▥')}${metric('Valor estimado',money(metrics.inventory_value_cents),'Costo × existencias','◫','green')}${metric('Movimientos hoy',fmt(metrics.movements_today),'Operaciones registradas','⇄')}</section>
    <div class="report-grid"><section class="panel"><div class="panel-head"><div><h2>Existencias por categoría</h2><p>Unidades disponibles actualmente</p></div></div><div class="panel-body">${byCategory.size?[...byCategory].sort((a,b)=>b[1]-a[1]).map(([category,units])=>`<div class="report-stat"><span>${esc(category)}</span><strong>${fmt(units)} unid.</strong></div>`).join(''):empty('▣','Sin datos','Agrega productos para ver el reporte.')}</div></section><section class="panel"><div class="panel-head"><div><h2>Decisiones con datos</h2><p>Señales para comprar a tiempo</p></div></div><div class="panel-body"><div class="report-stat"><span>Productos bajo mínimo o agotados</span><strong>${fmt(state.insights.filter(p=>['low','out'].includes(p.level)).length)}</strong></div><div class="report-stat"><span>Productos con alerta predictiva</span><strong>${fmt(state.insights.filter(p=>p.level==='soon').length)}</strong></div><div class="report-stat"><span>Ubicaciones activas</span><strong>${fmt(state.locations.length)}</strong></div><div class="report-feature"><h3>Reposición inteligente</h3><p>Consulta cantidades sugeridas y días estimados de cobertura.</p><a href="#alertas" class="btn btn-secondary">Ver alertas</a></div></div></section></div>`;
}
function reportExtra() {
  const period=Object.fromEntries(state.overview.period.map(x=>[x.type,x]));
  return `<div class="metrics full-panel">${metric('Entradas · 30 días',fmt(period.inbound?.units||0),'Unidades recibidas','＋','green')}${metric('Salidas · 30 días',fmt(period.outbound?.units||0),'Unidades despachadas','−')}${metric('Traslados · 30 días',fmt(period.transfer?.operations||0),'Operaciones entre ubicaciones','⇄')}${metric('Ajustes · 30 días',fmt(period.adjustment?.operations||0),'Conteos corregidos','◈','amber')}</div>
    <div class="report-grid"><section class="panel"><div class="panel-head"><div><h2>Productos con más salidas</h2><p>Últimos 30 días</p></div></div><div class="panel-body">${state.overview.top_outbound.length?state.overview.top_outbound.map(p=>`<div class="report-stat"><span>${esc(p.name)} <small class="mono">${esc(p.sku)}</small></span><strong>${fmt(p.units)} unid.</strong></div>`).join(''):empty('▣','Sin salidas','Aún no se registran salidas en el periodo.')}</div></section><section class="panel"><div class="panel-head"><div><h2>Actividad por responsable</h2><p>Movimientos · entradas (+) · salidas (−)</p></div></div><div class="panel-body">${state.overview.activity.length?state.overview.activity.map(a=>`<div class="report-stat"><span>${esc(a.actor_name)}</span><strong>${fmt(a.operations)} mov. · +${fmt(a.inbound_units)} / −${fmt(a.outbound_units)}</strong></div>`).join(''):empty('♙','Sin actividad','No hay operaciones en el periodo.')}</div></section></div>`;
}
function usersPage() {
  return `${pageHead('Administración','Usuarios y roles','Crea credenciales y controla quién puede operar o supervisar.',`<button class="btn btn-primary" data-action="new-user">＋ Nuevo usuario</button>`)}
    <section class="panel"><div class="panel-head"><div><h2>Equipo de bodega</h2><p>${state.users.length} cuentas registradas</p></div></div><div class="table-wrap"><table class="data-table"><thead><tr><th>Nombre</th><th>Usuario</th><th>Rol</th><th>Estado</th><th>Creado</th><th></th></tr></thead><tbody>${state.users.map(u=>`<tr><td><span class="cell-title">${esc(u.name)}</span></td><td class="mono">${esc(u.username)}</td><td>${badge(u.role,roleLabels[u.role])}</td><td>${u.active?badge('ok','Activo'):badge('out','Inactivo')}</td><td>${date(u.created_at)}</td><td><button class="icon-btn" data-action="edit-user" data-id="${u.id}">Editar</button></td></tr>`).join('')}</tbody></table></div></section>
    <div class="callout full-panel"><strong>Permisos:</strong> administrador gestiona cuentas y todo el sistema; jefe de bodega supervisa productos, KPI, historial y ajustes; trabajador registra entradas, salidas y traslados, y consulta sus propios movimientos.</div>`;
}
function auditPage() {
  const actionLabels={ 'auth.login':'Inicio de sesión','auth.logout':'Cierre de sesión','auth.password_changed':'Contraseña cambiada','user.created':'Usuario creado','user.updated':'Usuario actualizado','product.created':'Producto creado','product.updated':'Producto actualizado','location.created':'Ubicación creada' };
  return `${pageHead('Control','Auditoría','Cambios de cuentas, productos y ubicaciones con responsable y fecha.')}
    <section class="panel"><div class="panel-head"><div><h2>Registro de acciones</h2><p>Últimos 100 eventos administrativos</p></div></div>${state.audit.length?`<div class="table-wrap"><table class="data-table"><thead><tr><th>Acción</th><th>Responsable</th><th>Entidad</th><th>Detalle</th><th>Fecha</th></tr></thead><tbody>${state.audit.map(a=>`<tr><td><span class="cell-title">${esc(actionLabels[a.action]||a.action)}</span></td><td>${esc(a.actor_name)}</td><td class="mono">${esc(a.entity)} #${fmt(a.entity_id)}</td><td>${esc(a.detail||'—')}</td><td>${date(a.created_at)}</td></tr>`).join('')}</tbody></table></div>`:empty('◷','Sin eventos','Las acciones administrativas aparecerán aquí.')}</section>`;
}
function render() {
  if (!state.user || !state.overview) return;
  let view=labels[location.hash.slice(1)] ? location.hash.slice(1) : 'resumen';
  if (state.user.role==='operator' && ['reportes','auditoria','usuarios'].includes(view) || state.user.role==='manager' && view==='usuarios') view='resumen';
  $('#breadcrumbCurrent').textContent=labels[view];
  document.querySelectorAll('.nav-link').forEach(el=>el.classList.toggle('active',el.dataset.view===view));
  $('#content').innerHTML=({ resumen:dashboard,productos:productsPage,movimientos:movementPage,alertas:alertsPage,reportes:reportsPage,auditoria:auditPage,usuarios:usersPage })[view]();
  if (view==='reportes') $('#content').insertAdjacentHTML('beforeend',reportExtra());
  if(view==='movimientos'){
    if (!isManager()) {
      $('#movementType option[value="adjustment"]')?.remove();
      $('#movementFilter option[value="adjustment"]')?.remove();
      $('.page-actions a[href="/api/export/movements.csv"]')?.remove();
      $('.full-panel .panel-head h2').textContent='Mis movimientos';
    }
    syncMovementFields();if(state.selectedProduct) showSelectedProduct();
  }
}

function modal(title,content,footer='') { $('#modalRoot').innerHTML=`<div class="modal-overlay" data-action="close-overlay"><div class="modal" role="dialog" aria-modal="true" aria-label="${esc(title)}"><div class="modal-head"><h2>${esc(title)}</h2><button type="button" data-action="close-modal" aria-label="Cerrar">×</button></div>${content}${footer}</div></div>`; const first=$('#modalRoot input');if(first)first.focus(); }
function closeModal() { stopCamera(); $('#modalRoot').innerHTML=''; }
function productModal(id=null) {
  const p=id ? state.products.find(item=>item.id===id) : null;
  const value=(key,defaultValue='')=>esc(p?.[key]??defaultValue);
  modal(p?'Editar producto':'Nuevo producto',`<form id="productForm" data-id="${p?.id||''}"><div class="form-body"><div class="form-grid">
    <div class="form-row full"><label>Nombre del producto *</label><input name="name" value="${value('name')}" maxlength="120" required placeholder="Ej. Teclado mecánico"></div>
    <div class="form-row"><label>SKU *</label><input name="sku" value="${value('sku')}" maxlength="40" required placeholder="EL-001"></div>
    <div class="form-row"><label>Código de barras *</label><input name="barcode" value="${value('barcode')}" maxlength="80" required placeholder="7800010000012"></div>
    <div class="form-row"><label>Categoría *</label><input name="category" value="${value('category')}" maxlength="60" required placeholder="Electrónica"></div>
    <div class="form-row"><label>Unidad *</label><input name="unit" value="${value('unit','unid.')}" maxlength="30" required placeholder="unid."></div>
    <div class="form-row"><label>Stock mínimo *</label><input type="number" name="min_stock" value="${value('min_stock',0)}" min="0" step="1" required></div>
    <div class="form-row"><label>Stock objetivo *</label><input type="number" name="target_stock" value="${value('target_stock',0)}" min="0" step="1" required></div>
    <div class="form-row"><label>Costo unitario (CLP)</label><input type="number" name="cost_pesos" value="${p?Math.round(p.cost_cents/100):0}" min="0" step="1"></div>
    <div class="form-row"><label>Proveedor</label><input name="supplier" value="${value('supplier')}" maxlength="100" placeholder="Nombre del proveedor"></div>
    ${p?`<div class="form-row full"><label>Estado</label><select name="active"><option value="1" ${p.active?'selected':''}>Activo</option><option value="0" ${!p.active?'selected':''}>Inactivo</option></select></div>`:''}
  </div></div><div class="modal-foot"><button type="button" class="btn btn-secondary" data-action="close-modal">Cancelar</button><button class="btn btn-primary" type="submit">${p?'Guardar cambios':'Crear producto'}</button></div></form>`);
}
function locationModal() { modal('Nueva ubicación',`<form id="locationForm"><div class="form-body"><div class="form-grid"><div class="form-row"><label>Código *</label><input name="code" maxlength="24" required placeholder="A-01"></div><div class="form-row"><label>Nombre *</label><input name="name" maxlength="80" required placeholder="Bodega principal"></div></div></div><div class="modal-foot"><button type="button" class="btn btn-secondary" data-action="close-modal">Cancelar</button><button class="btn btn-primary" type="submit">Crear ubicación</button></div></form>`); }
function userModal(id=null) {
  const user=id?state.users.find(u=>u.id===id):null;
  modal(user?'Editar usuario':'Nuevo usuario',`<form id="userForm" data-id="${user?.id||''}"><div class="form-body"><div class="form-grid">
    <div class="form-row full"><label>Nombre completo *</label><input name="name" value="${esc(user?.name||'')}" minlength="2" maxlength="80" required autocomplete="off"></div>
    <div class="form-row"><label>Usuario *</label><input name="username" value="${esc(user?.username||'')}" minlength="3" maxlength="40" required autocomplete="off"></div>
    <div class="form-row"><label>Rol *</label><select name="role"><option value="operator" ${user?.role==='operator'?'selected':''}>Trabajador</option><option value="manager" ${user?.role==='manager'?'selected':''}>Jefe de bodega</option><option value="admin" ${user?.role==='admin'?'selected':''}>Administrador</option></select></div>
    <div class="form-row full"><label>${user?'Nueva contraseña (opcional)':'Contraseña inicial *'}</label><input type="password" name="password" ${user?'':'required'} minlength="12" maxlength="128" autocomplete="new-password" placeholder="Mínimo 12 caracteres"><span class="help">Compártela con el trabajador por un canal seguro. Al cambiarla se cerrarán sus sesiones.</span></div>
    ${user?`<div class="form-row full"><label>Estado</label><select name="active"><option value="1" ${user.active?'selected':''}>Activo</option><option value="0" ${!user.active?'selected':''}>Inactivo</option></select></div>`:''}
  </div></div><div class="modal-foot"><button type="button" class="btn btn-secondary" data-action="close-modal">Cancelar</button><button class="btn btn-primary" type="submit">${user?'Guardar cambios':'Crear usuario'}</button></div></form>`);
}
function passwordModal() {
  modal('Cambiar contraseña',`<form id="passwordForm"><div class="form-body"><div class="form-grid"><div class="form-row full"><label>Contraseña actual</label><input type="password" name="current_password" required autocomplete="current-password"></div><div class="form-row full"><label>Nueva contraseña</label><input type="password" name="new_password" required minlength="12" maxlength="128" autocomplete="new-password" placeholder="Mínimo 12 caracteres"></div></div><p class="help">Se cerrarán todas tus sesiones al guardar.</p></div><div class="modal-foot"><button type="button" class="btn btn-secondary" data-action="close-modal">Cancelar</button><button class="btn btn-primary" type="submit">Actualizar contraseña</button></div></form>`);
}
function syncMovementFields() { const type=$('#movementType')?.value;if(!type)return; $('#sourceRow').hidden=type==='inbound'; $('#destinationRow').hidden=type==='outbound'||type==='adjustment'; $('#quantityLabel').textContent=type==='adjustment'?'Cantidad contada (stock final)':'Cantidad'; $('#movementQuantity').min=type==='adjustment'?'0':'1'; }
function showSelectedProduct() { const p=state.selectedProduct;const el=$('#foundWrapper');if(!el)return;el.hidden=!p;if(p){el.innerHTML=`<div class="product-found"><span class="found-icon">▣</span><div><strong>${esc(p.name)}</strong><small>${esc(p.sku)} · Disponible: ${fmt(p.total_stock)} ${esc(p.unit)}</small></div></div>`;$('#productSelect').value=String(p.id);} }
async function lookup() { const code=$('#scanInput')?.value.trim();if(!code){toast('Escribe o escanea un código.',true);return;}try{state.selectedProduct=await api(`/api/products/lookup?code=${encodeURIComponent(code)}`);showSelectedProduct();$('#movementQuantity')?.focus();toast('Producto identificado.');}catch(error){state.selectedProduct=null;showSelectedProduct();toast(error.message,true);} }
async function startCamera() {
  if(!('BarcodeDetector' in window)||!navigator.mediaDevices?.getUserMedia){toast('La cámara no admite lectura de códigos aquí. Usa el lector USB o escribe el código.',true);return;}
  try{const detector=new BarcodeDetector({formats:['ean_13','ean_8','upc_a','upc_e','code_128','code_39','qr_code']});const stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}}});state.cameraStream=stream;modal('Escanear código',`<div class="camera-wrap"><video id="cameraVideo" autoplay playsinline muted></video><p class="help">Apunta al código de barras. La lectura se completará automáticamente.</p></div><div class="modal-foot"><button class="btn btn-secondary" data-action="close-modal">Cancelar</button></div>`);const video=$('#cameraVideo');video.srcObject=stream;await video.play();const scan=async()=>{if(!state.cameraStream)return;try{const codes=await detector.detect(video);if(codes.length){const code=codes[0].rawValue;closeModal();$('#scanInput').value=code;await lookup();return;}}catch{}state.scanFrame=requestAnimationFrame(scan);};scan();}catch(error){stopCamera();toast('No se pudo abrir la cámara. Comprueba los permisos del navegador.',true);}
}
function stopCamera(){if(state.scanFrame)cancelAnimationFrame(state.scanFrame);state.scanFrame=null;if(state.cameraStream)state.cameraStream.getTracks().forEach(track=>track.stop());state.cameraStream=null;}
function filterProducts(){const term=$('#productSearch')?.value.toLocaleLowerCase()||'';const rows=state.products.filter(p=>[p.name,p.sku,p.barcode,p.category].some(x=>String(x).toLocaleLowerCase().includes(term)));$('#productTable').innerHTML=productTable(rows);}
function filterMovements(){const term=$('#movementSearch')?.value.toLocaleLowerCase()||'';const type=$('#movementFilter')?.value||'';const rows=state.movements.filter(m=>(!type||m.type===type)&&[m.product_name,m.sku,m.barcode,m.reference,m.actor_name].some(x=>String(x||'').toLocaleLowerCase().includes(term)));$('#movementTable').innerHTML=movementTable(rows);}

document.addEventListener('click',event=>{
  const trigger=event.target.closest('[data-action]');if(!trigger)return;
  const action=trigger.dataset.action;
  if(action==='close-overlay'&&event.target!==trigger)return;
  if(action==='close-modal'||action==='close-overlay')closeModal();
  if(action==='new-product')productModal();
  if(action==='edit-product')productModal(Number(trigger.dataset.id));
  if(action==='new-location')locationModal();
  if(action==='new-user')userModal();
  if(action==='edit-user')userModal(Number(trigger.dataset.id));
  if(action==='change-password')passwordModal();
  if(action==='logout')api('/api/auth/logout',{method:'POST',body:'{}'}).then(()=>{state.user=null;state.overview=null;location.hash='resumen';showAuth('login');}).catch(error=>toast(error.message,true));
  if(action==='go-movement')location.hash='movimientos';
  if(action==='lookup')lookup();
  if(action==='camera')startCamera();
});
document.addEventListener('input',event=>{if(event.target.id==='productSearch')filterProducts();if(event.target.id==='movementSearch')filterMovements();});
document.addEventListener('change',event=>{
  if(event.target.id==='movementFilter')filterMovements();
  if(event.target.id==='movementType')syncMovementFields();
  if(event.target.id==='productSelect'){state.selectedProduct=state.products.find(p=>p.id===Number(event.target.value))||null;showSelectedProduct();}
});
document.addEventListener('keydown',event=>{if(event.key==='Escape')closeModal();if(event.key==='Enter'&&event.target.id==='scanInput'){event.preventDefault();lookup();}});
document.addEventListener('submit',async event=>{
  if(!['productForm','locationForm','movementForm','userForm','setupForm','loginForm','passwordForm'].includes(event.target.id))return;
  event.preventDefault();const form=event.target;const submit=form.querySelector('[type=submit]');submit.disabled=true;
  try{
    if(form.id==='setupForm'||form.id==='loginForm'){
      const payload=Object.fromEntries(new FormData(form));
      const result=await api(form.id==='setupForm'?'/api/setup':'/api/auth/login',{method:'POST',body:JSON.stringify(payload)});
      await enterApp(result.user);
      toast('Sesión iniciada.');
      return;
    }
    if(form.id==='passwordForm'){
      await api('/api/auth/change-password',{method:'POST',body:JSON.stringify(Object.fromEntries(new FormData(form)))});
      closeModal();showAuth('login');toast('Contraseña actualizada. Inicia sesión de nuevo.');
      return;
    }
    if(form.id==='userForm'){
      const values=Object.fromEntries(new FormData(form));const id=form.dataset.id;
      const payload={ name:values.name,username:values.username,role:values.role,active:values.active!=='0' };
      if(values.password)payload.password=values.password;
      await api(id?`/api/users/${id}`:'/api/users',{method:id?'PATCH':'POST',body:JSON.stringify(payload)});
      closeModal();toast(id?'Usuario actualizado.':'Usuario creado.');
    } else if(form.id==='productForm'){
      const values=Object.fromEntries(new FormData(form));const id=form.dataset.id;
      const payload={...values,min_stock:Number(values.min_stock),target_stock:Number(values.target_stock),cost_cents:Number(values.cost_pesos)*100,active:values.active!=='0'};
      delete payload.cost_pesos;
      await api(id?`/api/products/${id}`:'/api/products',{method:id?'PUT':'POST',body:JSON.stringify(payload)});
      closeModal();toast(id?'Producto actualizado.':'Producto creado.');
    } else if(form.id==='locationForm'){
      await api('/api/locations',{method:'POST',body:JSON.stringify(Object.fromEntries(new FormData(form)))});
      closeModal();toast('Ubicación creada.');
    } else {
      if(!state.selectedProduct)throw new Error('Identifica un producto antes de guardar.');
      const values=Object.fromEntries(new FormData(form));
      const payload={...values,product_id:state.selectedProduct.id,quantity:Number(values.quantity),
        source_location_id:values.type==='inbound'?null:values.source_location_id||null,
        destination_location_id:['outbound','adjustment'].includes(values.type)?null:values.destination_location_id||null};
      await api('/api/movements',{method:'POST',body:JSON.stringify(payload)});
      state.selectedProduct=null;toast('Movimiento guardado y stock actualizado.');
    }
    await reload();
  }catch(error){toast(error.message,true);}finally{submit.disabled=false;}
});
window.addEventListener('hashchange',render);
async function init() {
  try {
    const setup=await api('/api/setup/status');
    if(setup.requires_setup){showAuth('setup');return;}
    try{const session=await api('/api/auth/me');await enterApp(session.user);}
    catch(error){if(error.message==='Debes iniciar sesión.')showAuth('login');else throw error;}
  } catch(error){$('#authRoot').innerHTML=`<div class="auth-screen"><div class="auth-card">${empty('!','No se pudo cargar la aplicación',esc(error.message))}</div></div>`;}
}
init();
