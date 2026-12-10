import { choose, field, grid, jump, node, notice, panel } from './widgets.js';

const stages = [
  ['all','全部状态'], ['new','待派工'], ['assigned','维修中'], ['test','待复验'],
  ['closed','已恢复'], ['late','超期在办'],
];

export function repairFilter(model) {
  const places = [...new Set(model.coverage.map(row => row.village))].sort();
  const village = choose('village',[['all','全部村'],...places.map(name => [name,name])]);
  const state = choose('phase',stages);
  const tableSlot = node('div');
  const feedback = node('p',{ role:'status',class:'quiet' });

  function draw() {
    const rows = model.cases.filter(item => (village.value === 'all' || village.value === item.village)
      && (state.value === 'all' || (state.value === 'late' ? item.late : state.value === item.phase)))
      .sort((a,b) => Number(b.late)-Number(a.late) || (a.deadline ?? 999)-(b.deadline ?? 999)
        || a.id.localeCompare(b.id));
    feedback.textContent = '此范围 ' + rows.length + ' 份案卷';
    const body = rows.map(item => [
      item.name, item.village, jump(item.id,'/case?id='+item.id),
      item.issueLabel, item.status, item.late ? '已超期 · ' + item.deadline : item.deadline, item.attempts.length,
    ]);
    tableSlot.replaceChildren(body.length
      ? grid('管护案卷',['设施','村','案卷','现象','状态','期限','实修次数'],body)
      : notice('该范围暂无案卷。'));
  }
  village.addEventListener('change',draw);
  state.addEventListener('change',draw);
  draw();
  return panel(node('h2',{},'案卷查询'),node('div',{ class:'fields' },
    field('案卷村别',village),field('案卷状态',state)),feedback,tableSlot);
}
