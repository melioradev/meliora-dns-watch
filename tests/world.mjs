// A made-up Cloudflare API, mail service and bucket for the tests and the pictures. Every address is an example.
export const ZONE = 'example.com';
export const ZONE_ID = '0123456789abcdef0123456789abcdef';
export const TOKEN = 'made-up-token';

let ids = 0;
export const record = (type, name, content, more = {}) => ({
  id: `id-${++ids}`, name, type, content, proxiable: ['A', 'AAAA', 'CNAME'].includes(type), proxied: false, ttl: 1, settings: {}, meta: {}, comment: null, tags: [],
  created_on: '2026-12-01T08:00:00Z', modified_on: '2026-12-01T08:00:00Z', ...more,
});

export const zoneRecords = () => [
  record('A', 'example.com', '192.0.2.10', {proxied: true}),
  record('CNAME', 'www.example.com', 'example.com', {proxied: true, settings: {flatten_cname: false}}),
  record('A', 'staging.example.com', '192.0.2.24', {ttl: 300, comment: 'Ask the web team'}),
  record('MX', 'example.com', 'mx1.mail.example.net', {priority: 10}),
  record('MX', 'example.com', 'mx2.mail.example.net', {priority: 20}),
  record('TXT', 'example.com', '"v=spf1 include:mail.example.net -all"'),
  record('TXT', 'key._domainkey.example.com', `"v=DKIM1; k=rsa; p=${'MADEUP'.repeat(40)}" "${'KEY'.repeat(40)}"`),
  record('CAA', 'example.com', '0 issue "ca.example.net"', {data: {flags: 0, tag: 'issue', value: 'ca.example.net'}}),
  record('AAAA', 'app.example.com', '100::', {proxied: true, meta: {origin_worker_id: 'made-up-worker', read_only: true}}),
];

export function world({records = zoneRecords(), zones = {[ZONE]: ZONE_ID}, env = {}} = {}) {
  const w = {
    records, calls: [], mails: [], logs: [], waits: [], files: new Map(),
    clock: Date.parse('2027-01-10T05:17:00Z'),
    api: null, mail: null, // a function here answers instead of the normal answer
    perPage: 1000,
  };

  w.respond = async request => {
    const url = new URL(request.url);
    const body = request.method === 'GET' ? null : await request.text();
    w.calls.push({method: request.method, url: request.url, authorization: request.headers.get('authorization')});
    if (url.host === 'api.smtp2go.com') {
      const answer = await w.mail?.(body);
      if (answer) return answer;
      w.mails.push(JSON.parse(body));
      return Response.json({data: {succeeded: 1, failed: 0}});
    }
    if (url.host !== 'api.cloudflare.com') return new Response('unexpected host', {status: 500});
    const answer = await w.api?.(url);
    if (answer) return answer;
    const all = w.records.map(r => structuredClone(r));
    if (url.pathname.endsWith('/export')) return new Response(all.filter(r => !r.meta.read_only).map(r => `${r.name}.\t${r.ttl}\tIN\t${r.type}\t${r.content} ; cf_tags=cf-proxied:${r.proxied}`).join('\n'));
    const page = Number(url.searchParams.get('page'));
    const result = all.slice((page - 1) * w.perPage, page * w.perPage);
    return Response.json({success: true, errors: [], messages: [], result, result_info: {page, per_page: w.perPage, count: result.length, total_count: all.length, total_pages: Math.ceil(all.length / w.perPage)}});
  };

  w.env = {
    ZONES: zones, ALERT_TO: 'you@example.net', ALERT_FROM: 'DNS Watch <dns-watch@example.com>', DNS_READ_TOKEN: TOKEN, SMTP2GO_API_KEY: 'made-up-key',
    SNAPSHOTS: {
      async get(key) { return w.files.has(key) ? {json: async () => JSON.parse(w.files.get(key))} : null; },
      async put(key, body) { w.files.set(key, body); },
    },
    ...env,
  };
  w.tools = {fetch: (url, init) => w.respond(new Request(url, init)), wait: async ms => { w.waits.push(ms); }, now: () => new Date(w.clock)};
  w.later = (hours = 1) => { w.clock += hours * 3600_000; };
  w.saved = ending => [...w.files.keys()].filter(k => k.startsWith('snapshots/') && k.endsWith(ending));
  return w;
}
