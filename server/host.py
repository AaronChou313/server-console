import asyncio
import json
import os
import platform
import re
import shutil
import socket
import sys
import time
from pathlib import Path

import psutil
from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field

from .runtime import HOME, binary, directory, require, run

router = APIRouter()
previous = None
EASYTIER_CLI = "/Library/Application Support/HomeMesh/easytier-cli"


def interfaces():
    counters = psutil.net_io_counters(pernic=True)
    status = psutil.net_if_stats()
    return [{
        "name": name, "up": bool(status.get(name) and status[name].isup),
        "addresses": [addr.address for addr in addresses if addr.family in (socket.AF_INET, socket.AF_INET6)],
        "rx": counters[name].bytes_recv if name in counters else 0,
        "tx": counters[name].bytes_sent if name in counters else 0,
    } for name, addresses in psutil.net_if_addrs().items()]


@router.get("/api/overview")
def overview():
    global previous
    memory = psutil.virtual_memory()
    disk = psutil.disk_usage(str(HOME))
    network = psutil.net_io_counters()
    now = time.monotonic()
    rx, tx = (network.bytes_recv, network.bytes_sent) if network else (0, 0)
    down = up = 0
    if previous and now > previous[0]:
        down = max(0, (rx - previous[1]) / (now - previous[0]))
        up = max(0, (tx - previous[2]) / (now - previous[0]))
    previous = now, rx, tx
    ifaces = interfaces()
    addresses = [a for i in ifaces if i["up"] and not i["name"].startswith("lo")
                 for a in i["addresses"] if ":" not in a and not a.startswith(("169.254.", "198.18."))]
    mesh_ip = next((a for a in addresses if a.startswith("10.88.1.")), "") or _cached_mesh_ip or os.getenv("SERVER_CONSOLE_MESH_IP", "")
    lan_ip = next((a for a in addresses if a.startswith("192.168.")), next(iter(addresses), ""))
    os_name = "macOS " + platform.mac_ver()[0] if sys.platform == "darwin" else platform.freedesktop_os_release().get("PRETTY_NAME", "Linux")
    return {
        "hostname": socket.gethostname(), "os": os_name, "arch": platform.machine(),
        "ip": lan_ip, "mesh_ip": mesh_ip, "addresses": addresses,
        "uptime": max(0, int(time.time() - psutil.boot_time())), "cpu": psutil.cpu_percent(),
        "cores": psutil.cpu_count(), "memory": {"used": memory.total - memory.available, "total": memory.total, "percent": memory.percent},
        "disk": {"used": disk.total - disk.free, "total": disk.total,
                 "percent": round(100 * (disk.total - disk.free) / disk.total, 1)},
        "net": {"rx": rx, "tx": tx, "down": down, "up": up},
    }


def connection_rows():
    rows = []
    for conn in psutil.net_connections(kind="inet"):
        if not conn.laddr:
            continue
        def endpoint(address):
            if not address:
                return ""
            host, port = address
            return f"[{host}]:{port}" if ":" in host else f"{host}:{port}"
        rows.append({"protocol": "TCP" if conn.type == socket.SOCK_STREAM else "UDP",
                     "local": endpoint(conn.laddr), "remote": endpoint(conn.raddr),
                     "state": conn.status if conn.status != "NONE" else "", "pid": conn.pid})
    return rows


_cached_mesh_ip = ""


