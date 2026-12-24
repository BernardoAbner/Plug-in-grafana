# Vale Topology Map (`vale-topology-map-panel`)

Panel Plugin customizado do Grafana para mapas e topologias de rede OT (subestações, salas elétricas, máquinas móveis com ponte RF, anéis REP/MRP e dispositivos de borda), integrado ao Zabbix e à automação de descoberta de topologia.

## Desenvolvimento e Deploy
```powershell
npm run typecheck
npm run test:ci
npm run build
powershell -ExecutionPolicy Bypass -File .\deploy.ps1 -VmUser bernardo -VmHost 192.168.86.136
```
