"""Async outbound WebSocket runner for the Dockflare host agent."""

from __future__ import annotations

import asyncio
import contextlib
import json
import random
import socket
import threading
from collections.abc import Callable
from datetime import UTC, datetime
from typing import Any

import structlog
from pydantic import ValidationError
from websockets.asyncio.client import connect as ws_connect

from app.agent.config import AgentSettings
from app.agent.executor import AgentCommandExecutor, DockerExecutorClient
from app.agent.protocol import (
    AGENT_PROTOCOL_VERSION,
    AgentHeartbeat,
    AgentHello,
    HubCommand,
    is_valid_host_id,
)
from app.services.host_info import get_local_arch, get_local_public_ip

logger = structlog.get_logger()

_MAX_BACKOFF_SECONDS = 30.0
_WATCHED_DOCKER_ACTIONS = frozenset({"create", "start", "stop", "die", "destroy", "rename"})


class DockflareAgent:
    """Maintains an outbound authenticated WebSocket from a worker host to the Hub."""

    def __init__(
        self,
        settings: AgentSettings,
        docker: DockerExecutorClient,
        *,
        connect_fn: Callable[..., Any] = ws_connect,
        enable_docker_events: bool = True,
    ) -> None:
        self._settings = settings
        self._docker = docker
        self._executor = AgentCommandExecutor(docker)
        self._connect = connect_fn
        self._enable_docker_events = enable_docker_events
        self._sync_trigger = asyncio.Event()

    def _validate_config(self) -> tuple[str, str, str]:
        ws_url = self._settings.websocket_url()
        token = self._settings.agent_token.strip()
        if not token:
            raise ValueError("DOCKFLARE_AGENT_TOKEN must be configured")
        host_id = self._settings.host_id.strip()
        if not is_valid_host_id(host_id):
            raise ValueError(f"Invalid DOCKFLARE_HOST_ID: {host_id!r}")
        return ws_url, token, host_id

    async def run_forever(self, stop_event: asyncio.Event | None = None) -> None:
        """Connect to the Hub and automatically reconnect with exponential backoff."""
        ws_url, _, host_id = self._validate_config()
        stop = stop_event or asyncio.Event()
        backoff = 1.0

        logger.info("agent.starting", host_id=host_id, hub_url=ws_url)
        while not stop.is_set():
            try:
                await self.run_once(stop)
                backoff = 1.0
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                if stop.is_set():
                    break
                delay = min(_MAX_BACKOFF_SECONDS, backoff) + random.uniform(0.0, 0.5)  # noqa: S311
                logger.warning(
                    "agent.connection_lost",
                    host_id=host_id,
                    error=str(exc),
                    reconnect_in=round(delay, 2),
                )
                with contextlib.suppress(TimeoutError):
                    await asyncio.wait_for(stop.wait(), timeout=delay)
                backoff = min(_MAX_BACKOFF_SECONDS, backoff * 2.0)

        logger.info("agent.stopped", host_id=host_id)

    async def run_once(self, stop_event: asyncio.Event | None = None) -> None:
        """Open one authenticated WebSocket session and run until closed or stopped."""
        ws_url, token, host_id = self._validate_config()
        stop = stop_event or asyncio.Event()
        headers = {
            "Authorization": f"Bearer {token}",
            "X-Dockflare-Host-Id": host_id,
        }

        async with self._connect(
            ws_url,
            additional_headers=headers,
            ping_interval=20,
            ping_timeout=20,
        ) as ws:
            public_ip = await get_local_public_ip()
            hello = AgentHello(
                host_id=host_id,
                arch=get_local_arch(),
                public_ip=public_ip,
                hostname=socket.gethostname(),
                agent_version=AGENT_PROTOCOL_VERSION,
            )
            await ws.send(hello.model_dump_json())
            await self._push_inventory(ws)
            logger.info("agent.registered", host_id=host_id, public_ip=public_ip)

            event_stop = threading.Event()
            event_thread: threading.Thread | None = None
            if self._enable_docker_events and hasattr(self._docker, "events_generator"):
                loop = asyncio.get_running_loop()
                event_thread = threading.Thread(
                    target=self._watch_docker_events,
                    args=(loop, event_stop),
                    daemon=True,
                )
                event_thread.start()

            tasks = [
                asyncio.create_task(self._receive_loop(ws, stop)),
                asyncio.create_task(self._heartbeat_loop(ws, stop)),
                asyncio.create_task(self._sync_loop(ws, stop)),
                asyncio.create_task(stop.wait()),
            ]
            try:
                done, pending = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
                for task in pending:
                    task.cancel()
                await asyncio.gather(*pending, return_exceptions=True)
                for task in done:
                    exc = task.exception()
                    if exc is not None:
                        raise exc
            finally:
                event_stop.set()

    async def _push_inventory(self, ws: Any) -> None:
        inv = await self._executor.collect_inventory()
        await ws.send(inv.model_dump_json())

    async def _receive_loop(self, ws: Any, stop: asyncio.Event) -> None:
        while not stop.is_set():
            raw_message = await ws.recv()
            if isinstance(raw_message, bytes):
                raw_message = raw_message.decode("utf-8")
            try:
                payload = json.loads(raw_message)
            except ValueError:
                continue
            if not isinstance(payload, dict):
                continue

            msg_type = payload.get("type")
            if msg_type == "heartbeat_ack":
                continue
            if msg_type == "command":
                try:
                    command = HubCommand.model_validate(payload)
                except ValidationError as exc:
                    logger.warning("agent.invalid_command", error=str(exc))
                    continue

                result = await self._executor.execute(command)
                await ws.send(result.model_dump_json())
                # Immediately push updated inventory after any state-changing or sync RPC.
                if result.ok:
                    await self._push_inventory(ws)

    async def _heartbeat_loop(self, ws: Any, stop: asyncio.Event) -> None:
        interval = max(1.0, self._settings.heartbeat_interval)
        while not stop.is_set():
            with contextlib.suppress(TimeoutError):
                await asyncio.wait_for(stop.wait(), timeout=interval)
            if stop.is_set():
                break
            hb = AgentHeartbeat(ts=datetime.now(UTC).isoformat())
            await ws.send(hb.model_dump_json())

    async def _sync_loop(self, ws: Any, stop: asyncio.Event) -> None:
        interval = max(2.0, self._settings.sync_interval)
        while not stop.is_set():
            self._sync_trigger.clear()
            trigger_task = asyncio.create_task(self._sync_trigger.wait())
            stop_task = asyncio.create_task(stop.wait())
            try:
                _, pending = await asyncio.wait(
                    [trigger_task, stop_task],
                    timeout=interval,
                    return_when=asyncio.FIRST_COMPLETED,
                )
                for task in pending:
                    task.cancel()
                await asyncio.gather(*pending, return_exceptions=True)
            finally:
                if not trigger_task.done():
                    trigger_task.cancel()
                if not stop_task.done():
                    stop_task.cancel()

            if stop.is_set():
                break
            # Brief debounce when triggered by Docker burst events (e.g. compose up)
            if self._sync_trigger.is_set():
                await asyncio.sleep(0.35)
                self._sync_trigger.clear()
            await self._push_inventory(ws)

    def _watch_docker_events(
        self, loop: asyncio.AbstractEventLoop, stop_flag: threading.Event
    ) -> None:
        try:
            events_fn = getattr(self._docker, "events_generator", None)
            if events_fn is None:
                return
            stream = events_fn(filters={"type": ["container"]})
            for event in stream:
                if stop_flag.is_set():
                    break
                action = str(event.get("Action", "")) if isinstance(event, dict) else ""
                if action in _WATCHED_DOCKER_ACTIONS:
                    loop.call_soon_threadsafe(self._sync_trigger.set)
        except Exception as exc:
            logger.debug("agent.docker_events_stopped", error=str(exc))
