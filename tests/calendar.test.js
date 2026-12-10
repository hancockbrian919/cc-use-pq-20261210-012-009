import assert from 'node:assert/strict';
import { test } from 'node:test';
import { apply,blank } from '../repair/work.js';
import { calendar,dayDetails } from '../inspection/calendar.js';
import { exportCalendar } from '../inspection/workload-export.js';

const defaults = { action:'observe',actor:'A1',reach:'D01',level:'daily',
  finding:'clear',reading:22,note:'月内复点',evidence:'东埂水位正常' };
function write(state,changes) {
  return apply(state,{ ...defaults,day:state.day,revision:state.revision,...changes }).state;
}
test('日历截止只认对应日期的本岗正式观察并保留旧版日原据', () => {
  let state = write(blank(),{ day:2 });
  state = write(state,{ reading:17,evidence:'第二次水位核对' });
  state = write(state,{ actor:'T1',level:'monthly',day:3 });
  state = write(state,{ actor:'B1',reach:'X01',day:4 });
  state = write(state,{ day:31,reach:'D02' });
  const old = calendar(state,{ actor:'A1',version:1,month:0 });
  assert.equal(old.through,2);
  assert.equal(old.totals.expected,12);
  assert.equal(old.totals.visited,1);
  assert.equal(old.totals.late,11);
  assert.equal(old.rows[0].cells[2].water,22);
  assert.equal(old.rows[0].cells[3].elapsed,false);
  const fresh = calendar(state,{ actor:'A1',month:0 });
  assert.equal(fresh.totals.expected,120);
  assert.equal(fresh.totals.reports,2);
  assert.equal(fresh.totals.visited,1);
  assert.equal(fresh.rows[0].cells[2].version,2);
  assert.equal(fresh.rows[0].cells[2].water,17);
  const next = calendar(state,{ actor:'A1' });
  assert.equal(next.month,1);
  assert.equal(next.totals.expected,8);
  assert.equal(next.totals.visited,1);
  const day = dayDetails(state,{ actor:'A1',reach:'D01',version:1,day:2,month:0 });
  assert.equal(day.evidence.reading,22);
  assert.equal(day.evidence.evidence,'东埂水位正常');
  assert.equal(dayDetails(state,{ actor:'A1',reach:'D01',day:15,month:0 }).evidence,null);
  assert.throws(() => dayDetails(state,{ actor:'A1',reach:'X01',day:2,month:0 }),{ code:'scope' });
  assert.match(exportCalendar(old),/"东埂主闸","2","通水正常","1","22"/);
  assert.doesNotMatch(exportCalendar(old),/"东埂主闸","3"/);
});
