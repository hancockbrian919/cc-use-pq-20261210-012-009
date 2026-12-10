import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp,rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { apply,blank } from '../repair/work.js';
import { catalogs,download,events,manifest } from '../repair/views.js';
import { openBook } from '../repair/storage.js';

const observe = { actor:'A1',action:'observe',reach:'D01',level:'daily',finding:'gate',reading:0,
  evidence:'主闸待检',note:'记录现场' };
const next = (state,changes) => apply(state,{ ...observe, revision:state.revision,day:state.day,...changes }).state;
const draw = (state,fields = {}) => next(state,{ actor:'C1',action:'sample',depth:2,...fields });
const grade = (state,fields = {}) => next(state,{ actor:'C1',action:'check',book:'S001',reach:'D01',
  grade:'mismatch',reading:16,evidence:'现场对照',...fields });

test('抽查保留全母体，按村分席并优先纳入供水受限区域',() => {
  const first = next(blank(),{});
  const linked = next(first,{ actor:'T1',reach:'D02',level:'monthly',finding:'restricted',evidence:'当时没有水' });
  const sampled = draw(linked);
  const book = manifest(sampled,'S001');
  assert.equal(book.revision,3);
  assert.equal(book.inspectedThrough,2);
  assert.equal(book.depth,2);
  assert.equal(book.day,0);
  assert.deepEqual(book.population,['D01','D02','D03','D04','X01','X02','X03','X04']);
  assert.deepEqual(book.sample.map(row => row.reach),['D01','D02','X01','X04']);
  assert.equal(book.sample[0].reason,'供水受限');
  assert.equal(book.sample[1].observed,2);
  assert.equal(book.sample[1].coverage,'restricted');
  assert.equal(book.sample[2].reason,'重点设施');
  assert.equal(book.sample[3].observed,null);
  assert.match(book.checksum,/^[a-f0-9]{64}$/);
  assert.equal(book.details,undefined);
  assert.equal(catalogs(sampled)[0].population,8);
  const original = manifest(sampled,'S001',true);
  assert.equal(original.details[1].observation.evidence,'当时没有水');
  assert.equal(original.details[1].blocked[0].evidence,'主闸待检');
  assert.equal(original.details[3].observation,null);
});

test('实修恢复后的月排变更不改已冻结席位、旧观察和 CSV',() => {
  let state = next(blank(),{});
  state = next(state,{ actor:'T1',reach:'D02',level:'monthly',finding:'restricted',evidence:'旧月排受限' });
  state = draw(state);
  const frozen = manifest(state,'S001',true);
  const file = download(state,'S001');
  state = next(state,{ actor:'T1',action:'assign',id:'C0001',person:'A1',deadline:1 });
  state = next(state,{ action:'repair',id:'C0001',reading:17 });
  state = next(state,{ actor:'T1',action:'verify',id:'C0001',pass:true,reading:16 });
  state = next(state,{ actor:'T1',reach:'D02',level:'monthly',finding:'clear',evidence:'新月排实测正常',reading:18 });
  state = draw(state);
  const later = manifest(state,'S002',true);
  assert.equal(later.sample[1].coverage,'clear');
  assert.deepEqual(later.sample[1].basis,[]);
  assert.equal(later.details[1].observation.evidence,'新月排实测正常');
  assert.notEqual(later.checksum,frozen.checksum);
  assert.deepEqual(manifest(state,'S001',true),frozen);
  assert.equal(download(state,'S001'),file);
  assert.ok(file.includes('"当时没有水"') === false);
  assert.match(file,/旧月排受限/);
  assert.doesNotMatch(file,/新月排实测正常/);
  assert.deepEqual(catalogs(state).map(row => row.id),['S002','S001']);
});

test('证据分页固定观察时点，后续并行登记不会漏入',() => {
  let state = draw(next(blank(),{}));
  for (let day=1;day<=21;day++) state=next(state,{ day,evidence:'同一设施第 ' + day + ' 日观察' });
  const at = state.revision;
  const head = events(state,{ version:at,take:3,reach:'D01' });
  assert.deepEqual(head.page.map(row => row.seq),[1,3,4]);
  assert.equal(head.next,4);
  assert.equal(head.reach,'D01');
  state = next(state,{ evidence:'截点之后' });
  const tail = events(state,{ version:at,take:40,after:head.next,reach:'D01' });
  assert.equal(tail.next,null);
  assert.equal(tail.page[0].seq,5);
  assert.equal(tail.page.at(-1).seq,at);
  assert.equal(tail.page.length,19);
  assert.ok(tail.page.every(row => row.reach === 'D01'));
  assert.ok(tail.page.every(row => row.evidence !== '截点之后'));
  assert.throws(() => events(state,{ version:at,after:at+1 }),{ code:'number' });
  assert.throws(() => events(state,{ take:61 }),{ code:'number' });
  assert.throws(() => events(state,{ reach:'Y01' }),{ code:'missing' });
  assert.equal(events(state,{ reach:'X02' }).page.length,0);
});

