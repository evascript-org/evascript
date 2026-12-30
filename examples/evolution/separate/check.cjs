'use strict';

// The search order and stop decision live in the EvaScript kernel. This
// synthetic host reviews the calls and compares two tiny state machines.
const assert = require('node:assert/strict');
const {spawnSync} = require('node:child_process');
const {createHash} = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const compiler = path.resolve(process.argv[2] || path.join(__dirname, '../../..',
  process.platform === 'win32' ? 'eva.exe' : 'eva'));
const parent = fs.realpathSync.native(path.resolve(process.argv[3] || os.tmpdir()));
const source = path.join(__dirname, 'search.eva');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const dir = fs.mkdtempSync(path.join(parent, 'eva-separate-'));
const owned = new Map();
function identity(file, directory = false) {
  const s = fs.lstatSync(file, {bigint: true});
  assert(!s.isSymbolicLink() && (directory ? s.isDirectory() : s.isFile()));
  return [s.dev, s.ino, s.birthtimeNs].join('/');
}
const original = identity(dir, true);
function build(name) {
  const out = path.join(dir, name);
  assert(!fs.existsSync(out));
  const r = spawnSync(compiler, ['build', '--kernel', '--wasm', source, '-o', out], {
    cwd: dir, encoding: 'utf8', windowsHide: true, timeout: 60000,
    env: {...process.env, TMP: dir, TEMP: dir, TMPDIR: dir}
  });
  if (fs.existsSync(out)) owned.set(out, identity(out));
  if (r.error) throw r.error;
  assert.equal(r.status, 0, r.stderr + r.stdout);
  return fs.readFileSync(out);
}
function cleanup() {
  assert.equal(fs.realpathSync.native(dir), dir);
  assert.equal(path.dirname(dir), parent);
  assert(/^eva-separate-[a-zA-Z0-9_-]+$/.test(path.basename(dir)));
  assert.equal(identity(dir, true), original);
  for (const [file, stamp] of owned) {
    assert.equal(path.dirname(file), dir);
    assert.equal(identity(file), stamp);
    fs.unlinkSync(file);
  }
  fs.rmdirSync(dir); // Only an empty directory, never an unrecognized file.
}

// Build small reference alphabets by extending arrays of symbols, without
// using powers or the module's numeric traversal.
function words(base, depth) {
  const symbols = Array.from({length: base}, (_, i) => i);
  const list = [];
  let level = [[]];
  for (let i = 0; i < depth; ++i) {
    level = level.flatMap(prefix => symbols.map(op => [...prefix, op]));
    for (const word of level) {
      const code = word.reduce((n, op) => n * base + op, 0);
      list.push([code, word.length]);
    }
  }
  return list;
}
function decode(base, code, length) {
  const word = Array(length);
  for (let i = length - 1; i >= 0; --i) {
    word[i] = code % base;
    code = Math.floor(code / base);
  }
  assert.equal(code, 0);
  return word;
}

