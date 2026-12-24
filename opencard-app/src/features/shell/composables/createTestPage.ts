/**
 * 测试空间：打开项目里的一张牌桌，就在本机启动主机再连上去；也可以用邀请地址加入别人的，那时不需要项目。
 * 连接放在这里而不是组件里，切换空间不断线。换牌桌、关项目、离开时才停掉主机或断开。
 */
import { computed, onUnmounted, ref, shallowRef, watch, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { ObjectFile } from '../../ocstate/useObjectFiles'
import type { ObjectSources } from '../../ocstate/useObjectSources'
import { useAppStateStore } from '../../app-state/store/appStateStore'
import type { EditorSession } from '../../editor-runtime/session/editorSession'
import { notifyAppError, notifySuccess, notifyWarning } from '../../notifications/titlebarNotices'
import { getPathDirectory, normalizePath } from '../../../shared/model/filePath'
import type { OcActionDefinition } from '../../../shared/ui/action/action.types'
import type { OcNode, OcNodeSelectionEvent } from '../../../shared/ui/node/node.types'
import TableJoinDialog from '../../table/TableJoinDialog.vue'
import { createTableClient, type TableClient, type TableOutcome } from '../../table/tableClient'
import { fetchTableName, inviteUrl, type TableInvite } from '../../table/tableProtocol'
import { projectChangePaths } from '../../workspace/model/projectFileChange'
import { useProjectStore } from '../../workspace/store/projectStore'
import TestPageContent from '../components/TestPageContent.vue'
import { requestConfirmation } from '../services/appConfirmation'
import type { ShellList } from '../shell.types'
import type { SpacePage } from '../spacePage'
import { REDO_ACTION_KEY, UNDO_ACTION_KEY, historyMenu } from './historyMenu'
import { tableName, useHostedTable } from './useHostedTable'
import { useShellNavigation } from './useShellNavigation'
import { useWorkbenchKeyboardShortcuts } from './useWorkbenchKeyboardShortcuts'

const RESTART_ACTION_KEY = 'playtest.restart'
const RECORD_ACTION_KEY = 'playtest.record'
const SHARE_ACTION_KEY = 'playtest.share'
const LEAVE_ACTION_KEY = 'playtest.leave'
const JOIN_ACTION_KEY = 'playtest.join'
const NO_OBJECTS: ReadonlyMap<string, ObjectFile> = new Map()

export function createTestPage(options: {
  /** 工作台打开着的编辑器：牌桌正开着时，照编辑器里的样子开局，不管有没有保存。 */
  sessions: Readonly<Ref<readonly EditorSession[]>>
  objectSources: ObjectSources
  exportBusy: Readonly<Ref<boolean>>
}) {
  const { t } = useI18n()
  const project = useProjectStore()
  const appState = useAppStateStore()
  const navigation = useShellNavigation()
  /** 项目里的牌桌，从项目根算起的路径。 */
  const tables = shallowRef<readonly string[]>([])
  const hosted = useHostedTable()
  const client = shallowRef<TableClient | null>(null)
  /** 正在为这张牌桌启动主机。 */
  const starting = ref<string | null>(null)
  /** 每次离开加一；慢的那一步回来时对不上，就是又点了别的。 */
  let attempt = 0
  /** 别人的牌桌叫什么，加入以后才问得到。 */
  const joinedName = ref('')
  const joining = ref(false)

  /** 还连着，或者断了正在重连。 */
  const isPlaying = computed(() => ['connecting', 'online', 'offline'].includes(client.value?.status.value ?? ''))
  const canControl = computed(() => Boolean(hosted.game.value) && client.value?.status.value === 'online')
  const recording = computed(() => client.value?.recording.value ?? { on: false })

  // ---- 开、关、加入 ----
  function leave(): void {
    attempt += 1
    starting.value = null
    // 先断自己的，免得又收到一次“房主关闭了”
    client.value?.leave()
    client.value = null
    joinedName.value = ''
    hosted.stop()
  }

  /** 动过或者有别人在时先问一声；没什么可丢的直接放行。 */
  async function confirmLeave(): Promise<boolean> {
    const current = client.value
    if (!current || !isPlaying.value) return true
    const others = current.players.value.some(({ id, online }) => online && id !== current.you.value)
    if (!others && !current.touched.value) return true
    const kind = !hosted.game.value ? 'joined' : others ? 'others' : 'own'
    return requestConfirmation({
      title: t('tablePlay.leaveTitle'), message: t(`tablePlay.leaveMessage.${kind}`), confirmLabel: t('tablePlay.leave'),
    })
  }

  function connect(invite: TableInvite, name: string, hostKey?: string): void {
    client.value = createTableClient({
      ...invite, name, hostKey,
      onRejected: (error, involved) => notifyWarning(t(`ocstateEditor.errors.${error}`, { name: involved })),
    })
  }

  async function join(invite: TableInvite, name: string): Promise<void> {
    appState.rememberNickname(name)
    joining.value = false
    if (!await confirmLeave()) return
    leave()
    connect(invite, name)
    const joined = client.value
    const found = await fetchTableName(invite.base)
    if (client.value === joined) joinedName.value = found
  }

  /** 开局的内容；读不出来时提示并返回 null。 */
  async function readOpening(path: string): Promise<string | null> {
    try {
      const open = options.sessions.value.find(({ state }) => state.path && normalizePath(state.path) === path)
      return open?.state.draftContent ?? await project.readFile(path)
    } catch (error) {
      notifyAppError('OC-E2003', { path, error })
      return null
    }
  }

  /** 打开一张牌桌。已经在玩它时接着玩；`latest`（从编辑器过来，就是想试改动）时改过就重新开局。 */
  async function play(target: string, latest = false): Promise<void> {
    const path = normalizePath(project.resolveProjectPath(target))
    if (starting.value === path) return
    if (hosted.game.value?.path === path && isPlaying.value) {
      const content = latest ? await readOpening(path) : null
      if (content !== null) await hosted.renew(content)
      return
    }
    if (!await confirmLeave()) return
    leave()
    starting.value = path
    const mine = attempt
    const content = await readOpening(path)
    // 读的时候可能已经关了项目，或者又点了别的
    if (mine !== attempt) return
    const game = content === null ? null : await hosted.start(path, content)
    if (mine !== attempt) return
    starting.value = null
    if (game) connect(game, appState.state.value.nickname || t('tablePlay.host'), game.hostKey)
  }

  /** 文件改过就照新的开局，没改就让主机摆回原样；两种都能撤销。 */
  async function restart(): Promise<void> {
    const current = client.value
    const content = hosted.game.value && await readOpening(hosted.game.value.path)
    if (content && await hosted.renew(content) && client.value === current) current?.control('restart')
  }

  async function onAction(key: string): Promise<void> {
    if (key === JOIN_ACTION_KEY) joining.value = true
    else if (key === LEAVE_ACTION_KEY) { if (await confirmLeave()) leave() }
    else if (!canControl.value) return
    else if (key === UNDO_ACTION_KEY) client.value!.control('undo')
    else if (key === REDO_ACTION_KEY) client.value!.control('redo')
    else if (key === RESTART_ACTION_KEY) await restart()
    else if (key === RECORD_ACTION_KEY) {
      stopsRecording = recording.value.on
      client.value!.control(stopsRecording ? 'record-stop' : 'record-start')
    }
    else if (key === SHARE_ACTION_KEY) await hosted.share(!hosted.game.value!.lan)
  }

  // ---- 提示 ----
  // 牌背朝上洗完、掷出同一面，桌上都看不出变化，所有人都要说一声
  function announce({ kind, by, mine, ops }: TableOutcome): void {
    const who = mine || !by ? '' : 'By'
    const faces = ops.flatMap(op => (op.type === 'face' ? [op.face] : [])).join(', ')
    const icon = kind === 'shuffle' ? 'mdiShuffleVariant' : 'mdiDiceMultipleOutline'
    const key = kind === 'shuffle' ? 'shuffled' : 'rolled'
    notifySuccess(t(`tablePlay.${key}${who}`, { count: ops.length, faces, name: by?.name ?? '' }), icon)
  }
  let stopsRecording = false
  // 两条消息可能紧挨着到，等到下一次刷新只会剩最后一条
  watch(() => client.value?.outcome.value, outcome => { if (outcome) announce(outcome) }, { flush: 'sync' })
  watch(() => client.value?.recording.value, (now, before) => {
    if (!hosted.game.value || !before?.on || !now || now.on) return
    // 不是自己要停的，就是主机写不进磁盘了
    if (stopsRecording) notifySuccess(t('tablePlay.recorded', { name: before.name ?? '' }), 'mdiRecordCircleOutline')
    else notifyWarning(t('ocstateEditor.errors.record-failed'))
  }, { flush: 'sync' })

  // ---- 项目里的牌桌 ----
  let scan: AbortController | undefined
  async function refreshTables(): Promise<void> {
    scan?.abort()
    const { signal } = scan = new AbortController()
    try {
      const entries = await project.scanProjectEntries(signal)
      if (signal.aborted) return
      tables.value = entries.filter(({ isFile, name }) => isFile && /\.ocstate$/i.test(name))
        .map(({ name }) => normalizePath(name)).sort()
    } catch (error) {
      if (!signal.aborted) notifyAppError('OC-E2003', { path: project.projectPath.value, error })
    }
  }

  // 自己开的牌桌跟着项目走；加入的是别人的，和项目无关，接着玩
  watch(project.projectPath, () => {
    scan?.abort()
    tables.value = []
    if (hosted.game.value || starting.value) leave()
  }, { flush: 'sync' })
  watch([navigation.isTest, project.projectPath], ([active, path]) => { if (active && path) void refreshTables() }, { immediate: true })
  watch(project.fileChanges, (changes) => {
    if (!navigation.isTest.value || !project.projectPath.value) return
    // 对局记录边玩边写，和牌桌列表无关
    const relevant = changes.filter(({ kind }) => kind !== 'content')
    if (projectChangePaths(relevant).some(path => !/\.ocrecord(\/|$)/i.test(path))) void refreshTables()
  })
  onUnmounted(() => {
    scan?.abort()
    leave()
  })

  const { handle: handleKeydown } = useWorkbenchKeyboardShortcuts({
    saveKey: 's', undoKey: 'z', redoKey: 'y', canUndo: canControl, canRedo: canControl,
    hasVisibleEditor: isPlaying, isDiffMode: ref(false),
    save: async () => {}, undo: () => onAction(UNDO_ACTION_KEY), redo: () => onAction(REDO_ACTION_KEY),
  })
  const objectSources: ObjectSources = {
    ...options.objectSources,
    open: async (source) => {
      await options.objectSources.open(source)
      navigation.showPrimarySpace('workbench')
    },
  }

  const currentPath = computed(() => starting.value ?? hosted.game.value?.path)
  const title = computed(() => (currentPath.value ? tableName(currentPath.value) : joinedName.value))
  const tableList = computed((): ShellList => ({
    key: 'playtest-tables',
    title: t('ocstateEditor.play.tables'),
    placeholder: t('ocstateEditor.play.noTables'),
    actions: [],
    content: {
      type: 'tree',
      data: {
        rootKeys: tables.value,
        items: new Map(tables.value.map((path): [string, OcNode] => [path, {
          label: tableName(path), tail: getPathDirectory(path), visual: { type: 'icon', icon: 'mdiViewDashboard' },
        }])),
        children: new Map(),
      },
      selectedKeys: tables.value.filter(path => normalizePath(project.resolveProjectPath(path)) === currentPath.value),
      role: 'tree',
      selectionMode: 'single',
      onSelectionChange: ({ selectedKeys: [path] }: OcNodeSelectionEvent) => { if (path) void play(path) },
    },
  }))
  /** 主机不告诉我们还有没有能撤销的，没有时它会回一声。 */
  const hostActions = computed((): OcActionDefinition[] => {
    const disabled = !canControl.value
    const { on } = recording.value
    const lan = Boolean(hosted.game.value?.lan)
    return [
      { key: UNDO_ACTION_KEY, icon: 'mdiUndoVariant', title: t('app.menu.undo'), disabled },
      { key: REDO_ACTION_KEY, icon: 'mdiRedoVariant', title: t('app.menu.redo'), disabled },
      { key: RESTART_ACTION_KEY, icon: 'mdiRestart', title: t('ocstateEditor.play.restart'), disabled },
      {
        key: RECORD_ACTION_KEY, icon: 'mdiRecordCircleOutline', disabled, active: on, ...(on && { iconTone: 'danger' as const }),
        title: t(on ? 'tablePlay.recordStop' : 'tablePlay.recordStart'),
      },
      { key: SHARE_ACTION_KEY, icon: 'mdiLan', disabled, active: lan, title: t(lan ? 'tablePlay.unshare' : 'tablePlay.share') },
    ]
  })

  const page: SpacePage = {
    key: 'test',
    navigation: { key: 'test', icon: 'mdiCheckerboard', labelKey: 'app.shell.space.test' },
    content: TestPageContent,
    contentProps: computed(() => {
      const game = hosted.game.value
      return {
        client: client.value, starting: Boolean(starting.value), name: title.value,
        objects: game?.objects ?? NO_OBJECTS, objectSources, exportBusy: options.exportBusy.value,
        invites: (game?.addresses ?? []).map(address => inviteUrl({
          base: `http://${address}:${new URL(game!.base).port}`, code: game!.code,
        })),
        emptyText: t(!project.projectPath.value ? 'tablePlay.emptyNoProject'
          : tables.value.length ? 'tablePlay.empty' : 'ocstateEditor.play.noTables'),
        onJoin: () => { joining.value = true },
      }
    }),
    sidebar: computed(() => [{
      key: 'test',
      title: t('app.shell.space.test'),
      icon: 'mdiCheckerboard',
      headButtons: [{ key: JOIN_ACTION_KEY, icon: 'mdiAccountGroupOutline', title: t('tablePlay.join') }],
      lists: project.projectPath.value ? [tableList.value] : [],
      onAction,
    }]),
    header: computed(() => ({
      title: title.value || t('app.shell.space.test'),
      titleLoading: false,
      icon: 'mdiCheckerboard',
      ...(recording.value.on && isPlaying.value && { subtitle: t('tablePlay.recording'), iconTone: 'danger' as const }),
      actions: client.value ? [
        ...(hosted.game.value ? hostActions.value : []),
        { key: LEAVE_ACTION_KEY, icon: 'mdiExitToApp', title: t('tablePlay.leave') },
      ] : [],
      onAction,
    })),
    menuContribution: computed(() => ({
      edit: { actions: historyMenu(t, { canUndo: canControl.value, canRedo: canControl.value }), onAction },
    })),
    handleKeydown,
    overlays: TableJoinDialog,
    overlayProps: computed(() => ({
      open: joining.value, name: appState.state.value.nickname, onClose: () => { joining.value = false }, onJoin: join,
    })),
  }
  return {
    page,
    /** 从编辑器过来试玩这张牌桌。 */
    start(path: string): void {
      navigation.showPrimarySpace('test')
      void play(path, true)
    },
    /** 关掉项目或应用会停掉自己开的牌桌，先问一声；加入的别人的牌桌不受影响。 */
    confirmProjectClose: async (): Promise<boolean> => !hosted.game.value || await confirmLeave(),
  }
}
