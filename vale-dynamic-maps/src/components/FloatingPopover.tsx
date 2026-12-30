import React, { useLayoutEffect, useRef, useState } from 'react';
import ReactDOM from 'react-dom';
import { css } from '@emotion/css';
import { TopologyThemeTokens } from '../theme/tokens';
import { PinIcon, XIcon } from './icons/TopologyIcons';
import { PopoverMode } from './PopoverContext';

export type PopoverPlacement = 'top' | 'bottom' | 'left' | 'right';

export interface FloatingPopoverProps {
  id: string;
  open: boolean;
  mode: PopoverMode;
  anchorRect: DOMRect | null;
  /**
   * Quando true (popovers do canvas), mantém o popover fisicamente ancorado ao ponto
   * do mapa durante pan/zoom sem grudar na borda da tela.
   */
  followMapAnchor?: boolean;
  preferredPlacement?: PopoverPlacement;
  /** Largura mínima fluida (padrão: 190px) */
  minWidth?: number;
  /** Largura máxima fluida antes do clamp de 90vw (padrão: 270px) */
  maxWidth?: number;
  /** Altura máxima em vh (padrão: 45) */
  maxHeightVh?: number;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  titleIcon?: React.ReactNode;
  accentColor?: string;
  tokens: TopologyThemeTokens;
  ariaLabel?: string;
  onClose: () => void;
  onMouseEnter?: () => void;
  onMouseLeave?: () => void;
  children: React.ReactNode;
}

export interface ComputedPopoverPosition {
  top: number;
  left: number;
  placement: PopoverPlacement;
}

const VIEWPORT_MARGIN = 12;
const ANCHOR_GAP = 8;

/**
 * Calcula posição fixa na viewport em escala real 1:1 com flip automático (top/bottom/left/right)
 * e clamp opcional com margem de segurança de 12px das bordas da janela.
 */
export function computePopoverPosition(params: {
  anchorRect: DOMRect;
  panelWidth: number;
  panelHeight: number;
  viewportWidth: number;
  viewportHeight: number;
  preferredPlacement?: PopoverPlacement;
  offset?: number;
  margin?: number;
  clampToViewport?: boolean;
}): ComputedPopoverPosition {
  const {
    anchorRect,
    panelWidth,
    panelHeight,
    viewportWidth,
    viewportHeight,
    preferredPlacement = 'bottom',
    offset = ANCHOR_GAP,
    margin = VIEWPORT_MARGIN,
    clampToViewport = true,
  } = params;

  const anchorCenterX = anchorRect.left + anchorRect.width / 2;
  const anchorCenterY = anchorRect.top + anchorRect.height / 2;

  const fitsBottom = anchorRect.bottom + offset + panelHeight <= viewportHeight - margin;
  const fitsTop = anchorRect.top - offset - panelHeight >= margin;
  const fitsRight = anchorRect.right + offset + panelWidth <= viewportWidth - margin;
  const fitsLeft = anchorRect.left - offset - panelWidth >= margin;

  let placement: PopoverPlacement = preferredPlacement;
  if (preferredPlacement === 'bottom' && !fitsBottom && fitsTop) {
    placement = 'top';
  } else if (preferredPlacement === 'top' && !fitsTop && fitsBottom) {
    placement = 'bottom';
  } else if (preferredPlacement === 'right' && !fitsRight && fitsLeft) {
    placement = 'left';
  } else if (preferredPlacement === 'left' && !fitsLeft && fitsRight) {
    placement = 'right';
  }

  let rawTop = 0;
  let rawLeft = 0;

  if (placement === 'bottom') {
    rawTop = anchorRect.bottom + offset;
    rawLeft = anchorCenterX - panelWidth / 2;
  } else if (placement === 'top') {
    rawTop = anchorRect.top - offset - panelHeight;
    rawLeft = anchorCenterX - panelWidth / 2;
  } else if (placement === 'right') {
    rawTop = anchorCenterY - panelHeight / 2;
    rawLeft = anchorRect.right + offset;
  } else {
    rawTop = anchorCenterY - panelHeight / 2;
    rawLeft = anchorRect.left - offset - panelWidth;
  }

  if (!clampToViewport) {
    return {
      top: Math.round(rawTop),
      left: Math.round(rawLeft),
      placement,
    };
  }

  const maxLeft = Math.max(margin, viewportWidth - panelWidth - margin);
  const maxTop = Math.max(margin, viewportHeight - panelHeight - margin);

  return {
    top: Math.round(Math.max(margin, Math.min(maxTop, rawTop))),
    left: Math.round(Math.max(margin, Math.min(maxLeft, rawLeft))),
    placement,
  };
}

