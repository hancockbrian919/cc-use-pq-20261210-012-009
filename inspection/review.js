import { createHash } from 'node:crypto';
import { chain, indexed, issues, reaches } from './network.js';
import { Denied, count, member, memo, need } from '../repair/rules.js';

// 演练时钟以每 30 个现场日为一个复查月（与镇级月排、巡查日历一致）。
export const MONTH_DAYS = 30;
export const MAX_MONTH = Math.floor(730 / MONTH_DAYS);
export const FIELD_ACTIONS = ['observe', 'assign', 'repair', 'verify'];

export const reviewGrades = {
  verified: '恢复时长核实',
  revised: '时长更正',
  pending: '依据待补',
};

export function reviewKey(month, reach) {
  return month + '|' + reach;
}

export function monthWindow(month) {
  const m = count(month, '核查月份', 0, MAX_MONTH);
  const from = m * MONTH_DAYS;
  return { month: m, from, until: Math.min(730, from + MONTH_DAYS - 1) };
}

// 渠系以无上游的渠首为根，下游按 network.chain 闭合。
export function systemCatalog() {
  return reaches.filter(row => row.upstream === null).map(root => ({
    id: root.id,
    name: root.village + '渠系',
    village: root.village,
    root: root.id,
    reachIds: reaches.filter(row => row.id === root.id || chain(row.id).includes(root.id))
      .map(row => row.id),
  }));
}

function rootOf(reachId) {
  const reach = indexed[reachId];
  if (!reach) return null;
  if (reach.upstream === null) return reach.id;
  return chain(reachId).at(-1);
}

export function resolveSystem(state, win, options = {}, catalog = systemCatalog()) {
  const raw = options.system ?? options.village ?? options.reach ?? '';
  if (raw) {
    const byId = catalog.find(sys => sys.id === raw);
    if (byId) return byId;
    const byVillage = catalog.find(sys => sys.village === raw);
    if (byVillage) return byVillage;
    if (indexed[raw]) {
      const root = rootOf(raw);
      const found = catalog.find(sys => sys.id === root || sys.reachIds.includes(raw));
      if (found) return found;
    }
    throw new Denied('missing', '找不到指定渠系', 404);
  }
  // 未指定渠系时，优先落在本复查月已有待重核次序的渠系。
  const queued = (state.reviews?.queue ?? [])
    .filter(row => row.status === 'pending' && row.month === win.month)
    .sort((a, b) => a.order - b.order)[0];
  if (queued) return catalog.find(sys => sys.id === queued.system) ?? catalog[0];
  // 否则取当前时间窗内现场事件最多的同一渠系。
  let best = catalog[0];
  let bestCount = -1;
  for (const sys of catalog) {
    const total = state.events.filter(event =>
      event.day >= win.from && event.day <= win.until
      && event.reach && sys.reachIds.includes(event.reach)).length;
    if (total > bestCount) { best = sys; bestCount = total; }
  }
  return best;
}

function verifyEvents(state, work) {
  return state.events.filter(event => event.case === work.id && event.action === 'verify');
}

// 案卷的完整阻断—放行事实。实际放行只认末次复验通过（work.verified / phase=closed 的复验事件），
// 首次实修、被退回的复验都不能作为下游恢复依据。
export function buildEpisode(state, work) {
  const events = state.events.filter(event => event.case === work.id);
  const opening = events.find(event => event.action === 'observe') ?? events[0] ?? null;
  const verifies = verifyEvents(state, work);
  const attempts = work.attempts.map((attempt, index) => {
    const inspect = attempt.inspect ?? null;
    let inspectSeq = null;
    if (inspect) {
      const matched = verifies.find(event => event.day === inspect.day && event.evidence === inspect.evidence)
        ?? verifies[index] ?? null;
      inspectSeq = matched?.seq ?? null;
    }
    return {
      index: index + 1, day: attempt.day, actor: attempt.actor,
      evidence: attempt.evidence, reading: attempt.reading,
      inspect: inspect ? {
        day: inspect.day, pass: inspect.pass, reading: inspect.reading,
        evidence: inspect.evidence, seq: inspectSeq,
      } : null,
    };
  });
  const releaseEvent = verifies.find(event => event.phase === 'closed') ?? null;
  const passedInspect = attempts.map(attempt => attempt.inspect).find(inspect => inspect?.pass) ?? null;
  const rejected = attempts.filter(attempt => attempt.inspect && attempt.inspect.pass === false).length;
  return {
    case: work.id, reach: work.reach, issue: work.issue,
    issueLabel: issues[work.issue].label, phase: work.phase,
    openedDay: work.opened, openedSeq: opening?.seq ?? null, openingEvidence: work.firstEvidence,
    releaseDay: work.verified ?? null,
    releaseSeq: releaseEvent?.seq ?? (passedInspect?.seq ?? null),
    releaseEvidence: releaseEvent?.evidence ?? passedInspect?.evidence ?? null,
    duration: work.verified === null ? null : work.verified - work.opened,
    attempts, rejected,
  };
}

