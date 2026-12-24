---
name: vale-dynamic-cards-ref
description: >-
  Surgical code map and reusable patterns from the vale-dynamic-cards Grafana
  panel plugin (id: vale-dynamic-cards-panel). Read this skill when you need
  resilient Zabbix metric matching (metrics.ts), MetricSelectorEditor, additive
  viewMode/style routing, Split Progress Dual Bars, or a side Detail Drawer.
---

# Referência Cirúrgica — `vale-dynamic-cards`

- **Plugin ID:** `vale-dynamic-cards-panel` (`Vale-Dynamic-Cards`)
- **Diretório:** `c:\Proejto Plug-In grafana\vale-dynamic-cards\`
- **Papel no ecossistema:** Barra de Status de host, Macro-Cards (Grade Assimétrica, Horizontal e Barra Dupla) e Drawer lateral de detalhamento de hosts/cluster.

---

## 1. Mapa de Arquivos e Onde Procurar

| Recurso | Arquivo | Símbolos / Contratos-Chave |
| :--- | :--- | :--- |
| **Motor de Match Zabbix** | `src/metrics.ts` | `listMetrics(frames)`, `matchMetric(available, savedSource)`, `getLastNonNullValue(field)`, `cleanMetricString(name)`, `sourceKey(source)` |
| **Testes de Match** | `src/metrics.test.ts` | Casos de History→Trends (`Value`→`avg`), prefixo de host e bloqueio de fallback cruzado |
| **Seletor de Métrica no Editor** | `src/components/MetricSelectorEditor.tsx` | `MetricSelectorEditor` — `Combobox` que salva `MetricSource` estável e exibe `(Ausente)` quando fora da janela |
| **Roteamento e Helpers** | `src/components/SimplePanel.tsx` | `resolveColor`, `resolveCardIconName`, `getIconContainerStyle`, `formatFieldValue`, `getExceededColor`, `isHealthy` |
| **Macro-Card Barra Dupla** | `src/components/DualProgressMacroCard.tsx` | `DualProgressMacroCard`, `getCleanMetricName(field)` (remove prefixo `Host:`/`Host -`) |
| **Drawer Lateral Fixo** | `src/components/ClusterDetailDrawer.tsx` | `ClusterDetailDrawer`, `extractHostName(df, field)`, `hexToRgba` — renderizado via `ReactDOM.createPortal` |
| **Opções Aditivas** | `src/module.ts` | `viewMode` (`status_bar` \| `macro_cards`), `macroCardStyle` (`default` \| `dual_bar`) com `showIf` protegido |
| **Tipos Base** | `src/types.ts` | `MetricSource`, `DynamicCardOptions`, `MacroCardStyle`, `CustomFieldConfig` |

---

## 2. O que é Padrão Reutilizável (Copiar/Adaptar em Novos Plugins)

1. **`src/metrics.ts` (`matchMetric` + `getLastNonNullValue`):**
   - **Obrigatório** sempre que o plugin selecionar séries por `MetricSource` vindo do Zabbix.
   - Ordem de resolução: (1) `sourceKey` exato → (2) `refId` + nome canônico → (3) nome canônico global → (4) `frameName` literal/label → **retorna `undefined` se tinha `frameName`/nome canônico** (nunca sequestra outra métrica com `fieldName: "Value"`).
2. **`getCleanMetricName` (`DualProgressMacroCard.tsx` L17–67) e `extractHostName` (`ClusterDetailDrawer.tsx` L98–120):**
   - Reutilize para separar `hostname` do nome do item em séries do Zabbix/Prometheus (labels `host`/`hostname`/`item` → fallback split por `:` ou ` - `).
3. **Bifurcação aditiva de layouts (`SimplePanel.tsx` + `module.ts`):**
   - Ao criar novos estilos dentro de um painel, isole o novo componente em arquivo próprio e proteja os campos antigos no `module.ts` com `&& (o.macroCardStyle ?? 'default') === 'default'`.
4. **Drawer Lateral via Portal (`ClusterDetailDrawer.tsx`):**
   - Referência pronta para menu lateral fixo de inspeção de host/switch com histórico temporal e fechamento controlado.
5. **Fallback seguro de ícones (`resolveCardIconName`):**
   - Mapeia aliases industriais (`server`→`database`, `hdd`→`save`, `wifi`→`signal`, `radio`→`rss`) + `isIconName(icon)` para nunca renderizar ícone quebrado no `@grafana/ui`.

---

## 3. O que é Específico deste Plugin (NÃO é Regra Geral)

- Grid assimétrico de 6 colunas (`getChildGridSpan` em `SimplePanel.tsx`) e limite fixo de 5 Cards Pais / 8 filhos (`mc1..mc5`).
- Layout específico de Barra de Status (`status_bar`) e `NestedGroupPanel.tsx` (modo legado).
- Cores inline e proporções fixas de altura (`52px`) dos sub-cards.

---

## 4. Comandos de Verificação deste Plugin
```powershell
npm test -- --watchAll=false src/metrics.test.ts
npm run build
powershell -ExecutionPolicy Bypass -File .\deploy.ps1 -VmUser bernardo -VmHost 192.168.86.136
```
