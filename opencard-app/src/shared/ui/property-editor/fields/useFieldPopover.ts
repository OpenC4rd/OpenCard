import { ref, useId, watch } from 'vue'
import { useOverlayDismiss } from '../../useOverlayDismiss'

interface UseFieldPopoverOptions {
  isReadonly?: () => boolean | undefined
  onOpen?: () => void
}

export function useFieldPopover(prefix: string, options: UseFieldPopoverOptions = {}) {
  const rootRef = ref<HTMLElement | null>(null)
  const triggerRef = ref<HTMLButtonElement | null>(null)
  const pickerId = `${prefix}-${useId().replace(/:/g, '')}`
  const open = ref(false)

  function openPopover(): void {
    if (options.isReadonly?.()) return
    options.onOpen?.()
    open.value = true
  }

  function togglePopover(): void {
    if (options.isReadonly?.()) return
    if (open.value) closePopover(false)
    else openPopover()
  }

  function closePopover(restoreFocus = false): void {
    open.value = false
    if (restoreFocus) triggerRef.value?.focus()
  }

  function handleTriggerKeydown(event: KeyboardEvent): void {
    if (options.isReadonly?.()) return
    if (event.key === 'ArrowDown' || event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      openPopover()
    } else if (event.key === 'Escape' && open.value) {
      event.preventDefault()
      event.stopPropagation()
      closePopover(true)
    }
  }

  useOverlayDismiss(() => open.value, () => rootRef.value, () => closePopover(false))

  if (options.isReadonly) {
    watch(options.isReadonly, readonly => {
      if (readonly) closePopover(false)
    })
  }

  return {
    rootRef,
    triggerRef,
    pickerId,
    open,
    openPopover,
    togglePopover,
    closePopover,
    handleTriggerKeydown,
  }
}
