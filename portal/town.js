import { action, choose, counts, entry, field, formAction, jump, node, notice, panel, quantity } from './widgets.js';
import { coverageTable, reportForm } from './observation.js';
import { repairFilter } from './repair-filter.js';
import { load, write } from './client.js';

function dispatchForm(model, record, commit) {
  const go = action('安排维修','submit');
  const choices = model.roster.filter(row => row.village === record.village);
  const form = node('form', {},
    field('维修岗',choose('person',choices.map(({ id,name }) => [id,name]))),
    field('计划完修日',quantity('deadline',model.day+1,model.day,model.day+30)),
    field('派工说明',entry('note','',{ maxlength:120 })),go);
  formAction(form,go,data => commit({ ...data, id:record.id, action:'assign', actor:'T1',
    day:model.day, revision:model.revision, deadline:Number(data.deadline) }));
  return form;
}

function verifyForm(model, record, commit) {
  const go = action('确认复验','submit');
  const form = node('form', {},
    field('复验结果',choose('pass',[['yes','通水恢复'],['no','退回继续修']],'yes')),
    field('复验水位',quantity('reading',20,0,300)),
    field('复验依据',entry('evidence','',{maxlength:120})),
    field('复验说明',entry('note','',{maxlength:120})),go);
  formAction(form,go,data => commit({ ...data, id:record.id, action:'verify', actor:'T1',
    day:model.day, revision:model.revision, pass:data.pass === 'yes', reading:Number(data.reading) }));
  return form;
}

function coordination(model, commit) {
  const next = model.cases.filter(item => item.phase === 'new' || item.phase === 'test');
  if (!next.length) return panel(node('h2',{},'待镇岗核对'),notice('当前没有待派工或复验案卷。'));
  return panel(node('h2',{},'待镇岗核对'),
    next.map(item => node('details', {},
      node('summary',{},item.id + ' · ' + item.name + ' · ' + item.status),
      node('p',{},item.checklist),
      item.phase === 'new' ? dispatchForm(model,item,commit) : verifyForm(model,item,commit))));
}

export async function show(main, signal) {
  const feedback = node('div',{ 'aria-live':'polite' });
  async function update(report) {
    const model = await load('town',signal);
    if (signal.aborted) return;
    const region = node('div',{ 'data-town-revision':model.revision }, node('h1',{},'镇级月排与维修'),
      node('p',{class:'quiet'},'现场第 ' + model.day + ' 日'), feedback, counts(model.totals),
      panel(coverageTable(model.coverage)), panel(node('h2',{},'月排登记'),
        reportForm(model,model.coverage,'T1','monthly',commit)), repairFilter(model), coordination(model,commit));
    const refresh = action('刷新镇级工作台');
    refresh.addEventListener('click', () => update().catch(error => feedback.replaceChildren(notice(error.message,true))));
    region.append(node('div',{ class:'actions' },refresh,
      jump('时段恢复核查（按复查月）','/review'),jump('渠系协作与工作量','/coordination')));
    main.replaceChildren(region);
    if (report) feedback.replaceChildren(notice('办理已确认 · 第 ' + report.revision + ' 版'));
  }
  async function commit(body) {
    try { await update(await write(body)); }
    catch (error) {
      if (!signal.aborted) feedback.replaceChildren(notice(error.message,true));
    }
  }
  await update();
}
