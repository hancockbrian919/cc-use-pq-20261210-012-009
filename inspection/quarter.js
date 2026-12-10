import { count, member, memo, need } from '../repair/rules.js';

export const grades = { confirmed:'核实相符', mismatch:'发现差异', pending:'证据待补' };

function openBook(state, raw) {
  need(raw.actor === 'C1','scope','市级抽查岗负责登记核查和结案',403);
  const book = member(state.samples,raw.book,'抽查册');
  need(!book.closed,'locked','本册已结案',409);
  return book;
}
export function decision(state, raw) {
  const book = openBook(state,raw);
  const spot = book.sample.find(row => row.reach === raw.reach);
  need(spot,'seat','只能核查本册选中的席位',404);
  const records = state.inspections[book.id] ??= {};
  need(!Object.hasOwn(records,spot.reach),'seat','本席位已核查',409);
  const grade = raw.grade;
  member(grades,grade,'核查结论');
  const reading = count(raw.reading,'现场读数',0,300);
  if (grade === 'confirmed' && spot.coverage === 'clear') {
    need(reading >= 10,'water','现场水位不支持原正常结论',409);
  }
  const result = { book:book.id, reach:spot.reach, grade, reading, day:raw.day,
    reference:spot.observed, seq:state.revision+1, evidence:memo(raw.evidence,'核查依据') };
  records[spot.reach] = result;
  return result;
}
export function closeBook(state, raw) {
  const book = openBook(state,raw);
  const records = state.inspections[book.id] ?? {};
  const unfinished = book.sample.filter(row => !Object.hasOwn(records,row.reach)).map(row => row.reach);
  need(!unfinished.length,'coverage','应先为每个席位登记结论',409,{ unfinished });
  book.closed = { day:raw.day, seq:state.revision+1, outcome:memo(raw.evidence,'结案依据') };
  return { book:book.id, closed:book.closed, snapshot:book.checksum };
}
export function quarter(state,book) {
  const checked = Object.values(state.inspections[book.id] ?? {});
  const totals = { confirmed:0,pending:0,mismatch:0,unvisited:book.sample.length-checked.length };
  for (const row of checked) totals[row.grade]++;
  return { totals,checked,closed:book.closed ?? null };
}
