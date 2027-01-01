import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'

type GhRun = {
  databaseId?: number
  headSha: string
  event: string
  headBranch: string
  status: string
  conclusion?: string | null
  url?: string
}

type MockGhResponses = {
  runs?: GhRun[]
  prs?: Array<Record<string, unknown>>
  tagSha?: string
}

const repoRoot = resolve(import.meta.dirname, '..')
const verifyScriptPath = join(repoRoot, 'scripts', 'verify-ci.mjs')
const triggerScriptPath = join(repoRoot, 'scripts', 'trigger-release-pr-ci.mjs')
const shaA = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
const shaB = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
const repo = 'echohello-dev/tickumami'

function readRepoFile(relPath: string): string {
  return readFileSync(join(repoRoot, relPath), 'utf8')
}

function extractStepRunBlock(yaml: string, stepName: string): string {
  const lines = yaml.split(/\r?\n/)
  const nameIdx = lines.findIndex((line) => line.trim() === `- name: ${stepName}`)
  assert.notEqual(nameIdx, -1, `step "${stepName}" not found`)

  let runIdx = -1
  let runIndent = 0
  for (let i = nameIdx + 1; i < lines.length; i++) {
    const line = lines[i]
    if (/^\s*-\s+(name|uses):/.test(line)) break
    const match = /^(\s*)run:\s*\|\s*$/.exec(line)
    if (match) {
      runIdx = i
      runIndent = match[1].length
      break
    }
  }
  assert.notEqual(runIdx, -1, `multiline run block for "${stepName}" not found`)

  const scriptLines: string[] = []
  let bodyIndent = -1
  for (let i = runIdx + 1; i < lines.length; i++) {
    const line = lines[i]
    if (line.trim() === '') {
      scriptLines.push('')
      continue
    }
    const indent = line.length - line.trimStart().length
    if (indent <= runIndent) break
    if (bodyIndent === -1) bodyIndent = indent
    scriptLines.push(line.slice(Math.min(bodyIndent, indent)))
  }
  return scriptLines.join('\n').trimEnd() + '\n'
}

function completedRun(sha: string, overrides: Partial<GhRun> = {}): GhRun {
  return {
    databaseId: 10,
    headSha: sha,
    event: 'push',
    headBranch: 'main',
    status: 'completed',
    conclusion: 'success',
    url: 'https://github.com/example/actions/runs/10',
    ...overrides,
  }
}

function createMockGh(dir: string, responses: MockGhResponses): { binDir: string; ghLog: string } {
  const binDir = join(dir, 'bin')
  mkdirSync(binDir)
  const ghLog = join(dir, 'gh.log')
  const runsFile = join(dir, 'runs.json')
  const prsFile = join(dir, 'prs.json')
  const tagFile = join(dir, 'tag.json')
  writeFileSync(ghLog, '')
  writeFileSync(runsFile, JSON.stringify(responses.runs ?? []))
  writeFileSync(prsFile, JSON.stringify(responses.prs ?? []))
  writeFileSync(tagFile, JSON.stringify({ sha: responses.tagSha ?? '' }))

  const ghBin = join(binDir, 'gh')
  writeFileSync(
    ghBin,
    `#!/usr/bin/env bash
printf '%s\\n' "$*" >> "\${GH_LOG}"
case "\${1:-} \${2:-}" in
  "run list")
    cat "\${RUNS_FILE}"
    ;;
  "pr list")
    cat "\${PRS_FILE}"
    ;;
  "api "*)
    case "\${2:-}" in
      *"/commits/"*) cat "\${TAG_FILE}" ;;
    esac
    ;;
  "release view")
    exit 0
    ;;
  "workflow run")
    if [ "\${MOCK_WORKFLOW_FAIL:-0}" = "1" ]; then
      echo "dispatch denied" >&2
      exit 1
    fi
    ;;
esac
`,
  )
  chmodSync(ghBin, 0o755)
  return { binDir, ghLog }
}

