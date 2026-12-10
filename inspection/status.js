import { chain, clocks, issues, reaches } from './network.js';

export function restrictions(state, id) {
  const ids = new Set([id, ...chain(id)]);
  return Object.values(state.cases)
    .filter(work => ids.has(work.reach) && work.phase !== 'closed' && issues[work.issue].interrupts)
    .map(work => ({ id: work.id, reach: work.reach, phase: work.phase }));
}

export function keyFor(reach, level) {
  return level + ':' + reach;
}

export function cadence(state, reach, level, day) {
  const record = state.observations[keyFor(reach.id, level)];
  const span = clocks[level].interval;
  const period = Math.floor(day / span);
  const inPeriod = record && Math.floor(record.day / span) === period;
  if (!inPeriod) return { state: 'due', period, since: period * span, current: null };
  if (record.finding === 'restricted') {
    return { state: 'restricted', period, since: period * span, current: record };
  }
  return { state: record.finding === 'clear' ? 'clear' : 'flagged', period, since: period * span, current: record };
}

export function overview(state, village, level, day) {
  return reaches.filter(reach => !village || reach.village === village).map(reach => ({
    ...reach, ...cadence(state, reach, level, day), blockers: restrictions(state, reach.id),
  }));
}

export function breakdown(rows) {
  return rows.reduce((totals, row) => {
    totals[row.state]++;
    if (row.blockers.length) totals.interrupted++;
    return totals;
  }, { due: 0, restricted: 0, flagged: 0, clear: 0, interrupted: 0 });
}
