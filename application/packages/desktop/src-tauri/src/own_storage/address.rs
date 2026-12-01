//! Which addresses the own storage command may connect to (own-storage.md,
//! PR 4, rules 5 and 6).
//!
//! Not the clipper's rule: a person's NAS sits on a private address or a
//! Tailscale one (100.64.0.0/10), so both are allowed here, for the one
//! storage the person confirmed. Refused, on every resolved address and an
//! IPv6 address judged by the IPv4 address it carries:
//! - loopback, always: no public certificate names 127.0.0.1 (O12), and a
//!   service on this device is nobody's storage;
//! - link-local, with the cloud metadata address 169.254.169.254 and
//!   fe80::/10;
//! - all of 0.0.0.0/8, multicast, broadcast and the reserved 240.0.0.0/4;
//! - the metadata addresses 100.100.100.200 and fd00:ec2::254;
//! - the local NAT64 prefix 64:ff9b:1::/48.

use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};

use crate::clip_fetch::embedded_v4;

/// Whether the command must never connect to `ip`.
pub fn is_refused(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => refused_v4(v4),
        IpAddr::V6(v6) => match embedded_v4(v6) {
            Some(v4) => refused_v4(v4),
            None => refused_v6(v6),
        },
    }
}

fn refused_v4(ip: Ipv4Addr) -> bool {
    let [a, ..] = ip.octets();
    a == 0
        || ip.is_loopback()
        || ip.is_link_local()
        || ip.is_multicast()
        || ip.is_broadcast()
        || ip == Ipv4Addr::new(100, 100, 100, 200)
        || a >= 240
}

fn refused_v6(ip: Ipv6Addr) -> bool {
    let s = ip.segments();
    ip.is_unspecified()
        || ip.is_loopback()
        || ip.is_multicast()
        || (s[0] & 0xffc0) == 0xfe80
        || ip == Ipv6Addr::new(0xfd00, 0x0ec2, 0, 0, 0, 0, 0, 0x0254)
        || (s[0] == 0x0064 && s[1] == 0xff9b && s[2] == 0x0001)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn refused(s: &str) -> bool {
        is_refused(s.parse().expect("an address"))
    }

    #[test]
    fn refuses_what_rule_5_names() {
        for a in [
            "127.0.0.1", "127.8.8.8", "::1", "169.254.169.254", "169.254.1.2", "fe80::1", "febf::1", "0.0.0.0", "0.1.2.3",
            "224.0.0.1", "239.255.255.250", "ff02::1", "255.255.255.255", "240.0.0.1", "100.100.100.200", "fd00:ec2::254",
            "64:ff9b:1::1", "64:ff9b:1:ffff::a00:1", "::",
        ] {
            assert!(refused(a), "{a} must be refused");
        }
    }

    #[test]
    fn judges_an_ipv6_address_by_the_ipv4_address_inside() {
        for a in ["::ffff:127.0.0.1", "::ffff:169.254.169.254", "64:ff9b::7f00:1", "::ffff:0:a9fe:a9fe", "2002:7f00:1::1"] {
            assert!(refused(a), "{a} carries a refused address");
        }
        for a in ["::ffff:192.168.1.10", "64:ff9b::c0a8:10a", "::ffff:100.64.0.7"] {
            assert!(!refused(a), "{a} carries an allowed address");
        }
    }

    #[test]
    fn allows_private_tailscale_and_public_addresses() {
        for a in [
            "10.0.0.5", "172.16.0.1", "192.168.10.20", "100.64.0.1", "100.88.0.7", "100.127.255.254", "fd12:3456::1",
            "fd00:ec2::253", "93.184.216.34", "2606:4700::1111", "100.100.100.201",
        ] {
            assert!(!refused(a), "{a} must be allowed");
        }
    }
}
