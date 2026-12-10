import assert from 'node:assert/strict';
import { test } from 'node:test';
import { apply,blank } from '../repair/work.js';
import { cadence, restrictions, overview, breakdown } from '../inspection/status.js';
import { indexed, chain } from '../inspection/network.js';
import { agenda } from '../inspection/agenda.js';
import { maintenance } from '../inspection/maintenance.js';
import { caseDetails, fieldHistory, patrol, town } from '../repair/views.js';

const defaults = { action:'observe', actor:'A1', level:'daily', reach:'D01',
  finding:'clear', evidence:'田埂实测', reading:22, note:'本岗确认' };
function write(state,fields = {}) {
  return apply(state,{ ...defaults,day:state.day,revision:state.revision,...fields }).state;
}
const gate = state => write(state,{ finding:'gate', evidence:'闸杆卡住' });
const assign = (state,id = 'C0001') => write(state,{ action:'assign', actor:'T1',id,person:'A1',deadline:state.day+1 });
const repair = (state,id = 'C0001') => write(state,{ action:'repair',id,evidence:'更换闸杆',reading:19 });
const verify = (state,pass = true,id = 'C0001') => write(state,{ action:'verify',actor:'T1',id,pass,
  evidence:pass ? '闸门通水复验' : '水面保持不住',reading:pass ? 20 : 4 });

test('覆盖按村和历史周期展示，月排独立于同日的村级日巡', () => {
  const initial = blank();
  assert.deepEqual(chain('D03'),['D02','D01']);
  assert.deepEqual(chain('X04'),['X01']);
  assert.deepEqual(chain('D01'),[]);
  const observed = write(initial,{ day:1 });
  assert.equal(observed.revision,1);
  assert.equal(initial.revision,0);
  assert.equal(cadence(initial,indexed.D01,'daily',0).state,'due');
  const daily = cadence(observed,indexed.D01,'daily',1);
  assert.equal(daily.state,'clear');
  assert.equal(daily.current.seq,1);
  assert.equal(daily.current.day,1);
  assert.equal(daily.current.reading,22);
  assert.equal(cadence(observed,indexed.D01,'daily',2).state,'due');
  assert.equal(cadence(observed,indexed.D01,'monthly',1).state,'due');
  const towned = write(observed,{ day:4,level:'monthly',actor:'T1',reading:15 });
  const matched = cadence(towned,indexed.D01,'monthly',29);
  assert.equal(matched.state,'clear');
  assert.equal(matched.period,0);
  assert.equal(matched.since,0);
  assert.equal(matched.current.actor,'T1');
  assert.equal(cadence(towned,indexed.D01,'monthly',30).state,'due');
  assert.equal(cadence(towned,indexed.D01,'monthly',30).since,30);
  const village = patrol(towned,'A1',4);
  assert.equal(village.village,'东埂');
  assert.equal(village.rows.length,4);
  assert.equal(village.totals.due,4);
  assert.ok(village.rows.every(row => row.reach.startsWith('D')));
  assert.equal(town(towned).totals.clear,1);
  assert.equal(town(towned).totals.due,7);
});

test('上游故障阻断受水设施，其他村与非阻塞故障分别处理', () => {
  const first = gate(blank());
  assert.deepEqual(restrictions(first,'D03'),[{ id:'C0001',reach:'D01',phase:'new' }]);
  assert.deepEqual(restrictions(first,'D04'),[{ id:'C0001',reach:'D01',phase:'new' }]);
  assert.deepEqual(restrictions(first,'X01'),[]);
  assert.throws(() => write(first,{ reach:'D02' }),{ code:'water' });
  assert.throws(() => write(first,{ actor:'B1',reach:'X01',finding:'restricted' }),{ code:'cause' });
  const marked = write(first,{ reach:'D02',finding:'restricted',reading:2 });
  const other = write(marked,{ reach:'X01',actor:'B1',finding:'erosion',reading:15 });
  const east = patrol(other,'A1');
  const west = patrol(other,'B1');
  assert.deepEqual(east.totals,{ due:2,restricted:1,flagged:1,clear:0,interrupted:4 });
  assert.deepEqual(west.totals,{ due:3,restricted:0,flagged:1,clear:0,interrupted:0 });
  assert.equal(east.rows.find(row => row.reach === 'D02').blockers[0],'东埂主闸');
  assert.equal(west.rows[0].state,'flagged');
  assert.equal(east.work.length,1);
  assert.equal(west.work.length,1);
  assert.equal(other.observations['daily:D02'].case,null);
  const downstream = write(other,{ actor:'B1',reach:'X02',reading:22 });
  assert.equal(patrol(downstream,'B1').totals.clear,1);
  assert.equal(patrol(downstream,'A1').totals.interrupted,4);
  assert.equal(breakdown(overview(downstream,null,'daily',0)).clear,1);
});

