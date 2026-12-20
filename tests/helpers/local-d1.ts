import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import process from 'node:process'
import { fileURLToPath, pathToFileURL } from 'node:url'

const projectRoot = fileURLToPath(new URL('../..', import.meta.url))
const initScript = join(projectRoot, 'scripts', 'init-local-d1.mjs')

function resetLocalD1State(stateDirectory: string): void {
  const result = spawnSync(process.execPath, [initScript, '--persist-to', stateDirectory], {
    cwd: projectRoot,
    encoding: 'utf8',
  })
  if (result.status !== 0) {
    throw new Error(`Could not initialize isolated local D1:\n${result.stderr || result.stdout}`)
  }
}

export function initializeIsolatedLocalD1(name: string): string {
  const stateDirectory = join(projectRoot, '.cloudflare', name)
  resetLocalD1State(stateDirectory)
  return stateDirectory
}

function getLocalD1StateDirectory(): string {
  const stateDirectory = process.env.SPARKDOT_D1_STATE_DIR
  if (!stateDirectory) {
    throw new Error('SPARKDOT_D1_STATE_DIR is not set for the isolated local D1 database')
  }
  return stateDirectory
}

export function resetIsolatedLocalD1(): void {
  resetLocalD1State(getLocalD1StateDirectory())
}

export async function runLocalD1Sql(sql: string): Promise<void> {
  const { executeSql } = (await import(pathToFileURL(initScript).href)) as {
    executeSql: (sql: string, persistTo?: string) => unknown[]
  }
  executeSql(sql, getLocalD1StateDirectory())
}

export async function clearAccounts(): Promise<void> {
  await runLocalD1Sql('DELETE FROM "session"')
  await runLocalD1Sql('DELETE FROM "account"')
  await runLocalD1Sql('DELETE FROM "user"')
}
