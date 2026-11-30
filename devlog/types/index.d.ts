export type Entry = { id: string; kind: 'prompt' | 'note'; text: string; at: number }

declare module 'claude-code' {
  interface PluginState {
    devlog: { entries: Shaped<Entry[]> }
  }
}
