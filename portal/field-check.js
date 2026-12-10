import { action, entry, field, formAction, grid, node, notice, panel } from './widgets.js';
import { encode, load } from './client.js';

export function facilityLog(model,signal) {
  const active = node('div');
  const toggle = action('查本村设施原据');
  toggle.addEventListener('click',() => {
    const select = node('select',{ name:'reach' },model.rows.map(row =>
      node('option',{value:row.reach},row.name)));
    const out = node('div',{ 'aria-live':'polite' });
    const status = node('p',{ class:'quiet' },'核对时点为第 ' + model.revision + ' 版。');
    const go = action('查最近登记','submit');
    const form = node('form',{},field('选本村设施',select),go);
    formAction(form,go,async fields => {
      try {
        const report = await load('field-history?' + encode({ ...fields,actor:model.actor,version:model.revision }),signal);
        if (signal.aborted) return;
        out.replaceChildren(report.page.length ? grid('本岗巡查原据',['日','结论','水位','依据'],
          report.page.map(row => [row.day,row.outcome,row.measure,row.evidence])) : notice('该时点尚无本岗记录。'));
      } catch (error) { if (!signal.aborted) out.replaceChildren(notice(error.message,true)); }
    });
    active.replaceChildren(status,form,out);
    toggle.hidden = true;
  });
  return panel(node('h2',{},'核对本村记录'),toggle,active);
}
