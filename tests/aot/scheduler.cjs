"use strict";
const {area,assert,run,compiler} = require("./workspace.cjs");
const w=area("scheduled-tasks");
try {
  const pre='(import "std/task" :as t)\n(import "std/collections" :as seq)\n';
  let cases=0;
  function check(source, expected) {
    const name="job"+(++cases)+".eva";
    w.write(name,pre+source);
    const text=run(compiler,["run",w.src(name)],expected?1:0).trim();
    if(expected) assert.match(text,expected);
    return text;
  }
  for(const [body,why] of [
    ["(t/id)",/requires a scheduled task/],
    ["(t/send 0 1)",/requires a scheduled task/],
    ["(t/try-receive 0)",/requires a scheduled task/],
    ["(t/close 0)",/requires a scheduled task/],
    ["(t/await-all 33 [] {})",/0..32 workers/],
    ["(t/await-all 1 [] {:channels [0]})",/capacity/],
    ["(t/await-all 1 [] {:channels [4096 1]})",/4096 slots/],
    ["(t/await-all 1 [] {:channels (seq/indices 17)})",/at most 16 channels/],
    ["(t/await-all 1 [] {:channels [1] :timeoutMs 0})",/positive timeoutMs/],
    ["(t/run 1 (lambda [x] x) (seq/indices 16385) {})",/16384/],
    ["(t/checked (t/await-all 2 [(t/spawn (t/receive 0)) (t/spawn (fail \"origin\"))] {:channels [1] :failFast true}))",/Task 1 failed: origin/],
    ["(__parallel-send 0 1 true)",/Unknown name/]
  ]) check(body,why);
  const payload="测".repeat(1362)+"ab";
  assert.equal(Buffer.byteLength(payload),4088);
  const nest=n=>"[".repeat(n)+"1"+"]".repeat(n);
  const packet=check(`
    (fn roundtrip [value] (t/send 0 value) (= value (get (t/receive 0) :value)))
    (def g (t/run 1 roundtrip ["${payload}" "${payload}a" ${nest(32)} ${nest(33)} :last] {:channels [1]}))
    (print (json (map (lambda [r] (if (get r :ok) (get r :value) (get r :error))) (get g :results))))
  `);
  assert.deepEqual(JSON.parse(packet),[true,"Channel message exceeds 4096 encoded bytes",true,"Channel message nesting exceeds 32",true]);
  const answer=check(`
    (def items (seq/indices 16384))
    (def jobs (t/run 4 (lambda [i] (= (t/id) i)) items {}))
    (print (json [(count (get jobs :results)) (seq/every? (lambda [r] (get r :value)) (get jobs :results))
           (= (map (lambda [r] (get r :index)) (get jobs :results)) items)]))
  `);
  assert.deepEqual(JSON.parse(answer),[16384,true,true]);
  console.log("Scheduler passed:",cases,"programs, 16384 ordered jobs, packet and cancellation boundaries");
} finally { w.clean(); }
