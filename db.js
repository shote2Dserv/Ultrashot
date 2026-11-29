const Database = require('better-sqlite3');
const bcrypt = require('bcryptjs');
const path = require('path');
const db = new Database(path.join(__dirname, 'game.db'));
db.pragma('journal_mode = WAL');
db.exec(`
CREATE TABLE IF NOT EXISTS users (
 id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT UNIQUE NOT NULL, password TEXT NOT NULL,
 role TEXT DEFAULT 'player', crystals INTEGER DEFAULT 0, upg_hp INTEGER DEFAULT 0, upg_dmg INTEGER DEFAULT 0,
 created_at INTEGER DEFAULT (strftime('%s','now'))
);
CREATE TABLE IF NOT EXISTS promocodes (code TEXT PRIMARY KEY, crystals INTEGER NOT NULL, creator_id INTEGER NOT NULL, created_at INTEGER DEFAULT (strftime('%s','now')));
CREATE TABLE IF NOT EXISTS user_promos (user_id INTEGER NOT NULL, code TEXT NOT NULL, PRIMARY KEY (user_id, code));
`);
function addColumn(name, sql) { const cols = db.prepare('PRAGMA table_info(users)').all().map(c=>c.name); if (!cols.includes(name)) db.exec(sql); }
addColumn('owned_weapons', `ALTER TABLE users ADD COLUMN owned_weapons TEXT NOT NULL DEFAULT '["pistol"]'`);
addColumn('equipped_weapon', `ALTER TABLE users ADD COLUMN equipped_weapon TEXT NOT NULL DEFAULT 'pistol'`);
addColumn('xp', `ALTER TABLE users ADD COLUMN xp INTEGER NOT NULL DEFAULT 0`);
addColumn('level', `ALTER TABLE users ADD COLUMN level INTEGER NOT NULL DEFAULT 1`);
addColumn('total_kills', `ALTER TABLE users ADD COLUMN total_kills INTEGER NOT NULL DEFAULT 0`);
addColumn('total_score', `ALTER TABLE users ADD COLUMN total_score INTEGER NOT NULL DEFAULT 0`);
addColumn('skin', `ALTER TABLE users ADD COLUMN skin TEXT NOT NULL DEFAULT 'cyan'`);
addColumn('owned_skins', `ALTER TABLE users ADD COLUMN owned_skins TEXT NOT NULL DEFAULT '["cyan"]'`);
addColumn('pass_claims', `ALTER TABLE users ADD COLUMN pass_claims TEXT NOT NULL DEFAULT '[]'`);
addColumn('daily_date', `ALTER TABLE users ADD COLUMN daily_date TEXT NOT NULL DEFAULT ''`);
addColumn('daily_kills', `ALTER TABLE users ADD COLUMN daily_kills INTEGER NOT NULL DEFAULT 0`);
addColumn('daily_waves', `ALTER TABLE users ADD COLUMN daily_waves INTEGER NOT NULL DEFAULT 0`);
addColumn('daily_score', `ALTER TABLE users ADD COLUMN daily_score INTEGER NOT NULL DEFAULT 0`);
addColumn('easteregg_found', `ALTER TABLE users ADD COLUMN easteregg_found INTEGER NOT NULL DEFAULT 0`);
function safeJson(v, fallback) { try { const x=JSON.parse(v||''); return Array.isArray(x)?x:fallback; } catch { return fallback; } }
function publicUser(row) {
 if (!row) return null;
 return { id:row.id, username:row.username, role:row.role, crystals:row.crystals, upg_hp:row.upg_hp, upg_dmg:row.upg_dmg,
  owned_weapons:safeJson(row.owned_weapons,['pistol']), equipped_weapon:row.equipped_weapon||'pistol', xp:row.xp||0, level:row.level||1,
  total_kills:row.total_kills||0, total_score:row.total_score||0, skin:row.skin||'cyan', owned_skins:safeJson(row.owned_skins,['cyan']),
  pass_claims:safeJson(row.pass_claims,[]), daily_date:row.daily_date||'', daily_kills:row.daily_kills||0, daily_waves:row.daily_waves||0,
  daily_score:row.daily_score||0, easteregg_found:!!row.easteregg_found };
}
function ensureCreator(){ if(!db.prepare('SELECT id FROM users WHERE role=?').get('creator')) { const hash=bcrypt.hashSync('CREATOR_PASSWORD_123',10); db.prepare('INSERT INTO users(username,password,role) VALUES(?,?,?)').run('creator',hash,'creator'); console.log('Создан аккаунт creator'); } }
ensureCreator();
function registerUser(username,password){ if(!username||username.length<3||username.length>16)return{error:'Логин 3-16 символов'}; if(!password||password.length<4)return{error:'Пароль мин. 4 символа'}; if(db.prepare('SELECT id FROM users WHERE username=?').get(username))return{error:'Логин занят'}; const hash=bcrypt.hashSync(password,10); const role=username.toLowerCase()==='creator'?'creator':'player'; const info=db.prepare('INSERT INTO users(username,password,role) VALUES(?,?,?)').run(username,hash,role); return publicUser(db.prepare('SELECT * FROM users WHERE id=?').get(info.lastInsertRowid)); }
function loginUser(username,password){ const u=db.prepare('SELECT * FROM users WHERE username=?').get(username); if(!u||!bcrypt.compareSync(password,u.password))return{error:'Неверный логин или пароль'}; return publicUser(u); }
function getUserById(id){ return publicUser(db.prepare('SELECT * FROM users WHERE id=?').get(id)); }
function setUserRole(id,role){ const valid=['player','helper','moderator','admin','creator']; if(!valid.includes(role))return false; db.prepare('UPDATE users SET role=? WHERE id=?').run(role,id); return true; }
function purchaseWeapon(userId,weaponId,price){ return db.transaction(()=>{const u=db.prepare('SELECT * FROM users WHERE id=?').get(userId); if(!u)return{error:'Пользователь не найден'}; const owned=safeJson(u.owned_weapons,['pistol']); if(owned.includes(weaponId))return{error:'Это оружие уже куплено'}; if(!Number.isSafeInteger(price)||price<1)return{error:'Неверная цена'}; if(u.crystals<price)return{error:'Недостаточно кристаллов'}; owned.push(weaponId); db.prepare('UPDATE users SET crystals=crystals-?,owned_weapons=?,equipped_weapon=? WHERE id=?').run(price,JSON.stringify(owned),weaponId,userId); return{user:getUserById(userId)}; })(); }
function equipWeapon(userId,weaponId){const u=db.prepare('SELECT * FROM users WHERE id=?').get(userId); if(!u)return{error:'Пользователь не найден'}; if(!safeJson(u.owned_weapons,['pistol']).includes(weaponId))return{error:'Оружие ещё не куплено'}; db.prepare('UPDATE users SET equipped_weapon=? WHERE id=?').run(weaponId,userId); return{user:getUserById(userId)};}
function createPromo(code,crystals,creatorId){try{db.prepare('INSERT INTO promocodes(code,crystals,creator_id) VALUES(?,?,?)').run(code,crystals,creatorId);return true;}catch{return false;}}
function usePromo(userId,code){const p=db.prepare('SELECT * FROM promocodes WHERE code=?').get(code);if(!p)return{error:'Промокод не найден'};if(db.prepare('SELECT 1 FROM user_promos WHERE user_id=? AND code=?').get(userId,code))return{error:'Ты уже активировал этот промокод'};try{db.transaction(()=>{db.prepare('INSERT INTO user_promos(user_id,code) VALUES(?,?)').run(userId,code);db.prepare('UPDATE users SET crystals=crystals+? WHERE id=?').run(p.crystals,userId);})();}catch{return{error:'Не удалось активировать промокод'};}return{success:true,crystals:p.crystals};}
function deletePromo(code){if(!db.prepare('SELECT 1 FROM promocodes WHERE code=?').get(code))return{error:'Промокод не найден'};db.prepare('DELETE FROM promocodes WHERE code=?').run(code);db.prepare('DELETE FROM user_promos WHERE code=?').run(code);return{success:true};}
const SKINS={cyan:{price:0},magenta:{price:120},toxic:{price:180},gold:{price:300},crimson:{price:450},glitch:{price:0,secret:true}};
function buySkin(userId,skinId){const price=SKINS[skinId]?.price;if(price===undefined||SKINS[skinId].secret)return{error:'Неизвестный скин'};return db.transaction(()=>{const u=db.prepare('SELECT * FROM users WHERE id=?').get(userId);if(!u)return{error:'Пользователь не найден'};const owned=safeJson(u.owned_skins,['cyan']);if(owned.includes(skinId))return{error:'Скин уже открыт'};if(u.crystals<price)return{error:'Недостаточно кристаллов'};owned.push(skinId);db.prepare('UPDATE users SET crystals=crystals-?,owned_skins=?,skin=? WHERE id=?').run(price,JSON.stringify(owned),skinId,userId);return{user:getUserById(userId)};})();}
function equipSkin(userId,skinId){const u=db.prepare('SELECT * FROM users WHERE id=?').get(userId);if(!u)return{error:'Пользователь не найден'};if(!safeJson(u.owned_skins,['cyan']).includes(skinId))return{error:'Скин не открыт'};db.prepare('UPDATE users SET skin=? WHERE id=?').run(skinId,userId);return{user:getUserById(userId)};}
function recordRun(userId,stats){const score=Math.max(0,Math.min(10000000,Math.floor(Number(stats.score)||0)));const kills=Math.max(0,Math.min(100000,Math.floor(Number(stats.kills)||0)));const wave=Math.max(0,Math.min(10000,Math.floor(Number(stats.wave)||0)));const crystals=Math.min(250,Math.floor(score/500)+Math.floor(kills/15)+Math.floor(wave/3));const xp=Math.min(5000,Math.floor(score/100)+kills*5+wave*25);const today=new Date().toISOString().slice(0,10);return db.transaction(()=>{const u=db.prepare('SELECT * FROM users WHERE id=?').get(userId);if(!u)return{error:'Пользователь не найден'};const reset=u.daily_date!==today;db.prepare(`UPDATE users SET crystals=crystals+?,xp=xp+?,level=CAST((xp+?)/100 AS INTEGER)+1,total_kills=total_kills+?,total_score=total_score+?,daily_date=?,daily_kills=?,daily_waves=?,daily_score=? WHERE id=?`).run(crystals,xp,xp,kills,score,today,(reset?0:u.daily_kills)+kills,Math.max(reset?0:u.daily_waves,wave),(reset?0:u.daily_score)+score,userId);return{earned:crystals,xp,user:getUserById(userId)};})();}
const PASS_TIERS=[{id:'p1',xp:100,reward:'50 💎',crystals:50},{id:'p2',xp:250,reward:'100 💎',crystals:100},{id:'p3',xp:450,reward:'Скин TOXIC',skin:'toxic'},{id:'p4',xp:700,reward:'150 💎',crystals:150},{id:'p5',xp:1000,reward:'Скин GLITCH',skin:'glitch'}];
function claimPass(userId,tierId){const tier=PASS_TIERS.find(t=>t.id===tierId);if(!tier)return{error:'Награда не найдена'};return db.transaction(()=>{const u=db.prepare('SELECT * FROM users WHERE id=?').get(userId);if(!u)return{error:'Пользователь не найден'};const claims=safeJson(u.pass_claims,[]);if(claims.includes(tierId))return{error:'Награда уже получена'};if((u.xp||0)<tier.xp)return{error:'Недостаточно опыта'};claims.push(tierId);let skins=safeJson(u.owned_skins,['cyan']);let crystals=u.crystals;if(tier.crystals)crystals+=tier.crystals;if(tier.skin&&!skins.includes(tier.skin))skins.push(tier.skin);db.prepare('UPDATE users SET crystals=?,owned_skins=?,pass_claims=? WHERE id=?').run(crystals,JSON.stringify(skins),JSON.stringify(claims),userId);return{user:getUserById(userId),message:'Награда получена: '+tier.reward};})();}
function unlockEasterEgg(userId){const u=db.prepare('SELECT * FROM users WHERE id=?').get(userId);if(!u)return{error:'Пользователь не найден'};if(u.easteregg_found)return{success:true,user:getUserById(userId),already:true};let skins=safeJson(u.owned_skins,['cyan']);if(!skins.includes('glitch'))skins.push('glitch');db.prepare('UPDATE users SET easteregg_found=1,owned_skins=? WHERE id=?').run(JSON.stringify(skins),userId);return{success:true,user:getUserById(userId)};}
function leaderboard(){return db.prepare('SELECT username,level,total_score,total_kills FROM users ORDER BY total_score DESC,total_kills DESC LIMIT 20').all();}
module.exports={db,registerUser,loginUser,getUserById,setUserRole,createPromo,usePromo,deletePromo,purchaseWeapon,equipWeapon,buySkin,equipSkin,recordRun,claimPass,unlockEasterEgg,leaderboard,PASS_TIERS,SKINS};
