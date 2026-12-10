import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { apply, blank } from '../repair/work.js';
import {
  monthWindow, reviewEvidence, reviewPage, reviewQueueView, systemCatalog,
} from '../inspection/review.js';
import { start } from '../repair/http.js';

function step(state, raw) {
  return apply(state, { note: '测试办理说明', ...raw, revision: state.revision }).state;
}

// 前月发起、本月两次实修、一次复验退回、末次复验才放行；第 50 日登记 D02 首结论。
function baseReviewed() {
  let state = blank();
  const w = raw => { state = step(state, raw); };
  w({ action: 'observe', actor: 'A1', level: 'daily', reach: 'D01', finding: 'gate', reading: 0,
    day: 24, evidence: '东埂主闸闸杆卡死，上游堵断' });
  w({ action: 'observe', actor: 'A1', level: 'daily', reach: 'D02', finding: 'restricted', reading: 0,
    day: 25, evidence: '北田斗渠断水' });
  w({ action: 'assign', actor: 'T1', id: 'C0001', person: 'A1', deadline: 46, day: 31,
    note: '镇岗派工' });
  w({ action: 'repair', actor: 'A1', id: 'C0001', reading: 14, day: 38, evidence: '首次实修仍卡涩' });
  w({ action: 'verify', actor: 'T1', id: 'C0001', pass: false, reading: 4, day: 41,
    evidence: '复验退回：下游未放行' });
  w({ action: 'repair', actor: 'A1', id: 'C0001', reading: 20, day: 44, evidence: '二次实修启闭正常' });
  w({ action: 'verify', actor: 'T1', id: 'C0001', pass: true, reading: 22, day: 47,
    evidence: '复验通过：主闸实际放行' });
  w({ action: 'observe', actor: 'A1', level: 'daily', reach: 'D02', finding: 'clear', reading: 21,
    day: 48, evidence: '北田斗渠复水二十厘米' });
  w({ action: 'review', actor: 'T1', month: 1, reach: 'D02', grade: 'verified', day: 50,
    evidence: '以第47日末次通过复验为放行依据，历时23日，退回不计', note: '首次时段结论' });
  return state;
}

// 在首结论之后补入二次堵案依据，使已核的 1|D02 时段进入重核队列。
function narrative() {
  let state = baseReviewed();
  const w = raw => { state = step(state, raw); };
  w({ action: 'observe', actor: 'A1', level: 'daily', reach: 'D01', finding: 'gate', reading: 0,
    day: 52, evidence: '补入依据：主闸再次卡滞' });
  w({ action: 'observe', actor: 'A1', level: 'daily', reach: 'D02', finding: 'restricted', reading: 2,
    day: 53, evidence: '北田斗渠因 C0002 再次受限' });
  return state;
}

test('复查月按 30 日窗口划分，渠系以渠首闭合下游', () => {
  assert.deepEqual(monthWindow(0), { month: 0, from: 0, until: 29 });
  assert.deepEqual(monthWindow(1), { month: 1, from: 30, until: 59 });
  assert.deepEqual(monthWindow(24), { month: 24, from: 720, until: 730 });
  assert.throws(() => monthWindow(25), { code: 'number' });
  const catalog = systemCatalog();
  assert.deepEqual(catalog.map(s => s.id), ['D01', 'X01']);
  assert.deepEqual(catalog[0].reachIds, ['D01', 'D02', 'D03', 'D04']);
});