test('既有案卷复报保留首证，不把不同现象强行写入同一案卷', () => {
  const original = gate(blank());
  const again = write(original,{ finding:'gate',evidence:'次日看见闸杆仍低',day:1 });
  assert.equal(again.nextCase,2);
  assert.equal(again.cases.C0001.firstEvidence,'闸杆卡住');
  assert.equal(again.cases.C0001.opened,0);
  assert.equal(again.events[1].case,'C0001');
  assert.equal(again.events[1].seq,2);
  assert.equal(again.events[1].evidence,'次日看见闸杆仍低');
  assert.equal(caseDetails(again,'C0001').events.length,2);
  assert.throws(() => write(again,{ finding:'silt' }),error => error.code === 'case' && error.facts.id === 'C0001');
  assert.throws(() => write(again,{ day:0 }),{ code:'number' });
  assert.equal(again.events.length,2);
  const closed = verify(repair(assign(again)));
  const reopened = gate(closed);
  assert.equal(reopened.cases.C0001.phase,'closed');
  assert.equal(reopened.cases.C0002.phase,'new');
  assert.equal(reopened.nextCase,3);
});

test('不同岗位的观察、派工、实修与复验资格均有不同边界', () => {
  const initial = blank();
  assert.throws(() => write(initial,{ actor:'A2' }),{ code:'missing' });
  assert.throws(() => write(initial,{ actor:'B1' }),{ code:'scope' });
  assert.throws(() => write(initial,{ actor:'A1',level:'monthly' }),{ code:'scope' });
  assert.throws(() => write(initial,{ actor:'T1',level:'daily' }),{ code:'scope' });
  assert.throws(() => write(initial,{ actor:'C1',level:'monthly' }),{ code:'scope' });
  assert.throws(() => write(initial,{ actor:'__proto__' }),{ code:'missing' });
  assert.throws(() => write(initial,{ level:'weekly' }),{ code:'missing' });
  const state = gate(initial);
  assert.throws(() => write(state,{ action:'assign',id:'C0001',person:'A1',deadline:1 }),{ code:'scope' });
  assert.throws(() => write(state,{ action:'assign',actor:'T1',id:'C0001',person:'B1',deadline:1 }),{ code:'scope' });
  assert.throws(() => write(state,{ action:'assign',actor:'T1',id:'C0001',person:'A1',deadline:31 }),{ code:'number' });
  const selected = assign(state);
  assert.equal(selected.cases.C0001.caretaker,'A1');
  assert.equal(selected.cases.C0001.deadline,1);
  assert.throws(() => assign(selected),{ code:'phase' });
  assert.throws(() => write(selected,{ action:'repair',actor:'B1',id:'C0001' }),{ code:'scope' });
  const fixed = repair(selected);
  assert.throws(() => write(fixed,{ action:'verify',actor:'A1',id:'C0001',pass:true }),{ code:'scope' });
  assert.throws(() => write(fixed,{ action:'verify',actor:'T1',id:'C0001',pass:'yes' }),{ code:'result' });
  assert.equal(fixed.cases.C0001.attempts[0].inspect,null);
  const restored = verify(fixed);
  assert.equal(restored.cases.C0001.phase,'closed');
  assert.equal(restored.cases.C0001.verified,0);
});

test('实修及退回复验保留各次事实，只有随后复验才能释放下游', () => {
  const first = gate(blank());
  const waiting = write(first,{ reach:'D03',finding:'restricted',reading:0 });
  const fixed = repair(assign(waiting));
  assert.equal(patrol(fixed,'A1').work[0].phase,'test');
  assert.equal(restrictions(fixed,'D03')[0].phase,'test');
  assert.throws(() => write(fixed,{ reach:'D03' }),{ code:'water' });
  assert.throws(() => write(fixed,{ action:'verify',actor:'T1',id:'C0001',pass:true,reading:2 }),{ code:'water' });
  const rejected = verify(fixed,false);
  assert.equal(rejected.cases.C0001.phase,'assigned');
  assert.equal(rejected.cases.C0001.attempts[0].inspect.pass,false);
  assert.equal(rejected.cases.C0001.attempts[0].inspect.reading,4);
  assert.equal(rejected.cases.C0001.verified,null);
  assert.equal(restrictions(rejected,'D03').length,1);
  const refixed = repair(rejected);
  assert.equal(refixed.cases.C0001.attempts.length,2);
  const done = verify(refixed);
  assert.deepEqual(restrictions(done,'D03'),[]);
  assert.equal(patrol(done,'A1').rows.find(row => row.reach === 'D03').state,'restricted');
  const fresh = write(done,{ reach:'D03',reading:12 });
  assert.equal(patrol(fresh,'A1').rows.find(row => row.reach === 'D03').state,'clear');
  const detail = caseDetails(fresh,'C0001');
  assert.equal(detail.item.attempts[0].inspect.pass,false);
  assert.equal(detail.item.attempts[1].inspect.pass,true);
  assert.deepEqual(detail.events.map(row => row.action),['observe','assign','repair','verify','repair','verify']);
});

