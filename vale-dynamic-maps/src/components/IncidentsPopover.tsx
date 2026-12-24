import React, { useEffect, useRef } from 'react';
import ReactDOM from 'react-dom';
import { css } from '@emotion/css';
import { TopologyThemeTokens } from '../theme/tokens';
import { TopologyIncident } from '../utils/graphIntelligence';

interface IncidentsPopoverProps {
  anchorRect: DOMRect | null;
  incidents: TopologyIncident[];
  tokens: TopologyThemeTokens;
  onSelectIncident: (incident: TopologyIncident) => void;
  onClose: () => void;
}

export const IncidentsPopover: React.FC<IncidentsPopoverProps> = ({
  anchorRect,
  incidents,
  tokens,
  onSelectIncident,
  onClose,
}) => {
  const panelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    const onMouseDown = (e: MouseEvent) => {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onMouseDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onMouseDown);
    };
  }, [onClose]);

  if (!anchorRect) {
    return null;
  }

  const width = 410;
  const top = Math.min(window.innerHeight - 380, anchorRect.bottom + 8);
  const left = Math.max(12, Math.min(window.innerWidth - width - 14, anchorRect.right - width));

  const containerClass = css`
    position: fixed;
    top: ${Math.max(12, top)}px;
    left: ${left}px;
    width: ${width}px;
    max-height: 440px;
    display: flex;
    flex-direction: column;
    z-index: 9999;
    border-radius: 10px;
    background: ${tokens.surfaceElevated};
    border: 1px solid ${tokens.surfaceBorderStrong};
    box-shadow: 0 12px 32px rgba(0, 0, 0, 0.5);
    color: ${tokens.textPrimary};
    font-family: Inter, -apple-system, BlinkMacSystemFont, sans-serif;
    overflow: hidden;
  `;

  const headerClass = css`
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 10px 14px;
    border-bottom: 1px solid ${tokens.surfaceBorder};
    background: ${tokens.surfaceBg};
  `;

  const listClass = css`
    overflow-y: auto;
    padding: 8px;
    display: flex;
    flex-direction: column;
    gap: 7px;
  `;

  const itemClass = (sevColor: string) => css`
    text-align: left;
    padding: 9px 11px;
    border-radius: 8px;
    border: 1px solid color-mix(in srgb, ${sevColor} 38%, ${tokens.surfaceBorder});
    border-left: 4px solid ${sevColor};
    background: color-mix(in srgb, ${sevColor} 7%, ${tokens.surfaceElevated});
    color: ${tokens.textPrimary};
    cursor: pointer;
    transition: background 120ms ease, border-color 120ms ease;

    &:hover {
      background: color-mix(in srgb, ${sevColor} 14%, ${tokens.surfaceElevated});
      border-color: ${sevColor};
    }
  `;

  return ReactDOM.createPortal(
    <div ref={panelRef} className={containerClass} role="dialog" aria-label="Incidentes Ativos por Causa Provável">
      <div className={headerClass}>
        <div>
          <div style={{ fontSize: 12.5, fontWeight: 800 }}>
            Incidentes Agrupados por Causa Provável ({incidents.length})
          </div>
          <div style={{ fontSize: 10.5, color: tokens.textMuted }}>
            Ordenados por impacto operacional · Clique para centralizar
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          style={{
            background: 'transparent',
            border: 'none',
            color: tokens.textSecondary,
            fontSize: 15,
            cursor: 'pointer',
            padding: '2px 6px',
          }}
          title="Fechar (Esc)"
        >
          ✕
        </button>
      </div>

      <div className={listClass}>
        {incidents.length === 0 ? (
          <div style={{ padding: '18px 12px', textAlign: 'center', fontSize: 12, color: tokens.textSecondary }}>
            ✓ Nenhum incidente ativo na sala selecionada.
          </div>
        ) : (
          incidents.map((inc) => {
            const sevColor = inc.severity === 'critical' ? tokens.critical : tokens.warning;
            const tagLabel =
              inc.category === 'outage'
                ? 'FORA'
                : inc.category === 'open_ring'
                ? 'ANEL ABERTO'
                : 'DEGRADAÇÃO';

            return (
              <button
                key={inc.id}
                type="button"
                className={itemClass(sevColor)}
                onClick={() => onSelectIncident(inc)}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                  <span style={{ fontSize: 12, fontWeight: 800 }}>{inc.title}</span>
                  <span
                    style={{
                      fontSize: 9.5,
                      fontWeight: 800,
                      padding: '1.5px 6px',
                      borderRadius: 4,
                      background: `color-mix(in srgb, ${sevColor} 20%, transparent)`,
                      color: sevColor,
                      flexShrink: 0,
                    }}
                  >
                    {tagLabel}
                  </span>
                </div>

                <div style={{ fontSize: 11, color: tokens.textSecondary, marginTop: 4, lineHeight: 1.4 }}>
                  {inc.detail}
                </div>

                {inc.secondFailureWarning && (
                  <div
                    style={{
                      marginTop: 6,
                      padding: '5px 7px',
                      borderRadius: 5,
                      fontSize: 10.5,
                      fontWeight: 600,
                      background: `color-mix(in srgb, ${tokens.warning} 14%, transparent)`,
                      border: `1px dashed color-mix(in srgb, ${tokens.warning} 48%, transparent)`,
                      color: tokens.warning,
                      lineHeight: 1.35,
                    }}
                  >
                    ⚠ Risco de 2ª falha: {inc.secondFailureWarning}
                  </div>
                )}
              </button>
            );
          })
        )}
      </div>
    </div>,
    document.body
  );
};
