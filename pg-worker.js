'use strict';
const { parentPort, workerData } = require('node:worker_threads');
const { Client, types } = require('pg');
types.setTypeParser(20, value => Number(value)); // int8/COUNT -> JS number

const client = new Client({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.PGSSLMODE === 'disable' ? false : { rejectUnauthorized: false },
  keepAlive: true,
  connectionTimeoutMillis: 15000,
  query_timeout: 30000
});

const readyPromise = (async () => {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL не задан в переменных окружения Render');
  await client.connect();
  workerData.port.postMessage({ id: 0, ok: true, ready: true });
})();
readyPromise.catch(error => {
  workerData.port.postMessage({ id: 0, ok: false, error: error.message });
});

workerData.port.on('message', async message => {
  const { id, action, sql, params } = message;
  try {
    await readyPromise;
    if (action === 'begin') await client.query('BEGIN');
    else if (action === 'commit') await client.query('COMMIT');
    else if (action === 'rollback') await client.query('ROLLBACK');
    else if (action === 'query') {
      const result = await client.query(sql, params || []);
      workerData.port.postMessage({ id, ok: true, rows: result.rows, rowCount: result.rowCount });
      return;
    } else if (action === 'exec') {
      if (sql.trim()) await client.query(sql);
    } else if (action === 'close') {
      await client.end();
    }
    workerData.port.postMessage({ id, ok: true, rows: [], rowCount: 0 });
  } catch (error) {
    workerData.port.postMessage({ id, ok: false, error: error.message, code: error.code });
  }
});
