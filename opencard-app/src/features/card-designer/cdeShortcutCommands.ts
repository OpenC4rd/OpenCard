/** 卡牌编辑器的快捷键命令表：每个快捷键在什么条件下可用、按下后做什么。 */
import type { CdeShortcutCommand } from './useCdeShortcuts'

type SelectionQuickAction = 'fill-parent' | 'center' | 'inset' | 'outset' | 'fill-cross-axis' | 'center-cross-axis'

export type CdeShortcutContext = {
  /** 设计视图（不是数据表）。 */
  isDesign: () => boolean
  /** 版本对比视图。 */
  isDiff: () => boolean
  hasRenderableFace: () => boolean
  hasActiveFace: () => boolean
  selectedLocationType: () => 'simple-container-location' | 'flow-container-location' | null
  /** 当前选中的块（单个），快捷操作、重命名和复制一份都针对它。 */
  hasSelectedBlock: () => boolean
  selectedBlockKeys: () => readonly string[]
  selectedCardKeys: () => readonly string[]
  canMutateSelectedInstance: () => boolean
  runSelectionQuickAction: (action: SelectionQuickAction) => void
  beginInstanceRename: (key: string) => void
  beginBlockRename: (key: string) => void
  instanceAction: (action: 'duplicate-instance' | 'delete-instance') => void
  copySelectedBlocks: () => Promise<void>
  pasteClipboardBlocks: () => Promise<void>
  rootAction: (action: 'duplicate-selected' | 'delete-selected' | 'bring-forward-selected' | 'send-backward-selected') => void
  fitViewport: () => void
  zoomViewportIn: () => void
  zoomViewportOut: () => void
  setDiffDividerPreset: (position: 0 | 0.5 | 1) => void
  toggleAlignmentSnapping: () => void
  toggleActiveFace: () => void
  toggleDiffViewMode: () => void
}

export function createCdeShortcutCommands(context: CdeShortcutContext): readonly CdeShortcutCommand[] {
  const design = () => context.isDesign()
  const designFace = () => context.isDesign() && context.hasRenderableFace()
  const diffFace = () => context.isDiff() && context.hasRenderableFace()
  const hasBlocks = () => context.selectedBlockKeys().length > 0
  const quickActions = (actions: readonly SelectionQuickAction[], locationType: 'simple-container-location' | 'flow-container-location') =>
    actions.map(action => ({
      key: `selection.${action}` as const,
      scopes: ['canvas', 'structure-tree'] as const,
      canRun: () => design() && context.selectedLocationType() === locationType && context.hasSelectedBlock(),
      run: () => context.runSelectionQuickAction(action),
    }))
  const blockScopes = ['canvas', 'structure-tree'] as const
  return [
    ...quickActions(['fill-parent', 'center', 'inset', 'outset'], 'simple-container-location'),
    ...quickActions(['fill-cross-axis', 'center-cross-axis'], 'flow-container-location'),
    {
      key: 'instance.rename',
      scopes: ['instance-tree'],
      canRun: context.canMutateSelectedInstance,
      run: () => {
        const key = context.selectedCardKeys()[0]
        if (key) context.beginInstanceRename(key)
      },
    },
    {
      key: 'instance.duplicate',
      scopes: ['instance-tree'],
      canRun: context.canMutateSelectedInstance,
      run: () => context.instanceAction('duplicate-instance'),
    },
    {
      key: 'instance.delete',
      scopes: ['instance-tree'],
      canRun: context.canMutateSelectedInstance,
      run: () => context.instanceAction('delete-instance'),
    },
    {
      key: 'block.rename',
      scopes: blockScopes,
      canRun: () => design() && context.hasSelectedBlock(),
      run: () => {
        const key = context.selectedBlockKeys()[0]
        if (key) context.beginBlockRename(key)
      },
    },
    { key: 'block.copy', scopes: blockScopes, canRun: () => design() && hasBlocks(), run: context.copySelectedBlocks },
    { key: 'block.paste', scopes: blockScopes, canRun: () => design() && context.hasActiveFace(), run: context.pasteClipboardBlocks },
    {
      key: 'block.duplicate',
      scopes: blockScopes,
      canRun: () => design() && context.hasSelectedBlock(),
      run: () => context.rootAction('duplicate-selected'),
    },
    { key: 'block.delete', scopes: blockScopes, canRun: () => design() && hasBlocks(), run: () => context.rootAction('delete-selected') },
    ...(['bring-forward', 'send-backward'] as const).map(action => ({
      key: `block.${action}` as const,
      scopes: blockScopes,
      canRun: () => design() && context.selectedLocationType() === 'simple-container-location' && context.hasSelectedBlock(),
      run: () => context.rootAction(`${action}-selected`),
    })),
    { key: 'viewport.fit', canRun: designFace, run: context.fitViewport },
    { key: 'viewport.zoom-in', canRun: designFace, run: context.zoomViewportIn },
    { key: 'viewport.zoom-out', canRun: designFace, run: context.zoomViewportOut },
    { key: 'view.diff-divider-left', scopes: ['canvas'], canRun: diffFace, run: () => context.setDiffDividerPreset(0) },
    { key: 'view.diff-divider-center', scopes: ['canvas'], canRun: diffFace, run: () => context.setDiffDividerPreset(0.5) },
    { key: 'view.diff-divider-right', scopes: ['canvas'], canRun: diffFace, run: () => context.setDiffDividerPreset(1) },
    { key: 'view.toggle-snapping', scopes: ['canvas'], canRun: designFace, run: context.toggleAlignmentSnapping },
    { key: 'view.switch-face', scopes: ['canvas'], canRun: designFace, run: context.toggleActiveFace },
    { key: 'view.toggle-diff-mode', scopes: ['canvas'], canRun: diffFace, run: context.toggleDiffViewMode },
  ]
}
