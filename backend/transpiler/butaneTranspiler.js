import { PATHS, PINNED_TOOLCHAIN } from '../config.js';
import { binaryExists, execBinarySafe } from '../utils/security.js';
import { parseButaneDiagnostics } from '../validators/schema/butaneValidator.js';

/**
 * Transpiles a validated Butane YAML configuration into Ignition JSON
 * using the pinned real Butane CLI (`butane --pretty --strict --color=never`).
 * Optionally double-validates the generated Ignition JSON with `ignition-validate`.
 */
export async function transpileToIgnition(yamlText, options = {}) {
  const strict = options.strict !== false;
  const args = ['--pretty', '--color=never'];
  if (strict) args.push('--strict');

  const execResult = await execBinarySafe(PATHS.butaneBinary, args, yamlText);

  if (!execResult.available) {
    return {
      success: false,
      available: false,
      exitCode: null,
      ignition: null,
      rawJson: null,
      ignitionValidated: false,
      error: `Butane CLI unavailable at ${PATHS.butaneBinary}`,
    };
  }

  if (execResult.timedOut || execResult.exitCode !== 0) {
    const diags = parseButaneDiagnostics(execResult.stderr);
    return {
      success: false,
      available: true,
      exitCode: execResult.exitCode,
      ignition: null,
      rawJson: null,
      ignitionValidated: false,
      error:
        diags.errors[0]?.message ||
        (execResult.stderr || 'Butane transpilation failed.').trim(),
      diagnostics: diags,
    };
  }

  let parsedIgnition;
  try {
    parsedIgnition = JSON.parse(execResult.stdout);
  } catch (err) {
    return {
      success: false,
      available: true,
      exitCode: execResult.exitCode,
      ignition: null,
      rawJson: null,
      ignitionValidated: false,
      error: `Failed to parse Butane Ignition JSON output: ${err.message}`,
    };
  }

  let ignitionValidated = false;
  let ignitionValidateStderr = '';
  if (await binaryExists(PATHS.ignitionValidateBinary)) {
    const valRes = await execBinarySafe(PATHS.ignitionValidateBinary, ['-'], execResult.stdout);
    ignitionValidated = valRes.available && valRes.exitCode === 0;
    ignitionValidateStderr = (valRes.stderr || '').trim();
  }

  return {
    success: true,
    available: true,
    exitCode: execResult.exitCode,
    butaneVersion: PINNED_TOOLCHAIN.butaneVersion,
    ignitionSpecVersion: parsedIgnition?.ignition?.version ?? null,
    ignitionValidated,
    ignitionValidateDiagnostics: ignitionValidateStderr || null,
    ignition: parsedIgnition,
    rawJson: execResult.stdout,
  };
}
