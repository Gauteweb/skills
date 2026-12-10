import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Entry, RepoActivity, RepoEvent } from '../types'
import { fetchRepoActivity } from './repo'

const PANE = 'wheatley'
const TITLE = 'Wheatley'
const entries = atom({ plugin: 'wheatley', key: 'entries' } as const, [], {
  shape: 'entries-2',
})

// How many requests the person has written this session. Counted on its own,
// since the entry list keeps only the latest 300 entries.
const promptCount = atom({ plugin: 'wheatley', key: 'promptCount' } as const, 0)

// The project's latest push, commit, merge and release on GitHub or GitLab, added to the log as
// a Repo box at session start, by /wheatley and after a git command that changes something.
let sessionCwd: string | undefined
let isFetchingRepo = false
let isRepoAgain = false
// Whether a request of the person's is being worked on: a Repo box then goes inside it.
let isRequestRunning = false
async function refreshRepo($: EngineInterface, isStart = false) {
  if (!sessionCwd) return
  if (isFetchingRepo) {
    isRepoAgain = true
    return
  }
  isFetchingRepo = true
  try {
    const found = await fetchRepoActivity($, sessionCwd)
    if (found) {
      const entry: Entry = {
        id: `repo-${found.checkedAt}`,
        kind: 'repo',
        text: '',
        at: found.checkedAt,
        repo: found,
        // Decided now, not when drawn: once the request ends the box must stay where it is.
        ...(isRequestRunning && { inRequest: true }),
      }
      // A resumed session whose log already ends with a Repo box: refresh that one instead.
      await write($, list =>
        isStart && list[list.length - 1]?.kind === 'repo' ? [...list.slice(0, -1), entry] : [...list, entry].slice(-300),
      )
    }
  } catch (err) {
    $.ui.log(`wheatley: repo activity failed: ${String(err)}`, { to: 'debug' })
  } finally {
    isFetchingRepo = false
    if (isRepoAgain) {
      isRepoAgain = false
      void refreshRepo($)
    }
  }
}

// A shell command that changes the repository or its host: the Repo box is shown again after it.
const GIT_CHANGE =
  /\bgit\s+(?:-C\s+\S+\s+)?(?:commit|push|pull|fetch|merge|rebase|tag|cherry-pick|revert|reset|checkout|switch|am)\b|\b(?:glab|gh)\s+(?:mr|pr|release)\s+(?:create|merge|close|reopen|delete|edit|upload)\b/
export const isGitChange = (command: unknown) => typeof command === 'string' && GIT_CHANGE.test(command)

// The figures at the top: when the session began (its first launch, also for a
// resumed session; /clear starts it over) and how full the context window is.
// Absent where the engine has no figure.
async function usage($: EngineInterface) {
  const u = await $.session.usage().catch(() => undefined)
  return { startedAt: u?.startedAt, contextPercent: u?.context.percent }
}

// The timer shows hours and minutes: redraw the pane at each new minute.
let minuteTimer: { cancel: () => void } | undefined
async function armMinuteTick($: EngineInterface) {
  minuteTimer?.cancel()
  const { startedAt } = await usage($)
  const now = await $.clock.now()
  const elapsed = startedAt === undefined ? 0 : now - startedAt
  minuteTimer = $.clock.after(60_000 - (elapsed % 60_000) + 50, () => {
    minuteTimer = undefined
    $.ui.invalidate('ui.render')
    void armMinuteTick($).catch(() => {})
  })
}

const IDLE_MS = 15 * 60 * 1000
const IDLE_TEXT =
  "Wheatley: Sorry, what's going on over there? You know, I'm actually over here, still thinking really hard!"

const hhmm = (ms: number) => {
  const d = new Date(ms)
  const two = (n: number) => String(n).padStart(2, '0')
  return `${two(d.getHours())}:${two(d.getMinutes())}`
}