// 影响某渠段供水的中断类案卷：本渠段或其上游渠首链上的故障。
function affectingWorks(state, reachId) {
  const ids = new Set([reachId, ...chain(reachId)]);
  return Object.values(state.cases)
    .filter(work => ids.has(work.reach) && issues[work.issue].interrupts);
}

function episodeTouchesWindow(episode, win) {
  return (episode.openedDay >= win.from && episode.openedDay <= win.until)
    || (episode.releaseDay !== null && episode.releaseDay >= win.from && episode.releaseDay <= win.until)
    || (episode.openedDay < win.from && (episode.releaseDay === null || episode.releaseDay > win.until));
}

function canonicalFacts(facts) {
  return JSON.stringify(facts);
}

// 计算某复查月、某渠段的时段核查事实与版本指纹。指纹覆盖放行事实和落入本单元范围的全部现场版次，
// 因此补入任何相关现场依据都会使已登记结论变为“需要重核”。
function buildFacts(state, win, sys, reachId) {
  const episodes = affectingWorks(state, reachId)
    .map(work => buildEpisode(state, work))
    .filter(episode => episodeTouchesWindow(episode, win))
    .sort((a, b) => a.openedDay - b.openedDay || a.case.localeCompare(b.case));
  const caseIds = new Set(episodes.map(episode => episode.case));
  const fieldSeqs = state.events
    .filter(event => FIELD_ACTIONS.includes(event.action) && (
      (event.day >= win.from && event.day <= win.until && event.reach === reachId)
      || (event.case && caseIds.has(event.case))))
    .map(event => event.seq)
    .sort((a, b) => a - b);
  const closed = episodes.filter(episode => episode.releaseDay !== null);
  const openCount = episodes.length - closed.length;
  const blockDay = episodes.length ? Math.min(...episodes.map(episode => episode.openedDay)) : null;
  const releaseDay = episodes.length && openCount === 0
    ? Math.max(...closed.map(episode => episode.releaseDay)) : null;
  const facts = {
    month: win.month, from: win.from, until: win.until, system: sys.id, reach: reachId,
    blockDay, releaseDay,
    duration: blockDay === null || releaseDay === null ? null : releaseDay - blockDay,
    episodes, fieldSeqs,
  };
  return { ...facts, fp: createHash('sha256').update(canonicalFacts(facts)).digest('hex') };
}

function episodeBrief(episode) {
  return {
    case: episode.case, reach: episode.reach, issueLabel: episode.issueLabel, phase: episode.phase,
    openedDay: episode.openedDay, openedSeq: episode.openedSeq,
    releaseDay: episode.releaseDay, releaseSeq: episode.releaseSeq,
    duration: episode.duration, attempts: episode.attempts.length, rejected: episode.rejected,
  };
}

function basisBrief(snapshot) {
  if (!snapshot) return null;
  return {
    month: snapshot.month, reach: snapshot.reach, system: snapshot.system,
    blockDay: snapshot.blockDay, releaseDay: snapshot.releaseDay, duration: snapshot.duration,
    fieldSeqs: snapshot.fieldSeqs ?? [],
    episodes: (snapshot.episodes ?? []).map(episode => ({
      case: episode.case, openedDay: episode.openedDay, releaseDay: episode.releaseDay,
      duration: episode.duration, rejected: episode.rejected,
      openedSeq: episode.openedSeq, releaseSeq: episode.releaseSeq,
      openingEvidence: episode.openingEvidence, releaseEvidence: episode.releaseEvidence,
    })),
  };
}

function compactRecord(record) {
  return {
    id: record.id, grade: record.grade, gradeLabel: reviewGrades[record.grade] ?? record.grade,
    evidence: record.evidence, note: record.note, day: record.day, seq: record.seq,
    basis: basisBrief(record.snapshot),
  };
}

