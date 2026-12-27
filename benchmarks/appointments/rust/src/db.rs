use rusqlite::{Connection, OpenFlags, Result};
use std::time::Duration;

pub fn open(write: bool) -> Result<Connection> {
    let flags = if write {
        OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_CREATE
    } else {
        OpenFlags::SQLITE_OPEN_READ_ONLY
    };
    let db =
        Connection::open_with_flags("appointments.db", flags | OpenFlags::SQLITE_OPEN_FULL_MUTEX)?;
    db.busy_timeout(Duration::from_secs(3))?;
    db.execute_batch("PRAGMA foreign_keys=ON")?;
    Ok(db)
}
