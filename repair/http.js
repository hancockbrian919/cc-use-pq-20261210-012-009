import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { calendar, dayDetails } from '../inspection/calendar.js';
import { exportCalendar } from '../inspection/workload-export.js';
import { maintenance } from '../inspection/maintenance.js';
import { reviewEvidence, reviewPage, reviewQueueView } from '../inspection/review.js';
import { Denied, need } from './rules.js';
import { openBook } from './storage.js';
import { caseDetails, catalogs, download, events, fieldHistory, manifest, patrol, town } from './views.js';

const front = /^\/(?:field\/[AB]1|town|audit|case|coordination|calendar|review|period|recheck)?$/;
const script = /^\/chunks\/[a-zA-Z0-9_-]+\.js$/;

function send(res, data, status = 200, type = 'application/json', extra = {}) {
  res.writeHead(status, { 'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff', ...extra });
  res.end(type === 'application/json' ? JSON.stringify(data) : data);
}

async function input(req) {
  need(/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? ''), 'media', '需要 JSON 办理内容', 415);
  const buffers = [];
  let length = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    length += chunk.length;
    if (length > 20000) {
      req.resume();
      throw new Denied('length', '办理内容超限', 413);
    }
    buffers.push(chunk);
  }
  let raw;
  try { raw = JSON.parse(Buffer.concat(buffers).toString()); }
  catch { throw new Denied('json', '办理内容无法读取', 400); }
  need(raw && typeof raw === 'object' && !Array.isArray(raw), 'json', '需要办理对象', 400);
  return raw;
}
function number(query, id) {
  if (!query.has(id)) return undefined;
  return /^\d+$/.test(query.get(id)) ? Number(query.get(id)) : NaN;
}
function fieldResponse(state, req, res, id, day) {
  const data = patrol(state, id, day);
  const tag = '"patrol-' + id + '-' + data.day + '-' + data.revision + '"';
  if (req.headers['if-none-match'] === tag) {
    res.writeHead(304, { ETag: tag, 'Cache-Control': 'no-cache' });
    return res.end();
  }
  return send(res, data, 200, 'application/json', { ETag: tag, 'Cache-Control': 'no-cache' });
}
function query(book, req, res, path, params) {
  const state = book.current();
  const id = params.get('id');
  const field = /^\/api\/field\/([AB]1)$/.exec(path);
  if (field) return fieldResponse(state, req, res, field[1], number(params, 'day'));
  if (path === '/api/calendar' || path === '/api/calendar-day' || path === '/api/calendar.csv') {
    const options = { actor:params.get('actor'),reach:params.get('reach'),day:number(params,'day'),
      month:number(params,'month'),version:number(params,'version') };
    if (path.endsWith('.csv')) return send(res,exportCalendar(calendar(state,options)),200,'text/csv',
      { 'Content-Disposition':'attachment; filename=patrol-calendar.csv' });
    return send(res,path.endsWith('-day') ? dayDetails(state,options) : calendar(state,options));
  }
  if (path === '/api/coordination') return send(res, maintenance(state));
  if (path === '/api/town') return send(res, town(state, number(params,'day')));
  if (path === '/api/case') return send(res, caseDetails(state, id));
  if (path === '/api/books') return send(res, { revision: state.revision, day: state.day, books: catalogs(state) });
  if (path === '/api/book') return send(res, manifest(state,id));
  if (path === '/api/frozen-evidence') return send(res, manifest(state,id,true));
  if (path === '/api/book.csv') return send(res, download(state,id), 200, 'text/csv',
    { 'Content-Disposition': 'attachment; filename="inspection-book.csv"' });
  if (path === '/api/field-history') return send(res, fieldHistory(state, {
    actor:params.get('actor'), reach:params.get('reach'), version:number(params,'version'),
  }));
  if (path === '/api/events') return send(res, events(state, {
    version: number(params,'version'), after: number(params,'after'), take: number(params,'take'), reach: params.get('reach'),
  }));
  if (path === '/api/review' || path === '/api/period') return send(res, reviewPage(state, {
    month: number(params,'month'), system: params.get('system'), village: params.get('village'), reach: params.get('reach'),
  }));
  if (path === '/api/review-evidence' || path === '/api/period-evidence') return send(res, reviewEvidence(state, {
    month: number(params,'month'), system: params.get('system'), village: params.get('village'),
    reach: params.get('reach'), after: number(params,'after'), take: number(params,'take'),
  }));
  if (path === '/api/review-queue') return send(res, reviewQueueView(state, {
    month: number(params,'month'), system: params.get('system'), village: params.get('village'), reach: params.get('reach'),
  }));
  throw new Denied('path', '未找到该入口', 404);
}

async function route(book, folder, req, res) {
  const { pathname, searchParams } = new URL(req.url, 'http://127.0.0.1');
  if (req.method === 'POST' && pathname === '/api/work') {
    const data = book.write(req.headers['x-visit-request'], await input(req));
    return send(res, data.body, data.repeated ? 200 : 201);
  }
  need(req.method === 'GET', 'method', '此入口不支持该动作', 405);
  if (pathname.startsWith('/api/')) return query(book, req, res, pathname, searchParams);
  if (script.test(pathname)) return send(res, await readFile(join(folder, pathname)), 200, 'text/javascript',
    { 'Cache-Control': 'public, max-age=31536000, immutable' });
  if (pathname === '/field.css') return send(res, await readFile(join(folder,'field.css')), 200, 'text/css');
  need(front.test(pathname), 'path', '未找到养护工作页', 404);
  return send(res, await readFile(join(folder,'index.html')), 200, 'text/html');
}

export function start(folder, path = ':memory:') {
  const book = openBook(path);
  const server = createServer(async (req,res) => {
    try { await route(book, folder, req, res); }
    catch (error) {
      if (res.destroyed) return;
      const known = error instanceof Denied;
      const missing = error.code === 'ENOENT';
      if (!known && !missing) console.error(error);
      send(res, { code: known ? error.code : missing ? 'build' : 'internal',
        message: known ? error.message : missing ? '先构建工作台页面' : '办理暂不可用',
        facts: known ? error.facts : undefined }, known ? error.status : missing ? 404 : 500);
    }
  });
  server.on('close', () => book.close());
  return server;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const file = resolve(process.env.CANAL_BOOK || 'var/canals.db');
  mkdirSync(dirname(file), { recursive: true });
  const server = start(resolve(process.env.CANAL_WEB || 'dist/split'), file);
  server.listen(Number(process.env.PORT || 4179), '127.0.0.1', () => {
    console.log('田渠管护核验台 http://127.0.0.1:' + server.address().port);
  });
}
