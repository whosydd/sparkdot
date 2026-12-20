import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { expect, test } from '@playwright/test'

type FixturePage = {
  status?: number
  html: string
}

type FixtureServer = {
  url: string
  close: () => Promise<void>
}

type ScreenshotStore = {
  exists: (siteId: string) => Promise<boolean> | boolean
  put: (siteId: string, jpeg: Buffer) => Promise<void> | void
}

type ScreenshotReport = {
  succeeded: number
  skipped: number
  failed: Array<{ siteId: string; reason: string }>
}

type ScreenshotScript = {
  runScreenshotGeneration: (options: {
    sites: Array<{ id: string; url: string }>
    store: ScreenshotStore
    onlyMissing?: boolean
    siteIds?: string[]
  }) => Promise<ScreenshotReport>
}

type R2StoreScript = {
  createR2Store: (
    env: Record<string, string | undefined>,
    options?: { fetchImpl?: typeof fetch; now?: () => Date },
  ) => ScreenshotStore
}

const projectRoot = fileURLToPath(new URL('..', import.meta.url))
const scriptPath = join(projectRoot, 'scripts', 'generate-screenshots.mjs')
const r2StoreScriptPath = join(projectRoot, 'scripts', 'r2-store.mjs')
const tempDirectories: string[] = []

test.afterEach(() => {
  for (const directory of tempDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true })
  }
})

function createTempDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'sparkdot-screenshots-'))
  tempDirectories.push(directory)
  return directory
}

async function loadScreenshotScript(): Promise<ScreenshotScript> {
  return (await import(pathToFileURL(scriptPath).href)) as ScreenshotScript
}

async function loadR2StoreScript(): Promise<R2StoreScript> {
  return (await import(pathToFileURL(r2StoreScriptPath).href)) as R2StoreScript
}

