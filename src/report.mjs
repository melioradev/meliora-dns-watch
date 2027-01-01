// Everything people read: the saved copy (Markdown) and the emails (plain text).
// Names, contents and comments of records are other people's text. They are always escaped, and never in a subject.
import {activeSettings} from './diff.mjs';

const CREDIT = 'Made by Meliora (https://melioranovotech.com)';
const MAX_IN_MAIL = 50;
const KINDS = ['deleted', 'changed', 'added'];

export const time = date => `${date.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// On one line, with control characters and the marks that turn text around written out.
export const oneLine = text => String(text).replace(/[\p{Cc}\u2028\u2029\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu, c => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

// As code in Markdown: the fence is longer than any row of backticks in the text.
export function code(text) {
  const line = oneLine(text);
  if (!line) return '';
  const fence = '`'.repeat(Math.max(0, ...(line.match(/`+/g) || []).map(s => s.length)) + 1);
  const pad = line.startsWith('`') || line.endsWith('`') ? ' ' : '';
  return `${fence}${pad}${line}${pad}${fence}`;
}
// In a table, a | would start the next column.
const cell = text => code(text).replaceAll('|', '\\|');

const contentOf = record => record.content ?? JSON.stringify(record.data ?? null);
const ttlOf = record => (record.ttl === 1 ? 'Auto' : `${record.ttl} s`);
const proxyOf = record => (record.proxied ? 'proxied' : 'DNS only');
const managed = record => record?.meta?.read_only === true;
const byWorker = record => managed(record) && Boolean(record.meta.origin_worker_id);

function notes(record) {
  return [
    managed(record) && (byWorker(record) ? 'made by a Worker’s custom domain' : 'managed by Cloudflare'),
    ...Object.entries(activeSettings(record)).map(([key, value]) => `${key}: ${value}`),
    record.comment && `comment: ${record.comment}`,
    record.tags?.length && `tags: ${record.tags.join(', ')}`,
  ].filter(Boolean);
}

function details(record) {
  return [contentOf(record), record.priority != null && `priority ${record.priority}`, proxyOf(record), `TTL ${ttlOf(record)}`, ...notes(record)].filter(Boolean).map(oneLine).join(' · ');
}

// The record as the dashboard's form asks for it.
function form(record, zone) {
  const name = record.name === zone ? '@' : record.name.slice(0, -zone.length - 1);
  // SRV, CAA and some other types have a field of their own for each part.
  const content = record.data && Object.keys(record.data).length
    ? Object.entries(record.data).map(([key, value]) => `${key} ${value}`)
    : [`content ${contentOf(record)}`, record.priority != null && `priority ${record.priority}`];
  return [`type ${record.type}`, `name ${name}`, ...content, proxyOf(record), `TTL ${ttlOf(record)}`, ...notes(record)].filter(Boolean).map(oneLine).join(', ');
}

// How to get back to what was there before.
export function undo({kind, before, after}, zone) {
  const name = oneLine((before || after).name);
  const remove = `open the Worker under Workers & Pages, then Settings → Domains & Routes, and remove ${name}`;
  const product = 'Cloudflare manages this record for one of its products, such as Email Routing. Change it back in that product, not under DNS.';
  if (kind === 'added') {
    if (byWorker(after)) return `This name was connected to a Worker. To undo it, ${remove}.`;
    return managed(after) ? product : 'To undo it, delete this record.';
  }
  if (byWorker(before)) return `This record belongs to a Worker’s custom domain. To put it back, open the Worker under Workers & Pages, then Settings → Domains & Routes, and add ${name} as a custom domain.`;
  if (managed(before) || (managed(after) && !byWorker(after))) return product;
  if (byWorker(after)) return `This name was connected to a Worker. To undo it, ${remove}. Then add a record: ${form(before, zone)}.`;
  return kind === 'deleted' ? `To undo it, add a record: ${form(before, zone)}.` : `To undo it, edit the record back to: ${form(before, zone)}.`;
}

const recordOf = change => change.before || change.after;

function order(zone) { // the domain itself first, then by name
  const key = r => JSON.stringify([r.name === zone ? '' : r.name, r.type, contentOf(r)]);
  return (a, b) => (key(a) < key(b) ? -1 : 1);
}

