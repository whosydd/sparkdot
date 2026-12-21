import { execFile, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { expect, test } from '@playwright/test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { resetIsolatedLocalD1, runLocalD1Sql } from './helpers/local-d1'

type ExpectedSite = {
  id: string
  name: string
  url: string
  domain: string
  category: string
  description: string
  useCase: string
  tags: string[]
  paid: boolean
}

const projectRoot = fileURLToPath(new URL('..', import.meta.url))
const sites = JSON.parse(readFileSync(join(projectRoot, 'src', 'data', 'sites.json'), 'utf8')) as ExpectedSite[]
const initScript = join(projectRoot, 'scripts', 'init-local-d1.mjs')
const sharedD1Script = join(projectRoot, 'scripts', 'd1-catalog.mjs')
const remoteImportScript = join(projectRoot, 'scripts', 'import-remote-d1.mjs')
const smokeScript = join(projectRoot, 'scripts', 'verify-online-catalog.mjs')
const {
  EXPECTED_SITE_COUNT: expectedSiteCount,
  SITE_COLUMNS: siteColumns,
  normalizeUrl,
  rowsToObjects,
  sqlLiteral,
} = (await import(pathToFileURL(sharedD1Script).href)) as {
  EXPECTED_SITE_COUNT: number
  SITE_COLUMNS: string[]
  normalizeUrl: (rawUrl: string) => string
  rowsToObjects: (result: unknown) => Record<string, unknown>[]
  sqlLiteral: (value: unknown) => string
}
const { executeSql } = (await import(pathToFileURL(initScript).href)) as {
  executeSql: (
    sql: string,
    persistTo?: string,
  ) => Array<{
    success: boolean
    results: { columns: string[]; rows: unknown[][] }
  }>
}

type MutableSite = Record<string, unknown>

const tempDirectories: string[] = []

test.afterEach(() => {
  for (const directory of tempDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true })
  }
})

function createTempDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'sparkdot-d1-'))
  tempDirectories.push(directory)
  return directory
}

function cloneSites(): MutableSite[] {
  return (sites as MutableSite[]).map((site) => ({
    ...site,
    tags: [...(site.tags as string[])],
  }))
}

function writeFixture(catalog: MutableSite[]): string {
  const inputPath = join(createTempDirectory(), 'sites.json')
  writeFileSync(inputPath, JSON.stringify(catalog))
  return inputPath
}

function runInit(args: string[]) {
  return spawnSync(process.execPath, [initScript, ...args], {
    cwd: projectRoot,
    encoding: 'utf8',
  })
}

function runRemoteImport(args: string[], env: NodeJS.ProcessEnv = process.env) {
  return spawnSync(process.execPath, [remoteImportScript, ...args], {
    cwd: projectRoot,
    encoding: 'utf8',
    env,
  })
}

function runNodeAsync(script: string, args: string[], env: NodeJS.ProcessEnv) {
  return new Promise<{ stdout: string; stderr: string; status: number | null }>((resolve, reject) => {
    execFile(
      process.execPath,
      [script, ...args],
      { cwd: projectRoot, encoding: 'utf8', env },
      (error, stdout, stderr) => {
        if (error && typeof error.code !== 'number') {
          reject(error)
          return
        }
        resolve({ stdout, stderr, status: error ? Number(error.code) : 0 })
      },
    )
  })
}

