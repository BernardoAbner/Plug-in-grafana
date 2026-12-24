import React, { useState } from 'react';
import { Field, GrafanaTheme2, PanelProps } from '@grafana/data';
import { css } from '@emotion/css';
import { useStyles2, Icon, useTheme2 } from '@grafana/ui';
import { SimpleOptions, MetricSource } from '../types';
import { AvailableMetric, matchMetric, getLastNonNullValue } from '../metrics';
import {
  resolveColor,
  resolveCardIconName,
  getIconContainerStyle,
  formatFieldValue,
  getExceededColor,
  isHealthy,
} from './SimplePanel';
import { ClusterDetailDrawer } from './ClusterDetailDrawer';

export function getCleanMetricName(field?: Field): string {
  if (!field) {
    return '';
  }

  // 1. Prioridade para labels específicas de métrica/item
  const labelItem =
    field.labels?.item ||
    field.labels?.item_name ||
    field.labels?.itemName ||
    field.labels?.itemname ||
    field.labels?.Item ||
    field.labels?.metric ||
    field.labels?.Metric ||
    field.labels?.metric_name ||
    field.labels?.__name__ ||
    field.labels?.item_description;

  if (labelItem && typeof labelItem === 'string' && labelItem.trim()) {
    return labelItem.trim();
  }

  // 2. Extrai de displayNameFromDS ou field.name
  const rawName = (field.config?.displayNameFromDS || field.name || '').trim();
  if (!rawName) {
    return '';
  }

  // Remove o prefixo do hostname se houver (ex: "Host: CPU utilization" -> "CPU utilization")
  const colonIndex = rawName.indexOf(':');
  if (colonIndex !== -1 && colonIndex < rawName.length - 1) {
    const afterColon = rawName.substring(colonIndex + 1).trim();
    if (afterColon) {
      return afterColon;
    }
  }

  // Remove prefixo por hífen/traço se houver (ex: "Host - CPU utilization" -> "CPU utilization")
  const dashIndex = rawName.search(/\s+[-–—]\s+/);
  if (dashIndex !== -1) {
    const match = rawName.match(/\s+[-–—]\s+/);
    if (match && match.index !== undefined) {
      const afterDash = rawName.substring(match.index + match[0].length).trim();
      if (afterDash) {
        return afterDash;
      }
    }
  }

  return rawName;
}

export interface Props {
  index: number;
  options: SimpleOptions;
  data: PanelProps<SimpleOptions>['data'];
  availableMetrics?: AvailableMetric[];
  accent?: string;
  theme?: GrafanaTheme2;
  replaceVariables?: (value: string) => string;
  card?: {
    id: number;
    title: string;
    subtitle: string;
    icon: any;
    iconStyle: 'contained' | 'clean';
    statusColor: string;
    statusText: string;
    hasViolation: boolean;
  };
  [key: string]: any;
}

