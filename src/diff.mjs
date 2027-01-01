// Compares two lists of records. What only says when or how a record was stored (ids, dates) is not a change.
const FIELDS = {
  type: r => r.type,
  name: r => r.name,
  content: r => r.content ?? JSON.stringify(r.data ?? null),
  priority: r => r.priority ?? null,
  proxied: r => r.proxied === true,
  ttl: r => r.ttl,
  settings: r => JSON.stringify(activeSettings(r)),
  comment: r => r.comment || '',
  tags: r => JSON.stringify([...(r.tags || [])].sort()),
};

// Cloudflare lists a switch that is off as false on some records and leaves it out on others.
export function activeSettings(record) {
  const all = {...record.settings, private_routing: record.private_routing};
  return Object.fromEntries(Object.entries(all).filter(([, value]) => value).sort(([a], [b]) => (a < b ? -1 : 1)));
}

const fingerprint = record => JSON.stringify(Object.values(FIELDS).map(read => read(record)));
const sameName = record => JSON.stringify([record.type, record.name]);

function take(list, key, value) {
  const index = list.findIndex(item => key(item) === value);
  return index < 0 ? undefined : list.splice(index, 1)[0];
}

function group(list, key) {
  const groups = new Map();
  for (const item of list) groups.set(key(item), [...(groups.get(key(item)) || []), item]);
  return groups;
}

export function diffRecords(before, after) {
  // 1. Records that are the same on both sides, also when one was deleted and made again.
  const added = [];
  const old = group(before, fingerprint);
  for (const record of after) if (!old.get(fingerprint(record))?.pop()) added.push(record);
  const removed = [...old.values()].flat();

  // 2. An edited record keeps its id.
  const changed = [];
  const pair = (a, b) => changed.push({kind: 'changed', before: a, after: b, fields: Object.keys(FIELDS).filter(f => FIELDS[f](a) !== FIELDS[f](b))});
  for (const record of [...removed]) {
    const match = take(added, r => r.id, record.id);
    if (match) pair(take(removed, r => r.id, record.id), match);
  }

  // 3. Deleted and made again with another value: one record of this type and name on each side.
  const gone = group(removed, sameName);
  const fresh = group(added, sameName);
  for (const [key, list] of gone) {
    if (list.length !== 1 || fresh.get(key)?.length !== 1) continue;
    pair(take(removed, sameName, key), take(added, sameName, key));
  }

  const byName = (a, b) => { const x = sameName(a.before || a.after), y = sameName(b.before || b.after); return x < y ? -1 : x > y ? 1 : 0; };
  return [
    ...removed.map(record => ({kind: 'deleted', before: record})).sort(byName),
    ...changed.sort(byName),
    ...added.map(record => ({kind: 'added', after: record})).sort(byName),
  ];
}