async def easytier():
    global _cached_mesh_ip
    cli = EASYTIER_CLI if os.path.isfile(EASYTIER_CLI) and os.access(EASYTIER_CLI, os.X_OK) else binary("easytier-cli")
    if cli:
        cmd_prefix = [cli]
    else:
        docker_bin = binary("docker")
        container = os.getenv("EASYTIER_DOCKER_CONTAINER", "home-mesh-easytier-1")
        if not docker_bin:
            return {"available": False, "state": "未安装", "ipv4": "", "hostname": "", "nat": "", "proxy_cidrs": [], "peers": []}
        cmd_prefix = [docker_bin, "exec", container, "easytier-cli"]
    (p_code, p_out, p_err), (r_code, r_out, _) = await asyncio.gather(
        run(*cmd_prefix, "-o", "json", "peer", timeout=5),
        run(*cmd_prefix, "-o", "json", "route", timeout=5),
    )
    if p_code != 0:
        return {"available": True, "state": (p_err or p_out).strip() or "未运行", "ipv4": "", "hostname": "", "nat": "", "proxy_cidrs": [], "peers": []}
    try:
        raw_peers = json.loads(p_out)
    except ValueError:
        return {"available": True, "state": "输出解析失败", "ipv4": "", "hostname": "", "nat": "", "proxy_cidrs": [], "peers": []}
    routes_by_ip = {}
    if r_code == 0:
        try:
            for r in json.loads(r_out):
                ip = (r.get("ipv4") or "").split("/", 1)[0]
                cidrs = r.get("proxy_cidrs") or []
                if isinstance(cidrs, str):
                    cidrs = [c.strip() for c in cidrs.split(",") if c.strip() and c.strip() != "-"]
                routes_by_ip[ip] = cidrs
        except ValueError:
            pass
    local = next((p for p in raw_peers if p.get("cost") == "Local"), {})
    local_ip = local.get("ipv4") or ""
    if local_ip:
        _cached_mesh_ip = local_ip
    peers = []
    for p in raw_peers:
        if p.get("cost") == "Local":
            continue
        ip = p.get("ipv4") or ""
        peers.append({
            "hostname": p.get("hostname") or ip,
            "ipv4": ip,
            "cidr": p.get("cidr") or ip,
            "cost": p.get("cost") or "",
            "lat_ms": p.get("lat_ms") if p.get("lat_ms") not in (None, "-") else "",
            "loss": p.get("loss_rate") if p.get("loss_rate") not in (None, "-") else "",
            "rx": p.get("rx_bytes") if p.get("rx_bytes") not in (None, "-") else "",
            "tx": p.get("tx_bytes") if p.get("tx_bytes") not in (None, "-") else "",
            "tunnel": p.get("tunnel_proto") if p.get("tunnel_proto") not in (None, "-") else "",
            "nat": p.get("nat_type") if p.get("nat_type") not in (None, "-") else "",
            "version": p.get("version") or "",
            "proxy_cidrs": routes_by_ip.get(ip, []),
        })
    peers.sort(key=lambda item: [int(part) if part.isdigit() else 999 for part in item["ipv4"].split(".")])
    return {
        "available": True,
        "state": "Running",
        "hostname": local.get("hostname") or socket.gethostname(),
        "ipv4": local_ip,
        "cidr": local.get("cidr") or local_ip,
        "nat": local.get("nat_type") or "",
        "version": local.get("version") or "",
        "proxy_cidrs": routes_by_ip.get(local_ip, ["192.168.31.0/24"] if local_ip == "10.88.1.2" else []),
        "web_url": "http://mesh.ecs.aether.arpa",
        "peers": peers,
    }


async def tailnet():
    tailscale = binary("tailscale")
    if not tailscale:
        return {"available": False, "state": "未安装", "ips": [], "peers": []}
    code, out, err = await run(tailscale, "status", "--json")
    try:
        response = json.loads(out)
    except ValueError:
        return {"available": True, "state": (err or out).strip() or "无法连接 Tailscale", "ips": [], "peers": []}
    own = response.get("Self") or {}
    return {
        "available": True, "state": response.get("BackendState") or "未知", "ips": response.get("TailscaleIPs") or [],
        "dns": (own.get("DNSName") or "").rstrip("."), "health": response.get("Health") or [],
        "peers": [{
            "name": peer.get("HostName"), "dns": (peer.get("DNSName") or "").rstrip("."),
            "ips": peer.get("TailscaleIPs") or [], "online": peer.get("Online", False),
            "active": peer.get("Active", False), "relay": peer.get("Relay"), "endpoint": peer.get("CurAddr"),
            "rx": peer.get("RxBytes", 0), "tx": peer.get("TxBytes", 0),
        } for peer in (response.get("Peer") or {}).values()],
    }


def nodebaby_status(ifaces):
    installed = os.path.exists("/Applications/节点小宝.app") or os.path.exists("/usr/local/nblink/NodeBabyLinkService")
    procs = []
    for proc in psutil.process_iter(["name", "exe"]):
        try:
            label = (proc.info.get("name") or "") + " " + (proc.info.get("exe") or "")
            if "NodeBaby" in label or "节点小宝" in label or "nblink" in label:
                procs.append(proc.info.get("name") or "NodeBaby")
        except (psutil.Error, OSError):
            continue
    nb_ips = [
        f"{iface['name']}: {addr}"
        for iface in ifaces if iface["up"]
        for addr in iface["addresses"]
        if addr.startswith(("10.77.", "10.222.222."))
    ]
    return {
        "available": installed or bool(procs),
        "running": bool(procs),
        "ips": nb_ips,
        "processes": len(procs),
    }


