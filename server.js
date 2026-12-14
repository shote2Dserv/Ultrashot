const express = require('express');
const fs = require('fs');
const os = require('os');
const path = require('path');
const app = express();
// Render's public ingress may include multiple proxy hops (Cloudflare + Render).
// Trust a bounded, documented hop count rather than the entire X-Forwarded-For chain.
// If a custom proxy is added in front of Render, adjust TRUST_PROXY_HOPS accordingly.
const TRUST_PROXY_HOPS = Number.parseInt(process.env.TRUST_PROXY_HOPS || '3', 10);
if (!Number.isInteger(TRUST_PROXY_HOPS) || TRUST_PROXY_HOPS < 1 || TRUST_PROXY_HOPS > 5) {
  throw new Error('[CONFIG] TRUST_PROXY_HOPS must be an integer from 1 to 5.');
}
app.set('trust proxy', TRUST_PROXY_HOPS);
const http = require('http').createServer(app);
const io = require('socket.io')(http, { cors: { origin: '*' } });
const jwt = require('jsonwebtoken');
const { AccessToken } = require('livekit-server-sdk');
const { registerUser, loginUser, getUserById, setUserRole, createPromo, usePromo, deletePromo, createGoldPromo, listGoldPromos, getGoldPromo, deleteGoldPromo, useGoldPromo, awardBossGold, getGoldShop, buyGoldShopItem, equipGoldShopItem, openGoldCrate, adminAddShopItem, adminRemoveShopItem, adminSetShopPrice, saveProfile, setVerifiedByCreator, purchaseWeapon, equipWeapon, buySkin, equipSkin, recordRun, getAchievements, claimPass, getPassCaseCount, openPassCase, unlockEasterEgg, leaderboard, PASS_TIERS, SKINS, getNewYearState, claimNewYearDay, claimNewYearTask, openNewYearCase, buyNewYearItem, addNewYearRun, db } = require('./db');

// Secret must be configured in Render Environment. Never keep production secrets in source code.
const JWT_SECRET = String(process.env.JWT_SECRET || '');
if (JWT_SECRET.length < 32) {
  throw new Error('[CONFIG] JWT_SECRET is missing or too short (minimum 32 characters).');
}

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
  voidreaper: 2200,
  arcpulse: 420, novaburst: 560, cryowave: 620, prismray: 740,
  sunflare: 880, shadowbyte: 960, stormcall: 1080, echoblaster: 1160,
  starfall: 1280, fluxdriver: 1380, auroracore: 1480, meteorix: 1720,
  quantumarc: 1950, lumenrift: 1850,
  // Секретное оружие: нельзя купить, но можно экипировать после пасхалки.
  ghostprotocol: 0
};
app.use(express.json({ limit: '1mb' }));

// CORS
app.use((req, res, next) => {
  res.header("Access-Control-Allow-Origin", "*");
  res.header("Access-Control-Allow-Headers", "Origin, X-Requested-With, Content-Type, Accept, Authorization");
  res.header("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  if (req.method === 'OPTIONS') return res.sendStatus(200);
  next();
});


// ===== NEON ULTRA ANTI CHEAT / MODERATION =====
db.exec(`
CREATE TABLE IF NOT EXISTS nuac_bans (
 id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL,
 reason TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'manual',
 issued_by INTEGER, created_at INTEGER NOT NULL DEFAULT (strftime('%s','now')),
 expires_at INTEGER, active INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS idx_nuac_bans_user ON nuac_bans(user_id,active,expires_at);
CREATE TABLE IF NOT EXISTS nuac_checks (
 id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL,
 issued_by INTEGER NOT NULL, reason TEXT NOT NULL DEFAULT 'Подозрение на читы',
 status TEXT NOT NULL DEFAULT 'pending',
 created_at INTEGER NOT NULL DEFAULT (strftime('%s','now')),
 updated_at INTEGER NOT NULL DEFAULT (strftime('%s','now')),
 result TEXT
);
CREATE INDEX IF NOT EXISTS idx_nuac_checks_status ON nuac_checks(status);
CREATE TABLE IF NOT EXISTS nuac_audit (
 id INTEGER PRIMARY KEY AUTOINCREMENT, actor_id INTEGER,
 target_id INTEGER, action TEXT NOT NULL, details TEXT NOT NULL DEFAULT '',
 created_at INTEGER NOT NULL DEFAULT (strftime('%s','now'))
);
CREATE TABLE IF NOT EXISTS nuac_flags (
 id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL,
 code TEXT NOT NULL, details TEXT NOT NULL DEFAULT '',
 severity INTEGER NOT NULL DEFAULT 1,
 created_at INTEGER NOT NULL DEFAULT (strftime('%s','now')),
 reviewed INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_nuac_flags_user ON nuac_flags(user_id,reviewed);
CREATE TABLE IF NOT EXISTS nuac_cases (
 id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL,
 opened_by INTEGER NOT NULL, stage INTEGER NOT NULL DEFAULT 1,
 status TEXT NOT NULL DEFAULT 'active', note TEXT NOT NULL DEFAULT '',
 created_at INTEGER NOT NULL DEFAULT (strftime('%s','now')),
 updated_at INTEGER NOT NULL DEFAULT (strftime('%s','now')),
 closed_by INTEGER, decision TEXT
);
CREATE INDEX IF NOT EXISTS idx_nuac_cases_user_status ON nuac_cases(user_id,status);
`);

const STAFF_RANK = { player:0, helper:1, moderator:2, admin:3, creator:4 };
function staffLevel(user){ return STAFF_RANK[user?.role] ?? 0; }
function staffAllowed(user, minimum='moderator'){ return staffLevel(user)>=STAFF_RANK[minimum]; }
function staffCanActOn(staff, target){
  // Staff may moderate only lower-ranked accounts; nobody can moderate themselves.
  return !!staff && !!target && staff.id!==target.id && staffLevel(target)<staffLevel(staff);
}
function activeBan(userId){
  return db.prepare("SELECT * FROM nuac_bans WHERE user_id=? AND active=1 AND (expires_at IS NULL OR expires_at>?) ORDER BY id DESC LIMIT 1")
    .get(userId, Math.floor(Date.now()/1000));
}
function banUser(userId, actorId, reason, durationSeconds, kind='manual'){
  const now=Math.floor(Date.now()/1000);
  const expires=durationSeconds===null?null:now+durationSeconds;
  db.prepare("UPDATE nuac_bans SET active=0 WHERE user_id=? AND active=1").run(userId);
  const info=db.prepare("INSERT INTO nuac_bans(user_id,reason,kind,issued_by,expires_at) VALUES(?,?,?,?,?)")
    .run(userId,String(reason||'Нарушение правил').slice(0,300),kind,actorId||null,expires);
  db.prepare("INSERT INTO nuac_audit(actor_id,target_id,action,details) VALUES(?,?,?,?)")
    .run(actorId||null,userId,'ban',JSON.stringify({reason,kind,expires_at:expires}));
  return db.prepare("SELECT * FROM nuac_bans WHERE id=?").get(info.lastInsertRowid);
}
function nuacFlag(userId, code, details, severity=1){
  // NUAC 2.0: flags are evidence for staff review only. A flag count can NEVER issue a ban.
  db.prepare("INSERT INTO nuac_flags(user_id,code,details,severity) VALUES(?,?,?,?)")
    .run(userId,String(code).slice(0,60),String(details||'').slice(0,300),Math.max(1,Math.min(5,Number(severity)||1)));
}
function nuacFlagThrottled(socket, code, details, severity=1, cooldownMs=60000){
  const now=Date.now();
  if(!socket.nuacFlagCooldowns)socket.nuacFlagCooldowns=new Map();
  const last=socket.nuacFlagCooldowns.get(code)||0;
  if(now-last<cooldownMs)return false;
  socket.nuacFlagCooldowns.set(code,now);
  nuacFlag(socket.user.id,code,details,severity);
  return true;
}


// ===== NUVD: registration network screening =====
// Raw IP is sent transiently to ProxyCheck for lookup and is never written to the database.
db.exec(`
CREATE TABLE IF NOT EXISTS nuvd_events (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 username TEXT NOT NULL,
 result TEXT NOT NULL,
 created_at INTEGER NOT NULL DEFAULT (strftime('%s','now'))
);
`);

function normalizePublicIpForLookup(ip) {
  if (!ip) return null;
  let value = String(ip).trim().replace(/^::ffff:/i, '').split('%')[0];
  const net = require('net');
  const version = net.isIP(value);
  if (!version) return null;

  if (version === 4) {
    const p = value.split('.').map(Number);
    const [a, b, c] = p;
    // Exclude non-public, private, loopback, link-local, documentation,
    // benchmarking, multicast and reserved IPv4 ranges.
    const blocked =
      a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0 && c === 0) ||
      (a === 192 && b === 0 && c === 2) ||
      (a === 192 && b === 88 && c === 99) ||
      (a === 198 && (b === 18 || b === 19)) ||
      (a === 198 && b === 51 && c === 100) ||
      (a === 203 && b === 0 && c === 113);
    return blocked ? null : value;
  }

  // ProxyCheck is only queried for global-unicast IPv6 addresses.
  const compact = value.toLowerCase();
  if (compact === '::' || compact === '::1' ||
      compact.startsWith('fc') || compact.startsWith('fd') ||
      /^fe[89ab]/.test(compact) || compact.startsWith('ff') ||
      compact.startsWith('2001:db8:') || compact.startsWith('2001:10:')) {
    return null;
  }
  const firstHextet = parseInt(compact.split(':')[0] || '0', 16);
  if (!Number.isFinite(firstHextet) || firstHextet < 0x2000 || firstHextet > 0x3fff) return null;
  return value;
}

