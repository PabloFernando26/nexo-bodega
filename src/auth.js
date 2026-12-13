const crypto = require('node:crypto');
const { AppError } = require('./db');

const ROLES = ['admin', 'manager', 'operator'];
const publicUser = user => user && ({ id:user.id, name:user.name, username:user.username, role:user.role, active:!!user.active, created_at:user.created_at });
const tokenHash = token => crypto.createHash('sha256').update(token).digest('hex');
const passwordHash = password => {
  const salt = crypto.randomBytes(24).toString('hex');
  return `${salt}:${crypto.scryptSync(password,salt,64).toString('hex')}`;
};
const validPassword = (password, stored) => {
  const [salt,hash] = String(stored || '').split(':');
  if (!salt || !hash) return false;
  const expected = Buffer.from(hash,'hex');
  const actual = crypto.scryptSync(password,salt,expected.length);
  return expected.length === actual.length && crypto.timingSafeEqual(expected,actual);
};
const requirePassword = password => {
  if (typeof password !== 'string' || password.length < 12 || password.length > 128) throw new AppError('La contraseña debe tener entre 12 y 128 caracteres.');
  return password;
};
const userInput = (input, withPassword = true) => {
  const name = String(input.name ?? '').trim();
  const username = String(input.username ?? '').trim().toLowerCase();
  const role = String(input.role ?? 'operator');
  if (name.length < 2 || name.length > 80) throw new AppError('El nombre debe tener entre 2 y 80 caracteres.');
  if (!/^[a-z0-9._-]{3,40}$/.test(username)) throw new AppError('El usuario debe tener entre 3 y 40 caracteres: letras, números, punto, guion o guion bajo.');
  if (!ROLES.includes(role)) throw new AppError('Rol inválido.');
  return { name, username, role, ...(withPassword ? { password:requirePassword(input.password) } : {}) };
};

