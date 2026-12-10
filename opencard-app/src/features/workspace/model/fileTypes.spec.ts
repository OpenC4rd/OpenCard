// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { resolveEntryIcon } from './fileTypes'

describe('resolveEntryIcon', () => {
  it('shows an object folder as an object wherever it is, open or closed', () => {
    const object = { icon: 'mdiCubeUnfolded', tone: 'file-opencard' }
    expect(resolveEntryIcon('objects/Fire.ocobject', true)).toEqual(object)
    expect(resolveEntryIcon('/p/Fire.OCOBJECT', true, true)).toEqual(object)
    // 改动列表里未跟踪的文件夹以 `/` 结尾，没有目录信息。
    expect(resolveEntryIcon('objects/Fire.ocobject/', false)).toEqual(object)
    expect(resolveEntryIcon('objects', true).icon).toBe('mdiFolder')
    expect(resolveEntryIcon('Fire.ocobject/object.json', false).icon).not.toBe(object.icon)
  })
})
