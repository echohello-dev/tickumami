#!/usr/bin/env node
import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const CALVER_RE = /^([2-9]\d{3})\.([1-9]|1[0-2])\.(0|[1-9]\d*)$/
const SEMVER_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/
const STABLE_CALVER_TAG_RE = /^v([2-9]\d{3})\.([1-9]|1[0-2])\.(0|[1-9]\d*)$/

/**
 * Validate a SemVer-compatible CalVer string: YYYY.M.MICRO
 * - 4-digit UTC year (>= 2000)
 * - Unpadded UTC month (1..12)
 * - Non-negative MICRO with no leading zeros
 */
export function validateCalver(version) {
  if (typeof version !== 'string') {
    throw new Error(`Invalid CalVer version: expected string, got ${typeof version}`)
  }
  const match = CALVER_RE.exec(version)
  if (!match) {
    throw new Error(
      `Invalid CalVer version "${version}": expected YYYY.M.MICRO with 4-digit year (>= 2000), unpadded month 1-12, and non-negative micro`,
    )
  }
  return {
    year: Number(match[1]),
    month: Number(match[2]),
    micro: Number(match[3]),
    version,
  }
}

/**
 * Format a UTC nightly prerelease tag: YYYY.MM.DD-nightly (no leading "v").
 */
export function formatNightlyTag(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date)
  if (Number.isNaN(d.getTime())) {
    throw new Error(`Invalid date for nightly tag: ${String(date)}`)
  }
  const year = String(d.getUTCFullYear()).padStart(4, '0')
  const month = String(d.getUTCMonth() + 1).padStart(2, '0')
  const day = String(d.getUTCDate()).padStart(2, '0')
  return `${year}.${month}.${day}-nightly`
}

function compareYearMonth(aYear, aMonth, bYear, bMonth) {
  if (aYear !== bYear) return aYear - bYear
  return aMonth - bMonth
}

function compareCalver(a, b) {
  const ym = compareYearMonth(a.year, a.month, b.year, b.month)
  if (ym !== 0) return ym
  return a.micro - b.micro
}

function parseManifestEntry(raw) {
  if (typeof raw !== 'string') {
    throw new Error(`Invalid manifest version: expected string, got ${typeof raw}`)
  }
  const semver = SEMVER_RE.exec(raw)
  if (semver && Number(semver[1]) < 2000) {
    // Pre-CalVer bootstrap SemVer (e.g., 0.1.0)
    return null
  }
  return validateCalver(raw)
}

function parseStableCalverTag(tag) {
  if (typeof tag !== 'string') return null
  const match = STABLE_CALVER_TAG_RE.exec(tag.trim())
  if (!match) return null
  return {
    year: Number(match[1]),
    month: Number(match[2]),
    micro: Number(match[3]),
    version: `${match[1]}.${match[2]}.${match[3]}`,
  }
}

/**
 * Compute the next SemVer-compatible CalVer (YYYY.M.MICRO) for the current UTC month.
 *
 * @param {object} [options]
 * @param {Date|string|number} [options.now] Current UTC timestamp
 * @param {string[]|Record<string, string>} [options.manifestVersions] Versions from .release-please-manifest.json
 * @param {string[]} [options.tags] Existing git tag names
 * @param {string} [options.releaseAs] Optional explicit YYYY.M.MICRO override
 * @returns {string}
 */
