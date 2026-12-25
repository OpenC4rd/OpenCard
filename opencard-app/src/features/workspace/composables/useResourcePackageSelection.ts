import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { ProjectWorkspaceStateRead } from '../../app-state/model/workspaceState'
import { useAppSettingsStore } from '../../settings/store/appSettingsStore'
import type {
  OcNode,
  OcNodeAction,
  OcNodeActionEvent,
  OcNodeCollection,
  OcNodeExpansionEvent,
} from '../../../shared/ui/node/node.types'
import { resolveEntryIcon } from '../model/fileTypes'
import { useProjectStore } from '../store/projectStore'

type PackageCandidate = {
  id: string
  label: string
  detail?: string
}

/** A remembered build with no selection at all still counts as remembered, so it must not fall back to "all". */
function restoreSelection(available: readonly string[], cached: readonly string[] | undefined): Set<string> {
  if (!cached) return new Set(available)
  const next = new Set(available)
  for (const key of next) {
    if (!cached.includes(key)) next.delete(key)
  }
  return next
}

/** 制作包界面左侧的内容树：有哪些候选、选了哪些、展开了哪些。 */
export function useResourcePackageSelection(props: { projectRootPath: string, entries: readonly string[] }) {
  const { t } = useI18n()
  const projectStore = useProjectStore()
  const appSettingsStore = useAppSettingsStore()
  const selectedFamilyKeys = ref<Set<string>>(new Set())
  const selectedCompositionKeys = ref<Set<string>>(new Set())
  const selectedIconSeriesKeys = ref<Set<string>>(new Set())
  const selectedOtherPaths = ref<Set<string>>(new Set())

  function projectRelativePath(path: string): string | null {
    const normalized = path.replace(/\\/g, '/').replace(/\/+$/g, '')
    const root = props.projectRootPath.replace(/\\/g, '/').replace(/\/+$/g, '')
    if (!root) return null
    const absolute = normalized.startsWith('/') || /^[a-z]:\//i.test(normalized)
    const relative = absolute
      ? normalized.toLocaleLowerCase().startsWith(`${root.toLocaleLowerCase()}/`)
        ? normalized.slice(root.length + 1)
        : ''
      : normalized
    const segments = relative.split('/')
    return relative && !/^[a-z]:/i.test(relative)
      && segments.every(segment => segment && segment !== '.' && segment !== '..')
      ? relative
      : null
  }

  const otherCandidates = computed<readonly PackageCandidate[]>(() => [
    ...props.entries.map(projectRelativePath)
      .filter((relative): relative is string => Boolean(relative))
      .filter(relative => {
        const lower = relative.toLocaleLowerCase()
        const hasHiddenPart = relative.split('/').some(part => part.startsWith('.') && part.length > 1)
        return !lower.startsWith('.git/') && lower !== '.git'
          && !lower.startsWith('.opencard/')
          && (!(appSettingsStore.settings.value.workspace?.hideDotFiles ?? true) || !hasHiddenPart)
      })
      .map(relative => ({ id: `file:${relative}`, label: relative.split('/').pop() ?? relative, detail: relative })),
  ])
  const expandedKeys = computed(() => [...expandedKeySet.value])
  const expandedKeySet = ref<Set<string>>(new Set())
  const selectedCount = computed(() => selectedFamilyKeys.value.size
    + selectedCompositionKeys.value.size + selectedIconSeriesKeys.value.size
    + selectedOtherPaths.value.size)

  const treeData = computed<OcNodeCollection>(() => {
    const items = new Map<string, OcNode>()
    const children = new Map<string, string[]>()
    const rootKeys: string[] = []
    const selectAction: OcNodeAction = { key: 'select', title: t('resourcePackage.select'), icon: 'mdiCheckboxBlankOutline' }
    const deselectAction: OcNodeAction = { key: 'deselect', title: t('resourcePackage.deselect'), icon: 'mdiCheckboxMarkedOutline' }
    const toggleSelection = (selected: boolean): readonly OcNodeAction[] => [selected ? deselectAction : selectAction]
    const addChild = (parentKey: string, childKey: string): void => {
      const existing = children.get(parentKey) ?? []
      if (!existing.includes(childKey)) children.set(parentKey, [...existing, childKey])
    }
    const families = projectStore.projectFontFamilies.value
    const compositions = projectStore.projectFontCompositions.value
    {
      const categoryKey = 'category:fonts'
      const familyGroupKey = 'font-group:families'
      const compositionGroupKey = 'font-group:compositions'
      rootKeys.push(categoryKey)
      items.set(categoryKey, {
        label: t('resourcePackage.fonts'), visual: { type: 'icon', icon: 'mdiFormatFont', iconTone: 'file-config' },
      })
      items.set(familyGroupKey, {
        label: t('resourcePackage.projectFonts'), visual: { type: 'icon', icon: 'mdiFormatFont' },
      })
      items.set(compositionGroupKey, {
        label: t('resourcePackage.fontCompositions'), visual: { type: 'icon', icon: 'mdiLayersOutline' },
      })
      children.set(categoryKey, [familyGroupKey, compositionGroupKey])
      children.set(familyGroupKey, families.map(family => {
        const key = `font-family:${family.key}`
        const selected = selectedFamilyKeys.value.has(family.key)
        items.set(key, {
          label: family.name, tail: [family.key, ...toggleSelection(selected)],
          visual: { type: 'icon', icon: 'mdiFormatFont', iconTone: selected ? 'active' : 'muted' },
          contextActions: toggleSelection(selected),
        })
        return key
      }))
      children.set(compositionGroupKey, compositions.map(composition => {
        const key = `font-composition:${composition.key}`
        const selected = selectedCompositionKeys.value.has(composition.key)
        items.set(key, {
          label: composition.name, tail: [composition.key, ...toggleSelection(selected)],
          visual: { type: 'icon', icon: 'mdiLayersOutline', iconTone: selected ? 'active' : 'muted' },
          contextActions: toggleSelection(selected),
        })
        return key
      }))
    }
    const iconSeries = projectStore.projectIconSeries.value
    if (iconSeries.length > 0) {
      const categoryKey = 'category:icons'
      rootKeys.push(categoryKey)
      items.set(categoryKey, {
        label: t('resourcePackage.icons'), visual: { type: 'icon', icon: 'mdiStickerEmoji', iconTone: 'file-config' },
      })
      children.set(categoryKey, iconSeries.map(series => {
        const key = `icon-series:${series.key}`
        const selected = selectedIconSeriesKeys.value.has(series.key)
        items.set(key, {
          label: series.name, tail: [series.key, ...toggleSelection(selected)],
          visual: { type: 'icon', icon: 'mdiStickerEmoji', iconTone: selected ? 'active' : 'muted' },
          contextActions: toggleSelection(selected),
        })
        return key
      }))
    }
    {
      const categoryKey = 'category:other-files'
      rootKeys.push(categoryKey)
      items.set(categoryKey, {
        label: t('resourcePackage.otherFiles'), visual: { type: 'icon', icon: 'mdiFileOutline', iconTone: 'file-config' },
      })
      for (const entry of otherCandidates.value) {
        const segments = (entry.detail ?? entry.label).split('/')
        let parentKey = categoryKey
        let folderPath = ''
        for (const segment of segments.slice(0, -1)) {
          folderPath = folderPath ? `${folderPath}/${segment}` : segment
          const folderKey = `folder:other-files:${folderPath}`
          if (!items.has(folderKey)) {
            const { icon } = resolveEntryIcon(folderPath, true)
            items.set(folderKey, { label: segment, visual: { type: 'icon', icon, iconTone: 'muted' } })
          }
          addChild(parentKey, folderKey)
          parentKey = folderKey
        }
        const selected = selectedOtherPaths.value.has(entry.detail ?? '')
        const fileType = resolveEntryIcon(entry.detail ?? entry.label, false, false, props.projectRootPath)
        items.set(entry.id, {
          label: segments[segments.length - 1] ?? entry.label,
          visual: { type: 'icon', icon: fileType.icon, iconTone: selected ? 'active' : fileType.tone },
          tail: toggleSelection(selected), contextActions: toggleSelection(selected),
        })
        addChild(parentKey, entry.id)
      }
    }
    return { rootKeys, items, children }
  })

  function restore(cached: ProjectWorkspaceStateRead['packageBuilder']): void {
    selectedFamilyKeys.value = restoreSelection(
      projectStore.projectFontFamilies.value.map(family => family.key),
      cached?.fontFamilyKeys,
    )
    selectedCompositionKeys.value = restoreSelection(
      projectStore.projectFontCompositions.value.map(composition => composition.key),
      cached?.fontCompositionKeys,
    )
    selectedIconSeriesKeys.value = restoreSelection(
      projectStore.projectIconSeries.value.map(series => series.key),
      cached?.iconSeriesKeys,
    )
    selectedOtherPaths.value = restoreSelection(
      otherCandidates.value.map(candidate => candidate.detail ?? candidate.label),
      cached?.otherPaths ?? cached?.imagePaths,
    )
    expandedKeySet.value = new Set([
      'category:fonts', 'font-group:families', 'font-group:compositions', 'category:icons', 'category:other-files',
      ...otherCandidates.value.flatMap(candidate => {
        const segments = (candidate.detail ?? candidate.label).split('/')
        return segments.slice(0, -1).map((_, index) => `folder:other-files:${segments.slice(0, index + 1).join('/')}`)
      }),
    ])
  }

  function handleTreeExpansionChange(event: OcNodeExpansionEvent): void {
    const next = new Set(expandedKeySet.value)
    if (event.expanded) next.add(event.key)
    else next.delete(event.key)
    expandedKeySet.value = next
  }
  function handleTreeAction(event: OcNodeActionEvent): void {
    const selected = event.actionKey === 'select'
    if (!selected && event.actionKey !== 'deselect') return
    if (event.key.startsWith('font-family:')) {
      const familyKey = event.key.slice('font-family:'.length)
      const nextFamilies = new Set(selectedFamilyKeys.value)
      if (selected) nextFamilies.add(familyKey)
      else nextFamilies.delete(familyKey)
      selectedFamilyKeys.value = nextFamilies
      return
    }
    if (event.key.startsWith('font-composition:')) {
      const compositionKey = event.key.slice('font-composition:'.length)
      const nextCompositions = new Set(selectedCompositionKeys.value)
      if (selected) nextCompositions.add(compositionKey)
      else nextCompositions.delete(compositionKey)
      selectedCompositionKeys.value = nextCompositions
      return
    }
    if (event.key.startsWith('icon-series:')) {
      const seriesKey = event.key.slice('icon-series:'.length)
      const nextSeries = new Set(selectedIconSeriesKeys.value)
      if (selected) nextSeries.add(seriesKey)
      else nextSeries.delete(seriesKey)
      selectedIconSeriesKeys.value = nextSeries
      return
    }
    if (event.key.startsWith('file:')) {
      const path = event.key.slice('file:'.length)
      const next = new Set(selectedOtherPaths.value)
      if (selected) next.add(path)
      else next.delete(path)
      selectedOtherPaths.value = next
      return
    }
  }

  return {
    selectedFamilyKeys, selectedCompositionKeys, selectedIconSeriesKeys, selectedOtherPaths, selectedCount,
    treeData, expandedKeys, restore, handleTreeExpansionChange, handleTreeAction,
  }
}
