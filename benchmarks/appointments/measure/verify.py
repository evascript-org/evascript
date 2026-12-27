"""Black-box comparison before timing. Every write goes to a temporary database."""

import argparse
import sys
import os

from common import (
    ALL,
    BASE,
    BIN,
    BOOK,
    CANCEL,
    CLOSED,
    EARLY,
    ENDPOINT,
    MOVE,
    OPEN,
    OUT,
    PENDING,
    POST,
    WORK,
    Instance,
    connection,
    contextlib,
    exchange,
    fixture,
    inspect_db,
    json,
    make_seed,
    shutil,
    sqlite3,
    subprocess,
    verify_ledger,
    write_json,
)


def contains(result, status, payload):
    assert result[0] == status and json.dumps(result[1], sort_keys=True) == json.dumps(
        payload, sort_keys=True
    ), result


def setup():
    make_seed()
    binary = BIN / "legacy.exe"
    with fixture(None) as folder:
        (folder / "upgrade.test").write_bytes(b"isolated fixture")
        subprocess.run([binary, "create"], cwd=folder, check=True, capture_output=True)
        shutil.copyfile(folder / "appointments.db", WORK / "legacy.db")
    with fixture(None) as folder:
        engines = {}
        for revision in ("30","31"):
            engines["eva"+revision] = json.loads(subprocess.check_output(
                [BIN / ("settings"+revision+".exe")],cwd=folder))
        values = json.loads(subprocess.check_output([BIN / "rust-settings.exe"],cwd=folder))
        assert values[0] == values[1]
        engines["rust"] = values[0]
        for variant in ("go","go-win"):
            engines[variant] = json.loads((OUT / (variant+"-engine.json")).read_text(encoding="utf8"))
        probe = """import booking, json
with booking.Service(8, False).connection() as connection:
    row = connection.execute('SELECT sqlite_version(),synchronous,journal_mode,foreign_keys,timeout '
                             'FROM pragma_synchronous,pragma_journal_mode,pragma_foreign_keys,pragma_busy_timeout').fetchone()
    print(json.dumps(row))"""
        engines["py"] = json.loads(subprocess.check_output(
            [sys.executable, "-B", "-c", probe], cwd=folder, env=dict(os.environ, PYTHONPATH=str(BASE / "py"))))
    assert engines["eva31"] == engines["eva30"] == engines["rust"] == engines["go-win"]
    assert all(row[1:] == [2, "delete", 1, 3000] for row in engines.values()), engines
    write_json(OUT / "engines.json", engines)
    print("SQLite engine, sync, journal, FK, lock timeout", engines, flush=True)


def compatibility(name):
    replies = []

    def check(path, data, code, expected, method=None, mime="application/json"):
        got = s.request(path, data, method, mime)
        contains(got, code, expected)
        replies.append(got)

    def submit(data, replay=False):
        code, body = s.request(POST, data)
        assert code == 200 and body["replayed"] is replay and body["record"]["key"] == data["key"], (
            code,
            body,
        )
        replies.append((code, body))

    def reject(data, status, error):
        check(POST, data, status, {"error": error})

    with fixture(None) as folder:
        with Instance(name, folder) as s:
            check("/health", None, 200, {"status": "ok", "service": 2})
            check("/slots", None, 200, OPEN["seats"])
            check(ENDPOINT, None, 200, OPEN)
            check("/appointments/R-01", None, 404, {"error": "not-found"})
            check("/appointments/bad!", None, 400, {"error": "invalid"})
            check("/workspace/" + "x" * 49, None, 400, {"error": "invalid"})
            check("/missing", None, 404, {"error": "No such route"})
            check(POST, None, 405, {"error": "Method not allowed"})
            check(POST, BOOK, 415, {"error": "json-required"}, mime="text/plain")
            for value in [
                b"{",
                b"null",
                b"[]",
                {},
                {"key": "no-data"},
                {**BOOK, "slot": "C"},
                {**BOOK, "id": "bad/id"},
                {**BOOK, "id": "bad!"},
                {**BOOK, "key": ""},
                {**BOOK, "extra": 0},
                {**BOOK, "action": "delete"},
                {**EARLY, "minutes": -1},
                {**EARLY, "minutes": 1000001},
                {**EARLY, "minutes": 0.5},
                {**EARLY, "minutes": "720"},
                {**EARLY, "minutes": True},
                {**EARLY, "member": 1},
            ]:
                reject(value, 400, "invalid")
            reject(MOVE, 404, "not-found")
            submit(BOOK)
            submit(dict(reversed(list(BOOK.items()))), True)
            reject({**BOOK, "id": "other"}, 409, "key-conflict")
            reject({**BOOK, "key": "again"}, 409, "already-booked")
            reject({**BOOK, "id": "other", "key": "full"}, 409, "full")
            reject({**MOVE, "slot": "A"}, 409, "unchanged")
            submit(MOVE)
            reject(EARLY, 409, "fee-required")
            check(ENDPOINT, None, 200, PENDING)
            check("/appointments/R-01", None, 200, PENDING["record"])
            check("/slots", None, 200, PENDING["seats"])
        assert verify_ledger(folder) == 2
        with Instance(name, folder) as s:
            check(ENDPOINT, None, 200, PENDING)
            submit(BOOK, True)
            submit(MOVE, True)
            reject({**EARLY, "minutes": 1439, "member": False}, 409, "fee-required")
            submit(CANCEL)
            reject({**CANCEL, "key": "again"}, 409, "already-cancelled")
            check(ENDPOINT, None, 200, CLOSED)
        with Instance(name, folder) as s:
            check(ENDPOINT, None, 200, CLOSED)
            submit(CANCEL, True)
            check("/slots", None, 200, OPEN["seats"])
        assert verify_ledger(folder) == 3
        assert inspect_db(folder)["bookings"] == [("R-01", "B", "cancelled", 3)]
    with fixture("legacy") as folder:
        with Instance(name, folder) as s:
            submit({**BOOK, "key": "legacy"}, True)
            check("/slots", None, 200, {"A": 0, "B": 1})
            submit(MOVE)
            check(ENDPOINT, None, 200, PENDING)
        state = inspect_db(folder)
        assert len(state["events"]) == 1 and len(state["receipts"]) == 2
    with fixture() as folder:
        with Instance(name, folder) as s:
            with contextlib.closing(sqlite3.connect(folder / "appointments.db")) as conn:
                conn.execute("BEGIN IMMEDIATE")
                conn.execute("UPDATE slots SET remaining=0 WHERE id='A'")
                check(ENDPOINT, None, 200, PENDING)
                reject(CANCEL, 503, "busy")
                conn.rollback()
            submit(CANCEL)
            submit(CANCEL, True)
        assert verify_ledger(folder) == 3
    return replies


