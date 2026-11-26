# Preflight — System Architecture & Boundary Specification (CLOUD-188)

## 1. Official Project Title & Context
- **Title:** DEVELOPING AN APPLICATION FOR RELIABLE CONFIGURATION TRANSLATION FOR AUTOMED MACHINE PROVISIONING USING CLOUD
- **Use Case:** CLOUD-188 (Capstone Project I)
- **Product:** Preflight — Cloud Machine Configuration Validator

## 2. System Boundary (Objective O1)
Preflight operates as a **pre-deployment static validation and translation gate** positioned between human-authored machine configuration YAML (Butane) and cloud provisioning consumption (Ignition JSON):

```
Authoring / Upload (.bu / .yaml)
        │
        ▼
┌──────────────────────────────────────────────────────────┐
│ STAGE 1: YAML Syntax & AST Location Parser               │
│   Tool: yaml (AST + LineCounter)                         │
│   Checks: Valid YAML structure, unique mapping keys,     │
│           source line/column indexing, comment hints     │
└───────┬──────────────────────────────────────────────────┘
        │ (syntax error halts Stages 2-4)
        ▼
┌──────────────────────────────────────────────────────────┐
│ STAGE 2: O2 Reference Schema Validation                  │
│   Tool: Pinned coreos/ignition v2.28.0 Butane CLI        │
│   Flags: --check --strict --color=never                  │
│   Checks: Variant, version, strict field schema,         │
│           official Butane structural diagnostics         │
└───────┬──────────────────────────────────────────────────┘
        │ (schema error halts Stages 3-4)
        ▼
┌──────────────────────────────────────────────────────────┐
│ STAGE 3: O3 Semantic Feasibility Engine (Independent)    │
│   Module: src/validators/semanticValidator.js            │
│   Domains:                                               │
│     • Disk Layout Rules (SEM-DISK-001 .. 005)            │
│     • Filesystem Rules (SEM-FS-001 .. 004)               │
│     • Network Rules (SEM-NET-001 .. 004)                 │
│     • Systemd Service Rules (SEM-SVC-001 .. 002)         │
│     • File & Access Rules (SEM-ACC-001 .. 003)           │
└───────┬──────────────────────────────────────────────────┘
        │ (semantic error halts Stage 4; warnings pass)
        ▼
┌──────────────────────────────────────────────────────────┐
│ STAGE 4: Transpilation & Ignition Verification           │
│   Tools: butane --pretty --strict + ignition-validate    │
│   Output: Verified Ignition JSON (.ign)                  │
└──────────────────────────────────────────────────────────┘
```

### Architectural Separation (O2 vs O3)
- **O2 (`backend/validators/schema/butaneValidator.js`)** wraps the official upstream `butane` binary from `coreos/ignition` (`v2.28.0`, since `coreos/butane` was archived and merged into `coreos/ignition`). It never substitutes a fake JS validator if the binary is absent.
- **O3 (`src/validators/semanticValidator.js` and `src/validators/semantic/*.js`)** is an independent, self-contained semantic feasibility engine with zero imports from `backend/` or the Butane transpiler.

### Explicit Offline Boundaries (NT-3)
Static pre-deployment validation cannot inspect:
1. Unmounted target block devices attached at runtime (unless capacity is declared via UI Target Disk Profile or `# @preflight disk <device> capacity_mib=<N>`).
2. Base OS root filesystem units (e.g., `docker.service` enabled without inline `contents`).
3. Remote HTTP/TFTP/S3 file artifacts.

Rather than inventing false errors, Preflight emits non-blocking `SEM-ACC-003` warnings for items requiring live environment verification.

## 3. Security & Reliability Controls
- Subprocess execution uses `child_process.spawn` with `shell: false` and explicit argument arrays (no shell interpolation).
- Butane `--files-dir` is intentionally disabled so `contents.local` cannot read arbitrary files from the host running Preflight.
- Strict payload bounds (`512 KB` max upload/input, UTF-8 text verification, null-byte rejection, allowed extension allowlist `.bu`, `.yaml`, `.yml`, `.txt`).
- Hard subprocess execution timeout (`10,000 ms`).
- Validation History (`data/history.json`) stores only sanitized run summaries (`configName`, `timestamp`, `result`, counts, `ruleIds`) via a serialized atomic write queue — SSH keys, password hashes, and private keys are never persisted.

## 4. Optional / Future Provisioning Verification Stage
Verified Ignition `.ign` outputs produced by Stage 4 can be passed to a live Fedora CoreOS VM under QEMU/KVM (`qemu-system-x86_64 -fw_cfg name=opt/com.coreos/config,file=config.ign`) as an optional Stage 5 integration verification step outside the local static validator boundary.
