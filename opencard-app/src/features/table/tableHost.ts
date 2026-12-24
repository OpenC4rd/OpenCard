/** 本机主机的四个命令。按提出的先后一个个执行：晚到的“关掉”不能关掉后开的那一台。 */
import { invoke } from '@tauri-apps/api/core'
import type { OcstateDocument } from '../../entities/ocstate/ocstate'

let queue: Promise<unknown> = Promise.resolve()

function run<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  const result = queue.then(() => invoke<T>(command, args))
  queue = result.catch(() => undefined)
  return result
}

export const startTableHost = (args: { name: string; state: OcstateDocument; recordFolder: string }) =>
  run<{ port: number; code: string; hostKey: string }>('start_table_host', args)
/** `restart` 是换成新的开局；否则只把物体换成新的样子。 */
export const updateTableHost = (args: { state: OcstateDocument; restart: boolean }) => run<null>('update_table_host', args)
export const shareTableHost = (lan: boolean) => run<{ addresses: string[] }>('share_table_host', { lan })
export const stopTableHost = () => run<null>('stop_table_host')
