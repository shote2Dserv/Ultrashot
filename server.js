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
// ===== 1. НАСТРОЙКИ И ИНТЕРФЕЙС =====
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
let W = 0, H = 0, DPR = Math.min(window.devicePixelRatio || 1, 2);
function resize() { W = window.innerWidth; H = window.innerHeight; canvas.width = W * DPR; canvas.height = H * DPR; canvas.style.width = W + 'px'; canvas.style.height = H + 'px'; ctx.setTransform(DPR, 0, 0, DPR, 0, 0); }
window.addEventListener('resize', resize); resize();

const UI = {
  auth: document.getElementById('authOverlay'), authUser: document.getElementById('authUser'), authPass: document.getElementById('authPass'),
  authError: document.getElementById('authError'), loginBtn: document.getElementById('loginBtn'), registerBtn: document.getElementById('registerBtn'),
  menu: document.getElementById('menuOverlay'), welcome: document.getElementById('welcomeText'), createBtn: document.getElementById('createRoomBtn'),
  roomInput: document.getElementById('roomInput'), joinBtn: document.getElementById('joinRoomBtn'), hud: document.getElementById('hud'),
  hpFill: document.getElementById('hpFill'), hpText: document.getElementById('hpText'), score: document.getElementById('score'),
  coins: document.getElementById('coins'), wave: document.getElementById('wave'), fireBtn: document.getElementById('fireBtn'),
  aimBotBtn: document.getElementById('aimBotBtn'), aimBotCd: document.getElementById('aimBotCd'), swapBtn: document.getElementById('swapBtn'),
  stickBase: document.getElementById('stickBase'), stickKnob: document.getElementById('stickKnob'),
  chatBox: document.getElementById('chatBox'), chatMessages: document.getElementById('chatMessages'), chatInput: document.getElementById('chatInput'),
  playersList: document.getElementById('playersList')
};

const WEAPONS = {
  pistol:  { name:'Пистолет',  icon:'🔫', color:'#ffff00', damage:12, fireRate:0.28, bulletSpeed:620,  spread:0.03, count:1, pierce:0,   size:4 },
  shotgun: { name:'Дробовик',  icon:'💥', color:'#ff8800', damage:9,  fireRate:0.75, bulletSpeed:560,  spread:0.28, count:5, pierce:0,   size:4 },
  smg:     { name:'Автомат',   icon:'🔥', color:'#00ff88', damage:6,  fireRate:0.09, bulletSpeed:700,  spread:0.09, count:1, pierce:0,   size:3 },
  sniper:  { name:'Снайперка', icon:'🎯', color:'#00aaff', damage:55, fireRate:1.1,  bulletSpeed:1100, spread:0.005,count:1, pierce:3,   size:5 },
  rocket:  { name:'Ракетница', icon:'🚀', color:'#ff0055', damage:30, fireRate:1.0,  bulletSpeed:420,  spread:0.02, count:1, pierce:0,   size:7, explode:90, explodeDmg:25 },
  laser:   { name:'Лазер',     icon:'⚡', color:'#aa00ff', damage:8,  fireRate:0.05, bulletSpeed:1400, spread:0,    count:1, pierce:999, size:3, heat:true }
};

const G = { state:'auth', player:null, enemies:[], bullets:[], enemyBullets:[], particles:[], drops:[], coins:[], floatTexts:[], wave:0, waveActive:false, spawnQueue:[], spawnTimer:0, score:0, coinsTotal:0, shake:0, time:0, lastTime:0, loopStarted:false };

const rand = (a,b)=>a+Math.random()*(b-a);
const randInt = (a,b)=>Math.floor(rand(a,b+1));
const dist = (x1,y1,x2,y2)=>Math.hypot(x2-x1,y2-y1);
const clamp = (v,a,b)=>Math.max(a,Math.min(b,v));
const angleTo = (x1,y1,x2,y2)=>Math.atan2(y2-y1,x2-x1);
const pick = arr=>arr[Math.floor(Math.random()*arr.length)];