function createFakeCf() {
  const directory = createTempDirectory()
  const cfBin = join(directory, 'cf.mjs')
  const statePath = join(directory, 'state.sqlite')
  const logPath = join(directory, 'cf.log')
  writeFileSync(
    cfBin,
    `#!/usr/bin/env node
import { appendFileSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'

const args = process.argv.slice(2)
const statePath = process.env.SPARKDOT_FAKE_CF_STATE
const logPath = process.env.SPARKDOT_FAKE_CF_LOG
const log = (entry) => appendFileSync(logPath, JSON.stringify(entry) + '\\n')

if (args[0] === 'd1' && args[1] === 'migrations' && args[2] === 'apply') {
  const databaseId = args[3]
  const dirIndex = args.indexOf('--dir')
  const dir = dirIndex >= 0 ? args[dirIndex + 1] : undefined
  log({ command: 'migrations-apply', databaseId, dir })
  const db = new DatabaseSync(statePath)
  if (dir) {
    for (const file of readdirSync(dir).filter((name) => name.endsWith('.sql')).sort()) {
      db.exec(readFileSync(join(dir, file), 'utf8'))
    }
  }
  db.close()
  console.log(JSON.stringify({ success: true }))
} else if (args[0] === 'd1' && args[1] === 'raw') {
  const databaseId = args[2]
  const sqlIndex = args.indexOf('--sql')
  const sql = sqlIndex >= 0 ? args[sqlIndex + 1] : ''
  const db = new DatabaseSync(statePath)
  if (sql.trim().toUpperCase().startsWith('SELECT')) {
    const rows = db.prepare(sql).all().map((row) => ({ ...row }))
    const columns = rows.length > 0 ? Object.keys(rows[0]) : []
    const tamperId = process.env.SPARKDOT_FAKE_CF_TAMPER_ID
    const tamperUrl = process.env.SPARKDOT_FAKE_CF_TAMPER_URL
    if (tamperId && tamperUrl) {
      const targetRow = rows.find((row) => row.id === tamperId)
      if (targetRow) targetRow.url = tamperUrl
    }
    log({ command: 'raw-select', databaseId, columns })
    console.log(JSON.stringify([{
      success: true,
      results: { columns, rows: rows.map((row) => columns.map((column) => row[column])) },
    }]))
  } else {
    db.exec(sql)
    log({
      command: 'raw-write',
      databaseId,
      sqlPrefix: sql.slice(0, 80),
      sqlBytes: Buffer.byteLength(sql),
    })
    console.log(JSON.stringify([{ success: true }]))
  }
  db.close()
} else {
  console.error('unsupported fake cf invocation', args.join(' '))
  process.exitCode = 2
}
`,
    'utf8',
  )
  chmodSync(cfBin, 0o755)
  return { cfBin, statePath, logPath }
}

function fakeCfEnv(fakeCf: ReturnType<typeof createFakeCf>, extra: NodeJS.ProcessEnv = {}) {
  return {
    ...process.env,
    SPARKDOT_CF_BIN: fakeCf.cfBin,
    SPARKDOT_FAKE_CF_STATE: fakeCf.statePath,
    SPARKDOT_FAKE_CF_LOG: fakeCf.logPath,
    ...extra,
  }
}

test('remote import aborts before touching D1 when no database ID is configured', () => {
  const env = { ...process.env }
  delete env.SPARKDOT_D1_DATABASE_ID

  const result = runRemoteImport([], env)

  expect(result.status).not.toBe(0)
  expect(result.stderr).toContain('SPARKDOT_D1_DATABASE_ID')
})

test('remote import validates the Catalog before applying migrations or writing Sites', () => {
  const broken = cloneSites()
  broken[0].description = ''
  const inputPath = writeFixture(broken)
  const fakeCf = createFakeCf()

  const result = runRemoteImport(['--database-id', 'test-database-id', '--input', inputPath], fakeCfEnv(fakeCf))

  expect(result.status).not.toBe(0)
  expect(result.stderr).toContain(String(broken[0].id))
  expect(result.stderr).toContain('description')
  expect(existsSync(fakeCf.logPath)).toBe(false)
})

test('remote import applies migrations, verifies Sites, and re-runs idempotently', () => {
  const fakeCf = createFakeCf()
  const env = fakeCfEnv(fakeCf)

  const firstRun = runRemoteImport(['--database-id', 'test-database-id'], env)
  expect(firstRun.status, firstRun.stderr).toBe(0)
  const secondRun = runRemoteImport(['--database-id=test-database-id'], env)
  expect(secondRun.status, secondRun.stderr).toBe(0)

  for (const result of [firstRun, secondRun]) {
    expect(result.stdout).toContain(
      'Imported 295 Sites into remote database test-database-id and verified 295 rows with unique Site URLs.',
    )
  }

  const entries = readFileSync(fakeCf.logPath, 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as Record<string, unknown>)
  const migrateEntries = entries.filter((entry) => entry.command === 'migrations-apply')
  const writeEntries = entries.filter((entry) => entry.command === 'raw-write')
  const selectEntries = entries.filter((entry) => entry.command === 'raw-select')

  expect(migrateEntries).toHaveLength(2)
  for (const entry of migrateEntries) {
    expect(entry).toEqual({
      command: 'migrations-apply',
      databaseId: 'test-database-id',
      dir: join(projectRoot, 'migrations'),
    })
  }
  expect(writeEntries).toHaveLength(2)
  for (const entry of writeEntries) {
    expect(entry.databaseId).toBe('test-database-id')
    expect(entry.sqlPrefix).toContain('DELETE FROM sites')
    expect(entry.sqlBytes).toBeGreaterThan(10_000)
  }
  expect(selectEntries).toHaveLength(2)
  for (const entry of selectEntries) {
    expect(entry.databaseId).toBe('test-database-id')
    expect(entry.columns).toEqual(siteColumns)
  }
})

