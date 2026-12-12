import { h, render, watch } from 'vue';
import { activeDialogRoot, isOverlayRootActive, resolveOverlayRoot } from '../overlayScope';
import OcInlineMarkup from '../../../components/standard/OcInlineMarkup.vue';

const TOOLTIP_LAYER_ID = 'oc-tooltip-layer';
const TOOLTIP_GAP = 10;
const TOOLTIP_EDGE_PADDING = 8;
/** 盒子比裁剪它的祖先宽出这么多像素才算被切掉，避免边框与取整在这儿误判。 */
const TOOLTIP_CLIP_TOLERANCE = 1;
/** 文字实际宽度与盒子宽度比较时的舍入误差。 */
const TOOLTIP_SUBPIXEL_TOLERANCE = 0.05;
const TOOLTIP_POINTER_DELAY_MS = 350;
/**
 * How long one group stays warm after its last tooltip was shown. Inside that window the next
 * sibling tooltip appears immediately; it also keeps the warm state from outliving a pause.
 */
const TOOLTIP_WARM_WINDOW_MS = 400;
/**
 * Gap tolerance while the pointer crosses a non-tooltip area inside a warm group, so the tooltip
 * bridges the gap instead of blinking out and back in.
 */
const TOOLTIP_GROUP_GAP_MS = 80;
const TOOLTIP_INIT_FLAG = '__oc_tooltip_initialized__';

/** Attribute declaring the preferred side of the anchor; nearest declaring element wins. */
const TOOLTIP_PLACEMENT_ATTRIBUTE = 'data-tooltip-placement';

/** Follow the pointer (default) or anchor to the target; nearest declaration wins. */
const TOOLTIP_ANCHOR_ATTRIBUTE = 'data-tooltip-anchor';

/**
 * Attribute marking one interaction region. Controls sharing a declaring element share the warm
 * window, so moving between them (toolbar buttons, node tail actions) swaps instantly. Without a
 * declaration each control is its own group, which keeps the plain per-control delay.
 */
const TOOLTIP_GROUP_ATTRIBUTE = 'data-tooltip-group';

/** Side of the anchor the tooltip is drawn on. */
type TooltipPlacement = 'top' | 'bottom' | 'left' | 'right';

const TOOLTIP_PLACEMENTS: readonly TooltipPlacement[] = ['top', 'bottom', 'left', 'right'];

/**
 * Vertical placement is the default: horizontally adjacent controls (toolbars, list rows, node tail
 * actions, field rows) are the ones a tooltip would otherwise cover.
 */
const DEFAULT_TOOLTIP_PLACEMENT: TooltipPlacement = 'bottom';

/** Sides to try in order; the opposite side comes first, the remaining axis last. */
const TOOLTIP_PLACEMENT_FALLBACKS: Record<TooltipPlacement, readonly TooltipPlacement[]> = {
  top: ['top', 'bottom', 'right', 'left'],
  bottom: ['bottom', 'top', 'right', 'left'],
  left: ['left', 'right', 'top', 'bottom'],
  right: ['right', 'left', 'top', 'bottom'],
};

type TooltipBox = Pick<DOMRect, 'left' | 'top' | 'right' | 'bottom'>;
type TooltipSize = Pick<DOMRect, 'width' | 'height'>;
type TooltipAnchor = { left: number; top: number };

/**
 * 一次命中调查的结果。最里面声明提示的那个元素优先，但"文字其实放得下"的那个是透明的：
 * 它不该挡住外面那层的提示；而它也确实声明过提示，所以还得告诉调用方"这段文字不需要提示"，
 * 好把已经亮着的收起来 —— 与从未声明提示的普通元素区别开。
 */
type TooltipHit = { target: HTMLElement | null; declared: boolean };

function resolveTooltipHit(target: EventTarget | null): TooltipHit {
  if (!(target instanceof Element)) {
    return { target: null, declared: false };
  }

  let declared = false;
  for (let candidate: Element | null = target; candidate; candidate = candidate.parentElement) {
    declared ||= candidate.hasAttribute('data-tooltip');
    if (candidate instanceof HTMLElement && getTooltipText(candidate)) return { target: candidate, declared };
  }

  return { target: null, declared };
}

