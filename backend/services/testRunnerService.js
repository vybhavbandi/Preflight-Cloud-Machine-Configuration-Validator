import fs from 'node:fs/promises';
import path from 'node:path';
import { PATHS } from '../config.js';
import { runO2ReferenceOnly, runValidationPipeline } from './pipelineService.js';

export async function loadTestManifest() {
  const manifestPath = path.join(PATHS.fixturesDir, 'manifest.json');
  const raw = await fs.readFile(manifestPath, 'utf8');
  return JSON.parse(raw);
}

/**
 * Executes all registered fixture tests against BOTH the real O2+O3 Preflight pipeline
 * and O2-only reference validation, returning measured non-hardcoded outcomes and KPIs.
 */
export async function runFixtureTestSuite(filterCategory = null) {
  const manifest = await loadTestManifest();
  const fixtures = filterCategory
    ? manifest.fixtures.filter((f) => f.category === filterCategory)
    : manifest.fixtures;

  const results = [];

  for (const fixture of fixtures) {
    const fixturePath = path.join(PATHS.fixturesDir, fixture.file);
    const yamlText = await fs.readFile(fixturePath, 'utf8');
    const options = fixture.options || {};

    const startMs = Date.now();
    const o2Result = await runO2ReferenceOnly(yamlText, options);
    const preflightResult = await runValidationPipeline(yamlText, options);
    const durationMs = Date.now() - startMs;

    const expectedSuccess = Boolean(fixture.expectedSuccess);
    const actualSuccess = Boolean(preflightResult.success);

    const detectedRuleIds = [
      ...preflightResult.errors.map((e) => e.code),
      ...preflightResult.warnings.map((w) => w.code),
    ];

    const expectedRules = Array.isArray(fixture.expectedRuleIds) ? fixture.expectedRuleIds : [];
    const rulesMatched = expectedRules.every((ruleId) => detectedRuleIds.includes(ruleId));

    const expectedStage = fixture.expectedFailedStage || null;
    const actualFailedStage =
      Object.entries(preflightResult.pipeline).find(([, st]) => st === 'failed')?.[0] || null;
    const stageMatched = expectedStage ? actualFailedStage === expectedStage : true;

    const passed =
      actualSuccess === expectedSuccess &&
      rulesMatched &&
      stageMatched &&
      (expectedSuccess ? preflightResult.ignition !== null : preflightResult.ignition === null);

    results.push({
      id: fixture.id,
      name: fixture.name,
      category: fixture.category,
      file: fixture.file,
      description: fixture.description,
      expectedOutcome: expectedSuccess ? 'pass' : 'fail',
      actualOutcome: actualSuccess ? 'pass' : 'fail',
      expectedStage,
      actualFailedStage,
      expectedRuleIds: expectedRules,
      detectedRuleIds,
      o2OnlyOutcome: o2Result.passed ? 'pass' : 'fail',
      caughtOnlyByO3: !expectedSuccess && o2Result.passed && !actualSuccess,
      falseRejection: expectedSuccess && !actualSuccess,
      passed,
      durationMs,
      pipeline: preflightResult.pipeline,
      diagnostics: [
        ...preflightResult.errors.map((e) => `[${e.code}] L${e.line}: ${e.message}`),
        ...preflightResult.warnings.map((w) => `[${w.code}] L${w.line}: ${w.message}`),
      ],
    });
  }

  const total = results.length;
  const passedCount = results.filter((r) => r.passed).length;
  const failedCount = total - passedCount;
  const expectedValidCount = results.filter((r) => r.expectedOutcome === 'pass').length;
  const falseRejectionCount = results.filter((r) => r.falseRejection).length;
  const expectedInvalidCount = results.filter((r) => r.expectedOutcome === 'fail').length;
  const o2BlockedCount = results.filter(
    (r) => r.expectedOutcome === 'fail' && r.o2OnlyOutcome === 'fail'
  ).length;
  const preflightBlockedCount = results.filter(
    (r) => r.expectedOutcome === 'fail' && r.actualOutcome === 'fail'
  ).length;
  const caughtByO3BeyondO2 = results.filter((r) => r.caughtOnlyByO3).length;

  return {
    executedAt: new Date().toISOString(),
    summary: {
      total,
      passed: passedCount,
      failed: failedCount,
      passRatePercent: total > 0 ? Number(((passedCount / total) * 100).toFixed(1)) : 0,
    },
    measuredKpis: {
      kpi1BootFailuresPrevented: preflightBlockedCount,
      kpi2SemanticErrorsCaughtBeyondO2: caughtByO3BeyondO2,
      kpi3FalseRejectionCount: falseRejectionCount,
      kpi3FalseRejectionRatePercent:
        expectedValidCount > 0
          ? Number(((falseRejectionCount / expectedValidCount) * 100).toFixed(1))
          : 0,
      kpi4ConformancePassRatePercent:
        total > 0 ? Number(((passedCount / total) * 100).toFixed(1)) : 0,
      o2BaselineBlockedInvalid: o2BlockedCount,
      totalInvalidFixtures: expectedInvalidCount,
    },
    results,
  };
}
