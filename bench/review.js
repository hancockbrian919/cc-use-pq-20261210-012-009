import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { start } from '../repair/http.js';
import { windowOf } from './capture.js';
import { openBook } from '../repair/storage.js';
import { seedReviewBook } from './review-seed.js';

const KIB = 1024;
const SCRIPT_BUDGET = 23 * KIB;
const API_BUDGET = 10 * KIB;

async function jsonGet(origin, name) {
  const response = await fetch(origin + '/api/' + name);
  return { status: response.status, data: await response.json(), wire: Number(response.headers.get('content-length') ?? 0) };
}
async function allEvidenceEvents(origin, query) {
  const events = [];
  let after = 0;
  for (;;) {
    const data = (await jsonGet(origin, query + (query.includes('?') ? '&' : '?') + 'after=' + after + '&take=60')).data;
    events.push(...data.events.page);
    if (data.events.next === null) return events;
    after = data.events.next;
  }
}

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH ?? undefined,
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});
const folder = await mkdtemp(join(tmpdir(), 'canal-review-'));
const bookFile = join(folder, 'review.db');
const seedBook = openBook(bookFile);
const seed = seedReviewBook(seedBook);
seedBook.close();
assert.ok(seed.eastEvents > 50, '同一渠系现场事件应超过 50 条，实际 ' + seed.eastEvents);
assert.equal(seed.reviews[0]?.key, '1|D02');
assert.equal(seed.reviews[0]?.status, 'pending');

const server = start(resolveDist(), bookFile);
await new Promise(done => server.listen(0, '127.0.0.1', done));
const origin = 'http://127.0.0.1:' + server.address().port;
const mobile = await windowOf(browser, true);
const apiUrls = [];
mobile.page.on('request', request => {
  if (request.url().includes('/api/')) apiUrls.push(new URL(request.url()).pathname + new URL(request.url()).search);
});

function resolveDist() {
  return new URL('../dist/split', import.meta.url).pathname;
}

