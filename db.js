const Database = require('better-sqlite3');
const bcrypt = require('bcryptjs');
const path = require('path');

// Создаём файл базы данных (game.db) в папке с сервером
const db = new Database(path.join(__dirname, 'game.db'));

// Создаём таблицу игроков, если её ещё нет
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE NOT NULL,
    password TEXT NOT NULL,
    role TEXT DEFAULT 'player',
    created_at INTEGER DEFAULT (strftime('%s','now'))
  );
`);

// Автоматически создаём аккаунт Создателя при первом запуске
function ensureCreator() {
  const exists = db.prepare('SELECT id FROM users WHERE role = ?').get('creator');
  if (!exists) {
    // Пароль по умолчанию: CREATOR_PASSWORD_123 (можешь поменять)
    const hash = bcrypt.hashSync('CREATOR_PASSWORD_123', 10);
    db.prepare('INSERT INTO users (username, password, role) VALUES (?, ?, ?)')
      .run('creator', hash, 'creator');
    console.log('Создан аккаунт: creator / CREATOR_PASSWORD_123');
  }
}
ensureCreator();

// Функция регистрации
function registerUser(username, password) {
  if (!username || username.length < 3 || username.length > 16) {
    return { error: 'Логин должен быть от 3 до 16 символов' };
  }
  if (!password || password.length < 4) {
    return { error: 'Пароль минимум 4 символа' };
  }
  
  const exists = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
  if (exists) return { error: 'Этот логин уже занят' };
  
  const hash = bcrypt.hashSync(password, 10);
  const info = db.prepare('INSERT INTO users (username, password) VALUES (?, ?)').run(username, hash);
  
  return { id: info.lastInsertRowid, username, role: 'player' };
}

// Функция входа
function loginUser(username, password) {
  const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
  if (!user) return { error: 'Неверный логин или пароль' };
  
  if (!bcrypt.compareSync(password, user.password)) {
    return { error: 'Неверный логин или пароль' };
  }
  
  return { id: user.id, username: user.username, role: user.role };
}

// Получить пользователя по ID
function getUserById(id) {
  return db.prepare('SELECT id, username, role FROM users WHERE id = ?').get(id);
}

// Сменить роль (для админов и создателя)
function setUserRole(id, role) {
  const validRoles = ['player', 'helper', 'moderator', 'admin', 'creator'];
  if (!validRoles.includes(role)) return false;
  
  db.prepare('UPDATE users SET role = ? WHERE id = ?').run(role, id);
  return true;
}

module.exports = { db, registerUser, loginUser, getUserById, setUserRole };
