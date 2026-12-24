// @vitest-environment node
// 跑 docs/octable/cases.json 里的共享用例（Rust 主机也跑同一份）。
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { applyOcstateOps, type OcstateOp } from './ocstateOps'
import type { OcstateDocument } from './ocstate'

type Case = { name: string; state: OcstateDocument; do: OcstateOp[] } & (
  | { result: OcstateDocument; error?: undefined; nameInvolved?: undefined }
  | { error: string; nameInvolved?: string; result?: undefined }
)

const { cases } = JSON.parse(readFileSync('../docs/octable/cases.json', 'utf8')) as { cases: Case[] }

describe('ocstate shared cases', () => {
  for (const c of cases) {
    it(c.name, () => {
      const document = structuredClone(c.state)
      const outcome = applyOcstateOps(document, c.do)
      if (c.error === undefined) {
        expect(outcome).toEqual({ ok: true })
        expect(document).toEqual(c.result)
      } else {
        expect(outcome).toEqual({ ok: false, error: c.error, name: c.nameInvolved })
      }
    })
  }
})
