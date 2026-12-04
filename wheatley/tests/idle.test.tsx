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

test('Wheatley speaks up after 15 quiet minutes, and not before', async ($, on) => {
  const clock = mock.clock(on)
  on('command.register', () => ({ value: { command: 'wheatley' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  await clock.advance(14 * 60 * 1000)
  let ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /still thinking really hard/ })).toBeUndefined()
  await ui.unmount()

  await clock.advance(60 * 1000)
  ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /still thinking really hard/ })).toBeDefined()
  await ui.unmount()
})
