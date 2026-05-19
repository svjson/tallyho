export type MetricKind = 'time' | 'count' | 'ratio' | 'bytes' | 'other';

export interface TallyhoProjectConfig {
  name?: string;
  description?: string;
}

export interface TallyhoUiConfig {
  defaultView?: 'summary' | 'all' | 'single';
  defaultGroups?: string[];
  defaultMetrics?: string[];
}

export interface TallyhoServerConfig {
  port?: number;
}

export interface TallyhoLayoutConfig {
  glob: string;
  categoryFromPath?: boolean;
}

export interface TallyhoMetricConfig {
  label?: string;
  group?: string;
  kind?: MetricKind;
  unit?: string;
}

export interface TallyhoMetricGroupConfig {
  id: string;
  label: string;
  order: number;
}

export interface TallyhoConfig {
  version?: number;
  project?: TallyhoProjectConfig;
  data?: {
    snapshotRoot?: string;
    snapshotPattern?: string;
    layouts?: TallyhoLayoutConfig[];
    columns?: {
      timestamp?: string[];
      benchmark?: string[];
      category?: string[];
      ignore?: string[];
    };
  };
  metrics?: {
    primary?: string[];
    groups?: TallyhoMetricGroupConfig[];
    columns?: Record<string, TallyhoMetricConfig>;
  };
  ui?: TallyhoUiConfig;
  server?: TallyhoServerConfig;
}

export interface ResolvedTallyhoConfig {
  version: 1;
  project: TallyhoProjectConfig;
  data: {
    snapshotRoot: string;
    snapshotPattern: string;
    layouts: TallyhoLayoutConfig[];
    columns: {
      timestamp: string[];
      benchmark: string[];
      category: string[];
      ignore: string[];
    };
  };
  metrics: {
    primary: string[];
    groups: TallyhoMetricGroupConfig[];
    columns: Record<string, TallyhoMetricConfig>;
  };
  ui: TallyhoUiConfig;
  server: {
    port: number;
  };
}

export interface Run {
  benchmark: string;
  category?: string;
  timestamp?: number;
  values: Record<string, number>;
}

export interface BenchmarkEntry {
  benchmark: string;
  category?: string;
  runs: Run[];
  averages: Record<string, number>;
  primaryMetric: string;
  avg: number;
}

export interface SnapshotData {
  index: number;
  description: string;
  gitHash?: string;
  dirName: string;
  label: string;
  benchmarks: BenchmarkEntry[];
}

export interface MetricDefinition {
  key: string;
  label: string;
  group: string;
  kind: MetricKind;
  categories: string[];
}

export interface BenchmarkDataSet {
  sourcePath: string;
  project?: TallyhoProjectConfig;
  ui?: TallyhoUiConfig;
  snapshots: SnapshotData[];
  benchmarks: string[];
  categories: string[];
  metrics: MetricDefinition[];
}
