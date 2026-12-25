/** Projects application settings into node, card and row view models. */
import { computed, type ComputedRef, type DeepReadonly, type Ref } from 'vue'
import type { OcNodeCollection } from '../../../shared/ui/node/node.types'
import { CACHE_GIB_BYTES, type AppCacheUsage } from '../../../shared/storage/appCache'
import { card, cardAction, editorPart, fieldItem, meterItem, type SettingsCardViewModel } from './settingsCards'
import type {
  EditorItem,
  PropertyFieldCapabilities,
} from '../../../shared/ui/property-editor/propertyEditor.types'
import type { AppLocaleOption } from '../../../i18n/appLocale'
import { tutorials } from '../../tutorials/tutorials'
import {
  MAX_BASE_FONT_SIZE,
  MIN_BASE_FONT_SIZE,
  type OcEditableThemeColorKey,
  type OcThemeId,
} from '../../../shared/ui/foundation'
import {
  APP_THEME_PRESETS,
  MAX_AUTO_SAVE_INTERVAL_SECONDS,
  MAX_CACHE_LIMIT_GB,
  MAX_CUSTOM_BLOCK_DEPTH,
  MAX_CUSTOM_BLOCK_NODES,
  MAX_PHASE_IMAGE_SPEED,
  MAX_TIPS_INTERVAL_MINUTES,
  MAX_TITLE_BAR_NOTICE_HISTORY_LIMIT,
  MIN_AUTO_SAVE_INTERVAL_SECONDS,
  MIN_CACHE_LIMIT_GB,
  MIN_CUSTOM_BLOCK_DEPTH,
  MIN_CUSTOM_BLOCK_NODES,
  MIN_PHASE_IMAGE_SPEED,
  MIN_TIPS_INTERVAL_MINUTES,
  MIN_TITLE_BAR_NOTICE_HISTORY_LIMIT,
  SETTINGS_CATEGORY_KEYS,
  defaultCommitterEmail,
  type AppSettingKey,
  type AppSettings,
  type AppThemePresetId,
  type SettingsCategoryKey,
} from '../model/appSettings'

/** 某个设置项在设置页里的位置：分类 + 卡片 + 行 key。 */
interface SettingsAnchor {
  category: SettingsCategoryKey
  cardKey: string
  itemKey: AppSettingKey
}

export type { SettingsCardViewModel } from './settingsCards'

export interface SettingsCategoryViewModel {
  key: SettingsCategoryKey
  title: string
  cards: readonly SettingsCardViewModel[]
  capabilities?: PropertyFieldCapabilities
  preview?: {
    glassIntensity: number
  }
}

interface UseSettingsViewModelOptions {
  settings: Readonly<Ref<DeepReadonly<AppSettings>>>
  categoryKey: Readonly<Ref<SettingsCategoryKey>>
  projectOpen: Readonly<Ref<boolean>>
  systemFontFamilies?: Readonly<Ref<readonly string[]>>
  /** 当前可用的语言：内置两种 + 用户语言文件（见 `i18n/appLocale.ts`）。 */
  appLocales: Readonly<Ref<readonly AppLocaleOption[]>>
  /** `cache/` 的现量占用；进设置页时由 shell 量一次。 */
  cacheUsage: Readonly<Ref<AppCacheUsage>>
  translate: (key: string, fallback: string) => string
}

const CATEGORY_ICONS = {
  general: 'mdiCogOutline',
  appearance: 'mdiPaletteOutline',
  workspace: 'mdiPencilRulerOutline',
  cardDesign: 'mdiCardsOutline',
  versionControl: 'mdiAccountGroupOutline',
  assistants: 'mdiLan',
  storage: 'mdiDatabaseOutline',
} as const satisfies Record<SettingsCategoryKey, string>

