/** 自己开的那台主机：照项目里的牌桌开局、改过以后重新开局、物体文件变了就换上新的样子。同一时间只有一台。 */
import { shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { readOcstate, type OcstateFile } from '../../../entities/ocstate/ocstate'
import { describeError } from '../../../shared/model/error'
import { getPathBasename } from '../../../shared/model/filePath'
import { taskScheduler } from '../../../utils/taskScheduler'
import { notifyError } from '../../notifications/titlebarNotices'
import { emptyTableText } from '../../ocstate/ocstateTree'
import { readHostedTable, touchesAny, type HostedTable } from '../../table/hostedTable'
import { shareTableHost, startTableHost, stopTableHost, updateTableHost } from '../../table/tableHost'
import { projectChangePaths } from '../../workspace/model/projectFileChange'
import { useProjectStore } from '../../workspace/store/projectStore'

/** 重新导出会连着写很多文件，等它安静下来再换。 */
const OBJECTS_DELAY_MS = 300
const OBJECTS_KEY = 'hosted-table-objects'
const RECORD_DIRECTORY = 'records'

export interface HostedGame extends HostedTable {
  path: string
  name: string
  /** 开局用的那份文件；物体变了照它再算一遍，不会带进编辑器里还没开局的改动。 */
  file: OcstateFile
  base: string
  code: string
  hostKey: string
  /** 开放了局域网；同时给出别人能用的地址。 */
  lan: boolean
  addresses: readonly string[]
}

export const tableName = (path: string): string => getPathBasename(path).replace(/\.ocstate$/i, '')

export function useHostedTable() {
  const { t } = useI18n()
  const project = useProjectStore()
  const game = shallowRef<HostedGame | null>(null)
  /** 每次开、关都加一；慢的那一步回来时对不上，就是已经不要了。 */
  let turn = 0
  let running = false
  /** 变了、还没换上去的物体文件。 */
  const changed = new Set<string>()

  const fail = (key: string, error: unknown): null => {
    notifyError(t(key, { message: describeError(error) }))
    return null
  }

  /** 内容读不懂时提示并返回 null。 */
  async function read(path: string, content: string): Promise<(HostedTable & { file: OcstateFile }) | null> {
    const parsed = readOcstate(content)
    if (!parsed.ok) {
      notifyError(emptyTableText(parsed, t))
      return null
    }
    try {
      return { file: parsed.file, ...await readHostedTable(path, parsed.file, project) }
    } catch (error) {
      return fail('tablePlay.startFailed', error)
    }
  }

  function stop(): void {
    turn += 1
    taskScheduler.cancel(OBJECTS_KEY)
    changed.clear()
    game.value = null
    if (!running) return
    running = false
    void stopTableHost().catch(error => fail('tablePlay.stopFailed', error))
  }

  /** 开一台新的，旧的由主机自己关掉。 */
  async function start(path: string, content: string): Promise<HostedGame | null> {
    const mine = turn += 1
    const recordFolder = `${project.projectPath.value}/${RECORD_DIRECTORY}`
    const table = await read(path, content)
    if (!table || mine !== turn) return null
    running = true
    try {
      const { port, code, hostKey } = await startTableHost({ name: tableName(path), state: table.state, recordFolder })
      if (mine !== turn) return null
      return game.value = {
        ...table, path, name: tableName(path), base: `http://127.0.0.1:${port}`, code, hostKey, lan: false, addresses: [],
      }
    } catch (error) {
      return mine === turn ? fail('tablePlay.startFailed', error) : null
    }
  }

  /** 换内容的事一件件来：重新开局和换物体叠在一起时，旧的那份会盖掉新的。 */
  let last: Promise<unknown> = Promise.resolve()
  function inOrder<T>(work: () => Promise<T>): Promise<T> {
    const result = last.then(work)
    last = result.catch(() => undefined)
    return result
  }

  /** 照新的内容重新开局；和现在用的一样就不动，返回 true。 */
  async function renewNow(content: string, mine: number): Promise<boolean> {
    if (mine !== turn) return false
    const table = game.value && await read(game.value.path, content)
    if (!table || mine !== turn) return false
    if (JSON.stringify(table.state) === JSON.stringify(game.value!.state)) return true
    await send(table, true)
    return false
  }

  async function send(table: HostedTable & { file: OcstateFile }, restart: boolean): Promise<void> {
    const mine = turn
    try {
      await updateTableHost({ state: table.state, restart })
      if (mine === turn) game.value = { ...game.value!, ...table }
    } catch (error) {
      if (mine === turn) fail('tablePlay.updateFailed', error)
    }
  }

  // ---- 物体文件变了 ----
  async function refreshObjects(): Promise<void> {
    const mine = turn
    if (!game.value) return
    const { path, file } = game.value
    const paths = [...changed]
    changed.clear()
    const table = { file, ...await readHostedTable(path, file, project) }
    if (mine !== turn || game.value.file !== file) return
    // 图片重新导出后路径不变，只看定义会漏掉
    const repainted = paths.some(item => touchesAny(item, table.images))
    if (repainted || JSON.stringify(table.state) !== JSON.stringify(game.value.state)) await send(table, false)
  }
  watch(project.fileChanges, (changes) => {
    if (!game.value) return
    for (const path of projectChangePaths(changes)) if (touchesAny(path, game.value.sources)) changed.add(path)
    if (changed.size) taskScheduler.schedule(OBJECTS_KEY, OBJECTS_DELAY_MS, () => inOrder(refreshObjects))
  })

  async function share(lan: boolean): Promise<void> {
    const mine = turn
    try {
      const { addresses } = await shareTableHost(lan)
      if (mine !== turn) return
      game.value = { ...game.value!, lan, addresses }
      if (lan && !addresses.length) notifyError(t('tablePlay.noAddress'))
    } catch (error) {
      if (mine === turn) fail('tablePlay.shareFailed', error)
    }
  }

  const renew = (content: string): Promise<boolean> => {
    const mine = turn
    return inOrder(() => renewNow(content, mine))
  }
  return { game, start, stop, renew, share }
}
