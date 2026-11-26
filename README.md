# Preflight — Cloud Machine Configuration Validator

**Official Capstone Project Title:**
> DEVELOPING AN APPLICATION FOR RELIABLE CONFIGURATION TRANSLATION FOR AUTOMED MACHINE PROVISIONING USING CLOUD

**Use Case:** `CLOUD-188` | **Tagline:** *Validate before provisioning. Catch configuration issues before first boot.*

---

## 1. Problem Statement
Cloud machine configurations authored in **Butane YAML** are transpiled into **Ignition JSON** and applied during the first boot (`initramfs`). While the official Butane transpiler checks syntax and schema (O2), semantic defects—such as exceeding disk capacity, multiple fill-remaining partitions, undefined partition labels, duplicate mount points, swap mount paths, `0644` NetworkManager keyfiles, out-of-subnet gateways, duplicate static IPs, mismatched `.mount` unit names, or missing login users—can pass transpilation and cause first-boot failures.

**Preflight** implements a four-stage pre-deployment validation pipeline pairing the official pinned Butane CLI (`coreos/ignition` `v2.28.0`) with an independent, modular **O3 Semantic Feasibility Engine** (`src/validators/semanticValidator.js`).

---

## 2. Architecture & Pipeline Flow

```
Butane YAML (.bu / .yaml)
   │
   ▼
[Stage 1] YAML Syntax & AST Location Parser (backend/validators/syntax/yamlParser.js)
   │        └─ Tracks 1-based line/column positions & rejects duplicate YAML keys
   ▼
[Stage 2] O2 Reference Schema Validation (backend/validators/schema/butaneValidator.js)
   │        └─ Runs pinned official Butane v2.28.0 CLI (`--check --strict --color=never`)
   ▼
[Stage 3] O3 Semantic Feasibility Engine (src/validators/semanticValidator.js)
   │        ├─ Disk Rules (SEM-DISK-001 .. SEM-DISK-005)
   │        ├─ Filesystem Rules (SEM-FS-001 .. SEM-FS-004)
   │        ├─ Network Rules (SEM-NET-001 .. SEM-NET-004)
   │        ├─ Service Rules (SEM-SVC-001 .. SEM-SVC-002)
   │        └─ File & Access Rules (SEM-ACC-001 .. SEM-ACC-003)
   ▼
[Stage 4] Butane-to-Ignition Transpiler (backend/transpiler/butaneTranspiler.js)
            └─ Produces real Ignition JSON verified by `ignition-validate`
               (Strictly skipped whenever Stages 1–3 fail)
```

---

## 3. Toolchain Pinning & Research Finding
The standalone `github.com/coreos/butane` repository has been archived and merged into **`github.com/coreos/ignition`** (under `butane/`). Preflight pins **`coreos/ignition` release `v2.28.0`** (`Butane 2.28.0` and `Ignition 2.28.0`) and verifies binary SHA-256 digests via `scripts/setup-butane.mjs`.

- **Fail-Closed Behaviour:** If `bin/butane.exe` (or `bin/butane`) is missing, Preflight reports `O2-TOOLCHAIN-UNAVAILABLE` and never substitutes a fake validator or converts YAML directly to JSON.

---

## 4. Installation & Startup

### Prerequisites
- **Node.js** `>= 20.0.0` (verified on `v23.4.0`)
- **npm** `>= 10.0.0`

### Setup & Run Locally
```bash
cd preflight
npm install
npm run setup:butane
npm start
```
Then open **http://127.0.0.1:3088** in your browser.

### Docker (Linux Reproducible Build)
```bash
docker build -t preflight-cloud188 .
docker run --rm -p 3088:3088 preflight-cloud188
```

---

## 5. Testing & Verification Commands
```bash
# Run all unit, integration, and negative tests (Node built-in test runner)
npm test

# Run individual suites
npm run test:unit
npm run test:integration
npm run test:negative

# Run O2 Reference vs O3 Semantic comparative benchmark across all 27 fixtures
npm run test:report
```

### Measured Results (`coreos/ignition v2.28.0`)
- **Automated Test Suite (`npm test`):** `21/21` tests passing (`0` failures).
- **Fixture Suite (`npm run test:report`):** `27/27` fixtures passing (`100%` conformance pass rate).
- **O2 Baseline vs. Preflight (O2+O3):** O2 alone blocked `8/21` invalid fixtures; Preflight blocked **`21/21`** (`13` additional semantic failures caught prior to boot) with **`0%` false rejections** across valid & boundary configs.

---

## 6. Supported Scope & Known Limitations
- **Supported Variant:** Fedora CoreOS (`variant: fcos`, e.g. `1.5.0`) configurations covering `passwd`, `storage.disks`, `storage.filesystems`, `storage.files`, `storage.links`, and `systemd.units`.
- **Disk Capacity Check (`SEM-DISK-004`):** Because Butane configs do not encode physical hardware disk sizes, specify target capacity via the UI **Target Disk Envelope** selector or an inline YAML comment (`# @preflight disk /dev/sda capacity_mib=20480`). Unspecified capacities emit non-blocking `SEM-ACC-003` warnings.
- **Offline Boundary (`NT-3`):** Remote file URLs and base-OS systemd units without inline `contents` cannot be verified without booting a live OS image (e.g., future optional QEMU/Fedora CoreOS verification stage) and therefore produce non-blocking warnings.
- **Butane `contents.local`:** Intentionally disabled (`--files-dir` omitted) for host filesystem security.

---

## 7. Documentation Index
- [Architecture & System Boundary](docs/architecture.md)
- [Semantic Validation Rules Reference (18 Rules)](docs/rules-reference.md)
- [Test Execution & Acceptance Report](docs/test-and-acceptance-report.md)
- [Capstone Review Demonstration Guide](docs/demonstration-guide.md)
