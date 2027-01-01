// Meliora DNS Watch: a Cloudflare Worker that saves a zone's DNS records and sends an email when they change.
// It runs on a schedule only and answers no web requests. It reads DNS and never writes it.
// Made by Meliora (https://melioranovotech.com). License: see LICENSE.
import {exportZoneFile, listRecords} from './cloudflare.mjs';
import {diffRecords} from './diff.mjs';
import {sendMail} from './mail.mjs';
import {changedMail, readableMail, snapshotMarkdown, startedMail, unreadableMail} from './report.mjs';

const MAILS = {started: startedMail, changed: changedMail, unreadable: unreadableMail, readable: readableMail};
const MAX_MAILS = 10; // for one zone in one run; the rest goes out in the next one
const FAILURES_BEFORE_MAIL = 2;

// Goes to Workers Logs: what happened and how many, never what a record says.
const log = (level, entry) => console[level](JSON.stringify(entry));

function zonesOf(env) {
  let zones = env.ZONES;
  if (typeof zones === 'string') { try { zones = JSON.parse(zones); } catch { zones = null; } }
  const list = zones && typeof zones === 'object' && !Array.isArray(zones) ? Object.entries(zones) : [];
  if (!list.length) throw new Error('ZONES is not set. Give it as {"example.com": "<zone ID>"}.');
  return list.map(([name, id]) => {
    const zone = name.trim().toLowerCase();
    if (!/^[a-z0-9_-]+(\.[a-z0-9_-]+)+$/.test(zone)) throw new Error('A name in ZONES is not a domain. Write a name with other letters in its xn-- form.');
    if (!/^[0-9a-f]{32}$/.test(id)) throw new Error(`The zone ID of ${zone} in ZONES is not right. It has 32 characters, 0-9 and a-f.`);
    return [zone, id];
  });
}

async function readState(bucket, key) {
  const object = await bucket.get(key);
  if (!object) return {};
  try {
    const state = await object.json();
    if (state?.version === 1) return state;
  } catch { /* not JSON */ }
  log('error', {event: 'state_unreadable', key}); // the watch starts again, and says so by email
  return {};
}

// Cloudflare's own export is an extra: the other two files hold every record too.
async function saveCopy(zone, zoneId, {at, ...data}, env, tools) {
  const base = `snapshots/${zone}/${at.slice(0, 19).replaceAll(':', '-')}Z`;
  const files = {md: `${base}.md`, json: `${base}.json`};
  const put = (key, body, contentType) => env.SNAPSHOTS.put(key, body, {httpMetadata: {contentType}});
  try {
    await put(`${base}.zone.txt`, await exportZoneFile(zoneId, env.DNS_READ_TOKEN, tools), 'text/plain; charset=utf-8');
    files.zone = `${base}.zone.txt`;
  } catch (error) {
    log('error', {event: 'zone_file_failed', zone, cause: error.message});
  }
  await put(files.json, JSON.stringify({version: 1, zone, zoneId, takenAt: at, records: data.records}, null, 2), 'application/json');
  await put(files.md, snapshotMarkdown({zone, takenAt: new Date(at), files, ...data}), 'text/markdown; charset=utf-8');
  return files;
}

// One zone. Emails wait in the state until they are sent, so an email that failed goes out in a later run.
async function checkZone(zone, zoneId, env, tools) {
  const key = `state/${zone}.json`;
  const state = await readState(env.SNAPSHOTS, key);
  const save = () => env.SNAPSHOTS.put(key, JSON.stringify(state), {httpMetadata: {contentType: 'application/json'}});
  const at = tools.now().toISOString();
  const problems = [];
  state.version = 1;
  state.mails ??= [];

  let records;
  try {
    if (!env.DNS_READ_TOKEN) throw new Error('The secret DNS_READ_TOKEN is not set.');
    records = await listRecords(zone, zoneId, env.DNS_READ_TOKEN, tools);
  } catch (error) {
    problems.push(error.message);
    state.failures = (state.failures || 0) + 1;
    state.failingSince ??= at;
    if (state.failures === FAILURES_BEFORE_MAIL) state.mails.push({kind: 'unreadable', since: state.failingSince, at, reason: error.message});
  }

  if (records) {
    if (state.failures >= FAILURES_BEFORE_MAIL) state.mails.push({kind: 'readable', at});
    delete state.failures;
    delete state.failingSince;
    const first = !state.records;
    const changes = first ? [] : diffRecords(state.records, records);
    if (first) {
      const files = await saveCopy(zone, zoneId, {at, records}, env, tools);
      state.mails.push({kind: 'started', at, total: records.length, files});
    } else if (changes.length) {
      const files = await saveCopy(zone, zoneId, {at, records, changes, since: new Date(state.readAt)}, env, tools);
      state.mails.push({kind: 'changed', since: state.readAt, at, changes, files});
    }
    state.records = records;
    state.readAt = at;
    log('log', {event: 'checked', zone, records: records.length, changes: changes.length, first});
  }

  await save(); // before sending: a run that is cut off sends an email twice rather than never
  for (let sent = 0; state.mails.length && sent < MAX_MAILS; sent++) {
    const {kind, ...data} = state.mails[0];
    for (const field of ['at', 'since']) if (data[field]) data[field] = new Date(data[field]);
    try {
      await sendMail(MAILS[kind]({zone, alertTo: env.ALERT_TO, ...data}), env, {...tools, log});
    } catch (error) {
      problems.push(`An email was not sent and waits for the next run: ${error.message}`);
      break;
    }
    state.mails.shift();
    await save();
  }
  return problems;
}

export async function checkAll(env, tools) {
  if (!env.SNAPSHOTS) throw new Error('The R2 binding SNAPSHOTS is missing.');
  const problems = [];
  for (const [zone, zoneId] of zonesOf(env)) {
    try {
      problems.push(...(await checkZone(zone, zoneId, env, tools)).map(problem => `${zone}: ${problem}`));
    } catch (error) { // such as R2 not answering: the next zone still gets its turn
      problems.push(`${zone}: ${error.message}`);
    }
  }
  for (const cause of problems) log('error', {event: 'problem', cause});
  if (problems.length) throw new Error(problems.join(' | ')); // shows the run as failed in the dashboard
}

export default {
  async scheduled(controller, env) {
    await checkAll(env, {
      fetch: (...args) => fetch(...args),
      wait: ms => new Promise(resolve => setTimeout(resolve, ms)),
      now: () => new Date(),
    });
  },
};
