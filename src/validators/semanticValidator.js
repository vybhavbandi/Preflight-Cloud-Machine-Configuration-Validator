import { buildSemanticContext, computeDiskLayouts } from './semantic/context.js';
import { validateDiskRules } from './semantic/diskRules.js';
import { validateFilesystemRules } from './semantic/filesystemRules.js';
import { validateNetworkRules } from './semantic/networkRules.js';
import { validateServiceRules } from './semantic/serviceRules.js';
import { validateFileAccessRules } from './semantic/fileAccessRules.js';

export const SEMANTIC_RULES_CATALOG = [
  { id: 'SEM-DISK-001', category: 'disk', severity: 'error', title: 'Overlapping disk partitions' },
  { id: 'SEM-DISK-002', category: 'disk', severity: 'error', title: 'Duplicate partition numbers' },
  { id: 'SEM-DISK-003', category: 'disk', severity: 'error', title: 'Duplicate partition labels' },
  { id: 'SEM-DISK-004', category: 'disk', severity: 'error', title: 'Partition layout exceeds disk capacity' },
  { id: 'SEM-DISK-005', category: 'disk', severity: 'error', title: 'Multiple fill-remaining partitions' },
  { id: 'SEM-FS-001', category: 'filesystem', severity: 'error', title: 'Filesystem references undefined partition label' },
  { id: 'SEM-FS-002', category: 'filesystem', severity: 'error', title: 'Duplicate filesystem mount paths' },
  { id: 'SEM-FS-003', category: 'filesystem', severity: 'error', title: 'Swap configuration with invalid mount path' },
  { id: 'SEM-FS-004', category: 'filesystem', severity: 'error', title: 'Block device formatted multiple times' },
  { id: 'SEM-NET-001', category: 'network', severity: 'error', title: 'Invalid IPv4 address octets or prefix length' },
  { id: 'SEM-NET-002', category: 'network', severity: 'error', title: 'Gateway outside configured subnet' },
  { id: 'SEM-NET-003', category: 'network', severity: 'error', title: 'SSH/network keyfile mode other than 0600' },
  { id: 'SEM-NET-004', category: 'network', severity: 'error', title: 'Duplicate static IPv4 addresses' },
  { id: 'SEM-SVC-001', category: 'service', severity: 'error', title: 'Enabled systemd unit missing [Install] section' },
  { id: 'SEM-SVC-002', category: 'service', severity: 'error', title: 'Mount unit name mismatches Where= path' },
  { id: 'SEM-ACC-001', category: 'file_access', severity: 'error', title: 'Duplicate file or symlink path definitions' },
  { id: 'SEM-ACC-002', category: 'file_access', severity: 'error', title: 'Configuration lacks a usable login user' },
  { id: 'SEM-ACC-003', category: 'file_access', severity: 'warning', title: 'External device, capacity, or base unit cannot be verified offline' },
];

/**
 * Independent O3 Semantic Feasibility Validation Engine.
 * Accepts either raw Butane YAML text or a pre-parsed context { data, doc, lineCounter, rawText }.
 * Completely decoupled from the Butane transpiler implementation.
 */
export function validateSemanticFeasibility(input, options = {}) {
  const ctx = buildSemanticContext(input, options);

  const diskRes = validateDiskRules(ctx);
  const fsRes = validateFilesystemRules(ctx);
  const netRes = validateNetworkRules(ctx);
  const svcRes = validateServiceRules(ctx);
  const accRes = validateFileAccessRules(ctx);

  const errors = [
    ...diskRes.errors,
    ...fsRes.errors,
    ...netRes.errors,
    ...svcRes.errors,
    ...accRes.errors,
  ].sort((a, b) => a.line - b.line || a.code.localeCompare(b.code));

  const warnings = [
    ...diskRes.warnings,
    ...fsRes.warnings,
    ...netRes.warnings,
    ...svcRes.warnings,
    ...accRes.warnings,
  ].sort((a, b) => a.line - b.line || a.code.localeCompare(b.code));

  return {
    passed: errors.length === 0,
    errors,
    warnings,
    diskLayouts: diskRes.diskLayouts,
    rulesEvaluated: SEMANTIC_RULES_CATALOG.length,
  };
}

export {
  buildSemanticContext,
  computeDiskLayouts,
  validateDiskRules,
  validateFilesystemRules,
  validateNetworkRules,
  validateServiceRules,
  validateFileAccessRules,
};
