import { LineCounter, isMap, isPair, isScalar, isSeq, parseDocument } from 'yaml';

/**
 * Extracts Preflight comment annotations like:
 *   # @preflight disk /dev/sda capacity_mib=20480
 */
export function extractPreflightHints(yamlText) {
  const diskCapacities = {};
  const lines = yamlText.split(/\r?\n/);

  for (let i = 0; i < lines.length; i += 1) {
    const match = lines[i].match(/^\s*#\s*@preflight\s+disk\s+(\S+)\s+capacity_mib=(\d+)\s*$/i);
    if (match) {
      const device = match[1];
      const cap = Number.parseInt(match[2], 10);
      if (Number.isFinite(cap) && cap >= 0) {
        diskCapacities[device] = cap;
      }
    }
  }
  return { diskCapacities };
}

/**
 * Resolves a YAML AST node at the given path segments (strings for map keys, numbers for sequence indices).
 */
export function findAstNode(doc, pathSegments = []) {
  if (!doc || !doc.contents) return null;
  let current = doc.contents;

  for (const segment of pathSegments) {
    if (!current) return null;
    if (typeof segment === 'number' && isSeq(current)) {
      current = current.items[segment] ?? null;
    } else if (typeof segment === 'string' && isMap(current)) {
      const pair = current.items.find((p) => isPair(p) && String(p.key?.value) === segment);
      current = pair ? pair.value : null;
    } else {
      return null;
    }
  }
  return current;
}

/**
 * Returns 1-based { line, column } for a given path in the parsed YAML AST.
 */
export function getSourceLocation(doc, lineCounter, pathSegments = [], fallbackPath = null) {
  const tryLookup = (segments) => {
    const node = findAstNode(doc, segments);
    if (node && Array.isArray(node.range) && lineCounter) {
      const pos = lineCounter.linePos(node.range[0]);
      if (pos && Number.isFinite(pos.line)) {
        return { line: pos.line, column: pos.col ?? 1 };
      }
    }
    // If key value is null/missing, try parent pair key location
    if (segments.length > 0 && isMap(findAstNode(doc, segments.slice(0, -1)))) {
      const parent = findAstNode(doc, segments.slice(0, -1));
      const keyName = String(segments[segments.length - 1]);
      const pair = parent?.items?.find((p) => isPair(p) && String(p.key?.value) === keyName);
      if (pair?.key?.range && lineCounter) {
        const pos = lineCounter.linePos(pair.key.range[0]);
        if (pos && Number.isFinite(pos.line)) {
          return { line: pos.line, column: pos.col ?? 1 };
        }
      }
    }
    return null;
  };

  return (
    tryLookup(pathSegments) ||
    (fallbackPath ? tryLookup(fallbackPath) : null) ||
    tryLookup(pathSegments.slice(0, -1)) || { line: 1, column: 1 }
  );
}

/**
 * Reads the raw scalar token string from the YAML source for accurate octal mode parsing (e.g. 0600 vs 600).
 */
export function getRawScalarSource(doc, yamlText, pathSegments) {
  const node = findAstNode(doc, pathSegments);
  if (!isScalar(node)) return null;
  if (Array.isArray(node.range) && typeof yamlText === 'string') {
    const rawSlice = yamlText.slice(node.range[0], node.range[1]).trim();
    return { value: node.value, rawText: rawSlice };
  }
  return { value: node.value, rawText: String(node.value ?? '') };
}

/**
 * Parses YAML configuration with source-location tracking.
 */
export function parseYamlWithLocations(yamlText) {
  const lineCounter = new LineCounter();
  const preflightHints = extractPreflightHints(yamlText);
  const errors = [];
  const warnings = [];

  if (typeof yamlText !== 'string' || yamlText.trim().length === 0) {
    errors.push({
      code: 'SYN-YAML-000',
      category: 'syntax',
      severity: 'error',
      line: 1,
      column: 1,
      message: 'Empty configuration input.',
      reason: 'A valid Butane YAML configuration document is required before schema or semantic checks can proceed.',
      suggestion: 'Provide a Butane YAML document starting with "variant: fcos" and "version: 1.5.0".',
    });
    return { valid: false, doc: null, data: null, lineCounter, preflightHints, errors, warnings };
  }

  let doc;
  try {
    doc = parseDocument(yamlText, {
      lineCounter,
      uniqueKeys: true,
      prettyErrors: false,
    });
  } catch (err) {
    const pos = err.linePos?.[0] ?? { line: 1, col: 1 };
    errors.push({
      code: 'SYN-YAML-001',
      category: 'syntax',
      severity: 'error',
      line: pos.line ?? 1,
      column: pos.col ?? 1,
      message: err.message || 'Malformed YAML syntax.',
      reason: 'The configuration text could not be tokenized into a valid YAML document.',
      suggestion: 'Check indentation (spaces only, no tabs), colons, and block scalar indicators.',
    });
    return { valid: false, doc: null, data: null, lineCounter, preflightHints, errors, warnings };
  }

  for (const err of doc.errors) {
    const pos = err.linePos?.[0] ?? (err.pos ? lineCounter.linePos(err.pos[0]) : { line: 1, col: 1 });
    errors.push({
      code: err.code === 'DUPLICATE_KEY' ? 'SYN-YAML-002' : 'SYN-YAML-001',
      category: 'syntax',
      severity: 'error',
      line: pos?.line ?? 1,
      column: pos?.col ?? 1,
      message: err.message.split('\n')[0],
      reason:
        err.code === 'DUPLICATE_KEY'
          ? 'Duplicate YAML mapping keys overwrite earlier values unpredictably during parsing.'
          : 'YAML syntax error prevents reliable interpretation of configuration structure.',
      suggestion:
        err.code === 'DUPLICATE_KEY'
          ? 'Remove or rename the duplicate YAML key so every key in a mapping is unique.'
          : 'Fix the YAML syntax around the reported line and column (check indentation and quoting).',
    });
  }

  for (const warn of doc.warnings) {
    const pos = warn.linePos?.[0] ?? (warn.pos ? lineCounter.linePos(warn.pos[0]) : { line: 1, col: 1 });
    warnings.push({
      code: 'SYN-YAML-WARN',
      category: 'syntax',
      severity: 'warning',
      line: pos?.line ?? 1,
      column: pos?.col ?? 1,
      message: warn.message.split('\n')[0],
      reason: 'YAML parser emitted a compatibility warning.',
      suggestion: 'Review the indicated line for YAML formatting clarity.',
    });
  }

  if (errors.length > 0) {
    return { valid: false, doc, data: null, lineCounter, preflightHints, errors, warnings };
  }

  const data = doc.toJS();
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    errors.push({
      code: 'SYN-YAML-003',
      category: 'syntax',
      severity: 'error',
      line: 1,
      column: 1,
      message: 'Top-level Butane configuration must be a YAML mapping/object.',
      reason: 'Butane configurations require a root object with variant, version, and machine sections.',
      suggestion: 'Define a YAML mapping with keys such as variant, version, passwd, storage, and systemd.',
    });
    return { valid: false, doc, data: null, lineCounter, preflightHints, errors, warnings };
  }

  return { valid: true, doc, data, lineCounter, preflightHints, errors, warnings };
}
