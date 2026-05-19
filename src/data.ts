import * as fs from 'node:fs';
import * as path from 'node:path';
import { parseCSV } from './csv';
import { choosePrimaryMetric, classifyMetric, labelForMetric } from './metrics';
import {
  BenchmarkDataSet,
  BenchmarkEntry,
  MetricDefinition,
  ResolvedTallyhoConfig,
  Run,
  SnapshotData,
} from './types';
import { loadTallyhoConfig } from './config';

const DEFAULT_COLUMNS = [
  'timestamp', 'benchmark',
  'parse_time_ms', 'lower_time_ms', 'exec_time_ms', 'unaccounted_time_ms',
  'total_time_ms', 'single_lowering_total_time_ms',
  'eval_path', 'exec_path',
  'rtval_cons', 'rtvw_cons', 'lit_cons', 'look_cons', 'to_ast', 'to_rt',
  'uf_cons', 'uf_rt_cons', 'uf_ast_cons', 'uf_rt_inv', 'uf_ast_inv',
  'lowered_expr', 'lowered_lit', 'lower_exec_res', 'lower_exec_unres',
  'setup_lowered_expr', 'setup_lowered_lit', 'setup_lower_exec_res', 'setup_lower_exec_unres',
  'lower_time_per_iter_ms',
];

interface CsvFile {
  fileName: string;
  filePath: string;
  category?: string;
}

interface LayoutMatcher {
  regex: RegExp;
  categoryFromPath: boolean;
}

interface ColumnAliases {
  timestamp: Set<string>;
  benchmark: Set<string>;
  category: Set<string>;
  ignore: Set<string>;
}

const DEFAULT_COLUMN_ALIASES = {
  timestamp: new Set(['timestamp', 'ts', 'time']),
  benchmark: new Set(['benchmark', 'bench', 'name', 'test', 'case']),
  category: new Set(['category', 'suite', 'group']),
  ignore: new Set(['goalpost', 'run']),
};

const DEFAULT_LAYOUTS: LayoutMatcher[] = [
  { regex: globToRegex('{snapshot}/{category}/*.csv'), categoryFromPath: true },
  { regex: globToRegex('{snapshot}/*.csv'), categoryFromPath: false },
];

const SNAPSHOT_PATTERN_FALLBACK = /^(?<index>\d+)[_-](?<description>.+?)(?:_(?<hash>[a-f0-9]{6,40}))?$/;

export function loadBenchmarkData(rootPath: string): BenchmarkDataSet {
  const requestedPath = path.resolve(rootPath);
  const config = loadTallyhoConfig(requestedPath);
  const aliases = buildAliases(config);
  const layouts = buildLayoutMatchers(config.data.layouts);
  const snapshotPattern = safeCompileRegex(config.data.snapshotPattern, SNAPSHOT_PATTERN_FALLBACK);
  const groupOrder = groupOrderByConfig(config.metrics.groups);
  const sourcePath = resolveSnapshotSource(requestedPath, config.data.snapshotRoot, layouts, snapshotPattern);

  const snapshots = discoverSnapshots(sourcePath, layouts).map((dirName, order) => {
    const snapshotPath = dirName === '.' ? sourcePath : path.join(sourcePath, dirName);
    return loadSnapshot(snapshotPath, dirName, order, snapshotPattern, layouts, aliases, config.metrics.primary);
  });

  const benchmarkSet = new Set<string>();
  const categorySet = new Set<string>();
  const metricSet = new Set<string>();
  const metricCategories = new Map<string, Set<string>>();

  for (const snapshot of snapshots) {
    for (const benchmark of snapshot.benchmarks) {
      benchmarkSet.add(benchmark.benchmark);
      if (benchmark.category) categorySet.add(benchmark.category);
      Object.keys(benchmark.averages).forEach(key => {
        metricSet.add(key);
        const categories = metricCategories.get(key) ?? new Set<string>();
        categories.add(benchmark.category ?? '');
        metricCategories.set(key, categories);
      });
    }
  }

  const metrics: MetricDefinition[] = [...metricSet]
    .sort((a, b) => metricSort(a, b, groupOrder, config.metrics.columns))
    .map(key => {
      const configured = config.metrics.columns[key];
      const inferred = classifyMetric(key);
      const group = resolveMetricGroup(key, configured?.group, inferred.group, config);

      return {
        key,
        label: configured?.label ?? labelForMetric(key),
        group,
        kind: configured?.kind ?? inferred.kind,
        categories: [...(metricCategories.get(key) ?? new Set<string>())]
          .filter(Boolean)
          .sort(),
      };
    });

  return {
    sourcePath,
    project: config.project,
    ui: config.ui,
    snapshots,
    benchmarks: [...benchmarkSet].sort(),
    categories: [...categorySet].sort(),
    metrics,
  };
}

