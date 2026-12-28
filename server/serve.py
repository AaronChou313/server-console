import argparse
import errno
import ipaddress
import logging
import socket
from contextlib import ExitStack

import uvicorn
from uvicorn.main import STARTUP_FAILURE


def main():
    parser = argparse.ArgumentParser(description="在多个本机 IP 上运行 Server Console")
    parser.add_argument("--hosts", required=True)
    parser.add_argument("--port", type=int, required=True)
    args = parser.parse_args()
    addresses = [ipaddress.ip_address(host) for host in args.hosts.split(",")]
    if any(address.is_unspecified for address in addresses):
        parser.error("请填写具体的监听 IP")

    config = uvicorn.Config("server.main:app", port=args.port, ws_max_size=16777216,
                            timeout_graceful_shutdown=4, access_log=False, proxy_headers=False)
    logger = logging.getLogger("uvicorn.error")
    with ExitStack() as stack:
        listeners = []
        for address in addresses:
            family = socket.AF_INET6 if address.version == 6 else socket.AF_INET
            listener = socket.socket(family)
            try:
                listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
                listener.bind((str(address), args.port))
            except OSError as error:
                listener.close()
                if error.errno != errno.EADDRNOTAVAIL:
                    raise
                logger.warning("监听地址 %s 当前不可用，请在地址恢复后重启控制台", address)
                continue
            listeners.append(stack.enter_context(listener))
            logger.info("监听 %s 端口 %d", address, args.port)
        if not listeners:
            raise SystemExit(STARTUP_FAILURE)
        server = uvicorn.Server(config)
        server.run(sockets=listeners)
        if not server.started:
            raise SystemExit(STARTUP_FAILURE)


if __name__ == "__main__":
    main()
