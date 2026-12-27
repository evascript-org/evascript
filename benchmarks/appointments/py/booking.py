"""Local appointment service with a durable, idempotent SQLite ledger."""
import contextlib
import json
import queue
import re
import sqlite3
import threading

MIGRATIONS = [
    [
        "CREATE TABLE slots(id TEXT PRIMARY KEY, remaining INTEGER NOT NULL CHECK(remaining BETWEEN 0 AND 1))",
        "INSERT INTO slots VALUES('A',1),('B',1)",
        "CREATE TABLE bookings(id TEXT PRIMARY KEY, slot TEXT NOT NULL REFERENCES slots(id), "
        "status TEXT NOT NULL CHECK(status IN ('confirmed','cancelled')))",
        "CREATE UNIQUE INDEX one_per_slot ON bookings(slot) WHERE status='confirmed'",
        "CREATE TABLE receipts(token TEXT PRIMARY KEY, request TEXT NOT NULL, payload TEXT NOT NULL)",
    ],
    [
        "ALTER TABLE bookings ADD COLUMN revision INTEGER NOT NULL DEFAULT 1",
        "CREATE TABLE events(seq INTEGER PRIMARY KEY, token TEXT NOT NULL UNIQUE REFERENCES receipts(token), "
        "booking TEXT NOT NULL REFERENCES bookings(id), action TEXT NOT NULL)",
    ],
]
SNAPSHOT = (
    "SELECT (SELECT remaining FROM slots WHERE id='A'),"
    "(SELECT remaining FROM slots WHERE id='B'),b.slot,b.status,"
    "(SELECT count(*) FROM receipts) FROM (SELECT ? AS id) AS r "
    "LEFT JOIN bookings AS b ON b.id=r.id"
)
VALID_ID = re.compile(r"[A-Za-z0-9_-]{1,48}")


class Failure(Exception):
    def __init__(self, status, reason):
        self.status = status
        self.reason = reason


def encode(obj):
    return json.dumps(obj, separators=(",", ":"))


def valid_id(value):
    return isinstance(value, str) and VALID_ID.fullmatch(value)


def decode(data):
    if isinstance(data, dict) and valid_id(data.get("key")) and valid_id(data.get("id")):
        action = data.get("action")
        if len(data) == 4 and action in ("book", "reschedule") and data.get("slot") in ("A", "B"):
            return data
        minutes = data.get("minutes")
        if (len(data) == 5 and action == "cancel" and isinstance(data.get("member"), bool)
                and type(minutes) in (int, float) and 0 <= minutes <= 1_000_000 and minutes % 1 == 0):
            return data
    raise Failure(400, "invalid")


def migrate(db):
    version = db.execute("PRAGMA user_version").fetchone()[0]
    if not 0 <= version <= len(MIGRATIONS):
        raise ValueError("Unsupported database version")
    for i in range(version, len(MIGRATIONS)):
        for sql in MIGRATIONS[i]:
            db.execute(sql)
        db.execute(f"PRAGMA user_version={i + 1}")


def seats(db):
    slots = dict(db.execute("SELECT id,remaining FROM slots ORDER BY id"))
    if slots.keys() != {"A", "B"}:
        raise Failure(500, "capacity-invariant")
    return slots


def lookup(db, identifier):
    return db.execute("SELECT slot,status FROM bookings WHERE id=?", (identifier,)).fetchone()


def decide(cmd, current, before):
    action = cmd["action"]
    old = current[0] if current else None
    slot = cmd.get("slot", old)
    if action == "book" and current:
        raise Failure(409, "already-booked")
    if action != "book" and not current:
        raise Failure(404, "not-found")
    if current and current[1] == "cancelled":
        raise Failure(409, "already-cancelled")
    if action == "reschedule" and old == slot:
        raise Failure(409, "unchanged")
    cancel = action == "cancel"
    if cancel and cmd["minutes"] < (720 if cmd["member"] else 1440):
        raise Failure(409, "fee-required")
    if not cancel and before[slot] <= 0:
        raise Failure(409, "full")
    after = before.copy()
    if old:
        after[old] += 1
    if not cancel:
        after[slot] -= 1
    if any(n not in (0, 1) for n in after.values()):
        raise Failure(500, "capacity-invariant")
    return {"key": cmd["key"], "action": action, "id": cmd["id"], "previous": old,
            "slot": slot, "status": "cancelled" if cancel else "confirmed",
            "before": before, "after": after}


DECISION = ("SELECT r.request,r.payload,b.slot,b.status,"
            "(SELECT remaining FROM slots WHERE id='A'),"
            "(SELECT remaining FROM slots WHERE id='B'),(SELECT count(*) FROM slots) "
            "FROM (SELECT ? AS token,? AS id) x LEFT JOIN receipts r ON r.token=x.token "
            "LEFT JOIN bookings b ON b.id=x.id")


