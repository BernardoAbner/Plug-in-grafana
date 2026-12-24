---
name: vale-grafana-standards
description: >-
  Shared mandatory rules, architecture contracts, and lookup map for all Vale
  Grafana panel plugins in this workspace. Activate before creating, duplicating,
  or architecting any new Grafana plugin (or refactoring shared patterns like
  Zabbix metric matching, uPlot charts, thresholds, and hover/click/drawer UI).
---

# Padrões Compartilhados — Plugins Grafana Vale

Este guia define **o que é regra obrigatória** vs. **o que é referência opcional** ao criar ou evoluir plugins Grafana neste workspace (`c:\Proejto Plug-In grafana\`).

---

## 1. Mapa Rápido: Onde Procurar Cada Recurso

Antes de reimplementar qualquer funcionalidade, consulte a skill do plugin correspondente:

| Necessidade no Novo Plugin | Skill para Ler | Arquivo-Chave de Referência |
| :--- | :--- | :--- |
| Match resiliente Zabbix (`History`/`Trends`), `MetricSelectorEditor`, Drawer lateral | `vale-dynamic-cards-ref` | `vale-dynamic-cards/src/metrics.ts`, `ClusterDetailDrawer.tsx` |
| Motor `uPlot` com gaps, thresholds `gte`/`lte`/`eq`, popover `!` (hover/pin/drawer), sparklines, isolamento de painel | `vale-dynamic-table-ref` | `vale-dynamic-table/src/components/UplotChart.tsx`, `CellRenderers.tsx`, `SimplePanel.tsx` |
| Gráfico temporal `uPlot` completo, episódios de alerta, overrides nativos por campo | `vale-stat-card-ref` | `vale-stat-card-source/src/components/SimplePanel.tsx`, `UplotChart.tsx` |

---

## 2. Regras Obrigatórias (Sempre Seguir)

### 2.1. Motor de Dados Zabbix Resiliente e Zero Hardcode
- **Match de métricas:** Sempre usar `listMetrics` + `matchMetric` + `getLastNonNullValue` (referência: `vale-dynamic-cards/src/metrics.ts`).
- **History vs. Trends:** O matcher deve tratar mudanças de campo (`Value` ↔ `avg`/`min`/`max`) e sufixos (`[avg]`, prefixos de host como `srv-01: ICMP ping`).
- **PROIBIDO fallback cruzado por `refId`:** Se a métrica salva possuir `frameName` ou nome canônico e estiver ausente no intervalo de tempo selecionado, **retorne `undefined`** (exibindo `-` ou `SEM DADOS`). Nunca capture outra métrica da mesma query apenas porque o `fieldName` também é `"Value"`.
- **Preservar rótulo original quando sem dados:** Em fallback de label, priorize `config.label || metric?.label || source?.frameName || source?.fieldName`.
- **Zero hardcode de nomenclatura:** Não fixe nomes de hosts, interfaces ou itens no código. Use mapeamento configurável nas opções do painel, `replaceVariables` para variáveis do Grafana e limpeza dinâmica de nomes (`getCleanMetricName`).

### 2.2. Padrões de Interação (Hover + Clique Fixo + Drawer)
- **Máquina de estados para popovers de inspeção/alerta (padrão `!`):**
  1. `isHovered`: passar o mouse abre preview flutuante rápido.
  2. `isPinned`: clicar fixa o popover aberto para inspeção/interação.
  3. `isDrawerOpen`: ação de expandir abre o Drawer lateral fixo (e colapsar pode retornar ao estado `pinned`).
  - Referência: `AlertBadgePopover` em `vale-dynamic-table/src/components/SimplePanel.tsx` (~L3737) e `ClusterDetailDrawer` em `vale-dynamic-cards/src/components/ClusterDetailDrawer.tsx`.
- **Renderização via Portal:** Popovers e Drawers devem usar `ReactDOM.createPortal(..., document.body)` posicionados via `getBoundingClientRect()` para nunca sofrerem corte por `overflow: hidden` dos containers do Grafana.
- **Fechamento previsível:** Sempre suportar clique fora (*click-outside*) e tecla `Esc`.
- **Isolamento entre painéis:** Nunca use listeners globais que vazem estado de hover/crosshair entre dois painéis no mesmo dashboard. Isole por `panelId` via Context (ex.: `PanelInteractionContext` em `vale-dynamic-table/src/components/CellRenderers.tsx`).

### 2.3. Motor de Gráficos `uPlot`, Detecção de Gaps e Thresholds
- **Biblioteca padrão de gráficos:** `uPlot` (`uplot/dist/uPlot.min.css`).
- **Gaps / Desconexão obrigatórios:** Datasources como o Zabbix omitem linhas em vez de enviar `null`. Sempre processar timestamps antes de desenhar:
  - `estimateTypicalStepMs(times)` → usa **mediana** dos deltas (imune a hiatos longos).
  - `resolveDisconnectThresholdMs(typicalStepMs, mode)` → padrão `auto` = `max(3.5 * step, 2 min)` ou modos explícitos (`1m`, `2m`, `5m`, `15m`, `30m`, `1h`, `never`).
  - `buildAlignedDataWithGaps(...)` → injeta pontos `null` explícitos para quebrar linha/área e encerrar episódios.
  - Referência: `vale-dynamic-table/src/components/UplotChart.tsx` (L11–120).
- **Motor universal de thresholds (`resolveColumnThreshold`):**
  - Deve suportar `gte` (`>=`), `lte` (`<=`) e `eq` (`==`, obrigatório para status binários/discretos como ICMP Ping `0 = Down`).
  - Prioridade de resolução: `override do campo > field.config.thresholds > panelFieldConfig.defaults.thresholds`.
  - Referência: `vale-dynamic-table/src/components/SimplePanel.tsx` (L139–260).

### 2.4. Arquitetura, Proteção Aditiva e Deploy
- **Não modificar `.config/`:** Gerenciado pelo `@grafana/create-plugin`.
- **Mudanças aditivas no `module.ts`:** Ao adicionar novos modos/estilos de visualização em plugins existentes, proteger todas as opções legadas com `showIf` explícito (ex.: `(o.style ?? 'default') === 'default'`) para nunca quebrar dashboards antigos.
- **Checklist de novo plugin:** Seguir rigorosamente o `AGENTS.md` da raiz (`src/plugin.json` `id` único, `package.json` `name`, `deploy.ps1` `$PluginId`, `allow_loading_unsigned_plugins` no `/etc/grafana/grafana.ini`).
- **Deploy obrigatório após alterações:** Executar `powershell -ExecutionPolicy Bypass -File .\deploy.ps1 -VmUser bernardo -VmHost 192.168.86.136` e orientar Hard Refresh (`Ctrl + Shift + R`).

### 2.5. Identidade Visual Padrão dos Plugins Vale (Não confundir com ISA-101)
Todos os plugins deste workspace compartilham uma identidade visual própria (não baseada na norma ISA-101) que **deve ser mantida por padrão** em novos plugins:
- **Superfície / Fundo Dark:** `#0c141d` com gradiente `linear-gradient(180deg, #0d1720 0%, #0c141d 55%, #0b121a 100%)`, borda `1px solid rgba(255, 255, 255, 0.06)` e `border-radius: 10px` a `12px`.
- **Sub-containers e Trilhos:** fundo `rgba(255, 255, 255, 0.03)` com borda `rgba(255, 255, 255, 0.04)`; trilho de barra de progresso `rgba(255, 255, 255, 0.08)`.
- **Paleta Semântica Padrão:**
  - **Verde (Padrão / Saudável / Destaque):** `#00B59B` (e `#10b981` em fallback saudável de barras).
  - **Amarelo / Âmbar (Alerta / Warning / Down moderado):** `#EAB839` (com suporte aos nomes do Grafana em `resolveAlertHexColor`: `yellow` `#FADE2A`, `dark-yellow` `#E0B400`, `orange` `#FF9830`).
  - **Vermelho (Crítico):** `#F2495C` / `#E02F44` / `#E24D42`.
  - **Cinza (`SEM DADOS` / No Data):** `#8e96a5` no tema dark (`#6e7687` no light), exibindo badge cinza translúcido (`SEM DADOS`) e `-` nos valores ausentes.
- **Tipografia Dark:** Valor principal `#f4f6fb`; rótulos/secundário `rgba(255, 255, 255, 0.55)` ou `theme.colors.text.secondary`.
- **Receita de Componentes Translúcidos (`color-mix`):**
  - **Badges de status:** fundo `color-mix(in srgb, <cor> 14%, transparent)` (ou `15%`), borda `1px solid color-mix(in srgb, <cor> 40%, transparent)`, texto na própria `<cor>`.
  - **Ícones contidos (`contained`):** fundo `color-mix(in srgb, <cor> 20%, transparent)`, borda `1px solid color-mix(in srgb, <cor> 30%, transparent)`.
  - **Card em alerta (fundo opcional):** fundo `color-mix(in srgb, <cor> 8%, transparent)`, `box-shadow: inset 0 0 10px color-mix(in srgb, <cor> 15%, transparent)`, borda `1px solid color-mix(in srgb, <cor> 20%, transparent)`.
- **Tema Claro:** Sempre verificar `theme.isDark` via `useTheme2()` e cair para `theme.colors.background.primary` / `theme.colors.text.primary` / `theme.colors.border.weak` no modo claro.

---

## 3. Validação Mínima Antes de Concluir
1. `npm run build` sem erros de TypeScript ou Webpack.
2. `npm test -- --watchAll=false` passando para utilitários de dados/match (quando aplicável).
3. `deploy.ps1` concluído na VM `192.168.86.136` com reinício do `grafana-server`.
