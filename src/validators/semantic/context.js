import { LineCounter, isMap, isPair, isScalar, isSeq, parseDocument } from 'yaml';

/**
 * Builds a normalized semantic validation context from either:
 * - a raw YAML string, or
 * - { data, doc, lineCounter, rawText, preflightHints, options }
 */
export function buildSemanticContext(input, options = {}) {
  if (typeof input === 'string') {
    const lineCounter = new LineCounter();
    const doc = parseDocument(input, { lineCounter, uniqueKeys: false, prettyErrors: false });
    const data = doc.toJS() ?? {};
    const preflightHints = extractPreflightAnnotations(input);
    return {
      data,
      doc,
      lineCounter,
      rawText: input,
      diskCapacities: {
        ...preflightHints.diskCapacities,
        ...(options.diskCapacities || {}),
      },
      defaultDiskCapacityMiB:
        options.defaultDiskCapacityMiB ?? preflightHints.defaultDiskCapacityMiB ?? null,
    };
  }

  const rawText = input?.rawText ?? '';
  const preflightHints = input?.preflightHints ?? (rawText ? extractPreflightAnnotations(rawText) : { diskCapacities: {} });
  return {
    data: input?.data ?? input ?? {},
    doc: input?.doc ?? null,
    lineCounter: input?.lineCounter ?? null,
    rawText,
    diskCapacities: {
      ...(preflightHints.diskCapacities || {}),
      ...(options.diskCapacities || {}),
    },
    defaultDiskCapacityMiB:
      options.defaultDiskCapacityMiB ?? preflightHints.defaultDiskCapacityMiB ?? null,
  };
}

