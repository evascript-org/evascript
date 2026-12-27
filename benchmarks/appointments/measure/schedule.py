"""Fixed, reproducible order. A failure keeps its slot. No replacement runs."""

import argparse
from datetime import datetime, timezone
import random
import re
import time

from common import (
    ALL, DEFAULT, TUNED, CONTROLS, OUT, append_json, json, psutil, record_failure, write_json,
)
from trial import trial, short


def schedule():
    base = list(dict.fromkeys(DEFAULT + TUNED))
    extended = TUNED + CONTROLS
    rng = random.Random(3102026)
    planned = []

    def group(label, names, mode, clients, rounds, ms=4000, waves=0):
        assert len(set(names)) == len(names)
        order = names.copy()
        rng.shuffle(order)
        for turn in range(rounds):
            if turn % len(names) == 0:
                rng.shuffle(order)
            j = turn % len(names)
            for pos, name in enumerate(order[j:] + order[:j], 1):
                planned.append(dict(group=label, server=name, round=turn+1, position=pos,
                                    Scenario=mode, Clients=clients, duration=ms, waves=waves))

    group("single", base, "workspace", 1, 5)
    group("defaultReads", base, "workspace", 32, 5)
    group("defaultMix", DEFAULT, "mix", 32, 3, 8000)
    group("capacity", ["eva30", "eva30-wide", "eva31"], "burst", 128, 3, 0, 4)
    group("reads", extended, "workspace", 128, 5)
    group("history", TUNED, "history", 128, 3)
    group("http", TUNED, "health", 128, 3)
    group("serial", TUNED, "commit", 1, 5, 0, 32)
    group("moves", TUNED, "live", 128, 5, 0, 64)
    group("races", TUNED, "race", 128, 5, 0, 24)
    group("retries", extended, "mix", 128, 5, 30000)
    group("extended", ["eva31"], "mix", 128, 1, 120000)
    return planned


def classify(exc):
    text = str(exc).lower()
    # Preserve a numeric response code without publishing payloads, ports or stack traces.
    status = re.search(r"unexpected http ([1-5][0-9]{2})\b", text)
    if status:
        return "unexpected http " + status[1]
    for key in ("unexpected server close", "eof", "connection reset", "timeout",
                "timed out", "wrong json", "unexpected http", "inconsistent snapshot",
                "no winner", "changed persistent data"):
        if key in text:
            return key
    return type(exc).__name__


def now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def run(smoke):
    path = OUT / ("smoke.jsonl" if smoke else "http.jsonl")
    if path.exists():
        raise FileExistsError(path.name)
    proofs = json.loads((OUT/"compatibility.json").read_text("utf8"))
    if smoke:
        # Reuse the actual command shapes (including inactive zero fields).
        # The larger history database requires the separate minute grid.
        groups = {"reads", "retries", "http", "capacity", "serial", "moves", "races"}
        plan = [{**row, "duration":650 if row["duration"] else 0,
                 "waves":3 if row["waves"] else 0} for row in schedule()
                if row["round"] == 1 and row["group"] in groups
                and (row["server"] in TUNED or row["group"] == "capacity")]
    else:
        for name in ALL:
            proof = proofs[name]
            assert proof["matchingResponses"] == 56 and proof["minuteGrid"]["cases"] == 2882
        assert (OUT/"retirement.json").exists()
        plan = schedule()
        write_json(OUT/"plan.json",plan)

    print(now(), "attempts", len(plan), flush=True)
    errors = 0
    for i,spec in enumerate(plan,1):
        print(f"{i}/{len(plan)}",spec["group"],spec["round"],spec["server"],end=" ",flush=True)
        row = {**spec, "ordinal":i, "beforeCpuPercent":psutil.cpu_percent(0.15), "startUtc":now()}
        try:
            sample = trial(spec["server"], spec["Scenario"], spec["Clients"],
                           spec["duration"], spec["waves"], timeout=spec["duration"]/1000 + 55)
            assert sample.pop("Waves") == spec["waves"]
            row.update(sample)
            row.update(status="passed")
            print(short(row),flush=True)
        except Exception as exc:
            errors += 1
            row.update(status="failed",error=classify(exc))
            print("FAIL",row["error"],flush=True)
            # Full diagnostics stay local. Published receipts contain no paths.
            record_failure(f"HTTP {i} {spec['server']} {spec['group']}", exc)
        row["endUtc"] = now()
        append_json(path,row)
        if spec["Scenario"] in ("race","live","burst"):
            time.sleep(0.1)
    print(now(), "complete", len(plan), "failed", errors, flush=True)
    if errors and smoke:
        raise SystemExit(1)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--smoke",action="store_true")
    run(parser.parse_args().smoke)