function runCommand(args: {
  command: string
  argv: string[]
  responses?: MockGhResponses
  env?: Record<string, string>
}) {
  const dir = mkdtempSync(join(tmpdir(), 'tickumami-release-ci-'))
  try {
    const { binDir, ghLog } = createMockGh(dir, args.responses ?? {})
    const githubOutput = join(dir, 'github_output.txt')
    writeFileSync(githubOutput, '')
    const result = spawnSync(args.command, args.argv, {
      cwd: repoRoot,
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${binDir}:${process.env.PATH ?? '/usr/bin:/bin'}`,
        GH_TOKEN: 'mock-token',
        GITHUB_REPOSITORY: repo,
        GITHUB_OUTPUT: githubOutput,
        GH_LOG: ghLog,
        RUNS_FILE: join(dir, 'runs.json'),
        PRS_FILE: join(dir, 'prs.json'),
        TAG_FILE: join(dir, 'tag.json'),
        ...args.env,
      },
    })
    const ghCalls = existsSync(ghLog)
      ? readFileSync(ghLog, 'utf8')
          .split(/\r?\n/)
          .filter(Boolean)
      : []
    const outputs = Object.fromEntries(
      readFileSync(githubOutput, 'utf8')
        .split(/\r?\n/)
        .filter(Boolean)
        .map((line) => {
          const idx = line.indexOf('=')
          return [line.slice(0, idx), line.slice(idx + 1)]
        }),
    )
    return { status: result.status, stdout: result.stdout, stderr: result.stderr, ghCalls, outputs }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

function runVerify(args: string[], responses: MockGhResponses) {
  return runCommand({ command: process.execPath, argv: [verifyScriptPath, ...args], responses })
}

function runTrigger(args: string[], responses: MockGhResponses, env?: Record<string, string>) {
  return runCommand({
    command: process.execPath,
    argv: [triggerScriptPath, ...args],
    responses,
    env,
  })
}

function runShell(script: string, responses: MockGhResponses, env?: Record<string, string>) {
  return runCommand({ command: 'bash', argv: ['-c', script], responses, env })
}

// ---------------------------------------------------------------------------
// scripts/verify-ci.mjs
// ---------------------------------------------------------------------------

test('verify-ci.mjs accepts successful push CI for the exact SHA and branch', () => {
  const res = runVerify(['--sha', shaA, '--repo', repo, '--event', 'push', '--branch', 'main'], {
    runs: [completedRun(shaA)],
  })
  assert.equal(res.status, 0, res.stderr)
  assert.match(res.stdout, new RegExp(`exact SHA ${shaA}`))
  assert.ok(
    res.ghCalls.some((call) =>
      call.startsWith(
        `run list --repo ${repo} --workflow ci.yml --commit ${shaA} --event push --branch main --limit 100 `,
      ),
    ),
    `expected exact-SHA gh run list call, got: ${res.ghCalls.join(' | ')}`,
  )
})

test('verify-ci.mjs rejects missing, pending, failed, cancelled, wrong-event, wrong-branch, wrong-SHA and older successful runs', () => {
  const cases: Array<{ name: string; runs: GhRun[]; expected: RegExp }> = [
    { name: 'missing', runs: [], expected: /No CI push run found for main at exact SHA/ },
    {
      name: 'pending',
      runs: [completedRun(shaA, { status: 'in_progress', conclusion: null })],
      expected: /is in_progress, not completed/,
    },
    {
      name: 'failed',
      runs: [completedRun(shaA, { conclusion: 'failure' })],
      expected: /concluded failure/,
    },
    {
      name: 'cancelled',
      runs: [completedRun(shaA, { conclusion: 'cancelled' })],
      expected: /concluded cancelled/,
    },
    {
      name: 'pull_request event',
      runs: [completedRun(shaA, { event: 'pull_request' })],
      expected: /No CI push run found/,
    },
    {
      name: 'wrong branch',
      runs: [completedRun(shaA, { headBranch: 'feature' })],
      expected: /No CI push run found/,
    },
    {
      name: 'wrong SHA',
      runs: [completedRun(shaB)],
      expected: /No CI push run found/,
    },
    {
      name: 'newer failure overrides older success',
      runs: [
        completedRun(shaA, { databaseId: 1, conclusion: 'success' }),
        completedRun(shaA, { databaseId: 2, conclusion: 'failure' }),
      ],
      expected: /concluded failure/,
    },
  ]

  for (const scenario of cases) {
    const res = runVerify(
      ['--sha', shaA, '--repo', repo, '--event', 'push', '--branch', 'main'],
      { runs: scenario.runs },
    )
    assert.notEqual(res.status, 0, `${scenario.name} should fail`)
    assert.match(res.stderr, scenario.expected, `${scenario.name} error mismatch: ${res.stderr}`)
  }
})

test('verify-ci.mjs resolves a release tag to its exact commit and requires matching CI', () => {
  const success = runVerify(['--tag', 'v2026.12.0', '--repo', repo], {
    tagSha: shaA,
    runs: [completedRun(shaA)],
  })
  assert.equal(success.status, 0, success.stderr)
  assert.ok(
    success.ghCalls.some(
      (call) => call === `api repos/${repo}/commits/${encodeURIComponent('v2026.12.0')}`,
    ),
  )
  assert.ok(
    success.ghCalls.some((call) => call.includes(`--commit ${shaA} --event push --branch main`)),
  )

  const failure = runVerify(['--tag', 'v2026.12.0', '--repo', repo], {
    tagSha: shaA,
    runs: [completedRun(shaA, { conclusion: 'failure' })],
  })
  assert.notEqual(failure.status, 0)
  assert.match(failure.stderr, /concluded failure/)
})

test('verify-ci.mjs checks merged Release PR merge commits before allowing a release', () => {
  const mergedPrs = [
    {
      number: 12,
      headRefName: 'release-please--branches--main',
      mergeCommit: { oid: shaA },
      url: 'https://github.com/echohello-dev/tickumami/pull/12',
    },
  ]
  const success = runVerify(['--merged-release-pr', '--repo', repo], {
    prs: mergedPrs,
    runs: [completedRun(shaA)],
  })
  assert.equal(success.status, 0, success.stderr)
  assert.match(success.stdout, /merged Release PR #12 commit a{40}/)
  assert.ok(
    success.ghCalls.some((call) =>
      call.startsWith(
        `pr list --repo ${repo} --state merged --base main --label autorelease: pending --limit 200 `,
      ),
    ),
  )
  assert.ok(success.ghCalls.some((call) => call.includes(`--commit ${shaA}`)))

  const noPr = runVerify(['--merged-release-pr', '--repo', repo], {
    prs: [],
    runs: [],
  })
  assert.equal(noPr.status, 0, noPr.stderr)
  assert.match(noPr.stdout, /No merged Release PR/)
  assert.ok(!noPr.ghCalls.some((call) => call.startsWith('run list')))

  const badCi = runVerify(['--merged-release-pr', '--repo', repo], {
    prs: mergedPrs,
    runs: [completedRun(shaA, { conclusion: 'failure' })],
  })
  assert.notEqual(badCi.status, 0)
  assert.match(badCi.stderr, /concluded failure/)
})

// ---------------------------------------------------------------------------
// scripts/trigger-release-pr-ci.mjs
// ---------------------------------------------------------------------------

test('trigger-release-pr-ci.mjs dispatches CI on the newest open Release PR head branch', () => {
  const res = runTrigger(['--repo', repo, '--workflow', 'ci.yml'], {
    prs: [
      {
        number: 7,
        headRefName: 'release-please--branches--main-old',
        headRefOid: shaB,
        url: 'https://github.com/echohello-dev/tickumami/pull/7',
      },
      {
        number: 8,
        headRefName: 'release-please--branches--main',
        headRefOid: shaA,
        url: 'https://github.com/echohello-dev/tickumami/pull/8',
      },
    ],
  })
  assert.equal(res.status, 0, res.stderr)
  assert.match(res.stdout, /Dispatched ci\.yml on release-please--branches--main for Release PR #8/)
  assert.ok(
    res.ghCalls.includes(
      `workflow run ci.yml --repo ${repo} --ref release-please--branches--main`,
    ),
    `unexpected gh calls: ${res.ghCalls.join(' | ')}`,
  )
  assert.ok(
    res.ghCalls.some((call) =>
      call.startsWith(`pr list --repo ${repo} --state open --label autorelease: pending --limit 20 `),
    ),
  )
})

test('trigger-release-pr-ci.mjs is a no-op when no open Release PR exists', () => {
  const res = runTrigger(['--repo', repo, '--workflow', 'ci.yml'], { prs: [] })
  assert.equal(res.status, 0, res.stderr)
  assert.match(res.stdout, /nothing to dispatch/)
  assert.ok(!res.ghCalls.some((call) => call.startsWith('workflow run')))
})

test('trigger-release-pr-ci.mjs fails when workflow dispatch is rejected', () => {
  const res = runTrigger(
    ['--repo', repo, '--workflow', 'ci.yml'],
    {
      prs: [
        {
          number: 8,
          headRefName: 'release-please--branches--main',
          headRefOid: shaA,
          url: 'https://github.com/echohello-dev/tickumami/pull/8',
        },
      ],
    },
    { MOCK_WORKFLOW_FAIL: '1' },
  )
  assert.notEqual(res.status, 0)
  assert.match(res.stderr, /dispatch denied/)
})

// ---------------------------------------------------------------------------
// Workflow shell step regression tests (mocked git/gh only)
// ---------------------------------------------------------------------------

test('release-artifacts.yml validate step requires exact-SHA CI for the tagged commit', () => {
  const artifactsYaml = readRepoFile('.github/workflows/release-artifacts.yml')
  const validateScript = extractStepRunBlock(
    artifactsYaml,
    'Validate release tag, channel and exact-SHA CI',
  )
  const env = {
    RELEASE_TAG: 'v2026.12.0',
    RELEASE_CHANNEL: 'stable',
  }

  const ok = runShell(validateScript, { tagSha: shaA, runs: [completedRun(shaA)] }, env)
  assert.equal(ok.status, 0, ok.stderr)
  assert.ok(
    ok.ghCalls.includes(`release view v2026.12.0 --repo ${repo}`),
    `expected release view call: ${ok.ghCalls.join(' | ')}`,
  )
  assert.ok(ok.ghCalls.some((call) => call.includes(`/commits/${encodeURIComponent('v2026.12.0')}`)))
  assert.ok(ok.ghCalls.some((call) => call.includes(`--commit ${shaA}`)))

  const failed = runShell(
    validateScript,
    { tagSha: shaA, runs: [completedRun(shaA, { conclusion: 'failure' })] },
    env,
  )
  assert.notEqual(failed.status, 0)
  assert.match(failed.stderr, /concluded failure/)

  const nightly = runShell(
    validateScript,
    { tagSha: shaA, runs: [completedRun(shaA)] },
    { RELEASE_TAG: '2026.12.29-nightly', RELEASE_CHANNEL: 'nightly' },
  )
  assert.equal(nightly.status, 0, nightly.stderr)
})

test('ci.yml detect-desktop step treats workflow_dispatch as desktop changed and diffs push/PR ranges', () => {
  const ciYaml = readRepoFile('.github/workflows/ci.yml')
  assert.match(ciYaml, /workflow_dispatch:/)
  assert.match(ciYaml, /cancel-in-progress: \$\{\{ github\.event_name != 'push' \}\}/)
  const changesScript = extractStepRunBlock(ciYaml, 'Detect desktop changes')

  const workflowDispatch = runShell(
    changesScript,
    {},
    {
      EVENT_NAME: 'workflow_dispatch',
      EVENT_BEFORE: '',
      HEAD_SHA: shaA,
      PR_BASE_SHA: '',
      PR_HEAD_SHA: '',
    },
  )
  assert.equal(workflowDispatch.status, 0, workflowDispatch.stderr)
  assert.equal(workflowDispatch.outputs.desktop, 'true')

  const zeroBefore = runShell(
    changesScript,
    {},
    {
      EVENT_NAME: 'push',
      EVENT_BEFORE: '0000000000000000000000000000000000000000',
      HEAD_SHA: shaA,
      PR_BASE_SHA: '',
      PR_HEAD_SHA: '',
    },
  )
  assert.equal(zeroBefore.status, 0, zeroBefore.stderr)
  assert.equal(zeroBefore.outputs.desktop, 'true')

  const diffDir = mkdtempSync(join(tmpdir(), 'tickumami-ci-diff-'))
  try {
    const binDir = join(diffDir, 'bin')
    mkdirSync(binDir)
    const gitLog = join(diffDir, 'git.log')
    const diffFile = join(diffDir, 'diff.txt')
    writeFileSync(gitLog, '')
    writeFileSync(diffFile, 'desktop/src/lib.rs\n')
    const gitBin = join(binDir, 'git')
    writeFileSync(
      gitBin,
      `#!/usr/bin/env bash
printf '%s\\n' "$*" >> "\${GIT_LOG}"
if [ "\${1:-}" = "diff" ]; then
  cat "\${DIFF_FILE}"
fi
`,
    )
    chmodSync(gitBin, 0o755)

    const runDiff = (eventName: string, output: boolean) => {
      writeFileSync(diffFile, output ? 'desktop/src/lib.rs\n' : '')
      const result = spawnSync('bash', ['-c', changesScript], {
        cwd: repoRoot,
        encoding: 'utf8',
        env: {
          ...process.env,
          PATH: `${binDir}:${process.env.PATH ?? '/usr/bin:/bin'}`,
          GITHUB_OUTPUT: join(diffDir, `out-${eventName}-${output}.txt`),
          RUNNER_TEMP: diffDir,
          GIT_LOG: gitLog,
          DIFF_FILE: diffFile,
          EVENT_NAME: eventName,
          EVENT_BEFORE: '1111111111111111111111111111111111111111',
          HEAD_SHA: shaB,
          PR_BASE_SHA: '1111111111111111111111111111111111111111',
          PR_HEAD_SHA: shaB,
        },
      })
      const outPath = join(diffDir, `out-${eventName}-${output}.txt`)
      const outputs = Object.fromEntries(
        readFileSync(outPath, 'utf8')
          .split(/\r?\n/)
          .filter(Boolean)
          .map((line) => {
            const idx = line.indexOf('=')
            return [line.slice(0, idx), line.slice(idx + 1)]
          }),
      )
      return { status: result.status, stderr: result.stderr, outputs }
    }

    const prChanged = runDiff('pull_request', true)
    assert.equal(prChanged.status, 0, prChanged.stderr)
    assert.equal(prChanged.outputs.desktop, 'true')

    const prUnchanged = runDiff('pull_request', false)
    assert.equal(prUnchanged.status, 0, prUnchanged.stderr)
    assert.equal(prUnchanged.outputs.desktop, 'false')

    const pushUnchanged = runDiff('push', false)
    assert.equal(pushUnchanged.status, 0, pushUnchanged.stderr)
    assert.equal(pushUnchanged.outputs.desktop, 'false')

    const gitCalls = readFileSync(gitLog, 'utf8')
      .split(/\r?\n/)
      .filter(Boolean)
    assert.ok(
      gitCalls.includes(`diff --name-only 1111111111111111111111111111111111111111 ${shaB} -- desktop`),
    )
  } finally {
    rmSync(diffDir, { recursive: true, force: true })
  }
})

test('release-please.yml workflow steps verify merged PR CI and dispatch Release PR CI with GITHUB_TOKEN', () => {
  const rpYaml = readRepoFile('.github/workflows/release-please.yml')
  const verifyScript = extractStepRunBlock(rpYaml, 'Verify CI for exact merged Release PR commit')
  const triggerScript = extractStepRunBlock(rpYaml, 'Trigger CI for the Release PR')

  const verify = runShell(
    verifyScript,
    {
      prs: [
        {
          number: 12,
          headRefName: 'release-please--branches--main',
          mergeCommit: { oid: shaA },
          url: 'https://github.com/echohello-dev/tickumami/pull/12',
        },
      ],
      runs: [completedRun(shaA)],
    },
    { GH_TOKEN: 'mock-token' },
  )
  assert.equal(verify.status, 0, verify.stderr)
  assert.ok(verify.ghCalls.some((call) => call.includes(`--commit ${shaA}`)))

  const trigger = runShell(
    triggerScript,
    {
      prs: [
        {
          number: 8,
          headRefName: 'release-please--branches--main',
          headRefOid: shaA,
          url: 'https://github.com/echohello-dev/tickumami/pull/8',
        },
      ],
    },
    { GH_TOKEN: 'mock-token' },
  )
  assert.equal(trigger.status, 0, trigger.stderr)
  assert.ok(
    trigger.ghCalls.includes(
      `workflow run ci.yml --repo ${repo} --ref release-please--branches--main`,
    ),
  )
  assert.doesNotMatch(rpYaml, /RELEASE_PLEASE_TOKEN/)
})
