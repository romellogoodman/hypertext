import { acceleratorKeys } from '../lib/keys'

/** Keycaps for an Electron accelerator string. */
export function Keys({ accelerator }: { accelerator: string }): React.JSX.Element {
  return (
    <span className="keys">
      {acceleratorKeys(accelerator).map((key, index) => (
        <kbd key={index}>{key}</kbd>
      ))}
    </span>
  )
}
