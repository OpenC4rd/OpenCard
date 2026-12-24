import { mount } from '@vue/test-utils'
import { shallowRef } from 'vue'
import { expect, it, vi } from 'vitest'
import TableJoinDialog from '../../table/TableJoinDialog.vue'
import type { TableClient, TableStatus } from '../../table/tableClient'
import TestPageContent from './TestPageContent.vue'

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('../../table/TablePlayer.vue', () => ({ default: { template: '<div class="player" />' } }))

function show(status: TableStatus | null, { refusal = '', seated = false, starting = false } = {}) {
  const client = status && { id: 1, status: shallowRef(status), refusal: shallowRef(refusal), document: shallowRef(seated ? {} : null) }
  return mount(TestPageContent, { props: {
    client: client as unknown as TableClient | null, starting, name: '', objects: new Map(), exportBusy: false, invites: [],
    objectSources: { fingerprints: vi.fn(), refresh: vi.fn(), open: vi.fn() }, emptyText: 'pick one', onJoin: vi.fn(),
  } })
}

it('says what is going on whenever there is no table to show', () => {
  expect(show(null).text()).toContain('pick one')
  expect(show(null).find('button').exists()).toBe(true)
  // 正在连的时候别让人再点一次
  for (const [wrapper, text] of [[show(null, { starting: true }), 'starting'], [show('connecting'), 'connecting']] as const) {
    expect(wrapper.text()).toBe(`tablePlay.${text}`)
    expect(wrapper.find('button').exists()).toBe(false)
  }
  expect(show('failed').text()).toContain('tablePlay.failed')
  expect(show('refused', { refusal: 'full' }).text()).toContain('tablePlay.refused.full')
  expect(show('refused', { refusal: 'new-reason' }).text()).toContain('tablePlay.refused.other')
  expect(show('closed', { seated: true }).text()).toContain('tablePlay.closed')
})

it('keeps the table in sight while reconnecting', () => {
  expect(show('offline', { seated: true }).find('.player').exists()).toBe(true)
})

it('takes an invite and a nickname, and points out an address that is not one', async () => {
  const wrapper = mount(TableJoinDialog, {
    props: { open: true, name: '小明' },
    global: { stubs: { OcDialog: {
      emits: ['submit'], template: '<form @submit.prevent="$emit(\'submit\')"><slot /><slot name="footer" /></form>',
    } } },
  })
  const [address, nickname] = wrapper.findAll('input')
  expect(nickname!.element.value).toBe('小明')
  await address!.setValue('192.168.1.5')
  await wrapper.get('form').trigger('submit')
  expect(wrapper.text()).toContain('tablePlay.addressInvalid')
  expect(wrapper.emitted('join')).toBeUndefined()
  await address!.setValue('http://192.168.1.5:17326/?code=482915')
  await wrapper.get('form').trigger('submit')
  expect(wrapper.emitted('join')).toEqual([[{ base: 'http://192.168.1.5:17326', code: '482915' }, '小明']])
})
