import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { LIMITS } from '../config.js';

/**
 * Validates raw YAML text against encoding, size, and control-character constraints.
 */
export function validateYamlPayload(yamlText) {
  if (typeof yamlText !== 'string') {
    return { ok: false, error: 'Configuration content must be a UTF-8 string.' };
  }
  const byteLength = Buffer.byteLength(yamlText, 'utf8');
  if (byteLength === 0 || yamlText.trim().length === 0) {
    return { ok: false, error: 'Configuration content cannot be empty.' };
  }
  if (byteLength > LIMITS.maxConfigBytes) {
    return {
      ok: false,
      error: `Configuration size (${byteLength} bytes) exceeds maximum limit (${LIMITS.maxConfigBytes} bytes).`,
    };
  }
  if (yamlText.includes('\u0000')) {
    return { ok: false, error: 'Configuration contains invalid null bytes (binary file rejected).' };
  }
  return { ok: true, byteLength };
}

/**
 * Validates uploaded filename and content safely without touching disk outside memory.
 */
export function validateUploadedFile(filename, content) {
  if (typeof filename !== 'string' || filename.trim().length === 0) {
    return { ok: false, error: 'Uploaded file must include a filename.' };
  }
  const safeBase = path.basename(filename.trim()).replace(/[^a-zA-Z0-9._-]/g, '_');
  const ext = path.extname(safeBase).toLowerCase();
  if (!LIMITS.allowedExtensions.has(ext)) {
    return {
      ok: false,
      error: `Unsupported file extension "${ext || '(none)'}". Allowed: ${[...LIMITS.allowedExtensions].join(', ')}.`,
    };
  }
  const contentCheck = validateYamlPayload(content);
  if (!contentCheck.ok) {
    return contentCheck;
  }
  return { ok: true, safeName: safeBase, byteLength: contentCheck.byteLength };
}

/**
 * Sanitizes configuration names stored in validation history or logs.
 */
export function sanitizeConfigName(name) {
  if (typeof name !== 'string' || !name.trim()) {
    return 'untitled-config.bu';
  }
  return path.basename(name.trim()).replace(/[\r\n\t\u0000]/g, '').slice(0, 120) || 'untitled-config.bu';
}

/**
 * Redacts private keys, SSH keys, and password hashes so secrets are never written to history or logs.
 */
export function redactSecrets(text) {
  if (typeof text !== 'string') return '';
  return text
    .replace(/(-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----)[\s\S]*?(-----END [A-Z0-9 ]*PRIVATE KEY-----)/g, '$1\n[REDACTED]\n$2')
    .replace(/(ssh-(?:rsa|ed25519|ecdsa|dss)|ecdsa-sha2-nistp\d+|sk-ssh-[a-z0-9@.-]+)\s+[A-Za-z0-9+/=]+/g, '$1 [REDACTED_KEY]')
    .replace(/(password_hash\s*:\s*)(.+)/gi, '$1[REDACTED_HASH]');
}

/**
 * Checks if a binary exists on disk or can be resolved safely.
 */
export async function binaryExists(binaryPath) {
  try {
    await fs.access(binaryPath);
    return true;
  } catch {
    return false;
  }
}

/**
 * Executes a CLI binary with shell disabled, fixed argument array, stdin input, and hard timeout.
 */
export async function execBinarySafe(binaryPath, args, stdinText = '', timeoutMs = LIMITS.cliTimeoutMs) {
  const exists = await binaryExists(binaryPath);
  if (!exists) {
    return {
      available: false,
      exitCode: null,
      stdout: '',
      stderr: `Binary not found at ${binaryPath}`,
      timedOut: false,
    };
  }

  return new Promise((resolve) => {
    const child = spawn(binaryPath, args, {
      shell: false,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let settled = false;
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, timeoutMs);

    child.stdout.on('data', (chunk) => {
      if (stdoutBytes < LIMITS.maxStdoutBytes) {
        stdoutBytes += chunk.length;
        stdout += chunk.toString('utf8');
      }
    });

    child.stderr.on('data', (chunk) => {
      if (stderrBytes < LIMITS.maxStdoutBytes) {
        stderrBytes += chunk.length;
        stderr += chunk.toString('utf8');
      }
    });

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        available: false,
        exitCode: null,
        stdout,
        stderr: err.message,
        timedOut: false,
      });
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        available: true,
        exitCode: code ?? 1,
        stdout,
        stderr,
        timedOut,
      });
    });

    if (stdinText) {
      child.stdin.write(stdinText, 'utf8');
    }
    child.stdin.end();
  });
}
