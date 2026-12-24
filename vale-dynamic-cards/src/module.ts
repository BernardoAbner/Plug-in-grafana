import { FieldConfigProperty, PanelPlugin } from '@grafana/data';
import { SimpleOptions, CustomFieldConfig } from './types';
import { MetricSelectorEditor } from './components/MetricSelectorEditor';
import { SimplePanel } from './components/SimplePanel';

// Catálogo de ícones industriais agrupado por categoria
// (compartilhado entre o override de campo e a opção da Barra de Status)
const ICON_OPTIONS = [
  {
    label: 'Infra & TI',
    options: [
      { label: 'Servidor (Server)', value: 'server' },
      { label: 'Banco de Dados (Database)', value: 'database' },
      { label: 'Nuvem (Cloud)', value: 'cloud' },
      { label: 'Wi-Fi', value: 'wifi' },
      { label: 'Rádio (Radio)', value: 'radio' },
      { label: 'Escudo (Shield)', value: 'shield' },
      { label: 'Cadeado (Lock)', value: 'lock' },
    ],
  },
  {
    label: 'Automação & Indústria',
    options: [
      { label: 'Energia (Bolt)', value: 'bolt' },
      { label: 'Conector (Plug)', value: 'plug' },
      { label: 'Ligado/Desligado (Power)', value: 'power' },
      { label: 'Engrenagem (Cog)', value: 'cog' },
      { label: 'Painel (Dashboard)', value: 'dashboard' },
      { label: 'Ajustes (Sliders)', value: 'sliders-v-alt' },
    ],
  },
  {
    label: 'Status & Alertas',
    options: [
      { label: 'Sucesso (Check)', value: 'check-circle' },
      { label: 'Alerta (Triangle)', value: 'exclamation-triangle' },
      { label: 'Erro (Times)', value: 'times-circle' },
      { label: 'Informação (Info)', value: 'info-circle' },
      { label: 'Sino (Bell)', value: 'bell' },
    ],
  },
  {
    label: 'Componentes',
    options: [
      { label: 'Cubo (Cube)', value: 'cube' },
      { label: 'Camadas (Layer Group)', value: 'layer-group' },
      { label: 'Rede (Sitemap)', value: 'sitemap' },
      { label: 'Disco (HDD)', value: 'hdd' },
    ],
  },
];

