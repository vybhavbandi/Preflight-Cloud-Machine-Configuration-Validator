import {
  createDiagnostic,
  isIpInSubnet,
  normalizePosixPath,
  parseCidr,
  parseIPv4,
  parseIniContent,
  resolveFileMode,
  resolveLocation,
} from './context.js';

function isNetworkManagerKeyfile(filePath) {
  return (
    filePath.startsWith('/etc/NetworkManager/system-connections/') &&
    filePath.endsWith('.nmconnection')
  );
}

function isSystemdNetworkFile(filePath) {
  return filePath.startsWith('/etc/systemd/network/') && filePath.endsWith('.network');
}

function isPrivateKeyOrKeyfile(filePath) {
  if (isNetworkManagerKeyfile(filePath)) return true;
  if (filePath.endsWith('.pub')) return false;
  const base = filePath.split('/').pop() || '';
  if (filePath.includes('/.ssh/') && /^id_[a-z0-9_]+$/i.test(base)) return true;
  if (filePath.startsWith('/etc/ssh/ssh_host_') && filePath.endsWith('_key')) return true;
  if (filePath.startsWith('/etc/wireguard/') && filePath.endsWith('.conf')) return true;
  return false;
}

/**
 * Extracts IPv4 addresses and gateways from NetworkManager .nmconnection keyfiles
 * and systemd-networkd .network files.
 */
function parseNetworkConfigEntries(filePath, contents, contentLine) {
  const ini = parseIniContent(contents, contentLine);
  const ipEntries = []; // { ipStr, cidrStr, gatewayStr, line, hasRoute }
  const gateways = []; // { gwStr, line }
  let hasExplicitRoute = false;

  if (isNetworkManagerKeyfile(filePath)) {
    const ipv4 = ini.sections.ipv4 || [];
    for (const entry of ipv4) {
      if (/^address\d*$/i.test(entry.key) || entry.key === 'addresses') {
        // NetworkManager format: address1=192.168.1.10/24,192.168.1.1 or 192.168.1.10/24;192.168.1.1
        const multiValues = entry.value.split(';').filter(Boolean);
        for (const item of multiValues) {
          const [cidrRaw, gwRaw] = item.split(',').map((s) => s.trim());
          if (cidrRaw) {
            ipEntries.push({
              raw: cidrRaw,
              gatewayRaw: gwRaw || null,
              line: entry.line,
            });
          }
          if (gwRaw) {
            gateways.push({ raw: gwRaw, line: entry.line });
          }
        }
      } else if (entry.key.toLowerCase() === 'gateway' && entry.value) {
        gateways.push({ raw: entry.value.trim(), line: entry.line });
      } else if (/^route\d+$/i.test(entry.key) && entry.value) {
        hasExplicitRoute = true;
      }
    }
  } else if (isSystemdNetworkFile(filePath)) {
    const netSection = ini.sections.Network || [];
    const addrSection = ini.sections.Address || [];
    const routeSection = ini.sections.Route || [];
    if (routeSection.length > 0) hasExplicitRoute = true;

    for (const entry of [...netSection, ...addrSection]) {
      if (entry.key === 'Address' && entry.value) {
        ipEntries.push({ raw: entry.value.trim(), gatewayRaw: null, line: entry.line });
      } else if (entry.key === 'Gateway' && entry.value) {
        gateways.push({ raw: entry.value.trim(), line: entry.line });
      }
    }
    for (const entry of routeSection) {
      if (entry.key === 'Gateway' && entry.value) {
        gateways.push({ raw: entry.value.trim(), line: entry.line });
      }
    }
  }

  return { ipEntries, gateways, hasExplicitRoute };
}

/**
 * O3 Network Semantic Rules (SEM-NET-001 through SEM-NET-004).
 */
