import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'

type ParsedCalver = {
  year: number
  month: number
  micro: number
  version: string
}

type CalverModule = {
  validateCalver: (version: unknown) => ParsedCalver
  formatNightlyTag: (date?: Date | string | number) => string
  computeNextCalver: (options?: {
    now?: Date | string | number
    manifestVersions?: string[] | Record<string, string>
    tags?: string[]
    releaseAs?: string
  }) => string
}

const repoRoot = resolve(import.meta.dirname, '..')
const calverScriptPath = join(repoRoot, 'scripts', 'calver.mjs')
const calver = (await import(new URL('../scripts/calver.mjs', import.meta.url).href)) as CalverModule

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
    if (/^\s*-\s+name:/.test(line)) break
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

// ---------------------------------------------------------------------------
// 1. scripts/calver.mjs unit tests
// ---------------------------------------------------------------------------

test('validateCalver accepts valid SemVer-compatible YYYY.M.MICRO strings', () => {
  assert.deepEqual(calver.validateCalver('2026.1.0'), { year: 2026, month: 1, micro: 0, version: '2026.1.0' })
  assert.deepEqual(calver.validateCalver('2026.12.0'), { year: 2026, month: 12, micro: 0, version: '2026.12.0' })
  assert.deepEqual(calver.validateCalver('2026.12.42'), { year: 2026, month: 12, micro: 42, version: '2026.12.42' })
  assert.deepEqual(calver.validateCalver('2035.9.100'), { year: 2035, month: 9, micro: 100, version: '2035.9.100' })
})

test('validateCalver rejects malformed, zero-padded, prefixed, or non-CalVer strings', () => {
  const invalid = [
    '',
    'v2026.12.0',
    '2026.01.0',
    '2026.09.1',
    '2026.0.0',
    '2026.13.0',
    '2026.12.00',
    '2026.12.01',
    '2026.12.-1',
    '2026.12',
    '2026.12.0.1',
    '2026.12.0-nightly',
    '2026.12.0+build.1',
    '0.1.0',
    '1.2.3',
    '1999.12.0',
    ' 2026.12.0 ',
    '2026.12.0\n',
  ]
  for (const bad of invalid) {
    assert.throws(() => calver.validateCalver(bad), `expected reject for ${JSON.stringify(bad)}`)
  }
  assert.throws(() => calver.validateCalver(null))
  assert.throws(() => calver.validateCalver(2026120))
})

test('formatNightlyTag formats UTC YYYY.MM.DD-nightly without leading v', () => {
  assert.equal(calver.formatNightlyTag(new Date('2026-01-05T03:17:00Z')), '2026.01.05-nightly')
  assert.equal(calver.formatNightlyTag(new Date('2026-12-29T15:00:00Z')), '2026.12.29-nightly')
  // Verify UTC conversion across date boundary (2026-01-05 23:30 UTC-5 == 2026-01-06 04:30 UTC)
  assert.equal(calver.formatNightlyTag('2026-01-05T23:30:00-05:00'), '2026.01.06-nightly')
  assert.throws(() => calver.formatNightlyTag('not-a-date'))
})

test('computeNextCalver handles bootstrap, same-month increments across manifest + tags, and month rollover', () => {
  // Bootstrap from 0.1.0
  assert.equal(
    calver.computeNextCalver({
      now: '2026-12-29T00:00:00Z',
      manifestVersions: { '.': '0.1.0' },
      tags: ['v0.1.0', '2026.12.28-nightly'],
    }),
    '2026.12.0',
  )

  // Same-month increment from manifest
  assert.equal(
    calver.computeNextCalver({
      now: '2026-12-29T00:00:00Z',
      manifestVersions: ['2026.12.0'],
      tags: ['v2026.12.0'],
    }),
    '2026.12.1',
  )

  // Same-month increment past highest across BOTH manifest and tags, ignoring nightly tags
  assert.equal(
    calver.computeNextCalver({
      now: '2026-12-29T00:00:00Z',
      manifestVersions: ['2026.12.1'],
      tags: ['v2026.12.0', 'v2026.12.4', '2026.12.29-nightly', 'v2026.11.9'],
    }),
    '2026.12.5',
  )

  // Month rollover resets micro to 0 with unpadded UTC month
  assert.equal(
    calver.computeNextCalver({
      now: '2027-01-01T00:00:00Z',
      manifestVersions: ['2026.12.5'],
      tags: ['v2026.12.5', '2026.12.31-nightly'],
    }),
    '2027.1.0',
  )
})

