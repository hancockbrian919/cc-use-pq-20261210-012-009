import { DatabaseSync } from 'node:sqlite';
import { apply, blank } from './work.js';
import { need, requestId } from './rules.js';

function normalized(value) {
  if (Array.isArray(value)) return value.map(normalized);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().map(name => [name, normalized(value[name])]));
}

export function openBook(path) {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA busy_timeout=3000;
    CREATE TABLE IF NOT EXISTS workbook (id INTEGER PRIMARY KEY CHECK(id=1), state TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS receipts (ref TEXT PRIMARY KEY, payload TEXT NOT NULL, result TEXT NOT NULL);
  `);
  db.prepare('INSERT OR IGNORE INTO workbook VALUES (1,?)').run(JSON.stringify(blank()));
  const read = db.prepare('SELECT state FROM workbook WHERE id=1');
  const set = db.prepare('UPDATE workbook SET state=? WHERE id=1');
  const find = db.prepare('SELECT payload,result FROM receipts WHERE ref=?');
  const append = db.prepare('INSERT INTO receipts VALUES (?,?,?)');
  const current = () => JSON.parse(read.get().state);
  return {
    current,
    write(id, raw) {
      requestId(id);
      const request = JSON.stringify(normalized(raw));
      db.exec('BEGIN IMMEDIATE');
      try {
        const known = find.get(id);
        if (known) {
          need(known.payload === request, 'reuse', '原请求编号已用于另一笔办理', 409);
          db.exec('COMMIT');
          return { repeated: true, body: JSON.parse(known.result) };
        }
        const { state, receipt } = apply(current(), raw);
        set.run(JSON.stringify(state));
        append.run(id, request, JSON.stringify(receipt));
        db.exec('COMMIT');
        return { repeated: false, body: receipt };
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    close: () => db.close(),
  };
}