export function computeNextCalver({
  now = new Date(),
  manifestVersions = [],
  tags = [],
  releaseAs = '',
} = {}) {
  const d = now instanceof Date ? now : new Date(now)
  if (Number.isNaN(d.getTime())) {
    throw new Error(`Invalid date: ${String(now)}`)
  }
  const nowYear = d.getUTCFullYear()
  const nowMonth = d.getUTCMonth() + 1

  const rawManifestList = Array.isArray(manifestVersions)
    ? manifestVersions
    : manifestVersions && typeof manifestVersions === 'object'
      ? Object.values(manifestVersions)
      : []

  const existingVersions = []
  let maxCurrentMonthMicro = -1

  for (const raw of rawManifestList) {
    const parsed = parseManifestEntry(raw)
    if (!parsed) continue
    if (compareYearMonth(parsed.year, parsed.month, nowYear, nowMonth) > 0) {
      throw new Error(
        `Manifest version "${parsed.version}" is ahead of current UTC month ${nowYear}.${nowMonth}`,
      )
    }
    existingVersions.push(parsed)
    if (parsed.year === nowYear && parsed.month === nowMonth) {
      maxCurrentMonthMicro = Math.max(maxCurrentMonthMicro, parsed.micro)
    }
  }

  const tagSet = new Set()
  for (const rawTag of tags) {
    if (typeof rawTag !== 'string') continue
    const trimmed = rawTag.trim()
    if (!trimmed) continue
    tagSet.add(trimmed)
    const parsed = parseStableCalverTag(trimmed)
    if (!parsed) continue
    if (compareYearMonth(parsed.year, parsed.month, nowYear, nowMonth) > 0) {
      throw new Error(
        `Git tag "${trimmed}" is ahead of current UTC month ${nowYear}.${nowMonth}`,
      )
    }
    existingVersions.push(parsed)
    if (parsed.year === nowYear && parsed.month === nowMonth) {
      maxCurrentMonthMicro = Math.max(maxCurrentMonthMicro, parsed.micro)
    }
  }

  let highestExisting = null
  for (const v of existingVersions) {
    if (!highestExisting || compareCalver(v, highestExisting) > 0) {
      highestExisting = v
    }
  }

  if (releaseAs !== undefined && releaseAs !== null && releaseAs !== '') {
    const override = validateCalver(releaseAs)
    if (compareYearMonth(override.year, override.month, nowYear, nowMonth) > 0) {
      throw new Error(`Release override "${override.version}" is ahead of current UTC month ${nowYear}.${nowMonth}`)
    }
    if (tagSet.has(`v${override.version}`)) {
      throw new Error(`Release override "${override.version}" already exists as git tag v${override.version}`)
    }
    if (highestExisting && compareCalver(override, highestExisting) <= 0) {
      throw new Error(
        `Release override "${override.version}" must be greater than existing version "${highestExisting.version}"`,
      )
    }
    return override.version
  }

  const nextMicro = maxCurrentMonthMicro + 1
  return `${nowYear}.${nowMonth}.${nextMicro}`
}

function parseArgs(argv) {
  const opts = {
    manifestPath: '.release-please-manifest.json',
    releaseAs: '',
    date: undefined,
    nightly: false,
  }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--release-as') {
      if (i + 1 >= argv.length) throw new Error('Missing value for --release-as')
      opts.releaseAs = argv[++i]
    } else if (arg.startsWith('--release-as=')) {
      opts.releaseAs = arg.slice('--release-as='.length)
    } else if (arg === '--manifest') {
      if (i + 1 >= argv.length) throw new Error('Missing value for --manifest')
      opts.manifestPath = argv[++i]
    } else if (arg.startsWith('--manifest=')) {
      opts.manifestPath = arg.slice('--manifest='.length)
    } else if (arg === '--date') {
      if (i + 1 >= argv.length) throw new Error('Missing value for --date')
      opts.date = argv[++i]
    } else if (arg.startsWith('--date=')) {
      opts.date = arg.slice('--date='.length)
    } else if (arg === '--nightly') {
      opts.nightly = true
    } else if (arg === '--help' || arg === '-h') {
      console.log(
        'Usage: node scripts/calver.mjs [--release-as <YYYY.M.MICRO>] [--manifest <path>] [--date <ISO>] [--nightly]',
      )
      process.exit(0)
    } else {
      throw new Error(`Unknown argument: ${arg}`)
    }
  }
  return opts
}

function readGitTags() {
  const output = execFileSync('git', ['tag', '--list', 'v*'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  return output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
}

function main() {
  const opts = parseArgs(process.argv.slice(2))
  const now = opts.date ? new Date(opts.date) : new Date()

  if (opts.nightly) {
    const tag = formatNightlyTag(now)
    console.log(tag)
    if (process.env.GITHUB_OUTPUT) {
      appendFileSync(process.env.GITHUB_OUTPUT, `tag=${tag}\n`, 'utf8')
    }
    return
  }

  let manifestVersions = []
  const manifestAbs = resolve(opts.manifestPath)
  if (existsSync(manifestAbs)) {
    const parsed = JSON.parse(readFileSync(manifestAbs, 'utf8'))
    manifestVersions = parsed
  } else if (opts.manifestPath !== '.release-please-manifest.json') {
    throw new Error(`Manifest file not found: ${opts.manifestPath}`)
  }

  const tags = readGitTags()
  const version = computeNextCalver({
    now,
    manifestVersions,
    tags,
    releaseAs: opts.releaseAs,
  })

  console.log(version)
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `version=${version}\n`, 'utf8')
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    main()
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err))
    process.exit(1)
  }
}
