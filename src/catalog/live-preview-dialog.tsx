import { useEffect, useRef } from 'react'
import { ArrowUpRightIcon, CloseIcon, EyeIcon } from './icons'
import type { Site } from './site'

export function LivePreviewDialog({ site, onClose }: { site: Site; onClose: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const dialog = dialogRef.current
    if (dialog && !dialog.open) dialog.showModal()
  }, [])

  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: native dialog closes on Escape; click only dismisses the backdrop
    <dialog
      className="live-preview-dialog"
      ref={dialogRef}
      aria-label={`${site.name} 原始网页预览`}
      onClose={onClose}
      onClick={(event) => {
        if (event.target === event.currentTarget) event.currentTarget.close()
      }}
    >
      <div className="live-preview-shell">
        <header className="live-preview-header">
          <div className="live-preview-title">
            <span className="live-preview-icon">
              <EyeIcon />
            </span>
            <div>
              <strong>{site.name}</strong>
              <span>{site.domain}</span>
            </div>
          </div>
          <div className="live-preview-actions">
            <a href={site.url} target="_blank" rel="noreferrer">
              新标签打开 <ArrowUpRightIcon />
            </a>
            <button type="button" aria-label="关闭网页预览" onClick={() => dialogRef.current?.close()}>
              <CloseIcon />
            </button>
          </div>
        </header>
        <p className="live-preview-notice" role="status">
          正在预览原始网站。部分网站会禁止内嵌；若页面空白或无法连接，请选择“新标签打开”。
        </p>
        <div className="live-preview-frame-wrap">
          <iframe
            src={site.url}
            title={`${site.name} 原始网站`}
            loading="lazy"
            referrerPolicy="strict-origin-when-cross-origin"
            sandbox="allow-forms allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox"
          />
        </div>
      </div>
    </dialog>
  )
}
