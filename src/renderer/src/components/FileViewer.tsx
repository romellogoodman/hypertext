import { useState } from 'react'
import { fileUrl, type ViewerKind } from '@shared/viewers'
import { basename } from '../lib/paths'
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

// Fit to the pane by default; a click shows the image at actual size.
function ImageView({ src, name }: { src: string; name: string }): React.JSX.Element {
  const [size, setSize] = useState<{ width: number; height: number } | null>(null)
  const [natural, setNatural] = useState(false)
  return (
    <div className={`viewer image-viewer${natural ? ' natural' : ''}`}>
      <div
        className="image-stage"
        title={natural ? 'Fit to window' : 'Show at actual size'}
        onClick={() => setNatural((current) => !current)}
      >
        <img
          src={src}
          alt={name}
          draggable={false}
          onLoad={(event) =>
            setSize({
              width: event.currentTarget.naturalWidth,
              height: event.currentTarget.naturalHeight
            })
          }
        />
      </div>
      <div className="viewer-caption">
        {size ? `${size.width} × ${size.height}${natural ? ' · actual size' : ' · fit'}` : ''}
      </div>
    </div>
  )
}
