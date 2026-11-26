import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { LIMITS, PATHS } from '../config.js';
import { sanitizeConfigName } from '../utils/security.js';

// Serialized promise queue prevents concurrent write corruption (NT-5 concurrency safety)
let writeQueue = Promise.resolve();

async function ensureHistoryDir() {
  await fs.mkdir(path.dirname(PATHS.historyFile), { recursive: true });
}

async function readHistoryRaw() {
  try {
    const raw = await fs.readFile(PATHS.historyFile, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function writeHistoryAtomic(records) {
  await ensureHistoryDir();
  const tempPath = `${PATHS.historyFile}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tempPath, JSON.stringify(records, null, 2), 'utf8');
  await fs.rename(tempPath, PATHS.historyFile);
}

/**
 * Records a sanitized validation summary entry (never stores raw YAML, SSH keys, or password hashes).
 */
export function recordValidationResult(configName, pipelineResult) {
  const record = {
    id: crypto.randomUUID(),
    configName: sanitizeConfigName(configName),
    timestamp: new Date().toISOString(),
    success: Boolean(pipelineResult.success),
    result: pipelineResult.success ? 'passed' : 'failed',
    errorCount: Array.isArray(pipelineResult.errors) ? pipelineResult.errors.length : 0,
    warningCount: Array.isArray(pipelineResult.warnings) ? pipelineResult.warnings.length : 0,
    semanticErrorCount: Array.isArray(pipelineResult.errors)
      ? pipelineResult.errors.filter((e) => String(e.code || '').startsWith('SEM-')).length
      : 0,
    failedStage:
      Object.entries(pipelineResult.pipeline || {}).find(([, status]) => status === 'failed')?.[0] ||
      null,
    ruleIds: [
      ...new Set([
        ...(pipelineResult.errors || []).map((e) => e.code).filter(Boolean),
        ...(pipelineResult.warnings || []).map((w) => w.code).filter(Boolean),
      ]),
    ],
    pipeline: { ...(pipelineResult.pipeline || {}) },
  };

  writeQueue = writeQueue
    .catch(() => {})
    .then(async () => {
      const existing = await readHistoryRaw();
      const updated = [record, ...existing].slice(0, LIMITS.maxHistoryRecords);
      await writeHistoryAtomic(updated);
    });

  return writeQueue.then(() => record);
}

export async function getValidationHistory() {
  await writeQueue.catch(() => {});
  const records = await readHistoryRaw();

  const totalValidated = records.length;
  const validCount = records.filter((r) => r.success).length;
  const invalidCount = totalValidated - validCount;
  const semanticErrorsDetected = records.reduce(
    (sum, r) => sum + (Number.isFinite(r.semanticErrorCount) ? r.semanticErrorCount : 0),
    0
  );

  return {
    summary: {
      totalValidated,
      validCount,
      invalidCount,
      semanticErrorsDetected,
    },
    records,
  };
}

export function clearValidationHistory() {
  writeQueue = writeQueue
    .catch(() => {})
    .then(async () => {
      await writeHistoryAtomic([]);
    });
  return writeQueue;
}
