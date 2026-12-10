import { clocks, holders, indexed, issues, journalLabels } from '../inspection/network.js';
import { keyFor, restrictions } from '../inspection/status.js';
import { closeBook, decision } from '../inspection/quarter.js';
import { draw } from '../inspection/audit.js';
import { concludeReview, ensureReviewStore, reconcileReviews } from '../inspection/review.js';
import { count, member, memo, need, requireVersion } from './rules.js';

export function blank() {
  return { revision: 0, day: 0, nextCase: 1, nextSample: 1, nextReview: 1,
    observations: {}, cases: {}, samples: {}, inspections: {}, events: [],
    reviews: { units: {}, queue: [], nextOrder: 1 } };
}
function authorization(actor, expected) {
  need(actor === expected, 'scope', '该岗位不能办理此动作', 403);
}
function phase(work, expected) {
  need(work.phase === expected, 'phase', '案卷状态已改变，请回读', 409, { phase: work.phase });
}
function evidence(raw) {
  return memo(raw.evidence, '现场依据');
}

function observe(state, raw) {
  const reach = member(indexed, raw.reach, '设施');
  const who = holders[raw.actor];
  member(clocks, raw.level, '巡查周期');
  if (raw.level === 'daily') {
    need(who.village === reach.village, 'scope', '仅可巡查本村设施', 403);
  } else authorization(raw.actor, 'T1');
  const pressure = count(raw.reading, '水位（厘米）', 0, 300);
  const found = raw.finding;
  const entry = { reach: reach.id, level: raw.level, actor: raw.actor, day: raw.day,
    seq: state.revision + 1, evidence: evidence(raw), reading: pressure, finding: found, case: null };
  const scope = keyFor(reach.id, raw.level);
  const prior = state.observations[scope];
  const block = restrictions(state, reach.id);
  need(!prior || prior.day <= raw.day, 'date', '不能覆盖较新的现场观察', 409);
  if (found === 'clear') {
    need(block.length === 0 && pressure >= 10, 'water', '设施供水受限，不能登记正常', 409, { blockers: block });
  } else if (found === 'restricted') {
    need(block.length > 0, 'cause', '没有影响当前设施的在办故障', 409);
  } else {
    member(issues, found, '现象');
    const open = Object.values(state.cases).find(work => work.reach === reach.id && work.phase !== 'closed');
    if (open) {
      need(open.issue === found, 'case', '同处已有在办的另一现象，请先核实', 409, { id: open.id });
      entry.case = open.id;
    } else {
      const id = 'C' + String(state.nextCase++).padStart(4,'0');
      state.cases[id] = {
        id, reach: reach.id, issue: found, phase: 'new', opened: raw.day,
        openedBy: raw.actor, firstEvidence: entry.evidence, caretaker: null, deadline: null,
        attempts: [], verified: null,
      };
      entry.case = id;
    }
  }
  state.observations[scope] = entry;
  return { reach: reach.id, level:raw.level, case: entry.case, measure: pressure, evidence: entry.evidence, outcome: found };
}

function assign(state, raw) {
  authorization(raw.actor, 'T1');
  const work = member(state.cases, raw.id, '案卷');
  phase(work, 'new');
  const keeper = member(holders, raw.person, '维修岗');
  need(keeper.village === indexed[work.reach].village, 'scope', '请选择本村维修岗', 403);
  work.caretaker = raw.person;
  work.deadline = count(raw.deadline, '计划完修日', raw.day, raw.day + 30);
  work.phase = 'assigned';
  return { case: work.id, reach: work.reach, deadline: work.deadline, owner: work.caretaker };
}

function repair(state, raw) {
  const work = member(state.cases, raw.id, '案卷');
  phase(work, 'assigned');
  authorization(raw.actor, work.caretaker);
  const attempt = { day: raw.day, actor: raw.actor, evidence: evidence(raw),
    reading: count(raw.reading, '实修读数', 0, 300), inspect: null };
  work.attempts.push(attempt);
  work.phase = 'test';
  return { case: work.id, reach: work.reach, attempt: work.attempts.length, evidence: attempt.evidence };
}

function verify(state, raw) {
  authorization(raw.actor, 'T1');
  const work = member(state.cases, raw.id, '案卷');
  phase(work, 'test');
  const attempt = work.attempts.at(-1);
  const reading = count(raw.reading, '复验水位', 0, 300);
  const obstruction = restrictions(state, work.reach).filter(row => row.id !== work.id);
  if (raw.pass === true) {
    need(reading >= 10, 'water', '复验水位不足，不能恢复', 409);
    need(!obstruction.length, 'upstream', '上游仍有受限案卷', 409, { blockers: obstruction });
  } else need(raw.pass === false, 'result', '应选择是否通过复验');
  attempt.inspect = { actor: raw.actor, day: raw.day, reading, evidence: evidence(raw), pass: raw.pass };
  work.phase = raw.pass ? 'closed' : 'assigned';
  if (raw.pass) work.verified = raw.day;
  return { case: work.id, reach: work.reach, phase: work.phase, evidence: attempt.inspect.evidence, reading };
}

function sample(state, raw) {
  authorization(raw.actor, 'C1');
  const manifest = draw(state, raw);
  state.samples[manifest.id] = manifest;
  state.nextSample++;
  return { sample: manifest.id, checksum: manifest.checksum, spots: manifest.sample.length };
}

const commands = { observe, assign, repair, verify, sample, check:decision, end:closeBook, review:concludeReview };

export function apply(input, raw) {
  requireVersion(raw, input);
  member(holders, raw.actor, '办理岗位');
  const day = count(raw.day, '现场日', input.day, 730);
  const command = member(commands, raw.action, '工作动作');
  const note = memo(raw.note, '办理说明');
  const state = structuredClone(input);
  ensureReviewStore(state);
  const result = command(state, raw);
  state.day = day;
  state.revision++;
  state.events.push({ seq: state.revision, actor: raw.actor, day, action: raw.action,
    label: journalLabels[raw.action], note, ...result });
  reconcileReviews(state);
  return { state, receipt: { revision: state.revision, action: raw.action, ...result } };
}