export const plugin = new PanelPlugin<SimpleOptions, CustomFieldConfig>(SimplePanel)
  .setNoPadding()
  .useFieldConfig({
    disableStandardOptions: [
      FieldConfigProperty.Min,
      FieldConfigProperty.Max,
      FieldConfigProperty.FieldMinMax,
      FieldConfigProperty.DisplayName,
      FieldConfigProperty.NoValue,
      FieldConfigProperty.Links,
      FieldConfigProperty.Actions,
      FieldConfigProperty.Color,
      FieldConfigProperty.Unit,
      FieldConfigProperty.Decimals,
    ],
    useCustomConfig: (builder) => {
      builder
        .addTextInput({
          path: 'label',
          name: 'Label personalizado',
          category: ['Cabeçalho'],
        })
        .addSelect({
          path: 'icon',
          name: 'Ícone da Métrica',
          category: ['Cabeçalho'],
          settings: { options: ICON_OPTIONS },
        })
        .addRadio({
          path: 'iconStyle',
          name: 'Estilo do Ícone',
          category: ['Cabeçalho'],
          settings: {
            options: [
              { value: 'contained', label: 'Contido (Fundo Escuro)' },
              { value: 'clean', label: 'Livre (Sem Fundo)' },
            ],
          },
        })
        .addRadio({
          path: 'iconFollowThreshold',
          name: 'Ícone segue cor do limite (Threshold)',
          category: ['Cabeçalho'],
          defaultValue: 'auto',
          settings: {
            options: [
              { value: 'auto', label: 'Usar global' },
              { value: true, label: 'Sim' },
              { value: false, label: 'Não' },
            ],
          },
        });
    },
  })
  .setPanelOptions((builder) => {
    builder
      // ─── Categoria: Exibição Geral ──────────────────────────────────────────
      .addRadio({
        path: 'viewMode',
        name: 'Modo de exibição',
        defaultValue: 'status_bar',
        category: ['Exibição'],
        settings: {
          options: [
            { value: 'status_bar', label: 'Barra de status' },
            { value: 'macro_cards', label: 'Macro-Cards (NOC)' },
          ],
        },
      })
      .addColorPicker({
        path: 'defaultColor',
        name: 'Cor Padrão',
        category: ['Exibição'],
      })

      // ─── Categoria: Barra de Status - Bloco Principal (Esquerda) ─────────────
      .addTextInput({
        path: 'headerTitle',
        name: 'Hostname / Rótulo Principal',
        description: 'Aceita variáveis do dashboard, por exemplo: ${hostname}.',
        defaultValue: '${hostname}',
        category: ['Barra de Status - Bloco Principal (Esquerda)'],
        showIf: (o) => o.viewMode === 'status_bar',
      })
      .addCustomEditor({
        id: 'headerDetailSource',
        path: 'headerDetailSource',
        name: 'Métrica abaixo do hostname',
        description: 'Selecione um campo de texto ou número para aparecer abaixo do hostname.',
        editor: MetricSelectorEditor,
        category: ['Barra de Status - Bloco Principal (Esquerda)'],
        showIf: (o) => o.viewMode === 'status_bar',
      })
      .addBooleanSwitch({
        path: 'showIcon',
        name: 'Mostrar Ícone do Host',
        defaultValue: true,
        category: ['Barra de Status - Bloco Principal (Esquerda)'],
        showIf: (o) => o.viewMode === 'status_bar',
      })
      .addSelect({
        path: 'defaultIcon',
        name: 'Ícone Principal',
        defaultValue: 'server',
        category: ['Barra de Status - Bloco Principal (Esquerda)'],
        settings: { options: ICON_OPTIONS },
        showIf: (o) => o.viewMode === 'status_bar' && o.showIcon !== false,
      })
      .addRadio({
        path: 'iconStyle',
        name: 'Estilo do Ícone Principal',
        defaultValue: 'contained',
        category: ['Barra de Status - Bloco Principal (Esquerda)'],
        settings: {
          options: [
            { value: 'contained', label: 'Contido (Fundo Escuro)' },
            { value: 'clean', label: 'Livre (Sem Fundo)' },
          ],
        },
        showIf: (o) => o.viewMode === 'status_bar' && o.showIcon !== false,
      })
      .addCustomEditor({
        id: 'indicator1Source',
        path: 'indicator1Source',
        name: 'Indicador 1 (Campo)',
        editor: MetricSelectorEditor,
        category: ['Barra de Status - Bloco Principal (Esquerda)'],
        showIf: (o) => o.viewMode === 'status_bar',
      })
      .addTextInput({
        path: 'indicator1Label',
        name: 'Indicador 1 (Rótulo)',
        defaultValue: '',
        category: ['Barra de Status - Bloco Principal (Esquerda)'],
        showIf: (o) => o.viewMode === 'status_bar',
      })
      .addCustomEditor({
        id: 'indicator2Source',
        path: 'indicator2Source',
        name: 'Indicador 2 (Campo)',
        editor: MetricSelectorEditor,
        category: ['Barra de Status - Bloco Principal (Esquerda)'],
        showIf: (o) => o.viewMode === 'status_bar',
      })
      .addTextInput({
        path: 'indicator2Label',
        name: 'Indicador 2 (Rótulo)',
        defaultValue: '',
        category: ['Barra de Status - Bloco Principal (Esquerda)'],
        showIf: (o) => o.viewMode === 'status_bar',
      })
      .addBooleanSwitch({
        path: 'badgesFollowThreshold',
        name: 'Badges seguem Threshold',
        description: 'Aplica a cor do threshold aos badges de status principais na Barra de status',
        category: ['Barra de Status - Bloco Principal (Esquerda)'],
        defaultValue: false,
        showIf: (o) => o.viewMode === 'status_bar',
      })
      .addCustomEditor({
        id: 'statusBar_uptimeMetric',
        path: 'statusBar_uptimeMetric',
        name: 'Uptime / Downtime (Campo)',
        description: 'Selecione uma métrica de disponibilidade (tempo ou porcentagem) para o badge dedicado.',
        editor: MetricSelectorEditor,
        category: ['Barra de Status - Bloco Principal (Esquerda)'],
        showIf: (o) => o.viewMode === 'status_bar',
      })
      .addTextInput({
        path: 'statusBar_uptimeLabel',
        name: 'Uptime / Downtime (Rótulo)',
        defaultValue: 'UPTIME',
        category: ['Barra de Status - Bloco Principal (Esquerda)'],
        showIf: (o) => o.viewMode === 'status_bar',
      })

      // ─── Categoria: Barra de Status - Telemetria Secundária (Direita) ────────
      .addBooleanSwitch({
        path: 'metricsFollowThreshold',
        name: 'Métricas laterais seguem Threshold',
        description: 'Aplica a cor do threshold às 5 métricas da lateral direita na Barra de status',
        category: ['Barra de Status - Telemetria Secundária (Direita)'],
        defaultValue: false,
        showIf: (o) => o.viewMode === 'status_bar',
      })
      .addCustomEditor({
        id: 'statusBarMetric1Source',
        path: 'statusBarMetric1Source',
        name: 'Métrica 1 (Campo)',
        editor: MetricSelectorEditor,
        category: ['Barra de Status - Telemetria Secundária (Direita)'],
        showIf: (o) => o.viewMode === 'status_bar',
      })
      .addTextInput({
        path: 'statusBarMetric1Label',
        name: 'Métrica 1 (Rótulo)',
        category: ['Barra de Status - Telemetria Secundária (Direita)'],
        showIf: (o) => o.viewMode === 'status_bar',
      })
      .addCustomEditor({
        id: 'statusBarMetric2Source',
        path: 'statusBarMetric2Source',
        name: 'Métrica 2 (Campo)',
        editor: MetricSelectorEditor,
        category: ['Barra de Status - Telemetria Secundária (Direita)'],
        showIf: (o) => o.viewMode === 'status_bar',
      })
      .addTextInput({
        path: 'statusBarMetric2Label',
        name: 'Métrica 2 (Rótulo)',
        category: ['Barra de Status - Telemetria Secundária (Direita)'],
        showIf: (o) => o.viewMode === 'status_bar',
      })
      .addCustomEditor({
        id: 'statusBarMetric3Source',
        path: 'statusBarMetric3Source',
        name: 'Métrica 3 (Campo)',
        editor: MetricSelectorEditor,
        category: ['Barra de Status - Telemetria Secundária (Direita)'],
        showIf: (o) => o.viewMode === 'status_bar',
      })
      .addTextInput({
        path: 'statusBarMetric3Label',
        name: 'Métrica 3 (Rótulo)',
        category: ['Barra de Status - Telemetria Secundária (Direita)'],
        showIf: (o) => o.viewMode === 'status_bar',
      })
      .addCustomEditor({
        id: 'statusBarMetric4Source',
        path: 'statusBarMetric4Source',
        name: 'Métrica 4 (Campo)',
        editor: MetricSelectorEditor,
        category: ['Barra de Status - Telemetria Secundária (Direita)'],
        showIf: (o) => o.viewMode === 'status_bar',
      })
      .addTextInput({
        path: 'statusBarMetric4Label',
        name: 'Métrica 4 (Rótulo)',
        category: ['Barra de Status - Telemetria Secundária (Direita)'],
        showIf: (o) => o.viewMode === 'status_bar',
      })
      .addCustomEditor({
        id: 'statusBarMetric5Source',
        path: 'statusBarMetric5Source',
        name: 'Métrica 5 (Campo)',
        editor: MetricSelectorEditor,
        category: ['Barra de Status - Telemetria Secundária (Direita)'],
        showIf: (o) => o.viewMode === 'status_bar',
      })
      .addTextInput({
        path: 'statusBarMetric5Label',
        name: 'Métrica 5 (Rótulo)',
        category: ['Barra de Status - Telemetria Secundária (Direita)'],
        showIf: (o) => o.viewMode === 'status_bar',
      })

      // ─── Categoria: Macro-Cards ─────────────────────────────────────────────
      .addRadio({
        path: 'macroCardStyle',
        name: 'Estilo de Visualização dos Macro-Cards',
        defaultValue: 'default',
        category: ['Macro-Cards'],
        settings: {
          options: [
            { value: 'default', label: 'Padrão - Grade/Horizontal' },
            { value: 'dual_bar', label: 'Barra Dupla - Split Progress' },
          ],
        },
        showIf: (o) => o.viewMode === 'macro_cards' || (o as any).displayMode === 'macro',
      })
      .addTextInput({
        path: 'macroCardsLabel',
        name: 'Rótulo do Agrupamento',
        description: 'Texto exibido no fundo do painel inteiro',
        defaultValue: 'VISÃO GERAL NOC',
        category: ['Macro-Cards'],
        showIf: (o) => o.viewMode === 'macro_cards' || (o as any).displayMode === 'macro',
      })
      .addNumberInput({
        path: 'macroCardsCount',
        name: 'Quantidade de Cards Pais',
        description: 'Define quantos Cards Pais serão exibidos (1 a 5)',
        defaultValue: 1,
        category: ['Macro-Cards'],
        settings: { min: 1, max: 5, integer: true },
        showIf: (o) => o.viewMode === 'macro_cards' || (o as any).displayMode === 'macro',
      })
      .addBooleanSwitch({
        path: 'showParentHeader',
        name: 'Mostrar Cabeçalho dos Pais',
        description: 'Ativa ou desativa o ícone, título e status de todos os cards pais.',
        defaultValue: true,
        category: ['Macro-Cards'],
        showIf: (o) => o.viewMode === 'macro_cards' || (o as any).displayMode === 'macro',
      })
      .addRadio({
        path: 'parentThresholdTarget',
        name: 'Alerta no Card Pai',
        description: 'O que deve mudar de cor ao entrar em alerta?',
        category: ['Macro-Cards'],
        defaultValue: 'both',
        settings: {
          options: [
            { value: 'none', label: 'Nenhum' },
            { value: 'icon', label: 'Ícone' },
            { value: 'background', label: 'Fundo' },
            { value: 'both', label: 'Ambos' },
          ],
        },
        showIf: (o) => o.viewMode === 'macro_cards' || (o as any).displayMode === 'macro',
      })
      .addRadio({
        path: 'childThresholdTarget',
        name: 'Alerta no Card Filho',
        description: 'O que deve mudar de cor ao entrar em alerta?',
        category: ['Macro-Cards'],
        defaultValue: 'value',
        settings: {
          options: [
            { value: 'none', label: 'Nenhum' },
            { value: 'value', label: 'Valor' },
            { value: 'background', label: 'Fundo' },
            { value: 'both', label: 'Ambos' },
          ],
        },
        showIf: (o) =>
          (o.viewMode === 'macro_cards' || (o as any).displayMode === 'macro') &&
          (o.macroCardStyle ?? 'default') === 'default',
      })
      .addRadio({
        path: 'subMetricFontSize',
        name: 'Tamanho da Fonte das Submétricas',
        category: ['Macro-Cards'],
        defaultValue: 'auto',
        settings: {
          options: [
            { value: 'auto', label: 'Automático (Auto-fit)' },
            { value: 'compact', label: 'Compacto' },
            { value: 'medium', label: 'Médio' },
            { value: 'large', label: 'Grande' },
          ],
        },
        showIf: (o) =>
          (o.viewMode === 'macro_cards' || (o as any).displayMode === 'macro') &&
          (o.macroCardStyle ?? 'default') === 'default',
      })
      .addRadio({
        path: 'dualBarValueSize',
        name: 'Tamanho da Fonte do Valor das Barras',
        description: 'Tamanho tipográfico dos valores percentuais/numéricos das barras de progresso.',
        category: ['Macro-Cards'],
        defaultValue: 'md',
        settings: {
          options: [
            { value: 'sm', label: 'Compacto (13px)' },
            { value: 'md', label: 'Médio (15px, Padrão)' },
            { value: 'lg', label: 'Grande (17px)' },
          ],
        },
        showIf: (o) =>
          (o.viewMode === 'macro_cards' || (o as any).displayMode === 'macro') &&
          o.macroCardStyle === 'dual_bar',
      });

    // ─── Configurações Dinâmicas por Card Pai e Submétricas ──────────────────
    const MAX_MACRO_CARDS = 5;
    for (let i = 1; i <= MAX_MACRO_CARDS; i++) {
      builder
        .addTextInput({
          path: `mc${i}_title`,
          name: `Card Pai ${i} - Título`,
          category: [`Card Pai ${i}`],
          showIf: (o) => (o.viewMode === 'macro_cards' || (o as any).displayMode === 'macro') && (o.macroCardsCount ?? 1) >= i,
        })
        .addTextInput({
          path: `mc${i}_subtitle`,
          name: `Card Pai ${i} - Subtítulo`,
          category: [`Card Pai ${i}`],
          showIf: (o) => (o.viewMode === 'macro_cards' || (o as any).displayMode === 'macro') && (o.macroCardsCount ?? 1) >= i,
        })
        .addSelect({
          path: `mc${i}_icon`,
          name: `Card Pai ${i} - Ícone Principal`,
          defaultValue: 'server',
          category: [`Card Pai ${i}`],
          settings: { options: ICON_OPTIONS },
          showIf: (o) => (o.viewMode === 'macro_cards' || (o as any).displayMode === 'macro') && (o.macroCardsCount ?? 1) >= i,
        })
        .addRadio({
          path: `mc${i}_iconStyle`,
          name: `Card Pai ${i} - Estilo do Ícone`,
          category: [`Card Pai ${i}`],
          defaultValue: 'contained',
          settings: {
            options: [
              { value: 'contained', label: 'Com Fundo' },
              { value: 'clean', label: 'Sem Fundo (Clean)' },
            ],
          },
          showIf: (o) => (o.viewMode === 'macro_cards' || (o as any).displayMode === 'macro') && (o.macroCardsCount ?? 1) >= i,
        })
        .addCustomEditor({
          id: `mc${i}_statusSource`,
          path: `mc${i}_statusSource`,
          name: `Card Pai ${i} - Métrica de Status Global`,
          description: 'Métrica usada para determinar a cor do card.',
          editor: MetricSelectorEditor,
          settings: { cardIndex: i },
          category: [`Card Pai ${i}`],
          showIf: (o) => (o.viewMode === 'macro_cards' || (o as any).displayMode === 'macro') && (o.macroCardsCount ?? 1) >= i,
        })
        .addRadio({
          path: `mc${i}_layoutType`,
          name: `Card Pai ${i} - Layout`,
          category: [`Card Pai ${i}`],
          defaultValue: 'grid',
          settings: {
            options: [
              { value: 'grid', label: 'Grid Assimétrico' },
              { value: 'horizontal', label: 'Horizontal Adaptativo' },
            ],
          },
          showIf: (o) =>
            (o.viewMode === 'macro_cards' || (o as any).displayMode === 'macro') &&
            (o.macroCardsCount ?? 1) >= i &&
            (o.macroCardStyle ?? 'default') === 'default',
        })
        .addNumberInput({
          path: `mc${i}_childrenCount`,
          name: `Card Pai ${i} - Quantidade de Filhos`,
          category: [`Card Pai ${i}`],
          defaultValue: 5,
          settings: { min: 1, max: 8, integer: true },
          showIf: (o) =>
            (o.viewMode === 'macro_cards' || (o as any).displayMode === 'macro') &&
            (o.macroCardsCount ?? 1) >= i &&
            (o.macroCardStyle ?? 'default') === 'default',
        })

        // ─── Estilo Barra Dupla (Dual Bar - Split Progress) ─────────────────
        // Query Principal do Cluster / Card Pai
        .addTextInput({
          path: `parent_${i}_query_ref`,
          name: `Card Pai ${i} - Query do Cluster (ex: A, B, C...)`,
          description: `Letra da Query no Grafana (A, B, C...) que contém as métricas deste Cluster. Isola os dados deste card exclusivamente a esta Query.`,
          category: [`Card Pai ${i}`],
          settings: {
            placeholder: 'Ex: A (ou B, C, D...)',
          },
          showIf: (o) =>
            (o.viewMode === 'macro_cards' || (o as any).displayMode === 'macro') &&
            (o.macroCardsCount ?? 1) >= i &&
            o.macroCardStyle === 'dual_bar',
        })

        // Status Global
        .addBooleanSwitch({
          path: `parent_${i}_dual_show_badge`,
          name: `Card Pai ${i} - Exibir Badge de Status`,
          defaultValue: true,
          category: [`Card Pai ${i}`],
          showIf: (o) =>
            (o.viewMode === 'macro_cards' || (o as any).displayMode === 'macro') &&
            (o.macroCardsCount ?? 1) >= i &&
            o.macroCardStyle === 'dual_bar',
        })

        // Barra Esquerda
        .addTextInput({
          path: `parent_${i}_left_label`,
          name: `Card Pai ${i} - Barra Esquerda: Rótulo`,
          category: [`Card Pai ${i}`],
          settings: {
            placeholder: 'Nome automático do Zabbix',
          },
          showIf: (o) =>
            (o.viewMode === 'macro_cards' || (o as any).displayMode === 'macro') &&
            (o.macroCardsCount ?? 1) >= i &&
            o.macroCardStyle === 'dual_bar',
        })
        .addTextInput({
          path: `parent_${i}_left_item`,
          name: `Card Pai ${i} - Barra Esquerda: Nome do Item (Zabbix)`,
          description: `Nome ou regex do item no Zabbix (ex: CPU utilization ou /CPU/). Busca dentro da Query configurada acima.`,
          category: [`Card Pai ${i}`],
          settings: {
            placeholder: 'Ex: CPU utilization',
          },
          showIf: (o) =>
            (o.viewMode === 'macro_cards' || (o as any).displayMode === 'macro') &&
            (o.macroCardsCount ?? 1) >= i &&
            o.macroCardStyle === 'dual_bar',
        })
        .addCustomEditor({
          id: `parent_${i}_left_metric`,
          path: `parent_${i}_left_metric`,
          name: `Card Pai ${i} - Barra Esquerda: Métrica (Seletor Manual)`,
          editor: MetricSelectorEditor,
          settings: { cardIndex: i },
          category: [`Card Pai ${i}`],
          showIf: (o) =>
            (o.viewMode === 'macro_cards' || (o as any).displayMode === 'macro') &&
            (o.macroCardsCount ?? 1) >= i &&
            o.macroCardStyle === 'dual_bar',
        })
        .addTextInput({
          path: `parent_${i}_left_sub1_item`,
          name: `Card Pai ${i} - Barra Esquerda: Sub-métrica 1 (Item)`,
          description: `Nome ou regex do item no Zabbix (ex: CPU usage GHz).`,
          category: [`Card Pai ${i}`],
          settings: {
            placeholder: 'Ex: CPU usage GHz',
          },
          showIf: (o) =>
            (o.viewMode === 'macro_cards' || (o as any).displayMode === 'macro') &&
            (o.macroCardsCount ?? 1) >= i &&
            o.macroCardStyle === 'dual_bar',
        })
        .addCustomEditor({
          id: `parent_${i}_left_sub1`,
          path: `parent_${i}_left_sub1`,
          name: `Card Pai ${i} - Barra Esquerda: Sub-métrica 1 (Seletor Manual)`,
          editor: MetricSelectorEditor,
          settings: { cardIndex: i },
          category: [`Card Pai ${i}`],
          showIf: (o) =>
            (o.viewMode === 'macro_cards' || (o as any).displayMode === 'macro') &&
            (o.macroCardsCount ?? 1) >= i &&
            o.macroCardStyle === 'dual_bar',
        })
        .addTextInput({
          path: `parent_${i}_left_sub2_item`,
          name: `Card Pai ${i} - Barra Esquerda: Sub-métrica 2 (Item)`,
          description: `Nome ou regex do item no Zabbix (ex: Total CPU GHz).`,
          category: [`Card Pai ${i}`],
          settings: {
            placeholder: 'Ex: Total CPU GHz',
          },
          showIf: (o) =>
            (o.viewMode === 'macro_cards' || (o as any).displayMode === 'macro') &&
            (o.macroCardsCount ?? 1) >= i &&
            o.macroCardStyle === 'dual_bar',
        })
        .addCustomEditor({
          id: `parent_${i}_left_sub2`,
          path: `parent_${i}_left_sub2`,
          name: `Card Pai ${i} - Barra Esquerda: Sub-métrica 2 (Seletor Manual)`,
          editor: MetricSelectorEditor,
          settings: { cardIndex: i },
          category: [`Card Pai ${i}`],
          showIf: (o) =>
            (o.viewMode === 'macro_cards' || (o as any).displayMode === 'macro') &&
            (o.macroCardsCount ?? 1) >= i &&
            o.macroCardStyle === 'dual_bar',
        })

        // Barra Direita
        .addTextInput({
          path: `parent_${i}_right_label`,
          name: `Card Pai ${i} - Barra Direita: Rótulo`,
          category: [`Card Pai ${i}`],
          settings: {
            placeholder: 'Nome automático do Zabbix',
          },
          showIf: (o) =>
            (o.viewMode === 'macro_cards' || (o as any).displayMode === 'macro') &&
            (o.macroCardsCount ?? 1) >= i &&
            o.macroCardStyle === 'dual_bar',
        })
        .addTextInput({
          path: `parent_${i}_right_item`,
          name: `Card Pai ${i} - Barra Direita: Nome do Item (Zabbix)`,
          description: `Nome ou regex do item no Zabbix (ex: Memory utilization ou /Memory/). Busca dentro da Query configurada acima.`,
          category: [`Card Pai ${i}`],
          settings: {
            placeholder: 'Ex: Memory utilization',
          },
          showIf: (o) =>
            (o.viewMode === 'macro_cards' || (o as any).displayMode === 'macro') &&
            (o.macroCardsCount ?? 1) >= i &&
            o.macroCardStyle === 'dual_bar',
        })
        .addCustomEditor({
          id: `parent_${i}_right_metric`,
          path: `parent_${i}_right_metric`,
          name: `Card Pai ${i} - Barra Direita: Métrica (Seletor Manual)`,
          editor: MetricSelectorEditor,
          settings: { cardIndex: i },
          category: [`Card Pai ${i}`],
          showIf: (o) =>
            (o.viewMode === 'macro_cards' || (o as any).displayMode === 'macro') &&
            (o.macroCardsCount ?? 1) >= i &&
            o.macroCardStyle === 'dual_bar',
        })
        .addTextInput({
          path: `parent_${i}_right_sub1_item`,
          name: `Card Pai ${i} - Barra Direita: Sub-métrica 1 (Item)`,
          description: `Nome ou regex do item no Zabbix (ex: Memory used).`,
          category: [`Card Pai ${i}`],
          settings: {
            placeholder: 'Ex: Memory used',
          },
          showIf: (o) =>
            (o.viewMode === 'macro_cards' || (o as any).displayMode === 'macro') &&
            (o.macroCardsCount ?? 1) >= i &&
            o.macroCardStyle === 'dual_bar',
        })
        .addCustomEditor({
          id: `parent_${i}_right_sub1`,
          path: `parent_${i}_right_sub1`,
          name: `Card Pai ${i} - Barra Direita: Sub-métrica 1 (Seletor Manual)`,
          editor: MetricSelectorEditor,
          settings: { cardIndex: i },
          category: [`Card Pai ${i}`],
          showIf: (o) =>
            (o.viewMode === 'macro_cards' || (o as any).displayMode === 'macro') &&
            (o.macroCardsCount ?? 1) >= i &&
            o.macroCardStyle === 'dual_bar',
        })
        .addTextInput({
          path: `parent_${i}_right_sub2_item`,
          name: `Card Pai ${i} - Barra Direita: Sub-métrica 2 (Item)`,
          description: `Nome ou regex do item no Zabbix (ex: Total memory).`,
          category: [`Card Pai ${i}`],
          settings: {
            placeholder: 'Ex: Total memory',
          },
          showIf: (o) =>
            (o.viewMode === 'macro_cards' || (o as any).displayMode === 'macro') &&
            (o.macroCardsCount ?? 1) >= i &&
            o.macroCardStyle === 'dual_bar',
        })
        .addCustomEditor({
          id: `parent_${i}_right_sub2`,
          path: `parent_${i}_right_sub2`,
          name: `Card Pai ${i} - Barra Direita: Sub-métrica 2 (Seletor Manual)`,
          editor: MetricSelectorEditor,
          settings: { cardIndex: i },
          category: [`Card Pai ${i}`],
          showIf: (o) =>
            (o.viewMode === 'macro_cards' || (o as any).displayMode === 'macro') &&
            (o.macroCardsCount ?? 1) >= i &&
            o.macroCardStyle === 'dual_bar',
        })

        // Rodapé
        .addTextInput({
          path: `parent_${i}_footer_left_label`,
          name: `Card Pai ${i} - Rodapé Esquerdo: Rótulo`,
          category: [`Card Pai ${i}`],
          settings: {
            placeholder: 'Nome automático do Zabbix',
          },
          showIf: (o) =>
            (o.viewMode === 'macro_cards' || (o as any).displayMode === 'macro') &&
            (o.macroCardsCount ?? 1) >= i &&
            o.macroCardStyle === 'dual_bar',
        })
        .addTextInput({
          path: `parent_${i}_footer_left_item`,
          name: `Card Pai ${i} - Rodapé Esquerdo: Nome do Item (Zabbix)`,
          description: `Nome ou regex do item no Zabbix (ex: Free swap space).`,
          category: [`Card Pai ${i}`],
          settings: {
            placeholder: 'Ex: Free swap space',
          },
          showIf: (o) =>
            (o.viewMode === 'macro_cards' || (o as any).displayMode === 'macro') &&
            (o.macroCardsCount ?? 1) >= i &&
            o.macroCardStyle === 'dual_bar',
        })
        .addCustomEditor({
          id: `parent_${i}_footer_left_metric`,
          path: `parent_${i}_footer_left_metric`,
          name: `Card Pai ${i} - Rodapé Esquerdo: Métrica (Seletor Manual)`,
          editor: MetricSelectorEditor,
          settings: { cardIndex: i },
          category: [`Card Pai ${i}`],
          showIf: (o) =>
            (o.viewMode === 'macro_cards' || (o as any).displayMode === 'macro') &&
            (o.macroCardsCount ?? 1) >= i &&
            o.macroCardStyle === 'dual_bar',
        })
        .addTextInput({
          path: `parent_${i}_footer_right_label`,
          name: `Card Pai ${i} - Rodapé Direito: Rótulo`,
          category: [`Card Pai ${i}`],
          settings: {
            placeholder: 'Nome automático do Zabbix',
          },
          showIf: (o) =>
            (o.viewMode === 'macro_cards' || (o as any).displayMode === 'macro') &&
            (o.macroCardsCount ?? 1) >= i &&
            o.macroCardStyle === 'dual_bar',
        })
        .addTextInput({
          path: `parent_${i}_footer_right_item`,
          name: `Card Pai ${i} - Rodapé Direito: Nome do Item (Zabbix)`,
          description: `Nome ou regex do item no Zabbix (ex: Total swap space).`,
          category: [`Card Pai ${i}`],
          settings: {
            placeholder: 'Ex: Total swap space',
          },
          showIf: (o) =>
            (o.viewMode === 'macro_cards' || (o as any).displayMode === 'macro') &&
            (o.macroCardsCount ?? 1) >= i &&
            o.macroCardStyle === 'dual_bar',
        })
        .addCustomEditor({
          id: `parent_${i}_footer_right_metric`,
          path: `parent_${i}_footer_right_metric`,
          name: `Card Pai ${i} - Rodapé Direito: Métrica (Seletor Manual)`,
          editor: MetricSelectorEditor,
          settings: { cardIndex: i },
          category: [`Card Pai ${i}`],
          showIf: (o) =>
            (o.viewMode === 'macro_cards' || (o as any).displayMode === 'macro') &&
            (o.macroCardsCount ?? 1) >= i &&
            o.macroCardStyle === 'dual_bar',
        })

        // ─── Pop-up de Detalhes dos Hosts (50% da Tela) ───────────────
        .addBooleanSwitch({
          path: `parent_${i}_enable_popup`,
          name: 'Habilitar Clique para Abrir Pop-up de Hosts (50% da Tela)',
          description: 'Quando ativo, o card do Cluster ganha cursor: pointer e efeito sutil de hover na borda, abrindo o Pop-up ao clicar.',
          defaultValue: true,
          category: [`Card Pai ${i} - Pop-up de Detalhes (Hosts)`],
          showIf: (o) =>
            (o.viewMode === 'macro_cards' || (o as any).displayMode === 'macro') &&
            (o.macroCardsCount ?? 1) >= i &&
            o.macroCardStyle === 'dual_bar',
        })
        .addRadio({
          path: `parent_${i}_popup_side`,
          name: 'Lado de Abertura do Pop-up',
          description: 'Define se o pop-up lateral desliza a partir da direita ou da esquerda da tela.',
          category: [`Card Pai ${i} - Pop-up de Detalhes (Hosts)`],
          defaultValue: 'right',
          settings: {
            options: [
              { value: 'right', label: 'Direita (Padrão)' },
              { value: 'left', label: 'Esquerda' },
            ],
          },
          showIf: (o) =>
            (o.viewMode === 'macro_cards' || (o as any).displayMode === 'macro') &&
            (o.macroCardsCount ?? 1) >= i &&
            o.macroCardStyle === 'dual_bar' &&
            o[`parent_${i}_enable_popup`] !== false,
        })
        .addTextInput({
          path: `parent_${i}_popup_host_filter`,
          name: 'Filtro de Hosts deste Cluster (Variável ou Regex)',
          description: 'Variável do Grafana (ex: $hosts_vsan) ou Regex (ex: rshiv). O valor passa por replaceVariables automaticamente.',
          defaultValue: '',
          category: [`Card Pai ${i} - Pop-up de Detalhes (Hosts)`],
          settings: {
            placeholder: 'ex: $hosts_vsan ou rshiv',
          },
          showIf: (o) =>
            (o.viewMode === 'macro_cards' || (o as any).displayMode === 'macro') &&
            (o.macroCardsCount ?? 1) >= i &&
            o.macroCardStyle === 'dual_bar' &&
            o[`parent_${i}_enable_popup`] !== false,
        })
        .addTextInput({
          path: `parent_${i}_popup_host_url`,
          name: 'URL do Dashboard Individual do Host (Botão ↗)',
          description: 'Link com ${host} para substituição dinâmica (ex: /d/esxi-detalhe?var-host=${host}). Intervalo de tempo mantido.',
          defaultValue: '',
          category: [`Card Pai ${i} - Pop-up de Detalhes (Hosts)`],
          settings: {
            placeholder: 'ex: /d/esxi-detalhe?var-host=${host}',
          },
          showIf: (o) =>
            (o.viewMode === 'macro_cards' || (o as any).displayMode === 'macro') &&
            (o.macroCardsCount ?? 1) >= i &&
            o.macroCardStyle === 'dual_bar' &&
            o[`parent_${i}_enable_popup`] !== false,
        })
        .addTextInput({
          path: `parent_${i}_popup_item_status`,
          name: 'Item 1 — Status do Host: Nome do Item (ex: ICMP ping)',
          description: 'Nome ou regex do item no Zabbix para Status. Se vazio, usa a Query 1 abaixo ou busca automática por ping/status.',
          category: [`Card Pai ${i} - Pop-up de Detalhes (Hosts)`],
          settings: {
            placeholder: 'Ex: ICMP ping',
          },
          showIf: (o) =>
            (o.viewMode === 'macro_cards' || (o as any).displayMode === 'macro') &&
            (o.macroCardsCount ?? 1) >= i &&
            o.macroCardStyle === 'dual_bar' &&
            o[`parent_${i}_enable_popup`] !== false,
        })
        .addCustomEditor({
          id: `parent_${i}_popup_q_status`,
          path: `parent_${i}_popup_q_status`,
          name: 'Query 1 — Status do Host (Seletor Manual)',
          description: 'Selecione a Query ou campo de Status (ex: ICMP ping / Status).',
          editor: MetricSelectorEditor,
          settings: { cardIndex: i },
          category: [`Card Pai ${i} - Pop-up de Detalhes (Hosts)`],
          showIf: (o) =>
            (o.viewMode === 'macro_cards' || (o as any).displayMode === 'macro') &&
            (o.macroCardsCount ?? 1) >= i &&
            o.macroCardStyle === 'dual_bar' &&
            o[`parent_${i}_enable_popup`] !== false,
        })
        .addTextInput({
          path: `parent_${i}_popup_item_uptime`,
          name: 'Item 2 — Uptime do Host: Nome do Item (ex: Uptime)',
          description: 'Nome ou regex do item no Zabbix para Uptime.',
          category: [`Card Pai ${i} - Pop-up de Detalhes (Hosts)`],
          settings: {
            placeholder: 'Ex: Uptime',
          },
          showIf: (o) =>
            (o.viewMode === 'macro_cards' || (o as any).displayMode === 'macro') &&
            (o.macroCardsCount ?? 1) >= i &&
            o.macroCardStyle === 'dual_bar' &&
            o[`parent_${i}_enable_popup`] !== false,
        })
        .addCustomEditor({
          id: `parent_${i}_popup_q_uptime`,
          path: `parent_${i}_popup_q_uptime`,
          name: 'Query 2 — Uptime do Host (Seletor Manual)',
          description: 'Selecione a Query ou campo de Uptime.',
          editor: MetricSelectorEditor,
          settings: { cardIndex: i },
          category: [`Card Pai ${i} - Pop-up de Detalhes (Hosts)`],
          showIf: (o) =>
            (o.viewMode === 'macro_cards' || (o as any).displayMode === 'macro') &&
            (o.macroCardsCount ?? 1) >= i &&
            o.macroCardStyle === 'dual_bar' &&
            o[`parent_${i}_enable_popup`] !== false,
        })
        .addTextInput({
          path: `parent_${i}_popup_item_cpu_pct`,
          name: 'Item 3 — CPU Utilização (%): Nome do Item (ex: CPU utilization)',
          description: 'Para o Gauge e Barra de Balanceamento.',
          category: [`Card Pai ${i} - Pop-up de Detalhes (Hosts)`],
          settings: {
            placeholder: 'Ex: CPU utilization',
          },
          showIf: (o) =>
            (o.viewMode === 'macro_cards' || (o as any).displayMode === 'macro') &&
            (o.macroCardsCount ?? 1) >= i &&
            o.macroCardStyle === 'dual_bar' &&
            o[`parent_${i}_enable_popup`] !== false,
        })
        .addCustomEditor({
          id: `parent_${i}_popup_q_cpu_pct`,
          path: `parent_${i}_popup_q_cpu_pct`,
          name: 'Query 3 — CPU: Utilização (%) (Seletor Manual)',
          description: 'Para o Gauge e Barra de Balanceamento (ex: CPU usage %).',
          editor: MetricSelectorEditor,
          settings: { cardIndex: i },
          category: [`Card Pai ${i} - Pop-up de Detalhes (Hosts)`],
          showIf: (o) =>
            (o.viewMode === 'macro_cards' || (o as any).displayMode === 'macro') &&
            (o.macroCardsCount ?? 1) >= i &&
            o.macroCardStyle === 'dual_bar' &&
            o[`parent_${i}_enable_popup`] !== false,
        })
        .addTextInput({
          path: `parent_${i}_popup_item_cpu_ghz_used`,
          name: 'Item 4 — CPU Consumo em GHz: Nome do Item (ex: CPU usage GHz)',
          description: 'Para o gráfico Time Series de CPU.',
          category: [`Card Pai ${i} - Pop-up de Detalhes (Hosts)`],
          settings: {
            placeholder: 'Ex: CPU usage GHz',
          },
          showIf: (o) =>
            (o.viewMode === 'macro_cards' || (o as any).displayMode === 'macro') &&
            (o.macroCardsCount ?? 1) >= i &&
            o.macroCardStyle === 'dual_bar' &&
            o[`parent_${i}_enable_popup`] !== false,
        })
        .addCustomEditor({
          id: `parent_${i}_popup_q_cpu_ghz_used`,
          path: `parent_${i}_popup_q_cpu_ghz_used`,
          name: 'Query 4 — CPU: Consumo em GHz (Seletor Manual)',
          description: 'Para o gráfico Time Series de CPU (ex: CPU usage GHz).',
          editor: MetricSelectorEditor,
          settings: { cardIndex: i },
          category: [`Card Pai ${i} - Pop-up de Detalhes (Hosts)`],
          showIf: (o) =>
            (o.viewMode === 'macro_cards' || (o as any).displayMode === 'macro') &&
            (o.macroCardsCount ?? 1) >= i &&
            o.macroCardStyle === 'dual_bar' &&
            o[`parent_${i}_enable_popup`] !== false,
        })
        .addTextInput({
          path: `parent_${i}_popup_item_cpu_ghz_total`,
          name: 'Item 5 — CPU Capacidade Total em GHz: Nome do Item (ex: Total CPU GHz)',
          description: 'Para exibir Usado / Total GHz.',
          category: [`Card Pai ${i} - Pop-up de Detalhes (Hosts)`],
          settings: {
            placeholder: 'Ex: Total CPU GHz',
          },
          showIf: (o) =>
            (o.viewMode === 'macro_cards' || (o as any).displayMode === 'macro') &&
            (o.macroCardsCount ?? 1) >= i &&
            o.macroCardStyle === 'dual_bar' &&
            o[`parent_${i}_enable_popup`] !== false,
        })
        .addCustomEditor({
          id: `parent_${i}_popup_q_cpu_ghz_total`,
          path: `parent_${i}_popup_q_cpu_ghz_total`,
          name: 'Query 5 — CPU: Capacidade Total em GHz (Seletor Manual)',
          description: 'Para exibir Usado / Total GHz.',
          editor: MetricSelectorEditor,
          settings: { cardIndex: i },
          category: [`Card Pai ${i} - Pop-up de Detalhes (Hosts)`],
          showIf: (o) =>
            (o.viewMode === 'macro_cards' || (o as any).displayMode === 'macro') &&
            (o.macroCardsCount ?? 1) >= i &&
            o.macroCardStyle === 'dual_bar' &&
            o[`parent_${i}_enable_popup`] !== false,
        })
        .addTextInput({
          path: `parent_${i}_popup_item_ram_pct`,
          name: 'Item 6 — RAM Utilização (%): Nome do Item (ex: Memory utilization)',
          description: 'Para o Gauge e Barra de Balanceamento.',
          category: [`Card Pai ${i} - Pop-up de Detalhes (Hosts)`],
          settings: {
            placeholder: 'Ex: Memory utilization',
          },
          showIf: (o) =>
            (o.viewMode === 'macro_cards' || (o as any).displayMode === 'macro') &&
            (o.macroCardsCount ?? 1) >= i &&
            o.macroCardStyle === 'dual_bar' &&
            o[`parent_${i}_enable_popup`] !== false,
        })
        .addCustomEditor({
          id: `parent_${i}_popup_q_ram_pct`,
          path: `parent_${i}_popup_q_ram_pct`,
          name: 'Query 6 — RAM: Utilização (%) (Seletor Manual)',
          description: 'Para o Gauge e Barra de Balanceamento (ex: Memory usage %).',
          editor: MetricSelectorEditor,
          settings: { cardIndex: i },
          category: [`Card Pai ${i} - Pop-up de Detalhes (Hosts)`],
          showIf: (o) =>
            (o.viewMode === 'macro_cards' || (o as any).displayMode === 'macro') &&
            (o.macroCardsCount ?? 1) >= i &&
            o.macroCardStyle === 'dual_bar' &&
            o[`parent_${i}_enable_popup`] !== false,
        })
        .addTextInput({
          path: `parent_${i}_popup_item_ram_used`,
          name: 'Item 7 — RAM Memória Usada: Nome do Item (ex: Memory used)',
          description: 'Para o gráfico Time Series de RAM.',
          category: [`Card Pai ${i} - Pop-up de Detalhes (Hosts)`],
          settings: {
            placeholder: 'Ex: Memory used',
          },
          showIf: (o) =>
            (o.viewMode === 'macro_cards' || (o as any).displayMode === 'macro') &&
            (o.macroCardsCount ?? 1) >= i &&
            o.macroCardStyle === 'dual_bar' &&
            o[`parent_${i}_enable_popup`] !== false,
        })
        .addCustomEditor({
          id: `parent_${i}_popup_q_ram_used`,
          path: `parent_${i}_popup_q_ram_used`,
          name: 'Query 7 — RAM: Memória Usada (GiB) (Seletor Manual)',
          description: 'Para o gráfico Time Series de RAM (ex: Memory used GiB).',
          editor: MetricSelectorEditor,
          settings: { cardIndex: i },
          category: [`Card Pai ${i} - Pop-up de Detalhes (Hosts)`],
          showIf: (o) =>
            (o.viewMode === 'macro_cards' || (o as any).displayMode === 'macro') &&
            (o.macroCardsCount ?? 1) >= i &&
            o.macroCardStyle === 'dual_bar' &&
            o[`parent_${i}_enable_popup`] !== false,
        })
        .addTextInput({
          path: `parent_${i}_popup_item_ram_total`,
          name: 'Item 8 — RAM Memória Total: Nome do Item (ex: Total memory)',
          description: 'Para exibir Usado / Total GiB.',
          category: [`Card Pai ${i} - Pop-up de Detalhes (Hosts)`],
          settings: {
            placeholder: 'Ex: Total memory',
          },
          showIf: (o) =>
            (o.viewMode === 'macro_cards' || (o as any).displayMode === 'macro') &&
            (o.macroCardsCount ?? 1) >= i &&
            o.macroCardStyle === 'dual_bar' &&
            o[`parent_${i}_enable_popup`] !== false,
        })
        .addCustomEditor({
          id: `parent_${i}_popup_q_ram_total`,
          path: `parent_${i}_popup_q_ram_total`,
          name: 'Query 8 — RAM: Memória Total (GiB) (Seletor Manual)',
          description: 'Para exibir Usado / Total GiB.',
          editor: MetricSelectorEditor,
          settings: { cardIndex: i },
          category: [`Card Pai ${i} - Pop-up de Detalhes (Hosts)`],
          showIf: (o) =>
            (o.viewMode === 'macro_cards' || (o as any).displayMode === 'macro') &&
            (o.macroCardsCount ?? 1) >= i &&
            o.macroCardStyle === 'dual_bar' &&
            o[`parent_${i}_enable_popup`] !== false,
        });

      for (let j = 1; j <= 8; j++) {
        builder
          .addTextInput({
            path: `mc${i}_child${j}_label`,
            name: `Filho ${j} - Rótulo`,
            category: [`Card Pai ${i} - Métricas`],
            showIf: (o) => {
              if ((o.viewMode !== 'macro_cards' && (o as any).displayMode !== 'macro') || (o.macroCardsCount ?? 1) < i) return false;
              if ((o.macroCardStyle ?? 'default') !== 'default') return false;
              const layout = o[`mc${i}_layoutType`] || 'grid';
              const count = o[`mc${i}_childrenCount`] ?? 5;
              if (layout === 'horizontal' && j > 4) return false;
              return j <= count;
            },
          })
          .addCustomEditor({
            id: `mc${i}_child${j}_source`,
            path: `mc${i}_child${j}_source`,
            name: `Filho ${j} - Métrica`,
            editor: MetricSelectorEditor,
            category: [`Card Pai ${i} - Métricas`],
            showIf: (o) => {
              if ((o.viewMode !== 'macro_cards' && (o as any).displayMode !== 'macro') || (o.macroCardsCount ?? 1) < i) return false;
              if ((o.macroCardStyle ?? 'default') !== 'default') return false;
              const layout = o[`mc${i}_layoutType`] || 'grid';
              const count = o[`mc${i}_childrenCount`] ?? 5;
              if (layout === 'horizontal' && j > 4) return false;
              return j <= count;
            },
          });
      }
    }

    return builder;
  });
