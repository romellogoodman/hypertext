import { basename } from '../lib/paths'

// Full-width strip along the top of the window. On macOS it is the drag
// region behind the traffic lights; everywhere it names the open folder.
export function TitleBar({ root }: { root: string | null }): React.JSX.Element {
  return (
    <header className="titlebar">
      <span className="title-pill" title={root ?? undefined}>
        {root ? basename(root) : 'hypertext'}
      </span>
    </header>
  )
}
