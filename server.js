const express = require('express');
const app = express();
const http = require('http').createServer(app);
const io = require('socket.io')(http, { cors: { origin: '*' } });
const jwt = require('jsonwebtoken');
const { registerUser, loginUser, getUserById, setUserRole } = require('./db');

const JWT_SECRET = 'neon_shooter_secret_2024';

app.use(express.json());

// ===== HTML ИГРА ОТДАЁТСЯ ПРЯМО ОТСЮДА =====
app.get('/', (req, res) => {
  res.send(`
<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">
<title>NEON SHOOTER MP</title>
<style>
* { margin: 0; padding: 0; box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
html, body { width: 100%; height: 100%; overflow: hidden; background: #0a0a12; font-family: 'Segoe UI', Arial, sans-serif; user-select: none; touch-action: none; }
#game { display: block; width: 100%; height: 100%; }
#hud { position: fixed; top: 0; left: 0; right: 0; padding: 10px 14px; display: flex; justify-content: space-between; align-items: flex-start; pointer-events: none; color: #fff; font-weight: 700; text-shadow: 0 0 8px #00ffff; }
#hpWrap { width: 40%; }
#hpBar { height: 14px; background: #1a1a2e; border: 2px solid #00ffff; border-radius: 8px; overflow: hidden; box-shadow: 0 0 10px #00ffff88; }
#hpFill { height: 100%; width: 100%; background: linear-gradient(90deg,#ff0055,#ffaa00); transition: width 0.15s; }
#hpText { font-size: 11px; margin-top: 2px; color: #ffaa00; }
#rightHud { text-align: right; }
#score { font-size: 20px; color: #00ffff; }
#coins { font-size: 16px; color: #ffd700; }
#wave { font-size: 13px; color: #ff0055; }
.ctrlBtn { position: fixed; border-radius: 50%; border: 3px solid #00ffff; background: rgba(0,255,255,0.12); color: #00ffff; font-weight: 800; display: flex; align-items: center; justify-content: center; box-shadow: 0 0 16px #00ffff66; z-index: 10; touch-action: none; transition: transform 0.05s, background 0.1s; }
.ctrlBtn:active { transform: scale(0.92); background: rgba(0,255,255,0.3); }
#fireBtn { width: 90px; height: 90px; right: 24px; bottom: 40px; font-size: 14px; border-color: #ff0055; color: #ff0055; background: rgba(255,0,85,0.12); box-shadow: 0 0 16px #ff005566; }
#fireBtn:active { background: rgba(255,0,85,0.35); }
#aimBotBtn { width: 64px; height: 64px; right: 130px; bottom: 140px; font-size: 11px; border-color: #ffaa00; color: #ffaa00; background: rgba(255,170,0,0.12); box-shadow: 0 0 16px #ffaa0066; }
#aimBotBtn:active { background: rgba(255,170,0,0.35); }
#aimBotBtn.cooldown { opacity: 0.35; border-color: #555; color: #555; }
#swapBtn { width: 56px; height: 56px; right: 200px; bottom: 40px; font-size: 10px; border-color: #00ff88; color: #00ff88; background: rgba(0,255,136,0.12); box-shadow: 0 0 16px #00ff8866; }
#aimBotCd { position: fixed; right: 130px; bottom: 140px; width: 64px; height: 64px; border-radius: 50%; pointer-events: none; z-index: 11; background: conic-gradient(#ffaa00 var(--cd,0%), transparent 0); opacity: 0.5; transition: opacity 0.2s; }
#stickBase { position: fixed; width: 120px; height: 120px; border-radius: 50%; border: 2px solid #00ffff55; background: rgba(0,255,255,0.05); z-index: 9; display: none; }
#stickKnob { position: fixed; width: 50px; height: 50px; border-radius: 50%; background: rgba(0,255,255,0.4); border: 2px solid #00ffff; z-index: 10; display: none; box-shadow: 0 0 12px #00ffff; }
.overlay { position: fixed; inset: 0; z-index: 50; display: none; flex-direction: column; align-items: center; justify-content: center; background: rgba(5,5,15,0.92); color: #fff; padding: 20px; overflow-y: auto; }
.overlay.show { display: flex; }
.overlay h1 { font-size: 32px; color: #00ffff; text-shadow: 0 0 20px #00ffff; margin-bottom: 10px; text-align: center; }
.overlay h2 { font-size: 18px; color: #ffd700; margin-bottom: 16px; }
.overlay input { width: 80%; max-width: 300px; padding: 12px; margin: 6px 0; background: #12122a; border: 2px solid #00ffff66; border-radius: 8px; color: #fff; font-size: 16px; outline: none; }
.overlay input:focus { border-color: #00ffff; }
.btn { padding: 14px 32px; margin: 8px; border-radius: 12px; border: 2px solid #00ffff; background: rgba(0,255,255,0.15); color: #00ffff; font-size: 18px; font-weight: 800; cursor: pointer; box-shadow: 0 0 18px #00ffff66; font-family: inherit; }
.btn:active { background: rgba(0,255,255,0.35); }
.btn.gold { border-color: #ffd700; color: #ffd700; background: rgba(255,215,0,0.15); }
#chatBox { position: fixed; left: 10px; bottom: 180px; width: 220px; background: rgba(5,5,15,0.85); border: 1px solid #00ffff44; border-radius: 10px; padding: 8px; z-index: 20; display: none; flex-direction: column; }
#chatBox.show { display: flex; }
#chatMessages { max-height: 150px; overflow-y: auto; font-size: 12px; color: #fff; margin-bottom: 6px; }
#chatMessages .msg { margin: 3px 0; line-height: 1.3; }
#chatMessages .role { font-weight: 800; }
#chatInput { background: #12122a; border: 1px solid #00ffff66; border-radius: 6px; color: #fff; padding: 6px; font-size: 12px; outline: none; }
#playersList { position: fixed; top: 70px; right: 10px; z-index: 20; background: rgba(5,5,15,0.85); border: 1px solid #00ffff44; border-radius: 10px; padding: 8px; font-size: 12px; color: #fff; display: none; }
#playersList.show { display: block; }
#playersList .p { margin: 4px 0; }
#playersList .p .name { font-weight: 800; }
</style>
</head>
<body>
<canvas id="game"></canvas>
<div class="overlay show" id="authOverlay">
  <h1>NEON SHOOTER</h1>
  <h2 id="authTitle">ВХОД В АККАУНТ</h2>
  <input id="authUser" placeholder="Логин (3-16 симв.)" maxlength="16">
  <input id="authPass" type="password" placeholder="Пароль (мин. 4)" maxlength="32">
  <button class="btn" id="loginBtn">ВОЙТИ</button>
  <button class="btn gold" id="registerBtn">РЕГИСТРАЦИЯ</button>
  <div id="authError" style="color:#ff0055;margin-top:10px;font-weight:bold;text-align:center;"></div>
</div>
<div class="overlay" id="menuOverlay">
  <h1>ГЛАВНОЕ МЕНЮ</h1>
  <h2 id="welcomeText">Привет, Игрок!</h2>
  <button class="btn" id="createRoomBtn">СОЗДАТЬ КОМНАТУ</button>
  <div style="display:flex; gap:10px; margin-top:10px;">
    <input id="roomInput" placeholder="КОД КОМНАТЫ" maxlength="6" style="width:150px; text-transform:uppercase;">
    <button class="btn" id="joinRoomBtn">ВОЙТИ</button>
  </div>
</div>
<div id="hud" style="display:none;">
  <div id="hpWrap"><div id="hpBar"><div id="hpFill"></div></div><div id="hpText">100 / 100</div></div>
  <div id="rightHud"><div id="score">0</div><div id="coins">💰 0</div><div id="wave">Волна 1</div></div>
</div>
<div id="stickBase"></div>
<div id="stickKnob"></div>
<button class="ctrlBtn" id="fireBtn" style="display:none;">ОГОНЬ</button>
<button class="ctrlBtn" id="aimBotBtn" style="display:none;">АИМ<br>БОТ</button>
<div id="aimBotCd" style="display:none;"></div>
<button class="ctrlBtn" id="swapBtn" style="display:none;">🔫<br>СМЕНА</button>
<div id="chatBox"><div id="chatMessages"></div><input id="chatInput" placeholder="Сообщение..." maxlength="200"></div>
<div id="playersList"></div>
<script src="/socket.io/socket.io.js"></script>
<script>
// ТУТ БУДЕТ ЧАСТЬ 3 (ИГРА)
</script>
</body>
</html>
  `);
});

