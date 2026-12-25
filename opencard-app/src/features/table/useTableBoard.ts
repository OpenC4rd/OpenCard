/** 连着主机的牌桌，给画布用：图片下好了才给地址，动作都交给主机。 */
import { computed } from 'vue'
import { ownEntry } from '../../entities/ocstate/ocstate'
import { buildOcstateScene } from '../../entities/ocstate/ocstateScene'
import type { OcstateBoard, OcstateSeat } from '../ocstate/ocstateBoard'
import { boardWhile, heldNodes, looseItem, tableItem } from '../ocstate/ocstateDrop'
import { placeScene } from '../ocstate/ocstateGeometry'
import { withImageSources, type ObjectFile } from '../ocstate/useObjectFiles'
import type { TableClient } from './tableClient'
import type { TableHeld } from './tableProtocol'

const ORIGIN = { x: 0, y: 0 }

/** `files` 是从自己项目里来的物体，按牌桌里的键；别人的牌桌没有。 */
export function useTableBoard(
  client: TableClient, files: () => ReadonlyMap<string, ObjectFile>, t: (key: string, params?: Record<string, unknown>) => string,
): OcstateBoard {
  const definitions = computed(() => client.document.value?.objects)
  // 单独算：动桌上的东西时物体没变，不用每次重做
  const objects = computed(() => {
    const loaded = client.loadedAssets.value
    // 没下好的当作没有图，先画空框
    return Object.fromEntries(Object.entries(definitions.value ?? {})
      .map(([key, object]) => [key, withImageSources(object, hash => (loaded.has(hash) ? client.assetUrl(hash) : ''))]))
  })
  const document = computed(() => client.document.value && { ...client.document.value, objects: objects.value })
  const whole = computed(() => {
    const scene = document.value && buildOcstateScene(document.value)
    return scene?.root ? placeScene(scene.root) : null
  })

  // ---- 别人手里的 ----
  // 别人拖着时位置一直在变，拿着什么没变；比较文字，就不用每次重画整张桌子
  const taken = computed(() => JSON.stringify(client.held.value.map(({ by, ids }) => ({ by, ids }))))
  const lifted = computed(() => {
    const [current, table] = [document.value, whole.value]
    if (!current || !table) return []
    return (JSON.parse(taken.value) as TableHeld[]).map(({ by, ids }) => {
      const items = ids.filter(id => ownEntry(current.entities, id)).map(id => tableItem(table, id, ORIGIN) ?? looseItem(current, id))
      return { by, items, nodes: heldNodes(items) }
    }).filter(({ items }) => items.length)
  })

  // 延迟一变名单就重来一份，名字没变时不用重画
  const names = computed(() => JSON.stringify(client.players.value.map(({ id, name }) => [id, name])))
  const nameOf = computed(() => new Map(JSON.parse(names.value) as [string, string][]))
  const seat: OcstateSeat = {
    get you() { return client.you.value },
    get host() { return Boolean(client.players.value.find(({ id }) => id === client.you.value)?.host) },
    describe: player => (!player ? t('tablePlay.unclaimed')
      : player === client.you.value ? t('tablePlay.myPanel') : t('tablePlay.panel', { name: nameOf.value.get(player) ?? player })),
  }
  return {
    document,
    table: computed(() => {
      const items = lifted.value.flatMap(hand => hand.items)
      return whole.value && items.length ? placeScene(boardWhile(whole.value.root, items, null)) : whole.value
    }),
    hands: computed(() => lifted.value.map((hand) => {
      const { x = 0, y = 0 } = client.held.value.find(({ by }) => by === hand.by) ?? {}
      return { ...hand, x, y, name: client.players.value.find(({ id }) => id === hand.by)?.name ?? '' }
    })),
    seat,
    hold: client.hold,
    outcome: client.outcome,
    ready: computed(() => Boolean(document.value)),
    commit: ({ ops }) => (client.act(ops) ? { ok: true } : { ok: false, error: 'offline' }),
    objectFile: key => files().get(key ?? '') ?? null,
  }
}
