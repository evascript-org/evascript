use crate::domain::{Booking, Change, Request, Seats};
use crate::{Error, Result, INVARIANT, SQL};
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde_json::{json, Value};
use std::sync::Mutex;

const MIGRATIONS: [&str; 2] = [
    "CREATE TABLE slots(id TEXT PRIMARY KEY, remaining INTEGER NOT NULL CHECK(remaining BETWEEN 0 AND 1));
     INSERT INTO slots VALUES('A',1),('B',1);
     CREATE TABLE bookings(id TEXT PRIMARY KEY, slot TEXT NOT NULL REFERENCES slots(id),
        status TEXT NOT NULL CHECK(status IN ('confirmed','cancelled')));
     CREATE UNIQUE INDEX one_per_slot ON bookings(slot) WHERE status='confirmed';
     CREATE TABLE receipts(token TEXT PRIMARY KEY, request TEXT NOT NULL, payload TEXT NOT NULL);",
    "ALTER TABLE bookings ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;
     CREATE TABLE events(seq INTEGER PRIMARY KEY, token TEXT NOT NULL UNIQUE REFERENCES receipts(token),
        booking TEXT NOT NULL REFERENCES bookings(id), action TEXT NOT NULL);",
];

pub fn migrate(db: &mut Connection) -> Result<()> {
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let version: usize = tx.query_row("PRAGMA user_version", [], |row| row.get(0))?;
    if version > MIGRATIONS.len() {
        return Err(SQL);
    }
    for (index, statement) in MIGRATIONS.iter().enumerate().skip(version) {
        tx.execute_batch(statement)?;
        tx.pragma_update(None, "user_version", index + 1)?;
    }
    Ok(tx.commit()?)
}

pub fn seats(db: &Connection) -> Result<Seats> {
    let mut stmt = db.prepare("SELECT id,remaining FROM slots ORDER BY id")?;
    let slots = stmt
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<rusqlite::Result<Seats>>()?;
    if slots.len() != 2 || !slots.contains_key("A") || !slots.contains_key("B") {
        return Err(INVARIANT);
    }
    Ok(slots)
}

pub fn lookup(db: &Connection, id: &str) -> Result<Option<Booking>> {
    Ok(db
        .query_row("SELECT slot,status FROM bookings WHERE id=?", [id], |r| {
            Ok((r.get(0)?, r.get(1)?))
        })
        .optional()?)
}

pub fn workspace(db: &Connection, id: &str) -> Result<Value> {
    const SNAPSHOT: &str = "SELECT (SELECT remaining FROM slots WHERE id='A'),\
        (SELECT remaining FROM slots WHERE id='B'),b.slot,b.status,\
        (SELECT count(*) FROM receipts) FROM (SELECT ? AS id) AS r \
        LEFT JOIN bookings AS b ON b.id=r.id";
    Ok(db.query_row(SNAPSHOT, [id], |r| {
        let slot: Option<String> = r.get(2)?;
        let status: Option<String> = r.get(3)?;
        Ok(json!({
            "schema":"appointments.workspace/v1", "id":id, "service":2, "readOnly":false,
            "seats":{"A": r.get::<_,i64>(0)?, "B": r.get::<_,i64>(1)?},
            "record":slot.map(|s|json!({"slot":s,"status":status})), "events": r.get::<_,i64>(4)?
        }))
    })?)
}

const DECISION: &str = "SELECT r.request,r.payload,b.slot,b.status,\
    (SELECT remaining FROM slots WHERE id='A'),\
    (SELECT remaining FROM slots WHERE id='B'),(SELECT count(*) FROM slots) \
    FROM (SELECT ? AS token,? AS id) x LEFT JOIN receipts r ON r.token=x.token \
    LEFT JOIN bookings b ON b.id=x.id";
static WRITER: Mutex<()> = Mutex::new(());

enum Decision<'a> {
    Replay(Value),
    Apply(Change<'a>),
}

fn evaluate<'a>(db: &Connection, req: &'a Request) -> Result<Decision<'a>> {
    let (text, payload, slot, status, a, b, n) =
        db.query_row(DECISION, [&req.key, &req.id], |r| {
            Ok((
                r.get::<_, Option<String>>(0)?,
                r.get::<_, Option<String>>(1)?,
                r.get::<_, Option<String>>(2)?,
                r.get::<_, Option<String>>(3)?,
                r.get::<_, i64>(4)?,
                r.get::<_, i64>(5)?,
                r.get::<_, i64>(6)?,
            ))
        })?;
    if let Some(text) = text {
        if &Request::decode(text.as_bytes()).map_err(|_| SQL)? != req {
            return Err(Error::conflict("key-conflict"));
        }
        let record: Value = serde_json::from_str(&payload.ok_or(SQL)?).map_err(|_| SQL)?;
        return Ok(Decision::Replay(json!({"replayed":true,"record":record})));
    }
    if n != 2 {
        return Err(INVARIANT);
    }
    let seats = Seats::from([("A".to_owned(), a), ("B".to_owned(), b)]);
    Ok(Decision::Apply(req.decide(slot.zip(status), seats)?))
}

pub fn submit(db: &mut Connection, req: &Request) -> Result<Value> {
    if let Decision::Replay(result) = evaluate(db, req)? {
        return Ok(result);
    }
    let _guard = WRITER.lock().map_err(|_| SQL)?;
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let change = match evaluate(&tx, req)? {
        Decision::Replay(value) => {
            tx.commit()?;
            return Ok(value);
        }
        Decision::Apply(change) => change,
    };
    for (slot, count) in &change.after {
        let old = change.before[slot];
        if *count != old
            && tx.execute(
                "UPDATE slots SET remaining=? WHERE id=? AND remaining=?",
                params![count, slot, old],
            )? != 1
        {
            return Err(INVARIANT);
        }
    }
    let rows = if change.action == "book" {
        tx.execute(
            "INSERT INTO bookings(id,slot,status) VALUES(?,?,?)",
            params![req.id, change.slot, change.status],
        )?
    } else {
        tx.execute("UPDATE bookings SET slot=?, status=?, revision=revision+1 WHERE id=? AND status='confirmed'",
                   params![change.slot, change.status, req.id])?
    };
    if rows != 1 {
        return Err(INVARIANT);
    }
    let payload = json!(change);
    tx.execute(
        "INSERT INTO receipts VALUES(?,?,?)",
        params![
            req.key,
            serde_json::to_string(req).map_err(|_| SQL)?,
            payload.to_string()
        ],
    )?;
    tx.execute(
        "INSERT INTO events(token,booking,action) VALUES(?,?,?)",
        params![req.key, req.id, change.action],
    )?;
    tx.commit()?;
    Ok(json!({"replayed":false,"record":payload}))
}
