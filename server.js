const express = require('express');
const app = express();
const http = require('http').createServer(app);
const io = require('socket.io')(http, { cors: { origin: '*' } });
const path = require('path');
const jwt = require('jsonwebtoken');
const { registerUser, loginUser, getUserById, setUserRole } = require('./db');

// Секретный ключ для токенов (можешь поменять на любой набор букв)
const JWT_SECRET = 'neon_shooter_super_secret_key_2024';

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ===== HTTP API ДЛЯ РЕГИСТРАЦИИ И ВХОДА =====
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

// ===== SOCKET.IO (ИГРА И ЧАТ) =====
const ROLES = { player: 0, helper: 1, moderator: 2, admin: 3, creator: 4 };
const ROLE_COLORS = {
  player: '#00ffff', helper: '#00ff88',
  moderator: '#ffaa00', admin: '#ff0055', creator: '#ff00ff'
};

const rooms = {};

// Проверка токена при подключении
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
  console.log('Подключился:', socket.user.username, '(' + socket.user.role + ')');

  // Создать комнату
  socket.on('create_room', () => {
    const roomId = Math.random().toString(36).substring(2, 8).toUpperCase();
    rooms[roomId] = {
      players: [{ id: socket.id, user: socket.user, mutedUntil: 0 }],
      messages: []
    };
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
    
    if (room.players.length === 3) io.to(roomId).emit('game_start');
  });

  // Чат
  socket.on('chat_message', ({ text }) => {
    const room = rooms[socket.roomId];
    if (!room) return;
    const player = room.players.find(p => p.id === socket.id);
    if (!player) return;
    
    if (player.mutedUntil > Date.now()) {
      return socket.emit('error_msg', 'Ты замьючен ещё ' + Math.ceil((player.mutedUntil - Date.now()) / 1000) + ' сек');
    }
    if (!text || text.length > 200) return;
    
    const msg = {
      name: socket.user.username,
      role: socket.user.role,
      color: ROLE_COLORS[socket.user.role],
      text, time: Date.now()
    };
    room.messages.push(msg);
    if (room.messages.length > 100) room.messages.shift();
    io.to(socket.roomId).emit('chat_message', msg);
  });

  // Модерация
  socket.on('mod_action', ({ action, targetId, value }) => {
    const room = rooms[socket.roomId];
    if (!room) return;
    const me = socket.user;
    const target = room.players.find(p => p.id === targetId);
    if (!target) return;
    
    if (ROLES[me.role] <= ROLES[target.user.role] && me.role !== 'creator') {
      return socket.emit('error_msg', 'Недостаточно прав');
    }
    
    if (action === 'kick' && ROLES[me.role] >= ROLES.moderator) {
      io.to(targetId).emit('kicked');
      room.players = room.players.filter(p => p.id !== targetId);
      io.to(socket.roomId).emit('players_update', getPlayersList(socket.roomId));
    }
    
    if (action === 'mute' && ROLES[me.role] >= ROLES.moderator) {
      target.mutedUntil = Date.now() + 5 * 60 * 1000;
      io.to(socket.roomId).emit('players_update', getPlayersList(socket.roomId));
    }
    
    if (action === 'set_role' && ROLES[me.role] >= ROLES.admin) {
      if (value === 'creator' && me.role !== 'creator') return;
      if (setUserRole(target.user.id, value)) {
        target.user.role = value;
        io.to(socket.roomId).emit('players_update', getPlayersList(socket.roomId));
      }
    }
  });

  // Отключение
  socket.on('disconnect', () => {
    const room = rooms[socket.roomId];
    if (!room) return;
    room.players = room.players.filter(p => p.id !== socket.id);
    
    if (room.players.length === 0) {
      delete rooms[socket.roomId];
    } else {
      io.to(socket.roomId).emit('players_update', getPlayersList(socket.roomId));
    }
  });
});

function getPlayersList(roomId) {
  const room = rooms[roomId];
  if (!room) return [];
  return room.players.map(p => ({
    id: p.id, name: p.user.username, role: p.user.role,
    color: ROLE_COLORS[p.user.role],
    muted: p.mutedUntil > Date.now()
  }));
}

// Запуск сервера (Render требует порт из process.env.PORT)
const PORT = process.env.PORT || 10000;
http.listen(PORT, '0.0.0.0', () => {
  console.log('Сервер запущен на порту', PORT);
});
