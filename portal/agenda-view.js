import { grid, node, notice, panel } from './widgets.js';

const names = { new:'待派工', assigned:'维修中', test:'待复验' };
function timeLeft(value) {
  if (value === null) return '尚未派工';
  if (value === 0) return '今日到期';
  return value > 0 ? '还有 ' + value + ' 日' : '超期 ' + Math.abs(value) + ' 日';
}
export function agendaView(agenda) {
  const checks = agenda.toCheck.map(row => [
    row.name,row.case,names[row.phase],timeLeft(row.remaining),
    row.obstructed ? '先核对上游' : row.current ? '本岗可提交实修' : '等待对应岗位',
  ]);
  const visits = agenda.toVisit.map(row => [row.name,row.cause,row.blockers.join('、') || '—']);
  return panel(node('h2',{}, '今日待办'),
    visits.length ? grid('拟巡与补查',['设施','待办','受限案卷'],visits) : notice('已完成本日巡查。'),
    checks.length ? grid('维修协作',['设施','案卷','当前状态','期限','接续'],checks) : null);
}
