import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SEMANTIC_RULES_CATALOG,
  validateSemanticFeasibility,
} from '../../src/validators/semanticValidator.js';

const BASE_USER = `
passwd:
  users:
    - name: core
      ssh_authorized_keys:
        - ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIExampleKey core@test
`;

test('SEMANTIC_RULES_CATALOG exposes all 18 distinct rules', () => {
  assert.equal(SEMANTIC_RULES_CATALOG.length, 18);
  const ids = new Set(SEMANTIC_RULES_CATALOG.map((r) => r.id));
  assert.equal(ids.size, 18);
});

test('SEM-DISK-001: detects overlapping partitions and ignores should_exist: false', () => {
  const overlapRes = validateSemanticFeasibility(`
variant: fcos
version: 1.5.0
${BASE_USER}
storage:
  disks:
    - device: /dev/sda
      partitions:
        - number: 1
          label: p1
          start_mib: 1
          size_mib: 2048
        - number: 2
          label: p2
          start_mib: 1024
          size_mib: 2048
`);
  assert.equal(overlapRes.passed, false);
  assert.ok(overlapRes.errors.some((e) => e.code === 'SEM-DISK-001' && e.line > 1));

  // Deleted partition (should_exist: false) must not trigger false overlap on another partition number
  const cleanRes = validateSemanticFeasibility(`
variant: fcos
version: 1.5.0
${BASE_USER}
storage:
  disks:
    - device: /dev/sda
      partitions:
        - number: 1
          should_exist: false
        - number: 2
          label: new-p1
          start_mib: 1
          size_mib: 2048
`);
  assert.equal(cleanRes.passed, true);
});

test('SEM-DISK-002: detects duplicate partition numbers', () => {
  const res = validateSemanticFeasibility(`
variant: fcos
version: 1.5.0
${BASE_USER}
storage:
  disks:
    - device: /dev/sda
      partitions:
        - number: 1
          label: p1
          size_mib: 1024
        - number: 1
          label: p2
          size_mib: 1024
`);
  assert.equal(res.passed, false);
  assert.ok(res.errors.some((e) => e.code === 'SEM-DISK-002'));
});

test('SEM-DISK-003: detects duplicate partition labels across disks', () => {
  const res = validateSemanticFeasibility(`
variant: fcos
version: 1.5.0
${BASE_USER}
storage:
  disks:
    - device: /dev/sda
      partitions:
        - number: 1
          label: shared
          size_mib: 1024
    - device: /dev/sdb
      partitions:
        - number: 1
          label: shared
          size_mib: 1024
`);
  assert.equal(res.passed, false);
  assert.ok(res.errors.some((e) => e.code === 'SEM-DISK-003'));
});

test('SEM-DISK-004: checks capacity overflow and passes exact boundary', () => {
  const boundaryOk = validateSemanticFeasibility(
    `
variant: fcos
version: 1.5.0
${BASE_USER}
storage:
  disks:
    - device: /dev/sda
      partitions:
        - number: 1
          label: exact
          start_mib: 1
          size_mib: 10239
`,
    { diskCapacities: { '/dev/sda': 10240 } }
  );
  assert.equal(boundaryOk.passed, true);

  const overflowFail = validateSemanticFeasibility(
    `
variant: fcos
version: 1.5.0
${BASE_USER}
storage:
  disks:
    - device: /dev/sda
      partitions:
        - number: 1
          label: too-big
          start_mib: 1
          size_mib: 10240
`,
    { diskCapacities: { '/dev/sda': 10240 } }
  );
  assert.equal(overflowFail.passed, false);
  assert.ok(overflowFail.errors.some((e) => e.code === 'SEM-DISK-004'));
});

test('SEM-DISK-005: detects multiple fill-remaining partitions on the same disk', () => {
  const res = validateSemanticFeasibility(`
variant: fcos
version: 1.5.0
${BASE_USER}
storage:
  disks:
    - device: /dev/sda
      partitions:
        - number: 1
          label: a
          size_mib: 0
        - number: 2
          label: b
          size_mib: 0
`);
  assert.equal(res.passed, false);
  assert.ok(res.errors.some((e) => e.code === 'SEM-DISK-005'));
});

test('SEM-FS-001: detects undefined partition labels while warning for built-in OS labels', () => {
  const missingCustom = validateSemanticFeasibility(`
variant: fcos
version: 1.5.0
${BASE_USER}
storage:
  filesystems:
    - device: /dev/disk/by-partlabel/nonexistent
      format: ext4
      path: /var/data
`);
  assert.equal(missingCustom.passed, false);
  assert.ok(missingCustom.errors.some((e) => e.code === 'SEM-FS-001'));

  const builtinRoot = validateSemanticFeasibility(`
variant: fcos
version: 1.5.0
${BASE_USER}
storage:
  filesystems:
    - device: /dev/disk/by-partlabel/root
      format: ext4
      path: /
`);
  assert.equal(builtinRoot.passed, true);
  assert.ok(builtinRoot.warnings.some((w) => w.code === 'SEM-ACC-003'));
});

