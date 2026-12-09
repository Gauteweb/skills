export type Entry = {
  id: string
  /** recap: a short summary Wheatley asks for once a request is done and the person is away */
  kind: 'prompt' | 'note' | 'wheatley' | 'recap'
  text: string
  at: number
  /** note: the model response it came from, `${turnId}-${index}` */
  step?: string
  /** note: from the response that ended the request (no tool calls) */
  isFinal?: boolean
  /** prompt: the request has finished */
  isDone?: boolean
  /** prompt: how long the request took, once it finished */
  durationMs?: number
}

declare module 'claude-code' {
  interface PluginState {
    wheatley: {
      entries: Shaped<Entry[]>
      /** how many requests the person has written to Claude Code this session */
      promptCount: number
    }
  }
}
