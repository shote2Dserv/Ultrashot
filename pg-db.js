'use strict';
// Compatibility bridge: preserves the existing synchronous better-sqlite3-style API
// while PostgreSQL work runs in a dedicated worker thread. This keeps game logic intact.
const path = require('node:path');
const { Worker, MessageChannel, receiveMessageOnPort } = require('node:worker_threads');

const { port1, port2 } = new MessageChannel();
const worker = new Worker(path.join(__dirname, 'pg-worker.js'), {
  workerData: { port: port2 }, transferList: [port2]
});
worker.on('error', error => console.error('[PG worker]', error));
worker.on('exit', code => { if (code !== 0) console.error('[PG worker] exited:', code); });
let nextId = 1;
let transactionDepth = 0;
let workerExited = false;
let workerExitCode = null;
worker.on('exit', code => { workerExited = true; workerExitCode = code; });

function rpc(action, sql, params) {
  if (workerExited) {
    throw new Error(`PostgreSQL worker завершился (код ${workerExitCode}). Перезапусти сервер Render.`);
  }
  const id = nextId++;
  port1.postMessage({ id, action, sql, params });
  const startedAt = Date.now();
  const waitCell = new Int32Array(new SharedArrayBuffer(4));
  const timeoutMs = 45000;

  for (;;) {
    const packet = receiveMessageOnPort(port1);
    if (packet) {
      const data = packet.message;
      // Служебные сообщения о готовности/ошибке первичного подключения.
      // Ошибка конкретного запроса придёт отдельно с его собственным id.
      if (data.id === 0) continue;
      if (data.id === id) {
        if (!data.ok) {
          const error = new Error(data.error || 'PostgreSQL query failed');
          error.code = data.code;
          throw error;
        }
        return data;
      }
    }
    if (workerExited) {
      throw new Error(`PostgreSQL worker неожиданно завершился (код ${workerExitCode}).`);
    }
    if (Date.now() - startedAt > timeoutMs) {
      throw new Error(`Тайм-аут PostgreSQL: действие «${action}» не ответило за ${timeoutMs / 1000} секунд.`);
    }
    // Worker работает отдельно и может завершить запрос, пока основной поток ждёт.
    Atomics.wait(waitCell, 0, 0, 10);
  }
}

function replaceQuestionMarks(sql) {
  let out = '', index = 0, quote = null;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (quote) {
      out += ch;
      if (ch === quote && sql[i + 1] === quote) out += sql[++i];
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') { quote = ch; out += ch; continue; }
    if (ch === '?') out += '$' + (++index);
    else out += ch;
  }
  return out;
}

function translate(sql, params = []) {
  let text = String(sql).trim();
  const ignore = /^INSERT\s+OR\s+IGNORE\s+/i.test(text);
  text = text.replace(/^INSERT\s+OR\s+IGNORE\s+/i, 'INSERT ');
  text = text.replace(/INTEGER\s+PRIMARY\s+KEY\s+AUTOINCREMENT/gi, 'BIGSERIAL PRIMARY KEY');
  text = text.replace(/\bAUTOINCREMENT\b/gi, '');
  text = text.replace(/strftime\s*\(\s*'%s'\s*,\s*'now'\s*\)/gi, "FLOOR(EXTRACT(EPOCH FROM NOW()))::BIGINT");
  text = text.replace(/\bMAX\s*\(\s*([^(),]+)\s*,\s*([^()]+)\)/gi, 'GREATEST($1,$2)');
  text = text.replace(/\b([\w.]+)\s*=\s*(\?)\s+COLLATE\s+NOCASE/gi, 'LOWER($1)=LOWER(?)');
  text = text.replace(/\bORDER\s+BY\s+([\w.]+)\s+COLLATE\s+NOCASE/gi, 'ORDER BY LOWER($1)');
  text = text.replace(/\bCOLLATE\s+NOCASE\b/gi, '');
  text = replaceQuestionMarks(text);
  if (ignore && !/\bON\s+CONFLICT\b/i.test(text)) text += ' ON CONFLICT DO NOTHING';
  // Preserve better-sqlite3's lastInsertRowid behavior for tables with serial id columns.
  const match = text.match(/^INSERT\s+INTO\s+([a-z_][\w]*)/i);
  const serialTables = new Set(['users','nuac_bans','nuac_checks','nuac_audit','nuac_flags','raid_sessions','shop_purchases','esports_teams','esports_matches','esports_seasons','esports_tournaments','duel_matches']);
  if (match && serialTables.has(match[1].toLowerCase()) && !/\bRETURNING\b/i.test(text)) text += ' RETURNING id';
  return text;
}

const db = {
  prepare(sql) {
    const original = String(sql);
    return {
      get(...params) {
        if (/^\s*PRAGMA\s+table_info\s*\(/i.test(original)) {
          const table = original.match(/table_info\s*\(\s*['"]?([\w]+)['"]?\s*\)/i)[1];
          return rpc('query', 'SELECT column_name AS name FROM information_schema.columns WHERE table_schema=current_schema() AND table_name=$1 ORDER BY ordinal_position', [table]).rows;
        }
        return rpc('query', translate(original, params), params).rows[0];
      },
      all(...params) {
        if (/^\s*PRAGMA\s+table_info\s*\(/i.test(original)) {
          const table = original.match(/table_info\s*\(\s*['"]?([\w]+)['"]?\s*\)/i)[1];
          return rpc('query', 'SELECT column_name AS name FROM information_schema.columns WHERE table_schema=current_schema() AND table_name=$1 ORDER BY ordinal_position', [table]).rows;
        }
        return rpc('query', translate(original, params), params).rows;
      },
      run(...params) {
        const result = rpc('query', translate(original, params), params);
        return { changes: result.rowCount || 0, lastInsertRowid: result.rows?.[0]?.id ?? 0 };
      }
    };
  },
  exec(sql) {
    // pg accepts multiple SQL statements in one simple-query request.
    let text = String(sql)
      .replace(/INTEGER\s+PRIMARY\s+KEY\s+AUTOINCREMENT/gi, 'BIGSERIAL PRIMARY KEY')
      .replace(/\bAUTOINCREMENT\b/gi, '')
      .replace(/strftime\s*\(\s*'%s'\s*,\s*'now'\s*\)/gi, "FLOOR(EXTRACT(EPOCH FROM NOW()))::BIGINT");
    return rpc('exec', text);
  },
  pragma() { return undefined; },
  snapshot() {
    const tables = this.prepare("SELECT table_name FROM information_schema.tables WHERE table_schema=current_schema() AND table_type='BASE TABLE' ORDER BY table_name").all();
    const data = {};
    for (const item of tables) {
      const name = item.table_name;
      if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name)) continue;
      data[name] = this.prepare(`SELECT * FROM \"${name}\"`).all();
    }
    return { format: 'neon-ultra-postgres-json-v1', createdAt: new Date().toISOString(), tables: data };
  },
  transaction(fn) {
    return (...args) => {
      const outer = transactionDepth === 0;
      if (outer) rpc('begin');
      transactionDepth++;
      try {
        const value = fn(...args);
        transactionDepth--;
        if (outer) rpc('commit');
        return value;
      } catch (error) {
        transactionDepth--;
        if (outer) { try { rpc('rollback'); } catch (_) {} }
        throw error;
      }
    };
  },
  close() { rpc('close'); worker.terminate(); }
};

module.exports = db;