function createAuth(db) {
  const countUsers = () => db.prepare('SELECT COUNT(*) AS n FROM users').get().n;
  const getUser = id => db.prepare('SELECT * FROM users WHERE id=?').get(id);
  const listUsers = () => db.prepare('SELECT id,name,username,role,active,created_at FROM users ORDER BY name').all().map(publicUser);
  const audit = (actorId, action, entity, entityId, detail = '') => db.prepare(`INSERT INTO audit_log(actor_user_id,action,entity,entity_id,detail)
    VALUES (?,?,?,?,?)`).run(actorId,action,entity,entityId,String(detail).slice(0,500));
  const listAudit = (limit = 100) => db.prepare(`SELECT a.*, COALESCE(u.name,'Sistema / demo') AS actor_name
    FROM audit_log a LEFT JOIN users u ON u.id=a.actor_user_id ORDER BY a.id DESC LIMIT ?`).all(Math.min(Math.max(Number(limit)||100,1),500));

  function insertUser(input, actorId = null) {
    const user = userInput(input);
    try {
      const result = db.prepare('INSERT INTO users(name,username,password_hash,role) VALUES (?,?,?,?)')
        .run(user.name,user.username,passwordHash(user.password),user.role);
      const id=Number(result.lastInsertRowid);
      audit(actorId,'user.created','user',id,`Rol: ${user.role}`);
      return publicUser(getUser(id));
    } catch (error) {
      if (error.errstr === 'constraint failed') throw new AppError('Ese nombre de usuario ya existe.',409);
      throw error;
    }
  }
  function setup(input) {
    db.exec('BEGIN IMMEDIATE');
    try {
      if (countUsers()) throw new AppError('La configuración inicial ya se completó.',409);
      const user=insertUser({ ...input, role:'admin' });
      db.exec('COMMIT');
      return user;
    } catch(error) { db.exec('ROLLBACK'); throw error; }
  }
  function login(username,password) {
    const normalized=String(username ?? '').trim().toLowerCase();
    const user=db.prepare('SELECT * FROM users WHERE username=?').get(normalized);
    if (!user || !user.active || typeof password !== 'string') throw new AppError('Usuario o contraseña incorrectos.',401);
    if (user.locked_until && db.prepare("SELECT ? > datetime('now') AS locked").get(user.locked_until).locked) throw new AppError('Cuenta temporalmente bloqueada. Intenta en 15 minutos.',429);
    if (!validPassword(password,user.password_hash)) {
      db.prepare(`UPDATE users SET failed_attempts=failed_attempts+1,
        locked_until=CASE WHEN failed_attempts+1 >= 5 THEN datetime('now','+15 minutes') ELSE NULL END WHERE id=?`).run(user.id);
      throw new AppError('Usuario o contraseña incorrectos.',401);
    }
    db.prepare('UPDATE users SET failed_attempts=0,locked_until=NULL WHERE id=?').run(user.id);
    db.prepare("DELETE FROM sessions WHERE expires_at <= datetime('now')").run();
    const token=crypto.randomBytes(32).toString('base64url');
    db.prepare("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES (?,?,datetime('now','+8 hours'))").run(tokenHash(token),user.id);
    audit(user.id,'auth.login','user',user.id);
    return { user:publicUser(user), token };
  }
  function authenticate(token) {
    if (!token) return null;
    const user=db.prepare(`SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id
      WHERE s.token_hash=? AND s.expires_at > datetime('now') AND u.active=1`).get(tokenHash(token));
    return publicUser(user);
  }
  function logout(token, actorId) {
    if (token) db.prepare('DELETE FROM sessions WHERE token_hash=?').run(tokenHash(token));
    if (actorId) audit(actorId,'auth.logout','user',actorId);
  }
  function updateUser(id, input, actorId) {
    const old=getUser(id);
    if (!old) throw new AppError('Usuario no encontrado.',404);
    const user=userInput({ ...old, ...input }, false);
    const active=input.active === undefined ? !!old.active : input.active === true;
    if (id === actorId && (!active || user.role !== 'admin')) throw new AppError('No puedes quitar tu propia cuenta de administrador.');
    if (old.role === 'admin' && (user.role !== 'admin' || !active) && db.prepare("SELECT COUNT(*) AS n FROM users WHERE role='admin' AND active=1").get().n <= 1) {
      throw new AppError('Debe quedar al menos un administrador activo.');
    }
    const newPassword = input.password ? requirePassword(input.password) : null;
    try {
      db.prepare('UPDATE users SET name=?,username=?,role=?,active=?,password_hash=COALESCE(?,password_hash),failed_attempts=0,locked_until=NULL WHERE id=?')
        .run(user.name,user.username,user.role,active?1:0,newPassword?passwordHash(newPassword):null,id);
      if (!active || newPassword) db.prepare('DELETE FROM sessions WHERE user_id=?').run(id);
      audit(actorId,'user.updated','user',id,`Rol: ${user.role}; activo: ${active}; contraseña restablecida: ${!!newPassword}`);
      return publicUser(getUser(id));
    } catch(error) {
      if (error.errstr === 'constraint failed') throw new AppError('Ese nombre de usuario ya existe.',409);
      throw error;
    }
  }
  function changePassword(id, currentPassword, newPassword) {
    const user=getUser(id);
    if (!user || !validPassword(String(currentPassword ?? ''),user.password_hash)) throw new AppError('La contraseña actual es incorrecta.',401);
    requirePassword(newPassword);
    db.prepare('UPDATE users SET password_hash=?,failed_attempts=0,locked_until=NULL WHERE id=?').run(passwordHash(newPassword),id);
    db.prepare('DELETE FROM sessions WHERE user_id=?').run(id);
    audit(id,'auth.password_changed','user',id);
  }
  return { countUsers,setup,login,authenticate,logout,insertUser,listUsers,updateUser,changePassword,audit,listAudit };
}

module.exports = { createAuth, ROLES };
