#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const REPO_RE = /^[^/\s]+\/[^/\s]+$/

function hasLabel(labels, label) {
  if (!Array.isArray(labels)) return false
  return labels.some((entry) => (typeof entry === 'string' ? entry : entry && entry.name) === label)
}

/**
 * Pick the newest open Release Please pull request with the expected label.
 */
export function selectOpenReleasePr(prs, { label = 'autorelease: pending' } = {}) {
  if (!Array.isArray(prs)) {
    throw new Error('Expected gh pr list to return a JSON array')
  }
  return (
    prs
      .filter((pr) => pr && typeof pr === 'object')
      .filter((pr) => typeof pr.headRefName === 'string' && pr.headRefName.length > 0)
      .filter((pr) => hasLabel(pr.labels, label))
      .sort((a, b) => Number(b.number ?? 0) - Number(a.number ?? 0))[0] ?? null
  )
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

function sleep(ms) {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms))
}

function parseInteger(value, name, { min = 1 } = {}) {
  if (!/^\d+$/.test(value) || Number(value) < min) {
    throw new Error(`Invalid ${name}: expected integer >= ${min}, got ${JSON.stringify(value)}`)
  }
  return Number(value)
}

export function parseArgs(argv) {
  const opts = {
    repo: process.env.GITHUB_REPOSITORY ?? '',
    workflow: 'ci.yml',
    label: 'autorelease: pending',
    attempts: 5,
    retryDelayMs: 2000,
  }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    const takeValue = (name) => {
      if (i + 1 >= argv.length) throw new Error(`Missing value for ${name}`)
      return argv[++i]
    }
    if (arg === '--repo') opts.repo = takeValue(arg)
    else if (arg.startsWith('--repo=')) opts.repo = arg.slice('--repo='.length)
    else if (arg === '--workflow') opts.workflow = takeValue(arg)
    else if (arg.startsWith('--workflow=')) opts.workflow = arg.slice('--workflow='.length)
    else if (arg === '--label') opts.label = takeValue(arg)
    else if (arg.startsWith('--label=')) opts.label = arg.slice('--label='.length)
    else if (arg === '--attempts') opts.attempts = parseInteger(takeValue(arg), '--attempts', { min: 1 })
    else if (arg.startsWith('--attempts='))
      opts.attempts = parseInteger(arg.slice('--attempts='.length), '--attempts', { min: 1 })
    else if (arg === '--retry-delay-ms') opts.retryDelayMs = parseInteger(takeValue(arg), '--retry-delay-ms', { min: 0 })
    else if (arg.startsWith('--retry-delay-ms='))
      opts.retryDelayMs = parseInteger(arg.slice('--retry-delay-ms='.length), '--retry-delay-ms', { min: 0 })
    else if (arg === '--help' || arg === '-h') {
      console.log(
        'Usage: node scripts/trigger-release-pr-ci.mjs [--repo owner/name] [--workflow ci.yml] [--label "autorelease: pending"] [--attempts 5] [--retry-delay-ms 2000]',
      )
      process.exit(0)
    } else {
      throw new Error(`Unknown argument: ${arg}`)
    }
  }
  if (!REPO_RE.test(opts.repo)) {
    throw new Error(`Invalid repository ${JSON.stringify(opts.repo)}: expected owner/name`)
  }
  if (!opts.workflow) throw new Error('Workflow name must not be empty')
  return opts
}

function listOpenPrs(repo) {
  // Deliberately avoid --label: GitHub's label filter uses the eventually
  // consistent search index and can miss a just-created Release PR.
  const output = gh([
    'pr',
    'list',
    '--repo',
    repo,
    '--state',
    'open',
    '--limit',
    '200',
    '--json',
    'number,headRefName,headRefOid,labels,url',
  ])
  try {
    return JSON.parse(output)
  } catch {
    throw new Error('gh pr list returned invalid JSON')
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  for (let attempt = 1; attempt <= opts.attempts; attempt++) {
    const prs = listOpenPrs(opts.repo)
    const pr = selectOpenReleasePr(prs, { label: opts.label })
    if (pr) {
      gh([
        'workflow',
        'run',
        opts.workflow,
        '--repo',
        opts.repo,
        '--ref',
        pr.headRefName,
      ])
      console.log(
        `Dispatched ${opts.workflow} on ${pr.headRefName} for Release PR #${pr.number}`,
      )
      return
    }
    console.log(
      `No open Release PR labeled "${opts.label}" found (attempt ${attempt}/${opts.attempts}).`,
    )
    if (attempt < opts.attempts) await sleep(opts.retryDelayMs)
  }
  throw new Error(
    `No open Release PR labeled "${opts.label}" found after ${opts.attempts} attempts; refusing to leave a Release PR without CI`,
  )
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err))
    process.exit(1)
  })
}
