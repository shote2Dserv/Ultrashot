const express = require('express');
const app = express();
const http = require('http').createServer(app);
const io = require('socket.io')(http, { cors: { origin: '*' } });
const jwt = require('jsonwebtoken');
const { registerUser, loginUser, getUserById, setUserRole } = require('./db');

const JWT_SECRET = 'neon_shooter_secret_2024';
app.use(express.json());

// Разрешаем CORS для APK и браузеров
app.use((req, res, next) => {
  res.header("Access-Control-Allow-Origin", "*");
  res.header("Access-Control-Allow-Headers", "Origin, X-Requested-With, Content-Type, Accept, Authorization");
  res.header("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  if (req.method === 'OPTIONS') return res.sendStatus(200);
  next();
});

// ===== РЕГИСТРАЦИЯ И ВХОД =====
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

// ===== SOCKET.IO (ИГРА, ЛОББИ, ЧАТ) =====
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
  // Создать комнату
  socket.on('create_room', () => {
    const roomId = Math.random().toString(36).substring(2, 8).toUpperCase();
    rooms[roomId] = { players: [{ id: socket.id, user: socket.user, mutedUntil: 0 }], messages: [] };
    socket.join(roomId);
    socket.roomId = roomId;
    socket.emit('room_created', { roomId });
    io.to(roomId).emit('players_update', getPlayersList(roomId));
  });

  // Войти в комнату
  socket.on('join_room', ({ roomId }) => {
    const room = rooms[roomId];
    if (!room) return socket.emit('error_msg', 'Комната не найдена');
    if (room.players.length >= 3) return socket.emit('error_msg', 'Комната полна (макс 3)');
    room.players.push({ id: socket.id, user: socket.user, mutedUntil: 0 });
    socket.join(roomId);
    socket.roomId = roomId;
    socket.emit('room_joined', { roomId, messages: room.messages.slice(-20) });
    io.to(roomId).emit('players_update', getPlayersList(roomId));
  });

  // Начать игру (только создатель)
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

  // Релей координат игрока
  socket.on('player_update', ({ roomId, data }) => {
    socket.to(roomId).emit('opponent_update', data);
  });

  // Релей выстрелов
  socket.on('shoot', ({ roomId, bullet }) => {
    socket.to(roomId).emit('opponent_shoot', bullet);
  });

  // ЧАТ И КОМАНДЫ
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
        if (target.user.role === 'creator' && myRole !== 'creator') return socket.emit('error_msg', 'Нельзя кикнуть Создателя');
        io.to(target.id).emit('kicked');
        room.players = room.players.filter(p => p.id !== target.id);
        io.to(socket.roomId).emit('players_update', getPlayersList(socket.roomId));
        io.to(socket.roomId).emit('chat_message', { name: 'СИСТЕМА', role: 'admin', color: '#ff0000', text: 'Игрок ' + target.user.username + ' кикнут.', time: Date.now() });
      }
      else if (cmd === 'mute') {
        if (!isMod) return socket.emit('error_msg', 'Нет прав (нужен Модер+)');
        if (!target) return socket.emit('error_msg', 'Игрок не найден');
        target.mutedUntil = Date.now() + 5 * 60 * 1000;
        io.to(socket.roomId).emit('players_update', getPlayersList(socket.roomId));
        io.to(socket.roomId).emit('chat_message', { name: 'СИСТЕМА', role: 'admin', color: '#ff0000', text: 'Игрок ' + target.user.username + ' замьючен на 5 мин.', time: Date.now() });
      }
      else if (cmd === 'role') {
        if (!isAdmin) return socket.emit('error_msg', 'Нет прав (нужен Админ+)');
        if (!target) return socket.emit('error_msg', 'Игрок не найден');
        const validRoles = ['player', 'helper', 'moderator', 'admin'];
        if (myRole === 'creator') validRoles.push('creator');
        if (!validRoles.includes(value)) return socket.emit('error_msg', 'Неверная роль');
        if (target.user.role === 'creator' && myRole !== 'creator') return socket.emit('error_msg', 'Нельзя менять роль Создателя');
        setUserRole(target.user.id, value);
        target.user.role = value;
        io.to(socket.roomId).emit('players_update', getPlayersList(socket.roomId));
        io.to(socket.roomId).emit('chat_message', { name: 'СИСТЕМА', role: 'admin', color: '#ff0000', text: target.user.username + ' теперь ' + value, time: Date.now() });
      }
      else if (cmd === 'code') {
        socket.emit('chat_message', { name: 'СИСТЕМА', role: 'admin', color: '#00ffff', text: 'Код комнаты: ' + socket.roomId, time: Date.now() });
      }
      else if (cmd === 'createcode') {
        if (myRole !== 'creator') return socket.emit('error_msg', 'Только Создатель может создавать комнаты через чат');
        if (rooms[socket.roomId]) {
          io.to(socket.roomId).emit('kicked');
          delete rooms[socket.roomId];
        }
        const newRoomId = Math.random().toString(36).substring(2, 8).toUpperCase();
        rooms[newRoomId] = { players: [{ id: socket.id, user: socket.user, mutedUntil: 0 }], messages: [] };
        socket.join(newRoomId);
        socket.roomId = newRoomId;
        socket.emit('room_created', { roomId: newRoomId });
        io.to(newRoomId).emit('players_update', getPlayersList(newRoomId));
      }
      else {
        socket.emit('error_msg', 'Неизвестная команда. Доступно: /kick, /mute, /role, /code, /createcode');
      }
      return;
    }

    const msg = { name: socket.user.username, role: socket.user.role, color: ROLE_COLORS[socket.user.role], text, time: Date.now() };
    room.messages.push(msg);
    if (room.messages.length > 100) room.messages.shift();
    io.to(socket.roomId).emit('chat_message', msg);
  });

  // Отключение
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
  return room.players.map(p => ({ id: p.id, name: p.user.username, role: p.user.role, color: ROLE_COLORS[p.user.role], muted: p.mutedUntil > Date.now() }));
}

const PORT = process.env.PORT || 10000;
http.listen(PORT, '0.0.0.0', () => console.log('Сервер на порту', PORT));
