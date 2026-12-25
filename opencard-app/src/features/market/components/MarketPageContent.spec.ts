import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { describe, expect, it } from 'vitest'
import OcSelect from '../../../components/standard/OcSelect.vue'
import enUS from '../../../locales/en-US'
import { digest, marketPackage } from '../marketTestData'
import MarketPageContent from './MarketPageContent.vue'

const theme = marketPackage('theme', [
  { title: 'Theme', version: '1.1.0', verified: true, issue: 7, fingerprint: digest(11) }, { title: 'Theme', fingerprint: digest(10) },
])
const tokens = marketPackage('tokens', [{ title: 'Tokens', fingerprint: digest(20) }], 'club/market')

function mountPage(props: Partial<InstanceType<typeof MarketPageContent>['$props']> = {}) {
  return mount(MarketPageContent, {
    props: {
      packages: [theme, tokens], loading: false, error: null, query: '', selectedKey: '', selectedVersion: '',
      storedPackages: [], downloads: new Map(), installing: [], project: null, ...props,
    },
    global: {
      plugins: [createI18n({ legacy: false, locale: 'en-US', messages: { 'en-US': enUS } })],
    },
  })
}
type Page = ReturnType<typeof mountPage>
const button = (page: Page, text: string) => page.findAll('button').find(item => item.text().includes(text))!
const badges = (page: Page, key: string) => page.get(`[data-market-key="${key}"]`).findAll('[role="img"]')
  .map(item => item.attributes('aria-label')).filter(label => label)

describe('MarketPageContent', () => {
  it('marks verified, downloaded and outdated packages', () => {
    const stored = (coordinate: string, seed: number) => ({ path: `/${seed}`, title: '', coordinate, fingerprint: digest(seed) })
    const page = mountPage({ storedPackages: [stored('alice/theme@1.0.0', 10), stored('alice/tokens@1.0.0', 20)] })
    expect(badges(page, theme.key)).toEqual(['Verified by the maintainers of Official market', 'New version 1.1.0'])
    expect(badges(page, tokens.key)).toEqual(['Downloaded'])
  })

  it('opens a match, downloads it and goes back to the shelf', async () => {
    const page = mountPage({ query: 'TOKENS' })
    expect(page.findAll('[data-market-key]')).toHaveLength(1)
    await page.get('[data-market-key]').trigger('click')
    expect(page.emitted('select')).toEqual([[tokens.key, '']])
    await page.setProps({ selectedKey: tokens.key })
    expect(page.text()).toContain('Not verified')
    expect(page.text()).not.toContain('Add to project')
    await button(page, 'Download').trigger('click')
    expect(page.emitted('download')).toEqual([[tokens.latest]])
    await button(page, 'Back to market').trigger('click')
    expect(page.emitted('select')).toEqual([[tokens.key, ''], ['', '']])
  })

  it('opens the submission of a version', async () => {
    const page = mountPage({ selectedKey: theme.key })
    await button(page, 'View on GitHub').trigger('click')
    expect(page.emitted('open-page')).toEqual([['https://github.com/OpenC4rd/packages/issues/7']])
  })

  it('switches versions and tells which one the project has', async () => {
    const page = mountPage({ selectedKey: theme.key, project: { fingerprints: [digest(10)], coordinates: ['alice/theme@1.0.0'] } })
    expect(page.text()).toContain('The project already has 1.0.0.')
    await button(page, 'Add to project').trigger('click')
    expect(page.emitted('install')).toEqual([[theme.latest]])
    page.getComponent(OcSelect).vm.$emit('update:modelValue', '1.0.0')
    expect(page.emitted('select')).toEqual([[theme.key, '1.0.0']])
    await page.setProps({ selectedKey: theme.key, selectedVersion: '1.0.0' })
    expect(button(page, 'In project').attributes('disabled')).toBeDefined()
    expect(page.text()).not.toContain('already has')
  })

  it('explains loading, failure, emptiness and no match', async () => {
    const page = mountPage({ packages: [], loading: true })
    expect(page.find('[aria-label="Loading the market"]').exists()).toBe(true)
    await page.setProps({ loading: false, error: 'offline' })
    expect(page.text()).toContain('Could not reach the market')
    await button(page, 'Retry').trigger('click')
    expect(page.emitted('retry')).toHaveLength(1)
    await page.setProps({ error: null })
    expect(page.text()).toContain('No packages here yet.')
    await page.setProps({ packages: [theme], query: 'zzz' })
    expect(page.text()).toContain('No matching packages.')
  })
})