function spawnParticles(x,y,color,count,speed=180,life=0.5){ for(let i=0;i<count;i++){ const a=rand(0,Math.PI*2), s=rand(speed*0.3,speed); G.particles.push({x,y,vx:Math.cos(a)*s,vy:Math.sin(a)*s,life,maxLife:life,color,size:rand(2,4)}); } }
function spawnFloatText(x,y,text,color){ G.floatTexts.push({x,y,text,color,life:0.8,maxLife:0.8,vy:-50}); }
function shake(a){ G.shake=Math.max(G.shake,a); }
function updateHUD(){ const p=G.player; if(!p)return; UI.hpFill.style.width=clamp(p.hp/p.maxHp,0,1)*100+'%'; UI.hpText.textContent=Math.ceil(p.hp)+' / '+p.maxHp; UI.score.textContent='⚔️ '+G.score; UI.coins.textContent='💰 '+G.coinsTotal; UI.wave.textContent='Волна '+Math.max(1,G.wave); }

// ===== 2. АВТОРИЗАЦИЯ И СЕТЬ =====
let authToken = localStorage.getItem('neon_token');
let myUser = null;
let socket = null;
let myRoomId = null;
let isMultiplayer = false;

async function apiCall(url, body) {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return res.json();
}

async function handleAuth(isRegister) {
  const username = UI.authUser.value.trim();
  const password = UI.authPass.value;
  if (!username || !password) return;
  UI.authError.textContent = 'Загрузка...';
  const url = isRegister ? '/api/register' : '/api/login';
  const result = await apiCall(url, { username, password });
  if (result.error) { UI.authError.textContent = result.error; return; }
  
  localStorage.setItem('neon_token', result.token);
  authToken = result.token; myUser = result;
  connectSocket();
  UI.auth.classList.remove('show');
  UI.menu.classList.add('show');
  UI.welcome.textContent = 'Привет, ' + result.username + '!';
}

UI.loginBtn.addEventListener('click', () => handleAuth(false));
UI.registerBtn.addEventListener('click', () => handleAuth(true));

function connectSocket() {
  socket = io({ auth: { token: authToken } });
  socket.on('connect_error', (err) => { if (err.message.includes('токен')) { localStorage.removeItem('neon_token'); location.reload(); } });
  
  socket.on('room_created', ({ roomId }) => { myRoomId = roomId; startGameMultiplayer(); });
  socket.on('room_joined', ({ roomId, messages }) => { myRoomId = roomId; messages.forEach(m => addChatMessage(m)); });
  socket.on('game_start', () => { isMultiplayer = true; startGameMultiplayer(); });
  socket.on('players_update', renderPlayers);
  socket.on('chat_message', addChatMessage);
  socket.on('error_msg', msg => alert(msg));
  socket.on('kicked', () => { alert('Тебя кикнули'); location.reload(); });
}

UI.createBtn.addEventListener('click', () => socket.emit('create_room'));
UI.joinBtn.addEventListener('click', () => {
  const id = UI.roomInput.value.trim().toUpperCase();
  if (id) socket.emit('join_room', { roomId: id });
});

// ===== 3. УПРАВЛЕНИЕ (СТИК И КНОПКИ) =====
function createPlayer() { return { x:W/2, y:H/2, r:16, hp:100, maxHp:100, speed:230, aimAngle:0, weapon:'pistol', ownedWeapons:['pistol'], fireCd:0, firing:false, dmgMul:1, fireRateMul:1, speedMul:1, coinMul:1, regen:0, vampire:0, shield:0, critChance:0.1, heat:0, overheat:false, aimBotCharges:3, aimBotCd:0, aimBotActive:0, hitFlash:0, recoil:0, tripleShot:0 }; }

const stick = { active:false, id:null, baseX:0, baseY:0, dx:0, dy:0, maxDist:60 };
function showStick(x,y){ UI.stickBase.style.display='block'; UI.stickKnob.style.display='block'; UI.stickBase.style.left=(x-60)+'px'; UI.stickBase.style.top=(y-60)+'px'; UI.stickKnob.style.left=(x-25)+'px'; UI.stickKnob.style.top=(y-25)+'px'; }
function moveKnob(x,y){ UI.stickKnob.style.left=(x-25)+'px'; UI.stickKnob.style.top=(y-25)+'px'; }
function hideStick(){ UI.stickBase.style.display='none'; UI.stickKnob.style.display='none'; }

