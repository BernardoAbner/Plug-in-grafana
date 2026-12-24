#!/usr/bin/env python3
"""
Mockador Zabbix para o Laboratório Espelho (Fase 0 — Doc 08).

Funcionalidades:
  1. Provisiona (--provision) os hosts anonimizados de topology_sim-se01.json e
     topology_sim-mq01.json no Zabbix Server (192.168.86.138) via JSON-RPC API,
     criando itens Trapper com as chaves EXATAS da Seção 5 do Doc 08.
  2. Alimenta (--send ou --loop) métricas vivas via protocolo Zabbix Trapper
     (TCP 10051, Python puro — sem precisar instalar zabbix_sender), com cenários
     de falha simulados:
       - normal      : todos os switches UP, tráfego saudável, [REP ALT] bloqueada
       - ring-open   : derruba 1 enlace do ANEL-01 (switches UP -> Anel Aberto!)
       - root-cause  : derruba DIST-01 e propagação downstream em ANEL-01
       - saturation  : satura enlaces críticos (>85% de speed_mbps)
       - l1-errors   : injeta erros CRC/descartes e Half-Duplex/10Mbps

Credenciais: lidas exclusivamente de .env (nunca hardcoded).
"""

import argparse
import json
import math
import os
from pathlib import Path
import random
import socket
import struct
import sys
import time
import urllib.error
import urllib.request


BASE_DIR = Path(__file__).resolve().parent


def load_dotenv(env_path: Path) -> None:
    if not env_path.is_file():
        return
    for raw in env_path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        k = k.strip()
        v = v.strip().strip('"').strip("'")
        if k and k not in os.environ:
            os.environ[k] = v


class ZabbixAPI:
    def __init__(self, url: str, token: str = "", user: str = "", password: str = ""):
        self.url = url
        self.token = token
        self.user = user
        self.password = password
        self._req_id = 0
        self._version = ""

    def call(self, method: str, params, auth_required: bool = True):
        self._req_id += 1
        payload = {
            "jsonrpc": "2.0",
            "method": method,
            "params": params,
            "id": self._req_id,
        }
        headers = {"Content-Type": "application/json-rpc"}
        if auth_required and self.token:
            # Zabbix 7.0+ aceita Authorization: Bearer; 6.x aceita auth no payload
            if self._version.startswith(("7.", "8.")):
                headers["Authorization"] = f"Bearer {self.token}"
            else:
                payload["auth"] = self.token

        data = json.dumps(payload).encode("utf-8")
        req = urllib.request.Request(self.url, data=data, headers=headers, method="POST")
        try:
            with urllib.request.urlopen(req, timeout=20) as resp:
                body = json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            err_body = exc.read().decode("utf-8", errors="ignore")
            raise RuntimeError(f"HTTP {exc.code} em {method}: {err_body}") from exc

        if "error" in body:
            raise RuntimeError(f"Erro Zabbix API ({method}): {body['error']}")
        return body.get("result")

    def login(self) -> None:
        self._version = str(self.call("apiinfo.version", [], auth_required=False))
        print(f"[zabbix] Conectado à API versão {self._version} ({self.url})")
        if self.token:
            return
        if not self.user or not self.password:
            raise RuntimeError("Defina ZABBIX_API_TOKEN ou ZABBIX_USER + ZABBIX_PASSWORD no .env")
        # Zabbix 6.4+ usa 'username'; versões antigas usavam 'user'
        try:
            self.token = self.call("user.login", {"username": self.user, "password": self.password}, auth_required=False)
        except RuntimeError:
            self.token = self.call("user.login", {"user": self.user, "password": self.password}, auth_required=False)


def send_trapper_batch(server_host: str, port: int, items: list[dict]) -> dict:
    """Envia métricas em lote usando o protocolo nativo ZBXD\\x01 do Zabbix Trapper."""
    if not items:
        return {"response": "success", "info": "empty"}
    payload = json.dumps({"request": "sender data", "data": items}).encode("utf-8")
    header = b"ZBXD\x01" + struct.pack("<Q", len(payload))
    with socket.create_connection((server_host, port), timeout=15) as sock:
        sock.sendall(header + payload)
        resp_header = sock.recv(13)
        if len(resp_header) < 13 or not resp_header.startswith(b"ZBXD\x01"):
            raise RuntimeError(f"Resposta inválida do Zabbix Trapper: {resp_header!r}")
        resp_len = struct.unpack("<Q", resp_header[5:13])[0]
        chunks = []
        remaining = resp_len
        while remaining > 0:
            chunk = sock.recv(min(65536, remaining))
            if not chunk:
                break
            chunks.append(chunk)
            remaining -= len(chunk)
    return json.loads(b"".join(chunks).decode("utf-8"))