export function snapshotMarkdown({zone, takenAt, records, changes, since, files}) {
  const row = r => `| ${[cell(r.type), cell(r.name), cell(contentOf(r)), r.priority ?? '', r.proxied ? 'yes' : 'no', ttlOf(r), notes(r).map(cell).join('<br>')].join(' | ')} |`;
  const lines = [
    `# DNS records of ${zone} on ${time(takenAt)}`, '',
    changes ? `Saved because ${count(changes.length, 'record')} changed after ${time(since)}.` : 'The first copy of this zone.', '',
    '**Keep this file private.** The records marked as proxied show the real address of your server, which Cloudflare hides from visitors.', '',
  ];
  if (changes) {
    lines.push('## What changed', '');
    for (const change of changes) {
      const {type, name} = recordOf(change);
      lines.push(`- **${change.kind[0].toUpperCase()}${change.kind.slice(1)}:** ${code(type)} ${code(name)}`);
      if (change.before) lines.push(`  - Before: ${code(details(change.before))}`);
      if (change.after) lines.push(`  - Now: ${code(details(change.after))}`);
      lines.push(`  - ${code(undo(change, zone))}`);
    }
    lines.push('');
  }
  lines.push(`## All records (${records.length})`, '');
  if (records.length) lines.push('| Type | Name | Content | Priority | Proxied | TTL | Notes |', '|---|---|---|---|---|---|---|', ...[...records].sort(order(zone)).map(row), '');
  else lines.push('The zone has no records.', '');
  lines.push(
    '## To put one record back', '',
    `1. In the Cloudflare dashboard, open ${zone}, then **DNS → Records**.`,
    '2. If something else has taken the name, such as a CNAME record or a Worker’s custom domain, remove that first.',
    '3. Select **Add record** and copy the type, name, content, priority, proxy status and TTL from the table above. For the domain itself, the name is `@`.', '',
    'Two kinds of records can’t be added there:', '',
    '- **Made by a Worker’s custom domain:** open **Workers & Pages → the Worker → Settings → Domains & Routes** and add the domain again.',
    '- **Managed by Cloudflare:** switch it on again in the product that made it, such as Email Routing.', '',
    '## To put many records back', '',
    ...(files.zone ? [
      `1. Download \`${files.zone}\` from the R2 bucket. It is Cloudflare’s own export, made at the same time as this file.`,
      '2. Open it in a text editor and keep only the lines of the records that are missing.',
      '3. In **DNS → Records**, select **Import and Export** and import the file. Each line says itself whether the record is proxied.',
      '4. Compare the result with the table above. Records that a Worker’s custom domain made are not in that file.', '',
    ] : ['Cloudflare’s own export could not be saved with this copy. Use the table above.', '']),
    `\`${files.json}\` holds the same records exactly as the Cloudflare API gave them.`, '',
    '---', '', 'Made by [Meliora](https://melioranovotech.com)', '',
  );
  return lines.join('\n');
}

const where = files => `The saved copy is in your R2 bucket:\n${files.md}`;
const mail = (subject, ...blocks) => ({subject, text: `${blocks.filter(Boolean).join('\n\n')}\n\n--\n${CREDIT}\n`});

export function startedMail({zone, at, total, files, alertTo}) {
  const inside = String(alertTo).split(',').some(address => {
    const host = address.trim().replace(/>$/, '').split('@').pop().toLowerCase();
    return host === zone || host.endsWith(`.${zone}`);
  });
  return mail(`DNS watch started for ${zone}`,
    `The first copy of the DNS records of ${zone} was saved on ${time(at)}. It has ${count(total, 'record')}.`,
    'From now on you get an email when a record is added, changed or deleted.',
    `Did you get this email for ${zone} before? Then the watch lost its memory and started again. Compare the new copy with the one before it.`,
    inside && `Please note: this email goes to an address at ${zone}. If someone changes the mail records of ${zone}, a warning may not reach you. An address at another domain is safer.`,
    where(files));
}

export function changedMail({zone, since, at, changes, files}) {
  const summary = KINDS.map(kind => [changes.filter(c => c.kind === kind).length, kind]).filter(([n]) => n).map(([n, kind]) => `${n} ${kind}`).join(', ');
  const blocks = changes.slice(0, MAX_IN_MAIL).map((change, i) => [
    `${i + 1}. ${change.kind.toUpperCase()}: ${recordOf(change).type} ${oneLine(recordOf(change).name)}`,
    change.before && `   Before: ${details(change.before)}`,
    change.after && `   Now:    ${details(change.after)}`,
    `   ${undo(change, zone)}`,
  ].filter(Boolean).join('\n'));
  return mail(`DNS changed on ${zone}: ${summary}`,
    `The DNS records of ${zone} changed between ${time(since)} and ${time(at)}.`,
    ...blocks,
    changes.length > MAX_IN_MAIL && `And ${changes.length - MAX_IN_MAIL} more. The saved copy lists all of them.`,
    'Was this you or someone on your team? Then there is nothing to do.',
    'If not:\n1. In the Cloudflare dashboard, open the audit logs of your account to see who made the change.\n2. Change the password of that person’s login. Remove members and API tokens that you don’t know.\n3. Then put the records back, in the domain’s DNS → Records.',
    where(files));
}

export function unreadableMail({zone, since, at, reason}) {
  return mail(`DNS watch can't read ${zone}`,
    `The DNS records of ${zone} can't be read. It failed first on ${time(since)}, and again on ${time(at)}.`,
    `The reason: ${oneLine(reason)}`,
    'Until this works again, you get no warning when a record changes. If the token was revoked or has expired, make a new one and store it as the secret DNS_READ_TOKEN.',
    'You get one more email when the records can be read again.');
}

export function readableMail({zone, at}) {
  return mail(`DNS watch can read ${zone} again`, `The DNS records of ${zone} were read again on ${time(at)}. If something changed in the meantime, you get a separate email about it.`);
}
