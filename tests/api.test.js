const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/server');

async function fixture() {
  const app = createApp({ dbPath:':memory:', seed:false });
  await new Promise(resolve => app.server.listen(0,'127.0.0.1',resolve));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const setupResponse=await fetch(base+'/api/setup',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:'Administradora',username:'admin',password:'ClaveSegura1234'})});
  assert.equal(setupResponse.status,201);
  const adminCookie=setupResponse.headers.get('set-cookie').split(';')[0];
  const request = async (path, method='GET', data, cookie=adminCookie) => {
    const response = await fetch(base+path,{method,headers:{...(data?{'Content-Type':'application/json'}:{}),...(cookie?{Cookie:cookie}:{})},body:data?JSON.stringify(data):undefined});
    return { status:response.status, data:await response.json() };
  };
  const login = async (username,password) => {
    const response=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username,password})});
    return {status:response.status,cookie:response.headers.get('set-cookie')?.split(';')[0],data:await response.json()};
  };
  return { ...app, base, request, login, adminCookie, close:async()=>{await new Promise(resolve=>app.server.close(resolve));app.store.close();} };
}

test('escaneo único permite ingreso masivo, salida y traslado sin stock negativo', async t => {
  const app=await fixture();t.after(app.close);
  const a=(await app.request('/api/locations','POST',{code:'A-01',name:'Principal'})).data;
  const b=(await app.request('/api/locations','POST',{code:'B-02',name:'Despacho'})).data;
  const p=(await app.request('/api/products','POST',{sku:'TEC-1',barcode:'7800000011111',name:'Teclado',category:'Tecnología',unit:'unid.',min_stock:20,target_stock:100,cost_cents:150000,supplier:'Proveedor'})).data;
  assert.equal((await app.request('/api/products/lookup?code=7800000011111')).data.id,p.id);
  assert.equal((await app.request('/api/movements','POST',{type:'inbound',product_id:p.id,destination_location_id:a.id,quantity:120,reference:'OC-1'})).data.new_quantity,120);
  assert.equal((await app.request('/api/movements','POST',{type:'outbound',product_id:p.id,source_location_id:a.id,quantity:15})).data.new_quantity,105);
  const transfer=(await app.request('/api/movements','POST',{type:'transfer',product_id:p.id,source_location_id:a.id,destination_location_id:b.id,quantity:20})).data;
  assert.equal(transfer.new_quantity,85);
  assert.equal(transfer.destination_new,20);
  const rejected=await app.request('/api/movements','POST',{type:'outbound',product_id:p.id,source_location_id:b.id,quantity:21});
  assert.equal(rejected.status,409);
  assert.match(rejected.data.error,/Stock insuficiente/);
  assert.equal((await app.request('/api/movements','POST',{type:'inbound',product_id:p.id,destination_location_id:b.id,quantity:120})).data.new_quantity,140);
  assert.equal((await app.request('/api/movements','POST',{type:'inbound',product_id:p.id,source_location_id:a.id,destination_location_id:b.id,quantity:5})).status,400);
  const stock=(await app.request(`/api/products/${p.id}`)).data;
  assert.equal(stock.total_stock,225);
  assert.deepEqual(stock.stock_by_location.map(x=>x.quantity),[85,140]);
  assert.equal((await app.request('/api/movements')).data.length,4);
});

test('ajuste conserva antes/después y las alertas sugieren reposición', async t => {
  const app=await fixture();t.after(app.close);
  const location=(await app.request('/api/locations','POST',{code:'A',name:'Principal'})).data;
  const product=(await app.request('/api/products','POST',{sku:'P-1',barcode:'123456789',name:'Cajas',category:'Embalaje',unit:'unid.',min_stock:15,target_stock:60,cost_cents:10000})).data;
  await app.request('/api/movements','POST',{type:'inbound',product_id:product.id,destination_location_id:location.id,quantity:50});
  const adjustment=(await app.request('/api/movements','POST',{type:'adjustment',product_id:product.id,source_location_id:location.id,quantity:10,note:'Conteo físico'})).data;
  assert.equal(adjustment.previous_quantity,50);
  assert.equal(adjustment.new_quantity,10);
  assert.equal(adjustment.quantity,40);
  const insight=(await app.request('/api/insights')).data[0];
  assert.equal(insight.level,'low');
  assert.equal(insight.suggested_order,50);
  assert.equal((await app.request('/api/overview')).data.metrics.inventory_value_cents,100000);
  assert.equal((await app.request(`/api/products/${product.id}`,'PUT',{sku:'P-1',barcode:'123456789',name:'Cajas',category:'Embalaje',unit:'unid.',min_stock:15,target_stock:60,cost_cents:10000,active:false})).status,400);
});

test('identificadores duplicados y cantidades inválidas se rechazan', async t => {
  const app=await fixture();t.after(app.close);
  const input={sku:'P-1',barcode:'12345',name:'Cajas',category:'Embalaje',unit:'unid.',min_stock:0,target_stock:10,cost_cents:0};
  assert.equal((await app.request('/api/products','POST',input)).status,201);
  assert.equal((await app.request('/api/products','POST',{...input,sku:'P-2'})).status,409);
  const location=(await app.request('/api/locations','POST',{code:'A',name:'Principal'})).data;
  assert.equal((await app.request('/api/movements','POST',{type:'inbound',product_id:1,destination_location_id:location.id,quantity:-1})).status,400);
  assert.equal((await app.request('/api/products/lookup?code=NO-EXISTE')).status,404);
  const csv=await fetch(app.base+'/api/export/products.csv',{headers:{Cookie:app.adminCookie}});
  assert.equal(csv.status,200);
  assert.match(await csv.text(),/Código de barras/);
});

