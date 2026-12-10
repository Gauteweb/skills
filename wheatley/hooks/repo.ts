import type { EngineInterface } from 'claude-code'

import type { RepoActivity, RepoEvent } from '../types'

// Where the project lives: the git host, the repository and the folder within it.
export type RepoRef = {
  host: 'github' | 'gitlab'
  hostname: string
  repo: string
  path?: string
  /** a wiki checkout (`….wiki.git`): of the project `repo`, or on GitLab maybe of the group `repo` */
  wiki?: boolean
}

// Git hosts that are neither GitHub nor GitLab: no Repo box for these.
const OTHER_FORGES = /(^|\.)(bitbucket\.org|dev\.azure\.com|visualstudio\.com|codeberg\.org|sr\.ht|gitea\.com)$|^(bitbucket|gitea|forgejo)\./

/**
 * Reads a remote or web URL of a repository: `git@host:owner/repo.git`,
 * `ssh://git@host:22/group/sub/repo.git`, `https://host/owner/repo` and a
 * browser link such as `https://github.com/owner/repo/tree/main/folder`.
 */
export function parseRepoUrl(url: string): RepoRef | undefined {
  const u = url.trim().replace(/^git\+/, '')
  const m =
    /^[\w.-]+@([^:/]+):(.+)$/.exec(u) ?? // scp-style git@host:owner/repo
    /^[a-z+]+:\/\/(?:[^@/]+@)?([^/:]+)(?::\d+)?\/(.+)$/i.exec(u)
  if (!m?.[1] || !m[2]) return undefined
  let hostname = m[1]
  let rest = m[2]
  hostname = hostname.toLowerCase()
  // Self-hosted GitLab often has a name without "gitlab" in it (innersource.example.com), so any
  // host that is not GitHub or a known other forge is taken as GitLab; glab says so if it is not.
  if (OTHER_FORGES.test(hostname)) return undefined
  const host = hostname === 'github.com' ? 'github' : 'gitlab'

  rest = rest.replace(/[?#].*$/, '').replace(/\/+$/, '')
  let path: string | undefined
  // A browser link: GitHub `/tree/<branch>/<path>`, GitLab `/-/tree/<branch>/<path>`.
  const tree = /^(.+?)(?:\/-)?\/(?:tree|blob)\/[^/]+(?:\/(.+))?$/.exec(rest)
  if (tree?.[1]) {
    rest = tree[1]
    path = tree[2]
  }
  // A wiki checkout (`group/proj.wiki.git`) belongs to the project or group `group/proj`.
  rest = rest.replace(/\.git$/, '')
  const wiki = rest.endsWith('.wiki')
  rest = rest.replace(/\.wiki$/, '')
  const parts = rest.split('/').filter(Boolean)
  if (parts.length < 2) return undefined
  const repo = host === 'github' ? parts.slice(0, 2).join('/') : parts.join('/')
  return { host, hostname, repo, path: path || undefined, ...(wiki && { wiki }) }
}

// Where Homebrew and the like put gh and glab. An app started from the Dock or Finder (the
// Claude desktop app) gets only /usr/bin:/bin:/usr/sbin:/sbin, so a bare `glab` is not found there.
const CLI_DIRS = ['/opt/homebrew/bin', '/usr/local/bin']
const cannotStart = (err: unknown) => /ENOENT|spawn|not found|no such file/i.test(String(err))

/** `$.process.run`, but a command missing from PATH is looked for in CLI_DIRS too. */
async function exec($: EngineInterface, argv: string[], init: { cwd?: string; timeoutMs: number }) {
  try {
    return await $.process.run(argv, init)
  } catch (err) {
    const [cmd, ...args] = argv
    if (!cmd || cmd.includes('/') || !cannotStart(err)) throw err
    for (const dir of CLI_DIRS) {
      try {
        return await $.process.run([`${dir}/${cmd}`, ...args], init)
      } catch (e) {
        if (!cannotStart(e)) throw e
      }
    }
    throw err
  }
}

async function run($: EngineInterface, argv: string[], cwd?: string) {
  try {
    const r = await exec($, argv, { cwd, timeoutMs: 15_000 })
    return r.exitCode === 0 ? r.stdout.trim() : undefined
  } catch {
    return undefined
  }
}

/** The repository of the session's folder: its git remote, or failing that a link in the project's manifest. */
export async function findRepo($: EngineInterface, cwd: string): Promise<RepoRef | undefined> {
  const remote = await run($, ['git', 'remote', 'get-url', 'origin'], cwd)
  if (remote) {
    const ref = parseRepoUrl(remote)
    if (ref) {
      const prefix = (await run($, ['git', 'rev-parse', '--show-prefix'], cwd))?.replace(/\/$/, '')
      return { ...ref, path: prefix || undefined }
    }
  }
  // Not a git checkout: look for the repository link a plugin or package names.
  for (const file of ['.claude-plugin/plugin.json', 'package.json']) {
    const text = await $.fs.read(`${cwd}/${file}`).catch(() => undefined)
    if (!text) continue
    let json: Record<string, unknown>
    try {
      json = JSON.parse(text)
    } catch {
      continue
    }
    const repository = json.repository
    const candidates = [
      typeof repository === 'string' ? repository : (repository as { url?: unknown } | undefined)?.url,
      json.homepage,
    ]
    for (const c of candidates) {
      const ref = typeof c === 'string' ? parseRepoUrl(c) : undefined
      if (ref) return ref
    }
  }
  return undefined
}

const time = (s: unknown) => {
  const t = typeof s === 'string' ? Date.parse(s) : NaN
  return Number.isNaN(t) ? undefined : t
}
const firstLine = (s: unknown) => (typeof s === 'string' ? (s.split('\n')[0] ?? '').trim() : '')

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any

async function api($: EngineInterface, argv: string[]): Promise<Json> {
  let r
  try {
    r = await exec($, argv, { timeoutMs: 20_000 })
  } catch (err) {
    // Marked so cliError can tell a missing command from an API answer such as "404 Not Found".
    throw new Error(cannotStart(err) ? `cannot start: ${String(err)}` : String(err))
  }
  if (r.exitCode !== 0) throw new Error(firstLine(r.stderr) || `${argv[0]} exited ${r.exitCode}`)
  return JSON.parse(r.stdout)
}

/** The most recently merged of a list of pull or merge requests. */
const latestMerge = (list: Json, numberKey: 'number' | 'iid', mark: string): RepoEvent | undefined => {
  let best: RepoEvent | undefined
  for (const x of Array.isArray(list) ? list : []) {
    const at = time(x.merged_at)
    if (at !== undefined && (!best || at > best.at)) best = { at, text: `${mark}${x[numberKey]} ${firstLine(x.title)}` }
  }
  return best
}

const cliError = (err: unknown, cli: string) => {
  const msg = err instanceof Error ? err.message : String(err)
  if (msg.startsWith('cannot start:')) return `${cli} is not installed`
  if (/auth|log ?in|401|403/i.test(msg)) return `${cli} is not logged in (run ${cli} auth login)`
  return msg.slice(0, 120)
}

async function github($: EngineInterface, ref: RepoRef): Promise<Partial<RepoActivity>> {
  const gh = (endpoint: string) => api($, ['gh', 'api', endpoint])
  const R = `repos/${ref.repo}`
  const pathQ = ref.path ? `&path=${encodeURIComponent(ref.path)}` : ''
  const all = await Promise.allSettled([
    gh(R),
    gh(`${R}/commits?per_page=1${pathQ}`),
    gh(`${R}/pulls?state=closed&sort=updated&direction=desc&per_page=30`),
    gh(`${R}/releases?per_page=1`),
  ])
  const [repo, commits, pulls, releases] = all
  const out: Partial<RepoActivity> = {}
  if (repo.status === 'fulfilled') {
    const at = time(repo.value.pushed_at)
    if (at !== undefined) out.push = { at, text: repo.value.default_branch || undefined }
  }
  if (commits.status === 'fulfilled' && commits.value?.[0]) {
    const c = commits.value[0]
    const at = time(c.commit?.committer?.date)
    if (at !== undefined) out.commit = { at, text: `${String(c.sha).slice(0, 7)} ${firstLine(c.commit?.message)}` }
  }
  if (pulls.status === 'fulfilled') out.merge = latestMerge(pulls.value, 'number', '#')
  if (releases.status === 'fulfilled' && releases.value?.[0]) {
    const r = releases.value[0]
    const at = time(r.published_at ?? r.created_at)
    if (at !== undefined) out.release = { at, text: r.name || r.tag_name }
  }
  const failed = all.find(x => x.status === 'rejected')
  if (failed?.status === 'rejected') out.error = cliError(failed.reason, 'gh')
  return out
}

/**
 * A GitLab group's wiki (`group/sub.wiki.git`): a group has no pushes, commits or releases of
 * its own, so its latest wiki edit comes from the checkout and its latest merge from the group.
 */
async function gitlabGroupWiki($: EngineInterface, ref: RepoRef, cwd: string): Promise<Partial<RepoActivity>> {
  const out: Partial<RepoActivity> = { kind: 'group' }
  const log = await run($, ['git', 'log', '-1', '--format=%h%x09%cI%x09%s'], cwd)
  const [sha, date, subject] = (log ?? '').split('\t')
  const at = time(date)
  if (sha && at !== undefined) out.commit = { at, text: `${sha} ${subject ?? ''}`.trim() }
  try {
    const G = `groups/${encodeURIComponent(ref.repo)}`
    const merges = await api($, ['glab', 'api', '--hostname', ref.hostname, `${G}/merge_requests?state=merged&order_by=updated_at&sort=desc&per_page=30`])
    out.merge = latestMerge(merges, 'iid', '!')
  } catch (err) {
    out.error = cliError(err, 'glab')
  }
  return out
}

async function gitlab($: EngineInterface, ref: RepoRef, cwd: string): Promise<Partial<RepoActivity>> {
  const gl = (endpoint: string) => api($, ['glab', 'api', '--hostname', ref.hostname, endpoint])
  const P = `projects/${encodeURIComponent(ref.repo)}`
  // A wiki checkout can be a group's: a project by that name is then not found, a group is.
  if (ref.wiki) {
    const isProject = await gl(P).then(() => true, (err: unknown) => (/404/.test(String(err)) ? false : true))
    if (!isProject && (await gl(`groups/${encodeURIComponent(ref.repo)}`).then(() => true, () => false))) {
      return gitlabGroupWiki($, ref, cwd)
    }
  }
  const pathQ = ref.path ? `&path=${encodeURIComponent(ref.path)}` : ''
  const all = await Promise.allSettled([
    gl(`${P}/events?action=pushed&per_page=1`),
    gl(`${P}/repository/commits?per_page=1${pathQ}`),
    gl(`${P}/merge_requests?state=merged&order_by=updated_at&sort=desc&per_page=30`),
    gl(`${P}/releases?per_page=1`),
  ])
  const [pushes, commits, merges, releases] = all
  const out: Partial<RepoActivity> = {}
  if (pushes.status === 'fulfilled' && pushes.value?.[0]) {
    const p = pushes.value[0]
    const at = time(p.created_at)
    if (at !== undefined) out.push = { at, text: p.push_data?.ref || undefined }
  }
  if (commits.status === 'fulfilled' && commits.value?.[0]) {
    const c = commits.value[0]
    const at = time(c.committed_date ?? c.created_at)
    if (at !== undefined) out.commit = { at, text: `${c.short_id} ${firstLine(c.title)}` }
  }
  if (merges.status === 'fulfilled') out.merge = latestMerge(merges.value, 'iid', '!')
  if (releases.status === 'fulfilled' && releases.value?.[0]) {
    const r = releases.value[0]
    const at = time(r.released_at ?? r.created_at)
    if (at !== undefined) out.release = { at, text: r.name || r.tag_name }
  }
  const failed = all.find(x => x.status === 'rejected')
  if (failed?.status === 'rejected') out.error = cliError(failed.reason, 'glab')
  return out
}

/** The latest push, commit, merge and release of the session's project, or null where it has no GitHub or GitLab repository. */
export async function fetchRepoActivity($: EngineInterface, cwd: string): Promise<RepoActivity | null> {
  const ref = await findRepo($, cwd)
  if (!ref) return null
  const cli = ref.host === 'github' ? 'gh' : 'glab'
  const found = await (ref.host === 'github' ? github($, ref) : gitlab($, ref, cwd)).catch(
    (err): Partial<RepoActivity> => ({ error: cliError(err, cli) }),
  )
  const checkedAt = await $.clock.now()
  return { host: ref.host, repo: ref.repo, path: ref.path, ...found, checkedAt }
}