export const FloatingPopover: React.FC<FloatingPopoverProps> = ({
  id,
  open,
  mode,
  anchorRect,
  followMapAnchor = false,
  preferredPlacement = 'bottom',
  minWidth = 190,
  maxWidth = 270,
  maxHeightVh = 45,
  title,
  subtitle,
  titleIcon,
  accentColor,
  tokens,
  ariaLabel,
  onClose,
  onMouseEnter,
  onMouseLeave,
  children,
}) => {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const [measuredSize, setMeasuredSize] = useState<{ w: number; h: number }>({
    w: Math.max(minWidth, 210),
    h: 140,
  });

  useLayoutEffect(() => {
    if (!open || !panelRef.current) {
      return;
    }
    const el = panelRef.current;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setMeasuredSize((prev) =>
          Math.abs(prev.w - rect.width) > 2 || Math.abs(prev.h - rect.height) > 2
            ? { w: Math.ceil(rect.width), h: Math.ceil(rect.height) }
            : prev
        );
      }
    };

    measure();

    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(measure);
      ro.observe(el);
      return () => ro.disconnect();
    }
    return undefined;
  }, [open, id, mode, anchorRect, minWidth, maxWidth, maxHeightVh]);

  if (!open || !anchorRect) {
    return null;
  }

  const vw = typeof window !== 'undefined' ? window.innerWidth : 1920;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 1080;
  const maxFluidW = Math.min(maxWidth, Math.floor(vw * 0.9));
  const maxFluidH = Math.floor((vh * maxHeightVh) / 100);

  const pos = computePopoverPosition({
    anchorRect,
    panelWidth: Math.min(Math.max(minWidth, measuredSize.w), maxFluidW),
    panelHeight: Math.min(measuredSize.h || 180, maxFluidH),
    viewportWidth: vw,
    viewportHeight: vh,
    preferredPlacement,
    clampToViewport: !followMapAnchor,
  });

  const isPinned = mode === 'pinned';
  const effectiveAccent = accentColor ?? tokens.accent;
  const borderColor = isPinned
    ? `color-mix(in srgb, ${effectiveAccent} 82%, ${tokens.surfaceBorderStrong})`
    : tokens.surfaceBorderStrong;

  const containerClass = css`
    position: fixed;
    top: ${pos.top}px;
    left: ${pos.left}px;
    width: fit-content;
    min-width: ${minWidth}px;
    max-width: min(${maxWidth}px, 90vw);
    height: auto;
    max-height: ${maxHeightVh}vh;
    transform: none;
    zoom: 1;
    display: flex;
    flex-direction: column;
    z-index: 9999;
    border-radius: 9px;
    background: ${tokens.surfaceElevated};
    border: ${isPinned ? '1.5px' : '1px'} solid ${borderColor};
    box-shadow: ${isPinned
      ? `${tokens.popoverShadow}, 0 0 0 1px color-mix(in srgb, ${effectiveAccent} 36%, transparent)`
      : tokens.popoverShadow};
    color: ${tokens.textPrimary};
    font-family: Inter, -apple-system, BlinkMacSystemFont, sans-serif;
    overflow: hidden;
    pointer-events: auto;
    box-sizing: border-box;
  `;

  const headerClass = css`
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 6px;
    padding: 6px 9px;
    border-bottom: 1px solid ${tokens.surfaceBorder};
    background: ${tokens.surfaceBg};
    flex-shrink: 0;
  `;

  const titleWrapClass = css`
    display: flex;
    align-items: flex-start;
    gap: 6px;
    min-width: 0;
    flex: 1;
  `;

  const headerRightClass = css`
    display: inline-flex;
    align-items: center;
    gap: 4px;
    flex-shrink: 0;
  `;

  const pinPillClass = css`
    display: inline-flex;
    align-items: center;
    gap: 3px;
    padding: 1px 4px;
    border-radius: 4px;
    font-size: 9px;
    font-weight: 700;
    letter-spacing: 0.03em;
    color: ${effectiveAccent};
    background: color-mix(in srgb, ${effectiveAccent} 14%, transparent);
    border: 1px solid color-mix(in srgb, ${effectiveAccent} 46%, transparent);
    white-space: nowrap;
  `;

  const closeBtnClass = css`
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 19px;
    height: 19px;
    border-radius: 4px;
    border: 1px solid transparent;
    background: transparent;
    color: ${tokens.textSecondary};
    cursor: pointer;
    padding: 0;
    transition: background 120ms ease, color 120ms ease, border-color 120ms ease;

    &:hover {
      background: ${tokens.chipBg};
      border-color: ${tokens.surfaceBorderStrong};
      color: ${tokens.textPrimary};
    }
  `;

  const bodyClass = css`
    overflow-y: auto;
    padding: 7px 9px;
    display: flex;
    flex-direction: column;
    gap: 5px;
    font-size: 10.5px;
    line-height: 1.35;
  `;

  // Em Fullscreen, apenas descendentes de document.fullscreenElement ficam visíveis no Top Layer do navegador!
  const portalTarget =
    (typeof document !== 'undefined' && document.fullscreenElement) || document.body;

  return ReactDOM.createPortal(
    <div
      ref={panelRef}
      className={containerClass}
      role="dialog"
      aria-label={ariaLabel ?? (typeof title === 'string' ? title : 'Detalhes')}
      data-theme={tokens.mode}
      data-vale-popover-panel="true"
      data-popover-id={id}
      data-popover-mode={mode}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      onWheel={(e) => e.stopPropagation()}
    >
      <div className={headerClass}>
        <div className={titleWrapClass}>
          {titleIcon && <span style={{ marginTop: 1, display: 'inline-flex' }}>{titleIcon}</span>}
          <div style={{ minWidth: 0, flex: 1 }}>
            <div
              style={{
                fontSize: 11.5,
                fontWeight: 800,
                color: tokens.textPrimary,
                lineHeight: 1.25,
                wordBreak: 'break-word',
              }}
            >
              {title}
            </div>
            {subtitle && (
              <div
                style={{
                  fontSize: 10,
                  color: tokens.textSecondary,
                  marginTop: 1,
                  lineHeight: 1.25,
                  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
                }}
              >
                {subtitle}
              </div>
            )}
          </div>
        </div>

        <div className={headerRightClass}>
          {isPinned && (
            <span className={pinPillClass} title="Pop-up fixado">
              <PinIcon size={9} />
              <span>FIXADO</span>
            </span>
          )}
          <button
            type="button"
            className={closeBtnClass}
            onClick={(e) => {
              e.stopPropagation();
              onClose();
            }}
            title="Fechar (Esc)"
            aria-label="Fechar"
          >
            <XIcon size={12} />
          </button>
        </div>
      </div>

      <div className={bodyClass}>{children}</div>
    </div>,
    portalTarget
  );
};