def expand_ifname(short_port: str) -> str:
    p = (short_port or "").strip()
    if p.startswith("Gi") and not p.startswith("GigabitEthernet"):
        return "GigabitEthernet" + p[2:]
    if p.startswith("Fa") and not p.startswith("FastEthernet"):
        return "FastEthernet" + p[2:]
    if p.startswith("Te") and not p.startswith("TenGigabitEthernet"):
        return "TenGigabitEthernet" + p[2:]
    return p or "GigabitEthernet1/0/1"


def sanitize_key_index(port: str) -> str:
    return "".join(ch if ch.isalnum() else "_" for ch in port)


def load_topologies(salas: list[str]) -> list[dict]:
    topos = []
    for sala in salas:
        path = BASE_DIR / f"topology_{sala}.json"
        if not path.is_file():
            raise FileNotFoundError(f"Arquivo não encontrado: {path}")
        topos.append(json.loads(path.read_text(encoding="utf-8")))
    return topos


def collect_switch_ports(topo: dict) -> dict[str, list[dict]]:
    """Mapeia node_id -> lista de portas (enlaces switch-switch + portas de borda)."""
    by_node: dict[str, dict[str, dict]] = {}
    for node in topo.get("nodes", []):
        by_node[node["node_id"]] = {}

    for edge in topo.get("edges", []):
        src, dst = edge["source_id"], edge["target_id"]
        sp = edge.get("source_port") or "Gi1/1"
        dp = edge.get("target_port") or "Gi1/2"
        speed = int(edge.get("speed_mbps") or 1000)
        by_node.setdefault(src, {})[sp] = {
            "port": sp,
            "alias": f"UPLINK_{dst}",
            "speed_mbps": speed,
            "is_blocked": bool(edge.get("is_blocked")),
            "is_rf": bool(edge.get("is_rf")),
            "edge_id": edge["edge_id"],
            "ring_id": edge.get("ring_id", ""),
        }
        by_node.setdefault(dst, {})[dp] = {
            "port": dp,
            "alias": f"UPLINK_{src}",
            "speed_mbps": speed,
            "is_blocked": bool(edge.get("is_blocked")),
            "is_rf": bool(edge.get("is_rf")),
            "edge_id": edge["edge_id"],
            "ring_id": edge.get("ring_id", ""),
        }

    return {nid: list(ports.values()) for nid, ports in by_node.items()}


def build_switch_items_spec(node: dict, ports: list[dict]) -> list[dict]:
    """Especificação de itens Trapper idênticos à Seção 5 do Doc 08."""
    # value_type: 0=float, 3=uint
    specs = [
        {"name": "ICMP ping", "key_": "icmpping", "value_type": 3, "units": ""},
        {"name": "ICMP loss", "key_": "icmppingloss", "value_type": 0, "units": "%"},
        {"name": "ICMP response time", "key_": "icmppingsec", "value_type": 0, "units": "s"},
        {"name": "SNMP agent availability", "key_": "zabbix[host,snmp,available]", "value_type": 3, "units": ""},
        {"name": "Uptime (network)", "key_": "system.net.uptime[sysUpTime.0]", "value_type": 3, "units": "uptime"},
        {"name": "#1: CPU utilization", "key_": "system.cpu.util[cpmCPUTotal5minRev.1]", "value_type": 0, "units": "%"},
        {"name": "Chassis: Temperature", "key_": "sensor.temp.value[1]", "value_type": 0, "units": "C"},
        {"name": "Memory utilization", "key_": "vm.memory.util[ciscoMemoryPoolUsed.1]", "value_type": 0, "units": "%"},
    ]

    if node.get("role") == "radio":
        specs.extend(
            [
                {"name": "RF RSSI", "key_": "rf.signal.rssi[1]", "value_type": 0, "units": "dBm"},
                {"name": "RF SNR", "key_": "rf.signal.snr[1]", "value_type": 0, "units": "dB"},
            ]
        )

    for p in ports:
        ifname = expand_ifname(p["port"])
        alias = p["alias"]
        idx = sanitize_key_index(p["port"])
        prefix = f"Interface {ifname} ({alias})"
        specs.extend(
            [
                {"name": f"{prefix}: Bits received", "key_": f"net.if.in[ifHCInOctets.{idx}]", "value_type": 3, "units": "bps"},
                {"name": f"{prefix}: Bits sent", "key_": f"net.if.out[ifHCOutOctets.{idx}]", "value_type": 3, "units": "bps"},
                {"name": f"{prefix}: Operational status", "key_": f"net.if.status[ifOperStatus.{idx}]", "value_type": 3, "units": ""},
                {"name": f"{prefix}: Speed", "key_": f"net.if.speed[ifHighSpeed.{idx}]", "value_type": 3, "units": "bps"},
                {"name": f"{prefix}: Duplex status", "key_": f"net.if.duplex[dot3StatsDuplexStatus.{idx}]", "value_type": 3, "units": ""},
                {"name": f"{prefix}: Inbound packets with errors", "key_": f"net.if.in.errors[ifInErrors.{idx}]", "value_type": 3, "units": ""},
                {"name": f"{prefix}: Outbound packets with errors", "key_": f"net.if.out.errors[ifOutErrors.{idx}]", "value_type": 3, "units": ""},
                {"name": f"{prefix}: Inbound packets discarded", "key_": f"net.if.in.discards[ifInDiscards.{idx}]", "value_type": 3, "units": ""},
            ]
        )
    return specs


