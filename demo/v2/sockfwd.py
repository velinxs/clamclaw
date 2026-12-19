#!/usr/bin/env python3
"""Forward a Unix socket to molty's loopback Postmaster.

molty's TLS front (nginx) runs in its own network namespace on the demo LAN.
It cannot reach the host's 127.0.0.1, and the host firewall drops inbound
traffic from the bridge, so nginx talks to this socket instead. Nothing on
the host listens on a LAN address.

Usage: sockfwd.py <socket-path> <port>
"""
import asyncio
import os
import sys

SOCK, PORT = sys.argv[1], int(sys.argv[2])


async def pipe(reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
    try:
        while data := await reader.read(65536):
            writer.write(data)
            await writer.drain()
    finally:
        writer.close()


async def handle(cr: asyncio.StreamReader, cw: asyncio.StreamWriter) -> None:
    try:
        ur, uw = await asyncio.open_connection("127.0.0.1", PORT)
    except OSError:
        cw.close()
        return
    await asyncio.gather(pipe(cr, uw), pipe(ur, cw), return_exceptions=True)


async def main() -> None:
    if os.path.exists(SOCK):
        os.unlink(SOCK)
    server = await asyncio.start_unix_server(handle, SOCK)
    os.chmod(SOCK, 0o666)  # nginx's worker runs as another uid
    async with server:
        await server.serve_forever()


asyncio.run(main())
