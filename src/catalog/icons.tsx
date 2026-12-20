import type { ReactNode } from 'react'
import { type CategoryIconName, getCategoryMetadata } from './category-metadata'

export function EyeIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <path d="M2.1 10s2.8-5 7.9-5 7.9 5 7.9 5-2.8 5-7.9 5-7.9-5-7.9-5Z" stroke="currentColor" strokeWidth="1.5" />
      <circle cx="10" cy="10" r="2.2" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  )
}

const categoryIconDrawings: Record<CategoryIconName, ReactNode> = {
  all: (
    <>
      <rect x="4" y="4" width="9" height="9" rx="2" />
      <rect x="19" y="4" width="9" height="9" rx="2" />
      <rect x="4" y="19" width="9" height="9" rx="2" />
      <rect x="19" y="19" width="9" height="9" rx="2" />
    </>
  ),
  components: (
    <>
      <rect x="3.5" y="4" width="11" height="10" rx="2" />
      <rect x="17.5" y="4" width="11" height="6" rx="2" />
      <rect x="17.5" y="13" width="11" height="15" rx="2" />
      <rect x="3.5" y="17" width="11" height="11" rx="2" />
    </>
  ),
  ai: (
    <>
      <path d="M5 6.5h16a3 3 0 0 1 3 3v7a3 3 0 0 1-3 3h-7l-5 4v-4H5a3 3 0 0 1-3-3v-7a3 3 0 0 1 3-3Z" />
      <path d="m13 9 .8 2.2L16 12l-2.2.8L13 15l-.8-2.2L10 12l2.2-.8L13 9Z" />
    </>
  ),
  motion: (
    <>
      <path d="M4 22c3.5-10 9-14 19-14" />
      <circle cx="5" cy="22" r="2" />
      <circle cx="22" cy="8" r="3" />
      <path d="m17 5 4-3m0 0v4m0-4h-4" />
    </>
  ),
  palette: (
    <>
      <circle cx="9" cy="10" r="5" />
      <circle cx="21" cy="10" r="5" />
      <circle cx="15" cy="21" r="5" />
      <path d="M7 10h4m8 0h4m-10 11h4" />
    </>
  ),
  type: (
    <>
      <path d="M4 26 12 5l8 21M7 18h10" />
      <path d="M22 13v13m0-9c1-2 5-2 6 0m-6 4c1-2 5-2 6 0" />
    </>
  ),
  gallery: (
    <>
      <rect x="3" y="4" width="26" height="24" rx="4" />
      <circle cx="11" cy="12" r="2.5" />
      <path d="m5 25 8-8 5 5 4-4 5 5" />
    </>
  ),
  texture: (
    <>
      <rect x="3" y="3" width="26" height="26" rx="4" />
      <path d="M3 12h26M3 21h26M12 3v26M21 3v26" />
      <circle cx="12" cy="12" r="2" />
    </>
  ),
  inspiration: (
    <>
      <rect x="3" y="4" width="26" height="24" rx="4" />
      <path d="M3 10h26" />
      <circle cx="7" cy="7" r=".7" fill="currentColor" />
      <circle cx="10" cy="7" r=".7" fill="currentColor" />
      <path d="m16 14 1.4 3.1 3.1 1.4-3.1 1.4L16 23l-1.4-3.1-3.1-1.4 3.1-1.4L16 14Z" />
    </>
  ),
  template: (
    <>
      <rect x="5" y="7" width="20" height="19" rx="3" />
      <path d="M9 4h15a3 3 0 0 1 3 3v15M10 13h10M10 18h7" />
    </>
  ),
  tools: (
    <>
      <path d="M5 7h22M5 16h22M5 25h22" />
      <circle cx="12" cy="7" r="3" fill="#171910" />
      <circle cx="21" cy="16" r="3" fill="#171910" />
      <circle cx="10" cy="25" r="3" fill="#171910" />
    </>
  ),
  prompt: (
    <>
      <path d="M5 7h12M5 13h8M5 19h11M5 25h7" />
      <path d="m23 5 1.6 4.4L29 11l-4.4 1.6L23 17l-1.6-4.4L17 11l4.4-1.6L23 5Z" />
    </>
  ),
}

export function CategoryIcon({ category }: { category: string }) {
  const { icon } = getCategoryMetadata(category)
  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {categoryIconDrawings[icon]}
    </svg>
  )
}

export function SearchIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="10.8" cy="10.8" r="6.8" stroke="currentColor" strokeWidth="1.7" />
      <path d="m16 16 4.2 4.2" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  )
}

export function ArrowLeftIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M12.5 8h-9m0 0L7 4.5M3.5 8 7 11.5"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

export function ArrowRightIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M3.5 8h9m0 0L9 4.5M12.5 8 9 11.5"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

export function ArrowDownIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M8 2.5v10m0 0 3.5-3.5M8 12.5 4.5 9"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

export function ArrowUpRightIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M4.5 11.5 11.5 4.5m0 0H5m6.5-.5v6.5"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

export function CloseIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="m4 4 8 8m0-8-8 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  )
}

export function ChevronIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="m4 6 4 4 4-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}
