import { expect, test } from '@playwright/test'
import { serveScreenshot } from '../src/server/screenshots.server'

type FakeStoredScreenshot = {
  body: BodyInit
  httpEtag?: string
  etag?: string
  size?: number
}

function createFakeBucket(objects: Record<string, FakeStoredScreenshot>) {
  const requestedKeys: string[] = []
  return {
    requestedKeys,
    bucket: {
      async get(key: string) {
        requestedKeys.push(key)
        return objects[key] ?? null
      },
    },
  }
}

test('serves a stored screenshot with cache headers and ETag', async () => {
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9])
  const { bucket, requestedKeys } = createFakeBucket({
    'shadcn/ui-7e0a26e411.jpg': {
      body: jpeg,
      httpEtag: '"screenshot-etag-1"',
      size: jpeg.byteLength,
    },
  })

  const response = await serveScreenshot('shadcn/ui-7e0a26e411', { SCREENSHOT_BUCKET: bucket })

  expect(response.status).toBe(200)
  expect(requestedKeys).toEqual(['shadcn/ui-7e0a26e411.jpg'])
  expect(response.headers.get('content-type')).toBe('image/jpeg')
  expect(response.headers.get('cache-control')).toBe('public, max-age=86400, stale-while-revalidate=604800')
  expect(response.headers.get('etag')).toBe('"screenshot-etag-1"')
  expect(new Uint8Array(await response.arrayBuffer())).toEqual(jpeg)
})

test('returns 404 when SCREENSHOT_BUCKET is not configured', async () => {
  const response = await serveScreenshot('shadcn/ui-7e0a26e411', {})

  expect(response.status).toBe(404)
})

test('returns the Worker screenshot route 404 when storage is not configured', async ({ request }) => {
  const response = await request.get('/api/screenshots/shadcn/ui-7e0a26e411')

  expect(response.status()).toBe(404)
  expect(await response.text()).toBe('')
})

test('returns 404 for an unsafe Site id without reading storage', async () => {
  const { bucket, requestedKeys } = createFakeBucket({})

  const response = await serveScreenshot('../secret', { SCREENSHOT_BUCKET: bucket })

  expect(response.status).toBe(404)
  expect(requestedKeys).toEqual([])
})

test('returns 404 when the stored screenshot is missing', async () => {
  const { bucket, requestedKeys } = createFakeBucket({})

  const response = await serveScreenshot('shadcn/ui-7e0a26e411', { SCREENSHOT_BUCKET: bucket })

  expect(response.status).toBe(404)
  expect(requestedKeys).toEqual(['shadcn/ui-7e0a26e411.jpg'])
})

test('returns 404 when the stored screenshot cannot be read', async () => {
  const response = await serveScreenshot('shadcn/ui-7e0a26e411', {
    SCREENSHOT_BUCKET: {
      async get() {
        throw new Error('R2 unavailable')
      },
    },
  })

  expect(response.status).toBe(404)
})
