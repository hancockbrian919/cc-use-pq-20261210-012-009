import { indexed, reaches } from './network.js';
import { cadence, restrictions } from './status.js';

function workload(record, day) {
  if (record.phase === 'closed') return 'resolved';
  if (record.deadline !== null && record.deadline < day) return 'overdue';
  return record.phase;
}

function summaryByVillage(state, day, cases, network) {
  const groups = new Map();
  for (const location of network) {
    const stats = groups.get(location.village) ?? {
      village:location.village, facilities:0, overdue:0, new:0, assigned:0,
      test:0, resolved:0, unresolved:0, constrained:0, readyForReview:0, missingMonthly:0,
    };
    stats.facilities++;
    if (location.blockers.length) stats.constrained++;
    if (location.monthly === 'due') stats.missingMonthly++;
    groups.set(location.village,stats);
  }
  for (const item of cases) {
    const group = groups.get(indexed[item.reach].village);
    group[workload(item,day)]++;
    if (item.phase !== 'closed') group.unresolved++;
    if (item.phase === 'test' && !restrictions(state,item.reach)
        .some(row => row.id !== item.id)) group.readyForReview++;
  }
  return [...groups.values()];
}

export function maintenance(state, day = state.day) {
  const traced = reaches.map(row => ({
    id:row.id, name:row.name, village:row.village, upstream:row.upstream,
    monthly:cadence(state,row,'monthly',day).state,
    daily:cadence(state,row,'daily',day).state,
    blockers:restrictions(state,row.id),
  }));
  const cases = Object.values(state.cases);
  const owners = new Map();
  for (const work of cases) {
    if (!work.caretaker || work.phase === 'closed') continue;
    const current = owners.get(work.caretaker) ?? { actor:work.caretaker, waiting:0, inRepair:0, past:0 };
    if (work.phase === 'test') current.waiting++;
    if (work.phase === 'assigned') current.inRepair++;
    if (work.deadline < day) current.past++;
    owners.set(work.caretaker,current);
  }
  return { revision:state.revision, day, villages:summaryByVillage(state,day,cases,traced), reaches:traced,
    maintainers:[...owners.values()] };
}
