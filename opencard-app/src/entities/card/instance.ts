/** Blueprint instance override projection for Card documents. */
import type {
    CardBlock,
    CardDocument,
    CardInstanceRecord,
} from './model'
import { cloneAdditionalFieldDefinitions } from './model'

/** 卡牌上填的数量；填的不是数时算一张。 */
export function amountOf(instance: CardInstanceRecord | null): number {
  const amount = Math.floor(Number(instance?.amount ?? 1))
  return Number.isFinite(amount) && amount >= 0 ? amount : 1
}

export function isInstanceBlockFieldOverridable(fieldKey: string): boolean {
    return fieldKey !== 'name'
}

/** 把一张卡的覆写叠到块上：有值的替换，`null` 的移除，字段随后按缺失走属性默认值。 */
export function applyBlockOverrides<T extends object>(
    record: T,
    overrides: CardInstanceRecord['data'][string] | undefined,
): T {
    const projected = { ...record } as Record<string, unknown>
    for (const [fieldKey, value] of Object.entries(overrides ?? {})) {
        if (fieldKey === 'additionalFieldDefinition' || !isInstanceBlockFieldOverridable(fieldKey)) continue
        if (value === null) delete projected[fieldKey]
        else projected[fieldKey] = value
    }
    return projected as T
}

/**
 * 一张牌的覆写按叠加顺序排开：先按顺序叠继承的卡牌，最后是它自己，每张只叠一次。
 * 指向不存在的牌、或绕回自己的那一条直接忽略。
 */
export function resolveInstanceLayers(
    document: Pick<CardDocument, 'instances'>,
    instance: CardInstanceRecord,
): CardInstanceRecord[] {
    const layers: CardInstanceRecord[] = []
    const visited = new Set<string>()
    const visit = (current: CardInstanceRecord): void => {
        visited.add(current.id)
        for (const id of current.extends ?? []) {
            const parent = visited.has(id) ? undefined : document.instances.find(candidate => candidate.id === id)
            if (parent) visit(parent)
        }
        layers.push(current)
    }
    visit(instance)
    return layers
}

/** 把继承来的覆写并进这张牌，之后的投影只需要看它自己的 `data`。 */
export function resolveInstance(
    document: Pick<CardDocument, 'instances'>,
    instance: CardInstanceRecord,
): CardInstanceRecord {
    if (!instance.extends?.length) return instance
    const data: CardInstanceRecord['data'] = {}
    for (const layer of resolveInstanceLayers(document, instance)) {
        for (const [blockId, fields] of Object.entries(layer.data)) data[blockId] = { ...data[blockId], ...fields }
    }
    return { ...instance, data }
}

/** 抛开这张牌自己的覆写，这个字段的值来自哪张继承的卡牌；来自蓝图时是 undefined。 */
export function findInheritedSource(
    layers: readonly CardInstanceRecord[],
    blockId: string,
    fieldKey: string,
): CardInstanceRecord | undefined {
    return layers.slice(0, -1).reverse()
        .find(layer => Object.prototype.hasOwnProperty.call(layer.data[blockId] ?? {}, fieldKey))
}

function mergeBlockOverride(source: CardBlock, instance: CardInstanceRecord): CardBlock {
    const block = applyBlockOverrides(source, instance.data[source.id])

    switch (block.type) {
        case 'simple-container-block':
            return {
                ...block,
                additionalFieldDefinition: cloneAdditionalFieldDefinitions(block.additionalFieldDefinition),
                children: block.children.map((child) => ({
                    location: { ...child.location },
                    block: mergeBlockOverride(child.block, instance),
                })),
            }
        case 'flow-container-block':
            return {
                ...block,
                additionalFieldDefinition: cloneAdditionalFieldDefinitions(block.additionalFieldDefinition),
                children: block.children.map((child) => ({
                    location: { ...child.location },
                    block: mergeBlockOverride(child.block, instance),
                })),
            }
        // 叶子块只做一层覆盖；旧文档里已并入文本块的类型也走这里。
        default:
            return {
                ...block,
                additionalFieldDefinition: cloneAdditionalFieldDefinitions(block.additionalFieldDefinition),
            }
    }
}

export function applyInstance(
    document: CardDocument,
    source: CardInstanceRecord | null,
): CardDocument {
    if (!source) {
        return document
    }
    const instance = resolveInstance(document, source)

    return {
        ...document,
        faces: {
            front: {
                ...document.faces.front,
                children: document.faces.front.children.map((child) => ({
                    location: { ...child.location },
                    block: mergeBlockOverride(child.block, instance),
                })),
            },
            back: {
                ...document.faces.back,
                children: document.faces.back.children.map((child) => ({
                    location: { ...child.location },
                    block: mergeBlockOverride(child.block, instance),
                })),
            },
        },
    }
}
