"""Process supervision and synthetic booking data. Does not import a server in the timing path."""

import contextlib
import hashlib
import http.client
import json
import os
import queue
import re
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import threading
import traceback
from pathlib import Path
from time import perf_counter_ns

import psutil

BASE = Path(__file__).resolve().parents[1]
if not __debug__:
    raise RuntimeError("Do not disable assertions when verifying measurements")
TRIAL = Path(os.environ["EVA_TRIAL_DIR"]).resolve()
BIN = TRIAL / "bin"
OUT = TRIAL / "out"
WORK = TRIAL / "work"
DEFAULT = ["eva31", "eva30", "rust", "go", "py"]
TUNED = ["eva31", "eva30-wide", "rust-pool", "go-win-pool", "py-pool"]
CONTROLS = ["eva31-wide", "eva31-old-sql", "eva31-no-reuse", "go-pool"]
ALL = list(dict.fromkeys(DEFAULT + TUNED + CONTROLS))
PORT_RE = re.compile(rb"LISTEN 127\.0\.0\.1:([0-9]+)\s*")
STOCK = "7b1d7dae9fd2b9da58d7c0cb7ae117f33afe86d2693a7a228db7ac9c4bf154ce"
BOOK = {"key": "K-01", "action": "book", "id": "R-01", "slot": "A"}
MOVE = {"key": "K-02", "action": "reschedule", "id": "R-01", "slot": "B"}
EARLY = {"key": "K-05", "action": "cancel", "id": "R-01", "minutes": 719, "member": True}
CANCEL = {**EARLY, "key": "K-03", "minutes": 720}
PENDING = {
    "schema": "appointments.workspace/v1",
    "id": "R-01",
    "service": 2,
    "readOnly": False,
    "seats": {"A": 1, "B": 0},
    "record": {"slot": "B", "status": "confirmed"},
    "events": 2,
}
OPEN = {**PENDING, "events": 0, "record": None, "seats": {"A": 1, "B": 1}}
CLOSED = {**PENDING, "events": 3, "record": {"slot": "B", "status": "cancelled"}, "seats": OPEN["seats"]}
ENDPOINT = "/workspace/R-01"
POST = "/appointments"


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def encode(data):
    return json.dumps(data, separators=(",", ":"), allow_nan=False)


def write_json(path, data):
    path.write_text(
        json.dumps(data, ensure_ascii=False, indent=2, allow_nan=False) + "\n", encoding="utf8", newline="\n"
    )


def append_json(path, data):
    with path.open("a", encoding="utf8", newline="\n") as f:
        f.write(encode(data) + "\n")
        f.flush()


def record_failure(label, exc):
    # Keep exception text and line numbers private. Use basenames only so
    # failure diagnostics can be reviewed without revealing profile paths.
    with (OUT / "diagnostic.txt").open("a", encoding="utf8") as stream:
        print(label, repr(exc)[:1200], file=stream)
        for frame in traceback.extract_tb(exc.__traceback__):
            print(Path(frame.filename).name, frame.lineno, frame.name, file=stream)


def connection(port):
    return http.client.HTTPConnection("127.0.0.1", port, timeout=16)


def exchange(conn, path, data=None, method=None, mime="application/json"):
    body = encode(data).encode() if isinstance(data, dict) else data
    headers = {"Connection": "keep-alive"}
    if body is not None:
        headers["Content-Type"] = mime
    conn.request(method or ("POST" if body is not None else "GET"), path, body, headers)
    response = conn.getresponse()
    payload = response.read()
    return response.status, json.loads(payload)


def request(port, *args, **kwargs):
    with contextlib.closing(connection(port)) as channel:
        return exchange(channel, *args, **kwargs)


def launch_args(name, workers=8):
    assert name in ALL
    env = os.environ.copy()
    if name.startswith("eva"):
        # Let the service choose its default, up to 8 workers on this host.
        args = [BIN / (name + ".exe"), "0"]
        if workers != 8:
            args.extend(["0", "60", str(workers)])
    elif name.startswith("rust"):
        args = [BIN / "rust.exe", str(workers)]
    elif name.startswith("go"):
        args = [BIN / ("go-win.exe" if "win" in name else "go.exe")]
        if name == "go":
            env.pop("GOMAXPROCS", None)
        else:
            env["GOMAXPROCS"] = str(workers)
    elif name.startswith("py"):
        args = [sys.executable, "-B", BASE / "py/server.py", str(workers)]
    if name.endswith("-pool"):
        args.append("--pool")
    return [str(a) for a in args], env


@contextlib.contextmanager
def fixture(seed="seed"):
    with tempfile.TemporaryDirectory(dir=WORK, prefix="trial-") as root:
        folder = Path(root)
        if seed:
            shutil.copyfile(WORK / (seed + ".db"), folder / "appointments.db")
        yield folder