export function validateNetworkRules(ctx) {
  const errors = [];
  const warnings = [];
  const files = Array.isArray(ctx.data?.storage?.files) ? ctx.data.storage.files : [];
  const seenStaticIps = new Map(); // normalized IPv4 -> { filePath, line }

  files.forEach((file, idx) => {
    if (!file || typeof file.path !== 'string') return;
    const normPath = normalizePosixPath(file.path);
    const filePathSegs = ['storage', 'files', idx];
    const baseLoc = resolveLocation(ctx, filePathSegs);

    // Rule 12: SSH / network keyfile permission modes other than 0600
    if (isPrivateKeyOrKeyfile(normPath)) {
      const modeInfo = resolveFileMode(ctx, [...filePathSegs, 'mode'], file.mode);
      const modeLoc = resolveLocation(ctx, [...filePathSegs, 'mode'], filePathSegs);
      if (!modeInfo.specified) {
        errors.push(
          createDiagnostic({
            ruleId: 'SEM-NET-003',
            category: 'network',
            severity: 'error',
            path: `$.storage.files.${idx}`,
            line: baseLoc.line,
            column: baseLoc.column,
            message: `Sensitive keyfile "${normPath}" omits file mode (defaults to 0644 instead of 0600).`,
            reason: 'NetworkManager and OpenSSH strictly ignore keyfiles and private keys with group/world permissions, causing network or SSH failure at boot.',
            suggestion: 'Explicitly set "mode: 0600" on this file entry.',
          })
        );
      } else if (modeInfo.decimal !== 0o600) {
        errors.push(
          createDiagnostic({
            ruleId: 'SEM-NET-003',
            category: 'network',
            severity: 'error',
            path: `$.storage.files.${idx}.mode`,
            line: modeLoc.line,
            column: modeLoc.column,
            message: `Keyfile "${normPath}" has permission mode ${modeInfo.octalDisplay} instead of required 0600.`,
            reason: 'NetworkManager .nmconnection keyfiles and private SSH keys require owner-only read/write permissions (0600).',
            suggestion: 'Change file mode to "mode: 0600".',
          })
        );
      }
    }

    if (!isNetworkManagerKeyfile(normPath) && !isSystemdNetworkFile(normPath)) {
      return;
    }

    const inlineContent = file?.contents?.inline;
    if (typeof inlineContent !== 'string') return;

    const contentLoc = resolveLocation(
      ctx,
      ['storage', 'files', idx, 'contents', 'inline'],
      filePathSegs
    );
    const parsed = parseNetworkConfigEntries(normPath, inlineContent, contentLoc.line);
    const validSubnetsOnInterface = [];

    // Rule 10: Validate IPv4 address octets and prefix lengths
    for (const item of parsed.ipEntries) {
      // Skip IPv6 entries cleanly (do not falsely reject IPv6!)
      if (item.raw.includes(':')) continue;

      if (item.raw.includes('/')) {
        const cidr = parseCidr(item.raw);
        if (!cidr.valid) {
          errors.push(
            createDiagnostic({
              ruleId: 'SEM-NET-001',
              category: 'network',
              severity: 'error',
              path: `$.storage.files.${idx}.contents.inline`,
              line: item.line,
              column: 1,
              message: `Invalid IPv4 CIDR "${item.raw}" in "${normPath}".`,
              reason: 'IPv4 addresses must have four octets (0-255) and a CIDR prefix length from 0 to 32.',
              suggestion: 'Use valid IPv4 CIDR notation such as "192.168.1.50/24".',
            })
          );
          continue;
        }
        validSubnetsOnInterface.push({ ...cidr, line: item.line });

        // Rule 13: Duplicate static IPv4 addresses
        if (cidr.ip !== '0.0.0.0') {
          if (seenStaticIps.has(cidr.ip)) {
            const first = seenStaticIps.get(cidr.ip);
            errors.push(
              createDiagnostic({
                ruleId: 'SEM-NET-004',
                category: 'network',
                severity: 'error',
                path: `$.storage.files.${idx}.contents.inline`,
                line: item.line,
                column: 1,
                message: `Duplicate static IPv4 address "${cidr.ip}" in "${normPath}" (already assigned in "${first.filePath}" at line ${first.line}).`,
                reason: 'Assigning the same static IP address to multiple interfaces or profiles causes IP conflicts and routing failures.',
                suggestion: `Assign a distinct static IPv4 address instead of "${cidr.ip}".`,
              })
            );
          } else {
            seenStaticIps.set(cidr.ip, { filePath: normPath, line: item.line });
          }
        }
      } else {
        const ip = parseIPv4(item.raw);
        if (!ip.valid) {
          errors.push(
            createDiagnostic({
              ruleId: 'SEM-NET-001',
              category: 'network',
              severity: 'error',
              path: `$.storage.files.${idx}.contents.inline`,
              line: item.line,
              column: 1,
              message: `Invalid IPv4 address "${item.raw}" in "${normPath}".`,
              reason: 'Each IPv4 octet must be a decimal number between 0 and 255 without leading zeroes.',
              suggestion: 'Provide a valid IPv4 address with CIDR prefix (e.g. 10.0.0.15/24).',
            })
          );
        }
      }
    }

    // Validate gateway syntax (Rule 10) & subnet reachability (Rule 11)
    for (const gwItem of parsed.gateways) {
      if (gwItem.raw.includes(':')) continue; // Skip IPv6 gateways
      const gwIp = parseIPv4(gwItem.raw);
      if (!gwIp.valid) {
        errors.push(
          createDiagnostic({
            ruleId: 'SEM-NET-001',
            category: 'network',
            severity: 'error',
            path: `$.storage.files.${idx}.contents.inline`,
            line: gwItem.line,
            column: 1,
            message: `Invalid IPv4 gateway address "${gwItem.raw}" in "${normPath}".`,
            reason: 'Gateway must be a valid four-octet IPv4 address.',
            suggestion: 'Specify a valid IPv4 gateway address within the interface subnet.',
          })
        );
        continue;
      }

      if (validSubnetsOnInterface.length > 0) {
        const insideAnySubnet = validSubnetsOnInterface.some((sub) =>
          isIpInSubnet(gwIp.int32, sub.network, sub.mask)
        );
        if (!insideAnySubnet) {
          const onlySlash32 = validSubnetsOnInterface.every((sub) => sub.prefix === 32);
          if (onlySlash32 && parsed.hasExplicitRoute) {
            continue;
          }
          const primarySub = validSubnetsOnInterface[0];
          const severity = onlySlash32 ? 'warning' : 'error';
          const diag = createDiagnostic({
            ruleId: 'SEM-NET-002',
            category: 'network',
            severity,
            path: `$.storage.files.${idx}.contents.inline`,
            line: gwItem.line,
            column: 1,
            message: `Gateway ${gwIp.normalized} is outside configured subnet ${primarySub.ip}/${primarySub.prefix} in "${normPath}".`,
            reason: onlySlash32
              ? 'Host /32 prefix requires an explicit on-link device route to reach an out-of-subnet gateway.'
              : 'An IPv4 default gateway outside the interface subnet is unreachable at layer 2 and drops outbound network connectivity on boot.',
            suggestion: `Set the gateway to an address inside ${primarySub.ip}/${primarySub.prefix}, or adjust the CIDR prefix length.`,
          });
          if (severity === 'error') errors.push(diag);
          else warnings.push(diag);
        }
      }
    }
  });

  return { errors, warnings };
}
