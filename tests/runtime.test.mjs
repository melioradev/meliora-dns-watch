// The Worker in Cloudflare's own runtime (workerd), with a local R2 bucket, set up from the template as a user would.
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {createRequire} from 'node:module';
import {unstable_readConfig as readConfig} from 'wrangler';
import {ZONE, ZONE_ID, world} from './world.mjs';

const {Miniflare, Response: MiniResponse, convertV4MiniflareOptions} = createRequire(createRequire(import.meta.url).resolve('wrangler'))('miniflare');
const root = fileURLToPath(new URL('..', import.meta.url));

async function project(t, edit = text => text) {
  const dir = await mkdtemp(path.join(tmpdir(), 'meliora-dns-watch-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  await mkdir(path.join(dir, 'node_modules/meliora-dns-watch'), {recursive: true});
  for (const part of ['src', 'package.json']) await cp(path.join(root, part), path.join(dir, 'node_modules/meliora-dns-watch', part), {recursive: true});
  await symlink(path.join(root, 'node_modules/wrangler'), path.join(dir, 'node_modules/wrangler'));
  await writeFile(path.join(dir, 'wrangler.jsonc'), edit(await readFile(path.join(root, 'template/wrangler.jsonc'), 'utf8')));
  const {stdout, stderr} = await promisify(execFile)(process.execPath, [path.join(root, 'node_modules/wrangler/bin/wrangler.js'), 'deploy', '--dry-run', '--outdir', 'out'],
    {cwd: dir, env: {...process.env, WRANGLER_SEND_METRICS: 'false', WRANGLER_HIDE_BANNER: 'true', CI: 'true'}});
  assert.doesNotMatch(stdout + stderr, /WARNING|Unexpected fields/);
  return {dir, config: readConfig({config: path.join(dir, 'wrangler.jsonc')})};
}

async function runtime(t, dir, config, w, secrets) {
  const mf = new Miniflare(convertV4MiniflareOptions({
    modules: [{type: 'ESModule', path: 'worker.js', contents: await readFile(path.join(dir, 'out/worker.js'), 'utf8')}],
    compatibilityDate: config.compatibility_date,
    r2Buckets: config.r2_buckets.map(b => b.binding),
    email: {send_email: config.send_email},
    bindings: {...config.vars, ZONES: {[ZONE]: ZONE_ID}, DNS_READ_TOKEN: w.env.DNS_READ_TOKEN, ...secrets},
    outboundService: async request => { const r = await w.respond(request); return new MiniResponse(r.body === null ? null : await r.text(), {status: r.status, headers: [...r.headers]}); },
  }));
  t.after(() => mf.dispose());
  return mf;
}

test('the template builds, and the Worker runs in workerd', async t => {
  const {dir, config} = await project(t);
  assert.equal(config.workers_dev, false);
  assert.deepEqual(config.triggers.crons, ['17 * * * *']);

  const w = world();
  const mf = await runtime(t, dir, config, w, {SMTP2GO_API_KEY: w.env.SMTP2GO_API_KEY});
  const worker = await mf.getWorker();
  const run = () => worker.scheduled({cron: '17 * * * *'});

  assert.equal((await run()).outcome, 'ok');
  assert.deepEqual(w.mails.map(m => m.subject), ['DNS watch started for example.com']);
  w.records = w.records.slice(1);
  assert.equal((await run()).outcome, 'ok');
  assert.equal(w.mails[1].subject, 'DNS changed on example.com: 1 deleted');

  const bucket = await mf.getR2Bucket('SNAPSHOTS');
  const keys = (await bucket.list()).objects.map(o => o.key);
  assert.ok(keys.includes('state/example.com.json'));
  const copy = keys.filter(k => k.endsWith('.md')).at(-1);
  const object = await bucket.get(copy);
  assert.equal(object.httpMetadata.contentType, 'text/markdown; charset=utf-8');
  assert.match(await object.text(), /^# DNS records of example\.com on /);

  w.api = () => new Response(null, {status: 403});
  assert.notEqual((await run()).outcome, 'ok', 'a failed run shows as failed');
});

test('with the send_email line of the template, the email goes to Cloudflare Email', async t => {
  const {dir, config} = await project(t, text => text.replace('// "send_email"', '"send_email"'));
  assert.deepEqual(config.send_email.map(b => b.name), ['EMAIL']);
  const w = world();
  const mf = await runtime(t, dir, config, w, {});
  assert.equal((await (await mf.getWorker()).scheduled({cron: '17 * * * *'})).outcome, 'ok');
  assert.equal(w.mails.length, 0);
  const state = await (await (await mf.getR2Bucket('SNAPSHOTS')).get('state/example.com.json')).json();
  assert.deepEqual(state.mails, [], 'the binding took the email');
});