export function extractPreflightAnnotations(yamlText) {
  const diskCapacities = {};
  let defaultDiskCapacityMiB = null;
  const lines = yamlText.split(/\r?\n/);

  for (const line of lines) {
    const diskMatch = line.match(/^\s*#\s*@preflight\s+disk\s+(\S+)\s+capacity_mib=(\d+)\s*$/i);
    if (diskMatch) {
      diskCapacities[diskMatch[1]] = Number.parseInt(diskMatch[2], 10);
      continue;
    }
    const defMatch = line.match(/^\s*#\s*@preflight\s+default_capacity_mib=(\d+)\s*$/i);
    if (defMatch) {
      defaultDiskCapacityMiB = Number.parseInt(defMatch[1], 10);
    }
  }
  return { diskCapacities, defaultDiskCapacityMiB };
}

function findNode(doc, pathSegments = []) {
  if (!doc || !doc.contents) return null;
  let current = doc.contents;
  for (const seg of pathSegments) {
    if (!current) return null;
    if (typeof seg === 'number' && isSeq(current)) {
      current = current.items[seg] ?? null;
    } else if (typeof seg === 'string' && isMap(current)) {
      const pair = current.items.find((p) => isPair(p) && String(p.key?.value) === seg);
      current = pair ? pair.value : null;
    } else {
      return null;
    }
  }
  return current;
}

/**
 * Resolves 1-based { line, column } from YAML AST path segments.
 */
export function resolveLocation(ctx, pathSegments = [], fallbackSegments = null) {
  const lookup = (segs) => {
    if (!ctx?.doc || !ctx?.lineCounter || !segs) return null;
    const node = findNode(ctx.doc, segs);
    if (node && Array.isArray(node.range)) {
      const pos = ctx.lineCounter.linePos(node.range[0]);
      if (pos && Number.isFinite(pos.line)) {
        return { line: pos.line, column: pos.col ?? 1 };
      }
    }
    if (segs.length > 0) {
      const parent = findNode(ctx.doc, segs.slice(0, -1));
      if (isMap(parent)) {
        const keyName = String(segs[segs.length - 1]);
        const pair = parent.items.find((p) => isPair(p) && String(p.key?.value) === keyName);
        if (pair?.key?.range) {
          const pos = ctx.lineCounter.linePos(pair.key.range[0]);
          if (pos && Number.isFinite(pos.line)) {
            return { line: pos.line, column: pos.col ?? 1 };
          }
        }
      }
    }
    return null;
  };

  return (
    lookup(pathSegments) ||
    lookup(fallbackSegments) ||
    lookup(pathSegments.slice(0, -1)) || { line: 1, column: 1 }
  );
}

/**
 * Resolves Butane/YAML 1.1 octal file mode faithfully (e.g. YAML `mode: 0600` -> 384 / "0600").
 */
export function resolveFileMode(ctx, pathSegments, jsValue) {
  if (jsValue === undefined || jsValue === null) {
    return { specified: false, decimal: null, octalDisplay: null };
  }

  let rawToken = null;
  if (ctx?.doc && ctx?.rawText) {
    const node = findNode(ctx.doc, pathSegments);
    if (isScalar(node) && Array.isArray(node.range)) {
      rawToken = ctx.rawText.slice(node.range[0], node.range[1]).trim();
    }
  }

  let decimal = null;
  if (rawToken && /^0[0-7]{3,4}$/.test(rawToken)) {
    // Go yaml.v3 / Butane interprets leading-zero numbers like 0600 as octal
    decimal = Number.parseInt(rawToken, 8);
  } else if (rawToken && /^0o[0-7]+$/i.test(rawToken)) {
    decimal = Number.parseInt(rawToken.slice(2), 8);
  } else if (typeof jsValue === 'number' && Number.isInteger(jsValue)) {
    decimal = jsValue;
  } else if (typeof jsValue === 'string' && /^0[0-7]{3,4}$/.test(jsValue.trim())) {
    decimal = Number.parseInt(jsValue.trim(), 8);
  }

  if (decimal === null || !Number.isFinite(decimal) || decimal < 0) {
    return { specified: true, decimal: null, octalDisplay: String(jsValue), rawToken };
  }

  const octalDisplay = `0${decimal.toString(8).padStart(3, '0')}`;
  return { specified: true, decimal, octalDisplay, rawToken };
}

export function createDiagnostic({
  ruleId,
  category,
  severity,
  path = '$',
  line = 1,
  column = 1,
  message,
  reason,
  suggestion,
  details = null,
}) {
  return {
    code: ruleId,
    ruleId,
    category,
    severity,
    path,
    line,
    column,
    message,
    reason,
    suggestion,
    ...(details ? { details } : {}),
  };
}

export function normalizePosixPath(p) {
  if (typeof p !== 'string') return '';
  const cleaned = p.replace(/\/+/g, '/').trim();
  if (cleaned.length > 1 && cleaned.endsWith('/')) {
    return cleaned.slice(0, -1);
  }
  return cleaned;
}

export function parseIPv4(ipStr) {
  if (typeof ipStr !== 'string') return { valid: false };
  const trimmed = ipStr.trim();
  const parts = trimmed.split('.');
  if (parts.length !== 4) return { valid: false };

  const octets = [];
  for (const part of parts) {
    if (!/^(0|[1-9]\d{0,2})$/.test(part)) return { valid: false };
    const val = Number.parseInt(part, 10);
    if (val < 0 || val > 255) return { valid: false };
    octets.push(val);
  }

  const int32 =
    ((octets[0] << 24) | (octets[1] << 16) | (octets[2] << 8) | octets[3]) >>> 0;
  return { valid: true, int32, octets, normalized: octets.join('.') };
}

export function parseCidr(cidrStr) {
  if (typeof cidrStr !== 'string') return { valid: false };
  const slashIdx = cidrStr.indexOf('/');
  if (slashIdx === -1) return { valid: false };

  const ipPart = cidrStr.slice(0, slashIdx).trim();
  const prefixPart = cidrStr.slice(slashIdx + 1).trim();
  if (!/^(0|[1-9]\d*)$/.test(prefixPart)) return { valid: false };

  const prefix = Number.parseInt(prefixPart, 10);
  if (prefix < 0 || prefix > 32) return { valid: false };

  const ip = parseIPv4(ipPart);
  if (!ip.valid) return { valid: false };

  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  const network = (ip.int32 & mask) >>> 0;
  const broadcast = (network | (~mask >>> 0)) >>> 0;

  return {
    valid: true,
    ip: ip.normalized,
    prefix,
    int32: ip.int32,
    mask,
    network,
    broadcast,
  };
}

export function isIpInSubnet(ipInt, networkInt, maskInt) {
  return ((ipInt & maskInt) >>> 0) === (networkInt >>> 0);
}

/**
 * Parses INI text (systemd units, NetworkManager keyfiles, networkd configs)
 * while tracking exact line numbers relative to the YAML scalar start line.
 */
export function parseIniContent(contentText, baseLine = 1) {
  const sections = {};
  const entries = [];
  if (typeof contentText !== 'string') return { sections, entries };

  const lines = contentText.split(/\r?\n/);
  let currentSection = null;

  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith(';')) continue;

    const secMatch = trimmed.match(/^\[([^\]]+)\]$/);
    if (secMatch) {
      currentSection = secMatch[1].trim();
      if (!sections[currentSection]) {
        sections[currentSection] = [];
      }
      continue;
    }

    const eqIdx = trimmed.indexOf('=');
    if (eqIdx > 0 && currentSection) {
      const key = trimmed.slice(0, eqIdx).trim();
      const value = trimmed.slice(eqIdx + 1).trim();
      const entry = {
        section: currentSection,
        key,
        value,
        lineOffset: i + 1,
        line: baseLine + i,
      };
      sections[currentSection].push(entry);
      entries.push(entry);
    }
  }
  return { sections, entries };
}

/**
 * Implements systemd-escape --path for .mount unit name validation.
 */
