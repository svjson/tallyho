type MetricKind = 'time' | 'count' | 'ratio' | 'bytes' | 'other';

interface BenchmarkEntry {
  benchmark: string;
  category?: string;
  averages: Record<string, number>;
  primaryMetric: string;
  avg: number;
}

interface SnapshotData {
  index: number;
  description: string;
  gitHash?: string;
  dirName: string;
  label: string;
  benchmarks: BenchmarkEntry[];
}

interface MetricDefinition {
  key: string;
  label: string;
  group: string;
  kind: MetricKind;
  categories: string[];
}

interface TallyhoProjectConfig {
  name?: string;
  description?: string;
}

interface TallyhoUiConfig {
  defaultView?: 'summary' | 'all' | 'single';
  defaultGroups?: string[];
  defaultMetrics?: string[];
}

interface BenchmarkDataSet {
  sourcePath: string;
  project?: TallyhoProjectConfig;
  ui?: TallyhoUiConfig;
  snapshots: SnapshotData[];
  benchmarks: string[];
  categories: string[];
  metrics: MetricDefinition[];
}

interface Series {
  label: string;
  csvField: string;
  values: Array<number | null>;
  color: string;
  kind: MetricKind;
  dashed?: boolean;
  opacity?: number;
}

interface ChartModel {
  series: Series[];
  title: string;
  unitLabel: string;
  logScale: boolean;
  summary: boolean;
  scaleFromLog?: boolean;
  scaleToLog?: boolean;
  scaleProgress?: number;
}

interface YDomain {
  min: number;
  max: number;
  linearMin: number;
  linearMax: number;
  logMin: number;
  logMax: number;
  hasZero: boolean;
  minPositive: number | null;
  allNonNegative: boolean;
}

interface Combo {
  name: string;
  category?: string;
  benchmark: string;
  overlays: string[];
  metrics: string[];
}

const STORE_UI = 'tallyho-ui';
const STORE_COMBOS = 'tallyho-combos';

const viewSelect = mustGet<HTMLSelectElement>('view-select');
const categoryField = mustGet<HTMLLabelElement>('category-field');
const categorySelect = mustGet<HTMLSelectElement>('category-select');
const benchmarkSelect = mustGet<HTMLSelectElement>('benchmark-select');
const logScaleInput = mustGet<HTMLInputElement>('log-scale');
const rangeModeInput = mustGet<HTMLInputElement>('range-mode');
const copyRangeButton = mustGet<HTMLButtonElement>('copy-range');
const saveComboButton = mustGet<HTMLButtonElement>('save-combo');
const metricGroups = mustGet<HTMLDivElement>('metric-groups');
const metricList = mustGet<HTMLDivElement>('metric-list');
const overlayDetails = mustGet<HTMLDetailsElement>('overlay-details');
const overlayList = mustGet<HTMLDivElement>('overlay-list');
const overlayCount = mustGet<HTMLSpanElement>('overlay-count');
const footerInfo = mustGet<HTMLSpanElement>('footer-info');
const rangeInfo = mustGet<HTMLSpanElement>('range-info');
const statusEl = mustGet<HTMLDivElement>('status');
const canvas = mustGet<HTMLCanvasElement>('chart');
const filtersEl = document.querySelector<HTMLElement>('.filters');
const maybeContext = canvas.getContext('2d');
if (!maybeContext) throw new Error('Canvas is unavailable');
const ctx: CanvasRenderingContext2D = maybeContext;

let data: BenchmarkDataSet | null = null;
let activeGroups = new Set<string>();
let activeMetrics = new Set<string>();
let overlays = new Set<string>();
let combos: Combo[] = loadJSON<Combo[]>(STORE_COMBOS, []);
let chartModel: ChartModel | null = null;
let animationFrame: number | null = null;
let plotArea = { left: 70, top: 36, right: 40, bottom: 92, width: 1, height: 1 };
let hoverIndex: number | null = null;
let hoverSeries: number | null = null;
let rangeStart: number | null = null;
let rangeEnd: number | null = null;
let draggingRange = false;

void init();

async function init(): Promise<void> {
  try {
    const response = await fetch('/api/benchmarks');
    if (!response.ok) throw new Error(await response.text());
    data = await response.json() as BenchmarkDataSet;
    data.categories ??= [];
    data.metrics.forEach(metric => { metric.categories ??= []; });
    if (data.snapshots.length === 0) throw new Error('No snapshots found');

    buildStaticControls();
    restoreUIState();
    bindEvents();
    statusEl.style.display = 'none';
    canvas.style.display = 'block';
    render();
  } catch (error) {
    statusEl.textContent = error instanceof Error ? error.message : String(error);
  }
}