function resolveSnapshotSource(
  requestedPath: string,
  configuredRoot: string,
  layouts: LayoutMatcher[],
  snapshotPattern: RegExp,
): string {
  if (configuredRoot !== '.') {
    const resolved = path.resolve(requestedPath, configuredRoot);
    if (!fs.existsSync(resolved)) {
      throw new Error(`Configured snapshot root does not exist: ${configuredRoot}`);
    }
    if (!fs.statSync(resolved).isDirectory()) {
      throw new Error(`Configured snapshot root is not a directory: ${configuredRoot}`);
    }
    return resolved;
  }

  return inferSnapshotSource(requestedPath, layouts, snapshotPattern);
}

function inferSnapshotSource(
  requestedPath: string,
  layouts: LayoutMatcher[],
  snapshotPattern: RegExp,
): string {
  let cursor = requestedPath;
  while (true) {
    const entries = fs.readdirSync(cursor, { withFileTypes: true });
    const directCsv = entries.some(entry => entry.isFile() && entry.name.endsWith('.csv'));
    if (directCsv) return cursor;

    const candidates = entries
      .filter(entry => entry.isDirectory())
      .map(entry => entry.name)
      .filter(name => directoryHasBenchmarkCsv(path.join(cursor, name), layouts));

    if (candidates.length !== 1) return cursor;
    if (candidates.every(name => looksLikeSnapshotDir(name, snapshotPattern))) return cursor;

    const next = path.join(cursor, candidates[0]);
    if (next === cursor) return cursor;
    cursor = next;
  }
}

function looksLikeSnapshotDir(name: string, snapshotPattern: RegExp): boolean {
  const testable = new RegExp(snapshotPattern.source, snapshotPattern.flags.replace('g', ''));
  if (testable.test(name)) return true;
  return /^\d+/.test(name);
}

function resolveMetricGroup(
  _key: string,
  configured: string | undefined,
  inferred: string,
  config: ResolvedTallyhoConfig,
): string {
  const target = normalizeGroupId(configured ?? inferred);
  for (const group of config.metrics.groups) {
    if (normalizeGroupId(group.id) === target || normalizeGroupId(group.label) === target) return group.label;
  }
  return configured ?? inferred;
}

function groupOrderByConfig(groups: ResolvedTallyhoConfig['metrics']['groups']): Map<string, number> {
  const order = new Map<string, number>();
  for (const group of groups) {
    const id = normalizeGroupId(group.id);
    const label = normalizeGroupId(group.label);
    if (!order.has(id)) order.set(id, group.order);
    if (!order.has(label)) order.set(label, group.order);
  }
  return order;
}

function metricSort(
  a: string,
  b: string,
  groupOrder: Map<string, number>,
  metricOverrides: Record<string, { group?: string }>,
): number {
  const groupA = metricGroupLabel(a, metricOverrides[a]?.group);
  const groupB = metricGroupLabel(b, metricOverrides[b]?.group);
  const rankA = metricGroupRank(groupA, groupOrder);
  const rankB = metricGroupRank(groupB, groupOrder);

  if (rankA !== rankB) return rankA - rankB;
  if (groupA !== groupB) return groupA.localeCompare(groupB);
  return a.localeCompare(b);

  function metricGroupLabel(metric: string, overrideGroup?: string): string {
    const inferred = classifyMetric(metric).group;
    return overrideGroup && overrideGroup.trim() ? overrideGroup : inferred;
  }
}

function metricGroupRank(group: string, groupOrder: Map<string, number>): number {
  return groupOrder.get(normalizeGroupId(group)) ?? Number.MAX_SAFE_INTEGER;
}

function discoverSnapshots(sourcePath: string, layouts: LayoutMatcher[]): string[] {
  const stat = fs.statSync(sourcePath);
  if (!stat.isDirectory()) throw new Error(`Not a directory: ${sourcePath}`);

  const entries = fs.readdirSync(sourcePath, { withFileTypes: true });
  const directCsv = entries.some(entry => entry.isFile() && entry.name.endsWith('.csv'));
  if (directCsv) return ['.'];

  const dirs = entries
    .filter(entry => entry.isDirectory())
    .map(entry => entry.name)
    .filter(name => directoryHasBenchmarkCsv(path.join(sourcePath, name), layouts))
    .sort(snapshotSort);

  if (dirs.length === 0) throw new Error(`No benchmark CSV snapshots found in: ${sourcePath}`);
  return dirs;
}

function directoryHasBenchmarkCsv(dirPath: string, layouts: LayoutMatcher[]): boolean {
  const files = listCsvFiles(dirPath, 0, 4);
  return files.some(filePath => {
    const relative = path.relative(dirPath, filePath).replace(/\\/g, '/');
    return layouts.some(layout => layout.regex.test(relative));
  });
}