test('roles, responsable e historial restringido por usuario', async t => {
  const app=await fixture();t.after(app.close);
  const manager=(await app.request('/api/users','POST',{name:'Jefa de bodega',username:'jefa',password:'ClaveJefa12345',role:'manager'})).data;
  const worker=(await app.request('/api/users','POST',{name:'Trabajador Uno',username:'trabajador',password:'ClaveTrabajo123',role:'operator'})).data;
  assert.equal(manager.role,'manager');assert.equal(worker.role,'operator');
  const managerCookie=(await app.login('jefa','ClaveJefa12345')).cookie;
  const workerCookie=(await app.login('trabajador','ClaveTrabajo123')).cookie;
  const location=(await app.request('/api/locations','POST',{code:'A-01',name:'Principal'})).data;
  const product=(await app.request('/api/products','POST',{sku:'P-1',barcode:'123456789',name:'Cajas',category:'Embalaje',unit:'unid.',min_stock:5,target_stock:50,cost_cents:10000})).data;
  const first=(await app.request('/api/movements','POST',{type:'inbound',product_id:product.id,destination_location_id:location.id,quantity:120},workerCookie)).data;
  assert.equal(first.actor_name,'Trabajador Uno');
  assert.equal(first.actor_user_id,worker.id);
  await app.request('/api/movements','POST',{type:'outbound',product_id:product.id,source_location_id:location.id,quantity:20});
  const own=(await app.request('/api/movements','GET',undefined,workerCookie)).data;
  assert.equal(own.length,1);
  assert.equal(own[0].actor_user_id,worker.id);
  assert.equal((await app.request('/api/movements','GET',undefined,managerCookie)).data.length,2);
  assert.equal((await app.request('/api/users','GET',undefined,workerCookie)).status,403);
  assert.equal((await app.request('/api/products','POST',{sku:'P-2'},workerCookie)).status,403);
  assert.equal((await app.request('/api/export/movements.csv','GET',undefined,workerCookie)).status,403);
  assert.equal((await app.request('/api/movements','POST',{type:'adjustment',product_id:product.id,source_location_id:location.id,quantity:50},workerCookie)).status,403);
  assert.equal((await app.request('/api/users','GET',undefined,managerCookie)).status,403);
  assert.equal((await app.request('/api/audit','GET',undefined,managerCookie)).status,200);
  const workerOverview=(await app.request('/api/overview','GET',undefined,workerCookie)).data;
  assert.equal(workerOverview.metrics.my_movements_today,1);
  assert.equal(workerOverview.metrics.inventory_value_cents,undefined);
  assert.equal(workerOverview.recent.length,1);
  const managerOverview=(await app.request('/api/overview','GET',undefined,managerCookie)).data;
  assert.equal(managerOverview.metrics.inventory_value_cents,1000000);
  assert.equal(managerOverview.recent.length,2);
  assert.equal((await app.request('/api/products','POST',{sku:'P-2',barcode:'987654321',name:'Cinta',category:'Embalaje',unit:'rollo',min_stock:2,target_stock:20,cost_cents:5000},managerCookie)).status,201);
  const count=(await app.request('/api/movements','POST',{type:'adjustment',product_id:product.id,source_location_id:location.id,quantity:90},managerCookie));
  assert.equal(count.status,201);
  assert.equal(count.data.actor_name,'Jefa de bodega');
});

test('sesiones, bloqueo y desactivación se aplican en el servidor', async t => {
  const app=await fixture();t.after(app.close);
  assert.equal((await app.request('/api/setup/status')).data.requires_setup,false);
  assert.equal((await app.request('/api/setup','POST',{name:'Otro',username:'otro',password:'OtraClave12345'})).status,409);
  const worker=(await app.request('/api/users','POST',{name:'Trabajador Dos',username:'dos',password:'ClaveTrabajo456',role:'operator'})).data;
  await app.request('/api/users','POST',{name:'Trabajador Tres',username:'tres',password:'ClaveTrabajo789',role:'operator'});
  for(let i=0;i<5;i++) assert.equal((await app.login('tres','incorrecta')).status,401);
  assert.equal((await app.login('tres','ClaveTrabajo789')).status,429);
  const workerCookie=(await app.login('dos','ClaveTrabajo456')).cookie;
  assert.equal((await app.request('/api/auth/me','GET',undefined,workerCookie)).data.user.username,'dos');
  assert.equal((await app.request('/api/auth/me','GET',undefined,'')).status,401);
  assert.equal((await app.request(`/api/users/${worker.id}`,'PATCH',{name:'Trabajador Dos',username:'dos',role:'operator',active:false})).status,200);
  assert.equal((await app.request('/api/auth/me','GET',undefined,workerCookie)).status,401);
  assert.equal((await app.request('/api/insights','GET',undefined,'')).status,401);
  assert.equal((await app.request('/api/export/movements.csv','GET',undefined,workerCookie)).status,401);
  assert.equal((await app.request('/api/auth/change-password','POST',{current_password:'ClaveSegura1234',new_password:'NuevaClaveSegura987'})).status,200);
  assert.equal((await app.request('/api/auth/me')).status,401);
  assert.equal((await app.login('admin','ClaveSegura1234')).status,401);
  assert.equal((await app.login('admin','NuevaClaveSegura987')).status,200);
});
