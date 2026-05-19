import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, test } from "vitest";

import { parseCSV } from "../src/csv";
import { loadBenchmarkData } from "../src/data";
import type { BenchmarkDataSet, MetricKind } from "../src/types";

describe("benchmark data loading", () => {
  test("parseCSV handles quoted cells and trims unquoted cells", () => {
    expect(parseCSV('a,b\n1, 2\n"x,y",3\n')).toEqual([
      ["a", "b"],
      ["1", "2"],
      ["x,y", "3"],
    ]);
  });

  test("loads flat CSV snapshots and classifies known metrics", () => {
    usingFixture((root) => {
      writeFile(
        root,
        "001_lower_on_every_exec_034046a/dotimes_100.csv",
        [
          "timestamp,benchmark,parse_time_ms,lower_time_ms,exec_time_ms,unaccounted_time_ms,total_time_ms,eval_path,exec_path,rtval_cons",
          "100,dotimes_100,1,2,10,0,13,4,5,6",
          "101,dotimes_100,1,2,14,0,17,6,7,8",
        ].join("\n"),
      );
      writeFile(
        root,
        "002_exec_path_as_default_744b0a7/dotimes_100.csv",
        [
          "timestamp,benchmark,parse_time_ms,lower_time_ms,exec_time_ms,unaccounted_time_ms,total_time_ms,eval_path,exec_path,rtval_cons",
          "200,dotimes_100,1,2,20,0,23,8,9,10",
        ].join("\n"),
      );

      const data = loadBenchmarkData(root);

      expect(data.snapshots).toHaveLength(2);
      expect(data.categories).toEqual([]);
      expect(data.benchmarks).toEqual(["dotimes_100"]);
      expect(data.snapshots[0].label).toBe("001 lower on every exec");
      expect(data.snapshots[0].gitHash).toBe("034046a");

      const entry = data.snapshots[0].benchmarks[0];
      expect(entry.benchmark).toBe("dotimes_100");
      expect(entry.primaryMetric).toBe("exec_time_ms");
      expect(entry.avg).toBe(12);
      expect(entry.averages.rtval_cons).toBe(7);

      expectMetric(data, "exec_time_ms", {
        label: "Exec time",
        group: "Time",
        kind: "time",
        categories: [],
      });
      expectMetric(data, "rtval_cons", {
        label: "RTVal cons",
        group: "Allocation",
        kind: "count",
        categories: [],
      });
    });
  });

  test("loads nested category snapshots and keeps metadata out of metrics", () => {
    usingFixture((root) => {
      writeFile(
        root,
        "001_style_resolution_baseline/layout/layout_120_mixed_children.csv",
        [
          "timestamp,goalpost,run,category,benchmark,iterations,total_time_ms,mean_time_ms,layout_children_calls,style_view_cache_hits",
          "1000,001_style_resolution_baseline,history,layout,layout_120_mixed_children,1000,100,0.1,5,0",
          "1001,001_style_resolution_baseline,history,layout,layout_120_mixed_children,1000,120,0.12,7,0",
        ].join("\n"),
      );
      writeFile(
        root,
        "001_style_resolution_baseline/appfixture/appfixture_frame_cycle.csv",
        [
          "timestamp,goalpost,run,category,benchmark,iterations,total_time_ms,mean_time_ms,render_view_calls,event_handler_invocations",
          "1002,001_style_resolution_baseline,history,appfixture,appfixture_frame_cycle,50,500,10,25,2",
        ].join("\n"),
      );
      writeFile(
        root,
        "002_style_theme_view_cache/layout/layout_120_mixed_children.csv",
        [
          "timestamp,goalpost,run,category,benchmark,iterations,total_time_ms,mean_time_ms,layout_children_calls,style_view_cache_hits,style_view_cache_misses",
          "2000,002_style_theme_view_cache,history,layout,layout_120_mixed_children,1000,80,0.08,4,99,1",
        ].join("\n"),
      );

      const data = loadBenchmarkData(root);

      expect(data.snapshots).toHaveLength(2);
      expect(data.categories).toEqual(["appfixture", "layout"]);
      expect(data.benchmarks).toEqual([
        "appfixture/appfixture_frame_cycle",
        "layout/layout_120_mixed_children",
      ]);

      const layout = data.snapshots[0].benchmarks.find(
        (entry) => entry.category === "layout",
      );
      expect(layout).toBeDefined();
      expect(layout?.benchmark).toBe("layout/layout_120_mixed_children");
      expect(layout?.primaryMetric).toBe("mean_time_ms");
      expect(layout?.avg).toBe(0.11);
      expect(layout?.averages.layout_children_calls).toBe(6);
      expect(layout?.averages.goalpost).toBeUndefined();
      expect(layout?.averages.run).toBeUndefined();

      expectMetric(data, "mean_time_ms", {
        label: "Mean time",
        group: "Time",
        kind: "time",
        categories: ["appfixture", "layout"],
      });
      expectMetric(data, "render_view_calls", {
        label: "Render view calls",
        group: "Rendering",
        kind: "count",
        categories: ["appfixture"],
      });
      expectMetric(data, "style_view_cache_hits", {
        label: "Style view cache hits",
        group: "Style",
        kind: "other",
        categories: ["layout"],
      });
    });
  });

  test("supports headerless CSV column order", () => {
    usingFixture((root) => {
      writeFile(
        root,
        "001_headerless_baseline_abcdef0/headerless.csv",
        ["100,headerless,1,2,30,4,37", "101,headerless,1,2,40,4,47"].join("\n"),
      );

      const data = loadBenchmarkData(root);
      const entry = data.snapshots[0].benchmarks[0];

      expect(entry.primaryMetric).toBe("exec_time_ms");
      expect(entry.avg).toBe(35);
      expect(entry.averages.total_time_ms).toBe(42);
    });
  });

  test("loads from tallyho.json with layout/column overrides and explicit metric metadata", () => {
    usingFixture((root) => {
      writeConfig(root, "tallyho.json", {
        version: 1,
        project: {
          name: "Custom bench",
          description: "Config-driven metadata",
        },
        data: {
          snapshotPattern: "^(?<index>\\d+)_(?<description>.+)$",
          layouts: [
            { glob: "{snapshot}/*.csv" },
            { glob: "{snapshot}/{category}/*.csv", categoryFromPath: true },
          ],
          columns: {
            timestamp: ["ts"],
            benchmark: ["name"],
            category: ["suite"],
            ignore: ["discard"],
          },
        },
        metrics: {
          primary: ["delta_ms", "exec_time_ms", "total_time_ms"],
          groups: [
            { id: "time", label: "Time", order: 10 },
            { id: "other", label: "Other", order: 20 },
          ],
          columns: {
            delta_ms: {
              label: "Delta time",
              group: "time",
              kind: "time",
              unit: "ms",
            },
            style_view_cache_misses: {
              label: "Style cache misses",
              group: "other",
              kind: "bytes",
              unit: "B",
            },
          },
        },
        ui: {
          defaultView: "single",
          defaultGroups: ["Time", "Other"],
          defaultMetrics: ["delta_ms"],
        },
      });

      writeFile(
        root,
        "001_case_layout/alpha.csv",
        [
          "name,ts,suite,delta_ms,style_view_cache_misses,layout_children_calls",
          "bench_a,11,layout,7.5,128,2",
          "bench_a,12,layout,9.0,132,3",
        ].join("\n"),
      );

      const data = loadBenchmarkData(root);
      expect(data.project).toEqual({
        name: "Custom bench",
        description: "Config-driven metadata",
      });
      expect(data.ui?.defaultView).toBe("single");
      expect(data.snapshots[0].dirName).toBe("001_case_layout");
      expect(data.snapshots[0].benchmarks).toHaveLength(1);

      const benchmark = data.snapshots[0].benchmarks[0];
      expect(benchmark.benchmark).toBe("layout/bench_a");
      expect(benchmark.primaryMetric).toBe("delta_ms");
      expect(benchmark.averages.delta_ms).toBe(8.25);

      expectMetric(data, "delta_ms", {
        label: "Delta time",
        group: "Time",
        kind: "time",
        categories: ["layout"],
      });
      expectMetric(data, "style_view_cache_misses", {
        label: "Style cache misses",
        group: "Other",
        kind: "bytes",
        categories: ["layout"],
      });
      expect(data.ui?.defaultMetrics).toEqual(["delta_ms"]);
    });
  });

  test("infers nested snapshot root when benchmarks are wrapped in a single folder", () => {
    usingFixture((root) => {
      writeFile(
        root,
        "dataset/001_nested_root_case/nested.csv",
        [
          "timestamp,benchmark,total_time_ms,layout_children_calls",
          "100,alpha,4,3",
        ].join("\n"),
      );

      const data = loadBenchmarkData(root);

      expect(data.snapshots).toHaveLength(1);
      expect(data.snapshots[0].dirName).toBe("001_nested_root_case");
      expect(data.snapshots[0].benchmarks[0].benchmark).toBe("alpha");
      expect(
        data.snapshots[0].benchmarks[0].averages.layout_children_calls,
      ).toBe(3);
    });
  });

  test("uses explicit data.snapshotRoot when provided in tallyho.json", () => {
    usingFixture((root) => {
      writeConfig(root, "tallyho.json", {
        data: {
          snapshotRoot: "dataset",
        },
      });

      writeFile(
        root,
        "dataset/001_explicit_root_case/explicit.csv",
        ["timestamp,benchmark,total_time_ms", "100,alpha,10"].join("\n"),
      );

      const data = loadBenchmarkData(root);

      expect(data.sourcePath).toBe(join(root, "dataset"));
      expect(data.snapshots).toHaveLength(1);
      expect(data.snapshots[0].dirName).toBe("001_explicit_root_case");
      expect(data.snapshots[0].benchmarks[0].benchmark).toBe("alpha");
    });
  });
});

function expectMetric(
  data: BenchmarkDataSet,
  key: string,
  expected: {
    label: string;
    group: string;
    kind: MetricKind;
    categories: string[];
  },
): void {
  const metric = data.metrics.find((item) => item.key === key);
  expect(metric, `expected metric ${key}`).toBeDefined();
  expect(metric?.label).toBe(expected.label);
  expect(metric?.group).toBe(expected.group);
  expect(metric?.kind).toBe(expected.kind);
  expect(metric?.categories).toEqual(expected.categories);
}

function usingFixture(callback: (root: string) => void): void {
  const root = mkdtempSync(join(tmpdir(), "tallyho-test-"));
  try {
    callback(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function writeFile(root: string, relativePath: string, content: string): void {
  const filePath = join(root, relativePath);
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, `${content}\n`);
}

function writeConfig(root: string, relativePath: string, value: unknown): void {
  writeFile(root, relativePath, JSON.stringify(value, null, 2));
}