canvas.addEventListener('touchstart', e=>{ if(G.state!=='playing')return; for(const t of e.changedTouches){ if(t.clientX<W*0.5 && !stick.active){ stick.active=true; stick.id=t.identifier; stick.baseX=t.clientX; stick.baseY=t.clientY; showStick(t.clientX,t.clientY); e.preventDefault(); } } }, {passive:false});
canvas.addEventListener('touchmove', e=>{ if(!stick.active)return; for(const t of e.changedTouches){ if(t.identifier===stick.id){ let dx=t.clientX-stick.baseX, dy=t.clientY-stick.baseY; const d=Math.hypot(dx,dy); if(d>stick.maxDist){ dx=dx/d*stick.maxDist; dy=dy/d*stick.maxDist; } stick.dx=dx/stick.maxDist; stick.dy=dy/stick.maxDist; moveKnob(stick.baseX+dx,stick.baseY+dy); e.preventDefault(); } } }, {passive:false});
canvas.addEventListener('touchend', e=>{ for(const t of e.changedTouches){ if(t.identifier===stick.id){ stick.active=false; stick.id=null; stick.dx=0; stick.dy=0; hideStick(); } } });
canvas.addEventListener('touchcancel', ()=>{ stick.active=false; stick.id=null; stick.dx=0; stick.dy=0; hideStick(); });

UI.fireBtn.addEventListener('touchstart', e=>{ e.preventDefault(); if(G.state==='playing'&&G.player)G.player.firing=true; }, {passive:false});
UI.fireBtn.addEventListener('touchend', e=>{ e.preventDefault(); if(G.player)G.player.firing=false; }, {passive:false});
UI.fireBtn.addEventListener('mousedown', ()=>{ if(G.state==='playing'&&G.player)G.player.firing=true; });
UI.fireBtn.addEventListener('mouseup', ()=>{ if(G.player)G.player.firing=false; });// ===== 4. ИГРОВАЯ ЛОГИКА =====
function updatePlayer(dt) {
  const p = G.player; if (!p) return;
  let mx = stick.dx, my = stick.dy;
  const ml = Math.hypot(mx, my); if (ml > 1) { mx /= ml; my /= ml; }
  p.x += mx * p.speed * p.speedMul * dt; p.y += my * p.speed * p.speedMul * dt;
  p.x = clamp(p.x, p.r + 4, W - p.r - 4); p.y = clamp(p.y, p.r + 4, H - p.r - 4);

  if (p.regen > 0) p.hp = Math.min(p.maxHp, p.hp + p.regen * dt);
  if (p.fireCd > 0) p.fireCd -= dt; if (p.aimBotCd > 0) p.aimBotCd -= dt;
  if (p.aimBotActive > 0) p.aimBotActive -= dt; if (p.hitFlash > 0) p.hitFlash -= dt;
  if (p.recoil > 0) p.recoil = Math.max(0, p.recoil - dt * 5); if (p.tripleShot > 0) p.tripleShot -= dt;

  if (p.overheat) { p.heat -= dt * 40; if (p.heat <= 0) { p.heat = 0; p.overheat = false; } }
  else if (!p.firing) p.heat = Math.max(0, p.heat - dt * 30);

  if ((p.firing || p.aimBotActive > 0) && p.fireCd <= 0) tryShoot();
}

function tryShoot() {
  const p = G.player; const w = WEAPONS[p.weapon]; if (w.heat && p.overheat) return;
  let target = findTarget(p); if (!target && p.aimBotActive <= 0) return;
  let angle = target ? angleTo(p.x, p.y, target.x, target.y) : p.aimAngle;
  
  if (p.aimBotActive > 0 && target) {
    const t = dist(p.x, p.y, target.x, target.y) / w.bulletSpeed;
    angle = angleTo(p.x, p.y, target.x + (target.vx || 0) * t, target.y + (target.vy || 0) * t);
  }
  p.aimAngle = angle;
  const count = p.tripleShot > 0 ? 3 : w.count;
  
  for (let i = 0; i < count; i++) {
    const spread = (Math.random() - 0.5) * w.spread * 2;
    const a = angle + spread + (p.tripleShot > 0 ? (i - 1) * 0.15 : 0);
    G.bullets.push({ x: p.x + Math.cos(a) * (p.r + 4), y: p.y + Math.sin(a) * (p.r + 4), vx: Math.cos(a) * w.bulletSpeed, vy: Math.sin(a) * w.bulletSpeed, r: w.size, damage: w.damage * p.dmgMul, color: w.color, pierce: w.pierce, hitIds: [], life: 2, explode: w.explode || 0, explodeDmg: (w.explodeDmg || 0) * p.dmgMul, isCrit: Math.random() < p.critChance });
  }
  p.recoil = 1; p.fireCd = w.fireRate / p.fireRateMul; shake(2);
  if (w.heat) { p.heat += 8; if (p.heat >= 100) { p.heat = 100; p.overheat = true; } }
  spawnParticles(p.x + Math.cos(angle) * (p.r + 6), p.y + Math.sin(angle) * (p.r + 6), w.color, 3, 120, 0.2);
  
  if (isMultiplayer && myRoomId) {
    socket.emit('shoot', { roomId: myRoomId, bullet: { x: p.x, y: p.y, vx: Math.cos(angle)*w.bulletSpeed, vy: Math.sin(angle)*w.bulletSpeed } });
  }
}