export function ensureReviewStore(state) {
  if (!state.reviews || typeof state.reviews !== 'object') state.reviews = { units: {}, queue: [], nextOrder: 1 };
  if (!state.reviews.units || typeof state.reviews.units !== 'object') state.reviews.units = {};
  if (!Array.isArray(state.reviews.queue)) state.reviews.queue = [];
  if (!Number.isSafeInteger(state.reviews.nextOrder) || state.reviews.nextOrder < 1) state.reviews.nextOrder = 1;
  if (!Number.isSafeInteger(state.nextReview) || state.nextReview < 1) state.nextReview = 1;
  return state.reviews;
}

export function reviewRow(state, win, sys, reachId) {
  member(indexed, reachId, '渠段');
  need(sys.reachIds.includes(reachId), 'scope', '该渠段不属于所选渠系', 403);
  const facts = buildFacts(state, win, sys, reachId);
  const key = reviewKey(win.month, reachId);
  const unit = state.reviews?.units?.[key] ?? null;
  const history = unit?.history ?? [];
  const latest = history.at(-1) ?? null;
  const queueItem = state.reviews?.queue?.find(row => row.key === key && row.status === 'pending') ?? null;
  const stale = !!latest && latest.fp !== facts.fp;
  const recheck = stale || !!queueItem;
  const reason = queueItem?.reason
    ?? (stale ? '已登记结论采用的原据之后出现补入依据，恢复时长可能变化' : null);
  const reach = indexed[reachId];
  return {
    reach: reachId, name: reach.name, kind: reach.kind, village: reach.village,
    upstream: reach.upstream, level: chain(reachId).length,
    blockDay: facts.blockDay, releaseDay: facts.releaseDay, duration: facts.duration,
    state: facts.episodes.length === 0 ? 'none' : facts.releaseDay === null ? 'open' : 'released',
    episodeCount: facts.episodes.length,
    rejectedCount: facts.episodes.reduce((sum, episode) => sum + episode.rejected, 0),
    episodes: facts.episodes.map(episodeBrief),
    fp: facts.fp,
    conclusion: latest ? compactRecord(latest) : null,
    history: history.map(compactRecord),
    recheck, reason, queueOrder: queueItem?.order ?? null,
  };
}

function queueItemView(row, rank) {
  return {
    rank, order: row.order, key: row.key, month: row.month, reach: row.reach,
    name: indexed[row.reach]?.name ?? row.reach, system: row.system,
    kind: row.kind ?? 'recheck', reason: row.reason,
    raisedSeq: row.raisedSeq, raisedDay: row.raisedDay, status: row.status,
  };
}

// 待复核次序：持久化的重核队列按登记先后（order）排列；尚未登记结论但窗内有阻断案卷的渠段
// 作为“待核查”追加在其后，次序同样可查。
export function reviewQueue(state, win, sys) {
  const persisted = (state.reviews?.queue ?? [])
    .filter(row => row.status === 'pending' && row.month === win.month && row.system === sys.id)
    .sort((a, b) => a.order - b.order)
    .map((row, index) => queueItemView(row, index + 1));
  const keys = new Set(persisted.map(row => row.key));
  const derived = sys.reachIds
    .map(reachId => reviewRow(state, win, sys, reachId))
    .filter(row => !row.conclusion && row.episodeCount > 0 && !keys.has(reviewKey(win.month, row.reach)))
    .sort((a, b) => a.reach.localeCompare(b.reach))
    .map((row, index) => ({
      rank: persisted.length + index + 1, order: null, key: reviewKey(win.month, row.reach),
      month: win.month, reach: row.reach, name: row.name, system: sys.id,
      kind: 'new', reason: '本复查窗内有 ' + row.episodeCount + ' 份阻断案卷，尚未登记时段结论',
      raisedSeq: null, raisedDay: null, status: 'pending',
    }));
  return [...persisted, ...derived];
}

function currentMonth(state) {
  return Math.min(MAX_MONTH, Math.floor((state.day ?? 0) / MONTH_DAYS));
}
function monthOption(value, state, all = false) {
  if (value === undefined || value === null || value === '' || Number.isNaN(value)) {
    return all ? null : currentMonth(state);
  }
  return monthWindow(value).month;
}

function resolveWindowAndSystem(state, options) {
  const win = monthWindow(monthOption(options.month, state));
  const catalog = systemCatalog();
  const sys = resolveSystem(state, win, options, catalog);
  return { win, catalog, sys };
}

