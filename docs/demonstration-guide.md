# Preflight Capstone Review Demonstration Guide

## 1. Quick Start
```bash
cd C:\Users\VYBHAV BANDI\.gemini\antigravity\scratch\preflight
npm install
npm run setup:butane   # Downloads & verifies SHA-256 of pinned coreos/ignition v2.28.0 binaries
npm start              # Starts http://127.0.0.1:3088
```

## 2. Live Review Walkthrough
1. **Verify Live Toolchain (`Overview`)**:
   - Point out the top-right status pill showing `Butane 2.28.0 Ready` (real upstream `coreos/ignition` binary, not simulated).
   - Review the 4-stage pipeline architecture (`YAML Syntax` → `O2 Butane --strict` → `O3 Semantic Engine` → `Ignition Output`).
2. **Demonstrate Happy Path (`Configuration Editor` → `Validation Results` → `Disk Analyzer`)**:
   - Select **Valid Web Node (FCOS 1.5.0)** and click **Load**, then **Validate Configuration**.
   - Show all 4 pipeline stages turn `Passed`.
   - Switch to **Disk Analyzer** to display `/dev/sdb` partitions (`app-logs` 8,192 MiB `xfs` at `/var/log/apps`, `app-data` fill-remaining `ext4` at `/var/lib/apps`) with zero overlaps.
   - Switch to **Validation Results** to inspect real Ignition `3.4.0` JSON verified by `ignition-validate`.
3. **Demonstrate O2-Pass / O3-Block Value Proposition**:
   - Load **Invalid Network & Keyfile (O2 Passes, O3 Blocks)** and click **Validate Configuration**.
   - Show Stage 2 (`O2 Butane Schema`) **Passed**, Stage 3 (`O3 Semantic Feasibility`) **Failed** (`SEM-NET-003` `0644` mode, `SEM-NET-002` out-of-subnet gateway, `SEM-NET-004` duplicate IP), and Stage 4 (`Transpilation`) **Skipped** — Ignition output is strictly blocked.
   - Click a **Line** badge on any diagnostic to jump directly to the offending YAML line.
4. **Demonstrate Disk Overlap & Capacity Detection**:
   - Load **Invalid Disk Layout (Overlap & Capacity)**, validate, and open **Disk Analyzer** to show the red hatched overlap zone and capacity overflow detection.
5. **Execute Automated Regression & O2-vs-O3 Comparison (`Test Suite`)**:
   - Open **Test Suite** and click **Run Automated Tests** (or run `npm test` and `npm run test:report` in terminal).
   - Show live comparison of O2-only vs O2+O3 across Valid, Boundary, Invalid, and Negative Tests (`NT-1`..`NT-5`), plus live KPI-1..4 metrics.
6. **Verify Sanitized Audit Log (`Validation History`)**:
   - Open **Validation History** to verify runs are recorded with counts & Rule IDs while SSH keys and sensitive fields are never stored.