async function nuvdCheckRegistration(req, username) {
  const apiKey = process.env.PROXYCHECK_API_KEY;
  if (!apiKey) {
    console.error('[NUVD] config: PROXYCHECK_API_KEY is missing');
    return { error: 'NUVD временно недоступен. Попробуй зарегистрироваться позже.' };
  }

  // req.ip is derived by Express from Render's configured reverse proxy.
  // Never trust a client-supplied X-Forwarded-For value directly.
  const lookupIp = normalizePublicIpForLookup(req.ip);
  if (!lookupIp) {
    console.error('[NUVD] client IP rejected by public-IP validation');
    return { error: 'NUVD не смог проверить подключение. Попробуй позже.' };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    console.info('[NUVD] lookup started');
    const url = new URL(`https://proxycheck.io/v3/${encodeURIComponent(lookupIp)}`);
    url.searchParams.set('key', apiKey);
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { 'Accept': 'application/json' }
    });
    if (!response.ok) throw new Error('ProxyCheck HTTP ' + response.status);

    const data = await response.json();
    if (!data || !['ok', 'warning'].includes(data.status)) {
      throw new Error('ProxyCheck returned an unavailable status');
    }
    const item = data[lookupIp];
    if (!item || typeof item !== 'object') {
      throw new Error('ProxyCheck returned no IP result');
    }

    const detections = item.detections || {};
    const anonymous = detections.anonymous === true ||
      detections.vpn === true || detections.proxy === true ||
      String(item.proxy || '').toLowerCase() === 'yes';

    if (anonymous) {
      // Store only the screening outcome, never the IP or provider response.
      try {
        db.prepare("INSERT INTO nuvd_events(username,result) VALUES(?,?)")
          .run(String(username || '').slice(0, 24), 'blocked_proxy_or_vpn');
      } catch (e) {
        console.error('[NUVD] event log failed:', e.message);
      }
      console.info('[NUVD] screening result: anonymous connection');
      return { blocked: true };
    }

    console.info('[NUVD] screening result: clear');
    return { blocked: false };
  } catch (error) {
    // Do not log the request URL, IP address, API key, or full provider response.
    console.error('[NUVD] lookup failed:', error.name === 'AbortError' ? 'request timed out' : error.message);
    return { error: 'NUVD не смог проверить подключение. Попробуй позже.' };
  } finally {
    clearTimeout(timeout);
  }
}

// ===== API =====
app.post('/api/register', async (req, res) => {
  const { username, password } = req.body || {};
  const check = await nuvdCheckRegistration(req, username || '');
  if (check.error) return res.status(503).json({ error: check.error });
  if (check.blocked) {
    return res.status(403).json({
      error: 'Proxy or Vpn detected. If this is an error, please contact support: t.me/NUsupport'
    });
  }
  const result = registerUser(username, password);
  if (result.error) return res.status(400).json(result);
  const token = jwt.sign({ id: result.id }, JWT_SECRET, { expiresIn: '7d' });
  res.json({ token, username: result.username, role: result.role });
});

app.post('/api/login', (req, res) => {
  const { username, password } = req.body || {};
  const result = loginUser(username, password);
  if (result.error) return res.status(400).json(result);
  const ban = activeBan(result.id);
  if (ban) return res.status(403).json({ error: 'Аккаунт заблокирован: '+ban.reason, expires_at:ban.expires_at });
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
    const ban=activeBan(user.id); if(ban)return res.status(403).json({error:'Аккаунт заблокирован: '+ban.reason,expires_at:ban.expires_at});
    res.json(user);
  } catch { res.status(401).json({ error: 'Неверный токен' }); }
});

app.get('/api/achievements', (req, res) => {
  const user = readAuthUser(req, res); if (!user) return;
  try { res.json({ achievements: getAchievements(user.id) }); }
  catch (e) { console.error('achievements', e); res.status(500).json({ error: 'Не удалось загрузить достижения' }); }
});

app.post('/api/save_run', (req, res) => {
  const user = readAuthUser(req, res); if (!user) return;
  try { const result = recordRun(user.id, { score: req.body.score, kills: req.body.kills, wave: req.body.wave });
    if (result.error) return res.status(400).json(result);
    // Новогодний прогресс учитывается отдельно и не меняет обычные награды забега.
    try { addNewYearRun(user.id, req.body.kills, req.body.wave); }
    catch (eventError) { console.error('[NEWYEAR] progress update failed:', eventError.message); }
    res.json({ success: true, earned: result.earned, runCrystals: result.runCrystals, xp: result.xp, newlyUnlocked: result.newlyUnlocked || [], user: result.user });
  } catch (e) { console.error('save_run', e); res.status(500).json({ error: 'Не удалось сохранить результат' }); }
});

