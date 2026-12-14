"""CLI entry point for running the Dockflare outbound host agent."""

from __future__ import annotations

import asyncio
import contextlib
import signal
import sys

import structlog

from app.agent.config import AgentSettings
from app.agent.runner import DockflareAgent
from app.clients.docker.client import DockerClient
from app.logging_setup import setup_logging

logger = structlog.get_logger()


async def _run() -> None:
    settings = AgentSettings()
    setup_logging(settings.log_level)

    if not settings.hub_url.strip():
        raise RuntimeError("DOCKFLARE_HUB_URL must be set")
    if not settings.agent_token.strip():
        raise RuntimeError("DOCKFLARE_AGENT_TOKEN must be set")

    docker = DockerClient(base_url=settings.docker_host)
    agent = DockflareAgent(settings=settings, docker=docker)
    stop_event = asyncio.Event()

    loop = asyncio.get_running_loop()
    for sig in (signal.SIGINT, signal.SIGTERM):
        with contextlib.suppress(NotImplementedError):
            loop.add_signal_handler(sig, stop_event.set)

    try:
        await agent.run_forever(stop_event=stop_event)
    finally:
        await docker.close()


def main() -> None:
    try:
        asyncio.run(_run())
    except (RuntimeError, ValueError) as exc:
        logger.error("agent.startup_failed", error=str(exc))
        sys.exit(1)


if __name__ == "__main__":
    main()
