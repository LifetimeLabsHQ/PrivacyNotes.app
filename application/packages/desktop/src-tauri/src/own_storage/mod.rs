//! A person's own storage: the native request path (own-storage.md, section 7,
//! PR 4). The web view never holds the storage secret and never names an
//! address: it asks for an operation on an object of the one storage the
//! person confirmed on this device, and this side builds, signs and sends it.
//!
//! - `address`: which addresses may be reached (rules 5 and 6).
//! - `pin`: the confirmed storage and its normal form (rules 3, 5 and 10).
//! - `names`: the object and folder names, step 2's files and step 3's kinds (8.3).
//! - `request`: every request shape there is (rule 7).
//! - `sigv4`: the S3 signature (rules 3 and 16).
//! - `send`: one request to the pinned storage (rules 6, 8 and 9).
//! - `store`: the secret, sealed under a device key of its own (rule 14).
//! - `prompt`: the windows that ask the person (rules 1, 2, 12 and 15).
//! - `flow`: the life of the pin and its secret (rules 2, 10, 14 and 15).
//! - `commands`: what the web view can call (rules 4, 9 and 11).
//! - `top`: what a restore learns of a storage's top level (S6, 8.10).
//!
//! Spec: docs/contrib/own-storage.md (section 7, PR 4)


pub mod address;
pub mod commands;
pub mod flow;
#[cfg(test)]
mod live;
pub mod names;
pub mod pin;
pub mod prompt;
pub mod request;
pub mod send;
pub mod sigv4;
pub mod store;
pub mod top;