export function reviewPage(state, options = {}) {
  const { win, catalog, sys } = resolveWindowAndSystem(state, options);
  const rows = sys.reachIds.map(reachId => reviewRow(state, win, sys, reachId));
  const queue = reviewQueue(state, win, sys);
  return {
    revision: state.revision, day: state.day,
    month: win.month, from: win.from, until: win.until,
    systems: catalog.map(({ id, name, village }) => ({ id, name, village })),
    system: sys.id, systemName: sys.name,
    queue, rows,
    totals: {
      reaches: rows.length,
      episodes: rows.reduce((sum, row) => sum + row.episodeCount, 0),
      recheck: rows.filter(row => row.recheck).length,
      concluded: rows.filter(row => row.conclusion).length,
      queuePending: queue.length,
    },
  };
}

export function reviewQueueView(state, options = {}) {
  const month = monthOption(options.month, state, true);
  let systemId = null;
  if (options.system || options.village || options.reach) {
    const { sys } = resolveWindowAndSystem(state, {
      month: month ?? Math.floor((state.day ?? 0) / MONTH_DAYS),
      system: options.system, village: options.village, reach: options.reach,
    });
    systemId = sys.id;
  }
  const queue = (state.reviews?.queue ?? [])
    .filter(row => row.status === 'pending')
    .filter(row => month === null || row.month === month)
    .filter(row => !systemId || row.system === systemId)
    .sort((a, b) => a.order - b.order)
    .map((row, index) => queueItemView(row, index + 1));
  return { revision: state.revision, day: state.day, queue };
}

function publicEvent(event) {
  return {
    seq: event.seq, day: event.day, actor: event.actor, action: event.action,
    label: event.label, reach: event.reach ?? null, case: event.case ?? null,
    evidence: event.evidence ?? null, note: event.note ?? null,
    measure: event.measure ?? null, outcome: event.outcome ?? null,
  };
}

function impactRow(state, win, sys, reachId, selectedId) {
  const episodes = affectingWorks(state, reachId)
    .map(work => buildEpisode(state, work))
    .filter(episode => episodeTouchesWindow(episode, win));
  const findings = state.events
    .filter(event => event.action === 'observe' && event.reach === reachId
      && event.day >= win.from && event.day <= win.until)
    .slice(-3)
    .map(event => ({ seq: event.seq, day: event.day, outcome: event.outcome, evidence: event.evidence }));
  let relation = '同系渠段';
  if (reachId === selectedId) relation = '本渠段';
  else if (chain(selectedId).includes(reachId)) relation = '上游';
  else if (chain(reachId).includes(selectedId)) relation = '下游';
  return {
    reach: reachId, name: indexed[reachId].name, kind: indexed[reachId].kind,
    relation, findings,
    blockers: episodes.map(episode => ({
      case: episode.case, issueLabel: episode.issueLabel, phase: episode.phase,
      released: episode.releaseDay !== null, releaseDay: episode.releaseDay,
    })),
    episodes: episodes.map(episodeBrief),
  };
}

// 按需证据：严格限定当前复查月时间窗；案卷时间线保留跨月起点并标注窗口外，
// 但不返回、不切换到其他月份的复查结果。
export function reviewEvidence(state, options = {}) {
  const { win, sys } = resolveWindowAndSystem(state, options);
  const reach = member(indexed, options.reach ?? sys.reachIds[0], '渠段');
  const reachId = reach.id;
  need(sys.reachIds.includes(reachId), 'scope', '该渠段不属于所选渠系', 403);
  const after = count(options.after ?? 0, '起始记录', 0, state.revision);
  const take = count(options.take ?? 20, '每页条数', 1, 60);
  const records = state.events
    .filter(event => event.seq > after && event.seq <= state.revision
      && FIELD_ACTIONS.includes(event.action)
      && event.day >= win.from && event.day <= win.until
      && event.reach && sys.reachIds.includes(event.reach))
    .sort((a, b) => a.seq - b.seq);
  const page = records.slice(0, take);
  const key = reviewKey(win.month, reachId);
  const unit = state.reviews?.units?.[key] ?? null;
  return {
    revision: state.revision, day: state.day,
    month: win.month, from: win.from, until: win.until,
    system: sys.id, systemName: sys.name,
    reach: reachId, name: indexed[reachId].name,
    scopeNote: '证据按第 ' + win.from + '–' + win.until + ' 日当前复查窗核对；跨月案卷的起堵与放行原据单独标注，不切换其他月份。',
    impact: sys.reachIds.map(id => impactRow(state, win, sys, id, reachId)),
    episodes: buildFacts(state, win, sys, reachId).episodes.map(episode => ({
      ...episode,
      inWindow: episode.openedDay >= win.from && episode.openedDay <= win.until,
    })),
    history: (unit?.history ?? []).map(record => ({
      id: record.id, grade: record.grade, gradeLabel: reviewGrades[record.grade],
      evidence: record.evidence, note: record.note, day: record.day, seq: record.seq,
      snapshot: record.snapshot, fp: record.fp,
    })),
    events: { page: page.map(publicEvent), next: records.length > take ? page.at(-1).seq : null },
  };
}

