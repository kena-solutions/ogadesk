import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// Supabase records a migration by its number alone: two files sharing one fail the deploy.
describe('migration numbers', () => {
  it('are not used twice', () => {
    const numbers = readdirSync(join(process.cwd(), 'supabase', 'migrations'))
      .filter((f) => f.endsWith('.sql'))
      .map((f) => f.split('_')[0]!)
    expect(numbers.filter((n, i) => numbers.indexOf(n) !== i)).toEqual([])
  })
})
