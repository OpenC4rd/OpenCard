import { computed, type ComputedRef, type Ref } from 'vue'
import type {
  OcNodeActionEvent,
  OcNodeActivateEvent,
  OcNodeCollection,
  OcNodeDropRule,
  OcNodeExpansionEvent,
  OcNodeExternalDropEvent,
  OcNodeMoveEvent,
  OcNodeRenameCommitEvent,
  OcNodeSelectionEvent,
} from '../../../shared/ui/node/node.types'
import type { ShellList, ShellListGroup } from '../shell.types'
import {
  OPENED_EDITORS_LIST_KEY,
  PROJECT_FILES_LIST_KEY,
  PROJECT_MANAGEMENT_LIST_KEY,
  PROJECT_NEW_FILE_ACTION_KEY,
  PROJECT_NEW_FOLDER_ACTION_KEY,
  PROJECT_NEW_OPENCARD_ACTION_KEY,
  PROJECT_NEW_OCSTATE_ACTION_KEY,
  PROJECT_NEW_MARKDOWN_ACTION_KEY,
  PROJECT_NEW_TEXT_ACTION_KEY,
  PROJECT_REVEAL_ACTION_KEY,
  TIMELINE_LIST_KEY,
  TIMELINE_REFRESH_ACTION_KEY,
} from '../shellSidebarConfig'

type Translate = (key: string, paramsOrFallback?: Record<string, unknown> | string) => string
type RenameTree = (instance: unknown) => void

interface WorkbenchSectionOptions {
  translate: Translate
  project: {
    open: Readonly<Ref<boolean>>
    path: Readonly<Ref<string>>
    folderName: Readonly<Ref<string>>
    openedEditors: {
      data: Readonly<Ref<OcNodeCollection>>
      selectedKeys: Readonly<Ref<string[]>>
      onSelectionChange: (event: OcNodeSelectionEvent) => void
      onAction: (event: OcNodeActionEvent) => Promise<void>
      onAuxclick: (event: MouseEvent) => Promise<void>
    }
    management: {
      data: Readonly<Ref<OcNodeCollection>>
      selectedKeys: Readonly<Ref<string[]>>
      expandedKeys: Readonly<Ref<string[]>>
      onSelectionChange: (event: OcNodeSelectionEvent) => Promise<void>
      onExpansionChange: (event: OcNodeExpansionEvent) => void
      onAction: (event: OcNodeActionEvent) => Promise<void>
      onRenameCommit: (event: OcNodeRenameCommitEvent) => Promise<void>
      onExternalDrop: (event: OcNodeExternalDropEvent) => Promise<void>
      captureInstance: RenameTree
    }
    files: {
      data: Readonly<Ref<OcNodeCollection>>
      selectedKeys: Readonly<Ref<string[]>>
      expandedKeys: Readonly<Ref<string[]>>
      onSelectionChange: (event: OcNodeSelectionEvent) => Promise<void>
      onExpansionChange: (event: OcNodeExpansionEvent) => Promise<void>
      onAction: (event: OcNodeActionEvent) => Promise<void>
      onNodeActivate: (event: OcNodeActivateEvent) => Promise<void>
      onRenameCommit: (event: OcNodeRenameCommitEvent) => Promise<void>
      onMove: (event: OcNodeMoveEvent) => Promise<void>
      dropRule: OcNodeDropRule
      onExternalDrop: (event: OcNodeExternalDropEvent) => Promise<void>
      onFilter: () => void
      captureInstance: RenameTree
    }
  }
  version: {
    ready: Readonly<Ref<boolean>>
    timeline: {
      placeholder: Readonly<Ref<string>>
      filePath: Readonly<Ref<string | null>>
      loading: Readonly<Ref<boolean>>
      data: Readonly<Ref<OcNodeCollection>>
      onAction: (event: OcNodeActionEvent) => Promise<void>
    }

  }
}

