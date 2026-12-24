---
name: vale-stat-card-ref
description: >-
  Surgical code map and reusable patterns from the vale-stat-card-source Grafana
  panel plugin (id: vale-valestatcard-panel, Vale-Time-Series). Read this skill
  when you need full uPlot time-series charts, historical alert episode detection,
  granular fieldConfig overrides, or stat-card summary calculations.
---

# Referência Cirúrgica — `vale-stat-card-source` (`Vale-Time-Series`)

- **Plugin ID:** `vale-valestatcard-panel` (`Vale-Time-Series`)
- **Diretório:** `c:\Proejto Plug-In grafana\vale-stat-card-source\`
- **Papel no ecossistema:** Cards de série temporal com valor principal, resumo estatístico (Mín/Méd/Máx), gráfico `uPlot` completo, episódios históricos de alerta e overrides granulares por campo.

---

## 1. Mapa de Arquivos e Onde Procurar

| Recurso | Arquivo | Símbolos / Contratos-Chave |
| :--- | :--- | :--- |
| **Gráfico `uPlot` Completo** | `src/components/UplotChart.tsx` | `UplotChart` (linha, área, barra, pontos, interpolação, padrão sólido/tracejado, gradiente, linha de threshold tracejada) + `estimateTypicalStepMs`, `resolveDisconnectThresholdMs`, `buildAlignedDataWithGaps` |
| **Thresholds & Episódios** | `src/components/SimplePanel.tsx` | `resolveColumnThreshold` (L132), `getFieldThresholds`, `getFieldExactMatch`, `getAlertEpisodes` (L675), `getBadgeState` (L1019), `AlertBadgePopover` (L3592) |
| **Ícones & Tipografia** | `src/components/SimplePanel.tsx` | `HistoryAlertIcon` (SVG customizado de alerta histórico, L23), `resolveIconName` (aliases + `VALID_ICONS`), `getAdaptiveTitleStyle` |
| **Configuração de Overrides** | `src/module.ts` | `useFieldConfig` com `useCustomConfig` (overrides por campo: `labelColorMode`, `colorLabelByThreshold`, `exactThresholdMatch`, `chartType`, `lineInterpolation`) |
| **Tipos de Gráfico & Unidade** | `src/types.ts` | `ChartType`, `ThresholdMode`, `LineInterpolation`, `LinePattern`, `LineGradient`, `DisconnectThresholdMode`, `NativeUnit`, `CustomFieldConfig` |

---

## 2. O que é Padrão Reutilizável (Copiar/Adaptar em Novos Plugins)

1. **Gráfico `uPlot` completo com linha de threshold e gaps (`UplotChart.tsx`):**
   - **Obrigatório** quando o novo plugin exibir gráficos temporais completos (ex.: no Drawer lateral de um switch no plugin de topologia).
   - Já lida com séries desalinhadas, `DisconnectThresholdMode`, e renderização limpa no tema dark/light.
2. **Detecção de Episódios Históricos (`getAlertEpisodes` + `getBadgeState` + `HistoryAlertIcon`):**
   - Diferencia visualmente **alerta ativo agora** (`active`) de **alerta ocorrido na janela temporal** (`historical`) e **saudável** (`normal`).
   - Encerra episódios automaticamente quando há gap maior que `resolveDisconnectThresholdMs`.
3. **Leitura de Overrides Nativos do Grafana (`getFieldThresholds` + `getFieldExactMatch`):**
   - Respeita `panelFieldConfig.overrides` (`byName`, `byRegexp`, `byType`) antes de cair em `field.config` e `defaults`.
   - Evita que overrides configurados pelo usuário na aba *Overrides* do Grafana sejam ignorados pelo plugin.
4. **Formatação nativa (`formatFieldValue`):**
   - Delega unidades, decimais e mapeamentos de valor para `field.display || getDisplayProcessor({ field, theme })`.

---

## 3. O que é Específico deste Plugin (NÃO é Regra Geral)

- Layout de card individual de série temporal com cabeçalho + valor grande + barra Mín/Méd/Máx + sparkline inferior.
- Opções de estilo específicas de card (`labelColorMode`, `showSparkline`, `barMode` grouped/stacked).
- Note que `vale-dynamic-table` possui versões mais recentes de `CellRenderers` e `TableSparklineCell`; para **gráficos completos**, use `vale-stat-card-source/src/components/UplotChart.tsx`, e para **sparklines compactas / células**, use `vale-dynamic-table`.

---

## 4. Comandos de Verificação deste Plugin
```powershell
npm run build
powershell -ExecutionPolicy Bypass -File .\deploy.ps1 -VmUser bernardo -VmHost 192.168.86.136
```