// ===== NEW YEAR EVENT API =====
app.get('/api/newyear/state', (req, res) => {
  const user = readAuthUser(req, res); if (!user) return;
  try { res.json(getNewYearState(user.id)); }
  catch (e) { console.error('[NEWYEAR] state:', e); res.status(500).json({ error: 'Не удалось загрузить новогодний ивент' }); }
});
app.post('/api/newyear/claim-day', (req, res) => {
  const user = readAuthUser(req, res); if (!user) return;
  try { const result = claimNewYearDay(user.id, req.body?.day); if (result.error) return res.status(400).json(result); res.json(result); }
  catch (e) { console.error('[NEWYEAR] claim-day:', e); res.status(500).json({ error: 'Не удалось получить подарок' }); }
});
app.post('/api/newyear/claim-task', (req, res) => {
  const user = readAuthUser(req, res); if (!user) return;
  try { const result = claimNewYearTask(user.id, req.body?.taskId); if (result.error) return res.status(400).json(result); res.json(result); }
  catch (e) { console.error('[NEWYEAR] claim-task:', e); res.status(500).json({ error: 'Не удалось получить награду задания' }); }
});
app.post('/api/newyear/buy', (req, res) => {
  const user = readAuthUser(req, res); if (!user) return;
  try { const result = buyNewYearItem(user.id, req.body?.itemId); if (result.error) return res.status(400).json(result); res.json(result); }
  catch (e) { console.error('[NEWYEAR] buy:', e); res.status(500).json({ error: 'Не удалось совершить покупку' }); }
});
app.post('/api/newyear/open-case', (req, res) => {
  const user = readAuthUser(req, res); if (!user) return;
  try { const result = openNewYearCase(user.id); if (result.error) return res.status(400).json(result); res.json(result); }
  catch (e) { console.error('[NEWYEAR] open-case:', e); res.status(500).json({ error: 'Не удалось открыть новогодний кейс' }); }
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
  const { token, target, amount } = req.body || {};
  const safeAmount = Number(amount);
  if (!Number.isSafeInteger(safeAmount) || safeAmount < 1 || safeAmount > 100000) {
    return res.status(400).json({ error: 'Количество должно быть целым числом от 1 до 100000' });
  }
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    const admin = getUserById(decoded.id);
    if (admin.role !== 'creator' && admin.role !== 'admin') return res.status(403).json({ error: 'Нет прав' });
    const { db } = require('./db');
    const user = db.prepare('SELECT * FROM users WHERE username = ?').get(target);
    if (!user) return res.status(404).json({ error: 'Игрок не найден' });
    db.prepare('UPDATE users SET crystals = crystals + ? WHERE id = ?').run(safeAmount, user.id);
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
    const validRoles = ['player', 'helper', 'moderator', 'admin', 'blogger'];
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


// ===== GOLD: промокоды, баланс и награда за босса =====
app.post('/api/admin/gold-promo', (req,res)=>{
  const admin=readAuthUser(req,res); if(!admin)return;
  if(admin.role!=='creator'&&admin.role!=='admin')return res.status(403).json({error:'Нет прав'});
  const result=createGoldPromo(req.body?.name,Number(req.body?.amount),Number(req.body?.maxUses),admin.id);
  if(result.error)return res.status(400).json(result);
  res.json(result);
});
app.post('/api/admin/gold-promo/list',(req,res)=>{
  const admin=readAuthUser(req,res); if(!admin)return;
  if(admin.role!=='creator'&&admin.role!=='admin')return res.status(403).json({error:'Нет прав'});
  res.json({promos:listGoldPromos()});
});
app.post('/api/admin/gold-promo/info',(req,res)=>{
  const admin=readAuthUser(req,res); if(!admin)return;
  if(admin.role!=='creator'&&admin.role!=='admin')return res.status(403).json({error:'Нет прав'});
  const promo=getGoldPromo(req.body?.name); if(!promo)return res.status(404).json({error:'Промокод не найден'});
  res.json({promo});
});
app.post('/api/admin/gold-promo/delete',(req,res)=>{
  const admin=readAuthUser(req,res); if(!admin)return;
  if(admin.role!=='creator'&&admin.role!=='admin')return res.status(403).json({error:'Нет прав'});
  const result=deleteGoldPromo(req.body?.name); if(result.error)return res.status(404).json(result);
  res.json(result);
});
app.post('/api/gold/activate-promo',(req,res)=>{
  const user=readAuthUser(req,res); if(!user)return;
  const result=useGoldPromo(user.id,req.body?.code);
  if(result.error)return res.status(400).json(result);
  res.json(result);
});
app.post('/api/gold/boss-reward',(req,res)=>{
  const user=readAuthUser(req,res); if(!user)return;
  const result=awardBossGold(user.id);
  if(result.error)return res.status(429).json(result);
  res.json(result);
});


// ===== GOLD STORE: catalogue, inventory, purchases and crates =====
app.get('/api/gold-shop',(req,res)=>{const user=readAuthUser(req,res);if(!user)return;res.json(getGoldShop(user.id));});
app.post('/api/gold-shop/buy',(req,res)=>{const user=readAuthUser(req,res);if(!user)return;const result=buyGoldShopItem(user.id,String(req.body?.itemId||''));if(result.error)return res.status(400).json(result);res.json(result);});
app.post('/api/gold-shop/equip',(req,res)=>{const user=readAuthUser(req,res);if(!user)return;const result=equipGoldShopItem(user.id,String(req.body?.itemId||''));if(result.error)return res.status(400).json(result);res.json(result);});
app.post('/api/gold-shop/open-crate',(req,res)=>{const user=readAuthUser(req,res);if(!user)return;const result=openGoldCrate(user.id,String(req.body?.crateId||''));if(result.error)return res.status(400).json(result);res.json(result);});
app.post('/api/admin/shop/add',(req,res)=>{const admin=readAuthUser(req,res);if(!admin)return;if(!['creator','admin'].includes(admin.role))return res.status(403).json({error:'Нет прав'});const result=adminAddShopItem(req.body||{});if(result.error)return res.status(400).json(result);res.json(result);});
app.post('/api/admin/shop/remove',(req,res)=>{const admin=readAuthUser(req,res);if(!admin)return;if(!['creator','admin'].includes(admin.role))return res.status(403).json({error:'Нет прав'});const result=adminRemoveShopItem(req.body?.id);if(result.error)return res.status(404).json(result);res.json(result);});
app.post('/api/admin/shop/price',(req,res)=>{const admin=readAuthUser(req,res);if(!admin)return;if(!['creator','admin'].includes(admin.role))return res.status(403).json({error:'Нет прав'});const result=adminSetShopPrice(req.body?.id,Number(req.body?.price));if(result.error)return res.status(400).json(result);res.json(result);});
app.post('/api/admin/shop/list',(req,res)=>{const admin=readAuthUser(req,res);if(!admin)return;if(!['creator','admin'].includes(admin.role))return res.status(403).json({error:'Нет прав'});res.json({items:db.prepare('SELECT id,name,category,price,rarity,active FROM shop_items ORDER BY active DESC,price').all()});});

// ===== NEON ULTRA 6.0 PROFILE =====
app.get('/api/profile',(req,res)=>{const user=readAuthUser(req,res);if(!user)return;const equipped=db.prepare('SELECT e.category,e.item_id,i.name FROM user_equipped e LEFT JOIN shop_items i ON i.id=e.item_id WHERE e.user_id=?').all(user.id);res.json({user,equipped});});
app.post('/api/profile',(req,res)=>{const user=readAuthUser(req,res);if(!user)return;const result=saveProfile(user.id,req.body||{});if(result.error)return res.status(400).json(result);res.json(result);});
app.post('/api/creator/verifycation',(req,res)=>{const user=readAuthUser(req,res);if(!user)return;if(user.role!=='creator')return res.status(403).json({error:'Команда доступна только креатору'});const result=setVerifiedByCreator(user.id,req.body?.username,req.body?.enabled!==false);if(result.error)return res.status(400).json(result);res.json(result);});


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




// ===== LIVEKIT VOICE CHAT =====
// The LiveKit API secret is read only from Render environment variables.
// Clients receive short-lived room-scoped tokens; they never receive the API secret.
app.post('/api/voice/token', async (req, res) => {
  const user = readAuthUser(req, res);
  if (!user) return;

  const apiKey = String(process.env.LIVEKIT_API_KEY || '').trim();
  const apiSecret = String(process.env.LIVEKIT_API_SECRET || '').trim();
  const livekitUrl = String(process.env.LIVEKIT_URL || '').trim();
  if (!apiKey || !apiSecret || !livekitUrl) {
    return res.status(503).json({ error: 'Голосовой чат ещё не настроен на сервере.' });
  }

  const roomCode = String(req.body?.roomId || '').trim().toUpperCase();
  if (!/^[A-Z0-9_-]{1,32}$/.test(roomCode)) {
    return res.status(400).json({ error: 'Некорректный код комнаты.' });
  }

  // A user may obtain a voice token only for a game room they currently belong to.
  const normalRoom = rooms[roomCode];
  const normalMember = !!normalRoom?.players?.some(p => p.user?.id === user.id);
  const match = liveMatches[roomCode];
  const matchMember = !!match?.players?.some(p => p.userId === user.id);
  if (!normalMember && !matchMember) {
    return res.status(403).json({ error: 'Ты не участник этой игровой комнаты.' });
  }

  if (playerCheckLocked(user.id)) {
    return res.status(403).json({ error: 'Голосовой чат недоступен во время проверки NUAC.' });
  }

  try {
    const voiceRoom = 'neon-' + roomCode;
    const token = new AccessToken(apiKey, apiSecret, {
      identity: String(user.id),
      name: String(user.username || 'Player').slice(0, 64),
      ttl: '10m'
    });
    token.addGrant({
      roomJoin: true,
      room: voiceRoom,
      canPublish: true,
      canSubscribe: true,
      canPublishData: false
    });
    const jwtToken = await token.toJwt();
    return res.json({ token: jwtToken, url: livekitUrl, room: voiceRoom });
  } catch (error) {
    console.error('[VOICE] token generation failed:', error?.message || 'unknown error');
    return res.status(500).json({ error: 'Не удалось подготовить голосовое подключение.' });
  }
});


// ===== БЕЗОПАСНОЕ СКАЧИВАНИЕ GAME.DB =====
// Экспорт доступен только владельцу проекта (creator).
// Используем SQLite backup API, чтобы получить целостную копию даже при активной игре.
app.get('/api/admin/database/export', async (req, res) => {
  const admin = readAuthUser(req, res);
  if (!admin) return;
  if (admin.role !== 'creator') {
    return res.status(403).json({ error: 'Скачивание базы доступно только создателю проекта' });
  }

  const backupPath = path.join(
    os.tmpdir(),
    `neon-ultra-game-${Date.now()}-${Math.random().toString(36).slice(2)}.db`
  );

  try {
    await db.backup(backupPath);
    res.download(backupPath, 'game.db', (error) => {
      fs.promises.unlink(backupPath).catch(() => {});
      if (error && !res.headersSent) {
        console.error('Ошибка отправки game.db:', error);
        res.status(500).json({ error: 'Не удалось отправить резервную копию базы' });
      }
    });
  } catch (error) {
    fs.promises.unlink(backupPath).catch(() => {});
    console.error('Ошибка создания game.db:', error);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Не удалось создать резервную копию базы' });
    }
  }
});

// ===== NUAC STAFF API =====
function staffAuth(req,res,minimum='moderator'){
  const user=readAuthUser(req,res);
  if(!user)return null;
  if(!staffAllowed(user,minimum)){res.status(403).json({error:'Нет прав'});return null;}
  return user;
}
app.get('/api/staff/nuvd/events',(req,res)=>{
  const staff=staffAuth(req,res,'moderator'); if(!staff)return;
  const events=db.prepare('SELECT id,username,result,created_at FROM nuvd_events ORDER BY id DESC LIMIT 50').all();
  res.json({events});
});
function onlineUserIds(){
  const ids=new Set();
  for(const s of io.sockets.sockets.values()) if(s.user?.id) ids.add(s.user.id);
  return ids;
}
app.get('/api/staff/players',(req,res)=>{
  const staff=staffAuth(req,res,'moderator'); if(!staff)return;
  const online=onlineUserIds();
  const rows=db.prepare(`SELECT id,username,role,level,total_kills,total_score,created_at FROM users ORDER BY username COLLATE NOCASE`).all();
  const result=rows.map(u=>{
    const ban=activeBan(u.id);
    const check=db.prepare("SELECT id,status,created_at FROM nuac_checks WHERE user_id=? AND status IN ('pending','active') ORDER BY id DESC LIMIT 1").get(u.id);
    const flags=db.prepare("SELECT COUNT(*) AS n,MAX(created_at) AS last FROM nuac_flags WHERE user_id=? AND reviewed=0").get(u.id);
    const nuacCase=db.prepare("SELECT id,stage,status,updated_at FROM nuac_cases WHERE user_id=? AND status='active' ORDER BY id DESC LIMIT 1").get(u.id);
    return {...u,online:online.has(u.id),banned:!!ban,banExpires:ban?.expires_at||null,check:check||null,flags:flags.n,lastFlag:flags.last||null,nuacCase:nuacCase||null};
  });
  res.json({players:result});
});
app.post('/api/staff/check',(req,res)=>{
  const staff=staffAuth(req,res,'moderator'); if(!staff)return;
  const target=db.prepare('SELECT id,username,role FROM users WHERE username=? COLLATE NOCASE').get(String(req.body?.target||'').trim());
  if(!target)return res.status(404).json({error:'Игрок не найден'});
  if(!staffCanActOn(staff,target))return res.status(403).json({error:'Нельзя вызвать на проверку себя или сотрудника равного/более высокого ранга'});
  const existing=db.prepare("SELECT id FROM nuac_checks WHERE user_id=? AND status IN ('pending','active')").get(target.id);
  if(existing)return res.status(409).json({error:'У игрока уже идёт проверка',checkId:existing.id});
  const info=db.prepare("INSERT INTO nuac_checks(user_id,issued_by,reason,status) VALUES(?,?,?,'pending')")
    .run(target.id,staff.id,String(req.body?.reason||'Подозрение на читы').slice(0,200));
  db.prepare("INSERT INTO nuac_audit(actor_id,target_id,action,details) VALUES(?,?,?,?)").run(staff.id,target.id,'check_start','');
  for(const s of io.sockets.sockets.values()) if(s.user?.id===target.id){
    s.emit('nuac_check_started',{id:info.lastInsertRowid,reason:'ПРОВЕРКА НА ЧИТЫ'});
  }
  res.json({success:true,checkId:info.lastInsertRowid});
});
app.post('/api/staff/check/:id/resolve',(req,res)=>{
  const staff=staffAuth(req,res,'moderator'); if(!staff)return;
  const id=Number(req.params.id), result=String(req.body?.result||'cleared').slice(0,200);
  const row=db.prepare("SELECT * FROM nuac_checks WHERE id=? AND status IN ('pending','active')").get(id);
  if(!row)return res.status(404).json({error:'Активная проверка не найдена'});
  db.prepare("UPDATE nuac_checks SET status='resolved',result=?,updated_at=strftime('%s','now') WHERE id=?").run(result,id);
  db.prepare("INSERT INTO nuac_audit(actor_id,target_id,action,details) VALUES(?,?,?,?)").run(staff.id,row.user_id,'check_resolve',result);
  for(const s of io.sockets.sockets.values()) if(s.user?.id===row.user_id) s.emit('nuac_check_resolved',{result});
  res.json({success:true});
});
// NUAC Deep Verification 2.0: staff-driven stages; no automatic punishment.
const NUAC_STAGES = [
 'Сбор сигналов', 'Проверка контекста', 'Повторное наблюдение',
 'Сопоставление независимых доказательств', 'Ручная проверка стаффом', 'Решение'
];
app.post('/api/staff/nuac/advance',(req,res)=>{
  const staff=staffAuth(req,res,'moderator'); if(!staff)return;
  const target=db.prepare('SELECT id,username,role FROM users WHERE username=? COLLATE NOCASE').get(String(req.body?.target||'').trim());
  if(!target)return res.status(404).json({error:'Игрок не найден'});
  if(!staffCanActOn(staff,target))return res.status(403).json({error:'Нельзя запускать NUAC-проверку для сотрудника равного/более высокого ранга'});
  let c=db.prepare("SELECT * FROM nuac_cases WHERE user_id=? AND status='active' ORDER BY id DESC LIMIT 1").get(target.id);
  if(!c){const r=db.prepare("INSERT INTO nuac_cases(user_id,opened_by,stage,status) VALUES(?,?,1,'active')").run(target.id,staff.id);c=db.prepare('SELECT * FROM nuac_cases WHERE id=?').get(r.lastInsertRowid);}
  if(c.stage>=6)return res.status(409).json({error:'Проверка уже дошла до этапа решения'});
  let evidenceWarning=null, independentSources=null;
  if(c.stage===3){
    independentSources=db.prepare("SELECT COUNT(DISTINCT code) AS n FROM nuac_flags WHERE user_id=? AND created_at>? AND severity>=2").get(target.id,Math.floor(Date.now()/1000)-86400).n;
    if(independentSources<2)evidenceWarning='Недостаточно независимых источников: этап продолжен только для ручной проверки, это не подтверждает нарушение.';
  }
  const next=c.stage+1;
  db.prepare("UPDATE nuac_cases SET stage=?,updated_at=strftime('%s','now') WHERE id=?").run(next,c.id);
  db.prepare("INSERT INTO nuac_audit(actor_id,target_id,action,details) VALUES(?,?,?,?)").run(staff.id,target.id,'nuac_stage',JSON.stringify({caseId:c.id,stage:next,name:NUAC_STAGES[next-1],independentSources,evidenceWarning}));
  res.json({success:true,caseId:c.id,stage:next,stageName:NUAC_STAGES[next-1],independentSources,evidenceWarning});
});
app.get('/api/staff/nuac/case',(req,res)=>{
  const staff=staffAuth(req,res,'moderator'); if(!staff)return;
  const target=db.prepare('SELECT id,username FROM users WHERE username=? COLLATE NOCASE').get(String(req.query?.target||'').trim());
  if(!target)return res.status(404).json({error:'Игрок не найден'});
  const c=db.prepare("SELECT * FROM nuac_cases WHERE user_id=? ORDER BY id DESC LIMIT 1").get(target.id)||null;
  const flags=db.prepare("SELECT id,code,details,severity,created_at,reviewed FROM nuac_flags WHERE user_id=? ORDER BY id DESC LIMIT 30").all(target.id);
  const independentSources=db.prepare("SELECT COUNT(DISTINCT code) AS n FROM nuac_flags WHERE user_id=? AND created_at>? AND severity>=2").get(target.id,Math.floor(Date.now()/1000)-86400).n;
  res.json({case:c,stageName:c?.stage?NUAC_STAGES[c.stage-1]:null,stages:NUAC_STAGES,independentSources,flags});
});
app.post('/api/staff/nuac/close',(req,res)=>{
  const staff=staffAuth(req,res,'moderator'); if(!staff)return;
  const id=Number(req.body?.caseId), decision=String(req.body?.decision||'insufficient_data').slice(0,80);
  const c=db.prepare("SELECT * FROM nuac_cases WHERE id=? AND status='active'").get(id);
  if(!c)return res.status(404).json({error:'Активная NUAC-проверка не найдена'});
  // Closing a case never bans the player. A ban remains a separate explicit staff action.
  db.prepare("UPDATE nuac_cases SET status='closed',decision=?,closed_by=?,updated_at=strftime('%s','now') WHERE id=?").run(decision,staff.id,id);
  db.prepare("INSERT INTO nuac_audit(actor_id,target_id,action,details) VALUES(?,?,?,?)").run(staff.id,c.user_id,'nuac_case_close',JSON.stringify({caseId:id,decision}));
  res.json({success:true,decision});
});

app.post('/api/staff/ban',(req,res)=>{
  const staff=staffAuth(req,res,'moderator'); if(!staff)return;
  const target=db.prepare('SELECT id,username,role FROM users WHERE username=? COLLATE NOCASE').get(String(req.body?.target||'').trim());
  if(!target)return res.status(404).json({error:'Игрок не найден'});
  if(!staffCanActOn(staff,target))return res.status(403).json({error:'Нельзя блокировать себя или сотрудника равного/более высокого ранга'});
  const days=Number(req.body?.days);
  if(!Number.isInteger(days)||days<1||days>3650)return res.status(400).json({error:'Срок бана укажи в днях (1–3650)'});
  if(staff.role==='moderator' && days>30)return res.status(403).json({error:'Модератор может выдать бан максимум на 30 дней'});
  const reason=String(req.body?.reason||'Нарушение правил').slice(0,300);
  const ban=banUser(target.id,staff.id,reason,days*86400,'staff');
  for(const s of io.sockets.sockets.values()) if(s.user?.id===target.id){s.emit('nuac_banned',{reason,expires_at:ban.expires_at});s.disconnect(true);}
  res.json({success:true,expires_at:ban.expires_at});
});
app.post('/api/staff/ban/cheats',(req,res)=>{
  const staff=staffAuth(req,res,'admin'); if(!staff)return;
  const target=db.prepare('SELECT id,role FROM users WHERE username=? COLLATE NOCASE').get(String(req.body?.target||'').trim());
  if(!target)return res.status(404).json({error:'Игрок не найден'});
  if(!staffCanActOn(staff,target))return res.status(403).json({error:'Нельзя блокировать сотрудника равного/более высокого ранга'});
  const admitted=!!req.body?.admitted;
  const days=admitted?60:90;
  const ban=banUser(target.id,staff.id,admitted?'Признание в использовании читов':'Подтверждённое использование читов без признания',days*86400,'cheats');
  for(const s of io.sockets.sockets.values()) if(s.user?.id===target.id){s.emit('nuac_banned',{reason:ban.reason,expires_at:ban.expires_at});s.disconnect(true);}
  res.json({success:true,days,expires_at:ban.expires_at});
});
app.post('/api/staff/unban',(req,res)=>{
  const staff=staffAuth(req,res,'admin'); if(!staff)return;
  const target=db.prepare('SELECT id,role FROM users WHERE username=? COLLATE NOCASE').get(String(req.body?.target||'').trim());
  if(!target)return res.status(404).json({error:'Игрок не найден'});
  if(!staffCanActOn(staff,target))return res.status(403).json({error:'Нельзя снимать блокировку с сотрудника равного/более высокого ранга'});
  db.prepare('UPDATE nuac_bans SET active=0 WHERE user_id=? AND active=1').run(target.id);
  db.prepare("INSERT INTO nuac_audit(actor_id,target_id,action,details) VALUES(?,?,?,?)").run(staff.id,target.id,'unban','');
  res.json({success:true});
});
app.get('/api/staff/flags',(req,res)=>{
  const staff=staffAuth(req,res,'moderator'); if(!staff)return;
  const flags=db.prepare(`SELECT f.*,u.username FROM nuac_flags f JOIN users u ON u.id=f.user_id WHERE f.reviewed=0 ORDER BY f.severity DESC,f.created_at DESC LIMIT 200`).all();
  res.json({flags});
});
app.post('/api/staff/flags/:id/review',(req,res)=>{
  const staff=staffAuth(req,res,'moderator'); if(!staff)return;
  const id=Number(req.params.id);
  if(!Number.isSafeInteger(id)||id<1)return res.status(400).json({error:'Некорректный ID события'});
  const flag=db.prepare('SELECT id,user_id FROM nuac_flags WHERE id=?').get(id);
  if(!flag)return res.status(404).json({error:'Событие NUAC не найдено'});
  db.prepare('UPDATE nuac_flags SET reviewed=1 WHERE id=?').run(id);
  db.prepare("INSERT INTO nuac_audit(actor_id,target_id,action,details) VALUES(?,?,?,?)").run(staff.id,flag.user_id,'flag_review',JSON.stringify({flagId:id}));
  res.json({success:true});
});
app.post('/api/staff/observe',(req,res)=>{
  const staff=staffAuth(req,res,'moderator'); if(!staff)return;
  const target=db.prepare('SELECT id,username,role FROM users WHERE username=? COLLATE NOCASE').get(String(req.body?.target||'').trim());
  if(!target)return res.status(404).json({error:'Игрок не найден'});
  if(!staffCanActOn(staff,target))return res.status(403).json({error:'Нельзя наблюдать за сотрудником равного/более высокого ранга'});
  const sessions=[...io.sockets.sockets.values()].filter(s=>s.user?.id===target.id);
  if(!sessions.length)return res.status(409).json({error:'Игрок сейчас не в сети'});
  const staffSockets=[...io.sockets.sockets.values()].filter(s=>s.user?.id===staff.id);
  const previousTargets=new Set(staffSockets.map(s=>s.nuacObserving).filter(Boolean));
  for(const s of staffSockets)s.nuacObserving=target.id;
  for(const oldId of previousTargets){
    if(oldId===target.id)continue;
    const stillObserved=[...io.sockets.sockets.values()].some(s=>s.nuacObserving===oldId&&s.user&&staffAllowed(s.user,'moderator'));
    if(!stillObserved)for(const player of io.sockets.sockets.values())if(player.user?.id===oldId)player.nuacObserved=false;
  }
  for(const s of sessions){s.nuacObserved=true;s.emit('nuac_observe_enabled',{by:staff.username});}
  db.prepare("INSERT INTO nuac_audit(actor_id,target_id,action,details) VALUES(?,?,?,?)").run(staff.id,target.id,'observe_start','');
  res.json({success:true,username:target.username});
});
app.post('/api/staff/observe/stop',(req,res)=>{
  const staff=staffAuth(req,res,'moderator'); if(!staff)return;
  const requested=String(req.body?.target||'').trim();
  const target=requested?db.prepare('SELECT id,username FROM users WHERE username=? COLLATE NOCASE').get(requested):null;
  if(requested&&!target)return res.status(404).json({error:'Игрок не найден'});
  let stopped=0;
  for(const observer of io.sockets.sockets.values()){
    if(observer.user?.id===staff.id && observer.nuacObserving && (!target||observer.nuacObserving===target.id)){
      const targetId=observer.nuacObserving; observer.nuacObserving=null; stopped++;
      const stillObserved=[...io.sockets.sockets.values()].some(s=>s.nuacObserving===targetId&&s.user&&staffAllowed(s.user,'moderator'));
      if(!stillObserved)for(const player of io.sockets.sockets.values())if(player.user?.id===targetId)player.nuacObserved=false;
      db.prepare("INSERT INTO nuac_audit(actor_id,target_id,action,details) VALUES(?,?,?,?)").run(staff.id,targetId,'observe_stop','');
    }
  }
  res.json({success:true,stopped});
});


// ===== FROST RAID: СКЛАД, БРОНЯ, ДОПУСК И ПОТЕРИ =====
const RAID_MAPS = {
  frost_base:{name:'Радиационная база',radiation:true,unlock:1},
  frozen_metro:{name:'Заражённое метро',radiation:true,unlock:8},
  nuclear_complex:{name:'Ядерный комплекс',radiation:true,unlock:8},
  snow_outpost:{name:'Снежный аванпост',radiation:false,unlock:1},
  ice_depot:{name:'Ледяное депо',radiation:false,unlock:1},
  abandoned_village:{name:'Заброшенный посёлок',radiation:false,unlock:1},
  arctic_bunker:{name:'Арктический бункер',radiation:false,unlock:1}
};
const ARMOR_PRICES = {1:0,2:150,3:350,4:700,5:1300,6:2200};
function raidUserState(id){const u=db.prepare('SELECT * FROM users WHERE id=?').get(id);if(!u)return null;let armor=[];let stash=[];try{armor=JSON.parse(u.armor_inventory||'[1]')}catch{}try{stash=JSON.parse(u.raid_stash||'[]')}catch{}return{armor_inventory:Array.isArray(armor)?armor:[1],equipped_armor:Number(u.equipped_armor)||1,stash:Array.isArray(stash)?stash:[],crystals:u.crystals,level:u.level||1};}
app.get('/api/raid/state',(req,res)=>{const u=readAuthUser(req,res);if(!u)return;const state=raidUserState(u.id);const active=db.prepare("SELECT id,map_id,loot_json,started_at FROM raid_sessions WHERE user_id=? AND status='active' ORDER BY id DESC LIMIT 1").get(u.id);res.json({state, maps:RAID_MAPS, prices:ARMOR_PRICES, activeRaid:active||null});});
app.post('/api/raid/armor/buy',(req,res)=>{const u=readAuthUser(req,res);if(!u)return;const level=Number(req.body?.level);const price=ARMOR_PRICES[level];if(price===undefined||level<2)return res.status(400).json({error:'Неверный уровень брони'});const row=db.prepare('SELECT * FROM users WHERE id=?').get(u.id);let owned=[];try{owned=JSON.parse(row.armor_inventory||'[1]')}catch{}if(!Array.isArray(owned))owned=[1];if(owned.includes(level))return res.status(400).json({error:'Такая броня уже есть на складе'});if(row.crystals<price)return res.status(400).json({error:'Недостаточно кристаллов'});owned.push(level);db.prepare('UPDATE users SET crystals=crystals-?,armor_inventory=?,equipped_armor=? WHERE id=?').run(price,JSON.stringify(owned),level,u.id);res.json({success:true,state:raidUserState(u.id)});});
app.post('/api/raid/armor/equip',(req,res)=>{const u=readAuthUser(req,res);if(!u)return;const level=Number(req.body?.level);const s=raidUserState(u.id);if(!Number.isInteger(level)||!s.armor_inventory.includes(level))return res.status(400).json({error:'Этой брони нет на складе'});db.prepare('UPDATE users SET equipped_armor=? WHERE id=?').run(level,u.id);res.json({success:true,state:raidUserState(u.id)});});
app.post('/api/raid/enter',(req,res)=>{const u=readAuthUser(req,res);if(!u)return;const mapId=String(req.body?.mapId||'');const map=RAID_MAPS[mapId];if(!map)return res.status(400).json({error:'Неизвестная карта'});if((u.level||1)<map.unlock)return res.status(403).json({error:'Карта откроется после 7 уровня'});const state=raidUserState(u.id);if(map.radiation&&state.equipped_armor<5)return res.status(403).json({error:'ДОСТУП ЗАПРЕЩЁН: нужна броня V или VI уровня'});const active=db.prepare("SELECT id,loot_json FROM raid_sessions WHERE user_id=? AND status='active' ORDER BY id DESC").all(u.id);const hasLoot=active.some(r=>{try{const x=JSON.parse(r.loot_json||'[]');return !Array.isArray(x)||x.length>0;}catch{return true;}});if(hasLoot)return res.status(409).json({error:'У тебя есть незавершённый рейд с добычей. Сначала заверши его.'});if(active.length){const abandon=db.prepare("UPDATE raid_sessions SET status='abandoned',finished_at=strftime('%s','now') WHERE user_id=? AND status='active'");abandon.run(u.id);}const info=db.prepare('INSERT INTO raid_sessions(user_id,map_id,status,loot_json) VALUES(?,?,?,?)').run(u.id,mapId,'active','[]');res.json({success:true,raidId:info.lastInsertRowid,map,armor:state.equipped_armor,message:'Рейд начат'});});
app.post('/api/raid/loot',(req,res)=>{const u=readAuthUser(req,res);if(!u)return;const raid=db.prepare("SELECT * FROM raid_sessions WHERE user_id=? AND status='active' ORDER BY id DESC LIMIT 1").get(u.id);if(!raid)return res.status(404).json({error:'Активный рейд не найден'});const item=String(req.body?.item||'').trim().slice(0,40);if(!item)return res.status(400).json({error:'Предмет не указан'});let loot=[];try{loot=JSON.parse(raid.loot_json)}catch{}if(loot.length>=40)return res.status(400).json({error:'Рюкзак заполнен'});loot.push({id:Date.now().toString(36)+Math.random().toString(36).slice(2,6),name:item});db.prepare('UPDATE raid_sessions SET loot_json=? WHERE id=?').run(JSON.stringify(loot),raid.id);res.json({success:true,loot});});
app.post('/api/raid/extract',(req,res)=>{const u=readAuthUser(req,res);if(!u)return;const raid=db.prepare("SELECT * FROM raid_sessions WHERE user_id=? AND status='active' ORDER BY id DESC LIMIT 1").get(u.id);if(!raid)return res.status(404).json({error:'Активный рейд не найден'});let loot=[];try{loot=JSON.parse(raid.loot_json)}catch{}const row=db.prepare('SELECT raid_stash FROM users WHERE id=?').get(u.id);let stash=[];try{stash=JSON.parse(row.raid_stash||'[]')}catch{}stash.push(...loot);db.prepare("UPDATE users SET raid_stash=? WHERE id=?").run(JSON.stringify(stash),u.id);db.prepare("UPDATE raid_sessions SET status='extracted',finished_at=strftime('%s','now') WHERE id=?").run(raid.id);res.json({success:true,secured:loot.length,state:raidUserState(u.id)});});
app.post('/api/raid/death',(req,res)=>{const u=readAuthUser(req,res);if(!u)return;const raid=db.prepare("SELECT * FROM raid_sessions WHERE user_id=? AND status='active' ORDER BY id DESC LIMIT 1").get(u.id);if(!raid)return res.status(404).json({error:'Активный рейд не найден'});const map=RAID_MAPS[raid.map_id];let loot=[];try{loot=JSON.parse(raid.loot_json)}catch{}let dropped=[];if(map.radiation){dropped=loot;const armorDrops=Math.random()<0.35; if(armorDrops){const row=db.prepare('SELECT equipped_armor,armor_inventory FROM users WHERE id=?').get(u.id);const armorLevel=Number(row.equipped_armor)||1;dropped.push({name:'Броня '+armorLevel+' уровня',type:'armor'});let owned=[];try{owned=JSON.parse(row.armor_inventory||'[1]')}catch{}owned=Array.isArray(owned)?owned.filter(x=>Number(x)!==armorLevel):[1];if(!owned.includes(1))owned.unshift(1);const fallback=Math.max(...owned.map(Number).filter(Number.isFinite));db.prepare('UPDATE users SET armor_inventory=?,equipped_armor=? WHERE id=?').run(JSON.stringify(owned),fallback||1,u.id);}}else{const count=loot.length?Math.max(1,Math.floor(Math.random()*Math.min(loot.length,3))+1):0;for(let i=0;i<count;i++){const ix=Math.floor(Math.random()*loot.length);dropped.push(loot.splice(ix,1)[0]);}}const row=db.prepare('SELECT raid_stash FROM users WHERE id=?').get(u.id);let stash=[];try{stash=JSON.parse(row.raid_stash||'[]')}catch{}if(!map.radiation)stash.push(...loot);db.prepare('UPDATE users SET raid_stash=? WHERE id=?').run(JSON.stringify(stash),u.id);db.prepare("UPDATE raid_sessions SET status='dead',finished_at=strftime('%s','now') WHERE id=?").run(raid.id);res.json({success:true,dropped,kept:map.radiation?[]:loot,armorDropped:dropped.some(x=>x.type==='armor'),state:raidUserState(u.id)});});
app.get('/api/raid/stash',(req,res)=>{const u=readAuthUser(req,res);if(!u)return;res.json({stash:raidUserState(u.id).stash});});

// ===== NEON ULTRA ESPORTS API =====
const esportsQueue = [];
function esportsTeamFor(userId){return db.prepare(`SELECT t.*,m.user_id FROM esports_teams t JOIN esports_team_members m ON m.team_id=t.id WHERE m.user_id=?`).get(userId)||null;}
function esportsStats(userId){db.prepare('INSERT OR IGNORE INTO esports_stats(user_id) VALUES(?)').run(userId);return db.prepare('SELECT rating,wins,losses,draws,matches,mvp FROM esports_stats WHERE user_id=?').get(userId);}
app.get('/api/esports/profile',(req,res)=>{const u=readAuthUser(req,res);if(!u)return;const team=esportsTeamFor(u.id);res.json({user:{id:u.id,username:u.username},stats:esportsStats(u.id),team:team?{id:team.id,name:team.name,tag:team.tag,captain_id:team.captain_id}:null});});
app.get('/api/esports/leaderboard',(req,res)=>{const rows=db.prepare(`SELECT u.username,s.rating,s.wins,s.losses,s.draws,s.matches,s.mvp FROM esports_stats s JOIN users u ON u.id=s.user_id ORDER BY s.rating DESC,s.wins DESC LIMIT 50`).all();res.json({leaderboard:rows});});
app.post('/api/esports/team/create',(req,res)=>{const u=readAuthUser(req,res);if(!u)return;const name=String(req.body?.name||'').trim().slice(0,20);const tag=String(req.body?.tag||'').trim().toUpperCase();if(name.length<3||!/^[A-Z0-9]{2,5}$/.test(tag))return res.status(400).json({error:'Название: 3–20 символов, тег: 2–5 латинских букв/цифр'});if(esportsTeamFor(u.id))return res.status(400).json({error:'Ты уже состоишь в команде'});try{const info=db.transaction(()=>{const t=db.prepare('INSERT INTO esports_teams(name,tag,captain_id) VALUES(?,?,?)').run(name,tag,u.id);db.prepare('INSERT INTO esports_team_members(team_id,user_id) VALUES(?,?)').run(t.lastInsertRowid,u.id);return t.lastInsertRowid;})();res.json({success:true,team:db.prepare('SELECT * FROM esports_teams WHERE id=?').get(info)});}catch(e){res.status(400).json({error:'Название или тег уже заняты'});}});
app.post('/api/esports/team/join',(req,res)=>{const u=readAuthUser(req,res);if(!u)return;const tag=String(req.body?.tag||'').trim().toUpperCase();if(esportsTeamFor(u.id))return res.status(400).json({error:'Сначала выйди из текущей команды'});const t=db.prepare('SELECT * FROM esports_teams WHERE tag=?').get(tag);if(!t)return res.status(404).json({error:'Команда не найдена'});const count=db.prepare('SELECT COUNT(*) n FROM esports_team_members WHERE team_id=?').get(t.id).n;if(count>=2)return res.status(400).json({error:'В команде уже 2 игрока'});db.prepare('INSERT INTO esports_team_members(team_id,user_id) VALUES(?,?)').run(t.id,u.id);res.json({success:true,team:t});});
app.post('/api/esports/team/leave',(req,res)=>{const u=readAuthUser(req,res);if(!u)return;const t=esportsTeamFor(u.id);if(!t)return res.status(400).json({error:'Ты не в команде'});const members=db.prepare('SELECT user_id FROM esports_team_members WHERE team_id=? ORDER BY joined_at').all(t.id);if(t.captain_id===u.id&&members.length>1)return res.status(400).json({error:'Перед выходом капитан должен передать лидерство'});db.prepare('DELETE FROM esports_team_members WHERE user_id=?').run(u.id);if(members.length===1)db.prepare('DELETE FROM esports_teams WHERE id=?').run(t.id);res.json({success:true});});
app.get('/api/esports/team',(req,res)=>{const u=readAuthUser(req,res);if(!u)return;const t=esportsTeamFor(u.id);if(!t)return res.json({team:null});const members=db.prepare(`SELECT u.id,u.username,s.rating FROM esports_team_members m JOIN users u ON u.id=m.user_id LEFT JOIN esports_stats s ON s.user_id=u.id WHERE m.team_id=?`).all(t.id);res.json({team:{id:t.id,name:t.name,tag:t.tag,captain_id:t.captain_id,members}});});
app.get('/api/esports/matches',(req,res)=>{const u=readAuthUser(req,res);if(!u)return;res.json({matches:db.prepare('SELECT id,code,status,team_a,team_b,winner,created_at,finished_at FROM esports_matches WHERE players_json LIKE ? ORDER BY id DESC LIMIT 20').all('%"id":'+u.id+'%')});});
app.post('/api/esports/match/report',(req,res)=>{const u=readAuthUser(req,res);if(!u)return;const code=String(req.body?.code||'');const winner=req.body?.winner;if(!['A','B','draw'].includes(winner))return res.status(400).json({error:'Неверный результат'});const m=db.prepare('SELECT * FROM esports_matches WHERE code=? AND status=?').get(code,'playing');if(!m)return res.status(404).json({error:'Матч не найден или уже завершён'});const players=JSON.parse(m.players_json);if(!players.some(p=>p.id===u.id))return res.status(403).json({error:'Ты не участник матча'});if(!m.reported_by){db.prepare('UPDATE esports_matches SET winner=?,reported_by=? WHERE id=?').run(winner,u.id,m.id);return res.json({success:true,pendingConfirmation:true,message:'Результат отправлен. Ждём подтверждения другого участника.'});}if(m.reported_by===u.id)return res.status(400).json({error:'Другой участник должен подтвердить результат'});if(m.winner!==winner)return res.status(409).json({error:'Результаты не совпали. Нужен разбор администратором.'});
const teamA=JSON.parse(m.team_a),teamB=JSON.parse(m.team_b);const winners=winner==='A'?teamA:winner==='B'?teamB:[];const losers=winner==='A'?teamB:winner==='B'?teamA:[];const K=32;const avgA=teamA.reduce((s,p)=>s+esportsStats(p.id).rating,0)/2;const avgB=teamB.reduce((s,p)=>s+esportsStats(p.id).rating,0)/2;const expectedA=1/(1+Math.pow(10,(avgB-avgA)/400));const actualA=winner==='A'?1:winner==='B'?0:.5;const delta=Math.round(K*(actualA-expectedA));db.transaction(()=>{for(const p of teamA.concat(teamB)){db.prepare('INSERT OR IGNORE INTO esports_stats(user_id) VALUES(?)').run(p.id);const isA=teamA.some(x=>x.id===p.id);const won=(winner==='A'&&isA)||(winner==='B'&&!isA);const draw=winner==='draw';db.prepare('UPDATE esports_stats SET rating=MAX(0,rating+?),wins=wins+?,losses=losses+?,draws=draws+?,matches=matches+1 WHERE user_id=?').run(draw?0:(isA?delta:-delta),won?1:0,(!won&&!draw)?1:0,draw?1:0,p.id);}db.prepare("UPDATE esports_matches SET status='finished',confirmed_by=?,finished_at=strftime('%s','now') WHERE id=?").run(u.id,m.id);})();res.json({success:true,confirmed:true,message:'Матч подтверждён. Рейтинг обновлён.'});});
app.post('/api/esports/tournament/create',(req,res)=>{const u=readAuthUser(req,res);if(!u)return;if(!['creator','admin'].includes(u.role))return res.status(403).json({error:'Только администратор может создавать турниры'});const name=String(req.body?.name||'').trim().slice(0,50);const max=Math.max(4,Math.min(32,Number(req.body?.maxTeams)||8));if(name.length<3)return res.status(400).json({error:'Название слишком короткое'});const x=db.prepare('INSERT INTO esports_tournaments(name,max_teams,created_by) VALUES(?,?,?)').run(name,max,u.id);res.json({success:true,id:x.lastInsertRowid});});
app.get('/api/esports/tournaments',(req,res)=>res.json({tournaments:db.prepare(`SELECT t.*, (SELECT COUNT(*) FROM esports_tournament_teams x WHERE x.tournament_id=t.id) team_count FROM esports_tournaments t ORDER BY t.id DESC LIMIT 30`).all()}));
app.post('/api/esports/tournament/join',(req,res)=>{const u=readAuthUser(req,res);if(!u)return;const t=esportsTeamFor(u.id);if(!t)return res.status(400).json({error:'Сначала создай или найди команду'});if(t.captain_id!==u.id)return res.status(403).json({error:'Зарегистрировать команду может капитан'});const tour=db.prepare("SELECT * FROM esports_tournaments WHERE id=? AND status='registration'").get(Number(req.body?.tournamentId));if(!tour)return res.status(404).json({error:'Регистрация закрыта'});const n=db.prepare('SELECT COUNT(*) n FROM esports_tournament_teams WHERE tournament_id=?').get(tour.id).n;if(n>=tour.max_teams)return res.status(400).json({error:'Турнир заполнен'});try{db.prepare('INSERT INTO esports_tournament_teams(tournament_id,team_id) VALUES(?,?)').run(tour.id,t.id);res.json({success:true});}catch{res.status(400).json({error:'Команда уже зарегистрирована'});}});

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
  if (price == null || price === 0) return res.status(400).json({ error: weaponId === 'ghostprotocol' ? 'Это секретное оружие нельзя купить — сначала открой пасхалку' : 'Неизвестное оружие' });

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
  res.json({ xp: user.xp, level: user.level, claims: user.pass_claims, tiers: PASS_TIERS, cases: getPassCaseCount(user.id), daily: { kills: user.daily_kills, waves: user.daily_waves, score: user.daily_score, date: user.daily_date } });
});
app.post('/api/battlepass/claim', (req, res) => {
  const user = readAuthUser(req, res); if (!user) return;
  const result = claimPass(user.id, req.body?.tierId); if (result.error) return res.status(400).json(result);
  res.json({ success: true, user: result.user, message: result.message });
});
app.post('/api/battlepass/open-case', (req, res) => {
  const user = readAuthUser(req, res); if (!user) return;
  const result = openPassCase(user.id); if (result.error) return res.status(400).json(result);
  res.json(result);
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
const ROLE_COLORS = { player: '#00ffff', helper: '#00ff88', moderator: '#ffaa00', admin: '#ff0055', blogger: '#ff9ee8', creator: '#ff00ff' };
const rooms = {};
const liveMatches = {};

// ===== DUEL RANKED 1v1 =====
const duelQueue = [];
const duelInvites = new Map();
function duelStats(userId) {
  db.prepare('INSERT OR IGNORE INTO duel_stats(user_id) VALUES(?)').run(userId);
  return db.prepare('SELECT rating,wins,losses,matches FROM duel_stats WHERE user_id=?').get(userId);
}
function onlineSocketByUsername(name) {
  const target = String(name || '').trim().toLowerCase();
  return [...io.sockets.sockets.values()].find(s => s.user && s.user.username.toLowerCase() === target);
}
function createDuelMatch(aSocket, bSocket, isRanked=true) {
  const code = 'D' + Math.random().toString(36).slice(2,7).toUpperCase();
  const a = {id:aSocket.id,userId:aSocket.user.id,name:aSocket.user.username,team:'NEON'};
  const b = {id:bSocket.id,userId:bSocket.user.id,name:bSocket.user.username,team:'CYBER'};
  aSocket.join(code); bSocket.join(code);
  aSocket.roomId = code; bSocket.roomId = code;
  liveMatches[code] = {players:[a,b],positions:{},duel:true,ranked:isRanked};
  if (isRanked) db.prepare('INSERT INTO duel_matches(code,player_a,player_b,status) VALUES(?,?,?,?)').run(code,a.userId,b.userId,'playing');
  for (const [sock,side] of [[aSocket,'A'],[bSocket,'B']]) {
    sock.emit('duel_match_found',{code,opponent:side==='A'?b.name:a.name,ranked:isRanked,yourSide:side});
  }
}
function startDuelGame(socket, targetSocket, ranked=true) {
  if (!targetSocket || targetSocket.id===socket.id) return socket.emit('duel_error','Нельзя сыграть с самим собой.');
  createDuelMatch(socket,targetSocket,ranked);
}
app.get('/api/duels/profile',(req,res)=>{const u=readAuthUser(req,res);if(!u)return;res.json({stats:duelStats(u.id)});});
app.get('/api/duels/leaderboard',(req,res)=>{const rows=db.prepare(`SELECT u.username,s.rating,s.wins,s.losses,s.matches FROM duel_stats s JOIN users u ON u.id=s.user_id ORDER BY s.rating DESC,s.wins DESC LIMIT 50`).all();res.json({leaderboard:rows});});


io.use((socket, next) => {
  const token = socket.handshake.auth.token;
  if (!token) return next(new Error('Нет токена'));
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    const user = getUserById(decoded.id);
    if (!user) return next(new Error('Пользователь не найден'));
    const ban=activeBan(user.id); if(ban)return next(new Error('Аккаунт заблокирован: '+ban.reason));
    socket.user = user;
    next();
  } catch { next(new Error('Неверный токен')); }
});


function playerCheckLocked(userId){
  return !!db.prepare("SELECT id FROM nuac_checks WHERE user_id=? AND status IN ('pending','active')").get(userId);
}
io.on('connection', (socket) => {
  if(playerCheckLocked(socket.user.id)) socket.emit('nuac_check_started',{reason:'ПРОВЕРКА НА ЧИТЫ'});
  socket.on('esports_queue_join', () => { if(playerCheckLocked(socket.user.id))return socket.emit('esports_queue_error','Активна проверка NUAC');
    if(esportsQueue.some(x=>x.userId===socket.user.id))return socket.emit('esports_queue_status',{queued:true});
    const team=esportsTeamFor(socket.user.id);if(!team)return socket.emit('esports_queue_error','Для рейтингового 2v2 нужна команда из двух игроков.');
    const members=db.prepare('SELECT u.id,u.username FROM esports_team_members m JOIN users u ON u.id=m.user_id WHERE m.team_id=?').all(team.id);
    if(members.length!==2)return socket.emit('esports_queue_error','В команде должно быть ровно два игрока.');
    if(members.some(p=>!io.sockets.sockets.get(socket.id)||p.id!==socket.user.id) && !members.some(p=>[...io.sockets.sockets.values()].some(s=>s.user?.id===p.id)))return socket.emit('esports_queue_error','Оба игрока команды должны быть онлайн.');
    esportsQueue.push({userId:socket.user.id,teamId:team.id,team:{id:team.id,name:team.name,tag:team.tag},members, socketId:socket.id, rating:esportsStats(socket.user.id).rating, at:Date.now()});
    socket.emit('esports_queue_status',{queued:true,position:esportsQueue.length});
    if(esportsQueue.length>=2){const a=esportsQueue.shift(),b=esportsQueue.shift();const code='ES'+Math.random().toString(36).slice(2,8).toUpperCase();const players=a.members.concat(b.members);const teamA=a.members.map(p=>({id:p.id,username:p.username}));const teamB=b.members.map(p=>({id:p.id,username:p.username}));db.prepare("INSERT INTO esports_matches(code,status,team_a,team_b,players_json) VALUES(?,?,?,?,?)").run(code,'playing',JSON.stringify(teamA),JSON.stringify(teamB),JSON.stringify(players));liveMatches[code]={players:[],positions:{}};for(const q of [a,b]){for(const member of q.members){for(const s of io.sockets.sockets.values()){if(s.user?.id===member.id){const team=q===a?'NEON':'CYBER';s.join(code);liveMatches[code].players.push({id:s.id,userId:s.user.id,name:s.user.username,team});s.emit('esports_match_found',{code,teamA,teamB,map:'cybercity',format:'2v2',yourTeam:q===a?'A':'B'});}}}}}
  });
  socket.on('esports_queue_leave',()=>{for(let i=esportsQueue.length-1;i>=0;i--)if(esportsQueue[i].userId===socket.user.id)esportsQueue.splice(i,1);socket.emit('esports_queue_status',{queued:false});});

  socket.on('duel_queue_join',()=>{if(playerCheckLocked(socket.user.id))return socket.emit('duel_error','Активна проверка NUAC');
    if(duelQueue.some(x=>x.userId===socket.user.id)){socket.emit('duel_queue_status',{queued:true});return;}
    const stats=duelStats(socket.user.id);
    const entry={userId:socket.user.id,socketId:socket.id,rating:stats.rating,at:Date.now()};
    const opponentIndex=duelQueue.findIndex(x=>x.userId!==entry.userId && Math.abs(x.rating-entry.rating)<=500);
    if(opponentIndex<0){duelQueue.push(entry);socket.emit('duel_queue_status',{queued:true,position:duelQueue.length});return;}
    const opponent=duelQueue.splice(opponentIndex,1)[0];
    const other=io.sockets.sockets.get(opponent.socketId);
    if(!other){duelQueue.push(entry);socket.emit('duel_queue_status',{queued:true,position:duelQueue.length});return;}
    startDuelGame(other,socket,true);
  });
  socket.on('duel_queue_leave',()=>{for(let i=duelQueue.length-1;i>=0;i--)if(duelQueue[i].userId===socket.user.id)duelQueue.splice(i,1);socket.emit('duel_queue_status',{queued:false});});
  socket.on('duel_create_lobby',()=>{const code='D'+Math.random().toString(36).slice(2,7).toUpperCase();duelInvites.set(code,{ownerId:socket.user.id,ownerSocketId:socket.id,createdAt:Date.now()});socket.emit('duel_lobby_created',{code});});
  socket.on('duel_join_lobby',({code}={})=>{const key=String(code||'').trim().toUpperCase();const lobby=duelInvites.get(key);if(!lobby||Date.now()-lobby.createdAt>15*60*1000)return socket.emit('duel_error','Лобби не найдено или истекло.');if(lobby.ownerId===socket.user.id)return socket.emit('duel_error','Нельзя войти в собственное лобби.');const owner=io.sockets.sockets.get(lobby.ownerSocketId);if(!owner)return socket.emit('duel_error','Создатель лобби отключился.');duelInvites.delete(key);startDuelGame(owner,socket,false);});
  socket.on('duel_challenge',({username}={})=>{const target=onlineSocketByUsername(username);if(!target)return socket.emit('duel_error','Игрок не найден онлайн.');if(target.user.id===socket.user.id)return socket.emit('duel_error','Нельзя вызвать самого себя.');const inviteId='I'+Math.random().toString(36).slice(2,8).toUpperCase();duelInvites.set(inviteId,{ownerId:socket.user.id,ownerSocketId:socket.id,targetUserId:target.user.id,createdAt:Date.now(),challenge:true});target.emit('duel_invite',{inviteId,from:socket.user.username});socket.emit('duel_invite_sent',{username:target.user.username});});
  socket.on('duel_invite_accept',({inviteId}={})=>{const invite=duelInvites.get(String(inviteId||''));if(!invite||!invite.challenge||invite.targetUserId!==socket.user.id)return socket.emit('duel_error','Приглашение недействительно.');const owner=io.sockets.sockets.get(invite.ownerSocketId);duelInvites.delete(String(inviteId));if(!owner)return socket.emit('duel_error','Игрок отключился.');startDuelGame(owner,socket,false);});
  socket.on('duel_report_result',({code,winner}={})=>{const key=String(code||'').trim().toUpperCase();const live=liveMatches[key];if(!live||!live.duel||!live.ranked)return socket.emit('duel_error','Рейтинговый матч не найден.');if(!['A','B'].includes(winner))return socket.emit('duel_error','Некорректный результат.');const me=live.players.find(p=>p.id===socket.id);if(!me)return socket.emit('duel_error','Ты не участник матча.');const row=db.prepare("SELECT * FROM duel_matches WHERE code=? AND status='playing'").get(key);if(!row)return socket.emit('duel_error','Результат уже обработан.');const mySide=me.userId===row.player_a?'A':'B';const reportedWinner=winner==='A'?row.player_a:row.player_b;if(!row.reported_by){db.prepare('UPDATE duel_matches SET reported_winner=?,reported_by=? WHERE code=?').run(reportedWinner,me.userId,key);socket.emit('duel_result_waiting','Результат отправлен. Ждём подтверждения соперника.');return;}if(row.reported_by===me.userId)return socket.emit('duel_error','Ты уже отправил результат.');if(row.reported_winner!==reportedWinner){socket.emit('duel_error','Результаты не совпали. Обратитесь к модератору.');return;}const a=duelStats(row.player_a),b=duelStats(row.player_b);const expectedA=1/(1+Math.pow(10,(b.rating-a.rating)/400));const actualA=reportedWinner===row.player_a?1:0;const delta=Math.max(1,Math.round(32*(actualA-expectedA)));db.transaction(()=>{db.prepare('UPDATE duel_stats SET rating=MAX(0,rating+?),wins=wins+?,matches=matches+1 WHERE user_id=?').run(reportedWinner===row.player_a?delta:-delta,reportedWinner===row.player_a?1:0,row.player_a);db.prepare('UPDATE duel_stats SET rating=MAX(0,rating+?),wins=wins+?,matches=matches+1 WHERE user_id=?').run(reportedWinner===row.player_b?delta:-delta,reportedWinner===row.player_b?1:0,row.player_b);db.prepare('UPDATE duel_stats SET losses=losses+1 WHERE user_id=?').run(reportedWinner===row.player_a?row.player_b:row.player_a);db.prepare("UPDATE duel_matches SET status='finished',confirmed_by=?,finished_at=strftime('%s','now') WHERE code=?").run(me.userId,key);})();io.to(key).emit('duel_rating_updated',{message:'Результат подтверждён. Рейтинг обновлён.',a:duelStats(row.player_a),b:duelStats(row.player_b)});});

  socket.on('create_room', () => { if(playerCheckLocked(socket.user.id))return socket.emit('error_msg','Доступ к матчам ограничен: активна проверка NUAC');
    const roomId = Math.random().toString(36).substring(2, 8).toUpperCase();
    rooms[roomId] = { players: [{ id: socket.id, user: socket.user, mutedUntil: 0, team: 'NEON' }], messages: [], started: false };
    socket.join(roomId);
    socket.roomId = roomId;
    socket.emit('room_created', { roomId });
    io.to(roomId).emit('players_update', getPlayersList(roomId));
  });

  socket.on('join_room', ({ roomId } = {}) => {
    if (playerCheckLocked(socket.user.id)) return socket.emit('error_msg', 'Доступ к матчам ограничен: активна проверка NUAC');
    const code = String(roomId || '').trim().toUpperCase();
    const room = rooms[code];
    if (!room) return socket.emit('error_msg', 'Комната не найдена');

    // Идемпотентный вход: при reconnect восстанавливаем старую запись игрока,
    // не создавая дубликат и сохраняя его команду.
    let member = room.players.find(p => p.user && p.user.id === socket.user.id);
    if (member) {
      member.id = socket.id;
      member.user = socket.user;
    } else {
      if (room.players.length >= 6) return socket.emit('error_msg', 'Комната полна (макс 6)');
      const cyberCount = room.players.filter(p => p.team === 'CYBER').length;
      const neonCount = room.players.filter(p => p.team === 'NEON').length;
      member = { id: socket.id, user: socket.user, mutedUntil: 0, team: cyberCount <= neonCount ? 'CYBER' : 'NEON' };
      room.players.push(member);
    }

    socket.join(code);
    socket.roomId = code;
    socket.emit('room_joined', { roomId: code, messages: (room.messages || []).slice(-20) });
    io.to(code).emit('players_update', getPlayersList(code));
    if (room.started) socket.emit('game_start', { roomId: code, rejoined: true });
  });

  socket.on('start_game', ({ roomId } = {}) => {
    const code = String(roomId || '').trim().toUpperCase();
    const room = rooms[code];
    if (!room) return;
    const player = room.players.find(p => p.id === socket.id);
    if (player && (player.user.role === 'creator' || player.user.role === 'admin' || room.players[0].id === socket.id)) {
      room.started = true;
      io.to(code).emit('game_start', { roomId: code });
    } else {
      socket.emit('error_msg', 'Только создатель может начать игру');
    }
  });

  socket.on('player_update', ({ roomId, data } = {}) => {
    // Ограничиваем частоту до 20 пакетов/сек на сокет ещё до запросов к БД/NUAC.
    const now = Date.now();
    if (now - (socket._lastPlayerUpdateAt || 0) < 50) return;
    socket._lastPlayerUpdateAt = now;
    if (!data || !roomId) return;
    const x = Number(data.x), y = Number(data.y), angle = Number(data.angle);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(angle)) return;

    if (playerCheckLocked(socket.user.id)) return;
    if (socket.nuacObserved) {
      const safe = {
        x, y,
        health: Number.isFinite(Number(data.health)) ? Number(data.health) : 0,
        weapon: String(data.weapon || '').slice(0, 32),
        at: now
      };
      for (const observer of io.sockets.sockets.values()) {
        if (observer.user && staffAllowed(observer.user, 'moderator') && observer.nuacObserving === socket.user.id) {
          observer.emit('nuac_observation_update', { username: socket.user.username, state: safe });
        }
      }
    }

    // Титул и профиль кешируются на сокете: не выполняем SQL-запрос на каждом кадре.
    if (!socket._playerUpdateMeta || socket._playerUpdateMeta.userId !== socket.user.id) {
      const title = db.prepare("SELECT i.name FROM user_equipped e JOIN shop_items i ON i.id=e.item_id WHERE e.user_id=? AND e.category='title'").get(socket.user.id)?.name || '';
      socket._playerUpdateMeta = {
        userId: socket.user.id,
        title,
        verified: !!socket.user.verified,
        profile_avatar: socket.user.profile_avatar || 'avatar_default',
        profile_banner: socket.user.profile_banner || 'banner_default'
      };
    }

    const live = liveMatches[roomId];
    if (live) {
      const member = live.players.find(p => p.id === socket.id);
      if (!member) return;
      const state = {
        x, y, angle,
        health: Number.isFinite(Number(data.health)) ? Number(data.health) : 0,
        weapon: String(data.weapon || '').slice(0, 32),
        id: socket.id, name: member.name, team: member.team,
        ...socket._playerUpdateMeta
      };
      live.positions[socket.id] = state;
      socket.to(roomId).emit('opponent_update', state);
      return;
    }

    const room = rooms[roomId];
    if (!room) return;
    const member = room.players.find(p => p.id === socket.id);
    if (!member) return;
    socket.to(roomId).emit('opponent_update', {
      x, y, angle,
      health: Number.isFinite(Number(data.health)) ? Number(data.health) : 0,
      weapon: String(data.weapon || '').slice(0, 32),
      id: socket.id, name: socket.user.username, team: member.team,
      ...socket._playerUpdateMeta
    });
  });
  socket.on('spectate_match',({roomId})=>{
    const code=String(roomId||'').trim().toUpperCase();const live=liveMatches[code];
    if(!live||!live.players.length)return socket.emit('spectator_error','Матч не найден или уже завершён');
    socket.join(code);socket.spectatingRoom=code;
    const players=live.players.map(p=>live.positions[p.id]||{id:p.id,name:p.name,team:p.team});
    socket.emit('spectator_joined',{roomId:code,players});
  });
  socket.on('spectate_leave',({roomId})=>{const code=String(roomId||socket.spectatingRoom||'').trim().toUpperCase();if(code)socket.leave(code);socket.spectatingRoom=null;});
  
  let nuacShotTimes=[];
  socket.on('shoot', ({ roomId, bullet }={}) => {
    if(playerCheckLocked(socket.user.id))return;
    const now=Date.now(); nuacShotTimes=nuacShotTimes.filter(t=>now-t<1000); nuacShotTimes.push(now);
    if(!bullet || typeof bullet!=='object' || !roomId || nuacShotTimes.length>35){
      nuacFlag(socket.user.id,'shoot_rate_or_payload','Подозрительная частота/формат события стрельбы',4);
      if(nuacShotTimes.length>35) return;
    }
    const room=rooms[roomId], live=liveMatches[roomId];
    const inRoom=!!room?.players?.some(p=>p.id===socket.id) || !!live?.players?.some(p=>p.id===socket.id);
    if(!inRoom){nuacFlag(socket.user.id,'shoot_outside_match','Событие стрельбы вне матча',4);return;}
    socket.to(roomId).emit('opponent_shoot', bullet);
  });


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
        const validRoles = ['player', 'helper', 'moderator', 'admin', 'blogger'];
        if (myRole === 'creator') validRoles.push('creator');
        if (!validRoles.includes(value)) return socket.emit('error_msg', 'Неверная роль');
        setUserRole(target.user.id, value);
        target.user.role = value;
        io.to(socket.roomId).emit('players_update', getPlayersList(socket.roomId));
      }
      else if (cmd === 'verifycation') {
        if (myRole !== 'creator') return socket.emit('error_msg', 'Только креатор может выдавать верификацию');
        if (!targetName) return socket.emit('error_msg', 'Используй: /verifycation username');
        const result=setVerifiedByCreator(socket.user.id,targetName,true);
        if(result.error)return socket.emit('error_msg',result.error);
        const targetOnline=onlineSocketByUsername(targetName);
        if(targetOnline){targetOnline.user.verified=true;targetOnline.emit('profile_verified',{verified:true});}
        socket.emit('chat_message',{name:'СИСТЕМА',role:'creator',color:'#ffd700',text:'✓ Верификация выдана игроку '+targetName,time:Date.now()});
        if(socket.roomId)io.to(socket.roomId).emit('players_update',getPlayersList(socket.roomId));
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
        socket.emit('error_msg', 'Неизвестная команда. Доступно: /kick, /mute, /role, /verifycation, /createpromo, /code, /deletecode');
      }
      return;
    }

    const msg = { name: socket.user.username, role: socket.user.role, color: ROLE_COLORS[socket.user.role], text, time: Date.now() };
    room.messages.push(msg);
    if (room.messages.length > 100) room.messages.shift();
    io.to(socket.roomId).emit('chat_message', msg);
  });


  socket.on('nuac_check_exit',()=>{
    const active=db.prepare("SELECT * FROM nuac_checks WHERE user_id=? AND status IN ('pending','active') ORDER BY id DESC LIMIT 1").get(socket.user.id);
    if(!active)return;
    db.prepare("UPDATE nuac_checks SET status='exited',result='Игрок нажал выход из проверки',updated_at=strftime('%s','now') WHERE id=?").run(active.id);
    const ban=banUser(socket.user.id,null,'Выход из проверки NUAC',7*86400,'check_exit');
    db.prepare("INSERT INTO nuac_audit(actor_id,target_id,action,details) VALUES(NULL,?,'check_exit',?)").run(socket.user.id,'check_id='+active.id);
    socket.emit('nuac_banned',{reason:ban.reason,expires_at:ban.expires_at});
    socket.disconnect(true);
  });
  socket.on('nuac_check_ack',()=>{
    db.prepare("UPDATE nuac_checks SET status='active',updated_at=strftime('%s','now') WHERE user_id=? AND status='pending'").run(socket.user.id);
  });
  socket.on('nuac_telemetry',data=>{
    if(!socket.nuacObserved)return;
    socket.emit('nuac_telemetry_ack',{received:true});
  });

  socket.on('disconnect', () => {
    for(let i=esportsQueue.length-1;i>=0;i--) if(esportsQueue[i].userId===socket.user.id) esportsQueue.splice(i,1);
    for(let i=duelQueue.length-1;i>=0;i--) if(duelQueue[i].userId===socket.user.id) duelQueue.splice(i,1);
    for(const code of Object.keys(liveMatches)){const live=liveMatches[code];live.players=live.players.filter(p=>p.id!==socket.id);delete live.positions[socket.id];if(!live.players.length)delete liveMatches[code];else io.to(code).emit('spectator_players_update',live.players.map(p=>live.positions[p.id]||{id:p.id,name:p.name,team:p.team}));}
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
  return room.players.map(p => {const publicProfile=getUserById(p.user.id)||p.user;const equipped=db.prepare('SELECT e.category,e.item_id,i.name FROM user_equipped e LEFT JOIN shop_items i ON i.id=e.item_id WHERE e.user_id=?').all(p.user.id);const pick=k=>equipped.find(x=>x.category===k)?.item_id||null;return {id:p.id,name:p.user.username,role:p.user.role,color:ROLE_COLORS[p.user.role],team:p.team||'NEON',muted:p.mutedUntil>Date.now(),title:equipped.find(x=>x.category==='title')?.name||'',frame:pick('profile_frame'),avatar:(publicProfile.profile_avatar||'avatar_default').startsWith('data:')?'custom':(publicProfile.profile_avatar||'avatar_default'),banner:(publicProfile.profile_banner||'banner_default').startsWith('data:')?'custom':(publicProfile.profile_banner||'banner_default'),description:publicProfile.profile_description||'',verified:!!publicProfile.verified};});
}

// Lightweight health endpoint for Render checks.
app.get('/health', (req, res) => res.status(200).json({ ok: true }));

// Return controlled errors for malformed/oversized JSON instead of leaking internals.
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (err && (err.type === 'entity.too.large' || err.type === 'entity.parse.failed')) {
    return res.status(err.type === 'entity.too.large' ? 413 : 400)
      .json({ error: err.type === 'entity.too.large' ? 'Запрос слишком большой' : 'Некорректный JSON' });
  }
  console.error('[HTTP] unhandled request error:', err?.message || 'unknown error');
  return res.status(500).json({ error: 'Внутренняя ошибка сервера' });
});

if (typeof fetch !== 'function' || typeof AbortController !== 'function') {
  throw new Error('[CONFIG] This server requires Node.js 18 or newer.');
}
const PORT = process.env.PORT || 10000;
http.listen(PORT, '0.0.0.0', () => console.log('Сервер на порту', PORT));
