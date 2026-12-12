const bcrypt = require('bcryptjs');
const db = require('./pg-db');
db.exec(`
CREATE TABLE IF NOT EXISTS users (
 id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT UNIQUE NOT NULL, password TEXT NOT NULL,
 role TEXT DEFAULT 'player', crystals INTEGER DEFAULT 0, upg_hp INTEGER DEFAULT 0, upg_dmg INTEGER DEFAULT 0,
 created_at INTEGER DEFAULT (strftime('%s','now'))
);
CREATE TABLE IF NOT EXISTS promocodes (code TEXT PRIMARY KEY, crystals INTEGER NOT NULL, creator_id INTEGER NOT NULL, created_at INTEGER DEFAULT (strftime('%s','now')));
CREATE TABLE IF NOT EXISTS user_promos (user_id INTEGER NOT NULL, code TEXT NOT NULL, PRIMARY KEY (user_id, code));
`);

// ===== NEW YEAR EVENT 2027: persistent event progress =====
db.exec(`
CREATE TABLE IF NOT EXISTS newyear_state (user_id INTEGER PRIMARY KEY, snowflakes INTEGER NOT NULL DEFAULT 0, FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS newyear_claims (user_id INTEGER NOT NULL, day INTEGER NOT NULL, claimed_at INTEGER NOT NULL DEFAULT (strftime('%s','now')), PRIMARY KEY(user_id,day), FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS newyear_daily_stats (user_id INTEGER NOT NULL, event_date TEXT NOT NULL, matches INTEGER NOT NULL DEFAULT 0, kills INTEGER NOT NULL DEFAULT 0, best_wave INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(user_id,event_date), FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS newyear_task_claims (user_id INTEGER NOT NULL, event_date TEXT NOT NULL, task_id TEXT NOT NULL, PRIMARY KEY(user_id,event_date,task_id), FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS newyear_cases (user_id INTEGER NOT NULL, case_id TEXT NOT NULL, qty INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(user_id,case_id), FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS newyear_items (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, item_id TEXT NOT NULL, name TEXT NOT NULL, rarity TEXT NOT NULL, obtained_at INTEGER NOT NULL DEFAULT (strftime('%s','now')), FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE);
`);

function addColumn(name, sql) { const cols = db.prepare('PRAGMA table_info(users)').all().map(c=>c.name); if (!cols.includes(name)) db.exec(sql); }
addColumn('gold', `ALTER TABLE users ADD COLUMN gold INTEGER NOT NULL DEFAULT 0`);
addColumn('profile_avatar', `ALTER TABLE users ADD COLUMN profile_avatar TEXT NOT NULL DEFAULT 'avatar_default'`);
addColumn('profile_banner', `ALTER TABLE users ADD COLUMN profile_banner TEXT NOT NULL DEFAULT 'banner_default'`);
addColumn('profile_description', `ALTER TABLE users ADD COLUMN profile_description TEXT NOT NULL DEFAULT ''`);
addColumn('verified', `ALTER TABLE users ADD COLUMN verified INTEGER NOT NULL DEFAULT 0`);
addColumn('verified_by', `ALTER TABLE users ADD COLUMN verified_by INTEGER`);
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
addColumn('armor_inventory', `ALTER TABLE users ADD COLUMN armor_inventory TEXT NOT NULL DEFAULT '[1]'`);
addColumn('equipped_armor', `ALTER TABLE users ADD COLUMN equipped_armor INTEGER NOT NULL DEFAULT 1`);
addColumn('raid_stash', `ALTER TABLE users ADD COLUMN raid_stash TEXT NOT NULL DEFAULT '[]'`);
db.exec(`CREATE TABLE IF NOT EXISTS raid_sessions (id INTEGER PRIMARY KEY AUTOINCREMENT,user_id INTEGER NOT NULL,map_id TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'active',loot_json TEXT NOT NULL DEFAULT '[]',started_at INTEGER DEFAULT (strftime('%s','now')),finished_at INTEGER); CREATE INDEX IF NOT EXISTS idx_raid_sessions_user ON raid_sessions(user_id,status);`);
db.exec(`CREATE TABLE IF NOT EXISTS user_achievements (user_id INTEGER NOT NULL, achievement_id TEXT NOT NULL, unlocked_at INTEGER NOT NULL DEFAULT (strftime('%s','now')), PRIMARY KEY(user_id,achievement_id), FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE);`);
const ACHIEVEMENTS=[
 {id:'first_blood',name:'ПЕРВАЯ ПОБЕДА',description:'Сделай первое устранение',icon:'🎯',reward:25,check:(u,r)=>r.kills>=1},
 {id:'hunter_50',name:'ОХОТНИК',description:'Набери 50 устранений за всё время',icon:'☠️',reward:50,check:(u)=>u.total_kills>=50},
 {id:'hunter_500',name:'ЛЕГЕНДА АРЕНЫ',description:'Набери 500 устранений за всё время',icon:'🏆',reward:150,check:(u)=>u.total_kills>=500},
 {id:'score_5000',name:'НАБИРАЯ ОБОРОТЫ',description:'Набери 5 000 очков за один забег',icon:'⚡',reward:50,check:(u,r)=>r.score>=5000},
 {id:'wave_10',name:'НЕПОБЕДИМЫЙ',description:'Доберись до 10-й волны',icon:'🌊',reward:75,check:(u,r)=>r.wave>=10},
 {id:'level_10',name:'ВЕТЕРАН',description:'Достигни 10-го уровня',icon:'💜',reward:100,check:(u)=>u.level>=10}
];
function getAchievements(userId){const unlocked=db.prepare('SELECT achievement_id,unlocked_at FROM user_achievements WHERE user_id=?').all(userId);const map=new Map(unlocked.map(x=>[x.achievement_id,x.unlocked_at]));return ACHIEVEMENTS.map(a=>({id:a.id,name:a.name,description:a.description,icon:a.icon,reward:a.reward,unlocked:map.has(a.id),unlocked_at:map.get(a.id)||null}));}
function safeJson(v, fallback) { try { const x=JSON.parse(v||''); return Array.isArray(x)?x:fallback; } catch { return fallback; } }
function publicUser(row) {
 if (!row) return null;
 return { id:row.id, username:row.username, role:row.role, crystals:row.crystals, gold:row.gold||0, upg_hp:row.upg_hp, upg_dmg:row.upg_dmg,
  owned_weapons:safeJson(row.owned_weapons,['pistol']), equipped_weapon:row.equipped_weapon||'pistol', xp:row.xp||0, level:row.level||1,
  total_kills:row.total_kills||0, total_score:row.total_score||0, skin:row.skin||'cyan', owned_skins:safeJson(row.owned_skins,['cyan']),
  pass_claims:safeJson(row.pass_claims,[]), daily_date:row.daily_date||'', daily_kills:row.daily_kills||0, daily_waves:row.daily_waves||0,
  daily_score:row.daily_score||0, easteregg_found:!!row.easteregg_found, armor_inventory:safeJson(row.armor_inventory,'[1]'), equipped_armor:row.equipped_armor||1, raid_stash:safeJson(row.raid_stash,[]), profile_avatar:row.profile_avatar||'avatar_default', profile_banner:row.profile_banner||'banner_default', profile_description:row.profile_description||'', verified:!!row.verified };
}
function ensureCreator(){
 const creatorName=String(process.env.CREATOR_USERNAME||'creator').trim().slice(0,16);
 if(db.prepare('SELECT id FROM users WHERE role=?').get('creator')) return;
 if(!process.env.CREATOR_PASSWORD || process.env.CREATOR_PASSWORD.length<12){ console.warn('Аккаунт creator не создан: задай CREATOR_PASSWORD (минимум 12 символов) в Render.'); return; }
 const hash=bcrypt.hashSync(process.env.CREATOR_PASSWORD,10);
 db.prepare('INSERT INTO users(username,password,role) VALUES(?,?,?)').run(creatorName,hash,'creator');
 console.log('Создан аккаунт creator из переменных окружения');
 }
