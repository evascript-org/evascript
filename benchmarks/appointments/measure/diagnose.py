"""Recheck a retry failure separately, allowing the HTTP server to drain.

No timing or rate goes into the comparison. Use a prepared private directory.
"""

import argparse
import re
import shutil
import time

from common import BIN, WORK, ENDPOINT, PENDING, Instance, digest, fixture, json, os, subprocess, verify_ledger
from schedule import classify
from trial import check_metrics


def variant(kind, root):
    if kind in ("eva30-wide", "eva31-wide", "eva31", "eva31-old-sql"):
        return BIN / (kind + ".exe")
    # Both variants start at the exact same unpooled 3.0 application that
    # the 3.1 compiler builds with 128 connections for the main comparison.
    target = root / "copy"
    shutil.copytree(WORK / "eva31-wide", target)
    main = target / "service.eva"
    base = b"(assoc (http/options 8794) :max-clients 128)"
    text = main.read_bytes()
    assert text.count(base) == 1
    if kind == "more-time":
        options = b"(assoc " + base + b" :request-timeout-ms 15000)"
    elif kind == "writer-gate":
        options = b"(assoc (assoc " + base + b" :sqlite-file path) :sqlite-reuse false)"
    else:
        raise ValueError(kind)
    main.write_bytes(text.replace(base, options))
    compiler = BIN / "compiler31.exe"
    lock = root / "new.lock"
    output = root / "test.exe"
    for args in (["lock", "--root", target, "-o", lock],
                 ["build", lock, "--root", target, "--entry", "service.eva",
                  "--target", "storage", "-o", output]):
        subprocess.run([compiler, "package", *args], check=True, cwd=root,
                       stdout=subprocess.DEVNULL, creationflags=subprocess.CREATE_NO_WINDOW)
    return output


def diagnose(kind, seconds):
    with fixture() as root:
        db = root / "appointments.db"
        before = digest(db)
        image = variant(kind, root)
        server = Instance(kind if kind.startswith("eva") else "eva31-wide", root)
        # The idle exit counts time only after all sockets close. Leave the
        # connection cap, request timeout and automatic worker count intact
        # except for the option explicitly selected by the caller.
        server.args = [str(image), "0", "0", "2"]
        server.normal_exit = True
        with server:
            assert server.request(ENDPOINT) == (200, PENDING)
            time.sleep(0.1)
            run = subprocess.run(
                [BIN / "load.exe", "-port", str(server.port), "-mode", "mix",
                 "-c", "128", "-ms", str(seconds * 1000), "-waves", "0", "-warm", "6"],
                cwd=root, capture_output=True, timeout=seconds + 60,
                env=dict(os.environ, GOMAXPROCS="6"), creationflags=subprocess.CREATE_NO_WINDOW)
            server.child.wait(timeout=45)
        assert server.child.returncode == 0, server.child.returncode
        assert digest(db) == before and verify_ledger(root) == 2
        counters = {k: int(v) for k, v in re.findall(r"(\w+)=(\d+)", server.stdout.decode("ascii"))}
        result = dict(diagnostic=kind, duration=seconds, unchanged=True, status="passed",
                      sha256=digest(image), stop=counters)
        if run.returncode or run.stderr:
            result.update(status="failed", error=classify(RuntimeError(run.stderr[:370])))
        else:
            assert counters["expired"] == counters["handlerErrors"] == counters["arenaGrowth"] == 0
            traffic = json.loads(run.stdout)
            check_metrics(traffic, "mix", 128, seconds*1000, 0)
            assert counters["requests"] == 1 + traffic["Warm"] + traffic["All"]["N"]
            assert counters["connections"] == 1 + traffic["Sockets"]
        return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("cases", nargs="+", choices=["eva30-wide", "eva31-wide", "more-time",
                                                   "writer-gate", "eva31-old-sql", "eva31"])
    parser.add_argument("--seconds", default=30, type=int, choices=range(1, 61), metavar="1..60")
    args = parser.parse_args()
    for case in args.cases:
        print(json.dumps(diagnose(case, args.seconds)), flush=True)