function isTooltipPlacement(value: string | null | undefined): value is TooltipPlacement {
  return typeof value === 'string' && (TOOLTIP_PLACEMENTS as readonly string[]).includes(value);
}

function getTooltipPlacement(target: HTMLElement): TooltipPlacement {
  const declared = target.closest(`[${TOOLTIP_PLACEMENT_ATTRIBUTE}]`)
    ?.getAttribute(TOOLTIP_PLACEMENT_ATTRIBUTE);
  return isTooltipPlacement(declared) ? declared : DEFAULT_TOOLTIP_PLACEMENT;
}

function usesPointerAnchor(target: HTMLElement): boolean {
  return target.closest(`[${TOOLTIP_ANCHOR_ATTRIBUTE}]`)
    ?.getAttribute(TOOLTIP_ANCHOR_ATTRIBUTE) !== 'target';
}

function resolvePlacementAnchor(
  placement: TooltipPlacement,
  target: TooltipBox,
  size: TooltipSize,
): TooltipAnchor {
  const centeredLeft = target.left + (target.right - target.left - size.width) / 2;
  const centeredTop = target.top + (target.bottom - target.top - size.height) / 2;

  if (placement === 'top') {
    return { left: centeredLeft, top: target.top - TOOLTIP_GAP - size.height };
  }
  if (placement === 'bottom') {
    return { left: centeredLeft, top: target.bottom + TOOLTIP_GAP };
  }
  if (placement === 'left') {
    return { left: target.left - TOOLTIP_GAP - size.width, top: centeredTop };
  }
  return { left: target.right + TOOLTIP_GAP, top: centeredTop };
}

function fitsOnPlacement(
  placement: TooltipPlacement,
  anchor: TooltipAnchor,
  size: TooltipSize,
  viewportWidth: number,
  viewportHeight: number,
): boolean {
  if (placement === 'top') return anchor.top >= TOOLTIP_EDGE_PADDING;
  if (placement === 'bottom') {
    return anchor.top + size.height <= viewportHeight - TOOLTIP_EDGE_PADDING;
  }
  if (placement === 'left') return anchor.left >= TOOLTIP_EDGE_PADDING;
  return anchor.left + size.width <= viewportWidth - TOOLTIP_EDGE_PADDING;
}

function clampToViewport(value: number, size: number, viewportSize: number): number {
  return Math.max(
    TOOLTIP_EDGE_PADDING,
    Math.min(value, viewportSize - size - TOOLTIP_EDGE_PADDING),
  );
}

/** 内容比自己的盒子宽。scrollWidth 是整数，只差零点几像素时看不出来，再按文字的实际宽度比一次。 */
function overflowsOwnBox(target: HTMLElement): boolean {
  if (target.scrollWidth > target.clientWidth) return true;
  const range = document.createRange();
  range.selectNodeContents(target);
  if (typeof range.getBoundingClientRect !== 'function') return false;
  const style = getComputedStyle(target);
  const inset = [style.paddingLeft, style.paddingRight, style.borderLeftWidth, style.borderRightWidth]
    .reduce((total, value) => total + (Number.parseFloat(value) || 0), 0);
  return range.getBoundingClientRect().width > target.getBoundingClientRect().width - inset + TOOLTIP_SUBPIXEL_TOLERANCE;
}

/**
 * 文字是不是真的被切掉了。自己滚不下是最常见的一种；省略号也可以做在容器上
 * （行标题、菜单项、下拉值），这时文字自己的盒子一个像素都没超出，得看它有没有
 * 探出最近一个会裁剪的祖先 —— 拿第一个 overflow 不是 visible 的祖先当裁剪盒。
 */
function isTextClipped(target: HTMLElement): boolean {
  if (overflowsOwnBox(target)) return true;

  const box = target.getBoundingClientRect();
  let ancestor: HTMLElement | null = target.parentElement;
  while (ancestor) {
    const style = getComputedStyle(ancestor);
    if (style.overflowX !== 'visible' || style.overflowY !== 'visible') {
      const clip = ancestor.getBoundingClientRect();
      return box.right > clip.right + TOOLTIP_CLIP_TOLERANCE
        || box.left < clip.left - TOOLTIP_CLIP_TOLERANCE;
    }
    ancestor = ancestor.parentElement;
  }

  return false;
}