test('computeNextCalver rejects manifest or tag versions ahead of current UTC YYYY.M', () => {
  assert.throws(
    () =>
      calver.computeNextCalver({
        now: '2026-12-29T00:00:00Z',
        manifestVersions: ['2027.1.0'],
        tags: [],
      }),
    /ahead of current UTC month 2026\.12/,
  )

  assert.throws(
    () =>
      calver.computeNextCalver({
        now: '2026-11-30T23:59:59Z',
        manifestVersions: ['2026.11.2'],
        tags: ['v2026.12.0'],
      }),
    /ahead of current UTC month 2026\.11/,
  )
})

test('computeNextCalver validates explicit releaseAs overrides', () => {
  assert.equal(
    calver.computeNextCalver({
      now: '2026-12-29T00:00:00Z',
      manifestVersions: ['2026.12.0'],
      tags: ['v2026.12.0'],
      releaseAs: '2026.12.5',
    }),
    '2026.12.5',
  )

  assert.throws(
    () => calver.computeNextCalver({
      now: '2026-12-29T00:00:00Z',
      manifestVersions: ['2026.12.0'],
      releaseAs: '2027.12.0',
    }),
    /ahead of current UTC month/,
  )

  // Rejects invalid format
  assert.throws(
    () =>
      calver.computeNextCalver({
        now: '2026-12-29T00:00:00Z',
        manifestVersions: ['0.1.0'],
        tags: [],
        releaseAs: 'v2026.12.0',
      }),
    /Invalid CalVer/,
  )

  // Rejects duplicate existing tag
  assert.throws(
    () =>
      calver.computeNextCalver({
        now: '2026-12-29T00:00:00Z',
        manifestVersions: ['2026.12.0'],
        tags: ['v2026.12.0'],
        releaseAs: '2026.12.0',
      }),
    /already exists/,
  )

  // Rejects going backwards relative to manifest/tags
  assert.throws(
    () =>
      calver.computeNextCalver({
        now: '2026-12-29T00:00:00Z',
        manifestVersions: ['2026.12.3'],
        tags: ['v2026.12.3'],
        releaseAs: '2026.12.2',
      }),
    /must be greater than existing version/,
  )
})

