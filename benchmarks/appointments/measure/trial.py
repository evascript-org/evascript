"""One isolated server process, one independent HTTP load process, one database."""

import ctypes
import time
from statistics import median

from common import (
    BIN,
    ENDPOINT,
    OPEN,
    OUT,
    PENDING,
    Instance,
    append_json,
    digest,
    fixture,
    json,
    os,
    perf_counter_ns,
    psutil,
    subprocess,
    verify_ledger,
)

counter = ctypes.windll.kernel32.QueryPerformanceCounter


def ticks():
    cell = ctypes.c_int64()
    assert counter(ctypes.byref(cell))
    return cell.value


def process_baseline():
    values = psutil.cpu_times()
    return [values.user + values.system + values.idle, values.idle]


def run_load(service, mode, clients, duration, waves, warm, timeout):
    args = [
        BIN / "load.exe",
        "-port",
        str(service.port),
        "-mode",
        mode,
        "-c",
        str(clients),
        "-ms",
        str(duration),
        "-waves",
        str(waves),
        "-warm",
        str(warm),
    ]
    return collect(service, mode, clients, timeout, args)


def collect(service, mode, clients, timeout, args):
    env = dict(os.environ, GOMAXPROCS="6")
    samples = []
    sys_start = process_baseline()
    idle = service.sample()
    start = perf_counter_ns()
    with (service.folder / "load-errors.txt").open("w+b") as error_file, subprocess.Popen(
        args,
        cwd=service.folder,
        stdin=subprocess.DEVNULL,
        env=env,
        creationflags=subprocess.CREATE_NO_WINDOW,
        stdout=subprocess.PIPE,
        stderr=error_file,
    ) as load:
        client = psutil.Process(load.pid)
        try:
            while load.poll() is None:
                sample = service.sample()
                try:
                    cpu = client.cpu_times()
                    sample["driverCpu"] = cpu.user + cpu.system
                except psutil.NoSuchProcess:
                    break
                sample["tick"] = ticks()
                samples.append(sample)
                if perf_counter_ns() - start > timeout * 1e9:
                    raise TimeoutError((service.name, mode, clients, "load timeout"))
                time.sleep(0.025)
            output, _ = load.communicate(timeout=5)
            error_file.seek(0)
            errors = error_file.read(1024)
        finally:
            if load.poll() is None:
                load.kill()
                load.wait(timeout=5)
    sys_end = process_baseline()
    end = service.sample()
    if load.returncode or errors:
        raise RuntimeError(
            (service.name, mode, clients, load.returncode, errors[:370].decode(errors="replace"))
        )
    report = json.loads(output)
    lo, hi = report["StartTick"], report["EndTick"]
    if not (lo < hi and report["Clients"] == clients and report["Scenario"] == mode):
        raise ValueError("invalid workload receipt")
    timed = [s for s in samples if lo <= s["tick"] <= hi]
    if report["ElapsedMs"] >= 250 and len(timed) < 2:
        raise ValueError("failed to sample running process")

    def cpu_rate(name):
        if len(timed) < 2:
            return None
        return (
            (timed[-1][name] - timed[0][name])
            * report["Frequency"]
            / (timed[-1]["tick"] - timed[0]["tick"])
        )

    mem = {
        "idle": idle,
        "first_handles": (timed[0] if timed else idle)["handles"],
        "last_handles": (timed[-1] if timed else end)["handles"],
        "max_handles": max([s["handles"] for s in timed] or [end["handles"]]),
        "end_handles": end["handles"],
        "timedSamples": len(timed),
        "peakRss": end["peakRss"],
        "peakPrivate": end["peakCommit"],
        "cores": cpu_rate("cpu"),
        "driverCores": cpu_rate("driverCpu"),
        "machineBusy": 1 - (sys_end[1] - sys_start[1]) / max(0.01, sys_end[0] - sys_start[0]),
    }
    for key in ("rss", "private", "threads"):
        vals = [s[key] for s in timed] or [end[key]]
        mem[key] = median(vals)
        mem["max_" + key] = max(vals)
    report["memory"] = mem
    return report