function findTarget(p) { let best = null, bestScore = Infinity; for (const e of G.enemies) { if (e.hp <= 0) continue; const d = dist(p.x, p.y, e.x, e.y); const score = d - (e.maxHp - e.hp) * 0.3; if (score < bestScore) { bestScore = score; best = e; } } return best; }

const ENEMY_TYPES = {
  runner: { color:'#ff0055', r:12, hp:20, speed:150, damage:8, coin:1, score:10, shoot:false },
  tank: { color:'#aa00ff', r:22, hp:80, speed:55, damage:18, coin:3, score:25, shoot:false },
  shooter: { color:'#ffaa00', r:14, hp:30, speed:75, damage:6, coin:2, score:20, shoot:true, shootCd:1.8, bulletSpeed:220, keepDist:260 },
  boss: { color:'#ff00ff', r:40, hp:600, speed:45, damage:30, coin:20, score:200, shoot:true, shootCd:1.2, bulletSpeed:200, keepDist:200, boss:true }
};

function spawnEnemy(type, x, y) { const t = ENEMY_TYPES[type]; const hpScale = 1 + (G.wave - 1) * 0.18; G.enemies.push({ type, x, y, r:t.r, hp:t.hp*hpScale, maxHp:t.hp*hpScale, speed:t.speed, damage:t.damage, color:t.color, coin:t.coin, score:t.score, shoot:t.shoot||false, shootCd:t.shootCd||0, shootTimer:rand(0.5,1.5), bulletSpeed:t.bulletSpeed||0, keepDist:t.keepDist||0, boss:t.boss||false, hitFlash:0, wobble:rand(0,Math.PI*2) }); }
function buildWave(n) { const q=[]; const base=4+n*2; for(let i=0;i<base;i++)q.push('runner'); if(n>=2)for(let i=0;i<Math.floor(n*0.8);i++)q.push('tank'); if(n>=3)for(let i=0;i<Math.floor(n*0.6);i++)q.push('shooter'); if(n%5===0)q.push('boss'); return q.sort(()=>Math.random()-0.5); }
function startWave() { G.wave++; G.spawnQueue = buildWave(G.wave); G.spawnTimer = 0; G.waveActive = true; spawnFloatText(W/2, H/2-60, 'ВОЛНА '+G.wave, '#00ffff'); updateHUD(); }
function spawnFromEdge(type) { const side=randInt(0,3); let x,y; const m=40; if(side===0){x=rand(0,W);y=-m;} else if(side===1){x=W+m;y=rand(0,H);} else if(side===2){x=rand(0,W);y=H+m;} else {x=-m;y=rand(0,H);} spawnEnemy(type,x,y); }

function updateEnemies(dt) {
  const p = G.player; if (!p) return;
  if (G.waveActive && G.spawnQueue.length > 0) { G.spawnTimer -= dt; if (G.spawnTimer <= 0) { spawnFromEdge(G.spawnQueue.shift()); G.spawnTimer = rand(0.25, 0.6); } }
  for (let i = G.enemies.length - 1; i >= 0; i--) {
    const e = G.enemies[i]; if (e.hp <= 0) { G.enemies.splice(i, 1); continue; }
    if (e.hitFlash > 0) e.hitFlash -= dt; e.wobble += dt * 8;
    const d = dist(e.x, e.y, p.x, p.y); const ang = angleTo(e.x, e.y, p.x, p.y);
    if (e.shoot) {
      if (d > e.keepDist) { e.vx = Math.cos(ang)*e.speed; e.vy = Math.sin(ang)*e.speed; }
      else if (d < e.keepDist-40) { e.vx = -Math.cos(ang)*e.speed*0.7; e.vy = -Math.sin(ang)*e.speed*0.7; }
      else { e.vx = Math.cos(ang+Math.PI/2)*e.speed*0.5; e.vy = Math.sin(ang+Math.PI/2)*e.speed*0.5; }
      e.shootTimer -= dt;
      if (e.shootTimer <= 0 && d < 600) {
        e.shootTimer = e.shootCd; const n = e.boss ? 3 : 1;
        for (let k=0; k<n; k++) { const a = ang + (k-(n-1)/2)*0.25; G.enemyBullets.push({ x:e.x+Math.cos(a)*e.r, y:e.y+Math.sin(a)*e.r, vx:Math.cos(a)*e.bulletSpeed, vy:Math.sin(a)*e.bulletSpeed, r:e.boss?8:5, damage:e.damage, color:'#ff0055', life:4 }); }
      }
    } else { e.vx = Math.cos(ang)*e.speed; e.vy = Math.sin(ang)*e.speed; }
    e.x += e.vx * dt; e.y += e.vy * dt;
    if (d < e.r + p.r) damagePlayer(e.damage * dt * 2.5);
  }
}

