import {
  computeDiskLayouts,
  createDiagnostic,
  normalizePosixPath,
  resolveLocation,
} from './context.js';

const KNOWN_BUILTIN_OS_UNITS = new Set([
  'docker.service',
  'docker.socket',
  'podman.socket',
  'podman-auto-update.timer',
  'sshd.service',
  'NetworkManager.service',
  'systemd-timesyncd.service',
  'chronyd.service',
  'zincati.service',
  'rpm-ostreed-automatic.timer',
  'serial-getty@ttyS0.service',
]);

function hasUsablePasswordHash(hash) {
  if (typeof hash !== 'string') return false;
  const trimmed = hash.trim();
  if (!trimmed || trimmed === '*' || trimmed === '!' || trimmed === '!!') return false;
  return trimmed.startsWith('$') || trimmed.length >= 13;
}

/**
 * O3 File and Access Semantic Rules (SEM-ACC-001 through SEM-ACC-003).
 */
export function validateFileAccessRules(ctx) {
  const errors = [];
  const warnings = [];

  const files = Array.isArray(ctx.data?.storage?.files) ? ctx.data.storage.files : [];
  const links = Array.isArray(ctx.data?.storage?.links) ? ctx.data.storage.links : [];
  const seenFilePaths = new Map();

  // Rule 16: Detect duplicate file definitions
  files.forEach((file, idx) => {
    if (!file || typeof file.path !== 'string') return;
    const normPath = normalizePosixPath(file.path);
    const loc = resolveLocation(
      ctx,
      ['storage', 'files', idx, 'path'],
      ['storage', 'files', idx]
    );

    if (seenFilePaths.has(normPath)) {
      const first = seenFilePaths.get(normPath);
      errors.push(
        createDiagnostic({
          ruleId: 'SEM-ACC-001',
          category: 'file_access',
          severity: 'error',
          path: `$.storage.files.${idx}.path`,
          line: loc.line,
          column: loc.column,
          message: `Duplicate file definition for "${normPath}" (previously defined at line ${first.line}).`,
          reason: 'Multiple file definitions at the same path collide during Ignition translation or overwrite configuration unpredictably.',
          suggestion: `Consolidate or remove the duplicate entry for "${normPath}".`,
        })
      );
    } else {
      seenFilePaths.set(normPath, { line: loc.line, kind: 'file' });
    }

    // Rule 18: Warn when remote file contents URL cannot be verified offline
    const remoteSource = file?.contents?.source;
    if (typeof remoteSource === 'string' && /^(https?|tftp|s3|gs):\/\//i.test(remoteSource)) {
      const srcLoc = resolveLocation(
        ctx,
        ['storage', 'files', idx, 'contents', 'source'],
        ['storage', 'files', idx]
      );
      warnings.push(
        createDiagnostic({
          ruleId: 'SEM-ACC-003',
          category: 'file_access',
          severity: 'warning',
          path: `$.storage.files.${idx}.contents.source`,
          line: srcLoc.line,
          column: srcLoc.column,
          message: `Remote file source "${remoteSource}" cannot be fetched or verified offline.`,
          reason: 'Reachability and checksum integrity of external remote artifacts depend on boot-time network availability.',
          suggestion: 'Confirm the endpoint is reachable from the provisioned machine subnet and pin a verification hash.',
        })
      );
    }
  });

  // Check path collision between storage.links and storage.files
  links.forEach((link, idx) => {
    if (!link || typeof link.path !== 'string') return;
    const normPath = normalizePosixPath(link.path);
    if (seenFilePaths.has(normPath)) {
      const first = seenFilePaths.get(normPath);
      const loc = resolveLocation(
        ctx,
        ['storage', 'links', idx, 'path'],
        ['storage', 'links', idx]
      );
      errors.push(
        createDiagnostic({
          ruleId: 'SEM-ACC-001',
          category: 'file_access',
          severity: 'error',
          path: `$.storage.links.${idx}.path`,
          line: loc.line,
          column: loc.column,
          message: `Link path "${normPath}" conflicts with file definition at line ${first.line}.`,
          reason: 'A filesystem path cannot simultaneously be provisioned as both a regular file and a symbolic link.',
          suggestion: `Remove either the file or symlink definition at "${normPath}".`,
        })
      );
    }
  });

  // Rule 17: Detect configurations without a usable login user
  const users = Array.isArray(ctx.data?.passwd?.users) ? ctx.data.passwd.users : [];
  const hasUsablePasswdUser = users.some((u) => {
    if (!u || typeof u.name !== 'string' || !u.name.trim()) return false;
    const hasSshKey =
      Array.isArray(u.ssh_authorized_keys) &&
      u.ssh_authorized_keys.some((k) => typeof k === 'string' && k.trim().length > 0);
    return hasSshKey || hasUsablePasswordHash(u.password_hash);
  });

  const hasAuthorizedKeysFile = files.some((f) => {
    if (typeof f?.path !== 'string') return false;
    const p = normalizePosixPath(f.path);
    return (
      (p.endsWith('/authorized_keys') || p.includes('/.ssh/authorized_keys')) &&
      typeof f?.contents?.inline === 'string' &&
      f.contents.inline.trim().length > 0
    );
  });

  if (!hasUsablePasswdUser && !hasAuthorizedKeysFile) {
    const passwdLoc = resolveLocation(ctx, ['passwd', 'users'], ['passwd']);
    errors.push(
      createDiagnostic({
        ruleId: 'SEM-ACC-002',
        category: 'file_access',
        severity: 'error',
        path: '$.passwd.users',
        line: passwdLoc.line,
        column: passwdLoc.column,
        message: 'Configuration defines no usable login user (missing SSH authorized keys or password hash).',
        reason: 'Cloud images such as Fedora CoreOS disable default passwords; booting without an SSH key or usable login credential results in a locked-out instance.',
        suggestion: 'Add a user (such as "core") under passwd.users with at least one entry in ssh_authorized_keys or a valid password_hash.',
      })
    );
  }

  // Rule 18: Warn when a device or unit cannot be verified offline
  const layouts = computeDiskLayouts(ctx.data, ctx);
  for (const layout of layouts) {
    if (layout.capacitySource === 'unspecified' && layout.partitions.length > 0) {
      warnings.push(
        createDiagnostic({
          ruleId: 'SEM-ACC-003',
          category: 'file_access',
          severity: 'warning',
          path: `$.storage.disks.${layout.diskIndex}.device`,
          line: layout.line,
          column: 1,
          message: `Physical capacity for device "${layout.device}" is not declared; total disk fit cannot be verified offline.`,
          reason: 'Static Butane files do not embed physical hardware disk sizes, so capacity overflow can only be checked against an explicit target disk capacity.',
          suggestion: `Select a Target Disk Capacity profile or add "# @preflight disk ${layout.device} capacity_mib=<MiB>" to verify physical bounds.`,
        })
      );
    }
  }

  // Warn on filesystems targeting raw devices (/dev/sdb1 etc.) not declared in storage.disks
  const declaredPartitionDevices = new Set();
  for (const layout of layouts) {
    for (const p of layout.partitions) {
      if (!p.shouldExist) continue;
      if (p.label) declaredPartitionDevices.add(`/dev/disk/by-partlabel/${p.label}`);
      if (p.number && layout.device) {
        const suffix = /nvme|mmcblk|loop/i.test(layout.device)
          ? `${layout.device}p${p.number}`
          : `${layout.device}${p.number}`;
        declaredPartitionDevices.add(suffix);
      }
    }
  }

  const filesystems = Array.isArray(ctx.data?.storage?.filesystems)
    ? ctx.data.storage.filesystems
    : [];
  filesystems.forEach((fs, idx) => {
    const dev = typeof fs?.device === 'string' ? fs.device.trim() : '';
    if (!dev || dev.startsWith('/dev/disk/by-partlabel/')) return;
    if (!declaredPartitionDevices.has(dev)) {
      const loc = resolveLocation(
        ctx,
        ['storage', 'filesystems', idx, 'device'],
        ['storage', 'filesystems', idx]
      );
      warnings.push(
        createDiagnostic({
          ruleId: 'SEM-ACC-003',
          category: 'file_access',
          severity: 'warning',
          path: `$.storage.filesystems.${idx}.device`,
          line: loc.line,
          column: loc.column,
          message: `Device "${dev}" is not declared in storage.disks; its existence cannot be verified offline.`,
          reason: 'Without live target hardware inspection, Preflight cannot confirm whether pre-existing block devices or disk-by-id paths are attached.',
          suggestion: 'Confirm the device path exists in the target VM image or cloud instance attachment.',
        })
      );
    }
  });

  // Warn on enabled/masked units omitting inline contents (assumed built-in OS units)
  const units = Array.isArray(ctx.data?.systemd?.units) ? ctx.data.systemd.units : [];
  units.forEach((unit, idx) => {
    if (!unit || typeof unit.name !== 'string') return;
    const hasContents = typeof unit.contents === 'string' && unit.contents.trim().length > 0;
    const hasDropins = Array.isArray(unit.dropins) && unit.dropins.length > 0;
    if (!hasContents && !hasDropins && (unit.enabled === true || unit.mask === true)) {
      const loc = resolveLocation(ctx, ['systemd', 'units', idx, 'name'], ['systemd', 'units', idx]);
      const isKnownOsUnit = KNOWN_BUILTIN_OS_UNITS.has(unit.name.trim());
      warnings.push(
        createDiagnostic({
          ruleId: 'SEM-ACC-003',
          category: 'file_access',
          severity: 'warning',
          path: `$.systemd.units.${idx}.name`,
          line: loc.line,
          column: loc.column,
          message: isKnownOsUnit
            ? `Systemd unit "${unit.name}" references an assumed base-OS unit without inline contents (cannot verify image presence offline).`
            : `Systemd unit "${unit.name}" has no inline contents and cannot be verified against the base OS image offline.`,
          reason: 'No base operating system rootfs is mounted during static pre-deployment validation (NT-3 boundary).',
          suggestion: `Confirm "${unit.name}" is shipped in your target OS image or provide unit contents inline.`,
        })
      );
    }
  });

  return { errors, warnings };
}
