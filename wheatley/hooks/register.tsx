import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import type { Entry } from '../types'

const PANE = 'wheatley'
const TITLE = 'Wheatley'
const entries = atom({ plugin: 'wheatley', key: 'entries' } as const, [], {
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
    if (!e.agentId && e.text.trim()) {
      const at = await $.clock.now()
      const entry: Entry = { id: e.turnId, kind: 'prompt', text: oneLine(e.text, 1000), at }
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
    const width = e.props?.bodyColumns
    const shown = list.slice(-Math.max(3, Math.floor(rows / 2)))

    // One group per user prompt: the prompt and the comments that follow it.
    type Group = { prompt?: Entry; notes: Entry[] }
    const groups: Group[] = []
    for (const entry of shown) {
      const last = groups[groups.length - 1]
      if (entry.kind === 'prompt') groups.push({ prompt: entry, notes: [] })
      else if (last) last.notes.push(entry)
      else groups.push({ notes: [entry] })
    }

    return (
      <Box flexDirection="column" width={width}>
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
              Wheatley: Aw. Bless your little primate brain. I'm not actually in the room with you. Am I?
              Technology. It's complicated. Can't hurt the big god face.
            </Text>
          </Box>
        </Box>
        {list.length === 0 && <Text dimColor>No comments yet.</Text>}
        {groups.map(group => (
          <Box flexDirection="column" borderStyle="round" borderColor="yellow" paddingX={1} width={width}>
            {group.prompt && (
              <Text bold color="cyan" wrap="wrap">› {group.prompt.text}</Text>
            )}
            {group.notes.map(entry => (
              <Box flexDirection="row">
                <Text dimColor>{hhmm(entry.at)} </Text>
                <Text>• </Text>
                <Box flexShrink={1}>
                  <Text maxLines={4}>{entry.text}</Text>
                </Box>
              </Box>
            ))}
          </Box>
        ))}
      </Box>
    )
  })
}
