#!/usr/bin/env python3
"""
Servidor HTTP leve para publicar os arquivos topology_<sala>.json e CSVs
do Laboratório Espelho para consumo pelo Grafana Infinity Datasource.

Endpoints:
  GET /health                      -> status do serviço
  GET /salas                       -> lista de salas disponíveis (JSON)
  GET /topology/<sala>.json        -> JSON completo (meta, nodes, edges, edge_devices)
  GET /topology/<sala>/nodes       -> array nodes puro (prático para query Infinity)
  GET /topology/<sala>/edges       -> array edges puro
  GET /topology/<sala>/edge_devices-> array edge_devices puro
  GET /<arquivo.csv|json>          -> acesso direto aos arquivos estáticos
"""

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
from urllib.parse import urlparse

DATA_DIR = Path(os.environ.get("TOPOLOGY_DATA_DIR", Path(__file__).resolve().parent))
HOST = os.environ.get("TOPOLOGY_HTTP_HOST", "0.0.0.0")
PORT = int(os.environ.get("TOPOLOGY_HTTP_PORT", "8088"))


def list_salas():
    salas = []
    for p in sorted(DATA_DIR.glob("topology_*.json")):
        sala_id = p.stem.replace("topology_", "", 1)
        try:
            with p.open("r", encoding="utf-8") as fh:
                meta = json.load(fh).get("meta", {})
        except Exception:
            meta = {}
        salas.append(
            {
                "sala_id": sala_id,
                "label": sala_id.upper(),
                "generated_at": meta.get("generated_at", ""),
                "counts": meta.get("counts", {}),
            }
        )
    return salas


class TopologyHandler(BaseHTTPRequestHandler):
    def _send_headers(self, status=200, content_type="application/json; charset=utf-8"):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "*")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()

    def _send_json(self, payload, status=200):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self._send_headers(status=status)
        self.wfile.write(body)

    def do_OPTIONS(self):
        self._send_headers(204)

    def do_GET(self):
        parsed = urlparse(self.path)
        path = parsed.path.rstrip("/") or "/"

        if path in ("/", "/health"):
            return self._send_json({"status": "ok", "salas": [s["sala_id"] for s in list_salas()]})

        if path in ("/salas", "/api/salas"):
            return self._send_json(list_salas())

        # /topology/<sala>.json  ou  /topology/<sala>/(nodes|edges|edge_devices|meta)
        if path.startswith("/topology/"):
            rest = path[len("/topology/") :]
            parts = [p for p in rest.split("/") if p]
            if not parts:
                return self._send_json({"error": "sala_id não informado"}, 400)

            sala_raw = parts[0]
            sala_id = sala_raw[:-5] if sala_raw.endswith(".json") else sala_raw
            if "/" in sala_id or "\\" in sala_id or ".." in sala_id:
                return self._send_json({"error": "sala_id inválido"}, 400)

            target = DATA_DIR / f"topology_{sala_id}.json"
            if not target.is_file():
                return self._send_json({"error": f"Topologia '{sala_id}' não encontrada"}, 404)

            with target.open("r", encoding="utf-8") as fh:
                data = json.load(fh)

            if len(parts) == 1:
                return self._send_json(data)

            section = parts[1]
            if section in ("nodes", "edges", "edge_devices", "meta"):
                return self._send_json(data.get(section, [] if section != "meta" else {}))

            return self._send_json({"error": f"Seção '{section}' desconhecida"}, 404)

        # Fallback: arquivo estático na pasta (CSVs ou JSONs)
        fname = path.lstrip("/")
        if "/" in fname or "\\" in fname or ".." in fname:
            return self._send_json({"error": "caminho inválido"}, 400)
        file_path = DATA_DIR / fname
        if file_path.is_file() and file_path.suffix.lower() in (".json", ".csv"):
            ctype = "application/json; charset=utf-8" if file_path.suffix.lower() == ".json" else "text/csv; charset=utf-8"
            self._send_headers(200, ctype)
            self.wfile.write(file_path.read_bytes())
            return

        return self._send_json({"error": "recurso não encontrado"}, 404)

    def log_message(self, fmt, *args):
        print(f"[topology-server] {self.address_string()} - {fmt % args}", flush=True)


def main():
    server = ThreadingHTTPServer((HOST, PORT), TopologyHandler)
    print(f"[topology-server] Servindo {DATA_DIR} em http://{HOST}:{PORT}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