def ensure_host_group(api: ZabbixAPI, group_name: str) -> str:
    res = api.call("hostgroup.get", {"filter": {"name": [group_name]}, "output": ["groupid"]})
    if res:
        return res[0]["groupid"]
    created = api.call("hostgroup.create", {"name": group_name})
    return created["groupids"][0]


def ensure_host(api: ZabbixAPI, hostname: str, ip: str, group_id: str, tags: list[dict]) -> str:
    res = api.call("host.get", {"filter": {"host": [hostname]}, "output": ["hostid"]})
    if res:
        return res[0]["hostid"]
    created = api.call(
        "host.create",
        {
            "host": hostname,
            "name": hostname,
            "groups": [{"groupid": group_id}],
            "interfaces": [
                {
                    "type": 1,
                    "main": 1,
                    "useip": 1,
                    "ip": ip or "127.0.0.1",
                    "dns": "",
                    "port": "10050",
                }
            ],
            "tags": tags,
        },
    )
    return created["hostids"][0]


def ensure_items(api: ZabbixAPI, hostid: str, specs: list[dict]) -> int:
    existing = api.call("item.get", {"hostids": [hostid], "output": ["key_"]})
    existing_keys = {item["key_"] for item in existing}
    created_count = 0
    for spec in specs:
        if spec["key_"] in existing_keys:
            continue
        api.call(
            "item.create",
            {
                "hostid": hostid,
                "name": spec["name"],
                "key_": spec["key_"],
                "type": 2,  # Zabbix trapper
                "value_type": spec["value_type"],
                "units": spec["units"],
                "delay": "0",
            },
        )
        created_count += 1
    return created_count


def provision(api: ZabbixAPI, topos: list[dict], group_name: str, include_edge_devices: bool) -> None:
    group_id = ensure_host_group(api, group_name)
    print(f"[provision] Host Group '{group_name}' -> groupid={group_id}")
    total_hosts = 0
    total_items = 0

    for topo in topos:
        sala_id = topo["meta"]["sala_id"]
        ports_by_node = collect_switch_ports(topo)
        for node in topo["nodes"]:
            tags = [
                {"tag": "sala", "value": sala_id},
                {"tag": "ring_id", "value": node.get("ring_id", "")},
                {"tag": "role", "value": node.get("role", "access")},
            ]
            hostid = ensure_host(api, node["hostname"], node.get("ip", "127.0.0.1"), group_id, tags)
            specs = build_switch_items_spec(node, ports_by_node.get(node["node_id"], []))
            created = ensure_items(api, hostid, specs)
            total_hosts += 1
            total_items += created

        if include_edge_devices:
            for dev in topo.get("edge_devices", []):
                zhost = dev.get("zabbix_host") or dev.get("name")
                if not zhost:
                    continue
                tags = [
                    {"tag": "sala", "value": sala_id},
                    {"tag": "switch_pai", "value": dev.get("parent_node_id", "")},
                    {"tag": "porta_pai", "value": dev.get("switch_port", "")},
                    {"tag": "tipo", "value": dev.get("device_type", "ot_borda")},
                ]
                hostid = ensure_host(api, zhost, dev.get("ip", "127.0.0.1"), group_id, tags)
                created = ensure_items(
                    api,
                    hostid,
                    [{"name": "ICMP ping", "key_": "icmpping", "value_type": 3, "units": ""}],
                )
                total_hosts += 1
                total_items += created

    print(f"[provision] Concluído: {total_hosts} hosts verificados, {total_items} novos itens Trapper criados.")


