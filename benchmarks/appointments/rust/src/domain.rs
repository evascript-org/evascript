use crate::{Error, Result, INVALID, INVARIANT, NOT_FOUND};
use serde::{Deserialize, Deserializer, Serialize};
use std::collections::BTreeMap;

pub type Seats = BTreeMap<String, i64>;
pub type Booking = (String, String);

pub fn valid_id(id: &str) -> bool {
    (1..=48).contains(&id.len())
        && id
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-'))
}

fn minutes<'de, D: Deserializer<'de>>(input: D) -> std::result::Result<u32, D::Error> {
    let n = f64::deserialize(input)?;
    if n.fract() == 0.0 && (0.0..=1_000_000.0).contains(&n) {
        Ok(n as u32)
    } else {
        Err(serde::de::Error::custom("invalid minutes"))
    }
}

#[derive(Deserialize, Serialize, PartialEq)]
pub struct Request {
    pub id: String,
    pub key: String,
    #[serde(flatten)]
    action: Action,
}

#[derive(Deserialize, Serialize, PartialEq)]
#[serde(tag = "action", rename_all = "lowercase", deny_unknown_fields)]
enum Action {
    Book {
        slot: String,
    },
    Reschedule {
        slot: String,
    },
    Cancel {
        #[serde(deserialize_with = "minutes")]
        minutes: u32,
        member: bool,
    },
}

fn notice(member: bool) -> u32 {
    if member {
        720
    } else {
        1440
    }
}

#[derive(Serialize)]
pub struct Change<'a> {
    key: &'a str,
    id: &'a str,
    pub action: &'static str,
    previous: Option<String>,
    pub slot: String,
    pub status: &'static str,
    pub before: Seats,
    pub after: Seats,
}

impl Request {
    pub fn decode(body: &[u8]) -> Result<Self> {
        let req: Self = serde_json::from_slice(body).map_err(|_| INVALID)?;
        if !valid_id(&req.id) || !valid_id(&req.key) {
            return Err(INVALID);
        }
        if let Action::Book { slot } | Action::Reschedule { slot } = &req.action {
            if !matches!(slot.as_str(), "A" | "B") {
                return Err(INVALID);
            }
        }
        Ok(req)
    }

    pub fn decide(&self, current: Option<Booking>, before: Seats) -> Result<Change<'_>> {
        use Action::*;
        let mut after = before.clone();
        let previous = current.as_ref().map(|(s, _)| s.clone());
        let (action, slot) = match (&self.action, current) {
            (Book { .. }, Some(_)) => return Err(Error::conflict("already-booked")),
            (Book { slot }, None) => ("book", slot.clone()),
            (_, None) => return Err(NOT_FOUND),
            (_, Some((_, s))) if s == "cancelled" => {
                return Err(Error::conflict("already-cancelled"))
            }
            (Reschedule { slot }, Some((old, _))) => {
                if slot == &old {
                    return Err(Error::conflict("unchanged"));
                }
                ("reschedule", slot.clone())
            }
            (Cancel { minutes, member }, Some((old, _))) => {
                if *minutes < notice(*member) {
                    return Err(Error::conflict("fee-required"));
                }
                ("cancel", old)
            }
        };
        if let Some(old) = &previous {
            *after.get_mut(old).ok_or(INVARIANT)? += 1;
        }
        let status = if action == "cancel" {
            "cancelled"
        } else {
            let left = after.get_mut(&slot).ok_or(INVARIANT)?;
            if *left == 0 {
                return Err(Error::conflict("full"));
            }
            *left -= 1;
            "confirmed"
        };
        if !after.values().all(|n| (0..=1).contains(n)) {
            return Err(INVARIANT);
        }
        Ok(Change {
            key: &self.key,
            id: &self.id,
            action,
            previous,
            slot,
            status,
            before,
            after,
        })
    }
}
