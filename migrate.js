'use strict';
// One-time, non-destructive SQLite -> Neon PostgreSQL import.
// Usage: DATABASE_URL="..." node migrate.js ./game.db
const path = require('node:path');
const Database = require('better-sqlite3');
const { Client } = require('pg');

function quoteIdent(value) {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(value)) throw new Error('Недопустимое имя таблицы/поля: ' + value);
  return '"' + value + '"';
}
function pgDDL(sql) {
  let out = String(sql)
    .replace(/`/g, '"')
    .replace(/INTEGER\s+PRIMARY\s+KEY\s+AUTOINCREMENT/gi, 'BIGSERIAL PRIMARY KEY')
    .replace(/\bAUTOINCREMENT\b/gi, '')
    .replace(/strftime\s*\(\s*'%s'\s*,\s*'now'\s*\)/gi, "FLOOR(EXTRACT(EPOCH FROM NOW()))::BIGINT")
    .replace(/\bREAL\b/gi, 'DOUBLE PRECISION')
    .replace(/\bBLOB\b/gi, 'BYTEA')
    .replace(/\bCOLLATE\s+NOCASE\b/gi, '')
    .replace(/\s+WITHOUT\s+ROWID\s*$/i, '');
  out = out.replace(/^CREATE\s+TABLE\s+(?!IF\s+NOT\s+EXISTS)/i, 'CREATE TABLE IF NOT EXISTS ');
  out = out.replace(/^CREATE\s+(UNIQUE\s+)?INDEX\s+(?!IF\s+NOT\s+EXISTS)/i, (_, unique='') => 'CREATE ' + unique + 'INDEX IF NOT EXISTS ');
  return out;
}

function dependencyOrder(sqlite, tables) {
  const set = new Set(tables);
  const deps = new Map(tables.map(t => [t, new Set()]));
  for (const table of tables) {
    const refs = sqlite.prepare(`PRAGMA foreign_key_list(${quoteIdent(table)})`).all();
    for (const ref of refs) if (set.has(ref.table) && ref.table !== table) deps.get(table).add(ref.table);
  }
  const ordered = [];
  const remaining = new Set(tables);
  while (remaining.size) {
    const ready = [...remaining].filter(t => [...deps.get(t)].every(d => !remaining.has(d)));
    if (!ready.length) { ordered.push(...remaining); break; }
    for (const table of ready) { ordered.push(table); remaining.delete(table); }
  }
  return ordered;
}

async function main() {
  const sourcePath = path.resolve(process.argv[2] || path.join(__dirname, 'game.db'));
  if (!process.env.DATABASE_URL) throw new Error('Не задан DATABASE_URL');
  const sqlite = new Database(sourcePath, { readonly: true, fileMustExist: true });
  const pg = new Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 20000 });
  await pg.connect();
  try {
    const tableRows = sqlite.prepare("SELECT name, sql FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND sql IS NOT NULL ORDER BY name").all();
    const tables = tableRows.map(x => x.name);
    if (!tables.length) throw new Error('В SQLite-файле не найдены таблицы приложения');

    // Refuse to overwrite any existing live data in Neon.
    const existing = await pg.query("SELECT table_name FROM information_schema.tables WHERE table_schema=current_schema() AND table_type='BASE TABLE'");
    for (const row of existing.rows) {
      if (!tables.includes(row.table_name)) continue;
      const count = await pg.query(`SELECT COUNT(*)::bigint AS n FROM ${quoteIdent(row.table_name)}`);
      if (Number(count.rows[0].n) > 0) throw new Error(`В Neon таблица ${row.table_name} уже содержит данные. Импорт остановлен без изменений.`);
    }

    await pg.query('BEGIN');
    try {
      for (const row of tableRows) await pg.query(pgDDL(row.sql));
      const indexes = sqlite.prepare("SELECT sql FROM sqlite_master WHERE type='index' AND sql IS NOT NULL ORDER BY name").all();
      for (const row of indexes) await pg.query(pgDDL(row.sql));

      const ordered = dependencyOrder(sqlite, tables);
      let totalRows = 0;
      for (const table of ordered) {
        const columns = sqlite.prepare(`PRAGMA table_info(${quoteIdent(table)})`).all().map(c => c.name);
        if (!columns.length) continue;
        const rows = sqlite.prepare(`SELECT * FROM ${quoteIdent(table)}`).all();
        if (!rows.length) continue;
        const colSql = columns.map(quoteIdent).join(',');
        const placeholders = columns.map((_, i) => '$' + (i + 1)).join(',');
        const insert = `INSERT INTO ${quoteIdent(table)} (${colSql}) VALUES (${placeholders}) ON CONFLICT DO NOTHING`;
        for (const row of rows) await pg.query(insert, columns.map(c => row[c]));
        totalRows += rows.length;
        console.log(`Импорт: ${table} — ${rows.length} строк`);
      }

      // Reset serial sequences to the imported maximum ID.
      for (const table of tables) {
        const cols = sqlite.prepare(`PRAGMA table_info(${quoteIdent(table)})`).all();
        if (!cols.some(c => c.name === 'id')) continue;
        const serial = await pg.query('SELECT pg_get_serial_sequence($1, $2) AS seq', [table, 'id']);
        const sequence = serial.rows[0]?.seq;
        if (!sequence) continue;
        const max = await pg.query(`SELECT MAX(id) AS max_id FROM ${quoteIdent(table)}`);
        if (max.rows[0].max_id !== null) {
          await pg.query('SELECT setval($1, $2, true)', [sequence, Number(max.rows[0].max_id)]);
        }
      }
      await pg.query('COMMIT');
      console.log(`Готово: перенесено ${totalRows} строк из ${tables.length} таблиц.`);
    } catch (error) {
      await pg.query('ROLLBACK');
      throw error;
    }
  } finally {
    sqlite.close();
    await pg.end();
  }
}

main().catch(error => { console.error('ОШИБКА МИГРАЦИИ:', error.message); process.exitCode = 1; });