ensureCreator();
function registerUser(username,password){ if(!username||username.length<3||username.length>16)return{error:'Логин 3-16 символов'}; if(!password||password.length<4)return{error:'Пароль мин. 4 символа'}; if(db.prepare('SELECT id FROM users WHERE username=?').get(username))return{error:'Логин занят'}; const hash=bcrypt.hashSync(password,10); const role='player'; const info=db.prepare('INSERT INTO users(username,password,role) VALUES(?,?,?)').run(username,hash,role); return publicUser(db.prepare('SELECT * FROM users WHERE id=?').get(info.lastInsertRowid)); }
function loginUser(username,password){ const u=db.prepare('SELECT * FROM users WHERE username=?').get(username); if(!u||!bcrypt.compareSync(password,u.password))return{error:'Неверный логин или пароль'}; return publicUser(u); }
function getUserById(id){ return publicUser(db.prepare('SELECT * FROM users WHERE id=?').get(id)); }
function setUserRole(id,role){ const valid=['player','helper','moderator','admin','blogger','creator']; if(!valid.includes(role))return false; db.prepare('UPDATE users SET role=? WHERE id=?').run(role,id); return true; }
function purchaseWeapon(userId,weaponId,price){ return db.transaction(()=>{const u=db.prepare('SELECT * FROM users WHERE id=?').get(userId); if(!u)return{error:'Пользователь не найден'}; const owned=safeJson(u.owned_weapons,['pistol']); if(owned.includes(weaponId))return{error:'Это оружие уже куплено'}; if(!Number.isSafeInteger(price)||price<1)return{error:'Неверная цена'}; if(u.crystals<price)return{error:'Недостаточно кристаллов'}; owned.push(weaponId); db.prepare('UPDATE users SET crystals=crystals-?,owned_weapons=?,equipped_weapon=? WHERE id=?').run(price,JSON.stringify(owned),weaponId,userId); return{user:getUserById(userId)}; })(); }
function equipWeapon(userId,weaponId){const u=db.prepare('SELECT * FROM users WHERE id=?').get(userId); if(!u)return{error:'Пользователь не найден'}; if(!safeJson(u.owned_weapons,['pistol']).includes(weaponId))return{error:'Оружие ещё не куплено'}; db.prepare('UPDATE users SET equipped_weapon=? WHERE id=?').run(weaponId,userId); return{user:getUserById(userId)};}
function createPromo(code,crystals,creatorId){try{db.prepare('INSERT INTO promocodes(code,crystals,creator_id) VALUES(?,?,?)').run(code,crystals,creatorId);return true;}catch{return false;}}
function usePromo(userId,code){const p=db.prepare('SELECT * FROM promocodes WHERE code=?').get(code);if(!p)return{error:'Промокод не найден'};if(db.prepare('SELECT 1 FROM user_promos WHERE user_id=? AND code=?').get(userId,code))return{error:'Ты уже активировал этот промокод'};try{db.transaction(()=>{db.prepare('INSERT INTO user_promos(user_id,code) VALUES(?,?)').run(userId,code);db.prepare('UPDATE users SET crystals=crystals+? WHERE id=?').run(p.crystals,userId);})();}catch{return{error:'Не удалось активировать промокод'};}return{success:true,crystals:p.crystals};}
function deletePromo(code){if(!db.prepare('SELECT 1 FROM promocodes WHERE code=?').get(code))return{error:'Промокод не найден'};db.prepare('DELETE FROM promocodes WHERE code=?').run(code);db.prepare('DELETE FROM user_promos WHERE code=?').run(code);return{success:true};}

// ===== GOLD PROMOCODES =====
db.exec(`
CREATE TABLE IF NOT EXISTS gold_promocodes (
 code TEXT PRIMARY KEY, gold_amount INTEGER NOT NULL CHECK(gold_amount > 0),
 max_uses INTEGER NOT NULL CHECK(max_uses > 0), uses INTEGER NOT NULL DEFAULT 0,
 creator_id INTEGER NOT NULL, created_at INTEGER DEFAULT (strftime('%s','now'))
);
CREATE TABLE IF NOT EXISTS gold_user_promos (
 user_id INTEGER NOT NULL, code TEXT NOT NULL, redeemed_at INTEGER DEFAULT (strftime('%s','now')),
 PRIMARY KEY(user_id, code), FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
 FOREIGN KEY(code) REFERENCES gold_promocodes(code) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS gold_boss_rewards (
 user_id INTEGER PRIMARY KEY, last_reward_at INTEGER NOT NULL DEFAULT 0,
 FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);
`);
function createGoldPromo(code, amount, maxUses, creatorId) {
  const normalized=String(code||'').trim().toUpperCase();
  if(!/^[A-Z0-9_-]{3,32}$/.test(normalized)) return {error:'Название: 3–32 символа A-Z, 0-9, _ или -'};
  if(!Number.isSafeInteger(amount)||amount<1||amount>1000000) return {error:'Количество GOLD должно быть от 1 до 1000000'};
  if(!Number.isSafeInteger(maxUses)||maxUses<1||maxUses>1000000) return {error:'Лимит использований должен быть от 1 до 1000000'};
  try { db.prepare('INSERT INTO gold_promocodes(code,gold_amount,max_uses,creator_id) VALUES(?,?,?,?)').run(normalized,amount,maxUses,creatorId); return {success:true,code:normalized,amount,maxUses}; }
  catch(e) { if(String(e.message).includes('UNIQUE')) return {error:'Промокод с таким названием уже существует'}; return {error:'Не удалось создать промокод'}; }
}
function listGoldPromos(){return db.prepare('SELECT code,gold_amount AS amount,max_uses AS maxUses,uses,created_at AS createdAt FROM gold_promocodes ORDER BY created_at DESC').all();}
function getGoldPromo(code){return db.prepare('SELECT code,gold_amount AS amount,max_uses AS maxUses,uses,created_at AS createdAt FROM gold_promocodes WHERE code=?').get(String(code||'').trim().toUpperCase())||null;}
function deleteGoldPromo(code){const c=String(code||'').trim().toUpperCase();const result=db.prepare('DELETE FROM gold_promocodes WHERE code=?').run(c);return result.changes?{success:true}:{error:'Промокод не найден'};}
function useGoldPromo(userId,code){
  const c=String(code||'').trim().toUpperCase();
  return db.transaction(()=>{
    const promo=db.prepare('SELECT * FROM gold_promocodes WHERE code=?').get(c);
    if(!promo)return {error:'Промокод не найден'};
    if(db.prepare('SELECT 1 FROM gold_user_promos WHERE user_id=? AND code=?').get(userId,c))return {error:'Ты уже активировал этот промокод'};
    const claim=db.prepare('UPDATE gold_promocodes SET uses=uses+1 WHERE code=? AND uses<max_uses').run(c);
    if(!claim.changes)return {error:'Лимит активаций этого промокода исчерпан'};
    db.prepare('INSERT INTO gold_user_promos(user_id,code) VALUES(?,?)').run(userId,c);
    db.prepare('UPDATE users SET gold=gold+? WHERE id=?').run(promo.gold_amount,userId);
    const user=db.prepare('SELECT gold FROM users WHERE id=?').get(userId);
    return {success:true,earned:promo.gold_amount,gold:user?.gold||0};
  })();
}
function awardBossGold(){return {error:'GOLD можно получить только через донат или официальные ивенты'};}



