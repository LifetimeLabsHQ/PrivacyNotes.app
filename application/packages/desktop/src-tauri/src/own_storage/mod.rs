//! A person's own storage: the native request path. The web view never holds
//! the storage secret and never names an address: it asks for an operation on
//! an object of the one storage the person confirmed on this device, and this
//! side builds, signs and sends it.
//!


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