/** 正被省略号截断的全文；没被截断时为空。 */
function getEllipsizedText(target: HTMLElement): string {
  const style = getComputedStyle(target);
  if (style.textOverflow !== 'ellipsis' || style.overflowX === 'visible' || !overflowsOwnBox(target)) return '';
  // innerText 不含隐藏的内容；jsdom 没有它。
  return (target.innerText ?? target.textContent ?? '').trim();
}

/**
 * 声明过的提示优先；没声明的，文字被省略号截断就提示全文，所以写样式的地方不用逐处声明。
 * 两者落在同一个元素上时都显示，说明文字不会挤掉全文。
 */
function getTooltipText(target: HTMLElement): string {
  const declared = target.getAttribute('data-tooltip')?.trim() ?? '';
  if (target.hasAttribute('data-tooltip-overflow')) return isTextClipped(target) ? declared : '';
  const full = getEllipsizedText(target);
  return full && declared && !declared.includes(full) ? `${full}\n${declared}` : declared || full;
}

/** 声明的提示可以带行内标记；自动取到的全文是用户内容，原样显示。 */
function renderTooltipContent(layer: HTMLDivElement, target: HTMLElement, text: string): void {
  render(target.hasAttribute('data-tooltip') ? h(OcInlineMarkup, { source: text }) : h('span', text), layer);
}

