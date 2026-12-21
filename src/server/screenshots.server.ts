export type StoredScreenshot = {
  body: BodyInit
  httpEtag?: string
  etag?: string
  size?: number
}

export type ScreenshotBucket = {
  get(key: string): Promise<StoredScreenshot | null>
}

export type ScreenshotRuntimeEnv = {
  SCREENSHOT_BUCKET?: ScreenshotBucket
}

const SCREENSHOT_CACHE_CONTROL = 'public, max-age=86400, stale-while-revalidate=604800'

function notFound(): Response {
  return new Response(null, { status: 404 })
}

function isSafeSiteId(siteId: string): boolean {
  if (!siteId || siteId.startsWith('/') || siteId.includes('\\')) return false
  return siteId.split('/').every((segment) => segment.length > 0 && segment !== '.' && segment !== '..')
}

function readEtag(object: StoredScreenshot): string | null {
  if (object.httpEtag) return object.httpEtag
  return object.etag ? `"${object.etag}"` : null
}

export async function serveScreenshot(siteId: string | undefined, runtimeEnv: ScreenshotRuntimeEnv): Promise<Response> {
  const bucket = runtimeEnv.SCREENSHOT_BUCKET
  if (!bucket || !siteId || !isSafeSiteId(siteId)) return notFound()

  let object: StoredScreenshot | null
  try {
    object = await bucket.get(`${siteId}.jpg`)
  } catch (error) {
    console.error(`Could not read screenshot for ${siteId}`, error)
    return notFound()
  }
  if (!object) return notFound()

  const headers = new Headers({
    'Content-Type': 'image/jpeg',
    'Cache-Control': SCREENSHOT_CACHE_CONTROL,
  })
  const etag = readEtag(object)
  if (etag) headers.set('ETag', etag)
  if (typeof object.size === 'number') headers.set('Content-Length', String(object.size))

  return new Response(object.body, { status: 200, headers })
}
