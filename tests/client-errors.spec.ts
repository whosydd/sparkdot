import { expect, test, type Page } from '@playwright/test'
import {
  buildClientErrorPayload,
  sanitizeClientErrorMessage,
  sanitizeClientErrorPathname,
  sanitizeClientErrorUserAgent,
} from '../src/client-errors'
import { handleClientErrorRequest } from '../src/server/client-errors'

type CapturedReport = {
  method: string
  body: Record<string, unknown>
  raw: string
}

async function captureClientErrorReports(page: Page): Promise<CapturedReport[]> {
  const reports: CapturedReport[] = []
  await page.route('**/api/client-errors', async (route) => {
    const request = route.request()
    reports.push({
      method: request.method(),
      body: request.postDataJSON() as Record<string, unknown>,
      raw: request.postData() ?? '',
    })
    await route.fulfill({ status: 204 })
  })
  return reports
}

test.beforeEach(async ({ page }) => {
  await page.route('https://image.thum.io/**', (route) => route.abort())
})

test('reports global errors and unhandled rejections as a minimal redacted payload', async ({ page }) => {
  const reports = await captureClientErrorReports(page)
  await page.goto('/?email=user@example.com&token=secret-token#frag', { waitUntil: 'networkidle' })
  const userAgent = await page.evaluate(() => navigator.userAgent)

  await page.evaluate(() => {
    setTimeout(() => {
      throw new Error(
        'Boom for user@example.com at /submit?email=user@example.com&token=secret-token#frag password=hunter2',
      )
    }, 0)
  })
  await expect.poll(() => reports.length).toBe(1)

  await page.evaluate(() => {
    void Promise.reject(new Error('Rejected for user@example.com token=secret-token'))
  })
  await expect.poll(() => reports.length).toBe(2)

  const [globalError, rejection] = reports
  expect(globalError.method).toBe('POST')
  expect(Object.keys(globalError.body).sort()).toEqual(['at', 'message', 'pathname', 'userAgent'])
  expect(globalError.body.pathname).toBe('/')
  expect(globalError.body.userAgent).toBe(userAgent.slice(0, 300))
  expect(typeof globalError.body.at).toBe('string')
  expect(new Date(globalError.body.at as string).toISOString()).toBe(globalError.body.at)
  expect(globalError.body.message).toContain('Boom for')
  expect(String(globalError.body.message).length).toBeLessThanOrEqual(500)

  for (const raw of [globalError.raw, rejection.raw]) {
    expect(raw).not.toContain('user@example.com')
    expect(raw).not.toContain('secret-token')
    expect(raw).not.toContain('hunter2')
    expect(raw).not.toContain('email=')
    expect(raw).not.toContain('token=')
  }
  expect(rejection.body.pathname).toBe('/')
  expect(rejection.body.message).toContain('Rejected for')
})

test('deduplicates identical errors and caps reporting at three per page session', async ({ page }) => {
  const reports = await captureClientErrorReports(page)
  await page.goto('/', { waitUntil: 'networkidle' })

  const dispatchError = (message: string) =>
    page.evaluate((message) => {
      window.dispatchEvent(new ErrorEvent('error', { message, error: new Error(message) }))
    }, message)

  await dispatchError('error one')
  await dispatchError('error one')
  await dispatchError('error two')
  await dispatchError('error three')
  await dispatchError('error four')

  await expect.poll(() => reports.length).toBe(3)
  await page.waitForTimeout(250)
  expect(reports.map((report) => report.body.message)).toEqual(['error one', 'error two', 'error three'])
  expect(reports.every((report) => report.body.pathname === '/')).toBe(true)
})

test('leaves the page unaffected and does not recurse when reporting fails', async ({ page }) => {
  let requests = 0
  await page.route('**/api/client-errors', async (route) => {
    requests += 1
    await route.fulfill({ status: 500, contentType: 'text/plain', body: 'Logging unavailable' })
  })

  await page.goto('/', { waitUntil: 'networkidle' })
  await page.evaluate(() => {
    window.dispatchEvent(
      new ErrorEvent('error', { message: 'report failure test', error: new Error('report failure test') }),
    )
  })

  await expect.poll(() => requests).toBe(1)
  await page.waitForTimeout(250)
  expect(requests).toBe(1)
  await expect(page.getByRole('heading', { level: 1, name: /资源库/ })).toBeVisible()
})

test('reports errors caught by the shared route error boundary', async ({ page }) => {
  const reports = await captureClientErrorReports(page)
  await page.goto('/', { waitUntil: 'networkidle' })
  await page.route('**/_serverFn/**', (route) =>
    route.fulfill({ status: 500, contentType: 'text/plain', body: 'Server failure' }),
  )

  await page.getByRole('banner').getByRole('link', { name: '提交站点' }).click()
  await expect(page.getByRole('alert')).toBeVisible()
  await expect.poll(() => reports.length).toBe(1)

  const [report] = reports
  expect(Object.keys(report.body).sort()).toEqual(['at', 'message', 'pathname', 'userAgent'])
  expect(report.body.pathname).toBe('/submit')
  expect(typeof report.body.message).toBe('string')
  expect(String(report.body.message).length).toBeGreaterThan(0)
})

test('accepts valid client error reports with 204 and rejects invalid or oversized bodies with 400', async ({
  request,
}) => {
  const validPayload = {
    message: 'boom',
    pathname: '/submit',
    at: '2026-01-02T03:04:05.000Z',
    userAgent: 'Test UA',
  }

  const accepted = await request.post('/api/client-errors', {
    data: JSON.stringify(validPayload),
    headers: { 'content-type': 'application/json' },
  })
  expect(accepted.status()).toBe(204)

  const malformed = await request.post('/api/client-errors', {
    data: '{"message":',
    headers: { 'content-type': 'application/json' },
  })
  expect(malformed.status()).toBe(400)

  const invalidShape = await request.post('/api/client-errors', {
    data: JSON.stringify({ message: 'missing fields' }),
    headers: { 'content-type': 'application/json' },
  })
  expect(invalidShape.status()).toBe(400)

  const unsanitized = await request.post('/api/client-errors', {
    data: JSON.stringify({ ...validPayload, message: 'user@example.com password=hunter2' }),
    headers: { 'content-type': 'application/json' },
  })
  expect(unsanitized.status()).toBe(400)

  const oversizedPayload = JSON.stringify({ ...validPayload, message: 'x'.repeat(4096) })
  expect(new TextEncoder().encode(oversizedPayload).byteLength).toBeGreaterThan(2048)
  const oversized = await request.post('/api/client-errors', {
    data: oversizedPayload,
    headers: { 'content-type': 'application/json' },
  })
  expect(oversized.status()).toBe(400)
})

