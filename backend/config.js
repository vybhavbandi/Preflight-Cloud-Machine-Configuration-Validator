import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const PROJECT_ROOT = path.resolve(__dirname, '..');

export const APP_META = {
  projectTitle:
    'DEVELOPING AN APPLICATION FOR RELIABLE CONFIGURATION TRANSLATION FOR AUTOMED MACHINE PROVISIONING USING CLOUD',
  useCaseId: 'CLOUD-188',
  productName: 'Preflight',
  tagline: 'Cloud Machine Configuration Validator',
  subtitle: 'Validate before provisioning. Catch configuration issues before first boot.',
};

export const PINNED_TOOLCHAIN = {
  sourceRepo: 'https://github.com/coreos/ignition/tree/main/butane',
  legacyRepo: 'https://github.com/coreos/butane',
  releaseTag: 'v2.28.0',
  butaneVersion: '2.28.0',
  ignitionVersion: '2.28.0',
  windowsChecksums: {
    butaneSha256: '7a65d2a8db11d33d3369f674c7ec002b8cd9d0b7a03276c73ec848263a73d99d',
    ignitionValidateSha256: '1da3cfb86b0d05aee27682d9c25eb791013d6a3444ece8bac75d14451aba48f9',
  },
};

export const LIMITS = {
  maxConfigBytes: 512 * 1024, // 512 KB
  maxStdoutBytes: 2 * 1024 * 1024,
  cliTimeoutMs: 10_000,
  maxHistoryRecords: 100,
  allowedExtensions: new Set(['.bu', '.yaml', '.yml', '.txt']),
};

export const PATHS = {
  root: PROJECT_ROOT,
  binDir: path.join(PROJECT_ROOT, 'bin'),
  butaneBinary:
    process.env.PREFLIGHT_BUTANE_PATH ||
    path.join(PROJECT_ROOT, 'bin', process.platform === 'win32' ? 'butane.exe' : 'butane'),
  ignitionValidateBinary:
    process.env.PREFLIGHT_IGNITION_VALIDATE_PATH ||
    path.join(
      PROJECT_ROOT,
      'bin',
      process.platform === 'win32' ? 'ignition-validate.exe' : 'ignition-validate'
    ),
  frontendDir: path.join(PROJECT_ROOT, 'frontend'),
  fixturesDir: path.join(PROJECT_ROOT, 'tests', 'fixtures'),
  historyFile: path.join(PROJECT_ROOT, 'data', 'history.json'),
};

export const SERVER_CONFIG = {
  port: Number.parseInt(process.env.PORT || '3088', 10),
  host: process.env.HOST || '127.0.0.1',
};
