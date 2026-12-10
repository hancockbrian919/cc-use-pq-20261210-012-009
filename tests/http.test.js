import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp,readFile,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { start } from '../repair/http.js';
import { build } from '../bench/build.js';
import { groups,layout } from '../bench/capture.js';

async function app(steps) {
  const folder = await mkdtemp(join(tmpdir(),'canal-http-'));
  const server = start(join(folder,'split')).listen(0,'127.0.0.1');
  await once(server,'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  const raw = (name, options) => fetch(origin + name,options);
  const get = async (name,options) => {
    const response = await raw('/api/' + name,options);
    return { code:response.status, body:await response.json(), headers:response.headers };
  };
  const write = (id,body,parsed = true) => get('work',{ method:'POST',
    headers:{ 'Content-Type':'application/json','X-Visit-Request':id },
    body:parsed ? JSON.stringify(body) : body });
  try { await steps({ folder, raw, get, write }); }
  finally {
    const closed = once(server,'close');
    server.close();
    await closed;
    await rm(folder,{ recursive:true,force:true });
  }
}
const report = { action:'observe',actor:'A1',level:'daily',reach:'D01',finding:'gate',reading:0,day:0,
  revision:0,evidence:'井边主闸故障',note:'首报' };
const sample = { action:'sample',actor:'C1',depth:1,day:0,revision:1,note:'现场抽查' };

test('村级请求有按日期与版号的条件读取，拒绝请求不切换版本',async () => app(async ({ get,raw,write }) => {
  const first = await get('field/A1');
  assert.equal(first.code,200);
  assert.equal(first.headers.get('etag'),'"patrol-A1-0-0"');
  const old = { headers:{ 'If-None-Match':first.headers.get('etag') } };
  const unchanged = await raw('/api/field/A1',old);
  assert.equal(unchanged.status,304);
  assert.equal(await unchanged.text(),'');
  assert.equal(first.body.rows.length,4);
  assert.ok(first.body.work.length === 0);
  const current = await write('first-visit',report);
  assert.equal(current.code,201);
  assert.equal(current.body.case,'C0001');
  const newer = await get('field/A1',old);
  assert.equal(newer.code,200);
  assert.equal(newer.headers.get('etag'),'"patrol-A1-0-1"');
  assert.equal(newer.body.rows[1].blockers[0],'东埂主闸');
  const future = await get('field/A1?day=1');
  assert.equal(future.headers.get('etag'),'"patrol-A1-1-1"');
  assert.equal(future.body.rows[0].current,null);
  const rejected = await write('second-visit',{ ...report,revision:1,reach:'D02',finding:'clear',reading:22 });
  assert.equal(rejected.code,409);
  assert.equal(rejected.body.code,'water');
  assert.equal(rejected.body.facts.blockers[0].id,'C0001');
  assert.equal((await get('field/A1')).body.revision,1);
  const west = await get('field/B1');
  assert.equal(west.body.totals.interrupted,0);
  assert.equal(west.body.agenda.toVisit.length,4);
  assert.equal((await get('field/A1?day=abc')).code,422);
}));

test('并发修订只有一个成功，重放原回执而不重复创建案卷',async () => app(async ({ get, write }) => {
  const candidates = [report,{ ...report, reach:'D02' }];
  const keys = ['competing-1','competing-2'];
  const results = await Promise.all(candidates.map((data,i) => write(keys[i],data)));
  assert.deepEqual(results.map(row => row.code).toSorted(),[201,409]);
  const accepted = results.findIndex(row => row.code === 201);
  const rejected = results[1-accepted];
  assert.equal(rejected.body.code,'stale');
  assert.equal(rejected.body.facts.revision,1);
  const replay = await write(keys[accepted],candidates[accepted]);
  assert.equal(replay.code,200);
  assert.deepEqual(replay.body,results[accepted].body);
  const altered = await write(keys[accepted],{ ...candidates[accepted],note:'修改后再次上传' });
  assert.equal(altered.code,409);
  assert.equal(altered.body.code,'reuse');
  const town = await get('town');
  assert.equal(town.body.revision,1);
  assert.equal(town.body.cases.length,1);
  assert.equal(town.body.cases[0].reach,candidates[accepted].reach);
  assert.equal((await get('case?id=C0001')).body.events.length,1);
}));

test('抽查摘要和按需证据各自指向同一个冻结时点',async () => app(async ({ write,get,raw }) => {
  await write('visit-east-1',report);
  assert.equal((await write('initial-book',sample)).code,201);
  const first = (await get('book?id=S001')).body;
  assert.equal(first.population.length,8);
  assert.equal(first.sample.length,2);
  assert.equal(first.details,undefined);
  const later = await write('later-report',{ ...report,revision:2,evidence:'第二次上报' });
  assert.equal(later.body.revision,3);
  const evidence = await get('frozen-evidence?id=S001');
  assert.equal(evidence.body.checksum,first.checksum);
  assert.equal(evidence.body.details[0].blocked[0].evidence,'井边主闸故障');
  const pin = await get('events?reach=D01&version=1');
  assert.equal(pin.body.page.length,1);
  assert.equal(pin.body.page[0].evidence,'井边主闸故障');
  const now = await get('events?reach=D01');
  assert.equal(now.body.page.length,2);
  const file = await raw('/api/book.csv?id=S001');
  assert.match(file.headers.get('content-disposition'),/inspection-book.csv/);
  const text = await file.text();
  assert.match(text,/S001/);
  assert.doesNotMatch(text,/第二次上报/);
  const denial = await get('field-history?actor=B1&reach=D01');
  assert.equal(denial.code,403);
  assert.equal((await get('coordination')).body.villages[0].constrained,4);
}));

test('非法媒体、格式、大小和方法不会创建证据',async () => app(async ({ write,raw,get }) => {
  const media = await raw('/api/work',{ method:'POST',body:'{}' });
  assert.equal(media.status,415);
  for (const value of ['[]','null','[']) {
    const invalid = await write('good-after-bad',value,false);
    assert.equal(invalid.code,400);
    assert.equal(invalid.body.code,'json');
  }
  const big = await write('good-after-bad',{ note:'文'.repeat(21000) });
  assert.equal(big.code,413);
  const bad = await get('case?id=C0001');
  assert.equal(bad.code,404);
  assert.equal((await raw('/api/books',{ method:'DELETE' })).status,405);
  assert.equal((await get('events')).body.page.length,0);
  assert.equal((await write('good-after-bad',report)).code,201);
}));

test('发布清单以内容哈希缓存脚本，证据与渠系图按需获取',async () => app(async ({ folder,raw }) => {
  const { split,single } = await build(folder);
  assert.equal(single.chunks.length,1);
  const core = split.chunks.find(row => row.entry);
  const audit = split.chunks.find(row => row.modules.includes('portal/audit.js'));
  const evidence = split.chunks.find(row => row.modules.includes('portal/book-evidence.js'));
  const canvas = split.chunks.find(row => row.modules.includes('portal/network.js'));
  assert.equal(core.file,split.entry);
  assert.ok(!core.static.includes(audit.file));
  assert.ok(!core.static.includes(canvas.file));
  assert.ok(audit.lazy.includes(evidence.file));
  assert.ok(core.lazy.includes(audit.file));
  assert.ok(core.bytes < single.chunks[0].bytes*.65);
  assert.ok(core.brotli < core.bytes);
  const page = await raw('/field/A1');
  assert.equal(page.status,200);
  assert.match(page.headers.get('content-type'),/^text\/html/);
  const html = await page.text();
  assert.ok(html.includes(core.file));
  assert.ok(!html.includes(evidence.file));
  const script = await raw(core.file);
  assert.equal(script.status,200);
  assert.match(script.headers.get('cache-control'),/immutable/);
  assert.equal(await script.text(),await readFile(join(folder,'split',core.file),'utf8'));
  assert.equal((await raw('/field.css')).status,200);
  assert.equal((await raw('/unknown')).status,404);
}));

test('浏览器脚本、接口、缓存和布局窗口的单位可区分',() => {
  assert.equal(layout([]),0);
  assert.equal(layout([{ at:0,value:.13 },{ at:450,value:.12 },{ at:2200,value:.14 }]),.25);
  const observed = groups([
    { path:'/chunks/first.js',body:100,transfer:140 },{ path:'/chunks/extra.js',body:80,transfer:0 },
    { path:'/api/field/A1',body:310,transfer:450 },{ path:'/api/field/A1',body:0,transfer:200 },
    { path:'/field.css',body:140,transfer:180 },
  ]);
  assert.equal(observed.script.body,180);
  assert.equal(observed.script.wire,140);
  assert.equal(observed.api.body,310);
  assert.equal(observed.api.wire,650);
  assert.equal(observed.api.values.length,2);
  assert.equal(observed.other.wire,180);
});
