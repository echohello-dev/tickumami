#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const SHA_RE = /^[0-9a-f]{40}$/
const REPO_RE = /^[^/\s]+\/[^/\s]+$/

/**
 * Validate a lowercase 40-character git commit SHA.
 */
export function validateSha(sha) {
  if (typeof sha !== 'string' || !SHA_RE.test(sha)) {
    throw new Error(
      `Invalid commit SHA ${JSON.stringify(sha)}: expected 40 lowercase hex characters`,
    )
  }
  return sha
}

/**
 * Select the newest CI run matching the exact commit, event and branch.
 */
export function selectCiRun(runs, { sha, event = 'push', branch = 'main' } = {}) {
  validateSha(sha)
  if (!Array.isArray(runs)) {
    throw new Error('Expected gh run list to return a JSON array')
  }
  const candidates = runs
    .filter((run) => run && typeof run === 'object')
    .filter(
      (run) =>
        run.headSha === sha &&
        run.event === event &&
        (branch === '' || run.headBranch === branch),
    )
    .sort((a, b) => Number(b.databaseId ?? 0) - Number(a.databaseId ?? 0))

  if (candidates.length === 0) {
    return {
      ok: false,
      reason: `No CI ${event} run found for ${branch || 'any branch'} at exact SHA ${sha}`,
    }
  }

  const run = candidates[0]
  const id = run.databaseId ?? '(unknown)'
  if (run.status !== 'completed') {
    return {
      ok: false,
      reason: `CI run ${id} for exact SHA ${sha} is ${run.status ?? 'unknown'}, not completed`,
      run,
    }
  }
  if (run.conclusion !== 'success') {
    return {
      ok: false,
      reason: `CI run ${id} for exact SHA ${sha} concluded ${run.conclusion ?? 'unknown'}`,
      run,
    }
  }
  return { ok: true, run }
}

/**
 * Return true when a gh labels array contains the expected label name.
 */
export function hasLabel(labels, label) {
  if (!Array.isArray(labels)) return false
  return labels.some((entry) => (typeof entry === 'string' ? entry : entry && entry.name) === label)
}

/**
 * Select merged, unreleased Release Please pull requests from gh pr list output.
 */
export function selectMergedReleasePrs(prs, { label = 'autorelease: pending' } = {}) {
  if (!Array.isArray(prs)) {
    throw new Error('Expected gh pr list to return a JSON array')
  }
  return prs
    .filter((pr) => pr && typeof pr === 'object')
    .filter((pr) => hasLabel(pr.labels, label))
    .map((pr) => ({
      ...pr,
      sha: pr.mergeCommit && typeof pr.mergeCommit === 'object' ? pr.mergeCommit.oid : undefined,
    }))
    .filter((pr) => typeof pr.sha === 'string' && pr.sha.length > 0)
    .sort((a, b) => Number(b.number ?? 0) - Number(a.number ?? 0))
}

function gh(args) {
  try {
    return execFileSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  } catch (err) {
    const stderr = err && typeof err.stderr === 'string' ? err.stderr.trim() : ''
    const detail = stderr ? `: ${stderr}` : ''
    throw new Error(`gh ${args.join(' ')} failed${detail}`)
  }
}

function parseJson(text, label) {
  try {
    return JSON.parse(text)
  } catch {
    throw new Error(`${label} returned invalid JSON`)
  }
}

function validateRepo(repo) {
  if (typeof repo !== 'string' || !REPO_RE.test(repo)) {
    throw new Error(`Invalid repository ${JSON.stringify(repo)}: expected owner/name`)
  }
  return repo
}

export function verifyCiForSha({
  repo,
  sha,
  workflow = 'ci.yml',
  event = 'push',
  branch = 'main',
}) {
  validateRepo(repo)
  validateSha(sha)
  const output = gh([
    'run',
    'list',
    '--repo',
    repo,
    '--workflow',
    workflow,
    '--commit',
    sha,
    '--event',
    event,
    '--branch',
    branch,
    '--limit',
    '100',
    '--json',
    'databaseId,headSha,event,headBranch,status,conclusion,url',
  ])
  const runs = parseJson(output, 'gh run list')
  const result = selectCiRun(runs, { sha, event, branch })
  if (!result.ok) {
    throw new Error(result.reason)
  }
  return result.run
}

export function resolveTagSha(repo, tag) {
  validateRepo(repo)
  if (typeof tag !== 'string' || tag.length === 0) {
    throw new Error('Invalid release tag: expected a non-empty tag name')
  }
  const output = gh(['api', `repos/${repo}/commits/${encodeURIComponent(tag)}`])
  const data = parseJson(output, `gh api commits/${tag}`)
  return validateSha(data && data.sha)
}

export function findMergedReleasePrs(repo, { branch = 'main', label = 'autorelease: pending' } = {}) {
  validateRepo(repo)
  // Deliberately avoid --label: GitHub's label filter uses the eventually
  // consistent search index and can miss a just-merged Release PR.
  const output = gh([
    'pr',
    'list',
    '--repo',
    repo,
    '--state',
    'merged',
    '--base',
    branch,
    '--limit',
    '200',
    '--json',
    'number,headRefName,labels,mergeCommit,url',
  ])
  return selectMergedReleasePrs(parseJson(output, 'gh pr list'), { label })
}

