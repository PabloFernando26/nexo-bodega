const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/server');

async function fixture() {
  const app = createApp({ dbPath:':memory:', seed:false });
  await new Promise(resolve => app.server.listen(0,'127.0.0.1',resolve));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const request = async (path, method='GET', data) => {
    const response = await fetch(base+path,{method,headers:data?{'Content-Type':'application/json'}:{},body:data?JSON.stringify(data):undefined});
    return { status:response.status, data:await response.json() };
  };
  return { ...app, base, request, close:async()=>{await new Promise(resolve=>app.server.close(resolve));app.store.close();} };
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
  const csv=await fetch(app.base+'/api/export/products.csv');
  assert.equal(csv.status,200);
  assert.match(await csv.text(),/Código de barras/);
});
