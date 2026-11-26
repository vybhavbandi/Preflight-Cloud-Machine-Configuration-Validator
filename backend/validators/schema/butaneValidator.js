import { PATHS, PINNED_TOOLCHAIN } from '../../config.js';
import { execBinarySafe } from '../../utils/security.js';
import { getSourceLocation } from '../syntax/yamlParser.js';

/**
 * Maps a Butane JSONPath string like "$.storage.disks.0.partitions.1"
 * into AST path segments ["storage", "disks", 0, "partitions", 1].
 */
export function parseButaneJsonPath(jsonPath) {
  if (!jsonPath || typeof jsonPath !== 'string') return [];
  return jsonPath
    .replace(/^\$\.?/, '')
    .split('.')
    .filter(Boolean)
    .map((seg) => (/^\d+$/.test(seg) ? Number.parseInt(seg, 10) : seg));
}

/**
 * Parses structured error/warning blocks from `butane --color=never` stderr output.
 */
export function parseButaneDiagnostics(stderrText, doc = null, lineCounter = null) {
  const errors = [];
  const warnings = [];
  const raw = (stderrText || '').trim();
  if (!raw) return { errors, warnings };

  const lines = raw.split(/\r?\n/);
  const blockRegex = /^(error|warning)\[([^\]]+)\]:\s*$/;

  let i = 0;
  while (i < lines.length) {
    const headerMatch = lines[i].match(blockRegex);
    if (headerMatch) {
      const severity = headerMatch[1];
      const jsonPath = headerMatch[2];
      let lineNum = 1;
      let colNum = 1;
      let detailMessages = [];

      i += 1;
      while (i < lines.length && !blockRegex.test(lines[i])) {
        const line = lines[i];
        const locMatch = line.match(/^\s*-->\s*<stdin>:(\d+):(\d+)\s*$/);
        if (locMatch) {
          lineNum = Number.parseInt(locMatch[1], 10);
          colNum = Number.parseInt(locMatch[2], 10);
        } else {
          const caretMatch = line.match(/^\s*\|\s*\^+\s+(.+)$/);
          if (caretMatch) {
            detailMessages.push(caretMatch[1].trim());
          }
        }
        if (
          line.startsWith('Error translating config:') ||
          line.startsWith('Config produced warnings')
        ) {
          break;
        }
        i += 1;
      }

      if (lineNum === 1 && doc && lineCounter) {
        const mapped = getSourceLocation(doc, lineCounter, parseButaneJsonPath(jsonPath));
        lineNum = mapped.line;
        colNum = mapped.column;
      }

      const message =
        detailMessages.join('; ') || `Butane ${severity} at ${jsonPath}`;
      const diag = {
        code: severity === 'error' ? 'O2-BUTANE-ERR' : 'O2-BUTANE-WARN',
        category: 'schema',
        severity,
        path: jsonPath,
        line: lineNum,
        column: colNum,
        message,
        reason:
          severity === 'error'
            ? `Official Butane ${PINNED_TOOLCHAIN.butaneVersion} rejected field ${jsonPath} during schema/translation check.`
            : `Official Butane ${PINNED_TOOLCHAIN.butaneVersion} flagged a strict-mode schema warning at ${jsonPath}.`,
        suggestion: message.includes('unused key')
          ? 'Verify the field name against the Fedora CoreOS Butane specification and fix any typos or indentation errors.'
          : 'Correct the schema value or structure reported by Butane for the highlighted field.',
      };

      if (severity === 'error') {
        errors.push(diag);
      } else {
        warnings.push(diag);
      }
      continue;
    }

    // Handle standalone top-level Butane error lines (e.g., missing variant, unsupported version)
    const line = lines[i].trim();
    if (
      line.startsWith('Error translating config:') &&
      !line.includes('config generated was invalid')
    ) {
      errors.push({
        code: 'O2-BUTANE-ERR',
        category: 'schema',
        severity: 'error',
        path: '$',
        line: 1,
        column: 1,
        message: line.replace(/^Error translating config:\s*/, ''),
        reason: `Official Butane ${PINNED_TOOLCHAIN.butaneVersion} could not parse the configuration header or structure.`,
        suggestion: 'Ensure top-level "variant" (e.g. fcos) and supported "version" (e.g. 1.5.0) are specified.',
      });
    } else if (
      line.startsWith('Error ') &&
      !line.includes('config generated was invalid')
    ) {
      errors.push({
        code: 'O2-BUTANE-ERR',
        category: 'schema',
        severity: 'error',
        path: '$',
        line: 1,
        column: 1,
        message: line,
        reason: `Official Butane ${PINNED_TOOLCHAIN.butaneVersion} returned a CLI validation error.`,
        suggestion: 'Review the configuration against the Butane specification.',
      });
    }
    i += 1;
  }

  // If strict mode exited non-zero because of warnings, promote them cleanly to blocking errors without duplicating
  if (errors.length === 0 && warnings.length > 0 && raw.includes('--strict')) {
    for (const w of warnings) {
      errors.push({
        ...w,
        code: 'O2-BUTANE-STRICT',
        severity: 'error',
        message: `${w.message} (rejected by --strict)`,
      });
    }
    warnings.length = 0;
  } else if (errors.length === 0 && raw.length > 0 && !raw.includes('warning[')) {
    errors.push({
      code: 'O2-BUTANE-ERR',
      category: 'schema',
      severity: 'error',
      path: '$',
      line: 1,
      column: 1,
      message: raw.split(/\r?\n/)[0],
      reason: 'Butane CLI returned a non-zero exit code during schema validation.',
      suggestion: 'Inspect the raw Butane diagnostic output for details.',
    });
  }

  return { errors, warnings };
}