test('当前席位核查与原据独立，完整登记后才准结案',() => {
  let state = next(blank(),{ actor:'T1',level:'monthly',finding:'clear',reading:20 });
  state = draw(state,{ depth:1 });
  const stamp = manifest(state,'S001').checksum;
  const close = { actor:'C1',action:'end',book:'S001',evidence:'本轮复核结束' };
  assert.throws(() => next(state,close),{ code:'coverage' });
  assert.throws(() => grade(state,{ actor:'T1' }),{ code:'scope' });
  assert.throws(() => grade(state,{ reach:'D04' }),{ code:'seat' });
  assert.throws(() => grade(state,{ grade:'confirmed',reading:3 }),{ code:'water' });
  state = grade(state,{ grade:'mismatch',reading:3 });
  assert.throws(() => grade(state,{ grade:'confirmed' }),{ code:'seat' });
  state = grade(state,{ reach:'X01',grade:'pending',evidence:'现场依据待回查',reading:10 });
  const current = manifest(state,'S001');
  assert.deepEqual(current.review.totals,{ confirmed:0,pending:1,mismatch:1,unvisited:0 });
  assert.equal(current.review.checked[0].reference,1);
  assert.equal(current.review.checked[1].reference,null);
  state = next(state,close);
  assert.equal(manifest(state,'S001').review.closed.seq,5);
  assert.equal(manifest(state,'S001').checksum,stamp);
  assert.throws(() => next(state,close),{ code:'locked' });
  assert.throws(() => grade(state),{ code:'locked' });
  assert.equal(state.events.at(-1).action,'end');
});

test('CSV 保留原依据中的引号以及带有公式前缀的普通文字',() => {
  const state = draw(next(blank(),{ actor:'T1',level:'monthly',evidence:'=井"边"' }));
  const csv = download(state,'S001');
  assert.ok(csv.startsWith('\ufeff"册号","S001","冻结版本","2"'));
  assert.ok(csv.includes('"\'=井""边"""'));
  assert.ok(csv.endsWith('\r\n'));
  assert.equal(csv.split('\r\n').length,7);
  assert.throws(() => download(state,'S999'),{ code:'missing' });
});

test('多个数据库连接竞争，重启以后同编号还会返回同一回执',async () => {
  const folder = await mkdtemp(join(tmpdir(),'canal-records-'));
  const path = join(folder,'state.sqlite3');
  try {
    const book = openBook(path);
    const second = openBook(path);
    let receipt;
    try {
      const input = { ...observe,revision:0,day:0 };
      const pending = book.write('first-report',input);
      receipt = pending.body;
      assert.equal(pending.repeated,false);
      assert.equal(receipt.case,'C0001');
      assert.equal(receipt.revision,1);
      assert.throws(() => second.write('competing-report',{ ...input,reach:'D02' }),{ code:'stale' });
      assert.throws(() => second.write('first-report',{ ...input,reach:'D02' }),{ code:'reuse' });
      assert.throws(() => second.write('x',input),{ code:'id' });
      const assigned = second.write('town-assign',{ revision:1,day:0,action:'assign',actor:'T1',
        note:'处理主闸',id:'C0001',person:'A1',deadline:2 });
      assert.equal(assigned.body.owner,'A1');
      assert.equal(book.current().revision,2);
    } finally { second.close(); book.close(); }
    const reopened = openBook(path);
    try {
      const same = reopened.write('first-report',{ revision:0,day:0,...observe });
      assert.equal(same.repeated,true);
      assert.deepEqual(same.body,receipt);
      assert.equal(reopened.current().revision,2);
      assert.equal(reopened.current().events.length,2);
      assert.equal(reopened.current().nextCase,2);
      assert.equal(reopened.current().cases.C0001.phase,'assigned');
    } finally { reopened.close(); }
  } finally { await rm(folder,{ recursive:true,force:true }); }
});