const getStyles = (
  theme: GrafanaTheme2,
  statusColor: string,
  accent: string,
  valueSize: 'sm' | 'md' | 'lg' = 'md',
  enablePopup = false
) => {
  const baseBg = theme.isDark ? '#0c141d' : theme.colors.background.primary;
  const cardGradient = theme.isDark
    ? 'linear-gradient(180deg, #0d1720 0%, #0c141d 55%, #0b121a 100%)'
    : 'none';
  const borderColor = theme.isDark ? 'rgba(255, 255, 255, 0.06)' : theme.colors.border.weak;
  const labelColor = theme.colors.text.secondary;
  const valueTextColor = theme.isDark ? '#f4f6fb' : theme.colors.text.primary;

  const valueFontSizeMap: Record<string, string> = {
    sm: '13px',
    md: '15px',
    lg: '17px',
  };
  const mainValueFontSize = valueFontSizeMap[valueSize] || '15px';

  return {
    paiCard: css`
      position: relative;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      border-radius: 10px;
      padding: 12px 14px;
      background-color: ${baseBg};
      background-image: ${cardGradient};
      border: 1px solid ${borderColor};
      border-left: 4px solid ${statusColor};
      overflow: hidden;
      font-family: ${theme.typography.fontFamily};
      gap: 12px;
      transition: all 0.25s ease;
      outline: none !important;
      box-sizing: border-box;
      height: 100%;
      ${enablePopup
        ? `
        cursor: pointer;
        &:hover {
          border-color: rgba(56, 189, 248, 0.45);
          box-shadow: 0 0 16px rgba(56, 189, 248, 0.16);
          transform: translateY(-1px);
        }
      `
        : ''}
    `,
    paiHeader: css`
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      z-index: 3;
    `,
    headerLeft: css`
      display: flex;
      align-items: center;
      gap: 10px;
      min-width: 0;
      flex: 1;
    `,
    titleWrap: css`
      display: flex;
      flex-direction: column;
      min-width: 0;
      flex: 1;
    `,
    title: css`
      color: ${valueTextColor};
      font-size: 16px;
      font-weight: ${theme.typography.fontWeightBold};
      line-height: 1.2;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    `,
    subtitle: css`
      color: ${valueTextColor};
      opacity: 0.45;
      font-size: 11px;
      line-height: 1.2;
      margin-top: 2px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    `,
    statusBadge: css`
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 3px 10px;
      border-radius: 99px;
      font-size: 10.5px;
      font-weight: ${theme.typography.fontWeightBold};
      text-transform: uppercase;
      letter-spacing: 0.04em;
      flex-shrink: 0;
      z-index: 3;
      background-color: color-mix(in srgb, ${statusColor} 14%, transparent);
      border: 1px solid color-mix(in srgb, ${statusColor} 40%, transparent);
      color: ${statusColor};
    `,
    statusDot: css`
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background-color: ${statusColor};
      box-shadow: 0 0 6px ${statusColor};
      flex-shrink: 0;
    `,
    bodyGrid: css`
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 20px;
      width: 100%;
      z-index: 3;
    `,
    column: css`
      display: flex;
      flex-direction: column;
      min-width: 0;
      box-sizing: border-box;
    `,
    columnTopRow: css`
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      gap: 8px;
    `,
    columnLabel: css`
      font-size: 11px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: ${labelColor};
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      min-width: 0;
    `,
    valueContainer: css`
      display: inline-flex;
      align-items: baseline;
      gap: 6px;
      flex-shrink: 0;
    `,
    columnMainValue: css`
      font-size: ${mainValueFontSize};
      font-weight: 700;
      color: ${valueTextColor};
      line-height: 1.1;
      white-space: nowrap;
    `,
    progressBarTrack: css`
      width: 100%;
      height: 7px;
      background: rgba(255, 255, 255, 0.08);
      border-radius: 99px;
      overflow: hidden;
      margin: 6px 0 4px 0;
    `,
    progressBarFill: css`
      height: 100%;
      border-radius: 99px;
      transition: width 0.4s ease;
    `,
    subMetricsText: css`
      font-size: 11px;
      color: ${labelColor};
      opacity: 0.5;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      margin-top: 2px;
    `,
    footerDivider: css`
      border-top: 1px solid rgba(255, 255, 255, 0.07);
      margin-top: 4px;
      padding-top: 8px;
      z-index: 3;
    `,
    footerRow: css`
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      font-size: 11px;
      color: ${labelColor};
    `,
    footerItem: css`
      display: flex;
      align-items: baseline;
      gap: 5px;
      min-width: 0;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    `,
    footerLabel: css`
      color: ${labelColor};
      white-space: nowrap;
    `,
    footerValue: css`
      font-weight: ${theme.typography.fontWeightBold};
      color: ${valueTextColor};
      white-space: nowrap;
    `,
  };
};

