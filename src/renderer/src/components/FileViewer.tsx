import { useState } from 'react'
import type * as monaco from 'monaco-editor'
import { fileUrl, type ViewerKind } from '@shared/viewers'
import { basename } from '../lib/paths'
import { useModelText } from '../lib/useModelText'
import { useFileVersion } from '../lib/workspaceStore'

interface Props {
  path: string
  kind: ViewerKind
}

// Images and PDFs: files the editor cannot show as text. Both load through
// the `hypertext-file:` scheme (src/main/viewerProtocol.ts) and reload when
// the watcher reports the file changed. PDFs are Chromium's own viewer in a
// frame, so search and page navigation come for free.
export function FileViewer({ path, kind }: Props): React.JSX.Element {
  const version = useFileVersion(path)
  const src = fileUrl(path, version)
  if (kind === 'pdf') {
    return (
      <div className="viewer pdf-viewer">
        <iframe className="pdf-frame" src={src} title={basename(path)} />
      </div>
    )
  }
  return <ImageView src={src} name={basename(path)} />
}

// An SVG's preview (Toggle Preview), in the same tab as its editor. It draws
// the buffer, not the disk, so unsaved edits show. The markup goes into an
// <img> as a data URL: an image document runs no scripts and loads nothing
// from outside itself, so the file needs no sanitizing.
export function SvgPreview({
  path,
  model
}: {
  path: string
  model: monaco.editor.ITextModel
}): React.JSX.Element {
  const text = useModelText(model)
  const src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}`
  return <ImageView src={src} name={basename(path)} vector />
}

// Fit to the pane by default; a click shows the image at actual size. A
// vector image also scales up to fit, since an icon drawn at 24 pixels is
// otherwise a speck.
function ImageView({
  src,
  name,
  vector = false
}: {
  src: string
  name: string
  vector?: boolean
}): React.JSX.Element {
  const [size, setSize] = useState<{ width: number; height: number } | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [natural, setNatural] = useState(false)
  const caption =
    failed === src
      ? 'Cannot draw this image'
      : size
        ? `${size.width} × ${size.height}${natural ? ' · actual size' : ' · fit'}`
        : ''
  return (
    <div className={`viewer image-viewer${natural ? ' natural' : ''}${vector ? ' vector' : ''}`}>
      <div
        className="image-stage"
        title={natural ? 'Fit to window' : 'Show at actual size'}
        onClick={() => setNatural((current) => !current)}
      >
        <img
          src={src}
          alt={name}
          draggable={false}
          onLoad={(event) => {
            setFailed(null)
            setSize({
              width: event.currentTarget.naturalWidth,
              height: event.currentTarget.naturalHeight
            })
          }}
          onError={() => setFailed(src)}
        />
      </div>
      <div className="viewer-caption">{caption}</div>
    </div>
  )
}
