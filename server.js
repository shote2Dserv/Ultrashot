const express = require('express');
const app = express();
const http = require('http').createServer(app);
const io = require('socket.io')(http, { cors: { origin: '*' } });
const jwt = require('jsonwebtoken');
const { registerUser, loginUser, getUserById, setUserRole, createPromo, usePromo, deletePromo, purchaseWeapon, equipWeapon, buySkin, equipSkin, recordRun, claimPass, unlockEasterEgg, leaderboard, PASS_TIERS, SKINS, db } = require('./db');

const JWT_SECRET = 'neon_shooter_secret_2024';

// Цены оружия задаются только на сервере — клиент не может подменить стоимость.
const WEAPON_PRICES = {
  shotgun: 150,
  smg: 220,
  sniper: 350,
  rocket: 500,
  laser: 650,
  tesla: 850,
  minigun: 1000,
  plasmacutter: 1200,
  ioncannon: 1600,
  voidreaper: 2200
};
app.use(express.json());

// CORS
app.use((req, res, next) => {
  res.header("Access-Control-Allow-Origin", "*");
  res.header("Access-Control-Allow-Headers", "Origin, X-Requested-With, Content-Type, Accept, Authorization");
  res.header("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  if (req.method === 'OPTIONS') return res.sendStatus(200);
  next();
});

// ===== API =====
app.post('/api/register', (req, res) => {
  const { username, password } = req.body;
  const result = registerUser(username, password);
  if (result.error) return res.status(400).json(result);
  const token = jwt.sign({ id: result.id }, JWT_SECRET, { expiresIn: '7d' });
  res.json({ token, username: result.username, role: result.role });
});

app.post('/api/login', (req, res) => {
  const { username, password } = req.body;
  const result = loginUser(username, password);
  if (result.error) return res.status(400).json(result);
  const token = jwt.sign({ id: result.id }, JWT_SECRET, { expiresIn: '7d' });
  res.json({ token, username: result.username, role: result.role });
});

app.get('/api/me', (req, res) => {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'Нет токена' });
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    const user = getUserById(decoded.id);
    if (!user) return res.status(404).json({ error: 'Не найден' });
    res.json(user);
  } catch { res.status(401).json({ error: 'Неверный токен' }); }
});

app.post('/api/save_run', (req, res) => {
  const user = readAuthUser(req, res); if (!user) return;
  try { const result = recordRun(user.id, { score: req.body.score, kills: req.body.kills, wave: req.body.wave });
    if (result.error) return res.status(400).json(result);
    res.json({ success: true, earned: result.earned, xp: result.xp, user: result.user });
  } catch (e) { console.error('save_run', e); res.status(500).json({ error: 'Не удалось сохранить результат' }); }
});

app.post('/api/buy_upg', (req, res) => {
  const user = readAuthUser(req, res); if (!user) return;
  const { upgId } = req.body || {}; const costs = { hp: 5, dmg: 10 };
  if (!Object.prototype.hasOwnProperty.call(costs, upgId)) return res.status(400).json({ error: 'Неизвестное улучшение' });
  const cost = costs[upgId]; const col = upgId === 'hp' ? 'upg_hp' : 'upg_dmg';
  const result = db.prepare(`UPDATE users SET crystals=crystals-?, ${col}=${col}+1 WHERE id=? AND crystals>=?`).run(cost, user.id, cost);
  if (!result.changes) return res.status(400).json({ error: 'Недостаточно кристаллов' });
  res.json(getUserById(user.id));
});

app.post('/api/activate_promo', (req, res) => {
  const { token, code } = req.body;
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    const result = usePromo(decoded.id, code);
    if (result.error) return res.status(400).json(result);
    const user = getUserById(decoded.id);
    res.json({ success: true, crystals: result.crystals, newBalance: user.crystals });
  } catch { res.status(401).json({ error: 'Ошибка' }); }
});

