import { config, flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { OcNode, OcNodeCollection, OcNodeDropPlan, OcNodeDropRefusal, OcNodeDropRule } from '../../shared/ui/node/node.types'
import { readThemePixels } from '../../shared/ui/foundation/themeTokenPixels'
import OcTree from './OcTree.vue'
import { dragHintsVisible } from './useTreeDrag'
import OverlayGroupRoot from '../ui/OverlayGroupRoot.vue'
import { disposeGroup, overlayGroups } from '../../composables/overlayGroups'
import { registerUnhandledExternalDrop } from '../../shared/ui/drop/externalFileDrop'
import { registerNodeDropZone } from '../../shared/ui/drop/nodeDrop'

config.global.mocks.$t = (key: string) => key

const platform = vi.hoisted(() => ({
  dragDropHandler: null as ((event: { payload: unknown }) => void) | null,
}))

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true }))

vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    onDragDropEvent: async (handler: (event: { payload: unknown }) => void) => {
      platform.dragDropHandler = handler
      return () => undefined
    },
  }),
}))

function emitPlatformDragDrop(payload: unknown): void {
  platform.dragDropHandler?.({ payload })
}

/** 从行上按下、拖到 `to`，做完 `during` 再松手。 */
async function drag(row: Element, [clientX, clientY]: [number, number], during?: () => unknown): Promise<void> {
  row.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: 10, clientY: 110 }))
  window.dispatchEvent(new PointerEvent('pointermove', { clientX, clientY }))
  await during?.()
  window.dispatchEvent(new PointerEvent('pointerup', { clientX, clientY }))
}

