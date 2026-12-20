import { createHash, createHmac, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { chromium } from '@playwright/test'
import { parseFlagArgs } from './d1-catalog.mjs'

export const SCREENSHOT_WIDTH = 700
export const SCREENSHOT_HEIGHT = 600
const SCREENSHOT_QUALITY = 85
const DEFAULT_NAVIGATION_TIMEOUT_MS = 30_000

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const defaultInputPath = join(projectRoot, 'src', 'data', 'sites.json')
const R2_REQUIRED_ENV = ['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET_NAME']
const R2_REGION = 'auto'
const R2_SERVICE = 's3'

const usage = `Usage: node scripts/generate-screenshots.mjs [options]

Generate 700x600 JPEG screenshots for Catalog Sites using the installed
Playwright Chromium and upload them to Cloudflare R2.

Options:
  --missing              Only generate screenshots that are not stored yet
  --site <site-id>       Generate one Site (repeatable)
  --output-dir <dir>     Write screenshots locally instead of uploading to R2
  --input <path>         Catalog JSON file (default: src/data/sites.json)
  --help                 Show this help

R2 upload environment:
  R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME

The Worker reads screenshots through the SCREENSHOT_BUCKET binding. Stored
object keys are <site-id>.jpg. See docs/screenshots.md for deployment details.
`

export function loadCatalogSites(inputPath) {
  let parsed
  try {
    parsed = JSON.parse(readFileSync(inputPath, 'utf8'))
  } catch (error) {
    throw new Error(`could not read Catalog ${inputPath}: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (!Array.isArray(parsed)) throw new Error(`Catalog ${inputPath} must be a JSON array of Sites`)

  const seenIds = new Set()
  return parsed.map((site, index) => {
    if (site === null || typeof site !== 'object' || Array.isArray(site)) {
      throw new Error(`Site #${index + 1} must be an object`)
    }
    const id = typeof site.id === 'string' ? site.id.trim() : ''
    if (!id) throw new Error(`Site #${index + 1} is missing id`)
    if (seenIds.has(id)) throw new Error(`Catalog ${inputPath} has duplicate Site id ${id}`)
    seenIds.add(id)

    if (typeof site.url !== 'string' || !site.url.trim()) {
      throw new Error(`Site ${id} is missing url`)
    }
    let parsedUrl
    try {
      parsedUrl = new URL(site.url)
    } catch {
      throw new Error(`Site ${id} has invalid url ${JSON.stringify(site.url)}`)
    }
    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      throw new Error(`Site ${id} url must use http or https`)
    }
    return { id, url: site.url }
  })
}

export function selectSites(sites, siteIds = []) {
  if (siteIds.length === 0) return sites
  const knownIds = new Set(sites.map((site) => site.id))
  const unknownIds = [...new Set(siteIds.filter((siteId) => !knownIds.has(siteId)))]
  if (unknownIds.length > 0) throw new Error(`Unknown Site id(s): ${unknownIds.join(', ')}`)
  const requested = new Set(siteIds)
  return sites.filter((site) => requested.has(site.id))
}

export function createLocalStore(outputDirectory) {
  const directory = resolve(outputDirectory)
  mkdirSync(directory, { recursive: true })
  return {
    async exists(siteId) {
      return existsSync(join(directory, `${siteId}.jpg`))
    },
    async put(siteId, jpeg) {
      const target = join(directory, `${siteId}.jpg`)
      const targetDirectory = dirname(target)
      mkdirSync(targetDirectory, { recursive: true })
      const temporary = join(targetDirectory, `.${randomUUID()}.tmp`)
      try {
        writeFileSync(temporary, jpeg)
        renameSync(temporary, target)
      } catch (error) {
        rmSync(temporary, { force: true })
        throw error
      }
    },
  }
}

