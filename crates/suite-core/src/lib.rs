//! What every Willa app shares on the desktop.
//!
//! The hub uses all of it. Other apps need only [`recents::record`], which makes a
//! file show up on the hub's recent list.

pub mod catalog;
pub mod launch;
pub mod locate;
pub mod recents;

mod store;
pub use store::{read_json, write_json};
