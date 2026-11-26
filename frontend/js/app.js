import { YamlCodeEditor } from './editor.js';
import { renderDiskAnalyzer } from './diskVisualizer.js';
import {
  esc,
  renderDashboardHistory,
  renderDiagnosticsList,
  renderPipelineStages,
  renderTestSuiteReport,
} from './views.js';

const state = {
  samples: [],
  lastResult: null,
  theme: localStorage.getItem('preflight-theme') || 'dark',
};

const els = {
  sidebar: document.getElementById('sidebar'),
  mobileMenuBtn: document.getElementById('mobileMenuBtn'),
  themeToggleBtn: document.getElementById('themeToggleBtn'),
  themeIcon: document.getElementById('themeIcon'),
  themeLabel: document.getElementById('themeLabel'),
  toolchainStatusPill: document.getElementById('toolchainStatusPill'),
  toolchainStatusText: document.getElementById('toolchainStatusText'),
  sidebarToolchainMeta: document.getElementById('sidebarToolchainMeta'),
  navItems: document.querySelectorAll('.nav-item'),
  views: document.querySelectorAll('.view'),
  navErrorBadge: document.getElementById('navErrorBadge'),

  // Editor controls
  configNameInput: document.getElementById('configNameInput'),
  sampleSelect: document.getElementById('sampleSelect'),
  loadSampleBtn: document.getElementById('loadSampleBtn'),
  diskCapacitySelect: document.getElementById('diskCapacitySelect'),
  strictModeCheckbox: document.getElementById('strictModeCheckbox'),
  uploadFileInput: document.getElementById('uploadFileInput'),
  uploadYamlBtn: document.getElementById('uploadYamlBtn'),
  downloadYamlBtn: document.getElementById('downloadYamlBtn'),
  clearEditorBtn: document.getElementById('clearEditorBtn'),
  validateBtn: document.getElementById('validateBtn'),
  jumpToFullResultsBtn: document.getElementById('jumpToFullResultsBtn'),

  // Pipeline & diagnostics
  overviewPipelineStages: document.getElementById('overviewPipelineStages'),
  editorPipelineStages: document.getElementById('editorPipelineStages'),
  resultsPipelineStages: document.getElementById('resultsPipelineStages'),
  pipelineOverallBadge: document.getElementById('pipelineOverallBadge'),
  editorQuickDiagnostics: document.getElementById('editorQuickDiagnostics'),
  resultsExecutionMeta: document.getElementById('resultsExecutionMeta'),
  resultsErrorCountBadge: document.getElementById('resultsErrorCountBadge'),
  resultsWarningCountBadge: document.getElementById('resultsWarningCountBadge'),
  resultsErrorsList: document.getElementById('resultsErrorsList'),
  resultsWarningsList: document.getElementById('resultsWarningsList'),
  revalidateFromResultsBtn: document.getElementById('revalidateFromResultsBtn'),

  // Ignition
  ignitionTranslationStatus: document.getElementById('ignitionTranslationStatus'),
  ignitionOutputPre: document.getElementById('ignitionOutputPre'),
  copyIgnitionBtn: document.getElementById('copyIgnitionBtn'),
  downloadIgnitionBtn: document.getElementById('downloadIgnitionBtn'),

  // Disk Analyzer
  diskRefreshBtn: document.getElementById('diskRefreshBtn'),
  diskAnalyzerContainer: document.getElementById('diskAnalyzerContainer'),

  // Overview / History
  overviewGoEditorBtn: document.getElementById('overviewGoEditorBtn'),
  overviewRunTestsBtn: document.getElementById('overviewRunTestsBtn'),
  overviewViewHistoryBtn: document.getElementById('overviewViewHistoryBtn'),
  dashTotalValidated: document.getElementById('dashTotalValidated'),
  dashValidCount: document.getElementById('dashValidCount'),
  dashInvalidCount: document.getElementById('dashInvalidCount'),
  dashSemanticErrors: document.getElementById('dashSemanticErrors'),
  overviewRecentActivity: document.getElementById('overviewRecentActivity'),
  refreshHistoryBtn: document.getElementById('refreshHistoryBtn'),
  clearHistoryBtn: document.getElementById('clearHistoryBtn'),
  historyTbody: document.getElementById('historyTbody'),

  // Tests
  testCategoryFilter: document.getElementById('testCategoryFilter'),
  runAllTestsBtn: document.getElementById('runAllTestsBtn'),
  testTotalCount: document.getElementById('testTotalCount'),
  testPassedCount: document.getElementById('testPassedCount'),
  testCaughtByO3Count: document.getElementById('testCaughtByO3Count'),
  testFalseRejectRate: document.getElementById('testFalseRejectRate'),
  testLastRunMeta: document.getElementById('testLastRunMeta'),
  testResultsTbody: document.getElementById('testResultsTbody'),

  // Docs
  docsRulesCountBadge: document.getElementById('docsRulesCountBadge'),
  docsRulesTbody: document.getElementById('docsRulesTbody'),
};