function damagePlayer(amount) {
  const p = G.player; if (!p || p.hp <= 0) return;
  if (p.shield > 0) { p.shield -= amount; if (p.shield < 0) { p.hp += p.shield; p.shield = 0; } return; }
  p.hp -= amount; p.hitFlash = 0.15; shake(4);
  if (p.hp <= 0) { p.hp = 0; gameOver(); }
}

function damageEnemy(e, amount, isCrit) {
  e.hp -= amount; e.hitFlash = 0.1; spawnFloatText(e.x, e.y-e.r, Math.round(amount), isCrit?'#ffaa00':'#ffffff'); if (isCrit) shake(2);
  const p = G.player; if (p && p.vampire > 0) p.hp = Math.min(p.maxHp, p.hp + amount * p.vampire);
  if (e.hp <= 0) killEnemy(e);
}

function killEnemy(e) {
  spawnParticles(e.x, e.y, e.color, e.boss?60:12, e.boss?400:200, 0.6); shake(e.boss?15:3);
  const coins = Math.ceil(e.coin * (G.player ? G.player.coinMul : 1));
  for (let i=0; i<coins; i++) G.coins.push({ x: e.x+rand(-15,15), y: e.y+rand(-15,15), vx: rand(-60,60), vy: rand(-60,60), r: 6, life: 15 });
  if (e.boss) { spawnDrop(e.x, e.y, 'medkit'); spawnDrop(e.x+30, e.y, 'triple'); }
  else if (Math.random() < 0.12) spawnDrop(e.x, e.y, pick(['medkit','speed','triple','bomb']));
  G.score += e.score; updateHUD();
}

function updateBullets(dt) {
  for (let i=G.bullets.length-1; i>=0; i--) {
    const b = G.bullets[i]; b.x += b.vx*dt; b.y += b.vy*dt; b.life -= dt;
    if (b.life<=0 || b.x<-50 || b.x>W+50 || b.y<-50 || b.y>H+50) { G.bullets.splice(i,1); continue; }
    let hit = false;
    for (const e of G.enemies) {
      if (e.hp<=0 || b.hitIds.includes(e)) continue;
      if (dist(b.x,b.y,e.x,e.y) < e.r+b.r) {
        damageEnemy(e, b.isCrit?b.damage*2:b.damage, b.isCrit); b.hitIds.push(e);
        if (b.explode>0) { explodeAt(b.x, b.y, b.explode, b.explodeDmg, b.hitIds); G.bullets.splice(i,1); hit=true; break; }
        if (b.pierce>0) b.pierce--; else { G.bullets.splice(i,1); hit=true; break; }
      }
    }
    if (hit) continue;
    if (Math.random()<0.4) spawnParticles(b.x,b.y,b.color,1,40,0.15);
  }
}

function explodeAt(x,y,radius,damage,exclude) {
  spawnParticles(x,y,'#ff8800',30,350,0.5); shake(10);
  for (const e of G.enemies) { if (e.hp<=0 || (exclude && exclude.includes(e))) continue; if (dist(x,y,e.x,e.y) < radius+e.r) damageEnemy(e, damage, false); }
}

function updateEnemyBullets(dt) {
  const p = G.player;
  for (let i=G.enemyBullets.length-1; i>=0; i--) {
    const b = G.enemyBullets[i]; b.x += b.vx*dt; b.y += b.vy*dt; b.life -= dt;
    if (b.life<=0 || b.x<-50 || b.x>W+50 || b.y<-50 || b.y>H+50) { G.enemyBullets.splice(i,1); continue; }
    if (p && dist(b.x,b.y,p.x,p.y) < p.r+b.r) { damagePlayer(b.damage); G.enemyBullets.splice(i,1); }
  }
}

