import React from 'react';
import { css } from '@emotion/css';
import { TopologyThemeTokens } from '../theme/tokens';
import { TopologyIncident } from '../utils/graphIntelligence';
import { AlertTriangleIcon, CheckCircleIcon } from './icons/TopologyIcons';
import { FloatingPopover } from './FloatingPopover';
import { PopoverMode } from './PopoverContext';

interface IncidentsPopoverProps {
  open: boolean;
  mode: PopoverMode;
  anchorRect: DOMRect | null;
  incidents: TopologyIncident[];
  tokens: TopologyThemeTokens;
  onSelectIncident: (incident: TopologyIncident) => void;
  onClose: () => void;
  onMouseEnter?: () => void;
  onMouseLeave?: () => void;
}

export const IncidentsListContent: React.FC<{
  incidents: TopologyIncident[];
  tokens: TopologyThemeTokens;
  onSelectIncident: (incident: TopologyIncident) => void;
}> = ({ incidents, tokens, onSelectIncident }) => {
  const itemClass = (sevColor: string) => css`
    text-align: left;
    width: 100%;
    padding: 7px 9px;
    border-radius: 7px;
    border: 1px solid color-mix(in srgb, ${sevColor} 40%, ${tokens.surfaceBorder});
    border-left: 3.5px solid ${sevColor};
    background: color-mix(in srgb, ${sevColor} 7%, ${tokens.surfaceElevated});
    color: ${tokens.textPrimary};
    cursor: pointer;
    transition: background 120ms ease, border-color 120ms ease;

    &:hover {
      background: color-mix(in srgb, ${sevColor} 14%, ${tokens.surfaceElevated});
      border-color: ${sevColor};
    }
  `;

  if (incidents.length === 0) {
    return (
      <div
        style={{
          padding: '16px 10px',
          textAlign: 'center',
          fontSize: 13,
          color: tokens.textSecondary,
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 7,
          width: '100%',
        }}
      >
        <CheckCircleIcon size={15} color={tokens.ok} />
        <span>Nenhum incidente ativo na sala selecionada.</span>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {incidents.map((inc) => {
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
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <span style={{ fontSize: 13, fontWeight: 800, lineHeight: 1.35 }}>{inc.title}</span>
              <span
                style={{
                  fontSize: 10.5,
                  fontWeight: 800,
                  padding: '2px 7px',
                  borderRadius: 4,
                  background: `color-mix(in srgb, ${sevColor} 20%, transparent)`,
                  color: sevColor,
                  flexShrink: 0,
                }}
              >
                {tagLabel}
              </span>
            </div>

            <div style={{ fontSize: 12.5, color: tokens.textSecondary, marginTop: 5, lineHeight: 1.45 }}>
              {inc.detail}
            </div>

            {inc.secondFailureWarning && (
              <div
                style={{
                  marginTop: 7,
                  padding: '7px 9px',
                  borderRadius: 6,
                  fontSize: 12,
                  fontWeight: 600,
                  background: `color-mix(in srgb, ${tokens.warning} 14%, transparent)`,
                  border: `1px dashed color-mix(in srgb, ${tokens.warning} 50%, transparent)`,
                  color: tokens.warning,
                  lineHeight: 1.4,
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 6,
                }}
              >
                <AlertTriangleIcon size={14} style={{ marginTop: 2 }} />
                <span>Risco de 2ª falha: {inc.secondFailureWarning}</span>
              </div>
            )}
          </button>
        );
      })}
    </div>
  );
};

export const IncidentsPopover: React.FC<IncidentsPopoverProps> = ({
  open,
  mode,
  anchorRect,
  incidents,
  tokens,
  onSelectIncident,
  onClose,
  onMouseEnter,
  onMouseLeave,
}) => {
  const hasCritical = incidents.some((i) => i.severity === 'critical');
  const accentColor =
    incidents.length === 0 ? tokens.ok : hasCritical ? tokens.critical : tokens.warning;

  return (
    <FloatingPopover
      id="header-alerts"
      open={open}
      mode={mode}
      anchorRect={anchorRect}
      preferredPlacement="bottom"
      minWidth={240}
      maxWidth={310}
      maxHeightVh={48}
      title={`Incidentes por Causa Provável (${incidents.length})`}
      subtitle="Ordenados por impacto operacional · Clique para centralizar"
      titleIcon={
        incidents.length > 0 ? (
          <AlertTriangleIcon size={16} color={accentColor} />
        ) : (
          <CheckCircleIcon size={16} color={tokens.ok} />
        )
      }
      accentColor={accentColor}
      tokens={tokens}
      ariaLabel="Incidentes Ativos por Causa Provável"
      onClose={onClose}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
    >
      <IncidentsListContent incidents={incidents} tokens={tokens} onSelectIncident={onSelectIncident} />
    </FloatingPopover>
  );
};
