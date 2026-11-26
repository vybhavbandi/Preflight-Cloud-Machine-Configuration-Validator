import { PINNED_TOOLCHAIN } from '../config.js';
import { validateYamlPayload } from '../utils/security.js';
import { parseYamlWithLocations } from '../validators/syntax/yamlParser.js';
import { validateWithButaneSchema } from '../validators/schema/butaneValidator.js';
import { transpileToIgnition } from '../transpiler/butaneTranspiler.js';
import {
  buildSemanticContext,
  computeDiskLayouts,
  validateSemanticFeasibility,
} from '../../src/validators/semanticValidator.js';

/**
 * Executes the complete 4-stage Preflight validation pipeline:
 * 1. YAML Parsing & Syntax Validation
 * 2. Butane Reference Schema Validation (O2)
 * 3. Independent Semantic Feasibility Validation (O3)
 * 4. Butane-to-Ignition Transpilation
 */
export async function runValidationPipeline(yamlText, options = {}) {
  const startedAt = Date.now();
  const pipeline = {
    syntax: 'pending',
    schema: 'pending',
    semantic: 'pending',
    transpilation: 'pending',
  };

  const payloadCheck = validateYamlPayload(yamlText);
  if (!payloadCheck.ok) {
    pipeline.syntax = 'failed';
    pipeline.schema = 'skipped';
    pipeline.semantic = 'skipped';
    pipeline.transpilation = 'skipped';
    return {
      success: false,
      pipeline,
      errors: [
        {
          code: 'SYN-INPUT-001',
          category: 'syntax',
          severity: 'error',
          path: '$',
          line: 1,
          column: 1,
          message: payloadCheck.error,
          reason: 'Input payload failed backend size, encoding, or emptiness checks.',
          suggestion: 'Provide a valid non-empty UTF-8 Butane YAML document under 512 KB.',
        },
      ],
      warnings: [],
      ignition: null,
      rawIgnitionJson: null,
      diskLayouts: [],
      metadata: {
        durationMs: Date.now() - startedAt,
        butaneVersion: PINNED_TOOLCHAIN.butaneVersion,
        ignitionValidated: false,
      },
    };
  }

  // Stage 1: YAML Syntax & AST Location Parsing
  pipeline.syntax = 'running';
  const syntaxRes = parseYamlWithLocations(yamlText);
  if (!syntaxRes.valid) {
    pipeline.syntax = 'failed';
    pipeline.schema = 'skipped';
    pipeline.semantic = 'skipped';
    pipeline.transpilation = 'skipped';
    return {
      success: false,
      pipeline,
      errors: syntaxRes.errors,
      warnings: syntaxRes.warnings,
      ignition: null,
      rawIgnitionJson: null,
      diskLayouts: [],
      metadata: {
        durationMs: Date.now() - startedAt,
        butaneVersion: PINNED_TOOLCHAIN.butaneVersion,
        ignitionValidated: false,
      },
    };
  }
  pipeline.syntax = 'passed';

  // Build disk layouts early so the Disk Analyzer can visualize layouts even if O2 or O3 blocks transpilation
  const layoutCtx = buildSemanticContext(
    {
      data: syntaxRes.data,
      doc: syntaxRes.doc,
      lineCounter: syntaxRes.lineCounter,
      rawText: yamlText,
      preflightHints: syntaxRes.preflightHints,
    },
    options
  );
  const initialDiskLayouts = computeDiskLayouts(syntaxRes.data, layoutCtx);

  // Stage 2: Butane Reference Schema Validation (O2)
  pipeline.schema = 'running';
  const schemaRes = await validateWithButaneSchema(
    yamlText,
    syntaxRes.doc,
    syntaxRes.lineCounter,
    { strict: options.strict !== false }
  );

  if (!schemaRes.passed) {
    pipeline.schema = 'failed';
    pipeline.semantic = 'skipped';
    pipeline.transpilation = 'skipped';
    return {
      success: false,
      pipeline,
      errors: schemaRes.errors,
      warnings: [...syntaxRes.warnings, ...schemaRes.warnings],
      ignition: null,
      rawIgnitionJson: null,
      diskLayouts: initialDiskLayouts,
      metadata: {
        durationMs: Date.now() - startedAt,
        butaneAvailable: schemaRes.available,
        butaneExitCode: schemaRes.exitCode,
        butaneVersion: PINNED_TOOLCHAIN.butaneVersion,
        ignitionValidated: false,
      },
    };
  }
  pipeline.schema = 'passed';

  // Stage 3: Independent Semantic Feasibility Validation (O3)
  pipeline.semantic = 'running';
  const semanticRes = validateSemanticFeasibility(
    {
      data: syntaxRes.data,
      doc: syntaxRes.doc,
      lineCounter: syntaxRes.lineCounter,
      rawText: yamlText,
      preflightHints: syntaxRes.preflightHints,
    },
    {
      diskCapacities: options.diskCapacities,
      defaultDiskCapacityMiB: options.defaultDiskCapacityMiB,
    }
  );

  const combinedWarnings = [
    ...syntaxRes.warnings,
    ...schemaRes.warnings,
    ...semanticRes.warnings,
  ];

  if (!semanticRes.passed) {
    pipeline.semantic = 'failed';
    pipeline.transpilation = 'skipped';
    return {
      success: false,
      pipeline,
      errors: semanticRes.errors,
      warnings: combinedWarnings,
      ignition: null,
      rawIgnitionJson: null,
      diskLayouts: semanticRes.diskLayouts,
      metadata: {
        durationMs: Date.now() - startedAt,
        butaneAvailable: schemaRes.available,
        butaneExitCode: schemaRes.exitCode,
        butaneVersion: PINNED_TOOLCHAIN.butaneVersion,
        rulesEvaluated: semanticRes.rulesEvaluated,
        ignitionValidated: false,
      },
    };
  }
  pipeline.semantic = 'passed';

  // Stage 4: Butane-to-Ignition Transpilation (runs ONLY when stages 1-3 passed without errors)
  pipeline.transpilation = 'running';
  const transpileRes = await transpileToIgnition(yamlText, {
    strict: options.strict !== false,
  });

  if (!transpileRes.success) {
    pipeline.transpilation = 'failed';
    return {
      success: false,
      pipeline,
      errors: [
        {
          code: 'O2-TRANSPILE-ERR',
          category: 'transpilation',
          severity: 'error',
          path: '$',
          line: 1,
          column: 1,
          message: transpileRes.error || 'Butane transpilation failed.',
          reason: 'Actual Butane transpilation returned a non-zero exit code.',
          suggestion: 'Review the reported Butane diagnostic and re-run validation.',
        },
      ],
      warnings: combinedWarnings,
      ignition: null,
      rawIgnitionJson: null,
      diskLayouts: semanticRes.diskLayouts,
      metadata: {
        durationMs: Date.now() - startedAt,
        butaneAvailable: transpileRes.available,
        butaneExitCode: transpileRes.exitCode,
        butaneVersion: PINNED_TOOLCHAIN.butaneVersion,
        rulesEvaluated: semanticRes.rulesEvaluated,
        ignitionValidated: false,
      },
    };
  }

  pipeline.transpilation = 'passed';
  return {
    success: true,
    pipeline,
    errors: [],
    warnings: combinedWarnings,
    ignition: transpileRes.ignition,
    rawIgnitionJson: transpileRes.rawJson,
    diskLayouts: semanticRes.diskLayouts,
    metadata: {
      durationMs: Date.now() - startedAt,
      butaneAvailable: true,
      butaneExitCode: transpileRes.exitCode,
      butaneVersion: transpileRes.butaneVersion,
      ignitionSpecVersion: transpileRes.ignitionSpecVersion,
      ignitionValidated: transpileRes.ignitionValidated,
      rulesEvaluated: semanticRes.rulesEvaluated,
    },
  };
}

/**
 * Runs only O2 reference validation (YAML parse + Butane --strict) without O3,
 * used by the comparative evaluation harness to measure O2 vs O3 catch rates.
 */
export async function runO2ReferenceOnly(yamlText, options = {}) {
  const syntaxRes = parseYamlWithLocations(yamlText);
  if (!syntaxRes.valid) {
    return { passed: false, stageFailed: 'syntax', errors: syntaxRes.errors };
  }
  const schemaRes = await validateWithButaneSchema(
    yamlText,
    syntaxRes.doc,
    syntaxRes.lineCounter,
    { strict: options.strict !== false }
  );
  return {
    passed: schemaRes.passed,
    stageFailed: schemaRes.passed ? null : 'schema',
    errors: schemaRes.errors,
    warnings: schemaRes.warnings,
    exitCode: schemaRes.exitCode,
  };
}
