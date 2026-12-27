mod db;
mod domain;
mod repository;

use axum::{
    body::Bytes,
    extract::{DefaultBodyLimit, Path, State},
    http::{header::CONTENT_TYPE, HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use rusqlite::{Connection, ErrorCode};
use serde_json::{json, Value};
use std::cell::RefCell;
use tokio::{net::TcpListener, runtime::Builder, task};

type Result<T> = std::result::Result<T, Error>;
#[derive(Debug)]
struct Error(StatusCode, &'static str);
const INVALID: Error = Error(StatusCode::BAD_REQUEST, "invalid");
const NOT_FOUND: Error = Error(StatusCode::NOT_FOUND, "not-found");
const INVARIANT: Error = Error(StatusCode::INTERNAL_SERVER_ERROR, "capacity-invariant");
const SQL: Error = Error(StatusCode::INTERNAL_SERVER_ERROR, "sql");

impl Error {
    fn conflict(reason: &'static str) -> Self {
        Self(StatusCode::CONFLICT, reason)
    }
}
impl From<rusqlite::Error> for Error {
    fn from(err: rusqlite::Error) -> Self {
        match err.sqlite_error_code() {
            Some(ErrorCode::DatabaseBusy | ErrorCode::DatabaseLocked) => {
                Self(StatusCode::SERVICE_UNAVAILABLE, "busy")
            }
            _ => SQL,
        }
    }
}
impl IntoResponse for Error {
    fn into_response(self) -> Response {
        (self.0, Json(json!({"error": self.1}))).into_response()
    }
}

#[derive(Clone, Copy)]
struct Database {
    reuse: bool,
}

impl Database {
    async fn run<F>(self, write: bool, op: F) -> Result<Json<Value>>
    where
        F: FnOnce(&mut Connection) -> Result<Value> + Send + 'static,
    {
        task::spawn_blocking(move || {
            if !self.reuse {
                return op(&mut db::open(write)?).map(Json);
            }
            // Each blocking worker owns at most one reader and one writer.
            thread_local! {
                static IDLE: RefCell<[Option<Connection>;2]> = const { RefCell::new([None,None]) };
            }
            IDLE.with_borrow_mut(|cache| {
                let slot = &mut cache[usize::from(write)];
                let mut db = match slot.take() {
                    Some(c) => c,
                    None => db::open(write)?,
                };
                let result = op(&mut db);
                if db.is_autocommit() {
                    *slot = Some(db);
                }
                result.map(Json)
            })
        })
        .await
        .map_err(|_| SQL)?
    }
}

async fn workspace(State(db): State<Database>, Path(id): Path<String>) -> Result<Json<Value>> {
    if !domain::valid_id(&id) {
        return Err(INVALID);
    }
    db.run(false, move |c| repository::workspace(c, &id)).await
}

async fn find(State(db): State<Database>, Path(id): Path<String>) -> Result<Json<Value>> {
    if !domain::valid_id(&id) {
        return Err(INVALID);
    }
    db.run(false, move |c| {
        let (slot, status) = repository::lookup(c, &id)?.ok_or(NOT_FOUND)?;
        Ok(json!({"slot":slot,"status":status}))
    })
    .await
}

async fn slots(State(db): State<Database>) -> Result<Json<Value>> {
    db.run(false, |c| Ok(json!(repository::seats(c)?))).await
}

async fn submit(
    State(db): State<Database>,
    headers: HeaderMap,
    body: Bytes,
) -> Result<Json<Value>> {
    let mime = headers
        .get(CONTENT_TYPE)
        .and_then(|h| h.to_str().ok())
        .unwrap_or_default();
    if !mime
        .split(';')
        .next()
        .unwrap_or_default()
        .trim()
        .eq_ignore_ascii_case("application/json")
    {
        return Err(Error(StatusCode::UNSUPPORTED_MEDIA_TYPE, "json-required"));
    }
    let command = domain::Request::decode(&body)?;
    db.run(true, move |c| repository::submit(c, &command)).await
}

async fn serve(reuse: bool) -> std::io::Result<()> {
    use axum::serve::ListenerExt;
    let app = Router::new()
        .route(
            "/health",
            get(|| async { Json(json!({"status":"ok","service":2})) }),
        )
        .route("/workspace/{id}", get(workspace))
        .route("/slots", get(slots))
        .route("/appointments/{id}", get(find))
        .route("/appointments", post(submit))
        .fallback(|| async { Error(StatusCode::NOT_FOUND, "No such route") })
        .method_not_allowed_fallback(|| async {
            Error(StatusCode::METHOD_NOT_ALLOWED, "Method not allowed")
        })
        .layer(DefaultBodyLimit::max(65536))
        .with_state(Database { reuse });
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    println!("LISTEN {}", listener.local_addr()?);
    axum::serve(
        listener.tap_io(|socket| {
            let _ = socket.set_nodelay(true);
        }),
        app,
    )
    .await
}

fn main() -> std::io::Result<()> {
    let workers: usize = std::env::args()
        .nth(1)
        .map_or(8, |n| n.parse().expect("worker limit"));
    let reuse = std::env::args().any(|v| v == "--pool");
    repository::migrate(&mut db::open(true).expect("database")).expect("migration");
    Builder::new_multi_thread()
        .worker_threads(workers)
        .max_blocking_threads(workers)
        .enable_all()
        .build()?
        .block_on(serve(reuse))
}