function findMetricByItemAndQuery(
  availableMetrics: AvailableMetric[],
  queryRef?: string,
  itemNamePattern?: string,
  fallbackRegex?: RegExp
): AvailableMetric | undefined {
  const targetRef = queryRef?.trim().toUpperCase();

  // 1. Filtra métricas pela Query especificada (se informada)
  const scopedMetrics = targetRef
    ? availableMetrics.filter((m) => m.source.refId?.toUpperCase() === targetRef)
    : availableMetrics;

  if (itemNamePattern && itemNamePattern.trim()) {
    const cleanTarget = itemNamePattern.trim();
    let regex: RegExp | null = null;
    if (cleanTarget.startsWith('/') && cleanTarget.endsWith('/') && cleanTarget.length > 2) {
      try {
        regex = new RegExp(cleanTarget.slice(1, -1), 'i');
      } catch {}
    }

    const testStr = (str?: string) => {
      if (!str) return false;
      if (regex) return regex.test(str);
      return str.toLowerCase().includes(cleanTarget.toLowerCase());
    };

    // Match por labels de item
    for (const m of scopedMetrics) {
      const lItem =
        m.field.labels?.item ||
        m.field.labels?.item_name ||
        m.field.labels?.itemName ||
        m.field.labels?.metric ||
        m.field.labels?.metric_name;
      if (typeof lItem === 'string' && testStr(lItem)) {
        return m;
      }
    }

    // Match por getCleanMetricName
    for (const m of scopedMetrics) {
      const cleanName = getCleanMetricName(m.field);
      if (cleanName && testStr(cleanName)) {
        return m;
      }
    }

    // Match por frame.name ou field.name
    for (const m of scopedMetrics) {
      const fName = m.frame.name || m.field.name || '';
      if (fName && testStr(fName)) {
        return m;
      }
    }
  }

  // Fallback para regex padrão caso o card tenha queryRef mas não tenha itemNamePattern
  if (fallbackRegex && targetRef) {
    for (const m of scopedMetrics) {
      const cleanName = getCleanMetricName(m.field);
      const rawName = m.frame.name || m.field.name || '';
      if (fallbackRegex.test(cleanName) || fallbackRegex.test(rawName)) {
        return m;
      }
    }
  }

  return undefined;
}

function extractMetric(
  source: MetricSource | undefined,
  availableMetrics: AvailableMetric[],
  theme: GrafanaTheme2,
  queryRef?: string,
  itemNamePattern?: string,
  fallbackRegex?: RegExp
) {
  let metric: AvailableMetric | undefined;

  // 1. Busca prioritária por nome do item (ou regex) dentro da queryRef do card
  if (itemNamePattern && itemNamePattern.trim()) {
    metric = findMetricByItemAndQuery(availableMetrics, queryRef, itemNamePattern, undefined);
  }

  // 2. Fallback para a fonte salva manualmente no combobox (estritamente da queryRef do card, se informada)
  if (!metric && source) {
    if (!queryRef || source.refId?.toUpperCase() === queryRef.toUpperCase()) {
      metric = matchMetric(availableMetrics, source);
    }
  }

  // 3. Fallback inteligente: regex padrão dentro da queryRef do card
  if (!metric && queryRef && fallbackRegex) {
    metric = findMetricByItemAndQuery(availableMetrics, queryRef, undefined, fallbackRegex);
  }

  if (!metric?.field) {
    return {
      text: '—',
      raw: undefined,
      color: undefined,
      exceededColor: undefined,
      min: 0,
      max: 100,
      field: undefined,
    };
  }

  const field = metric.field;
  const raw = getLastNonNullValue(field);
  if (raw === undefined || raw === null) {
    return {
      text: 'N/A',
      raw: undefined,
      color: undefined,
      exceededColor: undefined,
      min: field.config.min ?? 0,
      max: field.config.max ?? 100,
      field,
    };
  }

  const display = formatFieldValue(raw, field, theme);
  const exceededColor = getExceededColor(field, display.color, theme);
  const numVal = typeof raw === 'number' ? raw : parseFloat(String(raw));

  return {
    text: display.text,
    raw: isNaN(numVal) ? undefined : numVal,
    color: display.color,
    exceededColor,
    min: field.config.min ?? 0,
    max: field.config.max ?? 100,
    field,
  };
}

function calculateProgress(val: number | undefined, min: number, max: number): number {
  if (val === undefined || isNaN(val)) return 0;
  const span = max - min || 1;
  return Math.max(0, Math.min(100, ((val - min) / span) * 100));
}