test('scripts/calver.mjs CLI writes version=... to GITHUB_OUTPUT and respects tags and --release-as', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tickumami-calver-cli-'))
  const gitEnv = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }
  try {
    execFileSync('git', ['init', '-q'], { cwd: dir, env: gitEnv })
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir, env: gitEnv })
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir, env: gitEnv })
    writeFileSync(join(dir, '.release-please-manifest.json'), JSON.stringify({ '.': '2026.12.0' }))
    execFileSync('git', ['add', '.'], { cwd: dir, env: gitEnv })
    execFileSync('git', ['commit', '-q', '-m', 'chore: init'], { cwd: dir, env: gitEnv })
    execFileSync('git', ['tag', 'v2026.12.0'], { cwd: dir, env: gitEnv })
    execFileSync('git', ['tag', 'v2026.12.2'], { cwd: dir, env: gitEnv })
    execFileSync('git', ['tag', '2026.12.29-nightly'], { cwd: dir, env: gitEnv })

    const githubOutput = join(dir, 'github_output.txt')
    const out = execFileSync(process.execPath, [calverScriptPath, '--date', '2026-12-29T00:00:00Z'], {
      cwd: dir,
      encoding: 'utf8',
      env: { ...gitEnv, GITHUB_OUTPUT: githubOutput },
    })
    assert.equal(out.trim(), '2026.12.3')
    assert.equal(readFileSync(githubOutput, 'utf8'), 'version=2026.12.3\n')

    const overrideOut = execFileSync(
      process.execPath,
      [calverScriptPath, '--date', '2026-12-29T00:00:00Z', '--release-as', '2026.12.9'],
      { cwd: dir, encoding: 'utf8', env: gitEnv },
    )
    assert.equal(overrideOut.trim(), '2026.12.9')

    assert.throws(() =>
      execFileSync(
        process.execPath,
        [calverScriptPath, '--date', '2026-12-29T00:00:00Z', '--release-as', '2026.01.0'],
        { cwd: dir, stdio: 'pipe', env: gitEnv },
      ),
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

// ---------------------------------------------------------------------------
// 2. Release Please config & manifest verification tests
// ---------------------------------------------------------------------------

test('release-please-config.json and .release-please-manifest.json align with all repo version manifests', () => {
  const manifest = JSON.parse(readRepoFile('.release-please-manifest.json')) as Record<string, string>
  const config = JSON.parse(readRepoFile('release-please-config.json')) as {
    'include-component-in-tag': boolean
    'include-v-in-tag': boolean
    'make-latest': boolean
    'changelog-sections': Array<{ type: string; section: string }>
    packages: Record<
      string,
      {
        'release-type': string
        'extra-files': Array<{ type: string; path: string; jsonpath?: string }>
      }
    >
  }

  assert.ok(manifest['.'])
  assert.equal(config['include-component-in-tag'], false)
  assert.equal(config['include-v-in-tag'], true)
  assert.equal(config['make-latest'], true)

  const sectionTypes = new Set(config['changelog-sections'].map((s) => s.type))
  for (const requiredType of ['feat', 'fix', 'perf', 'docs', 'refactor', 'chore']) {
    assert.ok(sectionTypes.has(requiredType), `missing changelog section for ${requiredType}`)
  }

  const rootPkg = config.packages['.']
  assert.ok(rootPkg, 'missing root "." package in release-please-config.json')
  assert.equal(rootPkg['release-type'], 'node')

  const extraByPath = new Map(rootPkg['extra-files'].map((f) => [f.path, f]))
  assert.equal(extraByPath.get('desktop/Cargo.toml')?.type, 'toml')
  assert.equal(extraByPath.get('desktop/Cargo.toml')?.jsonpath, '$.package.version')
  assert.equal(extraByPath.get('desktop/Cargo.lock')?.type, 'toml')
  assert.match(extraByPath.get('desktop/Cargo.lock')?.jsonpath ?? '', /tickumami-desktop/)
  assert.equal(extraByPath.get('mobile/package.json')?.type, 'json')
  assert.equal(extraByPath.get('mobile/package.json')?.jsonpath, '$.version')
  assert.equal(extraByPath.get('mobile/app.json')?.type, 'json')
  assert.equal(extraByPath.get('mobile/app.json')?.jsonpath, '$.expo.version')
  assert.equal(extraByPath.get('extension/manifest.json')?.type, 'json')
  assert.equal(extraByPath.get('extension/manifest.json')?.jsonpath, '$.version')

  for (const extra of rootPkg['extra-files']) {
    assert.ok(existsSync(join(repoRoot, extra.path)), `extra-file does not exist: ${extra.path}`)
  }

  // Verify every actual version file matches .release-please-manifest.json
  const expectedVersion = manifest['.']
  const rootPackageJson = JSON.parse(readRepoFile('package.json')) as { version: string }
  const mobilePackageJson = JSON.parse(readRepoFile('mobile/package.json')) as { version: string }
  const mobileAppJson = JSON.parse(readRepoFile('mobile/app.json')) as { expo: { version: string } }
  const extensionManifest = JSON.parse(readRepoFile('extension/manifest.json')) as { version: string }
  const cargoToml = readRepoFile('desktop/Cargo.toml')
  const cargoLock = readRepoFile('desktop/Cargo.lock')

  assert.equal(rootPackageJson.version, expectedVersion, 'package.json version mismatch')
  assert.equal(mobilePackageJson.version, expectedVersion, 'mobile/package.json version mismatch')
  assert.equal(mobileAppJson.expo.version, expectedVersion, 'mobile/app.json expo.version mismatch')
  assert.equal(extensionManifest.version, expectedVersion, 'extension/manifest.json version mismatch')

  const cargoTomlMatch = /\[package\][\s\S]*?^version\s*=\s*"([^"]+)"/m.exec(cargoToml)
  assert.equal(cargoTomlMatch?.[1], expectedVersion, 'desktop/Cargo.toml version mismatch')

  const cargoLockMatch = /\[\[package\]\]\s+name\s*=\s*"tickumami-desktop"\s+version\s*=\s*"([^"]+)"/.exec(cargoLock)
  assert.equal(cargoLockMatch?.[1], expectedVersion, 'desktop/Cargo.lock tickumami-desktop version mismatch')
})

