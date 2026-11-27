import { execSync } from 'node:child_process'
import { cpSync, mkdirSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const root = process.cwd()
const target = join(homedir(), '.gemini', 'config', 'plugins', 'agy-context')

execSync('node scripts/build.mjs', { stdio: 'inherit', cwd: root })

rmSync(target, { recursive: true, force: true })
mkdirSync(target, { recursive: true })

for (const item of ['plugin.json', 'mcp_config.json', 'hooks.json', 'README.md', 'assets', 'skills', 'dist']) {
  cpSync(join(root, item), join(target, item), { recursive: true })
}

console.log(`Installed agy-context plugin to ${target}`)
