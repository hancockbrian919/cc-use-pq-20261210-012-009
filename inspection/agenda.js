import { holders, indexed } from './network.js';
import { overview, restrictions } from './status.js';
import { member } from '../repair/rules.js';

function weight(spot) {
  return (spot.blockers.length ? 8 : 0) + (spot.high ? 3 : 0) + (spot.state === 'due' ? 2 : 0);
}
export function agenda(state,actor,day) {
  const { village } = member(holders,actor,'巡查岗位');
  const toVisit = overview(state,village,'daily',day).filter(row => row.state === 'due' || row.blockers.length)
    .sort((a,b) => weight(b)-weight(a) || a.id.localeCompare(b.id)).map(row => ({
      id:row.id,name:row.name, cause:row.blockers.length ? '核对供水受限' : '完成今日巡查',
      blockers:row.blockers.map(item => item.id),
    }));
  const toCheck = Object.values(state.cases).filter(row => row.phase !== 'closed'
    && indexed[row.reach].village === village).map(work => ({
    case:work.id,name:indexed[work.reach].name,phase:work.phase,
    remaining:work.deadline === null ? null : work.deadline-day,
    current:work.caretaker === actor && work.phase === 'assigned',
    obstructed:restrictions(state,work.reach).some(row => row.id !== work.id),
  })).sort((a,b) => Number(b.current)-Number(a.current)
    || (a.remaining ?? Infinity)-(b.remaining ?? Infinity) || a.case.localeCompare(b.case));
  return { day,village,actor,toVisit,toCheck };
}