// ===== NEON ULTRA GOLD STORE =====
db.exec(`
CREATE TABLE IF NOT EXISTS shop_items (
 id TEXT PRIMARY KEY, name TEXT NOT NULL, category TEXT NOT NULL,
 price INTEGER NOT NULL CHECK(price>=0), rarity TEXT NOT NULL DEFAULT 'common',
 description TEXT NOT NULL DEFAULT '', active INTEGER NOT NULL DEFAULT 1,
 created_at INTEGER DEFAULT (strftime('%s','now'))
);
CREATE TABLE IF NOT EXISTS user_inventory (
 user_id INTEGER NOT NULL, item_id TEXT NOT NULL, obtained_at INTEGER DEFAULT (strftime('%s','now')),
 PRIMARY KEY(user_id,item_id), FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
 FOREIGN KEY(item_id) REFERENCES shop_items(id)
);
CREATE TABLE IF NOT EXISTS user_equipped (
 user_id INTEGER NOT NULL, category TEXT NOT NULL, item_id TEXT NOT NULL,
 PRIMARY KEY(user_id,category), FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
 FOREIGN KEY(item_id) REFERENCES shop_items(id)
);
CREATE TABLE IF NOT EXISTS shop_purchases (
 id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, item_id TEXT NOT NULL,
 price INTEGER NOT NULL, kind TEXT NOT NULL DEFAULT 'purchase', created_at INTEGER DEFAULT (strftime('%s','now'))
);
`);
const inventoryCols=db.prepare('PRAGMA table_info(user_inventory)').all().map(c=>c.name);
if(!inventoryCols.includes('quantity'))db.exec('ALTER TABLE user_inventory ADD COLUMN quantity INTEGER NOT NULL DEFAULT 1 CHECK(quantity>=1)');
function addShopColumn(name,sql){const cols=db.prepare('PRAGMA table_info(shop_items)').all().map(c=>c.name);if(!cols.includes(name))db.exec(sql);}
addShopColumn('currency', `ALTER TABLE shop_items ADD COLUMN currency TEXT NOT NULL DEFAULT 'GOLD'`);
const DEFAULT_GOLD_ITEMS = [
 ['skin_neon_blade','NEON BLADE','weapon_skin',30,'common','Неоновый стиль оружия'],
 ['skin_frostbite','FROSTBITE','weapon_skin',90,'rare','Ледяной эффект для оружия'],
 ['skin_void','VOID CORE','weapon_skin',150,'epic','Космический стиль оружия'],
 ['skin_cyber_tiger','CYBER TIGER','weapon_skin',65,'common','Граффити-камуфляж с неоновыми полосами'],
 ['skin_neon_grid','NEON GRID','weapon_skin',70,'common','Геометрическая неоновая сетка'],
 ['skin_ember','EMBER CORE','weapon_skin',75,'common','Тёплый огненный узор'],
 ['skin_arctic_pulse','ARCTIC PULSE','weapon_skin',85,'common','Холодный голубой камуфляж'],
 ['skin_rustline','RUSTLINE','weapon_skin',90,'common','Тёмный индустриальный стиль'],
 ['skin_synthwave','SYNTHWAVE','weapon_skin',110,'rare','Ретро-волны в стиле synthwave'],
 ['skin_plasma','PLASMA FLOW','weapon_skin',120,'rare','Пульсирующий плазменный рисунок'],
 ['skin_ghost','GHOST PROTOCOL','weapon_skin',125,'rare','Серебристый призрачный камуфляж'],
 ['skin_solar_flare','SOLAR FLARE','weapon_skin',130,'rare','Солнечный перелив'],
 ['skin_deep_ocean','DEEP OCEAN','weapon_skin',135,'rare','Тёмно-синий океанический узор'],
 ['skin_venom','VENOM STRIKE','weapon_skin',145,'rare','Ядовито-зелёные акценты'],
 ['skin_prism','PRISMATIC','weapon_skin',180,'epic','Переливающийся призматический корпус'],
 ['skin_blackout','BLACKOUT','weapon_skin',190,'epic','Матовый чёрный с тонкими линиями'],
 ['skin_starfall','STARFALL','weapon_skin',200,'epic','Космическая пыль и звёздные вспышки'],
 ['skin_quantum','QUANTUM SHIFT','weapon_skin',210,'epic','Квантовый цифровой узор'],
 ['skin_dragon','DRAGON CIRCUIT','weapon_skin',220,'epic','Драконий орнамент из световых линий'],
 ['skin_eclipse','ECLIPSE','weapon_skin',240,'epic','Контраст света и тени'],
 ['skin_aurora','AURORA','weapon_skin',260,'epic','Северное сияние на корпусе'],
 ['skin_overclock','OVERCLOCK','weapon_skin',280,'epic','Энергетические контуры высокой мощности'],
 ['skin_ultra_legacy','ULTRA LEGACY','weapon_skin',320,'legendary','Коллекционный фирменный облик NEON ULTRA'],
 ['armor_arctic','ARCTIC GUARD','armor_skin',100,'rare','Зимний облик брони'],
 ['armor_overdrive','OVERDRIVE','armor_skin',250,'epic','Элитный неоновый облик брони'],
 ['profile_cyan','CYAN FRAME','profile',20,'common','Рамка профиля'],
 ['profile_glitch','GLITCH FRAME','profile',80,'rare','Глитч-рамка профиля'],
 ['title_rookie','NEON ROOKIE','title',40,'common','Титул профиля'],
 ['title_legend','NEON LEGEND','title',120,'epic','Легендарный титул профиля'],
 ['exclusive_frost','FROST RAID ELITE','exclusive',400,'legendary','Эксклюзивный предмет сезона'],
 ['exclusive_ultra','ULTRA ORIGINAL','exclusive',600,'legendary','Особый коллекционный предмет']
];
const seedItem=db.prepare('INSERT OR IGNORE INTO shop_items(id,name,category,price,rarity,description) VALUES(?,?,?,?,?,?)');
for(const item of DEFAULT_GOLD_ITEMS) seedItem.run(...item);