function loadSnapshot(
  snapshotPath: string,
  dirName: string,
  order: number,
  snapshotPattern: RegExp,
  layouts: LayoutMatcher[],
  aliases: ColumnAliases,
  primaryMetricOrder: string[],
): SnapshotData {
  const parsed = parseSnapshotName(dirName, order, snapshotPattern);
  const csvFiles = discoverCsvFiles(snapshotPath, layouts);
  const benchmarks = csvFiles.flatMap(file => {
    const content = fs.readFileSync(file.filePath, 'utf8');
    const runs = parseRuns(content, path.basename(file.fileName, '.csv'), file.category, aliases);
    if (runs.length === 0) return [];
    return [buildBenchmarkEntry(path.basename(file.fileName, '.csv'), runs, file.category, primaryMetricOrder)];
  });

  return {
    ...parsed,
    dirName,
    label: `${String(parsed.index).padStart(3, '0')} ${parsed.description}`,
    benchmarks,
  };
}

function discoverCsvFiles(snapshotPath: string, layouts: LayoutMatcher[]): CsvFile[] {
  const files = listCsvFiles(snapshotPath, 0, 4);
  const discovered: CsvFile[] = [];

  for (const filePath of files) {
    const relative = path.relative(snapshotPath, filePath).replace(/\\/g, '/');
    for (const layout of layouts) {
      const match = layout.regex.exec(relative);
      if (!match) continue;
      discovered.push({
        fileName: path.basename(filePath),
        filePath,
        category: layout.categoryFromPath ? match[1] : undefined,
      });
      break;
    }
  }

  return discovered.sort((a, b) => `${a.category ?? ''}/${a.fileName}`.localeCompare(`${b.category ?? ''}/${b.fileName}`));
}

function listCsvFiles(startPath: string, depth: number, maxDepth: number): string[] {
  const entries = fs.readdirSync(startPath, { withFileTypes: true });
  const files = entries
    .filter(entry => entry.isFile() && entry.name.endsWith('.csv'))
    .map(entry => path.join(startPath, entry.name));

  if (depth >= maxDepth) return files;

  const nested = entries
    .filter(entry => entry.isDirectory())
    .flatMap(entry => listCsvFiles(path.join(startPath, entry.name), depth + 1, maxDepth));

  return [...files, ...nested];
}

function parseRuns(
  content: string,
  fallbackBenchmark: string,
  fallbackCategory: string | undefined,
  aliases: ColumnAliases,
): Run[] {
  const rows = parseCSV(content);
  if (rows.length === 0) return [];

  let columns: string[];
  let dataRows: string[][];

  if (looksLikeHeader(rows[0])) {
    columns = rows[0].map(normalizeColumn);
    const mergedIdx = columns.indexOf('lower_exec_unressetup_lowered_expr');
    if (mergedIdx !== -1) columns.splice(mergedIdx, 1, 'lower_exec_unres', 'setup_lowered_expr');
    dataRows = rows.slice(1);
  } else {
    columns = DEFAULT_COLUMNS;
    dataRows = rows;
  }

  return dataRows.flatMap(row => {
    const benchmark = readColumn(row, columns, aliases.benchmark, fallbackBenchmark);
    const category = readColumn(row, columns, aliases.category, fallbackCategory);
    const values: Record<string, number> = {};

    columns.forEach((column, index) => {
      if (isNonMetricColumn(column, aliases)) return;
      const value = Number(row[index]);
      if (Number.isFinite(value)) values[column] = value;
    });

    if (Object.keys(values).length === 0) return [];
    return [{ benchmark, category, values }];
  });
}

function buildBenchmarkEntry(
  fallbackBenchmark: string,
  runs: Run[],
  fallbackCategory: string | undefined,
  primaryOrder: string[],
): BenchmarkEntry {
  const rawBenchmark = runs.find(run => run.benchmark)?.benchmark ?? fallbackBenchmark;
  const category = runs.find(run => run.category)?.category ?? fallbackCategory;
  const benchmark = category ? `${category}/${rawBenchmark}` : rawBenchmark;

  const fields = new Set<string>();
  runs.forEach(run => Object.keys(run.values).forEach(key => fields.add(key)));

  const averages: Record<string, number> = {};
  for (const field of fields) {
    const values = runs.map(run => run.values[field]).filter(Number.isFinite);
    if (values.length > 0) averages[field] = mean(values);
  }

  const keys = Object.keys(averages);
  const primaryMetric = choosePrimaryMetric(keys, primaryOrder);
  return {
    benchmark,
    category,
    runs,
    averages,
    primaryMetric,
    avg: averages[primaryMetric] ?? 0,
  };
}