// 镇岗登记某复查月、某渠段的时段结论；结论为追加版本，旧结论及其采用原据永久保留。
export function concludeReview(state, raw) {
  need(raw.actor === 'T1', 'scope', '时段核查由镇管护岗登记结论', 403);
  const win = monthWindow(raw.month);
  const reach = member(indexed, raw.reach, '渠段');
  const grade = member(reviewGrades, raw.grade, '核查结论');
  const evidence = memo(raw.evidence, '核查依据');
  ensureReviewStore(state);
  const catalog = systemCatalog();
  const sys = catalog.find(item => item.reachIds.includes(reach.id));
  need(!!sys, 'scope', '找不到该渠段所属渠系', 404);
  const facts = buildFacts(state, win, sys, reach.id);
  const key = reviewKey(win.month, reach.id);
  const unit = state.reviews.units[key] ??= {
    key, month: win.month, reach: reach.id, system: sys.id, history: [],
  };
  const id = 'R' + String(state.nextReview).padStart(4, '0');
  const seq = state.revision + 1;
  const record = {
    id, grade, evidence,
    note: typeof raw.note === 'string' ? raw.note.trim() : '',
    day: raw.day, seq, revision: seq,
    month: win.month, reach: reach.id, system: sys.id,
    snapshot: { ...facts }, fp: facts.fp,
  };
  unit.history.push(record);
  unit.system = sys.id;
  for (const item of state.reviews.queue) {
    if (item.key === key && item.status === 'pending') {
      item.status = 'done';
      item.resolvedSeq = seq;
      item.resolvedDay = raw.day;
    }
  }
  state.nextReview += 1;
  return {
    review: id, key, month: win.month, reach: reach.id, grade, seq,
    blockDay: facts.blockDay, releaseDay: facts.releaseDay, duration: facts.duration,
  };
}

// 每次办理后对账：已登记结论的指纹若因补入依据而变化，就按发现先后排入待重核次序。
export function reconcileReviews(state) {
  if (!state.reviews?.units) return;
  for (const unit of Object.values(state.reviews.units)) {
    const [monthText, reachId] = String(unit.key).split('|');
    const month = Number(monthText);
    if (!Number.isInteger(month) || !indexed[reachId]) continue;
    const win = monthWindow(month);
    const catalog = systemCatalog();
    const sys = catalog.find(item => item.id === unit.system)
      ?? catalog.find(item => item.reachIds.includes(reachId));
    if (!sys) continue;
    const facts = buildFacts(state, win, sys, reachId);
    const latest = unit.history.at(-1);
    if (!latest || latest.fp === facts.fp) continue;
    const existing = state.reviews.queue.find(item => item.key === unit.key && item.status === 'pending');
    let reason;
    const oldSeqs = new Set(latest.snapshot?.fieldSeqs ?? []);
    const added = facts.fieldSeqs.filter(seq => !oldSeqs.has(seq));
    const addedEvent = added.map(seq => state.events.find(event => event.seq === seq)).filter(Boolean).at(-1);
    if (addedEvent) {
      reason = '已核时段后补入第 ' + addedEvent.seq + ' 版' + (addedEvent.label || '现场')
        + '依据（第 ' + addedEvent.day + ' 日），可能影响恢复时长';
    } else if (latest.snapshot?.duration !== facts.duration) {
      reason = '放行事实变化：恢复历时由 ' + (latest.snapshot?.duration ?? '未定')
        + ' 日变为 ' + (facts.duration ?? '未定') + ' 日';
    } else {
      reason = '已核时段采用的原据发生变化，需要重核';
    }
    if (reason.length > 110) reason = reason.slice(0, 109) + '…';
    if (existing) {
      existing.reason = reason;
      existing.raisedSeq = state.revision;
      existing.raisedDay = state.day;
    } else {
      state.reviews.queue.push({
        key: unit.key, month, reach: reachId, system: sys.id,
        order: state.reviews.nextOrder++, kind: 'recheck', reason,
        raisedSeq: state.revision, raisedDay: state.day, status: 'pending',
      });
    }
  }
}
