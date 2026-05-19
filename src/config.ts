import * as fs from 'node:fs';
import * as path from 'node:path';
import { ResolvedTallyhoConfig, TallyhoConfig, TallyhoLayoutConfig } from './types';

const DEFAULT_CONFIG: ResolvedTallyhoConfig = {
  version: 1,
  project: {},
  data: {
    snapshotRoot: '.',
    snapshotPattern: '^(?<index>\\d+)[_-](?<description>.+?)(?:_(?<hash>[a-f0-9]{6,40}))?$',
    layouts: [
      { glob: '{snapshot}/{category}/*.csv', categoryFromPath: true },
      { glob: '{snapshot}/*.csv' },
    ],
    columns: {
      timestamp: ['timestamp', 'ts', 'time'],
      benchmark: ['benchmark', 'bench', 'name', 'test', 'case'],
      category: ['category', 'suite', 'group'],
      ignore: ['goalpost', 'run'],
    },
  },
  metrics: {
    primary: ['exec_time_ms', 'mean_time_ms', 'total_time_ms', 'mean_ms', 'avg_ms'],
    groups: [
      { id: 'time', label: 'Time', order: 10 },
      { id: 'execution', label: 'Execution', order: 20 },
      { id: 'setup', label: 'Setup', order: 30 },
      { id: 'allocation', label: 'Allocation', order: 40 },
      { id: 'user-function', label: 'User Function', order: 50 },
      { id: 'style', label: 'Style', order: 60 },
      { id: 'events', label: 'Events', order: 70 },
      { id: 'runtime', label: 'Runtime', order: 80 },
      { id: 'rendering', label: 'Rendering', order: 90 },
      { id: 'ratios', label: 'Ratios', order: 100 },
      { id: 'other', label: 'Other', order: 110 },
    ],
    columns: {},
  },
  ui: {},
  server: {
    port: 3478,
  },
};

const KNOWN_CONFIG_FILES = ['.tallyho.json', 'tallyho.json'];

export function loadTallyhoConfig(sourcePath: string): ResolvedTallyhoConfig {
  const root = path.resolve(sourcePath);
  const configPath = KNOWN_CONFIG_FILES.map(name => path.join(root, name))
    .find(file => fs.existsSync(file));

  if (!configPath) return DEFAULT_CONFIG;

  const raw = fs.readFileSync(configPath, 'utf8');
  const parsed = safeParseConfig(raw, configPath);
  return mergeConfig(parsed);
}

function safeParseConfig(raw: string, source: string): TallyhoConfig {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed !== 'object' || parsed === null) {
      throw new Error(`Not an object`);
    }
    return parsed as TallyhoConfig;
  } catch (error) {
    throw new Error(`Failed to parse ${path.basename(source)}: ${error instanceof Error ? error.message : 'Invalid JSON'}`);
  }
}

function mergeConfig(config: TallyhoConfig): ResolvedTallyhoConfig {
  const mergedMetricsColumns = config.metrics?.columns ?? {};
  const mergedColumns = {
    timestamp: uniqueStrings(safeStringArray(config.data?.columns?.timestamp, DEFAULT_CONFIG.data.columns.timestamp)),
    benchmark: uniqueStrings(safeStringArray(config.data?.columns?.benchmark, DEFAULT_CONFIG.data.columns.benchmark)),
    category: uniqueStrings(safeStringArray(config.data?.columns?.category, DEFAULT_CONFIG.data.columns.category)),
    ignore: uniqueStrings(safeStringArray(config.data?.columns?.ignore, DEFAULT_CONFIG.data.columns.ignore)),
  };

  const mergedGroups = config.metrics?.groups && config.metrics.groups.length > 0
    ? [...config.metrics.groups]
    : DEFAULT_CONFIG.metrics.groups;

  return {
    version: 1,
    project: {
      ...DEFAULT_CONFIG.project,
      ...(config.project ?? {}),
    },
    data: {
      snapshotRoot: typeof config.data?.snapshotRoot === 'string' && config.data.snapshotRoot.trim()
        ? config.data.snapshotRoot.trim()
        : DEFAULT_CONFIG.data.snapshotRoot,
      snapshotPattern: typeof config.data?.snapshotPattern === 'string' && config.data.snapshotPattern.trim()
        ? config.data.snapshotPattern
        : DEFAULT_CONFIG.data.snapshotPattern,
      layouts: normalizeLayouts(safeArray(config.data?.layouts, DEFAULT_CONFIG.data.layouts)),
      columns: {
        timestamp: mergedColumns.timestamp,
        benchmark: mergedColumns.benchmark,
        category: mergedColumns.category,
        ignore: mergedColumns.ignore,
      },
    },
    metrics: {
      primary: uniqueStrings(safeStringArray(config.metrics?.primary, DEFAULT_CONFIG.metrics.primary)),
      groups: safeGroups(mergedGroups),
      columns: mergedMetricsColumns,
    },
    ui: {
      ...DEFAULT_CONFIG.ui,
      ...(config.ui ?? {}),
    },
    server: {
      port: safePort(config.server?.port, DEFAULT_CONFIG.server.port),
    },
  };
}

function safePort(value: unknown, fallback: number): number {
  const port = Number(value);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) return fallback;
  return port;
}

function normalizeLayouts(layouts: TallyhoLayoutConfig[] | undefined): TallyhoLayoutConfig[] {
  const source = layouts ?? DEFAULT_CONFIG.data.layouts;
  return source
    .filter(layout => typeof layout?.glob === 'string')
    .map(layout => ({
      glob: layout.glob,
      categoryFromPath: layout.categoryFromPath === true,
    }));
}

function safeArray<T>(value: unknown, fallback: T[]): T[] {
  return Array.isArray(value) ? value.filter(item => item != null) as T[] : fallback;
}

function safeStringArray(value: unknown, fallback: string[]): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : fallback;
}

function safeGroups(value: unknown): ResolvedTallyhoConfig['metrics']['groups'] {
  if (!Array.isArray(value)) return DEFAULT_CONFIG.metrics.groups;
  return value
    .filter(group => typeof group === 'object' && group !== null)
    .map(group => {
      const source = group as Partial<ResolvedTallyhoConfig['metrics']['groups'][number]>;
      return {
        id: typeof source.id === 'string' && source.id.trim() ? source.id : 'other',
        label: typeof source.label === 'string' && source.label.trim() ? source.label : 'Other',
        order: Number.isFinite(Number(source.order)) ? Number(source.order) : 0,
      };
    });
}

function uniqueStrings(values: string[]): string[] {
  const dedup = new Map<string, string>();
  for (const value of values) {
    if (!value) continue;
    const normalized = String(value).trim();
    if (!normalized) continue;
    const key = normalized.toLowerCase();
    if (!dedup.has(key)) dedup.set(key, normalized);
  }
  return Array.from(dedup.values());
}
