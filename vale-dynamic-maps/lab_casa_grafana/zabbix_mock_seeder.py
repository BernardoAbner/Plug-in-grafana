#!/usr/bin/env python3
"""
Mockador Zabbix para o Laboratório Espelho (Fase 0 / Testes Ponta a Ponta).

Funcionalidades:
  1. Provisiona (--provision) os hosts anonimizados de qualquer conjunto de topologias
     (--salas sim-se01,sim-mq01 ou --all) no Zabbix Server (192.168.86.138) via JSON-RPC API,
     criando itens Trapper com as chaves EXATAS da Seção 5 do Doc 08 (em lote por host).
  2. Alimenta (--send, --backfill-minutes N ou --loop S) métricas vivas via protocolo
     Zabbix Trapper (TCP 10051, Python puro — sem precisar instalar zabbix_sender),
     com cenários reais de operação/falha:
       - normal      : todos os switches UP, tráfego saudável, [REP ALT] bloqueada
       - ring-open   : derruba 1 enlace de um anel real (switches UP -> Anel Aberto)
       - root-cause  : derruba 1 switch de anel/distribuição real (Causa Provável + Anel Aberto)
       - saturation  : satura enlaces críticos (>85% de speed_mbps)
       - l1-errors   : injeta erros CRC/descartes e Half-Duplex/10Mbps
       - mixed-ops   : cenário operacional realista (1 enlace de anel DOWN + 1 alerta L1/CPU)

Credenciais: lidas exclusivamente de .env (nunca hardcoded).
"""

import argparse
import json
import math
import os
from pathlib import Path
import random
import re
import socket
import struct
import sys
import time
import urllib.error
import urllib.request


BASE_DIR = Path(__file__).resolve().parent

VALID_PORT_RE = re.compile(
    r"^(?:\d+x\s+)?(?:Gi|Gig|Fa|Fast|Te|Ten|Tw|Fo|Hu|Eth|En|Po|Port|RF|Radio|WLAN|Lo|Vl|Se|Br|\d+/\d+)",
    re.IGNORECASE,
)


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


def sanitize_port_label(raw: str) -> str:
    s = (raw or "").strip()
    if not s or s.upper() in {"UP", "DOWN", "UNKNOWN", "NONE", "N/A", "-"}:
        return ""
    if "::" in s or ">" in s:
        return ""
    return s if VALID_PORT_RE.match(s) else ""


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
            with urllib.request.urlopen(req, timeout=30) as resp:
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


def load_topologies(topology_dir: Path, salas: list[str], load_all: bool) -> list[dict]:
    paths: list[Path] = []
    if load_all:
        paths = sorted(topology_dir.glob("topology_*.json"))
        if not paths:
            raise FileNotFoundError(f"Nenhum arquivo topology_*.json encontrado em {topology_dir}")
    else:
        for sala in salas:
            path = topology_dir / f"topology_{sala}.json"
            if not path.is_file():
                raise FileNotFoundError(f"Arquivo não encontrado: {path}")
            paths.append(path)
    return [json.loads(p.read_text(encoding="utf-8")) for p in paths]


def collect_switch_ports(topo: dict) -> dict[str, list[dict]]:
    """Mapeia node_id -> lista de portas válidas dos enlaces switch-switch."""
    by_node: dict[str, dict[str, dict]] = {}
    for node in topo.get("nodes", []):
        by_node[node["node_id"]] = {}

    for edge in topo.get("edges", []):
        src, dst = edge["source_id"], edge["target_id"]
        sp = sanitize_port_label(edge.get("source_port", ""))
        dp = sanitize_port_label(edge.get("target_port", ""))
        speed = int(edge.get("speed_mbps") or 1000)
        if sp:
            by_node.setdefault(src, {})[sp] = {
                "port": sp,
                "alias": f"UPLINK_{dst}",
                "speed_mbps": speed,
                "is_blocked": bool(edge.get("is_blocked")),
                "is_rf": bool(edge.get("is_rf")),
                "edge_id": edge["edge_id"],
                "ring_id": edge.get("ring_id", ""),
            }
        if dp:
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


