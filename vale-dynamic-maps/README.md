# Vale Topology Map (`vale-topology-map-panel`)

Panel Plugin customizado do Grafana para mapas e topologias de rede OT (salas elétricas, data centers, máquinas móveis com ponte RF, anéis REP/MRP e dispositivos de borda), integrado ao **Zabbix** e ao servidor HTTP de topologia (**Infinity Datasource**).

---

## 1. Arquitetura de Dados (Plug-and-Play)

O plugin separa estritamente **estrutura física** de **saúde operacional**:

| Query | Datasource | Função |
|---|---|---|
| **A** | Infinity (`json` / `table`) | Nós da topologia (`/topology/<sala>/nodes`) |
| **B** | Infinity (`json` / `table`) | Enlaces switch-switch e RF (`/topology/<sala>/edges`) |
| **C** | Infinity (`json` / `table`) | Dispositivos de borda (`/topology/<sala>/edge_devices`) |
| **D** | Zabbix (`queryType: "0"`, Time series) | Telemetria viva (ping, status operacional, RX/TX, CPU/Temp/Mem, RSSI/SNR). **Obrigatório:** `disableDataAlignment: true` e filtro por subgrupo da sala (evita sobrecarga de RAM no datasource Zabbix). |
| **E** | Zabbix (`queryType: "2"`, Problems) | Triggers/Problems ativos do Zabbix como fonte única de verdade para alertas de switches e dispositivos de borda (pinta o badge de borda, sobe para o botão **Alertas** e exibe no Side Drawer respeitando `ACK`). |

> **Boas práticas de performance na Vale:**
> - Organize os hosts no Zabbix em subgrupos por sala/máquina (ex.: `OT/Salas/SE09`) ou use filtro de hosts restrito à sala — **nunca** `host = /.*/` em um grupo com milhares de hosts.
> - Mantenha `disableDataAlignment: true` na Query `D` e `refresh` de `60s` para telas/kiosks.
> - Gráficos históricos (`uPlot`) no Side Drawer são consultados **sob demanda** via `getDataSourceSrv()` apenas para o único equipamento clicado.

---

## 2. Configuração Plug-and-Play no Editor do Painel

Todas as regras são configuráveis nas opções do painel (zero hardcode):
- **Mapeamento de colunas CSV/JSON:** nomes das colunas de nós e enlaces.
- **Regex de itens Zabbix:** aceita tanto nomes de itens quanto chaves SNMP (`icmpping`, `net.if.in[ifHCInOctets.*]`, `net.if.status[ifOperStatus.*]`, etc.).
- **Perfis de Dispositivos de Borda (`edgeDeviceProfilesJson`):** JSON configurável mapeando cada tipo de ativo OT (PLC, GPS, Câmera, IED, balanças, etc.) para seus gráficos sob demanda no Side Drawer.
- **Drill-down:** `salaDrilldownUrl` (ex.: `/d/vale-ot-${sala}`) e `switchDrilldownUrl`.
- **Modo de simulação (`simulationPreset`):** manter **`off`** em produção.

---

## 3. Implantação no Servidor Grafana (Vale ou Lab)

### 3.1. Habilitar plugin não assinado no `/etc/grafana/grafana.ini`
```ini
[plugins]
allow_loading_unsigned_plugins = vale-topology-map-panel
```

### 3.2. Build e Deploy Automatizado (`deploy.ps1`)
```powershell
npm run typecheck
npm run test:ci
npm run build
powershell -ExecutionPolicy Bypass -File .\deploy.ps1 -VmUser <usuario> -VmHost <ip-grafana>
```

### 3.3. Provisionamento de Dashboards
- Template de referência: [provisioning/dashboards/vale-topology-ot.template.json](provisioning/dashboards/vale-topology-ot.template.json)
- Sincronizador de filtros por sala + Query `E` (Problems):
  ```bash
  python3 provisioning/sync_lab_dashboards.py \
    --topology-dir /opt/vale-topology-lab \
    --dashboards-dir /var/lib/grafana/dashboards/vale-topology \
    --all-live \
    --group-prefix <Grupo-Base-Zabbix> \
    --refresh 60s
  ```

---

## 4. Checklist de Entrada em Produção na Vale
1. Configurar a URL real do servidor de topologia + UIDs dos datasources Infinity e Zabbix.
2. Validar as regex de itens com 1 sala real em modo leitura (`simulationPreset: "off"`).
3. Preencher `edgeDeviceProfilesJson` com os itens específicos dos tipos de dispositivos de borda monitorados na planta.
4. Confirmar que o script exportador gera `topology_baseline_<sala>.json` com sanitização de portas físicas.
