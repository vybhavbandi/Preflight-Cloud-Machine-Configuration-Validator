/**
 * Lightweight line-numbered + YAML syntax-highlighted editor controller.
 */
function escapeHtml(str) {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function highlightYamlLine(line) {
  if (/^\s*#/.test(line)) {
    return `<span class="tok-comment">${escapeHtml(line)}</span>`;
  }

  // Match optional list dash + key + colon + value
  const kvMatch = line.match(/^(\s*(?:-\s+)?)([A-Za-z0-9_.-]+)(\s*:\s*)(.*)$/);
  if (kvMatch) {
    const [, prefix, key, colon, rest] = kvMatch;
    let highlightedRest = escapeHtml(rest);

    if (/^(true|false|null|~)$/i.test(rest.trim())) {
      highlightedRest = `<span class="tok-bool">${escapeHtml(rest)}</span>`;
    } else if (/^-?\d+(\.\d+)?$/.test(rest.trim()) || /^0[0-7]{3,4}$/.test(rest.trim())) {
      highlightedRest = `<span class="tok-num">${escapeHtml(rest)}</span>`;
    } else if (rest.trim().length > 0 && !rest.trim().startsWith('|') && !rest.trim().startsWith('>')) {
      highlightedRest = `<span class="tok-string">${escapeHtml(rest)}</span>`;
    }
    return `${escapeHtml(prefix)}<span class="tok-key">${escapeHtml(key)}</span>${escapeHtml(colon)}${highlightedRest}`;
  }

  return escapeHtml(line);
}

export class YamlCodeEditor {
  constructor({ textarea, gutter, highlightCode, highlightPre, statsEl }) {
    this.textarea = textarea;
    this.gutter = gutter;
    this.highlightCode = highlightCode;
    this.highlightPre = highlightPre;
    this.statsEl = statsEl;
    this.errorLines = new Set();
    this.warningLines = new Set();

    this.bindEvents();
    this.render();
  }

  bindEvents() {
    this.textarea.addEventListener('input', () => this.render());
    this.textarea.addEventListener('scroll', () => this.syncScroll());
    this.textarea.addEventListener('keydown', (e) => {
      if (e.key === 'Tab') {
        e.preventDefault();
        const start = this.textarea.selectionStart;
        const end = this.textarea.selectionEnd;
        const val = this.textarea.value;
        this.textarea.value = `${val.slice(0, start)}  ${val.slice(end)}`;
        this.textarea.selectionStart = this.textarea.selectionEnd = start + 2;
        this.render();
      }
    });
  }

  setValue(text) {
    this.textarea.value = text ?? '';
    this.clearMarkers();
    this.render();
  }

  getValue() {
    return this.textarea.value;
  }

  setMarkers(errors = [], warnings = []) {
    this.errorLines = new Set(errors.map((e) => Number(e.line)).filter((n) => n > 0));
    this.warningLines = new Set(warnings.map((w) => Number(w.line)).filter((n) => n > 0));
    this.renderGutter();
  }

  clearMarkers() {
    this.errorLines.clear();
    this.warningLines.clear();
    this.renderGutter();
  }

  scrollToLine(lineNumber) {
    const line = Math.max(1, Number(lineNumber) || 1);
    const lineHeight = 20;
    const targetTop = Math.max(0, (line - 4) * lineHeight);
    this.textarea.scrollTop = targetTop;
    this.syncScroll();

    const lines = this.textarea.value.split('\n');
    let offset = 0;
    for (let i = 0; i < Math.min(line - 1, lines.length); i += 1) {
      offset += lines[i].length + 1;
    }
    this.textarea.focus();
    this.textarea.setSelectionRange(offset, offset + (lines[line - 1]?.length || 0));
  }

  syncScroll() {
    this.highlightPre.scrollTop = this.textarea.scrollTop;
    this.highlightPre.scrollLeft = this.textarea.scrollLeft;
    this.gutter.scrollTop = this.textarea.scrollTop;
  }

  renderGutter() {
    const lines = this.textarea.value.split('\n');
    const htmlParts = [];
    for (let i = 1; i <= lines.length; i += 1) {
      const cls = this.errorLines.has(i)
        ? 'gutter-line has-error'
        : this.warningLines.has(i)
        ? 'gutter-line has-warning'
        : 'gutter-line';
      htmlParts.push(`<div class="${cls}">${i}</div>`);
    }
    this.gutter.innerHTML = htmlParts.join('');
    this.gutter.scrollTop = this.textarea.scrollTop;
  }

  render() {
    const text = this.textarea.value;
    const lines = text.split('\n');
    const highlighted = lines.map(highlightYamlLine).join('\n') + (text.endsWith('\n') ? ' ' : '');
    this.highlightCode.innerHTML = highlighted;
    this.renderGutter();
    this.syncScroll();

    const byteCount = new TextEncoder().encode(text).length;
    if (this.statsEl) {
      this.statsEl.textContent = `${lines.length} lines • ${byteCount.toLocaleString()} bytes`;
    }
  }
}