test('跨月案卷只认末次复验放行，退回与首次实修不计恢复时长', () => {
  const state = narrative();
  const page = reviewPage(state, { month: 1 });
  assert.equal(page.system, 'D01', '未指定渠系时应按待重核队列落到东埂渠系');
  assert.equal(page.from, 30);
  assert.equal(page.until, 59);
  const d02 = page.rows.find(row => row.reach === 'D02');
  assert.equal(d02.recheck, true);
  assert.equal(d02.queueOrder, 1);
  assert.equal(d02.conclusion.id, 'R0001');
  assert.equal(d02.history.length, 1);
  assert.equal(d02.blockDay, 24, '起堵发生在前月也要带出来');
  assert.equal(d02.releaseDay, null, '补入 C0002 后仍有在堵案卷，窗口终点不应伪报恢复');
  const c0001 = d02.episodes.find(ep => ep.case === 'C0001');
  assert.equal(c0001.openedDay, 24);
  assert.equal(c0001.releaseDay, 47, '本月末次通过复验的第47日才是放行依据');
  assert.equal(c0001.duration, 23, '24 到 47 的跨月持续天数');
  assert.equal(c0001.rejected, 1);
  assert.equal(c0001.attempts, 2);
  assert.equal(c0001.releaseSeq, 7, '放行原据指向末次复验事件版次');
  assert.deepEqual(reviewQueueView(state, { month: 1 }).queue.map(q => q.key), ['1|D02']);
  assert.equal(reviewQueueView(state, { month: 1 }).queue[0].order, 1);

  const evidence = reviewEvidence(state, { month: 1, reach: 'D02' });
  assert.ok(evidence.events.page.every(event => event.day >= 30 && event.day <= 59));
  assert.ok(evidence.events.page.some(event => event.seq === 8 && event.outcome === 'clear'));
  assert.deepEqual(evidence.impact.map(row => row.reach).sort(), ['D01', 'D02', 'D03', 'D04']);
  const ep1 = evidence.episodes.find(ep => ep.case === 'C0001');
  const inspects = ep1.attempts.flatMap(attempt => attempt.inspect ? [attempt.inspect] : []);
  assert.deepEqual(inspects.map(item => [item.pass, item.seq, item.day]),
    [[false, 5, 41], [true, 7, 47]], '退回与放行两次复验原据都要保留');

  const month0 = reviewPage(state, { month: 0, system: 'D01' });
  const d01p0 = month0.rows.find(row => row.reach === 'D01');
  assert.ok(d01p0.episodes.some(ep => ep.case === 'C0001' && ep.openedDay === 24));
  const evidence0 = reviewEvidence(state, { month: 0, reach: 'D01', take: 60 });
  assert.ok(evidence0.events.page.every(event => event.day >= 0 && event.day <= 29));
  assert.ok(evidence0.events.page.some(event => event.seq === 1 && event.day === 24));
  assert.ok(!evidence0.events.page.some(event => event.seq === 7), '第1月的放行事件不得进入第0月证据窗');
});

test('登记新结论后重核销项，旧结论及其采用原据快照保持可回看', () => {
  const reviewed = narrative();
  const state = step(reviewed, { action: 'review', actor: 'T1', month: 1, reach: 'D02',
    grade: 'pending', day: 54, evidence: 'C0002 尚未复验，本窗时长待末次放行后重算', note: '镇岗重核登记' });
  const page = reviewPage(state, { month: 1 });
  const d02 = page.rows.find(row => row.reach === 'D02');
  assert.equal(d02.history.length, 2);
  assert.equal(d02.history[0].id, 'R0001');
  assert.equal(d02.history[1].id, 'R0002');
  assert.equal(d02.history[0].basis.duration, 23);
  assert.equal(d02.history[0].basis.episodes[0].releaseEvidence, '复验通过：主闸实际放行');
  assert.equal(d02.recheck, false);
  assert.deepEqual(reviewQueueView(state, { month: 1 }).queue, []);
  const oldRecord = state.reviews.units['1|D02'].history[0];
  assert.equal(oldRecord.snapshot.duration, 23);
  assert.equal(oldRecord.snapshot.episodes[0].releaseSeq, 7);
  assert.notEqual(oldRecord.fp, state.reviews.units['1|D02'].history[1].fp);
});

test('多个已核时段被同一补入依据影响时，重核次序按登记先后可查', () => {
  let state = baseReviewed();
  state = step(state, { action: 'review', actor: 'T1', month: 1, reach: 'D04', grade: 'verified',
    day: 50, evidence: 'D04 随 C0001 放行恢复', note: 'D04 首次时段结论' });
  // 第 52 日主闸二次堵案同时影响 D02 与 D04。
  state = step(state, { action: 'observe', actor: 'A1', level: 'daily', reach: 'D01', finding: 'gate',
    reading: 0, day: 52, evidence: '主闸再次卡滞，补入现场依据' });
  const queue = reviewQueueView(state, { month: 1 }).queue;
  assert.deepEqual(queue.map(q => q.key), ['1|D02', '1|D04']);
  assert.deepEqual(queue.map(q => q.order), [1, 2]);
  const page = reviewPage(state, { month: 1, system: 'D01' });
  assert.deepEqual(page.queue.filter(q => q.kind === 'recheck').map(q => q.reach), ['D02', 'D04']);
  assert.ok(page.rows.find(r => r.reach === 'D04').recheck);
});

test('未指定月份时落到演练时钟当前复查月，空参数不报错', () => {
  const fresh = reviewPage(blank(), {});
  assert.equal(fresh.month, 0);
  assert.equal(fresh.system, 'D01');
  const seeded = narrative();
  const byEmpty = reviewPage(seeded, { month: '' });
  assert.equal(byEmpty.month, 1, '种子最后现场日为 53，应默认第 1 复查月');
  assert.equal(byEmpty.system, 'D01', '应按待重核队列自动选中东埂渠系');
  assert.equal(byEmpty.rows.find(r => r.reach === 'D02').recheck, true);
  assert.deepEqual(reviewQueueView(seeded, {}).queue.map(q => q.key), ['1|D02']);
  assert.equal(reviewQueueView(seeded, { month: '' }).queue.length, 1);
});

