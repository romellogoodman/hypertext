import React from 'react'

type Props = { name: string }

export function greet({ name }: Props): string {
  return `Hello, ${name}!`
}

export const Greeting: React.FC<Props> = ({ name }) => (
  <div className="greeting" data-count={42}>
    <strong>{greet({ name })}</strong>
  </div>
)
