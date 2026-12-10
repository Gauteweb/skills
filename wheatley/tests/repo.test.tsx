import { expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

import { isGitChange } from '../hooks/register'
import { parseRepoUrl } from '../hooks/repo'

const PANE = {
  plugin: 'wheatley',
  component: 'Pane',
  requestId: 'wheatley',
  props: {
    title: 'Wheatley',
    isFocused: false,
    bodyColumns: 120,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

type On = Parameters<TestBody>[1]
const ok = (stdout: unknown) => ({
  value: {
    exitCode: 0,
    stdout: typeof stdout === 'string' ? stdout : JSON.stringify(stdout),
    stderr: '',
    isStdoutTruncated: false,
    isStderrTruncated: false,
  },
})
const fail = (stderr: string) => ({
  value: { exitCode: 1, stdout: '', stderr, isStdoutTruncated: false, isStderrTruncated: false },
})

const base = (on: On) => {
  mock.clock(on)
  on('command.register', () => ({ value: { command: 'wheatley' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
}

// Lets the fetch that session.start started settle.
const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise(r => setTimeout(r, 0))
}

test('reads remote and browser URLs of GitHub and GitLab', () => {
  expect(parseRepoUrl('git@github.com:Gauteweb/skills.git')).toEqual({
    host: 'github', hostname: 'github.com', repo: 'Gauteweb/skills', path: undefined,
  })
  expect(parseRepoUrl('https://github.com/Gauteweb/skills/tree/main/wheatley')?.path).toBe('wheatley')
  expect(parseRepoUrl('ssh://git@gitlab.example.com:2222/team/sub/proj.git')).toEqual({
    host: 'gitlab', hostname: 'gitlab.example.com', repo: 'team/sub/proj', path: undefined,
  })
  expect(parseRepoUrl('https://gitlab.com/team/proj/-/tree/main/docs')?.path).toBe('docs')
  expect(parseRepoUrl('https://bitbucket.org/a/b')).toBeUndefined()
  expect(parseRepoUrl('https://dev.azure.com/org/proj/_git/repo')).toBeUndefined()
  // Self-hosted GitLab without "gitlab" in the name, and a wiki checkout of a project.
  expect(parseRepoUrl('https://innersource.example.com/team/sub/proj.git')).toEqual({
    host: 'gitlab', hostname: 'innersource.example.com', repo: 'team/sub/proj', path: undefined,
  })
  expect(parseRepoUrl('https://innersource.example.com/team/proj.wiki.git')?.repo).toBe('team/proj')
})

test('a GitHub project shows its latest push, commit, merge and release', async ($, on) => {
  base(on)
  on('process.run', (_, e) => {
    const a = e.argv.join(' ')
    if (a === 'git remote get-url origin') return ok('git@github.com:acme/app.git')
    if (a === 'git rev-parse --show-prefix') return ok('')
    if (a === 'gh api repos/acme/app') return ok({ pushed_at: '2026-12-09T09:37:49Z', default_branch: 'main' })
    if (a.startsWith('gh api repos/acme/app/commits'))
      return ok([{ sha: '345f624abc', commit: { message: 'Update screenshot\n\nbody', committer: { date: '2026-12-09T09:37:48Z' } } }])
    if (a.startsWith('gh api repos/acme/app/pulls'))
      return ok([
        { number: 7, title: 'Old', merged_at: '2026-11-01T10:00:00Z' },
        { number: 9, title: 'Closed unmerged', merged_at: null },
        { number: 8, title: 'Newest', merged_at: '2026-12-01T10:00:00Z' },
      ])
    if (a.startsWith('gh api repos/acme/app/releases'))
      return ok([{ name: 'app 1.2.0', tag_name: 'v1.2.0', published_at: '2026-12-09T07:18:40Z' }])
    return fail('unexpected')
  })

  await $.session.start({ cwd: '/work/app', surface: 'terminal', isInteractive: true })
  await settle()
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /acme\/app/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /345f624 Update screenshot$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /#8 Newest/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /app 1\.2\.0/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^Merge PR/ })).toBeDefined()
  await ui.unmount()
})

test('a folder that is no checkout falls back to the link in plugin.json', async ($, on) => {
  base(on)
  const calls: string[] = []
  on('process.run', (_, e) => {
    const a = e.argv.join(' ')
    calls.push(a)
    if (a.startsWith('git ')) return fail('fatal: not a git repository')
    if (a.startsWith('gh api repos/Gauteweb/skills/commits')) return ok([])
    return ok(a.endsWith('/pulls?state=closed&sort=updated&direction=desc&per_page=30') ? [] : a.includes('releases') ? [] : {})
  })
  on('fs.read', (_, e) =>
    e.path.endsWith('.claude-plugin/plugin.json')
      ? ({ value: JSON.stringify({ homepage: 'https://github.com/Gauteweb/skills/tree/main/wheatley' }) } as never)
      : ({ deny: 'ENOENT' } as never),
  )

  await $.session.start({ cwd: '/work/wheatley', surface: 'terminal', isInteractive: true })
  await settle()
  expect(calls).toContain('gh api repos/Gauteweb/skills/commits?per_page=1&path=wheatley')
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /\/ wheatley/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^none$/ })).toBeDefined()
  await ui.unmount()
})

test('a GitLab project is asked through glab, and a missing glab is said', async ($, on) => {
  base(on)
  on('process.run', (_, e) => {
    const a = e.argv.join(' ')
    if (a === 'git remote get-url origin') return ok('https://gitlab.example.com/team/proj.git')
    if (a === 'git rev-parse --show-prefix') return ok('')
    // Not on PATH, nor in Homebrew's folders.
    if (e.argv[0]?.endsWith('glab')) return { deny: `spawn ${e.argv[0]} ENOENT` } as never
    return fail('unexpected')
  })

  await $.session.start({ cwd: '/work/proj', surface: 'terminal', isInteractive: true })
  await settle()
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /GitLab/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^Merge MR/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /glab is not installed/ })).toBeDefined()
  await ui.unmount()
})