const duration = (ms: number) => {
  const s = Math.round(ms / 1000)
  if (s < 60) return `${s} s`
  const m = Math.round(s / 60)
  if (m < 60) return `${m} min`
  return `${Math.floor(m / 60)} h ${m % 60} min`
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const dateTime = (ms: number) => {
  const d = new Date(ms)
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${hhmm(ms)}`
}

const ago = (ms: number) => {
  const m = Math.floor(Math.max(0, ms) / 60_000)
  if (m < 1) return 'just now'
  if (m < 60) return `${m} min ago`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h} h ago`
  const d = Math.floor(h / 24)
  return `${d} d ago`
}

const elapsedText = (ms: number) => {
  const m = Math.floor(Math.max(0, ms) / 60_000)
  const h = Math.floor(m / 60)
  return h ? `${h} h ${String(m % 60).padStart(2, '0')} min` : `${m} min`
}

const oneLine = (s: string, max: number) => {
  const t = s.replace(/\s+/g, ' ').trim()
  return t.length > max ? t.slice(0, max - 1) + '…' : t
}

// Prose only: strip code blocks, diffs, tables and other output.
const proseOnly = (text: string): string[] => {
  const withoutFences = text.replace(/```[\s\S]*?(```|$)/g, '')
  const lines = withoutFences
    .split('\n')
    .filter(l => !/^\s*(\+\+\+|---|@@|[+-]\s|\|)/.test(l)) // diff and table lines
    .filter(l => !/^( {4}|\t)/.test(l)) // indented code/output
    .map(l => l.replace(/^\s*(#{1,6}\s+|[-*•]\s+|\d+\.\s+)/, '').trim()) // markdown prefixes
    .filter(Boolean)
  // At most 6 bullets per response.
  return lines.slice(0, 6)
}

// Inline markdown: `code` becomes its own segment; bold, italics and links lose their marks.
type Segment = { text: string; isCode: boolean }
const inlineSegments = (text: string): Segment[] => {
  const plain = (t: string) =>
    t
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1') // [text](url) -> text
      .replace(/(\*\*|__)(.+?)\1/g, '$2') // **bold**
      .replace(/(^|[^\w*])\*(?!\s)(.+?)\*(?!\w)/g, '$1$2') // *italic*
      .replace(/(^|[^\w_])_(?!\s)(.+?)_(?!\w)/g, '$1$2') // _italic_
  return text
    .split(/(`[^`]+`)/g)
    .filter(Boolean)
    .map(part =>
      part.startsWith('`') && part.endsWith('`') && part.length > 2
        ? { text: part.slice(1, -1), isCode: true }
        : { text: plain(part), isCode: false },
    )
}

// Idle timer: restarted on every bit of activity; after 15 quiet minutes
// Wheatley posts one banner, then waits for the next activity.
let idleTimer: { cancel: () => void } | undefined
function armIdle($: EngineInterface) {
  idleTimer?.cancel()
  idleTimer = $.clock.after(IDLE_MS, () => {
    idleTimer = undefined
    void postIdle($)
  })
}

// Recap, like Claude Code's own "※ recap": once a request is done and it has been
// quiet for RECAP_AFTER_MS (the person is away), Wheatley asks a fork of the
// conversation for a short summary and shows it in its own yellow box.
const RECAP_AFTER_MS = 5 * 60 * 1000
const RECAP_PROMPT =
  'The user has stepped away. Write a short recap for when they come back: 1 to 3 plain ' +
  'sentences on what was asked, what is done now and what is left or waiting on them. ' +
  'No heading, no list, no Markdown, and do not write the word "recap". Write in the ' +
  'language the user writes in. You have no tools: answer straight away without thinking it over.'

let recapTimer: { cancel: () => void } | undefined
let isRecapping = false
function armRecap($: EngineInterface, turnId: string, delayMs = RECAP_AFTER_MS) {
  recapTimer?.cancel()
  recapTimer = $.clock.after(Math.max(0, delayMs), () => {
    recapTimer = undefined
    void postRecap($, turnId)
  })
}

async function postRecap($: EngineInterface, turnId: string) {
  isRecapping = true
  try {
    const r = await $.model.fork({ prompt: RECAP_PROMPT })
    const text = r.isAnswered ? r.text.trim() : ''
    if (!text) {
      $.ui.log(`wheatley: no recap (${r.isAnswered ? 'empty reply' : r.reason})`, { to: 'debug' })
      return
    }
    const at = await $.clock.now()
    const entry: Entry = { id: `recap-${turnId}`, kind: 'recap', text, at }
    await write($, list =>
      list.some(x => x.id === entry.id) ? list : [...list, entry].slice(-300),
    )
  } catch (err) {
    $.ui.log(`wheatley: recap failed: ${String(err)}`, { to: 'debug' })
  } finally {
    isRecapping = false
  }
}

// After a reload or resume the module's timers are gone: pick the countdown up again
// for the latest request if it is done and has no recap yet.
async function resumeRecap($: EngineInterface) {
  const list = await read($, entries)
  const last = [...list].reverse().find(x => x.kind === 'prompt')
  if (!last?.isDone || list.some(x => x.id === `recap-${last.id}`)) return
  const doneAt = last.at + (last.durationMs ?? 0)
  const now = await $.clock.now()
  armRecap($, last.id, RECAP_AFTER_MS - (now - doneAt))
}

// Auto-scroll: the pane follows new entries to the bottom unless the person has
// scrolled up to read something; scrolling back to the bottom resumes following.
let isFollowing = true
let followTimer: { cancel: () => void } | undefined
function followEnd($: EngineInterface) {
  if (!isFollowing) return
  const toEnd = () => {
    if (isFollowing) void $.ui.scroll({ in: PANE, to: 'end' }).catch(() => {})
  }
  toEnd()
  // Once more after the redraw, so the end is that of the new, taller tree.
  followTimer?.cancel()
  followTimer = $.clock.after(150, () => {
    followTimer = undefined
    toEnd()
  })
}

// Adds entries (or rewrites the list) and keeps the pane at the bottom.
async function write($: EngineInterface, fn: (list: Entry[]) => Entry[]) {
  await update($, entries, fn)
  followEnd($)
}

async function postIdle($: EngineInterface) {
  const at = await $.clock.now()
  const entry: Entry = { id: `idle-${at}`, kind: 'wheatley', text: IDLE_TEXT, at }
  await write($, list => [...list, entry].slice(-300)).catch(() => {})
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    sessionCwd = e.cwd
    void refreshRepo($, true)
    armIdle($)
    void resumeRecap($).catch(() => {})
    // A session from before the counter existed: start from the requests it already shows.
    void read($, entries)
      .then(async list => {
        const prompts = list.filter(x => x.kind === 'prompt').length
        await update($, promptCount, n => (n ? n : prompts))
      })
      .then(() => armMinuteTick($))
      .catch(() => {})
    await $.command.register({
      name: 'wheatley',
      description: "Show the panel with Claude's progress comments",
    })
    void $.ui.open({ id: PANE, title: TITLE }).then(() => followEnd($)).catch(() => {})
    return next(e)
  })

  on('command.run', { command: 'wheatley' }, async $ => {
    await $.ui.open({ id: PANE, title: TITLE })
    isFollowing = true
    followEnd($)
    void refreshRepo($)
    return { text: 'Wheatley panel opened.' }
  })

  // After a git commit, push, merge and the like, show the Repo box again with what changed.
  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const result = await next(e)
    if (isGitChange((e as { command?: unknown }).command)) void refreshRepo($)
    return result
  })

  // New user request: a heading so comments are grouped per task.
  on('turn.start', async ($, e, next) => {
    if (isRecapping) return next(e)
    if (!e.agentId) {
      isRequestRunning = true
      recapTimer?.cancel()
      recapTimer = undefined
    }
    if (!e.agentId && e.text.trim()) {
      const at = await $.clock.now()
      const entry: Entry = { id: e.turnId, kind: 'prompt', text: oneLine(e.text, 1000), at }
      await write($, list => [...list, entry].slice(-300)).catch(() => {})
      await update($, promptCount, n => (n ?? 0) + 1).catch(() => {})
    }
    armIdle($)
    return next(e)
  })

  // Each model response in the main loop: keep only the visible text (no tool calls/thinking).
  // A response that calls no tools is the final answer of the request.
  on('turn.step', async function* ($, e, next) {
    const result = yield* next(e)
    if (isRecapping) return result
    armIdle($)
    if (!e.agentId && result?.answer) {
      const parts = proseOnly(result.answer)
      if (parts.length) {
        const at = await $.clock.now()
        const step = `${e.turnId}-${e.index}`
        const isFinal = result.toolUses.length === 0
        const added: Entry[] = parts.map((text, i) => ({
          id: `${step}-${i}`,
          kind: 'note',
          text,
          at,
          step,
          isFinal,
        }))
        await write($, list => [...list, ...added].slice(-300)).catch(() => {})
      }
    }
    return result
  })

  // The request is finished: its group is no longer the active one.
  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    if (!e.agentId && !isRecapping) {
      isRequestRunning = false
      armRecap($, e.turnId)
      await write($, list =>
        list.map(x => (x.kind === 'prompt' && x.id === e.turnId ? { ...x, isDone: true, durationMs: e.durationMs } : x)),
      ).catch(() => {})
    }
    return result
  })

  // The context fill moved (measured after each main-thread turn): draw it anew.
  on('session.measure', async ($, e, next) => {
    if (e.changed.includes('context')) $.ui.invalidate('ui.render')
    return next(e)
  })

  // The person's own scrolling decides whether the pane keeps following the end.
  on('ui.scroll', { requestId: PANE }, async ($, e, next) => {
    if (e.origin.kind === 'person') {
      const lastOffset = Math.max(0, e.contentRows - e.bodyRows)
      isFollowing = e.offset >= lastOffset - 1
    }
    return next(e)
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text } = $.ui.resolve(e)
    const list = await read($, entries)
    const count = await read($, promptCount)
    const hasRepo = list.some(x => x.kind === 'repo')
    const { startedAt, contextPercent } = await usage($)
    const now = startedAt === undefined && !hasRepo ? 0 : await $.clock.now().catch(() => startedAt ?? 0)
    const contextColor =
      contextPercent === undefined ? 'gray' : contextPercent >= 80 ? 'redBright' : contextPercent >= 50 ? 'yellowBright' : 'greenBright'
    const rows = e.viewport?.rows ?? 24
    const width = e.props?.bodyColumns
    const shown = list.slice(-Math.max(3, Math.floor(rows / 2)))

    // One group per user prompt: the prompt and the comments that follow it.
    // A Repo box from a git command in a running request sits in that request; any other on its own.
    type Group = { prompt?: Entry; wheatley?: Entry; repo?: Entry; notes: Entry[] }
    const groups: Group[] = []
    for (const entry of shown) {
      const last = groups[groups.length - 1]
      if (entry.kind === 'wheatley') groups.push({ wheatley: entry, notes: [] })
      else if (entry.kind === 'repo' && !(entry.inRequest && last?.prompt)) groups.push({ repo: entry, notes: [] })
      else if (entry.kind === 'prompt') groups.push({ prompt: entry, notes: [] })
      else if (last?.wheatley || last?.repo) groups.push({ notes: [entry] })
      else if (last) last.notes.push(entry)
      else groups.push({ notes: [entry] })
    }

    // The latest request stays bright until the next one arrives; older ones are grey.
    let lastPrompt = -1
    groups.forEach((g, i) => {
      if (g.prompt) lastPrompt = i
    })
    const isActive = (i: number) => i === lastPrompt || lastPrompt === -1

    const inline = (text: string, isDim: boolean) =>
      inlineSegments(text).map(seg =>
        seg.isCode ? (
          <Text color={isDim ? 'gray' : 'cyan'}>{seg.text}</Text>
        ) : (
          seg.text
        ),
      )

    const noteRow = (entry: Entry, prev: Entry | undefined, dim: boolean) => {
      // The time once per step: on the first comment of each model response.
      const showTime = entry.step
        ? prev?.step !== entry.step
        : !prev || hhmm(prev.at) !== hhmm(entry.at)
      return (
        <Box flexDirection="row">
          <Text dimColor>{showTime ? `${hhmm(entry.at)} ` : '      '}</Text>
          {entry.isFinal ? (
            <Text color={dim ? 'gray' : 'greenBright'}>✓ </Text>
          ) : (
            <Text dimColor={dim}>• </Text>
          )}
          <Box flexShrink={1}>
            <Text maxLines={4} dimColor={dim}>
              {inline(entry.text, dim)}
            </Text>
          </Box>
        </Box>
      )
    }

    const recapBox = (entry: Entry, dim: boolean) => (
      <Box borderStyle="round" borderColor={dim ? 'gray' : 'yellow'} paddingX={1} marginTop={1}>
        <Text color={dim ? 'gray' : 'yellowBright'} wrap="wrap">
          {inline(entry.text, dim)}
        </Text>
      </Box>
    )

    const banner = (text: string, at?: number) => (
      <Box
        borderStyle="round"
        borderColor="yellow"
        paddingX={1}
        width={width}
        flexDirection="row"
        alignItems="center"
      >
        {/* Small round surveillance camera, drawn with half blocks. */}
        <Box flexDirection="column" flexShrink={0} marginRight={2}>
          <Text color="white">{' ▄▀▀▀▄ '}</Text>
          <Box flexDirection="row">
            <Text color="white">{'█ '}</Text>
            <Text color="cyan">▄▄▄</Text>
            <Text color="white">{' █'}</Text>
          </Box>
          <Box flexDirection="row">
            <Text color="white">{'█ '}</Text>
            <Text color="cyan">▀</Text>
            <Text bold color="blueBright">●</Text>
            <Text color="cyan">▀</Text>
            <Text color="white">{' █'}</Text>
          </Box>
          <Text color="white">{' ▀▄▄▄▀ '}</Text>
        </Box>
        <Box flexShrink={1}>
          <Text bold color="greenBright" wrap="wrap">
            {at !== undefined ? `${hhmm(at)} ` : ''}
            {text}
          </Text>
        </Box>
      </Box>
    )

    // The project's latest activity on its git host.
    const repoRow = (label: string, ev: RepoEvent | undefined) => (
      <Box flexDirection="row">
        <Text dimColor>{label.padEnd(9)}</Text>
        {ev ? (
          <Box flexShrink={1} flexDirection="row">
            <Text bold color="cyan">{dateTime(ev.at)}</Text>
            <Text dimColor> · {ago(now - ev.at)}</Text>
            {ev.text && (
              <Box flexShrink={1}>
                <Text wrap="truncate-end"> {ev.text}</Text>
              </Box>
            )}
          </Box>
        ) : (
          <Text dimColor>none</Text>
        )}
      </Box>
    )
    // On its own it is as wide as the pane; in a request it sits inside, like a recap.
    const repoBox = (repo: RepoActivity, isInside: boolean, dim: boolean) => (
      <Box
        borderStyle="round"
        borderColor={dim ? 'gray' : 'yellow'}
        paddingX={1}
        flexDirection="column"
        {...(isInside ? { marginTop: 1 } : { width })}
      >
        <Text wrap="truncate-end">
          <Text bold color="greenBright">{repo.host === 'github' ? 'GitHub' : 'GitLab'}</Text>
          <Text dimColor> · </Text>
          {repo.repo}
          {repo.path && <Text dimColor> / {repo.path}</Text>}
          {repo.kind === 'group' && <Text dimColor> · group wiki</Text>}
        </Text>
        {repo.kind !== 'group' && repoRow('Push', repo.push)}
        {repoRow(repo.kind === 'group' ? 'Wiki edit' : repo.path ? 'Commit*' : 'Commit', repo.commit)}
        {repoRow(repo.host === 'github' ? 'Merge PR' : 'Merge MR', repo.merge)}
        {repo.kind !== 'group' && repoRow('Release', repo.release)}
        {repo.path && <Text dimColor>* the latest commit touching {repo.path}/</Text>}
        {repo.error && <Text color="yellowBright" wrap="wrap">⚠ {repo.error}</Text>}
      </Box>
    )

    return (
      <Box flexDirection="column" width={width}>
        {banner(
          "Wheatley: Aw. Bless your little primate brain. I'm not actually in the room with you. Am I? " +
            "Technology. It's complicated. Can't hurt the big god face.",
        )}
        <Box borderStyle="round" borderColor="yellow" paddingX={1} width={width} flexDirection="row">
          <Text dimColor>
            Dialogs: <Text bold color="cyan">{String(count)}</Text>
          </Text>
          <Text dimColor>
            {'   ·   '}Session: <Text bold color="cyan">{elapsedText(startedAt === undefined ? 0 : now - startedAt)}</Text>
          </Text>
          <Text dimColor>
            {'   ·   '}Context:{' '}
            <Text bold color={contextColor}>{contextPercent === undefined ? '–' : `${contextPercent} %`}</Text>
          </Text>
        </Box>
        {/* Only the log below scrolls: the welcome banner above always stays in view. */}
        <Box flexDirection="column" overflowY="scroll">
          {list.length === 0 && <Text dimColor>No comments yet.</Text>}
          {groups.map((group, gi) => {
            if (group.wheatley) return banner(group.wheatley.text, group.wheatley.at)
            if (group.repo?.repo) return repoBox(group.repo.repo, false, false)
            const active = isActive(gi)
            const dim = !active
            return (
              <Box
                flexDirection="column"
                borderStyle="round"
                borderColor={active ? 'yellow' : 'gray'}
                paddingX={1}
                width={width}
              >
                {group.prompt && (
                  <Text bold={active} color={active ? 'cyan' : 'gray'} wrap="wrap" maxLines={2}>
                    › {group.prompt.text}
                    {group.prompt.durationMs !== undefined && (
                      <Text dimColor bold={false}> · {duration(group.prompt.durationMs)}</Text>
                    )}
                  </Text>
                )}
                {group.notes.map((entry, ni) =>
                  entry.kind === 'recap'
                    ? recapBox(entry, dim)
                    : entry.kind === 'repo'
                      ? entry.repo && repoBox(entry.repo, true, dim)
                      : noteRow(entry, group.notes[ni - 1], dim),
                )}
              </Box>
            )
          })}
        </Box>
      </Box>
    )
  })
}