export function systemdEscapePath(mountPath) {
  const normalized = normalizePosixPath(mountPath);
  if (!normalized || normalized === '/') return '-';

  const stripped = normalized.replace(/^\/+|\/+$/g, '');
  if (!stripped) return '-';

  let out = '';
  for (let i = 0; i < stripped.length; i += 1) {
    const ch = stripped[i];
    if (ch === '/') {
      out += '-';
    } else if (
      (ch >= 'a' && ch <= 'z') ||
      (ch >= 'A' && ch <= 'Z') ||
      (ch >= '0' && ch <= '9') ||
      ch === ':' ||
      ch === '_' ||
      (ch === '.' && i > 0 && stripped[i - 1] !== '/')
    ) {
      out += ch;
    } else {
      const code = ch.charCodeAt(0).toString(16).padStart(2, '0');
      out += `\\x${code}`;
    }
  }
  return out;
}

/**
 * Computes resolved disk and partition layouts (startMiB, endMiB, overlaps, capacity status)
 * shared by both disk validation rules and the UI Disk Analyzer.
 */
export function computeDiskLayouts(data, ctx) {
  const disks = Array.isArray(data?.storage?.disks) ? data.storage.disks : [];
  const filesystems = Array.isArray(data?.storage?.filesystems) ? data.storage.filesystems : [];

  // Map partition labels & canonical device aliases to filesystems
  const fsByDevice = new Map();
  for (const fs of filesystems) {
    if (fs && typeof fs.device === 'string') {
      fsByDevice.set(fs.device.trim(), fs);
    }
  }

  return disks.map((disk, diskIdx) => {
    const device = typeof disk?.device === 'string' ? disk.device.trim() : `disk[${diskIdx}]`;
    const explicitCap =
      ctx?.diskCapacities?.[device] ??
      (Number.isFinite(ctx?.defaultDiskCapacityMiB) ? ctx.defaultDiskCapacityMiB : null);
    const partitions = Array.isArray(disk?.partitions) ? disk.partitions : [];

    let cursorMiB = 1; // Standard 1 MiB GPT alignment offset
    let fillPartitionActive = false;

    const resolvedPartitions = partitions.map((part, partIdx) => {
      const shouldExist = part?.should_exist !== false;
      const number = part?.number ?? null;
      const label = typeof part?.label === 'string' ? part.label.trim() : null;
      const rawStart = part?.start_mib;
      const rawSize = part?.size_mib;
      const isFillRemaining =
        shouldExist && (rawSize === undefined || rawSize === null || rawSize === 0);

      let startMiB = null;
      let endMiB = null;
      let sizeMiB = typeof rawSize === 'number' ? rawSize : null;

      if (shouldExist) {
        if (typeof rawStart === 'number' && rawStart > 0) {
          startMiB = rawStart;
        } else {
          startMiB = cursorMiB;
        }

        if (!isFillRemaining && typeof rawSize === 'number' && rawSize > 0) {
          endMiB = startMiB + rawSize;
          cursorMiB = Math.max(cursorMiB, endMiB);
        } else if (isFillRemaining) {
          endMiB = explicitCap !== null ? Math.max(startMiB, explicitCap) : null;
          fillPartitionActive = true;
        }
      }

      // Attach matching filesystem info if present
      const devSuffix =
        number && number > 0
          ? /nvme|mmcblk|loop/i.test(device)
            ? `${device}p${number}`
            : `${device}${number}`
          : null;
      const matchedFs =
        (label ? fsByDevice.get(`/dev/disk/by-partlabel/${label}`) : null) ||
        (devSuffix ? fsByDevice.get(devSuffix) : null) ||
        null;

      const loc = resolveLocation(ctx, ['storage', 'disks', diskIdx, 'partitions', partIdx]);

      return {
        index: partIdx,
        number,
        label,
        shouldExist,
        rawStartMiB: rawStart ?? null,
        rawSizeMiB: rawSize ?? null,
        startMiB,
        sizeMiB,
        endMiB,
        isFillRemaining,
        fillAfterActive: fillPartitionActive && !isFillRemaining,
        line: loc.line,
        column: loc.column,
        filesystem: matchedFs
          ? {
              format: matchedFs.format ?? null,
              path: matchedFs.path ?? null,
              withMountUnit: Boolean(matchedFs.with_mount_unit),
            }
          : null,
      };
    });

    const fixedEndMax = resolvedPartitions.reduce((max, p) => {
      if (!p.shouldExist) return max;
      if (p.isFillRemaining) return Math.max(max, (p.startMiB ?? 1) + 1);
      if (typeof p.endMiB === 'number') return Math.max(max, p.endMiB);
      return max;
    }, 0);

    const diskLoc = resolveLocation(ctx, ['storage', 'disks', diskIdx]);

    return {
      diskIndex: diskIdx,
      device,
      wipeTable: Boolean(disk?.wipe_table),
      capacityMiB: explicitCap,
      capacitySource:
        ctx?.diskCapacities?.[device] !== undefined
          ? 'explicit'
          : ctx?.defaultDiskCapacityMiB != null
          ? 'profile'
          : 'unspecified',
      requiredMinimumMiB: fixedEndMax,
      exceedsCapacity: explicitCap !== null && fixedEndMax > explicitCap,
      line: diskLoc.line,
      overlaps: [],
      partitions: resolvedPartitions,
    };
  });
}