def generate_metrics(topos: list[dict], scenario: str, tick: int, include_edge_devices: bool) -> list[dict]:
    data: list[dict] = []
    phase = tick * 0.35

    for topo in topos:
        ports_by_node = collect_switch_ports(topo)
        for idx_n, node in enumerate(topo["nodes"]):
            host = node["hostname"]
            is_down = False
            if scenario == "root-cause" and (
                node["node_id"].endswith("DIST-01") or node["ring_id"] == "ANEL-01" and node["node_id"].endswith("SW01")
            ):
                is_down = True

            ping_val = 0 if is_down else 1
            loss_val = 100.0 if is_down else round(random.uniform(0.0, 0.2), 2)
            rtt_val = 0.0 if is_down else round(0.0018 + abs(math.sin(phase + idx_n)) * 0.004, 5)
            cpu_val = 0.0 if is_down else round(18 + 14 * math.sin(phase + idx_n * 0.7) + random.uniform(0, 5), 1)
            mem_val = 0.0 if is_down else round(38 + 8 * math.cos(phase + idx_n * 0.4), 1)
            temp_val = 0.0 if is_down else round(36 + 6 * math.sin(phase * 0.5 + idx_n), 1)
            uptime_val = 0 if is_down else 86400 * 42 + tick * 30

            data.extend(
                [
                    {"host": host, "key": "icmpping", "value": str(ping_val)},
                    {"host": host, "key": "icmppingloss", "value": str(loss_val)},
                    {"host": host, "key": "icmppingsec", "value": str(rtt_val)},
                    {"host": host, "key": "zabbix[host,snmp,available]", "value": str(ping_val)},
                    {"host": host, "key": "system.net.uptime[sysUpTime.0]", "value": str(uptime_val)},
                    {"host": host, "key": "system.cpu.util[cpmCPUTotal5minRev.1]", "value": str(max(1.0, cpu_val))},
                    {"host": host, "key": "vm.memory.util[ciscoMemoryPoolUsed.1]", "value": str(max(5.0, mem_val))},
                    {"host": host, "key": "sensor.temp.value[1]", "value": str(max(20.0, temp_val))},
                ]
            )

            if node.get("role") == "radio":
                rssi = round(-58 + 4 * math.sin(phase + idx_n), 1)
                snr = round(26 + 3 * math.cos(phase + idx_n), 1)
                data.append({"host": host, "key": "rf.signal.rssi[1]", "value": str(rssi)})
                data.append({"host": host, "key": "rf.signal.snr[1]", "value": str(snr)})

            for idx_p, p in enumerate(ports_by_node.get(node["node_id"], [])):
                kidx = sanitize_key_index(p["port"])
                speed_bps = int(p["speed_mbps"]) * 1_000_000
                port_down = is_down
                if scenario == "ring-open" and p["ring_id"] == "ANEL-01" and idx_p == 0:
                    port_down = True

                oper_status = 2 if port_down else 1  # SNMP ifOperStatus: 1=up, 2=down
                if port_down or p["is_blocked"]:
                    rx_bps = 0
                    tx_bps = 0
                elif scenario == "saturation" and idx_p == 0:
                    rx_bps = int(speed_bps * random.uniform(0.86, 0.95))
                    tx_bps = int(speed_bps * random.uniform(0.72, 0.88))
                else:
                    ratio = 0.12 + 0.18 * abs(math.sin(phase + idx_n + idx_p))
                    rx_bps = int(speed_bps * ratio)
                    tx_bps = int(speed_bps * ratio * 0.72)

                # dot3StatsDuplexStatus: 2=halfDuplex, 3=fullDuplex
                duplex_val = 2 if (scenario == "l1-errors" and idx_n % 5 == 0 and idx_p == 0) else 3
                in_err = random.randint(12, 85) if (scenario == "l1-errors" and idx_n % 4 == 0 and idx_p == 0) else 0
                out_err = random.randint(2, 15) if (scenario == "l1-errors" and idx_n % 6 == 0 and idx_p == 0) else 0
                in_disc = random.randint(5, 30) if (scenario == "l1-errors" and idx_n % 5 == 0 and idx_p == 0) else 0

                data.extend(
                    [
                        {"host": host, "key": f"net.if.in[ifHCInOctets.{kidx}]", "value": str(rx_bps)},
                        {"host": host, "key": f"net.if.out[ifHCOutOctets.{kidx}]", "value": str(tx_bps)},
                        {"host": host, "key": f"net.if.status[ifOperStatus.{kidx}]", "value": str(oper_status)},
                        {"host": host, "key": f"net.if.speed[ifHighSpeed.{kidx}]", "value": str(speed_bps)},
                        {"host": host, "key": f"net.if.duplex[dot3StatsDuplexStatus.{kidx}]", "value": str(duplex_val)},
                        {"host": host, "key": f"net.if.in.errors[ifInErrors.{kidx}]", "value": str(in_err)},
                        {"host": host, "key": f"net.if.out.errors[ifOutErrors.{kidx}]", "value": str(out_err)},
                        {"host": host, "key": f"net.if.in.discards[ifInDiscards.{kidx}]", "value": str(in_disc)},
                    ]
                )

        if include_edge_devices:
            for idx_d, dev in enumerate(topo.get("edge_devices", [])):
                zhost = dev.get("zabbix_host") or dev.get("name")
                if not zhost:
                    continue
                down = scenario == "root-cause" and idx_d % 15 == 0
                data.append({"host": zhost, "key": "icmpping", "value": "0" if down else "1"})

    return data