const editor = new YamlCodeEditor({
  textarea: document.getElementById('yamlEditor'),
  gutter: document.getElementById('editorGutter'),
  highlightCode: document.getElementById('editorHighlightCode'),
  highlightPre: document.getElementById('editorHighlight'),
  statsEl: document.getElementById('editorStats'),
});

function applyTheme(theme) {
  state.theme = theme === 'light' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', state.theme);
  localStorage.setItem('preflight-theme', state.theme);
  els.themeIcon.innerHTML = state.theme === 'dark' ? '&#9788;' : '&#9790;';
  els.themeLabel.textContent = state.theme === 'dark' ? 'Light Mode' : 'Dark Mode';
}

function switchView(viewName) {
  els.navItems.forEach((btn) => btn.classList.toggle('active', btn.dataset.view === viewName));
  els.views.forEach((sec) => sec.classList.toggle('active', sec.id === `view-${viewName}`));
  els.sidebar.classList.remove('open');
}

function jumpToEditorLine(line) {
  switchView('editor');
  requestAnimationFrame(() => editor.scrollToLine(line));
}

async function fetchJson(url, options = {}) {
  const res = await fetch(url, options);
  const data = await res.json();
  if (!res.ok && !data?.pipeline) {
    throw new Error(data?.error || `Request failed (${res.status})`);
  }
  return data;
}

async function loadHealthAndDocs() {
  try {
    const health = await fetchJson('/api/health');
    const butane = health.toolchain?.butane;
    if (butane?.available) {
      els.toolchainStatusPill.className = 'status-pill status-ready';
      els.toolchainStatusText.textContent = `${butane.version} Ready`;
      els.sidebarToolchainMeta.textContent = `${butane.version} (pinned ${health.toolchain.releaseTag})`;
    } else {
      els.toolchainStatusPill.className = 'status-pill status-error';
      els.toolchainStatusText.textContent = 'Butane Binary Missing';
      els.sidebarToolchainMeta.textContent = 'Toolchain unavailable';
    }
  } catch {
    els.toolchainStatusPill.className = 'status-pill status-error';
    els.toolchainStatusText.textContent = 'API Disconnected';
  }

  try {
    const rulesResp = await fetchJson('/api/rules');
    els.docsRulesCountBadge.textContent = `${rulesResp.total} Rules`;
    els.docsRulesTbody.innerHTML = rulesResp.rules
      .map(
        (r) => `
          <tr>
            <td><code>${esc(r.id)}</code></td>
            <td><span class="badge badge-neutral">${esc(r.category)}</span></td>
            <td><span class="badge ${r.severity === 'warning' ? 'badge-warn' : 'badge-error'}">${esc(r.severity)}</span></td>
            <td>${esc(r.title)}</td>
          </tr>`
      )
      .join('');
  } catch {
    // non-fatal
  }
}

async function loadSamples() {
  const data = await fetchJson('/api/samples');
  state.samples = data.samples || [];
  els.sampleSelect.innerHTML = state.samples
    .map((s) => `<option value="${esc(s.id)}">${esc(s.name)}</option>`)
    .join('');

  if (state.samples[0]) {
    applySample(state.samples[0]);
  }
}

function applySample(sample) {
  if (!sample) return;
  editor.setValue(sample.yaml);
  els.configNameInput.value = `${sample.id}.bu`;
  els.diskCapacitySelect.value = sample.defaultCapacityMiB ? String(sample.defaultCapacityMiB) : '';
}

async function refreshHistory() {
  const history = await fetchJson('/api/history');
  renderDashboardHistory(history, {
    totalEl: els.dashTotalValidated,
    validEl: els.dashValidCount,
    invalidEl: els.dashInvalidCount,
    semanticEl: els.dashSemanticErrors,
    recentEl: els.overviewRecentActivity,
    historyTbody: els.historyTbody,
  });
}

