"""Finite keep-alive correctness run. Exit normally and account for every lease."""

import concurrent.futures
import re
import threading

from common import (
    BOOK, MOVE, EARLY, ENDPOINT, POST, PENDING, OUT, Instance, connection,
    contextlib, digest, exchange, fixture, verify_ledger, write_json,
)


def check(name, iterations, replies):
    width = 128
    count = width * iterations * 6
    with fixture() as folder:
        db = folder / "appointments.db"
        before = digest(db)
        server = Instance(name, folder)
        # Use the public max-requests option. No termination on the success path.
        server.args.append(str(count))
        server.normal_exit = True
        barrier = threading.Barrier(width, timeout=30)
        with server:
            def worker(i):
                with contextlib.closing(connection(server.port)) as conn:
                    conn.connect()
                    original = conn.sock
                    barrier.wait()
                    for k in range(iterations):
                        for offset in range(6):
                            j = (i + offset) % 6
                            if j < 2:
                                cmd = (BOOK, MOVE)[j]
                                code, body = exchange(conn, POST, cmd)
                                assert code == 200 and body == replies[cmd["key"]]
                            elif j == 2:
                                assert exchange(conn, POST, EARLY) == (409, {"error": "fee-required"})
                            elif j == 3:
                                assert exchange(conn, POST, {**BOOK, "id": "other"}) == (409, {"error": "key-conflict"})
                            elif j == 4:
                                assert exchange(conn, ENDPOINT) == (200, PENDING)
                            else:
                                assert exchange(conn, "/slots") == (200, PENDING["seats"])
                            if k != iterations - 1 or offset != 5:
                                assert conn.sock is original, "unexpected connection change"
                return iterations * 6

            with concurrent.futures.ThreadPoolExecutor(max_workers=width) as pool:
                assert sum(pool.map(worker, range(width))) == count
            assert server.child.wait(timeout=20) == 0
        raw = server.stdout.decode("ascii")
        assert digest(db) == before and verify_ledger(folder) == 2
        def field(key):
            return int(re.search(r"\b" + re.escape(key) + r"=(\d+)\b", raw)[1])
        result = {k: field(k) for k in [
            "requests", "connections", "opened", "closed", "reused", "busy",
            "expired", "handlerErrors", "arenaGrowth", "workers", "peakClients",
        ]}
        assert result["requests"] == count == result["opened"] + result["reused"]
        assert result["opened"] == result["closed"]
        assert result["busy"] == result["handlerErrors"] == result["expired"] == result["arenaGrowth"] == 0
        assert result["connections"] == result["peakClients"] == width
        if name == "eva31":
            assert result["reused"] and result["opened"] <= 2 * result["workers"]
        else:
            assert result["reused"] == 0
        return {**result, "unchanged": True, "normalExit": True}


if __name__ == "__main__":
    from common import inspect_db

    with fixture() as folder:
        assert verify_ledger(folder) == 2
        replies = {k: {"replayed": True, "record": v[1]} for k, v in inspect_db(folder)["receipts"].items()}
    results = {}
    for service, rounds in [("eva31", 40), ("eva31-no-reuse", 2)]:
        results[service] = check(service, rounds, replies)
        print(service, results[service], flush=True)
    write_json(OUT/"retirement.json", results)