def check_metrics(r, mode, c, duration, waves):
    n = r["All"]["N"]
    assert n == r["OK"] + r["Expected409"] == r["Reads"]["N"] + r["Writes"]["N"]
    assert abs(n * 1000 / r["ElapsedMs"] - r["RPS"]) < 0.0001
    if mode == "burst":
        assert n == waves * c == r["OK"] == r["Reads"]["N"] and r["Sockets"] == n + c
    elif mode == "race":
        assert n == waves * (c + 1) and r["Expected409"] == waves * (c - 1)
        assert r["OK"] == r["Commits"] == waves * 2
    elif mode == "live":
        assert n == waves * c and r["Expected409"] == 0
        assert r["Commits"] == waves == r["Writes"]["N"] and r["Batches"]["N"] == waves
    elif mode == "commit":
        assert n == waves * 3 == r["Commits"] == r["OK"] == r["Writes"]["N"]
    else:
        assert r["ElapsedMs"] >= duration and r["Commits"] == 0 and sum(r["Counts"]) == n
        if mode == "mix":
            assert len(r["Counts"]) == 6 and max(r["Counts"]) - min(r["Counts"]) <= 1
            assert r["Expected409"] == sum(r["Counts"][2:4]) and r["Reads"]["N"] == sum(r["Counts"][4:])
        else:
            assert r["Expected409"] == 0 and r["Reads"]["N"] == n


def trial(name, mode, c, duration=4000, waves=32, warm=6, workers=8, timeout=125):
    assert not (name == "eva30" and c > 32 and mode != "burst"), (
        "The stock service accepts at most 32 persistent clients"
    )
    seed = {"commit": "empty", "history": "history"}.get(mode, "seed")
    entry = {"commit": OPEN, "history": {**PENDING, "events": 5766}}.get(mode, PENDING)
    with fixture(seed) as folder:
        db = folder / "appointments.db"
        before = digest(db)
        with Instance(name, folder, workers) as server:
            assert server.request(ENDPOINT) == (200, entry)
            time.sleep(0.1)
            result = run_load(server, mode, c, duration, waves, warm, timeout)
            check_metrics(result, mode, c, duration, waves)
            if mode == "commit":
                expected = {**OPEN, "events": 3 * waves}
            elif mode == "race":
                expected = {**PENDING, "events": 2 + 2 * waves}
            elif mode == "live":
                expected = {**PENDING, "events": 2 + waves}
                if waves % 2:
                    expected.update(seats={"A": 0, "B": 1}, record={"slot": "A", "status": "confirmed"})
            else:
                expected = entry
            got = server.request(ENDPOINT)
            assert got == (200, expected), (got, expected)
        if result["Commits"]:
            assert verify_ledger(folder) == expected["events"]
        else:
            assert digest(db) == before, "Read/retry operation changed persistent data"
        # Keep the exact interval locally. Discard both absolute counter readings.
        result["elapsedTicks"] = result.pop("EndTick") - result.pop("StartTick")
        result["ticksPerSecond"] = result.pop("Frequency")
        result.update(
            server=name,
            workers=(psutil.cpu_count() if name == "go" else (min(workers, psutil.cpu_count()) if name.startswith("eva") else workers)),
            database=seed,
            eventsAfter=expected["events"],
            diskVerified=True,
            requestedMs=duration if mode not in ("live", "race", "commit", "burst") else None,
        )
        return result


def short(row):
    m = row["memory"]
    return (
        "%s %s c%d: %.1f/s p95 %.2f ms n=%d t=%.2f s, %.1f MiB RSS, %.1f MiB private, "
        "server/client %.2f/%.2f cores"
        % (
            row["server"],
            row["Scenario"],
            row["Clients"],
            row["RPS"],
            row["All"]["P95ms"],
            row["All"]["N"],
            row["ElapsedMs"] / 1000,
            m["rss"] / 1048576,
            m["private"] / 1048576,
            m["cores"] or 0,
            m["driverCores"] or 0,
        )
    )


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser()
    parser.add_argument("names", nargs="+")
    parser.add_argument(
        "--modes", nargs="+", default=["workspace", "mix", "live", "race", "commit", "health"]
    )
    parser.add_argument("--c", type=int, default=32)
    parser.add_argument("--ms", type=int, default=850)
    parser.add_argument("--waves", type=int, default=6)
    parser.add_argument("--workers", type=int, default=8)
    parser.add_argument("--out", default="pilot")
    args = parser.parse_args()
    for mode in args.modes:
        for name in args.names:
            result = trial(
                name, mode, 1 if mode == "commit" else args.c, args.ms, args.waves, workers=args.workers
            )
            print(short(result), flush=True)
            append_json(OUT / (args.out + ".jsonl"), result)
