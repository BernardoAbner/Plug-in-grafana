# Lab Espelho — `vale-topology-map-panel`

Este diretório contém os dados anonimizados (`sim-se01` e `sim-mq01`) e os scripts do Laboratório Espelho (Fase 0).

## 1. Credenciais Zabbix (`.env` fora do Git)
Copie `.env.example` para `.env` e preencha apenas localmente (o `.gitignore` bloqueia o commit de `.env`):

```powershell
Copy-Item .\lab_casa_grafana\.env.example .\lab_casa_grafana\.env
```

Preencha `ZABBIX_API_TOKEN` (recomendado) ou `ZABBIX_USER` + `ZABBIX_PASSWORD`.

## 2. Provisionar Hosts e Enviar Telemetria no Zabbix (`192.168.86.138`)
```powershell
# 1) Cria Host Group, hosts (switches + rádios) e itens Trapper idênticos à Seção 5 do Doc 08:
python .\lab_casa_grafana\zabbix_mock_seeder.py --provision --include-edge-devices

# 2) Envia 1 ciclo de telemetria normal (ou use --loop 30 para envio contínuo):
python .\lab_casa_grafana\zabbix_mock_seeder.py --send --scenario normal --include-edge-devices

# Cenários de teste disponíveis:
# --scenario normal | ring-open | root-cause | saturation | l1-errors
```

## 3. Servidor de Topologia na VM Grafana (`192.168.86.136:8088`)
Já instalado como serviço systemd `vale-topology-server.service`:
- `http://192.168.86.136:8088/health`
- `http://192.168.86.136:8088/salas`
- `http://192.168.86.136:8088/topology/${sala}/nodes`
- `http://192.168.86.136:8088/topology/${sala}/edges`
- `http://192.168.86.136:8088/topology/${sala}/edge_devices`
- `http://192.168.86.136:8088/topology/${sala}.json`

## 4. Configuração Rápida no Dashboard Grafana
1. Crie uma variável de dashboard `sala` (Custom: `sim-se01, sim-mq01`).
2. Adicione o painel **Vale Topology Map** com datasource **Mixed**:
   - **Query A (Infinity JSON):** `http://192.168.86.136:8088/topology/${sala}/nodes`
   - **Query B (Infinity JSON):** `http://192.168.86.136:8088/topology/${sala}/edges`
   - **Query C (Infinity JSON):** `http://192.168.86.136:8088/topology/${sala}/edge_devices`
   - **Query D (Zabbix):** Group `Vale-OT-Lab-Espelho`, Host `/.*/`, Item `/(ICMP ping|CPU utilization|Temperature|Bits received|Bits sent|Operational status|Duplex status|errors|discards)/`