// ===== БАЗА И РЕГИСТРАЦИЯ =====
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

// ===== SOCKET.IO (ИГРА И ЧАТ) =====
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
    rooms[roomId] = { players: [{ id: socket.id, user: socket.user, mutedUntil: 0 }], messages: [] };
    socket.join(roomId);
    socket.roomId = roomId;
    socket.emit('room_created', { roomId });
    io.to(roomId).emit('players_update', getPlayersList(roomId));
  });

  socket.on('join_room', ({ roomId }) => {
    const room = rooms[roomId];
    if (!room) return socket.emit('error_msg', 'Комната не найдена');
    if (room.players.length >= 3) return socket.emit('error_msg', 'Комната полна');
    room.players.push({ id: socket.id, user: socket.user, mutedUntil: 0 });
    socket.join(roomId);
    socket.roomId = roomId;
    socket.emit('room_joined', { roomId, messages: room.messages.slice(-20) });
    io.to(roomId).emit('players_update', getPlayersList(roomId));
    if (room.players.length === 3) io.to(roomId).emit('game_start');
  });

  socket.on('chat_message', ({ text }) => {
    const room = rooms[socket.roomId];
    if (!room) return;
    const player = room.players.find(p => p.id === socket.id);
    if (!player || player.mutedUntil > Date.now()) return socket.emit('error_msg', 'Ты замьючен');
    if (!text || text.length > 200) return;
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
  return room.players.map(p => ({ id: p.id, name: p.user.username, role: p.user.role, color: ROLE_COLORS[p.user.role], muted: p.mutedUntil > Date.now() }));
}

const PORT = process.env.PORT || 10000;
http.listen(PORT, '0.0.0.0', () => console.log('Сервер на порту', PORT));
