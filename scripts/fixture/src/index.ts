import { greet } from './components/Greeting'

export interface User {
  name: string
  age?: number
}

/** Entry point. */
export async function main(users: User[]): Promise<void> {
  for (const user of users) {
    const line = greet(user) // template literal below
    console.log(`${line} (${user.age ?? 'unknown'})`)
  }
  return new Promise((resolve) => setTimeout(resolve, 10))
}