const GOLD_WEAPON_NAMES = ["ARC-01", "NOVA-02", "CRYO-03", "PRISM-04", "VOLT-05", "PHANTOM-06", "SOLAR-07", "ECHO-08", "QUANTUM-09", "STORM-10", "RIFT-11", "PULSE-12", "ORBIT-13", "ION-14", "FLUX-15", "AURORA-16", "METEOR-17", "VECTOR-18", "SPECTRE-19", "VORTEX-20", "NEBULA-21", "COMET-22", "GLACIER-23", "EMBER-24", "TITAN-25", "WRAITH-26", "PHOTON-27", "BLAZE-28", "FROST-29", "SHADOW-30", "CYCLONE-31", "LUMEN-32", "RADIANT-33", "OBLIVION-34", "PULSE-X35", "STARCORE-36", "NIGHTFALL-37", "SKYBREAK-38", "DELTARAY-39", "OMEGA-40", "VECTOR-X41", "IONSTORM-42", "DARKMATTER-43", "SUNLANCE-44", "ICEBORN-45", "THUNDER-46", "VOIDLINE-47", "REDSHIFT-48", "BLUEFIRE-49", "BLACKICE-50", "ARCTIC-51", "ECLIPSE-52", "AFTERGLOW-53", "HYPERION-54", "ZENITH-55", "RAGNAROK-56", "SINGULARITY-57", "STARFORGE-58", "DEEPSPACE-59", "WILDFIRE-60", "NEONFANG-61", "GHOSTLINE-62", "SKYFALL-63", "MOONRISE-64", "DREADNOUGHT-65", "FIRESTORM-66", "ICEVEIN-67", "LIGHTBRINGER-68", "DARKSTAR-69", "SUPERNOVA-70", "RIFTMAKER-71", "PHASESHIFT-72", "VOIDWALKER-73", "STARBURST-74", "HORIZON-75", "OVERDRIVE-76", "NEXUS-77", "INFINITY-78", "APEX-79", "ASCENSION-80", "OMEGA-X81", "ULTRAVIOLET-82", "POLARIS-83", "ANDROMEDA-84", "EVENTIDE-85", "DAYBREAK-86", "NIGHTCORE-87", "COSMOS-88", "ETERNAL-89", "PARADOX-90", "NEON-PRIME-91", "ZEROPOINT-92", "LASTLIGHT-93", "GODRAY-94", "INFERNO-95", "FROSTNOVA-96", "VOIDCROWN-97", "HYPERDRIVE-98", "ETERNALIS-99", "NU-ONE-100"];
const goldWeaponSeed=db.prepare("INSERT OR IGNORE INTO shop_items(id,name,category,price,rarity,description,currency) VALUES(?,?,?,?,?,?, 'GOLD')");
GOLD_WEAPON_NAMES.forEach((name,i)=>{const n=i+1,id='gold_weapon_'+String(n).padStart(3,'0'),price=300+((n-1)*97)%9701,rarity=price>=8000?'legendary':price>=5000?'epic':price>=1800?'rare':'common';goldWeaponSeed.run(id,name,'gold_weapon',price,rarity,'Эксклюзивное оружие NEON ULTRA 6.0. Только GOLD SHOP.');});
const FRAME_NAMES=['NEON BLUE','VOID PURPLE','GOLD ELITE','RED PROTOCOL','DIAMOND','GALAXY','CYBER ROSE','FROST CROWN','DARK MATTER','PLASMA EDGE','STARFORGE','ROYAL CIRCUIT','OBSIDIAN','AURORA PRIME','INFERNO CORE','QUANTUM RING','NIGHT EMPEROR','CELESTIAL','ULTRA ORIGINAL','CREATOR LEGACY'];
const FRAME_PRICES=[300,450,600,800,1000,1300,1600,2000,2500,3000,3500,4200,5000,5800,6500,7200,8000,9000,9500,10000];
const frameSeed=db.prepare("INSERT OR IGNORE INTO shop_items(id,name,category,price,rarity,description,currency) VALUES(?,?,?,?,?,?, 'GOLD')");
FRAME_NAMES.forEach((name,i)=>frameSeed.run('profile_frame_'+String(i+1).padStart(2,'0'),name,'profile_frame',FRAME_PRICES[i],i>=16?'legendary':i>=9?'epic':i>=4?'rare':'common','Эксклюзивная рамка профиля. Навсегда после покупки.'));
db.prepare("UPDATE shop_items SET active=0 WHERE id IN ('profile_cyan','profile_glitch')").run();
const PROFILE_ASSETS=[['avatar_neon','NEON AVATAR','avatar',80,'GOLD'],['avatar_void','VOID AVATAR','avatar',150,'GOLD'],['avatar_cyber','CYBER AVATAR','avatar',250,'GOLD'],['avatar_phantom','PHANTOM AVATAR','avatar',350,'GOLD'],['avatar_crystal','CRYSTAL AVATAR','avatar',200,'CRYSTALS'],['avatar_spectre','SPECTRE AVATAR','avatar',350,'CRYSTALS'],['banner_neon','NEON BANNER','banner',100,'GOLD'],['banner_void','VOID BANNER','banner',180,'GOLD'],['banner_cyber','CYBER BANNER','banner',300,'GOLD'],['banner_aurora','AURORA BANNER','banner',250,'CRYSTALS'],['banner_galaxy','GALAXY BANNER','banner',400,'CRYSTALS']];
for(const [id,name,category,price,currency] of PROFILE_ASSETS)db.prepare("INSERT OR IGNORE INTO shop_items(id,name,category,price,rarity,description,currency) VALUES(?,?,?,?,?,?,?)").run(id,name,category,price,'rare','Готовый элемент оформления профиля',currency);

