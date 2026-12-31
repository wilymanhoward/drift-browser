// node scripts/summarize-resources.mjs <results.json> [more results.json ...]
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { sites } from './benchmark-sites.mjs';

function median(values) {
  values.sort((a, b) => a - b);
  const mid = Math.floor(values.length / 2);
  return values.length % 2 ? values[mid] : (values[mid - 1] + values[mid]) / 2;
}

const columns = ['Total', 'GPU', 'Renderers', 'Browser', 'Other'];
function summarize(r, local) {
  const label = r.name + (r.reduceGraphicsMemory ? ' (reduced)' : '');
  const context = label + ' ' + r.tabs + ' tabs';
  assert(
    r.valid && r.selectedPageFocus && r.awake === r.tabs,
    context + ' failed',
  );
  for (const pages of [r.first, r.before, r.after]) {
    assert.equal(pages.length, r.tabs, context + ' incomplete pages');
    pages.forEach((p, i) => {
      assert(
        p &&
          p.ready === 'complete' &&
          !p.discarded &&
          p.chars >= 180 &&
          Number.isFinite(p.stamp) &&
          p.stamp === r.first[i].stamp,
        context + ' invalid document ' + i,
      );
      if (pages !== r.first)
        assert.equal(
          p.visible,
          i === r.tabs - 1 ? 'visible' : 'hidden',
          context,
        );
    });
  }
  const { cores, data } = r.samples;
  assert(Number.isInteger(cores) && cores > 0);
  assert.equal(data.length, local ? 5 : 7, context + ' truncated samples');
  const samples = data.filter((s) => s.ids === s.count && s.resident > 0);
  assert(samples.length >= 3, context + ' missing complete counters');
  const roles = new Map(r.roles.map((p) => [String(p.id), p.type]));
  for (const role of ['browser', 'renderer', 'GPU'])
    assert(
      r.roles.some((p) => p.type === role),
      context + ' missing ' + role,
    );
  // Windows also reports processes absent from the Chromium snapshot.
  // Include them and all utility services under Other.
  const cpu = [0, 0, 0, 0, 0];
  const ram = samples.map((sample, i) => {
    const sizes = [sample.resident, 0, 0, 0, 0];
    const previous = samples[i - 1];
    assert(
      Number.isFinite(sample.time) &&
        (!previous || previous.time < sample.time),
    );
    const ids = new Set();
    for (const pair of sample.perProcess) {
      assert(/^\d+:\d+$/.test(pair), context);
      const [id, mib] = pair.split(':');
      const role = roles.get(id);
      const group =
        role === 'GPU'
          ? 1
          : role === 'renderer'
            ? 2
            : role === 'browser'
              ? 3
              : 4;
      assert(!ids.has(id) && Number.isFinite(sample.cpu[id]), context);
      ids.add(id);
      sizes[group] += Number(mib);
      // Match PIDs in adjacent complete samples, as measure-live does.
      const elapsed = sample.cpu[id] - (previous?.cpu[id] ?? sample.cpu[id]);
      assert(elapsed >= 0, context + ' counter reset');
      cpu[group] += elapsed;
      cpu[0] += elapsed;
    }
    assert.equal(ids.size, sample.count, context);
    return sizes;
  });
  const capacity = (samples.at(-1).time - samples[0].time) * cores;
  const cells = columns.map(
    (_, i) =>
      median(ram.map((row) => row[i])) +
      ' / ' +
      ((100 * cpu[i]) / capacity).toFixed(3) +
      '%',
  );
  return [label, r.tabs, ...cells, samples.length + '/' + data.length].join(
    ' | ',
  );
}

const paths = process.argv.slice(2);
assert(paths.length, 'Supply one or more measure-live results.json files');
const rows = [];
let workload;
for (const file of paths) {
  const run = JSON.parse(await readFile(file, 'utf8'));
  const base = new URL(run.sites[0]);
  const local = base.hostname === '127.0.0.1';
  assert.deepEqual(
    run.sites,
    local ? sites.map((_, i) => base.origin + '/page/' + i) : sites,
    file + ' unexpected site list',
  );
  assert(
    run.readings.length > 0 && run.readings.length % 2 === 0,
    file + ' incomplete run',
  );
  for (let i = 0; i < run.readings.length; i += 2) {
    const [one, all] = run.readings.slice(i, i + 2);
    assert(
      one.tabs === 1 &&
        all.tabs === 12 &&
        one.name === all.name &&
        one.version === all.version &&
        one.reduceGraphicsMemory === all.reduceGraphicsMemory &&
        one.samples.cores === all.samples.cores &&
        one.first[0].stamp === all.first[0].stamp,
      file + ' mismatched checkpoints',
    );
    const signature = { local, cores: all.samples.cores };
    workload ??= signature;
    assert.deepEqual(signature, workload, file + ' mismatched workload');
    for (const r of [one, all])
      rows.push('| ' + run.date + ' | ' + summarize(r, local) + ' |');
  }
}
console.log(
  'Median private MiB / CPU as a percentage of machine capacity. Role medians use rounded process sizes and may not sum to the total. Renderers include browser UI.\n',
);
console.log(
  '| Run (UTC) | Mode | Tabs | ' + columns.join(' | ') + ' | Samples |',
);
console.log('|---|---|---:|---:|---:|---:|---:|---:|---:|');
console.log(rows.join('\n'));
