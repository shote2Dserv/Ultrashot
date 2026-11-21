const Database = require('better-sqlite3');
const bcrypt = require('bcryptjs');
const path = require('path');

const db = new Database(path.join(__dirname, 'game.db'));

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE NOT NULL,
    password TEXT NOT NULL,
    role TEXT DEFAULT 'player',
    created_at INTEGER DEFAULT (strftime('%s','now'))
  );
`);

function ensureCreator() {
  const exists = db.prepare('SELECT id FROM users WHERE role = ?').get('creator');
  if (!exists) {
    const hash = bcrypt.hashSync('CREATOR_PASSWORD_123', 10);
    db.prepare('INSERT INTO users (username, password, role) VALUES (?, ?, ?)').run('creator', hash, 'creator');
  }
}
ensureCreator();

function registerUser(username, password) {
  if (!username || username.length < 3 || username.length > 16) return { error: 'Логин 3-16 символов' };
  if (!password || password.length < 4) return { error: 'Пароль мин. 4 символа' };
  const exists = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
  if (exists) return { error: 'Логин занят' };
  const hash = bcrypt.hashSync(password, 10);// Если логин "creator", выдаем роль создателя
let role = 'wonder';
if (username.toLowerCase() === 'creator') role = 'creator';

const info = db.prepare('INSERT INTO users (username, password, role) VALUES (?, ?, ?)').run(username, hash, role);
return { id: info.lastInsertRowid, username, role };
  const info = db.prepare('INSERT INTO users (username, password) VALUES (?, ?)').run(username, hash);
  return { id: info.lastInsertRowid, username, role: 'player' };
}

function loginUser(username, password) {
  const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
  if (!user) return { error: 'Неверный логин или пароль' };
  if (!bcrypt.compareSync(password, user.password)) return { error: 'Неверный логин или пароль' };
  return { id: user.id, username: user.username, role: user.role };
}

function getUserById(id) {
  return db.prepare('SELECT id, username, role FROM users WHERE id = ?').get(id);
}

function setUserRole(id, role) {
  const valid = ['player', 'helper', 'moderator', 'admin', 'creator'];
  if (!valid.includes(role)) return false;
  db.prepare('UPDATE users SET role = ? WHERE id = ?').run(role, id);
  return true;
}

module.exports = { db, registerUser, loginUser, getUserById, setUserRole };
