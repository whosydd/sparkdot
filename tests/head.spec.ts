import { spawn, type ChildProcess } from 'node:child_process'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from '@playwright/test'
import { clearAccounts, initializeIsolatedLocalD1 } from './helpers/local-d1'

const projectRoot = fileURLToPath(new URL('..', import.meta.url))
const viteBin = join(dirname(createRequire(import.meta.url).resolve('vite/package.json')), 'bin', 'vite.js')

type RouteHead = {
  title: string
  description: string | null
  robots: string | null
  canonical: string | null
}

async function readRouteHead(page: import('@playwright/test').Page): Promise<RouteHead> {
  const robots = page.locator('meta[name="robots"]')
  const canonical = page.locator('link[rel="canonical"]')
  return {
    title: (await page.title()).trim(),
    description: await page.locator('meta[name="description"]').getAttribute('content'),
    robots: (await robots.count()) ? await robots.getAttribute('content') : null,
    canonical: (await canonical.count()) ? await canonical.getAttribute('href') : null,
  }
}

function pngDimensions(buffer: Buffer): { width: number; height: number } {
  expect(buffer.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) }
}

async function getAsset(page: import('@playwright/test').Page, href: string) {
  const url = new URL(href, page.url())
  const response = await page.request.get(url.href)
  expect(response.status(), `GET ${url.pathname}`).toBe(200)
  return { response, body: await response.body() }
}

async function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address ? address.port : null
      server.close((error) => {
        if (error) reject(error)
        else if (port) resolve(port)
        else reject(new Error('Could not allocate a local test port'))
      })
    })
  })
}

async function waitForServer(url: string, getFailure: () => string | null): Promise<void> {
  const deadline = Date.now() + 60_000
  while (Date.now() < deadline) {
    const failure = getFailure()
    if (failure) throw new Error(failure)
    try {
      const response = await fetch(url)
      if (response.ok) return
    } catch {
      // The dev server is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  throw new Error(`Timed out waiting for ${url}: ${getFailure() ?? 'no output'}`)
}

async function waitForExit(child: ChildProcess, timeoutMs: number): Promise<boolean> {
  if (child.exitCode !== null) return true
  return new Promise((resolve) => {
    const onExit = () => {
      clearTimeout(timer)
      resolve(true)
    }
    const timer = setTimeout(() => {
      child.off('exit', onExit)
      resolve(false)
    }, timeoutMs)
    child.once('exit', onExit)
  })
}

async function stopServer(child: ChildProcess): Promise<void> {
  if (!child.pid || child.exitCode !== null) return
  try {
    process.kill(-child.pid, 'SIGTERM')
  } catch {
    await waitForExit(child, 1000)
    return
  }
  if (await waitForExit(child, 3000)) return
  try {
    process.kill(-child.pid, 'SIGKILL')
  } catch {
    // The server exited between the timeout and the forced kill.
  }
  await waitForExit(child, 1000)
}

async function withConfiguredPublicBaseUrl<T>(baseUrl: string, run: (url: string) => Promise<T>): Promise<T> {
  const port = await getFreePort()
  const url = `http://127.0.0.1:${port}`
  const stateDirectory = initializeIsolatedLocalD1('playwright-head-base')
  let diagnostics = ''
  let spawnError: Error | null = null
  const child = spawn(process.execPath, [viteBin, '--host', '127.0.0.1', '--port', String(port), '--bypass-lock'], {
    cwd: projectRoot,
    detached: true,
    stdio: ['ignore', 'ignore', 'pipe'],
    env: {
      ...process.env,
      BETTER_AUTH_URL: baseUrl,
      SPARKDOT_D1_STATE_DIR: stateDirectory,
    },
  })
  child.once('error', (error) => {
    spawnError = error
  })
  child.stderr?.on('data', (chunk) => {
    diagnostics += chunk.toString()
  })
  try {
    await waitForServer(url, () => {
      if (spawnError) return `The alternate Vite server failed to start: ${spawnError.message}`
      if (child.exitCode !== null) {
        return `The alternate Vite server exited with ${child.exitCode} before becoming ready: ${diagnostics}`
      }
      return null
    })
    return await run(url)
  } finally {
    await stopServer(child)
  }
}

test.beforeEach(async ({ page }) => {
  await page.route('https://image.thum.io/**', (route) => route.abort())
})

test('gives each route its own title, description and robots policy', async ({ page }) => {
  await clearAccounts()

  await page.goto('/', { waitUntil: 'networkidle' })
  const home = await readRouteHead(page)

  await page.goto('/login', { waitUntil: 'networkidle' })
  const login = await readRouteHead(page)

  await page.goto('/register', { waitUntil: 'networkidle' })
  const register = await readRouteHead(page)
  const signUpStatus = await page.evaluate(async () => {
    const response = await fetch('/api/auth/sign-up/email', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Head Check',
        email: 'head-check@example.com',
        password: 'sparkdot-pass-123',
      }),
    })
    return response.status
  })
  expect(signUpStatus).toBe(200)

  await page.goto('/submit', { waitUntil: 'networkidle' })
  const submit = await readRouteHead(page)

  await page.goto('/moderation', { waitUntil: 'networkidle' })
  const moderation = await readRouteHead(page)

  expect(home).toMatchObject({
    title: 'SparkDot — 设计灵感资源库',
    description: '把精选的 UI 组件、动效、配色与设计灵感收进一个可搜索的资源库。',
    robots: null,
  })
  expect(login).toMatchObject({ title: '登录 — SparkDot', robots: 'noindex' })
  expect(register).toMatchObject({ title: '注册 — SparkDot', robots: 'noindex' })
  expect(submit).toMatchObject({ title: '提交站点 — SparkDot', robots: 'noindex' })
  expect(moderation).toMatchObject({ title: '审核队列 — SparkDot', robots: 'noindex' })

  const routes = [home, login, register, submit, moderation]
  expect(new Set(routes.map(({ title }) => title)).size).toBe(routes.length)
  expect(new Set(routes.map(({ description }) => description)).size).toBe(routes.length)
  expect(routes.every(({ description }) => Boolean(description?.trim()))).toBe(true)
})

