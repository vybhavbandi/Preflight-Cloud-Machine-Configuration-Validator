import {
  createDiagnostic,
  normalizePosixPath,
  parseIniContent,
  resolveLocation,
} from './context.js';

const BUILTIN_OS_PARTLABELS = new Set(['root', 'boot', 'EFI-SYSTEM', 'BIOS-BOOT']);

/**
 * Canonicalizes partition device aliases so /dev/sda1 and /dev/disk/by-partlabel/data
 * map to the same underlying partition when declared under storage.disks.
 */
function buildPartitionAliasMap(data) {
  const aliasToCanonical = new Map();
  const declaredLabels = new Map();
  const disks = Array.isArray(data?.storage?.disks) ? data.storage.disks : [];

  disks.forEach((disk, dIdx) => {
    const dev = typeof disk?.device === 'string' ? disk.device.trim() : '';
    const parts = Array.isArray(disk?.partitions) ? disk.partitions : [];
    let autoNumber = 1;

    parts.forEach((part, pIdx) => {
      if (part?.should_exist === false) return;
      const partNum =
        typeof part?.number === 'number' && part.number > 0 ? part.number : autoNumber;
      autoNumber = Math.max(autoNumber + 1, partNum + 1);

      const canonical = `disk:${dev || `idx${dIdx}`}#part${partNum}`;
      if (dev) {
        const devPath = /nvme|mmcblk|loop/i.test(dev) ? `${dev}p${partNum}` : `${dev}${partNum}`;
        aliasToCanonical.set(devPath, canonical);
      }

      const label = typeof part?.label === 'string' ? part.label.trim() : '';
      if (label) {
        declaredLabels.set(label, { diskIndex: dIdx, partIndex: pIdx, device: dev, canonical });
        aliasToCanonical.set(`/dev/disk/by-partlabel/${label}`, canonical);
      }
    });
  });

  return { aliasToCanonical, declaredLabels };
}

/**
 * O3 Filesystem Semantic Rules (SEM-FS-001 through SEM-FS-004).
 */
