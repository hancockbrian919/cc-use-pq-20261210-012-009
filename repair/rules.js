export class Denied extends Error {
  constructor(code, message, status, facts) {
    super(message);
    this.code = code;
    this.status = status;
    this.facts = facts;
  }
}
export function need(condition, code, message, status = 422, facts) {
  if (!condition) throw new Denied(code, message, status, facts);
}
export function count(value, label, min, max) {
  need(Number.isSafeInteger(value) && value >= min && value <= max,
    'number', label + '必须是 ' + min + ' 至 ' + max + ' 的整数');
  return value;
}
export function memo(value, label, limit = 120) {
  need(typeof value === 'string' && value.trim() && value.trim().length <= limit &&
    !/[\u0000-\u001f\u007f]/.test(value), 'memo', label + '需要 1 至 ' + limit + ' 个可见字符');
  return value.trim();
}
export function member(index, id, description) {
  need(typeof id === 'string' && Object.hasOwn(index, id), 'missing', '找不到' + description, 404);
  return index[id];
}
export function requestId(value) {
  need(typeof value === 'string' && /^[A-Za-z0-9-]{7,80}$/.test(value), 'id', '无效的请求编号');
  return value;
}
export function requireVersion(input, state) {
  need(input.revision === state.revision, 'stale', '工作台已有更新，请刷新后确认', 409, { revision: state.revision });
}