def pick_demo_targets(topo: dict) -> dict[str, str]:
    """Seleciona dinamicamente (sem hardcode) alvos representativos na topologia para cenários de falha."""
    nodes = topo.get("nodes", [])
    edges = topo.get("edges", [])

    # 1. Enlace de anel não-bloqueado para cenário ring-open / mixed-ops
    ring_edge_id = ""
    for e in edges:
        rid = str(e.get("ring_id") or "").upper()
        if rid.startswith("ANEL") and not e.get("is_blocked") and not e.get("is_rf"):
            ring_edge_id = e["edge_id"]
            break
    if not ring_edge_id and edges:
        ring_edge_id = edges[0]["edge_id"]

    # 2. Switch de acesso (preferencialmente em ANEL) para cenário root-cause
    root_cause_node_id = ""
    for n in nodes:
        rid = str(n.get("ring_id") or "").upper()
        if n.get("role") == "access" and rid.startswith("ANEL"):
            root_cause_node_id = n["node_id"]
            break
    if not root_cause_node_id:
        for n in nodes:
            if n.get("role") == "access":
                root_cause_node_id = n["node_id"]
                break

    # 3. Outro switch para alerta L1/CPU no cenário mixed-ops
    warn_node_id = ""
    for n in nodes:
        if n.get("role") == "access" and n["node_id"] != root_cause_node_id:
            warn_node_id = n["node_id"]
            break

    return {
        "ring_edge_id": ring_edge_id,
        "root_cause_node_id": root_cause_node_id,
        "warn_node_id": warn_node_id,
    }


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
    to_create = [
        {
            "hostid": hostid,
            "name": spec["name"],
            "key_": spec["key_"],
            "type": 2,  # Zabbix trapper
            "value_type": spec["value_type"],
            "units": spec["units"],
            "delay": "0",
        }
        for spec in specs
        if spec["key_"] not in existing_keys
    ]
    if not to_create:
        return 0
    # Cria em lote (muito mais rápido no Zabbix API)
    for start in range(0, len(to_create), 50):
        api.call("item.create", to_create[start : start + 50])
    return len(to_create)


def provision(api: ZabbixAPI, topos: list[dict], group_name: str, include_edge_devices: bool) -> None:
    group_id = ensure_host_group(api, group_name)
    print(f"[provision] Host Group '{group_name}' -> groupid={group_id}")
    total_hosts = 0
    total_items = 0

    for topo in topos:
        sala_id = topo["meta"]["sala_id"]
        ports_by_node = collect_switch_ports(topo)
        sala_hosts = 0
        sala_items = 0
        for node in topo["nodes"]:
            tags = [
                {"tag": "sala", "value": sala_id},
                {"tag": "ring_id", "value": node.get("ring_id", "")},
                {"tag": "role", "value": node.get("role", "access")},
            ]
            hostid = ensure_host(api, node["hostname"], node.get("ip", "127.0.0.1"), group_id, tags)
            specs = build_switch_items_spec(node, ports_by_node.get(node["node_id"], []))
            created = ensure_items(api, hostid, specs)
            sala_hosts += 1
            sala_items += created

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
                    [
                        {"name": "ICMP ping", "key_": "icmpping", "value_type": 3, "units": ""},
                        {"name": "ICMP loss", "key_": "icmppingloss", "value_type": 0, "units": "%"},
                        {"name": "ICMP response time", "key_": "icmppingsec", "value_type": 0, "units": "s"},
                    ],
                )
                sala_hosts += 1
                sala_items += created

        total_hosts += sala_hosts
        total_items += sala_items
        print(f"  [provision] {sala_id}: {sala_hosts} hosts verificados, {sala_items} novos itens criados", flush=True)

    print(f"[provision] Concluído: {total_hosts} hosts verificados, {total_items} novos itens Trapper criados.")


