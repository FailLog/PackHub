let coordinateText = '';
let toolView = 'list';

function toolsPage() {
  if (toolView === 'coordinate') return coordinatePage();
  return `<section class="tools-home"><h1>小工具</h1><div class="tools-grid"><button class="tool-card" data-act="coordinate-open"><span class="tool-card-top"><span class="coordinate-icon" aria-hidden="true">${coordinateIcon()}</span><span class="tool-arrow" aria-hidden="true">↗</span></span><strong>坐标转换</strong><span class="tool-description">粘贴多组坐标，生成并复制角色位置指令。</span><small>批量输入 · 逐条编辑</small></button></div></section>`;
}

function coordinateIcon() {
  return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0Z"/><circle cx="12" cy="10" r="2.5"/></svg>';
}

function coordinatePage() {
  const result = window.coordinateConverter.parseCoordinateInput(coordinateText);
  return `<section class="coordinate-page"><button class="coordinate-back" data-act="coordinate-back">←&nbsp; 全部工具</button><div class="coordinate-heading"><div class="coordinate-title"><span class="coordinate-icon" aria-hidden="true">${coordinateIcon()}</span><strong>坐标转换</strong><span id="coordinate-count">${result.rows.length} 组</span></div><div class="coordinate-actions"><button class="btn coordinate-clear" data-act="coordinate-clear" ${coordinateText ? '' : 'disabled'}>×&nbsp; 清空</button><button class="btn" data-act="coordinate-focus">▣&nbsp; 批量输入</button><button class="btn primary" data-act="coordinate-copy-all" ${result.entries.length ? '' : 'disabled'}>▢&nbsp; 复制全部</button></div></div><div class="coordinate-input-box"><textarea id="coordinate-input" spellcheck="false" aria-label="批量输入坐标" placeholder="X=31306 Y=-49534 Z=2371&#10;X=36250 Y=-41860 Z=-702&#10;X=35250 Y=-44039 Z=-79">${esc(coordinateText)}</textarea><div class="coordinate-hint">每行一组 · 支持直接粘贴表格；同一行也可输入多组 XYZ 坐标</div></div><div id="coordinate-errors" aria-live="polite">${coordinateErrors(result)}</div><div id="coordinate-results" class="coordinate-results">${coordinateResults(result)}</div></section>`;
}

function coordinateErrors(result) {
  return result.errors.length ? `<div class="coordinate-error-summary"><span>⚠&nbsp; ${result.errors.length} 组需修改</span><button data-act="coordinate-first-error">定位首项</button></div>` : '';
}

function coordinateResults(result) {
  return result.rows.map((row) => {
    if (row.error) return `<div class="coordinate-result invalid"><div class="coordinate-source"><div class="coordinate-result-meta"><span>第 ${row.line} 行</span><span>⚠&nbsp; 格式有误</span></div><textarea class="coordinate-row-input" data-coordinate-line="${row.line}" aria-label="修改第 ${row.line} 行坐标" spellcheck="false">${esc(row.source)}</textarea><small>请检查 X、Y、Z 是否完整且为有效数值</small></div><div class="coordinate-command pending"><div class="coordinate-result-meta"><span>第 ${row.line} 行</span><span>待修正</span></div><p>修正左侧坐标后自动生成指令</p></div></div>`;
    const index = result.entries.indexOf(row);
    return `<div class="coordinate-result"><div class="coordinate-source"><div class="coordinate-result-meta"><span>第 ${row.line} 行 · 第 ${row.index} 组</span><span>原始坐标</span></div><code>${esc(row.source)}</code></div><button type="button" class="coordinate-command" data-act="coordinate-copy" data-index="${index}" aria-label="复制第 ${row.line} 行第 ${row.index} 组指令" title="点击卡片复制指令"><div class="coordinate-result-meta"><span>生成指令</span><span class="coordinate-copy-cue">点击卡片复制 ↗</span></div><code>${esc(row.command)}</code></button></div>`;
  }).join('');
}

function updateCoordinateResults() {
  const result = window.coordinateConverter.parseCoordinateInput(coordinateText);
  const count = document.getElementById('coordinate-count');
  if (!count) return;
  count.textContent = `${result.rows.length} 组`;
  document.getElementById('coordinate-results').innerHTML = coordinateResults(result);
  document.getElementById('coordinate-errors').innerHTML = coordinateErrors(result);
  document.querySelector('[data-act="coordinate-copy-all"]').toggleAttribute('disabled', !result.entries.length);
  document.querySelector('[data-act="coordinate-clear"]').toggleAttribute('disabled', !coordinateText);
}

function editCoordinateRow(input) {
  const line = Number(input.dataset.coordinateLine);
  const start = input.selectionStart, end = input.selectionEnd;
  const lines = coordinateText.split(/\r\n|\n|\r/);
  lines[line - 1] = input.value.replace(/[\r\n]+/g, ' ');
  coordinateText = lines.join('\n');
  document.getElementById('coordinate-input').value = coordinateText;
  updateCoordinateResults();
  const editor = document.querySelector(`.coordinate-row-input[data-coordinate-line="${line}"]`);
  if (editor) { editor.focus({ preventScroll: true }); editor.setSelectionRange(Math.min(start, editor.value.length), Math.min(end, editor.value.length)); }
}
