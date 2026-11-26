#!/usr/bin/env node
/**
 * Runs identical versioned fixtures against O2-only (Butane --strict)
 * vs O2+O3 (Preflight) and prints measured comparative metrics and KPIs.
 */
import { runFixtureTestSuite } from '../backend/services/testRunnerService.js';

const report = await runFixtureTestSuite();

console.log('\n==============================================================');
console.log('PREFLIGHT (CLOUD-188) — O2 REFERENCE VS O3 CANDIDATE REPORT');
console.log('==============================================================');
console.log(`Executed At: ${report.executedAt}`);
console.log(
  `Fixtures: ${report.summary.passed}/${report.summary.total} passed (${report.summary.passRatePercent}%)\n`
);

for (const row of report.results) {
  const mark = row.passed ? 'PASS' : 'FAIL';
  console.log(
    `[${mark}] ${row.id.padEnd(7)} | cat=${row.category.padEnd(8)} | exp=${row.expectedOutcome.padEnd(4)} | O2=${row.o2OnlyOutcome.padEnd(4)} | O2+O3=${row.actualOutcome.padEnd(4)} | ${row.name}`
  );
}

console.log('\n--- Measured Acceptance KPIs ---');
console.log(`KPI-1 Boot Failures Prevented (Invalid Fixtures Blocked): ${report.measuredKpis.kpi1BootFailuresPrevented}/${report.measuredKpis.totalInvalidFixtures}`);
console.log(`KPI-2 Semantic Errors Caught Beyond O2 Reference:       ${report.measuredKpis.kpi2SemanticErrorsCaughtBeyondO2}`);
console.log(`KPI-3 False Rejection Rate (Valid/Boundary Fixtures):   ${report.measuredKpis.kpi3FalseRejectionRatePercent}% (${report.measuredKpis.kpi3FalseRejectionCount} rejected)`);
console.log(`KPI-4 Mandatory Conformance-Fixture Pass Rate:          ${report.measuredKpis.kpi4ConformancePassRatePercent}%`);
console.log(`O2 Baseline Blocked Invalid Fixtures:                   ${report.measuredKpis.o2BaselineBlockedInvalid}/${report.measuredKpis.totalInvalidFixtures}\n`);

if (report.summary.failed > 0) {
  process.exitCode = 1;
}
