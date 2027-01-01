import test from 'node:test';
import assert from 'node:assert/strict';
import {checkAll} from '../src/worker.mjs';
import {ZONE, ZONE_ID, TOKEN, record, world, zoneRecords} from './world.mjs';

// The Worker logs what happened. Kept here, so that the tests can read it.
const logs = [];
for (const level of ['log', 'error']) console[level] = text => { logs.push(text); };

const run = w => checkAll(w.env, w.tools);
const started = async options => { const w = world(options); await run(w); w.mails.length = 0; w.calls.length = 0; w.later(); return w; };

test('the first run saves three files and says that the watch started', async () => {
  const w = world();
  await run(w);
  assert.deepEqual([...w.files.keys()], ['.zone.txt', '.json', '.md'].map(e => `snapshots/example.com/2027-01-10T05-17-00Z${e}`).concat('state/example.com.json'));
  assert.equal(w.mails.length, 1);
  assert.equal(w.mails[0].subject, 'DNS watch started for example.com');
  assert.match(w.mails[0].text_body, /It has 9 records\./);
  assert.match(w.mails[0].text_body, /Made by Meliora \(https:\/\/melioranovotech\.com\)/);
  assert.doesNotMatch(w.mails[0].text_body, /Please note/);
  assert.deepEqual(JSON.parse(w.files.get(w.saved('.json')[0])).records, w.records);
});

test('the first email warns when it goes to the watched domain itself', async () => {
  const w = world({env: {ALERT_TO: 'a@example.net, Me <me@mail.example.com>'}});
  await run(w);
  assert.match(w.mails[0].text_body, /Please note: this email goes to an address at example\.com/);
  assert.deepEqual(w.mails[0].to, ['a@example.net', 'Me <me@mail.example.com>']);
});

test('nothing changed: no new copy and no email', async () => {
  const w = await started();
  await run(w);
  assert.equal(w.saved('.md').length, 1);
  assert.equal(w.mails.length, 0);
  assert.equal(w.calls.length, 1);
});

test('a deleted, a changed and an added record: one copy and one email that says how to undo it', async () => {
  const w = await started();
  w.records = w.records.filter(r => r.name !== 'staging.example.com');
  w.records[0] = {...w.records[0], content: '198.51.100.7', proxied: false};
  w.records.push(record('NS', 'shop.example.com', 'ns1.example.org'));
  await run(w);
  assert.equal(w.saved('.md').length, 2);
  const [{subject, text_body: text}] = w.mails;
  assert.equal(subject, 'DNS changed on example.com: 1 deleted, 1 changed, 1 added');
  assert.match(text, /between 2027-01-10 05:17 UTC and 2027-01-10 06:17 UTC/);
  assert.ok(text.includes('1. DELETED: A staging.example.com\n   Before: 192.0.2.24 · DNS only · TTL 300 s · comment: Ask the web team\n   To undo it, add a record: type A, name staging, content 192.0.2.24, DNS only, TTL 300 s, comment: Ask the web team.'));
  assert.ok(text.includes('2. CHANGED: A example.com\n   Before: 192.0.2.10 · proxied · TTL Auto\n   Now:    198.51.100.7 · DNS only · TTL Auto\n   To undo it, edit the record back to: type A, name @, content 192.0.2.10, proxied, TTL Auto.'));
  assert.ok(text.includes('3. ADDED: NS shop.example.com\n   Now:    ns1.example.org · DNS only · TTL Auto\n   To undo it, delete this record.'));
  assert.ok(text.includes('snapshots/example.com/2027-01-10T06-17-00Z.md'));
  w.later(); await run(w);
  assert.equal(w.mails.length, 1, 'the change is told once');
});

test('all records gone is a change, not an error', async () => {
  const w = await started();
  w.records = [];
  await run(w);
  assert.equal(w.mails[0].subject, 'DNS changed on example.com: 9 deleted');
  assert.match(w.files.get(w.saved('.md')[1]), /The zone has no records\./);
});

test('records that Cloudflare made get their own way back', async () => {
  const w = await started();
  w.records = [...w.records.filter(r => r.type !== 'A' && r.type !== 'AAAA'), record('AAAA', 'new.example.com', '100::', {proxied: true, meta: {origin_worker_id: 'x', read_only: true}}), record('MX', 'in.example.com', 'route.example.net', {priority: 1, meta: {read_only: true}})];
  await run(w);
  const text = w.mails[0].text_body;
  assert.match(text, /DELETED: AAAA app\.example\.com\n.*\n   This record belongs to a Worker’s custom domain\. .* add app\.example\.com as a custom domain\./);
  assert.match(text, /ADDED: AAAA new\.example\.com\n.*\n   This name was connected to a Worker\. To undo it, .* remove new\.example\.com\./);
  assert.match(text, /ADDED: MX in\.example\.com\n.*\n   Cloudflare manages this record/);
});

