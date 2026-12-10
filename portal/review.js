import { action, choose, entry, field, grid, jump, node, notice, panel, quantity } from './widgets.js';
import { encode, load, write } from './client.js';

const grades = [['verified', '恢复时长核实'], ['revised', '时长更正'], ['pending', '依据待补']];
const stateText = { released: '已放行恢复', open: '仍在阻断', none: '本窗无阻断' };
const day = n => n === null || n === undefined ? '—' : '第 ' + n + ' 日';

function durText(r) {
  if (r.state === 'none') return '—';
  return r.duration === null ? '待定（尚未放行）' : r.duration + ' 日';
}
function durGrid(r) {
  return grid('渠段恢复时长', ['起堵时间', '实际放行', '持续时长', '窗口状态', '阻断案卷', '复验退回'],
    [[day(r.blockDay), day(r.releaseDay), durText(r), stateText[r.state], r.episodeCount, r.rejectedCount || '—']]);
}
function casesGrid(r) {
  return grid('阻断案卷与放行时点',
    ['案卷', '现象', '起堵日', '实修次数', '复验退回', '实际放行日', '历时', '放行版次'],
    r.episodes.map(e => [e.case, e.issueLabel, day(e.openedDay), e.attempts, e.rejected || '—',
      day(e.releaseDay), e.duration === null ? '—' : e.duration + ' 日', e.releaseSeq ?? '—']));
}
function historyGrid(r) {
  if (!r.history.length) return notice('本渠段在当前复查月尚未登记结论。');
  return grid('历次结论与采用原据', ['结论号', '核查结论', '登记日 / 版次', '核查依据', '当时采用的原据（起堵→放行）', '版本状态'],
    [...r.history].reverse().map(c => [c.id, c.gradeLabel, '第 ' + c.day + ' 日 / 第 ' + c.seq + ' 版', c.evidence,
      (c.basis?.episodes ?? []).map(e => e.case + '：第 ' + e.openedDay + ' 日起堵 → '
        + (e.releaseDay === null ? '未放行' : '第 ' + e.releaseDay + ' 日放行')
        + '，历时 ' + (e.duration === null ? '未定' : e.duration + ' 日') + '（放行第 ' + (e.releaseSeq ?? '?')
        + ' 版）' + (e.releaseEvidence ? '；原据：' + e.releaseEvidence : '')).join('；') || '—',
      c.id === r.conclusion?.id ? '当前结论' : '历史结论（可回看）']));
}
function queuePanel(m, pick) {
  if (!m.queue.length) return panel(node('h2', {}, '待复核次序'), notice('当前时间窗没有待复核或待核查的渠段。'));
  return panel(node('h2', {}, '待复核次序'),
    node('p', { class: 'quiet' }, '次序按补入依据触发重核的先后登记，可逐位选择渠段核对。'),
    grid('待复核次序', ['次序', '渠段', '类型', '先后依据', '操作'], m.queue.map(q => {
      const b = action('选择渠段 ' + q.reach);
      b.addEventListener('click', () => pick(q.reach));
      return ['第 ' + q.rank + ' 位' + (q.order ? '（队列序 ' + q.order + '）' : ''), q.name + ' · ' + q.reach,
        q.kind === 'recheck' ? '已核时段需重核' : '本窗首次核查', q.reason, b];
    })));
}
function formPanel(m, r, feedback, refresh) {
  const go = action('登记时段结论', 'submit');
  const form = node('form', {},
    node('div', { class: 'fields' },
      field('核查结论', choose('grade', grades, 'verified')),
      field('核查日', quantity('day', m.day, m.day, 730))),
    field('核查依据', entry('evidence', '', { maxlength: 120, placeholder: '写明采用的案卷、放行版次或现场点位' })),
    field('办理说明', entry('note', '', { maxlength: 120 })), go);
  form.addEventListener('submit', async ev => {
    ev.preventDefault();
    if (go.disabled) return;
    go.disabled = true;
    const v = Object.fromEntries(new FormData(form));
    try {
      const receipt = await write({ action: 'review', actor: 'T1', month: m.month, reach: r.reach,
        grade: v.grade, day: Number(v.day), evidence: v.evidence, note: v.note, revision: m.revision });
      await refresh(m.month, m.system, '时段结论 ' + receipt.review + ' 已登记 · 台账第 ' + receipt.revision + ' 版，重核次序已更新。');
    } catch (e) { feedback.replaceChildren(notice(e.message, true)); }
    finally { go.disabled = false; }
  });
  return panel(node('h3', {}, '登记本渠段时段结论'), form);
}
function evidenceBlock(m, r, signal) {
  const slot = node('div', { 'data-evidence-slot': '' });
  const btn = action('打开证据');
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    try {
      const { showEvidence } = await import('./review-evidence.js');
      if (signal.aborted) return;
      await showEvidence(slot, { month: m.month, from: m.from, until: m.until, system: m.system, reach: r.reach }, signal);
      if (!signal.aborted) btn.hidden = true;
    } catch (e) { if (!signal.aborted) slot.replaceChildren(notice(e.message, true)); }
    finally { btn.disabled = false; }
  });
  return node('div', {}, node('div', { class: 'actions' }, btn), slot);
}

