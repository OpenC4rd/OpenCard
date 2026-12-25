/** 物体是从哪张牌导出来的：导出以后牌又改过的要提醒，可以重新导出，也可以跳回去改牌。 */
import { computed, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { OcobjectSource } from '../../entities/ocstate/ocobject'
import type { OcActionDefinition } from '../../shared/ui/action/action.types'
import { taskScheduler } from '../../utils/taskScheduler'
import type { EditorProps } from '../editor-runtime/editorProtocol'
import { projectChangePaths } from '../workspace/model/projectFileChange'
import { useProjectStore } from '../workspace/store/projectStore'
import type { ObjectFile } from './useObjectFiles'

export type SourcedObject = Pick<ObjectFile, 'folder'> & { source: OcobjectSource }

/** 应用提供给牌桌编辑器的能力。 */
export interface ObjectSources {
  /** 来源现在的指纹，按物体文件夹；来源读不出来、或者牌已经不在了的，不在结果里。 */
  fingerprints: (objects: readonly SourcedObject[]) => Promise<ReadonlyMap<string, string>>
  /** 按来源重新导出，写回原来的文件夹。 */
  refresh: (objects: readonly SourcedObject[]) => Promise<void>
  /** 打开来源文档，选中那张牌。 */
  open: (source: Pick<OcobjectSource, 'document' | 'card'>) => Promise<void>
}

export interface OcstateEditorProps extends EditorProps {
  objectSources?: ObjectSources
  /** 正在导出别的东西，这时不能重新导出物体。 */
  exportBusy?: boolean
  /** 用这份牌桌开一局试玩。 */
  playtest?: (path: string) => void
}

export type SourceCommand = 'edit-source' | 'refresh'

const RECHECK_DELAY_MS = 300
let instances = 0

/** `objects` 是项目里的所有物体；资源包里的物体，来源在作者那边，不管。 */
export function useObjectSources(objects: () => readonly ObjectFile[], props: Pick<OcstateEditorProps, 'objectSources' | 'exportBusy'>) {
  const { t } = useI18n()
  const checkKey = `ocstate-sources-${++instances}`
  const current = shallowRef<ReadonlyMap<string, string>>(new Map())
  const checks = shallowRef(0)
  const sourced = computed(() => objects().filter((object): object is ObjectFile & SourcedObject => Boolean(object.source)))

  watch([sourced, checks], async ([list], _previous, onCleanup) => {
    let superseded = false
    onCleanup(() => { superseded = true })
    const next = await props.objectSources?.fingerprints(list)
    if (next && !superseded) current.value = next
  }, { immediate: true })
  // 牌、字典、自定义块都会改变牌的样子；物体自己的文件变了，`objects` 会跟着变；对局记录边玩边写，和牌无关
  watch(useProjectStore().fileChanges, (changes) => {
    if (projectChangePaths(changes).every(path => /\.(oc(object|record)(\/|$)|ocstate$)/i.test(path))) return
    taskScheduler.schedule(checkKey, RECHECK_DELAY_MS, () => { checks.value += 1 })
  })

  const isStale = ({ folder, source }: ObjectFile): boolean =>
    current.value.has(folder) && current.value.get(folder) !== source?.fingerprint
  const isLive = (object: ObjectFile): object is ObjectFile & SourcedObject => current.value.has(object.folder)

  const refreshAction = (title: string): OcActionDefinition => ({ key: 'refresh', icon: 'mdiRefresh', title, disabled: props.exportBusy })

  return {
    isStale,
    staleAction: (object: ObjectFile): OcActionDefinition | null =>
      (isStale(object) ? { ...refreshAction(t('ocstateEditor.sources.stale')), iconTone: 'warning', alwaysVisible: true } : null),
    stale: computed(() => sourced.value.filter(isStale)),
    refresh: (list: readonly SourcedObject[]) => props.objectSources?.refresh(list),
    /** 右键菜单里和来源有关的几项；来源不在了的不列。 */
    menu(list: readonly ObjectFile[]): OcActionDefinition[] {
      const live = list.filter(isLive)
      return [
        ...(live.length === 1 ? [{ key: 'edit-source', icon: 'mdiPencilOutline', title: t('ocstateEditor.sources.edit') } as const] : []),
        ...(live.length ? [refreshAction(t('ocstateEditor.sources.refresh'))] : []),
      ]
    },
    run(command: SourceCommand, list: readonly ObjectFile[]): void {
      const live = list.filter(isLive)
      if (command === 'refresh') void props.objectSources?.refresh(live)
      else if (live[0]) void props.objectSources?.open(live[0].source)
    },
  }
}
