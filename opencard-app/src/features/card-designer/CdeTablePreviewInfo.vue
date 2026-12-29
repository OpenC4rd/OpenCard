<!-- 数据表页悬浮卡旁的卡牌名：和设计模式的卡面信息同款淡显文字，悬停变清晰。 -->
<template>
  <section class="oc-info-text" :aria-label="t('cardDesigner.info.title')">{{ cardName }}</section>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import '../../shared/ui/infoText.css'

defineProps<{ cardName: string }>()
const { t } = useI18n()
</script>