function renderValidationOutcome(result) {
  state.lastResult = result;

  renderPipelineStages(els.overviewPipelineStages, result.pipeline);
  renderPipelineStages(els.editorPipelineStages, result.pipeline);
  renderPipelineStages(els.resultsPipelineStages, result.pipeline);

  const errors = result.errors || [];
  const warnings = result.warnings || [];
  editor.setMarkers(errors, warnings);

  // Badges
  if (result.success) {
    els.pipelineOverallBadge.className = 'badge badge-success';
    els.pipelineOverallBadge.textContent = 'Passed';
  } else {
    els.pipelineOverallBadge.className = 'badge badge-error';
    els.pipelineOverallBadge.textContent = 'Blocked';
  }

  if (errors.length > 0) {
    els.navErrorBadge.classList.remove('hidden');
    els.navErrorBadge.textContent = String(errors.length);
  } else {
    els.navErrorBadge.classList.add('hidden');
  }

  els.resultsErrorCountBadge.textContent = `${errors.length} Error${errors.length === 1 ? '' : 's'}`;
  els.resultsWarningCountBadge.textContent = `${warnings.length} Warning${warnings.length === 1 ? '' : 's'}`;

  const duration = result.metadata?.durationMs ?? 0;
  els.resultsExecutionMeta.textContent = `${result.configName || 'config.bu'} • ${duration} ms • Butane ${result.metadata?.butaneVersion || '2.28.0'}`;

  // Diagnostics
  const combinedQuick = [...errors, ...warnings];
  renderDiagnosticsList(
    els.editorQuickDiagnostics,
    combinedQuick,
    'All syntax, schema, and semantic checks passed without diagnostics.',
    jumpToEditorLine
  );
  renderDiagnosticsList(
    els.resultsErrorsList,
    errors,
    'Zero blocking errors detected.',
    jumpToEditorLine
  );
  renderDiagnosticsList(
    els.resultsWarningsList,
    warnings,
    'Zero warnings emitted.',
    jumpToEditorLine
  );

  // Disk Visualization
  renderDiskAnalyzer(els.diskAnalyzerContainer, result.diskLayouts || []);

  // Ignition Output (never shown if validation failed!)
  if (result.success && result.rawIgnitionJson) {
    const ignBadge = result.metadata?.ignitionValidated
      ? ' • Verified with ignition-validate'
      : '';
    els.ignitionTranslationStatus.textContent = `Translated to Ignition ${result.metadata?.ignitionSpecVersion || ''}${ignBadge}`;
    els.ignitionOutputPre.textContent = result.rawIgnitionJson;
    els.copyIgnitionBtn.disabled = false;
    els.downloadIgnitionBtn.disabled = false;
  } else {
    els.ignitionTranslationStatus.textContent =
      'Output blocked — resolve required validation errors before Ignition generation.';
    els.ignitionOutputPre.textContent =
      'No Ignition JSON generated because validation failed in stage: ' +
      (Object.entries(result.pipeline || {}).find(([, v]) => v === 'failed')?.[0] || 'unknown');
    els.copyIgnitionBtn.disabled = true;
    els.downloadIgnitionBtn.disabled = true;
  }
}

async function runValidation({ recordHistory = true } = {}) {
  const runningPipeline = {
    syntax: 'running',
    schema: 'pending',
    semantic: 'pending',
    transpilation: 'pending',
  };
  renderPipelineStages(els.editorPipelineStages, runningPipeline);
  els.pipelineOverallBadge.className = 'badge badge-accent';
  els.pipelineOverallBadge.textContent = 'Running';
  els.validateBtn.disabled = true;

  try {
    const capVal = els.diskCapacitySelect.value
      ? Number.parseInt(els.diskCapacitySelect.value, 10)
      : null;

    const result = await fetchJson('/api/validate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        configName: els.configNameInput.value || 'config.bu',
        yaml: editor.getValue(),
        recordHistory,
        options: {
          strict: els.strictModeCheckbox.checked,
          defaultDiskCapacityMiB: capVal,
        },
      }),
    });

    renderValidationOutcome(result);
    if (recordHistory) {
      await refreshHistory();
    }
  } catch (err) {
    renderValidationOutcome({
      success: false,
      pipeline: { syntax: 'failed', schema: 'skipped', semantic: 'skipped', transpilation: 'skipped' },
      errors: [
        {
          code: 'API-ERR',
          category: 'system',
          severity: 'error',
          line: 1,
          column: 1,
          message: err.message,
          reason: 'Backend validation request could not be completed.',
          suggestion: 'Ensure the Preflight backend server is running and input size is under 512 KB.',
        },
      ],
      warnings: [],
      ignition: null,
      diskLayouts: [],
    });
  } finally {
    els.validateBtn.disabled = false;
  }
}

