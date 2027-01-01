#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const REPO_RE = /^[^/\s]+\/[^/\s]+$/

/**
 * Pick the newest open Release Please pull request.
 */
export function selectOpenReleasePr(prs) {
  if (!Array.isArray(prs)) {
    throw new Error('Expected gh pr list to return a JSON array')
  }
  return (
    prs
      .filter((pr) => pr && typeof pr === 'object')
      .filter((pr) => typeof pr.headRefName === 'string' && pr.headRefName.length > 0)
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

export function parseArgs(argv) {
  const opts = {
    repo: process.env.GITHUB_REPOSITORY ?? '',
    workflow: 'ci.yml',
    label: 'autorelease: pending',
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
    else if (arg === '--help' || arg === '-h') {
      console.log(
        'Usage: node scripts/trigger-release-pr-ci.mjs [--repo owner/name] [--workflow ci.yml] [--label "autorelease: pending"]',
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

function main() {
  const opts = parseArgs(process.argv.slice(2))
  const output = gh([
    'pr',
    'list',
    '--repo',
    opts.repo,
    '--state',
    'open',
    '--label',
    opts.label,
    '--limit',
    '20',
    '--json',
    'number,headRefName,headRefOid,url',
  ])
  let prs
  try {
    prs = JSON.parse(output)
  } catch {
    throw new Error('gh pr list returned invalid JSON')
  }
  const pr = selectOpenReleasePr(prs)
  if (!pr) {
    console.log(`No open Release PR labeled "${opts.label}"; nothing to dispatch.`)
    return
  }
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
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    main()
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err))
    process.exit(1)
  }
}
