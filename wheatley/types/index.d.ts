export type Entry = {
  id: string
  /** recap: a short summary Wheatley asks for once a request is done and the person is away */
  kind: 'prompt' | 'note' | 'wheatley' | 'recap' | 'repo'
  /** repo: the project's activity on its git host when the box was added */
  repo?: RepoActivity
  /** repo: added while a request ran (after a git command), so it is drawn inside that request */
  inRequest?: boolean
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

/** One recent event on the project's git host. */
export type RepoEvent = {
  at: number
  /** what it was: a commit's short id and title, a release's name, the branch pushed to */
  text?: string
}

/** The latest activity on the project's GitHub or GitLab repository, fetched at session start. */
export type RepoActivity = {
  host: 'github' | 'gitlab'
  /** owner/repo (GitHub) or group/…/project (GitLab) */
  repo: string
  /** the folder within the repository the session works in, when not its root */
  path?: string
  /** `group`: a GitLab group's wiki, which has no pushes or releases of its own */
  kind?: 'group'
  push?: RepoEvent
  commit?: RepoEvent
  merge?: RepoEvent
  release?: RepoEvent
  /** why some or all of it could not be fetched */
  error?: string
  checkedAt: number
}

declare module 'claude-code' {
  interface PluginState {
    wheatley: {
      entries: Shaped<Entry[]>
      /** how many requests the person has written to Claude Code this session */
      promptCount: number
      /** the project's repository activity; null when the folder has no GitHub or GitLab repository */
      repo: RepoActivity | null
    }
  }
}
