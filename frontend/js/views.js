const STAGE_LABELS = [
  { key: 'syntax', title: '1. YAML Syntax Validation', sub: 'AST parse & source-location map' },
  { key: 'schema', title: '2. Butane Schema Validation (O2)', sub: 'Pinned Butane CLI --strict' },
  { key: 'semantic', title: '3. Semantic Feasibility (O3)', sub: '18 independent domain rules' },
  { key: 'transpilation', title: '4. Butane-to-Ignition Output', sub: 'Verified Ignition JSON generation' },
];

export function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function statusBadge(status) {
  const map = {
    pending: ['Pending', 'badge-neutral'],
    running: ['Running', 'badge-accent'],
    passed: ['Passed', 'badge-success'],
    failed: ['Failed', 'badge-error'],
    skipped: ['Skipped', 'badge-neutral'],
  };
  const [label, cls] = map[status] || ['Pending', 'badge-neutral'];
  return `<span class="badge ${cls}">${label}</span>`;
}

export function renderPipelineStages(container, pipeline) {
  const p = pipeline || {
    syntax: 'pending',
    schema: 'pending',
    semantic: 'pending',
    transpilation: 'pending',
  };
  container.innerHTML = STAGE_LABELS.map(
    (st) => `
      <div class="pipeline-stage">
        <div>
          <div class="stage-title">${esc(st.title)}</div>
          <div class="stage-sub">${esc(st.sub)}</div>
        </div>
        ${statusBadge(p[st.key])}
      </div>`
  ).join('');
}

export function renderDiagnosticsList(container, items, emptyMessage, onJumpLine) {
  if (!Array.isArray(items) || items.length === 0) {
    container.innerHTML = `<p class="muted">${esc(emptyMessage)}</p>`;
    return;
  }

  container.innerHTML = items
    .map(
      (item) => `
        <div class="diag-card severity-${esc(item.severity || 'error')}">
          <div class="diag-top">
            <div class="diag-meta">
              <span class="badge ${item.severity === 'warning' ? 'badge-warn' : 'badge-error'}">${esc(item.code)}</span>
              <span class="badge badge-neutral">${esc(item.category || 'general')}</span>
              <span class="badge badge-neutral">${esc(item.severity || 'error')}</span>
            </div>
            <button class="line-jump-btn" data-line="${Number(item.line) || 1}" type="button">
              Line ${Number(item.line) || 1}:${Number(item.column) || 1}
            </button>
          </div>
          <div class="diag-msg">${esc(item.message)}</div>
          <div class="diag-detail"><strong>Why invalid:</strong> ${esc(item.reason || 'Violates configuration feasibility rules.')}</div>
          <div class="diag-detail"><strong>Suggested fix:</strong> ${esc(item.suggestion || 'Review configuration at the reported line.')}</div>
        </div>`
    )
    .join('');

  if (onJumpLine) {
    container.querySelectorAll('.line-jump-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        onJumpLine(Number(btn.dataset.line) || 1);
      });
    });
  }
}

export function renderDashboardHistory(historyData, elements) {
  const summary = historyData?.summary || {
    totalValidated: 0,
    validCount: 0,
    invalidCount: 0,
    semanticErrorsDetected: 0,
  };
  const records = historyData?.records || [];

  elements.totalEl.textContent = String(summary.totalValidated);
  elements.validEl.textContent = String(summary.validCount);
  elements.invalidEl.textContent = String(summary.invalidCount);
  elements.semanticEl.textContent = String(summary.semanticErrorsDetected);

  if (records.length === 0) {
    elements.recentEl.innerHTML =
      '<p class="muted">No configurations validated yet. Validate a sample in the Configuration Editor to populate live telemetry.</p>';
  } else {
    elements.recentEl.innerHTML = records
      .slice(0, 5)
      .map(
        (rec) => `
          <div class="activity-row">
            <div>
              <div><strong>${esc(rec.configName)}</strong></div>
              <div class="muted mono-sm">${new Date(rec.timestamp).toLocaleString()}</div>
            </div>
            <div class="inline-row">
              <span class="badge ${rec.success ? 'badge-success' : 'badge-error'}">${rec.success ? 'Passed' : 'Failed'}</span>
              <span class="mono-sm muted">${rec.errorCount}E / ${rec.warningCount}W</span>
            </div>
          </div>`
      )
      .join('');
  }

  if (records.length === 0) {
    elements.historyTbody.innerHTML =
      '<tr><td colspan="7" class="muted">Validation history is empty.</td></tr>';
  } else {
    elements.historyTbody.innerHTML = records
      .map(
        (rec) => `
          <tr>
            <td><strong>${esc(rec.configName)}</strong></td>
            <td class="mono-sm">${esc(new Date(rec.timestamp).toLocaleString())}</td>
            <td><span class="badge ${rec.success ? 'badge-success' : 'badge-error'}">${rec.success ? 'Valid' : 'Invalid'}</span></td>
            <td><code>${esc(rec.failedStage || 'none')}</code></td>
            <td>${rec.errorCount}</td>
            <td>${rec.warningCount}</td>
            <td class="mono-sm">${rec.ruleIds?.length ? rec.ruleIds.map((r) => `<code>${esc(r)}</code>`).join(' ') : '—'}</td>
          </tr>`
      )
      .join('');
  }
}

export function renderTestSuiteReport(report, elements) {
  if (!report) return;
  const { summary, measuredKpis, results } = report;

  elements.totalEl.textContent = String(summary.total);
  elements.passedEl.textContent = `${summary.passed}/${summary.total}`;
  elements.caughtO3El.textContent = String(measuredKpis.kpi2SemanticErrorsCaughtBeyondO2);
  elements.falseRejectEl.textContent = `${measuredKpis.kpi3FalseRejectionRatePercent}%`;
  elements.metaEl.textContent = `Executed ${new Date(report.executedAt).toLocaleTimeString()} • Pass Rate ${summary.passRatePercent}%`;

  elements.tbody.innerHTML = results
    .map(
      (r) => `
        <tr>
          <td><strong>${esc(r.id)}</strong><div class="muted mono-sm">${esc(r.name)}</div></td>
          <td><span class="badge badge-neutral">${esc(r.category)}</span></td>
          <td><span class="badge ${r.expectedOutcome === 'pass' ? 'badge-success' : 'badge-error'}">${esc(r.expectedOutcome)}</span></td>
          <td><span class="badge ${r.o2OnlyOutcome === 'pass' ? 'badge-success' : 'badge-error'}">${esc(r.o2OnlyOutcome)}</span></td>
          <td><span class="badge ${r.actualOutcome === 'pass' ? 'badge-success' : 'badge-error'}">${esc(r.actualOutcome)}</span></td>
          <td><span class="badge ${r.passed ? 'badge-success' : 'badge-error'}">${r.passed ? 'PASS' : 'FAIL'}</span></td>
          <td class="mono-sm">${r.diagnostics.length ? esc(r.diagnostics[0]) : 'Clean pass'}</td>
        </tr>`
    )
    .join('');
}
