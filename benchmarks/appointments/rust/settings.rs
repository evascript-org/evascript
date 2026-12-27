#[path = "src/db.rs"]
mod db;
use serde_json::json;

fn main() -> rusqlite::Result<()> {
    let mut settings = Vec::new();
    for write in [true, false] {
        let c = db::open(write)?;
        settings.push(c.query_row(
            "SELECT sqlite_version(),synchronous,journal_mode,foreign_keys,timeout
             FROM pragma_synchronous,pragma_journal_mode,pragma_foreign_keys,pragma_busy_timeout",
            [],
            |row| {
                Ok(json!([
                    row.get::<_, String>(0)?,
                    row.get::<_, i32>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, i32>(3)?,
                    row.get::<_, i32>(4)?
                ]))
            },
        )?);
    }
    println!("{}", json!(settings));
    Ok(())
}
