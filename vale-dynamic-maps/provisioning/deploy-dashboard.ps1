# deploy-dashboard.ps1
# Provisiona automaticamente o Dashboard "Vale OT — Mapa e Topologia de Rede" no Grafana
# (reutilizável tanto no Lab Espelho quanto na Vale trocando apenas os parâmetros).

param(
    [string]$VmUser = "bernardo",
    [string]$VmHost = "192.168.86.136",
    [string]$InfinityUid = "ag86u71ntsb28e",
    [string]$ZabbixUid = "dfw29hytcnytcb",
    [string]$TopologyBaseUrl = "http://127.0.0.1:8088",
    [string]$ZabbixGroup = "Vale-OT-Lab-Espelho"
)

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$TemplatePath = Join-Path $ScriptDir "dashboards\vale-topology-ot.template.json"
$ProviderYaml = Join-Path $ScriptDir "dashboards\vale-topology.yaml"
$RenderedJson = Join-Path $env:TEMP "vale-topology-ot.json"

Write-Host "==> Renderizando dashboard com os UIDs dos datasources..." -ForegroundColor Cyan
$content = Get-Content -Path $TemplatePath -Raw -Encoding UTF8
$content = $content.Replace("__INFINITY_UID__", $InfinityUid)
$content = $content.Replace("__ZABBIX_UID__", $ZabbixUid)
$content = $content.Replace("__TOPOLOGY_BASE_URL__", $TopologyBaseUrl)
$content = $content.Replace("__ZABBIX_GROUP__", $ZabbixGroup)
[System.IO.File]::WriteAllText($RenderedJson, $content, (New-Object System.Text.UTF8Encoding($false)))

Write-Host "==> Enviando arquivos de provisioning para a VM $VmHost..." -ForegroundColor Cyan
ssh "$VmUser@$VmHost" "rm -rf /tmp/vale-dash-prov && mkdir -p /tmp/vale-dash-prov"
scp $RenderedJson "${VmUser}@${VmHost}:/tmp/vale-dash-prov/vale-topology-ot.json"
scp $ProviderYaml "${VmUser}@${VmHost}:/tmp/vale-dash-prov/vale-topology.yaml"

Write-Host "==> Instalando provisioning no Grafana e reiniciando..." -ForegroundColor Cyan
ssh "$VmUser@$VmHost" "sudo mkdir -p /var/lib/grafana/dashboards/vale-topology && sudo mv /tmp/vale-dash-prov/vale-topology-ot.json /var/lib/grafana/dashboards/vale-topology/vale-topology-ot.json && sudo mv /tmp/vale-dash-prov/vale-topology.yaml /etc/grafana/provisioning/dashboards/vale-topology.yaml && sudo chown -R grafana:grafana /var/lib/grafana/dashboards/vale-topology && sudo chown root:grafana /etc/grafana/provisioning/dashboards/vale-topology.yaml && sudo chmod 640 /etc/grafana/provisioning/dashboards/vale-topology.yaml && sudo systemctl restart grafana-server"

Remove-Item -Force $RenderedJson -ErrorAction SilentlyContinue

Write-Host ""
Write-Host "==> Dashboard provisionado com sucesso!" -ForegroundColor Green
Write-Host "    Abra: http://${VmHost}:3000/d/vale-topology-ot-map/vale-ot-mapa-e-topologia-de-rede" -ForegroundColor Green
