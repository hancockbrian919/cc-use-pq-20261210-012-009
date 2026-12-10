export async function api(path, options = {}) {
  const response = await fetch('/api/' + path, options);
  if (response.status === 304) return { result: null, etag: options.headers['If-None-Match'] };
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.message), {
    code: result.code, facts: result.facts, status: response.status,
  });
  return { result, etag: response.headers.get('ETag') };
}
export async function load(path, signal) {
  return (await api(path, { signal })).result;
}
export async function write(data, id = crypto.randomUUID()) {
  return (await api('work', { method:'POST', headers:{
    'Content-Type':'application/json', 'X-Visit-Request':id,
  }, body:JSON.stringify(data) })).result;
}
export function encode(data) {
  return new URLSearchParams(data).toString();
}