function buildStaticControls(): void {
  if (!data) return;

  viewSelect.innerHTML = '';
  addOption(viewSelect, 'summary', 'Summary: normalized average');
  addOption(viewSelect, 'all', 'All benchmarks');
  addOption(viewSelect, 'single', 'Single benchmark');
  combos.forEach((combo, index) => addOption(viewSelect, `combo:${index}`, `Saved: ${combo.name}`));

  categorySelect.innerHTML = '';
  addOption(categorySelect, 'all', 'All');
  data.categories.forEach(category => addOption(categorySelect, category, niceName(category)));
  categoryField.style.display = data.categories.length ? 'flex' : 'none';
  rebuildBenchmarkOptions();

  const groups = unique(data.metrics.map(metric => metric.group));
  activeGroups = new Set([...activeGroups].filter(group => groups.includes(group)));
  if (activeGroups.size === 0 && groups.length > 0) {
    activeGroups.add(groups.includes('Time') ? 'Time' : groups[0]);
  }

  metricGroups.innerHTML = '';
  const allButton = document.createElement('button');
  allButton.type = 'button';
  allButton.className = 'segment';
  allButton.dataset.group = 'all';
  allButton.textContent = 'All';
  metricGroups.appendChild(allButton);

  groups.forEach(group => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'segment';
    button.dataset.group = group;
    button.textContent = group;
    metricGroups.appendChild(button);
  });

  rebuildMetricList();
  rebuildOverlayList();
}

function rebuildBenchmarkOptions(): void {
  if (!data) return;
  const previous = benchmarkSelect.value;
  const benchmarks = filteredBenchmarks();
  benchmarkSelect.innerHTML = '';
  benchmarks.forEach(name => addOption(benchmarkSelect, name, niceName(name)));
  benchmarkSelect.value = benchmarks.includes(previous) ? previous : benchmarks[0] ?? '';
}

function bindEvents(): void {
  viewSelect.addEventListener('change', () => {
    const combo = selectedCombo();
    if (combo) {
      if (combo.category && Array.from(categorySelect.options).some(option => option.value === combo.category)) {
        categorySelect.value = combo.category;
        rebuildBenchmarkOptions();
      }
      benchmarkSelect.value = combo.benchmark;
      overlays = new Set(combo.overlays.filter(name => data?.benchmarks.includes(name)));
      activeMetrics = new Set(combo.metrics.filter(key => data?.metrics.some(metric => metric.key === key)));
      activeGroups = new Set(data?.metrics
        .filter(metric => activeMetrics.has(metric.key))
        .map(metric => metric.group));
    } else if (viewSelect.value !== 'single') {
      overlays.clear();
    }
    clearRange();
    rebuildMetricList();
    rebuildOverlayList();
    saveUIState();
    render();
  });

  categorySelect.addEventListener('change', () => {
    overlays.clear();
    rebuildBenchmarkOptions();
    ensureMetricSelection();
    clearRange();
    rebuildMetricList();
    rebuildOverlayList();
    saveUIState();
    render();
  });

  benchmarkSelect.addEventListener('change', () => {
    overlays.delete(benchmarkSelect.value);
    clearRange();
    rebuildOverlayList();
    saveUIState();
    render();
  });

  metricGroups.addEventListener('click', event => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>('.segment');
    if (!button?.dataset.group) return;

    if (button.dataset.group === 'all') {
      const allGroups = availableMetricGroups();
      const allActive = allGroups.every(group => activeGroups.has(group));
      activeGroups = new Set(allActive ? ['Time'].filter(group => allGroups.includes(group)) : allGroups);
      if (activeGroups.size === 0 && allGroups.length > 0) activeGroups.add(allGroups[0]);
    } else if (activeGroups.has(button.dataset.group) && activeGroups.size > 1) {
      activeGroups.delete(button.dataset.group);
    } else {
      activeGroups.add(button.dataset.group);
    }

    ensureMetricSelection();
    rebuildMetricList();
    saveUIState();
    render();
  });

  metricList.addEventListener('click', event => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>('.chip');
    if (!button?.dataset.metric) return;
    const key = button.dataset.metric;
    if (activeMetrics.has(key) && activeMetrics.size > 1) activeMetrics.delete(key);
    else activeMetrics.add(key);
    rebuildMetricList();
    saveUIState();
    render();
  });

  overlayList.addEventListener('change', event => {
    const input = event.target as HTMLInputElement;
    if (input.type !== 'checkbox') return;
    if (input.checked) overlays.add(input.value);
    else overlays.delete(input.value);
    overlayCount.textContent = String(overlays.size);
    saveUIState();
    render();
  });

  logScaleInput.addEventListener('change', () => {
    saveUIState();
    render();
  });

  rangeModeInput.addEventListener('change', () => {
    canvas.classList.toggle('range', rangeModeInput.checked);
    clearRange();
    render();
  });

  copyRangeButton.addEventListener('click', copyRangeCSV);

  saveComboButton.addEventListener('click', () => {
    if (viewSelect.value !== 'single' && !selectedCombo()) return;
    const name = window.prompt('Save combo as:', '');
    if (!name?.trim()) return;
    combos.push({
      name: name.trim(),
      category: categorySelect.value,
      benchmark: benchmarkSelect.value,
      overlays: [...overlays],
      metrics: [...activeMetrics],
    });
    localStorage.setItem(STORE_COMBOS, JSON.stringify(combos));
    buildStaticControls();
    viewSelect.value = `combo:${combos.length - 1}`;
    saveUIState();
    render();
  });

  canvas.addEventListener('mousemove', event => {
    const point = eventPoint(event);
    updateHover(point.x, point.y);
    if (draggingRange) {
      rangeEnd = indexForX(point.x);
      updateRangeUI();
    }
    draw();
  });

  canvas.addEventListener('mouseleave', () => {
    hoverIndex = null;
    hoverSeries = null;
    draw();
  });

  canvas.addEventListener('mousedown', event => {
    if (!rangeModeInput.checked) return;
    const point = eventPoint(event);
    draggingRange = true;
    rangeStart = indexForX(point.x);
    rangeEnd = rangeStart;
    updateRangeUI();
    draw();
  });

  window.addEventListener('mouseup', () => {
    if (!draggingRange) return;
    draggingRange = false;
    if (rangeStart !== null && rangeEnd !== null && rangeStart > rangeEnd) {
      [rangeStart, rangeEnd] = [rangeEnd, rangeStart];
    }
    updateRangeUI();
    draw();
  });

  window.addEventListener('resize', draw);
}