test('复验下段必须等待上游，以实际案卷支撑协作与逾期', () => {
  let state = gate(blank());
  state = write(state,{ reach:'D02', finding:'silt',reading:1 });
  state = assign(state);
  state = assign(state,'C0002');
  state = repair(state,'C0002');
  assert.throws(() => verify(state,true,'C0002'),error => error.code === 'upstream' && error.facts.blockers[0].id === 'C0001');
  const view = maintenance(state,2);
  assert.equal(view.villages[0].overdue,2);
  assert.equal(view.villages[0].readyForReview,0);
  const hand = agenda(state,'A1',2);
  assert.equal(hand.toCheck[0].case,'C0001');
  assert.equal(hand.toCheck[0].remaining,-1);
  assert.equal(hand.toCheck[1].obstructed,true);
  assert.equal(hand.toVisit[0].id,'D01');
  assert.equal(view.maintainers[0].past,2);
  assert.equal(view.maintainers[0].inRepair,1);
  state = verify(repair(state),true,'C0001');
  assert.equal(maintenance(state).villages[0].readyForReview,1);
  assert.equal(restrictions(state,'D03')[0].id,'C0002');
  state = verify(state,true,'C0002');
  assert.equal(maintenance(state).villages[0].resolved,2);
  assert.equal(maintenance(state).villages[0].unresolved,0);
  assert.equal(maintenance(state).maintainers.length,0);
});

test('登记的字符、范围和同日修订都按公开验证', () => {
  const start = blank();
  assert.throws(() => write(start,{ reading:9 }),{ code:'water' });
  assert.throws(() => write(start,{ reading:20.1 }),{ code:'number' });
  assert.throws(() => write(start,{ reading:'20' }),{ code:'number' });
  assert.throws(() => write(start,{ reading:301 }),{ code:'number' });
  assert.throws(() => write(start,{ day:731 }),{ code:'number' });
  assert.throws(() => write(start,{ note:' ' }),{ code:'memo' });
  assert.throws(() => write(start,{ evidence:'断\u0000渠' }),{ code:'memo' });
  assert.throws(() => write(start,{ evidence:'渠'.repeat(121) }),{ code:'memo' });
  assert.throws(() => write(start,{ action:'prototype' }),{ code:'missing' });
  const state = write(start,{ evidence:'  东埂水尺  ',day:1 });
  assert.equal(state.events[0].evidence,'东埂水尺');
  assert.throws(() => write(state,{ revision:0 }),error => error.code === 'stale' && error.facts.revision === 1);
  const next = write(state,{ evidence:'同日重测',reading:10 });
  assert.equal(next.events[0].reading,undefined);
  assert.equal(next.events[0].measure,22);
  assert.equal(next.events[1].measure,10);
  assert.equal(next.observations['daily:D01'].seq,2);
});

test('本岗原据授权与截止版本同时限制查询', () => {
  let day = write(blank(),{ day:2,evidence:'早段记录' });
  day = write(day,{ actor:'T1',level:'monthly',evidence:'镇级留档' });
  day = write(day,{ day:3,evidence:'后段记录' });
  day = write(day,{ actor:'B1',reach:'X01',evidence:'另村留档' });
  const pinned = fieldHistory(day,{ actor:'A1',reach:'D01',version:2 });
  assert.equal(pinned.version,2);
  assert.equal(pinned.reach,'D01');
  assert.deepEqual(pinned.page.map(row => row.evidence),['早段记录']);
  const latest = fieldHistory(day,{ actor:'A1',reach:'D01' });
  assert.deepEqual(latest.page.map(row => row.evidence),['后段记录','早段记录']);
  assert.deepEqual(fieldHistory(day,{ actor:'A1',reach:'D02' }).page,[]);
  assert.throws(() => fieldHistory(day,{ actor:'A1',reach:'X01' }),{ code:'scope' });
  assert.throws(() => fieldHistory(day,{ actor:'T1',reach:'D01' }),{ code:'scope' });
  assert.throws(() => fieldHistory(day,{ actor:'A1',reach:'D01',version:9 }),{ code:'number' });
});