/**
 * Queries the pinned Butane binary version and availability status.
 */
export async function getButaneStatus() {
  const res = await execBinarySafe(PATHS.butaneBinary, ['--version']);
  if (!res.available) {
    return {
      available: false,
      version: null,
      pinnedVersion: PINNED_TOOLCHAIN.butaneVersion,
      binaryPath: PATHS.butaneBinary,
      error: res.stderr,
    };
  }
  const versionText = (res.stdout || '').trim();
  return {
    available: res.exitCode === 0,
    version: versionText,
    pinnedVersion: PINNED_TOOLCHAIN.butaneVersion,
    binaryPath: PATHS.butaneBinary,
  };
}

/**
 * O2 Reference Validator: Runs the real `butane` CLI with `--check --strict --color=never`.
 */
export async function validateWithButaneSchema(yamlText, doc = null, lineCounter = null, options = {}) {
  const strict = options.strict !== false;
  const args = ['--check', '--color=never'];
  if (strict) args.push('--strict');

  const execResult = await execBinarySafe(PATHS.butaneBinary, args, yamlText);

  if (!execResult.available) {
    return {
      passed: false,
      available: false,
      exitCode: null,
      strict,
      errors: [
        {
          code: 'O2-TOOLCHAIN-UNAVAILABLE',
          category: 'schema',
          severity: 'error',
          path: '$',
          line: 1,
          column: 1,
          message: `Butane CLI binary is unavailable at ${PATHS.butaneBinary}.`,
          reason:
            'Preflight does not silently substitute a fake schema validator when the pinned Butane binary is missing.',
          suggestion: 'Run "npm run setup:butane" to install pinned Butane v2.28.0 and verify its SHA-256 checksum.',
        },
      ],
      warnings: [],
      rawStderr: execResult.stderr,
    };
  }

  if (execResult.timedOut) {
    return {
      passed: false,
      available: true,
      exitCode: execResult.exitCode,
      strict,
      errors: [
        {
          code: 'O2-BUTANE-TIMEOUT',
          category: 'schema',
          severity: 'error',
          path: '$',
          line: 1,
          column: 1,
          message: 'Butane schema validation timed out.',
          reason: 'The Butane CLI subprocess exceeded the execution time limit.',
          suggestion: 'Reduce configuration complexity or check for malformed large inline blocks.',
        },
      ],
      warnings: [],
      rawStderr: execResult.stderr,
    };
  }

  const parsed = parseButaneDiagnostics(execResult.stderr, doc, lineCounter);

  // If strict mode exited 0 with warnings or exited non-zero:
  const passed = execResult.exitCode === 0 && parsed.errors.length === 0;
  if (!passed && parsed.errors.length === 0) {
    parsed.errors.push({
      code: 'O2-BUTANE-ERR',
      category: 'schema',
      severity: 'error',
      path: '$',
      line: 1,
      column: 1,
      message: (execResult.stderr || 'Butane validation failed with non-zero exit code.').trim(),
      reason: 'Official Butane CLI exited with a non-zero exit status.',
      suggestion: 'Review the diagnostic message and correct the Butane configuration.',
    });
  }

  return {
    passed,
    available: true,
    exitCode: execResult.exitCode,
    strict,
    errors: parsed.errors,
    warnings: strict ? [] : parsed.warnings,
    rawStderr: execResult.stderr.trim(),
  };
}