// ---------------------------------------------------------------------------
// 3. Workflow lint & structure tests
// ---------------------------------------------------------------------------

test('release workflows pin all third-party actions to full commit SHAs, use Blacksmith runners, and serialize concurrency', () => {
  const workflowFiles = [
    '.github/workflows/release-please.yml',
    '.github/workflows/nightly-release.yml',
    '.github/workflows/release-artifacts.yml',
  ]
  const allowedRunners = new Set([
    'blacksmith-2vcpu-ubuntu-2404',
    'blacksmith-6vcpu-macos-latest',
    'blacksmith-2vcpu-windows-2025',
  ])

  for (const wfPath of workflowFiles) {
    const content = readRepoFile(wfPath)

    // Serialized concurrency
    assert.match(content, /cancel-in-progress:\s*false/, `${wfPath} must serialize concurrency`)

    // Every third-party uses: must be pinned to a 40-char commit SHA
    const usesMatches = [...content.matchAll(/^\s*-?\s*uses:\s*([^\s#]+)/gm)]
    assert.ok(usesMatches.length > 0, `${wfPath} should reference actions`)
    for (const match of usesMatches) {
      const ref = match[1]
      if (ref.startsWith('./')) continue
      assert.match(
        ref,
        /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*@[0-9a-f]{40}$/,
        `${wfPath} has unpinned action: ${ref}`,
      )
    }

    // Every runs-on must use an approved Blacksmith runner
    const runnerMatches = [...content.matchAll(/^\s*runs-on:\s*([^\s#]+)/gm)]
    assert.ok(runnerMatches.length > 0, `${wfPath} should declare runs-on`)
    for (const match of runnerMatches) {
      assert.ok(allowedRunners.has(match[1]), `${wfPath} uses unexpected runner: ${match[1]}`)
    }
  }

  // release-please.yml specifics
  const rp = readRepoFile('.github/workflows/release-please.yml')
  assert.match(rp, /workflow_run:[\s\S]*?workflows:\s*\[CI\][\s\S]*?types:\s*\[completed\][\s\S]*?branches:\s*\[main\]/)
  assert.match(rp, /workflow_dispatch:/)
  assert.match(rp, /release_as:/)
  assert.match(rp, /github\.ref == 'refs\/heads\/main'/)
  assert.match(rp, /googleapis\/release-please-action@45996ed1f6d02564a971a2fa1b5860e934307cf7/)
  assert.match(rp, /skip-github-pull-request:\s*true/)
  assert.doesNotMatch(rp, /RELEASE_PLEASE_TOKEN/)
  assert.match(rp, /actions:\s*write/)
  assert.match(rp, /github\.event\.workflow_run\.conclusion == 'success'/)
  assert.match(rp, /github\.event\.workflow_run\.event == 'push'/)
  assert.match(rp, /github\.event\.workflow_run\.head_branch == 'main'/)
  assert.match(rp, /if:\s*github\.event_name == 'workflow_dispatch'/)
  assert.match(rp, /id:\s*verify-release/)
  assert.match(rp, /WORKFLOW_RUN_SHA:\s*\$\{\{\s*github\.event\.workflow_run\.head_sha\s*\}\}/)
  assert.match(
    rp,
    /node scripts\/verify-ci\.mjs --merged-release-pr --expected-sha "\$WORKFLOW_RUN_SHA" --event push --branch main/,
  )
  assert.match(
    rp,
    /if:\s*github\.event_name == 'workflow_run' && steps\.verify-release\.outputs\.verified == 'true'/,
  )
  assert.match(rp, /node scripts\/trigger-release-pr-ci\.mjs --repo "\$GITHUB_REPOSITORY" --workflow ci\.yml/)
  assert.match(rp, /node scripts\/calver\.mjs/)
  assert.match(rp, /release-please@\d+\.\d+\.\d+ release-pr/)
  assert.match(rp, /uses:\s*\.\/\.github\/workflows\/release-artifacts\.yml/)
  assert.match(rp, /channel:\s*stable/)
  assert.doesNotMatch(rp.split('jobs:')[0], /^\s{2}push:/m)

  // nightly-release.yml specifics
  const nightly = readRepoFile('.github/workflows/nightly-release.yml')
  assert.match(nightly, /cron:\s*['"]17 3 \* \* \*['"]/)
  assert.match(nightly, /workflow_dispatch:/)
  assert.match(nightly, /github\.ref == 'refs\/heads\/main'/)
  assert.match(nightly, /--prerelease/)
  assert.match(nightly, /--latest=false/)
  assert.match(nightly, /--generate-notes/)
  assert.match(nightly, /--notes-start-tag/)
  assert.match(nightly, /node scripts\/verify-ci\.mjs --sha "\$GITHUB_SHA" --event push --branch main/)
  const nightlyScript = extractStepRunBlock(nightly, 'Create nightly prerelease')
  assert.ok(
    nightlyScript.indexOf('verify-ci.mjs') < nightlyScript.indexOf('gh "${args[@]}"'),
    'nightly must verify CI before creating the tag/release',
  )
  assert.match(nightly, /uses:\s*\.\/\.github\/workflows\/release-artifacts\.yml/)
  assert.match(nightly, /channel:\s*nightly/)

  // release-artifacts.yml specifics
  const artifacts = readRepoFile('.github/workflows/release-artifacts.yml')
  assert.match(artifacts, /workflow_call:/)
  assert.match(artifacts, /workflow_dispatch:/)
  assert.match(artifacts, /node scripts\/verify-ci\.mjs --tag "\$RELEASE_TAG" --event push --branch main/)
  const validateJob = artifacts.split('  desktop-macos:')[0]
  assert.match(validateJob, /actions\/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1/)
  assert.match(validateJob, /actions\/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce/)
  assert.match(validateJob, /gh release view "\$RELEASE_TAG"[\s\S]*verify-ci\.mjs --tag/)
  for (const asset of [
    'tickumami-macos.zip',
    'tickumami-windows.exe',
    'tickumami-extension.zip',
    'SHA256SUMS.txt',
  ]) {
    assert.ok(artifacts.includes(asset), `release-artifacts.yml missing asset: ${asset}`)
  }
  assert.doesNotMatch(artifacts, /\.apk|assembleRelease/)
  assert.match(artifacts, /cargo metadata[^\n]+\.version[\s\S]*plutil -replace CFBundleShortVersionString -string "\$version"[\s\S]*codesign --force[\s\S]*zip -qry/)
  assert.match(artifacts, /workflow_call:[\s\S]*promote:\s*type: boolean\s*default: true/)
  assert.doesNotMatch(artifacts.split('workflow_dispatch:')[1].split('concurrency:')[0], /promote:/)
  assert.match(artifacts, /--clobber/)
  assert.match(artifacts, /packages:\s*write/)
  assert.match(artifacts, /ghcr\.io\/echohello-dev\/tickumami/)
  assert.match(artifacts, /type=raw,value=latest,enable=\$\{\{\s*inputs\.promote == true && inputs\.channel == 'stable'\s*\}\}/)
  assert.match(artifacts, /type=raw,value=nightly,enable=\$\{\{\s*inputs\.promote == true && inputs\.channel == 'nightly'\s*\}\}/)
})

// ---------------------------------------------------------------------------
// 4. Mocked git/gh/date shell execution tests for nightly-release.yml
// ---------------------------------------------------------------------------

function completedSuccessRun(sha: string) {
  return {
    databaseId: 1,
    headSha: sha,
    event: 'push',
    headBranch: 'main',
    status: 'completed',
    conclusion: 'success',
  }
}

function runNightlyScript(scenario: {
  todayDate: string
  existingTags: string[]
  isAncestorOfPrevious: boolean
  githubSha?: string
  ciRuns?: Array<Record<string, unknown>>
}) {
  const nightlyYaml = readRepoFile('.github/workflows/nightly-release.yml')
  const script = extractStepRunBlock(nightlyYaml, 'Create nightly prerelease')

  const dir = mkdtempSync(join(tmpdir(), 'tickumami-nightly-test-'))
  try {
    const binDir = join(dir, 'bin')
    mkdirSync(binDir)
    const ghLog = join(dir, 'gh.log')
    const ciLog = join(dir, 'ci.log')
    const runsFile = join(dir, 'runs.json')
    const githubOutput = join(dir, 'github_output.txt')
    writeFileSync(githubOutput, '')
    writeFileSync(runsFile, JSON.stringify(scenario.ciRuns ?? []))

    // Mock `date` (handles `date -u +%Y.%m.%d`)
    const dateBin = join(binDir, 'date')
    writeFileSync(dateBin, `#!/usr/bin/env bash\necho "${scenario.todayDate}"\n`)
    chmodSync(dateBin, 0o755)

    // Mock `git`
    const tagsFile = join(dir, 'tags.txt')
    writeFileSync(tagsFile, scenario.existingTags.join('\n') + (scenario.existingTags.length ? '\n' : ''))
    const gitBin = join(binDir, 'git')
    writeFileSync(
      gitBin,
      `#!/usr/bin/env bash
set -euo pipefail
case "$1" in
  rev-parse)
    ref="\${!#}"
    tag="\${ref#refs/tags/}"
    if grep -Fxq "$tag" "${tagsFile}"; then
      echo "deadbeef"
      exit 0
    fi
    exit 1
    ;;
  tag)
    # Match nightly pattern ????.??.??-nightly and sort descending
    grep -E '^[0-9]{4}\\.[0-9]{2}\\.[0-9]{2}-nightly$' "${tagsFile}" | LC_ALL=C sort -r || true
    ;;
  merge-base)
    if [ "${scenario.isAncestorOfPrevious ? '1' : '0'}" = "1" ]; then
      exit 0
    fi
    exit 1
    ;;
  *)
    echo "unexpected git command: $*" >&2
    exit 99
    ;;
esac
`,
    )
    chmodSync(gitBin, 0o755)

    // Mock `gh`: route CI verification queries separately from release calls.
    const ghBin = join(binDir, 'gh')
    writeFileSync(
      ghBin,
      `#!/usr/bin/env bash
if [ "\${1:-}" = "run" ] && [ "\${2:-}" = "list" ]; then
  printf '%s\\n' "$*" >> "${ciLog}"
  cat "${runsFile}"
  exit 0
fi
printf '%s\\n' "$*" >> "${ghLog}"
`,
    )
    chmodSync(ghBin, 0o755)

    const result = spawnSync('bash', ['-c', script], {
      cwd: repoRoot,
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${binDir}:${process.env.PATH ?? '/usr/bin:/bin'}`,
        GITHUB_OUTPUT: githubOutput,
        GITHUB_SHA: scenario.githubSha ?? '0123456789abcdef0123456789abcdef01234567',
        GITHUB_REPOSITORY: 'echohello-dev/tickumami',
        GH_TOKEN: 'mock-token',
      },
    })

    const outputs = Object.fromEntries(
      readFileSync(githubOutput, 'utf8')
        .split(/\r?\n/)
        .filter(Boolean)
        .map((line) => {
          const idx = line.indexOf('=')
          return [line.slice(0, idx), line.slice(idx + 1)]
        }),
    )
    const readLines = (path: string) =>
      existsSync(path)
        ? readFileSync(path, 'utf8')
            .split(/\r?\n/)
            .filter(Boolean)
        : []

    return {
      status: result.status,
      stdout: result.stdout,
      stderr: result.stderr,
      outputs,
      ghCalls: readLines(ghLog),
      ciCalls: readLines(ciLog),
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test('nightly-release.yml skips cleanly when today tag already exists', () => {
  const res = runNightlyScript({
    todayDate: '2026.12.29',
    existingTags: ['2026.12.28-nightly', '2026.12.29-nightly'],
    isAncestorOfPrevious: false,
  })
  assert.equal(res.status, 0)
  assert.equal(res.outputs.tag, '2026.12.29-nightly')
  assert.equal(res.outputs.created, 'false')
  assert.equal(res.ghCalls.length, 0)
  assert.equal(res.ciCalls.length, 0)
  assert.match(res.stdout, /already exists; skipping/)
})

test('nightly-release.yml skips cleanly when HEAD has no new commits since previous nightly', () => {
  const res = runNightlyScript({
    todayDate: '2026.12.29',
    existingTags: ['2026.12.27-nightly', '2026.12.28-nightly'],
    isAncestorOfPrevious: true,
  })
  assert.equal(res.status, 0)
  assert.equal(res.outputs.tag, '2026.12.29-nightly')
  assert.equal(res.outputs.created, 'false')
  assert.equal(res.ghCalls.length, 0)
  assert.equal(res.ciCalls.length, 0)
  assert.match(res.stdout, /No new commits since 2026\.12\.28-nightly; skipping/)
})

test('nightly-release.yml creates prerelease with --notes-start-tag after exact-SHA CI passes', () => {
  const sha = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
  const res = runNightlyScript({
    todayDate: '2026.12.29',
    existingTags: ['v2026.12.0', '2026.12.27-nightly', '2026.12.28-nightly'],
    isAncestorOfPrevious: false,
    githubSha: sha,
    ciRuns: [completedSuccessRun(sha)],
  })
  assert.equal(res.status, 0)
  assert.equal(res.outputs.tag, '2026.12.29-nightly')
  assert.equal(res.outputs.created, 'true')
  assert.equal(res.ciCalls.length, 1)
  assert.match(res.ciCalls[0], /run list .*--commit a{40} --event push --branch main/)
  assert.equal(res.ghCalls.length, 1)
  assert.equal(
    res.ghCalls[0],
    `release create 2026.12.29-nightly --target ${sha} --title 2026.12.29-nightly --prerelease --latest=false --generate-notes --notes-start-tag 2026.12.28-nightly`,
  )
})

test('nightly-release.yml creates initial prerelease without --notes-start-tag when no previous nightly exists', () => {
  const sha = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
  const res = runNightlyScript({
    todayDate: '2026.12.29',
    existingTags: ['v2026.12.0'],
    isAncestorOfPrevious: false,
    githubSha: sha,
    ciRuns: [completedSuccessRun(sha)],
  })
  assert.equal(res.status, 0)
  assert.equal(res.outputs.tag, '2026.12.29-nightly')
  assert.equal(res.outputs.created, 'true')
  assert.equal(res.ghCalls.length, 1)
  assert.equal(
    res.ghCalls[0],
    `release create 2026.12.29-nightly --target ${sha} --title 2026.12.29-nightly --prerelease --latest=false --generate-notes`,
  )
})

test('nightly-release.yml refuses to tag when CI failed for the exact SHA', () => {
  const sha = 'cccccccccccccccccccccccccccccccccccccccc'
  const res = runNightlyScript({
    todayDate: '2026.12.29',
    existingTags: ['v2026.12.0', '2026.12.28-nightly'],
    isAncestorOfPrevious: false,
    githubSha: sha,
    ciRuns: [
      {
        databaseId: 9,
        headSha: sha,
        event: 'push',
        headBranch: 'main',
        status: 'completed',
        conclusion: 'failure',
      },
    ],
  })
  assert.notEqual(res.status, 0)
  assert.equal(res.outputs.created, undefined)
  assert.equal(res.ghCalls.length, 0)
  assert.equal(res.ciCalls.length, 1)
  assert.match(res.stderr, /concluded failure/)
})

test('nightly-release.yml refuses to tag when CI only passed for a different SHA', () => {
  const sha = 'dddddddddddddddddddddddddddddddddddddddd'
  const res = runNightlyScript({
    todayDate: '2026.12.29',
    existingTags: ['v2026.12.0', '2026.12.28-nightly'],
    isAncestorOfPrevious: false,
    githubSha: sha,
    ciRuns: [completedSuccessRun('eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee')],
  })
  assert.notEqual(res.status, 0)
  assert.equal(res.outputs.created, undefined)
  assert.equal(res.ghCalls.length, 0)
  assert.equal(res.ciCalls.length, 1)
  assert.match(res.stderr, /No CI push run found for main at exact SHA/)
})