export async function show(main, signal) {
  const q = new URLSearchParams(location.search);
  const startMonth = q.get('month') ?? '';
  const startSystem = q.get('system') ?? q.get('village') ?? q.get('reach') ?? '';
  let chosen = null;
  const fetchModel = (month, system) => load('review?' + encode({ month, system }), signal);
  const replaceURL = (month, system) => {
    const p = new URLSearchParams();
    p.set('month', String(month)); p.set('system', system);
    history.replaceState(null, '', '/review?' + p.toString());
  };

  async function draw(m, message) {
    if (signal.aborted) return;
    if (!chosen || !m.rows.some(r => r.reach === chosen)) chosen = m.rows.find(r => r.recheck)?.reach ?? m.rows[0]?.reach ?? null;
    const r = m.rows.find(item => item.reach === chosen) ?? m.rows[0];
    if (!r) { main.replaceChildren(notice('该时间窗与渠系下没有可核查渠段。', true), jump('返回管护台', '/')); return; }
    const feedback = node('div', { 'aria-live': 'polite' });
    if (message) feedback.replaceChildren(notice(message));
    const monthSelect = choose('month', Array.from({ length: 25 }, (_, i) => [String(i),
      '第 ' + i + ' 复查月（第 ' + i * 30 + '–' + Math.min(730, i * 30 + 29) + ' 日）']), String(m.month));
    const systemSelect = choose('system', m.systems.map(s => [s.id, s.name + '（' + s.village + '）']), m.system);
    const reachSelect = choose('reach', m.rows.map(item => [item.reach, item.reach + ' · ' + item.name
      + (item.recheck ? ' · 需要重核' : ' · ' + stateText[item.state])]), r.reach);
    const refresh = async (month, system, msg) => {
      try { const next = await fetchModel(month, system); if (!signal.aborted) await draw(next, msg); }
      catch (e) { if (!signal.aborted) main.replaceChildren(notice(e.message, true), jump('返回镇级月排', '/town')); }
    };
    monthSelect.addEventListener('change', () => { replaceURL(+monthSelect.value, systemSelect.value); refresh(+monthSelect.value, systemSelect.value); });
    systemSelect.addEventListener('change', () => { replaceURL(m.month, systemSelect.value); refresh(m.month, systemSelect.value); });
    reachSelect.addEventListener('change', () => { chosen = reachSelect.value; draw(m); });

    main.replaceChildren(node('div', { class: 'review-page', 'data-review-revision': String(m.revision) },
      node('h1', {}, '时段恢复核查'),
      node('p', { class: 'quiet' }, '仅指定一个复查月：第 ' + m.month + ' 月 · 演练第 ' + m.from + '–' + m.until + ' 日 · 台账第 ' + m.revision + ' 版'),
      panel(node('h2', {}, '选择复查时间窗与同一渠系'),
        node('div', { class: 'fields' }, field('核查月份', monthSelect), field('渠系', systemSelect))),
      queuePanel(m, reach => { chosen = reach; draw(m); }),
      panel(node('h2', {}, '渠段 ' + r.name + ' 的堵到恢复核查'),
        field('渠段', reachSelect), feedback,
        r.recheck ? notice('该渠段（' + r.name + ' · ' + r.reach + '）在第 ' + m.month + ' 复查月（演练第 ' + m.from
          + '–' + m.until + ' 日）的已核结论受补入依据影响，需要重核：' + r.reason
          + (r.queueOrder ? '（待复核次序第 ' + r.queueOrder + ' 位）' : ''), true) : null,
        durGrid(r), casesGrid(r),
        panel(node('h3', {}, '按需打开当前时间窗证据与影响范围'), evidenceBlock(m, r, signal)),
        node('h3', {}, '结论回看'), historyGrid(r),
        formPanel(m, r, feedback, refresh)),
      node('div', { class: 'actions' }, jump('返回镇级月排', '/town'), jump('渠系协作与受限路径', '/coordination'))));
  }

  try { await draw(await fetchModel(startMonth, startSystem)); }
  catch (e) { if (!signal.aborted) main.replaceChildren(notice(e.message, true), jump('返回工作入口', '/')); }
}
