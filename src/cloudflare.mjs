// Reads a zone's DNS records from the Cloudflare API. This file is the only one that uses the token,
// and get() is the only function that sends it. It can only make GET requests, for these two paths.
const API = 'https://api.cloudflare.com/client/v4/zones';
const PER_PAGE = 1000;
const MAX_PAGES = 30;

export class ReadError extends Error {
  constructor(message, {again = false} = {}) { super(message); this.name = 'ReadError'; this.again = again; }
}

async function attempt(url, token, fetch) {
  let response;
  try {
    response = await fetch(url, {method: 'GET', headers: {Authorization: `Bearer ${token}`}, redirect: 'manual', signal: AbortSignal.timeout(15000)});
  } catch (error) {
    throw new ReadError(error?.name === 'TimeoutError' ? 'The Cloudflare API did not answer in time.' : 'The Cloudflare API could not be reached.', {again: true});
  }
  if (response.ok) return response;
  let detail = '';
  try { detail = (await response.json()).errors.map(e => `${e.code} ${e.message}`).join('; '); } catch { /* not JSON: the status has to do */ }
  const hint = [400, 401, 403].includes(response.status) ? ' The token may be wrong, expired or revoked, or may not have DNS Read for this zone.' : '';
  throw new ReadError(`The Cloudflare API answered ${response.status}${detail ? ` (${detail})` : ''}.${hint}`, {again: response.status === 429 || response.status >= 500});
}

async function get(zoneId, path, token, {fetch, wait}) {
  for (const delay of [1000, 4000, null]) {
    try {
      return await attempt(`${API}/${zoneId}/dns_records${path}`, token, fetch);
    } catch (error) {
      if (!error.again || delay === null) throw error;
      await wait(delay);
    }
  }
}

// Every record of the zone, as the API gives them. An answer that is not complete is an error, never a shorter list:
// otherwise a bad moment at the API would look like deleted records.
export async function listRecords(zone, zoneId, token, tools) {
  const records = new Map();
  let total = 0;
  for (let page = 1, pages = 1; page <= pages; page++) {
    const response = await get(zoneId, `?per_page=${PER_PAGE}&page=${page}&order=name`, token, tools);
    let body;
    try { body = await response.json(); } catch { throw new ReadError('The Cloudflare API sent something that is not JSON.'); }
    const info = body?.result_info;
    if (body?.success !== true || !Array.isArray(body.result) || !Number.isInteger(info?.total_count)) throw new ReadError('The Cloudflare API sent an answer without a list of records.');
    for (const record of body.result) records.set(record.id, record);
    total = info.total_count;
    pages = Math.ceil(total / (info.per_page || PER_PAGE));
    if (pages > MAX_PAGES) throw new ReadError(`The zone has ${total} records, more than this tool reads.`);
  }
  if (records.size !== total) throw new ReadError(`The Cloudflare API said there are ${total} records but gave ${records.size}.`);
  const list = [...records.values()];
  if (list.length && !list.some(r => r.name === zone || r.name.endsWith(`.${zone}`))) throw new ReadError(`The zone ID in ZONES belongs to another domain than ${zone}.`);
  return list;
}

// The same records as a zone file, which Cloudflare's dashboard can import. Cloudflare makes the file.
export async function exportZoneFile(zoneId, token, tools) {
  return (await get(zoneId, '/export', token, tools)).text();
}