def evaluate(db, cmd):
    request, payload, slot, status, a, b, count = db.execute(DECISION, (cmd["key"], cmd["id"])).fetchone()
    if request is not None:
        if json.loads(request) != cmd:
            raise Failure(409, "key-conflict")
        return {"replayed": True, "record": json.loads(payload)}
    if count != 2 or a is None or b is None:
        raise Failure(500, "capacity-invariant")
    current = (slot, status) if slot is not None else None
    return {"replayed": False, "record": decide(cmd, current, {"A": a, "B": b})}


def apply(db, cmd):
    key, identifier, action = cmd["key"], cmd["id"], cmd["action"]
    reply = evaluate(db, cmd)
    if reply["replayed"]:
        return reply
    change = reply["record"]
    before = change["before"]
    for slot, count in change["after"].items():
        if before[slot] != count:
            rows = db.execute("UPDATE slots SET remaining=? WHERE id=? AND remaining=?",
                              (count, slot, before[slot])).rowcount
            if rows != 1:
                raise Failure(500, "capacity-invariant")
    if action == "book":
        saved = db.execute("INSERT INTO bookings(id,slot,status) VALUES(?,?,?)",
                           (identifier, change["slot"], change["status"]))
    else:
        saved = db.execute("UPDATE bookings SET slot=?, status=?, revision=revision+1 "
                           "WHERE id=? AND status='confirmed'", (change["slot"], change["status"], identifier))
    if saved.rowcount != 1:
        raise Failure(500, "capacity-invariant")
    db.execute("INSERT INTO receipts VALUES(?,?,?)", (key, encode(cmd), encode(change)))
    db.execute("INSERT INTO events(token,booking,action) VALUES(?,?,?)", (key, identifier, action))
    return reply


class Service:
    def __init__(self, workers, pool):
        self.permits = threading.BoundedSemaphore(workers)
        self.writer = threading.Lock()
        self.idle = {mode: queue.LifoQueue() for mode in ("ro", "rwc")} if pool else {}
        with self.connection(True) as db:
            db.execute("BEGIN IMMEDIATE")
            migrate(db)
            db.commit()

    @contextlib.contextmanager
    def connection(self, write=False):
        mode = "rwc" if write else "ro"
        idle = self.idle.get(mode)
        with self.permits:
            try:
                db = idle.get_nowait() if idle else None
            except queue.Empty:
                db = None
            if db is None:
                db = sqlite3.connect(f"file:appointments.db?mode={mode}", uri=True, timeout=3,
                                     isolation_level=None, check_same_thread=False)
                db.execute("PRAGMA foreign_keys=ON")
            try:
                yield db
            finally:
                if db.in_transaction:
                    db.rollback()
                if idle:
                    idle.put(db)
                else:
                    db.close()

    def route(self, method, path, media, body):
        if method == "GET" and path == "/health":
            return {"status": "ok", "service": 2}
        if method == "GET" and path == "/slots":
            with self.connection() as db:
                return seats(db)
        if method == "POST" and path == "/appointments":
            if media.partition(";")[0].strip().lower() != "application/json":
                raise Failure(415, "json-required")
            try:
                cmd = decode(json.loads(body))
            except (ValueError, UnicodeError):
                raise Failure(400, "invalid")
            with self.connection(True) as db:
                first = evaluate(db, cmd)
                if first["replayed"]:
                    return first
                with self.writer:
                    db.execute("BEGIN IMMEDIATE")
                    try:
                        answer = apply(db, cmd)
                        db.commit()
                        return answer
                    finally:
                        if db.in_transaction:
                            db.rollback()
        prefix, _, identifier = path.rpartition("/")
        if prefix in ("/workspace", "/appointments") and identifier:
            if method != "GET":
                raise Failure(405, "Method not allowed")
            if not valid_id(identifier):
                raise Failure(400, "invalid")
            with self.connection() as db:
                if prefix == "/appointments":
                    row = lookup(db, identifier)
                    if not row:
                        raise Failure(404, "not-found")
                    return {"slot": row[0], "status": row[1]}
                a, b, slot, status, events = db.execute(SNAPSHOT, (identifier,)).fetchone()
                return {"schema": "appointments.workspace/v1", "id": identifier, "service": 2,
                        "readOnly": False, "seats": {"A": a, "B": b},
                        "record": {"slot": slot, "status": status} if slot else None, "events": events}
        if path in ("/appointments", "/health", "/slots"):
            raise Failure(405, "Method not allowed")
        raise Failure(404, "No such route")

    def handle(self, method, path, media="", body=b""):
        try:
            return 200, encode(self.route(method, path, media, body)).encode()
        except Failure as e:
            return e.status, encode({"error": e.reason}).encode()
        except sqlite3.Error as e:
            if getattr(e, "sqlite_errorcode", 0) & 255 in (sqlite3.SQLITE_BUSY, sqlite3.SQLITE_LOCKED):
                return 503, b'{"error":"busy"}'
            return 500, b'{"error":"sql"}'