test('SEM-FS-002, SEM-FS-003, SEM-FS-004: duplicate mounts, swap path, and double formatting via alias', () => {
  const dupMount = validateSemanticFeasibility(`
variant: fcos
version: 1.5.0
${BASE_USER}
storage:
  filesystems:
    - device: /dev/sdb1
      format: ext4
      path: /var/data/
    - device: /dev/sdc1
      format: xfs
      path: /var/data
`);
  assert.equal(dupMount.passed, false);
  assert.ok(dupMount.errors.some((e) => e.code === 'SEM-FS-002'));

  const swapMount = validateSemanticFeasibility(`
variant: fcos
version: 1.5.0
${BASE_USER}
storage:
  filesystems:
    - device: /dev/sdb1
      format: swap
      path: /swap
`);
  assert.equal(swapMount.passed, false);
  assert.ok(swapMount.errors.some((e) => e.code === 'SEM-FS-003'));

  const aliasDoubleFormat = validateSemanticFeasibility(`
variant: fcos
version: 1.5.0
${BASE_USER}
storage:
  disks:
    - device: /dev/sdb
      partitions:
        - number: 1
          label: appvol
          size_mib: 2048
  filesystems:
    - device: /dev/sdb1
      format: ext4
      path: /var/a
    - device: /dev/disk/by-partlabel/appvol
      format: xfs
      path: /var/b
`);
  assert.equal(aliasDoubleFormat.passed, false);
  assert.ok(aliasDoubleFormat.errors.some((e) => e.code === 'SEM-FS-004'));
});

test('SEM-NET-001..004: IPv4 validation, gateway subnet, 0600 octal mode, and duplicate static IP', () => {
  const valid0600 = validateSemanticFeasibility(`
variant: fcos
version: 1.5.0
${BASE_USER}
storage:
  files:
    - path: /etc/NetworkManager/system-connections/eth0.nmconnection
      mode: 0600
      contents:
        inline: |
          [connection]
          id=eth0
          type=ethernet
          [ipv4]
          method=manual
          address1=10.0.10.25/24,10.0.10.1
`);
  assert.equal(valid0600.passed, true);

  const invalidNet = validateSemanticFeasibility(`
variant: fcos
version: 1.5.0
${BASE_USER}
storage:
  files:
    - path: /etc/NetworkManager/system-connections/eth0.nmconnection
      mode: 0644
      contents:
        inline: |
          [connection]
          id=eth0
          [ipv4]
          method=manual
          address1=192.168.1.10/24,10.0.0.1
    - path: /etc/NetworkManager/system-connections/eth1.nmconnection
      mode: 0600
      contents:
        inline: |
          [connection]
          id=eth1
          [ipv4]
          method=manual
          address1=192.168.1.10/24,192.168.1.1
          address2=192.168.1.300/33
`);
  assert.equal(invalidNet.passed, false);
  const codes = new Set(invalidNet.errors.map((e) => e.code));
  assert.ok(codes.has('SEM-NET-001'));
  assert.ok(codes.has('SEM-NET-002'));
  assert.ok(codes.has('SEM-NET-003'));
  assert.ok(codes.has('SEM-NET-004'));
});

test('SEM-SVC-001 and SEM-SVC-002: systemd Install section and mount unit Where= matching', () => {
  const missingInstall = validateSemanticFeasibility(`
variant: fcos
version: 1.5.0
${BASE_USER}
systemd:
  units:
    - name: my-app.service
      enabled: true
      contents: |
        [Unit]
        Description=Missing install
        [Service]
        ExecStart=/bin/true
`);
  assert.equal(missingInstall.passed, false);
  assert.ok(missingInstall.errors.some((e) => e.code === 'SEM-SVC-001'));

  const badMount = validateSemanticFeasibility(`
variant: fcos
version: 1.5.0
${BASE_USER}
systemd:
  units:
    - name: mnt-wrong.mount
      enabled: true
      contents: |
        [Mount]
        What=/dev/sdb1
        Where=/var/lib/my-data
        [Install]
        WantedBy=multi-user.target
`);
  assert.equal(badMount.passed, false);
  assert.ok(badMount.errors.some((e) => e.code === 'SEM-SVC-002'));
});

test('SEM-ACC-001, SEM-ACC-002, SEM-ACC-003: duplicate files, missing login user, unverifiable warnings', () => {
  const accErrors = validateSemanticFeasibility(`
variant: fcos
version: 1.5.0
storage:
  files:
    - path: /etc/app.conf
      contents:
        inline: a
    - path: /etc/app.conf
      contents:
        inline: b
`);
  assert.equal(accErrors.passed, false);
  const codes = new Set(accErrors.errors.map((e) => e.code));
  assert.ok(codes.has('SEM-ACC-001'));
  assert.ok(codes.has('SEM-ACC-002'));

  const accWarnings = validateSemanticFeasibility(`
variant: fcos
version: 1.5.0
${BASE_USER}
systemd:
  units:
    - name: docker.service
      enabled: true
`);
  assert.equal(accWarnings.passed, true);
  assert.ok(accWarnings.warnings.some((w) => w.code === 'SEM-ACC-003'));
});
