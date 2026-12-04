import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Entry } from '../types'

const PANE = 'wheatley'
const TITLE = 'Wheatley'
const entries = atom({ plugin: 'wheatley', key: 'entries' } as const, [], {
  shape: 'entries-2',
})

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
    await update($, entries, list =>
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

async function postIdle($: EngineInterface) {
  const at = await $.clock.now()
  const entry: Entry = { id: `idle-${at}`, kind: 'wheatley', text: IDLE_TEXT, at }
  await update($, entries, list => [...list, entry].slice(-300)).catch(() => {})
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    armIdle($)
    void resumeRecap($).catch(() => {})
    await $.command.register({
      name: 'wheatley',
      description: "Show the panel with Claude's progress comments",
    })
    void $.ui.open({ id: PANE, title: TITLE })
    return next(e)
  })

  on('command.run', { command: 'wheatley' }, async $ => {
    await $.ui.open({ id: PANE, title: TITLE })
    return { text: 'Wheatley panel opened.' }
  })

  // New user request: a heading so comments are grouped per task.
  on('turn.start', async ($, e, next) => {
    if (isRecapping) return next(e)
    if (!e.agentId) {
      recapTimer?.cancel()
      recapTimer = undefined
    }
    if (!e.agentId && e.text.trim()) {
      const at = await $.clock.now()
      const entry: Entry = { id: e.turnId, kind: 'prompt', text: oneLine(e.text, 1000), at }
      await update($, entries, list => [...list, entry].slice(-300)).catch(() => {})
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
        await update($, entries, list => [...list, ...added].slice(-300)).catch(() => {})
      }
    }
    return result
  })

  // The request is finished: its group is no longer the active one.
  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    if (!e.agentId && !isRecapping) {
      armRecap($, e.turnId)
      await update($, entries, list =>
        list.map(x => (x.kind === 'prompt' && x.id === e.turnId ? { ...x, isDone: true, durationMs: e.durationMs } : x)),
      ).catch(() => {})
    }
    return result
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text } = $.ui.resolve(e)
    const list = await read($, entries)
    const rows = e.viewport?.rows ?? 24
    const width = e.props?.bodyColumns
    const shown = list.slice(-Math.max(3, Math.floor(rows / 2)))

    // One group per user prompt: the prompt and the comments that follow it.
    type Group = { prompt?: Entry; wheatley?: Entry; notes: Entry[] }
    const groups: Group[] = []
    for (const entry of shown) {
      const last = groups[groups.length - 1]
      if (entry.kind === 'wheatley') groups.push({ wheatley: entry, notes: [] })
      else if (entry.kind === 'prompt') groups.push({ prompt: entry, notes: [] })
      else if (last?.wheatley) groups.push({ notes: [entry] })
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

    return (
      <Box flexDirection="column" width={width}>
        {banner(
          "Wheatley: Aw. Bless your little primate brain. I'm not actually in the room with you. Am I? " +
            "Technology. It's complicated. Can't hurt the big god face.",
        )}
        {list.length === 0 && <Text dimColor>No comments yet.</Text>}
        {groups.map((group, gi) => {
          if (group.wheatley) return banner(group.wheatley.text, group.wheatley.at)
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
                entry.kind === 'recap' ? recapBox(entry, dim) : noteRow(entry, group.notes[ni - 1], dim),
              )}
            </Box>
          )
        })}
      </Box>
    )
  })
}