test('时段结论的岗位、月份、渠段和结论值都受公开边界约束', () => {
  assert.throws(() => step(blank(), { action: 'review', actor: 'A1', month: 1, reach: 'D02',
    grade: 'verified', day: 0, evidence: '村岗不能登记镇岗时段结论' }), { code: 'scope', status: 403 });
  assert.throws(() => step(blank(), { action: 'review', actor: 'T1', month: 25, reach: 'D02',
    grade: 'verified', day: 0, evidence: '月份越界' }), { code: 'number' });
  assert.throws(() => step(blank(), { action: 'review', actor: 'T1', month: 1, reach: 'D99',
    grade: 'verified', day: 0, evidence: '渠段不存在' }), { code: 'missing', status: 404 });
  assert.throws(() => step(blank(), { action: 'review', actor: 'T1', month: 1, reach: 'D02',
    grade: 'bogus', day: 0, evidence: '结论值不存在' }), { code: 'missing' });
  assert.throws(() => step(blank(), { action: 'review', actor: 'T1', month: 1, reach: 'D02',
    grade: 'verified', day: 0, evidence: '   ' }), { code: 'memo' });
});

async function app(steps) {
  const folder = await mkdtemp(join(tmpdir(), 'canal-review-http-'));
  const server = start(join(folder, 'split')).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  const get = async name => {
    const response = await fetch(origin + '/api/' + name);
    return { code: response.status, body: await response.json() };
  };
  let requestNo = 0;
  const write = async body => {
    requestNo += 1;
    const response = await fetch(origin + '/api/work', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Visit-Request': 'review-http-' + String(requestNo).padStart(4, '0') },
      body: JSON.stringify(body),
    });
    return { code: response.status, body: await response.json() };
  };
  try { await steps({ get, write, origin }); }
  finally {
    await new Promise(done => server.close(done));
    await rm(folder, { recursive: true, force: true });
  }
}

test('HTTP 复查页与证据接口返回月窗数据并接受镇岗结论', async () => app(async ({ get, write }) => {
  let revision = 0;
  const post = async raw => {
    const result = await write({ note: 'HTTP 复查种子', revision, ...raw });
    assert.equal(result.code, 201, JSON.stringify(result.body));
    revision = result.body.revision;
  };
  await post({ action: 'observe', actor: 'A1', level: 'daily', reach: 'D01', finding: 'gate', reading: 0, day: 24, evidence: '主闸堵' });
  await post({ action: 'assign', actor: 'T1', id: 'C0001', person: 'A1', deadline: 46, day: 31 });
  await post({ action: 'repair', actor: 'A1', id: 'C0001', reading: 20, day: 44, evidence: '实修完成' });
  await post({ action: 'verify', actor: 'T1', id: 'C0001', pass: true, reading: 22, day: 47, evidence: '复验通过放行' });
  await post({ action: 'review', actor: 'T1', month: 1, reach: 'D02', grade: 'verified', day: 50,
    evidence: 'C0001 第47日放行，历时23日', note: 'HTTP 登记结论' });
  await post({ action: 'observe', actor: 'A1', level: 'daily', reach: 'D01', finding: 'gate', reading: 0, day: 52, evidence: '补入二次堵' });

  const page = await get('review?month=1');
  assert.equal(page.code, 200);
  assert.equal(page.body.rows.length, 4);
  const d02 = page.body.rows.find(row => row.reach === 'D02');
  assert.equal(d02.recheck, true);
  assert.equal(d02.conclusion.id, 'R0001');

  const evidence = await get('review-evidence?month=1&reach=D02');
  assert.equal(evidence.code, 200);
  assert.ok(evidence.body.events.page.every(e => e.day >= 30 && e.day <= 59));
  assert.equal(evidence.body.impact.length, 4);

  const queue = await get('review-queue?month=1');
  assert.deepEqual(queue.body.queue.map(q => q.key), ['1|D02']);

  const again = await write({ action: 'review', actor: 'T1', month: 1, reach: 'D02', grade: 'pending',
    day: 53, evidence: '按补入依据重核', note: 'HTTP 重核结论', revision: page.body.revision });
  assert.equal(again.code, 201);
  const queueAfter = await get('review-queue?month=1');
  assert.deepEqual(queueAfter.body.queue, []);

  assert.equal((await get('review?month=99')).code, 422);
  assert.equal((await get('review?system=NOPE')).code, 404);
  assert.equal((await get('review-evidence?month=1&system=D01&reach=X01')).code, 403);
  assert.equal((await get('review-evidence?month=1&reach=X01')).body.system, 'X01');

  const bare = await get('review');
  assert.equal(bare.code, 200);
  assert.equal(bare.body.month, 1, '无月份参数时按当前演练日落到第 1 复查月');
  const emptyParams = await get('review?month=&system=');
  assert.equal(emptyParams.code, 200);
  assert.equal(emptyParams.body.month, 1);
  assert.equal(emptyParams.body.system, 'D01');
}));
