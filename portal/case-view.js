import { grid, jump, node, notice, panel } from './widgets.js';
import { load, encode } from './client.js';

function attempts(work) {
  if (!work.attempts.length) return notice('尚未有实修记录。');
  return grid('实际修复和复验', ['实修日','维修岗','实修依据','实修读数','复验结果','复验依据'],
    work.attempts.map(row => [row.day,row.actor,row.evidence,row.reading,
      row.inspect ? (row.inspect.pass ? '通过' : '退回') + ' · ' + row.inspect.reading + ' 厘米' : '待核',
      row.inspect?.evidence]));
}

export async function show(main, signal) {
  const id = new URLSearchParams(location.search).get('id') ?? '';
  const data = await load('case?' + encode({ id }),signal);
  if (signal.aborted) return;
  const { item } = data;
  const affected = grid('关联设施与当前受限', ['设施','村','当前受限案卷'],
    data.affected.map(row => [row.name,row.village,row.blockers.map(block => block.id).join('、') || '无']));
  const log = grid('案卷原据', ['版本','日期','岗位','动作','说明'],
    data.events.map(event => [event.seq,event.day,event.actor,event.label,event.note]));
  main.replaceChildren(node('h1',{},item.id + ' · ' + item.name),
    panel(node('p',{},item.village + ' · ' + item.issueLabel + ' · ' + item.status),
      node('p',{},'首报第 ' + item.opened + ' 日 · ' + item.firstEvidence),
      item.deadline !== null ? node('p',{},'计划完修第 ' + item.deadline + ' 日') : null,
      data.live.length ? notice('另有上游故障仍在办：' + data.live.map(row => row.id).join('、'),true) : null),
    panel(affected),panel(attempts(item)),panel(log),jump('返回镇级工作台','/town'));
}
