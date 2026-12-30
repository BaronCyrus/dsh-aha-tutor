import { readFileSync } from 'node:fs'

/**
 * The version a package.json names now, or null when it cannot be read. An
 * entry that reads its own while DSH loads it knows which version's code it is.
 */
export function versionIn(packageJsonUrl) {
  try {
    const { version } = JSON.parse(readFileSync(packageJsonUrl, 'utf8'))
    return typeof version === 'string' && version !== '' ? version : null
  } catch {
    return null
  }
}