def generate_metrics(
    topos: list[dict],
    scenario: str,
    tick: int,
    include_edge_devices: bool,
    clock_ts: int | None = None,
) -> list[dict]:
    data: list[dict] = []
    phase = tick * 0.35

    def rec(host: str, key: str, value: str) -> dict:
        item = {"host": host, "key": key, "value": value}
        if clock_ts is not None:
            item["clock"] = int(clock_ts)
        return item

    for topo in topos:
        ports_by_node = collect_switch_ports(topo)
        targets = pick_demo_targets(topo)

        for idx_n, node in enumerate(topo["nodes"]):
            host = node["hostname"]
            nid = node["node_id"]
            is_down = scenario == "root-cause" and nid == targets["root_cause_node_id"]
            is_warn = scenario == "mixed-ops" and nid == targets["warn_node_id"]

            ping_val = 0 if is_down else 1
            loss_val = 100.0 if is_down else round(random.uniform(0.0, 0.2), 2)
            rtt_val = 0.0 if is_down else round(0.0018 + abs(math.sin(phase + idx_n)) * 0.004, 5)
            cpu_val = (
                0.0
                if is_down
                else (round(84 + 6 * math.sin(phase + idx_n), 1) if is_warn else round(18 + 14 * math.sin(phase + idx_n * 0.7) + random.uniform(0, 5), 1))
            )
            mem_val = 0.0 if is_down else round(38 + 8 * math.cos(phase + idx_n * 0.4), 1)
            temp_val = (
                0.0
                if is_down
                else (round(68 + 3 * math.sin(phase + idx_n), 1) if is_warn else round(36 + 6 * math.sin(phase * 0.5 + idx_n), 1))
            )
            uptime_val = 0 if is_down else 86400 * 42 + tick * 30

            data.extend(
                [
                    rec(host, "icmpping", str(ping_val)),
                    rec(host, "icmppingloss", str(loss_val)),
                    rec(host, "icmppingsec", str(rtt_val)),
                    rec(host, "zabbix[host,snmp,available]", str(ping_val)),
                    rec(host, "system.net.uptime[sysUpTime.0]", str(uptime_val)),
                    rec(host, "system.cpu.util[cpmCPUTotal5minRev.1]", str(max(1.0, cpu_val))),
                    rec(host, "vm.memory.util[ciscoMemoryPoolUsed.1]", str(max(5.0, mem_val))),
                    rec(host, "sensor.temp.value[1]", str(max(20.0, temp_val))),
                ]
            )

            if node.get("role") == "radio":
                rssi = round(-58 + 4 * math.sin(phase + idx_n), 1)
                snr = round(26 + 3 * math.cos(phase + idx_n), 1)
                data.append(rec(host, "rf.signal.rssi[1]", str(rssi)))
                data.append(rec(host, "rf.signal.snr[1]", str(snr)))

            for idx_p, p in enumerate(ports_by_node.get(nid, [])):
                kidx = sanitize_key_index(p["port"])
                speed_bps = int(p["speed_mbps"]) * 1_000_000
                port_down = is_down
                if scenario in {"ring-open", "mixed-ops"} and p["edge_id"] == targets["ring_edge_id"]:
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
                has_l1 = (scenario == "l1-errors" and idx_n % 5 == 0 and idx_p == 0) or (is_warn and idx_p == 0)
                duplex_val = 2 if has_l1 else 3
                in_err = random.randint(12, 85) if has_l1 else 0
                out_err = random.randint(2, 15) if has_l1 else 0
                in_disc = random.randint(5, 30) if has_l1 else 0

                data.extend(
                    [
                        rec(host, f"net.if.in[ifHCInOctets.{kidx}]", str(rx_bps)),
                        rec(host, f"net.if.out[ifHCOutOctets.{kidx}]", str(tx_bps)),
                        rec(host, f"net.if.status[ifOperStatus.{kidx}]", str(oper_status)),
                        rec(host, f"net.if.speed[ifHighSpeed.{kidx}]", str(speed_bps)),
                        rec(host, f"net.if.duplex[dot3StatsDuplexStatus.{kidx}]", str(duplex_val)),
                        rec(host, f"net.if.in.errors[ifInErrors.{kidx}]", str(in_err)),
                        rec(host, f"net.if.out.errors[ifOutErrors.{kidx}]", str(out_err)),
                        rec(host, f"net.if.in.discards[ifInDiscards.{kidx}]", str(in_disc)),
                    ]
                )

        if include_edge_devices:
            for idx_d, dev in enumerate(topo.get("edge_devices", [])):
                zhost = dev.get("zabbix_host") or dev.get("name")
                if not zhost:
                    continue
                down = (scenario == "root-cause" and dev.get("parent_node_id") == targets["root_cause_node_id"]) or (
                    scenario == "mixed-ops" and idx_d == 0
                )
                data.append(rec(zhost, "icmpping", "0" if down else "1"))
                data.append(rec(zhost, "icmppingloss", "100" if down else "0"))
                data.append(rec(zhost, "icmppingsec", "0" if down else str(round(0.002 + (idx_d % 5) * 0.001, 4))))

    return data


