import { action, choose, entry, field, formAction, grid, node, notice, panel, quantity } from './widgets.js';

const labels = { confirmed:'核实相符', mismatch:'发现差异', pending:'证据待补' };
function formFor(book,data,commit) {
  const visited = new Set(book.review.checked.map(row => row.reach));
  const pending = book.sample.filter(row => !visited.has(row.reach));
  const go = action(pending.length ? '登记席位核查' : '结案','submit');
  const form = node('form',{},
    pending.length ? [
      field('待核设施',choose('reach',pending.map(row => [row.reach,row.name]))),
      field('核查结论',choose('grade',Object.entries(labels))),
      field('现场水位',quantity('reading',20,0,300)),
    ] : null, field('核查依据',entry('evidence','',{maxlength:120})),
    field('核查说明',entry('note','',{maxlength:120})),go);
  formAction(form,go,fields => commit({ ...fields,
    ...(pending.length ? { reading:Number(fields.reading) } : {}),
    actor:'C1', action:pending.length ? 'check' : 'end', day:data.day, revision:data.revision,book:book.id }));
  return form;
}
export function quarterPanel(book,data,submit) {
  const { review } = book;
  const errors = node('div',{ 'aria-live':'polite' });
  async function commit(body) {
    try { await submit(body); }
    catch (error) { errors.replaceChildren(notice(error.message,true)); }
  }
  const table = review.checked.length ? grid('席位核查结果',['设施编号','核查结论','现场读数','对应观察','现场依据'],
    review.checked.map(row => [row.reach,labels[row.grade],row.reading,row.reference,row.evidence])) : null;
  return panel(node('h2',{},'抽查复核'),
    node('p',{},'相符 ' + review.totals.confirmed + ' · 差异 ' + review.totals.mismatch
      + ' · 待补 ' + review.totals.pending + ' · 尚未核查 ' + review.totals.unvisited),table,
    review.closed ? notice('第 ' + review.closed.day + ' 日结案 · ' + review.closed.outcome)
      : formFor(book,data,commit),errors);
}