function menuLabels(): string[] {
  return [...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')]
    .map(item => item.getAttribute('aria-label') ?? '')
}

function clickMenuItem(label: string): void {
  const item = [...document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')]
    .find(candidate => candidate.getAttribute('aria-label') === label)
  if (!item) throw new Error(`No menu command for "${label}"`)
  item.click()
}

function createData(options: {
  roots?: string[]
  items?: Array<[string, OcNode]>
  children?: Array<[string, string[]]>
} = {}): OcNodeCollection {
  return {
    rootKeys: options.roots ?? ['root'],
    items: new Map(options.items ?? [
      ['root', { label: 'Root', visual: { type: 'icon', icon: 'mdiDatabaseOutline' }, renamable: true }],
    ]),
    children: new Map(options.children ?? []),
  }
}

const RENAME_INPUT = 'input'

describe('OcTree commands', () => {
  let overlayRoot: ReturnType<typeof mount> | null = null

  beforeEach(() => {
    overlayRoot = mount(OverlayGroupRoot, { attachTo: document.body })
  })

  afterEach(() => {
    overlayRoot?.unmount()
    overlayRoot = null
    for (const group of [...overlayGroups.keys()]) disposeGroup(group)
    vi.restoreAllMocks()
    document.body.innerHTML = ''
  })

  it('keeps the rename draft local and commits it on Enter', async () => {
    const data = createData({
      items: [['root', {
        label: 'archive.tar.gz',
        renamable: true,
        renameSelection: { start: 0, end: 11 },
      }]],
    })
    const wrapper = mount(OcTree, { props: { data } })

    await (wrapper.vm as unknown as { beginRename: (key: string) => Promise<void> }).beginRename('root')
    const input = wrapper.get(RENAME_INPUT).element as HTMLInputElement
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, 11])

    await wrapper.get(RENAME_INPUT).setValue('Renamed')
    await wrapper.get(RENAME_INPUT).trigger('keydown', { key: 'Enter' })

    expect(data.items.get('root')?.label).toBe('archive.tar.gz')
    expect(wrapper.emitted('rename-commit')).toEqual([[{ key: 'root', name: 'Renamed' }]])
  })

  it('commits a rename on focus loss and cancels it on Escape', async () => {
    const wrapper = mount(OcTree, { attachTo: document.body, props: { data: createData() } })
    const tree = wrapper.vm as unknown as { beginRename: (key: string) => Promise<void> }

    await tree.beginRename('root')
    await wrapper.get(RENAME_INPUT).setValue('Blurred')
    ;(wrapper.get('.oc-tree__row').element as HTMLElement).focus()
    await wrapper.vm.$nextTick()
    expect(wrapper.emitted('rename-commit')).toEqual([[{ key: 'root', name: 'Blurred' }]])

    await tree.beginRename('root')
    await wrapper.get(RENAME_INPUT).setValue('Cancelled')
    await wrapper.get(RENAME_INPUT).trigger('keydown', { key: 'Escape' })
    expect(wrapper.find(RENAME_INPUT).exists()).toBe(false)
    expect(wrapper.emitted('rename-commit')).toHaveLength(1)
    wrapper.unmount()
  })

  it('emits the rename action instead of renaming until the parent begins the rename', async () => {
    const wrapper = mount(OcTree, {
      attachTo: document.body,
      props: {
        data: createData({
          items: [['root', {
            label: 'Root',
            renamable: true,
            tail: [{ key: 'rename', title: 'Rename', icon: 'mdiPencilOutline' }],
          }]],
        }),
      },
    })

    await wrapper.get('button[aria-label="Rename"]').trigger('click')
    expect(wrapper.find(RENAME_INPUT).exists()).toBe(false)
    expect(wrapper.emitted('action')).toEqual([[
      { key: 'root', actionKey: 'rename', source: 'inline' },
    ]])

    await (wrapper.vm as unknown as { beginRename: (key: string) => Promise<void> }).beginRename('root')
    expect(wrapper.get(RENAME_INPUT).element).toBe(document.activeElement)
    wrapper.unmount()
  })

  it('starts renaming on F2 only for a renamable node', async () => {
    const wrapper = mount(OcTree, { attachTo: document.body, props: { data: createData() } })

    await wrapper.get('.oc-tree__row').trigger('keydown', { key: 'F2' })

    expect(wrapper.get(RENAME_INPUT).element).toBe(document.activeElement)
    expect(wrapper.emitted('rename-commit')).toBeUndefined()
    wrapper.unmount()

    const plain = mount(OcTree, {
      props: { data: createData({ items: [['root', { label: 'Root' }]] }) },
    })
    await plain.get('.oc-tree__row').trigger('keydown', { key: 'F2' })
    expect(plain.find(RENAME_INPUT).exists()).toBe(false)
  })

  it('keeps a declared but disabled command visible', async () => {
    const wrapper = mount(OcTree, {
      props: {
        data: createData({
          items: [['root', {
            label: 'Root',
            tail: [
              'Metadata',
              { key: 'duplicate', title: 'Duplicate', icon: 'mdiNumeric2BoxMultipleOutline' },
              { key: 'delete', title: 'Delete', icon: 'mdiTrashCanOutline', disabled: true, disabledReason: 'Protected' },
            ],
          }]],
        }),
      },
    })

    await wrapper.get('button[aria-label="More actions"]').trigger('click')
    const deleteButton = document.body.querySelector<HTMLButtonElement>('button[aria-label="Delete"]')
    expect(deleteButton?.disabled).toBe(true)

    const duplicate = document.body.querySelector<HTMLButtonElement>('button[aria-label="Duplicate"]')
    duplicate?.click()
    await wrapper.vm.$nextTick()
    expect(wrapper.emitted('action')).toEqual([[
      { key: 'root', actionKey: 'duplicate', source: 'inline' },
    ]])
  })

  describe('row command budget', () => {
    const SLOT = readThemePixels('--oc-size-sm') + readThemePixels('--oc-space-2xs')
    const INDENT = readThemePixels('--oc-indent-step')
    const RESERVED = 160
    const commands = ['a', 'b', 'c'].map(key => ({ key, title: key.toUpperCase(), icon: 'mdiPlus' as const }))
    const buttons = (row: ReturnType<ReturnType<typeof mount>['get']>) =>
      row.findAll('button').map(button => button.attributes('aria-label'))

    async function mountWithWidth(width: number, data: OcNodeCollection, expandedKeys: string[] = []) {
      vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(width)
      const wrapper = mount(OcTree, { props: { data, expandedKeys } })
      await nextTick()
      return wrapper
    }

    afterEach(() => { vi.restoreAllMocks() })

    it('shows commands directly when the tree is wide enough', async () => {
      const wrapper = await mountWithWidth(RESERVED + SLOT * 3, createData({ items: [['root', { label: 'Root', tail: commands }]] }))
      expect(buttons(wrapper.get('.oc-tree__row'))).toEqual(['A', 'B', 'C'])
      wrapper.unmount()
    })

    it('folds from the end as the tree narrows, down to a single more button', async () => {
      const data = createData({ items: [['root', { label: 'Root', tail: commands }]] })
      const narrower = await mountWithWidth(RESERVED + SLOT * 2, data)
      expect(buttons(narrower.get('.oc-tree__row'))).toEqual(['A', 'More actions'])
      narrower.unmount()

      const narrow = await mountWithWidth(100, data)
      expect(buttons(narrow.get('.oc-tree__row'))).toEqual(['More actions'])
      narrow.unmount()
    })

    it('gives deeper rows less room and counts always-visible commands', async () => {
      const wrapper = await mountWithWidth(RESERVED + SLOT * 3, createData({
        items: [
          ['root', { label: 'Root', tail: [{ key: 'pin', title: 'Pin', icon: 'mdiPlus', alwaysVisible: true }, ...commands] }],
          ['child', { label: 'Child', tail: commands }],
        ],
        children: [['root', ['child']]],
      }), ['root'])
      const rows = wrapper.findAll('.oc-tree__row')
      expect(buttons(rows[0]!)).toEqual(['Pin', 'A', 'More actions'])
      // 子行少 ceil(INDENT / SLOT) 格，三个命令放不下时留一格给「更多」。
      const childBudget = 3 - Math.ceil(INDENT / SLOT)
      expect(buttons(rows[1]!)).toEqual([...['A', 'B', 'C'].slice(0, childBudget - 1), 'More actions'])
      wrapper.unmount()
    })

    it('updates when the tree is resized', async () => {
      let notify = () => {}
      vi.stubGlobal('ResizeObserver', class {
        constructor(callback: () => void) { notify = callback }
        observe() {}
        disconnect() {}
      })
      const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(100)
      const wrapper = mount(OcTree, { props: { data: createData({ items: [['root', { label: 'Root', tail: commands }]] }) } })
      expect(buttons(wrapper.get('.oc-tree__row'))).toEqual(['More actions'])

      width.mockReturnValue(RESERVED + SLOT * 3)
      notify()
      await nextTick()
      expect(buttons(wrapper.get('.oc-tree__row'))).toEqual(['A', 'B', 'C'])
      wrapper.unmount()
      vi.unstubAllGlobals()
    })
  })

  it('groups overflowing commands into the row menu and reports the chosen one', async () => {
    const wrapper = mount(OcTree, { props: {
      data: createData({ items: [['root', { label: 'Readable label', tail: [
        { key: 'top', title: 'Move to top', icon: 'mdiFlipToFront' },
        { key: 'up', title: 'Move up', icon: 'mdiArrowUp' },
      ] }]] }),
      actionOverflowTitle: 'Item actions',
    } })

    await wrapper.get('.oc-tree__row').trigger('mouseenter')
    await nextTick()
    await wrapper.get('button[aria-label="Item actions"]').trigger('click')
    expect(menuLabels()).toEqual(['Move to top', 'Move up'])

    clickMenuItem('Move up')
    expect(wrapper.emitted('action')).toContainEqual([{ key: 'root', actionKey: 'up', source: 'inline' }])
    wrapper.unmount()
  })

  it('opens the declared context commands and disposes them with the tree', async () => {
    const wrapper = mount(OcTree, {
      props: {
        data: createData({
          items: [['root', {
            label: 'Root',
            tail: [{
              key: 'more',
              title: 'More',
              children: [
                { key: 'rename', title: 'Rename', icon: 'mdiPencilOutline' },
                { key: 'delete', title: 'Delete', icon: 'mdiTrashCanOutline' },
              ],
            }],
            contextActions: [
              { type: 'divider', key: 'leading' },
              { key: 'rename', title: 'Rename', icon: 'mdiPencilOutline' },
              { type: 'divider', key: 'danger' },
              { type: 'divider', key: 'duplicate-divider' },
              { key: 'delete', title: 'Delete', icon: 'mdiTrashCanOutline' },
              { type: 'divider', key: 'trailing' },
            ],
          }]],
        }),
        selectedKeys: [],
      },
    })

    await wrapper.get('.oc-tree__row').trigger('contextmenu', { clientX: 12, clientY: 18 })
    await flushPromises()
    expect(menuLabels()).toEqual(['Rename', 'Delete'])
    expect(wrapper.emitted('selection-change')?.[0]).toEqual([{
      triggerKey: 'root',
      selectedKeys: ['root'],
    }])

    clickMenuItem('Rename')
    expect(wrapper.emitted('action')?.[0]).toEqual([{
      key: 'root', actionKey: 'rename', source: 'context',
    }])
    await flushPromises()

    await wrapper.get('.oc-tree__row').trigger('contextmenu', { clientX: 12, clientY: 18 })
    await flushPromises()
    expect(document.body.querySelector('[role="menu"]')).not.toBeNull()
    wrapper.unmount()
    await flushPromises()
    expect(document.body.querySelector('[role="menu"]')).toBeNull()
  })

  it('preserves an existing multi-selection when opening the keyboard context menu', async () => {
    const wrapper = mount(OcTree, {
      props: {
        data: createData({
          items: [['root', {
            label: 'Root',
            contextActions: [{ key: 'rename', title: 'Rename' }],
          }]],
        }),
        selectedKeys: ['root', 'other'],
        selectionMode: 'multiple',
      },
    })

    await wrapper.get('.oc-tree__row').trigger('keydown', { key: 'ContextMenu' })
    await flushPromises()

    expect(wrapper.emitted('selection-change')).toBeUndefined()
    expect(wrapper.emitted('action')).toBeUndefined()
    expect(menuLabels()).toEqual(['Rename'])
  })

  it('starts a drag only after 4px and emits the drop candidate', async () => {
    const wrapper = mount(OcTree, {
      attachTo: document.body,
      props: {
        data: createData({
          roots: ['dragged', 'other', 'target'],
          items: [
            ['dragged', { label: 'Dragged', draggable: true }],
            ['other', { label: 'Other', draggable: true }],
            ['target', { label: 'Target' }],
          ],
        }),
        selectedKeys: ['dragged', 'other'],
        selectionMode: 'multiple',
      },
    })
    const draggedRow = wrapper.get('[data-oc-tree-key="dragged"] .oc-tree__row')
    const targetNode = wrapper.get('[data-oc-tree-key="target"]').element as HTMLElement
    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: vi.fn(() => targetNode),
    })
    vi.spyOn(targetNode, 'getBoundingClientRect').mockReturnValue({
      top: 100,
      bottom: 140,
      left: 0,
      right: 200,
      width: 200,
      height: 40,
      x: 0,
      y: 100,
      toJSON: () => ({}),
    })

    await drag(draggedRow.element, [12, 111])
    expect(wrapper.emitted('move')).toBeUndefined()

    // 中途失焦或按 Esc 都不算放下，Esc 也不传给外面。
    await drag(draggedRow.element, [20, 105], () => window.dispatchEvent(new Event('blur')))
    const outerEscape = vi.fn()
    document.addEventListener('keydown', outerEscape)
    await drag(draggedRow.element, [20, 105], () =>
      draggedRow.element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
    document.removeEventListener('keydown', outerEscape)
    expect(outerEscape).not.toHaveBeenCalled()
    expect(wrapper.emitted('move')).toBeUndefined()

    await drag(draggedRow.element, [20, 105])
    expect(wrapper.emitted('move')).toEqual([[
      { keys: ['dragged', 'other'], targetKey: 'target', position: 'before' },
    ]])
    wrapper.unmount()
    Reflect.deleteProperty(document, 'elementFromPoint')
  })

  it('ignores the rows of another tree', async () => {
    const data = createData({ roots: ['shared'], items: [['shared', { label: 'Shared', draggable: true }]] })
    const source = mount(OcTree, { attachTo: document.body, props: { data } })
    const other = mount(OcTree, { attachTo: document.body, props: { data } })
    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true, value: () => other.get('[data-oc-tree-key="shared"]').element,
    })
    await drag(source.get('.oc-tree__row').element, [40, 40])
    expect(source.emitted('move')).toBeUndefined()
    source.unmount()
    other.unmount()
    Reflect.deleteProperty(document, 'elementFromPoint')
  })

  it('keeps the line for a moment after release, drawing it back to where the drag began when nothing was dropped', async () => {
    document.documentElement.style.setProperty('--oc-duration-layout', '60ms')
    const wrapper = mount(OcTree, {
      attachTo: document.body,
      props: { data: createData({ items: [['root', { label: 'Root', draggable: true }]] }), dropRule: () => null },
    })
    Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => document.body })
    await drag(wrapper.get('.oc-tree__row').element, [300, 110])
    await wrapper.vm.$nextTick()
    const head = () => document.body.querySelector('.oc-tree-drag__head')?.getAttribute('transform')
    const released = Number(head()!.match(/translate\(([\d.]+)/)![1])
    expect(document.body.querySelector('.oc-tree-drag.is-closing')).not.toBeNull()
    await vi.waitFor(() => expect(Number(head()!.match(/translate\(([\d.]+)/)![1])).toBeLessThan(released), { interval: 5 })
    await vi.waitFor(() => expect(head()).toBeUndefined())
    wrapper.unmount()
    document.documentElement.style.removeProperty('--oc-duration-layout')
    Reflect.deleteProperty(document, 'elementFromPoint')
  })

  it('says what a drop will do, lands where the rule puts it and refuses what it refuses', async () => {
    const dropRule = vi.fn<OcNodeDropRule>(({ targetKey }) => targetKey === 'file'
      ? { label: 'Into folder', landing: { targetKey: 'folder', position: 'inside' } }
      : { denied: 'Not a folder' })
    const wrapper = mount(OcTree, {
      attachTo: document.body,
      props: {
        dropRule,
        data: createData({
          roots: ['dragged', 'folder', 'file'],
          items: [
            ['dragged', { label: 'Dragged', draggable: true }], ['folder', { label: 'Folder' }], ['file', { label: 'File' }],
          ],
        }),
      },
    })
    const node = (key: string) => wrapper.get(`[data-oc-tree-key="${key}"]`)
    const ghost = () => document.body.querySelector('.oc-tree-drag')
    const label = () => document.body.querySelector('.oc-tree-drag__label')?.textContent?.trim()
    let hovered: string | null = 'file'
    Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => hovered ? node(hovered).element : document.body })

    await drag(node('dragged').get('.oc-tree__row').element, [40, 40], async () => {
      await wrapper.vm.$nextTick()
      expect(label()).toBe('Into folder')
      expect(node('folder').classes()).toContain('is-drop-inside')
      expect(node('file').classes()).not.toContain('is-drop-inside')
      window.dispatchEvent(new PointerEvent('pointermove', { clientX: 41, clientY: 41 }))
      expect(dropRule).toHaveBeenCalledTimes(1)
    })
    expect(wrapper.emitted('move')).toEqual([[{ keys: ['dragged'], targetKey: 'folder', position: 'inside' }]])
    await wrapper.vm.$nextTick()
    expect(ghost()).toBeNull()

    hovered = 'folder'
    await drag(node('dragged').get('.oc-tree__row').element, [40, 40], async () => {
      await wrapper.vm.$nextTick()
      expect(ghost()?.classList).toContain('is-denied')
      expect(label()).toBe('Not a folder')
      dragHintsVisible.value = false
      await wrapper.vm.$nextTick()
      expect(label()).toBeUndefined()
      dragHintsVisible.value = true
    })
    // 拖出自己的树，规则没机会说理由，用默认的那句。
    hovered = null
    await drag(node('dragged').get('.oc-tree__row').element, [40, 40], async () => {
      await wrapper.vm.$nextTick()
      expect(label()).toBe('app.menu.dropDenied')
    })
    expect(wrapper.emitted('move')).toHaveLength(1)
    wrapper.unmount()
    Reflect.deleteProperty(document, 'elementFromPoint')
  })

  it('lets a place outside the tree take the drag: it says what will happen and is told where it was let go', async () => {
    const wrapper = mount(OcTree, {
      attachTo: document.body,
      props: { data: createData({ items: [['root', { label: 'Root', draggable: true }]] }), dropRule: () => ({ denied: 'Stay out' }) },
    })
    const canvas = document.body.appendChild(document.createElement('div'))
    let under: Element = canvas
    Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => under })
    let answer: OcNodeDropPlan | OcNodeDropRefusal | null = { label: 'Put here' }
    const zone = { contains: (element: Element) => element === canvas, onHover: vi.fn(() => answer), onDrop: vi.fn(), onExit: vi.fn() }
    const unregister = registerNodeDropZone(zone)
    const label = () => document.body.querySelector('.oc-tree-drag__label')?.textContent?.trim()
    const row = wrapper.get('.oc-tree__row').element

    await drag(row, [300, 40], async () => {
      await wrapper.vm.$nextTick()
      expect(label()).toBe('Put here')
      // 落点自己随位置变，同一个地方也每次都问
      window.dispatchEvent(new PointerEvent('pointermove', { clientX: 310, clientY: 45 }))
      expect(zone.onHover).toHaveBeenLastCalledWith(['root'], { x: 310, y: 45 })
      expect(zone.onExit).not.toHaveBeenCalled()
    })
    expect(zone.onDrop).toHaveBeenCalledTimes(1)
    expect(zone.onExit).toHaveBeenCalledTimes(1)
    expect(zone.onDrop.mock.invocationCallOrder[0]).toBeLessThan(zone.onExit.mock.invocationCallOrder[0]!)
    expect(wrapper.emitted('move')).toBeUndefined()

    // 说不能放、按了 Esc、又拖回树上，都不算放下
    answer = { denied: 'No room' }
    await drag(row, [300, 40], async () => {
      await wrapper.vm.$nextTick()
      expect(label()).toBe('No room')
    })
    answer = { label: 'Put here' }
    await drag(row, [300, 40], () => row.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
    await drag(row, [300, 40], async () => {
      under = row
      window.dispatchEvent(new PointerEvent('pointermove', { clientX: 20, clientY: 120 }))
      await wrapper.vm.$nextTick()
      expect(label()).toBe('Stay out')
    })
    expect(zone.onDrop).toHaveBeenCalledTimes(1)
    expect(zone.onExit).toHaveBeenCalledTimes(4)

    under = canvas
    unregister()
    await drag(row, [300, 40], async () => {
      await wrapper.vm.$nextTick()
      expect(label()).toBe('app.menu.dropDenied')
    })
    wrapper.unmount()
    Reflect.deleteProperty(document, 'elementFromPoint')
  })

  it('reports an external drop on the hovered row', async () => {
    const wrapper = mount(OcTree, {
      attachTo: document.body,
      props: {
        data: createData({
          roots: ['folder', 'file'],
          items: [
            ['folder', { label: 'Folder' }],
            ['file', { label: 'File' }],
          ],
        }),
        externalDrop: true,
      },
    })
    const folderNode = wrapper.get('[data-oc-tree-key="folder"]').element as HTMLElement
    Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: vi.fn(() => folderNode) })
    vi.spyOn(folderNode, 'getBoundingClientRect').mockReturnValue({
      x: 0, y: 100, top: 100, bottom: 140, left: 0, right: 200, width: 200, height: 40,
      toJSON: () => ({}),
    })
    await wrapper.vm.$nextTick()

    emitPlatformDragDrop({ type: 'enter', paths: ['D:/textures/tile.png'], position: { x: 10, y: 120 } })
    await wrapper.vm.$nextTick()
    emitPlatformDragDrop({ type: 'drop', paths: ['D:/textures/tile.png'], position: { x: 10, y: 120 } })

    expect(wrapper.emitted('external-drop')).toEqual([[
      { targetKey: 'folder', position: 'inside', payload: ['D:/textures/tile.png'] },
    ]])
    wrapper.unmount()
    Reflect.deleteProperty(document, 'elementFromPoint')
  })

  it('leaves external drops to the window when it has not opted in', async () => {
    const unhandled = vi.fn()
    const disposeUnhandled = registerUnhandledExternalDrop(unhandled)
    const wrapper = mount(OcTree, {
      attachTo: document.body,
      props: { data: createData({ roots: ['folder'], items: [['folder', { label: 'Folder' }]] }) },
    })
    const folderNode = wrapper.get('[data-oc-tree-key="folder"]').element as HTMLElement
    Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: vi.fn(() => folderNode) })
    await wrapper.vm.$nextTick()

    emitPlatformDragDrop({ type: 'enter', paths: ['D:/textures/tile.png'], position: { x: 10, y: 10 } })
    emitPlatformDragDrop({ type: 'drop', paths: ['D:/textures/tile.png'], position: { x: 10, y: 10 } })

    expect(wrapper.emitted('external-drop')).toBeUndefined()
    expect(unhandled).toHaveBeenCalledWith(['D:/textures/tile.png'])
    wrapper.unmount()
    disposeUnhandled()
    Reflect.deleteProperty(document, 'elementFromPoint')
  })
})