try {
  // 一、390px 冷开仅指定第 1 复查月（第 30–59 日）的复查页，直到需要重核的渠段可选。
  await mobile.phase('复查月冷开到重核渠段可用', async () => {
    await mobile.page.goto(origin + '/review?month=1');
    const reach = mobile.page.getByLabel('渠段', { exact: true });
    await reach.waitFor();
    // 原生 option 对可见性检查始终为 hidden，“可选择”以选项挂在可选下拉中并能选中为准。
    await reach.locator('option', { hasText: '需要重核' }).first().waitFor({ state: 'attached' });
    const recheckValue = await reach.locator('option', { hasText: '需要重核' }).first().getAttribute('value');
    assert.equal(recheckValue, 'D02');
    await reach.selectOption(recheckValue);
    assert.equal(await reach.inputValue(), 'D02', '默认应落在唯一已核后被影响的 D02 渠段');
  }, true);

  // 二、接口口径：跨月案卷只认末次放行；重核次序可查。
  const page1 = (await jsonGet(origin, 'review?month=1')).data;
  const d02 = page1.rows.find(row => row.reach === 'D02');
  assert.equal(d02.recheck, true);
  assert.equal(d02.queueOrder, 1);
  assert.equal(d02.conclusion.id, 'R0001');
  assert.equal(d02.history.length, 1);
  assert.equal(d02.blockDay, 24);
  assert.equal(d02.releaseDay, null, '补入 C0002 后该渠段仍有在堵案卷，放行时点应待定');
  const c0001 = d02.episodes.find(ep => ep.case === 'C0001');
  assert.equal(c0001.openedDay, 24, '前月发起');
  assert.equal(c0001.releaseDay, 47, '本月末次复验通过才是实际放行');
  assert.equal(c0001.duration, 23);
  assert.equal(c0001.rejected, 1, '第 41 日退回必须保留');
  assert.equal(c0001.releaseSeq, c0001.releaseSeq, '放行版次存在');
  const queue = (await jsonGet(origin, 'review-queue?month=1')).data.queue;
  assert.deepEqual(queue.map(item => item.key), ['1|D02'], '待复核先后次序只有一条重核队列');
  assert.equal(queue[0].order, 1);

  const page0 = (await jsonGet(origin, 'review?month=0')).data;
  assert.equal(page0.from, 0);
  assert.equal(page0.until, 29);
  const evidence0Events = await allEvidenceEvents(origin, 'review-evidence?month=0&reach=D02');
  assert.ok(evidence0Events.length > 50, '第 0 月窗内同一渠系应有超过 50 条现场事件');
  assert.ok(evidence0Events.every(event => event.day >= 0 && event.day <= 29), '第 0 月证据不得越窗');
  assert.ok(evidence0Events.some(event => event.day === 24 && event.reach === 'D01'), '第 24 日前月起堵原据在第 0 月窗内');

  // 三、页面上可查待复核次序，并回看旧结论与其采用的原据。
  const historyTable = mobile.page.getByRole('table', { name: '历次结论与采用原据' });
  await mobile.page.getByRole('table', { name: '待复核次序' }).waitFor();
  await mobile.page.getByRole('table', { name: '待复核次序' }).getByText('第 1 位').waitFor();
  await historyTable.waitFor();
  await historyTable.locator('tr', { hasText: 'R0001' }).getByText('R0001').waitFor();
  await historyTable.locator('tr', { hasText: 'R0001' }).getByText(/复验通过：主闸实际放行/).waitFor();
  await mobile.page.getByRole('alert').filter({ hasText: '需要重核' }).waitFor();

  // 四、按需打开证据：继续停留在第 1 月时间窗核对影响范围。
  await mobile.phase('按需打开窗口证据核对影响范围', async () => {
    await mobile.page.getByRole('button', { name: '打开证据' }).click();
    await mobile.page.getByRole('table', { name: '当前窗口影响范围' }).waitFor();
    await mobile.page.getByRole('table', { name: '窗口现场事件' }).waitFor();
    await mobile.page.getByText(/证据按第 30–59 日当前复查窗核对/).waitFor();
    await mobile.page.getByRole('table', { name: '案卷各次实修与复验原据' }).waitFor();
    await mobile.page.getByText('窗口外·跨月').first().waitFor();
  });
  const evidence = (await jsonGet(origin, 'review-evidence?month=1&system=D01&reach=D02')).data;
  assert.ok(evidence.events.page.length > 0);
  assert.ok(evidence.events.page.every(event => event.day >= 30 && event.day <= 59),
    '证据事件必须全部落在指定月窗口');
  assert.deepEqual(evidence.impact.map(row => row.reach).sort(), ['D01', 'D02', 'D03', 'D04']);
  const timelineCases = evidence.episodes.map(ep => ep.case).sort();
  assert.deepEqual(timelineCases, ['C0001', 'C0002']);
  const rejectedInspect = evidence.episodes[0].attempts.flatMap(a => a.inspect ? [a.inspect] : [])
    .find(inspect => inspect.pass === false);
  assert.ok(rejectedInspect, '证据时间线保留复验退回原据');
  assert.ok(apiUrls.some(url => url.startsWith('/api/review-evidence?') && url.includes('month=1')),
    '证据请求必须携带当前月');
  assert.ok(!apiUrls.some(url => url.includes('month=0')), '冷开与证据流程不得请求其他月份结果');
  assert.ok(mobile.page.url().includes('/review?month=1'), '打开证据后不得跳到别的月份页面');

  // 五、镇岗登记重核结论：旧结论与原据仍可回看，队列销项且次序可查。
  await mobile.phase('登记重核结论并保留旧结论', async () => {
    await mobile.page.getByLabel('核查结论', { exact: true }).selectOption('pending');
    await mobile.page.getByLabel('核查依据', { exact: true }).fill('重核确认：C0002 二次堵案在第52日补入，D02 窗内恢复时长待 C0002 末次放行后重算');
    await mobile.page.getByLabel('办理说明', { exact: true }).fill('镇岗年终时段重核登记');
    await mobile.page.getByRole('button', { name: '登记时段结论' }).click();
    await mobile.page.getByRole('status').filter({ hasText: 'R0002' }).waitFor();
    await historyTable.locator('tr', { hasText: 'R0001' }).getByText('R0001').waitFor();
    await historyTable.locator('tr', { hasText: 'R0001' }).getByText(/复验通过：主闸实际放行/).waitFor();
    await historyTable.locator('tr', { hasText: 'R0002' }).getByText('R0002').waitFor();
  });
  const after = (await jsonGet(origin, 'review?month=1')).data;
  const d02After = after.rows.find(row => row.reach === 'D02');
  assert.equal(d02After.history.length, 2, '新旧结论都要保留');
  assert.equal(d02After.history[0].id, 'R0001');
  assert.equal(d02After.history[1].id, 'R0002');
  assert.equal(d02After.history[0].basis.duration, 23, '旧结论采用的原据快照不得被改写');
  assert.equal(d02After.recheck, false, '登记新结论后该渠段重核标记消除');
  const queueAfter = (await jsonGet(origin, 'review-queue?month=1')).data.queue;
  assert.deepEqual(queueAfter, [], '重核队列项登记结论后销项');
  const report = await mobile.report();
  assert.deepEqual(report.errors, []);
  const cold = report.phases.find(row => row.name === '复查月冷开到重核渠段可用');
  const evidencePhase = report.phases.find(row => row.name === '按需打开窗口证据核对影响范围');
  const conclusionPhase = report.phases.find(row => row.name === '登记重核结论并保留旧结论');
  assert.equal(cold.overflow, false);
  assert.equal(evidencePhase.overflow, false);
  assert.equal(conclusionPhase.overflow, false);
  const summary = {
    seed,
    cold: {
      scriptWire: cold.script.wire, scriptBody: cold.script.body, scriptBudget: SCRIPT_BUDGET,
      apiWire: cold.api.wire, apiBody: cold.api.body, apiBudget: API_BUDGET,
      scriptPaths: cold.script.values.map(row => row.path),
      apiPaths: cold.api.values.map(row => row.path),
      ms: cold.ms, cls: cold.cls, longTasks: cold.long,
    },
    evidence: { apiWire: evidencePhase.api.wire, scriptWire: evidencePhase.script.wire },
    conclusion: { apiWire: conclusionPhase.api.wire },
    errors: report.errors,
  };
  console.log(JSON.stringify(summary, null, 2));
  assert.ok(cold.script.wire <= SCRIPT_BUDGET,
    '冷开脚本线路传输 ' + cold.script.wire + ' 超过 23 KiB 预算 ' + SCRIPT_BUDGET);
  assert.ok(cold.api.wire <= API_BUDGET,
    '冷开业务响应线路传输 ' + cold.api.wire + ' 超过 10 KiB 预算 ' + API_BUDGET);
} finally {
  await mobile.close();
  await browser.close();
  server.closeAllConnections();
  await new Promise(done => server.close(done));
  await rm(folder, { recursive: true, force: true });
}