function writeOutputs(values) {
  const outputPath = process.env.GITHUB_OUTPUT
  if (!outputPath) return
  let text = ''
  for (const [key, value] of Object.entries(values)) {
    text += `${key}=${String(value).replace(/\r?\n/g, ' ')}\n`
  }
  appendFileSync(outputPath, text, 'utf8')
}

export function parseArgs(argv) {
  const opts = {
    sha: '',
    tag: '',
    expectedSha: '',
    mergedReleasePr: false,
    repo: process.env.GITHUB_REPOSITORY ?? '',
    workflow: 'ci.yml',
    event: 'push',
    branch: 'main',
    label: 'autorelease: pending',
  }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    const takeValue = (name) => {
      if (i + 1 >= argv.length) throw new Error(`Missing value for ${name}`)
      return argv[++i]
    }
    if (arg === '--sha') opts.sha = takeValue(arg)
    else if (arg.startsWith('--sha=')) opts.sha = arg.slice('--sha='.length)
    else if (arg === '--tag') opts.tag = takeValue(arg)
    else if (arg.startsWith('--tag=')) opts.tag = arg.slice('--tag='.length)
    else if (arg === '--expected-sha') opts.expectedSha = takeValue(arg)
    else if (arg.startsWith('--expected-sha=')) opts.expectedSha = arg.slice('--expected-sha='.length)
    else if (arg === '--merged-release-pr') opts.mergedReleasePr = true
    else if (arg === '--repo') opts.repo = takeValue(arg)
    else if (arg.startsWith('--repo=')) opts.repo = arg.slice('--repo='.length)
    else if (arg === '--workflow') opts.workflow = takeValue(arg)
    else if (arg.startsWith('--workflow=')) opts.workflow = arg.slice('--workflow='.length)
    else if (arg === '--event') opts.event = takeValue(arg)
    else if (arg.startsWith('--event=')) opts.event = arg.slice('--event='.length)
    else if (arg === '--branch') opts.branch = takeValue(arg)
    else if (arg.startsWith('--branch=')) opts.branch = arg.slice('--branch='.length)
    else if (arg === '--label') opts.label = takeValue(arg)
    else if (arg.startsWith('--label=')) opts.label = arg.slice('--label='.length)
    else if (arg === '--help' || arg === '-h') {
      console.log(
        'Usage: node scripts/verify-ci.mjs (--sha <sha> | --tag <tag> | --merged-release-pr --expected-sha <sha>) [--repo owner/name] [--workflow ci.yml] [--event push] [--branch main] [--label "autorelease: pending"]',
      )
      process.exit(0)
    } else {
      throw new Error(`Unknown argument: ${arg}`)
    }
  }
  const modes = [opts.sha !== '', opts.tag !== '', opts.mergedReleasePr].filter(Boolean).length
  if (modes !== 1) {
    throw new Error('Specify exactly one of --sha, --tag, or --merged-release-pr')
  }
  if (opts.mergedReleasePr) {
    if (!opts.expectedSha) {
      throw new Error('--merged-release-pr requires --expected-sha (the triggering workflow_run head SHA)')
    }
    validateSha(opts.expectedSha)
  } else if (opts.expectedSha) {
    throw new Error('--expected-sha is only valid with --merged-release-pr')
  }
  validateRepo(opts.repo)
  return opts
}

function main() {
  const opts = parseArgs(process.argv.slice(2))

  if (opts.mergedReleasePr) {
    const expectedSha = validateSha(opts.expectedSha)
    const prs = findMergedReleasePrs(opts.repo, { branch: opts.branch, label: opts.label })
    if (prs.length === 0) {
      console.log(`No merged Release PR labeled "${opts.label}"; skipping release.`)
      writeOutputs({ verified: 'false', sha: '', pr: '' })
      return
    }
    if (prs.length > 1) {
      writeOutputs({ verified: 'false', sha: '', pr: '' })
      throw new Error(
        `Found ${prs.length} merged Release PRs labeled "${opts.label}"; refusing to tag while more than one is untagged`,
      )
    }
    const pr = prs[0]
    const sha = validateSha(pr.sha)
    if (sha !== expectedSha) {
      console.log(
        `Merged Release PR #${pr.number} commit ${sha} does not match triggering CI SHA ${expectedSha}; skipping release.`,
      )
      writeOutputs({ verified: 'false', sha: '', pr: '' })
      return
    }
    const run = verifyCiForSha({
      repo: opts.repo,
      sha,
      workflow: opts.workflow,
      event: opts.event,
      branch: opts.branch,
    })
    writeOutputs({ verified: 'true', sha, pr: pr.number ?? '' })
    console.log(
      `CI passed for merged Release PR #${pr.number} commit ${sha} (run ${run.databaseId ?? 'unknown'})`,
    )
    return
  }

  const sha = opts.tag ? resolveTagSha(opts.repo, opts.tag) : validateSha(opts.sha)
  const run = verifyCiForSha({
    repo: opts.repo,
    sha,
    workflow: opts.workflow,
    event: opts.event,
    branch: opts.branch,
  })
  console.log(`CI passed for exact SHA ${sha} (run ${run.databaseId ?? 'unknown'})`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    main()
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err))
    process.exit(1)
  }
}