def main():
    load_dotenv(BASE_DIR / ".env")
    load_dotenv(BASE_DIR.parent / ".env")

    parser = argparse.ArgumentParser(description="Provisionamento e mock de telemetria Zabbix (Lab Espelho Vale)")
    parser.add_argument("--salas", default="sim-se01,sim-mq01", help="Lista de salas separadas por vírgula")
    parser.add_argument("--provision", action="store_true", help="Cria host group, hosts e itens Trapper via API")
    parser.add_argument("--send", action="store_true", help="Envia 1 ciclo de métricas via Zabbix Trapper")
    parser.add_argument("--loop", type=int, default=0, help="Envia métricas em loop a cada N segundos (ex.: 30)")
    parser.add_argument(
        "--scenario",
        choices=["normal", "ring-open", "root-cause", "saturation", "l1-errors"],
        default="normal",
        help="Cenário de operação/falha simulado",
    )
    parser.add_argument("--include-edge-devices", action="store_true", help="Também provisiona/envia hosts de borda")
    args = parser.parse_args()

    salas = [s.strip() for s in args.salas.split(",") if s.strip()]
    topos = load_topologies(salas)

    if args.provision:
        api = ZabbixAPI(
            url=os.environ.get("ZABBIX_URL", "http://192.168.86.138/zabbix/api_jsonrpc.php"),
            token=os.environ.get("ZABBIX_API_TOKEN", ""),
            user=os.environ.get("ZABBIX_USER", ""),
            password=os.environ.get("ZABBIX_PASSWORD", ""),
        )
        api.login()
        group_name = os.environ.get("ZABBIX_HOST_GROUP", "Vale-OT-Lab-Espelho")
        provision(api, topos, group_name, args.include_edge_devices)

    server_host = os.environ.get("ZABBIX_SERVER_HOST", "192.168.86.138")
    trapper_port = int(os.environ.get("ZABBIX_TRAPPER_PORT", "10051"))

    if args.send or args.loop > 0:
        tick = 0
        while True:
            tick += 1
            batch = generate_metrics(topos, args.scenario, tick, args.include_edge_devices)
            # Envia em blocos de 250 itens para manter estabilidade
            for start in range(0, len(batch), 250):
                chunk = batch[start : start + 250]
                resp = send_trapper_batch(server_host, trapper_port, chunk)
                print(f"[trapper tick={tick} scenario={args.scenario}] {resp.get('info', resp)}", flush=True)
            if args.loop <= 0:
                break
            time.sleep(args.loop)

    if not args.provision and not args.send and args.loop <= 0:
        parser.print_help()


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"[ERRO] {exc}", file=sys.stderr)
        sys.exit(1)