async function loadTestFixturesPreview() {
  try {
    const manifest = await fetchJson('/api/tests/fixtures');
    const fixtures = manifest.fixtures || [];
    els.testTotalCount.textContent = String(fixtures.length);
    els.testResultsTbody.innerHTML = fixtures
      .map(
        (f) => `
          <tr>
            <td><strong>${esc(f.id)}</strong><div class="muted mono-sm">${esc(f.name)}</div></td>
            <td><span class="badge badge-neutral">${esc(f.category)}</span></td>
            <td><span class="badge ${f.expectedSuccess ? 'badge-success' : 'badge-error'}">${f.expectedSuccess ? 'pass' : 'fail'}</span></td>
            <td class="muted">—</td>
            <td class="muted">—</td>
            <td class="muted">Pending run</td>
            <td class="muted">${esc(f.description)}</td>
          </tr>`
      )
      .join('');
  } catch {
    // non-fatal
  }
}

async function runAllTests() {
  els.runAllTestsBtn.disabled = true;
  els.testLastRunMeta.textContent = 'Running live fixtures through Butane O2 and Semantic O3...';
  try {
    const category = els.testCategoryFilter.value || null;
    const report = await fetchJson('/api/tests/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ category }),
    });
    renderTestSuiteReport(report, {
      totalEl: els.testTotalCount,
      passedEl: els.testPassedCount,
      caughtO3El: els.testCaughtByO3Count,
      falseRejectEl: els.testFalseRejectRate,
      metaEl: els.testLastRunMeta,
      tbody: els.testResultsTbody,
    });
  } finally {
    els.runAllTestsBtn.disabled = false;
  }
}

function bindEvents() {
  els.mobileMenuBtn.addEventListener('click', () => {
    els.sidebar.classList.toggle('open');
  });

  els.themeToggleBtn.addEventListener('click', () => {
    applyTheme(state.theme === 'dark' ? 'light' : 'dark');
  });

  els.navItems.forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  });

  els.overviewGoEditorBtn.addEventListener('click', () => switchView('editor'));
  els.overviewViewHistoryBtn.addEventListener('click', () => switchView('history'));
  els.overviewRunTestsBtn.addEventListener('click', async () => {
    switchView('tests');
    await runAllTests();
  });

  els.loadSampleBtn.addEventListener('click', () => {
    const found = state.samples.find((s) => s.id === els.sampleSelect.value);
    applySample(found);
  });

  els.clearEditorBtn.addEventListener('click', () => {
    editor.setValue('');
    els.configNameInput.value = 'untitled.bu';
  });

  els.uploadYamlBtn.addEventListener('click', () => els.uploadFileInput.click());
  els.uploadFileInput.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const uploaded = await fetchJson('/api/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filename: file.name, content: text }),
      });
      editor.setValue(uploaded.content);
      els.configNameInput.value = uploaded.filename;
    } catch (err) {
      alert(`Upload rejected: ${err.message}`);
    } finally {
      els.uploadFileInput.value = '';
    }
  });

  els.downloadYamlBtn.addEventListener('click', () => {
    const blob = new Blob([editor.getValue()], { type: 'text/yaml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = els.configNameInput.value || 'config.bu';
    a.click();
    URL.revokeObjectURL(url);
  });

  els.validateBtn.addEventListener('click', () => runValidation({ recordHistory: true }));
  els.revalidateFromResultsBtn.addEventListener('click', () => runValidation({ recordHistory: true }));
  els.diskRefreshBtn.addEventListener('click', () => runValidation({ recordHistory: false }));
  els.jumpToFullResultsBtn.addEventListener('click', () => switchView('results'));

  els.copyIgnitionBtn.addEventListener('click', async () => {
    if (!state.lastResult?.rawIgnitionJson) return;
    await navigator.clipboard.writeText(state.lastResult.rawIgnitionJson);
    els.copyIgnitionBtn.textContent = 'Copied!';
    setTimeout(() => {
      els.copyIgnitionBtn.textContent = 'Copy JSON';
    }, 1500);
  });

  els.downloadIgnitionBtn.addEventListener('click', () => {
    if (!state.lastResult?.rawIgnitionJson) return;
    const base = (els.configNameInput.value || 'config').replace(/\.(bu|ya?ml|txt)$/i, '');
    const blob = new Blob([state.lastResult.rawIgnitionJson], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${base}.ign`;
    a.click();
    URL.revokeObjectURL(url);
  });

  els.runAllTestsBtn.addEventListener('click', runAllTests);
  els.refreshHistoryBtn.addEventListener('click', refreshHistory);
  els.clearHistoryBtn.addEventListener('click', async () => {
    await fetch('/api/history', { method: 'DELETE' });
    await refreshHistory();
  });
}

async function init() {
  applyTheme(state.theme);
  renderPipelineStages(els.overviewPipelineStages, null);
  renderPipelineStages(els.editorPipelineStages, null);
  renderPipelineStages(els.resultsPipelineStages, null);
  bindEvents();
  await Promise.all([loadHealthAndDocs(), loadSamples(), refreshHistory(), loadTestFixturesPreview()]);
}

init();
