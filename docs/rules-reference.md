# Preflight O3 Semantic Validation Rules Reference

All 18 rules implemented independently in `src/validators/semanticValidator.js`.

| Rule ID | Category | Severity | Description | Why It Matters on First Boot |
|---|---|---|---|---|
| `SEM-DISK-001` | `disk` | `error` | Overlapping partitions | Overlapping `[start_mib, start_mib + size_mib)` ranges fail GPT partitioning during `ignition-disks`. |
| `SEM-DISK-002` | `disk` | `error` | Duplicate partition numbers | Two partitions claiming the same positive partition number collide in the partition table. |
| `SEM-DISK-003` | `disk` | `error` | Duplicate partition labels | Ambiguous `/dev/disk/by-partlabel/<label>` symlinks cause non-deterministic mounting. |
| `SEM-DISK-004` | `disk` | `error` | Partition layout exceeds disk capacity | Partition end MiB exceeds declared disk capacity (or negative offsets/sizes). |
| `SEM-DISK-005` | `disk` | `error` | Multiple fill-remaining partitions | Two `size_mib: 0`/omitted partitions on one disk leave zero space for the second partition. |
| `SEM-FS-001` | `filesystem` | `error` | Undefined partition label reference | `/dev/disk/by-partlabel/<name>` missing from `storage.disks` fails initramfs storage setup (built-in OS labels like `root` emit `SEM-ACC-003` warning). |
| `SEM-FS-002` | `filesystem` | `error` | Duplicate mount paths | Two filesystems or mount units claiming the same directory collide in systemd. |
| `SEM-FS-003` | `filesystem` | `error` | Swap configuration with invalid mount path | Swap partitions use `swapon` / `.swap` units and cannot be mounted at a VFS `path`. |
| `SEM-FS-004` | `filesystem` | `error` | Device formatted multiple times | Formatting the same device (including `/dev/sdb1` vs `/dev/disk/by-partlabel/...` aliases) corrupts data. |
| `SEM-NET-001` | `network` | `error` | Invalid IPv4 address octets or prefix length | Malformed octets (`>255`, leading zeroes) or prefix outside `0..32` break network configuration. |
| `SEM-NET-002` | `network` | `error` (`warning` on `/32`) | Gateway outside configured subnet | An unreachable L2 default gateway drops machine network connectivity at boot. |
| `SEM-NET-003` | `network` | `error` | Keyfile / private SSH key mode not `0600` | NetworkManager ignores `.nmconnection` files with default `0644` permissions; OpenSSH rejects open private keys. |
| `SEM-NET-004` | `network` | `error` | Duplicate static IPv4 addresses | Assigning the same static IP across interfaces or profiles causes IP conflicts. |
| `SEM-SVC-001` | `service` | `error` | Enabled systemd unit missing `[Install]` section | Enabling a unit without `WantedBy=`/`RequiredBy=` produces no target symlink at boot. |
| `SEM-SVC-002` | `service` | `error` | Mount unit name mismatches `Where=` path | Systemd refuses to load `.mount` units whose filename does not match `systemd-escape --path`. |
| `SEM-ACC-001` | `file_access` | `error` | Duplicate file or symlink definitions | Multiple entries targeting the same filesystem path collide during provisioning. |
| `SEM-ACC-002` | `file_access` | `error` | No usable login user configured | Cloud images disable default passwords; booting without SSH keys or password hash locks out access. |
| `SEM-ACC-003` | `file_access` | `warning` | Device, capacity, remote URL, or base OS unit unverified | Honest non-blocking warning for runtime dependencies outside static offline visibility. |
