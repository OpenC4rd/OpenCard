<!-- 自定义块预览：把一个 .ocblock 文件单独画在画布中央，只看不改。 -->
<template>
  <div class="custom-block-preview-editor">
    <CardViewport v-if="preview" ref="viewport" :face="preview.document.faces.front"
      :resource-context="preview.resources" readonly :show-info="false"
      @viewport-transform-change="scale = $event.scale" />
    <OcEmpty v-else icon="mdiToyBrickOutline" tone="muted" fill>{{ t('cardDesigner.customBlock.previewUnavailable') }}</OcEmpty>
    <OcOverlayToolbar v-if="preview" class="custom-block-preview-editor__controls"
      :label="t('cardDesigner.customBlock.previewControls')" :items="toolbarItems"
      @select="handleToolbar" @change="handleToolbar" />
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { createCardFace, createCustomBlock, type CardDocument } from '../../entities/card/model'
import CardViewport from '../../features/card-rendering/components/CardViewport.vue'
import { prepareCardRender } from '../../features/card-rendering/renderPipeline'
import type { EditorProps } from '../../features/editor-runtime/editorProtocol'
import { useProjectStore } from '../../features/workspace/store/projectStore'
import { getPathBasename } from '../../shared/model/filePath'
import type { EditorPresentation } from '../../shared/ui/editorPresentation.types'
import { SCREEN_PIXELS_PER_MM } from '../../shared/ui/viewport/viewportNavigation'
import OcEmpty from '../base/OcEmpty.vue'
import OcOverlayToolbar from '../standard/OcOverlayToolbar.vue'
import { createViewportToolbarItems, handleViewportToolbar } from '../standard/overlayToolbarItems'

const BLOCK_ID = 'custom-block-preview'

const props = defineProps<EditorProps>()
const { t } = useI18n()
const { getRelativeProjectPathIfInside, projectPath, renderEnvironment } = useProjectStore()
const viewport = ref<InstanceType<typeof CardViewport> | null>(null)
const scale = ref(SCREEN_PIXELS_PER_MM)
const filePath = computed(() => props.session.state.path ?? '')

const preview = computed(() => {
  const source = projectPath.value && filePath.value ? getRelativeProjectPathIfInside(filePath.value) : null
  if (!source || !renderEnvironment.value.customBlockCatalog?.resolve(source, '')) return null
  const document: CardDocument = {
    type: 'card-document', id: BLOCK_ID, version: '1', width: '127', height: '85', instances: [],
    faces: {
      front: createCardFace({
        id: `${BLOCK_ID}-front`,
        background: 'transparent',
        children: [{
          block: createCustomBlock({ id: BLOCK_ID, source }),
          location: { id: `${BLOCK_ID}-location`, type: 'simple-container-location', anchor: 'cc', x: '0px', y: '0px' },
        }],
      }),
      back: createCardFace({ id: `${BLOCK_ID}-back` }),
    },
  }
  return prepareCardRender({
    document, instance: null, resourceRootPath: projectPath.value, sourceFilePath: filePath.value,
    environment: renderEnvironment.value,
  })
})
watch([filePath, () => Boolean(preview.value)], async () => {
  await nextTick()
  viewport.value?.fitView()
}, { immediate: true })

const toolbarItems = computed(() => createViewportToolbarItems(scale.value / SCREEN_PIXELS_PER_MM, {
  zoomOut: t('cardDesigner.shortcuts.zoomOut'),
  scale: t('app.menu.zoomLevel'),
  fit: t('cardDesigner.shortcuts.fitViewport'),
  zoomIn: t('cardDesigner.shortcuts.zoomIn'),
}))
function handleToolbar(payload: { key: string, value?: string }): void {
  handleViewportToolbar(payload, scale.value / SCREEN_PIXELS_PER_MM, {
    zoomBy: factor => viewport.value?.zoomBy(factor),
    reset: () => viewport.value?.fitView(),
  })
}

const presentation = computed<EditorPresentation>(() => ({
  title: getPathBasename(filePath.value),
  description: t('fileTypes.opencardCustomBlock'),
  icon: 'mdiToyBrickOutline',
  iconTone: 'block-simple-container',
}))
defineExpose({ presentation })
</script>

<style scoped>
.custom-block-preview-editor {
  position: relative;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
}

.custom-block-preview-editor__controls {
  position: absolute;
  left: 50%;
  bottom: var(--oc-space-xs);
  transform: translateX(-50%);
}
</style>