const GOLD_CRATES = {
 neon_case:{name:'NEON CASE',price:50,weights:{common:65,rare:25,epic:9,legendary:1}},
 frost_case:{name:'FROST CASE',price:100,weights:{common:35,rare:40,epic:20,legendary:5}},
 ultra_case:{name:'ULTRA CASE',price:200,weights:{common:10,rare:35,epic:40,legendary:15}}
};
function getGoldShop(userId){
 const items=db.prepare('SELECT * FROM shop_items WHERE active=1 ORDER BY price,id').all();
 const inventory=db.prepare('SELECT item_id,quantity FROM user_inventory WHERE user_id=?').all(userId);
 const owned=inventory.map(x=>x.item_id);
 const equipped=db.prepare('SELECT category,item_id FROM user_equipped WHERE user_id=?').all(userId);
 const user=db.prepare('SELECT gold FROM users WHERE id=?').get(userId);
 return {gold:user?.gold||0,crystals:db.prepare('SELECT crystals FROM users WHERE id=?').get(userId)?.crystals||0,items,owned,inventory,equipped,crates:Object.entries(GOLD_CRATES).map(([id,c])=>({id,...c}))};
}
function buyGoldShopItem(userId,itemId){return db.transaction(()=>{
 const item=db.prepare('SELECT * FROM shop_items WHERE id=? AND active=1').get(itemId);
 if(!item)return {error:'Товар не найден'};
 if(item.category==='container')return {error:'Контейнер нужно открывать отдельно'};
 if(db.prepare('SELECT 1 FROM user_inventory WHERE user_id=? AND item_id=?').get(userId,itemId))return {error:'Этот предмет уже есть в инвентаре'};
 const user=db.prepare('SELECT gold,crystals,owned_weapons FROM users WHERE id=?').get(userId);if(!user)return {error:'Пользователь не найден'};
 const currency=String(item.currency||'GOLD').toUpperCase();if(!['GOLD','CRYSTALS'].includes(currency))return {error:'Неизвестная валюта'};
 if((currency==='GOLD'?user.gold:user.crystals)<item.price)return {error:currency==='GOLD'?'Недостаточно GOLD':'Недостаточно кристаллов'};
 if(currency==='GOLD')db.prepare('UPDATE users SET gold=gold-? WHERE id=?').run(item.price,userId);else db.prepare('UPDATE users SET crystals=crystals-? WHERE id=?').run(item.price,userId);
 db.prepare('INSERT INTO user_inventory(user_id,item_id) VALUES(?,?)').run(userId,itemId);
 if(item.category==='gold_weapon'){const weapons=safeJson(user.owned_weapons,['pistol']);if(!weapons.includes(itemId))weapons.push(itemId);db.prepare('UPDATE users SET owned_weapons=? WHERE id=?').run(JSON.stringify(weapons),userId);}
 db.prepare('INSERT INTO shop_purchases(user_id,item_id,price,kind) VALUES(?,?,?,?)').run(userId,itemId,item.price,'purchase');
 const balances=db.prepare('SELECT gold,crystals FROM users WHERE id=?').get(userId);return {success:true,item,gold:balances.gold,crystals:balances.crystals,user:getUserById(userId)};
})();}
function equipGoldShopItem(userId,itemId){return db.transaction(()=>{
 const item=db.prepare('SELECT * FROM shop_items WHERE id=? AND active=1').get(itemId);if(!item)return {error:'Предмет не найден'};
 if(!db.prepare('SELECT 1 FROM user_inventory WHERE user_id=? AND item_id=?').get(userId,itemId))return {error:'Предмет не куплен'};
 db.prepare('INSERT INTO user_equipped(user_id,category,item_id) VALUES(?,?,?) ON CONFLICT(user_id,category) DO UPDATE SET item_id=excluded.item_id').run(userId,item.category,itemId);
 if(item.category==='gold_weapon')db.prepare('UPDATE users SET equipped_weapon=? WHERE id=?').run(itemId,userId);
 if(item.category==='avatar')db.prepare('UPDATE users SET profile_avatar=? WHERE id=?').run(itemId,userId);
 if(item.category==='banner')db.prepare('UPDATE users SET profile_banner=? WHERE id=?').run(itemId,userId);
 return {success:true,equipped:db.prepare('SELECT category,item_id FROM user_equipped WHERE user_id=?').all(userId),user:getUserById(userId)};
})();}
function sellInventoryDuplicate(userId,itemId){return db.transaction(()=>{
 const row=db.prepare('SELECT quantity FROM user_inventory WHERE user_id=? AND item_id=?').get(userId,itemId);
 if(!row||row.quantity<2)return {error:'Продать можно только дубликат. Один экземпляр останется в инвентаре'};
 const item=db.prepare('SELECT rarity FROM shop_items WHERE id=?').get(itemId);if(!item)return {error:'Предмет не найден'};
 const values={common:10,rare:25,epic:50,legendary:100};const payout=values[item.rarity]||10;
 db.prepare('UPDATE user_inventory SET quantity=quantity-1 WHERE user_id=? AND item_id=?').run(userId,itemId);
 db.prepare('UPDATE users SET crystals=crystals+? WHERE id=?').run(payout,userId);
 const left=db.prepare('SELECT quantity FROM user_inventory WHERE user_id=? AND item_id=?').get(userId,itemId);
 const crystals=db.prepare('SELECT crystals FROM users WHERE id=?').get(userId)?.crystals||0;
 return {success:true,itemId,sold:1,remaining:left?.quantity||1,crystals,payout};
})();}
function addCaseItemToInventory(userId,itemId){
 db.prepare('INSERT INTO user_inventory(user_id,item_id,quantity) VALUES(?,?,1) ON CONFLICT(user_id,item_id) DO UPDATE SET quantity=quantity+1').run(userId,itemId);
 return db.prepare('SELECT quantity FROM user_inventory WHERE user_id=? AND item_id=?').get(userId,itemId)?.quantity||1;
}
function openGoldCrate(userId,crateId){return db.transaction(()=>{
 const crate=GOLD_CRATES[crateId];if(!crate)return {error:'Контейнер не найден'};
 const user=db.prepare('SELECT gold FROM users WHERE id=?').get(userId);if(!user)return {error:'Пользователь не найден'};
 if(user.gold<crate.price)return {error:'Недостаточно GOLD'};
 const pool=db.prepare("SELECT * FROM shop_items WHERE active=1 AND category IN ('weapon_skin','armor_skin','profile','title','exclusive')").all();
 if(!pool.length)return {error:'В контейнере пока нет предметов'};
 const weighted=[];for(const item of pool){const w=crate.weights[item.rarity]||0;for(let i=0;i<w;i++)weighted.push(item);}
 const item=weighted[Math.floor(Math.random()*weighted.length)]||pool[Math.floor(Math.random()*pool.length)];
 db.prepare('UPDATE users SET gold=gold-? WHERE id=?').run(crate.price,userId);
 const exists=db.prepare('SELECT 1 FROM user_inventory WHERE user_id=? AND item_id=?').get(userId,item.id);
 const duplicate=!!exists;const quantity=addCaseItemToInventory(userId,item.id);
 db.prepare('INSERT INTO shop_purchases(user_id,item_id,price,kind) VALUES(?,?,?,?)').run(userId,item.id,crate.price,'crate:'+crateId);
 return {success:true,item,duplicate,quantity,gold:db.prepare('SELECT gold FROM users WHERE id=?').get(userId).gold};
})();}
function adminAddShopItem(item){
 const id=String(item.id||'').trim().toLowerCase(),name=String(item.name||'').trim().slice(0,40),category=String(item.category||'').trim(),rarity=String(item.rarity||'common').trim(),description=String(item.description||'').trim().slice(0,120),price=Number(item.price);
 if(!/^[a-z0-9_-]{3,40}$/.test(id)||!name||!Number.isSafeInteger(price)||price<0||price>1000000)return {error:'Проверь ID, название и цену'};
 if(!['weapon_skin','armor_skin','profile','title','exclusive'].includes(category))return {error:'Категория: weapon_skin, armor_skin, profile, title, exclusive'};
 if(!['common','rare','epic','legendary'].includes(rarity))return {error:'Редкость: common, rare, epic, legendary'};
 try{db.prepare('INSERT INTO shop_items(id,name,category,price,rarity,description) VALUES(?,?,?,?,?,?)').run(id,name,category,price,rarity,description);return {success:true};}catch{return {error:'Такой ID уже существует'};}
}
function adminRemoveShopItem(id){const x=db.prepare('UPDATE shop_items SET active=0 WHERE id=?').run(String(id||''));return x.changes?{success:true}:{error:'Товар не найден'};}
function adminSetShopPrice(id,price){if(!Number.isSafeInteger(price)||price<0||price>1000000)return {error:'Цена должна быть от 0 до 1000000'};const x=db.prepare('UPDATE shop_items SET price=? WHERE id=? AND active=1').run(price,String(id||''));return x.changes?{success:true}:{error:'Товар не найден'};}

