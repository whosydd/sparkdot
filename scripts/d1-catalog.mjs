import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import process from 'node:process'

export const EXPECTED_SITE_COUNT = 295

const siteFields = [
  { key: 'id', column: 'id', kind: 'text' },
  { key: 'name', column: 'name', kind: 'text' },
  { key: 'url', column: 'url', kind: 'text' },
  { key: 'domain', column: 'domain', kind: 'text' },
  { key: 'category', column: 'category', kind: 'text' },
  { key: 'description', column: 'description', kind: 'text' },
  { key: 'useCase', column: 'use_case', kind: 'text' },
  { key: 'tags', column: 'tags', kind: 'tags' },
  { key: 'paid', column: 'paid', kind: 'paid' },
]

const requiredTextFields = siteFields.filter(
  (field) => field.kind === 'text' && field.key !== 'id' && field.key !== 'url',
)
export const SITE_COLUMNS = siteFields.map((field) => field.column)

function siteLabel(site, index) {
  const id = typeof site?.id === 'string' && site.id.trim() ? `id: ${site.id}` : 'missing id'
  const name = typeof site?.name === 'string' && site.name.trim() ? `"${site.name}"` : 'missing name'
  return `site #${index + 1} ${name} (${id})`
}

export function normalizeUrl(rawUrl) {
  const url = new URL(rawUrl)
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`unsupported protocol "${url.protocol}"`)
  }
  const hostname = url.hostname.toLowerCase().replace(/^www\./, '')
  const port = url.port ? `:${url.port}` : ''
  const pathname = url.pathname.replace(/\/+$/, '')
  return `${url.protocol}//${hostname}${port}${pathname}${url.search}`
}

function validateSiteIdentity(site, index, seenIds) {
  const label = siteLabel(site, index)
  const issues = []

  let id
  if (typeof site.id === 'string' && site.id.trim()) {
    id = site.id.trim()
    const existing = seenIds.get(id)
    if (existing !== undefined) {
      issues.push(`${label}: duplicate id "${site.id}" also used by ${existing.label}`)
    } else {
      seenIds.set(id, { label })
    }
  } else {
    issues.push(`${label}: missing required field "id"`)
  }

  let url
  let normalizedUrl
  if (typeof site.url === 'string' && site.url.trim()) {
    url = site.url.trim()
    try {
      normalizedUrl = normalizeUrl(url)
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      issues.push(`${label}: field "url" is not a valid http(s) URL (${reason})`)
    }
  } else {
    issues.push(`${label}: missing required field "url"`)
  }

  return { id, url, normalizedUrl, issues }
}

function validateCatalogSites(catalog) {
  if (!Array.isArray(catalog)) {
    return ['catalog data must be a JSON array of Sites']
  }

  const issues = []
  if (catalog.length !== EXPECTED_SITE_COUNT) {
    issues.push(`catalog has ${catalog.length} Sites; expected ${EXPECTED_SITE_COUNT}`)
  }

  const seenIds = new Map()
  const seenUrls = new Map()

  catalog.forEach((site, index) => {
    const label = siteLabel(site, index)
    if (site === null || typeof site !== 'object' || Array.isArray(site)) {
      issues.push(`${label}: Site must be an object`)
      return
    }

    const identity = validateSiteIdentity(site, index, seenIds)
    issues.push(...identity.issues)

    for (const field of requiredTextFields) {
      const value = site[field.key]
      if (typeof value !== 'string' || value.trim().length === 0) {
        issues.push(`${label}: missing required field "${field.key}"`)
      }
    }

    if (
      !Array.isArray(site.tags) ||
      site.tags.length === 0 ||
      site.tags.some((tag) => typeof tag !== 'string' || tag.trim().length === 0)
    ) {
      issues.push(`${label}: field "tags" must be a non-empty array of non-empty strings`)
    }

    if (typeof site.paid !== 'boolean') {
      issues.push(`${label}: field "paid" must be a boolean`)
    }

    if (identity.normalizedUrl !== undefined) {
      const existing = seenUrls.get(identity.normalizedUrl)
      if (existing !== undefined) {
        issues.push(
          `${label}: normalized URL "${identity.normalizedUrl}" conflicts with ${existing.label} (url: ${JSON.stringify(existing.url)} vs ${JSON.stringify(site.url)})`,
        )
      } else {
        seenUrls.set(identity.normalizedUrl, { label, url: site.url })
      }
    }
  })

  return issues
}

