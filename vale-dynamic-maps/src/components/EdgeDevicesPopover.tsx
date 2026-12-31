import React, { useMemo, useState } from 'react';
import { css } from '@emotion/css';
import { EdgeDevice, EdgeDeviceTelemetry, TopologyNode } from '../types';
import { TopologyThemeTokens } from '../theme/tokens';
import { classifyEdgeDeviceDuplex } from '../utils/searchMatcher';
import { FloatingPopover } from './FloatingPopover';
import { PopoverMode } from './PopoverContext';
import {
  AlertTriangleIcon,
  BranchIcon,
  CheckCircleIcon,
  CloseIcon,
  EdgeDeviceIcon,
  HelpCircleIcon,
  PlugIcon,
  SearchIcon,
  XCircleIcon,
} from './icons/TopologyIcons';

interface EdgeDevicesPopoverProps {
  id: string;
  open: boolean;
  mode: PopoverMode;
  anchorRect: DOMRect | null;
  followMapAnchor?: boolean;
  title: string;
  devices: EdgeDevice[];
  nodesById?: Map<string, TopologyNode>;
  byDeviceId: Record<string, EdgeDeviceTelemetry>;
  tokens: TopologyThemeTokens;
  initialQuery?: string;
  showParentSwitch?: boolean;
  onSelectParentNode?: (nodeId: string) => void;
  onSelectEdgeDevice?: (device: EdgeDevice) => void;
  onOpenEdgeTopology?: () => void;
  onClose: () => void;
  onMouseEnter?: () => void;
  onMouseLeave?: () => void;
}

type StatusFilter = 'all' | 'down' | 'mismatch' | 'cable_moved' | 'legacy_10m';

const MONO_FONT = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

