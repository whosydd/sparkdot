import type { ComponentType } from 'react'
import type { CategoryScene } from './category-metadata'

export function CategoryPreviewScene({ scene }: { scene: CategoryScene }) {
  const Scene = previewScenes[scene] ?? ComponentsScene
  return <Scene />
}

const previewScenes: Record<CategoryScene, ComponentType> = {
  components: ComponentsScene,
  ai: AiScene,
  motion: MotionScene,
  colors: ColorsScene,
  type: TypeScene,
  gallery: GalleryScene,
  texture: TextureScene,
  inspiration: InspirationScene,
  template: TemplateScene,
  tools: ToolsScene,
  prompt: PromptScene,
}

function ComponentsScene() {
  return (
    <div className="scene-layout components-layout">
      <div className="scene-sidebar">
        <i />
        <i />
        <i />
        <i />
      </div>
      <div className="component-workspace">
        <div className="scene-heading-line" />
        <div className="component-demo-row">
          <span className="demo-button" />
          <span className="demo-button demo-button-soft" />
          <span className="demo-switch" />
        </div>
        <div className="component-cards">
          <i />
          <i />
          <i />
        </div>
        <div className="scene-footer-lines">
          <i />
          <i />
        </div>
      </div>
    </div>
  )
}

function AiScene() {
  return (
    <div className="scene-layout ai-layout">
      <div className="ai-chat">
        <span className="ai-title-line" />
        <span className="ai-user-bubble" />
        <span className="ai-answer-line" />
        <span className="ai-answer-line short" />
        <span className="ai-tool-pill" />
      </div>
      <div className="ai-orb">
        <i />
        <b />
      </div>
    </div>
  )
}

function MotionScene() {
  return (
    <div className="motion-layout">
      <div className="motion-orbit orbit-a">
        <i />
      </div>
      <div className="motion-orbit orbit-b">
        <i />
      </div>
      <span className="motion-cube cube-a" />
      <span className="motion-cube cube-b" />
      <span className="motion-caption" />
    </div>
  )
}

function ColorsScene() {
  return (
    <div className="colors-layout">
      <div className="palette-heading">
        <i />
        <span />
        <span />
      </div>
      <div className="palette-swatches">
        <i />
        <i />
        <i />
        <i />
        <i />
        <i />
      </div>
      <div className="palette-meta">
        <span />
        <span />
        <span />
      </div>
      <div className="palette-large-swatches">
        <i />
        <i />
        <i />
      </div>
    </div>
  )
}

function TypeScene() {
  return (
    <div className="type-layout">
      <div className="type-copy">
        <span className="type-overline" />
        <strong>Aa</strong>
        <span className="type-baseline" />
        <span className="type-baseline short" />
      </div>
      <div className="type-specimen">
        <i />
        <i />
        <i />
        <i />
        <i />
        <i />
        <i />
        <i />
        <i />
        <i />
        <i />
        <i />
      </div>
    </div>
  )
}

function GalleryScene() {
  return (
    <div className="gallery-layout">
      <div className="gallery-feature">
        <i />
        <span />
        <b />
      </div>
      <div className="gallery-tiles">
        <i />
        <i />
        <i />
        <i />
      </div>
    </div>
  )
}

function TextureScene() {
  return (
    <div className="texture-layout">
      <div className="texture-art">
        <i />
        <b />
        <span />
      </div>
      <div className="texture-swatches">
        <i />
        <i />
        <i />
        <i />
      </div>
    </div>
  )
}

function InspirationScene() {
  return (
    <div className="inspiration-layout">
      <div className="inspiration-nav">
        <i />
        <span />
        <span />
        <span />
        <b />
      </div>
      <div className="inspiration-hero">
        <div>
          <i />
          <b />
          <span />
          <span />
        </div>
        <i className="inspiration-image" />
      </div>
    </div>
  )
}

function TemplateScene() {
  return (
    <div className="template-layout">
      <div className="template-nav">
        <i />
        <span />
        <span />
        <span />
        <b />
      </div>
      <div className="template-hero">
        <span />
        <strong />
        <i />
        <b />
      </div>
      <div className="template-cards">
        <i />
        <i />
        <i />
      </div>
    </div>
  )
}

function ToolsScene() {
  return (
    <div className="tools-layout">
      <div className="tools-controls">
        <span />
        <i />
        <span />
        <i />
        <span />
        <i />
      </div>
      <div className="tools-canvas">
        <div className="tools-art">
          <i />
          <b />
          <span />
        </div>
        <div className="tools-swatch-row">
          <i />
          <i />
          <i />
          <i />
        </div>
      </div>
    </div>
  )
}

function PromptScene() {
  return (
    <div className="prompt-layout">
      <div className="prompt-editor">
        <span />
        <i />
        <i />
        <i />
        <b />
        <i />
        <i />
        <i />
        <span />
      </div>
      <div className="prompt-result">
        <div />
        <span />
        <span />
        <b />
      </div>
    </div>
  )
}