export function createR2Store(env = process.env, { fetchImpl = globalThis.fetch, now = () => new Date() } = {}) {
  const missing = R2_REQUIRED_ENV.filter((name) => !env[name]?.trim())
  if (missing.length > 0) throw new Error(`R2 storage is not configured; set ${missing.join(', ')}`)

  const accountId = env.R2_ACCOUNT_ID.trim()
  const accessKeyId = env.R2_ACCESS_KEY_ID.trim()
  const secretAccessKey = env.R2_SECRET_ACCESS_KEY.trim()
  const bucketName = env.R2_BUCKET_NAME.trim()
  const objectBaseUrl = `https://${accountId}.r2.cloudflarestorage.com/${encodeRfc3986(bucketName)}`

  function signedHeaders({ method, url, body, headers }) {
    const parsedUrl = new URL(url)
    const amzDate = now()
      .toISOString()
      .replace(/[:-]|\.\d{3}/g, '')
    const dateStamp = amzDate.slice(0, 8)
    const payloadHash = sha256Hex(body ?? '')
    const canonicalHeaderMap = new Map()
    for (const [name, value] of Object.entries(headers)) {
      canonicalHeaderMap.set(name.toLowerCase(), String(value).trim())
    }
    canonicalHeaderMap.set('host', parsedUrl.host)
    canonicalHeaderMap.set('x-amz-content-sha256', payloadHash)
    canonicalHeaderMap.set('x-amz-date', amzDate)
    const headerNames = [...canonicalHeaderMap.keys()].sort()
    const canonicalHeaders = headerNames.map((name) => `${name}:${canonicalHeaderMap.get(name)}\n`).join('')
    const signedHeaderNames = headerNames.join(';')
    const canonicalRequest = [method, parsedUrl.pathname, '', canonicalHeaders, signedHeaderNames, payloadHash].join(
      '\n',
    )
    const credentialScope = `${dateStamp}/${R2_REGION}/${R2_SERVICE}/aws4_request`
    const stringToSign = ['AWS4-HMAC-SHA256', amzDate, credentialScope, sha256Hex(canonicalRequest)].join('\n')
    const signingKey = hmacSha256(
      hmacSha256(hmacSha256(hmacSha256(`AWS4${secretAccessKey}`, dateStamp), R2_REGION), R2_SERVICE),
      'aws4_request',
    )
    const signature = hmacSha256(signingKey, stringToSign).toString('hex')
    return {
      ...headers,
      'x-amz-content-sha256': payloadHash,
      'x-amz-date': amzDate,
      authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaderNames}, Signature=${signature}`,
    }
  }

  function objectUrl(siteId) {
    const encodedKey = siteId.split('/').map(encodeRfc3986).join('/')
    return `${objectBaseUrl}/${encodedKey}.jpg`
  }

  return {
    async exists(siteId) {
      const url = objectUrl(siteId)
      const headers = signedHeaders({ method: 'HEAD', url, body: undefined, headers: {} })
      const response = await fetchImpl(url, { method: 'HEAD', headers })
      if (response.status === 404) return false
      if (response.ok) return true
      throw new Error(`R2 lookup failed for ${siteId}.jpg: HTTP ${response.status}`)
    },
    async put(siteId, jpeg) {
      const url = objectUrl(siteId)
      const headers = signedHeaders({
        method: 'PUT',
        url,
        body: jpeg,
        headers: { 'content-type': 'image/jpeg' },
      })
      const response = await fetchImpl(url, { method: 'PUT', headers, body: jpeg })
      if (!response.ok) throw new Error(`R2 upload failed for ${siteId}.jpg: HTTP ${response.status}`)
    },
  }
}

function encodeRfc3986(value) {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  )
}

function sha256Hex(value) {
  return createHash('sha256').update(value).digest('hex')
}

function hmacSha256(key, value) {
  return createHmac('sha256', key).update(value).digest()
}

async function captureSiteScreenshot(browser, url, navigationTimeoutMs) {
  const context = await browser.newContext({
    viewport: { width: SCREENSHOT_WIDTH, height: SCREENSHOT_HEIGHT },
    deviceScaleFactor: 1,
  })
  try {
    const page = await context.newPage()
    const response = await page.goto(url, { waitUntil: 'load', timeout: navigationTimeoutMs })
    if (!response) throw new Error('navigation returned no response')
    if (response.status() >= 400) throw new Error(`HTTP ${response.status()}`)
    return await page.screenshot({ type: 'jpeg', quality: SCREENSHOT_QUALITY })
  } finally {
    await context.close()
  }
}

export async function runScreenshotGeneration({
  sites,
  store,
  onlyMissing = false,
  siteIds = [],
  launchBrowser = () => chromium.launch(),
  navigationTimeoutMs = DEFAULT_NAVIGATION_TIMEOUT_MS,
}) {
  const selectedSites = selectSites(sites, siteIds)
  const browser = await launchBrowser()
  let succeeded = 0
  let skipped = 0
  const failed = []
  try {
    for (const site of selectedSites) {
      try {
        if (onlyMissing && (await store.exists(site.id))) {
          skipped += 1
          continue
        }
        const jpeg = await captureSiteScreenshot(browser, site.url, navigationTimeoutMs)
        await store.put(site.id, jpeg)
        succeeded += 1
      } catch (error) {
        failed.push({ siteId: site.id, reason: error instanceof Error ? error.message : String(error) })
      }
    }
  } finally {
    await browser.close()
  }
  return { succeeded, skipped, failed }
}

function parseOptions(argv) {
  const options = {
    inputPath: defaultInputPath,
    outputDir: undefined,
    onlyMissing: false,
    siteIds: [],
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
    '--output-dir': {
      takesValue: true,
      apply: (value) => {
        options.outputDir = resolve(process.cwd(), value)
      },
    },
    '--missing': {
      takesValue: false,
      apply: () => {
        options.onlyMissing = true
      },
    },
    '--site': {
      takesValue: true,
      apply: (value) => {
        options.siteIds.push(value)
      },
    },
  })

  return options
}

async function main() {
  let options
  try {
    options = parseOptions(process.argv.slice(2))
  } catch (error) {
    console.error(`Screenshot generation aborted: ${error instanceof Error ? error.message : String(error)}`)
    process.exitCode = 2
    return
  }

  if (options.help) {
    console.log(usage)
    return
  }

  try {
    const sites = loadCatalogSites(options.inputPath)
    const store = options.outputDir ? createLocalStore(options.outputDir) : createR2Store(process.env)
    const report = await runScreenshotGeneration({
      sites,
      store,
      onlyMissing: options.onlyMissing,
      siteIds: options.siteIds,
    })

    console.log(
      `Screenshots: ${report.succeeded} succeeded, ${report.failed.length} failed, ${report.skipped} skipped.`,
    )
    for (const failure of report.failed) console.error(`- ${failure.siteId}: ${failure.reason}`)
    if (report.failed.length > 0) process.exitCode = 1
  } catch (error) {
    console.error(`Screenshot generation failed: ${error instanceof Error ? error.message : String(error)}`)
    process.exitCode = 1
  }
}

const isEntrypoint = process.argv[1] !== undefined && pathToFileURL(resolve(process.argv[1])).href === import.meta.url

if (isEntrypoint) await main()
