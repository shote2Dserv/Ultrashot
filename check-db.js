'use strict';
const { Client } = require('pg');
(async () => {
  if (!process.env.DATABASE_URL) throw new Error('Не задан DATABASE_URL');
  const client = new Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 15000 });
  await client.connect();
  try {
    const r = await client.query("SELECT table_name FROM information_schema.tables WHERE table_schema=current_schema() AND table_type='BASE TABLE' ORDER BY table_name");
    console.log('Подключение к PostgreSQL: OK');
    console.log('Таблиц найдено:', r.rowCount);
    for (const row of r.rows) {
      if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(row.table_name)) continue;
      const count = await client.query(`SELECT COUNT(*)::bigint AS n FROM \"${row.table_name}\"`);
      console.log(`${row.table_name}: ${count.rows[0].n}`);
    }
  } finally { await client.end(); }
})().catch(error => { console.error('Проверка БД не пройдена:', error.message); process.exitCode = 1; });
