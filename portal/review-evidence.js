import { action, grid, node, notice } from './widgets.js';
import { encode, load } from './client.js';

function windowTag(day, data) {
  return day >= data.from && day <= data.until ? '窗内' : '窗口外·跨月';
}

function impactGrid(data) {
  return grid('当前窗口影响范围',
    ['渠段', '相对所选渠段', '窗口内阻断案卷', '最近窗口观察'],
    data.impact.map(row => [
      row.name + ' · ' + row.reach, row.relation,
      row.blockers.length
        ? row.blockers.map(block => block.case + '（' + block.issueLabel + '·'
          + (block.released ? '已放行第 ' + block.releaseDay + ' 日' : '仍在办') + '）').join('、')
        : '无',
      row.findings.length
        ? row.findings.map(item => '第 ' + item.day + ' 日 ' + item.outcome + '：' + item.evidence).join('；')
        : '—',
    ]));
}

function timelineGrid(data) {
  const rows = [];
  for (const episode of data.episodes) {
    rows.push([
      episode.case + ' · ' + episode.issueLabel, '起堵登记', '第 ' + episode.openedDay + ' 日',
      '—', '—', '—', episode.openingEvidence, episode.openedSeq ?? '—', windowTag(episode.openedDay, data),
    ]);
    for (const attempt of episode.attempts) {
      rows.push([
        episode.case, '第 ' + attempt.index + ' 次实修', '第 ' + attempt.day + ' 日',
        attempt.actor, attempt.reading, '实修已提交', attempt.evidence, '—', windowTag(attempt.day, data),
      ]);
      if (attempt.inspect) {
        const inspect = attempt.inspect;
        rows.push([
          episode.case, '第 ' + attempt.index + ' 次镇岗复验', '第 ' + inspect.day + ' 日',
          'T1', inspect.reading, inspect.pass ? '通过·实际放行' : '退回继续修',
          inspect.evidence, inspect.seq ?? '—', windowTag(inspect.day, data),
        ]);
      }
    }
  }
  return grid('案卷各次实修与复验原据',
    ['案卷', '环节', '现场日', '岗位', '水位', '复验结论', '现场依据', '版次', '时间窗'], rows);
}

function archiveGrid(data) {
  if (!data.history.length) return notice('该渠段暂无已登记的时段结论存档。');
  return grid('历次结论及其采用原据存档',
    ['结论号', '结论', '登记版次', '核查依据', '采用快照（起堵→放行）'],
    [...data.history].reverse().map(record => [
      record.id, record.gradeLabel, '第 ' + record.seq + ' 版', record.evidence,
      (record.snapshot?.episodes ?? []).map(episode =>
        episode.case + '：第 ' + episode.openedDay + ' 日→'
        + (episode.releaseDay === null ? '未放行' : '第 ' + episode.releaseDay + ' 日放行')
        + '，历时 ' + (episode.duration === null ? '未定' : episode.duration + ' 日')
        + (episode.releaseEvidence ? '；' + episode.releaseEvidence : '')).join('；') || '—',
    ]));
}

export async function showEvidence(slot, scope, signal) {
  slot.replaceChildren(notice('正在读取第 ' + scope.from + '–' + scope.until + ' 日窗口证据…'));
  let data;
  try {
    data = await load('review-evidence?' + encode({ ...scope, take: 20 }), signal);
  } catch (error) {
    if (!signal.aborted) slot.replaceChildren(notice(error.message, true));
    return;
  }
  if (signal.aborted) return;

  const eventSlot = node('div');
  const pager = action('下一页窗口原据');
  let collected = data.events.page;
  let cursor = data.events.next;
  let token = 0;

  function drawEvents() {
    eventSlot.replaceChildren(grid('窗口现场事件',
      ['版次', '现场日', '岗位', '动作', '设施', '记录依据'],
      collected.map(event => [
        event.seq, '第 ' + event.day + ' 日', event.actor, event.label,
        event.reach ?? '—', event.evidence ?? event.note ?? '',
      ])));
    pager.hidden = cursor === null;
  }
  pager.addEventListener('click', async () => {
    if (cursor === null) return;
    const current = ++token;
    pager.disabled = true;
    try {
      const page = await load('review-evidence?' + encode({ ...scope, after: cursor, take: 20 }), signal);
      if (signal.aborted || current !== token) return;
      collected = [...collected, ...page.events.page];
      cursor = page.events.next;
      drawEvents();
    } catch (error) {
      if (!signal.aborted && current === token) eventSlot.prepend(notice(error.message, true));
    } finally {
      if (current === token) pager.disabled = false;
    }
  });

  drawEvents();
  slot.replaceChildren(
    node('p', { class: 'notice', role: 'status' }, data.scopeNote),
    impactGrid(data),
    node('div', { class: 'actions' }, pager),
    eventSlot,
    timelineGrid(data),
    archiveGrid(data));
}