async def connections():
    try:
        return (await asyncio.to_thread(connection_rows))[:300], ""
    except psutil.AccessDenied:
        lsof = shutil.which("lsof")
        if not lsof:
            return [], "当前用户无权读取系统连接"
        _, out, _ = await run(lsof, "-nP", "-i", "-a", "-u", str(os.getuid()), "-FpPnT")
        rows, pid, proto = [], None, ""
        for line in out.splitlines():
            value = line[1:]
            if line.startswith("p"):
                pid = value
            elif line.startswith("P"):
                proto = value
            elif line.startswith("n"):
                local, _, remote = value.partition("->")
                rows.append({"protocol": proto, "local": local, "remote": remote, "state": "", "pid": pid})
            elif line.startswith("TST=") and rows:
                rows[-1]["state"] = line[4:]
        return rows[:300], "显示当前用户可读取的连接"


@router.get("/api/network")
async def network():
    ifaces = interfaces()
    (rows, note), mesh, tailscale = await asyncio.gather(connections(), easytier(), tailnet())
    nodebaby = await asyncio.to_thread(nodebaby_status, ifaces)
    return {
        "interfaces": ifaces,
        "connections": rows,
        "note": note,
        "easytier": mesh,
        "tailscale": tailscale,
        "nodebaby": nodebaby,
    }


class Probe(BaseModel):
    target: str = Field(default="", max_length=253)
    mode: str = "ping"
    port: int = Field(default=443, ge=1, le=65535)


@router.post("/api/network/probe")
async def probe(form: Probe):
    target = form.target.strip()
    if form.mode == "netcheck":
        code, out, err = await run(require("tailscale"), "netcheck", timeout=20)
    elif not re.fullmatch(r"[A-Za-z0-9:_][A-Za-z0-9:.%_\-]*", target):
        raise HTTPException(400, "请输入主机名或 IP 地址")
    elif form.mode == "tailping":
        code, out, err = await run(require("tailscale"), "ping", "--c=2", "--timeout=3s", target, timeout=9)
    elif form.mode == "tcp":
        start = time.monotonic()
        try:
            _, writer = await asyncio.wait_for(asyncio.open_connection(target, form.port), 5)
            writer.close()
            await writer.wait_closed()
            code, out, err = 0, f"{target}:{form.port} · {(time.monotonic() - start) * 1000:.0f} ms", ""
        except (OSError, asyncio.TimeoutError) as error:
            code, out, err = 1, "", str(error) or "连接超时"
    elif form.mode == "ping":
        ping = require("ping6" if sys.platform == "darwin" and ":" in target else "ping")
        code, out, err = await run(ping, "-n", "-c", "2", target, timeout=7)
    else:
        raise HTTPException(400, "不支持该检测方式")
    return {"ok": code == 0, "output": (out + err).strip()}


@router.get("/api/directories")
def directories(path: str = Query(default="~", max_length=4096)):
    folder = directory(path)
    entries = []
    try:
        with os.scandir(folder) as children:
            for child in children:
                try:
                    if child.is_dir():
                        entries.append({"name": child.name, "path": child.path})
                except OSError:
                    continue
    except OSError as error:
        raise HTTPException(400, "无法读取此目录，请返回上一级或选择其他目录") from error
    return {
        "path": str(folder),
        "parent": str(folder.parent) if folder != folder.parent else None,
        "directories": sorted(entries, key=lambda child: (child["name"].casefold(), child["name"])),
    }


_mesh_status_cache = {"at": 0.0, "data": None}
_MESH_STATUS_TTL = 15
_MESH_LABELS = {
    "10.88.1.10": ("阿里云 ECS", "hub"),
    "10.88.1.2": ("Mac mini", "mesh"),
    "10.88.1.1": ("绿联 NAS", "mesh"),
    "10.88.1.3": ("游匣 G15", "mesh"),
    "10.88.1.20": ("Orin NX", "mesh"),
    "10.88.2.2": ("iPhone 17", "mobile"),
    "10.88.2.3": ("vivo Pad Air", "mobile"),
    "10.88.2.4": ("vivo X90", "mobile"),
}