export const EdgeDevicesPopover: React.FC<EdgeDevicesPopoverProps> = ({
  id,
  open,
  mode,
  anchorRect,
  followMapAnchor = false,
  title,
  devices,
  nodesById,
  byDeviceId,
  tokens,
  initialQuery = '',
  showParentSwitch = false,
  onSelectParentNode,
  onSelectEdgeDevice,
  onOpenEdgeTopology,
  onClose,
  onMouseEnter,
  onMouseLeave,
}) => {
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [categoryFilter, setCategoryFilter] = useState<string | null>(null);
  const [localQuery, setLocalQuery] = useState(initialQuery);

  const summary = useMemo(() => {
    let okCount = 0;
    let downCount = 0;
    let mismatchCount = 0;
    let cableMovedCount = 0;
    let legacy10mCount = 0;
    const byCategory = new Map<string, number>();

    for (const dev of devices) {
      const tel = byDeviceId[dev.device_id];
      const st = tel?.status ?? 'nodata';
      if (st === 'up') {
        okCount += 1;
      } else if (st === 'down') {
        downCount += 1;
      }
      if (tel?.cableMovedSuspected) {
        cableMovedCount += 1;
      }
      const dupClass = classifyEdgeDeviceDuplex(dev.speed_mbps, dev.duplex);
      if (dupClass === 'duplex_mismatch') {
        mismatchCount += 1;
      } else if (dupClass === 'legacy_10m_half' || dupClass === 'legacy_10m_full') {
        legacy10mCount += 1;
      }
      const cat = (dev.device_type || 'Outro').trim();
      byCategory.set(cat, (byCategory.get(cat) ?? 0) + 1);
    }

    return {
      okCount,
      downCount,
      mismatchCount,
      cableMovedCount,
      legacy10mCount,
      categories: Array.from(byCategory.entries()).sort((a, b) => b[1] - a[1]),
    };
  }, [devices, byDeviceId]);

  const filteredDevices = useMemo(() => {
    const q = localQuery.trim().toLowerCase();

    const matches = devices.filter((dev) => {
      const tel = byDeviceId[dev.device_id];
      const st = tel?.status ?? 'nodata';
      const dupClass = classifyEdgeDeviceDuplex(dev.speed_mbps, dev.duplex);
      const cat = (dev.device_type || 'Outro').trim();

      if (categoryFilter && cat !== categoryFilter) {
        return false;
      }
      if (statusFilter === 'down' && st !== 'down') {
        return false;
      }
      if (statusFilter === 'mismatch' && dupClass !== 'duplex_mismatch') {
        return false;
      }
      if (statusFilter === 'cable_moved' && !tel?.cableMovedSuspected) {
        return false;
      }
      if (statusFilter === 'legacy_10m' && dupClass !== 'legacy_10m_half' && dupClass !== 'legacy_10m_full') {
        return false;
      }
      if (q) {
        const parentLabel = nodesById?.get(dev.parent_node_id)?.label?.toLowerCase() ?? '';
        const hit =
          dev.name.toLowerCase().includes(q) ||
          dev.ip.toLowerCase().includes(q) ||
          dev.switch_port.toLowerCase().includes(q) ||
          cat.toLowerCase().includes(q) ||
          parentLabel.includes(q);
        if (!hit) {
          return false;
        }
      }
      return true;
    });

    return matches.sort((a, b) => {
      const ta = byDeviceId[a.device_id];
      const tb = byDeviceId[b.device_id];
      const rank = (dev: EdgeDevice, tel?: EdgeDeviceTelemetry) => {
        const st = tel?.status ?? 'nodata';
        if (st === 'down') {
          return 0;
        }
        if (tel?.cableMovedSuspected) {
          return 1;
        }
        if (classifyEdgeDeviceDuplex(dev.speed_mbps, dev.duplex) === 'duplex_mismatch') {
          return 2;
        }
        if (st === 'warning') {
          return 3;
        }
        if (st === 'nodata') {
          return 4;
        }
        return 5;
      };
      return (
        rank(a, ta) - rank(b, tb) ||
        a.switch_port.localeCompare(b.switch_port, undefined, { numeric: true }) ||
        a.name.localeCompare(b.name)
      );
    });
  }, [devices, byDeviceId, categoryFilter, statusFilter, localQuery, nodesById]);

  const accent =
    summary.downCount > 0 || summary.mismatchCount > 0
      ? tokens.critical
      : summary.cableMovedCount > 0
      ? tokens.warning
      : tokens.accent;

  const chipBtnClass = (active: boolean, toneColor?: string) => css`
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 7px;
    border-radius: 999px;
    font-size: 10.5px;
    font-weight: 700;
    cursor: pointer;
    white-space: nowrap;
    border: 1px solid
      ${active
        ? toneColor ?? tokens.valeAccent
        : toneColor
        ? `color-mix(in srgb, ${toneColor} 45%, ${tokens.surfaceBorder})`
        : tokens.surfaceBorderStrong};
    background: ${active
      ? `color-mix(in srgb, ${toneColor ?? tokens.valeAccent} 16%, transparent)`
      : tokens.surfaceBg};
    color: ${active ? toneColor ?? tokens.valeAccent : toneColor ?? tokens.textSecondary};
    transition: border-color 120ms ease, background 120ms ease;

    &:hover {
      border-color: ${toneColor ?? tokens.valeAccent};
    }
  `;

  const subtitleParts = [
    `${devices.length} ativo(s)`,
    `${summary.okCount} OK`,
    summary.downCount > 0 ? `${summary.downCount} Fora` : null,
    summary.mismatchCount > 0 ? `${summary.mismatchCount} 100M Half` : null,
  ].filter(Boolean);

  return (
    <FloatingPopover
      id={id}
      open={open}
      mode={mode}
      anchorRect={anchorRect}
      followMapAnchor={followMapAnchor}
      preferredPlacement={showParentSwitch ? 'bottom' : 'right'}
      minWidth={showParentSwitch ? 340 : 255}
      maxWidth={showParentSwitch ? 440 : 330}
      maxHeightVh={showParentSwitch ? 62 : 50}
      title={title}
      subtitle={subtitleParts.join(' · ')}
      titleIcon={<PlugIcon size={15} color={accent} />}
      accentColor={accent}
      tokens={tokens}
      onClose={onClose}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
    >
      {/* Barra sempre visível: Pesquisa rápida da borda + Botão para abrir Mini-Topologia do Switch */}
      {devices.length > 0 && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <div style={{ position: 'relative', flex: 1, display: 'flex', alignItems: 'center' }}>
            <SearchIcon
              size={12}
              color={tokens.textMuted}
              style={{ position: 'absolute', left: 7, pointerEvents: 'none' }}
            />
            <input
              type="text"
              value={localQuery}
              onChange={(e) => setLocalQuery(e.target.value)}
              onKeyDown={(e) => e.stopPropagation()}
              placeholder="Filtrar nome, IP, porta..."
              aria-label="Filtrar dispositivos de borda"
              style={{
                width: '100%',
                height: 25,
                padding: localQuery ? '0 22px 0 24px' : '0 8px 0 24px',
                borderRadius: 5,
                fontSize: 11,
                border: `1px solid ${localQuery ? tokens.valeAccent : tokens.surfaceBorderStrong}`,
                background: tokens.surfaceBg,
                color: tokens.textPrimary,
                outline: 'none',
              }}
            />
            {localQuery && (
              <button
                type="button"
                onClick={() => setLocalQuery('')}
                aria-label="Limpar filtro de borda"
                style={{
                  position: 'absolute',
                  right: 4,
                  background: 'transparent',
                  border: 'none',
                  padding: 0,
                  width: 16,
                  height: 16,
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: tokens.textMuted,
                  cursor: 'pointer',
                }}
              >
                <CloseIcon size={11} />
              </button>
            )}
          </div>

          {onOpenEdgeTopology && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenEdgeTopology();
              }}
              title="Abrir mini-topologia em estrela deste switch com seus dispositivos de borda"
              aria-label="Ver topologia de borda"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                height: 25,
                padding: '0 8px',
                borderRadius: 5,
                fontSize: 10.5,
                fontWeight: 700,
                background: tokens.chipActiveBg,
                border: `1px solid ${tokens.chipActiveBorder}`,
                color: tokens.valeAccent,
                cursor: 'pointer',
                whiteSpace: 'nowrap',
                flexShrink: 0,
              }}
            >
              <BranchIcon size={11} />
              <span>Mini-topologia</span>
            </button>
          )}
        </div>
      )}

      {/* Filtros rápidos de diagnóstico (Fora, 100M Half Mismatch, Cabo movido?, 10M Legado) */}
      {(summary.downCount > 0 ||
        summary.mismatchCount > 0 ||
        summary.cableMovedCount > 0 ||
        summary.legacy10mCount > 0) && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
          <button
            type="button"
            className={chipBtnClass(statusFilter === 'all')}
            onClick={() => setStatusFilter('all')}
          >
            Todos ({devices.length})
          </button>
          {summary.downCount > 0 && (
            <button
              type="button"
              className={chipBtnClass(statusFilter === 'down', tokens.critical)}
              onClick={() => setStatusFilter((prev) => (prev === 'down' ? 'all' : 'down'))}
            >
              Fora ({summary.downCount})
            </button>
          )}
          {summary.mismatchCount > 0 && (
            <button
              type="button"
              className={chipBtnClass(statusFilter === 'mismatch', tokens.critical)}
              onClick={() => setStatusFilter((prev) => (prev === 'mismatch' ? 'all' : 'mismatch'))}
              title="Defeito real de Duplex Mismatch (IEEE 802.3u — 100 Mbps Half-Duplex)"
            >
              100M Half ({summary.mismatchCount})
            </button>
          )}
          {summary.cableMovedCount > 0 && (
            <button
              type="button"
              className={chipBtnClass(statusFilter === 'cable_moved', tokens.warning)}
              onClick={() => setStatusFilter((prev) => (prev === 'cable_moved' ? 'all' : 'cable_moved'))}
            >
              Cabo movido? ({summary.cableMovedCount})
            </button>
          )}
          {summary.legacy10mCount > 0 && (
            <button
              type="button"
              className={chipBtnClass(statusFilter === 'legacy_10m', tokens.textSecondary)}
              onClick={() => setStatusFilter((prev) => (prev === 'legacy_10m' ? 'all' : 'legacy_10m'))}
              title="Normal em hardware legado 10Base-T (relés antigos / conversores seriais)"
            >
              10M Legado ({summary.legacy10mCount})
            </button>
          )}
        </div>
      )}

      {/* Filtros por categoria de dispositivo */}
      {summary.categories.length > 1 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
          {summary.categories.map(([cat, count]) => (
            <button
              key={cat}
              type="button"
              className={chipBtnClass(categoryFilter === cat)}
              onClick={() => setCategoryFilter((prev) => (prev === cat ? null : cat))}
            >
              <EdgeDeviceIcon size={10} />
              <span>
                {cat}: {count}
              </span>
            </button>
          ))}
        </div>
      )}

      {/* Lista de dispositivos de borda */}
      {filteredDevices.length === 0 ? (
        <div style={{ fontSize: 11, color: tokens.textMuted, padding: '8px 2px', textAlign: 'center' }}>
          Nenhum dispositivo de borda corresponde ao filtro atual.
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
          {filteredDevices.map((dev) => {
            const dTel = byDeviceId[dev.device_id];
            const st = dTel?.status ?? 'nodata';
            const dupClass = classifyEdgeDeviceDuplex(dev.speed_mbps, dev.duplex);
            const isMismatch = dupClass === 'duplex_mismatch';
            const isLegacy10m = dupClass === 'legacy_10m_half' || dupClass === 'legacy_10m_full';
            const stColor =
              st === 'down'
                ? tokens.critical
                : st === 'up'
                ? tokens.ok
                : st === 'warning'
                ? tokens.warning
                : tokens.nodata;
            const parentNode = nodesById?.get(dev.parent_node_id);
            const speedText = dev.speed_mbps > 0 ? `${dev.speed_mbps}M` : '';
            const duplexText = dev.duplex ? dev.duplex : '';
            const linkModeText = [speedText, duplexText].filter(Boolean).join(' ');

            return (
              <div
                key={dev.device_id}
                onClick={
                  onSelectEdgeDevice
                    ? () => {
                        onClose();
                        onSelectEdgeDevice(dev);
                      }
                    : showParentSwitch && onSelectParentNode
                    ? () => {
                        onClose();
                        onSelectParentNode(dev.parent_node_id);
                      }
                    : undefined
                }
                title={
                  onSelectEdgeDevice
                    ? `Abrir métricas e diagnóstico de ${dev.name} no painel lateral direito`
                    : undefined
                }
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  padding: '6px 8px',
                  borderRadius: 6,
                  background: tokens.surfaceBg,
                  border: `1px solid ${
                    st === 'down' || isMismatch
                      ? `color-mix(in srgb, ${tokens.critical} 48%, ${tokens.surfaceBorder})`
                      : dTel?.cableMovedSuspected
                      ? `color-mix(in srgb, ${tokens.warning} 48%, ${tokens.surfaceBorder})`
                      : tokens.surfaceBorder
                  }`,
                  cursor:
                    onSelectEdgeDevice || (showParentSwitch && onSelectParentNode)
                      ? 'pointer'
                      : 'default',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0, flex: 1 }}>
                  {st === 'down' ? (
                    <XCircleIcon size={14} color={stColor} />
                  ) : st === 'up' ? (
                    <CheckCircleIcon size={14} color={stColor} />
                  ) : st === 'warning' ? (
                    <AlertTriangleIcon size={14} color={stColor} />
                  ) : (
                    <HelpCircleIcon size={14} color={stColor} />
                  )}
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div
                      style={{
                        fontSize: 11.5,
                        fontWeight: 700,
                        color: tokens.textPrimary,
                        lineHeight: 1.25,
                        wordBreak: 'break-word',
                      }}
                    >
                      {dev.name}
                    </div>
                    <div
                      style={{
                        fontSize: 10.5,
                        color: tokens.textSecondary,
                        fontFamily: MONO_FONT,
                        marginTop: 1,
                      }}
                    >
                      {dev.ip || 'sem IP'} · {dev.device_type || 'Borda'}
                      {showParentSwitch && parentNode ? ` · ${parentNode.label || parentNode.hostname}` : ''}
                    </div>
                  </div>
                </div>

                <div
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'flex-end',
                    gap: 3,
                    flexShrink: 0,
                  }}
                >
                  <span
                    style={{
                      fontSize: 10.5,
                      fontWeight: 700,
                      fontFamily: MONO_FONT,
                      padding: '1px 6px',
                      borderRadius: 4,
                      background: tokens.chipBg,
                      border: `1px solid ${tokens.chipBorder}`,
                      color: tokens.textPrimary,
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {dev.switch_port || 'porta?'}
                  </span>

                  {isMismatch && (
                    <span
                      style={{
                        fontSize: 9.5,
                        fontWeight: 800,
                        color: tokens.critical,
                        whiteSpace: 'nowrap',
                      }}
                      title="Defeito real de Duplex Mismatch (IEEE 802.3u)"
                    >
                      100M Half · Mismatch
                    </span>
                  )}

                  {isLegacy10m && (
                    <span
                      style={{
                        fontSize: 9.5,
                        fontWeight: 700,
                        color: tokens.textMuted,
                        whiteSpace: 'nowrap',
                      }}
                      title="Normal em hardware legado 10Base-T"
                    >
                      {linkModeText || '10M'} · Legado
                    </span>
                  )}

                  {!isMismatch && !isLegacy10m && linkModeText && (
                    <span
                      style={{
                        fontSize: 9.5,
                        fontWeight: 600,
                        fontFamily: MONO_FONT,
                        color: tokens.textMuted,
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {linkModeText}
                    </span>
                  )}

                  {dTel?.cableMovedSuspected && (
                    <span
                      style={{
                        fontSize: 9.5,
                        fontWeight: 800,
                        color: tokens.warning,
                        whiteSpace: 'nowrap',
                      }}
                    >
                      Cabo movido?
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </FloatingPopover>
  );
};
