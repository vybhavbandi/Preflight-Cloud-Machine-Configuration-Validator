import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { PATHS } from '../../backend/config.js';
import {
  runO2ReferenceOnly,
  runValidationPipeline,
} from '../../backend/services/pipelineService.js';
import {
  clearValidationHistory,
  getValidationHistory,
  recordValidationResult,
} from '../../backend/services/historyService.js';

async function loadFixture(file) {
  return fs.readFile(path.join(PATHS.fixturesDir, file), 'utf8');
}

test('NT-1: Typos that would surface during first boot are caught before provisioning', async () => {
  const yaml = await loadFixture('nt1-typo-boot-failure.bu');
  const res = await runValidationPipeline(yaml);
  assert.equal(res.success, false);
  assert.equal(res.ignition, null);
  assert.equal(res.pipeline.schema, 'failed');
  assert.equal(res.pipeline.transpilation, 'skipped');
});

test('NT-2: Syntactically valid impossible disk layouts pass O2 Butane yet are blocked by O3', async () => {
  const yaml = await loadFixture('nt2-impossible-disk-layout.bu');
  const o2Only = await runO2ReferenceOnly(yaml);
  assert.equal(o2Only.passed, true, 'Real Butane O2 fails to catch impossible multi-fill/capacity layout');

  const preflight = await runValidationPipeline(yaml);
  assert.equal(preflight.success, false);
  assert.equal(preflight.pipeline.schema, 'passed');
  assert.equal(preflight.pipeline.semantic, 'failed');
  assert.equal(preflight.pipeline.transpilation, 'skipped');
  assert.equal(preflight.ignition, null);
  const codes = new Set(preflight.errors.map((e) => e.code));
  assert.ok(codes.has('SEM-DISK-004'));
  assert.ok(codes.has('SEM-DISK-005'));
});

test('NT-3: Offline OS boundary emits honest warnings when base OS rootfs is unavailable', async () => {
  const yaml = await loadFixture('nt3-no-os-offline-boundary.bu');
  const res = await runValidationPipeline(yaml);
  assert.equal(res.success, true);
  assert.ok(res.ignition !== null);
  assert.ok(res.warnings.length >= 2);
  assert.ok(res.warnings.every((w) => w.code === 'SEM-ACC-003'));
});

test('NT-4: Partial failure after O2 success leaves no deployment-ready Ignition output', async () => {
  const yaml = await loadFixture('invalid-gateway-subnet.bu');
  const res = await runValidationPipeline(yaml);
  assert.equal(res.pipeline.syntax, 'passed');
  assert.equal(res.pipeline.schema, 'passed');
  assert.equal(res.pipeline.semantic, 'failed');
  assert.equal(res.pipeline.transpilation, 'skipped');
  assert.equal(res.success, false);
  assert.equal(res.ignition, null);
  assert.equal(res.rawIgnitionJson, null);
});

test('NT-5: Concurrent validation requests & parallel history writes do not corrupt state', async () => {
  await clearValidationHistory();
  const validYaml = await loadFixture('valid-basic.bu');
  const invalidYaml = await loadFixture('invalid-keyfile-mode.bu');

  const tasks = Array.from({ length: 10 }, (_, idx) => {
    const isEven = idx % 2 === 0;
    return runValidationPipeline(isEven ? validYaml : invalidYaml).then(async (res) => {
      await recordValidationResult(`concurrent-${idx}.bu`, res);
      return { idx, isEven, res };
    });
  });

  const outcomes = await Promise.all(tasks);
  for (const item of outcomes) {
    assert.equal(item.res.success, item.isEven);
    assert.equal(Boolean(item.res.ignition), item.isEven);
  }

  const history = await getValidationHistory();
  assert.equal(history.summary.totalValidated, 10);
  assert.equal(history.summary.validCount, 5);
  assert.equal(history.summary.invalidCount, 5);
});
