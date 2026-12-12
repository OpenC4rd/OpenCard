import { ref } from 'vue'

/**
 * 当前界面语言（如 `zh-CN`）。由 i18n 在启动和切换语言时写入，其他层只读：
 * 项目字典据此自动选语言，又不必直接依赖应用的 i18n 实例。
 */
export const interfaceLanguage = ref('')
