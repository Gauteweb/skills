import { expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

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

test('the dialog count goes up with each request the person writes', async ($, on) => {
  mock.clock(on)
  on('command.register', () => ({ value: { command: 'wheatley' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }) as never)

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  let ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /Dialogs: 0/ })).toBeDefined()
  await ui.unmount()

  await $.turn.start({ turnId: 't1', text: 'first' } as never)
  await $.turn.start({ turnId: 't2', text: 'second' } as never)
  await $.turn.start({ turnId: 't3', text: '   ' } as never)

  ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /Dialogs: 2/ })).toBeDefined()
  await ui.unmount()
})

// The engine's session figures: started at the clock's start, context 62 % full.
const usage = (on: Parameters<TestBody>[1], percent?: number) =>
  on('session.usage', () => ({
    value: { startedAt: 0, context: { window: 200_000, percent }, rateLimits: [] },
  }) as never)

test('the session timer counts from when the session began', async ($, on) => {
  const clock = mock.clock(on)
  on('command.register', () => ({ value: { command: 'wheatley' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  usage(on)

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  let ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /Session: 0 min/ })).toBeDefined()
  await ui.unmount()

  await clock.advance(65 * 60 * 1000)
  ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /Session: 1 h 05 min/ })).toBeDefined()
  await ui.unmount()
})

test('an open pane counts the minutes up by itself', async ($, on) => {
  const clock = mock.clock(on)
  on('command.register', () => ({ value: { command: 'wheatley' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  usage(on)

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await clock.advance(3 * 60 * 1000 + 100)
  expect(await ui.find({ type: 'Text', text: /Session: 3 min/ })).toBeDefined()
  await ui.unmount()
})

test('the context fill shows as a percentage, and a dash before the first response', async ($, on) => {
  mock.clock(on)
  on('command.register', () => ({ value: { command: 'wheatley' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  let percent: number | undefined
  on('session.usage', () => ({
    value: { startedAt: 0, context: { window: 200_000, percent }, rateLimits: [] },
  }) as never)

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  let ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /^–$/ })).toBeDefined()
  await ui.unmount()

  percent = 62
  ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /^62 %$/ })).toBeDefined()
  await ui.unmount()
})
