'use strict';
const { parentPort, workerData } = require('node:worker_threads');
const { Client, types } = require('pg');
types.setTypeParser(20, value => Number(value)); // int8/COUNT -> JS number

const port = workerData.port;
let client = null;
let connecting = null;
let closing = false;

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function isConnectionError(error) {
  const code = String(error?.code || '');
  const message = String(error?.message || '').toLowerCase();
  return code.startsWith('08') ||
    ['ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EPIPE', '57P01', '57P02', '57P03'].includes(code) ||
    message.includes('connection terminated') ||
    message.includes('connection closed') ||
    message.includes('socket hang up');
}

async function ensureConnected() {
  if (closing) throw new Error('PostgreSQL worker is shutting down');
  if (client) return client;
  if (connecting) return connecting;

  connecting = (async () => {
    if (!process.env.DATABASE_URL) {
      throw new Error('DATABASE_URL не задан в переменных окружения Render');
    }

    let lastError;
    for (let attempt = 1; attempt <= 4; attempt++) {
      if (closing) throw new Error('PostgreSQL worker is shutting down');
      const candidate = new Client({
        connectionString: process.env.DATABASE_URL,
        // Сохраняем совместимость с текущей конфигурацией Neon/Render.
        ssl: process.env.PGSSLMODE === 'disable' ? false : { rejectUnauthorized: false },
        keepAlive: true,
        keepAliveInitialDelayMillis: 10000,
        connectionTimeoutMillis: 15000,
        query_timeout: 30000,
        statement_timeout: 30000
      });

      candidate.on('error', error => {
        console.error('[PG worker] Потеряно соединение с Neon:', error.message);
        if (client === candidate) client = null;
      });

      try {
        await candidate.connect();
        if (closing) {
          await candidate.end().catch(() => {});
          throw new Error('PostgreSQL worker is shutting down');
        }
        client = candidate;
        console.log(`[PG worker] Подключение к Neon установлено (попытка ${attempt})`);
        return candidate;
      } catch (error) {
        lastError = error;
        console.error(`[PG worker] Не удалось подключиться к Neon (${attempt}/4):`, error.message);
        await candidate.end().catch(() => {});
        if (attempt < 4) await sleep(1000 * attempt);
      }
    }
    throw lastError || new Error('Не удалось подключиться к Neon');
  })();

  try {
    return await connecting;
  } finally {
    connecting = null;
  }
}

// Начинаем подключение сразу, но запросы также умеют инициировать повторное подключение.
ensureConnected()
  .then(() => port.postMessage({ id: 0, ok: true, ready: true }))
  .catch(error => {
    console.error('[PG worker] Первичное подключение не удалось:', error.message);
    port.postMessage({ id: 0, ok: false, error: error.message });
  });

port.on('message', async message => {
  const { id, action, sql, params } = message;
  try {
    const activeClient = await ensureConnected();

    if (action === 'begin') {
      await activeClient.query('BEGIN');
    } else if (action === 'commit') {
      await activeClient.query('COMMIT');
    } else if (action === 'rollback') {
      await activeClient.query('ROLLBACK');
    } else if (action === 'query') {
      const result = await activeClient.query(sql, params || []);
      port.postMessage({ id, ok: true, rows: result.rows, rowCount: result.rowCount });
      return;
    } else if (action === 'exec') {
      if (sql && sql.trim()) await activeClient.query(sql);
    } else if (action === 'close') {
      closing = true;
      client = null;
      await activeClient.end();
    }

    port.postMessage({ id, ok: true, rows: [], rowCount: 0 });
    if (action === 'close') process.exit(0);
  } catch (error) {
    if (isConnectionError(error)) {
      console.error('[PG worker] Соединение оборвалось; следующее действие попробует подключиться заново.');
      if (client) {
        const oldClient = client;
        client = null;
        oldClient.end().catch(() => {});
      }
    }
    port.postMessage({ id, ok: false, error: error.message, code: error.code });
  }
});
