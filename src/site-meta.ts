export const HOME_TITLE = 'SparkDot — 设计灵感资源库'
export const HOME_DESCRIPTION = '把精选的 UI 组件、动效、配色与设计灵感收进一个可搜索的资源库。'

export function utilityHead(title: string, description: string) {
  return {
    meta: [{ title }, { name: 'description', content: description }, { name: 'robots', content: 'noindex' }],
  }
}