function render(): void {
  if (!data) return;
  ensureMetricSelection();

  benchmarkSelect.disabled = viewSelect.value === 'summary' || viewSelect.value === 'all';
  if (filtersEl) filtersEl.style.display = isSingleView() ? 'flex' : 'none';
  metricGroups.style.display = isSingleView() ? 'flex' : 'none';
  metricList.style.display = isSingleView() ? 'flex' : 'none';
  overlayDetails.style.display = isSingleView() ? 'block' : 'none';
  saveComboButton.disabled = !isSingleView();

  const nextModel = buildChartModel();
  footerInfo.textContent = `${data.snapshots.length} snapshots, ${filteredBenchmarks().length} benchmarks, ${nextModel.series.length} series`;
  updateSegmentState();
  transitionTo(nextModel);
}

function transitionTo(nextModel: ChartModel): void {
  if (!chartModel || prefersReducedMotion()) {
    stopTransition();
    chartModel = nextModel;
    draw();
    return;
  }

  const fromModel = cloneChartModel(chartModel);
  const start = performance.now();
  const duration = 380;
  stopTransition();

  const step = (now: number) => {
    const progress = clamp((now - start) / duration, 0, 1);
    chartModel = interpolateChartModels(fromModel, nextModel, easeOutCubic(progress));
    draw();

    if (progress < 1) {
      animationFrame = window.requestAnimationFrame(step);
    } else {
      animationFrame = null;
      chartModel = nextModel;
      draw();
    }
  };

  animationFrame = window.requestAnimationFrame(step);
}

function stopTransition(): void {
  if (animationFrame !== null) {
    window.cancelAnimationFrame(animationFrame);
    animationFrame = null;
  }
}

function interpolateChartModels(fromModel: ChartModel, toModel: ChartModel, progress: number): ChartModel {
  return {
    ...toModel,
    scaleFromLog: fromModel.logScale,
    scaleToLog: toModel.logScale,
    scaleProgress: progress,
    series: toModel.series.map((toSeries, seriesIndex) => {
      const fromSeries = fromModel.series.find(series => series.csvField === toSeries.csvField)
        ?? fromModel.series[seriesIndex];

      if (!fromSeries) {
        return { ...toSeries, values: [...toSeries.values], opacity: progress };
      }

      return {
        ...toSeries,
        values: toSeries.values.map((toValue, valueIndex) => {
          const fromValue = fromSeries.values[valueIndex];
          if (fromValue === null && toValue === null) return null;
          if (fromValue === null || fromValue === undefined) return toValue;
          if (toValue === null || toValue === undefined) return null;
          return fromValue + (toValue - fromValue) * progress;
        }),
        opacity: 1,
      };
    }),
  };
}

function cloneChartModel(model: ChartModel): ChartModel {
  return {
    ...model,
    series: model.series.map(series => ({
      ...series,
      values: [...series.values],
    })),
  };
}

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

function prefersReducedMotion(): boolean {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
}

function buildChartModel(): ChartModel {
  if (!data) throw new Error('Data is not loaded');

  if (viewSelect.value === 'summary') {
    return {
      title: 'Normalized average across benchmarks',
      unitLabel: '% of first appearance',
      summary: true,
      logScale: false,
      series: [buildSummarySeries()],
    };
  }

  if (viewSelect.value === 'all') {
    return {
      title: categorySelect.value === 'all' ? 'All benchmarks' : `${niceName(categorySelect.value)} benchmarks`,
      unitLabel: 'Primary metric',
      summary: false,
      logScale: logScaleInput.checked,
      series: filteredBenchmarks().map((benchmark, index) => {
        const values = data!.snapshots.map(snapshot => {
          const entry = findBenchmark(snapshot, benchmark);
          return entry ? entry.avg : null;
        });
        return {
          label: niceName(benchmark),
          csvField: benchmark,
          values,
          color: colorAt(index),
          kind: 'time' as MetricKind,
        };
      }),
    };
  }

  const names = [benchmarkSelect.value, ...[...overlays].filter(name => name !== benchmarkSelect.value)];
  const metrics = selectedMetrics();
  const series: Series[] = [];

  names.forEach((benchmark, benchmarkIndex) => {
    metrics.forEach((metricKey, metricIndex) => {
      const metric = data!.metrics.find(item => item.key === metricKey);
      const values = data!.snapshots.map(snapshot => {
        const entry = findBenchmark(snapshot, benchmark);
        const value = entry?.averages[metricKey];
        return Number.isFinite(value) ? value! : null;
      });
      if (values.every(value => value === null)) return;
      const label = names.length > 1
        ? `${shortName(benchmark)} / ${metric?.label ?? metricKey}`
        : metric?.label ?? metricKey;
      series.push({
        label,
        csvField: names.length > 1 ? `${benchmark}/${metricKey}` : metricKey,
        values,
        color: colorAt(benchmarkIndex * 13 + metricIndex),
        kind: metric?.kind ?? 'other',
        dashed: metric?.kind !== 'time',
      });
    });
  });

  const kinds = unique(series.map(item => item.kind));
  return {
    title: niceName(benchmarkSelect.value),
    unitLabel: kinds.length === 1 ? labelForKind(kinds[0]) : 'Value',
    summary: false,
    logScale: logScaleInput.checked && series.some(seriesItem => seriesItem.kind === 'time'),
    series,
  };
}

