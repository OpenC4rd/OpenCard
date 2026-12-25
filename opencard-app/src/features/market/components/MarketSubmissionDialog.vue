<!-- 业务 投稿说明：文件和投稿页面都准备好以后，告诉用户剩下要自己做的几步。 -->
<template>
  <OcDialog :open="open" :title="t('market.submission.title')" :description="submission?.coordinate"
    @request-close="emit('close')">
    <ol v-if="submission?.attachmentPath" class="market-submission">
      <li>{{ t('market.submission.signIn') }}</li>
      <li>{{ t('market.submission.attach', { file: getPathBasename(submission.attachmentPath) }) }}</li>
      <li>{{ t('market.submission.publish') }}</li>
    </ol>
    <OcText v-else-if="submission" as="p">{{ t('market.submission.tooLarge') }}</OcText>
    <template #footer-start>
      <OcButton v-if="submission?.attachmentPath" icon="mdiFolderOpenOutline" @click="emit('reveal')">
        {{ t('packageManager.reveal') }}
      </OcButton>
    </template>
    <template #footer>
      <OcButton icon="mdiOpenInNew" @click="emit('open-page')">{{ t('market.submission.openPage') }}</OcButton>
      <OcButton variant="solid" @click="emit('close')">{{ t('market.submission.close') }}</OcButton>
    </template>
  </OcDialog>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import OcButton from '../../../components/base/OcButton.vue'
import OcText from '../../../components/base/OcText.vue'
import OcDialog from '../../../components/standard/OcDialog.vue'
import { getPathBasename } from '../../../shared/model/filePath'
import type { MarketSubmission } from '../services/marketService'

defineOptions({ name: 'MarketSubmissionDialog' })

defineProps<{ open: boolean; submission: MarketSubmission | null }>()
const emit = defineEmits<{ close: []; reveal: []; 'open-page': [] }>()
const { t } = useI18n()
</script>

<style scoped>
.market-submission {
  display: flex;
  flex-direction: column;
  gap: var(--oc-space-sm);
  list-style-position: inside;
}
</style>
