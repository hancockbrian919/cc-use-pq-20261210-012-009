import { createHash } from 'node:crypto';
import { overview } from './status.js';
import { count, need } from '../repair/rules.js';

function order(a, b) {
  return Number(b.blockers.length > 0) - Number(a.blockers.length > 0)
    || Number(b.high) - Number(a.high)
    || a.id.localeCompare(b.id);
}

export function draw(state, input) {
  const day = count(input.day, '抽查日', state.day, 730);
  const depth = count(input.depth, '每村席位', 1, 4);
  const rows = overview(state, null, 'monthly', day).sort(order);
  const places = [...new Set(rows.map(row => row.village))].sort();
  const sample = places.flatMap(village => rows.filter(row => row.village === village).slice(0, depth)).map(row => ({
    reach: row.id, name: row.name, village: row.village, priority: row.high,
    basis: row.blockers.map(item => item.id), observed: row.current?.seq ?? null,
    coverage: row.state, reason: row.blockers.length ? '供水受限' : row.high ? '重点设施' : '常规轮查',
  }));
  const manifest = {
    id: 'S' + String(state.nextSample).padStart(3,'0'), day, depth, revision: state.revision + 1,
    inspectedThrough: state.revision, population: rows.map(row => row.id).sort(), sample,
  };
  const checksum = createHash('sha256').update(JSON.stringify(manifest)).digest('hex');
  need(sample.length > 0, 'empty', '当前没有可抽查设施', 409);
  return { ...manifest, checksum };
}