def send_batches(server_host: str, trapper_port: int, batch: list[dict], label: str) -> None:
    total_processed = 0
    total_failed = 0
    for start in range(0, len(batch), 250):
        chunk = batch[start : start + 250]
        resp = send_trapper_batch(server_host, trapper_port, chunk)
        info = str(resp.get("info", resp))
        m_proc = re.search(r"processed:\s*(\d+)", info)
        m_fail = re.search(r"failed:\s*(\d+)", info)
        if m_proc:
            total_processed += int(m_proc.group(1))
        if m_fail:
            total_failed += int(m_fail.group(1))
    print(f"[trapper {label}] enviados={len(batch)} processed={total_processed} failed={total_failed}", flush=True)


def main():
    load_dotenv(BASE_DIR / ".env")
    load_dotenv(BASE_DIR.parent / ".env")

    parser = argparse.ArgumentParser(description="Provisionamento e mock de telemetria Zabbix (Lab Espelho Vale)")
    parser.add_argument("--topology-dir", default=str(BASE_DIR), help="Pasta com os arquivos topology_*.json")
    parser.add_argument("--salas", default="sim-se01,sim-mq01", help="Lista de salas separadas por vírgula")
    parser.add_argument("--all", action="store_true", help="Carrega todas as topologias topology_*.json da pasta")
    parser.add_argument("--provision", action="store_true", help="Cria host group, hosts e itens Trapper via API")
    parser.add_argument("--send", action="store_true", help="Envia 1 ciclo de métricas via Zabbix Trapper")
    parser.add_argument(
        "--backfill-minutes",
        type=int,
        default=0,
        help="Envia histórico dos últimos N minutos (pontos a cada 60s) com timestamps reais",
    )
    parser.add_argument("--loop", type=int, default=0, help="Envia métricas em loop a cada N segundos (ex.: 30)")
    parser.add_argument(
        "--scenario",
        choices=["normal", "ring-open", "root-cause", "saturation", "l1-errors", "mixed-ops"],
        default="normal",
        help="Cenário de operação/falha simulado",
    )
    parser.add_argument("--include-edge-devices", action="store_true", help="Também provisiona/envia hosts de borda")
    args = parser.parse_args()

    salas = [s.strip() for s in args.salas.split(",") if s.strip()]
    topos = load_topologies(Path(args.topology_dir), salas, args.all)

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

    if args.backfill_minutes > 0:
        now = int(time.time())
        start_ts = now - args.backfill_minutes * 60
        for step_idx, ts in enumerate(range(start_ts, now + 1, 60), start=1):
            batch = generate_metrics(topos, args.scenario, step_idx, args.include_edge_devices, clock_ts=ts)
            send_batches(server_host, trapper_port, batch, f"backfill={step_idx}/{args.backfill_minutes + 1}")

    if args.send or args.loop > 0:
        tick = 0
        while True:
            tick += 1
            batch = generate_metrics(topos, args.scenario, tick, args.include_edge_devices)
            send_batches(server_host, trapper_port, batch, f"tick={tick} scenario={args.scenario}")
            if args.loop <= 0:
                break
            time.sleep(args.loop)

    if not args.provision and not args.send and args.loop <= 0 and args.backfill_minutes <= 0:
        parser.print_help()


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"[ERRO] {exc}", file=sys.stderr)
        sys.exit(1)
