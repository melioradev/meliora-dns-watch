import test from 'node:test';
import assert from 'node:assert/strict';
import {diffRecords} from '../src/diff.mjs';
import {record, zoneRecords} from './world.mjs';

const brief = changes => changes.map(c => [c.kind, (c.before || c.after).type, (c.before || c.after).name, ...(c.fields ? [c.fields.join()] : [])].join(' '));

test('the same records in another order are no change', () => {
  const before = zoneRecords();
  assert.deepEqual(diffRecords(before, structuredClone(before).reverse()), []);
});

test('dates, and switches that are off, are no change', () => {
  const before = zoneRecords();
  const after = before.map(r => ({...r, modified_on: '2027-01-01T00:00:00Z', comment_modified_on: '2027-01-01T00:00:00Z', proxiable: false, settings: {flatten_cname: false, ipv4_only: false}, comment: r.comment || ''}));
  assert.deepEqual(diffRecords(before, after), []);
});

test('a record that was deleted and made again is no change', () => {
  const before = zoneRecords();
  assert.deepEqual(diffRecords(before, before.map(r => ({...r, id: `new-${r.id}`}))), []);
});

test('deleted, changed and added records', () => {
  const before = zoneRecords();
  const after = before.slice(1).map(r => (r.name === 'www.example.com' ? {...r, content: 'other.example.org', proxied: false} : r));
  after.push(record('TXT', 'new.example.com', '"hello"'));
  assert.deepEqual(brief(diffRecords(before, after)), ['deleted A example.com', 'changed CNAME www.example.com content,proxied', 'added TXT new.example.com']);
});

test('every field that matters is compared', () => {
  const base = record('MX', 'example.com', 'mx.example.net', {priority: 10});
  for (const [field, value] of Object.entries({content: 'mx.example.org', priority: 5, proxied: true, ttl: 60, comment: 'x', tags: ['a:b'], settings: {ipv4_only: true}, name: 'a.example.com', type: 'NS'})) {
    assert.deepEqual(diffRecords([base], [{...base, [field]: value}]).map(c => c.fields), [[field]], field);
  }
  assert.equal(diffRecords([base], [{...base, private_routing: true}]).length, 1);
});

test('a record made again with another value is one change', () => {
  const a = record('A', 'example.com', '192.0.2.10');
  const b = record('A', 'example.com', '198.51.100.7');
  assert.deepEqual(brief(diffRecords([a], [b])), ['changed A example.com content']);
});

test('with several records of one name, nothing is guessed', () => {
  const [a, b, c] = ['192.0.2.1', '192.0.2.2', '192.0.2.3'].map(ip => record('A', 'example.com', ip));
  assert.deepEqual(brief(diffRecords([a, b], [c])), ['deleted A example.com', 'deleted A example.com', 'added A example.com']);
});

test('two records that are the same count as two', () => {
  const a = record('TXT', 'example.com', '"x"');
  assert.deepEqual(brief(diffRecords([a, {...a, id: 'second'}], [a])), ['deleted TXT example.com']);
});