export function createWorkbenchSection(options: WorkbenchSectionOptions): ComputedRef<ShellListGroup[]> {
  return computed(() => {
    if (!options.project.open.value) {
      return [{
        key: 'workspace',
        title: options.translate('sidebar.workspaceGroup', 'Workspace'),
        icon: 'mdiFolderOpenOutline',
        headButtons: [{
          key: 'open-project',
          icon: 'mdiFolderOpenOutline',
          title: options.translate('sidebar.openProject', 'Open Project Folder'),
        }],
        lists: [{
          key: OPENED_EDITORS_LIST_KEY,
          title: options.translate('sidebar.openedEditors'),
          placeholder: options.translate('sidebar.noOpenedEditors', 'No open editors'),
          filterable: true,
          actions: [],
          content: {
            type: 'tree' as const,
            data: options.project.openedEditors.data.value,
            selectedKeys: options.project.openedEditors.selectedKeys.value,
            role: 'listbox' as const,
            selectionMode: 'single' as const,
            activationMode: 'none' as const,
            onSelectionChange: options.project.openedEditors.onSelectionChange,
            onAction: options.project.openedEditors.onAction,
            onAuxclick: options.project.openedEditors.onAuxclick,
          },
        }],
      }]
    }

    const projectLists: ShellList[] = [
      {
        key: OPENED_EDITORS_LIST_KEY,
        title: options.translate('sidebar.openedEditors'),
        placeholder: options.translate('sidebar.noOpenedEditors', 'No open editors'),
        filterable: true,
        actions: [],
        content: {
          type: 'tree' as const,
          data: options.project.openedEditors.data.value,
          selectedKeys: options.project.openedEditors.selectedKeys.value,
          role: 'listbox' as const,
          selectionMode: 'single' as const,
          activationMode: 'none' as const,
          onSelectionChange: options.project.openedEditors.onSelectionChange,
          onAction: options.project.openedEditors.onAction,
          onAuxclick: options.project.openedEditors.onAuxclick,
        },
      },
      {
        key: PROJECT_MANAGEMENT_LIST_KEY,
        tutorialKey: 'workbench.management',
        title: options.translate('sidebar.projectManagement'),
        placeholder: '',
        actions: [],
        content: {
          type: 'tree' as const,
          data: options.project.management.data.value,
          selectedKeys: options.project.management.selectedKeys.value,
          expandedKeys: options.project.management.expandedKeys.value,
          role: 'tree' as const,
          selectionMode: 'single' as const,
          activationMode: 'none' as const,
          onSelectionChange: options.project.management.onSelectionChange,
          onExpansionChange: options.project.management.onExpansionChange,
          onRenameCommit: options.project.management.onRenameCommit,
          onExternalDrop: options.project.management.onExternalDrop,
          externalDrop: options.project.open.value,
          onAction: options.project.management.onAction,
          captureInstance: options.project.management.captureInstance,
        },
      },
      {
        key: PROJECT_FILES_LIST_KEY,
        tutorialKey: 'workbench.files',
        filterable: true,
        title: options.project.folderName.value || options.translate('sidebar.files'),
        placeholder: options.project.path.value
          ? options.translate('sidebar.emptyProject', 'Folder is empty')
          : options.translate('sidebar.openProject', 'Open Project Folder'),
        actions: [
          {
            key: PROJECT_REVEAL_ACTION_KEY,
            icon: 'mdiFolderOpenOutline',
            hoverTip: options.translate('sidebar.fileActions.reveal'),
            disabled: !options.project.path.value,
          },
          {
            key: PROJECT_NEW_FILE_ACTION_KEY,
            icon: 'mdiFilePlusOutline',
            hoverTip: options.translate('sidebar.fileActions.newFile'),
            disabled: !options.project.path.value,
            children: [{
              key: PROJECT_NEW_OPENCARD_ACTION_KEY,
              title: options.translate('sidebar.fileActions.newOpenCard'),
              icon: 'mdiCardsOutline',
            }, {
              key: PROJECT_NEW_OCSTATE_ACTION_KEY,
              title: options.translate('sidebar.fileActions.newOcstate'),
              icon: 'mdiViewDashboard',
            }, {
              key: PROJECT_NEW_MARKDOWN_ACTION_KEY,
              title: options.translate('sidebar.fileActions.newMarkdown'),
              icon: 'mdiLanguageMarkdownOutline',
            }, {
              key: PROJECT_NEW_TEXT_ACTION_KEY,
              title: options.translate('sidebar.fileActions.newText'),
              icon: 'mdiCardTextOutline',
            }],
          },
          {
            key: PROJECT_NEW_FOLDER_ACTION_KEY,
            icon: 'mdiFolderPlusOutline',
            hoverTip: options.translate('sidebar.fileActions.newFolder'),
            disabled: !options.project.path.value,
          },
        ],
        content: {
          type: 'tree' as const,
          data: options.project.files.data.value,
          virtualized: true,
          selectedKeys: options.project.files.selectedKeys.value,
          expandedKeys: options.project.files.expandedKeys.value,
          role: 'tree' as const,
          selectionMode: 'multiple' as const,
          activationMode: 'double-click' as const,
          onSelectionChange: options.project.files.onSelectionChange,
          onExpansionChange: options.project.files.onExpansionChange,
          onRenameCommit: options.project.files.onRenameCommit,
          onMove: options.project.files.onMove,
          dropRule: options.project.files.dropRule,
          onExternalDrop: options.project.files.onExternalDrop,
          externalDrop: options.project.open.value,
          onAction: options.project.files.onAction,
          onNodeActivate: options.project.files.onNodeActivate,
          captureInstance: options.project.files.captureInstance,
          onFilter: options.project.files.onFilter,
        },
      },
    ]
    if (options.version.ready.value) {
      projectLists.push({
        key: TIMELINE_LIST_KEY,
        title: options.translate('versionControl.timeline'),
        placeholder: options.version.timeline.placeholder.value,
        actions: [{
          key: TIMELINE_REFRESH_ACTION_KEY,
          icon: 'mdiRefresh',
          hoverTip: options.translate('versionControl.timelineRefresh'),
          disabled: !options.version.timeline.filePath.value || options.version.timeline.loading.value,
        }],
        content: {
          type: 'tree' as const,
          data: options.version.timeline.data.value,
          selectedKeys: [],
          role: 'tree' as const,
          selectionMode: 'none' as const,
          activationMode: 'none' as const,
          onAction: options.version.timeline.onAction,
        },
      })
    }

    return [
      {
        key: 'workspace',
        title: options.translate('sidebar.workspaceGroup', 'Workspace'),
        icon: 'mdiFolderOpenOutline',
        headButtons: [{ key: 'new-open-card', icon: 'mdiFilePlusOutline', title: options.translate('app.menu.newOpenCard') }],
        lists: projectLists,
      },

    ]
  })
}