const SKINS={cyan:{price:0},magenta:{price:120},toxic:{price:180},gold:{price:300},crimson:{price:450},glitch:{price:0,secret:true}};
function buySkin(userId,skinId){const price=SKINS[skinId]?.price;if(price===undefined||SKINS[skinId].secret)return{error:'Неизвестный скин'};return db.transaction(()=>{const u=db.prepare('SELECT * FROM users WHERE id=?').get(userId);if(!u)return{error:'Пользователь не найден'};const owned=safeJson(u.owned_skins,['cyan']);if(owned.includes(skinId))return{error:'Скин уже открыт'};if(u.crystals<price)return{error:'Недостаточно кристаллов'};owned.push(skinId);db.prepare('UPDATE users SET crystals=crystals-?,owned_skins=?,skin=? WHERE id=?').run(price,JSON.stringify(owned),skinId,userId);return{user:getUserById(userId)};})();}
function equipSkin(userId,skinId){const u=db.prepare('SELECT * FROM users WHERE id=?').get(userId);if(!u)return{error:'Пользователь не найден'};if(!safeJson(u.owned_skins,['cyan']).includes(skinId))return{error:'Скин не открыт'};db.prepare('UPDATE users SET skin=? WHERE id=?').run(skinId,userId);return{user:getUserById(userId)};}
function recordRun(userId,stats){const score=Math.max(0,Math.min(10000000,Math.floor(Number(stats.score)||0)));const kills=Math.max(0,Math.min(100000,Math.floor(Number(stats.kills)||0)));const wave=Math.max(0,Math.min(10000,Math.floor(Number(stats.wave)||0)));const crystals=Math.min(250,Math.floor(score/500)+Math.floor(kills/15)+Math.floor(wave/3));const xp=Math.min(5000,Math.floor(score/100)+kills*5+wave*25);const today=new Date().toISOString().slice(0,10);return db.transaction(()=>{const u=db.prepare('SELECT * FROM users WHERE id=?').get(userId);if(!u)return{error:'Пользователь не найден'};const reset=u.daily_date!==today;db.prepare(`UPDATE users SET crystals=crystals+?,xp=xp+?,level=CAST((xp+?)/100 AS INTEGER)+1,total_kills=total_kills+?,total_score=total_score+?,daily_date=?,daily_kills=?,daily_waves=?,daily_score=? WHERE id=?`).run(crystals,xp,xp,kills,score,today,(reset?0:u.daily_kills)+kills,Math.max(reset?0:u.daily_waves,wave),(reset?0:u.daily_score)+score,userId);addNewYearRun(userId,kills,wave);let updated=db.prepare('SELECT * FROM users WHERE id=?').get(userId);const newlyUnlocked=[];for(const a of ACHIEVEMENTS){if(a.check(updated,{score,kills,wave})){const ins=db.prepare('INSERT OR IGNORE INTO user_achievements(user_id,achievement_id) VALUES(?,?)').run(userId,a.id);if(ins.changes){db.prepare('UPDATE users SET crystals=crystals+? WHERE id=?').run(a.reward,userId);newlyUnlocked.push({id:a.id,name:a.name,icon:a.icon,reward:a.reward});}}}return{earned:crystals+newlyUnlocked.reduce((n,a)=>n+a.reward,0),runCrystals:crystals,xp,newlyUnlocked,user:getUserById(userId)};})();}
db.exec(`CREATE TABLE IF NOT EXISTS pass_case_inventory (user_id INTEGER NOT NULL, case_id TEXT NOT NULL, qty INTEGER NOT NULL DEFAULT 0 CHECK(qty>=0), PRIMARY KEY(user_id,case_id), FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE);`);
const PASS_TIERS=[
 {id:'p1',xp:100,reward:'50 💎',crystals:50},
 {id:'p2',xp:250,reward:'100 💎',crystals:100},
 {id:'p3',xp:450,reward:'ОБЫЧНЫЙ NEON CASE',cases:1},
 {id:'p4',xp:700,reward:'150 💎',crystals:150},
 {id:'p5',xp:1000,reward:'Скин MAGENTA',skin:'magenta'},
 {id:'p6',xp:1300,reward:'ОБЫЧНЫЙ NEON CASE',cases:1},
 {id:'p7',xp:1650,reward:'200 💎',crystals:200},
 {id:'p8',xp:2000,reward:'Скин CRIMSON',skin:'crimson'},
 {id:'p9',xp:2500,reward:'2 ОБЫЧНЫХ NEON CASE',cases:2},
 {id:'p10',xp:3000,reward:'300 💎',crystals:300},
 {id:'p11',xp:3400,reward:'350 💎',crystals:350},
 {id:'p12',xp:3800,reward:'ОБЫЧНЫЙ NEON CASE',cases:1},
 {id:'p13',xp:4200,reward:'400 💎',crystals:400},
 {id:'p14',xp:4600,reward:'2 ОБЫЧНЫХ NEON CASE',cases:2},
 {id:'p15',xp:5000,reward:'500 💎',crystals:500},
 {id:'p16',xp:5500,reward:'2 ОБЫЧНЫХ NEON CASE',cases:2},
 {id:'p17',xp:6000,reward:'600 💎',crystals:600},
 {id:'p18',xp:6500,reward:'2 ОБЫЧНЫХ NEON CASE',cases:2},
 {id:'p19',xp:7000,reward:'700 💎',crystals:700},
 {id:'p20',xp:7500,reward:'3 ОБЫЧНЫХ NEON CASE',cases:3}
];
function getPassCaseCount(userId){return db.prepare('SELECT COALESCE(SUM(qty),0) AS count FROM pass_case_inventory WHERE user_id=?').get(userId).count||0;}
function openPassCase(userId){return db.transaction(()=>{
 const row=db.prepare("SELECT qty FROM pass_case_inventory WHERE user_id=? AND case_id='neon_case'").get(userId);
 if(!row||row.qty<1)return {error:'У тебя нет обычных NEON CASE'};
 const pool=db.prepare("SELECT * FROM shop_items WHERE active=1 AND category IN ('weapon_skin','armor_skin','profile','title','exclusive')").all();
 if(!pool.length)return {error:'В обычном кейсе пока нет предметов'};
 const weights={common:70,rare:25,epic:5,legendary:0};
 const weighted=[];for(const item of pool){const w=weights[item.rarity]||0;for(let i=0;i<w;i++)weighted.push(item);}
 const item=weighted[Math.floor(Math.random()*weighted.length)]||pool[Math.floor(Math.random()*pool.length)];
 db.prepare("UPDATE pass_case_inventory SET qty=qty-1 WHERE user_id=? AND case_id='neon_case'").run(userId);
 const exists=db.prepare('SELECT 1 FROM user_inventory WHERE user_id=? AND item_id=?').get(userId,item.id);
 const duplicate=!!exists;const quantity=addCaseItemToInventory(userId,item.id);
 db.prepare("INSERT INTO shop_purchases(user_id,item_id,price,kind) VALUES(?,?,0,'battlepass:neon_case')").run(userId,item.id);
 return {success:true,item,duplicate,quantity,cases:getPassCaseCount(userId),gold:db.prepare('SELECT gold FROM users WHERE id=?').get(userId).gold};
})();}
function claimPass(userId,tierId){const tier=PASS_TIERS.find(t=>t.id===tierId);if(!tier)return{error:'Награда не найдена'};if(String(tier.skin||'').toLowerCase()==='glitch'||/glitch/i.test(String(tier.reward||'')))return{error:'GLITCH доступен только через секретную пасхалку'};return db.transaction(()=>{const u=db.prepare('SELECT * FROM users WHERE id=?').get(userId);if(!u)return{error:'Пользователь не найден'};const claims=safeJson(u.pass_claims,[]);if(claims.includes(tierId))return{error:'Награда уже получена'};if((u.xp||0)<tier.xp)return{error:'Недостаточно опыта'};claims.push(tierId);let skins=safeJson(u.owned_skins,['cyan']);let crystals=u.crystals;if(tier.crystals)crystals+=tier.crystals;if(tier.skin&&!skins.includes(tier.skin))skins.push(tier.skin);db.prepare('UPDATE users SET crystals=?,owned_skins=?,pass_claims=? WHERE id=?').run(crystals,JSON.stringify(skins),JSON.stringify(claims),userId);if(tier.cases)db.prepare("INSERT INTO pass_case_inventory(user_id,case_id,qty) VALUES(?,'neon_case',?) ON CONFLICT(user_id,case_id) DO UPDATE SET qty=pass_case_inventory.qty+excluded.qty").run(userId,tier.cases);return{user:getUserById(userId),message:'Награда получена: '+tier.reward,cases:getPassCaseCount(userId)};})();}
function unlockEasterEgg(userId){const u=db.prepare('SELECT * FROM users WHERE id=?').get(userId);if(!u)return{error:'Пользователь не найден'};if(u.easteregg_found)return{success:true,user:getUserById(userId),already:true};let skins=safeJson(u.owned_skins,['cyan']);if(!skins.includes('glitch'))skins.push('glitch');let weapons=safeJson(u.owned_weapons,['pistol']);if(!weapons.includes('ghostprotocol'))weapons.push('ghostprotocol');db.prepare('UPDATE users SET easteregg_found=1,owned_skins=?,owned_weapons=? WHERE id=?').run(JSON.stringify(skins),JSON.stringify(weapons),userId);return{success:true,user:getUserById(userId)};}
function leaderboard(){return db.prepare('SELECT username,level,total_score,total_kills FROM users ORDER BY total_score DESC,total_kills DESC LIMIT 20').all();}

function saveProfile(userId,profile){
 const avatar=String(profile.avatar||'avatar_default'),banner=String(profile.banner||'banner_default'),description=String(profile.description||'').trim().slice(0,160);
 const validAsset=v=>/^(avatar|banner)_[a-z0-9_-]{1,40}$/.test(v)||/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(v);
 if(!validAsset(avatar)||!validAsset(banner))return {error:'Недопустимый формат аватара или баннера'};
 if(avatar.startsWith('data:')&&avatar.length>280000)return {error:'Аватар слишком большой (макс. 200 КБ)'};
 if(banner.startsWith('data:')&&banner.length>700000)return {error:'Баннер слишком большой (макс. 500 КБ)'};
 db.prepare('UPDATE users SET profile_avatar=?,profile_banner=?,profile_description=? WHERE id=?').run(avatar,banner,description,userId);
 return {success:true,user:getUserById(userId)};
}
function setVerifiedByCreator(actorId,targetName,enabled=true){
 const actor=db.prepare('SELECT role FROM users WHERE id=?').get(actorId);if(!actor||actor.role!=='creator')return {error:'Только креатор может выдавать верификацию'};
 const target=db.prepare('SELECT id,role FROM users WHERE username=?').get(String(targetName||'').trim().slice(0,16));if(!target)return {error:'Игрок не найден'};if(!['admin','blogger','creator'].includes(target.role))return {error:'Верификацию можно выдать только администратору, блогеру или креатору'};
 db.prepare('UPDATE users SET verified=?,verified_by=? WHERE id=?').run(enabled?1:0,actorId,target.id);return {success:true,username:String(targetName),verified:!!enabled};
}


