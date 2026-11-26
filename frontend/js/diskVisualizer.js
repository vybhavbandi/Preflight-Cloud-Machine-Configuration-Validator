function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Dynamically renders Disk Devices, Partitions, Filesystems, Mount Points, and Detected Overlaps
 * strictly from the actual parsed configuration's diskLayouts.
 */
export function renderDiskAnalyzer(container, diskLayouts = []) {
  if (!Array.isArray(diskLayouts) || diskLayouts.length === 0) {
    container.innerHTML = `
      <div class="card">
        <p class="muted">No <code>storage.disks</code> definitions found in the current validated configuration. Add a disk layout in the Configuration Editor and run validation to analyze partitions.</p>
      </div>`;
    return;
  }

  container.innerHTML = diskLayouts
    .map((disk) => {
      const totalScaleMiB = Math.max(
        disk.capacityMiB || 0,
        disk.requiredMinimumMiB || 0,
        1024
      );
      const capLabel =
        disk.capacityMiB !== null
          ? `${disk.capacityMiB.toLocaleString()} MiB (${disk.capacitySource})`
          : `Unspecified (min layout ${disk.requiredMinimumMiB.toLocaleString()} MiB)`;

      const overlapIds = new Set();
      for (const ov of disk.overlaps || []) {
        overlapIds.add(ov.partitionA);
        overlapIds.add(ov.partitionB);
      }

      const partBlocksHtml = disk.partitions
        .filter((p) => p.shouldExist && typeof p.startMiB === 'number')
        .map((p) => {
          const effectiveEnd =
            p.endMiB !== null ? p.endMiB : totalScaleMiB;
          const leftPct = Math.min(100, Math.max(0, (p.startMiB / totalScaleMiB) * 100));
          const widthPct = Math.max(
            4,
            Math.min(100 - leftPct, ((effectiveEnd - p.startMiB) / totalScaleMiB) * 100)
          );
          const partName = p.label || `#${p.number ?? p.index + 1}`;
          const isOverlapping = overlapIds.has(partName);
          const sizeLabel = p.isFillRemaining
            ? 'Fill remaining'
            : `${p.sizeMiB?.toLocaleString() ?? '?'} MiB`;
          return `
            <div class="disk-part-block ${isOverlapping ? 'has-overlap' : ''}"
                 style="left: ${leftPct.toFixed(2)}%; width: ${widthPct.toFixed(2)}%;"
                 title="${esc(partName)} [${p.startMiB}..${effectiveEnd} MiB]">
              <strong>${esc(partName)}</strong>
              <span>${esc(sizeLabel)}</span>
            </div>`;
        })
        .join('');

      const overlapZonesHtml = (disk.overlaps || [])
        .map((ov) => {
          const leftPct = Math.min(100, Math.max(0, (ov.overlapStartMiB / totalScaleMiB) * 100));
          const widthPct = Math.max(
            2,
            Math.min(100 - leftPct, ((ov.overlapEndMiB - ov.overlapStartMiB) / totalScaleMiB) * 100)
          );
          return `<div class="disk-overlap-zone" style="left:${leftPct.toFixed(2)}%; width:${widthPct.toFixed(2)}%;" title="Overlap: ${ov.overlapStartMiB}..${ov.overlapEndMiB} MiB"></div>`;
        })
        .join('');

      const rowsHtml =
        disk.partitions.length === 0
          ? `<tr><td colspan="7" class="muted">No partitions declared on this disk.</td></tr>`
          : disk.partitions
              .map((p) => {
                const partName = p.label || `#${p.number ?? p.index + 1}`;
                const fsFormat = p.filesystem?.format ? esc(p.filesystem.format) : '<span class="muted">unformatted</span>';
                const mountPoint = p.filesystem?.path
                  ? `<code>${esc(p.filesystem.path)}</code>`
                  : p.filesystem?.withMountUnit
                  ? '<span class="muted">auto unit</span>'
                  : '<span class="muted">—</span>';
                const overlapFlag = overlapIds.has(partName)
                  ? '<span class="badge badge-error">Overlap</span>'
                  : p.shouldExist
                  ? '<span class="badge badge-success">OK</span>'
                  : '<span class="badge badge-neutral">Deleted</span>';
                return `
                  <tr>
                    <td><code>${p.number ?? 'auto'}</code></td>
                    <td><strong>${esc(p.label || '(unlabeled)')}</strong></td>
                    <td><code>${p.startMiB !== null ? `${p.startMiB} MiB` : '—'}</code></td>
                    <td><code>${p.isFillRemaining ? '0 (Fill remaining)' : `${p.sizeMiB ?? '—'} MiB`}</code></td>
                    <td>${fsFormat}</td>
                    <td>${mountPoint}</td>
                    <td>${overlapFlag}</td>
                  </tr>`;
              })
              .join('');

      return `
        <div class="card">
          <div class="card-header">
            <div>
              <h2>Device: <code>${esc(disk.device)}</code></h2>
              <div class="muted mono-sm">Capacity: ${esc(capLabel)} &bull; Wipe table: ${disk.wipeTable ? 'yes' : 'no'}</div>
            </div>
            <div class="inline-row">
              ${
                (disk.overlaps || []).length > 0
                  ? `<span class="badge badge-error">${disk.overlaps.length} Overlap(s) Detected</span>`
                  : '<span class="badge badge-success">No Overlaps</span>'
              }
              ${
                disk.exceedsCapacity
                  ? '<span class="badge badge-error">Exceeds Disk Capacity</span>'
                  : ''
              }
            </div>
          </div>

          <div class="disk-track-wrap">
            <div class="disk-track">
              ${partBlocksHtml}
              ${overlapZonesHtml}
            </div>
            <div class="disk-scale">
              <span>0 MiB</span>
              <span>${Math.round(totalScaleMiB / 2).toLocaleString()} MiB</span>
              <span>${totalScaleMiB.toLocaleString()} MiB</span>
            </div>
          </div>

          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Label</th>
                  <th>Start</th>
                  <th>Size</th>
                  <th>Filesystem</th>
                  <th>Mount Point</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>${rowsHtml}</tbody>
            </table>
          </div>
        </div>`;
    })
    .join('');
}