const DROPS = { medkit:{icon:'❤️',color:'#ff0055'}, speed:{icon:'⚡',color:'#00ff88'}, triple:{icon:'🔥',color:'#ff8800'}, bomb:{icon:'💣',color:'#ffdd00'} };
function spawnDrop(x,y,type) { G.drops.push({ x, y, type, r: 16, life: 12, bob: rand(0,Math.PI*2) }); }
function updateDrops(dt) {
  const p = G.player;
  for (let i=G.drops.length-1; i>=0; i--) {
    const d = G.drops[i]; d.life -= dt; d.bob += dt*4;
    if (d.life<=0) { G.drops.splice(i,1); continue; }
    if (p && dist(d.x,d.y,p.x,p.y) < p.r+d.r) { applyDrop(d.type); G.drops.splice(i,1); }
  }
}
function applyDrop(type) {
  const p = G.player; if (!p) return;
  if (type==='medkit') { p.hp = Math.min(p.maxHp, p.hp+30); spawnFloatText(p.x,p.y-40,'+30 HP','#ff0055'); }
  else if (type==='speed') { p.speedMul = 1.7; setTimeout(()=>{if(p)p.speedMul=1;},5000); spawnFloatText(p.x,p.y-40,'УСКОРЕНИЕ!','#00ff88'); }
  else if (type==='triple') { p.tripleShot = 5; spawnFloatText(p.x,p.y-40,'ТРОЙНОЙ!','#ff8800'); }
  else if (type==='bomb') { for (const e of G.enemies) damageEnemy(e, 9999, false); G.enemyBullets = []; shake(20); spawnFloatText(p.x,p.y-40,'БОМБА!','#ffdd00'); }
}// ===== 5. ОТРИСОВКА =====
function render() {
  ctx.save();
  if (G.shake > 0) { const s = G.shake; ctx.translate(rand(-s, s), rand(-s, s)); }
  ctx.fillStyle = '#0a0a12'; ctx.fillRect(-50, -50, W + 100, H + 100);
  
  const step = 60; const off = (G.time * 20) % step; ctx.strokeStyle = '#141428'; ctx.lineWidth = 1; ctx.beginPath();
  for (let x = -off; x < W + step; x += step) { ctx.moveTo(x, 0); ctx.lineTo(x, H); }
  for (let y = -off; y < H + step; y += step) { ctx.moveTo(0, y); ctx.lineTo(W, y); }
  ctx.stroke();

  // Монеты
  for (const c of G.coins) { ctx.fillStyle = '#ffd700'; ctx.shadowColor = '#ffd700'; ctx.shadowBlur = 12; ctx.beginPath(); ctx.arc(c.x, c.y, c.r * (1 + Math.sin(G.time * 8 + c.x) * 0.15), 0, Math.PI * 2); ctx.fill(); ctx.shadowBlur = 0; }
  
  // Дропы
  for (const d of G.drops) {
    const info = DROPS[d.type]; if (!info) continue; const bob = Math.sin(d.bob) * 3;
    ctx.fillStyle = info.color + '33'; ctx.beginPath(); ctx.arc(d.x, d.y + bob, d.r + 4, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = info.color; ctx.beginPath(); ctx.arc(d.x, d.y + bob, d.r, 0, Math.PI * 2); ctx.fill();
    ctx.font = '18px Arial'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(info.icon, d.x, d.y + bob + 1);
  }

  // Враги
  for (const e of G.enemies) {
    if (e.hp <= 0) continue;
    ctx.fillStyle = e.hitFlash > 0 ? '#ffffff' : e.color;
    if (e.type === 'tank') { ctx.save(); ctx.translate(e.x, e.y); ctx.rotate(e.wobble * 0.1); ctx.fillRect(-e.r, -e.r, e.r * 2, e.r * 2); ctx.restore(); }
    else { ctx.beginPath(); ctx.arc(e.x, e.y, e.r, 0, Math.PI * 2); ctx.fill(); }
    if (e.hp < e.maxHp) { const bw = e.r * 2, bx = e.x - e.r, by = e.y - e.r - 10; ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fillRect(bx, by, bw, 5); ctx.fillStyle = '#ff0055'; ctx.fillRect(bx, by, bw * (e.hp / e.maxHp), 5); }
  }

  // Пули
  for (const b of G.bullets) { ctx.fillStyle = b.color; ctx.shadowColor = b.color; ctx.shadowBlur = 10; ctx.beginPath(); ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2); ctx.fill(); ctx.shadowBlur = 0; }
  for (const b of G.enemyBullets) { ctx.fillStyle = b.color; ctx.shadowColor = b.color; ctx.shadowBlur = 10; ctx.beginPath(); ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2); ctx.fill(); ctx.shadowBlur = 0; }

  // Игрок
  const p = G.player;
  if (p) {
    ctx.fillStyle = p.hitFlash > 0 ? '#ffffff' : '#00ffff'; ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.fill();
    const bx = p.x + Math.cos(p.aimAngle) * (p.r + 8 - p.recoil * 6); const by = p.y + Math.sin(p.aimAngle) * (p.r + 8 - p.recoil * 6);
    ctx.strokeStyle = '#00ffff'; ctx.lineWidth = 6; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(bx, by); ctx.stroke();
    if (p.shield > 0) { ctx.strokeStyle = 'rgba(0,170,255,0.8)'; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(p.x, p.y, p.r + 8, 0, Math.PI * 2); ctx.stroke(); }
  }

  // Частицы и текст
  for (const pt of G.particles) { ctx.globalAlpha = pt.life / pt.maxLife; ctx.fillStyle = pt.color; ctx.beginPath(); ctx.arc(pt.x, pt.y, pt.size * (pt.life/pt.maxLife), 0, Math.PI * 2); ctx.fill(); }
  ctx.globalAlpha = 1;
  for (const f of G.floatTexts) { ctx.globalAlpha = f.life / f.maxLife; ctx.fillStyle = f.color; ctx.font = 'bold 18px Arial'; ctx.textAlign = 'center'; ctx.fillText(f.text, f.x, f.y); }
  ctx.globalAlpha = 1;
  ctx.restore();
}