// ===== NEON ULTRA ESPORTS 2v2: безопасные таблицы, старые данные не трогаем =====
db.exec(`
CREATE TABLE IF NOT EXISTS esports_teams (
 id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, tag TEXT NOT NULL UNIQUE,
 captain_id INTEGER NOT NULL, created_at INTEGER DEFAULT (strftime('%s','now'))
);
CREATE TABLE IF NOT EXISTS esports_team_members (
 team_id INTEGER NOT NULL, user_id INTEGER NOT NULL UNIQUE, joined_at INTEGER DEFAULT (strftime('%s','now')),
 PRIMARY KEY(team_id,user_id), FOREIGN KEY(team_id) REFERENCES esports_teams(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS esports_stats (
 user_id INTEGER PRIMARY KEY, rating INTEGER NOT NULL DEFAULT 1000, wins INTEGER NOT NULL DEFAULT 0,
 losses INTEGER NOT NULL DEFAULT 0, draws INTEGER NOT NULL DEFAULT 0, matches INTEGER NOT NULL DEFAULT 0,
 mvp INTEGER NOT NULL DEFAULT 0, FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS esports_matches (
 id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT NOT NULL UNIQUE, status TEXT NOT NULL DEFAULT 'queued',
 team_a TEXT NOT NULL, team_b TEXT NOT NULL, players_json TEXT NOT NULL, winner TEXT,
 reported_by INTEGER, confirmed_by INTEGER, created_at INTEGER DEFAULT (strftime('%s','now')), finished_at INTEGER
);
CREATE TABLE IF NOT EXISTS esports_seasons (
 id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'active',
 starts_at INTEGER DEFAULT (strftime('%s','now')), ends_at INTEGER
);
CREATE TABLE IF NOT EXISTS esports_tournaments (
 id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'registration',
 max_teams INTEGER NOT NULL DEFAULT 8, bracket_json TEXT NOT NULL DEFAULT '[]',
 created_by INTEGER NOT NULL, created_at INTEGER DEFAULT (strftime('%s','now'))
);
CREATE TABLE IF NOT EXISTS esports_tournament_teams (
 tournament_id INTEGER NOT NULL, team_id INTEGER NOT NULL, PRIMARY KEY(tournament_id,team_id)
);
`);

// ===== DUEL RANKED 1v1 =====
db.exec(`
CREATE TABLE IF NOT EXISTS duel_stats (
 user_id INTEGER PRIMARY KEY, rating INTEGER NOT NULL DEFAULT 1000,
 wins INTEGER NOT NULL DEFAULT 0, losses INTEGER NOT NULL DEFAULT 0,
 matches INTEGER NOT NULL DEFAULT 0,
 FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS duel_matches (
 id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT NOT NULL UNIQUE,
 player_a INTEGER NOT NULL, player_b INTEGER NOT NULL,
 status TEXT NOT NULL DEFAULT 'playing', reported_winner INTEGER,
 reported_by INTEGER, confirmed_by INTEGER,
 created_at INTEGER DEFAULT (strftime('%s','now')),
 finished_at INTEGER
);
`);

function ensureEsportsUser(userId){db.prepare('INSERT OR IGNORE INTO esports_stats(user_id) VALUES(?)').run(userId);}