function buildSummarySeries(): Series {
  if (!data) throw new Error('Data is not loaded');
  const baselines = new Map<string, number>();
  const benchmarks = filteredBenchmarks();

  for (const benchmark of benchmarks) {
    for (const snapshot of data.snapshots) {
      const entry = findBenchmark(snapshot, benchmark);
      if (entry && entry.avg > 0) {
        baselines.set(benchmark, entry.avg);
        break;
      }
    }
  }

  const values = data.snapshots.map(snapshot => {
    const points = benchmarks.flatMap(benchmark => {
      const baseline = baselines.get(benchmark);
      const entry = findBenchmark(snapshot, benchmark);
      return baseline && entry ? [(entry.avg / baseline) * 100] : [];
    });
    return points.length ? average(points) : null;
  });

  return {
    label: 'Normalized average',
    csvField: 'normalized_average',
    values,
    color: '#4fb286',
    kind: 'ratio',
  };
}

function draw(): void {
  if (!data || !chartModel) return;
  resizeCanvas();

  const width = canvas.width;
  const height = canvas.height;
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = '#0f1216';
  ctx.fillRect(0, 0, width, height);

  plotArea = {
    left: 74,
    top: 64,
    right: 32,
    bottom: 102,
    width: Math.max(1, width - 106),
    height: Math.max(1, height - 166),
  };

  const values = chartModel.series.flatMap(series => series.values).filter(isNumber);
  if (values.length === 0) {
    drawText('No plottable values for this view', width / 2, height / 2, '#97a1ae', 14, 'center');
    return;
  }

  const domain = yDomain(values, chartModel.logScale);
  drawFrame(domain);
  drawRange();
  drawSeries(domain);
  drawLegend();
  drawHover(domain);

  drawText(chartModel.title, plotArea.left, 24, '#e5e9ef', 15, 'left', '700');
  drawText(chartModel.unitLabel, 14, plotArea.top - 12, '#97a1ae', 12, 'left');
}

function drawFrame(domain: YDomain): void {
  if (!data || !chartModel) return;

  const left = plotArea.left;
  const top = plotArea.top;
  const right = canvas.width - plotArea.right;
  const bottom = canvas.height - plotArea.bottom;

  ctx.strokeStyle = '#303741';
  ctx.lineWidth = 1;
  ctx.strokeRect(left, top, plotArea.width, plotArea.height);

  ctx.textBaseline = 'middle';
  for (let i = 0; i <= 5; i++) {
    const t = i / 5;
    const y = top + plotArea.height * t;
    const value = valueAtT(1 - t, domain, chartModel.logScale);
    ctx.strokeStyle = i === 5 ? '#303741' : '#202832';
    line(left, y, right, y);
    drawText(formatValue(value, chartModel.summary), left - 10, y, '#697380', 11, 'right');
  }

  const count = data.snapshots.length;
  const labelEvery = Math.max(1, Math.ceil(count / 12));
  for (let index = 0; index < count; index += labelEvery) {
    const x = xForIndex(index);
    line(x, bottom, x, bottom + 5, '#303741');
    drawRotatedText(axisLabel(data.snapshots[index]), x - 4, bottom + 13, '#697380', 10);
  }
}

function drawRange(): void {
  if (rangeStart === null || rangeEnd === null) return;
  const start = Math.min(rangeStart, rangeEnd);
  const end = Math.max(rangeStart, rangeEnd);
  const x1 = xForIndex(start);
  const x2 = xForIndex(end);
  const top = plotArea.top;
  const bottom = canvas.height - plotArea.bottom;

  ctx.fillStyle = 'rgba(79, 178, 134, .14)';
  ctx.fillRect(x1, top, Math.max(1, x2 - x1), bottom - top);
  line(x1, top, x1, bottom, 'rgba(79, 178, 134, .75)');
  line(x2, top, x2, bottom, 'rgba(79, 178, 134, .75)');
}

