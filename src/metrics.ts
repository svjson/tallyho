import { MetricDefinition, MetricKind } from './types';

const FIELD_LABELS: Record<string, string> = {
  exec_time_ms: 'Exec time',
  total_time_ms: 'Total time',
  mean_time_ms: 'Mean time',
  iterations: 'Iterations',
  single_lowering_total_time_ms: 'Total, single lower',
  parse_time_ms: 'Parse time',
  lower_time_ms: 'Lower time',
  unaccounted_time_ms: 'Unaccounted time',
  lower_time_per_iter_ms: 'Lower time per iter',
  eval_path: 'Eval path',
  exec_path: 'Exec path',
  rtval_cons: 'RTVal cons',
  rtvw_cons: 'RTVal wrapper cons',
  lit_cons: 'Literal cons',
  look_cons: 'Lookup cons',
  to_ast: 'To AST',
  to_rt: 'To RT',
  uf_cons: 'User fn cons',
  uf_rt_cons: 'User fn RT cons',
  uf_ast_cons: 'User fn AST cons',
  uf_rt_inv: 'User fn RT invocations',
  uf_ast_inv: 'User fn AST invocations',
  lowered_expr: 'Exprs lowered',
  lowered_lit: 'Literals lowered',
  lower_exec_res: 'Exec resolved',
  lower_exec_unres: 'Exec unresolved',
  setup_lowered_expr: 'Setup exprs lowered',
  setup_lowered_lit: 'Setup literals lowered',
  setup_lower_exec_res: 'Setup exec resolved',
  setup_lower_exec_unres: 'Setup exec unresolved',
  runtime_push_mode_calls: 'Runtime push mode calls',
  runtime_pop_mode_calls: 'Runtime pop mode calls',
  runtime_render_mode_calls: 'Runtime render mode calls',
  runtime_update_mode_calls: 'Runtime update mode calls',
  render_view_calls: 'Render view calls',
  render_view_nodes: 'Render view nodes',
  render_hook_calls: 'Render hook calls',
  event_handler_invocations: 'Event handler invocations',
  events_bubbled: 'Events bubbled',
  layout_view_tree_calls: 'Layout view tree calls',
  layout_view_tree_nodes: 'Layout view tree nodes',
  layout_children_calls: 'Layout children calls',
  layout_children_items: 'Layout children items',
  layout_content_size_hook_calls: 'Layout content size hook calls',
  layout_natural_size_cache_hits: 'Layout natural size cache hits',
  style_view_cache_hits: 'Style view cache hits',
  style_view_cache_misses: 'Style view cache misses',
  ui_style_allocations: 'UI style allocations',
  ui_style_default_constructed: 'UI style default constructed',
  ui_style_copied: 'UI style copied',
  ui_style_assigned: 'UI style assigned',
  ui_style_hover_allocations: 'UI style hover allocations',
  ui_style_focus_within_allocations: 'UI style focus-within allocations',
  ui_style_focus_allocations: 'UI style focus allocations',
  style_resolve_calls: 'Style resolve calls',
  style_variant_apply_calls: 'Style variant apply calls',
  style_layer_resolve_calls: 'Style layer resolve calls',
  runtime_style_source_resolve_calls: 'Runtime style source resolve calls',
  theme_matching_calls: 'Theme matching calls',
  theme_rule_match_checks: 'Theme rule match checks',
  theme_rules_matched: 'Theme rules matched',
};

const TIME_HINTS = ['time', '_ms', 'duration', 'elapsed', 'latency', 'frame_ms'];
const RATIO_HINTS = ['ratio', 'percent', 'pct', 'rate'];
const COUNT_HINTS = [
  'count', 'cons', 'alloc', 'inv', 'path', 'calls', 'samples',
  'frames', 'draws', 'nodes', 'events', 'items',
];

export const PRIMARY_METRIC_CANDIDATES = [
  'exec_time_ms',
  'mean_time_ms',
  'total_time_ms',
  'mean_ms',
  'avg_ms',
  'median_ms',
  'time_ms',
  'duration_ms',
  'elapsed_ms',
  'frame_time_ms',
  'cpu_ms',
  'wall_ms',
];

export function labelForMetric(key: string): string {
  if (FIELD_LABELS[key]) return FIELD_LABELS[key];
  return key
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, ch => ch.toUpperCase());
}

export function classifyMetric(key: string): Pick<MetricDefinition, 'group' | 'kind'> {
  const lower = key.toLowerCase();
  const kind = metricKind(lower);

  if (lower.includes('parse') || lower.includes('lower') || lower.includes('exec') || lower.includes('total')) {
    return { group: kind === 'time' ? 'Time' : 'Execution' , kind };
  }
  if (lower.includes('setup') || lower.includes('preload')) return { group: 'Setup', kind };
  if (lower.includes('alloc') || lower.includes('cons') || lower.includes('bytes')) return { group: 'Allocation', kind };
  if (lower.startsWith('uf_') || lower.includes('user_fn') || lower.includes('user_function')) return { group: 'User Function', kind };
  if (lower.includes('style') || lower.includes('theme')) return { group: 'Style', kind };
  if (lower.includes('event')) return { group: 'Events', kind };
  if (lower.includes('runtime')) return { group: 'Runtime', kind };
  if (lower.includes('render') || lower.includes('draw') || lower.includes('frame') || lower.includes('layout')) return { group: 'Rendering', kind };
  if (kind === 'time') return { group: 'Time', kind };
  if (kind === 'ratio') return { group: 'Ratios', kind };
  if (kind === 'count') return { group: 'Counters', kind };
  return { group: 'Other', kind };
}

function metricKind(lowerKey: string): MetricKind {
  if (TIME_HINTS.some(h => lowerKey.includes(h))) return 'time';
  if (RATIO_HINTS.some(h => lowerKey.includes(h))) return 'ratio';
  if (lowerKey.includes('bytes')) return 'bytes';
  if (COUNT_HINTS.some(h => lowerKey.includes(h))) return 'count';
  return 'other';
}

export function choosePrimaryMetric(keys: string[], preferred: string[] = []): string {
  for (const candidate of preferred) {
    if (keys.includes(candidate)) return candidate;
  }
  for (const candidate of PRIMARY_METRIC_CANDIDATES) {
    if (keys.includes(candidate)) return candidate;
  }
  const time = keys.find(k => classifyMetric(k).kind === 'time');
  return time ?? keys[0] ?? 'value';
}
