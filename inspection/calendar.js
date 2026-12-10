import { holders,reaches,clocks } from './network.js';
import { count,member,need } from '../repair/rules.js';

const DAY_COUNT = 30;
const MAX_DAY = 730;

function completion(records, cells) {
  const scheduled = cells.filter(row => row.elapsed);
  const observed = scheduled.filter(row => row.result !== 'due');
  return {
    expected:scheduled.length, visited:observed.length, late:scheduled.length-observed.length,
    restricted:observed.filter(row => row.result === 'restricted').length,
    flagged:observed.filter(row => row.result === 'flagged').length, reports:records.length,
  };
}
function chooseLatest(observations, reach) {
  const selected = new Map();
  for (const note of observations) {
    if (note.reach === reach.id) selected.set(note.day,note);
  }
  return selected;
}
function cell(day, currentDay, event) {
  const result = event ? event.outcome === 'clear' ? 'clear'
    : event.outcome === 'restricted' ? 'restricted' : 'flagged' : 'due';
  return {
    day, elapsed:day <= currentDay, result, version:event?.seq ?? null,
    water:event?.measure ?? null, case:event?.case ?? null,
  };
}
function summarizeMonth(rows) {
  return rows.reduce((summary,row) => {
    for (const field of Object.keys(summary)) summary[field] += row.totals[field];
    return summary;
  }, { expected:0,visited:0,late:0,restricted:0,flagged:0,reports:0 });
}

export function calendar(state, options) {
  const who = member(holders,options.actor,'村级岗位');
  need(who.village,'scope','需要村级岗位选择巡查月',403);
  const version = count(options.version ?? state.revision,'证据版本',0,state.revision);
  const through = version === 0 ? 0 : state.events.find(row => row.seq === version).day;
  const month = count(options.month ?? Math.floor(through/DAY_COUNT),'巡查月',0,Math.floor(MAX_DAY/DAY_COUNT));
  const from = month*DAY_COUNT;
  const until = Math.min(MAX_DAY,from+DAY_COUNT-1);
  const days = Array.from({ length:until-from+1 },(_,i) => i+from);
  const history = state.events.filter(row => row.seq <= version && row.action === 'observe'
    && row.level === 'daily' && row.actor === options.actor && row.day >= from && row.day <= until);
  const rows = reaches.filter(row => row.village === who.village).map(reach => {
    const observed = chooseLatest(history,reach);
    const cells = days.map(day => cell(day,through,observed.get(day)));
    return { reach:reach.id,name:reach.name,cells,
      totals:completion(history.filter(row => row.reach === reach.id),cells) };
  });
  return { village:who.village,actor:options.actor,view:clocks.daily.name,
    version,month,from,until,through,days,rows,totals:summarizeMonth(rows) };
}

export function dayDetails(state, options) {
  const period = calendar(state,options);
  const row = period.rows.find(spot => spot.reach === options.reach);
  need(row,'scope','仅能查看本村设施',403);
  const date = count(options.day,'现场日',period.from,period.until);
  const slot = row.cells.find(cell => cell.day === date);
  const record = state.events.find(event => event.seq === slot.version);
  return { version:period.version,month:period.month,village:period.village,reach:row.reach,name:row.name,
    day:date,status:slot.result,elapsed:slot.elapsed,
    evidence:record ? { note:record.note,evidence:record.evidence,reading:record.measure,
      seq:record.seq,case:record.case,actor:record.actor } : null };
}