export function validateFilesystemRules(ctx) {
  const errors = [];
  const warnings = [];
  const filesystems = Array.isArray(ctx.data?.storage?.filesystems)
    ? ctx.data.storage.filesystems
    : [];
  const { aliasToCanonical, declaredLabels } = buildPartitionAliasMap(ctx.data);

  const seenMounts = new Map(); // normalized path -> { line, sourceDesc }
  const seenDevices = new Map(); // canonical device -> { line, rawDevice }

  filesystems.forEach((fs, idx) => {
    if (!fs || typeof fs !== 'object') return;
    const fsPathPrefix = ['storage', 'filesystems', idx];
    const baseLoc = resolveLocation(ctx, fsPathPrefix);
    const rawDevice = typeof fs.device === 'string' ? fs.device.trim() : '';
    const format = typeof fs.format === 'string' ? fs.format.trim().toLowerCase() : '';
    const mountPath = typeof fs.path === 'string' ? normalizePosixPath(fs.path) : '';

    // Rule 6: Filesystems referencing undefined partition labels
    const partlabelMatch = rawDevice.match(/^\/dev\/disk\/by-partlabel\/(.+)$/);
    if (partlabelMatch) {
      const referencedLabel = partlabelMatch[1];
      if (!declaredLabels.has(referencedLabel)) {
        const devLoc = resolveLocation(ctx, [...fsPathPrefix, 'device'], fsPathPrefix);
        if (BUILTIN_OS_PARTLABELS.has(referencedLabel)) {
          warnings.push(
            createDiagnostic({
              ruleId: 'SEM-ACC-003',
              category: 'filesystem',
              severity: 'warning',
              path: `$.storage.filesystems.${idx}.device`,
              line: devLoc.line,
              column: devLoc.column,
              message: `Filesystem references built-in OS partition label "${referencedLabel}" not redefined in storage.disks.`,
              reason: 'Partition label matches a standard Fedora CoreOS base image partition, whose presence depends on the target OS image.',
              suggestion: `Verify that the target base image provides /dev/disk/by-partlabel/${referencedLabel} on first boot.`,
            })
          );
        } else {
          errors.push(
            createDiagnostic({
              ruleId: 'SEM-FS-001',
              category: 'filesystem',
              severity: 'error',
              path: `$.storage.filesystems.${idx}.device`,
              line: devLoc.line,
              column: devLoc.column,
              message: `Filesystem references undefined partition label "${referencedLabel}" (${rawDevice}).`,
              reason: 'Ignition fails during initramfs storage provisioning if /dev/disk/by-partlabel/<label> does not exist on any block device.',
              suggestion: `Add a partition with label "${referencedLabel}" under storage.disks[*].partitions, or fix the partition label spelling.`,
            })
          );
        }
      }
    }

    // Rule 8: Swap configurations with invalid mount paths
    if (format === 'swap' && mountPath.length > 0) {
      const pathLoc = resolveLocation(ctx, [...fsPathPrefix, 'path'], fsPathPrefix);
      errors.push(
        createDiagnostic({
          ruleId: 'SEM-FS-003',
          category: 'filesystem',
          severity: 'error',
          path: `$.storage.filesystems.${idx}.path`,
          line: pathLoc.line,
          column: pathLoc.column,
          message: `Swap filesystem on "${rawDevice}" cannot specify mount path "${mountPath}".`,
          reason: 'Linux swap spaces are activated via swapon/systemd .swap units and cannot be mounted at a filesystem directory path.',
          suggestion: 'Remove the "path" field from the swap filesystem entry and use "with_mount_unit: true" if you want Butane to generate a .swap unit.',
        })
      );
    }

    // Rule 7: Duplicate mount paths (for non-swap filesystems)
    if (mountPath.length > 0 && format !== 'swap') {
      if (seenMounts.has(mountPath)) {
        const first = seenMounts.get(mountPath);
        const pathLoc = resolveLocation(ctx, [...fsPathPrefix, 'path'], fsPathPrefix);
        errors.push(
          createDiagnostic({
            ruleId: 'SEM-FS-002',
            category: 'filesystem',
            severity: 'error',
            path: `$.storage.filesystems.${idx}.path`,
            line: pathLoc.line,
            column: pathLoc.column,
            message: `Duplicate mount path "${mountPath}" (already mounted by ${first.sourceDesc} at line ${first.line}).`,
            reason: 'Mounting two filesystems at the exact same target directory creates conflicting systemd mount units and hides the earlier filesystem.',
            suggestion: `Assign a distinct mount path instead of "${mountPath}", or remove the duplicate filesystem entry.`,
          })
        );
      } else {
        seenMounts.set(mountPath, {
          line: baseLoc.line,
          sourceDesc: rawDevice || `filesystem[${idx}]`,
        });
      }
    }

    // Rule 9: Device formatted multiple times (including device/partlabel alias resolution)
    if (rawDevice) {
      const canonicalDevice = aliasToCanonical.get(rawDevice) || rawDevice;
      if (seenDevices.has(canonicalDevice)) {
        const first = seenDevices.get(canonicalDevice);
        const devLoc = resolveLocation(ctx, [...fsPathPrefix, 'device'], fsPathPrefix);
        errors.push(
          createDiagnostic({
            ruleId: 'SEM-FS-004',
            category: 'filesystem',
            severity: 'error',
            path: `$.storage.filesystems.${idx}.device`,
            line: devLoc.line,
            column: devLoc.column,
            message: `Device "${rawDevice}" is formatted multiple times (conflicts with "${first.rawDevice}" at line ${first.line}).`,
            reason: 'Defining multiple filesystem entries for the same underlying block device or partition overwrites/corrupts filesystem formatting during Ignition.',
            suggestion: `Keep only one filesystem definition for "${rawDevice}".`,
          })
        );
      } else {
        seenDevices.set(canonicalDevice, { line: baseLoc.line, rawDevice });
      }
    }
  });

  // Also cross-check manual systemd .mount units for duplicate Where= mount paths (Rule 7)
  const units = Array.isArray(ctx.data?.systemd?.units) ? ctx.data.systemd.units : [];
  units.forEach((unit, uIdx) => {
    if (!unit || typeof unit.name !== 'string' || !unit.name.endsWith('.mount')) return;
    if (typeof unit.contents !== 'string') return;
    const contentsLoc = resolveLocation(ctx, ['systemd', 'units', uIdx, 'contents'], [
      'systemd',
      'units',
      uIdx,
    ]);
    const ini = parseIniContent(unit.contents, contentsLoc.line);
    const whereEntry = (ini.sections.Mount || []).find((e) => e.key === 'Where');
    if (whereEntry && whereEntry.value) {
      const normWhere = normalizePosixPath(whereEntry.value);
      if (seenMounts.has(normWhere)) {
        const first = seenMounts.get(normWhere);
        errors.push(
          createDiagnostic({
            ruleId: 'SEM-FS-002',
            category: 'filesystem',
            severity: 'error',
            path: `$.systemd.units.${uIdx}`,
            line: whereEntry.line,
            column: 1,
            message: `Mount unit "${unit.name}" mounts "${normWhere}", which duplicates an earlier mount at line ${first.line}.`,
            reason: 'Two mount configurations targeting the same directory path conflict in systemd.',
            suggestion: `Change Where= in ${unit.name} or remove the duplicate filesystem/mount definition for "${normWhere}".`,
          })
        );
      } else {
        seenMounts.set(normWhere, { line: whereEntry.line, sourceDesc: unit.name });
      }
    }
  });

  return { errors, warnings };
}