// ===== 6. МАГАЗИН И ЛУП =====
function buildShopOffers() {
  const p = G.player; const pool = [];
  for (const key in WEAPONS) { if (key === 'pistol' || p.ownedWeapons.includes(key)) continue; const w = WEAPONS[key]; pool.push({ kind: 'weapon', id: key, icon: w.icon, name: w.name, desc: 'Урон ' + w.damage, price: 35, color: w.color }); }
  pool.push({ kind:'upgrade', id:'hp', icon:'❤️', name:'+30 HP', desc:'Макс. HP +30', price:20 });
  pool.push({ kind:'upgrade', id:'dmg', icon:'🎯', name:'+15% Урон', desc:'Урон +15%', price:30 });
  pool.push({ kind:'upgrade', id:'rate', icon:'🔥', name:'+12% Скорострельность', desc:'Стреляешь быстрее', price:28 });
  pool.push({ kind:'upgrade', id:'speed', icon:'⚡', name:'+10% Скорость', desc:'Быстрее бегаешь', price:22 });
  
  return pool.sort(() => Math.random() - 0.5).slice(0, 4);
}

function openShop() {
  G.state = 'shop';
  const offers = buildShopOffers();
  let html = '<h1>МАГАЗИН</h1>';
  offers.forEach((o, idx) => {
  html += '<div class="btn" style="border-color:' + (o.color||'#fff') + '; padding:10px; display:block; font-size:14px; text-align:left;" onclick="buyOffer(' + idx + ', ' + o.price + ', \'' + o.kind + '\', \'' + o.id + '\')">' + o.icon + ' ' + o.name + ' - 💰 ' + o.price + '</div>';
function openShop() {
  G.state = 'shop';
  const offers = buildShopOffers();
  let html = '<h1>МАГАЗИН</h1>';
  offers.forEach((o, idx) => {
    html += '<div class="btn" style="border-color:' + (o.color||'#fff') + '; padding:10px; display:block; font-size:14px; text-align:left;" onclick="buyOffer(' + idx + ', ' + o.price + ', \'' + o.kind + '\', \'' + o.id + '\')">' + o.icon + ' ' + o.name + ' - 💰 ' + o.price + '</div>';
  });
  html += '<button class="btn gold" onclick="startNextWave()">ДАЛЬШЕ ▶</button>';
  UI.menu.innerHTML = html; UI.menu.classList.add('show');
}

window.buyOffer = function(idx, price, kind, id) {
  if (G.coinsTotal < price) return alert('Не хватает монет!');
  G.coinsTotal -= price; const p = G.player;
  if (kind === 'weapon') { p.ownedWeapons.push(id); p.weapon = id; }
  else if (id === 'hp') { p.maxHp += 30; p.hp = p.maxHp; }
  else if (id === 'dmg') p.dmgMul += 0.15;
  else if (id === 'rate') p.fireRateMul += 0.12;
  else if (id === 'speed') p.speedMul += 0.10;
  openShop();
}

window.startNextWave = function() {
  UI.menu.classList.remove('show'); G.state = 'playing'; startWave();
}
    </div>`;
  });
  html += `<button class="btn gold" onclick="startNextWave()">ДАЛЬШЕ ▶</button>`;
  UI.menu.innerHTML = html; UI.menu.classList.add('show');
}

window.buyOffer = function(idx, price, kind, id) {
  if (G.coinsTotal < price) return alert('Не хватает монет!');
  G.coinsTotal -= price; const p = G.player;
  if (kind === 'weapon') { p.ownedWeapons.push(id); p.weapon = id; }
  else if (id === 'hp') { p.maxHp += 30; p.hp = p.maxHp; }
  else if (id === 'dmg') p.dmgMul += 0.15;
  else if (id === 'rate') p.fireRateMul += 0.12;
  else if (id === 'speed') p.speedMul += 0.10;
  openShop();
}

window.startNextWave = function() {
  UI.menu.classList.remove('show'); G.state = 'playing'; startWave();
}

function gameOver() {
  G.state = 'gameover'; 
  UI.menu.innerHTML = `<h1>ТЫ ПАЛ</h1><h2>Счёт: ${G.score}</h2><button class="btn" onclick="location.reload()">ЗАНОВО</button>`;
  UI.menu.classList.add('show'); UI.hud.style.display = 'none';
}

function startGameMultiplayer() {
  G.state = 'playing'; G.enemies = []; G.bullets = []; G.enemyBullets = []; G.particles = []; G.drops = []; G.coins = []; G.floatTexts = [];
  G.wave = 0; G.waveActive = false; G.spawnQueue = []; G.score = 0; G.coinsTotal = 0; G.player = createPlayer();
  UI.menu.classList.remove('show'); UI.hud.style.display = 'block';
  UI.fireBtn.style.display = 'flex'; UI.aimBotBtn.style.display = 'flex'; UI.swapBtn.style.display = 'flex'; UI.aimBotCd.style.display = 'block';
  UI.chatBox.classList.add('show'); UI.playersList.classList.add('show');
  startWave();
  if (!G.loopStarted) { G.loopStarted = true; G.lastTime = performance.now(); requestAnimationFrame(loop); }
}

function update(dt) {
  G.time += dt; updatePlayer(dt); updateEnemies(dt); updateBullets(dt); updateEnemyBullets(dt); updateDrops(dt);
  for (let i=G.coins.length-1; i>=0; i--) { const c=G.coins[i]; c.life-=dt; if(G.player){ const d=dist(c.x,c.y,G.player.x,G.player.y); if(d<120){ const a=angleTo(c.x,c.y,G.player.x,G.player.y); c.vx+=Math.cos(a)*900*dt; c.vy+=Math.sin(a)*900*dt; } if(d<G.player.r+10){ G.coinsTotal++; G.coins.splice(i,1); updateHUD(); } } c.x+=c.vx*dt; c.y+=c.vy*dt; c.vx*=0.92; c.vy*=0.92; }
  for (let i=G.particles.length-1; i>=0; i--) { const pt=G.particles[i]; pt.x+=pt.vx*dt; pt.y+=pt.vy*dt; pt.life-=dt; if(pt.life<=0) G.particles.splice(i,1); }
  for (let i=G.floatTexts.length-1; i>=0; i--) { const f=G.floatTexts[i]; f.y+=f.vy*dt; f.life-=dt; if(f.life<=0) G.floatTexts.splice(i,1); }
  if (G.waveActive && G.spawnQueue.length === 0 && G.enemies.length === 0) { G.waveActive = false; G.coinsTotal += 10 * G.wave; setTimeout(openShop, 1000); }
}

function loop(t) {
  const dt = Math.min(0.05, (t - G.lastTime) / 1000 || 0); G.lastTime = t;
  if (G.shake > 0) G.shake = Math.max(0, G.shake - dt * 40);
  if (G.state === 'playing') update(dt);
  render(); requestAnimationFrame(loop);
    } 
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
