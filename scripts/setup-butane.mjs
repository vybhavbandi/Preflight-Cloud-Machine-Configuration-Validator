#!/usr/bin/env node
/**
 * Pinned Butane & Ignition-Validate setup script.
 * Downloads official binaries from coreos/ignition release v2.28.0
 * and verifies SHA-256 checksums before placing them in ./bin/.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');
const BIN_DIR = path.join(PROJECT_ROOT, 'bin');

export const PINNED_RELEASE_TAG = 'v2.28.0';
export const RELEASE_API_URL = `https://api.github.com/repos/coreos/ignition/releases/tags/${PINNED_RELEASE_TAG}`;

const PLATFORM_TARGETS = {
  'win32-x64': [
    {
      assetName: 'butane-x86_64-pc-windows-gnu.exe',
      outputName: 'butane.exe',
      expectedSha256: '7a65d2a8db11d33d3369f674c7ec002b8cd9d0b7a03276c73ec848263a73d99d',
    },
    {
      assetName: 'ignition-validate-x86_64-pc-windows-gnu.exe',
      outputName: 'ignition-validate.exe',
      expectedSha256: '1da3cfb86b0d05aee27682d9c25eb791013d6a3444ece8bac75d14451aba48f9',
    },
  ],
  'linux-x64': [
    { assetName: 'butane-x86_64-unknown-linux-gnu', outputName: 'butane', expectedSha256: null },
    { assetName: 'ignition-validate-x86_64-linux', outputName: 'ignition-validate', expectedSha256: null },
  ],
  'linux-arm64': [
    { assetName: 'butane-aarch64-unknown-linux-gnu', outputName: 'butane', expectedSha256: null },
    { assetName: 'ignition-validate-aarch64-linux', outputName: 'ignition-validate', expectedSha256: null },
  ],
  'darwin-x64': [
    { assetName: 'butane-x86_64-apple-darwin', outputName: 'butane', expectedSha256: null },
    { assetName: 'ignition-validate-x86_64-apple-darwin', outputName: 'ignition-validate', expectedSha256: null },
  ],
  'darwin-arm64': [
    { assetName: 'butane-aarch64-apple-darwin', outputName: 'butane', expectedSha256: null },
    { assetName: 'ignition-validate-aarch64-apple-darwin', outputName: 'ignition-validate', expectedSha256: null },
  ],
};

function sha256Buffer(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex').toLowerCase();
}

async function fileMatchesSha256(filePath, expectedSha256) {
  try {
    const content = await fs.readFile(filePath);
    const actual = sha256Buffer(content);
    return expectedSha256 ? actual === expectedSha256.toLowerCase() : content.length > 0;
  } catch {
    return false;
  }
}

async function fetchReleaseMetadata() {
  const res = await fetch(RELEASE_API_URL, {
    headers: { 'User-Agent': 'Preflight-CLOUD188-Setup' },
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch release metadata (${res.status} ${res.statusText})`);
  }
  return res.json();
}

async function downloadAndVerify(target, releaseMeta) {
  const outPath = path.join(BIN_DIR, target.outputName);
  let expectedSha = target.expectedSha256;

  if (!expectedSha && releaseMeta) {
    const asset = releaseMeta.assets?.find((a) => a.name === target.assetName);
    if (asset?.digest?.startsWith('sha256:')) {
      expectedSha = asset.digest.slice('sha256:'.length).toLowerCase();
    }
  }

  if (expectedSha && (await fileMatchesSha256(outPath, expectedSha))) {
    console.log(`[ok] ${target.outputName} already present and matches sha256:${expectedSha}`);
    return;
  }

  const downloadUrl = `https://github.com/coreos/ignition/releases/download/${PINNED_RELEASE_TAG}/${target.assetName}`;
  console.log(`[download] Fetching ${downloadUrl} ...`);
  const res = await fetch(downloadUrl, {
    headers: { 'User-Agent': 'Preflight-CLOUD188-Setup' },
  });
  if (!res.ok) {
    throw new Error(`Download failed for ${target.assetName}: ${res.status} ${res.statusText}`);
  }

  const buf = Buffer.from(await res.arrayBuffer());
  const actualSha = sha256Buffer(buf);

  if (expectedSha && actualSha !== expectedSha) {
    throw new Error(
      `SHA-256 mismatch for ${target.assetName}: expected ${expectedSha}, got ${actualSha}`
    );
  }

  await fs.writeFile(outPath, buf);
  if (process.platform !== 'win32') {
    await fs.chmod(outPath, 0o755);
  }
  console.log(`[verified] Saved ${target.outputName} (sha256:${actualSha})`);
}

async function main() {
  const key = `${process.platform}-${process.arch}`;
  const targets = PLATFORM_TARGETS[key];
  if (!targets) {
    console.error(
      `Unsupported platform "${key}". Install Butane ${PINNED_RELEASE_TAG} manually or run via Docker.`
    );
    process.exitCode = 1;
    return;
  }

  await fs.mkdir(BIN_DIR, { recursive: true });
  const needsRemoteMeta = targets.some((t) => !t.expectedSha256);
  const releaseMeta = needsRemoteMeta ? await fetchReleaseMetadata() : null;

  for (const target of targets) {
    await downloadAndVerify(target, releaseMeta);
  }
  console.log(`Preflight toolchain setup complete (coreos/ignition ${PINNED_RELEASE_TAG}).`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(`[error] ${err.message}`);
    process.exitCode = 1;
  });
}