export function sqlLiteral(value) {
  if (typeof value === 'number') return String(value)
  return `'${String(value).replace(/'/g, "''")}'`
}

function siteValue(site, field) {
  if (field.kind === 'tags') return JSON.stringify(site.tags)
  if (field.kind === 'paid') return site.paid ? 1 : 0
  return site[field.key]
}

function buildImportSql(sites) {
  const maxStatementBytes = 40_000
  const statements = ['DELETE FROM sites']
  let rows = []
  let statementBytes = 0

  const flushRows = () => {
    if (rows.length === 0) return
    statements.push(`INSERT INTO sites (${SITE_COLUMNS.join(', ')}) VALUES ${rows.join(', ')}`)
    rows = []
    statementBytes = 0
  }

  for (const site of sites) {
    const values = siteFields.map((field) => siteValue(site, field))
    const row = `(${values.map(sqlLiteral).join(', ')})`
    const rowBytes = Buffer.byteLength(row)
    if (rows.length > 0 && statementBytes + rowBytes > maxStatementBytes) {
      flushRows()
    }
    rows.push(row)
    statementBytes += rowBytes
  }
  flushRows()

  return `${statements.join(';\n')};`
}

export function rowsToObjects(result) {
  const columns = result?.results?.columns ?? []
  const rows = result?.results?.rows ?? []
  return rows.map((row) => Object.fromEntries(columns.map((column, index) => [column, row[index]])))
}

function formatPath(projectRoot, path) {
  const relativePath = relative(projectRoot, path)
  return relativePath && !relativePath.startsWith('..') ? relativePath : path
}

