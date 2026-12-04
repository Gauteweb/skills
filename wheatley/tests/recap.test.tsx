import { expect, mock, test } from 'claude-code/testing'

const PANE = {
  plugin: 'wheatley',
  component: 'Pane',
  requestId: 'wheatley',
  props: {
    title: 'Wheatley',
    isFocused: false,
    bodyColumns: 80,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

const SUMMARY = 'The panel now shows a summary when you come back.'

test('a recap box appears after 5 quiet minutes, without the word recap', async ($, on) => {
  const clock = mock.clock(on)
  let forks = 0
  on('command.register', () => ({ value: { command: 'wheatley' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }) as never)
  on('turn.complete', () => ({ text: '' }) as never)
  on('model.fork', () => {
    forks++
    return { value: { isAnswered: true, text: SUMMARY, usage: {} } } as never
  })

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.turn.start({ turnId: 't1', text: 'make a summary box' } as never)
  await $.turn.complete({ turnId: 't1', durationMs: 1000, answer: 'done' } as never)

  await clock.advance(4 * 60 * 1000)
  const early = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await early.find({ type: 'Text', text: SUMMARY })).toBeUndefined()
  await early.unmount()

  await clock.advance(60 * 1000)
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: SUMMARY })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /recap/i })).toBeUndefined()
    await ui.unmount()
  }
  expect(forks).toBe(1)
})

test('a new request before 5 minutes cancels the recap', async ($, on) => {
  const clock = mock.clock(on)
  let forks = 0
  on('command.register', () => ({ value: { command: 'wheatley' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }) as never)
  on('turn.complete', () => ({ text: '' }) as never)
  on('model.fork', () => {
    forks++
    return { value: { isAnswered: true, text: SUMMARY, usage: {} } } as never
  })

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.turn.start({ turnId: 't1', text: 'first' } as never)
  await $.turn.complete({ turnId: 't1', durationMs: 1000, answer: 'done' } as never)
  await clock.advance(2 * 60 * 1000)
  await $.turn.start({ turnId: 't2', text: 'second' } as never)
  await clock.advance(10 * 60 * 1000)
  expect(forks).toBe(0)
})

test('after a reload, the countdown for a finished request picks up again', async ($, on) => {
  const now = 1_700_000_000_000
  const clock = mock.clock(on, { now })
  let forks = 0
  const seeded = [{ id: 't1', kind: 'prompt', text: 'done before reload', at: now - 60_000, isDone: true, durationMs: 30_000 }]
  on('state.get', ($, e, next) =>
    e.key === 'entries' ? { value: { value: { shape: 'entries-2', value: seeded }, version: 1 } } : next(e),
  )
  on('command.register', () => ({ value: { command: 'wheatley' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('model.fork', () => {
    forks++
    return { value: { isAnswered: true, text: SUMMARY, usage: {} } } as never
  })

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.advance(4 * 60 * 1000)
  expect(forks).toBe(0)
  await clock.advance(60 * 1000)
  expect(forks).toBe(1)
})