test('remote import rejects stored Sites that differ from the Catalog seed', () => {
  const fakeCf = createFakeCf()
  const env = fakeCfEnv(fakeCf, {
    SPARKDOT_FAKE_CF_TAMPER_ID: sites[0].id,
    SPARKDOT_FAKE_CF_TAMPER_URL: sites[1].url,
  })

  const result = runRemoteImport(['--database-id', 'test-database-id'], env)

  expect(result.status).not.toBe(0)
  expect(result.stderr).toContain(String(sites[0].id))
  expect(result.stderr).toContain('url')
})

test('verifies the online homepage and D1 Catalog against the seed', async () => {
  const fakeCf = createFakeCf()
  const env = fakeCfEnv(fakeCf)
  const catalog = cloneSites()
  catalog[0].url = "https://example.test/a'b?x=1&y=2"
  const inputPath = writeFixture(catalog)
  const importResult = runRemoteImport(['--database-id', 'test-database-id', '--input', inputPath], env)
  expect(importResult.status, importResult.stderr).toBe(0)

  const html = `<!DOCTYPE html><html><body>${catalog
    .map(
      (site) =>
        `<article class="site-card tone-0">${renderToStaticMarkup(
          createElement('a', { className: 'visit-link', href: String(site.url) }, '打开网站'),
        )}</article>`,
    )
    .join('')}</body></html>`
  const server = createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    response.end(html)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))

  try {
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('missing HTTP server address')
    const result = await runNodeAsync(
      smokeScript,
      ['--url', `http://127.0.0.1:${address.port}/`, '--database-id', 'test-database-id', '--input', inputPath],
      env,
    )

    expect(result.status, result.stderr).toBe(0)
    expect(result.stdout).toContain('Verified online Catalog')
    expect(result.stdout).toContain('295 Site cards')
    expect(result.stdout).toContain('Verified remote database test-database-id: 295 Sites')
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()))
    })
  }
})

test('rejects a catalog whose Site count is not 295 before touching local D1', () => {
  expect(sites.length).toBe(expectedSiteCount)
  const persistTo = join(createTempDirectory(), 'state')
  const inputPath = writeFixture(cloneSites().slice(0, expectedSiteCount - 1))

  const result = runInit(['--input', inputPath, '--persist-to', persistTo])

  expect(result.status).not.toBe(0)
  expect(result.stderr).toContain(String(expectedSiteCount - 1))
  expect(result.stderr).toContain(String(expectedSiteCount))
  expect(existsSync(persistTo)).toBe(false)
})

test('names Sites with missing required fields and aborts the import', () => {
  const persistTo = join(createTempDirectory(), 'state')
  const broken = cloneSites()
  broken[0].description = '   '
  broken[1].useCase = ''
  broken[2].tags = []
  delete broken[3].paid
  const inputPath = writeFixture(broken)

  const result = runInit(['--input', inputPath, '--persist-to', persistTo])

  expect(result.status).not.toBe(0)
  expect(result.stderr).toContain(String(broken[0].id))
  expect(result.stderr).toContain('description')
  expect(result.stderr).toContain(String(broken[1].id))
  expect(result.stderr).toContain('useCase')
  expect(result.stderr).toContain(String(broken[2].id))
  expect(result.stderr).toContain('tags')
  expect(result.stderr).toContain(String(broken[3].id))
  expect(result.stderr).toContain('paid')
  expect(existsSync(persistTo)).toBe(false)
})

test('lists both Sites when normalized URLs conflict', () => {
  const persistTo = join(createTempDirectory(), 'state')
  const catalog = cloneSites()
  const first = catalog[0]
  const second = catalog[1]
  const firstUrl = new URL(String(first.url))
  const normalizedFirstUrl = normalizeUrl(String(first.url))
  const conflictHost = `www.${firstUrl.hostname.replace(/^www\./i, '')}`.toUpperCase()
  const conflictPath = `${firstUrl.pathname.replace(/\/+$/, '')}/`
  second.url = `${firstUrl.protocol.toUpperCase()}//${conflictHost}${firstUrl.port ? `:${firstUrl.port}` : ''}${conflictPath}${firstUrl.search}`
  const inputPath = writeFixture(catalog)

  const result = runInit(['--input', inputPath, '--persist-to', persistTo])

  expect(result.status).not.toBe(0)
  expect(result.stderr).toContain(normalizedFirstUrl)
  expect(result.stderr).toContain(String(first.id))
  expect(result.stderr).toContain(String(second.id))
  expect(existsSync(persistTo)).toBe(false)
})

