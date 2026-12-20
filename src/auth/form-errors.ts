type AuthClientError = {
  code?: string
  message?: string
  status?: number
}

function readError(error: unknown): AuthClientError {
  if (!error || typeof error !== 'object') return {}
  const { code, message, status } = error as AuthClientError
  return {
    code: typeof code === 'string' ? code : undefined,
    message: typeof message === 'string' ? message : undefined,
    status: typeof status === 'number' ? status : undefined,
  }
}

export function loginErrorMessage(error: unknown): string {
  const { code, message, status } = readError(error)
  if (status === 429) return '尝试次数过多，请稍后再试。'
  if (code === 'INVALID_EMAIL_OR_PASSWORD' || status === 401 || message?.includes('Invalid email or password')) {
    return '邮箱或密码不正确。'
  }
  if (code === 'INVALID_EMAIL' || message?.includes('Invalid email')) {
    return '请输入有效的邮箱地址。'
  }
  return '登录失败，请稍后重试。'
}

export function registerErrorMessage(error: unknown): string {
  const { code, message, status } = readError(error)
  if (status === 429) return '尝试次数过多，请稍后再试。'
  if (
    code === 'USER_ALREADY_EXISTS' ||
    code === 'USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL' ||
    message?.includes('already exists')
  ) {
    return '该邮箱已注册，请直接登录。'
  }
  if (code === 'PASSWORD_TOO_SHORT' || message?.includes('Password too short')) {
    return '密码至少需要 8 个字符。'
  }
  if (code === 'PASSWORD_TOO_LONG' || message?.includes('Password too long')) {
    return '密码不能超过 128 个字符。'
  }
  if (code === 'INVALID_EMAIL' || message?.includes('Invalid email')) {
    return '请输入有效的邮箱地址。'
  }
  return '注册失败，请稍后重试。'
}

export function forgotPasswordErrorMessage(error: unknown): string | null {
  const { code, message, status } = readError(error)
  if (status === 429) return '尝试次数过多，请稍后再试。'
  if (code === 'INVALID_EMAIL' || message?.includes('Invalid email')) {
    return '请输入有效的邮箱地址。'
  }
  return null
}

export const INVALID_RESET_TOKEN_MESSAGE = '重置链接无效或已过期，请重新申请重置密码。'

export function resetPasswordErrorMessage(error: unknown): string {
  const { code, message, status } = readError(error)
  if (status === 429) return '尝试次数过多，请稍后再试。'
  if (code === 'INVALID_TOKEN' || message?.toLowerCase().includes('invalid token')) {
    return INVALID_RESET_TOKEN_MESSAGE
  }
  if (code === 'PASSWORD_TOO_SHORT' || message?.includes('Password too short')) {
    return '密码至少需要 8 个字符。'
  }
  if (code === 'PASSWORD_TOO_LONG' || message?.includes('Password too long')) {
    return '密码不能超过 128 个字符。'
  }
  return '重置密码失败，请稍后重试。'
}
