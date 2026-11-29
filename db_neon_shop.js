const Database = require('better-sqlite3');
const bcrypt = require('bcryptjs');
const path = require('path');

const db = new Database(path.join(__dirname, 'game.db'));

// Таблица пользователей
 db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE NOT NULL,
    password TEXT NOT NULL,
    role TEXT DEFAULT 'player',
    crystals INTEGER DEFAULT 0,
    upg_hp INTEGER DEFAULT 0,
    upg_dmg INTEGER DEFAULT 0,
    created_at INTEGER DEFAULT (strftime('%s','now'))
  );
`);

// Миграция для существующих баз: постоянный арсенал аккаунта.
const userColumns = db.prepare('PRAGMA table_info(users)').all().map(c => c.name);
if (!userColumns.includes('owned_weapons')) db.exec("ALTER TABLE users ADD COLUMN owned_weapons TEXT NOT NULL DEFAULT '[\"pistol\"]'");
if (!userColumns.includes('equipped_weapon')) db.exec("ALTER TABLE users ADD COLUMN equipped_weapon TEXT NOT NULL DEFAULT 'pistol'");

// Таблица промокодов
 db.exec(`
  CREATE TABLE IF NOT EXISTS promocodes (
    code TEXT PRIMARY KEY,
    crystals INTEGER NOT NULL,
    creator_id INTEGER NOT NULL,
    created_at INTEGER DEFAULT (strftime('%s','now'))
  );
`);

// Таблица активаций промокодов
 db.exec(`
  CREATE TABLE IF NOT EXISTS user_promos (
    user_id INTEGER NOT NULL,
    code TEXT NOT NULL,
    PRIMARY KEY (user_id, code)
  );
`);

function parseWeapons(value) {
  try { const parsed = JSON.parse(value || '["pistol"]'); return Array.isArray(parsed) ? [...new Set(['pistol', ...parsed])] : ['pistol']; }
  catch { return ['pistol']; }
}
function publicUser(row) {
  if (!row) return null;
  return { id: row.id, username: row.username, role: row.role, crystals: row.crystals,
    upg_hp: row.upg_hp, upg_dmg: row.upg_dmg,
    owned_weapons: parseWeapons(row.owned_weapons), equipped_weapon: row.equipped_weapon || 'pistol' };
}

// Создатель
function ensureCreator() {
  const exists = db.prepare('SELECT id FROM users WHERE role = ?').get('creator');
  if (!exists) {
    const hash = bcrypt.hashSync('CREATOR_PASSWORD_123', 10);
    db.prepare('INSERT INTO users (username, password, role) VALUES (?, ?, ?)').run('creator', hash, 'creator');
    console.log('Создан аккаунт: creator / CREATOR_PASSWORD_123');
  }
}
ensureCreator();

function registerUser(username, password) {
  if (!username || username.length < 3 || username.length > 16) return { error: 'Логин 3-16 символов' };
  if (!password || password.length < 4) return { error: 'Пароль мин. 4 символа' };
  const exists = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
  if (exists) return { error: 'Логин занят' };
  const hash = bcrypt.hashSync(password, 10);
  const role = username.toLowerCase() === 'creator' ? 'creator' : 'player';
  const info = db.prepare('INSERT INTO users (username, password, role) VALUES (?, ?, ?)').run(username, hash, role);
  return publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid));
}

function loginUser(username, password) {
  const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
  if (!user || !bcrypt.compareSync(password, user.password)) return { error: 'Неверный логин или пароль' };
  return publicUser(user);
}

function getUserById(id) { return publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(id)); }

function setUserRole(id, role) {
  const valid = ['player', 'helper', 'moderator', 'admin', 'creator'];
  if (!valid.includes(role)) return false;
  db.prepare('UPDATE users SET role = ? WHERE id = ?').run(role, id);
  return true;
}

// Безопасная покупка: цена и ID оружия проверяются сервером, списание и выдача атомарны.
function purchaseWeapon(userId, weaponId, price) {
  const buy = db.transaction(() => {
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    if (!user) return { error: 'Пользователь не найден' };
    const owned = parseWeapons(user.owned_weapons);
    if (owned.includes(weaponId)) return { error: 'Это оружие уже куплено' };
    if (!Number.isSafeInteger(price) || price < 1) return { error: 'Неверная цена' };
    if (user.crystals < price) return { error: 'Недостаточно кристаллов' };
    owned.push(weaponId);
    db.prepare('UPDATE users SET crystals = crystals - ?, owned_weapons = ?, equipped_weapon = ? WHERE id = ?')
      .run(price, JSON.stringify(owned), weaponId, userId);
    return { user: getUserById(userId) };
  });
  return buy();
}

function equipWeapon(userId, weaponId) {
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
  if (!user) return { error: 'Пользователь не найден' };
  if (!parseWeapons(user.owned_weapons).includes(weaponId)) return { error: 'Оружие ещё не куплено' };
  db.prepare('UPDATE users SET equipped_weapon = ? WHERE id = ?').run(weaponId, userId);
  return { user: getUserById(userId) };
}

function createPromo(code, crystals, creatorId) {
  try { db.prepare('INSERT INTO promocodes (code, crystals, creator_id) VALUES (?, ?, ?)').run(code, crystals, creatorId); return true; }
  catch { return false; }
}
function usePromo(userId, code) {
  const promo = db.prepare('SELECT * FROM promocodes WHERE code = ?').get(code);
  if (!promo) return { error: 'Промокод не найден' };
  const used = db.prepare('SELECT * FROM user_promos WHERE user_id = ? AND code = ?').get(userId, code);
  if (used) return { error: 'Ты уже активировал этот промокод' };
  const redeem = db.transaction(() => {
    db.prepare('INSERT INTO user_promos (user_id, code) VALUES (?, ?)').run(userId, code);
    db.prepare('UPDATE users SET crystals = crystals + ? WHERE id = ?').run(promo.crystals, userId);
  });
  try { redeem(); } catch { return { error: 'Не удалось активировать промокод' }; }
  return { success: true, crystals: promo.crystals };
}
function deletePromo(code) {
  const promo = db.prepare('SELECT * FROM promocodes WHERE code = ?').get(code);
  if (!promo) return { error: 'Промокод не найден' };
  db.prepare('DELETE FROM promocodes WHERE code = ?').run(code);
  db.prepare('DELETE FROM user_promos WHERE code = ?').run(code);
  return { success: true };
}

module.exports = { db, registerUser, loginUser, getUserById, setUserRole, createPromo, usePromo, deletePromo, purchaseWeapon, equipWeapon };