export function useSettingsViewModel(
  options: UseSettingsViewModelOptions,
): {
  categoryTreeData: ComputedRef<OcNodeCollection>
  activeCategory: ComputedRef<SettingsCategoryViewModel>
  settingsAnchorFor: (key: AppSettingKey) => SettingsAnchor | null
} {
  const categoryLabels = computed<Record<SettingsCategoryKey, string>>(() => ({
    general: options.translate('settings.categories.general', 'General'),
    appearance: options.translate('settings.categories.appearance', 'Appearance'),
    workspace: options.translate('settings.categories.workspace', 'Workspace'),
    cardDesign: options.translate('settings.categories.cardDesign', 'Card design'),
    versionControl: options.translate('settings.categories.versionControl', 'Collaboration'),
    assistants: options.translate('settings.categories.assistants', 'AI assistants'),
    storage: options.translate('settings.categories.storage', 'Storage'),
  }))
  const systemFontFamilies = computed(() => options.systemFontFamilies?.value ?? [])

  const categoryTreeData = computed<OcNodeCollection>(() => ({
    rootKeys: SETTINGS_CATEGORY_KEYS,
    items: new Map(SETTINGS_CATEGORY_KEYS.map(key => [key, {
      label: categoryLabels.value[key], visual: { type: 'icon', icon: CATEGORY_ICONS[key] },
    }])),
    children: new Map(),
  }))

  /**
   * 语言行的候选：跟随系统 + 内置语言 + 用户语言文件。
   * 选中的文件已经被删掉时也要把它列出来，否则下拉会显示成空占位。
   */
  function languageRow(settings: DeepReadonly<AppSettings>): EditorItem {
    const preference = settings.appearance.locale
    const locales = options.appLocales.value
    const known = ['system', ...locales.map(locale => locale.id)]
    const optionIds = known.includes(preference) ? known : [...known, preference]
    const labelOf = (id: string): string => {
      if (id === 'system') return options.translate('settings.values.systemLanguage', 'System')
      return locales.find(locale => locale.id === id)?.label
        ?? `${id}${options.translate('settings.values.localeFileMissing', ' (file missing)')}`
    }
    return fieldItem('appearance.locale', {
      title: options.translate('settings.fields.language', 'Language'),
      fieldType: 'string',
      presentation: 'select',
      options: optionIds,
      optionLabels: Object.fromEntries(optionIds.map(id => [id, labelOf(id)])),
    }, preference, options.translate(
      'settings.descriptions.language',
      'Put it in the locales folder under the app storage root; keys you leave out keep the base language value.',
    ))
  }

  function buildCards(categoryKey: SettingsCategoryKey, settings: DeepReadonly<AppSettings>): SettingsCardViewModel[] {
    if (categoryKey === 'general') {
      return [
        card('interface', options.translate('settings.cards.interface', 'Interface'), [
          languageRow(settings),
          fieldItem('shell.titleBarNoticeHistoryLimit', {
            title: options.translate('settings.fields.titleBarNoticeHistoryLimit', 'Instant messages'),
            fieldType: 'number', presentation: 'slider',
            min: MIN_TITLE_BAR_NOTICE_HISTORY_LIMIT, max: MAX_TITLE_BAR_NOTICE_HISTORY_LIMIT, step: 1,
            ticks: [1, 2, 4, 8, 16, 32, 64, 128, 256, 512],
            suffix: options.translate('settings.values.messages', ' messages'),
          }, settings.shell.titleBarNoticeHistoryLimit,
          options.translate('settings.descriptions.titleBarNoticeHistoryLimit', 'How many the title bar keeps.')),
          fieldItem('shell.dragHints', {
            title: options.translate('settings.fields.dragHints', 'Drag hints'), fieldType: 'boolean',
          }, settings.shell.dragHints,
          options.translate('settings.descriptions.dragHints', 'Says what dropping will do, or why it is not allowed.')),
        ], {
          icon: 'mdiRulerSquare',
          actions: [
            cardAction(
              'locale.refresh',
              options.translate('settings.actions.refreshLocales', 'Reload language files'),
              'mdiRefresh',
            ),
            cardAction(
              'locale-folder.open',
              options.translate('settings.actions.openLocaleFolder', 'Open language folder'),
              'mdiFolderOpen',
            ),
          ],
        }),
        card('tips', options.translate('settings.cards.tips', 'Tips'), [
          fieldItem('shell.tipsEnabled', {
            title: options.translate('settings.fields.tipsEnabled', 'Tips'),
            fieldType: 'boolean',
          }, settings.shell.tipsEnabled),
          fieldItem('shell.tipsIntervalMinutes', {
            title: options.translate('settings.fields.tipsInterval', 'Tip interval'),
            fieldType: 'number', presentation: 'slider',
            min: MIN_TIPS_INTERVAL_MINUTES, max: MAX_TIPS_INTERVAL_MINUTES, step: 1,
            ticks: [1, 2, 5, 10, 15, 30, 60, 120],
            suffix: options.translate('settings.values.minutes', ' minutes'),
          }, settings.shell.tipsIntervalMinutes,
          options.translate('settings.descriptions.tipsInterval', 'How often a tip shows up in the title bar.')),
        ], { icon: 'mdiLightbulbOnOutline' }),
        card('updates', options.translate('settings.cards.updates', 'Updates'), [
          fieldItem('updates.showReleaseNotesAfterUpdate', {
            title: options.translate('settings.fields.showReleaseNotesAfterUpdate', 'Show release notes'),
            fieldType: 'boolean',
          }, settings.updates.showReleaseNotesAfterUpdate),
        ], { icon: 'mdiDownload' }),
        card('market', options.translate('settings.cards.market', 'Market'), [
          fieldItem('market.repositories', {
            title: options.translate('settings.fields.marketRepositories', 'More markets'),
            fieldType: 'string[]', listSeparator: 'semicolon', placeholder: 'owner/repo',
          }, settings.market.repositories,
          options.translate('settings.descriptions.marketRepositories', 'GitHub repositories to list besides the official one.')),
        ], { icon: 'mdiStorefront' }),
        card('tutorials', options.translate('settings.cards.tutorials', 'Tutorials'), [
          fieldItem('tutorials.seen', {
            title: options.translate('settings.fields.seenTutorials', 'Viewed tutorials'),
            fieldType: 'string[]', listSeparator: 'semicolon',
            optionLabels: Object.fromEntries(Object.entries(tutorials).map(([id, definition]) => [id, options.translate(definition.title, id)])),
            completion: { provider: ({ value, cursor }) => ({ replaceStart: value.lastIndexOf(';', cursor - 1) + 1, replaceEnd: value.length,
              items: Object.entries(tutorials).filter(([id]) => !settings.tutorials.seen.includes(id)).map(([id, definition]) => ({
                key: id, label: options.translate(definition.title, id), insertText: id,
              })),
            }) },
          }, settings.tutorials.seen,
          options.translate('settings.descriptions.seenTutorials', 'Remove a tag and save to show that guide again on its next entry.')),
        ]),
      ]
    }

    if (categoryKey === 'appearance') {
      const presetLabel = (themeId: OcThemeId, presetId: AppThemePresetId): string => {
        if (presetId === 'default') {
          return themeId === 'dark'
            ? options.translate('settings.values.openCardDarkTheme', 'OpenCard Dark')
            : options.translate('settings.values.openCardLightTheme', 'OpenCard Light')
        }
        const labels: Record<Exclude<AppThemePresetId, 'default'>, [string, string]> = {
          graphite: ['graphiteTheme', 'Graphite'],
          'grass-block': ['grassBlockTheme', 'Grass Block'],
          'deep-sea': ['deepSeaTheme', 'Deep Sea'],
          ember: ['emberTheme', 'Ember'],
          'ink-bamboo': ['inkBambooTheme', 'Ink Bamboo'],
          'morning-mist': ['morningMistTheme', 'Morning Mist'],
          'sakura-paper': ['sakuraPaperTheme', 'Sakura Paper'],
          dune: ['duneTheme', 'Dune'],
          mint: ['mintTheme', 'Mint'],
        }
        const [key, fallback] = labels[presetId]
        return options.translate(`settings.values.${key}`, fallback)
      }
      const themeCard = (themeId: OcThemeId): SettingsCardViewModel => {
        const presetValue = settings.appearance.themes[themeId].presetId
        const presetOptions = [
          ...APP_THEME_PRESETS[themeId].map(presetId => ({ value: presetId, label: presetLabel(themeId, presetId) })),
          ...settings.appearance.themes[themeId].presets.map(preset => ({
            value: `user:${preset.name}`,
            label: preset.name,
          })),
        ]
        const currentPresetLabel = presetOptions.find(option => option.value === presetValue)?.label ?? ''
        const colorItems: EditorItem[] = [
          ['accentColor', 'Theme color', '--oc-accent'],
          ['baseBackgroundColor', 'Background', '--oc-bg-base'],
          ['primaryTextColor', 'Foreground', '--oc-fg-default'],
        ].map(([key, fallback, token]) => {
          const colorToken = token as OcEditableThemeColorKey
          const title = options.translate(`settings.fields.${key}`, fallback)
          return fieldItem(`color:${colorToken}`, {
            title, fieldType: 'color', allowAlpha: false,
            defaultValue: settings.appearance.themes[themeId].colors[colorToken],
          }, settings.appearance.themes[themeId].colors[colorToken])
        })
        return card(
          `theme:${themeId}`,
          options.translate(`settings.fields.${themeId}ThemeColors`, themeId === 'dark' ? 'Dark theme' : 'Light theme'),
          [
            {
              key: 'preset',
              title: options.translate('settings.fields.themePreset', 'Preset'),
              content: [
                editorPart('value', {
                  title: options.translate('settings.fields.themePreset', 'Preset'),
                  fieldType: 'string', presentation: 'select',
                  options: presetOptions.map(option => option.value),
                  optionLabels: Object.fromEntries(presetOptions.map(option => [option.value, option.label])),
                  placeholder: options.translate('settings.values.selectThemePreset', 'Select preset'),
                }, presetValue),
              ],
            },
            fieldItem('name', {
              title: options.translate('settings.fields.themeName', 'Theme name'),
              fieldType: 'string', commitMode: 'blur',
              placeholder: currentPresetLabel || options.translate('settings.values.customTheme', 'Custom theme'),
            }, presetValue.startsWith('user:') ? presetValue.slice('user:'.length) : ''),
            ...colorItems,
            fieldItem('font', {
              title: options.translate('settings.fields.uiFont', 'UI font'),
              fieldType: 'fontFamily',
              placeholder: options.translate('settings.values.systemFont', 'System'),
            }, settings.appearance.themes[themeId].fontFamily === 'system' ? '' : settings.appearance.themes[themeId].fontFamily,
            options.translate('settings.descriptions.uiFont', 'Leave empty to use the system font.')),
            fieldItem('angle', {
              title: options.translate('settings.fields.accentNeighborAngle', 'Secondary color phase angle'),
              fieldType: 'number', presentation: 'slider', min: -180, max: 180, step: 1, suffix: '°',
            }, settings.appearance.themes[themeId].accentNeighborAngle,
            options.translate('settings.descriptions.accentNeighborAngle', 'Which side the secondary color leans toward.')),
          ],
          {
            icon: 'mdiPaletteOutline',
            actions: [
              cardAction('theme.copy', options.translate('settings.actions.copyThemePreset', 'Copy this theme preset'), 'mdiContentCopy'),
              cardAction('theme.read', options.translate('settings.actions.readThemePreset', 'Read a theme preset from the clipboard'), 'mdiImport'),
              cardAction(
                'theme-preset.delete',
                options.translate('settings.actions.deleteThemePreset', 'Delete imported theme'),
                'mdiTrashCanOutline',
                !presetValue.startsWith('user:'),
              ),
            ],
          },
        )
      }

      return [
        themeCard('dark'),
        themeCard('light'),
        card('interface', options.translate('settings.cards.interface', 'Interface'), [
          fieldItem('appearance.theme', {
            title: options.translate('settings.fields.theme', 'Theme'),
            fieldType: 'string', presentation: 'option-group',
            options: ['system', 'dark', 'light'],
            optionLabels: {
              system: options.translate('settings.values.systemTheme', 'System'),
              dark: options.translate('settings.values.dark', 'Dark'),
              light: options.translate('settings.values.light', 'Light'),
            },
          }, settings.appearance.theme),
          fieldItem('appearance.baseFontSize', {
            title: options.translate('settings.fields.baseFontSize', 'Base font size'),
            fieldType: 'number', presentation: 'slider',
            min: MIN_BASE_FONT_SIZE, max: MAX_BASE_FONT_SIZE, step: 1,
            ticks: [13, 14, 15, 16, 17, 18, 19], suffix: 'px',
          }, settings.appearance.baseFontSize),
          fieldItem('appearance.phaseImageSpeed', {
            title: options.translate('settings.fields.phaseImageSpeed', 'Phase animation speed'),
            fieldType: 'number', presentation: 'slider',
            min: MIN_PHASE_IMAGE_SPEED, max: MAX_PHASE_IMAGE_SPEED, step: 5, suffix: '%',
          }, settings.appearance.phaseImageSpeed),
          fieldItem('appearance.transitionSpeed', {
            title: options.translate('settings.fields.transitionSpeed', 'Transition speed'),
            fieldType: 'string', presentation: 'option-group',
            options: ['0.5x', '1x', '2x', 'off'],
            optionLabels: { off: options.translate('settings.values.transitionsOff', 'Off') },
          }, settings.appearance.transitionSpeed),
          fieldItem('appearance.glassIntensity', {
            title: options.translate('settings.fields.glassIntensity', 'Glass intensity'),
            fieldType: 'number', presentation: 'slider', min: 0, max: 100, step: 1, suffix: '%',
          }, settings.appearance.glassIntensity),
          fieldItem('appearance.micaBackground', {
            title: options.translate('settings.fields.micaBackground', 'Window material'),
            fieldType: 'boolean',
          }, settings.appearance.micaBackground,
          options.translate('settings.descriptions.micaBackground', 'Uses the system window material; falls back to an opaque background elsewhere.')),
        ], { icon: 'mdiRulerSquare' }),
      ]
    }

    if (categoryKey === 'versionControl') {
      // 提交者身份与作者身份放在一起：名称留空就是这位作者 ID，邮箱再由名称推导。
      const committerName = settings.versionControl.committerName.trim() || settings.identity.publisherKey
      return [
        card('identity', options.translate('settings.cards.identity', 'Author identity'), [
          fieldItem('identity.publisherKey', {
            title: options.translate('settings.fields.publisherKey', 'Author ID'),
            fieldType: 'string', commitMode: 'blur',
          }, settings.identity.publisherKey,
          options.translate('settings.descriptions.publisherKey', 'Identifies the publisher and is written into a package manifest when you publish.')),
        ], {
          actions: [
            cardAction('identity.regenerate', options.translate('settings.actions.regeneratePublisherKey', 'Generate a new author ID'), 'mdiRefresh'),
          ],
        }),
        card('committer', options.translate('settings.cards.commitIdentity', 'Commit identity'), [
          fieldItem('versionControl.committerName', {
            title: options.translate('settings.fields.committerName', 'Committer name'),
            fieldType: 'string', commitMode: 'blur',
            placeholder: settings.identity.publisherKey,
          }, settings.versionControl.committerName,
          options.translate('settings.descriptions.committerName', 'Leave empty to use the author ID above.')),
          fieldItem('versionControl.committerEmail', {
            title: options.translate('settings.fields.committerEmail', 'Committer email'),
            fieldType: 'string', commitMode: 'blur',
            placeholder: defaultCommitterEmail(committerName),
          }, settings.versionControl.committerEmail,
          options.translate('settings.descriptions.committerEmail', 'Leave empty to build an @noreply.example address from the committer name.')),
          fieldItem('versionControl.createInitialCommit', {
            title: options.translate('settings.fields.createInitialCommit', 'Initial commit'),
            fieldType: 'boolean',
          }, settings.versionControl.createInitialCommit,
          options.translate('settings.descriptions.createInitialCommit', 'Also creates the first commit right after initializing.')),
        ], { icon: 'mdiSourceBranch' }),
      ]
    }

    if (categoryKey === 'cardDesign') {
      return [
        card('structure-tree', options.translate('settings.cards.structureTree', 'Structure tree'), [
          fieldItem('workspace.structureTreeSelectionBehavior', {
            title: options.translate('settings.fields.structureTreeSelectionBehavior', 'Structure tree selection'),
            fieldType: 'string', presentation: 'select',
            options: ['expand-exclusive', 'expand', 'none'],
            optionLabels: {
              'expand-exclusive': options.translate('settings.values.expandExclusive', 'Expand and collapse others'),
              expand: options.translate('settings.values.expand', 'Expand ancestors'),
              none: options.translate('settings.values.noAutoExpand', 'Do not expand'),
            },
          }, settings.workspace.structureTreeSelectionBehavior,
          options.translate('settings.descriptions.structureTreeSelectionBehavior', 'How the structure tree expands around the block you select.')),
          fieldItem('workspace.structureTreeScrollToSelection', {
            title: options.translate('settings.fields.structureTreeScrollToSelection', 'Scroll to selected block'), fieldType: 'boolean',
          }, settings.workspace.structureTreeScrollToSelection,
          options.translate('settings.descriptions.structureTreeScrollToSelection', 'Scrolls the structure tree to the selected block.')),
          fieldItem('workspace.confirmBlockDelete', {
            title: options.translate('settings.fields.confirmBlockDelete', 'Block deletion reminder'), fieldType: 'boolean',
          }, settings.workspace.confirmBlockDelete,
          options.translate('settings.descriptions.confirmBlockDelete', 'Reminds you that deleting a block affects every card.')),
        ], { icon: 'mdiFileTreeOutline' }),
        card('canvas-assist', options.translate('settings.cards.canvasAssist', 'Canvas assist'), [
          fieldItem('workspace.cdeDotGridSpacingMm', {
            title: options.translate('settings.fields.cdeDotGridSpacingMm', 'Canvas dot grid'),
            fieldType: 'string', presentation: 'select',
            options: ['0', '2.5', '5', '10'],
            optionLabels: {
              '0': options.translate('settings.values.cdeDotGridSpacingMm.off', 'Off'),
              '2.5': options.translate('settings.values.cdeDotGridSpacingMm.compact', '2.5 mm (Dense)'),
              '5': options.translate('settings.values.cdeDotGridSpacingMm.default', '5 mm (Default)'),
              '10': options.translate('settings.values.cdeDotGridSpacingMm.loose', '10 mm (Sparse)'),
            },
          }, String(settings.workspace.cdeDotGridSpacingMm),
          options.translate('settings.descriptions.cdeDotGridSpacingMm', 'Background dot grid spacing for the card design editor.')),
          fieldItem('workspace.showSelectionPositionOnMove', {
            title: options.translate('settings.fields.showSelectionPositionOnMove', 'Show guides while moving'), fieldType: 'boolean',
          }, settings.workspace.showSelectionPositionOnMove,
          options.translate('settings.descriptions.showSelectionPositionOnMove', 'Shows the anchor and X/Y guides while dragging blocks.')),
          fieldItem('workspace.showSelectionSizeOnResize', {
            title: options.translate('settings.fields.showSelectionSizeOnResize', 'Show size labels while resizing'), fieldType: 'boolean',
          }, settings.workspace.showSelectionSizeOnResize,
          options.translate('settings.descriptions.showSelectionSizeOnResize', 'Shows the width and height next to the selection while resizing.')),
          fieldItem('workspace.alignmentSnappingEnabledByDefault', {
            title: options.translate('settings.fields.alignmentSnappingEnabledByDefault', 'Alignment snapping'), fieldType: 'boolean',
          }, settings.workspace.alignmentSnappingEnabledByDefault,
          options.translate('settings.descriptions.alignmentSnappingEnabledByDefault', 'Whether a newly opened canvas starts with alignment snapping on.')),
        ], { icon: 'mdiArtboard' }),
        card('data-table', options.translate('settings.cards.dataTable', 'Data table'), [
          fieldItem('workspace.dataTableFieldMenuMode', {
            title: options.translate('settings.fields.dataTableFieldMenuMode', 'Add property menu'),
            fieldType: 'string', presentation: 'select',
            options: ['category', 'expanded'],
            optionLabels: {
              category: options.translate('settings.values.fieldMenuCategory', 'Group by category'),
              expanded: options.translate('settings.values.fieldMenuExpanded', 'Show all'),
            },
          }, settings.workspace.dataTableFieldMenuMode,
          options.translate('settings.descriptions.dataTableFieldMenuMode', 'How the data table lists properties you can add to a block.')),
          fieldItem('exporting.openCdeWorkbookAfterExport', {
            title: options.translate('settings.fields.openCdeWorkbookAfterExport', 'Open after export'),
            fieldType: 'boolean',
          }, settings.exporting.openCdeWorkbookAfterExport,
          options.translate('settings.descriptions.openCdeWorkbookAfterExport', 'Opens the exported CDE workbook; turn it off to only write the file.')),
        ], { icon: 'mdiTableLarge' }),
        card('rendering', options.translate('settings.cards.rendering', 'Rendering'), [
          fieldItem('rendering.customBlockMaxDepth', {
            title: options.translate('settings.fields.customBlockMaxDepth', 'Custom block maximum depth'),
            fieldType: 'number', presentation: 'slider',
            min: MIN_CUSTOM_BLOCK_DEPTH, max: MAX_CUSTOM_BLOCK_DEPTH, step: 1,
            ticks: [1, 8, 16, 32, 64, 128],
          }, settings.rendering.customBlockMaxDepth,
          options.translate('settings.descriptions.customBlockMaxDepth', 'Branches beyond the nesting depth limit show a placeholder; recursive references are allowed.')),
          fieldItem('rendering.customBlockMaxNodes', {
            title: options.translate('settings.fields.customBlockMaxNodes', 'Custom block maximum nodes'),
            fieldType: 'number', presentation: 'slider',
            min: MIN_CUSTOM_BLOCK_NODES, max: MAX_CUSTOM_BLOCK_NODES, step: 1000,
            ticks: [1000, 10000, 25000, 50000, 100000],
          }, settings.rendering.customBlockMaxNodes,
          options.translate('settings.descriptions.customBlockMaxNodes', 'Branches beyond the expanded node limit show a placeholder.')),
        ], { icon: 'mdiToyBrickOutline' }),
      ]
    }

    if (categoryKey === 'assistants') {
      return [
        card('mcp', options.translate('settings.cards.mcp', 'MCP server'), [
          fieldItem('shell.mcpEnabled', {
            title: options.translate('settings.fields.mcpEnabled', 'Enabled'), fieldType: 'boolean',
          }, settings.shell.mcpEnabled,
          options.translate('settings.descriptions.mcpEnabled', 'Lets AI assistants on this computer read and change projects.')),
        ], {
          icon: 'mdiLan',
          actions: [cardAction(
            'mcp.copy-url', options.translate('settings.actions.copyMcpUrl', 'Copy server address'),
            'mdiContentCopy', !settings.shell.mcpEnabled,
          )],
        }),
      ]
    }

    if (categoryKey === 'storage') {
      return [
        card('cache', options.translate('settings.cards.cache', 'Cache'), [
          meterItem('cache.snapshots',
            options.translate('settings.fields.cachePackages', 'Unpacked packages'),
            options.translate('settings.descriptions.cachePackages', 'Cleared on the next start once it is over the limit.'),
            options.cacheUsage.value.snapshots, settings.cache.packageLimitGb * CACHE_GIB_BYTES),
          meterItem('cache.network',
            options.translate('settings.fields.cacheNetwork', 'Downloaded images'),
            options.translate('settings.descriptions.cacheNetwork', 'Cleared on the next start once it is over the limit.'),
            options.cacheUsage.value.network, settings.cache.networkLimitGb * CACHE_GIB_BYTES),
          meterItem('cache.staged',
            options.translate('settings.fields.cacheStaged', 'Undo staging'),
            options.translate('settings.descriptions.cacheStaged', 'Undo bytes; cleared on the next start anyway.'),
            options.cacheUsage.value.staged, null),
          fieldItem('cache.packageLimitGb', {
            title: options.translate('settings.fields.cachePackageLimit', 'Package cache limit'),
            fieldType: 'number', presentation: 'slider',
            min: MIN_CACHE_LIMIT_GB, max: MAX_CACHE_LIMIT_GB, step: 1,
            ticks: [1, 2, 4, 8, 16, 32],
            suffix: 'GB',
          }, settings.cache.packageLimitGb),
          fieldItem('cache.networkLimitGb', {
            title: options.translate('settings.fields.cacheNetworkLimit', 'Image cache limit'),
            fieldType: 'number', presentation: 'slider',
            min: MIN_CACHE_LIMIT_GB, max: MAX_CACHE_LIMIT_GB, step: 1,
            ticks: [1, 2, 4, 8, 16, 32],
            suffix: 'GB',
          }, settings.cache.networkLimitGb),
        ], {
          icon: 'mdiPackageVariantClosed',
          actions: [
            cardAction(
              'cache.clear',
              options.translate('settings.actions.clearCache', 'Clear cache'),
              'mdiTrashCanOutline',
              options.projectOpen.value,
            ),
          ],
        }),
      ]
    }

    return [
      card('save-and-history', options.translate('settings.cards.saveAndHistory', 'Save and history'), [
        fieldItem('workspace.autoSave', {
          title: options.translate('settings.fields.autoSave', 'Auto-save'), fieldType: 'boolean',
        }, settings.workspace.autoSave,
        options.translate('settings.descriptions.autoSave', 'Saves an opened file as soon as you change it.')),
        fieldItem('workspace.autoSaveIntervalSeconds', {
          title: options.translate('settings.fields.autoSaveInterval', 'Auto-save interval'),
          fieldType: 'number', presentation: 'slider',
          min: MIN_AUTO_SAVE_INTERVAL_SECONDS, max: MAX_AUTO_SAVE_INTERVAL_SECONDS, step: 1,
          ticks: [5, 15, 30, 60, 120, 300],
          suffix: options.translate('settings.values.seconds', ' seconds'),
        }, settings.workspace.autoSaveIntervalSeconds),
        fieldItem('workspace.historyEntryLimit', {
          title: options.translate('settings.fields.historyEntryLimit', 'History limit'),
          fieldType: 'number', presentation: 'slider', min: 10, max: 1000, step: 10,
          ticks: [10, 50, 100, 250, 500, 1000],
          suffix: options.translate('settings.values.historyEntries', ' entries'),
        }, settings.workspace.historyEntryLimit,
        options.translate('settings.descriptions.historyEntryLimit', 'How many steps each editor keeps; Monaco editors use their own undo history.')),
      ], { icon: 'mdiHistory' }),
      card('file-tree', options.translate('settings.cards.fileTree', 'File tree'), [
        fieldItem('workspace.hideDotFiles', {
          title: options.translate('settings.fields.hideDotFiles', 'Hide dot-files'), fieldType: 'boolean',
        }, settings.workspace.hideDotFiles,
        options.translate('settings.descriptions.hideDotFiles', 'Files and folders whose names start with a dot stay out of the file tree.')),
      ], {
        icon: 'mdiFileTreeOutline',
        actions: [
          cardAction(
            'project-workspace.reset',
            options.translate('settings.actions.resetProjectWorkspace', 'Reset this project’s interface state'),
            'mdiRestart',
            !options.projectOpen.value,
          ),
        ],
      }),
      // 项目结构随版本变化：在这里把当前项目重新走一遍适配，适配前同样先存 Git 快照。
      card('projectStructure', options.translate('settings.cards.projectStructure', 'Project structure'), [], {
        icon: 'mdiFolderOpenOutline',
        actions: [
          cardAction('project.adapt', options.translate('settings.actions.adaptProject', 'Adapt the open project to this version'), 'mdiRefresh', !options.projectOpen.value),
        ],
      }),
    ]
  }

  function buildCategory(key: SettingsCategoryKey, settings: DeepReadonly<AppSettings>): SettingsCategoryViewModel {
    return {
      key,
      title: categoryLabels.value[key],
      cards: buildCards(key, settings),
      ...(key === 'appearance' ? {
        preview: { glassIntensity: settings.appearance.glassIntensity },
        capabilities: {
          fonts: [{
            key: 'system',
            label: options.translate('settings.values.systemFont', 'System'),
            packageKey: null,
            entries: systemFontFamilies.value.map(font => ({
              key: font,
              value: font,
              label: font,
              cssFamily: font,
            })),
          }],
        },
      } : {}),
    }
  }

  const categoryViewModels = computed(() => {
    const settings = options.settings.value
    return Object.fromEntries(SETTINGS_CATEGORY_KEYS.map(key => [key, buildCategory(key, settings)])) as
      Record<SettingsCategoryKey, SettingsCategoryViewModel>
  })
  const activeCategory = computed(() => categoryViewModels.value[options.categoryKey.value])

  /**
   * 跳转锚点：按设置项的 key 找出它所在分类与卡片。
   * 视图模型里的行 key 就是设置项 key，所以这里遍历已构建的分类即可，不需要另抄一份映射。
   */
  function settingsAnchorFor(key: AppSettingKey): SettingsAnchor | null {
    for (const category of Object.values(categoryViewModels.value)) {
      for (const card of category.cards) {
        if (card.items.some(item => item.key === key)) {
          return { category: category.key, cardKey: card.key, itemKey: key }
        }
      }
    }
    return null
  }

  return { categoryTreeData, activeCategory, settingsAnchorFor }
}
