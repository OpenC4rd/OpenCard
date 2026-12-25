/** 测试共用的一个集市包。 */
import { normalizeMarketIndex, type MarketPackage } from './model/marketIndex'

export const digest = (seed: number): string => seed.toString(16).padStart(64, '0')

export function marketPackage(
  name: string, versions: Record<string, unknown>[], repository = 'OpenC4rd/packages',
): MarketPackage {
  return normalizeMarketIndex(repository, { packages: [{
    author: 'alice', name, contributor: 'octocat',
    versions: versions.map((over, index) => ({
      version: '1.0.0', url: 'https://example.com/a.ocpack', size: 1000, sha256: digest(index + 1), fingerprint: digest(index + 1), ...over,
    })),
  }] })![0]!
}