function drawSeries(domain: YDomain): void {
  if (!data || !chartModel) return;

  chartModel.series.forEach((series, seriesIndex) => {
    ctx.save();
    ctx.globalAlpha = series.opacity ?? 1;
    ctx.beginPath();
    ctx.lineWidth = hoverSeries === seriesIndex ? 3 : 1.8;
    ctx.strokeStyle = series.color;
    ctx.setLineDash(series.dashed ? [6, 4] : []);

    let started = false;
    series.values.forEach((value, index) => {
      if (value === null) {
        started = false;
        return;
      }
      const x = xForIndex(index);
      const y = yForValue(value, domain, chartModel!);
      if (!started) {
        ctx.moveTo(x, y);
        started = true;
      } else {
        ctx.lineTo(x, y);
      }
    });
    ctx.stroke();
    ctx.setLineDash([]);

    series.values.forEach((value, index) => {
      if (value === null) return;
      const x = xForIndex(index);
      const y = yForValue(value, domain, chartModel!);
      ctx.fillStyle = series.color;
      ctx.beginPath();
      ctx.arc(x, y, hoverIndex === index && hoverSeries === seriesIndex ? 4 : 2.5, 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.restore();
  });
}

function drawLegend(): void {
  if (!chartModel) return;
  const bottom = canvas.height - 54;
  let x = plotArea.left;
  let y = bottom;

  chartModel.series.slice(0, 18).forEach(series => {
    const label = shortName(series.label, 42);
    const width = Math.min(360, 36 + ctx.measureText(label).width);
    if (x + width > canvas.width - plotArea.right) {
      x = plotArea.left;
      y += 20;
    }
    ctx.save();
    ctx.globalAlpha = series.opacity ?? 1;
    line(x, y + 7, x + 24, y + 7, series.color, 2);
    drawText(label, x + 30, y + 8, '#97a1ae', 11, 'left');
    ctx.restore();
    x += width;
  });
}

function drawHover(domain: YDomain): void {
  if (!data || !chartModel || hoverIndex === null) return;
  const index = hoverIndex;
  const snapshot = data.snapshots[index];
  const x = xForIndex(index);
  const top = plotArea.top;
  const bottom = canvas.height - plotArea.bottom;
  line(x, top, x, bottom, 'rgba(230, 180, 80, .55)');

  const rows = chartModel.series
    .map((series, seriesIndex) => ({ series, index: seriesIndex, value: series.values[index] }))
    .filter(row => row.value !== null)
    .sort((a, b) => (a.index === hoverSeries ? -1 : b.index === hoverSeries ? 1 : 0))
    .slice(0, 9);

  const boxWidth = 330;
  const boxHeight = 42 + rows.length * 20;
  const boxX = Math.min(canvas.width - boxWidth - 18, Math.max(18, x + 14));
  const boxY = top + 12;

  ctx.fillStyle = 'rgba(23, 26, 30, .96)';
  ctx.strokeStyle = '#303741';
  ctx.lineWidth = 1;
  roundRect(boxX, boxY, boxWidth, boxHeight, 7);
  ctx.fill();
  ctx.stroke();

  drawText(`${snapshot.label}${snapshot.gitHash ? ` (${snapshot.gitHash})` : ''}`, boxX + 12, boxY + 18, '#e5e9ef', 12, 'left', '700');
  rows.forEach((row, rowIndex) => {
    const y = boxY + 42 + rowIndex * 20;
    const value = row.value ?? 0;
    line(boxX + 12, y - 3, boxX + 30, y - 3, row.series.color, 2);
    drawText(shortName(row.series.label, 34), boxX + 38, y - 3, '#97a1ae', 11, 'left');
    drawText(formatValue(value, chartModel!.summary), boxX + boxWidth - 12, y - 3, '#e5e9ef', 11, 'right');
  });

  if (hoverSeries !== null) {
    const value = chartModel.series[hoverSeries]?.values[hoverIndex];
    if (value !== null && value !== undefined) {
      const y = yForValue(value, domain, chartModel);
      ctx.strokeStyle = '#e6b450';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(x, y, 7, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
}

function rebuildMetricList(): void {
  if (!data) return;
  ensureMetricSelection();
  metricList.innerHTML = '';

  for (const group of availableMetricGroups().filter(group => activeGroups.has(group))) {
    const row = document.createElement('details');
    row.className = 'metric-row';
    row.addEventListener('toggle', () => {
      if (!row.open) return;
      closeSiblingMetricRows(row);
    });

    const summary = document.createElement('summary');
    summary.addEventListener('click', () => closeSiblingMetricRows(row));
    const selectedInGroup = data.metrics
      .filter(metric => metric.group === group && metricMatchesCategory(metric) && activeMetrics.has(metric.key))
      .length;
    summary.textContent = group;

    const count = document.createElement('span');
    count.className = 'metric-count';
    count.textContent = String(selectedInGroup);
    summary.appendChild(count);
    row.appendChild(summary);

    const chips = document.createElement('div');
    chips.className = 'metric-panel';
    row.appendChild(chips);

    data.metrics
      .filter(metric => metric.group === group && metricMatchesCategory(metric))
      .forEach(metric => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = `chip${activeMetrics.has(metric.key) ? ' active' : ''}`;
        button.dataset.metric = metric.key;
        button.textContent = metric.label;
        chips.appendChild(button);
      });

    metricList.appendChild(row);
  }
  updateSegmentState();
}

function closeSiblingMetricRows(row: HTMLDetailsElement): void {
  metricList.querySelectorAll<HTMLDetailsElement>('details.metric-row[open]').forEach(other => {
    if (other !== row) other.open = false;
  });
}

function rebuildOverlayList(): void {
  if (!data) return;
  overlayList.innerHTML = '';
  data.benchmarks
    .filter(name => name !== benchmarkSelect.value && benchmarkMatchesCategory(name))
    .forEach(name => {
      const label = document.createElement('label');
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.value = name;
      input.checked = overlays.has(name);
      label.append(input, document.createTextNode(niceName(name)));
      overlayList.appendChild(label);
    });
  overlayCount.textContent = String(overlays.size);
}

function ensureMetricSelection(): void {
  if (!data) return;
  const availableGroups = availableMetricGroups();
  activeGroups = new Set([...activeGroups].filter(group => availableGroups.includes(group)));
  if (activeGroups.size === 0 && availableGroups.length > 0) {
    activeGroups.add(availableGroups.includes('Time') ? 'Time' : availableGroups[0]);
  }

  const validMetrics = new Set(availableMetrics().map(metric => metric.key));
  activeMetrics = new Set([...activeMetrics].filter(key => validMetrics.has(key)));

  for (const group of activeGroups) {
    const groupMetrics = availableMetrics().filter(metric => metric.group === group);
    if (groupMetrics.length === 0) continue;
    if (!groupMetrics.some(metric => activeMetrics.has(metric.key))) {
      activeMetrics.add(groupMetrics[0].key);
    }
  }
}

function availableMetrics(): MetricDefinition[] {
  return data?.metrics.filter(metric => metricMatchesCategory(metric)) ?? [];
}

function availableMetricGroups(): string[] {
  return unique(availableMetrics().map(metric => metric.group));
}

function selectedMetrics(): string[] {
  if (!data) return [];
  return data.metrics
    .filter(metric => activeGroups.has(metric.group) && activeMetrics.has(metric.key) && metricMatchesCategory(metric))
    .map(metric => metric.key);
}

function updateSegmentState(): void {
  const groups = availableMetricGroups();
  const allActive = groups.length > 0 && groups.every(group => activeGroups.has(group));
  document.querySelectorAll<HTMLButtonElement>('.segment').forEach(button => {
    const group = button.dataset.group;
    button.classList.toggle('active', group === 'all' ? allActive : Boolean(group && activeGroups.has(group)));
  });
}

function restoreUIState(): void {
  if (!data) return;
  const saved = loadJSON<{ view?: string; category?: string; benchmark?: string; groups?: string[]; group?: string; metrics?: string[]; overlays?: string[]; log?: boolean }>(STORE_UI, {});
  const uiDefaults = data.ui ?? {};
  if (saved.view && Array.from(viewSelect.options).some(option => option.value === saved.view)) {
    viewSelect.value = saved.view;
  } else if (uiDefaults.defaultView && Array.from(viewSelect.options).some(option => option.value === uiDefaults.defaultView)) {
    viewSelect.value = uiDefaults.defaultView;
  }

  if (saved.category && Array.from(categorySelect.options).some(option => option.value === saved.category)) categorySelect.value = saved.category;
  rebuildBenchmarkOptions();

  if (saved.benchmark && filteredBenchmarks().includes(saved.benchmark)) benchmarkSelect.value = saved.benchmark;
  const savedGroups = saved.groups ?? (saved.group ? [saved.group] : undefined);
  if (savedGroups) {
    activeGroups = new Set(savedGroups.filter(group => data!.metrics.some(metric => metric.group === group)));
  } else if (uiDefaults.defaultGroups?.length) {
    activeGroups = new Set(uiDefaults.defaultGroups.filter(group => data!.metrics.some(metric => metric.group === group)));
  }

  if (saved.metrics) activeMetrics = new Set(saved.metrics.filter(key => data!.metrics.some(metric => metric.key === key)));
  else if (uiDefaults.defaultMetrics?.length) {
    activeMetrics = new Set(uiDefaults.defaultMetrics.filter(key => data!.metrics.some(metric => metric.key === key)));
  }

  if (saved.overlays) overlays = new Set(saved.overlays.filter(name => data!.benchmarks.includes(name) && name !== benchmarkSelect.value));
  logScaleInput.checked = Boolean(saved.log);
  ensureMetricSelection();
  rebuildMetricList();
  rebuildOverlayList();
}

function saveUIState(): void {
  localStorage.setItem(STORE_UI, JSON.stringify({
    view: viewSelect.value,
    category: categorySelect.value,
    benchmark: benchmarkSelect.value,
    groups: [...activeGroups],
    metrics: [...activeMetrics],
    overlays: [...overlays],
    log: logScaleInput.checked,
  }));
}

function selectedCombo(): Combo | null {
  if (!viewSelect.value.startsWith('combo:')) return null;
  const index = Number(viewSelect.value.slice('combo:'.length));
  return combos[index] ?? null;
}

function filteredBenchmarks(): string[] {
  if (!data) return [];
  return data.benchmarks.filter(benchmarkMatchesCategory);
}

function benchmarkMatchesCategory(benchmark: string): boolean {
  if (!data || categorySelect.value === 'all') return true;
  return data.snapshots.some(snapshot => findBenchmark(snapshot, benchmark)?.category === categorySelect.value);
}

function metricMatchesCategory(metric: MetricDefinition): boolean {
  return categorySelect.value === 'all'
    || metric.categories.length === 0
    || metric.categories.includes(categorySelect.value);
}

function isSingleView(): boolean {
  return viewSelect.value === 'single' || viewSelect.value.startsWith('combo:');
}

function copyRangeCSV(): void {
  if (!data || !chartModel || rangeStart === null || rangeEnd === null) return;
  const start = Math.min(rangeStart, rangeEnd);
  const end = Math.max(rangeStart, rangeEnd);
  const rows = [['source', ...chartModel.series.map(series => series.csvField)].join(',')];

  for (let index = start; index <= end; index++) {
    const snapshot = data.snapshots[index];
    const values = chartModel.series.map(series => series.values[index] ?? '');
    rows.push([snapshot.dirName, ...values].join(','));
  }

  void navigator.clipboard.writeText(rows.join('\n')).then(() => {
    const previous = copyRangeButton.textContent;
    copyRangeButton.textContent = 'Copied';
    window.setTimeout(() => { copyRangeButton.textContent = previous; }, 1000);
  });
}

function clearRange(): void {
  rangeStart = null;
  rangeEnd = null;
  updateRangeUI();
}

function updateRangeUI(): void {
  if (!data || rangeStart === null || rangeEnd === null) {
    copyRangeButton.disabled = true;
    rangeInfo.textContent = '';
    return;
  }
  const start = Math.min(rangeStart, rangeEnd);
  const end = Math.max(rangeStart, rangeEnd);
  copyRangeButton.disabled = false;
  rangeInfo.textContent = `${data.snapshots[start].label} -> ${data.snapshots[end].label}`;
}

function updateHover(x: number, y: number): void {
  if (!data || !chartModel) return;
  if (x < plotArea.left || x > canvas.width - plotArea.right || y < plotArea.top || y > canvas.height - plotArea.bottom) {
    hoverIndex = null;
    hoverSeries = null;
    return;
  }
  hoverIndex = indexForX(x);
  const index = hoverIndex;
  let nearest = { index: null as number | null, distance: Number.POSITIVE_INFINITY };
  const values = chartModel.series.flatMap(series => series.values).filter(isNumber);
  const domain = yDomain(values, chartModel.logScale);

  chartModel.series.forEach((series, seriesIndex) => {
    const value = series.values[index];
    if (value === null) return;
    const sy = yForValue(value, domain, chartModel!);
    const distance = Math.abs(sy - y);
    if (distance < nearest.distance) nearest = { index: seriesIndex, distance };
  });
  hoverSeries = nearest.index;
}

function eventPoint(event: MouseEvent): { x: number; y: number } {
  const rect = canvas.getBoundingClientRect();
  const scaleX = canvas.width / rect.width;
  const scaleY = canvas.height / rect.height;
  return {
    x: (event.clientX - rect.left) * scaleX,
    y: (event.clientY - rect.top) * scaleY,
  };
}

function xForIndex(index: number): number {
  const count = Math.max(1, (data?.snapshots.length ?? 1) - 1);
  return plotArea.left + (index / count) * plotArea.width;
}

function indexForX(x: number): number {
  const count = data?.snapshots.length ?? 1;
  const t = (x - plotArea.left) / plotArea.width;
  return clamp(Math.round(t * (count - 1)), 0, count - 1);
}

function yForValue(value: number, domain: YDomain, model: ChartModel): number {
  const fromLog = model.scaleFromLog ?? model.logScale;
  const toLog = model.scaleToLog ?? model.logScale;
  const progress = model.scaleProgress ?? 1;
  const fromT = tForValue(value, domain, fromLog);
  const toT = tForValue(value, domain, toLog);
  const t = fromT + (toT - fromT) * progress;
  return plotArea.top + (1 - t) * plotArea.height;
}

function tForValue(value: number, domain: YDomain, logScale: boolean): number {
  if (logScale) {
    const min = Math.log10(Math.max(domain.logMin, Number.MIN_VALUE));
    const max = Math.log10(Math.max(domain.logMax, domain.logMin * 10));
    const plottedValue = value <= 0 ? domain.logMin : value;
    return clamp((Math.log10(Math.max(plottedValue, Number.MIN_VALUE)) - min) / (max - min), 0, 1);
  }
  return clamp((value - domain.linearMin) / (domain.linearMax - domain.linearMin), 0, 1);
}

function valueAtT(t: number, domain: YDomain, logScale: boolean): number {
  if (logScale) {
    if (domain.hasZero && t === 0) return 0;
    const min = Math.log10(Math.max(domain.logMin, Number.MIN_VALUE));
    const max = Math.log10(Math.max(domain.logMax, domain.logMin * 10));
    return 10 ** (min + t * (max - min));
  }
  return domain.linearMin + t * (domain.linearMax - domain.linearMin);
}

function yDomain(values: number[], logScale: boolean): YDomain {
  const finiteValues = values.filter(Number.isFinite);
  const positiveValues = finiteValues.filter(value => value > 0);
  const hasZero = finiteValues.some(value => value === 0);
  const allNonNegative = finiteValues.every(value => value >= 0);
  const minPositive = positiveValues.length ? Math.min(...positiveValues) : null;

  if (finiteValues.length === 0) {
    return {
      min: logScale ? 1 : 0,
      max: 1,
      linearMin: 0,
      linearMax: 1,
      logMin: 1,
      logMax: 10,
      hasZero: false,
      minPositive: null,
      allNonNegative: true,
    };
  }

  let linearMin = Math.min(...finiteValues);
  let linearMax = Math.max(...finiteValues);
  let logFloor = logMin(minPositive, hasZero);
  let logMax = Math.max(...positiveValues, logFloor * 10);

  if (!Number.isFinite(linearMin) || !Number.isFinite(linearMax)) {
    linearMin = 0;
    linearMax = 1;
  }
  if (linearMin === linearMax) {
    linearMin = allNonNegative ? 0 : linearMin - 1;
    linearMax += 1;
  }
  const padding = (linearMax - linearMin) * 0.08;
  linearMin = allNonNegative ? 0 : linearMin - padding;
  linearMax += padding;

  if (!Number.isFinite(logFloor) || !Number.isFinite(logMax)) {
    logFloor = 1;
    logMax = 10;
  }
  if (logFloor === logMax) logMax *= 2;

  const min = logScale ? logFloor : linearMin;
  const max = logScale ? logMax : linearMax;
  return { min, max, linearMin, linearMax, logMin: logFloor, logMax, hasZero, minPositive, allNonNegative };
}

function logMin(minPositive: number | null, hasZero: boolean): number {
  if (minPositive === null) return 1;
  if (hasZero) return Math.max(Number.MIN_VALUE, minPositive / 10);
  return Math.max(Number.MIN_VALUE, minPositive / 1.8);
}

function resizeCanvas(): void {
  const rect = canvas.getBoundingClientRect();
  const ratio = window.devicePixelRatio || 1;
  const width = Math.max(300, Math.floor(rect.width * ratio));
  const height = Math.max(240, Math.floor(rect.height * ratio));
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
}

function findBenchmark(snapshot: SnapshotData, benchmark: string): BenchmarkEntry | undefined {
  return snapshot.benchmarks.find(entry => entry.benchmark === benchmark);
}

function labelForKind(kind: MetricKind): string {
  if (kind === 'time') return 'Time';
  if (kind === 'count') return 'Count';
  if (kind === 'ratio') return 'Ratio';
  return 'Value';
}

function axisLabel(snapshot: SnapshotData): string {
  const words = snapshot.description.split(/\s+/).slice(0, 2).join(' ');
  return `${String(snapshot.index).padStart(3, '0')} ${words}`;
}

function niceName(name: string): string {
  return name.replace(/[_-]+/g, ' ');
}

function shortName(name: string, limit = 34): string {
  const nice = niceName(name);
  return nice.length > limit ? `${nice.slice(0, limit - 1)}...` : nice;
}

function formatValue(value: number, summary: boolean): string {
  if (summary) return `${value.toFixed(1)}%`;
  if (Math.abs(value) >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`;
  if (Math.abs(value) >= 10_000) return `${(value / 1_000).toFixed(1)}K`;
  if (Math.abs(value) >= 100) return value.toFixed(0);
  if (Math.abs(value) >= 10) return value.toFixed(1);
  return value.toFixed(2);
}

function colorAt(index: number): string {
  const hue = (index * 137.508) % 360;
  return `hsl(${hue.toFixed(0)} 64% 60%)`;
}

function line(x1: number, y1: number, x2: number, y2: number, color?: string, width = 1): void {
  ctx.save();
  ctx.strokeStyle = color ?? ctx.strokeStyle;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
  ctx.restore();
}

function drawText(
  text: string,
  x: number,
  y: number,
  color: string,
  size: number,
  align: CanvasTextAlign,
  weight = '400',
): void {
  ctx.save();
  ctx.fillStyle = color;
  ctx.font = `${weight} ${size}px ui-sans-serif, system-ui, sans-serif`;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y);
  ctx.restore();
}

function drawRotatedText(text: string, x: number, y: number, color: string, size: number): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(-Math.PI / 4);
  ctx.fillStyle = color;
  ctx.font = `${size}px ui-sans-serif, system-ui, sans-serif`;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 0, 0);
  ctx.restore();
}

function roundRect(x: number, y: number, width: number, height: number, radius: number): void {
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + width, y, x + width, y + height, radius);
  ctx.arcTo(x + width, y + height, x, y + height, radius);
  ctx.arcTo(x, y + height, x, y, radius);
  ctx.arcTo(x, y, x + width, y, radius);
  ctx.closePath();
}

function unique<T>(items: T[]): T[] {
  return [...new Set(items)];
}

function average(values: number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function isNumber(value: number | null): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function addOption(select: HTMLSelectElement, value: string, label: string): void {
  const option = document.createElement('option');
  option.value = value;
  option.textContent = label;
  select.appendChild(option);
}

function mustGet<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing element: ${id}`);
  return element as T;
}

function loadJSON<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) as T : fallback;
  } catch {
    return fallback;
  }
}