// Админские API
app.post('/api/admin/crystals', (req, res) => {
  const { token, target, amount } = req.body;
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    const admin = getUserById(decoded.id);
    if (admin.role !== 'creator' && admin.role !== 'admin') return res.status(403).json({ error: 'Нет прав' });
    const { db } = require('./db');
    const user = db.prepare('SELECT * FROM users WHERE username = ?').get(target);
    if (!user) return res.status(404).json({ error: 'Игрок не найден' });
    db.prepare('UPDATE users SET crystals = crystals + ? WHERE id = ?').run(amount, user.id);
    res.json({ success: true });
  } catch { res.status(401).json({ error: 'Ошибка' }); }
});

app.post('/api/admin/role', (req, res) => {
  const { token, target, role } = req.body;
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    const admin = getUserById(decoded.id);
    if (admin.role !== 'creator' && admin.role !== 'admin') return res.status(403).json({ error: 'Нет прав' });
    const { db } = require('./db');
    const user = db.prepare('SELECT * FROM users WHERE username = ?').get(target);
    if (!user) return res.status(404).json({ error: 'Игрок не найден' });
    const validRoles = ['player', 'helper', 'moderator', 'admin'];
    if (admin.role === 'creator') validRoles.push('creator');
    if (!validRoles.includes(role)) return res.status(400).json({ error: 'Неверная роль' });
    db.prepare('UPDATE users SET role = ? WHERE id = ?').run(role, user.id);
    res.json({ success: true });
  } catch { res.status(401).json({ error: 'Ошибка' }); }
});

app.post('/api/admin/createpromo', (req, res) => {
  const { token, amount } = req.body;
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    const admin = getUserById(decoded.id);
    if (admin.role !== 'creator' && admin.role !== 'admin') return res.status(403).json({ error: 'Нет прав' });
    
    const code = 'PROMO-' + Math.random().toString(36).substring(2, 6).toUpperCase() + '-' + amount;
    if (createPromo(code, amount, admin.id)) {
      res.json({ success: true, code });
    } else {
      res.status(500).json({ error: 'Ошибка при создании' });
    }
  } catch { res.status(401).json({ error: 'Ошибка' }); }
});

app.post('/api/admin/deletepromo', (req, res) => {
  const { token, code } = req.body;
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    const admin = getUserById(decoded.id);
    if (admin.role !== 'creator' && admin.role !== 'admin') return res.status(403).json({ error: 'Нет прав' });
    
    const result = deletePromo(code);
    if (result.error) return res.status(400).json(result);
    res.json({ success: true });
  } catch { res.status(401).json({ error: 'Ошибка' }); }
});

// ===== МАГАЗИН ОРУЖИЯ =====
// Поддерживает токен как в Authorization: Bearer ... так и в req.body.token.
function readAuthUser(req, res) {
  const token = req.headers.authorization?.split(' ')[1] || req.body?.token;
  if (!token) {
    res.status(401).json({ error: 'Нет токена' });
    return null;
  }

  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    const user = getUserById(decoded.id);
    if (!user) {
      res.status(404).json({ error: 'Пользователь не найден' });
      return null;
    }
    return user;
  } catch {
    res.status(401).json({ error: 'Неверный токен' });
    return null;
  }
}

// Получить баланс, купленное и выбранное оружие.
app.get('/api/shop/weapons', (req, res) => {
  const user = readAuthUser(req, res);
  if (!user) return;

  res.json({
    weapons: WEAPON_PRICES,
    user: {
      crystals: user.crystals,
      owned_weapons: user.owned_weapons,
      equipped_weapon: user.equipped_weapon
    }
  });
});

