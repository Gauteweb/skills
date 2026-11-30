import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import type { Entry } from '../types'

const PANE = 'devlog'
const TITLE = 'Devlog'
const entries = atom({ plugin: 'devlog', key: 'entries' } as const, [], {
  shape: 'entries-2',
})

const hhmm = (ms: number) => {
  const d = new Date(ms)
  const two = (n: number) => String(n).padStart(2, '0')
  return `${two(d.getHours())}:${two(d.getMinutes())}`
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

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'devlog',
      description: "Show the panel with Claude's progress comments",
    })
    void $.ui.open({ id: PANE, title: TITLE })
    return next(e)
  })

  on('command.run', { command: 'devlog' }, async $ => {
    await $.ui.open({ id: PANE, title: TITLE })
    return { text: 'Devlog panel opened.' }
  })

  // New user request: a heading so comments are grouped per task.
  on('turn.start', async ($, e, next) => {
    if (!e.agentId && e.text.trim()) {
      const at = await $.clock.now()
      const entry: Entry = { id: e.turnId, kind: 'prompt', text: oneLine(e.text, 80), at }
      await update($, entries, list => [...list, entry].slice(-300)).catch(() => {})
    }
    return next(e)
  })

  // Each model response in the main loop: keep only the visible text (no tool calls/thinking).
  on('turn.step', async function* ($, e, next) {
    const result = yield* next(e)
    if (!e.agentId && result?.answer) {
      const parts = proseOnly(result.answer)
      if (parts.length) {
        const at = await $.clock.now()
        const added: Entry[] = parts.map((text, i) => ({
          id: `${e.turnId}-${e.index}-${i}`,
          kind: 'note',
          text,
          at,
        }))
        await update($, entries, list => [...list, ...added].slice(-300)).catch(() => {})
      }
    }
    return result
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text } = $.ui.resolve(e)
    const list = await read($, entries)
    const rows = e.viewport?.rows ?? 24
    const shown = list.slice(-Math.max(3, Math.floor(rows / 2)))

    return (
      <Box flexDirection="column">
        {list.length === 0 && <Text dimColor>No comments yet.</Text>}
        {shown.map(entry =>
          entry.kind === 'prompt' ? (
            <Box marginTop={1}>
              <Text bold color="cyan">› {entry.text}</Text>
              <Text dimColor> {hhmm(entry.at)}</Text>
            </Box>
          ) : (
            <Box flexDirection="row">
              <Text dimColor>{hhmm(entry.at)} </Text>
              <Text>• </Text>
              <Text maxLines={4}>{entry.text}</Text>
            </Box>
          ),
        )}
      </Box>
    )
  })
}
