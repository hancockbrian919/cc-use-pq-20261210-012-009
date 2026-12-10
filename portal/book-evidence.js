import { action, choose, field, grid, node, notice } from './widgets.js';
import { encode, load } from './client.js';

function frozenDetails(spot) {
  return node('article',{},node('h3',{},spot.name),
    spot.observation
      ? node('p',{},'冻结月排第 ' + spot.observation.seq + ' 版 · ' + spot.observation.evidence)
      : node('p',{},'冻结时尚无本月观察。'),
    spot.blocked.length ? node('ul',{},spot.blocked.map(row =>
      node('li',{},row.case + ' · ' + row.evidence))) : null);
}
function table(data) {
  return grid('冻结版本前的设施原据',['版次','现场日','岗','动作','记录'],
    data.map(row => [row.seq,row.day,row.actor,row.label,row.evidence ?? row.note]));
}

export async function showEvidence(slot, brief, signal) {
  const book = await load('frozen-evidence?' + encode({ id:brief.id }),signal);
  if (signal.aborted) return;
  const select = choose('reach',book.details.map(row => [row.reach,row.name]));
  const details = node('div');
  const next = action('下一页原据');
  let sequence = 0;
  let collected = [];
  let cursor = null;

  async function fetchPage(after) {
    const current = ++sequence;
    const reach = select.value;
    const result = await load('events?' + encode({ reach, version:book.inspectedThrough, after, take:8 }),signal);
    if (signal.aborted || current !== sequence) return;
    const spot = book.details.find(row => row.reach === reach);
    collected = after ? [...collected,...result.page] : result.page;
    cursor = result.next;
    details.replaceChildren(frozenDetails(spot),collected.length ? table(collected) : notice('无额外记录。'));
    next.hidden = cursor === null;
  }
  async function update(after) {
    next.disabled = true;
    try { await fetchPage(after); }
    catch (error) {
      if (!signal.aborted) details.replaceChildren(notice(error.message,true));
    } finally { next.disabled = false; }
  }
  select.addEventListener('change',() => update(0));
  next.addEventListener('click',() => cursor !== null && update(cursor));
  slot.replaceChildren(field('抽查设施',select),details,next);
  await update(0);
}
