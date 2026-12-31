"""
Lightweight Asynchronous Background Task Queue (asyncio.Queue worker pool).
Offloads heavy AI embedding / batch operations without blocking HTTP requests
and stays compatible with single-instance deployments (Render Free) or Redis workers.
"""

import asyncio
import logging
from typing import Awaitable, Callable, List

logger = logging.getLogger("hiresense.task_queue")

_TASK_QUEUE: asyncio.Queue[Callable[[], Awaitable[None]]] = asyncio.Queue()
_WORKERS: List[asyncio.Task] = []


async def _worker_loop(worker_idx: int) -> None:
    while True:
        coro_factory = await _TASK_QUEUE.get()
        try:
            await coro_factory()
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            logger.warning(f"[TaskQueue worker-{worker_idx}] Task failed: {exc}")
        finally:
            _TASK_QUEUE.task_done()


def start_task_workers(num_workers: int = 2) -> None:
    if _WORKERS:
        return
    for i in range(num_workers):
        _WORKERS.append(asyncio.create_task(_worker_loop(i)))


async def stop_task_workers() -> None:
    for task in _WORKERS:
        task.cancel()
    if _WORKERS:
        await asyncio.gather(*_WORKERS, return_exceptions=True)
    _WORKERS.clear()


def enqueue_background_task(coro_factory: Callable[[], Awaitable[None]]) -> None:
    _TASK_QUEUE.put_nowait(coro_factory)