async def _wireguard_mobile_peers() -> list[dict]:
    docker_bin = binary("docker")
    if not docker_bin:
        return []
    container = os.getenv("WIREGUARD_DOCKER_CONTAINER", "home-mesh-wireguard-1")
    code, out, _ = await run(docker_bin, "exec", container, "wg", "show", "all", "dump", timeout=4)
    if code != 0 or not out:
        return []
    now = int(time.time())
    peers = []
    for line in out.splitlines():
        parts = line.split("\t")
        # peer line in `wg show all dump` has 9 tab-separated columns:
        # iface, pubkey, psk, endpoint, allowed_ips, latest_handshake, rx, tx, keepalive
        if len(parts) < 8:
            continue
        allowed = parts[4].split(",")[0].split("/")[0].strip()
        if not allowed.startswith("10.88.2."):
            continue
        try:
            hs = int(parts[5])
        except ValueError:
            hs = 0
        age = (now - hs) if hs > 0 else None
        status = "online" if (age is not None and age <= 240) else "idle"
        label, role = _MESH_LABELS.get(allowed, (allowed, "mobile"))
        peers.append({
            "name": label,
            "ip": allowed,
            "role": role,
            "status": status,
            "mode": "WireGuard",
            "lat_ms": "",
            "handshake_age": age,
        })
    peers.sort(key=lambda x: [int(p) if p.isdigit() else 999 for p in x["ip"].split(".")])
    return peers


@router.get("/api/mesh/status")
async def mesh_status(refresh: bool = False):
    now = time.time()
    if not refresh and _mesh_status_cache["data"] is not None and (now - _mesh_status_cache["at"] < _MESH_STATUS_TTL):
        return _mesh_status_cache["data"]
    et, wg_peers = await asyncio.gather(easytier(), _wireguard_mobile_peers())
    nodes = []
    seen_ips = set()
    if et.get("available") and et.get("state") == "Running":
        local_ip = et.get("ipv4") or ""
        if local_ip:
            label, role = _MESH_LABELS.get(local_ip, (et.get("hostname") or local_ip, "hub"))
            nodes.append({
                "name": label,
                "ip": local_ip,
                "role": role,
                "status": "online",
                "mode": "枢纽",
                "lat_ms": "",
            })
            seen_ips.add(local_ip)
        for p in et.get("peers") or []:
            ip = p.get("ipv4") or ""
            if not ip or ip in seen_ips:
                continue
            label, role = _MESH_LABELS.get(ip, (p.get("hostname") or ip, "mesh"))
            lat = str(p.get("lat_ms") or "").strip()
            if lat:
                try:
                    lat = f"{round(float(lat))}ms"
                except ValueError:
                    pass
            cost = (p.get("cost") or "").lower()
            nodes.append({
                "name": label,
                "ip": ip,
                "role": role,
                "status": "online",
                "mode": "P2P" if cost == "p2p" else ("中继" if cost else "ET"),
                "lat_ms": lat,
            })
            seen_ips.add(ip)

    # Ensure core known mesh nodes appear as offline if missing
    for core_ip in ("10.88.1.10", "10.88.1.2", "10.88.1.1", "10.88.1.3"):
        if core_ip not in seen_ips:
            label, role = _MESH_LABELS[core_ip]
            nodes.append({"name": label, "ip": core_ip, "role": role, "status": "offline", "mode": "离线", "lat_ms": ""})

    order = {"10.88.1.10": 0, "10.88.1.2": 1, "10.88.1.1": 2, "10.88.1.3": 3}
    nodes.sort(key=lambda x: (order.get(x["ip"], 50), x["ip"]))
    nodes.extend(wg_peers)

    online_count = sum(1 for n in nodes if n["status"] == "online")
    result = {
        "updated_at": int(time.time()),
        "online": online_count,
        "total": len(nodes),
        "nodes": nodes,
    }
    _mesh_status_cache["at"] = time.time()
    _mesh_status_cache["data"] = result
    return result


@router.get("/api/projects")
def projects():
    roots = [Path.cwd(), HOME / "Projects", HOME / "projects", HOME / "Developer", HOME / "code"]
    items = {HOME, Path.cwd()}
    for root in roots[1:]:
        try:
            items.update(path for path in root.iterdir() if not path.name.startswith(".") and path.is_dir())
        except OSError:
            continue
    return sorted(str(path) for path in items)
