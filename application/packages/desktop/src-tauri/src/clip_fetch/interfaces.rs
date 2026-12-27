//! One snapshot per redirect hop. The OS owns all the pointers, so only
//! address bytes and network masks may leave the platform helpers.

use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};

use super::embedded_v4;

pub(super) struct Interface {
    address: IpAddr,
    mask: u128,
}

impl Interface {
    pub(super) fn contains(&self, ip: IpAddr) -> bool {
        match (self.address, ip) {
            (IpAddr::V4(own), IpAddr::V6(v6)) => embedded_v4(v6) == Some(own),
            (IpAddr::V6(own), IpAddr::V6(v6)) => (own.to_bits() ^ v6.to_bits()) & self.mask == 0,
            _ => self.address == ip,
        }
    }
}

#[cfg(unix)]
pub(super) fn snapshot() -> Option<Vec<Interface>> {
    let mut head = std::ptr::null_mut();
    let mut result = Vec::new();
    // SAFETY: getifaddrs supplies the linked list until freeifaddrs. Non-null
    // addresses have the layout named by sa_family. No borrowed data escapes.
    unsafe {
        if libc::getifaddrs(&mut head) != 0 || head.is_null() {
            return None;
        }
        let mut next = head;
        while let Some(entry) = next.as_ref() {
            next = entry.ifa_next;
            let Some(addr) = entry.ifa_addr.as_ref() else { continue };
            let mut mask = u128::MAX;
            let address = match i32::from(addr.sa_family) {
                libc::AF_INET => {
                    let raw = (*entry.ifa_addr.cast::<libc::sockaddr_in>()).sin_addr.s_addr;
                    IpAddr::V4(Ipv4Addr::from(raw.to_ne_bytes()))
                }
                libc::AF_INET6 => {
                    let raw = (*entry.ifa_addr.cast::<libc::sockaddr_in6>()).sin6_addr.s6_addr;
                    if entry.ifa_flags & libc::IFF_LOOPBACK as u32 == 0 {
                        let Some(net) = entry.ifa_netmask.cast::<libc::sockaddr_in6>().as_ref() else {
                            libc::freeifaddrs(head);
                            return None;
                        };
                        mask = u128::from_be_bytes(net.sin6_addr.s6_addr);
                    }
                    IpAddr::V6(Ipv6Addr::from(raw))
                }
                _ => continue,
            };
            result.push(Interface { address, mask });
        }
        libc::freeifaddrs(head);
    }
    (!result.is_empty()).then_some(result)
}

#[cfg(windows)]
pub(super) fn snapshot() -> Option<Vec<Interface>> {
    use windows::Win32::Foundation::ERROR_BUFFER_OVERFLOW;
    use windows::Win32::NetworkManagement::IpHelper::{
        GetAdaptersAddresses, GAA_FLAG_INCLUDE_PREFIX, IF_TYPE_SOFTWARE_LOOPBACK, IP_ADAPTER_ADDRESSES_LH,
    };
    use windows::Win32::Networking::WinSock::{AF_INET, AF_INET6, AF_UNSPEC, SOCKADDR_IN, SOCKADDR_IN6};

    let mut bytes = 15_000;
    let mut result = Vec::new();
    for _ in 0..3 {
        let count = (bytes as usize).div_ceil(size_of::<IP_ADAPTER_ADDRESSES_LH>());
        let mut buffer = vec![IP_ADAPTER_ADDRESSES_LH::default(); count];
        let mut adapter = buffer.as_mut_ptr();
        // SAFETY: the aligned allocation covers the requested byte count. After success
        // Windows supplies linked records and family-tagged sockets within it.
        unsafe {
            let code = GetAdaptersAddresses(AF_UNSPEC.0.into(), GAA_FLAG_INCLUDE_PREFIX, None, Some(adapter), &mut bytes);
            if code == ERROR_BUFFER_OVERFLOW.0 {
                continue;
            }
            if code != 0 {
                return None;
            }
            while let Some(row) = adapter.as_ref() {
                adapter = row.Next;
                let mut unicast = row.FirstUnicastAddress;
                while let Some(item) = unicast.as_ref() {
                    unicast = item.Next;
                    let ptr = item.Address.lpSockaddr;
                    let mut mask = u128::MAX;
                    let address = match ptr.as_ref()?.sa_family {
                        AF_INET => {
                            let raw = (*ptr.cast::<SOCKADDR_IN>()).sin_addr.S_un.S_addr;
                            IpAddr::V4(Ipv4Addr::from(raw.to_ne_bytes()))
                        }
                        AF_INET6 => {
                            if row.IfType != IF_TYPE_SOFTWARE_LOOPBACK {
                                let prefix = item.OnLinkPrefixLength;
                                if prefix > 128 {
                                    return None;
                                }
                                mask = u128::MAX.checked_shl(128 - u32::from(prefix)).unwrap_or(0);
                            }
                            IpAddr::V6(Ipv6Addr::from((*ptr.cast::<SOCKADDR_IN6>()).sin6_addr.u.Byte))
                        }
                        _ => continue,
                    };
                    result.push(Interface { address, mask });
                }
            }
        }
        return (!result.is_empty()).then_some(result);
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_hop_checks_every_answer() {
        let guard = super::super::Guard::default();
        let first = "[2600:1:2:4::1]:443".parse().unwrap();
        let local = [
            Interface { address: "2600:1:2:3::1".parse().unwrap(), mask: u128::MAX << 64 },
            Interface { address: "1.1.1.1".parse().unwrap(), mask: u128::MAX },
        ];
        let blocked = Err("blocked-address");
        assert_eq!(guard.check_hop(&[], Some(&local)), Err("dns"));
        assert_eq!(guard.check_hop(&[first], Some(&local)), Ok(first));
        for addr in [
            "1.1.1.1:443", "[::ffff:1.1.1.1]:443", "[64:ff9b::101:101]:443",
            "[2002:101:101::1]:443", "[2600:1:2:3::2]:443", "[2001:2::1]:443", "1.0.0.1:25",
        ] {
            let other = addr.parse().unwrap();
            assert_eq!(guard.check_hop(&[first, other], Some(&local)), blocked, "{addr}");
            assert_eq!(guard.check_hop(&[other], Some(&local)), blocked, "{addr}");
        }
    }

    #[test]
    fn checks_interface_prefixes_and_embedded_addresses_without_a_socket() {
        let v6 = Interface { address: "2600:1:2:3::1".parse().unwrap(), mask: u128::MAX << 64 };
        assert!(v6.contains("2600:1:2:3::2".parse().unwrap()));
        assert!(!v6.contains("2600:1:2:4::1".parse().unwrap()));
        let host = Interface { mask: u128::MAX, ..v6 };
        assert!(host.contains(host.address));
        assert!(!host.contains("2600:1:2:3::2".parse().unwrap()));
        let v4 = Interface { address: "192.0.2.1".parse().unwrap(), mask: u128::MAX };
        for ip in ["192.0.2.1", "::ffff:192.0.2.1", "64:ff9b::c000:201", "2002:c000:201::1"] {
            assert!(v4.contains(ip.parse().unwrap()));
        }
        assert!(!v4.contains("192.0.2.2".parse().unwrap()));
    }
}
