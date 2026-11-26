import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createApp } from '../../backend/server.js';
import { PATHS } from '../../backend/config.js';
import { runFixtureTestSuite } from '../../backend/services/testRunnerService.js';
import { clearValidationHistory } from '../../backend/services/historyService.js';

test('All versioned fixture tests execute cleanly and meet expected outcomes', async () => {
  const report = await runFixtureTestSuite();
  assert.ok(report.summary.total >= 25);
  assert.equal(report.summary.failed, 0, JSON.stringify(report.results.filter((r) => !r.passed), null, 2));
  assert.equal(report.measuredKpis.kpi3FalseRejectionCount, 0);
  assert.ok(report.measuredKpis.kpi2SemanticErrorsCaughtBeyondO2 >= 10);
});

test('Express HTTP API handles validation, upload limits, ignition gating, and sanitized history', async () => {
  await clearValidationHistory();
  const app = createApp();
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const health = await (await fetch(`${baseUrl}/api/health`)).json();
    assert.equal(health.status, 'ready');
    assert.equal(health.semanticRuleCount, 18);

    // Reject disallowed extension on upload
    const badUpload = await fetch(`${baseUrl}/api/upload`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filename: 'script.sh', content: 'echo hi' }),
    });
    assert.equal(badUpload.status, 400);

    // Valid config produces Ignition JSON
    const secretKey = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAISecretFixtureKeyTokenMustNotLeak core@prod';
    const validResp = await (
      await fetch(`${baseUrl}/api/validate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          configName: 'api-valid.bu',
          yaml: `variant: fcos\nversion: 1.5.0\npasswd:\n  users:\n    - name: core\n      ssh_authorized_keys:\n        - ${secretKey}\n`,
        }),
      })
    ).json();
    assert.equal(validResp.success, true);
    assert.ok(validResp.ignition !== null);
    assert.equal(validResp.pipeline.transpilation, 'passed');

    // Invalid semantic config blocks Ignition JSON
    const invalidResp = await (
      await fetch(`${baseUrl}/api/validate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          configName: 'api-invalid.bu',
          yaml: `variant: fcos\nversion: 1.5.0\npasswd:\n  users:\n    - name: core\n      ssh_authorized_keys:\n        - ${secretKey}\nstorage:\n  filesystems:\n    - device: /dev/sdb1\n      format: swap\n      path: /swap\n`,
        }),
      })
    ).json();
    assert.equal(invalidResp.success, false);
    assert.equal(invalidResp.ignition, null);
    assert.equal(invalidResp.pipeline.semantic, 'failed');
    assert.equal(invalidResp.pipeline.transpilation, 'skipped');

    // History records exist AND never contain SSH key material
    const historyData = await (await fetch(`${baseUrl}/api/history`)).json();
    assert.equal(historyData.summary.totalValidated, 2);
    const rawHistoryFile = await fs.readFile(PATHS.historyFile, 'utf8');
    assert.equal(rawHistoryFile.includes('AAAAC3NzaC1lZDI1NTE5AAAAISecretFixtureKeyTokenMustNotLeak'), false);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