export function setupGlobalTooltip(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return;
  }

  const globalState = window as unknown as Record<string, unknown>;
  if (globalState[TOOLTIP_INIT_FLAG]) {
    return;
  }
  globalState[TOOLTIP_INIT_FLAG] = true;

  const existingLayer = document.getElementById(TOOLTIP_LAYER_ID);
  const layer =
    existingLayer instanceof HTMLDivElement ? existingLayer : document.createElement('div');
  layer.id = TOOLTIP_LAYER_ID;
  layer.className = 'app-tooltip-layer';
  layer.setAttribute('role', 'tooltip');
  layer.setAttribute('aria-hidden', 'true');
  layer.hidden = true;
  if (!layer.isConnected) {
    document.body.appendChild(layer);
  }

  let activeTarget: HTMLElement | null = null;
  let pendingTarget: HTMLElement | null = null;
  let showTimer: number | null = null;
  let hideTimer: number | null = null;
  let warmGroupElement: HTMLElement | null = null;
  let warmUntil = 0;
  let warmPlacement: TooltipPlacement | null = null;
  let pointerPosition: { x: number; y: number } | null = null;
  let placementFrame: number | null = null;
  let lastTargetRect: TooltipBox | null = null;
  let activeText = '';

  const resolveGroupElement = (target: HTMLElement): HTMLElement =>
    target.closest<HTMLElement>(`[${TOOLTIP_GROUP_ATTRIBUTE}]`) ?? target;

  const isWarmTarget = (target: HTMLElement): boolean =>
    warmGroupElement !== null
    && Date.now() <= warmUntil
    && warmGroupElement === resolveGroupElement(target);

  const clearWarmth = (): void => {
    warmGroupElement = null;
    warmPlacement = null;
    warmUntil = 0;
  };

  const cancelPendingTooltip = (): void => {
    pendingTarget = null;
    if (showTimer === null) return;
    window.clearTimeout(showTimer);
    showTimer = null;
  };

  const cancelHideTimer = (): void => {
    if (hideTimer === null) return;
    window.clearTimeout(hideTimer);
    hideTimer = null;
  };

  /** Hide the layer but keep the warm episode alive: the pointer is still inside the group. */
  const hideTooltip = (): void => {
    cancelPendingTooltip();
    cancelHideTimer();
    if (placementFrame !== null) window.cancelAnimationFrame(placementFrame);
    placementFrame = null;
    activeTarget = null;
    layer.classList.remove('open');
    layer.classList.remove('instant');
    layer.setAttribute('aria-hidden', 'true');
  };

  /** Hide the layer and end the warm episode: the pointer left the group or the interaction ended. */
  const dismissTooltip = (): void => {
    hideTooltip();
    clearWarmth();
  };

  const placeTooltip = (): void => {
    if (!activeTarget || layer.hidden) {
      return;
    }

    const targetRect = activeTarget.getBoundingClientRect();
    lastTargetRect = targetRect;
    const layerRect = layer.getBoundingClientRect();
    const size: TooltipSize = { width: layerRect.width, height: layerRect.height };
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;

    if (pointerPosition && usesPointerAnchor(activeTarget)) {
      const left = pointerPosition.x + TOOLTIP_GAP + size.width <= viewportWidth - TOOLTIP_EDGE_PADDING
        ? pointerPosition.x + TOOLTIP_GAP
        : pointerPosition.x - TOOLTIP_GAP - size.width;
      const below = pointerPosition.y + TOOLTIP_GAP + size.height <= viewportHeight - TOOLTIP_EDGE_PADDING;
      const top = below ? pointerPosition.y + TOOLTIP_GAP : pointerPosition.y - TOOLTIP_GAP - size.height;
      layer.dataset.placement = below ? 'bottom' : 'top';
      layer.style.left = `${Math.round(clampToViewport(left, size.width, viewportWidth))}px`;
      layer.style.top = `${Math.round(clampToViewport(top, size.height, viewportHeight))}px`;
      return;
    }

    const declared = TOOLTIP_PLACEMENT_FALLBACKS[getTooltipPlacement(activeTarget)];
    /**
     * One warm sweep keeps one side: reusing the side already on screen stops the tooltip from
     * jumping when it swaps between siblings. The frozen side still yields to one that fits.
     */
    const fallbacks = warmPlacement === null || !declared.includes(warmPlacement)
      ? declared
      : [warmPlacement, ...declared.filter((candidate) => candidate !== warmPlacement)];
    const placement = fallbacks.find((candidate) => fitsOnPlacement(
      candidate,
      resolvePlacementAnchor(candidate, targetRect, size),
      size,
      viewportWidth,
      viewportHeight,
    )) ?? fallbacks[fallbacks.length - 1];
    const anchor = resolvePlacementAnchor(placement, targetRect, size);

    if (warmPlacement === null) warmPlacement = placement;
    layer.dataset.placement = placement;
    layer.style.left = `${Math.round(clampToViewport(anchor.left, size.width, viewportWidth))}px`;
    layer.style.top = `${Math.round(clampToViewport(anchor.top, size.height, viewportHeight))}px`;
  };

  // Layout and transform animations can move an anchor without a resize or scroll event.
  const trackTargetPosition = (): void => {
    placementFrame = null;
    if (!activeTarget) return;
    if (!activeTarget.isConnected) {
      dismissTooltip();
      return;
    }
    const text = getTooltipText(activeTarget);
    if (!text) {
      dismissTooltip();
      return;
    }
    const textChanged = text !== activeText;
    if (textChanged) {
      activeText = text;
      renderTooltipContent(layer, activeTarget, text);
    }
    const rect = activeTarget.getBoundingClientRect();
    if (textChanged || !lastTargetRect || rect.left !== lastTargetRect.left || rect.top !== lastTargetRect.top
      || rect.right !== lastTargetRect.right || rect.bottom !== lastTargetRect.bottom) placeTooltip();
    placementFrame = window.requestAnimationFrame(trackTargetPosition);
  };

  const showTooltip = (target: HTMLElement, instant: boolean): void => {
    cancelPendingTooltip();
    cancelHideTimer();
    const text = getTooltipText(target);
    if (!text || !target.isConnected || !isOverlayRootActive(resolveOverlayRoot(target))) {
      dismissTooltip();
      return;
    }

    activeTarget = target;
    warmGroupElement = resolveGroupElement(target);
    warmUntil = Date.now() + TOOLTIP_WARM_WINDOW_MS;
    renderTooltipContent(layer, target, text);
    activeText = text;
    if (instant) {
      // A swap inside one warm group keeps the layer open: no fade, no blink.
      layer.classList.add('instant');
    } else {
      layer.classList.remove('open');
      layer.classList.remove('instant');
      warmPlacement = null;
    }
    layer.hidden = false;
    layer.setAttribute('aria-hidden', 'false');
    placeTooltip();
    layer.classList.add('open');
    if (placementFrame === null) placementFrame = window.requestAnimationFrame(trackTargetPosition);
  };

  const scheduleTooltip = (target: HTMLElement): void => {
    if (target === activeTarget || target === pendingTarget) return;

    if (isWarmTarget(target)) {
      showTooltip(target, true);
      return;
    }

    dismissTooltip();
    pendingTarget = target;
    showTimer = window.setTimeout(() => {
      showTimer = null;
      pendingTarget = null;
      showTooltip(target, false);
    }, TOOLTIP_POINTER_DELAY_MS);
  };

  document.addEventListener(
    'mouseover',
    (event) => {
      pointerPosition = { x: event.clientX, y: event.clientY };
      const hit = resolveTooltipHit(event.target);
      if (hit.target) {
        scheduleTooltip(hit.target);
        return;
      }
      // 声明了提示但这段文字放得下：把它当作"这里没有提示"，收起已经亮着的那个。
      // 完全没声明提示的普通元素不在此列 —— 那由 mouseout 负责，免得打断同一组的连续提示。
      if (hit.declared) dismissTooltip();
    },
    true
  );

  document.addEventListener(
    'mouseout',
    (event) => {
      const trackedTarget = activeTarget ?? pendingTarget;
      if (!trackedTarget) {
        return;
      }

      const from = event.target;
      if (!(from instanceof Node) || !trackedTarget.contains(from)) {
        return;
      }

      const related = event.relatedTarget;
      if (related instanceof Node && trackedTarget.contains(related)) {
        return;
      }

      // A visible tooltip whose pointer stays inside the same group only crosses a gap between
      // siblings: bridge the hide so it does not blink, and let the sibling swap into it instantly.
      const isVisible = activeTarget !== null && !layer.hidden;
      if (isVisible && warmGroupElement !== null
        && related instanceof Node && warmGroupElement.contains(related)) {
        cancelHideTimer();
        hideTimer = window.setTimeout(() => {
          hideTimer = null;
          hideTooltip();
        }, TOOLTIP_GROUP_GAP_MS);
        return;
      }

      dismissTooltip();
    },
    true
  );

  document.addEventListener('pointerdown', (event) => {
    const target = resolveTooltipHit(event.target).target;
    const role = target?.getAttribute('role');
    if (target && (role === 'separator' || role === 'slider') && usesPointerAnchor(target)) {
      pointerPosition = { x: event.clientX, y: event.clientY };
      showTooltip(target, true);
      return;
    }
    dismissTooltip();
  }, true);

  document.addEventListener('pointermove', (event) => {
    const target = activeTarget ?? pendingTarget;
    if (!(event.target instanceof Node) || !target?.contains(event.target)) return;
    pointerPosition = { x: event.clientX, y: event.clientY };
    if (usesPointerAnchor(target)) placeTooltip();
  }, true);

  document.addEventListener(
    'focusin',
    (event) => {
      pointerPosition = null;
      const hit = resolveTooltipHit(event.target);
      if (hit.target) {
        showTooltip(hit.target, false);
        return;
      }
      if (hit.declared) dismissTooltip();
    },
    true
  );

  document.addEventListener(
    'focusout',
    () => {
      queueMicrotask(() => {
        const trackedTarget = activeTarget ?? pendingTarget;
        if (!trackedTarget) {
          return;
        }

        const focusedElement = document.activeElement;
        if (focusedElement instanceof Node && trackedTarget.contains(focusedElement)) {
          return;
        }

        dismissTooltip();
      });
    },
    true
  );

  document.addEventListener(
    'keydown',
    (event) => {
      if (event.key === 'Escape') {
        dismissTooltip();
      } else if (activeTarget?.contains(document.activeElement)) {
        pointerPosition = null;
        placeTooltip();
      }
    },
    true
  );

  const onViewportChanged = (): void => {
    if (activeTarget && !layer.hidden) {
      if (!activeTarget.isConnected) {
        dismissTooltip();
        return;
      }
      placeTooltip();
    }
  };

  window.addEventListener('resize', onViewportChanged);
  window.addEventListener('scroll', onViewportChanged, true);
  watch(activeDialogRoot, () => {
    if (activeTarget && !isOverlayRootActive(resolveOverlayRoot(activeTarget))) dismissTooltip();
  });
}