async function startFixtureServer(pages: Record<string, FixturePage>): Promise<FixtureServer> {
  const server = createServer((request, response) => {
    const path = new URL(request.url ?? '/', 'http://127.0.0.1').pathname
    const page = pages[path]
    if (!page) {
      response.writeHead(404, { 'content-type': 'text/html; charset=utf-8' })
      response.end('<!DOCTYPE html><html><body>Not found</body></html>')
      return
    }
    response.writeHead(page.status ?? 200, { 'content-type': 'text/html; charset=utf-8' })
    response.end(page.html)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('missing fixture server address')
  return {
    url: `http://127.0.0.1:${address.port}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()))
      }),
  }
}

function jpegSize(jpeg: Buffer): { width: number; height: number } {
  if (jpeg[0] !== 0xff || jpeg[1] !== 0xd8) throw new Error('not a JPEG buffer')
  let offset = 2
  while (offset + 9 < jpeg.length) {
    if (jpeg[offset] !== 0xff) throw new Error('invalid JPEG marker')
    while (jpeg[offset] === 0xff) offset += 1
    const marker = jpeg[offset]
    offset += 1
    if (marker === 0xd8 || marker === 0xd9) continue
    const segmentLength = jpeg.readUInt16BE(offset)
    if ([0xc0, 0xc1, 0xc2, 0xc3].includes(marker)) {
      return {
        height: jpeg.readUInt16BE(offset + 3),
        width: jpeg.readUInt16BE(offset + 5),
      }
    }
    offset += segmentLength
  }
  throw new Error('JPEG has no SOF marker')
}

function fixtureHtml(color: string, label: string): string {
  return `<!DOCTYPE html><html><head><style>html,body{margin:0;width:100%;height:100%;background:${color};font-family:sans-serif;display:grid;place-items:center}</style></head><body><h1>${label}</h1></body></html>`
}

function sha256Hex(value: string | Uint8Array): string {
  return createHash('sha256').update(value).digest('hex')
}

function runGenerateScript(args: string[], env: NodeJS.ProcessEnv = process.env) {
  return new Promise<{ stdout: string; stderr: string; status: number | null }>((resolve, reject) => {
    execFile(
      process.execPath,
      [scriptPath, ...args],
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

function writeFixtureCatalog(sites: Array<{ id: string; url: string }>): string {
  const inputPath = join(createTempDirectory(), 'sites.json')
  writeFileSync(inputPath, JSON.stringify(sites))
  return inputPath
}

function createMapStore(initial: Array<[string, Buffer]> = [], putError?: Error) {
  const entries = new Map<string, Buffer>(initial)
  const store: ScreenshotStore = {
    exists: (siteId) => entries.has(siteId),
    put: (siteId, jpeg) => {
      if (putError) throw putError
      entries.set(siteId, jpeg)
    },
  }
  return { entries, store }
}

test('generates 700x600 JPEG screenshots for every Site and passes them to the injectable store', async () => {
  const fixture = await startFixtureServer({
    '/alpha': { html: fixtureHtml('#e11d48', 'Alpha') },
    '/beta': { html: fixtureHtml('#2563eb', 'Beta') },
  })
  const { entries: uploaded, store } = createMapStore()

  try {
    const { runScreenshotGeneration } = await loadScreenshotScript()
    const report = await runScreenshotGeneration({
      sites: [
        { id: 'alpha-site', url: `${fixture.url}/alpha` },
        { id: 'beta-site', url: `${fixture.url}/beta` },
      ],
      store,
    })

    expect(report).toEqual({ succeeded: 2, skipped: 0, failed: [] })
    expect([...uploaded.keys()]).toEqual(['alpha-site', 'beta-site'])
    for (const jpeg of uploaded.values()) {
      expect(jpeg.subarray(0, 2).equals(Buffer.from([0xff, 0xd8]))).toBe(true)
      expect(jpegSize(jpeg)).toEqual({ width: 700, height: 600 })
    }
    expect(uploaded.get('alpha-site')?.equals(uploaded.get('beta-site') as Buffer)).toBe(false)
  } finally {
    await fixture.close()
  }
})

test('onlyMissing skips Sites that already exist in the injectable store', async () => {
  const fixture = await startFixtureServer({
    '/existing': { html: fixtureHtml('#e11d48', 'Existing') },
    '/new': { html: fixtureHtml('#2563eb', 'New') },
  })
  const { entries: stored, store } = createMapStore([['existing-site', Buffer.from('existing-screenshot')]])

  try {
    const { runScreenshotGeneration } = await loadScreenshotScript()
    const report = await runScreenshotGeneration({
      sites: [
        { id: 'existing-site', url: `${fixture.url}/existing` },
        { id: 'new-site', url: `${fixture.url}/new` },
      ],
      store,
      onlyMissing: true,
    })

    expect(report).toEqual({ succeeded: 1, skipped: 1, failed: [] })
    expect(stored.get('existing-site')).toEqual(Buffer.from('existing-screenshot'))
    expect(jpegSize(stored.get('new-site') as Buffer)).toEqual({ width: 700, height: 600 })
  } finally {
    await fixture.close()
  }
})

test('keeps the existing screenshot and reports a failure when generating a Site fails', async () => {
  const fixture = await startFixtureServer({
    '/broken': { status: 500, html: fixtureHtml('#dc2626', 'Broken') },
  })
  const { entries: existing, store } = createMapStore([['broken-site', Buffer.from('existing-screenshot')]])

  try {
    const { runScreenshotGeneration } = await loadScreenshotScript()
    const report = await runScreenshotGeneration({
      sites: [{ id: 'broken-site', url: `${fixture.url}/broken` }],
      store,
    })

    expect(report.succeeded).toBe(0)
    expect(report.skipped).toBe(0)
    expect(report.failed).toHaveLength(1)
    expect(report.failed[0].siteId).toBe('broken-site')
    expect(report.failed[0].reason).toContain('HTTP 500')
    expect(existing.get('broken-site')).toEqual(Buffer.from('existing-screenshot'))
  } finally {
    await fixture.close()
  }
})

test('writes screenshots locally and regenerates all Sites by default on repeated runs', async () => {
  const pages: Record<string, FixturePage> = {
    '/one': { html: fixtureHtml('#e11d48', 'One') },
    '/two': { html: fixtureHtml('#2563eb', 'Two') },
  }
  const fixture = await startFixtureServer(pages)

  try {
    const catalogPath = writeFixtureCatalog([
      { id: 'one-site', url: `${fixture.url}/one` },
      { id: 'two-site', url: `${fixture.url}/two` },
    ])
    const outputDir = join(createTempDirectory(), 'screenshots')

    const first = await runGenerateScript(['--input', catalogPath, '--output-dir', outputDir])
    expect(first.status, first.stderr).toBe(0)
    expect(first.stdout).toContain('Screenshots: 2 succeeded, 0 failed, 0 skipped.')
    const onePath = join(outputDir, 'one-site.jpg')
    const twoPath = join(outputDir, 'two-site.jpg')
    const firstOne = readFileSync(onePath)
    expect(jpegSize(firstOne)).toEqual({ width: 700, height: 600 })
    expect(jpegSize(readFileSync(twoPath))).toEqual({ width: 700, height: 600 })

    pages['/one'].html = fixtureHtml('#16a34a', 'One changed')
    const second = await runGenerateScript(['--input', catalogPath, '--output-dir', outputDir])
    expect(second.status, second.stderr).toBe(0)
    expect(second.stdout).toContain('Screenshots: 2 succeeded, 0 failed, 0 skipped.')
    const secondOne = readFileSync(onePath)
    expect(jpegSize(secondOne)).toEqual({ width: 700, height: 600 })
    expect(secondOne.equals(firstOne)).toBe(false)
  } finally {
    await fixture.close()
  }
})

test('--missing skips stored screenshots and only generates absent Sites', async () => {
  const fixture = await startFixtureServer({
    '/one': { html: fixtureHtml('#e11d48', 'One') },
    '/two': { html: fixtureHtml('#2563eb', 'Two') },
  })

  try {
    const catalogPath = writeFixtureCatalog([
      { id: 'one-site', url: `${fixture.url}/one` },
      { id: 'two-site', url: `${fixture.url}/two` },
    ])
    const outputDir = createTempDirectory()
    const onePath = join(outputDir, 'one-site.jpg')
    const twoPath = join(outputDir, 'two-site.jpg')
    const existingOne = Buffer.from('existing-one-screenshot')
    writeFileSync(onePath, existingOne)

    const first = await runGenerateScript(['--input', catalogPath, '--output-dir', outputDir, '--missing'])
    expect(first.status, first.stderr).toBe(0)
    expect(first.stdout).toContain('Screenshots: 1 succeeded, 0 failed, 1 skipped.')
    expect(readFileSync(onePath).equals(existingOne)).toBe(true)
    expect(jpegSize(readFileSync(twoPath))).toEqual({ width: 700, height: 600 })

    const existingTwo = readFileSync(twoPath)
    const rerun = await runGenerateScript(['--input', catalogPath, '--output-dir', outputDir, '--missing'])
    expect(rerun.status, rerun.stderr).toBe(0)
    expect(rerun.stdout).toContain('Screenshots: 0 succeeded, 0 failed, 2 skipped.')
    expect(readFileSync(onePath).equals(existingOne)).toBe(true)
    expect(readFileSync(twoPath).equals(existingTwo)).toBe(true)
  } finally {
    await fixture.close()
  }
})

test('--site regenerates only the requested Site and leaves other stored screenshots untouched', async () => {
  const fixture = await startFixtureServer({
    '/one': { html: fixtureHtml('#e11d48', 'One') },
    '/two': { html: fixtureHtml('#2563eb', 'Two') },
  })

  try {
    const catalogPath = writeFixtureCatalog([
      { id: 'one-site', url: `${fixture.url}/one` },
      { id: 'two-site', url: `${fixture.url}/two` },
    ])
    const outputDir = createTempDirectory()
    const onePath = join(outputDir, 'one-site.jpg')
    const twoPath = join(outputDir, 'two-site.jpg')
    writeFileSync(onePath, 'existing-one')
    const existingTwo = Buffer.from('existing-two')
    writeFileSync(twoPath, existingTwo)

    const result = await runGenerateScript(['--input', catalogPath, '--output-dir', outputDir, '--site', 'one-site'])

    expect(result.status, result.stderr).toBe(0)
    expect(result.stdout).toContain('Screenshots: 1 succeeded, 0 failed, 0 skipped.')
    expect(jpegSize(readFileSync(onePath))).toEqual({ width: 700, height: 600 })
    expect(readFileSync(twoPath).equals(existingTwo)).toBe(true)
  } finally {
    await fixture.close()
  }
})

test('keeps the existing screenshot when storing fails and reports the upload failure', async () => {
  const fixture = await startFixtureServer({
    '/ok': { html: fixtureHtml('#e11d48', 'Ok') },
  })
  const { entries: existing, store } = createMapStore(
    [['ok-site', Buffer.from('existing-screenshot')]],
    new Error('R2 upload failed: HTTP 403'),
  )

  try {
    const { runScreenshotGeneration } = await loadScreenshotScript()
    const report = await runScreenshotGeneration({
      sites: [{ id: 'ok-site', url: `${fixture.url}/ok` }],
      store,
    })

    expect(report.succeeded).toBe(0)
    expect(report.failed).toHaveLength(1)
    expect(report.failed[0]).toEqual({ siteId: 'ok-site', reason: 'R2 upload failed: HTTP 403' })
    expect(existing.get('ok-site')).toEqual(Buffer.from('existing-screenshot'))
  } finally {
    await fixture.close()
  }
})

test('CLI reports failures with Site ids and reasons while keeping existing files', async () => {
  const fixture = await startFixtureServer({
    '/broken': { status: 500, html: fixtureHtml('#dc2626', 'Broken') },
  })

  try {
    const catalogPath = writeFixtureCatalog([{ id: 'broken-site', url: `${fixture.url}/broken` }])
    const outputDir = createTempDirectory()
    const brokenPath = join(outputDir, 'broken-site.jpg')
    const existing = Buffer.from('existing-screenshot')
    writeFileSync(brokenPath, existing)

    const result = await runGenerateScript(['--input', catalogPath, '--output-dir', outputDir, '--site', 'broken-site'])

    expect(result.status).toBe(1)
    expect(result.stdout).toContain('Screenshots: 0 succeeded, 1 failed, 0 skipped.')
    expect(result.stderr).toContain('broken-site')
    expect(result.stderr).toContain('HTTP 500')
    expect(readFileSync(brokenPath).equals(existing)).toBe(true)
  } finally {
    await fixture.close()
  }
})

test('requires all R2 S3 environment variables before uploading', async () => {
  const { createR2Store } = await loadR2StoreScript()

  expect(() => createR2Store({})).toThrow(
    'R2 storage is not configured; set R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME',
  )
  expect(() =>
    createR2Store({
      R2_ACCOUNT_ID: 'account-123',
      R2_ACCESS_KEY_ID: 'access-key',
      R2_SECRET_ACCESS_KEY: 'secret-key',
    }),
  ).toThrow('R2_BUCKET_NAME')
})

test('CLI aborts without R2 configuration instead of falling back to another store', async () => {
  const catalogPath = writeFixtureCatalog([{ id: 'alpha', url: 'http://127.0.0.1:1/alpha' }])
  const env = { ...process.env }
  for (const name of ['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET_NAME']) {
    delete env[name]
  }

  const result = await runGenerateScript(['--input', catalogPath], env)

  expect(result.status).toBe(1)
  expect(result.stderr).toContain('R2 storage is not configured')
  expect(result.stderr).toContain('R2_ACCOUNT_ID')
  expect(result.stderr).toContain('R2_ACCESS_KEY_ID')
  expect(result.stderr).toContain('R2_SECRET_ACCESS_KEY')
  expect(result.stderr).toContain('R2_BUCKET_NAME')
})

test('uses the R2 S3-compatible API to check and upload JPEG objects', async () => {
  const { createR2Store } = await loadR2StoreScript()
  const env = {
    R2_ACCOUNT_ID: 'account-123',
    R2_ACCESS_KEY_ID: 'access-key',
    R2_SECRET_ACCESS_KEY: 'secret-key',
    R2_BUCKET_NAME: 'sparkdot-screenshots',
  }
  const fixedDate = new Date('2026-12-20T06:00:00.000Z')
  const requests: Array<{ url: string; method: string; headers: Headers; body: unknown }> = []
  const fetchImpl: typeof fetch = async (input, init) => {
    requests.push({
      url: String(input),
      method: init?.method ?? 'GET',
      headers: new Headers(init?.headers),
      body: init?.body,
    })
    return new Response(null, { status: init?.method === 'HEAD' ? 404 : 200 })
  }
  const store = createR2Store(env, { fetchImpl, now: () => fixedDate })
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0xff, 0xd9])
  const objectUrl = 'https://account-123.r2.cloudflarestorage.com/sparkdot-screenshots/sample-site.jpg'

  await expect(store.exists('sample-site')).resolves.toBe(false)
  await store.put('sample-site', jpeg)

  expect(requests).toHaveLength(2)
  expect(requests[0].url).toBe(objectUrl)
  expect(requests[0].method).toBe('HEAD')
  expect(requests[0].headers.get('x-amz-date')).toBe('20261220T060000Z')
  expect(requests[0].headers.get('x-amz-content-sha256')).toBe(sha256Hex(''))
  expect(requests[0].headers.get('authorization')).toBe(
    'AWS4-HMAC-SHA256 Credential=access-key/20261220/auto/s3/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=30a58d5161ba15a4e31d86ddf4b47a065889b1313d97068e534eccc0801ecbc8',
  )

  expect(requests[1].url).toBe(objectUrl)
  expect(requests[1].method).toBe('PUT')
  expect(requests[1].headers.get('content-type')).toBe('image/jpeg')
  expect(requests[1].headers.get('x-amz-date')).toBe('20261220T060000Z')
  expect(requests[1].headers.get('x-amz-content-sha256')).toBe(sha256Hex(jpeg))
  expect(requests[1].headers.get('authorization')).toBe(
    'AWS4-HMAC-SHA256 Credential=access-key/20261220/auto/s3/aws4_request, SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date, Signature=23686e11791cb57d72446324e1178c1b32fe23e5fc81d5077f3e9f0ca60fed56',
  )
  expect(Buffer.from(requests[1].body as Uint8Array).equals(jpeg)).toBe(true)

  const existing = createR2Store(env, {
    fetchImpl: async (_input, init) => new Response(null, { status: init?.method === 'HEAD' ? 200 : 204 }),
    now: () => fixedDate,
  })
  await expect(existing.exists('sample-site')).resolves.toBe(true)

  const rejected = createR2Store(env, {
    fetchImpl: async (_input, init) => new Response('denied', { status: init?.method === 'HEAD' ? 403 : 500 }),
    now: () => fixedDate,
  })
  await expect(rejected.exists('sample-site')).rejects.toThrow('R2 lookup failed for sample-site.jpg: HTTP 403')
  await expect(rejected.put('sample-site', jpeg)).rejects.toThrow('R2 upload failed for sample-site.jpg: HTTP 500')
})
