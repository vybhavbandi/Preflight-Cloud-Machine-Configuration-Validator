import { computeDiskLayouts, createDiagnostic, resolveLocation } from './context.js';

/**
 * O3 Disk Semantic Rules (SEM-DISK-001 through SEM-DISK-005).
 */
export function validateDiskRules(ctx) {
  const errors = [];
  const warnings = [];
  const layouts = computeDiskLayouts(ctx.data, ctx);
  const globalLabels = new Map(); // label -> first occurrence info

  for (const layout of layouts) {
    const { diskIndex, device, capacityMiB, partitions } = layout;
    const activePartitions = partitions.filter((p) => p.shouldExist);
    const seenNumbers = new Map();
    const fillRemainingParts = [];

    for (const part of partitions) {
      const partPath = `$.storage.disks.${diskIndex}.partitions.${part.index}`;

      // Check negative offsets or sizes
      if (typeof part.rawStartMiB === 'number' && part.rawStartMiB < 0) {
        const loc = resolveLocation(ctx, [
          'storage',
          'disks',
          diskIndex,
          'partitions',
          part.index,
          'start_mib',
        ]);
        errors.push(
          createDiagnostic({
            ruleId: 'SEM-DISK-004',
            category: 'disk',
            severity: 'error',
            path: `${partPath}.start_mib`,
            line: loc.line,
            column: loc.column,
            message: `Partition on ${device} has negative start_mib (${part.rawStartMiB}).`,
            reason: 'Disk sector offsets cannot be negative.',
            suggestion: 'Set start_mib to 0 (auto-place) or a positive MiB offset >= 1.',
          })
        );
      }

      if (typeof part.rawSizeMiB === 'number' && part.rawSizeMiB < 0) {
        const loc = resolveLocation(ctx, [
          'storage',
          'disks',
          diskIndex,
          'partitions',
          part.index,
          'size_mib',
        ]);
        errors.push(
          createDiagnostic({
            ruleId: 'SEM-DISK-004',
            category: 'disk',
            severity: 'error',
            path: `${partPath}.size_mib`,
            line: loc.line,
            column: loc.column,
            message: `Partition on ${device} has negative size_mib (${part.rawSizeMiB}).`,
            reason: 'Partition sizes cannot be negative.',
            suggestion: 'Set size_mib to 0 (fill remaining space) or a positive integer in MiB.',
          })
        );
      }

      // Rule 2: Duplicate partition numbers (ignore 0 / omitted auto-numbering)
      if (typeof part.number === 'number' && part.number > 0) {
        if (seenNumbers.has(part.number)) {
          const first = seenNumbers.get(part.number);
          const loc = resolveLocation(
            ctx,
            ['storage', 'disks', diskIndex, 'partitions', part.index, 'number'],
            ['storage', 'disks', diskIndex, 'partitions', part.index]
          );
          errors.push(
            createDiagnostic({
              ruleId: 'SEM-DISK-002',
              category: 'disk',
              severity: 'error',
              path: `${partPath}.number`,
              line: loc.line,
              column: loc.column,
              message: `Duplicate partition number ${part.number} on disk ${device} (already defined at line ${first.line}).`,
              reason: 'GPT/MBR partition tables require every partition on a block device to have a unique partition number.',
              suggestion: `Assign a unique partition number (for example, ${part.number + 1}) or omit number for sequential assignment.`,
            })
          );
        } else {
          seenNumbers.set(part.number, { line: part.line, index: part.index });
        }
      }

      // Rule 3: Duplicate partition labels (globally across disks because /dev/disk/by-partlabel/<label> is global)
      if (part.shouldExist && part.label) {
        if (globalLabels.has(part.label)) {
          const first = globalLabels.get(part.label);
          const loc = resolveLocation(
            ctx,
            ['storage', 'disks', diskIndex, 'partitions', part.index, 'label'],
            ['storage', 'disks', diskIndex, 'partitions', part.index]
          );
          errors.push(
            createDiagnostic({
              ruleId: 'SEM-DISK-003',
              category: 'disk',
              severity: 'error',
              path: `${partPath}.label`,
              line: loc.line,
              column: loc.column,
              message: `Duplicate partition label "${part.label}" (previously declared on ${first.device} at line ${first.line}).`,
              reason: 'Duplicate GPT partition labels create ambiguous /dev/disk/by-partlabel symlinks and can mount the wrong volume on boot.',
              suggestion: `Rename label "${part.label}" to a unique identifier across all disks.`,
            })
          );
        } else {
          globalLabels.set(part.label, { device, line: part.line, index: part.index });
        }
      }

      // Track Rule 5: Fill-remaining partitions (size_mib === 0 or omitted)
      if (part.isFillRemaining) {
        fillRemainingParts.push(part);
      }
    }

    // Rule 5: Multiple fill-remaining partitions on a single disk
    if (fillRemainingParts.length > 1) {
      for (let i = 1; i < fillRemainingParts.length; i += 1) {
        const dup = fillRemainingParts[i];
        const first = fillRemainingParts[0];
        const loc = resolveLocation(
          ctx,
          ['storage', 'disks', diskIndex, 'partitions', dup.index, 'size_mib'],
          ['storage', 'disks', diskIndex, 'partitions', dup.index]
        );
        errors.push(
          createDiagnostic({
            ruleId: 'SEM-DISK-005',
            category: 'disk',
            severity: 'error',
            path: `$.storage.disks.${diskIndex}.partitions.${dup.index}.size_mib`,
            line: loc.line,
            column: loc.column,
            message: `Multiple fill-remaining partitions on ${device} (first fill-remaining partition at line ${first.line}, duplicate at line ${dup.line}).`,
            reason: 'A fill-remaining partition (size_mib: 0 or omitted) consumes all unallocated space up to the end of the disk, leaving zero space for another fill-remaining partition.',
            suggestion: 'Give earlier partitions explicit positive size_mib values and keep at most one fill-remaining partition as the final partition.',
          })
        );
      }
    }

    // Rule 1: Overlapping partitions
    for (let i = 0; i < activePartitions.length; i += 1) {
      const a = activePartitions[i];
      for (let j = i + 1; j < activePartitions.length; j += 1) {
        const b = activePartitions[j];

        // Case 1: Both have resolved finite intervals [startMiB, endMiB)
        if (
          typeof a.startMiB === 'number' &&
          typeof a.endMiB === 'number' &&
          typeof b.startMiB === 'number' &&
          typeof b.endMiB === 'number'
        ) {
          const overlapStart = Math.max(a.startMiB, b.startMiB);
          const overlapEnd = Math.min(a.endMiB, b.endMiB);
          if (overlapStart < overlapEnd) {
            layout.overlaps.push({
              partitionA: a.label || `#${a.number ?? a.index + 1}`,
              partitionB: b.label || `#${b.number ?? b.index + 1}`,
              overlapStartMiB: overlapStart,
              overlapEndMiB: overlapEnd,
            });
            const loc = resolveLocation(
              ctx,
              ['storage', 'disks', diskIndex, 'partitions', b.index, 'start_mib'],
              ['storage', 'disks', diskIndex, 'partitions', b.index]
            );
            errors.push(
              createDiagnostic({
                ruleId: 'SEM-DISK-001',
                category: 'disk',
                severity: 'error',
                path: `$.storage.disks.${diskIndex}.partitions.${b.index}`,
                line: loc.line,
                column: loc.column,
                message: `Overlapping partitions on ${device}: partition ${b.label || `#${b.number ?? b.index + 1}`} [${b.startMiB}..${b.endMiB} MiB] overlaps partition ${a.label || `#${a.number ?? a.index + 1}`} [${a.startMiB}..${a.endMiB} MiB].`,
                reason: 'Overlapping partition sector ranges fail partition table creation during Ignition disk setup and cause first-boot failure.',
                suggestion: `Set start_mib to at least ${a.endMiB} (or 0 for sequential placement) so partitions do not intersect.`,
              })
            );
          }
          continue;
        }

        // Case 2: Partition A is fill-remaining (consumes to disk end) and B starts at or after A
        if (
          a.isFillRemaining &&
          typeof a.startMiB === 'number' &&
          typeof b.startMiB === 'number' &&
          b.startMiB >= a.startMiB
        ) {
          layout.overlaps.push({
            partitionA: a.label || `#${a.number ?? a.index + 1}`,
            partitionB: b.label || `#${b.number ?? b.index + 1}`,
            overlapStartMiB: b.startMiB,
            overlapEndMiB: b.endMiB ?? b.startMiB + (b.sizeMiB ?? 0),
          });
          const loc = resolveLocation(
            ctx,
            ['storage', 'disks', diskIndex, 'partitions', b.index],
            ['storage', 'disks', diskIndex]
          );
          errors.push(
            createDiagnostic({
              ruleId: 'SEM-DISK-001',
              category: 'disk',
              severity: 'error',
              path: `$.storage.disks.${diskIndex}.partitions.${b.index}`,
              line: loc.line,
              column: loc.column,
              message: `Partition ${b.label || `#${b.number ?? b.index + 1}`} on ${device} conflicts with preceding fill-remaining partition ${a.label || `#${a.number ?? a.index + 1}`} (line ${a.line}).`,
              reason: 'A fill-remaining partition expands to the end of the disk, overlapping any subsequent partition allocated at or after its start offset.',
              suggestion: 'Place fixed-size partitions first and leave the fill-remaining partition (size_mib: 0) last.',
            })
          );
        }
      }
    }

    // Rule 4: Partition layout exceeds available disk capacity (when capacity is known)
    if (capacityMiB !== null && layout.requiredMinimumMiB > capacityMiB) {
      const loc = resolveLocation(ctx, ['storage', 'disks', diskIndex]);
      errors.push(
        createDiagnostic({
          ruleId: 'SEM-DISK-004',
          category: 'disk',
          severity: 'error',
          path: `$.storage.disks.${diskIndex}`,
          line: loc.line,
          column: loc.column,
          message: `Partition layout on ${device} requires ${layout.requiredMinimumMiB} MiB, exceeding configured disk capacity of ${capacityMiB} MiB.`,
          reason: 'Total requested partition range extends beyond the physical capacity of the target block device.',
          suggestion: `Reduce partition sizes or starting offsets so the layout ends at or below ${capacityMiB} MiB, or provision a larger disk.`,
        })
      );
    }
  }

  return { errors, warnings, diskLayouts: layouts };
}
