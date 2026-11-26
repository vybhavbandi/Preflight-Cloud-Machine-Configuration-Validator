export const SAMPLE_CONFIGURATIONS = [
  {
    id: 'valid-web-node',
    name: 'Valid Web Node (FCOS 1.5.0)',
    category: 'Valid',
    description:
      'Production-ready Fedora CoreOS machine with SSH key, partitioned /dev/sdb data disk, xfs mount, static NetworkManager keyfile (0600), and enabled systemd service.',
    defaultCapacityMiB: null,
    yaml: `# @preflight disk /dev/sdb capacity_mib=40960
variant: fcos
version: 1.5.0
passwd:
  users:
    - name: core
      ssh_authorized_keys:
        - ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIExampleValidKeyForPreflightDemo core@cloud
storage:
  disks:
    - device: /dev/sdb
      wipe_table: true
      partitions:
        - number: 1
          label: app-logs
          start_mib: 1
          size_mib: 8192
        - number: 2
          label: app-data
          size_mib: 0
  filesystems:
    - device: /dev/disk/by-partlabel/app-logs
      format: xfs
      path: /var/log/apps
      with_mount_unit: true
    - device: /dev/disk/by-partlabel/app-data
      format: ext4
      path: /var/lib/apps
      with_mount_unit: true
  files:
    - path: /etc/NetworkManager/system-connections/eth0.nmconnection
      mode: 0600
      contents:
        inline: |
          [connection]
          id=eth0
          type=ethernet
          interface-name=eth0
          [ipv4]
          method=manual
          address1=10.20.1.50/24,10.20.1.1
          dns=1.1.1.1;
systemd:
  units:
    - name: app-bootstrap.service
      enabled: true
      contents: |
        [Unit]
        Description=Cloud App Bootstrap
        After=network-online.target
        Wants=network-online.target

        [Service]
        Type=oneshot
        ExecStart=/usr/bin/echo "Node initialized"

        [Install]
        WantedBy=multi-user.target
`,
  },
  {
    id: 'invalid-disk-overlap',
    name: 'Invalid Disk Layout (Overlap & Capacity)',
    category: 'Semantic Error (Disk)',
    description:
      'Demonstrates overlapping partitions and capacity overflow on /dev/sda (20480 MiB limit) caught before first boot.',
    defaultCapacityMiB: 20480,
    yaml: `# @preflight disk /dev/sda capacity_mib=20480
variant: fcos
version: 1.5.0
passwd:
  users:
    - name: core
      ssh_authorized_keys:
        - ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIExampleValidKeyForPreflightDemo core@cloud
storage:
  disks:
    - device: /dev/sda
      wipe_table: true
      partitions:
        - number: 1
          label: boot-data
          start_mib: 1
          size_mib: 12288
        - number: 2
          label: var-data
          start_mib: 8192
          size_mib: 16384
  filesystems:
    - device: /dev/disk/by-partlabel/var-data
      format: ext4
      path: /var/data
      with_mount_unit: true
`,
  },
  {
    id: 'invalid-network-boot-failure',
    name: 'Invalid Network & Keyfile (O2 Passes, O3 Blocks)',
    category: 'Semantic Error (Network)',
    description:
      'Butane O2 accepts this config with exit code 0, but O3 catches mode 0644 on .nmconnection, out-of-subnet gateway, and duplicate static IP.',
    defaultCapacityMiB: null,
    yaml: `variant: fcos
version: 1.5.0
passwd:
  users:
    - name: core
      ssh_authorized_keys:
        - ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIExampleValidKeyForPreflightDemo core@cloud
storage:
  files:
    - path: /etc/NetworkManager/system-connections/eth0.nmconnection
      mode: 0644
      contents:
        inline: |
          [connection]
          id=eth0
          type=ethernet
          [ipv4]
          method=manual
          address1=192.168.10.25/24,10.0.0.1
    - path: /etc/NetworkManager/system-connections/eth1.nmconnection
      mode: 0600
      contents:
        inline: |
          [connection]
          id=eth1
          type=ethernet
          [ipv4]
          method=manual
          address1=192.168.10.25/24,192.168.10.1
`,
  },
  {
    id: 'invalid-fs-and-systemd',
    name: 'Invalid Filesystem & Mount Unit (O2 Passes, O3 Blocks)',
    category: 'Semantic Error (FS & Service)',
    description:
      'O2 transpiles without error, yet O3 catches undefined partition label, duplicate mount path, swap mount path, and mismatched .mount unit.',
    defaultCapacityMiB: null,
    yaml: `variant: fcos
version: 1.5.0
passwd:
  users:
    - name: core
      ssh_authorized_keys:
        - ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIExampleValidKeyForPreflightDemo core@cloud
storage:
  disks:
    - device: /dev/sdb
      wipe_table: true
      partitions:
        - number: 1
          label: app-vol
          start_mib: 1
          size_mib: 4096
        - number: 2
          label: swap-vol
          size_mib: 2048
  filesystems:
    - device: /dev/disk/by-partlabel/app-vol
      format: ext4
      path: /var/app
    - device: /dev/disk/by-partlabel/ghost-vol
      format: xfs
      path: /var/app
    - device: /dev/disk/by-partlabel/swap-vol
      format: swap
      path: /swap
systemd:
  units:
    - name: var-wrongname.mount
      enabled: true
      contents: |
        [Mount]
        What=/dev/disk/by-partlabel/app-vol
        Where=/var/app
        [Install]
        WantedBy=multi-user.target
`,
  },
  {
    id: 'invalid-schema-typo',
    name: 'Invalid Schema Typo (NT-1)',
    category: 'Schema Error (O2)',
    description:
      'Simulates a subtle YAML field typo ("passwrd" instead of "passwd") caught by strict Butane O2 schema validation.',
    defaultCapacityMiB: null,
    yaml: `variant: fcos
version: 1.5.0
passwrd:
  users:
    - name: core
      ssh_authorized_keys:
        - ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIExampleValidKeyForPreflightDemo core@cloud
`,
  },
];
