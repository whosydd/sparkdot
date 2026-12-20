import { createHash, createHmac } from 'node:crypto'
import process from 'node:process'

const R2_REQUIRED_ENV = ['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET_NAME']
const R2_REGION = 'auto'
const R2_SERVICE = 's3'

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