// 0 queues a unit, 1 dispatches one, 2 clears the queue. The second
// implementation mistakenly bills the whole backlog on a single dispatch.
function simulate(initial, input, faulty) {
  const state = {...initial};
  for (const op of input) {
    if (op === 0) ++state.queued;
    if (op === 1 && state.queued) {
      state.billed += faulty ? state.queued : 1;
      --state.queued;
    }
    if (op === 2) state.queued = 0;
  }
  return [state.queued, state.billed];
}
function observe(code, length) {
  const initial = Object.freeze({queued: 0, billed: 0});
  const word = decode(3, code, length);
  const left = simulate(initial, word, false);
  const right = simulate(initial, word, true);
  return 1 + left.findIndex((value, i) => value !== right[i]);
}
const none = [-1, -1, -1];
function witness(api) {
  return ['witness-code', 'witness-length', 'witness-metric'].map(k => api[k]());
}
function tests() {
  const bytes = build('search.wasm');
  assert.deepEqual(build('again.wasm'), bytes);
  const module = new WebAssembly.Module(bytes);
  assert.deepEqual(WebAssembly.Module.imports(module),
    [{module: 'host', name: 'probe', kind: 'function'}]);
  let checks = 0, calls = 0, total = 0, probe;
  const api = new WebAssembly.Instance(module, {host: {probe(code, length) {
    const i = calls++;
    return probe(code, length, i);
  }}}).exports;
  assert.equal(api.search.length, 3);
  for (const k of ['examined', 'witness-code', 'witness-length', 'witness-metric']) {
    assert.equal(api[k].length, 0);
  }
  assert.equal(api.examined(), 0);
  assert.deepEqual(witness(api), none);
  function check(args, evaluate, status, expected, evidence = none) {
    calls = 0;
    probe = evaluate;
    assert.equal(api.search(...args), status, 'search ' + args);
    assert.equal(api.examined(), calls);
    assert.equal(calls, expected);
    assert.deepEqual(witness(api), evidence);
    total += calls;
    ++checks;
  }

  const same = () => 0;
  const never = () => assert.fail('unexpected probe');
  check([3, 4, 120], observe, 1, 14, [1, 3, 2]);
  const [code, length, metric] = witness(api);
  const input = decode(3, code, length);
  assert.deepEqual(input, [0, 0, 1]);
  let other = 0;
  const second = new WebAssembly.Instance(module, {host: {probe() { ++other; return 99; }}}).exports;
  assert.equal(second.search(1, 1, 1), 1);
  assert.deepEqual(witness(second), [0, 1, 99]);
  assert.equal(other, 1);
  assert.equal(second.examined(), other);
  assert.deepEqual(witness(api), [code, length, metric]);
  assert.equal(api.examined(), 14);
  check([3, 4, 13], observe, -1, 13);
  check([3, 4, 14], observe, 1, 14, [1, 3, 2]);
  check([3, 4, 120], same, 0, 120);
  check([1, 16, 16], (c, n, i) => {
    assert.equal(c, 0);
    assert.equal(n, i + 1);
    return n === 16 ? 31 : 0;
  }, 1, 16, [0, 16, 31]);
  check([1, 16, 16], same, 0, 16);
  check([1, 1, 0], never, -1, 0);

  const invalid = [
    [0, 1, 1], [17, 1, 1], [-2147483648, 1, 1], [1, 0, 1],
    [1, 17, 1], [1, 2147483647, 1], [1, 1, -1], [1, 1, 1000001],
    [1, 1, 2147483647], [0, 0, 0]
  ];
  for (const args of invalid) {
    check([1, 1, 1], () => 1, 1, 1, [0, 1, 1]);
    check(args, never, -2, 0);
  }
  for (const error of [-1, -8, -2147483648]) {
    check([1, 1, 1], () => 1, 1, 1, [0, 1, 1]);
    check([2, 3, 14], (_c, _n, i) => i === 4 ? error : 0, -2, 5);
  }

  // For every small first disagreement, stop one call short and on time.
  let firstHits = 0;
  for (let base = 1; base <= 4; ++base) {
    const expected = words(base, 4);
    function at(hit) {
      return (c, n, i) => {
        assert.equal(c, expected[i][0]);
        assert.equal(n, expected[i][1]);
        return i === hit ? 7 : 0;
      };
    }
    for (let i = 0; i < expected.length; ++i) {
      check([base, 4, i + 1], at(i), 1, i + 1, [...expected[i], 7]);
      check([base, 4, i], at(i), -1, i);
      ++firstHits;
    }
    check([base, 4, expected.length], at(-1), 0, expected.length);
    check([base, 4, 1000000], at(-1), 0, expected.length);
  }

  // i32 cannot hold 16^16. Compare the full million-call prefix with
  // independently computed BigInt offsets for the theoretical levels.
  const starts = [0];
  let histories = 0n;
  for (let i = 1; i <= 16; ++i) {
    starts.push(histories);
    histories += 16n ** BigInt(i);
  }
  function prefix(c, n, i) {
    assert(n >= 1 && n <= 5 && c >= 0 && c < 16 ** n);
    assert.equal(Number(starts[n]) + c, i);
    return 0;
  }
  check([16, 16, 1000000], prefix, -1, 1000000);
  check([16, 16, 1000000], (c, n, i) => {
    prefix(c, n, i);
    return i === 999999 ? 2147483647 : 0;
  }, 1, 1000000, [999999 - Number(starts[5]), 5, 2147483647]);
  // Every supported parameter pair. Check the exact boundary when it
  // fits in the budget and an interrupted prefix for larger spaces.
  let ranges = 0;
  for (let a = 1; a <= 16; ++a) {
    for (let h = 1; h <= 16; ++h) {
      const base = BigInt(a);
      const count = a === 1 ? BigInt(h) : (base ** BigInt(h + 1) - base) / (base - 1n);
      const fits = count <= 1000000n;
      const limit = fits ? Number(count) : 4096;
      check([a, h, limit], same, fits ? 0 : -1, limit);
      check([a, h, limit - 1], same, -1, limit - 1);
      ++ranges;
    }
  }
  assert.deepEqual(witness(second), [0, 1, 99]);
  assert.equal(other, 1);
  return {ok: true, checks, ranges, firstHits, probes: total + other, instances: 2,
    example: {input, code, length, metric, examined: 14},
    maxRange: {histories: String(histories), budget: 1000000, status: -1},
    sourceSha256: hash(fs.readFileSync(source)), wasmSha256: hash(bytes), wasmBytes: bytes.length};
}

let report;
try {
  report = tests();
} finally {
  cleanup();
}
console.log(JSON.stringify(report));
