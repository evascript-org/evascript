"""Fresh process, warm filesystem. Timed through a successful SQLite snapshot."""

import argparse
from datetime import datetime, timezone
import random
import statistics
import time

from common import (
    DEFAULT,
    TUNED,
    ENDPOINT,
    OPEN,
    OUT,
    PENDING,
    Instance,
    append_json,
    fixture,
    make_seed,
    perf_counter_ns,
    record_failure,
)


def run(name, seed):
    with fixture(seed) as folder, Instance(name, folder) as service:
        reply = service.request(ENDPOINT)
        done = perf_counter_ns()
        assert reply == (200, PENDING if seed else OPEN), reply
        elapsed = (done - service.t0) / 1e6
        ready = (service.listening - service.t0) / 1e6
        spawn = (service.spawned - service.t0) / 1e6
        time.sleep(0.25)
        sample = service.sample()
        return {
            "server": name,
            "database": "existing" if seed else "fresh",
            "spawnMs": spawn,
            "listeningMs": ready,
            "readyMs": elapsed,
            **sample,
        }


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--names", nargs="+", default=list(dict.fromkeys(DEFAULT + TUNED)))
    parser.add_argument("--rounds", type=int, default=36)
    parser.add_argument("--out", default="starts")
    args = parser.parse_args()
    assert __debug__
    outfile = OUT / (args.out + ".jsonl")
    if outfile.exists():
        raise FileExistsError(outfile.name)
    if not args.rounds or args.rounds < 1:
        raise ValueError("rounds")
    make_seed()
    rng = random.Random(30101)
    for name in args.names:
        run(name, None)
        run(name, "seed")
    # Randomize each block, then rotate so every candidate occupies each
    # position exactly once. Mirror the two database states.
    history = {}
    for seq in range(args.rounds):
        offset = seq % len(args.names)
        if not offset:
            order = list(args.names)
            rng.shuffle(order)
        rotated = order[offset:] + order[:offset]
        seeds = ["seed", None]
        rng.shuffle(seeds)
        for seed in seeds:
            sequence = rotated if seed else rotated[::-1]
            for pos, name in enumerate(sequence):
                when = datetime.now(timezone.utc).isoformat(timespec="milliseconds")
                try:
                    record = run(name, seed)
                    record["status"] = "passed"
                except Exception as exc:
                    record = {"server":name,"database":"existing" if seed else "fresh",
                              "status":"failed", "error":type(exc).__name__}
                    record_failure(f"Startup {name} {seed} {seq+1}", exc)
                    print("Startup failed",name,seq+1,record["error"],flush=True)
                record.update(round=seq + 1, position=pos + 1, startUtc=when)
                append_json(outfile, record)
                if record["status"] == "passed":
                    history.setdefault((name, record["database"]), []).append(record["readyMs"])
        if (seq + 1) % 6 == 0 or seq + 1 == args.rounds:
            print(
                seq + 1,
                {"/".join(k): round(statistics.median(v), 2) for k, v in history.items()},
                flush=True,
            )
