// Takes the pictures in docs/screenshots/ again, from a real run against made-up records: npm run screenshots
// The email and the saved copy are shown as the Worker wrote them, in a plain style of our own.
import {mkdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {marked} from 'marked';
import {chromium} from 'playwright';
import {checkAll} from '../src/worker.mjs';
import {world} from '../tests/world.mjs';

const out = fileURLToPath(new URL('../docs/screenshots/', import.meta.url));
const w = world();
await checkAll(w.env, w.tools);
w.later();
w.records = w.records.filter(r => r.name !== 'www.example.com').map(r => (r.priority === 10 ? {...r, content: 'mx.example.org'} : r));
await checkAll(w.env, w.tools);

const escape = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const page = (style, body) => `<!doctype html><html lang="en"><meta charset="utf-8"><style>
  * { box-sizing: border-box; }
  body { margin: 0; padding: 24px; background: #f3f5f9; color: #1c2430; font: 15px/1.55 system-ui, sans-serif; }
  main { background: #fff; border-radius: 14px; padding: 20px 30px; box-shadow: 0 1px 4px #1c243026; }
  ${style}</style><body><main>${body}</main>`;
const EMAIL = `
  h1 { font-size: 21px; margin: 0 0 4px; } p { margin: 0 0 14px; color: #55607a; }
  pre { margin: 0; padding-top: 16px; border-top: 1px solid #dfe4ec; font: 14px/1.6 system-ui, sans-serif; white-space: pre-wrap; overflow-wrap: anywhere; }`;
const COPY = `
  h1 { font-size: 23px; margin: 4px 0 12px; } h2 { font-size: 18px; margin: 24px 0 8px; } ul, ol { padding-left: 24px; margin: 6px 0; }
  table { border-collapse: collapse; width: 100%; font-size: 13.5px; } th, td { padding: 7px 8px; text-align: left; vertical-align: top; border-bottom: 1px solid #dfe4ec; } th { background: #eef2f9; }
  code { font: 12.5px/1.5 ui-monospace, monospace; background: #eef2f9; border-radius: 5px; padding: 2px 5px; overflow-wrap: anywhere; } td:nth-child(-n+2) code, td:nth-child(6) { white-space: nowrap; } td:nth-child(7) { min-width: 150px; }
  a { color: #2557b4; } hr { border: 0; border-top: 1px solid #dfe4ec; margin: 20px 0; }`;

const {subject, sender, text_body: text} = w.mails.at(-1);
const shots = [
  ['email', 860, page(EMAIL, `<h1>${escape(subject)}</h1><p>${escape(sender)}</p><pre>${escape(text)}</pre>`)],
  ['saved-copy', 1100, page(COPY, marked.parse(w.files.get(w.saved('.md').at(-1))))],
];

await mkdir(out, {recursive: true});
const browser = await chromium.launch();
try {
  for (const [name, width, html] of shots) {
    const tab = await browser.newPage({viewport: {width, height: 600}, deviceScaleFactor: 2});
    await tab.setContent(html);
    await tab.screenshot({path: `${out}${name}.png`, fullPage: true});
  }
} finally {
  await browser.close();
}
