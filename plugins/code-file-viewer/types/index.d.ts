export type Mode = 'diff' | 'file'
/** `diff` は差分の hunk。差分が無い時は ''、git が答えない時（repo の外・追跡外・バイナリ）は null、まだ取っていない時は無い */
export type Target = { path: string; line?: number; mode: Mode; diff?: string | null }

declare module 'claude-code' {
  interface PluginState {
    'code-file-viewer': { target: Shaped<Target | null> }
  }
}