test('links accessible brand icons, manifest icons and the default share image', async ({ page }) => {
  await page.goto('/', { waitUntil: 'networkidle' })

  const iconLinks = await page.locator('link[rel="icon"]').evaluateAll((links) =>
    links.map((link) => ({
      href: link.getAttribute('href'),
      type: link.getAttribute('type'),
      sizes: link.getAttribute('sizes'),
    })),
  )
  expect(iconLinks).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ href: '/favicon.svg', type: 'image/svg+xml' }),
      expect.objectContaining({ href: '/favicon-32x32.png', type: 'image/png', sizes: '32x32' }),
      expect.objectContaining({ href: '/favicon.ico' }),
    ]),
  )

  const svg = await getAsset(page, '/favicon.svg')
  expect(svg.response.headers()['content-type']).toContain('image/svg+xml')
  expect(svg.body.toString('utf8')).toContain('<svg')
  expect(svg.body.toString('utf8')).toContain('#c5b0f4')

  const faviconPng = await getAsset(page, '/favicon-32x32.png')
  expect(pngDimensions(faviconPng.body)).toEqual({ width: 32, height: 32 })

  const faviconIco = await getAsset(page, '/favicon.ico')
  expect(faviconIco.body.readUInt16LE(0)).toBe(0)
  expect(faviconIco.body.readUInt16LE(2)).toBe(1)
  expect(faviconIco.body.readUInt16LE(4)).toBeGreaterThanOrEqual(1)
  expect(faviconIco.body[6]).toBe(32)
  expect(faviconIco.body[7]).toBe(32)

  const appleTouchIcon = await page.locator('link[rel="apple-touch-icon"]')
  await expect(appleTouchIcon).toHaveAttribute('href', '/apple-touch-icon.png')
  await expect(appleTouchIcon).toHaveAttribute('sizes', '180x180')
  const apple = await getAsset(page, '/apple-touch-icon.png')
  expect(pngDimensions(apple.body)).toEqual({ width: 180, height: 180 })

  const manifestLink = await page.locator('link[rel="manifest"]').getAttribute('href')
  if (!manifestLink) throw new Error('The homepage does not declare a web manifest link')
  const manifest = await getAsset(page, manifestLink)
  expect(manifest.response.headers()['content-type']).toContain('json')
  const manifestJson = JSON.parse(manifest.body.toString('utf8')) as {
    name?: string
    theme_color?: string
    icons?: Array<{ src: string; sizes: string; type?: string }>
  }
  expect(manifestJson.name).toContain('SparkDot')
  expect(manifestJson.theme_color).toBe('#000000')
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#000000')
  const expectedIcons = [
    { src: '/icon-192x192.png', size: 192 },
    { src: '/icon-512x512.png', size: 512 },
  ]
  for (const expectedIcon of expectedIcons) {
    const manifestIcon = manifestJson.icons?.find((icon) => icon.sizes === `${expectedIcon.size}x${expectedIcon.size}`)
    if (!manifestIcon) throw new Error(`The manifest does not declare a ${expectedIcon.size}px icon`)
    expect(manifestIcon.src).toBe(expectedIcon.src)
    const iconAsset = await getAsset(page, manifestIcon.src)
    expect(pngDimensions(iconAsset.body)).toEqual({
      width: expectedIcon.size,
      height: expectedIcon.size,
    })
  }

  const ogImage = await page.locator('meta[property="og:image"]').getAttribute('content')
  if (!ogImage) throw new Error('The homepage does not declare an Open Graph image')
  const shareImage = await getAsset(page, ogImage)
  expect(pngDimensions(shareImage.body)).toEqual({ width: 1200, height: 630 })
})