function parseSnapshotName(
  dirName: string,
  order: number,
  snapshotPattern: RegExp,
): Omit<SnapshotData, 'dirName' | 'label' | 'benchmarks'> {
  if (dirName === '.') {
    return { index: 1, description: 'current snapshot' };
  }

  const match = snapshotPattern.exec(dirName);
  const groups = match?.groups ?? {};
  const snapshotIndex = Number(groups.index);
  if (match && Number.isFinite(snapshotIndex)) {
    return {
      index: snapshotIndex || order + 1,
      description: normalizeSnapshotDescription(groups.description ?? dirName),
      gitHash: groups.hash,
    };
  }

  const fallbackMatch = dirName.match(/^(\\d+)[_-](.+)$/);
  if (fallbackMatch) {
    const fallbackIndex = Number(fallbackMatch[1]);
    const tokens = fallbackMatch[2].split('_');
    const last = tokens[tokens.length - 1];
    const gitHash = /^[a-f0-9]{6,40}$/i.test(last) ? tokens.pop() : undefined;
    return {
      index: Number.isFinite(fallbackIndex) ? fallbackIndex : order + 1,
      description: normalizeSnapshotDescription(tokens.join(' ')),
      gitHash,
    };
  }

  return {
    index: order + 1,
    description: normalizeSnapshotDescription(dirName),
  };
}

function normalizeSnapshotDescription(value: string): string {
  return value.replace(/[-_]+/g, ' ').trim();
}

function snapshotSort(a: string, b: string): number {
  const ai = snapshotIndex(a);
  const bi = snapshotIndex(b);
  if (ai !== bi) return ai - bi;
  return a.localeCompare(b);
}

function snapshotIndex(name: string): number {
  const match = name.match(/^(\\d+)/);
  return match ? Number(match[1]) : Number.MAX_SAFE_INTEGER;
}

function buildAliases(config: ResolvedTallyhoConfig): ColumnAliases {
  return {
    timestamp: toAliasSet(config.data.columns.timestamp, DEFAULT_COLUMN_ALIASES.timestamp),
    benchmark: toAliasSet(config.data.columns.benchmark, DEFAULT_COLUMN_ALIASES.benchmark),
    category: toAliasSet(config.data.columns.category, DEFAULT_COLUMN_ALIASES.category),
    ignore: toAliasSet(config.data.columns.ignore, DEFAULT_COLUMN_ALIASES.ignore),
  };
}

function toAliasSet(values: string[], fallback: Set<string>): Set<string> {
  const out = new Set<string>(fallback);
  for (const value of values) {
    const normalized = normalizeColumn(value);
    if (normalized) out.add(normalized);
  }
  return out;
}

function buildLayoutMatchers(layouts: ResolvedTallyhoConfig['data']['layouts']): LayoutMatcher[] {
  const compiled = layouts
    .map(layout => {
      try {
        return {
          regex: globToRegex(layout.glob),
          categoryFromPath: layout.categoryFromPath === true,
        };
      } catch {
        return null;
      }
    })
    .filter((layout): layout is LayoutMatcher => layout !== null);

  return compiled.length > 0 ? compiled : DEFAULT_LAYOUTS;
}

function globToRegex(glob: string): RegExp {
  const withoutSnapshot = glob
    .replace(/^\{snapshot\}(?:[\\/]|$)/, '')
    .replace(/^\{snapshot\}$/, '');
  const withPlaceholders = withoutSnapshot
    .replace(/\{category\}/g, '__CATEGORY__')
    .replace(/\*/g, '__WILDCARD__')
    .replace(/\\/g, '/');
  const escaped = escapeRegExp(withPlaceholders);
  const pattern = escaped
    .replace(/__CATEGORY__/g, '([^/]+)')
    .replace(/__WILDCARD__/g, '[^/]+');
  return new RegExp(`^${pattern}$`);
}

function escapeRegExp(value: string): string {
  return value.replace(/[|\\{}()[\]^$+*?.]/g, '\\$&');
}

function looksLikeHeader(row: string[]): boolean {
  return !Number.isFinite(Number(row[0]));
}

function normalizeColumn(column: string): string {
  return column
    .trim()
    .replace(/[^A-Za-z0-9_:-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toLowerCase();
}

function isNonMetricColumn(column: string, aliases: ColumnAliases): boolean {
  return aliases.benchmark.has(column)
    || aliases.category.has(column)
    || aliases.timestamp.has(column)
    || aliases.ignore.has(column);
}

function readColumn(row: string[], columns: string[], aliases: Set<string>, fallback?: string): string {
  const index = columns.findIndex(column => aliases.has(column));
  return index >= 0 && row[index] ? row[index] : fallback ?? '';
}

function mean(values: number[]): number {
  return values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length;
}

function safeCompileRegex(pattern: string, fallback: RegExp): RegExp {
  try {
    return new RegExp(pattern);
  } catch {
    return fallback;
  }
}

function normalizeGroupId(value: string): string {
  return value.toLowerCase().trim();
}
