import { action, counts, entry, field, formAction, jump, node, notice, panel, quantity } from './widgets.js';
import { facilityLog } from './field-check.js';
import { agendaView } from './agenda-view.js';
import { api, write } from './client.js';
import { coverageTable, reportForm } from './observation.js';

function repairs(model, send) {
  if (!model.work.length) return notice('本村没有在办案卷。');
  return model.work.map(row => {
    const detail = node('p', {}, row.id + ' · ' + row.label + ' · ' + row.checklist);
    if (row.phase !== 'assigned' || !row.scope) return panel(node('h3', {},row.name),detail);
    const go = action('提交实修','submit');
    const form = node('form', {}, field('实修日',quantity('day',model.day,model.day,730)),
      field('实修读数',quantity('reading',20,0,300)),
      field('实修依据',entry('evidence','',{ maxlength:120 })),
      field('实修说明',entry('note','',{ maxlength:120 })),go);
    formAction(form,go,data => send({ ...data, action:'repair', actor:model.actor, id:row.id,
      revision:model.revision, day:Number(data.day), reading:Number(data.reading) }));
    return panel(node('h3',{},row.name),detail,form);
  });
}

export async function showField(main, actor, signal) {
  const title = node('h1', {},'村级日巡');
  const version = node('p', { class:'quiet' });
  const content = node('div');
  const feedback = node('div',{ 'aria-live':'polite' });
  const refresh = action('读取当前日巡');
  const shell = node('div',{ class:'patrol' }, title,version,feedback,content,
    node('div',{ class:'actions' },refresh,jump('本岗巡查日历','/calendar?actor='+actor),jump('换巡查岗','/')));
  main.replaceChildren(shell);
  let tag;
  let pending;
  let busy = false;

  async function read(force = false) {
    const { result, etag } = await api('field/' + actor,
      { signal, headers: !force && tag ? { 'If-None-Match':tag } : {} });
    if (signal.aborted || !result) return;
    tag = etag;
    title.textContent = result.village + ' · 村级日巡';
    version.textContent = result.name + ' · 现场第 ' + result.day + ' 日';
    shell.dataset.revision = String(result.revision);
    content.replaceChildren(counts(result.totals), agendaView(result.agenda), panel(coverageTable(result.rows)),
      panel(node('h2',{}, '巡查登记'), reportForm(result,result.rows,result.actor,'daily',commit)),
      panel(node('h2',{}, '田间维修'),repairs(result,commit)),facilityLog(result,signal));
  }

  function failure(error) {
    if (signal.aborted) return;
    const retryable = pending && error instanceof TypeError;
    if (!retryable) pending = undefined;
    const retry = action('重试原登记');
    retry.addEventListener('click', transmit);
    feedback.replaceChildren(notice(retryable ? '连接中断，原登记尚待确认。' : error.message,true),
      ...(retryable ? [retry] : []));
  }

  async function transmit() {
    if (busy || !pending) return;
    busy = true;
    try {
      const receipt = await write(pending.body,pending.id);
      pending = undefined;
      if (signal.aborted) return;
      feedback.replaceChildren(notice('现场登记已确认 · 第 ' + receipt.revision + ' 版'
        + (receipt.case ? ' · ' + receipt.case : '')));
      await read(true);
    } catch (error) { failure(error); }
    finally { busy = false; }
  }

  function commit(body) {
    if (pending || busy) return;
    pending = { id:crypto.randomUUID(),body };
    return transmit();
  }

  refresh.addEventListener('click', async () => {
    if (busy) return;
    refresh.disabled = true;
    try { await read(); }
    catch (error) {
      if (!signal.aborted) feedback.prepend(notice('无法读取当前日巡，请检查连接。',true));
    } finally { refresh.disabled = false; }
  });
  await read();
}