def matrix(name):
    # Each minute gets a distinct reservation and a real cancellation.
    # Rejections leave the booking in place. A separate request releases it.
    yes = no = 0
    with fixture(None) as folder:
        with Instance(name, folder) as s, contextlib.closing(connection(s.port)) as conn:
            for member in (False, True):
                for minutes in range(1441):
                    token = f"D{int(member)}-{minutes}"
                    book = {"id": token, "slot": "A", "action": "book", "key": "b" + token}
                    status, reply = exchange(conn, POST, book)
                    assert (
                        status == 200
                        and not reply["replayed"]
                        and reply["record"]["after"] == {"A": 0, "B": 1}
                    )
                    cancel = {
                        "key": "x" + token,
                        "action": "cancel",
                        "id": token,
                        "member": member,
                        "minutes": minutes,
                    }
                    result = exchange(conn, POST, cancel)
                    if minutes // 60 < (12 if member else 24):
                        contains(result, 409, {"error": "fee-required"})
                        no += 1
                        result = exchange(conn, POST, {**cancel, "key": "z" + token, "minutes": 1440})
                    else:
                        yes += 1
                    assert (
                        result[0] == 200
                        and result[1]["record"]["after"] == OPEN["seats"]
                        and not result[1]["replayed"]
                    )
                    if minutes in (719, 720, 1439, 1440):
                        print(name, "member", member, "minutes", minutes, "verified", yes + no, flush=True)
        assert (yes, no) == (722, 2160)
        assert verify_ledger(folder) == 5764
        with Instance(name, folder) as s:
            contains(s.request("/slots"), 200, OPEN["seats"])
            contains(s.request("/appointments/D1-720"), 200, {"slot": "A", "status": "cancelled"})
        if name == "eva31":
            with Instance(name, folder) as s:
                assert s.request(POST, BOOK)[0] == 200 and s.request(POST, MOVE)[0] == 200
                contains(s.request(ENDPOINT), 200, {**PENDING, "events": 5766})
            assert verify_ledger(folder) == 5766
            shutil.copyfile(folder / "appointments.db", WORK / "history.db")
    return {
        "cases": yes + no,
        "accepted": yes,
        "refused": no,
        "commitsChecked": 5764,
        "afterRestart": True,
    }


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("Do not disable assertions")
    p = argparse.ArgumentParser()
    p.add_argument("--matrix", nargs="*", default=[])
    p.add_argument("--all-minutes", action="store_true")
    p.add_argument(
        "--names",
        nargs="+",
        default=ALL,
    )
    args = p.parse_args()
    setup()
    oracle = None
    proof = {}
    for name in args.names:
        actual = compatibility(name)
        if oracle is None:
            assert name == "eva31"
            oracle = actual
        assert json.dumps(actual, sort_keys=True) == json.dumps(oracle, sort_keys=True)
        proof[name] = {
            "matchingResponses": len(actual),
            "newDb": True,
            "legacyUpgrade": True,
            "busyRetry": True,
        }
        print(name, proof[name], flush=True)
    write_json(OUT / "compatibility.json", proof)
    for name in (args.names if args.all_minutes else args.matrix):
        assert name in proof
        proof[name]["minuteGrid"] = matrix(name)
        write_json(OUT / "compatibility.json", proof)
        print(name, proof[name]["minuteGrid"], flush=True)