function readCatalogJson(inputPath, projectRoot) {
  try {
    return JSON.parse(readFileSync(inputPath, 'utf8'))
  } catch (error) {
    throw new Error(
      `could not read ${formatPath(projectRoot, inputPath)}: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
}

export function loadCatalogSiteIdentities(inputPath, projectRoot) {
  const catalog = readCatalogJson(inputPath, projectRoot)
  const inputLabel = formatPath(projectRoot, inputPath)
  if (!Array.isArray(catalog)) {
    throw new Error(`Catalog ${inputLabel} must be a JSON array of Sites`)
  }

  const issues = []
  const seenIds = new Map()
  const sites = []
  catalog.forEach((site, index) => {
    const label = siteLabel(site, index)
    if (site === null || typeof site !== 'object' || Array.isArray(site)) {
      issues.push(`${label}: Site must be an object`)
      return
    }

    const identity = validateSiteIdentity(site, index, seenIds)
    issues.push(...identity.issues)
    if (identity.issues.length === 0) sites.push({ id: identity.id, url: identity.url })
  })

  if (issues.length > 0) {
    throw new Error(
      `${issues.length} validation issue(s) in ${inputLabel}:\n${issues.map((issue) => `- ${issue}`).join('\n')}`,
    )
  }
  return sites
}

function loadCatalog(inputPath, projectRoot) {
  const catalog = readCatalogJson(inputPath, projectRoot)

  const issues = validateCatalogSites(catalog)
  if (issues.length > 0) {
    throw new Error(
      `${issues.length} validation issue(s) in ${formatPath(projectRoot, inputPath)}:\n${issues.map((issue) => `- ${issue}`).join('\n')}`,
    )
  }

  return catalog
}

export function parseFlagArgs(argv, flags) {
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]
    const direct = Object.hasOwn(flags, argument) ? flags[argument] : undefined
    if (direct && !direct.takesValue) {
      direct.apply()
      continue
    }
    if (direct?.takesValue) {
      const value = argv[index + 1]
      if (!value) throw new Error(`${argument} requires a value`)
      index += 1
      direct.apply(value)
      continue
    }
    const equalsIndex = argument.indexOf('=')
    if (equalsIndex > 0) {
      const flag = argument.slice(0, equalsIndex)
      const value = argument.slice(equalsIndex + 1)
      const spec = Object.hasOwn(flags, flag) ? flags[flag] : undefined
      if (spec?.takesValue) {
        if (!value) throw new Error(`${flag} requires a value`)
        spec.apply(value)
        continue
      }
    }
    throw new Error(`Unknown argument: ${argument}`)
  }
}

export function parseCatalogArgs(
  argv,
  {
    projectRoot,
    allowPersistTo = false,
    allowDatabaseId = false,
    allowUrl = false,
    defaultDatabaseId,
    defaultUrl,
  } = {},
) {
  const options = {
    inputPath: join(projectRoot, 'src', 'data', 'sites.json'),
    persistTo: undefined,
    databaseId: allowDatabaseId ? defaultDatabaseId : undefined,
    url: allowUrl ? defaultUrl : undefined,
    help: false,
  }

  parseFlagArgs(argv, {
    '--help': {
      takesValue: false,
      apply: () => {
        options.help = true
      },
    },
    '-h': {
      takesValue: false,
      apply: () => {
        options.help = true
      },
    },
    '--input': {
      takesValue: true,
      apply: (value) => {
        options.inputPath = resolve(process.cwd(), value)
      },
    },
    ...(allowPersistTo
      ? {
          '--persist-to': {
            takesValue: true,
            apply: (value) => {
              options.persistTo = resolve(process.cwd(), value)
            },
          },
        }
      : {}),
    ...(allowDatabaseId
      ? {
          '--database-id': {
            takesValue: true,
            apply: (value) => {
              options.databaseId = value
            },
          },
        }
      : {}),
    ...(allowUrl
      ? {
          '--url': {
            takesValue: true,
            apply: (value) => {
              options.url = value
            },
          },
        }
      : {}),
  })

  if (!options.help && allowDatabaseId && (!options.databaseId || !options.databaseId.trim())) {
    throw new Error('missing remote D1 database ID: pass --database-id or set SPARKDOT_D1_DATABASE_ID')
  }

  if (options.databaseId !== undefined) options.databaseId = options.databaseId?.trim()
  if (options.url !== undefined) options.url = options.url?.trim()
  return options
}

function resolveCfBin(projectRoot) {
  const configured = process.env.SPARKDOT_CF_BIN
  if (configured) return resolve(configured)
  return join(projectRoot, 'node_modules', '.bin', process.platform === 'win32' ? 'cf.cmd' : 'cf')
}

export function createCfRunner(projectRoot) {
  const cfBin = resolveCfBin(projectRoot)
  return function runCf(args) {
    if (!existsSync(cfBin)) {
      throw new Error(`Cloudflare CLI not found at ${cfBin}. Run npm install first.`)
    }
    const result = spawnSync(cfBin, args, {
      cwd: projectRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    if (result.error) throw new Error(`Failed to run cf: ${result.error.message}`)
    if (result.status !== 0) {
      const details = [result.stderr, result.stdout].filter(Boolean).join('\n').trim()
      throw new Error(
        `cf ${args.slice(0, 3).join(' ')} failed${result.status === null ? '' : ` with exit code ${result.status}`}${details ? `:\n${details}` : ''}`,
      )
    }
    return result.stdout
  }
}

export function parseCfJsonResults(stdout) {
  const parsed = JSON.parse(stdout)
  const results = Array.isArray(parsed) ? parsed : [parsed]
  for (const result of results) {
    if (result && result.success === false) {
      throw new Error(`D1 statement failed: ${JSON.stringify(result.errors ?? result)}`)
    }
  }
  return results
}

export function createRemoteD1Target(projectRoot, databaseId) {
  const runCf = createCfRunner(projectRoot)
  const migrationsDirectory = join(projectRoot, 'migrations')
  return {
    label: `remote database ${databaseId}`,
    applyMigrations() {
      runCf(['d1', 'migrations', 'apply', databaseId, '--dir', migrationsDirectory])
    },
    executeSql(sql) {
      return parseCfJsonResults(runCf(['d1', 'raw', databaseId, '--sql', sql]))
    },
  }
}

function siteFieldMatches(site, field, row) {
  const actual = row[field.column]
  if (field.kind === 'tags') {
    if (typeof actual !== 'string') return false
    try {
      return JSON.stringify(JSON.parse(actual)) === JSON.stringify(site.tags)
    } catch {
      return false
    }
  }
  if (field.kind === 'paid') return actual === (site.paid ? 1 : 0)
  return actual === site[field.key]
}

export function verifyStoredSites(catalog, storedRows, targetLabel) {
  const differences = []
  if (storedRows.length !== catalog.length) {
    differences.push(`Expected ${catalog.length} Sites in ${targetLabel}, found ${storedRows.length}`)
  }

  const storedById = new Map()
  for (const row of storedRows) {
    const id = String(row.id)
    if (storedById.has(id)) differences.push(`Duplicate Site ID ${JSON.stringify(id)} in ${targetLabel}`)
    else storedById.set(id, row)
  }

  const normalizedUrls = new Map()
  for (const row of storedRows) {
    const id = String(row.id)
    let normalized
    try {
      normalized = normalizeUrl(String(row.url))
    } catch (error) {
      differences.push(
        `Site ${id}: invalid url ${JSON.stringify(row.url)} (${error instanceof Error ? error.message : String(error)})`,
      )
      continue
    }
    const existing = normalizedUrls.get(normalized)
    if (existing !== undefined) {
      differences.push(`Site ${id}: normalized URL "${normalized}" duplicates Site ${existing}`)
    } else {
      normalizedUrls.set(normalized, id)
    }
  }

  for (const site of catalog) {
    const row = storedById.get(site.id)
    if (!row) {
      differences.push(`Site ${site.id}: missing from ${targetLabel}`)
      continue
    }
    const mismatchedFields = siteFields.filter((field) => !siteFieldMatches(site, field, row)).map((field) => field.key)
    if (mismatchedFields.length > 0) {
      differences.push(`Site ${site.id}: mismatched field(s) ${mismatchedFields.join(', ')}`)
    }
  }

  if (differences.length > 0) {
    throw new Error(differences.join('\n'))
  }
}

export function readStoredSites(target) {
  const [result] = target.executeSql(`SELECT ${SITE_COLUMNS.join(', ')} FROM sites ORDER BY id`)
  return rowsToObjects(result)
}

export function prepareCatalogCommand({ projectRoot, argv = process.argv.slice(2), usage, errorPrefix, parseOptions }) {
  let options
  try {
    options = parseOptions(argv)
  } catch (error) {
    console.error(`${errorPrefix} aborted: ${error instanceof Error ? error.message : String(error)}`)
    process.exitCode = 2
    return undefined
  }

  if (options.help) {
    console.log(usage)
    return undefined
  }

  let catalog
  try {
    catalog = loadCatalog(options.inputPath, projectRoot)
  } catch (error) {
    console.error(`${errorPrefix} aborted: ${error instanceof Error ? error.message : String(error)}`)
    process.exitCode = 1
    return undefined
  }

  return { options, catalog }
}

export function runCatalogImportCli({
  projectRoot,
  usage,
  errorPrefix,
  argv = process.argv.slice(2),
  parseOptions,
  createTarget,
}) {
  const prepared = prepareCatalogCommand({
    projectRoot,
    argv,
    usage,
    errorPrefix,
    parseOptions,
  })
  if (!prepared) return
  const { options, catalog } = prepared

  try {
    const target = createTarget(options)
    console.log(`Validated ${catalog.length} Sites from ${formatPath(projectRoot, options.inputPath)}.`)
    target.applyMigrations()
    console.log(`Applied D1 migrations to ${target.label}.`)
    target.executeSql(buildImportSql(catalog))

    const storedRows = readStoredSites(target)
    verifyStoredSites(catalog, storedRows, target.label)
    console.log(
      `Imported ${catalog.length} Sites into ${target.label} and verified ${storedRows.length} rows with unique Site URLs.`,
    )
  } catch (error) {
    console.error(`${errorPrefix} failed: ${error instanceof Error ? error.message : String(error)}`)
    process.exitCode = 1
  }
}