test('writes a structured client_error log only for valid client error reports', async () => {
  const lines: string[] = []
  const log = (line: string) => {
    lines.push(line)
  }
  const validPayload = {
    message: 'boom',
    pathname: '/submit',
    at: '2026-01-02T03:04:05.000Z',
    userAgent: 'Test UA',
  }

  const accepted = await handleClientErrorRequest(
    new Request('http://localhost/api/client-errors', { method: 'POST', body: JSON.stringify(validPayload) }),
    log,
  )
  expect(accepted.status).toBe(204)
  expect(lines).toHaveLength(1)
  expect(JSON.parse(lines[0])).toEqual({ event: 'client_error', ...validPayload })

  const builtPayload = buildClientErrorPayload({
    message: 'Failed for user@example.com password is hunter2 Bearer eyJ.token.sig',
    pathname: '/user@example.com?token=secret#frag',
    at: '2026-01-02T03:04:05.000Z',
    userAgent: 'Test UA user@example.com password=hunter2',
  })
  const acceptedBuilt = await handleClientErrorRequest(
    new Request('http://localhost/api/client-errors', { method: 'POST', body: JSON.stringify(builtPayload) }),
    log,
  )
  expect(acceptedBuilt.status).toBe(204)
  expect(lines).toHaveLength(2)
  expect(JSON.parse(lines[1])).toEqual({ event: 'client_error', ...builtPayload })
  expect(JSON.stringify(JSON.parse(lines[1]))).not.toContain('user@example.com')
  expect(JSON.stringify(JSON.parse(lines[1]))).not.toContain('hunter2')
  expect(JSON.stringify(JSON.parse(lines[1]))).not.toContain('password')

  const malformed = await handleClientErrorRequest(
    new Request('http://localhost/api/client-errors', { method: 'POST', body: '{"message":' }),
    log,
  )
  expect(malformed.status).toBe(400)

  const oversized = await handleClientErrorRequest(
    new Request('http://localhost/api/client-errors', { method: 'POST', body: 'x'.repeat(2049) }),
    log,
  )
  expect(oversized.status).toBe(400)

  const contractViolations = [
    { ...validPayload, message: 'user@example.com password=hunter2' },
    { ...validPayload, message: 'password is hunter2' },
    { ...validPayload, message: 'access_token is abc123secret' },
    { ...validPayload, message: 'session id is sesssecret123' },
    { ...validPayload, message: 'session token is sesssecret123' },
    { ...validPayload, message: 'api key is apikeysecret123' },
    { ...validPayload, message: 'secret key is secretkey12345' },
    { ...validPayload, message: 'access key is accesskey12345' },
    { ...validPayload, message: 'bearer token is bearervalue123' },
    { ...validPayload, message: 'authorization token is authzvalue123' },
    { ...validPayload, message: 'accessToken is accesstokenvalue123' },
    { ...validPayload, message: 'sessionToken is sessiontokenvalue456' },
    { ...validPayload, message: 'token value is tokenvalue123' },
    { ...validPayload, message: 'password hash is passwordhashvalue123' },
    { ...validPayload, message: 'localStorage value is storagevalue123' },
    { ...validPayload, message: '{"token":"jsontoken123"}' },
    { ...validPayload, message: '{"password": "hunter2secret"}' },
    { ...validPayload, message: 'the "password" is hunter2secret' },
    { ...validPayload, message: '{"Authorization":"Bearer quotedbearervalue123"}' },
    { ...validPayload, message: 'githubToken is ghp_secret123' },
    { ...validPayload, message: 'userPassword is userpwsecret1' },
    { ...validPayload, message: '{"user_password": "userpwsecret2"}' },
    { ...validPayload, message: 'awsSecretAccessKey: awssecret123' },
    { ...validPayload, message: 'the `password` is backticksecret123' },
    { ...validPayload, message: '[token] is bracketsecret123' },
    { ...validPayload, message: 'Authorization: Basic basicsecret123' },
    { ...validPayload, message: '{"Authorization":"Basic jsonbasicsecret123"}' },
    { ...validPayload, message: 'token1 is digitsecret123' },
    { ...validPayload, message: 'refreshToken1 is refreshtoken1secret123' },
    { ...validPayload, message: 'access_token_1 is accesstoken1secret123' },
    { ...validPayload, message: 'pass is passsecret123' },
    { ...validPayload, message: '*password* is starsecret123' },
    { ...validPayload, message: '<password> is anglesecret123' },
    { ...validPayload, message: 'token.value: dotvaluesecret123' },
    { ...validPayload, message: 'password.value is dotvaluesecret123' },
    { ...validPayload, message: 'Authorization: Digest digestsecret123' },
    { ...validPayload, message: 'Authorization: Token tokensecret123' },
    { ...validPayload, message: 'Authorization: Negotiate negotiatesecret123' },
    { ...validPayload, message: 'password.current: currentsecret123' },
    { ...validPayload, message: 'token.expiresAt: expiresecret123' },
    { ...validPayload, message: 'token2.value3: compoundsecret123' },
    { ...validPayload, message: 'password.value1.extra: extrsecret123' },
    { ...validPayload, message: 'password => arrowsecret123' },
    { ...validPayload, message: 'password -> arrowrightsecret123' },
    { ...validPayload, message: '{"password": "hunter secret123"}' },
    { ...validPayload, message: '~~password~~ is tildesecret123' },
    { ...validPayload, message: '/password/ is slashsecret123' },
    { ...validPayload, message: '|password| is pipesecret123' },
    { ...validPayload, message: 'password; is semisecret123' },
    { ...validPayload, message: 'auth: authsecret123' },
    { ...validPayload, message: 'jwt is jwtsecret123' },
    { ...validPayload, message: 'Authorization: Custom customsecret123' },
    { ...validPayload, message: 'Authorization: ApiKey apikeysecret123' },
    { ...validPayload, message: 'bearer: bearersecret123' },
    { ...validPayload, message: 'bearer is bearersecret456' },
    { ...validPayload, message: 'password/current: slashsecret123' },
    { ...validPayload, message: 'token[0]: bracketsecret123' },
    { ...validPayload, message: 'password[hash]: hashbracketsecret123' },
    { ...validPayload, message: 'password --> arrowsecret123' },
    { ...validPayload, message: 'password ==> arrowsecret456' },
    { ...validPayload, message: 'password: = spacedsecret123' },
    { ...validPayload, message: 'password is correct horse battery' },
    { ...validPayload, message: '##password## is hashsecret123' },
    { ...validPayload, message: '?password is hashsecret456' },
    { ...validPayload, message: 'ApiKey apikeysecret999' },
    { ...validPayload, message: 'Custom customsecret999' },
    { ...validPayload, message: 'SCRAM-SHA-256 scramsecret999' },
    { ...validPayload, message: 'HOBA hobasecret999' },
    { ...validPayload, message: 'Mutual mutualsecret999' },
    { ...validPayload, message: 'AWS4-HMAC-SHA256 awssecret999' },
    { ...validPayload, message: 'DPoP dpopsecret999' },
    { ...validPayload, message: 'password#hash: hashsecret999' },
    { ...validPayload, message: 'password?hash: qhashsecret999' },
    { ...validPayload, message: 'password~hash: tildehashsecret999' },
    { ...validPayload, message: 'password+hash: plussecret999' },
    { ...validPayload, message: 'password@host: atsecret999' },
    { ...validPayload, message: 'password(hash): parenhashsecret999' },
    { ...validPayload, message: 'password; semisecret999' },
    { ...validPayload, message: 'password, commasecret999' },
    { ...validPayload, message: 'password - hyphensecret999' },
    { ...validPayload, message: 'password|pipesecret999' },
    { ...validPayload, message: 'password secret999' },
    { ...validPayload, message: 'password "quotedsecret999"' },
    { ...validPayload, message: 'password (parensecret999)' },
    { ...validPayload, message: 'password [bracketsecret999]' },
    { ...validPayload, message: 'pw: pwsecret999' },
    { ...validPayload, message: 'sid: sidsecret999' },
    { ...validPayload, message: 'fooscheme foosecret999' },
    { ...validPayload, message: 'foo foosecret999' },
    { ...validPayload, message: 'Zebra zebrasecret' },
    { ...validPayload, message: 'Scheme schemesecret' },
    { ...validPayload, message: 'myScheme myscheme999' },
    { ...validPayload, message: 'AB absecret999' },
    { ...validPayload, message: 'password/MARKER999' },
    { ...validPayload, message: 'password\\MARKER999' },
    { ...validPayload, message: 'password_MARKER999' },
    { ...validPayload, message: 'password.MARKER999' },
    { ...validPayload, message: 'password~MARKER999' },
    { ...validPayload, message: 'password+MARKER999' },
    { ...validPayload, message: 'password@MARKER999' },
    { ...validPayload, message: 'password(MARKER999)' },
    { ...validPayload, message: 'password"MARKER999"' },
    { ...validPayload, message: 'passwordMARKER999' },
    { ...validPayload, message: 'tokenMARKER999' },
    { ...validPayload, message: 'pwMARKER999' },
    { ...validPayload, message: 'sidMARKER999' },
    { ...validPayload, message: 'creds: credsecret999' },
    { ...validPayload, message: 'cred: credsecret998' },
    { ...validPayload, message: 'tok: toksecret999' },
    { ...validPayload, message: 'sess: sesssecret999' },
    { ...validPayload, message: 'ses: sessecret997' },
    { ...validPayload, message: 'psw: pswsecret999' },
    { ...validPayload, message: 'pswd: pswdsecret999' },
    { ...validPayload, message: 'pin: pinsecret999' },
    { ...validPayload, message: 'otp: otpsecret999' },
    { ...validPayload, userAgent: 'MyScheme myscheme999' },
    { ...validPayload, userAgent: 'CustomScheme customsecret999' },
    { ...validPayload, message: 'mytokenvalue' },
    { ...validPayload, message: 'usertokenvalue' },
    { ...validPayload, message: 'foopassvalue' },
    { ...validPayload, message: 'foopassValue' },
    { ...validPayload, message: 'mysidvalue' },
    { ...validPayload, message: 'mykeyvalue' },
    { ...validPayload, message: 'xauthvalue' },
    { ...validPayload, message: 'mytokenValue' },
    { ...validPayload, message: 'mytoken⇒MARKERvalue' },
    { ...validPayload, message: 'Scheme 123456' },
    { ...validPayload, message: 'AB 123456' },
    { ...validPayload, message: 'Zebra 123456' },
    { ...validPayload, message: 'Scheme AbCdEfGhIjKlMnOp' },
    { ...validPayload, message: 'Foo AbCdEfGhIjKl' },
    { ...validPayload, message: 'myScheme AbCdEfGhIjKl' },
    { ...validPayload, message: 'Scheme AbCdEf.GhIjKl.MnOpQr' },
    { ...validPayload, message: 'Scheme: AbCdEfGhIjKl' },
    { ...validPayload, message: 'csrf: csrfMARKER999' },
    { ...validPayload, message: 'xsrf: xsrfMARKER999' },
    { ...validPayload, message: 'mfa: mfaMARKER999' },
    { ...validPayload, message: 'hmac: hmacMARKER999' },
    { ...validPayload, message: 'sig: sigMARKER999' },
    { ...validPayload, message: 'nonce: nonceMARKER999' },
    { ...validPayload, message: 'Scheme AbCdEf' },
    { ...validPayload, message: 'Scheme correct horse battery' },
    { ...validPayload, message: 'Scheme AbCdEfGhIjKl_extra' },
    { ...validPayload, message: 'Scheme abc123_def456' },
    { ...validPayload, message: 'Scheme 123456.' },
    { ...validPayload, message: 'Scheme "AbCdEfGhIjKl"' },
    { ...validPayload, message: 'My_Scheme AbCdEfGhIjKl' },
    { ...validPayload, message: 'Scheme:: abcdefghij' },
    { ...validPayload, message: 'Scheme - abcdefghij' },
    { ...validPayload, message: 'Scheme|abcdefghij' },
    { ...validPayload, message: 'Scheme => abcdefghij' },
    { ...validPayload, message: 'Scheme AbCdEfGh-IjKlMnOp' },
    { ...validPayload, message: 'myrefreshvalue' },
    { ...validPayload, message: 'refreshMARKER999' },
    { ...validPayload, message: 'my2favalue' },
    { ...validPayload, message: 'mytknvalue' },
    { ...validPayload, message: 'mysamlvalue' },
    { ...validPayload, message: 'mysaltvalue' },
    { ...validPayload, message: 'local_storagevalue' },
    { ...validPayload, message: '2fa: 2favaluexyz' },
    { ...validPayload, message: 't0kenvalue' },
    { ...validPayload, message: 'secr3tvalue' },
    { ...validPayload, message: 'p@sswordvalue' },
    { ...validPayload, message: '密码: abcdefghij' },
    { ...validPayload, message: '密码是abcdefghij' },
    { ...validPayload, message: '口令: abcdefghij' },
    { ...validPayload, message: '令牌: abcdefghij' },
    { ...validPayload, message: '验证码: abcdefghij' },
    { ...validPayload, message: '密钥: abcdefghij' },
    { ...validPayload, message: 'scheme abcdefghij' },
    { ...validPayload, message: 'myscheme: abcdefghij' },
    { ...validPayload, message: 'Scheme Abcdefghij' },
    { ...validPayload, message: 'Scheme ABCDEFGHIJ' },
    { ...validPayload, message: 'Scheme abcdefg' },
    { ...validPayload, message: 'Scheme abcdefghij.' },
    { ...validPayload, message: 'Scheme abcdefghij_' },
    { ...validPayload, message: 'Scheme>abcdefghij' },
    { ...validPayload, message: 'Scheme/abcdefghij' },
    { ...validPayload, message: 'Scheme@abcdefghij' },
    { ...validPayload, message: 'Scheme_abcdefghij' },
    { ...validPayload, message: 'myhashvalue' },
    { ...validPayload, message: 'mypskvalue' },
    { ...validPayload, message: 'myseedvalue' },
    { ...validPayload, message: 'myticketvalue' },
    { ...validPayload, message: 'myassertionvalue' },
    { ...validPayload, message: 'hash: abcdefghij' },
    { ...validPayload, message: 'secr-etvalue' },
    { ...validPayload, message: 'cr-edentialvalue' },
    { ...validPayload, message: '8earervalue' },
    { ...validPayload, message: 's€cretvalue' },
    { ...validPayload, message: '私钥: abcdefghij' },
    { ...validPayload, message: '凭据: abcdefghij' },
    { ...validPayload, message: '授权码: abcdefghij' },
    { ...validPayload, message: '助记词: abcdefghij' },
    { ...validPayload, message: '密碼: abcdefghij' },
    { ...validPayload, message: '密码,abcdefghij' },
    { ...validPayload, message: '密码;abcdefghij' },
    { ...validPayload, message: 'scheme abcdefg' },
    { ...validPayload, message: 'scheme Abcdefg' },
    { ...validPayload, message: 'myScheme abcdefg' },
    { ...validPayload, message: 'Scheme abcdefghij,' },
    { ...validPayload, message: 'Scheme abcdefghij;' },
    { ...validPayload, message: 'Scheme abcdefghij)' },
    { ...validPayload, message: 'Scheme abcdefghij!' },
    { ...validPayload, message: 'Scheme abcdefghij:' },
    { ...validPayload, message: 'Scheme~abcdefghij' },
    { ...validPayload, message: 'Scheme+abcdefghij' },
    { ...validPayload, message: 'Scheme%abcdefghij' },
    { ...validPayload, message: 'Scheme*abcdefghij' },
    { ...validPayload, message: 'Scheme(abcdefghij' },
    { ...validPayload, message: 'Scheme<abcdefghij' },
    { ...validPayload, message: 'mydigestvalue' },
    { ...validPayload, message: 'mypeppervalue' },
    { ...validPayload, message: 'accesscodevalue' },
    { ...validPayload, message: 'verificationcodevalue' },
    { ...validPayload, message: '驗證碼: abcdefghij' },
    { ...validPayload, message: '密鑰: abcdefghij' },
    { ...validPayload, message: '憑證: abcdefghij' },
    { ...validPayload, message: '憑據: abcdefghij' },
    { ...validPayload, message: '授權碼: abcdefghij' },
    { ...validPayload, message: '助記詞: abcdefghij' },
    { ...validPayload, message: '私鑰: abcdefghij' },
    { ...validPayload, message: '{"密码":"abcdefghij"}' },
    { ...validPayload, pathname: '/x?token=secret' },
    { ...validPayload, pathname: '/x#fragment' },
    { ...validPayload, pathname: '/user@example.com' },
    { ...validPayload, pathname: 'submit' },
    { ...validPayload, at: 'not-an-iso-date' },
    { ...validPayload, message: 'x'.repeat(501) },
    { ...validPayload, userAgent: 'a'.repeat(301) },
    { ...validPayload, userAgent: 'user@example.com password=hunter2' },
    { ...validPayload, message: 'scheme abcdef' },
    { ...validPayload, message: 'Scheme abcdef' },
    { ...validPayload, message: 'myScheme abcdef' },
    { ...validPayload, message: 'scheme abcdefg,' },
    { ...validPayload, message: 'scheme abcdefg;' },
    { ...validPayload, message: 'scheme abcdefg)' },
    { ...validPayload, message: 'scheme abcdefg!' },
    { ...validPayload, message: 'scheme abcdefg:' },
    { ...validPayload, message: 'scheme Abcdefg,' },
    { ...validPayload, message: 'Scheme$abcdefghij' },
    { ...validPayload, message: 'Scheme!abcdefghij' },
    { ...validPayload, message: 'Scheme.abcdefghij' },
    { ...validPayload, message: 'scheme,abcdefghij' },
    { ...validPayload, message: 'scheme;abcdefghij' },
    { ...validPayload, message: 'Bearer: abc' },
    { ...validPayload, message: 'mymnemonicvalue' },
    { ...validPayload, message: 'myplaintextvalue' },
    { ...validPayload, message: 'myentropyvalue' },
    { ...validPayload, message: 'myrecoverycodevalue' },
    { ...validPayload, message: 'mysecuritycodevalue' },
    { ...validPayload, message: 'recovery-code is plainvalue' },
    { ...validPayload, message: 'security_code: plainvalue' },
    { ...validPayload, message: '金钥: abcdefghij' },
    { ...validPayload, message: '金鑰: abcdefghij' },
    { ...validPayload, message: '安全码: abcdefghij' },
    { ...validPayload, message: '認證碼: abcdefghij' },
    { ...validPayload, message: '恢復碼: abcdefghij' },
    { ...validPayload, message: '動態碼: abcdefghij' },
    { ...validPayload, message: '{"金钥":"abcdefghij"}' },
    { ...validPayload, message: '{"金鑰":"abcdefghij"}' },
    { ...validPayload, message: '{"安全码":"abcdefghij"}' },
    { ...validPayload, message: '{"認證碼":"abcdefghij"}' },
    { ...validPayload, message: '{"恢復碼":"abcdefghij"}' },
    { ...validPayload, message: '{"動態碼":"abcdefghij"}' },
    { ...validPayload, pathname: '/scheme abcdef' },
    { ...validPayload, userAgent: 'scheme abcdef' },
    { ...validPayload, userAgent: '金钥: abcdefghij' },
    { ...validPayload, message: 'scheme abcde' },
    { ...validPayload, message: 'Scheme abcde' },
    { ...validPayload, message: 'myScheme abcde' },
    { ...validPayload, message: 'scheme abc' },
    { ...validPayload, message: 'scheme abcdef%' },
    { ...validPayload, message: 'scheme abcdef$' },
    { ...validPayload, message: 'scheme abcdef@' },
    { ...validPayload, message: 'scheme abc$def' },
    { ...validPayload, message: 'scheme abc@def' },
    { ...validPayload, message: 'scheme abc^def' },
    { ...validPayload, message: 'scheme abc&def' },
    { ...validPayload, message: 'scheme abc*def' },
    { ...validPayload, message: 'Scheme)abcdefghij' },
    { ...validPayload, message: 'Scheme]abcdefghij' },
    { ...validPayload, message: 'Scheme}abcdefghij' },
    { ...validPayload, message: 'Scheme[abcdefghij' },
    { ...validPayload, message: 'Scheme"abcdefghij"' },
    { ...validPayload, message: "Scheme'abcdefghij'" },
    { ...validPayload, message: 'Scheme`abcdefghij`' },
    { ...validPayload, message: 'myrecoveryphrasevalue' },
    { ...validPayload, message: 'mybackupcodevalue' },
    { ...validPayload, message: 'mybackupphrasevalue' },
    { ...validPayload, message: 'myunlockcodevalue' },
    { ...validPayload, message: 'myunlockphrasevalue' },
    { ...validPayload, message: '通行码: abcdefghij' },
    { ...validPayload, message: '登录码: abcdefghij' },
    { ...validPayload, message: '登入码: abcdefghij' },
    { ...validPayload, message: '解锁码: abcdefghij' },
    { ...validPayload, message: '访问码: abcdefghij' },
    { ...validPayload, message: '{"通行码":"abcdefghij"}' },
    { ...validPayload, message: '{"登录码":"abcdefghij"}' },
    { ...validPayload, message: '{"登入碼":"abcdefghij"}' },
    { ...validPayload, message: 'Scheme：abcdefghij' },
    { ...validPayload, message: 'Scheme！abcdefghij' },
    { ...validPayload, message: 'Scheme；abcdefghij' },
    { ...validPayload, message: 'Scheme，abcdefghij' },
    { ...validPayload, message: 'Scheme。abcdefghij' },
    { ...validPayload, message: 'scheme abcdef(' },
    { ...validPayload, message: 'scheme abcdef<' },
    { ...validPayload, message: 'scheme abcdef[' },
    { ...validPayload, message: 'scheme abcdef{' },
    { ...validPayload, message: 'scheme abc(def' },
    { ...validPayload, message: 'scheme abc<def' },
    { ...validPayload, message: 'scheme 123' },
    { ...validPayload, message: 'Scheme 12' },
    { ...validPayload, message: 'mysecurityphrasevalue' },
    { ...validPayload, message: 'myverificationphrasevalue' },
    { ...validPayload, message: 'myaccessphrasevalue' },
    { ...validPayload, message: 'myrecovercodevalue' },
    { ...validPayload, message: 'myrecoverphrasevalue' },
    { ...validPayload, message: 'myresetcodevalue' },
    { ...validPayload, message: '存取码: abcdefghij' },
    { ...validPayload, message: '存取碼: abcdefghij' },
    { ...validPayload, message: '备份码: abcdefghij' },
    { ...validPayload, message: '備份碼: abcdefghij' },
    { ...validPayload, message: '恢复短语: abcdefghij' },
    { ...validPayload, message: '恢復短語: abcdefghij' },
    { ...validPayload, message: '种子短语: abcdefghij' },
    { ...validPayload, message: '種子短語: abcdefghij' },
    { ...validPayload, message: '{"存取码":"abcdefghij"}' },
    { ...validPayload, message: '{"备份码":"abcdefghij"}' },
    { ...validPayload, message: '{"恢复短语":"abcdefghij"}' },
    { ...validPayload, message: '{"种子短语":"abcdefghij"}' },
  ]
  for (const payload of contractViolations) {
    const response = await handleClientErrorRequest(
      new Request('http://localhost/api/client-errors', { method: 'POST', body: JSON.stringify(payload) }),
      log,
    )
    expect(response.status).toBe(400)
  }
  expect(lines).toHaveLength(2)
})

