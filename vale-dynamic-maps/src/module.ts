import { PanelPlugin } from '@grafana/data';
import { TopologyPanel } from './components/TopologyPanel';
import { withTopologyErrorBoundary } from './components/TopologyErrorBoundary';
import { DEFAULT_COLUMN_MAPPING, DEFAULT_ZABBIX_PATTERNS, TopologyPanelOptions } from './types';

export const plugin = new PanelPlugin<TopologyPanelOptions>(withTopologyErrorBoundary(TopologyPanel)).setPanelOptions((builder) => {
  return builder
    .addRadio({
      path: 'defaultTheme',
      name: 'Tema padrão',
      description: 'O operador pode alternar Dark/Claro no topo (preferência salva no navegador).',
      defaultValue: 'dark',
      settings: {
        options: [
          { value: 'dark', label: 'Dark (Vale)' },
          { value: 'light', label: 'Claro (Light)' },
        ],
      },
    })
    .addRadio({
      path: 'defaultVisualLayer',
      name: 'Camada visual padrão',
      defaultValue: 'operation',
      settings: {
        options: [
          { value: 'operation', label: 'Operação (Cinza neutro + Alarmes)' },
          { value: 'media', label: 'Mídia Física' },
          { value: 'traffic', label: 'Tráfego' },
        ],
      },
    })
    .addTextInput({
      path: 'fixedTopologyId',
      name: 'ID fixo da topologia (opcional — dashboards individuais)',
      description: 'Preencha quando este dashboard representar uma única sala/máquina sem variável $sala (ex.: sim-se08).',
      defaultValue: '',
    })
    .addTextInput({
      path: 'salaVariableName',
      name: 'Variável de sala ($sala)',
      description: 'Usada caso o dashboard opere por variável de template.',
      defaultValue: 'sala',
    })
    .addTextInput({
      path: 'salaDrilldownUrl',
      name: 'URL de drill-through para outra topologia (Sala → Máquina)',
      description:
        'Template com ${sala} para abrir o dashboard dedicado da máquina/sala (ex.: /d/vale-ot-${sala}). Deixe vazio para trocar apenas a variável $sala no mesmo dashboard.',
      defaultValue: '',
    })
    .addTextInput({
      path: 'switchDrilldownUrl',
      name: 'URL de drill-down do switch',
      description: 'Template com ${hostname} e ${ip} (ex.: /d/switch-detalhes?var-hostname=${hostname}).',
      defaultValue: '/d/switch-detalhes?var-hostname=${hostname}',
    })
    .addBooleanSwitch({
      path: 'showMinimap',
      name: 'Iniciar com Minimapa aberto',
      description: 'Por padrão inicia recolhido; o operador pode abrir/fechar pelo botão junto aos controles de zoom.',
      defaultValue: false,
    })
    .addBooleanSwitch({
      path: 'showGrid',
      name: 'Exibir grade de pontos',
      defaultValue: true,
    })
    .addBooleanSwitch({
      path: 'showRingGroups',
      name: 'Exibir bordas sutis por anel',
      description: 'Agrupa visualmente os switches de cada anel em colunas alinhadas com rótulo no topo.',
      defaultValue: true,
    })
    .addBooleanSwitch({
      path: 'autoCenterHierarchy',
      name: 'Centralizar Core e Distribuição automaticamente',
      description: 'Centraliza switches CORE e DIST sobre os anéis (respeita coord_locked: true).',
      defaultValue: true,
    })
    .addRadio({
      path: 'edgeLineStyle',
      name: 'Estilo das linhas (enlaces)',
      defaultValue: 'smoothstep',
      settings: {
        options: [
          { value: 'smoothstep', label: 'Ortogonal por Trilhos (Padrão)' },
          { value: 'straight', label: 'Reta' },
          { value: 'bezier', label: 'Curva (Redonda)' },
        ],
      },
    })
    .addBooleanSwitch({
      path: 'showPortLabels',
      name: 'Exibir portas nos enlaces (ex.: Gi1/1 ↔ Gi1/2)',
      defaultValue: true,
    })
    .addRadio({
      path: 'simulationPreset',
      name: 'Simulador de Telemetria (Lab / Demo)',
      description: 'Use "Desligado" em produção para ler exclusivamente do Zabbix.',
      category: ['Laboratório / Simulação'],
      defaultValue: 'off',
      settings: {
        options: [
          { value: 'off', label: 'Desligado (Zabbix real)' },
          { value: 'normal', label: 'Simular: Tudo OK' },
          { value: 'incident_demo', label: 'Simular: 2 Incidentes + 1 Down' },
        ],
      },
    })
    .addNumberInput({
      path: 'trafficWarnPct',
      name: 'Threshold Tráfego — Alerta (%)',
      category: ['Thresholds'],
      defaultValue: 70,
    })
    .addNumberInput({
      path: 'trafficCritPct',
      name: 'Threshold Tráfego — Crítico (%)',
      category: ['Thresholds'],
      defaultValue: 85,
    })
    .addTextInput({
      path: 'nodesQueryRefId',
      name: 'RefId da query de Nodes (opcional)',
      description: 'Deixe vazio para detecção automática pelas colunas.',
      category: ['Mapeamento de Queries'],
      defaultValue: '',
    })
    .addTextInput({
      path: 'edgesQueryRefId',
      name: 'RefId da query de Edges (opcional)',
      category: ['Mapeamento de Queries'],
      defaultValue: '',
    })
    .addTextInput({
      path: 'edgeDevicesQueryRefId',
      name: 'RefId da query de Edge Devices (opcional)',
      category: ['Mapeamento de Queries'],
      defaultValue: '',
    })
    .addTextInput({
      path: 'columns.nodeIdCol',
      name: 'Coluna node_id',
      category: ['Colunas: Nodes'],
      defaultValue: DEFAULT_COLUMN_MAPPING.nodeIdCol,
    })
    .addTextInput({
      path: 'columns.hostnameCol',
      name: 'Coluna hostname',
      category: ['Colunas: Nodes'],
      defaultValue: DEFAULT_COLUMN_MAPPING.hostnameCol,
    })
    .addTextInput({
      path: 'columns.ipCol',
      name: 'Coluna ip',
      category: ['Colunas: Nodes'],
      defaultValue: DEFAULT_COLUMN_MAPPING.ipCol,
    })
    .addTextInput({
      path: 'columns.ringIdCol',
      name: 'Coluna ring_id',
      category: ['Colunas: Nodes'],
      defaultValue: DEFAULT_COLUMN_MAPPING.ringIdCol,
    })
    .addTextInput({
      path: 'columns.xCol',
      name: 'Coluna x',
      category: ['Colunas: Nodes'],
      defaultValue: DEFAULT_COLUMN_MAPPING.xCol,
    })
    .addTextInput({
      path: 'columns.yCol',
      name: 'Coluna y',
      category: ['Colunas: Nodes'],
      defaultValue: DEFAULT_COLUMN_MAPPING.yCol,
    })
    .addTextInput({
      path: 'columns.drillTargetSalaCol',
      name: 'Coluna drill_target_sala',
      category: ['Colunas: Nodes'],
      defaultValue: DEFAULT_COLUMN_MAPPING.drillTargetSalaCol,
    })
    .addTextInput({
      path: 'columns.sourceIdCol',
      name: 'Coluna source_id',
      category: ['Colunas: Edges'],
      defaultValue: DEFAULT_COLUMN_MAPPING.sourceIdCol,
    })
    .addTextInput({
      path: 'columns.targetIdCol',
      name: 'Coluna target_id',
      category: ['Colunas: Edges'],
      defaultValue: DEFAULT_COLUMN_MAPPING.targetIdCol,
    })
    .addTextInput({
      path: 'columns.sourcePortCol',
      name: 'Coluna source_port',
      category: ['Colunas: Edges'],
      defaultValue: DEFAULT_COLUMN_MAPPING.sourcePortCol,
    })
    .addTextInput({
      path: 'columns.targetPortCol',
      name: 'Coluna target_port',
      category: ['Colunas: Edges'],
      defaultValue: DEFAULT_COLUMN_MAPPING.targetPortCol,
    })
    .addTextInput({
      path: 'columns.isBlockedCol',
      name: 'Coluna is_blocked',
      category: ['Colunas: Edges'],
      defaultValue: DEFAULT_COLUMN_MAPPING.isBlockedCol,
    })
    .addTextInput({
      path: 'zabbixPatterns.pingPattern',
      name: 'Regex ICMP ping',
      category: ['Padrões Zabbix (Regex)'],
      defaultValue: DEFAULT_ZABBIX_PATTERNS.pingPattern,
    })
    .addTextInput({
      path: 'zabbixPatterns.lossPattern',
      name: 'Regex ICMP loss',
      category: ['Padrões Zabbix (Regex)'],
      defaultValue: DEFAULT_ZABBIX_PATTERNS.lossPattern,
    })
    .addTextInput({
      path: 'zabbixPatterns.rttPattern',
      name: 'Regex ICMP response time (RTT)',
      category: ['Padrões Zabbix (Regex)'],
      defaultValue: DEFAULT_ZABBIX_PATTERNS.rttPattern,
    })
    .addTextInput({
      path: 'zabbixPatterns.cpuPattern',
      name: 'Regex CPU utilization',
      category: ['Padrões Zabbix (Regex)'],
      defaultValue: DEFAULT_ZABBIX_PATTERNS.cpuPattern,
    })
    .addTextInput({
      path: 'zabbixPatterns.memPattern',
      name: 'Regex Memory utilization',
      category: ['Padrões Zabbix (Regex)'],
      defaultValue: DEFAULT_ZABBIX_PATTERNS.memPattern,
    })
    .addTextInput({
      path: 'zabbixPatterns.tempPattern',
      name: 'Regex Temperature',
      category: ['Padrões Zabbix (Regex)'],
      defaultValue: DEFAULT_ZABBIX_PATTERNS.tempPattern,
    })
    .addTextInput({
      path: 'zabbixPatterns.rxPattern',
      name: 'Regex Bits received (RX)',
      category: ['Padrões Zabbix (Regex)'],
      defaultValue: DEFAULT_ZABBIX_PATTERNS.rxPattern,
    })
    .addTextInput({
      path: 'zabbixPatterns.txPattern',
      name: 'Regex Bits sent (TX)',
      category: ['Padrões Zabbix (Regex)'],
      defaultValue: DEFAULT_ZABBIX_PATTERNS.txPattern,
    })
    .addTextInput({
      path: 'zabbixPatterns.ifStatusPattern',
      name: 'Regex Operational status',
      category: ['Padrões Zabbix (Regex)'],
      defaultValue: DEFAULT_ZABBIX_PATTERNS.ifStatusPattern,
    })
    .addTextInput({
      path: 'zabbixPatterns.ifDuplexPattern',
      name: 'Regex Duplex status',
      category: ['Padrões Zabbix (Regex)'],
      defaultValue: DEFAULT_ZABBIX_PATTERNS.ifDuplexPattern,
    })
    .addTextInput({
      path: 'zabbixPatterns.ifErrorsPattern',
      name: 'Regex Erros L1 (CRC / Errors)',
      category: ['Padrões Zabbix (Regex)'],
      defaultValue: DEFAULT_ZABBIX_PATTERNS.ifErrorsPattern,
    })
    .addTextInput({
      path: 'zabbixPatterns.rfRssiPattern',
      name: 'Regex Rádio RF — RSSI (dBm)',
      description: 'Usado nos KPIs e no gráfico temporal RSSI/SNR do painel lateral de Rádios.',
      category: ['Padrões Zabbix (Regex)'],
      defaultValue: DEFAULT_ZABBIX_PATTERNS.rfRssiPattern,
    })
    .addTextInput({
      path: 'zabbixPatterns.rfSnrPattern',
      name: 'Regex Rádio RF — SNR / CINR (dB)',
      description: 'Usado nos KPIs e no gráfico temporal RSSI/SNR do painel lateral de Rádios.',
      category: ['Padrões Zabbix (Regex)'],
      defaultValue: DEFAULT_ZABBIX_PATTERNS.rfSnrPattern,
    })
    .addTextInput({
      path: 'edgeDeviceGroupFilter',
      name: 'Host Group Zabbix para Borda (sob demanda)',
      description:
        'Filtro de Host Group usado na consulta sob demanda de Dispositivos de Borda. Use /.*/ para buscar PLCs/GPS/Câmeras em qualquer grupo do Zabbix.',
      category: ['Borda OT & Perfis de Gráficos'],
      defaultValue: '/.*/',
    })
    .addTextInput({
      path: 'edgeDeviceProfilesJson',
      name: 'Perfis de Gráficos por Tipo de Borda (JSON)',
      description:
        'Opcional. Array JSON com perfis por device_type (ex.: PLC, GPS, Camera, Balanca) definindo gráficos uPlot e regexes dos itens Zabbix. Vazio usa os presets padrão.',
      category: ['Borda OT & Perfis de Gráficos'],
      defaultValue: '',
      settings: {
        useTextarea: true,
        rows: 5,
        placeholder: '[{"id":"balanca","label":"Balança","deviceTypes":["balanca"],"charts":[{"id":"peso","title":"Estabilidade","unit":"ms","metrics":[{"label":"Latência","pattern":"(response|latency)"}]}]}]',
      },
    });
});
