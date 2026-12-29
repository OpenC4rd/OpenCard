import type { OcActionDefinition } from '../../shared/ui/action/action.types'

/** Shell Sidebar 拖到多窄时收起；只有 TS 读取，不进主题 token。 */
export const SHELL_SIDEBAR_COLLAPSE_THRESHOLD = 168

/** 侧栏列表键；侧栏描述符与列表动作分发共用同一份定义。 */
export const PROJECT_FILES_LIST_KEY = 'project-files'
export const PROJECT_MANAGEMENT_LIST_KEY = 'project-management'
export const OPENED_EDITORS_LIST_KEY = 'opened-editors'
export const RECENT_PROJECTS_LIST_KEY = 'recent-projects'
export const TIMELINE_LIST_KEY = 'timeline'
export const SETTINGS_CATEGORIES_LIST_KEY = 'settings-categories'
export const TEMPLATES_LIST_KEY = 'templates'
export const RESOURCE_PACKAGES_LIST_KEY = 'resource-packages'
export const USER_TEMPLATES_GROUP_KEY = 'template-group:user'
export const BUILTIN_TEMPLATES_GROUP_KEY = 'template-group:builtin'
export const BUILTIN_RESOURCE_PACKAGES_GROUP_KEY = 'resource-package-group:builtin'
export const STORED_RESOURCE_PACKAGES_GROUP_KEY = 'resource-package-group:stored'
export const TEMPLATE_ENTRIES_LIST_KEY = 'template-entries'
export const TEMPLATE_COVERS_LIST_KEY = 'template-covers'

/** 侧栏列表动作键；同样由侧栏描述符与列表动作分发共用。 */
export const TIMELINE_REFRESH_ACTION_KEY = 'timeline.refresh'
/** 把包导入软件存储、预装到新项目、或从存储里移除。 */
export const IMPORT_RESOURCE_PACKAGE_ACTION_KEY = 'resource-package.import'
/** 把模板包装进用户模板目录。 */
export const IMPORT_TEMPLATE_ACTION_KEY = 'import-template'
/** 对选中的包批量预装 / 批量取消预装。 */
export const USE_SELECTED_RESOURCE_PACKAGES_ACTION_KEY = 'resource-package.use-selected'
export const DISABLE_SELECTED_RESOURCE_PACKAGES_ACTION_KEY = 'resource-package.disable-selected'
export const PROJECT_NEW_FILE_ACTION_KEY = 'project.new-file'
export const PROJECT_NEW_OPENCARD_ACTION_KEY = 'project.new-file.ocdocument'
export const PROJECT_NEW_OCSTATE_ACTION_KEY = 'project.new-file.ocstate'
export const PROJECT_NEW_MARKDOWN_ACTION_KEY = 'project.new-file.md'
export const PROJECT_NEW_TEXT_ACTION_KEY = 'project.new-file.txt'
export const PROJECT_NEW_FOLDER_ACTION_KEY = 'project.new-folder'
export type ProjectNewEntryKind = 'folder' | 'opencard' | 'ocstate' | 'markdown' | 'text'
export const PROJECT_NEW_ENTRY_KINDS: Readonly<Record<string, ProjectNewEntryKind>> = {
  [PROJECT_NEW_OPENCARD_ACTION_KEY]: 'opencard',
  [PROJECT_NEW_OCSTATE_ACTION_KEY]: 'ocstate',
  [PROJECT_NEW_MARKDOWN_ACTION_KEY]: 'markdown',
  [PROJECT_NEW_TEXT_ACTION_KEY]: 'text',
  [PROJECT_NEW_FOLDER_ACTION_KEY]: 'folder',
}
/** 「新建文件」的菜单：文件列表和项目概览共用。 */
export function newFileActions(translate: (key: string) => string): OcActionDefinition[] {
  return [
    { key: PROJECT_NEW_OPENCARD_ACTION_KEY, title: translate('sidebar.fileActions.newOpenCard'), icon: 'mdiCardsOutline' },
    { key: PROJECT_NEW_OCSTATE_ACTION_KEY, title: translate('sidebar.fileActions.newOcstate'), icon: 'mdiViewDashboard' },
    { key: PROJECT_NEW_MARKDOWN_ACTION_KEY, title: translate('sidebar.fileActions.newMarkdown'), icon: 'mdiLanguageMarkdownOutline' },
    { key: PROJECT_NEW_TEXT_ACTION_KEY, title: translate('sidebar.fileActions.newText'), icon: 'mdiCardTextOutline' },
  ]
}
export const PROJECT_REVEAL_ACTION_KEY = 'project.reveal'

export function isRepositorySidebarReady(initialized: boolean | null): boolean {
  return initialized === true
}
