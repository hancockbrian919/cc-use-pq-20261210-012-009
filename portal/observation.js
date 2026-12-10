import { action, choose, entry, field, formAction, grid, node, quantity, coverageLabels } from './widgets.js';

const findings = [
  ['clear','通水正常'], ['restricted','现有故障影响供水'], ['silt','发现淤堵'],
  ['gate','发现闸门故障'], ['erosion','发现护坡破损'],
];

export function reportForm(data, rows, actor, level, send) {
  const go = action('登记巡查', 'submit');
  const form = node('form', {},
    node('div', { class:'fields' },
      field('设施', choose('reach', rows.map(row => [row.reach ?? row.id,row.name]))),
      field('巡查结论', choose('finding', findings)),
      field('现场日', quantity('day', data.day, data.day,730)),
      field('水位（厘米）', quantity('reading',20,0,300))),
    field('现场依据', entry('evidence','',{ maxlength:120, placeholder:'记录闸位、水位或现场点位' })),
    field('办理说明', entry('note','',{ maxlength:120 })), go);
  formAction(form, go, values => send({ ...values, day:Number(values.day), reading:Number(values.reading),
    revision:data.revision, action:'observe', actor, level }));
  return form;
}

export function coverageTable(rows) {
  return grid('设施巡查情况', ['设施','覆盖结论','观察日','现场水位','当前阻断'],
    rows.map(row => [row.name, coverageLabels[row.state], row.current?.day, row.current?.reading,
      row.blockers.map(item => typeof item === 'string' ? item : item.id).join('、') || '可通行']));
}
