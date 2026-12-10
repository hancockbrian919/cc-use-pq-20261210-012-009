import { action,choose,field,grid,jump,node,notice,panel,coverageLabels } from './widgets.js';
import { encode,load } from './client.js';

const compact = { due:'未',restricted:'限',clear:'通',flagged:'异' };

function monthLink(actor,month,version) {
  return '/calendar?' + encode({ actor,month,version });
}
function pages(data) {
  const controls = [];
  if (data.month > 0) controls.push(jump('上一个巡查月',monthLink(data.actor,data.month-1,data.version)));
  if (data.month < 24) controls.push(jump('下一个巡查月',monthLink(data.actor,data.month+1,data.version)));
  controls.push(jump('按最新台账查看','/calendar?' + encode({ actor:data.actor,month:data.month })));
  controls.push(jump('导出当前日历','/api/calendar.csv?' + encode({ actor:data.actor,month:data.month,version:data.version })));
  return node('div',{ class:'actions' },controls);
}
function stats(data) {
  const labels = { expected:'当期到期',visited:'已巡',late:'待补巡',restricted:'受限观察',flagged:'异常观察',reports:'登记次数' };
  return node('dl',{ class:'counts' },Object.entries(labels).map(([id,label]) =>
    node('div',{},node('dt',{},label),node('dd',{},data.totals[id]))));
}
function statusText(cell) {
  if (!cell.elapsed) return '尚未到期';
  return coverageLabels[cell.result];
}
function overview(data) {
  const rows = data.rows.map(row => [row.name,...row.cells.map(cell => node('span',
    { title:statusText(cell), 'aria-label':statusText(cell) },cell.elapsed ? compact[cell.result] : '·'))]);
  return grid('日巡登记日历',['设施',...data.days.map(day => String(day))],rows);
}
function dayBody(data) {
  const remark = data.evidence;
  if (!remark) return notice(data.elapsed ? '该日没有本岗记录。' : '该日尚未到期。');
  const text = remark.reading === null ? '无现场读数' : '水位 ' + remark.reading + ' 厘米';
  return node('article',{},node('h3',{},data.name + ' · 第 ' + data.day + ' 日'),
    node('p',{},coverageLabels[data.status] + ' · ' + text),
    node('p',{},remark.evidence),node('p',{},remark.note),node('p',{class:'quiet'},'观察版次 ' + remark.seq),
    remark.case ? node('p',{},'当日关联案卷 ' + remark.case) : null);
}
function dayLookup(data,signal) {
  const options = data.rows.map(row => [row.reach,row.name]);
  const site = choose('reach',options);
  const date = choose('day',data.days.map(day => [day,'第 ' + day + ' 日']));
  date.value = String(Math.max(data.from,Math.min(data.through,data.until)));
  const results = node('div',{ 'aria-live':'polite' });
  const go = action('核对当天原据');
  let latest = 0;
  go.addEventListener('click',async () => {
    const number = ++latest;
    go.disabled = true;
    try {
      const row = await load('calendar-day?' + encode({
        actor:data.actor,reach:site.value,day:date.value,month:data.month,version:data.version,
      }),signal);
      if (!signal.aborted && number === latest) results.replaceChildren(dayBody(row));
    } catch (error) {
      if (!signal.aborted && number === latest) results.replaceChildren(notice(error.message,true));
    } finally {
      if (number === latest) go.disabled = false;
    }
  });
  return panel(node('h2',{},'按日核对'),node('div',{ class:'fields' },
    field('日历设施',site),field('查看日期',date)),go,results);
}

export async function show(main,signal) {
  const query = new URLSearchParams(location.search);
  const actor = query.get('actor') ?? 'A1';
  const data = await load('calendar?' + encode({ ...Object.fromEntries(query),actor }),signal);
  if (signal.aborted) return;
  main.replaceChildren(node('h1',{},data.village + ' · 日巡日历'),
    node('p',{class:'quiet'},'第 ' + data.from + ' 至 ' + data.until + ' 日 · 台账版本 ' + data.version),
    pages(data),stats(data),panel(overview(data)),dayLookup(data,signal),
    jump('返回本岗日巡','/field/'+actor));
}