test('builds a redacted, bounded client error payload', () => {
  const payload = buildClientErrorPayload({
    message: `Failure for user@example.com at https://sparkdot.test/submit?email=user@example.com&token=secret-token#frag password=hunter2 cookie=session-cookie ${'x'.repeat(600)}`,
    pathname: '/submit?email=user@example.com&token=secret-token#frag',
    at: '2026-01-02T03:04:05.000Z',
    userAgent: `TestAgent/1.0 ${'a'.repeat(400)}`,
  })

  expect(Object.keys(payload).sort()).toEqual(['at', 'message', 'pathname', 'userAgent'])
  expect(payload.pathname).toBe('/submit')
  expect(payload.at).toBe('2026-01-02T03:04:05.000Z')
  expect(payload.message.length).toBeLessThanOrEqual(500)
  expect(payload.userAgent).toBe(`TestAgent/1.0 ${'a'.repeat(300 - 'TestAgent/1.0 '.length)}`)

  const serialized = JSON.stringify(payload)
  for (const sensitive of [
    'user@example.com',
    'secret-token',
    'hunter2',
    'session-cookie',
    'email=',
    'token=',
    'password=',
    'cookie=',
    '?',
    '#',
  ]) {
    expect(serialized).not.toContain(sensitive)
  }

  const naturalPayload = buildClientErrorPayload({
    message:
      'Failed: password is hunter2 token is abc123 Bearer eyJ.token.sig Authorization: Bearer second.token access_token is abc123secret session id is sesssecret123 session token is sesssecret123 api key is apikeysecret123 secret key is secretkey12345 access key is accesskey12345 bearer token is bearervalue123 authorization token is authzvalue123 accessToken is accesstokenvalue123 sessionToken is sessiontokenvalue456 token value is tokenvalue123 password hash is passwordhashvalue123 localStorage value is storagevalue123 {"token":"jsontoken123"} {"password": "hunter2secret"} the "password" is hunter2secret {"Authorization":"Bearer quotedbearervalue123"} githubToken is ghp_secret123 userPassword is userpwsecret1 {"user_password": "userpwsecret2"} awsSecretAccessKey: awssecret123 the `password` is backticksecret123 [token] is bracketsecret123',
    pathname: '/x?token=secret#frag',
    at: '2026-01-02T03:04:05.000Z',
    userAgent: 'Test UA',
  })
  const naturalSerialized = JSON.stringify(naturalPayload)
  for (const sensitive of [
    'password',
    'hunter2',
    'token',
    'abc123',
    'Bearer',
    'eyJ.token.sig',
    'Authorization',
    'second.token',
    'access_token',
    'abc123secret',
    'session id',
    'sesssecret123',
    'session token',
    'api key',
    'apikeysecret123',
    'secret key',
    'secretkey12345',
    'access key',
    'accesskey12345',
    'bearer token',
    'bearervalue123',
    'authorization token',
    'authzvalue123',
    'accessToken',
    'accesstokenvalue123',
    'sessionToken',
    'sessiontokenvalue456',
    'token value',
    'tokenvalue123',
    'password hash',
    'passwordhashvalue123',
    'localStorage value',
    'storagevalue123',
    'jsontoken123',
    'hunter2secret',
    'quotedbearervalue123',
    'githubToken',
    'ghp_secret123',
    'userPassword',
    'userpwsecret1',
    'user_password',
    'userpwsecret2',
    'awsSecretAccessKey',
    'awssecret123',
    'backticksecret123',
    'bracketsecret123',
  ]) {
    expect(naturalSerialized).not.toContain(sensitive)
  }

  const expandedPayload = buildClientErrorPayload({
    message:
      'Authorization: Basic basicsecret123 {"Authorization":"Basic jsonbasicsecret123"} token1 is digitsecret123 refreshToken1 is refreshtoken1secret123 access_token_1 is accesstoken1secret123 pass is passsecret123 *password* is starsecret123 <password> is anglesecret123 token.value: dotvaluesecret123 password.value is dotvaluesecret123',
    pathname: '/',
    at: '2026-01-02T03:04:05.000Z',
    userAgent: 'Test UA',
  })
  const expandedSerialized = JSON.stringify(expandedPayload)
  for (const sensitive of [
    'basicsecret123',
    'jsonbasicsecret123',
    'digitsecret123',
    'refreshToken1',
    'refreshtoken1secret123',
    'access_token_1',
    'accesstoken1secret123',
    'passsecret123',
    'starsecret123',
    'anglesecret123',
    'dotvaluesecret123',
  ]) {
    expect(expandedSerialized).not.toContain(sensitive)
  }

  const edgeCases = [
    ['Authorization: Digest digestsecret123', 'digestsecret123'],
    ['Authorization: Token tokensecret123', 'tokensecret123'],
    ['Authorization: Negotiate negotiatesecret123', 'negotiatesecret123'],
    ['password.current: currentsecret123', 'currentsecret123'],
    ['token.expiresAt: expiresecret123', 'expiresecret123'],
    ['token2.value3: compoundsecret123', 'compoundsecret123'],
    ['password.value1.extra: extrsecret123', 'extrsecret123'],
    ['password => arrowsecret123', 'arrowsecret123'],
    ['password -> arrowrightsecret123', 'arrowrightsecret123'],
    ['{"password": "hunter secret123"}', 'hunter secret123'],
    ['~~password~~ is tildesecret123', 'tildesecret123'],
    ['/password/ is slashsecret123', 'slashsecret123'],
    ['|password| is pipesecret123', 'pipesecret123'],
    ['password; is semisecret123', 'semisecret123'],
    ['auth: authsecret123', 'authsecret123'],
    ['jwt is jwtsecret123', 'jwtsecret123'],
    ['Authorization: Custom customsecret123', 'customsecret123'],
    ['Authorization: ApiKey apikeysecret123', 'apikeysecret123'],
    ['bearer: bearersecret123', 'bearersecret123'],
    ['bearer is bearersecret456', 'bearersecret456'],
    ['password/current: slashsecret123', 'slashsecret123'],
    ['token[0]: bracketsecret123', 'bracketsecret123'],
    ['password[hash]: hashbracketsecret123', 'hashbracketsecret123'],
    ['password --> arrowsecret123', 'arrowsecret123'],
    ['password ==> arrowsecret456', 'arrowsecret456'],
    ['password: = spacedsecret123', 'spacedsecret123'],
    ['password is correct horse battery', 'horse battery'],
    ['##password## is hashsecret123', 'hashsecret123'],
    ['?password is hashsecret456', 'hashsecret456'],
    ['ApiKey apikeysecret999', 'apikeysecret999'],
    ['Custom customsecret999', 'customsecret999'],
    ['SCRAM-SHA-256 scramsecret999', 'scramsecret999'],
    ['HOBA hobasecret999', 'hobasecret999'],
    ['Mutual mutualsecret999', 'mutualsecret999'],
    ['AWS4-HMAC-SHA256 awssecret999', 'awssecret999'],
    ['DPoP dpopsecret999', 'dpopsecret999'],
    ['password#hash: hashsecret999', 'hashsecret999'],
    ['password?hash: qhashsecret999', 'qhashsecret999'],
    ['password~hash: tildehashsecret999', 'tildehashsecret999'],
    ['password+hash: plussecret999', 'plussecret999'],
    ['password@host: atsecret999', 'atsecret999'],
    ['password(hash): parenhashsecret999', 'parenhashsecret999'],
    ['password; semisecret999', 'semisecret999'],
    ['password, commasecret999', 'commasecret999'],
    ['password - hyphensecret999', 'hyphensecret999'],
    ['password|pipesecret999', 'pipesecret999'],
    ['password secret999', 'secret999'],
    ['password "quotedsecret999"', 'quotedsecret999'],
    ['password (parensecret999)', 'parensecret999'],
    ['password [bracketsecret999]', 'bracketsecret999'],
    ['pw: pwsecret999', 'pwsecret999'],
    ['sid: sidsecret999', 'sidsecret999'],
    ['fooscheme foosecret999', 'foosecret999'],
    ['foo foosecret999', 'foosecret999'],
    ['Zebra zebrasecret', 'zebrasecret'],
    ['Scheme schemesecret', 'schemesecret'],
    ['myScheme myscheme999', 'myscheme999'],
    ['AB absecret999', 'absecret999'],
    ['password/MARKER999', 'MARKER999'],
    ['password\\MARKER999', 'MARKER999'],
    ['password_MARKER999', 'MARKER999'],
    ['password.MARKER999', 'MARKER999'],
    ['password~MARKER999', 'MARKER999'],
    ['password+MARKER999', 'MARKER999'],
    ['password@MARKER999', 'MARKER999'],
    ['password(MARKER999)', 'MARKER999'],
    ['password"MARKER999"', 'MARKER999'],
    ['passwordMARKER999', 'MARKER999'],
    ['tokenMARKER999', 'MARKER999'],
    ['pwMARKER999', 'MARKER999'],
    ['sidMARKER999', 'MARKER999'],
    ['creds: credsecret999', 'credsecret999'],
    ['cred: credsecret998', 'credsecret998'],
    ['tok: toksecret999', 'toksecret999'],
    ['sess: sesssecret999', 'sesssecret999'],
    ['ses: sessecret997', 'sessecret997'],
    ['psw: pswsecret999', 'pswsecret999'],
    ['pswd: pswdsecret999', 'pswdsecret999'],
    ['pin: pinsecret999', 'pinsecret999'],
    ['otp: otpsecret999', 'otpsecret999'],
    ['mytokenvalue', 'mytokenvalue'],
    ['usertokenvalue', 'usertokenvalue'],
    ['foopassvalue', 'foopassvalue'],
    ['foopassValue', 'foopassValue'],
    ['mysidvalue', 'mysidvalue'],
    ['mykeyvalue', 'mykeyvalue'],
    ['xauthvalue', 'xauthvalue'],
    ['mytokenValue', 'mytokenValue'],
    ['mytoken⇒MARKERvalue', 'MARKERvalue'],
    ['Scheme 123456', '123456'],
    ['AB 123456', '123456'],
    ['Zebra 123456', '123456'],
    ['Scheme AbCdEfGhIjKlMnOp', 'AbCdEfGhIjKlMnOp'],
    ['Foo AbCdEfGhIjKl', 'AbCdEfGhIjKl'],
    ['myScheme AbCdEfGhIjKl', 'AbCdEfGhIjKl'],
    ['Scheme AbCdEf.GhIjKl.MnOpQr', 'AbCdEf.GhIjKl.MnOpQr'],
    ['Scheme: AbCdEfGhIjKl', 'AbCdEfGhIjKl'],
    ['csrf: csrfMARKER999', 'csrfMARKER999'],
    ['xsrf: xsrfMARKER999', 'xsrfMARKER999'],
    ['mfa: mfaMARKER999', 'mfaMARKER999'],
    ['hmac: hmacMARKER999', 'hmacMARKER999'],
    ['sig: sigMARKER999', 'sigMARKER999'],
    ['nonce: nonceMARKER999', 'nonceMARKER999'],
    ['Scheme AbCdEf', 'AbCdEf'],
    ['Scheme correct horse battery', 'correct horse battery'],
    ['Scheme AbCdEfGhIjKl_extra', 'AbCdEfGhIjKl_extra'],
    ['Scheme abc123_def456', 'abc123_def456'],
    ['Scheme 123456.', '123456.'],
    ['Scheme "AbCdEfGhIjKl"', 'AbCdEfGhIjKl'],
    ['My_Scheme AbCdEfGhIjKl', 'AbCdEfGhIjKl'],
    ['Scheme:: abcdefghij', 'abcdefghij'],
    ['Scheme - abcdefghij', 'abcdefghij'],
    ['Scheme|abcdefghij', 'abcdefghij'],
    ['Scheme => abcdefghij', 'abcdefghij'],
    ['Scheme AbCdEfGh-IjKlMnOp', 'AbCdEfGh-IjKlMnOp'],
    ['myrefreshvalue', 'myrefreshvalue'],
    ['refreshMARKER999', 'refreshMARKER999'],
    ['my2favalue', 'my2favalue'],
    ['mytknvalue', 'mytknvalue'],
    ['mysamlvalue', 'mysamlvalue'],
    ['mysaltvalue', 'mysaltvalue'],
    ['local_storagevalue', 'local_storagevalue'],
    ['2fa: 2favaluexyz', '2favaluexyz'],
    ['t0kenvalue', 't0kenvalue'],
    ['secr3tvalue', 'secr3tvalue'],
    ['p@sswordvalue', 'p@sswordvalue'],
    ['密码: abcdefghij', 'abcdefghij'],
    ['密码是abcdefghij', 'abcdefghij'],
    ['口令: abcdefghij', 'abcdefghij'],
    ['令牌: abcdefghij', 'abcdefghij'],
    ['验证码: abcdefghij', 'abcdefghij'],
    ['密钥: abcdefghij', 'abcdefghij'],
    ['scheme abcdefghij', 'abcdefghij'],
    ['myscheme: abcdefghij', 'abcdefghij'],
    ['Scheme Abcdefghij', 'Abcdefghij'],
    ['Scheme ABCDEFGHIJ', 'ABCDEFGHIJ'],
    ['Scheme abcdefg', 'abcdefg'],
    ['Scheme abcdefghij.', 'abcdefghij.'],
    ['Scheme abcdefghij_', 'abcdefghij_'],
    ['Scheme>abcdefghij', 'abcdefghij'],
    ['Scheme/abcdefghij', 'abcdefghij'],
    ['Scheme@abcdefghij', 'abcdefghij'],
    ['Scheme_abcdefghij', 'abcdefghij'],
    ['myhashvalue', 'myhashvalue'],
    ['mypskvalue', 'mypskvalue'],
    ['myseedvalue', 'myseedvalue'],
    ['myticketvalue', 'myticketvalue'],
    ['myassertionvalue', 'myassertionvalue'],
    ['hash: abcdefghij', 'abcdefghij'],
    ['secr-etvalue', 'secr-etvalue'],
    ['cr-edentialvalue', 'cr-edentialvalue'],
    ['8earervalue', '8earervalue'],
    ['s€cretvalue', 's€cretvalue'],
    ['私钥: abcdefghij', 'abcdefghij'],
    ['凭据: abcdefghij', 'abcdefghij'],
    ['授权码: abcdefghij', 'abcdefghij'],
    ['助记词: abcdefghij', 'abcdefghij'],
    ['密碼: abcdefghij', 'abcdefghij'],
    ['密码,abcdefghij', 'abcdefghij'],
    ['密码;abcdefghij', 'abcdefghij'],
    ['scheme abcdefg', 'abcdefg'],
    ['scheme Abcdefg', 'Abcdefg'],
    ['myScheme abcdefg', 'abcdefg'],
    ['Scheme abcdefghij,', 'abcdefghij'],
    ['Scheme abcdefghij;', 'abcdefghij'],
    ['Scheme abcdefghij)', 'abcdefghij'],
    ['Scheme abcdefghij!', 'abcdefghij'],
    ['Scheme abcdefghij:', 'abcdefghij'],
    ['Scheme~abcdefghij', 'abcdefghij'],
    ['Scheme+abcdefghij', 'abcdefghij'],
    ['Scheme%abcdefghij', 'abcdefghij'],
    ['Scheme*abcdefghij', 'abcdefghij'],
    ['Scheme(abcdefghij', 'abcdefghij'],
    ['Scheme<abcdefghij', 'abcdefghij'],
    ['mydigestvalue', 'mydigestvalue'],
    ['mypeppervalue', 'mypeppervalue'],
    ['accesscodevalue', 'accesscodevalue'],
    ['verificationcodevalue', 'verificationcodevalue'],
    ['驗證碼: abcdefghij', 'abcdefghij'],
    ['密鑰: abcdefghij', 'abcdefghij'],
    ['憑證: abcdefghij', 'abcdefghij'],
    ['憑據: abcdefghij', 'abcdefghij'],
    ['授權碼: abcdefghij', 'abcdefghij'],
    ['助記詞: abcdefghij', 'abcdefghij'],
    ['私鑰: abcdefghij', 'abcdefghij'],
    ['{"密码":"abcdefghij"}', 'abcdefghij'],
    ['scheme abcdef', 'abcdef'],
    ['Scheme abcdef', 'abcdef'],
    ['myScheme abcdef', 'abcdef'],
    ['scheme abcdefg,', 'abcdefg'],
    ['scheme abcdefg;', 'abcdefg'],
    ['scheme abcdefg)', 'abcdefg'],
    ['scheme abcdefg!', 'abcdefg'],
    ['scheme abcdefg:', 'abcdefg'],
    ['scheme Abcdefg,', 'Abcdefg'],
    ['Scheme$abcdefghij', 'abcdefghij'],
    ['Scheme!abcdefghij', 'abcdefghij'],
    ['Scheme.abcdefghij', 'abcdefghij'],
    ['scheme,abcdefghij', 'abcdefghij'],
    ['scheme;abcdefghij', 'abcdefghij'],
    ['scheme $ abcdefghij', 'abcdefghij'],
    ['scheme: abcdef', 'abcdef'],
    ['Bearer: abc', 'abc'],
    ['Bearer=shortvalue', 'shortvalue'],
    ['scheme abc+def', 'abc+def'],
    ['mymnemonicvalue', 'mymnemonicvalue'],
    ['myplaintextvalue', 'myplaintextvalue'],
    ['myentropyvalue', 'myentropyvalue'],
    ['myrecoverycodevalue', 'myrecoverycodevalue'],
    ['mysecuritycodevalue', 'mysecuritycodevalue'],
    ['myRecoveryCode', 'RecoveryCode'],
    ['my-recovery-code', 'recovery-code'],
    ['my_mnemonic_value', 'mnemonic'],
    ['recovery-code is plainvalue', 'plainvalue'],
    ['recovery_code: hunter2secret', 'hunter2secret'],
    ['security-code is plainvalue', 'plainvalue'],
    ['security_code: hunter2secret', 'hunter2secret'],
    ['plain-text is plainvalue', 'plainvalue'],
    ['access_code is plainvalue', 'plainvalue'],
    ['verification-code is plainvalue', 'plainvalue'],
    ['金钥: abcdefghij', 'abcdefghij'],
    ['金鑰: abcdefghij', 'abcdefghij'],
    ['安全码: abcdefghij', 'abcdefghij'],
    ['安全碼: abcdefghij', 'abcdefghij'],
    ['認證碼: abcdefghij', 'abcdefghij'],
    ['认证码: abcdefghij', 'abcdefghij'],
    ['恢復碼: abcdefghij', 'abcdefghij'],
    ['恢复码: abcdefghij', 'abcdefghij'],
    ['動態碼: abcdefghij', 'abcdefghij'],
    ['动态码: abcdefghij', 'abcdefghij'],
    ['{"金钥":"abcdefghij"}', 'abcdefghij'],
    ['{"金鑰":"abcdefghij"}', 'abcdefghij'],
    ['{"安全码":"abcdefghij"}', 'abcdefghij'],
    ['{"安全碼":"abcdefghij"}', 'abcdefghij'],
    ['{"認證碼":"abcdefghij"}', 'abcdefghij'],
    ['{"认证码":"abcdefghij"}', 'abcdefghij'],
    ['{"恢復碼":"abcdefghij"}', 'abcdefghij'],
    ['{"恢复码":"abcdefghij"}', 'abcdefghij'],
    ['{"動態碼":"abcdefghij"}', 'abcdefghij'],
    ['{"动态码":"abcdefghij"}', 'abcdefghij'],
    ['金钥$ abcdefghij', 'abcdefghij'],
    ['金钥 => abcdefghij', 'abcdefghij'],
    ['[金钥], abcdefghij', 'abcdefghij'],
    ['我的安全码是abcdefghij', 'abcdefghij'],
    ['user-password: hunter2secret', 'hunter2secret'],
    ['{"myPassword":"hunter2secret"}', 'hunter2secret'],
    ['`api_token` = hunter2secret', 'hunter2secret'],
    ['password $ hunter2secret', 'hunter2secret'],
    ['password!hunter2secret', 'hunter2secret'],
    ['password.hunter2secret', 'hunter2secret'],
    ['password, hunter2secret', 'hunter2secret'],
    ['password; hunter2secret', 'hunter2secret'],
    ['scheme abcde', 'abcde'],
    ['Scheme abcde', 'abcde'],
    ['myScheme abcde', 'abcde'],
    ['scheme abc', 'abc'],
    ['scheme abcdef%', 'abcdef%'],
    ['scheme abcdef$', 'abcdef$'],
    ['scheme abcdef@', 'abcdef@'],
    ['scheme abc$def', 'abc$def'],
    ['scheme abc@def', 'abc@def'],
    ['scheme abc^def', 'abc^def'],
    ['scheme abc&def', 'abc&def'],
    ['scheme abc*def', 'abc*def'],
    ['Scheme)abcdefghij', 'abcdefghij'],
    ['Scheme]abcdefghij', 'abcdefghij'],
    ['Scheme}abcdefghij', 'abcdefghij'],
    ['Scheme[abcdefghij', 'abcdefghij'],
    ['Scheme"abcdefghij"', 'abcdefghij'],
    ["Scheme'abcdefghij'", 'abcdefghij'],
    ['Scheme`abcdefghij`', 'abcdefghij'],
    ['myrecoveryphrasevalue', 'myrecoveryphrasevalue'],
    ['mybackupcodevalue', 'mybackupcodevalue'],
    ['mybackupphrasevalue', 'mybackupphrasevalue'],
    ['myunlockcodevalue', 'myunlockcodevalue'],
    ['myunlockphrasevalue', 'myunlockphrasevalue'],
    ['通行码: abcdefghij', 'abcdefghij'],
    ['登录码: abcdefghij', 'abcdefghij'],
    ['登入码: abcdefghij', 'abcdefghij'],
    ['解锁码: abcdefghij', 'abcdefghij'],
    ['访问码: abcdefghij', 'abcdefghij'],
    ['{"通行码":"abcdefghij"}', 'abcdefghij'],
    ['{"登录码":"abcdefghij"}', 'abcdefghij'],
    ['{"登入碼":"abcdefghij"}', 'abcdefghij'],
    ['Scheme：abcdefghij', 'abcdefghij'],
    ['Scheme！abcdefghij', 'abcdefghij'],
    ['Scheme；abcdefghij', 'abcdefghij'],
    ['Scheme，abcdefghij', 'abcdefghij'],
    ['Scheme。abcdefghij', 'abcdefghij'],
    ['scheme abcdef(', 'abcdef('],
    ['scheme abcdef<', 'abcdef<'],
    ['scheme abcdef[', 'abcdef['],
    ['scheme abcdef{', 'abcdef{'],
    ['scheme abc(def', 'abc(def'],
    ['scheme abc<def', 'abc<def'],
    ['scheme 123', '123'],
    ['Scheme 12', '12'],
    ['mysecurityphrasevalue', 'mysecurityphrasevalue'],
    ['myverificationphrasevalue', 'myverificationphrasevalue'],
    ['myaccessphrasevalue', 'myaccessphrasevalue'],
    ['myrecovercodevalue', 'myrecovercodevalue'],
    ['myrecoverphrasevalue', 'myrecoverphrasevalue'],
    ['myresetcodevalue', 'myresetcodevalue'],
    ['存取码: abcdefghij', 'abcdefghij'],
    ['存取碼: abcdefghij', 'abcdefghij'],
    ['备份码: abcdefghij', 'abcdefghij'],
    ['備份碼: abcdefghij', 'abcdefghij'],
    ['恢复短语: abcdefghij', 'abcdefghij'],
    ['恢復短語: abcdefghij', 'abcdefghij'],
    ['种子短语: abcdefghij', 'abcdefghij'],
    ['種子短語: abcdefghij', 'abcdefghij'],
    ['{"存取码":"abcdefghij"}', 'abcdefghij'],
    ['{"备份码":"abcdefghij"}', 'abcdefghij'],
    ['{"恢复短语":"abcdefghij"}', 'abcdefghij'],
    ['{"种子短语":"abcdefghij"}', 'abcdefghij'],
  ] as const
  for (const [message, sensitive] of edgeCases) {
    const serializedEdge = JSON.stringify(
      buildClientErrorPayload({
        message,
        pathname: '/',
        at: '2026-01-02T03:04:05.000Z',
        userAgent: 'Test UA',
      }),
    )
    expect(serializedEdge, message).not.toContain(sensitive)
    const sanitizedOnce = sanitizeClientErrorMessage(message)
    expect(sanitizeClientErrorMessage(sanitizedOnce), message).toBe(sanitizedOnce)
  }

  for (const userAgent of ['MyScheme myscheme999', 'CustomScheme customsecret999']) {
    const fieldPayload = buildClientErrorPayload({
      message: 'boom',
      pathname: '/',
      at: '2026-01-02T03:04:05.000Z',
      userAgent,
    })
    expect(JSON.stringify(fieldPayload)).not.toContain(userAgent)
    const sanitizedOnce = sanitizeClientErrorMessage(userAgent)
    expect(sanitizeClientErrorMessage(sanitizedOnce)).toBe(sanitizedOnce)
  }
})

