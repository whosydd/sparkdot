export type CategoryIconName =
  | 'all'
  | 'components'
  | 'ai'
  | 'motion'
  | 'colors'
  | 'type'
  | 'gallery'
  | 'texture'
  | 'inspiration'
  | 'template'
  | 'tools'
  | 'prompt'

export type CategoryScene =
  | 'components'
  | 'ai'
  | 'motion'
  | 'colors'
  | 'type'
  | 'gallery'
  | 'texture'
  | 'inspiration'
  | 'template'
  | 'tools'
  | 'prompt'

export type CategoryTone = 0 | 1 | 2 | 3 | 4 | 5

export type CategoryMetadata = {
  purpose: string
  tone: CategoryTone
  icon: CategoryIconName
  scene: CategoryScene
}

export const ALL_CATEGORY = '全部资源' as const

const categoryMetadata = {
  [ALL_CATEGORY]: {
    purpose: '完整浏览所有设计与开发站点',
    tone: 0,
    icon: 'all',
    scene: 'components',
  },
  组件与区块: {
    purpose: '找可复用的界面组件与页面区块',
    tone: 0,
    icon: 'components',
    scene: 'components',
  },
  'AI 界面': {
    purpose: '搭建聊天、Agent 与 AI 产品界面',
    tone: 1,
    icon: 'ai',
    scene: 'ai',
  },
  动效与交互: {
    purpose: '添加转场、微交互和滚动效果',
    tone: 2,
    icon: 'motion',
    scene: 'motion',
  },
  配色: {
    purpose: '挑选色板，快速建立视觉基调',
    tone: 3,
    icon: 'colors',
    scene: 'colors',
  },
  字体与排版: {
    purpose: '寻找字体、字阶与排版参考',
    tone: 4,
    icon: 'type',
    scene: 'type',
  },
  '图标 / 插画 / 图片 / 3D': {
    purpose: '获取图标、插画、图片和 3D 素材',
    tone: 5,
    icon: 'gallery',
    scene: 'gallery',
  },
  背景与纹理: {
    purpose: '生成背景图案、纹理与渐变',
    tone: 0,
    icon: 'texture',
    scene: 'texture',
  },
  灵感画廊与对标: {
    purpose: '浏览真实网站和产品界面案例',
    tone: 1,
    icon: 'inspiration',
    scene: 'inspiration',
  },
  模板与脚手架: {
    purpose: '从模板或项目起手架快速开始',
    tone: 2,
    icon: 'template',
    scene: 'template',
  },
  工具: {
    purpose: '处理设计、图片与开发流程',
    tone: 3,
    icon: 'tools',
    scene: 'tools',
  },
  'AI 设计提示词与规范': {
    purpose: '把设计参考转成提示词和规范',
    tone: 4,
    icon: 'prompt',
    scene: 'prompt',
  },
} as const satisfies Record<string, CategoryMetadata>

export type CategoryName = keyof typeof categoryMetadata

const fallbackCategoryMetadata: CategoryMetadata = {
  purpose: '浏览相关设计与开发资源',
  tone: 0,
  icon: 'all',
  scene: 'components',
}

export function getCategoryMetadata(category: CategoryName): CategoryMetadata {
  return categoryMetadata[category]
}

export function resolveCategoryMetadata(category: string): CategoryMetadata {
  return Object.hasOwn(categoryMetadata, category)
    ? categoryMetadata[category as CategoryName]
    : fallbackCategoryMetadata
}
