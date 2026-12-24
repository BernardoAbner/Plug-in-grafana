---
name: vale-dynamic-table-ref
description: >-
  Surgical code map and reusable patterns from the vale-dynamic-table Grafana
  panel plugin (id: vale-dynamic-table). Read this skill when you need the uPlot
  gap-aware chart engine, universal threshold engine (gte/lte/eq), AlertBadgePopover
  (hover/pin/drawer), PanelInteractionContext isolation, sparklines, or rich cell renderers.
---

# Referência Cirúrgica — `vale-dynamic-table`

- **Plugin ID:** `vale-dynamic-table` (`Vale Dynamic Table`)
- **Diretório:** `c:\Proejto Plug-In grafana\vale-dynamic-table\`
- **Papel no ecossistema:** Tabela industrial virtualizada por host com sparklines `uPlot`, heatmap temporal, renderizadores de célula (badge, progressBar, segmentedBar, deltaTrend), filtros por coluna e diagnóstico de episódios de alerta.

---

## 1. Mapa de Arquivos e Onde Procurar

| Recurso | Arquivo | Símbolos / Contratos-Chave |
| :--- | :--- | :--- |
| **Motor `uPlot` + Gaps** | `src/components/UplotChart.tsx` | `estimateTypicalStepMs`, `resolveDisconnectThresholdMs`, `buildAlignedDataWithGaps`, `parseColorToRgba`, `resolveCanvasColor` |
| **Thresholds & Episódios** | `src/components/SimplePanel.tsx` | `resolveColumnThreshold` (`gte`\|`lte`\|`eq`, L139), `getAlertEpisodes` (L820), `getBadgeState` (L1164), `getFieldThresholds`, `getFieldExactMatch` |
| **Popover `!` (3 Níveis)** | `src/components/SimplePanel.tsx` | `AlertBadgePopover` (L3737) — estados `isHovered` → `isPinned` → `isDrawerOpen` via `createPortal` |
| **Renderizadores & Isolamento** | `src/components/CellRenderers.tsx` | `PanelInteractionContext`, `findClosestDataPoint` (`O(log N)`), `BadgeRenderer`, `ProgressBarRenderer` (`buildProgressBarGradient`), `SegmentedBarRenderer`, `DeltaTrendRenderer`, `HeatmapStrip` |
| **Sparkline `uPlot` Compacta** | `src/components/TableSparklineCell.tsx` | `TableSparklineCell`, `SparklineSeries` — auto-resize via `ResizeObserver` + callback `onChangeTimeRange` |
| **Tabela Virtualizada** | `src/components/TablePanel.tsx` | `TablePanel`, `HostRowData`, `MetricCellData`, `formatDuration` (`ROW_HEIGHT = 34`, `OVERSCAN = 6`) |
| **Filtros & Overrides** | `src/components/ColumnFilterModal.tsx`, `OverrideEditors.tsx` | `FilterBadgePopover`, `ColumnFilterConfig`, editores customizados de override |
| **Tipos Compartilhados** | `src/types.ts` | `DisconnectThresholdMode`, `ThresholdComparisonMode`, `NativeThresholdsConfig`, `MetricProfile`, `NativeUnit` |

---

## 2. O que é Padrão Reutilizável (Copiar/Adaptar em Novos Plugins)

1. **Detecção de Gaps/Desconexão (`UplotChart.tsx` L11–120):**
   - **Obrigatório** em qualquer gráfico temporal `uPlot`. Resolve o problema do Zabbix omitir linhas em períodos offline sem distorcer a média (usa mediana dos deltas em `estimateTypicalStepMs`).
2. **Motor Universal de Thresholds (`resolveColumnThreshold`, `SimplePanel.tsx` L139):**
   - Suporta `gte` (`>=`), `lte` (`<=`, ex.: bateria/espaço livre) e `eq` (`==`, ex.: ICMP Ping `0 = Down`, ignorando o base step `-Infinity`).
   - Retorna `{ isViolation, color, activeStep, baseStep }`.
3. **Interação Hover → Clique Fixo → Drawer (`AlertBadgePopover`, `SimplePanel.tsx` L3737):**
   - Modelo canônico para qualquer badge interativo (alertas `!`, dispositivos de borda em topologia, etc.): preview no hover, fixação no clique (`isPinned`), expansão para Drawer (`isDrawerOpen`) e retorno suave ao colapsar.
4. **Isolamento de Crosshair/Hover por Painel (`PanelInteractionContext`, `CellRenderers.tsx` L22–50):**
   - Evita vazamento de estado entre múltiplos painéis no mesmo dashboard sem usar eventos globais no `window`.
5. **Sparklines `uPlot` compactas (`TableSparklineCell.tsx`):**
   - Ideal para embutir gráficos leves dentro de Drawers laterais, popovers ou células de resumo.
6. **Busca binária temporal (`findClosestDataPoint`, `CellRenderers.tsx` L56–93):**
   - Use sempre para tooltips/crosshairs sincronizados em séries longas (`O(log N)`).

---

## 3. O que é Específico deste Plugin (NÃO é Regra Geral)

- Estrutura tabular fixa por `HostRowData` e virtualização com `ROW_HEIGHT = 34` (`TablePanel.tsx`).
- `HeatmapStrip`, `SegmentedBarRenderer`, `DeltaTrendRenderer` e `ColumnFilterModal` (reutilizar apenas quando o novo plugin tiver tabela ou visualização tabular).
- Chave de storage `ALERT_TIME_FILTER_STORAGE_KEY`.

---

## 4. Comandos de Verificação deste Plugin
```powershell
npm run build
powershell -ExecutionPolicy Bypass -File .\deploy.ps1 -VmUser bernardo -VmHost 192.168.86.136
```