test('sanitizes message, pathname, and userAgent with the same field rules', () => {
  const sensitiveValues = [
    'scheme abcdef',
    'Scheme$abcdefghij',
    'myRecoveryCodeValue',
    'my-mnemonic-value',
    '金钥: abcdefghij',
    '{"金鑰":"abcdefghij"}',
    'password$ hunter2secret',
    'scheme abcde',
    'scheme abc$def',
    'Scheme[abcdefghij',
    'myrecoveryphrasevalue',
    '{"通行码":"abcdefghij"}',
    'scheme 123',
    'Scheme：abcdefghij',
    'myresetcodevalue',
    '{"存取码":"abcdefghij"}',
  ]

  for (const value of sensitiveValues) {
    const payload = buildClientErrorPayload({
      message: value,
      pathname: `/${value}`,
      at: '2026-01-02T03:04:05.000Z',
      userAgent: value,
    })
    expect(payload.message, value).toBe(sanitizeClientErrorMessage(value))
    expect(payload.pathname, value).toBe(sanitizeClientErrorPathname(`/${value}`))
    expect(payload.userAgent, value).toBe(sanitizeClientErrorUserAgent(value))
    expect(payload.userAgent, value).toBe(sanitizeClientErrorMessage(value))
    expect(payload.message, value).not.toContain('abcdefghij')
    expect(payload.pathname, value).not.toContain('abcdefghij')
    expect(payload.userAgent, value).not.toContain('hunter2secret')
  }
})

test('leaves non-sensitive error text unchanged', () => {
  for (const text of [
    '页面加载失败',
    '网络请求失败，请稍后重试',
    'Rejected for',
    'TestAgent/1.0',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
    'The page failed to render',
  ]) {
    expect(sanitizeClientErrorMessage(text), text).toBe(text)
  }
})