// New Year calendar runs 8–31 December 2026 (24 windows); event shop closes 1 Jan 2027.
const NY_REWARDS = [
 {type:'snow',amount:100,name:'100 снежинок'}, {type:'crystals',amount:50,name:'50 кристаллов'},
 {type:'case',amount:1,name:'Новогодний кейс'}, {type:'snow',amount:150,name:'150 снежинок'},
 {type:'item',id:'ny_title_frost',name:'Титул FROST',rarity:'rare'}, {type:'snow',amount:200,name:'200 снежинок'},
 {type:'crystals',amount:75,name:'75 кристаллов'}, {type:'case',amount:1,name:'Новогодний кейс'},
 {type:'snow',amount:250,name:'250 снежинок'}, {type:'item',id:'ny_charm_star',name:'Брелок STAR',rarity:'rare'},
 {type:'snow',amount:150,name:'150 снежинок'}, {type:'crystals',amount:100,name:'100 кристаллов'},
 {type:'case',amount:1,name:'Новогодний кейс'}, {type:'snow',amount:250,name:'250 снежинок'},
 {type:'item',id:'ny_spray_snow',name:'Граффити SNOW',rarity:'epic'}, {type:'snow',amount:300,name:'300 снежинок'},
 {type:'crystals',amount:125,name:'125 кристаллов'}, {type:'case',amount:1,name:'Новогодний кейс'},
 {type:'snow',amount:350,name:'350 снежинок'}, {type:'item',id:'ny_badge_aurora',name:'Значок AURORA',rarity:'epic'},
 {type:'snow',amount:400,name:'400 снежинок'}, {type:'crystals',amount:150,name:'150 кристаллов'},
 {type:'case',amount:2,name:'2 новогодних кейса'}, {type:'item',id:'ny_skin_2027',name:'Эксклюзивный скин 2027',rarity:'legendary'}
];
function nyToday(){return new Date().toISOString().slice(0,10);}
function nyDay(){const start=Date.UTC(2026,11,8),now=Date.now();if(now>=Date.UTC(2027,0,2))return 0;return Math.max(0,Math.min(24,Math.floor((now-start)/86400000)+1));}
function getNewYearState(userId){
 const state=db.prepare('SELECT snowflakes FROM newyear_state WHERE user_id=?').get(userId)||{snowflakes:0};
 const claims=db.prepare('SELECT day FROM newyear_claims WHERE user_id=?').all(userId).map(x=>x.day);
 const date=nyToday();const stats=db.prepare('SELECT matches,kills,best_wave FROM newyear_daily_stats WHERE user_id=? AND event_date=?').get(userId,date)||{matches:0,kills:0,best_wave:0};
 const taskClaims=db.prepare('SELECT task_id FROM newyear_task_claims WHERE user_id=? AND event_date=?').all(userId,date).map(x=>x.task_id);
 const cases=db.prepare('SELECT case_id,qty FROM newyear_cases WHERE user_id=? AND qty>0').all(userId);
 const items=db.prepare('SELECT item_id,name,rarity,obtained_at FROM newyear_items WHERE user_id=? ORDER BY id DESC LIMIT 50').all(userId);
 return {snowflakes:state.snowflakes,claims,currentDay:nyDay(),stats,taskClaims,cases,items,eventActive:Date.now()<Date.UTC(2027,0,2)};
}
function claimNewYearDay(userId,day){return db.transaction(()=>{
 day=Number(day);const today=nyDay();if(!Number.isInteger(day)||day<1||day>24)return{error:'Неверное окошко'};
 if(today===0||day>today)return{error:'Это окошко пока закрыто'};
 if(db.prepare('SELECT 1 FROM newyear_claims WHERE user_id=? AND day=?').get(userId,day))return{error:'Подарок уже получен'};
 const r=NY_REWARDS[day-1];db.prepare('INSERT INTO newyear_claims(user_id,day) VALUES(?,?)').run(userId,day);
 db.prepare('INSERT OR IGNORE INTO newyear_state(user_id,snowflakes) VALUES(?,0)').run(userId);
 if(r.type==='snow')db.prepare('UPDATE newyear_state SET snowflakes=snowflakes+? WHERE user_id=?').run(r.amount,userId);
 if(r.type==='crystals')db.prepare('UPDATE users SET crystals=crystals+? WHERE id=?').run(r.amount,userId);
 if(r.type==='case')db.prepare("INSERT INTO newyear_cases(user_id,case_id,qty) VALUES(?,'ny_case',?) ON CONFLICT(user_id,case_id) DO UPDATE SET qty=qty+excluded.qty").run(userId,r.amount);
 if(r.type==='item')db.prepare('INSERT INTO newyear_items(user_id,item_id,name,rarity) VALUES(?,?,?,?)').run(userId,r.id,r.name,r.rarity);
 return {success:true,reward:r,state:getNewYearState(userId)};
})();}
function claimNewYearTask(userId,taskId){return db.transaction(()=>{
 if(Date.now()>=Date.UTC(2027,0,2))return{error:'Новогодний ивент завершён'};
 const date=nyToday();const stats=db.prepare('SELECT matches,kills,best_wave FROM newyear_daily_stats WHERE user_id=? AND event_date=?').get(userId,date)||{matches:0,kills:0,best_wave:0};
 const tasks={match:{ok:stats.matches>=1,snow:75,name:'Сыграть 1 матч'},kills:{ok:stats.kills>=10,snow:125,name:'Устранить 10 противников'},wave:{ok:stats.best_wave>=5,snow:150,name:'Дойти до 5-й волны'}};
 const t=tasks[taskId];if(!t)return{error:'Задание не найдено'};if(!t.ok)return{error:'Задание ещё не выполнено'};
 if(db.prepare('SELECT 1 FROM newyear_task_claims WHERE user_id=? AND event_date=? AND task_id=?').get(userId,date,taskId))return{error:'Награда за задание уже получена'};
 db.prepare('INSERT INTO newyear_task_claims(user_id,event_date,task_id) VALUES(?,?,?)').run(userId,date,taskId);
 db.prepare('INSERT OR IGNORE INTO newyear_state(user_id,snowflakes) VALUES(?,0)').run(userId);db.prepare('UPDATE newyear_state SET snowflakes=snowflakes+? WHERE user_id=?').run(t.snow,userId);
 return{success:true,earned:t.snow,name:t.name,state:getNewYearState(userId)};
})();}
function openNewYearCase(userId){return db.transaction(()=>{
 const row=db.prepare("SELECT qty FROM newyear_cases WHERE user_id=? AND case_id='ny_case'").get(userId);if(!row||row.qty<1)return{error:'Нет новогодних кейсов'};
 const pool=[
  {id:'ny_snow_100',name:'100 снежинок',rarity:'common',weight:45,type:'snow',amount:100},
  {id:'ny_snow_250',name:'250 снежинок',rarity:'rare',weight:28,type:'snow',amount:250},
  {id:'ny_crystal_100',name:'100 кристаллов',rarity:'rare',weight:15,type:'crystals',amount:100},
  {id:'ny_frost_charm',name:'FROST CHARM',rarity:'epic',weight:9,type:'item'},
  {id:'ny_legend_2027',name:'LEGEND 2027',rarity:'legendary',weight:3,type:'item'}
 ];
 let n=Math.random()*pool.reduce((a,x)=>a+x.weight,0),item=pool[0];for(const x of pool){n-=x.weight;if(n<0){item=x;break;}}
 db.prepare("UPDATE newyear_cases SET qty=qty-1 WHERE user_id=? AND case_id='ny_case'").run(userId);
 if(item.type==='snow'){db.prepare('INSERT OR IGNORE INTO newyear_state(user_id,snowflakes) VALUES(?,0)').run(userId);db.prepare('UPDATE newyear_state SET snowflakes=snowflakes+? WHERE user_id=?').run(item.amount,userId);}
 else if(item.type==='crystals')db.prepare('UPDATE users SET crystals=crystals+? WHERE id=?').run(item.amount,userId);
 else db.prepare('INSERT INTO newyear_items(user_id,item_id,name,rarity) VALUES(?,?,?,?)').run(userId,item.id,item.name,item.rarity);
 return{success:true,item,state:getNewYearState(userId)};
})();}
function addNewYearRun(userId,kills,wave){const date=nyToday();db.prepare(`INSERT INTO newyear_daily_stats(user_id,event_date,matches,kills,best_wave) VALUES(?,?,1,?,?) ON CONFLICT(user_id,event_date) DO UPDATE SET matches=newyear_daily_stats.matches+EXCLUDED.matches,kills=newyear_daily_stats.kills+EXCLUDED.kills,best_wave=GREATEST(newyear_daily_stats.best_wave,EXCLUDED.best_wave)`).run(userId,date,kills,wave);}


const NY_SHOP_ITEMS=[
 {id:'ny_shop_case',name:'Новогодний кейс',price:300,type:'case',amount:1,rarity:'rare'},
 {id:'ny_shop_title',name:'Титул SNOW LEGEND',price:700,type:'item',itemId:'ny_title_snow_legend',rarity:'epic'},
 {id:'ny_shop_skin',name:'Зимний камуфляж',price:500,type:'item',itemId:'ny_skin_winter_camo',rarity:'rare'},
 {id:'ny_shop_2027',name:'Скин NEW YEAR 2027',price:1000,type:'item',itemId:'ny_skin_2027_shop',rarity:'legendary'}
];
function buyNewYearItem(userId,itemId){return db.transaction(()=>{
 if(Date.now()>=Date.UTC(2027,0,2))return{error:'Новогодний магазин закрыт'};
 const item=NY_SHOP_ITEMS.find(x=>x.id===itemId);if(!item)return{error:'Товар не найден'};
 db.prepare('INSERT OR IGNORE INTO newyear_state(user_id,snowflakes) VALUES(?,0)').run(userId);
 const state=db.prepare('SELECT snowflakes FROM newyear_state WHERE user_id=?').get(userId);
 if(!state||state.snowflakes<item.price)return{error:'Недостаточно снежинок'};
 if(item.type==='item'&&db.prepare('SELECT 1 FROM newyear_items WHERE user_id=? AND item_id=?').get(userId,item.itemId))return{error:'Этот предмет уже есть'};
 db.prepare('UPDATE newyear_state SET snowflakes=snowflakes-? WHERE user_id=?').run(item.price,userId);
 if(item.type==='case')db.prepare("INSERT INTO newyear_cases(user_id,case_id,qty) VALUES(?,'ny_case',?) ON CONFLICT(user_id,case_id) DO UPDATE SET qty=qty+excluded.qty").run(userId,item.amount);
 else db.prepare('INSERT INTO newyear_items(user_id,item_id,name,rarity) VALUES(?,?,?,?)').run(userId,item.itemId,item.name,item.rarity);
 return{success:true,item,state:getNewYearState(userId)};
})();}

module.exports={buyNewYearItem, getNewYearState,claimNewYearDay,claimNewYearTask,openNewYearCase,addNewYearRun,ensureEsportsUser,db,getAchievements,registerUser,loginUser,getUserById,setUserRole,createPromo,usePromo,deletePromo,createGoldPromo,listGoldPromos,getGoldPromo,deleteGoldPromo,useGoldPromo,awardBossGold,purchaseWeapon,equipWeapon,buySkin,equipSkin,recordRun,claimPass,getPassCaseCount,openPassCase,unlockEasterEgg,leaderboard,PASS_TIERS,SKINS,getGoldShop,buyGoldShopItem,equipGoldShopItem,sellInventoryDuplicate,openGoldCrate,adminAddShopItem,adminRemoveShopItem,adminSetShopPrice,saveProfile,setVerifiedByCreator};