test('a name that a Worker took over: first the Worker, then the old record', async () => {
  const w = await started({records: [record('AAAA', 'example.com', '2001:db8::10', {proxied: true})]});
  w.records = [record('AAAA', 'example.com', '100::', {proxied: true, meta: {origin_worker_id: 'x', read_only: true}})];
  await run(w);
  assert.match(w.mails[0].text_body, /CHANGED: AAAA example\.com\n.*\n.*\n   This name was connected to a Worker\. To undo it, .* remove example\.com\. Then add a record: type AAAA, name @, content 2001:db8::10, proxied, TTL Auto\./);
});

test('records with a field for each part are described that way', async () => {
  const w = await started();
  w.records = w.records.filter(r => r.type !== 'CAA');
  await run(w);
  assert.match(w.mails[0].text_body, /type CAA, name @, flags 0, tag issue, value ca\.example\.net, DNS only/);
});

test('pages are read to the end', async () => {
  const w = await started();
  w.perPage = 4;
  await run(w);
  assert.deepEqual(w.calls.map(c => new URL(c.url).searchParams.get('page')), ['1', '2', '3']);
  assert.equal(w.mails.length, 0);
});

test('an answer that is not complete is an error, not a deletion', async () => {
  const bad = {
    'fewer than promised': () => Response.json({success: true, result: [zoneRecords()[0]], result_info: {per_page: 1000, total_count: 9}}),
    'no list': () => Response.json({success: true, result: null, result_info: {total_count: 0}}),
    'no count': () => Response.json({success: true, result: []}),
    'not successful': () => Response.json({success: false, result: [], result_info: {total_count: 0}}),
    'not JSON': () => new Response('<html>'),
    'a redirect': () => new Response(null, {status: 302, headers: {Location: 'https://example.org/'}}),
  };
  for (const [name, answer] of Object.entries(bad)) {
    const w = await started();
    w.api = answer;
    await assert.rejects(run(w), undefined, name);
    w.api = null; w.later(); await run(w);
    assert.equal(w.mails.length, 0, name);
    assert.equal(w.saved('.md').length, 1, name);
  }
});

test('a short hiccup is tried again in the same run', async () => {
  const w = await started();
  let left = 2;
  w.api = () => (left-- > 0 ? new Response('busy', {status: 503}) : null);
  await run(w);
  assert.deepEqual(w.waits, [1000, 4000]);
  assert.equal(w.mails.length, 0);
});

test('a token that stops working: one email at the second failure, one when it works again, and no change is lost', async () => {
  const w = await started();
  w.api = () => Response.json({success: false, errors: [{code: 10000, message: 'Authentication error'}]}, {status: 403});
  await assert.rejects(run(w), /403 \(10000 Authentication error\)/);
  assert.equal(w.mails.length, 0);
  for (let i = 0; i < 3; i++) { w.later(); await assert.rejects(run(w)); }
  assert.deepEqual(w.mails.map(m => m.subject), ["DNS watch can't read example.com"]);
  assert.match(w.mails[0].text_body, /failed first on 2027-01-10 06:17 UTC, and again on 2027-01-10 07:17 UTC/);
  assert.match(w.mails[0].text_body, /expired or revoked/);
  w.api = null; w.records = w.records.slice(1); w.later();
  await run(w);
  assert.deepEqual(w.mails.slice(1).map(m => m.subject), ['DNS watch can read example.com again', 'DNS changed on example.com: 1 deleted']);
});

test('an email that fails is sent by a later run, also when the change was undone by then', async () => {
  const w = await started();
  const all = w.records;
  w.records = all.slice(1);
  w.mail = () => Response.json({data: {succeeded: 0, failed: 1, error_code: 'E_MADE_UP'}});
  await assert.rejects(run(w), /waits for the next run: SMTP2GO answered 200 E_MADE_UP/);
  w.records = all; w.mail = null; w.later();
  await run(w);
  assert.deepEqual(w.mails.map(m => m.subject), ['DNS changed on example.com: 1 deleted', 'DNS changed on example.com: 1 added']);
  w.later(); await run(w);
  assert.equal(w.mails.length, 2);
});

test('the copy is saved also without Cloudflare’s export', async () => {
  const w = world();
  w.api = url => (url.pathname.endsWith('/export') ? new Response('', {status: 400}) : null);
  await run(w);
  assert.equal(w.saved('.zone.txt').length, 0);
  assert.match(w.files.get(w.saved('.md')[0]), /own export could not be saved/);
});

