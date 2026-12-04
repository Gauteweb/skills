import { expect, test } from 'claude-code/testing'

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

const T = 1_700_000_000_000
const seeded = [
  { id: 't0', kind: 'prompt', text: 'old request', at: T, isDone: true, durationMs: 180_000 },
  { id: 't0-0-0', kind: 'note', text: 'old note', at: T, step: 't0-0' },
  { id: 't1', kind: 'prompt', text: 'first request', at: T, isDone: true, durationMs: 45_000 },
  { id: 't1-0-0', kind: 'note', text: 'Reading **the** [file](http://x)', at: T, step: 't1-0' },
  { id: 't1-0-1', kind: 'note', text: 'second line', at: T, step: 't1-0' },
  { id: 't1-1-0', kind: 'note', text: 'Done with `register.tsx`', at: T, step: 't1-1', isFinal: true },
]

test('markdown, final marks, time once per step', async ($, on) => {
  on('state.get', ($, e, next) =>
    e.key === 'entries' ? { value: { value: { shape: 'entries-2', value: seeded }, version: 1 } } : next(e),
  )
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: /\*\*|\]\(/ })).toBeUndefined()
    expect(await ui.find({ type: 'Text', text: /Reading the file/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^register\.tsx$/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^✓/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /old note/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /3 min/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /45 s/ })).toBeDefined()
    const times = await ui.findAll({ type: 'Text', text: /^\d\d:\d\d $/ })
    expect(times.length).toBe(3)
    await ui.unmount()
  }
})