// Купить оружие. Цена берётся только из серверного каталога.
app.post('/api/shop/buy', (req, res) => {
  const user = readAuthUser(req, res);
  if (!user) return;

  const { weaponId } = req.body || {};
  const price = WEAPON_PRICES[weaponId];
  if (!price) return res.status(400).json({ error: 'Неизвестное оружие' });

  try {
    const result = purchaseWeapon(user.id, weaponId, price);
    if (result.error) return res.status(400).json(result);
    return res.json({
      success: true,
      message: 'Оружие куплено и экипировано!',
      user: result.user
    });
  } catch (error) {
    console.error('Ошибка покупки оружия:', error);
    return res.status(500).json({ error: 'Не удалось купить оружие' });
  }
});

// Выбрать уже купленное оружие.
app.post('/api/shop/equip', (req, res) => {
  const user = readAuthUser(req, res);
  if (!user) return;

  const { weaponId } = req.body || {};
  if (!Object.prototype.hasOwnProperty.call(WEAPON_PRICES, weaponId)) {
    return res.status(400).json({ error: 'Неизвестное оружие' });
  }

  try {
    const result = equipWeapon(user.id, weaponId);
    if (result.error) return res.status(400).json(result);
    return res.json({
      success: true,
      message: 'Оружие экипировано!',
      user: result.user
    });
  } catch (error) {
    console.error('Ошибка выбора оружия:', error);
    return res.status(500).json({ error: 'Не удалось выбрать оружие' });
  }
});

// ===== NEON ULTRA 5.15: ПРОФИЛЬ, СКИНЫ, ПРОПУСК, РЕЙТИНГ =====
function sendLeaderboard(req, res) {
  try {
    const rows = leaderboard();
    return res.json({ leaderboard: Array.isArray(rows) ? rows : [] });
  } catch (error) {
    console.error('Ошибка таблицы лидеров:', error);
    return res.status(500).json({ error: 'Не удалось загрузить таблицу лидеров' });
  }
}
app.get('/api/stats/leaderboard', sendLeaderboard);
// Совместимость со старым адресом API.
app.get('/api/leaderboard', sendLeaderboard);
app.get('/api/battlepass', (req, res) => {
  const user = readAuthUser(req, res); if (!user) return;
  res.json({ xp: user.xp, level: user.level, claims: user.pass_claims, tiers: PASS_TIERS, daily: { kills: user.daily_kills, waves: user.daily_waves, score: user.daily_score, date: user.daily_date } });
});
app.post('/api/battlepass/claim', (req, res) => {
  const user = readAuthUser(req, res); if (!user) return;
  const result = claimPass(user.id, req.body?.tierId); if (result.error) return res.status(400).json(result);
  res.json({ success: true, user: result.user, message: result.message });
});
app.get('/api/skins', (req, res) => {
  const user = readAuthUser(req, res); if (!user) return;
  res.json({ skins: SKINS, user: { crystals: user.crystals, skin: user.skin, owned_skins: user.owned_skins } });
});
app.post('/api/skins/buy', (req, res) => {
  const user = readAuthUser(req, res); if (!user) return;
  const result = buySkin(user.id, req.body?.skinId); if (result.error) return res.status(400).json(result);
  res.json({ success: true, user: result.user });
});
app.post('/api/skins/equip', (req, res) => {
  const user = readAuthUser(req, res); if (!user) return;
  const result = equipSkin(user.id, req.body?.skinId); if (result.error) return res.status(400).json(result);
  res.json({ success: true, user: result.user });
});
app.post('/api/easteregg', (req, res) => {
  const user = readAuthUser(req, res); if (!user) return;
  if (req.body?.code !== 'NEON777') return res.status(400).json({ error: 'Неверный код' });
  const result = unlockEasterEgg(user.id); res.json(result);
});

// ===== SOCKET.IO =====
const ROLES = { player: 0, helper: 1, moderator: 2, admin: 3, creator: 4 };
const ROLE_COLORS = { player: '#00ffff', helper: '#00ff88', moderator: '#ffaa00', admin: '#ff0055', creator: '#ff00ff' };
const rooms = {};

