import asyncio
from collections.abc import Awaitable, Callable, Sequence
from dataclasses import replace

import structlog
from cenini_engine.domain import GenerationRequest, ImageMcpError
from cenini_engine.domain.ids import new_ulid, now_ms

from .errors import UnknownBatchError, UnknownJobError
from .schemas import LocalBatch, LocalJob, LocalResult

UNEXPECTED_FAILURE = "The generation failed unexpectedly; see the server log."
FEED_LIMIT = 50
"""The card shows the newest jobs only: each carries inline thumbnails, polled every 2 s."""

type GenerateOne = Callable[[GenerationRequest], Awaitable[LocalResult]]

_logger = structlog.get_logger(__name__)


class LocalJobs:
    """The batches, jobs and card feed of this server process, held in memory. Each job runs
    as an asyncio task; a restart forgets them, while the saved files stay on disk."""

    def __init__(self, generate_one: GenerateOne) -> None:
        self._generate_one = generate_one
        self._session = f"local:{new_ulid().lower()}"
        self._jobs: dict[str, LocalJob] = {}
        self._tasks: dict[str, asyncio.Task[None]] = {}
        self._batches: dict[str, LocalBatch] = {}
        self._next_sequence = 0

    @property
    def session(self) -> str:
        return self._session

    def start_batch(self, requests: Sequence[GenerationRequest]) -> LocalBatch:
        batch_id = new_ulid()
        started_at_ms = now_ms()
        first_sequence = self._next_sequence
        self._next_sequence += len(requests)
        jobs = [
            LocalJob(
                job_id=new_ulid(),
                batch_id=batch_id,
                session=self._session,
                request=request,
                state="running",
                created_at_ms=started_at_ms,
                updated_at_ms=started_at_ms,
                sequence=first_sequence + position,
            )
            for position, request in enumerate(requests)
        ]
        for job in jobs:
            self._jobs[job.job_id] = job
            self._tasks[job.job_id] = asyncio.create_task(self._run(job.job_id))
        batch = LocalBatch(
            batch_id=batch_id,
            session=self._session,
            job_ids=tuple(job.job_id for job in jobs),
            first_sequence=first_sequence,
        )
        self._batches[batch_id] = batch
        return batch

    async def wait_for_batch(self, batch_id: str, timeout_seconds: float) -> list[LocalJob]:
        batch = self._batches.get(batch_id)
        if batch is None:
            raise UnknownBatchError(batch_id)
        await self._wait(batch.job_ids, timeout_seconds)
        return [self._jobs[job_id] for job_id in batch.job_ids]

    async def wait_for_job(self, job_id: str, timeout_seconds: float) -> LocalJob:
        if job_id not in self._jobs:
            raise UnknownJobError(job_id)
        await self._wait((job_id,), timeout_seconds)
        return self._jobs[job_id]

    def feed(self, session: str, since_ms: int | None) -> list[LocalJob]:
        newest_jobs = list(self._jobs.values())[-FEED_LIMIT:]
        return [
            job
            for job in newest_jobs
            if job.session == session and (since_ms is None or job.updated_at_ms > since_ms)
        ]

    async def _wait(self, job_ids: Sequence[str], timeout_seconds: float) -> None:
        running_tasks = [
            self._tasks[job_id] for job_id in job_ids if not self._tasks[job_id].done()
        ]
        if running_tasks:
            await asyncio.wait(running_tasks, timeout=timeout_seconds)

    async def _run(self, job_id: str) -> None:
        job = self._jobs[job_id]
        try:
            result = await self._generate_one(job.request)
        except ImageMcpError as error:
            self._jobs[job_id] = replace(
                job, state="failed", error=str(error), updated_at_ms=now_ms()
            )
            return
        except Exception:  # one broken job must not take the other jobs or the server down
            _logger.exception("local_job_failed", job_id=job_id)
            self._jobs[job_id] = replace(
                job, state="failed", error=UNEXPECTED_FAILURE, updated_at_ms=now_ms()
            )
            return
        self._jobs[job_id] = replace(job, state="completed", result=result, updated_at_ms=now_ms())
