const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createStore } = require('../src/db');

test('una base anterior conserva movimientos al agregar responsables', t => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nexo-migration-'));
  t.after(()=>{ for(const name of fs.readdirSync(dir)) fs.unlinkSync(path.join(dir,name));fs.rmdirSync(dir); });
  const file=path.join(dir,'old.sqlite');
  const old=new DatabaseSync(file);
  old.exec(`CREATE TABLE movements (
    id INTEGER PRIMARY KEY, type TEXT NOT NULL, product_id INTEGER NOT NULL,
    source_location_id INTEGER, destination_location_id INTEGER, quantity INTEGER NOT NULL,
    previous_quantity INTEGER NOT NULL DEFAULT 0, new_quantity INTEGER NOT NULL DEFAULT 0,
    destination_previous INTEGER, destination_new INTEGER, reference TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  INSERT INTO movements(type,product_id,destination_location_id,quantity,previous_quantity,new_quantity,reference)
    VALUES ('inbound',1,1,120,0,120,'ANTIGUO-001');`);
  old.close();
  const store=createStore(file,{seed:false});
  assert.equal(store.db.prepare('SELECT COUNT(*) AS n FROM movements').get().n,1);
  assert.equal(store.db.prepare('SELECT actor_user_id FROM movements WHERE id=1').get().actor_user_id,null);
  assert.equal(store.db.prepare('SELECT reference FROM movements WHERE id=1').get().reference,'ANTIGUO-001');
  store.close();
});