function formatSubMetricsText(sub1Text?: string, sub2Text?: string): string {
  const hasSub1 = Boolean(sub1Text && sub1Text !== '—' && sub1Text !== 'N/A');
  const hasSub2 = Boolean(sub2Text && sub2Text !== '—' && sub2Text !== 'N/A');

  if (hasSub1 && hasSub2) {
    return `${sub1Text} / ${sub2Text}`;
  }
  if (hasSub1) return sub1Text!;
  if (hasSub2) return sub2Text!;
  return '—';
}

export const DualProgressMacroCard: React.FC<Props> = ({
  index,
  options,
  data,
  availableMetrics = [],
  accent = '#00B59B',
  theme: themeProp,
  replaceVariables,
  card,
}) => {
  const currentTheme = useTheme2();
  const theme = themeProp || currentTheme;
  const resolveTemplate = (val?: string) => (val ? (replaceVariables ? replaceVariables(val) : val) : '');

  // 1. Metadados do Card Pai
  const title = card?.title ?? resolveTemplate(options[`mc${index}_title`] || `Card Pai ${index}`);
  const subtitle = card?.subtitle ?? resolveTemplate(options[`mc${index}_subtitle`] || '');
  const icon = card?.icon ?? resolveCardIconName(options[`mc${index}_icon`] || 'server');
  const iconStyle = card?.iconStyle ?? (options[`mc${index}_iconStyle`] || 'contained');
  const showHeader = options.showParentHeader !== false;
  const showBadge = options[`parent_${index}_dual_show_badge`] !== false;

  // Query Ref deste Card Pai (ex: "A", "B", "C")
  const queryRef = resolveTemplate(options[`parent_${index}_query_ref`])?.trim().toUpperCase();

  // Escopo de métricas 100% isolado para este Card Pai
  const scopedMetrics = React.useMemo(() => {
    if (!queryRef) return availableMetrics;
    return availableMetrics.filter((m) => m.source.refId?.toUpperCase() === queryRef);
  }, [availableMetrics, queryRef]);

  // 2. Status Global do Card Pai (estritamente avaliado dentro da Query deste Card)
  let statusColor = accent;
  let statusText = 'NORMAL';

  {
    const statusSource = options[`mc${index}_statusSource`] as MetricSource | undefined;
    const metric = matchMetric(scopedMetrics, statusSource);
    const noDataColor = theme.isDark ? '#8e96a5' : '#6e7687';

    if (metric?.field) {
      const raw = getLastNonNullValue(metric.field);
      const healthy = raw === undefined ? undefined : isHealthy(raw);
      if (healthy === undefined) {
        statusColor = noDataColor;
        statusText = 'SEM DADOS';
      } else {
        const display = formatFieldValue(raw, metric.field, theme);
        const exceededColor = getExceededColor(metric.field, display.color, theme);
        statusColor = exceededColor || (display.color ? resolveColor(theme, display.color, accent) : accent);
        statusText = display.text || (healthy ? 'NORMAL' : 'ALERTA');
      }
    } else {
      statusColor = noDataColor;
      statusText = 'SEM DADOS';
    }
  }

  const valueSize = options.dualBarValueSize || 'md';
  const enablePopup = options[`parent_${index}_enable_popup`] !== false;
  const popupSide = (options[`parent_${index}_popup_side`] as 'left' | 'right') || 'right';
  const [isPopupOpen, setIsPopupOpen] = useState(false);

  const styles = useStyles2(() => getStyles(theme, statusColor, accent, valueSize, enablePopup));

  // 3. Barra Esquerda
  const leftItem = resolveTemplate(options[`parent_${index}_left_item`])?.trim();
  const leftSub1Item = resolveTemplate(options[`parent_${index}_left_sub1_item`])?.trim();
  const leftSub2Item = resolveTemplate(options[`parent_${index}_left_sub2_item`])?.trim();

  const rawLeftLabel = resolveTemplate(options[`parent_${index}_left_label`])?.trim();
  const leftMain = extractMetric(
    options[`parent_${index}_left_metric`],
    scopedMetrics,
    theme,
    queryRef,
    leftItem,
    /cpu.*(util|usage.*%)/i
  );
  const leftLabel = rawLeftLabel || getCleanMetricName(leftMain.field) || leftItem || 'Barra Esquerda';
  const leftSub1 = extractMetric(
    options[`parent_${index}_left_sub1`],
    scopedMetrics,
    theme,
    queryRef,
    leftSub1Item
  );
  const leftSub2 = extractMetric(
    options[`parent_${index}_left_sub2`],
    scopedMetrics,
    theme,
    queryRef,
    leftSub2Item
  );
  const leftPct = calculateProgress(leftMain.raw, leftMain.min, leftMain.max);
  const leftAlertColor = leftMain.exceededColor ? resolveColor(theme, leftMain.exceededColor, accent) : undefined;
  const leftBarColor = leftAlertColor || (leftMain.color ? resolveColor(theme, leftMain.color, accent) : accent);
  const leftSubText = formatSubMetricsText(leftSub1.text, leftSub2.text);

  // 4. Barra Direita
  const rightItem = resolveTemplate(options[`parent_${index}_right_item`])?.trim();
  const rightSub1Item = resolveTemplate(options[`parent_${index}_right_sub1_item`])?.trim();
  const rightSub2Item = resolveTemplate(options[`parent_${index}_right_sub2_item`])?.trim();

  const rawRightLabel = resolveTemplate(options[`parent_${index}_right_label`])?.trim();
  const rightMain = extractMetric(
    options[`parent_${index}_right_metric`],
    scopedMetrics,
    theme,
    queryRef,
    rightItem,
    /(memory|ram).*(util|usage.*%)/i
  );
  const rightLabel = rawRightLabel || getCleanMetricName(rightMain.field) || rightItem || 'Barra Direita';
  const rightSub1 = extractMetric(
    options[`parent_${index}_right_sub1`],
    scopedMetrics,
    theme,
    queryRef,
    rightSub1Item
  );
  const rightSub2 = extractMetric(
    options[`parent_${index}_right_sub2`],
    scopedMetrics,
    theme,
    queryRef,
    rightSub2Item
  );
  const rightPct = calculateProgress(rightMain.raw, rightMain.min, rightMain.max);
  const rightAlertColor = rightMain.exceededColor ? resolveColor(theme, rightMain.exceededColor, accent) : undefined;
  const rightBarColor = rightAlertColor || (rightMain.color ? resolveColor(theme, rightMain.color, accent) : accent);
  const rightSubText = formatSubMetricsText(rightSub1.text, rightSub2.text);

  // 5. Rodapé
  const footerLeftItem = resolveTemplate(options[`parent_${index}_footer_left_item`])?.trim();
  const rawFooterLeftLabel = resolveTemplate(options[`parent_${index}_footer_left_label`])?.trim();
  const footerLeftData = extractMetric(
    options[`parent_${index}_footer_left_metric`],
    scopedMetrics,
    theme,
    queryRef,
    footerLeftItem
  );
  const footerLeftLabel = rawFooterLeftLabel || getCleanMetricName(footerLeftData.field) || footerLeftItem;

  const footerRightItem = resolveTemplate(options[`parent_${index}_footer_right_item`])?.trim();
  const rawFooterRightLabel = resolveTemplate(options[`parent_${index}_footer_right_label`])?.trim();
  const footerRightData = extractMetric(
    options[`parent_${index}_footer_right_metric`],
    scopedMetrics,
    theme,
    queryRef,
    footerRightItem
  );
  const footerRightLabel = rawFooterRightLabel || getCleanMetricName(footerRightData.field) || footerRightItem;

  const hasFooterLeft = Boolean(footerLeftLabel || options[`parent_${index}_footer_left_metric`] || footerLeftItem);
  const hasFooterRight = Boolean(footerRightLabel || options[`parent_${index}_footer_right_metric`] || footerRightItem);
  const hasFooter = hasFooterLeft || hasFooterRight;

  return (
    <>
      <div
        className={styles.paiCard}
        onClick={() => {
          if (enablePopup) {
            setIsPopupOpen(true);
          }
        }}
        role={enablePopup ? 'button' : undefined}
        tabIndex={enablePopup ? 0 : undefined}
        onKeyDown={(e) => {
          if (enablePopup && (e.key === 'Enter' || e.key === ' ')) {
            setIsPopupOpen(true);
          }
        }}
        title={enablePopup ? `Clique para abrir Raio-X do Cluster (${title})` : undefined}
      >
        {/* ─── 1. Header ISA-101 ─────────────────────────────────────── */}
        {showHeader && (
          <div className={styles.paiHeader}>
            <div className={styles.headerLeft}>
              <div style={getIconContainerStyle(iconStyle, statusColor, 28, 6)}>
                <Icon name={icon} size={iconStyle === 'clean' ? 'md' : 'sm'} />
              </div>
              <div className={styles.titleWrap}>
                <div className={styles.title} title={title}>
                  {title}
                </div>
                {subtitle && (
                  <div className={styles.subtitle} title={subtitle}>
                    {subtitle}
                  </div>
                )}
              </div>
            </div>
            {showBadge && (
              <div className={styles.statusBadge}>
                <span className={styles.statusDot} />
                <span>{statusText}</span>
              </div>
            )}
          </div>
        )}

        {/* ─── 2. Corpo: Barras de Progresso Dupla (CSS Grid) ──────── */}
        <div className={styles.bodyGrid}>
          {/* Coluna Esquerda */}
          <div className={styles.column}>
            <div className={styles.columnTopRow}>
              <span className={styles.columnLabel} title={leftLabel}>
                {leftLabel}
              </span>
              <div className={styles.valueContainer}>
                <span
                  className={styles.columnMainValue}
                  style={{ color: leftAlertColor || undefined }}
                >
                  {leftMain.text}
                </span>
              </div>
            </div>
            <div className={styles.progressBarTrack}>
              <div
                className={styles.progressBarFill}
                style={{ width: `${leftPct}%`, backgroundColor: leftBarColor }}
              />
            </div>
            <div className={styles.subMetricsText} title={leftSubText}>
              {leftSubText}
            </div>
          </div>

          {/* Coluna Direita */}
          <div className={styles.column}>
            <div className={styles.columnTopRow}>
              <span className={styles.columnLabel} title={rightLabel}>
                {rightLabel}
              </span>
              <div className={styles.valueContainer}>
                <span
                  className={styles.columnMainValue}
                  style={{ color: rightAlertColor || undefined }}
                >
                  {rightMain.text}
                </span>
              </div>
            </div>
            <div className={styles.progressBarTrack}>
              <div
                className={styles.progressBarFill}
                style={{ width: `${rightPct}%`, backgroundColor: rightBarColor }}
              />
            </div>
            <div className={styles.subMetricsText} title={rightSubText}>
              {rightSubText}
            </div>
          </div>
        </div>

        {/* ─── 3. Divisória e Rodapé ──────────────────────────────────── */}
        {hasFooter && (
          <div className={styles.footerDivider}>
            <div className={styles.footerRow}>
              {/* Esquerda */}
              <div className={styles.footerItem}>
                {footerLeftLabel && <span className={styles.footerLabel}>{footerLeftLabel}:</span>}
                <span
                  className={styles.footerValue}
                  style={{
                    color: footerLeftData.exceededColor
                      ? resolveColor(theme, footerLeftData.exceededColor)
                      : undefined,
                  }}
                >
                  {footerLeftData.text}
                </span>
              </div>

              {/* Direita */}
              <div className={styles.footerItem} style={{ marginLeft: 'auto' }}>
                {footerRightLabel && <span className={styles.footerLabel}>{footerRightLabel}:</span>}
                <span
                  className={styles.footerValue}
                  style={{
                    color: footerRightData.exceededColor
                      ? resolveColor(theme, footerRightData.exceededColor)
                      : undefined,
                  }}
                >
                  {footerRightData.text}
                </span>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* ─── Pop-up Lateral (Gaveta de Raio-X do Cluster de 50% da Tela) ─── */}
      {enablePopup && (
        <ClusterDetailDrawer
          isOpen={isPopupOpen}
          onClose={() => setIsPopupOpen(false)}
          clusterTitle={title}
          clusterSubtitle={subtitle}
          clusterIcon={icon}
          statusColor={statusColor}
          statusText={statusText}
          accent={accent}
          theme={theme}
          side={popupSide}
          data={data}
          options={options}
          cardIndex={index}
          replaceVariables={replaceVariables}
        />
      )}
    </>
  );
};