test('provides Open Graph and Twitter card metadata for homepage sharing', async ({ page }) => {
  await page.goto('/?q=inspiration&category=%E9%85%8D%E8%89%B2&tags=UI', { waitUntil: 'networkidle' })

  const meta = await page.locator('head meta').evaluateAll((elements) =>
    Object.fromEntries(
      elements.flatMap((element) => {
        const key = element.getAttribute('property') ?? element.getAttribute('name')
        if (!key || ['viewport', 'theme-color', 'description'].includes(key)) return []
        return [[key, element.getAttribute('content') ?? '']]
      }),
    ),
  )

  expect(meta['og:type']).toBe('website')
  expect(meta['og:site_name']).toBe('SparkDot')
  expect(meta['og:title']).toBe('SparkDot — 设计灵感资源库')
  expect(meta['og:description']).toBe('把精选的 UI 组件、动效、配色与设计灵感收进一个可搜索的资源库。')
  expect(meta['og:image']).toBe('/og-image.png')
  expect(meta['og:image:width']).toBe('1200')
  expect(meta['og:image:height']).toBe('630')
  expect(meta['twitter:card']).toBe('summary_large_image')
  expect(meta['twitter:title']).toBe('SparkDot — 设计灵感资源库')
  expect(meta['twitter:description']).toBe('把精选的 UI 组件、动效、配色与设计灵感收进一个可搜索的资源库。')
  expect(meta['twitter:image']).toBe('/og-image.png')

  await expect(page.locator('link[rel="canonical"]')).toHaveCount(0)
  expect(meta['og:url']).toBeUndefined()

  const absoluteUrls = Object.values(meta).filter((value) => /^https?:\/\//i.test(value))
  expect(absoluteUrls).toEqual([])
})

test('uses BETTER_AUTH_URL for homepage canonical and absolute sharing URLs', async ({ page }) => {
  const publicBaseUrl = 'https://sparkdot.example.com/'
  await withConfiguredPublicBaseUrl(publicBaseUrl, async (url) => {
    await page.goto(`${url}/?q=inspiration&category=%E9%85%8D%E8%89%B2&tags=UI`, { waitUntil: 'networkidle' })

    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', 'https://sparkdot.example.com/')
    await expect(page.locator('meta[property="og:url"]')).toHaveAttribute('content', 'https://sparkdot.example.com/')
    await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
      'content',
      'https://sparkdot.example.com/og-image.png',
    )
    await expect(page.locator('meta[name="twitter:image"]')).toHaveAttribute(
      'content',
      'https://sparkdot.example.com/og-image.png',
    )

    const head = await page.locator('head').innerHTML()
    expect(head).not.toContain('127.0.0.1')
  })
})