class Instance:
    def __init__(self, name, folder, workers=8):
        self.name, self.folder = name, folder
        self.args, self.env = launch_args(name, workers)

    def __enter__(self):
        # Start a waiting reader before the measured interval. On Windows a
        # pipe read on an unresponsive child otherwise has no timeout.
        todo, result = queue.Queue(), queue.Queue()

        def listen():
            pipe = todo.get()
            if pipe:
                result.put((pipe.readline(1000), perf_counter_ns()))

        reader = threading.Thread(target=listen, daemon=True)
        reader.start()
        self.t0 = perf_counter_ns()
        try:
            self.child = subprocess.Popen(
                self.args,
                env=self.env,
                cwd=self.folder,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                creationflags=subprocess.CREATE_NO_WINDOW,
            )
        except BaseException:
            todo.put(None)
            raise
        self.spawned = perf_counter_ns()
        todo.put(self.child.stdout)
        try:
            line, stamp = result.get(timeout=20)
            self.listening = stamp
            match = PORT_RE.fullmatch(line)
            if not match:
                raise RuntimeError((self.name, line))
            self.port = int(match[1])
            return self
        except BaseException as error:
            self.stop()
            raise RuntimeError((self.name, self.stderr[:450])) from error

    def stop(self):
        if self.child.poll() is None:
            self.child.terminate()
        self.stdout, self.stderr = self.child.communicate(timeout=8)

    def __exit__(self, *exc):
        died = self.child.poll() is not None
        self.stop()
        expected = getattr(self, "normal_exit", False)
        if exc[0] is None and ((died and not expected) or self.stderr):
            raise RuntimeError((self.name, self.child.returncode, self.stderr[:500]))

    def request(self, *args, **kwargs):
        return request(self.port, *args, **kwargs)

    def sample(self):
        if not hasattr(self, "proc"):
            self.proc = psutil.Process(self.child.pid)
        mem = self.proc.memory_info()
        cpu = self.proc.cpu_times()
        return {
            "rss": mem.rss,
            "private": mem.private,
            "peakRss": mem.peak_wset,
            "peakCommit": mem.peak_pagefile,
            "threads": self.proc.num_threads(),
            "handles": self.proc.num_handles(),
            "cpu": cpu.kernel + cpu.user if hasattr(cpu, "kernel") else cpu.system + cpu.user,
        }


def inspect_db(directory):
    filename = directory / "appointments.db"
    assert filename.exists()
    with contextlib.closing(sqlite3.connect(filename.as_uri() + "?mode=ro", uri=True)) as c:
        assert c.execute("PRAGMA integrity_check").fetchall() == [("ok",)]
        assert c.execute("PRAGMA foreign_key_check").fetchall() == []
        assert c.execute("PRAGMA user_version").fetchone() == (2,)
        assert c.execute("PRAGMA journal_mode").fetchone() == ("delete",)
        receipts = {k: [json.loads(q), json.loads(r)] for k, q, r in c.execute("SELECT * FROM receipts")}
        events = c.execute("SELECT seq,token,booking,action FROM events ORDER BY seq").fetchall()
        bookings = c.execute("SELECT id,slot,status,revision FROM bookings ORDER BY id").fetchall()
        seats = dict(c.execute("SELECT * FROM slots ORDER BY id"))
    return {"seats": seats, "receipts": receipts, "events": events, "bookings": bookings}


def verify_ledger(folder):
    # Replay the event stream independently. Check both receipts and revisions,
    # not just row counts. Only schema-2 benchmark fixtures use this replay.
    snapshot = inspect_db(folder)
    state = {}
    free = {"A": 1, "B": 1}
    assert len(snapshot["events"]) == len(snapshot["receipts"])
    for expected, (seq, token, identifier, action) in enumerate(snapshot["events"], 1):
        assert expected == seq
        req, actual = snapshot["receipts"][token]
        assert (req["key"], req["id"], req["action"]) == (token, identifier, action)
        old, status, version = state.get(identifier, (None, None, 0))
        assert status != "cancelled"
        assert (action == "book") == (old is None)
        slot = req.get("slot", old)
        if action == "reschedule":
            assert slot != old
        before = dict(free)
        if old:
            free[old] += 1
        if action == "cancel":
            assert req["minutes"] >= (720 if req["member"] else 1440)
            status = "cancelled"
        else:
            assert free[slot] == 1
            free[slot] -= 1
            status = "confirmed"
        state[identifier] = (slot, status, version + 1)
        assert actual == {
            "key": token,
            "id": identifier,
            "action": action,
            "slot": slot,
            "previous": old,
            "status": status,
            "before": before,
            "after": free,
        }, (token, actual, free)
    assert snapshot["seats"] == free
    assert snapshot["bookings"] == sorted((i, *row) for i, row in state.items())
    return len(snapshot["events"])


def make_seed():
    assert digest(BIN / "eva30.exe") == STOCK
    with fixture(None) as folder:
        with Instance("eva30", folder) as s:
            assert s.request(ENDPOINT) == (200, OPEN)
            shutil.copyfile(folder / "appointments.db", WORK / "empty.db")
            for cmd in (BOOK, MOVE):
                result = s.request(POST, cmd)
                assert result[0] == 200 and result[1]["replayed"] is False, result
            assert s.request(ENDPOINT) == (200, PENDING)
        assert verify_ledger(folder) == 2
        shutil.copyfile(folder / "appointments.db", WORK / "seed.db")
