export function node(tag, attributes = {}, ...items) {
  const target = document.createElement(tag);
  for (const [key, value] of Object.entries(attributes)) {
    if (value != null && value !== false) target.setAttribute(key, value === true ? '' : value);
  }
  for (const item of items.flat(Infinity)) if (item != null && item !== false) target.append(item);
  return target;
}
export const panel = (...items) => node('section', { class: 'panel' }, items);
export const action = (text, type = 'button') => node('button', { type }, text);
export const jump = (text, href) => node('a', { href }, text);
export const notice = (text, error) => node('p', { class: error ? 'warning' : 'notice',
  role: error ? 'alert' : 'status' }, text);
let fieldNumber = 0;
export function field(text, control) {
  const id = 'label-' + (++fieldNumber);
  control.setAttribute('aria-labelledby',id);
  return node('label',{},node('span',{ id },text),control);
}
export const entry = (name, value = '', spec = {}) => node('input', { name, value, required: true, ...spec });
export function quantity(name, value, min, max) {
  return entry(name, value, { type: 'number', min, max, step: 1 });
}
export function choose(name, values, selected) {
  const list = node('select', { name }, values.map(([id,text]) => node('option', { value: id }, text)));
  if (selected != null) list.value = selected;
  return list;
}
export function grid(name, headings, rows) {
  return node('div', { class:'table', tabindex:0, role:'region', 'aria-label':name },
    node('table', {}, node('caption', {}, name),
      node('thead', {}, node('tr', {}, headings.map(text => node('th', { scope:'col' }, text)))),
      node('tbody', {}, rows.map(row => node('tr', {}, row.map(item => node('td', {}, item ?? '—')))))));
}
export function formAction(form, button, perform) {
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (button.disabled) return;
    button.disabled = true;
    try { await perform(Object.fromEntries(new FormData(form))); }
    finally { button.disabled = false; }
  });
}

export const coverageLabels = { due:'未巡', restricted:'受限', flagged:'有异常', clear:'通水正常' };
export function counts(totals) {
  const labels = { ...coverageLabels, interrupted:'当前水路受限' };
  return node('dl', { class:'counts' }, Object.entries(labels).map(([id,text]) =>
    node('div', {}, node('dt', {}, text), node('dd', {}, totals[id]))));
}