io.use((socket, next) => {
  const token = socket.handshake.auth.token;
  if (!token) return next(new Error('Нет токена'));
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    const user = getUserById(decoded.id);
    if (!user) return next(new Error('Пользователь не найден'));
    socket.user = user;
    next();
  } catch { next(new Error('Неверный токен')); }
});

io.on('connection', (socket) => {
  socket.on('create_room', () => {
    const roomId = Math.random().toString(36).substring(2, 8).toUpperCase();
    rooms[roomId] = { players: [{ id: socket.id, user: socket.user, mutedUntil: 0, team: 'NEON' }], messages: [], started: false };
    socket.join(roomId);
    socket.roomId = roomId;
    socket.emit('room_created', { roomId });
    io.to(roomId).emit('players_update', getPlayersList(roomId));
  });

  socket.on('join_room', ({ roomId }) => {
    const room = rooms[roomId];
    if (!room) return socket.emit('error_msg', 'Комната не найдена');
    if (room.players.length >= 6) return socket.emit('error_msg', 'Комната полна (макс 6)');
    room.players.push({ id: socket.id, user: socket.user, mutedUntil: 0, team: room.players.filter(p=>p.team==='CYBER').length <= room.players.filter(p=>p.team==='NEON').length ? 'CYBER' : 'NEON' });
    socket.join(roomId);
    socket.roomId = roomId;
    socket.emit('room_joined', { roomId, messages: room.messages.slice(-20) });
    io.to(roomId).emit('players_update', getPlayersList(roomId));
  });

  socket.on('start_game', ({ roomId }) => {
    const room = rooms[roomId];
    if (!room) return;
    const player = room.players.find(p => p.id === socket.id);
    if (player && (player.user.role === 'creator' || player.user.role === 'admin' || room.players[0].id === socket.id)) {
      io.to(roomId).emit('game_start');
    } else {
      socket.emit('error_msg', 'Только создатель может начать игру');
    }
  });

  socket.on('player_update', ({ roomId, data }) => { const room=rooms[roomId]; if(!room || !data) return; const member=room.players.find(p=>p.id===socket.id); if(!member) return; socket.to(roomId).emit('opponent_update', { ...data, id:socket.id, name:socket.user.username, team:member.team }); });
  socket.on('shoot', ({ roomId, bullet }) => { socket.to(roomId).emit('opponent_shoot', bullet); });

  socket.on('chat_message', ({ text }) => {
    const room = rooms[socket.roomId];
    if (!room) return;
    const player = room.players.find(p => p.id === socket.id);
    if (!player || player.mutedUntil > Date.now()) return socket.emit('error_msg', 'Ты замьючен');
    if (!text || text.length > 200) return;

    if (text.startsWith('/')) {
      const args = text.slice(1).split(' ');
      const cmd = args[0].toLowerCase();
      const targetName = args[1];
      const value = args[2];
      const target = room.players.find(p => p.user.username.toLowerCase() === (targetName || '').toLowerCase());
      
      const myRole = socket.user.role;
      const isAdmin = myRole === 'creator' || myRole === 'admin';
      const isMod = isAdmin || myRole === 'moderator';

      if (cmd === 'kick') {
        if (!isMod) return socket.emit('error_msg', 'Нет прав (нужен Модер+)');
        if (!target) return socket.emit('error_msg', 'Игрок не найден');
        io.to(target.id).emit('kicked');
        room.players = room.players.filter(p => p.id !== target.id);
        io.to(socket.roomId).emit('players_update', getPlayersList(socket.roomId));
      }
      else if (cmd === 'mute') {
        if (!isMod) return socket.emit('error_msg', 'Нет прав (нужен Модер+)');
        if (!target) return socket.emit('error_msg', 'Игрок не найден');
        target.mutedUntil = Date.now() + 5 * 60 * 1000;
        io.to(socket.roomId).emit('players_update', getPlayersList(socket.roomId));
      }
      else if (cmd === 'role') {
        if (!isAdmin) return socket.emit('error_msg', 'Нет прав (нужен Админ+)');
        if (!target) return socket.emit('error_msg', 'Игрок не найден');
        const validRoles = ['player', 'helper', 'moderator', 'admin'];
        if (myRole === 'creator') validRoles.push('creator');
        if (!validRoles.includes(value)) return socket.emit('error_msg', 'Неверная роль');
        setUserRole(target.user.id, value);
        target.user.role = value;
        io.to(socket.roomId).emit('players_update', getPlayersList(socket.roomId));
      }
      else if (cmd === 'createpromo') {
        if (myRole !== 'creator') return socket.emit('error_msg', 'Только Создатель может создавать промокоды');
        const amount = parseInt(args[1]);
        if (isNaN(amount) || amount <= 0) return socket.emit('error_msg', 'Укажи количество кристаллов: /createpromo 20');
        const code = 'PROMO-' + Math.random().toString(36).substring(2, 6).toUpperCase() + '-' + amount;
        if (createPromo(code, amount, socket.user.id)) {
          socket.emit('chat_message', { name: 'СИСТЕМА', role: 'creator', color: '#ffd700', text: '✅ Промокод создан: /code ' + code + ' (дает ' + amount + ' 💎)', time: Date.now() });
        } else {
          socket.emit('error_msg', 'Ошибка при создании промокода');
        }
      }
      else if (cmd === 'code') {
        const promoCode = args[1];
        if (!promoCode) return socket.emit('error_msg', 'Используй: /code PROMO-XXXX');
        const result = usePromo(socket.user.id, promoCode);
        if (result.error) {
          socket.emit('error_msg', result.error);
        } else {
          socket.user.crystals = (socket.user.crystals || 0) + result.crystals;
          socket.emit('update_crystals', socket.user.crystals);
          socket.emit('chat_message', { name: 'СИСТЕМА', role: 'admin', color: '#ffd700', text: '🎉 Промокод активирован! +' + result.crystals + ' 💎', time: Date.now() });
        }
      }
      else if (cmd === 'deletecode') {
        if (myRole !== 'creator') return socket.emit('error_msg', 'Только Создатель может удалять промокоды');
        const codeToDelete = args[1];
        if (!codeToDelete) return socket.emit('error_msg', 'Укажи код: /deletecode PROMO-XXXX');
        const result = deletePromo(codeToDelete);
        if (result.error) {
          socket.emit('error_msg', result.error);
        } else {
          socket.emit('chat_message', { name: 'СИСТЕМА', role: 'creator', color: '#ff0000', text: '🗑 Промокод ' + codeToDelete + ' успешно удален!', time: Date.now() });
        }
      }
      else {
        socket.emit('error_msg', 'Неизвестная команда. Доступно: /kick, /mute, /role, /createpromo, /code, /deletecode');
      }
      return;
    }

    const msg = { name: socket.user.username, role: socket.user.role, color: ROLE_COLORS[socket.user.role], text, time: Date.now() };
    room.messages.push(msg);
    if (room.messages.length > 100) room.messages.shift();
    io.to(socket.roomId).emit('chat_message', msg);
  });

  socket.on('disconnect', () => {
    const room = rooms[socket.roomId];
    if (!room) return;
    room.players = room.players.filter(p => p.id !== socket.id);
    if (room.players.length === 0) delete rooms[socket.roomId];
    else io.to(socket.roomId).emit('players_update', getPlayersList(socket.roomId));
  });
});

function getPlayersList(roomId) {
  const room = rooms[roomId];
  if (!room) return [];
  return room.players.map(p => ({ id: p.id, name: p.user.username, role: p.user.role, color: ROLE_COLORS[p.user.role], team: p.team || 'NEON', muted: p.mutedUntil > Date.now() }));
}

const PORT = process.env.PORT || 10000;
http.listen(PORT, '0.0.0.0', () => console.log('Сервер на порту', PORT));