test('a glab missing from PATH (the desktop app) is found in Homebrew, and a 404 is no missing glab', async ($, on) => {
  base(on)
  on('process.run', (_, e) => {
    const a = e.argv.join(' ')
    if (a === 'git remote get-url origin') return ok('https://innersource.example.com/team/proj.git')
    if (a === 'git rev-parse --show-prefix') return ok('')
    if (e.argv[0] === 'glab') return { deny: 'spawn glab ENOENT' } as never
    if (e.argv[0] === '/opt/homebrew/bin/glab') {
      if (a.includes('/releases')) return fail('glab: 404 Not Found (HTTP 404)')
      if (a.includes('/repository/commits')) return ok([{ short_id: 'abc1234', title: 'Fix it', committed_date: '2026-01-01T00:00:00Z' }])
      return ok([])
    }
    return { deny: `spawn ${e.argv[0]} ENOENT` } as never
  })

  await $.session.start({ cwd: '/work/proj', surface: 'terminal', isInteractive: true })
  await settle()
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /abc1234 Fix it/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /404 Not Found/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /not installed/ })).toBeUndefined()
  await ui.unmount()
})

test("a group's wiki shows its latest wiki edit and the group's latest merge", async ($, on) => {
  base(on)
  on('process.run', (_, e) => {
    const a = e.argv.join(' ')
    if (a === 'git remote get-url origin') return ok('https://innersource.example.com/team/obs.wiki.git')
    if (a === 'git rev-parse --show-prefix') return ok('')
    if (a.startsWith('git log -1')) return ok('eb969b7\t2026-01-02T10:00:00+01:00\tUpdate home')
    if (a.endsWith('projects/team%2Fobs')) return fail('glab: 404 Project Not Found (HTTP 404)')
    if (a.endsWith('groups/team%2Fobs')) return ok({ full_path: 'team/obs' })
    if (a.includes('groups/team%2Fobs/merge_requests')) {
      return ok([{ iid: 17, title: 'Build images in CI', merged_at: '2026-01-01T00:00:00Z' }])
    }
    return fail('glab: 404 Not Found (HTTP 404)')
  })

  await $.session.start({ cwd: '/work/obs-wiki', surface: 'terminal', isInteractive: true })
  await settle()
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /group wiki/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /eb969b7 Update home/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /!17 Build images in CI/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^Push/ })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /404/ })).toBeUndefined()
  await ui.unmount()
})

test('a folder with no GitHub or GitLab repository shows no repo box', async ($, on) => {
  base(on)
  on('process.run', () => fail('fatal: not a git repository'))
  on('fs.read', () => ({ deny: 'ENOENT' }) as never)

  await $.session.start({ cwd: '/tmp/x', surface: 'terminal', isInteractive: true })
  await settle()
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /^Push/ })).toBeUndefined()
  await ui.unmount()
})

test('a git command that changes something is told from one that only reads', () => {
  for (const c of ['git commit -m "x"', 'git push origin main', 'cd a && git -C sub pull', 'glab mr merge 17', 'gh pr create --fill', 'gh release create v1']) {
    expect(isGitChange(c)).toBe(true)
  }
  for (const c of ['git status', 'git log -1', 'git diff', 'glab mr list', 'gh pr view 3', 'echo digit commit']) {
    expect(isGitChange(c)).toBe(false)
  }
})

test('the Repo box scrolls with the log, and shows again after a git push', async ($, on) => {
  base(on)
  let pushes = 0
  on('process.run', (_, e) => {
    const a = e.argv.join(' ')
    if (a === 'git remote get-url origin') return ok('https://github.com/team/proj.git')
    if (a === 'git rev-parse --show-prefix') return ok('')
    if (a === 'gh api repos/team/proj') return ok({ pushed_at: `2026-01-0${1 + pushes}T00:00:00Z`, default_branch: 'main' })
    return ok([])
  })
  on('tool.run', { tool: 'Bash' }, () => {
    pushes++
    return { result: 'pushed' }
  })

  await $.session.start({ cwd: '/work/proj', surface: 'terminal', isInteractive: true })
  await settle()
  await $.tool.call({ tool: 'Bash', command: 'git push' } as never)
  await settle()
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await ui.findAll({ type: 'Text', text: /^Push/ })).length).toBe(2)
  await ui.unmount()
})

test('a finished request that pushed keeps its Repo box and later comments bright', async ($, on) => {
  const T = 1_700_000_000_000
  const repo = { host: 'github', repo: 'team/proj', checkedAt: T, push: { at: T, text: 'main' } }
  const seeded = [
    { id: 't1', kind: 'prompt', text: 'ship it', at: T, isDone: true, durationMs: 1000 },
    { id: 't1-0-0', kind: 'note', text: 'Pushing now', at: T, step: 't1-0' },
    { id: `repo-${T}`, kind: 'repo', text: '', at: T, repo, inRequest: true },
    { id: 't1-1-0', kind: 'note', text: 'All pushed', at: T, step: 't1-1', isFinal: true },
  ]
  on('state.get', ($, e, next) =>
    e.key === 'entries' ? { value: { value: { shape: 'entries-2', value: seeded }, version: 1 } } : next(e),
  )
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const last = (await ui.find({ type: 'Text', text: /All pushed/ })) as { props?: { dimColor?: boolean } }
  expect(last).toBeDefined()
  expect(last.props?.dimColor).toBeFalsy()
  expect(await ui.find({ type: 'Text', text: /^Push/ })).toBeDefined()
  await ui.unmount()
})