test('serves the Catalog and search results from the isolated local D1', async ({ page }) => {
  await page.route('**/api/screenshots/**', (route) => route.abort())
  const targetIndex = sites.findIndex((site) => site.name === 'RealFaviconGenerator')
  const target = sites[targetIndex]
  if (!target) throw new Error('RealFaviconGenerator is missing from the catalog fixture')
  const categoryCount = new Set(sites.map((site) => site.category)).size
  const targetCategoryCount = sites.filter((site) => site.category === target.category).length
  const targetTagCounts = target.tags.map(
    (tag) => [tag, sites.filter((site) => site.tags.includes(tag)).length] as const,
  )

  await page.goto('/', { waitUntil: 'networkidle' })
  await expect(page.getByRole('article')).toHaveCount(expectedSiteCount)

  try {
    await runLocalD1Sql(`DELETE FROM sites WHERE id = ${sqlLiteral(target.id)}`)

    await page.reload({ waitUntil: 'networkidle' })
    await expect(page.getByRole('article')).toHaveCount(expectedSiteCount - 1)
    await expect(page.getByText(`${expectedSiteCount - 1} 个精选站点`).first()).toBeVisible()
    await expect(page.getByText(`${expectedSiteCount - 1} 个已收录站点`)).toBeVisible()
    await expect(page.getByText(`${expectedSiteCount - 1} SITES · ${categoryCount} CATEGORIES`)).toBeVisible()
    await expect(
      page.getByRole('group', { name: '按用途筛选站点' }).getByRole('button', {
        name: new RegExp(`^${target.category} `),
      }),
    ).toContainText(String(targetCategoryCount - 1))

    await page.getByRole('button', { name: '功能标签' }).click()
    const tagGroup = page.getByRole('group', { name: '按功能标签筛选' })
    for (const [tag, count] of targetTagCounts) {
      const tagButton = tagGroup.getByRole('button', { name: `${tag} ${count - 1}`, exact: true })
      if (count - 1 === 0) await expect(tagButton).toHaveCount(0)
      else await expect(tagButton).toBeVisible()
    }

    await expect(page.getByRole('heading', { name: target.name, exact: true })).toHaveCount(0)
    await page.getByRole('searchbox', { name: '搜索站点' }).fill('realfavicongenerator')
    await expect(page.getByRole('heading', { name: '还没有找到匹配的资源' })).toBeVisible()
  } finally {
    resetIsolatedLocalD1()
  }

  await page.goto('/', { waitUntil: 'networkidle' })
  await expect(page.getByRole('article')).toHaveCount(expectedSiteCount)
  await expect(page.getByText(`${expectedSiteCount} 个已收录站点`)).toBeVisible()
  await expect(
    page.getByRole('article').nth(targetIndex).getByRole('heading', { name: target.name, exact: true }),
  ).toBeVisible()
})

test('initializes local D1 from migrations, re-initializes stale state idempotently, and preserves Site fields', () => {
  const persistTo = join(createTempDirectory(), 'state')
  const previous = cloneSites()
  const previousFirstUrl = previous[0].url
  previous[0].url = previous[1].url
  previous[1].url = previousFirstUrl
  previous[2].id = 'legacy-site-id-for-reinit'
  const previousInputPath = writeFixture(previous)

  const initialRun = runInit(['--input', previousInputPath, '--persist-to', persistTo])
  expect(initialRun.status, initialRun.stderr).toBe(0)

  const firstRun = runInit(['--persist-to', persistTo])
  expect(firstRun.status, firstRun.stderr).toBe(0)

  const secondRun = runInit(['--persist-to', persistTo])
  expect(secondRun.status, secondRun.stderr).toBe(0)

  const queryResults = executeSql(`SELECT ${siteColumns.join(', ')} FROM sites`, persistTo)
  expect(queryResults).toHaveLength(1)
  expect(queryResults[0].success).toBe(true)

  const storedSites = rowsToObjects(queryResults[0])
  expect(storedSites).toHaveLength(expectedSiteCount)
  expect(new Set(storedSites.map((site) => site.id)).size).toBe(expectedSiteCount)
  expect(new Set(storedSites.map((site) => site.url)).size).toBe(expectedSiteCount)

  const storedById = new Map(storedSites.map((site) => [String(site.id), site]))
  for (const expected of sites) {
    const row = storedById.get(expected.id)
    expect(row, `missing Site ${expected.id}`).toBeDefined()
    expect(row!.name).toBe(expected.name)
    expect(row!.url).toBe(expected.url)
    expect(row!.domain).toBe(expected.domain)
    expect(row!.category).toBe(expected.category)
    expect(row!.description).toBe(expected.description)
    expect(row!.use_case).toBe(expected.useCase)
    expect(row!.paid).toBe(expected.paid ? 1 : 0)
    expect(JSON.parse(String(row!.tags))).toEqual(expected.tags)
  }
})
