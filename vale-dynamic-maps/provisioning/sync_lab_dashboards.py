#!/usr/bin/env python3
"""
Atualiza os dashboards provisionados no Grafana para:
  1. Substituir host.filter="/.*/" pelo regex exato dos hosts da sala (switch + bordas opcional),
     evitando sobrecarga na API do Zabbix (Bloqueante B2).
  2. Configurar simulationPreset ("off" para telemetria real do Zabbix ou "incident_demo").
  3. Ajustar refresh (ex.: 30s ou 60s).

Uso na VM Grafana:
  python3 sync_lab_dashboards.py \
    --topology-dir /opt/vale-topology-lab \
    --dashboards-dir /var/lib/grafana/dashboards/vale-topology \
    --live-salas sim-se01,sim-mq01,sim-se09
  # ou --all-live para desligar simulação em todas as 43 salas
"""

import argparse
import glob
import json
from pathlib import Path
import re


def build_host_regex(topo: dict, include_edge_devices: bool) -> str:
    hosts: list[str] = []
    seen: set[str] = set()
    for n in topo.get("nodes", []):
        h = (n.get("hostname") or "").strip()
        if h and h not in seen:
            seen.add(h)
            hosts.append(re.escape(h))
    if include_edge_devices:
        for d in topo.get("edge_devices", []):
            h = (d.get("zabbix_host") or d.get("name") or "").strip()
            if h and h not in seen:
                seen.add(h)
                hosts.append(re.escape(h))
    if not hosts:
        return "/.*/"
    return f"/^({'|'.join(hosts)})$/"


def main() -> None:
    parser = argparse.ArgumentParser(description="Aplica filtro de hosts por sala e modo Zabbix real nos dashboards")
    parser.add_argument("--topology-dir", default="/opt/vale-topology-lab")
    parser.add_argument("--dashboards-dir", default="/var/lib/grafana/dashboards/vale-topology")
    parser.add_argument("--live-salas", default="", help="Salas que passam para simulationPreset=off (separadas por vírgula)")
    parser.add_argument("--all-live", action="store_true", help="Coloca TODAS as salas com simulationPreset=off")
    parser.add_argument("--include-edge-devices", action="store_true", help="Inclui hosts de borda no regex da query principal")
    parser.add_argument("--group-prefix", default="", help="Se informado, usa subgrupo Zabbix '<prefix>/<sala>' com host='/.*/' (muito mais leve)")
    parser.add_argument("--refresh", default="60s", help="Intervalo de refresh do dashboard (ex.: 30s, 60s)")
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    topo_dir = Path(args.topology_dir)
    dash_dir = Path(args.dashboards_dir)
    live_set = {s.strip().lower() for s in args.live_salas.split(",") if s.strip()}

    updated = 0
    live_count = 0

    for dash_path_str in sorted(glob.glob(str(dash_dir / "**" / "*.json"), recursive=True)):
        dash_path = Path(dash_path_str)
        dash = json.loads(dash_path.read_text(encoding="utf-8"))
        panels = dash.get("panels", [])
        if not panels:
            continue
        panel = panels[0]
        opts = panel.get("options", {})
        sala_id = (opts.get("fixedTopologyId") or "").strip().lower()
        if not sala_id:
            continue

        topo_path = topo_dir / f"topology_{sala_id}.json"
        if not topo_path.is_file():
            continue
        topo = json.loads(topo_path.read_text(encoding="utf-8"))

        is_live = args.all_live or (sala_id in live_set)
        if is_live:
            opts["simulationPreset"] = "off"
            live_count += 1
        dash["refresh"] = args.refresh

        host_regex = "/.*/" if args.group_prefix else build_host_regex(topo, args.include_edge_devices)
        targets = panel.get("targets", [])
        zabbix_uid = None
        has_problems_target = False
        for target in targets:
            ds = target.get("datasource") or {}
            if ds.get("type") == "alexanderzobnin-zabbix-datasource" or target.get("refId") in {"D", "E"}:
                zabbix_uid = zabbix_uid or ds.get("uid")
                if target.get("refId") == "E" or str(target.get("queryType")) == "2":
                    has_problems_target = True
                if args.group_prefix:
                    target.setdefault("group", {})["filter"] = f"{args.group_prefix}/{sala_id}"
                target.setdefault("host", {})["filter"] = host_regex
                if target.get("refId") == "D" or str(target.get("queryType")) == "0":
                    target.setdefault("options", {})["disableDataAlignment"] = True
                    target.setdefault("options", {})["skipEmptyValues"] = True

        if not has_problems_target and zabbix_uid:
            group_filter = f"{args.group_prefix}/{sala_id}" if args.group_prefix else "Vale-OT-Lab-Espelho"
            targets.append(
                {
                    "refId": "E",
                    "datasource": {"type": "alexanderzobnin-zabbix-datasource", "uid": zabbix_uid},
                    "queryType": "2",
                    "resultFormat": "table",
                    "group": {"filter": group_filter},
                    "host": {"filter": host_regex},
                    "options": {
                        "showProblems": "problems",
                        "severities": [false_val for false_val in (False, False, True, True, True, True)],
                        "acknowledged": 2,
                        "hostsInMaintenance": True,
                        "limitProblems": 100,
                    },
                }
            )

        if not args.dry_run:
            dash_path.write_text(json.dumps(dash, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        updated += 1
        mode = "LIVE (Zabbix real)" if is_live else f"sim={opts.get('simulationPreset')}"
        print(f"  [{sala_id}] {mode} | hosts_in_regex={len(topo.get('nodes', []))} | regex_len={len(host_regex)}")

    print(f"[sync] Concluído: {updated} dashboards atualizados ({live_count} em modo Zabbix real).")


if __name__ == "__main__":
    main()