test('Cloudflare Email is used when there is no SMTP2GO key', async () => {
  const sent = [];
  const w = world({env: {SMTP2GO_API_KEY: undefined, EMAIL: {send: async m => { sent.push(m); }}}});
  await run(w);
  assert.deepEqual(sent[0].from, {email: 'dns-watch@example.com', name: 'DNS Watch'});
  assert.deepEqual(sent[0].to, ['you@example.net']);
  assert.equal(sent[0].subject, 'DNS watch started for example.com');
});

test('without any email service the copies are still made, and the run is marked as failed', async () => {
  const w = world({env: {SMTP2GO_API_KEY: undefined}});
  await assert.rejects(run(w), /no SMTP2GO_API_KEY secret and no EMAIL binding/);
  assert.equal(w.saved('.md').length, 1);
});

test('several zones: a problem with one does not stop the other', async () => {
  const other = 'f'.repeat(32);
  const w = world({zones: JSON.stringify({'example.org': other, [ZONE]: ZONE_ID})});
  w.api = url => (url.pathname.includes(other) ? new Response('', {status: 404}) : null);
  await assert.rejects(run(w), /^Error: example\.org: The Cloudflare API answered 404\.$/);
  assert.deepEqual(w.mails.map(m => m.subject), ['DNS watch started for example.com']);
});

test('a zone ID of another domain is noticed', async () => {
  const w = world({zones: {'example.org': ZONE_ID}});
  await assert.rejects(run(w), /belongs to another domain than example\.org/);
  assert.equal(w.saved('.json').length, 0);
});

test('mistakes in the settings are named', async () => {
  for (const [zones, error] of [[undefined, /ZONES is not set/], ['{', /ZONES is not set/], [[], /ZONES is not set/], [{'example.com': 'your-zone-id'}, /zone ID of example\.com/], [{'../x': ZONE_ID}, /not a domain/]]) {
    await assert.rejects(checkAll({...world().env, ZONES: zones}, world().tools), error);
  }
  await assert.rejects(run(world({env: {DNS_READ_TOKEN: undefined}})), /DNS_READ_TOKEN is not set/);
  await assert.rejects(run(world({env: {SNAPSHOTS: undefined}})), /SNAPSHOTS is missing/);
});

test('a broken state starts again, and says so', async () => {
  const w = await started();
  w.files.set('state/example.com.json', '{');
  await run(w);
  assert.match(w.mails[0].text_body, /Did you get this email for example\.com before\?/);
});

test('text in records can’t break the table, the email or the subject', async () => {
  const w = await started();
  w.records.push(record('TXT', 'example.com', '"a | b ``c`` \n## Not a heading\u202e"', {comment: '</td> <b>x</b>\r\nBcc: x@example.org'}));
  await run(w);
  const markdown = w.files.get(w.saved('.md')[1]);
  assert.ok(markdown.includes('```"a \\| b ``c`` \\u000a## Not a heading\\u202e"```'));
  assert.ok(markdown.includes('  - Now: ```"a | b ``c`` \\u000a## Not a heading\\u202e" · DNS only'));
  assert.doesNotMatch(markdown, /^## Not a heading/m);
  assert.equal(markdown.split('\n').filter(l => l.startsWith('| `')).length, 10);
  assert.equal(w.mails[0].subject, 'DNS changed on example.com: 1 added');
  assert.doesNotMatch(w.mails[0].text_body, /^(Bcc|##)/m);
});

test('the Cloudflare API only ever gets GET requests for the DNS records, and only it gets the token', async () => {
  const w = world();
  await run(w); w.later(); w.records.pop(); await run(w);
  const api = w.calls.filter(c => c.url.startsWith('https://api.cloudflare.com/'));
  assert.equal(api.length, 4);
  for (const call of api) {
    assert.equal(call.method, 'GET');
    assert.ok(call.url.startsWith(`https://api.cloudflare.com/client/v4/zones/${ZONE_ID}/dns_records`));
    assert.equal(call.authorization, `Bearer ${TOKEN}`);
  }
  for (const call of w.calls.filter(c => !api.includes(c))) {
    assert.equal(call.url, 'https://api.smtp2go.com/v3/email/send');
    assert.equal(call.authorization, null);
  }
  assert.ok(![...w.files.values(), JSON.stringify(w.mails)].some(text => text.includes(TOKEN)));
});

test('the logs never say what a record holds', () => {
  assert.ok(logs.length > 20);
  for (const secret of ['192.0.2.', '198.51.100.', 'mail.example.net', 'v=spf1', TOKEN, 'made-up-key']) assert.ok(!logs.join('\n').includes(secret), secret);
});
