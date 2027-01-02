export const GURAT_AI_TOOL_NAMES = [
  'get_gurat_capabilities',
  'inspect_scene',
  'capture_viewport',
  'list_brushes',
  'get_object_details',
  'configure_tool',
  'draw_strokes',
  'draw_shapes',
  'extrude_shape',
  'add_house',
  'add_mountain_range',
  'add_tree',
  'draw_vector_paths',
  'create_fill_regions',
  'paint_pixel_layer',
  'create_custom_brush',
  'manage_canvases_and_layers',
  'manage_3d_guides',
  'manage_volumes_and_assets',
  'manage_measurements_and_guides_2d',
  'transform_objects',
  'apply_group_modifiers',
  'undo_redo',
  'set_camera',
  'fit_camera',
  'manage_bookmarks',
  'set_environment_and_lights',
  'manage_animation',
  'manage_storyboard_and_audio',
  'manage_comic',
  'manage_projects',
  'export_artwork',
  'run_studio_batch',
] as const;

export type GuratAiToolName = (typeof GURAT_AI_TOOL_NAMES)[number];

export type ToolExecutionMode = 'live' | 'cloud' | 'local-file';

export type ToolSafetyCategory = 'read' | 'mutate' | 'export' | 'project';

export type ToolErrorCode =
  | 'INVALID_ARGS'
  | 'NOT_FOUND'
  | 'READ_ONLY_VIEWER'
  | 'REQUIRES_LIVE_BROWSER'
  | 'PROJECT_TOO_LARGE_FOR_HEADLESS'
  | 'PAYLOAD_TOO_LARGE'
  | 'LIVE_TAB_DISCONNECTED'
  | 'EXECUTION_FAILED'
  | 'FORBIDDEN';

export interface ToolImagePayload {
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
  base64: string;
  width?: number;
  height?: number;
}

export interface ToolDiffSummary {
  createdIds?: string[];
  updatedIds?: string[];
  deletedIds?: string[];
}

export interface ToolCallResult {
  ok: boolean;
  tool: GuratAiToolName;
  executionMode?: ToolExecutionMode;
  summary: string;
  data?: Record<string, unknown>;
  images?: ToolImagePayload[];
  diff?: ToolDiffSummary;
  undoStepsPushed?: number;
  errorCode?: ToolErrorCode;
  error?: string;
}

export interface GuratCommandExecutor {
  readonly mode: ToolExecutionMode;
  execute(tool: GuratAiToolName, rawArgs: unknown): Promise<ToolCallResult>;
}
